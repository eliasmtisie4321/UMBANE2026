import { Pencil } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { DetailList } from '@/components/data/DetailList'
import { Badge, Button, Input, Modal, Select } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import {
  getMeterSupply,
  isStsMeterNumber,
  isTariffIndex,
  listSupplyGroups,
  listTariffs,
  updateMeterSupply,
} from '@/services/electricity'
import type { CommunicationStatus, MeterSupply, PaymentMode } from '@/types/electricity'
import { formatDate } from '@/utils/format'

const PAYMENT_MODES = [
  { value: '', label: 'Not set' },
  { value: 'prepaid', label: 'Prepaid' },
  { value: 'credit', label: 'Credit (post-paid)' },
]
const COMMUNICATION = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'online', label: 'Online' },
  { value: 'offline', label: 'Offline' },
  { value: 'not_applicable', label: 'Not a smart meter' },
]
const COMMUNICATION_TONE = { online: 'success', offline: 'error' } as const

/**
 * A meter's supply group, tariff and STS details. Staff see them; only managers and administrators
 * change them (the database refuses anyone else).
 */
export function MeterSupplyPanel({ meterId, canEdit }: { meterId: string; canEdit: boolean }) {
  const [version, setVersion] = useState(0)
  const [editing, setEditing] = useState(false)
  const supply = useResource(() => getMeterSupply(meterId), `supply-${meterId}-${version}`)
  const groups = useResource(() => listSupplyGroups(), 'supply-groups')
  const tariffs = useResource(() => listTariffs(), 'tariffs')

  const groupLabel = (id: string | null) => {
    const g = groups.data?.find((x) => x.id === id)
    return g ? `${g.sgc} · ${g.utilityName}` : null
  }
  const tariffLabel = (id: string | null) => tariffs.data?.find((x) => x.id === id)?.name ?? null

  return (
    <Panel
      title="Supply and STS"
      subtitle="Supply group, tariff and token details used for prepaid vending."
      action={
        canEdit && supply.data ? (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            <Pencil size={16} aria-hidden="true" /> Edit supply details
          </Button>
        ) : undefined
      }
    >
      <ResourceBoundary state={supply}>
        {(s) => (
          <DetailList
            items={[
              {
                label: 'Payment mode',
                value: PAYMENT_MODES.find((p) => p.value === (s.paymentMode ?? ''))?.label,
              },
              { label: 'STS meter number', value: s.stsMeterNumber },
              { label: 'Supply group', value: groupLabel(s.supplyGroupId) },
              { label: 'Tariff', value: tariffLabel(s.tariffId) },
              { label: 'Key revision', value: s.keyRevision?.toString() ?? null },
              { label: 'Tariff index', value: s.tariffIndex },
              {
                label: 'Communication',
                value: (
                  <Badge
                    tone={
                      COMMUNICATION_TONE[
                        s.communicationStatus as keyof typeof COMMUNICATION_TONE
                      ] ?? 'neutral'
                    }
                  >
                    {COMMUNICATION.find((c) => c.value === s.communicationStatus)?.label}
                  </Badge>
                ),
              },
              {
                label: 'Last remote reading',
                value: s.lastRemoteReadingAt ? formatDate(s.lastRemoteReadingAt) : 'None received',
              },
            ]}
          />
        )}
      </ResourceBoundary>
      {editing && supply.data && (
        <SupplyDialog
          meterId={meterId}
          initial={supply.data}
          groups={(groups.data ?? []).filter(
            (g) => g.status === 'active' || g.id === supply.data?.supplyGroupId,
          )}
          tariffs={tariffs.data ?? []}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            setVersion((v) => v + 1)
          }}
        />
      )}
    </Panel>
  )
}

type Errors = Partial<Record<keyof MeterSupply | 'form', string>>

