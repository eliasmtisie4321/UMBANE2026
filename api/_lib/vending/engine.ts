import { decryptSecrets, encryptSecrets } from '../integrations/crypto.js'
import type { MeterRef, PaymentEvent, PaymentProvider, Quote, VendingProvider } from './types.js'

/**
 * Prepaid purchases, from quote to token (docs/VENDING.md):
 *
 *   quote -> purchase (awaiting payment) -> hosted checkout -> signed payment webhook
 *        -> vend once with the purchase's idempotency key -> token stored encrypted
 *
 * Rules kept here, and again by the database (20261203000022):
 * - Nothing is vended until the payment provider's signed webhook confirms payment, for the full amount.
 * - Each purchase is vended at most once. A vend the provider did not answer for certain is marked
 *   `unknown` and later checked with the provider's status call, never sent again.
 * - A token is shown only once the provider has confirmed it, only to the tenant who bought it.
 * - A refund is only possible when no token was issued (recorded by people, not here).
 */

/** Umbane's own limits on a single purchase, in rand. Business policy, not a provider rule. */
export const MIN_PURCHASE = 10
export const MAX_PURCHASE = 5000

export interface Caller {
  profileId: string
  businessId: string
  /** The tenant's customer record; null for anyone who is not a tenant. */
  customerId: string | null
}

/** A meter the caller may buy for, with what vending needs. */
export interface BuyableMeter {
  meterId: string
  businessId: string
  customerId: string
  occupancyId: string | null
  status: string
  paymentMode: string | null
  ref: MeterRef | null
  supplyGroupActive: boolean
  tariffActive: boolean
}

export interface Purchase {
  id: string
  businessId: string
  reference: string
  meterId: string
  customerId: string
  idempotencyKey: string
  amount: number
  paymentStatus: 'awaiting_payment' | 'paid' | 'failed' | 'cancelled' | 'refunded'
  vendStatus: 'not_started' | 'requested' | 'issued' | 'failed' | 'unknown'
  providerReference: string | null
  unitsKwh: number | null
  failureReason: string | null
  vendAttempts: number
  createdAt: string
}

/** Everything the engine reads and writes, so it can run against the database or a test double. */
export interface VendingStore {
  buyableMeter(caller: Caller, meterId: string): Promise<BuyableMeter | null>
  meterRef(meterId: string): Promise<MeterRef | null>
  purchaseByKey(businessId: string, idempotencyKey: string): Promise<Purchase | null>
  purchaseByReference(reference: string): Promise<Purchase | null>
  purchase(id: string): Promise<Purchase | null>
  createPurchase(p: {
    businessId: string
    reference: string
    meterId: string
    customerId: string
    occupancyId: string | null
    idempotencyKey: string
    amount: number
    quote: Quote
    vendProvider: string
    paymentProvider: string
    createdBy: string
  }): Promise<Purchase>
  /**
   * Changes a purchase only if it is still in the state given in `where` (so two webhooks or
   * workers racing cannot both move it). Returns the updated purchase, or null if it had moved on.
   */
  updatePurchase(
    id: string,
    where: Partial<Pick<Purchase, 'paymentStatus' | 'vendStatus'>>,
    patch: Record<string, unknown>,
  ): Promise<Purchase | null>
  addEvent(
    purchase: Purchase,
    event: string,
    detail?: Record<string, unknown>,
    actorId?: string | null,
  ): Promise<void>
  saveToken(purchase: Purchase, ciphertext: string, lastFour: string): Promise<void>
  tokenCiphertext(purchaseId: string): Promise<string | null>
  countReprint(purchaseId: string): Promise<void>
  /** Records a webhook event; false when it was already seen (a repeated delivery). */
  firstDelivery(provider: string, eventId: string, purchase: Purchase | null): Promise<boolean>
  /**
   * Purchases to follow up, oldest first: paid but never vended, or vended without a certain
   * answer (requested or unknown) for more than a couple of minutes.
   */
  uncertain(limit: number, businessId?: string): Promise<Purchase[]>
}

export interface Deps {
  store: VendingStore
  vending: VendingProvider
  payment: PaymentProvider
  /** 32-byte key that encrypts tokens at rest. */
  tokenKey: Buffer
  appUrl: string
  newReference?: () => string
}

export type Failure = { ok: false; status: number; error: string; message: string }
const fail = (status: number, error: string, message: string): Failure => ({
  ok: false,
  status,
  error,
  message,
})

export function checkAmount(amount: unknown): number | Failure {
  const n = typeof amount === 'number' ? amount : Number(amount)
  if (!Number.isFinite(n) || Math.round(n * 100) !== n * 100)
    return fail(400, 'bad_amount', 'Enter an amount in rand and cents.')
  if (n < MIN_PURCHASE || n > MAX_PURCHASE)
    return fail(400, 'bad_amount', `Buy between R${MIN_PURCHASE} and R${MAX_PURCHASE} at a time.`)
  return n
}

