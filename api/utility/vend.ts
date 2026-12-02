import { createCipheriv, randomBytes } from 'node:crypto'
import { adminClient, json, readEnv, signedInCaller } from '../_lib/server.js'

type Block = { units_up_to: number | null; rate: number }
type Tariff = {
  id: string; meter_type: 'electricity' | 'water'; pricing_model: 'flat' | 'stepped'
  flat_rate: number | null; vat_rate: number; vat_inclusive: boolean
  fixed_monthly_charge: number; free_basic_units: number
}
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

function encryptToken(token: string, encodedKey: string) {
  const key = Buffer.from(encodedKey, 'base64')
  if (key.length !== 32) throw new Error('invalid_token_encryption_key')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.')
}

function unitsFor(amount: number, tariff: Tariff, blocks: Block[]) {
  if (tariff.pricing_model === 'flat') {
    if (!tariff.flat_rate || tariff.flat_rate <= 0) throw new Error('invalid_flat_tariff')
    return Number((amount / tariff.flat_rate).toFixed(3))
  }
  if (!blocks.length) throw new Error('tariff_blocks_missing')
  let remaining = amount
  let units = 0
  let previousLimit = 0
  for (const block of blocks) {
    const capacity = block.units_up_to === null ? Infinity : block.units_up_to - previousLimit
    const affordable = Math.min(capacity, remaining / block.rate)
    units += affordable
    remaining -= affordable * block.rate
    if (block.units_up_to !== null) previousLimit = block.units_up_to
    if (remaining <= 0.000001) break
  }
  return Number(units.toFixed(3))
}

/**
 * POST /api/utility/vend
 * This route deliberately refuses to vend until an accredited gateway adapter and token
 * encryption key are configured. STS token generation is never implemented in Umbane.
 */
export async function POST(request: Request) {
  const env = readEnv()
  if (!env.supabaseUrl || !env.serviceKey) return json({ error: 'not_configured' }, 503)
  const db = adminClient(env)
  const caller = await signedInCaller(db, request)
  if (!caller) return json({ error: 'unauthorized' }, 401)

  let body: { meterNumber?: unknown; amount?: unknown; idempotencyKey?: unknown }
  try { body = await request.json() as typeof body } catch { return json({ error: 'bad_request' }, 400) }
  const meterNumber = typeof body.meterNumber === 'string' ? body.meterNumber.trim() : ''
  const amount = Number(body.amount)
  const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : ''
  if (!meterNumber || meterNumber.length > 40 || !Number.isFinite(amount) ||
      amount < 5 || amount > 10000 || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    return json({ error: 'invalid_vend_request' }, 422)
  }

  const profile = await db.from('profiles').select('role').eq('id', caller.id).single()
  const role = profile.data?.role as string | undefined
  if (!role || !['administrator', 'manager', 'staff', 'client'].includes(role))
    return json({ error: 'forbidden' }, 403)

  const meterQuery = await db.from('utility_meters').select(
    'id,business_id,customer_id,meter_number,meter_type,sgc,key_revision_number,tariff_index,status'
  ).eq('business_id', caller.businessId).eq('meter_number', meterNumber).maybeSingle()
  const meter = meterQuery.data
  if (meterQuery.error || !meter) return json({ error: 'meter_not_found' }, 404)
  if (meter.status !== 'active') return json({ error: 'meter_not_active' }, 409)
  if (role === 'client') {
    const customer = await db.from('customers').select('id').eq('id', meter.customer_id)
      .eq('profile_id', caller.id).maybeSingle()
    if (!customer.data) return json({ error: 'forbidden' }, 403)
  }

  const assignment = await db.from('utility_meter_tariffs').select('tariff_id')
    .eq('business_id', caller.businessId).eq('meter_id', meter.id).is('effective_to', null)
    .order('effective_from', { ascending: false }).limit(1).maybeSingle()
  if (!assignment.data) return json({ error: 'meter_tariff_not_assigned' }, 409)
  const tariffResult = await db.from('utility_tariffs').select(
    'id,meter_type,pricing_model,flat_rate,vat_rate,vat_inclusive,fixed_monthly_charge,free_basic_units'
  ).eq('id', assignment.data.tariff_id).eq('business_id', caller.businessId)
    .eq('is_active', true).single()
  const tariff = tariffResult.data as Tariff | null
  if (tariffResult.error || !tariff || tariff.meter_type !== meter.meter_type)
    return json({ error: 'tariff_unavailable' }, 409)
  const blockResult = await db.from('utility_tariff_blocks').select('units_up_to,rate')
    .eq('business_id', caller.businessId).eq('tariff_id', tariff.id).order('block_order')
  if (blockResult.error) return json({ error: 'tariff_unavailable' }, 500)
  const blocks = (blockResult.data ?? []) as Block[]

  const debtsResult = await db.from('utility_debts').select('id,outstanding_amount,recovery_percent')
    .eq('business_id', caller.businessId).eq('meter_id', meter.id).eq('status', 'open')
    .gt('outstanding_amount', 0)
  if (debtsResult.error) return json({ error: 'debt_lookup_failed' }, 500)
  const debtRows = debtsResult.data ?? []
  const recoveryPercent = Math.max(0, ...debtRows.map((d) => Number(d.recovery_percent)))
  const debtRecovery = money(Math.min(
    debtRows.reduce((sum, d) => sum + Number(d.outstanding_amount), 0),
    amount * recoveryPercent / 100,
  ))
  const fixedCharge = Number(tariff.fixed_monthly_charge)
  const netBeforeVat = Math.max(0, amount - debtRecovery - fixedCharge)
  const vat = tariff.vat_inclusive
    ? money(netBeforeVat * Number(tariff.vat_rate) / (1 + Number(tariff.vat_rate)))
    : money(netBeforeVat * Number(tariff.vat_rate))
  const vendableAmount = money(Math.max(0, tariff.vat_inclusive ? netBeforeVat : netBeforeVat + vat))
  let units: number
  try { units = unitsFor(vendableAmount, tariff, blocks) }
  catch (error) { return json({ error: (error as Error).message }, 409) }

  // A real vend is a financial commitment. Do not create a pending vend or call a guessed API
  // contract until the accredited provider's protocol, idempotency and reconciliation rules exist.
  const gatewayUrl = process.env.STS_VENDING_GATEWAY_URL
  const gatewayKey = process.env.STS_VENDING_GATEWAY_KEY
  const encryptionKey = process.env.STS_TOKEN_ENCRYPTION_KEY
  if (!gatewayUrl || !gatewayKey || !encryptionKey) {
    return json({
      error: 'vending_provider_not_configured',
      message: 'Meter and tariff validated. Configure an accredited STS gateway adapter and token encryption key before vending.',
      calculation: {
        requestedAmount: money(amount), debtRecovery, fixedCharge, vatAmount: vat,
        vendableAmount, estimatedUnits: units, unit: meter.meter_type === 'electricity' ? 'kWh' : 'kL',
      },
    }, 503)
  }
  // Provider-specific request/response mapping must be implemented from the selected gateway's
  // official API specification. Never POST an assumed schema to a live vending provider.
  try { encryptToken('00000000000000000000', encryptionKey) } catch {
    return json({ error: 'invalid_token_encryption_key' }, 503)
  }
  return json({
    error: 'gateway_adapter_required',
    message: 'The gateway credentials exist, but the provider-specific accredited adapter has not been installed.',
    calculation: { requestedAmount: money(amount), debtRecovery, fixedCharge, vatAmount: vat,
      vendableAmount, estimatedUnits: units, unit: meter.meter_type === 'electricity' ? 'kWh' : 'kL' },
  }, 503)
}
