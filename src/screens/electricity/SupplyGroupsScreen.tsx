import { Pencil, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useAuth } from '@/auth/useAuth'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { PageHeader } from '@/components/data/PageHeader'
import { DocumentLink } from '@/components/electricity/DocumentLink'
import { Badge, Button, Input, Modal, Select, Table, Td, Textarea, Th } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import {
  daysUntil,
  isSgc,
  isTariffIndex,
  listSupplyGroups,
  saveSupplyGroup,
  uploadElectricityDocument,
} from '@/services/electricity'
import type {
  SupplyGroup,
  SupplyGroupInput,
  SupplyGroupOwnership,
  SupplyGroupStatus,
} from '@/types/electricity'
import { businessToday } from '@/utils/consumption'
import { formatDate } from '@/utils/format'

const OWNERSHIP = [
  { value: 'own', label: 'Own' },
  { value: 'client', label: 'Client' },
  { value: 'council', label: 'Council' },
]
const STATUSES = [
  { value: 'pending', label: 'Pending authorisation' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'inactive', label: 'Inactive' },
]
const STATUS_TONE: Record<SupplyGroupStatus, 'success' | 'warning' | 'error' | 'neutral'> = {
  active: 'success',
  pending: 'warning',
  suspended: 'error',
  inactive: 'neutral',
}