/** Whether this meter can be vended to right now, and what to tell the tenant if not. */
async function vendableMeter(
  deps: Deps,
  caller: Caller,
  meterId: string,
): Promise<{ ok: true; meter: BuyableMeter; ref: MeterRef } | Failure> {
  if (!caller.customerId) return fail(403, 'forbidden', 'Only tenants can buy electricity.')
  const meter = await deps.store.buyableMeter(caller, meterId)
  if (!meter) return fail(404, 'meter_not_found', 'This meter is not one you can buy for.')
  if (meter.status !== 'active')
    return fail(409, 'meter_not_active', 'This meter is not in service.')
  if (meter.paymentMode !== 'prepaid' || !meter.ref)
    return fail(409, 'meter_not_prepaid', 'This meter is not set up for prepaid electricity yet.')
  if (!meter.supplyGroupActive || !meter.tariffActive)
    return fail(
      409,
      'meter_not_ready',
      'This meter is not ready for purchases yet. Please contact us.',
    )
  const check = await deps.vending.checkMeter(meter.ref)
  if (!check.ok) return fail(check.retryable ? 503 : 409, 'meter_rejected', check.reason)
  return { ok: true, meter, ref: meter.ref }
}

export async function quote(
  deps: Deps,
  caller: Caller,
  input: { meterId: string; amount: unknown },
): Promise<{ ok: true; quote: Quote } | Failure> {
  const amount = checkAmount(input.amount)
  if (typeof amount !== 'number') return amount
  const meter = await vendableMeter(deps, caller, input.meterId)
  if (!meter.ok) return meter
  const q = await deps.vending.quote(meter.ref, amount)
  if (!q.ok) return fail(q.retryable ? 503 : 409, 'quote_failed', q.reason)
  return { ok: true, quote: q.quote }
}

const defaultReference = () => {
  const alphabet = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  let s = ''
  for (let i = 0; i < 10; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)]
  return `VND-${s}`
}

/**
 * Creates the purchase and starts the hosted checkout. Repeating the request with the same key
 * returns the same purchase (and never charges twice).
 */
export async function startPurchase(
  deps: Deps,
  caller: Caller,
  input: { meterId: string; amount: unknown; idempotencyKey: unknown; buyerEmail: string | null },
): Promise<
  { ok: true; purchaseId: string; reference: string; checkoutUrl: string | null } | Failure
> {
  const key = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : ''
  if (key.length < 16 || key.length > 100) return fail(400, 'bad_request', 'Missing request key.')
  const amount = checkAmount(input.amount)
  if (typeof amount !== 'number') return amount

  const existing = await deps.store.purchaseByKey(caller.businessId, key)
  if (existing) {
    if (
      existing.customerId !== caller.customerId ||
      existing.meterId !== input.meterId ||
      existing.amount !== amount
    )
      return fail(409, 'key_reused', 'This request was already used for a different purchase.')
    return { ok: true, purchaseId: existing.id, reference: existing.reference, checkoutUrl: null }
  }

  const meter = await vendableMeter(deps, caller, input.meterId)
  if (!meter.ok) return meter
  const q = await deps.vending.quote(meter.ref, amount)
  if (!q.ok) return fail(q.retryable ? 503 : 409, 'quote_failed', q.reason)

  const purchase = await deps.store.createPurchase({
    businessId: meter.meter.businessId,
    reference: (deps.newReference ?? defaultReference)(),
    meterId: meter.meter.meterId,
    customerId: meter.meter.customerId,
    occupancyId: meter.meter.occupancyId,
    idempotencyKey: key,
    amount,
    quote: q.quote,
    vendProvider: deps.vending.key,
    paymentProvider: deps.payment.key,
    createdBy: caller.profileId,
  })
  await deps.store.addEvent(purchase, 'created', { amount, units: q.quote.units }, caller.profileId)

  const base = deps.appUrl.replace(/\/$/, '')
  const checkout = await deps.payment.createCheckout({
    reference: purchase.reference,
    amount,
    description: `Prepaid electricity ${purchase.reference}`,
    returnUrl: `${base}/tenant/tokens?purchase=${purchase.id}`,
    cancelUrl: `${base}/tenant/buy-electricity?cancelled=${purchase.id}`,
    notifyUrl: `${base}/api/vending/webhook`,
    buyerEmail: input.buyerEmail,
  })
  if (!checkout.ok) {
    await deps.store.updatePurchase(
      purchase.id,
      { paymentStatus: 'awaiting_payment' },
      {
        payment_status: 'failed',
        failure_reason: checkout.reason.slice(0, 500),
      },
    )
    await deps.store.addEvent(purchase, 'payment_failed', { reason: checkout.reason })
    return fail(checkout.retryable ? 503 : 409, 'checkout_failed', checkout.reason)
  }
  await deps.store.updatePurchase(
    purchase.id,
    { paymentStatus: 'awaiting_payment' },
    {
      payment_reference: checkout.paymentReference,
    },
  )
  await deps.store.addEvent(purchase, 'checkout_started')
  return {
    ok: true,
    purchaseId: purchase.id,
    reference: purchase.reference,
    checkoutUrl: checkout.checkoutUrl,
  }
}

