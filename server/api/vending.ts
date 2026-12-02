import type { SupabaseClient } from '@supabase/supabase-js'
import { encryptionKey } from '../../api/_lib/integrations/crypto.js'
import {
  adminClient,
  clientAddress,
  isCronRequest,
  json,
  RATE_LIMITS,
  readEnv,
  signedInCaller,
  staffCaller,
  tooManyRequests,
  withinRateLimit,
  type ServerEnv,
} from '../../api/_lib/server.js'
import {
  checkUncertain,
  handlePaymentEvent,
  MAX_PURCHASE,
  MIN_PURCHASE,
  quote,
  reprint,
  startPurchase,
  tokenFor,
  type Caller,
  type Deps,
  type VendingStore,
} from '../../api/_lib/vending/engine.js'
import { vendingSetup, type VendingSetup } from '../../api/_lib/vending/providers.js'
import { customerIdFor, supabaseVendingStore } from '../../api/_lib/vending/store.js'

/**
 * /api/vending/* — prepaid electricity purchases (docs/VENDING.md).
 *
 * Until a certified vending provider and a payment provider are configured, every purchase
 * endpoint answers 503 "vending_not_configured". Umbane never makes up a token.
 */

export interface VendingContext {
  env: ServerEnv
  setup: VendingSetup
  db: () => SupabaseClient
  store?: (db: SupabaseClient) => VendingStore
}

const notConfigured = (setup: VendingSetup) =>
  json({ error: 'vending_not_configured', missing: setup.missing }, 503)

function depsFor(ctx: VendingContext, db: SupabaseClient): Deps | null {
  const key = encryptionKey(ctx.env.integrationsKey)
  if (!ctx.setup.vending || !ctx.setup.payment || !key || !ctx.env.appUrl) return null
  return {
    store: (ctx.store ?? supabaseVendingStore)(db),
    vending: ctx.setup.vending,
    payment: ctx.setup.payment,
    tokenKey: key,
    appUrl: ctx.env.appUrl,
  }
}

async function tenant(db: SupabaseClient, request: Request): Promise<Caller | null> {
  const who = await signedInCaller(db, request)
  if (!who) return null
  return {
    profileId: who.id,
    businessId: who.businessId,
    customerId: await customerIdFor(db, who.id, who.businessId),
  }
}

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = await request.json()
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const result = (r: { ok: boolean; status?: number } & Record<string, unknown>) => {
  if (r.ok) return json(Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'ok')))
  return json({ error: r.error, message: r.message }, r.status ?? 400)
}

