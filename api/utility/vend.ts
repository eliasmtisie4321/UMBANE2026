import { adminClient, json, readEnv, signedInCaller } from '../_lib/server.js'

type Block = { units_up_to: number | null; rate: number }
type Tariff = {
  id: string; meter_type: 'electricity' | 'water'; pricing_model: 'flat' | 'stepped'
  flat_rate: number | null; vat_rate: number; vat_inclusive: boolean
  fixed_monthly_charge: number; free_basic_units: number
}
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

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
    if (block.rate <= 0) throw new Error('invalid_tariff_block_rate')
    const capacity = block.units_up_to === null ? Infinity : block.units_up_to - previousLimit
    const affordable = Math.min(capacity, remaining / block.rate)
    units += affordable
    remaining -= affordable * block.rate
    if (block.units_up_to !== null) previousLimit = block.units_up_to
    if (remaining <= 0.000001) break
  }
  if (remaining > 0.000001) throw new Error('tariff_blocks_incomplete')
  return Number(units.toFixed(3))
}

/**
 * POST /api/utility/vend
 *
 * DEMO ONLY: records a simulated vending transaction and returns a clearly labelled,
 * non-redeemable demo voucher reference. It does not contact a provider or generate an STS token.
 * Replace the demo adapter only after Umbane has its SGC and the required STS authorisation.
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
    'id,business_id,customer_id,meter_number,meter_type,status'
  ).eq('business_id', caller.businessId).eq('meter_number', meterNumber).maybeSingle()
  const meter = meterQuery.data
  if (meterQuery.error || !meter) return json({ error: 'meter_not_found' }, 404)
  if (meter.status !== 'active') return json({ error: 'meter_not_active' }, 409)
  if (role === 'client') {
    const customer = await db.from('customers').select('id').eq('id', meter.customer_id)
      .eq('profile_id', caller.id).maybeSingle()
    if (!customer.data) return json({ error: 'forbidden' }, 403)
  }

  // Idempotency is checked before calculation so a repeated client request cannot create
  // another demo sale. A key cannot be reused for a different meter or amount.
  const existing = await db.from('utility_vend_transactions')
    .select('id,meter_id,requested_amount,status,units,unit_label,provider_reference')
    .eq('business_id', caller.businessId).eq('idempotency_key', idempotencyKey).maybeSingle()
  if (existing.data) {
    if (existing.data.meter_id !== meter.id ||
        Number(existing.data.requested_amount) !== money(amount))
      return json({ error: 'idempotency_key_conflict' }, 409)
    return json({
      mode: 'demo', simulated: true, redeemable: false,
      transactionId: existing.data.id, status: existing.data.status,
      demoVoucher: existing.data.provider_reference,
      units: existing.data.units, unit: existing.data.unit_label,
      message: 'Demo only. This reference is not an STS token and cannot be loaded onto a meter.',
    })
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

  const debtsResult = await db.from('utility_debts').select('outstanding_amount,recovery_percent')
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

  const channel = role === 'client' ? 'customer_portal'
    : role === 'administrator' || role === 'manager' ? 'admin' : 'cashier'
  const transactionInsert = await db.from('utility_vend_transactions').insert({
    business_id: caller.businessId,
    idempotency_key: idempotencyKey,
    meter_id: meter.id,
    customer_id: meter.customer_id,
    initiated_by: caller.id,
    channel,
    requested_amount: money(amount),
    vat_amount: vat,
    fixed_charge: fixedCharge,
    debt_recovery: debtRecovery,
    vendable_amount: vendableAmount,
    units,
    unit_label: meter.meter_type === 'electricity' ? 'kWh' : 'kL',
    tariff_snapshot: { ...tariff, blocks, demo: true },
    status: 'processing',
  }).select('id').single()

  if (transactionInsert.error || !transactionInsert.data) {
    // A concurrent retry may have won the unique idempotency constraint.
    const raced = await db.from('utility_vend_transactions')
      .select('id,meter_id,requested_amount,status,units,unit_label,provider_reference')
      .eq('business_id', caller.businessId).eq('idempotency_key', idempotencyKey).maybeSingle()
    if (raced.data && raced.data.meter_id === meter.id &&
        Number(raced.data.requested_amount) === money(amount)) {
      return json({
        mode: 'demo', simulated: true, redeemable: false,
        transactionId: raced.data.id, status: raced.data.status,
        demoVoucher: raced.data.provider_reference, units: raced.data.units, unit: raced.data.unit_label,
        message: 'Demo only. This reference is not an STS token and cannot be loaded onto a meter.',
      })
    }
    return json({ error: 'transaction_create_failed' }, 500)
  }

  const transactionId = transactionInsert.data.id as string
  const demoVoucher = `DEMO-${transactionId.replace(/-/g, '').slice(0, 12).toUpperCase()}`
  const completed = await db.from('utility_vend_transactions').update({
    status: 'succeeded',
    provider_reference: demoVoucher,
    completed_at: new Date().toISOString(),
  }).eq('id', transactionId).eq('business_id', caller.businessId)
  if (completed.error) return json({ error: 'demo_transaction_update_failed', transactionId }, 500)

  await db.from('utility_vend_audit_logs').insert({
    business_id: caller.businessId,
    transaction_id: transactionId,
    actor_id: caller.id,
    action: 'vend_succeeded',
    details: { mode: 'demo', simulated: true, redeemable: false },
  })

  return json({
    mode: 'demo',
    simulated: true,
    redeemable: false,
    transactionId,
    status: 'succeeded',
    demoVoucher,
    requestedAmount: money(amount),
    debtRecovery,
    fixedCharge,
    vatAmount: vat,
    vendableAmount,
    units,
    unit: meter.meter_type === 'electricity' ? 'kWh' : 'kL',
    message: 'Demo transaction completed. This reference is not an STS token and cannot be loaded onto a meter.',
  })
}
