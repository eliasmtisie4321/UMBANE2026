import { Building2, ChevronRight, Clock, Gauge, LifeBuoy, ReceiptText, Zap } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { StatusBadge } from '@/components/data/StatusBadge'
import { useResource } from '@/hooks/useResource'
import { isMyAccountLinked } from '@/services/customerPortal'
import { listProperties } from '@/services/properties'

const query = { search: '', sort: 'name' as const, ascending: true, page: 1, pageSize: 5 }
const filters = { type: '' as const, status: '' as const, customerId: '' }

/** Tenant landing panel. Property records are selected through RLS for the signed-in customer. */
export default function TenantWorkspace() {
  const properties = useResource(
    () => listProperties(query, filters),
    'tenant-registered-properties',
  )
  const linked = useResource(() => isMyAccountLinked(), 'tenant-account-linked')

  return (
    <div className="mt-6 flex flex-col gap-5">
      {linked.data === false && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-outline-variant bg-surface-container px-4 py-3"
        >
          <Clock size={20} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="font-semibold text-on-surface">Your account is waiting to be linked</p>
            <p className="mt-1 text-sm text-on-surface-variant">
              Your property manager has been told you signed up. Once they link your account to
              your home, you will see your property, electricity, invoices and support requests
              here. If it takes more than a couple of working days, contact them.
            </p>
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Link to="/properties" className="group rounded-xl border border-outline-variant bg-surface p-4 hover:bg-surface-container-low">
          <Building2 size={20} className="mb-3 text-primary" aria-hidden="true" />
          <span className="block font-semibold text-on-surface">My properties</span>
          <span className="mt-1 block text-sm text-on-surface-variant">View your registered addresses</span>
          <ChevronRight size={16} className="mt-3 text-primary transition-transform group-hover:translate-x-1" aria-hidden="true" />
        </Link>
        <Link to="/electricity-meters" className="group rounded-xl border border-outline-variant bg-surface p-4 hover:bg-surface-container-low">
          <Zap size={20} className="mb-3 text-primary" aria-hidden="true" />
          <span className="block font-semibold text-on-surface">Electricity</span>
          <span className="mt-1 block text-sm text-on-surface-variant">View your linked meters</span>
          <ChevronRight size={16} className="mt-3 text-primary transition-transform group-hover:translate-x-1" aria-hidden="true" />
        </Link>
        <Link to="/invoices" className="group rounded-xl border border-outline-variant bg-surface p-4 hover:bg-surface-container-low">
          <ReceiptText size={20} className="mb-3 text-primary" aria-hidden="true" />
          <span className="block font-semibold text-on-surface">Invoices</span>
          <span className="mt-1 block text-sm text-on-surface-variant">Review balances and payments</span>
          <ChevronRight size={16} className="mt-3 text-primary transition-transform group-hover:translate-x-1" aria-hidden="true" />
        </Link>
        <Link to="/support-tickets" className="group rounded-xl border border-outline-variant bg-surface p-4 hover:bg-surface-container-low">
          <LifeBuoy size={20} className="mb-3 text-primary" aria-hidden="true" />
          <span className="block font-semibold text-on-surface">Help & support</span>
          <span className="mt-1 block text-sm text-on-surface-variant">Raise or follow a complaint</span>
          <ChevronRight size={16} className="mt-3 text-primary transition-transform group-hover:translate-x-1" aria-hidden="true" />
        </Link>
      </div>

      <Panel
        title="Your registered properties"
        subtitle="Only properties linked to your signed-in customer account are shown."
        action={<Link to="/properties" className="text-sm font-semibold text-primary hover:underline">View all</Link>}
      >
        <ResourceBoundary
          state={properties}
          isEmpty={(page) => page.rows.length === 0}
          empty={
            <div className="py-4 text-center">
              <Building2 size={28} className="mx-auto mb-2 text-outline" aria-hidden="true" />
              <p className="font-semibold text-on-surface">No properties are linked to your account yet.</p>
              <p className="mt-1 text-sm text-on-surface-variant">Contact the property administrator if you think a property should be listed here.</p>
            </div>
          }
        >
          {(page) => (
            <ul className="divide-y divide-outline-variant">
              {page.rows.map((property) => (
                <li key={property.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <Link to={`/properties/${property.id}`} className="font-semibold text-primary hover:underline">
                      {property.name ?? property.address}
                    </Link>
                    <p className="mt-1 text-sm text-on-surface-variant">
                      {[property.address, property.suburb, property.city].filter(Boolean).join(', ')}
                    </p>
                    <p className="mt-1 text-label-md text-on-surface-variant">
                      {property.reference ? `Reference ${property.reference} · ` : ''}{property.meterCount} linked {property.meterCount === 1 ? 'meter' : 'meters'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={property.status} />
                    <Link
                      to={`/electricity-meters?property=${encodeURIComponent(property.id)}`}
                      className="inline-flex items-center gap-1 rounded-md border border-outline-variant px-3 py-2 text-sm font-semibold text-primary hover:bg-surface-container"
                    >
                      <Gauge size={15} aria-hidden="true" /> Meters
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </ResourceBoundary>
      </Panel>
    </div>
  )
}