/** Encrypts and keeps the token the provider issued, then marks the purchase issued. */
async function recordOutcome(
  deps: Deps,
  purchase: Purchase,
  outcome: Awaited<ReturnType<VendingProvider['vend']>>,
  from: Purchase['vendStatus'],
) {
  if (outcome.state === 'issued') {
    if (!/^[0-9]{20}$/.test(outcome.token.replace(/\s+/g, ''))) {
      // A provider that answers with something that is not a 20-digit STS token is not trusted.
      const updated = await deps.store.updatePurchase(
        purchase.id,
        { vendStatus: from },
        {
          vend_status: 'unknown',
          provider_reference: outcome.providerReference,
          failure_reason: 'The provider returned a token in an unexpected format.',
        },
      )
      if (updated)
        await deps.store.addEvent(updated, 'vend_uncertain', { reason: 'bad_token_format' })
      return updated
    }
    const token = outcome.token.replace(/\s+/g, '')
    await deps.store.saveToken(
      purchase,
      encryptSecrets({ token }, deps.tokenKey, purchase.id),
      token.slice(-4),
    )
    const updated = await deps.store.updatePurchase(
      purchase.id,
      { vendStatus: from },
      {
        vend_status: 'issued',
        issued_at: new Date().toISOString(),
        units_kwh: outcome.units,
        provider_reference: outcome.providerReference,
        failure_reason: null,
      },
    )
    if (updated) await deps.store.addEvent(updated, 'token_issued', { units: outcome.units })
    return updated
  }
  if (outcome.state === 'failed') {
    const updated = await deps.store.updatePurchase(
      purchase.id,
      { vendStatus: from },
      {
        vend_status: 'failed',
        provider_reference: outcome.providerReference,
        failure_reason: outcome.reason.slice(0, 500),
      },
    )
    if (updated) await deps.store.addEvent(updated, 'vend_failed', { reason: outcome.reason })
    return updated
  }
  const updated = await deps.store.updatePurchase(
    purchase.id,
    { vendStatus: from },
    {
      vend_status: 'unknown',
      provider_reference: outcome.providerReference,
    },
  )
  if (updated) await deps.store.addEvent(updated, 'vend_uncertain')
  return updated
}

/**
 * Vends a paid purchase once. The move from not_started to requested is conditional, so two
 * webhooks arriving together cannot both vend.
 */
export async function vendPaid(deps: Deps, purchase: Purchase): Promise<Purchase | null> {
  if (purchase.paymentStatus !== 'paid' || purchase.vendStatus !== 'not_started') return purchase
  const claimed = await deps.store.updatePurchase(
    purchase.id,
    { vendStatus: 'not_started' },
    {
      vend_status: 'requested',
      vend_attempts: purchase.vendAttempts + 1,
    },
  )
  if (!claimed) return null
  await deps.store.addEvent(claimed, 'vend_requested')
  const ref = await deps.store.meterRef(claimed.meterId)
  if (!ref) {
    return recordOutcome(
      deps,
      claimed,
      {
        state: 'failed',
        reason: 'The meter is no longer set up for prepaid vending.',
        providerReference: null,
      },
      'requested',
    )
  }
  let outcome: Awaited<ReturnType<VendingProvider['vend']>>
  try {
    outcome = await deps.vending.vend({
      meter: ref,
      amount: claimed.amount,
      reference: claimed.reference,
      idempotencyKey: claimed.idempotencyKey,
    })
  } catch {
    // A timeout or dropped connection: the provider may or may not have issued a token.
    outcome = { state: 'unknown', providerReference: null }
  }
  return recordOutcome(deps, claimed, outcome, 'requested')
}