function SupplyDialog({
  meterId,
  initial,
  groups,
  tariffs,
  onClose,
  onSaved,
}: {
  meterId: string
  initial: MeterSupply
  groups: Array<{ id: string; sgc: string; utilityName: string }>
  tariffs: Array<{ id: string; name: string; supplyGroupId: string | null; status: string }>
  onClose: () => void
  onSaved: () => void
}) {
  const [form, setForm] = useState({
    paymentMode: initial.paymentMode ?? '',
    stsMeterNumber: initial.stsMeterNumber ?? '',
    supplyGroupId: initial.supplyGroupId ?? '',
    tariffId: initial.tariffId ?? '',
    keyRevision: initial.keyRevision?.toString() ?? '',
    tariffIndex: initial.tariffIndex ?? '',
    communicationStatus: initial.communicationStatus,
  })
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  // Only tariffs that fit the chosen supply group (or have none), and active ones, can be chosen.
  const tariffOptions = tariffs.filter(
    (t) =>
      (t.status === 'active' || t.id === initial.tariffId) &&
      (!t.supplyGroupId || t.supplyGroupId === form.supplyGroupId),
  )

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next: Errors = {}
    if (form.stsMeterNumber && !isStsMeterNumber(form.stsMeterNumber))
      next.stsMeterNumber = 'An STS meter number is 11 or 13 digits.'
    if (form.tariffIndex && !isTariffIndex(form.tariffIndex))
      next.tariffIndex = 'The tariff index is two digits, e.g. 01.'
    const kr = form.keyRevision ? Number(form.keyRevision) : null
    if (kr !== null && !(Number.isInteger(kr) && kr >= 1 && kr <= 9))
      next.keyRevision = 'The key revision is a number from 1 to 9.'
    if (form.tariffId && !tariffOptions.some((t) => t.id === form.tariffId))
      next.tariffId = 'Choose a tariff for this supply group.'
    setErrors(next)
    if (Object.keys(next).length) return

    setBusy(true)
    const result = await updateMeterSupply(meterId, {
      paymentMode: (form.paymentMode || null) as PaymentMode | null,
      stsMeterNumber: form.stsMeterNumber || null,
      supplyGroupId: form.supplyGroupId || null,
      tariffId: form.tariffId || null,
      keyRevision: kr,
      tariffIndex: form.tariffIndex || null,
      communicationStatus: form.communicationStatus as CommunicationStatus,
      lastRemoteReadingAt: initial.lastRemoteReadingAt,
    })
    setBusy(false)
    if (!result.ok) {
      const field = result.error.field as keyof MeterSupply | undefined
      setErrors(field ? { [field]: result.error.message } : { form: result.error.message })
      return
    }
    onSaved()
  }

  return (
    <Modal open title="Edit supply details" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {errors.form && (
          <p
            role="alert"
            className="rounded-md bg-error-container px-4 py-3 text-on-error-container"
          >
            {errors.form}
          </p>
        )}
        <Select
          id="sup-mode"
          label="Payment mode"
          options={PAYMENT_MODES}
          value={form.paymentMode}
          onChange={set('paymentMode')}
        />
        <Input
          id="sup-sts"
          label="STS meter number"
          inputMode="numeric"
          hint="11 or 13 digits, as printed on the meter."
          value={form.stsMeterNumber}
          onChange={set('stsMeterNumber')}
          error={errors.stsMeterNumber}
        />
        <Select
          id="sup-group"
          label="Supply group"
          options={[
            { value: '', label: 'None' },
            ...groups.map((g) => ({ value: g.id, label: `${g.sgc} · ${g.utilityName}` })),
          ]}
          value={form.supplyGroupId}
          onChange={(e) => setForm((f) => ({ ...f, supplyGroupId: e.target.value, tariffId: '' }))}
          error={errors.supplyGroupId}
          hint="Only active supply groups are listed."
        />
        <Select
          id="sup-tariff"
          label="Tariff"
          options={[
            { value: '', label: 'None' },
            ...tariffOptions.map((t) => ({ value: t.id, label: t.name })),
          ]}
          value={form.tariffId}
          onChange={set('tariffId')}
          error={errors.tariffId}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input
            id="sup-kr"
            label="Key revision"
            inputMode="numeric"
            value={form.keyRevision}
            onChange={set('keyRevision')}
            error={errors.keyRevision}
          />
          <Input
            id="sup-ti"
            label="Tariff index"
            inputMode="numeric"
            value={form.tariffIndex}
            onChange={set('tariffIndex')}
            error={errors.tariffIndex}
          />
        </div>
        <Select
          id="sup-comm"
          label="Communication status"
          options={COMMUNICATION}
          value={form.communicationStatus}
          onChange={set('communicationStatus')}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  )
}
