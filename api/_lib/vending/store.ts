import type { SupabaseClient } from '@supabase/supabase-js'
import type { BuyableMeter, Caller, Purchase, VendingStore } from './engine.js'
import type { MeterRef } from './types.js'

/**
 * The engine's reads and writes against the database, with the service-role client. Every query
 * is scoped by hand (business, customer), since the service role bypasses row level security.
 */

interface PurchaseRow {
  id: string
  business_id: string
  reference: string
  meter_id: string
  customer_id: string
  idempotency_key: string
  amount: number | string
  payment_status: Purchase['paymentStatus']
  vend_status: Purchase['vendStatus']
  provider_reference: string | null
  units_kwh: number | string | null
  failure_reason: string | null
  vend_attempts: number
  created_at: string
}

const COLUMNS =
  'id, business_id, reference, meter_id, customer_id, idempotency_key, amount, payment_status, vend_status, provider_reference, units_kwh, failure_reason, vend_attempts, created_at'

const toPurchase = (r: PurchaseRow): Purchase => ({
  id: r.id,
  businessId: r.business_id,
  reference: r.reference,
  meterId: r.meter_id,
  customerId: r.customer_id,
  idempotencyKey: r.idempotency_key,
  amount: Number(r.amount),
  paymentStatus: r.payment_status,
  vendStatus: r.vend_status,
  providerReference: r.provider_reference,
  unitsKwh: r.units_kwh === null ? null : Number(r.units_kwh),
  failureReason: r.failure_reason,
  vendAttempts: r.vend_attempts,
  createdAt: r.created_at,
})

const SNAKE: Record<string, string> = { paymentStatus: 'payment_status', vendStatus: 'vend_status' }

function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data
}

interface MeterRow {
  id: string
  business_id: string
  property_id: string
  status: string
  payment_mode: string | null
  sts_meter_number: string | null
  key_revision: number | null
  tariff_index: string | null
  supply_groups: {
    sgc: string
    status: string
    key_revision: number | null
    tariff_index: string | null
  } | null
  tariffs: { status: string } | null
  properties: { customer_id: string } | null
}

const METER_COLUMNS =
  'id, business_id, property_id, status, payment_mode, sts_meter_number, key_revision, tariff_index, supply_groups:supply_groups!meter_supply_group_fkey(sgc, status, key_revision, tariff_index), tariffs:tariffs!meter_tariff_fkey(status), properties:properties!electricity_meters_property_id_fkey(customer_id)'

const refOf = (m: MeterRow): MeterRef | null =>
  m.sts_meter_number && m.supply_groups
    ? {
        stsMeterNumber: m.sts_meter_number,
        supplyGroupCode: m.supply_groups.sgc,
        keyRevision: m.key_revision ?? m.supply_groups.key_revision,
        tariffIndex: m.tariff_index ?? m.supply_groups.tariff_index,
      }
    : null

const today = () => new Date().toISOString().slice(0, 10)

/** The tenant's customer record, if the profile belongs to one (active). */
export async function customerIdFor(db: SupabaseClient, profileId: string, businessId: string) {
  const { data, error } = await db
    .from('customers')
    .select('id')
    .eq('profile_id', profileId)
    .eq('business_id', businessId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as { id: string } | null)?.id ?? null
}

