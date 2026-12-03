import { guarded, mapReadError, num, type DbClient } from './db'
import type { ServerApi } from './messages'
import { getSupabase } from './supabase'
import type { AppError, Result } from '@/types/api'
import { err, ok } from '@/utils/result'

/** Prepaid electricity purchases (docs/VENDING.md). Tokens only ever come from the server. */

export type PaymentStatus = 'awaiting_payment' | 'paid' | 'failed' | 'cancelled' | 'refunded'
export type VendStatus = 'not_started' | 'requested' | 'issued' | 'failed' | 'unknown'

export interface VendingConfig {
  available: boolean
  missing: string[]
  min: number
  max: number
}

export interface VendQuote {
  amount: number
  units: number
  energyCharge: number
  fixedCharges: number
  debtRecovery: number
  vat: number
}

export interface PurchaseRow {
  id: string
  reference: string
  createdAt: string
  amount: number
  units: number | null
  paymentStatus: PaymentStatus
  vendStatus: VendStatus
  failureReason: string | null
  meterNumber: string
  customerName: string | null
}

export interface PurchaseStatus {
  id: string
  reference: string
  amount: number
  units: number | null
  paymentStatus: PaymentStatus
  vendStatus: VendStatus
  failureReason: string | null
  token: string | null
}

export interface BuyableMeter {
  id: string
  label: string
}

type Row = Record<string, unknown>

/** One plain-language status for a purchase, combining payment and vending. */
export function purchaseState(p: { paymentStatus: PaymentStatus; vendStatus: VendStatus }): {
  label: string
  tone: 'success' | 'warning' | 'error' | 'neutral'
} {
  if (p.vendStatus === 'issued') return { label: 'Token issued', tone: 'success' }
  if (p.paymentStatus === 'refunded') return { label: 'Refunded', tone: 'neutral' }
  if (p.paymentStatus === 'cancelled') return { label: 'Payment cancelled', tone: 'neutral' }
  if (p.paymentStatus === 'failed') return { label: 'Payment failed', tone: 'error' }
  if (p.paymentStatus === 'awaiting_payment') return { label: 'Awaiting payment', tone: 'warning' }
  if (p.vendStatus === 'failed') return { label: 'Paid, token not issued', tone: 'error' }
  if (p.vendStatus === 'unknown') return { label: 'Paid, checking with provider', tone: 'warning' }
  return { label: 'Paid, token on its way', tone: 'warning' }
}

/** Groups a 20-digit token in fours, as printed on vouchers. */
export const formatToken = (token: string) => token.replace(/(\d{4})(?=\d)/g, '$1 ')

const fromPurchase = (r: Row): PurchaseRow => {
  const meter = r.electricity_meters as Row | null
  const customer = r.customers as Row | null
  return {
    id: String(r.id),
    reference: String(r.reference),
    createdAt: String(r.created_at),
    amount: num(r.amount),
    units: r.units_kwh === null || r.units_kwh === undefined ? null : num(r.units_kwh),
    paymentStatus: r.payment_status as PaymentStatus,
    vendStatus: r.vend_status as VendStatus,
    failureReason: (r.failure_reason as string | null) ?? null,
    meterNumber: String(meter?.sts_meter_number ?? meter?.serial_number ?? ''),
    customerName: (customer?.name as string | undefined) ?? null,
  }
}

/** Purchases the signed-in person may see: their own (tenants) or the business's (managers). */
export const listPurchases = (client?: DbClient) =>
  guarded<PurchaseRow[]>('Purchases', client, async (c) => {
    const { data, error } = await c
      .from('vend_purchases')
      .select(
        'id, reference, created_at, amount, units_kwh, payment_status, vend_status, failure_reason, electricity_meters(serial_number, sts_meter_number), customers(name)',
      )
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) return err(mapReadError(error, 'Purchases'))
    return ok(((data ?? []) as Row[]).map(fromPurchase))
  })

/** The tenant's prepaid meters (row level security limits these to their own). */
export const listBuyableMeters = (client?: DbClient) =>
  guarded<BuyableMeter[]>('Meters', client, async (c) => {
    const { data, error } = await c
      .from('electricity_meters')
      .select('id, serial_number, sts_meter_number, properties(name, address)')
      .eq('payment_mode', 'prepaid')
      .eq('status', 'active')
      .order('serial_number')
    if (error) return err(mapReadError(error, 'Meters'))
    return ok(
      ((data ?? []) as Row[]).map((r) => {
        const p = r.properties as Row | null
        const place = (p?.name as string | null) || (p?.address as string | null) || ''
        return {
          id: String(r.id),
          label: `${String(r.sts_meter_number ?? r.serial_number)}${place ? ` · ${place}` : ''}`,
        }
      }),
    )
  })

const defaultServer = (): ServerApi => ({
  token: async () => (await getSupabase().auth.getSession()).data.session?.access_token ?? null,
  fetch: (url, init) => fetch(url, init),
})

const UNREACHABLE: AppError = {
  code: 'network',
  message: 'Cannot reach the server. Check your connection and try again.',
}

async function call<T>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown },
  server: ServerApi,
): Promise<Result<T>> {
  try {
    const token = await server.token()
    if (!token) return err({ code: 'unauthenticated', message: 'Please sign in again.' })
    const res = await server.fetch(`/api/vending/${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    })
    if (!(res.headers.get('content-type') ?? '').includes('application/json'))
      return err(UNREACHABLE)
    const body = (await res.json()) as Row
    if (res.ok) return ok(body as T)
    if (body.error === 'vending_not_configured')
      return err({ code: 'conflict', message: 'Buying electricity is not available yet.' })
    if (res.status === 429)
      return err({ code: 'conflict', message: 'Too many tries. Please wait a minute.' })
    return err({
      code: 'unknown',
      message:
        typeof body.message === 'string' ? body.message : 'Something went wrong. Please try again.',
    })
  } catch {
    return err(UNREACHABLE)
  }
}

export const getVendingConfig = (server: ServerApi = defaultServer()) =>
  call<VendingConfig>('config', { method: 'GET' }, server)

export const getQuote = (meterId: string, amount: number, server: ServerApi = defaultServer()) =>
  call<{ quote: VendQuote }>('quote', { method: 'POST', body: { meterId, amount } }, server)

/** Creates the purchase and returns where to pay. The same key never creates a second purchase. */
export const startPurchase = (
  meterId: string,
  amount: number,
  idempotencyKey: string,
  server: ServerApi = defaultServer(),
) =>
  call<{ purchaseId: string; reference: string; checkoutUrl: string | null }>(
    'purchase',
    { method: 'POST', body: { meterId, amount, idempotencyKey } },
    server,
  )

export const getPurchaseStatus = (purchaseId: string, server: ServerApi = defaultServer()) =>
  call<PurchaseStatus>(
    `status?purchase=${encodeURIComponent(purchaseId)}`,
    { method: 'GET' },
    server,
  )

export const reprintToken = (purchaseId: string, server: ServerApi = defaultServer()) =>
  call<{ token: string }>('reprint', { method: 'POST', body: { purchaseId } }, server)

/** Managers: ask the provider about paid purchases whose token is not yet confirmed. */
export const checkPendingVends = (server: ServerApi = defaultServer()) =>
  call<{ checked: number; settled: number }>('check', { method: 'POST' }, server)

export const newRequestKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `buy-${crypto.randomUUID()}`
    : `buy-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
