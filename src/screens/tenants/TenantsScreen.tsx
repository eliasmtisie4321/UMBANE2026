import { Plus, Search } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/auth/useAuth'
import { ErrorNotice, Panel } from '@/components/dashboard/Panel'
import { PageHeader } from '@/components/data/PageHeader'
import { Badge, Select, Table, Td, Th } from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useResource } from '@/hooks/useResource'
import { listTenants } from '@/services/tenants'
import {
  TENANT_PORTAL_LABEL,
  TENANT_PORTAL_TONE,
  type TenantPortal,
  type TenantRow,
} from '@/types/tenants'
import { formatDate } from '@/utils/format'
import { patchParams, readEnum } from '@/utils/listParams'
import { formatPhone } from '@/utils/phone'

const PORTALS = Object.keys(TENANT_PORTAL_LABEL) as TenantPortal[]
const PORTAL_FILTER = [
  { value: '', label: 'Any portal status' },
  ...PORTALS.map((p) => ({ value: p, label: TENANT_PORTAL_LABEL[p] })),
]
const HOME_FILTER = [
  { value: '', label: 'Any home' },
  { value: 'housed', label: 'Living at a property' },
  { value: 'none', label: 'No current home' },
]

/**
 * Tenant management (Quick Add → Manage tenants): every tenant with their home, meter, move-in date
 * and portal account. The list comes from list_tenants, for managers and administrators.
 */
export default function TenantsScreen() {
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const search = useDebouncedValue(q, 300)
  const portal = readEnum(params, 'portal', PORTALS)
  const home = readEnum(params, 'home', ['housed', 'none'] as const)
  const state = useResource(() => listTenants(search), `tenants-${search}`)
  const update = (patch: Record<string, string | undefined>) =>
    setParams(patchParams(params, patch), { replace: true })

  const data = state.data
  const rows = (data?.rows ?? []).filter(
    (r) =>
      (!portal || r.portal === portal) && (!home || (home === 'housed') === Boolean(r.propertyId)),
  )

  return (
    <>
      <PageHeader
        title="Tenants"
        subtitle={
          data
            ? `${data.total} ${data.total === 1 ? 'tenant' : 'tenants'} · ${data.withPortal} with a portal account · ${data.withoutHome} without a current home`
            : 'Your tenants, their homes and their portal accounts.'
        }
        actions={
          profile?.role === 'administrator' ? (
            <Link
              to="/customers/new?tenant=1"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-label-md font-semibold text-on-primary hover:bg-primary-hover"
            >
              <Plus size={16} aria-hidden="true" /> Add Tenant
            </Link>
          ) : undefined
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_14rem_14rem]">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="tenant-search" className="text-label-md font-semibold text-on-surface">
            Search tenants
          </label>
          <div className="relative">
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-outline"
            />
            <input
              id="tenant-search"
              type="search"
              value={q}
              onChange={(e) => update({ q: e.target.value })}
              placeholder="Name, email, phone, property or meter"
              className="w-full rounded-md border border-outline-variant bg-surface py-2.5 pl-10 pr-3.5 text-body-md placeholder:text-placeholder"
            />
          </div>
        </div>
        <Select
          id="tenant-portal"
          label="Portal account"
          options={PORTAL_FILTER}
          value={portal}
          onChange={(e) => update({ portal: e.target.value })}
        />
        <Select
          id="tenant-home"
          label="Home"
          options={HOME_FILTER}
          value={home}
          onChange={(e) => update({ home: e.target.value })}
        />
      </div>

      <Panel title="Tenant list" className="p-0">
        {state.status === 'loading' && (
          <div role="status" aria-label="Loading tenants" className="animate-pulse space-y-3 p-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-5 rounded bg-surface-container-high" />
            ))}
          </div>
        )}
        {state.status === 'error' && (
          <ErrorNotice message={state.error.message} onRetry={state.reload} />
        )}
        {data && rows.length === 0 && (
          <div className="rounded-md bg-surface-container-low px-4 py-10 text-center text-body-md text-on-surface-variant">
            {data.total === 0 ? (
              <p>
                No tenants yet. A customer becomes a tenant when they move in to a meter, get a
                portal account or are invited to the portal.
              </p>
            ) : (
              <p>No tenants match your search or filters.</p>
            )}
          </div>
        )}
        {data && rows.length > 0 && (
          <Table>
            <caption className="sr-only">Tenants</caption>
            <thead>
              <tr>
                <Th>Tenant</Th>
                <Th>Home</Th>
                <Th>Moved in</Th>
                <Th>Portal account</Th>
                <Th>Contact</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <TenantLine key={t.id} t={t} />
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  )
}

function TenantLine({ t }: { t: TenantRow }) {
  return (
    <tr>
      <Td>
        <Link to={`/customers/${t.id}`} className="font-medium text-primary hover:underline">
          {t.name}
        </Link>
        {t.status === 'inactive' && (
          <p className="text-label-sm text-on-surface-variant">Inactive</p>
        )}
      </Td>
      <Td>
        {t.propertyId ? (
          <>
            <Link to={`/properties/${t.propertyId}`} className="text-primary hover:underline">
              {t.propertyName}
            </Link>
            {t.meterId && (
              <Link
                to={`/electricity-meters/${t.meterId}`}
                className="block text-label-sm text-on-surface-variant hover:underline"
              >
                Meter {t.stsMeterNumber ?? t.serialNumber}
              </Link>
            )}
          </>
        ) : (
          <span className="text-on-surface-variant">
            No current home{t.pastHomes > 0 ? ' (moved out)' : ''}
          </span>
        )}
      </Td>
      <Td className="whitespace-nowrap">{t.startsOn ? formatDate(t.startsOn) : '-'}</Td>
      <Td>
        <Badge tone={TENANT_PORTAL_TONE[t.portal]}>{TENANT_PORTAL_LABEL[t.portal]}</Badge>
      </Td>
      <Td>
        <span className="block">{t.email ?? '-'}</span>
        {t.phone && (
          <span className="block whitespace-nowrap text-label-sm text-on-surface-variant">
            {formatPhone(t.phone)}
          </span>
        )}
      </Td>
    </tr>
  )
}
