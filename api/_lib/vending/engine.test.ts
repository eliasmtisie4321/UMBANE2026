import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkUncertain,
  handlePaymentEvent,
  quote,
  reprint,
  startPurchase,
  tokenFor,
  vendPaid,
  type BuyableMeter,
  type Caller,
  type Deps,
  type Purchase,
  type VendingStore,
} from './engine'
import { vendingSetup, VENDING_PROVIDERS, PAYMENT_PROVIDERS } from './providers'
import type { PaymentProvider, Quote, VendOutcome, VendingProvider } from './types'

// Test doubles only. These never ship: providers.ts registers no provider at all.

const TOKEN = '12345678901234567890'
const KEY = 'k'.repeat(32)
const tenant: Caller = { profileId: 'p1', businessId: 'b1', customerId: 'c1' }
const ref = {
  stsMeterNumber: '01234567890',
  supplyGroupCode: '123456',
  keyRevision: 1,
  tariffIndex: '01',
}

const q: Quote = {
  amount: 100,
  currency: 'ZAR',
  units: 40,
  energyCharge: 86.96,
  fixedCharges: 0,
  debtRecovery: 0,
  vat: 13.04,
  expiresAt: null,
  providerQuoteId: null,
}

function memoryStore(meter: Partial<BuyableMeter> | null = {}) {
  const purchases = new Map<string, Purchase>()
  const events: { id: string; event: string }[] = []
  const tokens = new Map<string, { ciphertext: string; lastFour: string; reprints: number }>()
  const deliveries = new Set<string>()
  let n = 0
  const snake: Record<string, keyof Purchase> = {
    payment_status: 'paymentStatus',
    vend_status: 'vendStatus',
    provider_reference: 'providerReference',
    units_kwh: 'unitsKwh',
    failure_reason: 'failureReason',
    vend_attempts: 'vendAttempts',
  }
  const store: VendingStore = {
    buyableMeter: async (caller, meterId) =>
      meter === null || meterId !== 'm1'
        ? null
        : {
            meterId: 'm1',
            businessId: 'b1',
            customerId: caller.customerId!,
            occupancyId: 'o1',
            status: 'active',
            paymentMode: 'prepaid',
            ref,
            supplyGroupActive: true,
            tariffActive: true,
            ...meter,
          },
    meterRef: async () => ref,
    purchaseByKey: async (b, k) =>
      [...purchases.values()].find((p) => p.businessId === b && p.idempotencyKey === k) ?? null,
    purchaseByReference: async (r) =>
      [...purchases.values()].find((p) => p.reference === r) ?? null,
    purchase: async (id) => purchases.get(id) ?? null,
    createPurchase: async (p) => {
      const row: Purchase = {
        id: `00000000-0000-4000-8000-00000000000${++n}`,
        businessId: p.businessId,
        reference: p.reference,
        meterId: p.meterId,
        customerId: p.customerId,
        idempotencyKey: p.idempotencyKey,
        amount: p.amount,
        paymentStatus: 'awaiting_payment',
        vendStatus: 'not_started',
        providerReference: null,
        unitsKwh: p.quote.units,
        failureReason: null,
        vendAttempts: 0,
        createdAt: new Date().toISOString(),
      }
      purchases.set(row.id, row)
      return { ...row }
    },
    updatePurchase: async (id, where, patch) => {
      const row = purchases.get(id)
      if (!row) return null
      for (const [k, v] of Object.entries(where)) if (row[k as keyof Purchase] !== v) return null
      for (const [k, v] of Object.entries(patch))
        if (snake[k]) (row as unknown as Record<string, unknown>)[snake[k]] = v
      return { ...row }
    },
    addEvent: async (p, event) => {
      events.push({ id: p.id, event })
    },
    saveToken: async (p, ciphertext, lastFour) => {
      tokens.set(p.id, { ciphertext, lastFour, reprints: 0 })
    },
    tokenCiphertext: async (id) => tokens.get(id)?.ciphertext ?? null,
    countReprint: async (id) => {
      tokens.get(id)!.reprints++
    },
    firstDelivery: async (provider, eventId) => {
      const k = `${provider}:${eventId}`
      if (deliveries.has(k)) return false
      deliveries.add(k)
      return true
    },
    uncertain: async () =>
      [...purchases.values()].filter(
        (p) =>
          ['requested', 'unknown'].includes(p.vendStatus) ||
          (p.paymentStatus === 'paid' && p.vendStatus === 'not_started'),
      ),
  }
  return { store, purchases, events, tokens }
}

function fakeVending(outcome: () => Promise<VendOutcome>): VendingProvider {
  return {
    key: 'test-vend',
    checkMeter: vi.fn(async () => ({ ok: true as const })),
    quote: vi.fn(async () => ({ ok: true as const, quote: q })),
    vend: vi.fn(outcome),
    status: vi.fn(async () => ({ state: 'unknown' as const, providerReference: null })),
    reprint: vi.fn(async () => ({ ok: true as const, token: TOKEN })),
  }
}

