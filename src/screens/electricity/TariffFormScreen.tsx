import { Plus, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '@/auth/useAuth'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { PageHeader } from '@/components/data/PageHeader'
import { ComplianceBadges } from '@/components/electricity/ComplianceBadges'
import { DocumentLink } from '@/components/electricity/DocumentLink'
import { Button, Input, Select, Textarea } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import {
  blockProblems,
  getTariff,
  isTariffIndex,
  listSupplyGroups,
  saveTariff,
  uploadElectricityDocument,
} from '@/services/electricity'
import type {
  SupplyGroup,
  Tariff,
  TariffBlock,
  TariffStatus,
  TariffStructure,
  VatTreatment,
} from '@/types/electricity'

const STRUCTURES = [
  { value: 'flat', label: 'Flat rate' },
  { value: 'inclining_block', label: 'Inclining block' },
]
// No default: the VAT treatment must come from the approved tariff, never be assumed.
const VAT = [
  { value: '', label: 'Choose how VAT applies' },
  { value: 'inclusive', label: 'Rates include VAT' },
  { value: 'exclusive', label: 'VAT added to rates' },
  { value: 'zero_rated', label: 'Zero-rated' },
  { value: 'exempt', label: 'Exempt' },
]
const STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'active', label: 'Active' },
  { value: 'retired', label: 'Retired' },
]

export function NewTariffScreen() {
  return <TariffForm tariff={null} />
}

export function EditTariffScreen() {
  const { id = '' } = useParams()
  const state = useResource(() => getTariff(id), `tariff-${id}`)
  return (
    <ResourceBoundary state={state}>{(t) => <TariffForm key={t.id} tariff={t} />}</ResourceBoundary>
  )
}

interface BlockRow {
  unitsUpTo: string
  rate: string
  approvedRate: string
}

const toRow = (b: TariffBlock): BlockRow => ({
  unitsUpTo: b.unitsUpTo?.toString() ?? '',
  rate: b.rate.toString(),
  approvedRate: b.approvedRate?.toString() ?? '',
})
const numberOrNull = (v: string) => (v.trim() === '' ? null : Number(v))