export function supabaseVendingStore(db: SupabaseClient): VendingStore {
  const one = async (query: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
    const row = must(await query) as PurchaseRow | null
    return row ? toPurchase(row) : null
  }

  return {
    async buyableMeter(caller: Caller, meterId: string): Promise<BuyableMeter | null> {
      if (!caller.customerId) return null
      const meter = must(
        await db
          .from('electricity_meters')
          .select(METER_COLUMNS)
          .eq('id', meterId)
          .eq('business_id', caller.businessId)
          .maybeSingle(),
      ) as unknown as MeterRow | null
      if (!meter) return null
      const d = today()
      const occupancy = must(
        await db
          .from('meter_occupancies')
          .select('id')
          .eq('meter_id', meterId)
          .eq('customer_id', caller.customerId)
          .eq('status', 'active')
          .lte('starts_on', d)
          .or(`ends_on.is.null,ends_on.gte.${d}`)
          .limit(1)
          .maybeSingle(),
      ) as { id: string } | null
      const owns = meter.properties?.customer_id === caller.customerId
      if (!occupancy && !owns) return null
      return {
        meterId: meter.id,
        businessId: meter.business_id,
        customerId: caller.customerId,
        occupancyId: occupancy?.id ?? null,
        status: meter.status,
        paymentMode: meter.payment_mode,
        ref: refOf(meter),
        supplyGroupActive: meter.supply_groups?.status === 'active',
        tariffActive: meter.tariffs?.status === 'active',
      }
    },

    async meterRef(meterId) {
      const meter = must(
        await db.from('electricity_meters').select(METER_COLUMNS).eq('id', meterId).maybeSingle(),
      ) as unknown as MeterRow | null
      return meter && meter.payment_mode === 'prepaid' ? refOf(meter) : null
    },

    purchaseByKey: (businessId, key) =>
      one(
        db
          .from('vend_purchases')
          .select(COLUMNS)
          .eq('business_id', businessId)
          .eq('idempotency_key', key)
          .maybeSingle(),
      ),

    purchaseByReference: (reference) =>
      one(db.from('vend_purchases').select(COLUMNS).eq('reference', reference).maybeSingle()),

    purchase: (id) => one(db.from('vend_purchases').select(COLUMNS).eq('id', id).maybeSingle()),

    async createPurchase(p) {
      const row = must(
        await db
          .from('vend_purchases')
          .insert({
            business_id: p.businessId,
            reference: p.reference,
            meter_id: p.meterId,
            customer_id: p.customerId,
            occupancy_id: p.occupancyId,
            idempotency_key: p.idempotencyKey,
            amount: p.amount,
            quote: p.quote,
            units_kwh: p.quote.units,
            vend_provider: p.vendProvider,
            payment_provider: p.paymentProvider,
            created_by: p.createdBy,
          })
          .select(COLUMNS)
          .single(),
      ) as PurchaseRow
      return toPurchase(row)
    },

    async updatePurchase(id, where, patch) {
      let query = db.from('vend_purchases').update(patch).eq('id', id)
      for (const [k, v] of Object.entries(where)) query = query.eq(SNAKE[k], v as string)
      return one(query.select(COLUMNS).maybeSingle())
    },

    async addEvent(purchase, event, detail = {}, actorId = null) {
      must(
        await db.from('vend_purchase_events').insert({
          purchase_id: purchase.id,
          business_id: purchase.businessId,
          event,
          detail,
          actor_id: actorId,
        }),
      )
    },

    async saveToken(purchase, ciphertext, lastFour) {
      must(
        await db.from('vend_tokens').insert({
          purchase_id: purchase.id,
          business_id: purchase.businessId,
          token_ciphertext: ciphertext,
          token_last_four: lastFour,
        }),
      )
    },

    async tokenCiphertext(purchaseId) {
      const row = must(
        await db
          .from('vend_tokens')
          .select('token_ciphertext')
          .eq('purchase_id', purchaseId)
          .maybeSingle(),
      ) as { token_ciphertext: string } | null
      return row?.token_ciphertext ?? null
    },

    async countReprint(purchaseId) {
      const row = must(
        await db.from('vend_tokens').select('reprint_count').eq('purchase_id', purchaseId).single(),
      ) as { reprint_count: number }
      must(
        await db
          .from('vend_tokens')
          .update({ reprint_count: Math.min(50, row.reprint_count + 1) })
          .eq('purchase_id', purchaseId),
      )
    },

    async firstDelivery(provider, eventId, purchase) {
      const { error } = await db.from('vending_webhook_events').insert({
        provider,
        event_id: eventId,
        business_id: purchase?.businessId ?? null,
        purchase_id: purchase?.id ?? null,
      })
      if (!error) return true
      if ((error as { code?: string }).code === '23505') return false
      throw new Error(error.message)
    },

    async uncertain(limit, businessId) {
      const before = new Date(Date.now() - 2 * 60_000).toISOString()
      let query = db.from('vend_purchases').select(COLUMNS)
      if (businessId) query = query.eq('business_id', businessId)
      const rows = must(
        await query
          .or(
            'vend_status.in.(requested,unknown),and(payment_status.eq.paid,vend_status.eq.not_started)',
          )
          .lt('updated_at', before)
          .order('updated_at', { ascending: true })
          .limit(limit),
      ) as PurchaseRow[]
      return rows.map(toPurchase)
    },
  }
}
