import type {
  CommunicationStatus,
  MeterSupply,
  Occupancy,
  OccupancyInput,
  OccupancyStatus,
  PaymentMode,
  SupplyGroup,
  SupplyGroupInput,
  SupplyGroupOwnership,
  SupplyGroupStatus,
  Tariff,
  TariffBlock,
  TariffCompliance,
  TariffInput,
  TariffStatus,
  TariffStructure,
  VatTreatment,
} from '@/types/electricity'
import type { Result } from '@/types/api'
import { safeFileName } from '@/utils/files'
import { err, ok } from '@/utils/result'
import type { AppError } from '@/types/api'
import { guarded, mapReadError, mapWriteError, num, one, type DbClient, type DbError } from './db'
import { signedUrls, type StorageApi } from './storageFiles'
import { getSupabase } from './supabase'

type Row = Record<string, unknown>
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v))

// Plain-language reasons for the database's electricity rules (migration 20261203000021).
const RULES: Record<string, { field?: string; message: string }> = {
  supply_groups_business_id_sgc_key: {
    field: 'sgc',
    message: 'This supply group code is already registered.',
  },
  supply_groups_one_default: {
    field: 'isDefault',
    message: 'Another supply group is already the default. Clear it there first.',
  },
  tariffs_business_id_name_effective_from_key: {
    field: 'name',
    message: 'A tariff with this name already starts on this date.',
  },
  meters_sts_number_uniq: {
    field: 'stsMeterNumber',
    message: 'Another meter already has this STS meter number.',
  },
  supply_group_activation_needs_authorisation: {
    field: 'status',
    message:
      'A supply group can only be activated once its authorisation reference and document are recorded.',
  },
  supply_group_default_is_active: {
    field: 'isDefault',
    message: 'Only an active supply group can be the default.',
  },
  supply_group_not_active: {
    field: 'supplyGroupId',
    message: 'Meters can only be put on an active supply group.',
  },
  tariff_not_for_supply_group: {
    field: 'tariffId',
    message: 'This tariff belongs to a different supply group.',
  },
  tariff_not_active: { field: 'tariffId', message: 'Meters can only be put on an active tariff.' },
  tariff_blocks_incomplete: {
    field: 'blocks',
    message: 'An active inclining-block tariff needs its blocks, ending with an open-ended block.',
  },
  tariff_blocks_must_rise: {
    field: 'blocks',
    message: 'Each block must end at a higher number of units than the one before.',
  },
  tariff_block_after_open_block: {
    field: 'blocks',
    message: 'The open-ended block must be the last block.',
  },
  tariff_flat_has_rate: { field: 'energyRate', message: 'A flat tariff needs its energy rate.' },
  tariff_dates: { field: 'effectiveTo', message: 'The end date cannot be before the start date.' },
  occupancy_property_mismatch: {
    message: 'A tenant can only occupy a meter at its own property.',
  },
  occupancy_overlaps: {
    field: 'startsOn',
    message: 'Another tenant occupies this meter during these dates.',
  },
  occupancy_dates: { field: 'endsOn', message: 'The move-out date cannot be before move-in.' },
  occupancy_ended_has_date: { field: 'endsOn', message: 'Enter the move-out date.' },
}

/** The electricity rules first (longest name first), then the usual write errors. */
export function mapElectricityError(e: DbError, what: string): AppError {
  const text = `${e.message ?? ''} ${e.details ?? ''}`
  const rule = Object.keys(RULES)
    .sort((a, b) => b.length - a.length)
    .find((name) => text.includes(name))
  if (rule && ['23505', '23514', '23P01'].includes(e.code ?? '')) {
    return { code: e.code === '23514' ? 'validation' : 'conflict', ...RULES[rule] }
  }
  return mapWriteError(e, what)
}

// Supply groups ------------------------------------------------------------------------------

const toSupplyGroup = (r: Row): SupplyGroup => ({
  id: String(r.id),
  sgc: String(r.sgc),
  utilityName: String(r.utility_name),
  ownership: String(r.ownership) as SupplyGroupOwnership,
  stsEdition: str(r.sts_edition),
  keyRevision: numOrNull(r.key_revision),
  tariffIndex: str(r.tariff_index),
  keyExpiresOn: str(r.key_expires_on),
  authorisationReference: str(r.authorisation_reference),
  authorisationDocumentPath: str(r.authorisation_document_path),
  isDefault: Boolean(r.is_default),
  status: String(r.status) as SupplyGroupStatus,
  notes: str(r.notes),
})