const fakePayment = (): PaymentProvider => ({
  key: 'test-pay',
  createCheckout: vi.fn(async () => ({
    ok: true as const,
    checkoutUrl: 'https://pay.example/c/1',
    paymentReference: 'pay-1',
  })),
  parseWebhook: vi.fn(async () => ({ ok: false as const })),
})

const issued = async (): Promise<VendOutcome> => ({
  state: 'issued',
  token: TOKEN,
  units: 40,
  providerReference: 'pr-1',
})

let mem: ReturnType<typeof memoryStore>
let deps: Deps

function setup(
  outcome: () => Promise<VendOutcome> = issued,
  meter: Partial<BuyableMeter> | null = {},
) {
  mem = memoryStore(meter)
  deps = {
    store: mem.store,
    vending: fakeVending(outcome),
    payment: fakePayment(),
    tokenKey: Buffer.from(KEY),
    appUrl: 'https://app.example/',
    newReference: () => `VND-${String(mem.purchases.size + 1).padStart(10, '0')}`,
  }
}

const buy = (key = 'a'.repeat(20), amount: unknown = 100) =>
  startPurchase(deps, tenant, { meterId: 'm1', amount, idempotencyKey: key, buyerEmail: null })

const paid = (reference: string, eventId = 'ev-1', amount = 100) =>
  handlePaymentEvent(deps, {
    eventId,
    reference,
    status: 'paid',
    amount,
    paymentReference: 'pay-1',
  })

beforeEach(() => setup())

describe('providers', () => {
  it('ships with no vending or payment provider, and says what is missing', () => {
    expect(Object.keys(VENDING_PROVIDERS)).toEqual([])
    expect(Object.keys(PAYMENT_PROVIDERS)).toEqual([])
    const s = vendingSetup({ VENDING_PROVIDER: 'anything', PAYMENT_PROVIDER: 'anything' })
    expect(s.vending).toBeNull()
    expect(s.payment).toBeNull()
    expect(s.missing).toHaveLength(4)
  })
})

describe('quote and purchase', () => {
  it('only tenants may buy, within the amount limits', async () => {
    expect(
      await quote(deps, { ...tenant, customerId: null }, { meterId: 'm1', amount: 100 }),
    ).toMatchObject({ status: 403 })
    expect(await quote(deps, tenant, { meterId: 'm1', amount: 5 })).toMatchObject({
      error: 'bad_amount',
    })
    expect(await quote(deps, tenant, { meterId: 'm1', amount: 10.005 })).toMatchObject({
      error: 'bad_amount',
    })
    expect(await quote(deps, tenant, { meterId: 'm1', amount: 100 })).toMatchObject({
      ok: true,
      quote: q,
    })
  })

  it('refuses meters the tenant may not buy for, or that are not ready', async () => {
    expect(await quote(deps, tenant, { meterId: 'other', amount: 100 })).toMatchObject({
      status: 404,
    })
    setup(issued, { paymentMode: 'credit' })
    expect(await quote(deps, tenant, { meterId: 'm1', amount: 100 })).toMatchObject({
      error: 'meter_not_prepaid',
    })
    setup(issued, { tariffActive: false })
    expect(await quote(deps, tenant, { meterId: 'm1', amount: 100 })).toMatchObject({
      error: 'meter_not_ready',
    })
    setup(issued, { status: 'decommissioned' })
    expect(await quote(deps, tenant, { meterId: 'm1', amount: 100 })).toMatchObject({
      error: 'meter_not_active',
    })
  })

  it('starts one checkout per request key, and never vends before payment', async () => {
    const first = await buy()
    expect(first).toMatchObject({ ok: true, checkoutUrl: 'https://pay.example/c/1' })
    const again = await buy()
    expect(again).toMatchObject({ ok: true, checkoutUrl: null })
    expect(mem.purchases.size).toBe(1)
    expect(deps.payment.createCheckout).toHaveBeenCalledTimes(1)
    expect(deps.vending.vend).not.toHaveBeenCalled()
    expect(await buy('a'.repeat(20), 200)).toMatchObject({ error: 'key_reused' })
  })
})