function TariffForm({ tariff }: { tariff: Tariff | null }) {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const groups = useResource(() => listSupplyGroups(), 'supply-groups')
  const [form, setForm] = useState({
    name: tariff?.name ?? '',
    provider: tariff?.provider ?? '',
    supplyGroupId: tariff?.supplyGroupId ?? '',
    tariffIndex: tariff?.tariffIndex ?? '',
    structure: (tariff?.structure ?? 'flat') as TariffStructure,
    energyRate: tariff?.energyRate?.toString() ?? '',
    approvedEnergyRate: tariff?.approvedEnergyRate?.toString() ?? '',
    fixedChargeMonthly: tariff?.fixedChargeMonthly.toString() ?? '0',
    approvedFixedChargeMonthly: tariff?.approvedFixedChargeMonthly?.toString() ?? '',
    vatTreatment: tariff?.vatTreatment ?? '',
    effectiveFrom: tariff?.effectiveFrom ?? '',
    effectiveTo: tariff?.effectiveTo ?? '',
    approvalReference: tariff?.approvalReference ?? '',
    status: (tariff?.status ?? 'draft') as TariffStatus,
    notes: tariff?.notes ?? '',
  })
  const [blocks, setBlocks] = useState<BlockRow[]>(
    tariff?.blocks.length
      ? tariff.blocks.map(toRow)
      : [{ unitsUpTo: '', rate: '', approvedRate: '' }],
  )
  const [file, setFile] = useState<File | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))
  const setBlock = (i: number, k: keyof BlockRow, v: string) =>
    setBlocks((bs) => bs.map((b, j) => (j === i ? { ...b, [k]: v } : b)))

  const rateError = (v: string, required: boolean) => {
    if (v.trim() === '') return required ? 'Enter the rate.' : undefined
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? undefined : 'Enter a rate of 0 or more.'
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next: Record<string, string> = {}
    if (form.name.trim().length < 2) next.name = 'Enter a name for the tariff.'
    if (form.provider.trim().length < 2) next.provider = 'Enter the electricity provider.'
    if (form.tariffIndex && !isTariffIndex(form.tariffIndex))
      next.tariffIndex = 'The tariff index is two digits, e.g. 01.'
    if (!form.vatTreatment)
      next.vatTreatment = 'Choose how VAT applies, as stated on the approved tariff.'
    if (!form.effectiveFrom) next.effectiveFrom = 'Enter the date the tariff starts.'
    if (form.effectiveTo && form.effectiveFrom && form.effectiveTo < form.effectiveFrom)
      next.effectiveTo = 'The end date cannot be before the start date.'
    const fixed = rateError(form.fixedChargeMonthly, true)
    if (fixed) next.fixedChargeMonthly = fixed
    const approvedFixed = rateError(form.approvedFixedChargeMonthly, false)
    if (approvedFixed) next.approvedFixedChargeMonthly = approvedFixed

    let parsedBlocks: TariffBlock[] = []
    if (form.structure === 'flat') {
      const r = rateError(form.energyRate, true)
      if (r) next.energyRate = r
      const a = rateError(form.approvedEnergyRate, false)
      if (a) next.approvedEnergyRate = a
    } else {
      blocks.forEach((b, i) => {
        const r = rateError(b.rate, true) ?? rateError(b.approvedRate, false)
        if (r) next[`block-${i}`] = r
        if (b.unitsUpTo.trim() && !(Number(b.unitsUpTo) > 0))
          next[`block-${i}`] =
            'Enter the kWh the block ends at, or leave it empty for the last block.'
      })
      parsedBlocks = blocks.map((b) => ({
        unitsUpTo: numberOrNull(b.unitsUpTo),
        rate: Number(b.rate),
        approvedRate: numberOrNull(b.approvedRate),
      }))
      const problems = blockProblems(parsedBlocks)
      if (problems.length) next.blocks = problems.join(' ')
    }
    setErrors(next)
    if (Object.keys(next).length) return

    setBusy(true)
    let approvalDocumentPath = tariff?.approvalDocumentPath ?? null
    if (file && profile) {
      const up = await uploadElectricityDocument('tariffs', profile.business_id, file)
      if (!up.ok) {
        setBusy(false)
        setErrors({ document: up.error.message })
        return
      }
      approvalDocumentPath = up.data
    }
    const result = await saveTariff(tariff?.id ?? null, {
      name: form.name.trim(),
      provider: form.provider.trim(),
      supplyGroupId: form.supplyGroupId || null,
      tariffIndex: form.tariffIndex || null,
      structure: form.structure,
      energyRate: form.structure === 'flat' ? Number(form.energyRate) : null,
      approvedEnergyRate: form.structure === 'flat' ? numberOrNull(form.approvedEnergyRate) : null,
      fixedChargeMonthly: Number(form.fixedChargeMonthly),
      approvedFixedChargeMonthly: numberOrNull(form.approvedFixedChargeMonthly),
      vatTreatment: form.vatTreatment as VatTreatment,
      effectiveFrom: form.effectiveFrom,
      effectiveTo: form.effectiveTo || null,
      approvalReference: form.approvalReference.trim() || null,
      approvalDocumentPath,
      status: form.status,
      notes: form.notes.trim() || null,
      blocks: parsedBlocks,
    })
    setBusy(false)
    if (!result.ok) {
      setErrors(
        result.error.field
          ? { [result.error.field]: result.error.message }
          : { form: result.error.message },
      )
      return
    }
    navigate('/electricity/tariffs', { state: { notice: 'Tariff saved.' } })
  }

  const groupOptions = [
    { value: '', label: 'Any supply group' },
    ...(groups.data ?? []).map((g: SupplyGroup) => ({
      value: g.id,
      label: `${g.sgc} · ${g.utilityName}`,
    })),
  ]

  return (
    <>
      <PageHeader
        title={tariff ? tariff.name : 'Add Tariff'}
        subtitle={tariff ? <ComplianceBadges compliance={tariff.compliance} /> : undefined}
        back={{ to: '/electricity/tariffs', label: 'Tariffs' }}
      />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {errors.form && (
          <p
            role="alert"
            className="rounded-md bg-error-container px-4 py-3 text-on-error-container"
          >
            {errors.form}
          </p>
        )}
        <Panel title="Tariff">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="tf-name"
              label="Name"
              value={form.name}
              onChange={set('name')}
              error={errors.name}
            />
            <Input
              id="tf-provider"
              label="Electricity provider"
              value={form.provider}
              onChange={set('provider')}
              error={errors.provider}
            />
            <Select
              id="tf-group"
              label="Supply group"
              options={groupOptions}
              value={form.supplyGroupId}
              onChange={set('supplyGroupId')}
            />
            <Input
              id="tf-ti"
              label="Tariff index"
              inputMode="numeric"
              value={form.tariffIndex}
              onChange={set('tariffIndex')}
              error={errors.tariffIndex}
            />
            <Input
              id="tf-from"
              label="Effective from"
              type="date"
              value={form.effectiveFrom}
              onChange={set('effectiveFrom')}
              error={errors.effectiveFrom}
            />
            <Input
              id="tf-to"
              label="Effective to"
              type="date"
              hint="Leave empty if it has no end date yet."
              value={form.effectiveTo}
              onChange={set('effectiveTo')}
              error={errors.effectiveTo}
            />
            <Select
              id="tf-vat"
              label="VAT treatment"
              options={VAT}
              value={form.vatTreatment}
              onChange={set('vatTreatment')}
              error={errors.vatTreatment}
            />
            <Select
              id="tf-status"
              label="Status"
              options={STATUSES}
              value={form.status}
              onChange={set('status')}
              error={errors.status}
            />
          </div>
        </Panel>

        <Panel
          title="Rates"
          subtitle="Charged is what Umbane bills. Approved is what the regulator or utility approved, in rand."
        >
          <div className="mb-4 max-w-xs">
            <Select
              id="tf-structure"
              label="Structure"
              options={STRUCTURES}
              value={form.structure}
              onChange={set('structure')}
            />
          </div>
          {form.structure === 'flat' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                id="tf-rate"
                label="Charged energy rate (R per kWh)"
                inputMode="decimal"
                value={form.energyRate}
                onChange={set('energyRate')}
                error={errors.energyRate}
              />
              <Input
                id="tf-approved-rate"
                label="Approved energy rate (R per kWh)"
                inputMode="decimal"
                value={form.approvedEnergyRate}
                onChange={set('approvedEnergyRate')}
                error={errors.approvedEnergyRate}
              />
            </div>
          ) : (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-label-md font-semibold">
                Blocks (monthly kWh). Leave &ldquo;Up to&rdquo; empty on the last block.
              </legend>
              {blocks.map((b, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                  <Input
                    id={`tf-b${i}-upto`}
                    label={`Block ${i + 1}: up to (kWh)`}
                    inputMode="decimal"
                    value={b.unitsUpTo}
                    onChange={(e) => setBlock(i, 'unitsUpTo', e.target.value)}
                    error={errors[`block-${i}`]}
                  />
                  <Input
                    id={`tf-b${i}-rate`}
                    label="Charged (R/kWh)"
                    inputMode="decimal"
                    value={b.rate}
                    onChange={(e) => setBlock(i, 'rate', e.target.value)}
                  />
                  <Input
                    id={`tf-b${i}-approved`}
                    label="Approved (R/kWh)"
                    inputMode="decimal"
                    value={b.approvedRate}
                    onChange={(e) => setBlock(i, 'approvedRate', e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Remove block ${i + 1}`}
                    disabled={blocks.length === 1}
                    onClick={() => setBlocks((bs) => bs.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                </div>
              ))}
              {errors.blocks && (
                <p role="alert" className="text-label-md text-error">
                  {errors.blocks}
                </p>
              )}
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    setBlocks((bs) => [...bs, { unitsUpTo: '', rate: '', approvedRate: '' }])
                  }
                >
                  <Plus size={16} aria-hidden="true" /> Add block
                </Button>
              </div>
            </fieldset>
          )}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="tf-fixed"
              label="Charged fixed charge (R per month)"
              inputMode="decimal"
              value={form.fixedChargeMonthly}
              onChange={set('fixedChargeMonthly')}
              error={errors.fixedChargeMonthly}
            />
            <Input
              id="tf-approved-fixed"
              label="Approved fixed charge (R per month)"
              inputMode="decimal"
              value={form.approvedFixedChargeMonthly}
              onChange={set('approvedFixedChargeMonthly')}
              error={errors.approvedFixedChargeMonthly}
            />
          </div>
        </Panel>

        <Panel title="Approval">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="tf-approval"
              label="Approval reference"
              value={form.approvalReference}
              onChange={set('approvalReference')}
            />
            <div className="flex flex-col gap-1.5">
              <label htmlFor="tf-doc" className="text-label-md font-semibold text-on-surface">
                Approval document
              </label>
              {tariff?.approvalDocumentPath && !file && (
                <span className="text-body-md text-on-surface-variant">
                  Attached
                  <DocumentLink path={tariff.approvalDocumentPath} />
                </span>
              )}
              <input
                id="tf-doc"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              {errors.document && (
                <span className="text-label-md text-error">{errors.document}</span>
              )}
            </div>
          </div>
          <div className="mt-4">
            <Textarea
              id="tf-notes"
              label="Notes"
              rows={3}
              value={form.notes}
              onChange={set('notes')}
            />
          </div>
        </Panel>

        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => navigate('/electricity/tariffs')}
          >
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Save Tariff
          </Button>
        </div>
      </form>
    </>
  )
}