const supplyGroupRow = (g: SupplyGroupInput) => ({
  sgc: g.sgc,
  utility_name: g.utilityName,
  ownership: g.ownership,
  sts_edition: g.stsEdition,
  key_revision: g.keyRevision,
  tariff_index: g.tariffIndex,
  key_expires_on: g.keyExpiresOn,
  authorisation_reference: g.authorisationReference,
  authorisation_document_path: g.authorisationDocumentPath,
  is_default: g.isDefault,
  status: g.status,
  notes: g.notes,
})

export const listSupplyGroups = (client?: DbClient) =>
  guarded<SupplyGroup[]>('Supply groups', client, async (c) => {
    const { data, error } = await c.from('supply_groups').select('*').order('sgc')
    if (error) return err(mapReadError(error, 'Supply groups'))
    return ok(((data ?? []) as Row[]).map(toSupplyGroup))
  })

export const saveSupplyGroup = (id: string | null, input: SupplyGroupInput, client?: DbClient) =>
  guarded<{ id: string }>(
    'supply group',
    client,
    async (c) => {
      const q = id
        ? c.from('supply_groups').update(supplyGroupRow(input)).eq('id', id)
        : c.from('supply_groups').insert(supplyGroupRow(input))
      const { data, error } = await q.select('id')
      if (error) return err(mapElectricityError(error, 'supply group'))
      const saved = (data ?? []) as Row[]
      if (saved.length === 0) {
        return err({ code: 'forbidden', message: 'You do not have permission to do this.' })
      }
      return ok({ id: String(saved[0].id) })
    },
    mapElectricityError,
  )

/** Days until a supply group's key expires; negative once it has. Null when no date is recorded. */
export function daysUntil(date: string | null, today: string): number | null {
  if (!date) return null
  return Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000)
}

// Tariffs ------------------------------------------------------------------------------------

const toCompliance = (r: Row | null): TariffCompliance | null =>
  r
    ? {
        isExpired: Boolean(r.is_expired),
        expiresWithin30Days: Boolean(r.expires_within_30_days),
        missingApproval: Boolean(r.missing_approval),
        exceedsApproved: Boolean(r.exceeds_approved),
        approvedRatesMissing: Boolean(r.approved_rates_missing),
      }
    : null

const toTariff = (r: Row, compliance: Row | null): Tariff => {
  const group = one(r.supply_groups as Row | Row[] | null)
  const blocks = ((r.tariff_blocks ?? []) as Row[])
    .slice()
    .sort((a, b) => num(a.block_order) - num(b.block_order))
    .map((b): TariffBlock => ({
      unitsUpTo: numOrNull(b.units_up_to),
      rate: num(b.rate),
      approvedRate: numOrNull(b.approved_rate),
    }))
  return {
    id: String(r.id),
    name: String(r.name),
    provider: String(r.provider),
    supplyGroupId: str(r.supply_group_id),
    supplyGroupSgc: str(group?.sgc),
    tariffIndex: str(r.tariff_index),
    structure: String(r.structure) as TariffStructure,
    energyRate: numOrNull(r.energy_rate),
    approvedEnergyRate: numOrNull(r.approved_energy_rate),
    fixedChargeMonthly: num(r.fixed_charge_monthly),
    approvedFixedChargeMonthly: numOrNull(r.approved_fixed_charge_monthly),
    vatTreatment: String(r.vat_treatment) as VatTreatment,
    effectiveFrom: String(r.effective_from),
    effectiveTo: str(r.effective_to),
    approvalReference: str(r.approval_reference),
    approvalDocumentPath: str(r.approval_document_path),
    status: String(r.status) as TariffStatus,
    notes: str(r.notes),
    blocks,
    compliance: toCompliance(compliance),
  }
}

const TARIFF_SELECT =
  '*, supply_groups(sgc), tariff_blocks(block_order, units_up_to, rate, approved_rate)'

async function complianceFor(c: DbClient, ids: string[]) {
  if (ids.length === 0) return { data: new Map<string, Row>(), error: null }
  const { data, error } = await c.from('tariff_compliance').select('*').in('tariff_id', ids)
  const map = new Map<string, Row>()
  for (const r of (data ?? []) as Row[]) map.set(String(r.tariff_id), r)
  return { data: map, error }
}

export const listTariffs = (client?: DbClient) =>
  guarded<Tariff[]>('Tariffs', client, async (c) => {
    const { data, error } = await c
      .from('tariffs')
      .select(TARIFF_SELECT)
      .order('status')
      .order('name')
      .order('effective_from', { ascending: false })
    if (error) return err(mapReadError(error, 'Tariffs'))
    const rows = (data ?? []) as Row[]
    const compliance = await complianceFor(
      c,
      rows.map((r) => String(r.id)),
    )
    if (compliance.error) return err(mapReadError(compliance.error, 'Tariffs'))
    return ok(rows.map((r) => toTariff(r, compliance.data.get(String(r.id)) ?? null)))
  })