/** Supply group codes (SGCs): registration details and authorisation evidence, never key material. */
export default function SupplyGroupsScreen() {
  const [version, setVersion] = useState(0)
  const [editing, setEditing] = useState<SupplyGroup | 'new' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const state = useResource(() => listSupplyGroups(), `supply-groups-${version}`)
  const today = businessToday()

  return (
    <>
      <PageHeader
        title="Supply Groups"
        subtitle="STS supply group codes (SGCs) and the authorisation behind each."
        back={{ to: '/electricity-meters', label: 'Electricity & Meters' }}
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus size={16} aria-hidden="true" /> Register Supply Group
          </Button>
        }
      />
      {notice && (
        <p
          role="status"
          className="mb-4 rounded-md bg-primary-container px-4 py-3 text-body-md text-on-primary-container"
        >
          {notice}
        </p>
      )}
      <p className="mb-4 rounded-md bg-surface-container px-4 py-3 text-body-md text-on-surface-variant">
        Umbane records each SGC&apos;s registration and authorisation only. It never stores STS key
        material and does not generate tokens; vending goes through a certified vending provider.
      </p>
      <Panel title="Registered supply groups">
        <ResourceBoundary
          state={state}
          isEmpty={(d) => d.length === 0}
          empty="No supply groups are registered yet."
        >
          {(rows) => (
            <Table>
              <caption className="sr-only">Registered supply groups</caption>
              <thead>
                <tr>
                  <Th>SGC</Th>
                  <Th>Utility</Th>
                  <Th>Ownership</Th>
                  <Th>Key revision / TI</Th>
                  <Th>Key expiry</Th>
                  <Th>Authorisation</Th>
                  <Th>Status</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => {
                  const days = daysUntil(g.keyExpiresOn, today)
                  return (
                    <tr key={g.id}>
                      <Td className="font-mono">
                        {g.sgc}
                        {g.isDefault && (
                          <Badge tone="info" className="ml-2">
                            Default
                          </Badge>
                        )}
                      </Td>
                      <Td>{g.utilityName}</Td>
                      <Td>{OWNERSHIP.find((o) => o.value === g.ownership)?.label}</Td>
                      <Td>
                        {g.keyRevision ?? '-'} / {g.tariffIndex ?? '-'}
                      </Td>
                      <Td className="whitespace-nowrap">
                        {g.keyExpiresOn ? formatDate(g.keyExpiresOn) : '-'}
                        {days !== null && days < 0 && (
                          <Badge tone="error" className="ml-2">
                            Expired
                          </Badge>
                        )}
                        {days !== null && days >= 0 && days <= 60 && (
                          <Badge tone="warning" className="ml-2">
                            {days} days left
                          </Badge>
                        )}
                      </Td>
                      <Td>
                        {g.authorisationReference ?? <Badge tone="warning">Missing</Badge>}
                        {g.authorisationDocumentPath && (
                          <DocumentLink path={g.authorisationDocumentPath} />
                        )}
                      </Td>
                      <Td>
                        <Badge tone={STATUS_TONE[g.status]}>
                          {STATUSES.find((s) => s.value === g.status)?.label}
                        </Badge>
                      </Td>
                      <Td>
                        <Button
                          variant="ghost"
                          onClick={() => setEditing(g)}
                          aria-label={`Edit supply group ${g.sgc}`}
                        >
                          <Pencil size={16} aria-hidden="true" />
                        </Button>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </Table>
          )}
        </ResourceBoundary>
      </Panel>
      {editing && (
        <SupplyGroupDialog
          group={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(sgc) => {
            setEditing(null)
            setNotice(`Supply group ${sgc} saved.`)
            setVersion((v) => v + 1)
          }}
        />
      )}
    </>
  )
}

type Form = Record<
  | 'sgc'
  | 'utilityName'
  | 'ownership'
  | 'stsEdition'
  | 'keyRevision'
  | 'tariffIndex'
  | 'keyExpiresOn'
  | 'authorisationReference'
  | 'status'
  | 'notes',
  string
> & { isDefault: boolean; documentPath: string | null }

function SupplyGroupDialog({
  group,
  onClose,
  onSaved,
}: {
  group: SupplyGroup | null
  onClose: () => void
  onSaved: (sgc: string) => void
}) {
  const { profile } = useAuth()
  const [form, setForm] = useState<Form>({
    sgc: group?.sgc ?? '',
    utilityName: group?.utilityName ?? '',
    ownership: group?.ownership ?? 'own',
    stsEdition: group?.stsEdition ?? '',
    keyRevision: group?.keyRevision?.toString() ?? '',
    tariffIndex: group?.tariffIndex ?? '',
    keyExpiresOn: group?.keyExpiresOn ?? '',
    authorisationReference: group?.authorisationReference ?? '',
    status: group?.status ?? 'pending',
    notes: group?.notes ?? '',
    isDefault: group?.isDefault ?? false,
    documentPath: group?.authorisationDocumentPath ?? null,
  })
  const [file, setFile] = useState<File | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next: Record<string, string> = {}
    if (!isSgc(form.sgc)) next.sgc = 'An SGC is six digits.'
    if (form.utilityName.trim().length < 2) next.utilityName = 'Enter the utility or provider.'
    const kr = form.keyRevision ? Number(form.keyRevision) : null
    if (kr !== null && !(Number.isInteger(kr) && kr >= 1 && kr <= 9))
      next.keyRevision = 'The key revision is a number from 1 to 9.'
    if (form.tariffIndex && !isTariffIndex(form.tariffIndex))
      next.tariffIndex = 'The tariff index is two digits, e.g. 01.'
    const hasDocument = Boolean(file || form.documentPath)
    if (form.status === 'active' && (!form.authorisationReference.trim() || !hasDocument))
      next.status = 'Record the authorisation reference and attach its document before activating.'
    if (form.isDefault && form.status !== 'active')
      next.isDefault = 'Only an active supply group can be the default.'
    setErrors(next)
    if (Object.keys(next).length) return

    setBusy(true)
    let documentPath = form.documentPath
    if (file && profile) {
      const up = await uploadElectricityDocument('supply-groups', profile.business_id, file)
      if (!up.ok) {
        setBusy(false)
        setErrors({ document: up.error.message })
        return
      }
      documentPath = up.data
    }
    const input: SupplyGroupInput = {
      sgc: form.sgc,
      utilityName: form.utilityName.trim(),
      ownership: form.ownership as SupplyGroupOwnership,
      stsEdition: form.stsEdition.trim() || null,
      keyRevision: kr,
      tariffIndex: form.tariffIndex || null,
      keyExpiresOn: form.keyExpiresOn || null,
      authorisationReference: form.authorisationReference.trim() || null,
      authorisationDocumentPath: documentPath,
      isDefault: form.isDefault,
      status: form.status as SupplyGroupStatus,
      notes: form.notes.trim() || null,
    }
    const result = await saveSupplyGroup(group?.id ?? null, input)
    setBusy(false)
    if (!result.ok) {
      setErrors(
        result.error.field
          ? { [result.error.field]: result.error.message }
          : { form: result.error.message },
      )
      return
    }
    onSaved(input.sgc)
  }

  return (
    <Modal
      open
      title={group ? `Edit supply group ${group.sgc}` : 'Register supply group'}
      onClose={onClose}
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {errors.form && (
          <p
            role="alert"
            className="rounded-md bg-error-container px-4 py-3 text-on-error-container"
          >
            {errors.form}
          </p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            id="sg-sgc"
            label="Supply group code"
            inputMode="numeric"
            maxLength={6}
            value={form.sgc}
            onChange={set('sgc')}
            error={errors.sgc}
          />
          <Select
            id="sg-ownership"
            label="Ownership"
            options={OWNERSHIP}
            value={form.ownership}
            onChange={set('ownership')}
          />
        </div>
        <Input
          id="sg-utility"
          label="Utility or provider"
          value={form.utilityName}
          onChange={set('utilityName')}
          error={errors.utilityName}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Input
            id="sg-edition"
            label="STS edition"
            value={form.stsEdition}
            onChange={set('stsEdition')}
          />
          <Input
            id="sg-kr"
            label="Key revision"
            inputMode="numeric"
            value={form.keyRevision}
            onChange={set('keyRevision')}
            error={errors.keyRevision}
          />
          <Input
            id="sg-ti"
            label="Tariff index"
            inputMode="numeric"
            value={form.tariffIndex}
            onChange={set('tariffIndex')}
            error={errors.tariffIndex}
          />
        </div>
        <Input
          id="sg-expiry"
          label="Key expiry date"
          type="date"
          value={form.keyExpiresOn}
          onChange={set('keyExpiresOn')}
        />
        <Input
          id="sg-authref"
          label="Authorisation reference"
          value={form.authorisationReference}
          onChange={set('authorisationReference')}
          error={errors.authorisationReference}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="sg-doc" className="text-label-md font-semibold text-on-surface">
            Authorisation document
          </label>
          {form.documentPath && !file && (
            <span className="text-body-md text-on-surface-variant">
              A document is attached. Choose a file to replace it.
            </span>
          )}
          <input
            id="sg-doc"
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            aria-describedby={errors.document ? 'sg-doc-error' : undefined}
          />
          {errors.document && (
            <span id="sg-doc-error" className="text-label-md text-error">
              {errors.document}
            </span>
          )}
        </div>
        <Select
          id="sg-status"
          label="Status"
          options={STATUSES}
          value={form.status}
          onChange={set('status')}
          error={errors.status}
        />
        <label className="flex items-center gap-2 text-body-md">
          <input
            type="checkbox"
            checked={form.isDefault}
            onChange={(e) => setForm((f) => ({ ...f, isDefault: e.target.checked }))}
          />
          Default supply group for new meters
        </label>
        {errors.isDefault && <span className="text-label-md text-error">{errors.isDefault}</span>}
        <Textarea id="sg-notes" label="Notes" rows={3} value={form.notes} onChange={set('notes')} />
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