describe('payment webhook and vending', () => {
  it('vends once when paid, and stores the token encrypted', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    expect(await paid(r.reference)).toEqual({ ok: true, outcome: 'issued' })
    const p = mem.purchases.get(r.purchaseId)!
    expect(p).toMatchObject({ paymentStatus: 'paid', vendStatus: 'issued', vendAttempts: 1 })
    const stored = mem.tokens.get(p.id)!
    expect(stored.ciphertext).toMatch(/^v1\./)
    expect(stored.ciphertext).not.toContain(TOKEN)
    expect(stored.lastFour).toBe('7890')
    expect(await tokenFor(deps, tenant, p.id)).toMatchObject({ ok: true, token: TOKEN })
  })

  it('ignores a repeated webhook and a second payment event for the same purchase', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    await paid(r.reference)
    expect(await paid(r.reference)).toEqual({ ok: true, outcome: 'duplicate' })
    expect(await paid(r.reference, 'ev-2')).toEqual({ ok: true, outcome: 'already_handled' })
    expect(deps.vending.vend).toHaveBeenCalledTimes(1)
  })

  it('does not vend when the amount paid is different', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    expect(await paid(r.reference, 'ev-1', 50)).toMatchObject({ error: 'amount_mismatch' })
    expect(mem.purchases.get(r.purchaseId)!.paymentStatus).toBe('awaiting_payment')
    expect(deps.vending.vend).not.toHaveBeenCalled()
  })

  it('records failed and cancelled payments without vending', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    await handlePaymentEvent(deps, {
      eventId: 'x',
      reference: r.reference,
      status: 'cancelled',
      amount: 100,
      paymentReference: 'p',
    })
    expect(mem.purchases.get(r.purchaseId)!.paymentStatus).toBe('cancelled')
    expect(deps.vending.vend).not.toHaveBeenCalled()
  })

  it('marks a timed-out vend unknown, then settles it by status only — never a second vend', async () => {
    setup(async () => {
      throw new Error('timeout')
    })
    const r = await buy()
    if (!r.ok) throw new Error()
    expect(await paid(r.reference)).toEqual({ ok: true, outcome: 'unknown' })
    expect(await tokenFor(deps, tenant, r.purchaseId)).toMatchObject({ token: null })

    await checkUncertain(deps)
    expect(mem.purchases.get(r.purchaseId)!.vendStatus).toBe('unknown')

    vi.mocked(deps.vending.status).mockResolvedValueOnce({
      state: 'issued',
      token: TOKEN,
      units: 40,
      providerReference: 'pr-9',
    })
    expect(await checkUncertain(deps)).toEqual({ checked: 1, settled: 1 })
    expect(mem.purchases.get(r.purchaseId)!.vendStatus).toBe('issued')
    expect(deps.vending.vend).toHaveBeenCalledTimes(1)
  })

  it('refuses a "token" that is not a 20-digit STS token', async () => {
    setup(async () => ({ state: 'issued', token: 'FAKE', units: 1, providerReference: null }))
    const r = await buy()
    if (!r.ok) throw new Error()
    await paid(r.reference)
    expect(mem.purchases.get(r.purchaseId)!.vendStatus).toBe('unknown')
    expect(mem.tokens.size).toBe(0)
  })

  it('records a vend the provider refused', async () => {
    setup(async () => ({ state: 'failed', reason: 'Meter blocked', providerReference: null }))
    const r = await buy()
    if (!r.ok) throw new Error()
    await paid(r.reference)
    expect(mem.purchases.get(r.purchaseId)!).toMatchObject({
      vendStatus: 'failed',
      failureReason: 'Meter blocked',
    })
  })

  it('starts a paid purchase that was never vended', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    mem.purchases.get(r.purchaseId)!.paymentStatus = 'paid'
    expect(await checkUncertain(deps)).toEqual({ checked: 1, settled: 1 })
    expect(mem.purchases.get(r.purchaseId)!.vendStatus).toBe('issued')
  })

  it('does not vend a purchase that is not paid', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    await vendPaid(deps, mem.purchases.get(r.purchaseId)!)
    expect(deps.vending.vend).not.toHaveBeenCalled()
  })
})

describe('tokens', () => {
  it('only the buyer sees or reprints the token', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    await paid(r.reference)
    const other = { ...tenant, customerId: 'c2' }
    expect(await tokenFor(deps, other, r.purchaseId)).toMatchObject({ status: 404 })
    expect(await reprint(deps, other, r.purchaseId)).toMatchObject({ status: 404 })
    expect(await reprint(deps, tenant, r.purchaseId)).toEqual({ ok: true, token: TOKEN })
    expect(mem.tokens.get(r.purchaseId)!.reprints).toBe(1)
    expect(deps.vending.vend).toHaveBeenCalledTimes(1)
  })

  it('cannot reprint before a token is issued', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    expect(await reprint(deps, tenant, r.purchaseId)).toMatchObject({ error: 'not_issued' })
  })

  it('a token cannot be decrypted with another purchase id', async () => {
    const r = await buy()
    if (!r.ok) throw new Error()
    await paid(r.reference)
    const ciphertext = mem.tokens.get(r.purchaseId)!.ciphertext
    const { decryptSecrets } = await import('../integrations/crypto')
    expect(() => decryptSecrets(ciphertext, Buffer.from(KEY), 'another-id')).toThrow()
  })
})