export const getTariff = (id: string, client?: DbClient) =>
  guarded<Tariff>('Tariff', client, async (c) => {
    const { data, error } = await c.from('tariffs').select(TARIFF_SELECT).eq('id', id).maybeSingle()
    if (error && error.code !== '22P02') return err(mapReadError(error, 'Tariff'))
    if (!data) return err({ code: 'not_found', message: 'This tariff could not be found.' })
    const compliance = await complianceFor(c, [id])
    return ok(toTariff(data as Row, compliance.data.get(id) ?? null))
  })

/** Saves the tariff and replaces its blocks in one step (the database function save_tariff). */
export const saveTariff = (id: string | null, input: TariffInput, client?: DbClient) =>
  guarded<{ id: string }>(
    'tariff',
    client,
    async (c) => {
      const { data, error } = await c.rpc('save_tariff', {
        p_id: id,
        p_tariff: {
          name: input.name,
          provider: input.provider,
          supply_group_id: input.supplyGroupId,
          tariff_index: input.tariffIndex,
          structure: input.structure,
          energy_rate: input.structure === 'flat' ? input.energyRate : null,
          approved_energy_rate: input.structure === 'flat' ? input.approvedEnergyRate : null,
          fixed_charge_monthly: input.fixedChargeMonthly,
          approved_fixed_charge_monthly: input.approvedFixedChargeMonthly,
          vat_treatment: input.vatTreatment,
          effective_from: input.effectiveFrom,
          effective_to: input.effectiveTo,
          approval_reference: input.approvalReference,
          approval_document_path: input.approvalDocumentPath,
          status: input.status,
          notes: input.notes,
        },
        p_blocks:
          input.structure === 'inclining_block'
            ? input.blocks.map((b) => ({
                units_up_to: b.unitsUpTo,
                rate: b.rate,
                approved_rate: b.approvedRate,
              }))
            : [],
      })
      if (error) return err(mapElectricityError(error, 'tariff'))
      return ok({ id: String(data) })
    },
    mapElectricityError,
  )

// Meter supply details -------------------------------------------------------------------------

export const getMeterSupply = (meterId: string, client?: DbClient) =>
  guarded<MeterSupply>('Meter supply details', client, async (c) => {
    const { data, error } = await c
      .from('electricity_meters')
      .select(
        'payment_mode, sts_meter_number, supply_group_id, tariff_id, key_revision, tariff_index, communication_status, last_remote_reading_at',
      )
      .eq('id', meterId)
      .maybeSingle()
    if (error) return err(mapReadError(error, 'Meter supply details'))
    if (!data) return err({ code: 'not_found', message: 'This meter could not be found.' })
    const r = data as Row
    return ok({
      paymentMode: str(r.payment_mode) as PaymentMode | null,
      stsMeterNumber: str(r.sts_meter_number),
      supplyGroupId: str(r.supply_group_id),
      tariffId: str(r.tariff_id),
      keyRevision: numOrNull(r.key_revision),
      tariffIndex: str(r.tariff_index),
      communicationStatus: (str(r.communication_status) ?? 'unknown') as CommunicationStatus,
      lastRemoteReadingAt: str(r.last_remote_reading_at),
    })
  })

export const updateMeterSupply = (meterId: string, input: MeterSupply, client?: DbClient) =>
  guarded<{ id: string }>(
    'meter',
    client,
    async (c) => {
      const { data, error } = await c
        .from('electricity_meters')
        .update({
          payment_mode: input.paymentMode,
          sts_meter_number: input.stsMeterNumber,
          supply_group_id: input.supplyGroupId,
          tariff_id: input.tariffId,
          key_revision: input.keyRevision,
          tariff_index: input.tariffIndex,
          communication_status: input.communicationStatus,
        })
        .eq('id', meterId)
        .select('id')
      if (error) return err(mapElectricityError(error, 'meter'))
      if (!data || data.length === 0) {
        return err({ code: 'forbidden', message: 'You do not have permission to do this.' })
      }
      return ok({ id: meterId })
    },
    mapElectricityError,
  )

// Occupancy ----------------------------------------------------------------------------------

const toOccupancy = (r: Row): Occupancy => ({
  id: String(r.id),
  meterId: String(r.meter_id),
  propertyId: String(r.property_id),
  customerId: String(r.customer_id),
  customerName: str(one(r.customers as Row | Row[] | null)?.name) ?? '-',
  startsOn: String(r.starts_on),
  endsOn: str(r.ends_on),
  status: String(r.status) as OccupancyStatus,
  notes: str(r.notes),
})