/** Handles the payment provider's signed webhook. Repeated deliveries are processed once. */
export async function handlePaymentEvent(
  deps: Deps,
  event: PaymentEvent,
): Promise<{ ok: true; outcome: string } | Failure> {
  const purchase = await deps.store.purchaseByReference(event.reference)
  if (!(await deps.store.firstDelivery(deps.payment.key, event.eventId, purchase)))
    return { ok: true, outcome: 'duplicate' }
  if (!purchase) return fail(404, 'unknown_reference', 'No purchase has this reference.')

  if (event.status !== 'paid') {
    const status = event.status === 'cancelled' ? 'cancelled' : 'failed'
    const updated = await deps.store.updatePurchase(
      purchase.id,
      { paymentStatus: 'awaiting_payment' },
      {
        payment_status: status,
        payment_reference: event.paymentReference,
      },
    )
    if (updated)
      await deps.store.addEvent(
        updated,
        status === 'cancelled' ? 'payment_cancelled' : 'payment_failed',
      )
    return { ok: true, outcome: status }
  }
  // A payment for less (or more) than the purchase is not treated as payment for it.
  if (Math.round(event.amount * 100) !== Math.round(purchase.amount * 100)) {
    await deps.store.addEvent(purchase, 'payment_failed', {
      reason: 'amount_mismatch',
      paid: event.amount,
    })
    return fail(409, 'amount_mismatch', 'The amount paid does not match the purchase.')
  }
  const paid = await deps.store.updatePurchase(
    purchase.id,
    { paymentStatus: 'awaiting_payment' },
    {
      payment_status: 'paid',
      paid_at: new Date().toISOString(),
      payment_reference: event.paymentReference,
    },
  )
  if (!paid) return { ok: true, outcome: 'already_handled' }
  await deps.store.addEvent(paid, 'payment_confirmed', { paymentReference: event.paymentReference })
  const after = await vendPaid(deps, paid)
  return { ok: true, outcome: after?.vendStatus ?? 'in_progress' }
}

/**
 * Settles vends whose outcome is not known, by asking the provider. Never vends again: a vend
 * that is still unknown stays unknown for people to follow up.
 */
export async function checkUncertain(
  deps: Deps,
  limit = 20,
  businessId?: string,
): Promise<{ checked: number; settled: number }> {
  const rows = await deps.store.uncertain(limit, businessId)
  let settled = 0
  for (const p of rows) {
    // Paid, but the vend never started (the server stopped in between): start it now, once.
    if (p.vendStatus === 'not_started') {
      if (p.paymentStatus === 'paid' && (await vendPaid(deps, p))) settled++
      continue
    }
    let outcome: Awaited<ReturnType<VendingProvider['status']>>
    try {
      outcome = await deps.vending.status({
        reference: p.reference,
        providerReference: p.providerReference,
      })
    } catch {
      continue
    }
    await deps.store.addEvent(p, 'status_checked', { state: outcome.state })
    if (outcome.state === 'unknown') {
      if (p.vendStatus === 'requested') await recordOutcome(deps, p, outcome, 'requested')
      continue
    }
    const updated = await recordOutcome(deps, p, outcome, p.vendStatus)
    if (updated) settled++
  }
  return { checked: rows.length, settled }
}

/** The token for the tenant who bought it, once the provider has issued it. */
export async function tokenFor(
  deps: Pick<Deps, 'store' | 'tokenKey'>,
  caller: Caller,
  purchaseId: string,
): Promise<{ ok: true; purchase: Purchase; token: string | null } | Failure> {
  const purchase = await deps.store.purchase(purchaseId)
  if (!purchase || !caller.customerId || purchase.customerId !== caller.customerId)
    return fail(404, 'not_found', 'This purchase could not be found.')
  if (purchase.vendStatus !== 'issued') return { ok: true, purchase, token: null }
  const ciphertext = await deps.store.tokenCiphertext(purchase.id)
  if (!ciphertext) return { ok: true, purchase, token: null }
  const { token } = decryptSecrets(ciphertext, deps.tokenKey, purchase.id) as { token: string }
  return { ok: true, purchase, token }
}

/** Asks the provider for the same token again (never a new vend), and records that it did. */
export async function reprint(
  deps: Deps,
  caller: Caller,
  purchaseId: string,
): Promise<{ ok: true; token: string } | Failure> {
  const purchase = await deps.store.purchase(purchaseId)
  if (!purchase || !caller.customerId || purchase.customerId !== caller.customerId)
    return fail(404, 'not_found', 'This purchase could not be found.')
  if (purchase.vendStatus !== 'issued')
    return fail(409, 'not_issued', 'No token has been issued for this purchase.')
  const r = await deps.vending.reprint({
    reference: purchase.reference,
    providerReference: purchase.providerReference,
  })
  if (!r.ok) return fail(r.retryable ? 503 : 409, 'reprint_failed', r.reason)
  await deps.store.countReprint(purchase.id)
  await deps.store.addEvent(purchase, 'token_reprinted', {}, caller.profileId)
  return { ok: true, token: r.token.replace(/\s+/g, '') }
}
