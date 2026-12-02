import { LogOut, UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { CustomerPicker } from '@/components/data/CustomerPicker'
import { Badge, Button, Input, Modal, Table, Td, Th } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import { addOccupancy, endOccupancy, listOccupancies } from '@/services/electricity'
import type { Occupancy } from '@/types/electricity'
import type { CustomerOption } from '@/types/properties'
import { businessToday } from '@/utils/consumption'
import { formatDate } from '@/utils/format'

/**
 * Who has occupied the meter, and when. Tenants only ever see readings from their own occupancy,
 * so the dates here decide what each tenant can see. Managers and administrators record moves.
 */
export function OccupancyPanel({
  meterId,
  propertyId,
  canEdit,
}: {
  meterId: string
  propertyId: string
  canEdit: boolean
}) {
  const [version, setVersion] = useState(0)
  const [adding, setAdding] = useState(false)
  const [ending, setEnding] = useState<Occupancy | null>(null)
  const state = useResource(() => listOccupancies(meterId), `occupancy-${meterId}-${version}`)
  const current = state.data?.find((o) => o.status === 'active' && !o.endsOn)
  const done = () => {
    setAdding(false)
    setEnding(null)
    setVersion((v) => v + 1)
  }

  return (
    <Panel
      title="Tenant occupancy"
      subtitle="A tenant sees this meter's readings only from their move-in to their move-out."
      action={
        canEdit && !current ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            <UserPlus size={16} aria-hidden="true" /> Record move-in
          </Button>
        ) : undefined
      }
    >
      <ResourceBoundary
        state={state}
        isEmpty={(d) => d.length === 0}
        empty="No tenant has been recorded for this meter."
      >
        {(rows) => (
          <Table>
            <caption className="sr-only">Tenant occupancy</caption>
            <thead>
              <tr>
                <Th>Tenant</Th>
                <Th>Moved in</Th>
                <Th>Moved out</Th>
                <Th>Status</Th>
                {canEdit && (
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <Td>{o.customerName}</Td>
                  <Td className="whitespace-nowrap">{formatDate(o.startsOn)}</Td>
                  <Td className="whitespace-nowrap">{o.endsOn ? formatDate(o.endsOn) : '-'}</Td>
                  <Td>
                    <Badge tone={o.status === 'active' ? 'success' : 'neutral'}>
                      {o.status === 'active' ? 'Current' : 'Ended'}
                    </Badge>
                  </Td>
                  {canEdit && (
                    <Td>
                      {o.status === 'active' && (
                        <Button variant="ghost" onClick={() => setEnding(o)}>
                          <LogOut size={16} aria-hidden="true" /> Record move-out
                        </Button>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </ResourceBoundary>
      {adding && (
        <MoveInDialog
          meterId={meterId}
          propertyId={propertyId}
          onClose={() => setAdding(false)}
          onSaved={done}
        />
      )}
      {ending && (
        <MoveOutDialog occupancy={ending} onClose={() => setEnding(null)} onSaved={done} />
      )}
    </Panel>
  )
}

function MoveInDialog({
  meterId,
  propertyId,
  onClose,
  onSaved,
}: {
  meterId: string
  propertyId: string
  onClose: () => void
  onSaved: () => void
}) {
  const [customer, setCustomer] = useState<CustomerOption | null>(null)
  const [startsOn, setStartsOn] = useState(businessToday())
  const [errors, setErrors] = useState<{ customer?: string; startsOn?: string; form?: string }>({})
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const next: typeof errors = {}
    if (!customer) next.customer = 'Choose the tenant.'
    if (!startsOn) next.startsOn = 'Enter the move-in date.'
    setErrors(next)
    if (next.customer || next.startsOn) return
    setBusy(true)
    const result = await addOccupancy({
      meterId,
      propertyId,
      customerId: customer!.id,
      startsOn,
      notes: null,
    })
    setBusy(false)
    if (!result.ok) {
      setErrors(
        result.error.field === 'startsOn'
          ? { startsOn: result.error.message }
          : { form: result.error.message },
      )
      return
    }
    onSaved()
  }

  return (
    <Modal open title="Record move-in" onClose={onClose}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {errors.form && (
          <p
            role="alert"
            className="rounded-md bg-error-container px-4 py-3 text-on-error-container"
          >
            {errors.form}
          </p>
        )}
        <CustomerPicker
          id="occ-customer"
          label="Tenant"
          selected={customer}
          onSelect={setCustomer}
          error={errors.customer}
        />
        <Input
          id="occ-start"
          label="Move-in date"
          type="date"
          value={startsOn}
          onChange={(e) => setStartsOn(e.target.value)}
          error={errors.startsOn}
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

function MoveOutDialog({
  occupancy,
  onClose,
  onSaved,
}: {
  occupancy: Occupancy
  onClose: () => void
  onSaved: () => void
}) {
  const [endsOn, setEndsOn] = useState(businessToday())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!endsOn) {
      setError('Enter the move-out date.')
      return
    }
    setBusy(true)
    const result = await endOccupancy(occupancy.id, endsOn)
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onSaved()
  }

  return (
    <Modal open title={`Record move-out: ${occupancy.customerName}`} onClose={onClose}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <p className="text-body-md text-on-surface-variant">
          Their readings and history are kept. The next tenant will not see them.
        </p>
        <Input
          id="occ-end"
          label="Move-out date"
          type="date"
          min={occupancy.startsOn}
          value={endsOn}
          onChange={(e) => setEndsOn(e.target.value)}
          error={error ?? undefined}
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