export const listOccupancies = (meterId: string, client?: DbClient) =>
  guarded<Occupancy[]>('Occupancy', client, async (c) => {
    const { data, error } = await c
      .from('meter_occupancies')
      .select('*, customers(name)')
      .eq('meter_id', meterId)
      .order('starts_on', { ascending: false })
    if (error) return err(mapReadError(error, 'Occupancy'))
    return ok(((data ?? []) as Row[]).map(toOccupancy))
  })

export const addOccupancy = (input: OccupancyInput, client?: DbClient) =>
  guarded<{ id: string }>(
    'occupancy',
    client,
    async (c) => {
      const { data, error } = await c
        .from('meter_occupancies')
        .insert({
          meter_id: input.meterId,
          property_id: input.propertyId,
          customer_id: input.customerId,
          starts_on: input.startsOn,
          notes: input.notes,
        })
        .select('id')
        .single()
      if (error) return err(mapElectricityError(error, 'occupancy'))
      return ok({ id: String((data as Row).id) })
    },
    mapElectricityError,
  )

/** Records a move-out. The occupancy and its history are kept. */
export const endOccupancy = (id: string, endsOn: string, client?: DbClient) =>
  guarded<{ id: string }>(
    'occupancy',
    client,
    async (c) => {
      const { data, error } = await c
        .from('meter_occupancies')
        .update({ ends_on: endsOn, status: 'ended' })
        .eq('id', id)
        .select('id')
      if (error) return err(mapElectricityError(error, 'occupancy'))
      if (!data || data.length === 0) {
        return err({ code: 'forbidden', message: 'You do not have permission to do this.' })
      }
      return ok({ id })
    },
    mapElectricityError,
  )

// Validation shared by the forms -------------------------------------------------------------

export const isSgc = (v: string) => /^[0-9]{6}$/.test(v)
export const isTariffIndex = (v: string) => /^[0-9]{2}$/.test(v)
export const isStsMeterNumber = (v: string) => /^[0-9]{11}([0-9]{2})?$/.test(v)

/** Problems with a block list, in plain words; empty when the blocks are usable. */
export function blockProblems(blocks: TariffBlock[]): string[] {
  const problems: string[] = []
  if (blocks.length === 0) return ['Add at least one block.']
  let prev = 0
  blocks.forEach((b, i) => {
    const last = i === blocks.length - 1
    if (b.unitsUpTo === null && !last)
      problems.push(`Block ${i + 1}: only the last block is open-ended.`)
    if (b.unitsUpTo !== null && b.unitsUpTo <= prev)
      problems.push(`Block ${i + 1}: must end above ${prev} kWh.`)
    if (b.unitsUpTo !== null) prev = b.unitsUpTo
  })
  if (blocks[blocks.length - 1].unitsUpTo !== null)
    problems.push('The last block must be open-ended (leave "Up to" empty).')
  return problems
}

// Authorisation and approval documents ----------------------------------------------------------

export const ELECTRICITY_DOCS_BUCKET = 'electricity-documents'
export type ElectricityDocKind = 'supply-groups' | 'tariffs'

const DOC_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
}

/** Stores the document privately under <business>/<kind>/ and returns its path. */
export async function uploadElectricityDocument(
  kind: ElectricityDocKind,
  businessId: string,
  file: File,
  storage?: StorageApi,
): Promise<Result<string>> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  const contentType = DOC_TYPES[ext]
  if (!contentType) {
    return err({ code: 'validation', message: 'Attach a PDF, JPG or PNG file.', field: 'document' })
  }
  if (file.size > 10 * 1024 * 1024) {
    return err({ code: 'validation', message: 'The file must be under 10 MB.', field: 'document' })
  }
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2)
  const path = `${businessId}/${kind}/${id}-${safeFileName(file.name)}`
  try {
    const up = await (storage ?? getSupabase().storage)
      .from(ELECTRICITY_DOCS_BUCKET)
      .upload(path, file, { contentType, upsert: false })
    if (up.error) {
      return err({
        code: 'unknown',
        message: `${file.name} could not be uploaded. Please try again.`,
      })
    }
  } catch {
    return err({
      code: 'network',
      message: `${file.name} could not be uploaded. Please try again.`,
    })
  }
  return ok(path)
}

/** A private link to the document, valid for an hour. */
export async function openElectricityDocument(path: string, storage?: StorageApi) {
  const result = await signedUrls(ELECTRICITY_DOCS_BUCKET, [path], storage)
  if (!result.ok) return result
  const url = result.data[path]
  return url
    ? ok(url)
    : err({ code: 'not_found' as const, message: 'The document could not be found.' })
}