export function createVendingHandlers(ctx: VendingContext) {
  /** Shared start for tenant calls: database settings, sign-in, rate limit, providers. */
  async function begin(
    request: Request,
    limitKey: string,
  ): Promise<{ response: Response } | { db: SupabaseClient; caller: Caller }> {
    if (!ctx.env.supabaseUrl || !ctx.env.serviceKey) return { response: notConfigured(ctx.setup) }
    const db = ctx.db()
    const caller = await tenant(db, request)
    if (!caller) return { response: json({ error: 'unauthorized' }, 401) }
    if (
      !(await withinRateLimit(db, `vending:${limitKey}:${caller.profileId}`, RATE_LIMITS.vending))
    )
      return { response: tooManyRequests() }
    return { db, caller }
  }

  return {
    /** GET /api/vending/config — whether buying is possible, and the purchase limits. */
    config: {
      async GET(request: Request) {
        const started = await begin(request, 'config')
        if ('response' in started) {
          return started.response.status === 503
            ? json({
                available: false,
                missing: ctx.setup.missing,
                min: MIN_PURCHASE,
                max: MAX_PURCHASE,
              })
            : started.response
        }
        return json({
          available: ctx.setup.missing.length === 0,
          missing: ctx.setup.missing,
          min: MIN_PURCHASE,
          max: MAX_PURCHASE,
        })
      },
    },

    /** POST /api/vending/quote { meterId, amount } */
    quote: {
      async POST(request: Request) {
        const started = await begin(request, 'quote')
        if ('response' in started) return started.response
        const deps = depsFor(ctx, started.db)
        if (!deps) return notConfigured(ctx.setup)
        const b = await body(request)
        return result(
          await quote(deps, started.caller, { meterId: String(b.meterId ?? ''), amount: b.amount }),
        )
      },
    },

    /** POST /api/vending/purchase { meterId, amount, idempotencyKey } — returns the checkout address. */
    purchase: {
      async POST(request: Request) {
        const started = await begin(request, 'purchase')
        if ('response' in started) return started.response
        const deps = depsFor(ctx, started.db)
        if (!deps) return notConfigured(ctx.setup)
        const b = await body(request)
        return result(
          await startPurchase(deps, started.caller, {
            meterId: String(b.meterId ?? ''),
            amount: b.amount,
            idempotencyKey: b.idempotencyKey,
            buyerEmail: null,
          }),
        )
      },
    },

    /** GET /api/vending/status?purchase=<id> — the purchase and, once issued, its token. */
    status: {
      async GET(request: Request) {
        const started = await begin(request, 'status')
        if ('response' in started) return started.response
        const key = encryptionKey(ctx.env.integrationsKey)
        if (!key) return notConfigured(ctx.setup)
        const id = new URL(request.url).searchParams.get('purchase') ?? ''
        if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'bad_request' }, 400)
        const store = (ctx.store ?? supabaseVendingStore)(started.db)
        const r = await tokenFor({ store, tokenKey: key }, started.caller, id)
        if (!r.ok) return result(r)
        const p = r.purchase
        return json({
          id: p.id,
          reference: p.reference,
          amount: p.amount,
          units: p.unitsKwh,
          paymentStatus: p.paymentStatus,
          vendStatus: p.vendStatus,
          failureReason: p.failureReason,
          token: r.token,
        })
      },
    },

    /** POST /api/vending/reprint { purchaseId } — the same token again, from the provider. */
    reprint: {
      async POST(request: Request) {
        const started = await begin(request, 'reprint')
        if ('response' in started) return started.response
        const deps = depsFor(ctx, started.db)
        if (!deps) return notConfigured(ctx.setup)
        const b = await body(request)
        return result(await reprint(deps, started.caller, String(b.purchaseId ?? '')))
      },
    },

    /** POST /api/vending/webhook — the payment provider's signed notification. */
    webhook: {
      async POST(request: Request) {
        if (!ctx.env.supabaseUrl || !ctx.env.serviceKey) return notConfigured(ctx.setup)
        const db = ctx.db()
        if (
          !(await withinRateLimit(
            db,
            `vending:webhook:${clientAddress(request)}`,
            RATE_LIMITS.webhook,
          ))
        )
          return tooManyRequests()
        const deps = depsFor(ctx, db)
        if (!deps) return notConfigured(ctx.setup)
        const parsed = await deps.payment.parseWebhook(request)
        if (!parsed.ok) return json({ error: 'invalid_signature' }, 401)
        return result(await handlePaymentEvent(deps, parsed.event))
      },
    },

    /**
     * POST /api/vending/check — managers ask the provider about their business's vends with no
     * certain outcome. GET with the cron secret does the same for every business.
     */
    check: {
      async GET(request: Request) {
        if (!isCronRequest(request, ctx.env.cronSecret)) return json({ error: 'unauthorized' }, 401)
        if (!ctx.env.supabaseUrl || !ctx.env.serviceKey) return notConfigured(ctx.setup)
        const deps = depsFor(ctx, ctx.db())
        if (!deps) return notConfigured(ctx.setup)
        return json(await checkUncertain(deps, 50))
      },
      async POST(request: Request) {
        if (!ctx.env.supabaseUrl || !ctx.env.serviceKey) return notConfigured(ctx.setup)
        const db = ctx.db()
        const staff = await staffCaller(db, request)
        if (!staff || (staff.role !== 'administrator' && staff.role !== 'manager'))
          return json({ error: 'forbidden' }, 403)
        if (!(await withinRateLimit(db, `vending:check:${staff.id}`, RATE_LIMITS.vending)))
          return tooManyRequests()
        const deps = depsFor(ctx, db)
        if (!deps) return notConfigured(ctx.setup)
        return json(await checkUncertain(deps, 20, staff.businessId))
      },
    },
  }
}

let handlers: ReturnType<typeof createVendingHandlers> | null = null
const live = () => {
  if (!handlers) {
    const env = readEnv()
    handlers = createVendingHandlers({ env, setup: vendingSetup(), db: () => adminClient(env) })
  }
  return handlers
}

type Name = keyof ReturnType<typeof createVendingHandlers>
const route = (name: Name, methods: ('GET' | 'POST')[]) =>
  Object.fromEntries(
    methods.map((m) => [
      m,
      (request: Request) =>
        (live()[name] as Partial<Record<'GET' | 'POST', (r: Request) => Promise<Response>>>)[m]!(
          request,
        ),
    ]),
  ) as Partial<Record<'GET' | 'POST', (request: Request) => Promise<Response>>>

export const vendingRoutes = {
  '/api/vending/config': route('config', ['GET']),
  '/api/vending/quote': route('quote', ['POST']),
  '/api/vending/purchase': route('purchase', ['POST']),
  '/api/vending/status': route('status', ['GET']),
  '/api/vending/reprint': route('reprint', ['POST']),
  '/api/vending/webhook': route('webhook', ['POST']),
  '/api/vending/check': route('check', ['GET', 'POST']),
}
