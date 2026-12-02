import { Plus } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { PageHeader } from '@/components/data/PageHeader'
import { ComplianceBadges } from '@/components/electricity/ComplianceBadges'
import { Badge, Table, Td, Th } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import { listTariffs } from '@/services/electricity'
import { formatDate } from '@/utils/format'

const linkButton =
  'inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-label-md font-semibold text-on-primary hover:bg-primary-hover'

/** Tariffs with their compliance flags, worked out by the database from the recorded rates. */
export default function TariffsScreen() {
  const state = useResource(() => listTariffs(), 'tariffs-list')
  const notice = (useLocation().state as { notice?: string } | null)?.notice
  return (
    <>
      <PageHeader
        title="Tariffs"
        subtitle="Approved and charged electricity tariffs, and whether they comply."
        back={{ to: '/electricity-meters', label: 'Electricity & Meters' }}
        actions={
          <Link to="/electricity/tariffs/new" className={linkButton}>
            <Plus size={16} aria-hidden="true" /> Add Tariff
          </Link>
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
      <Panel title="Tariffs">
        <ResourceBoundary
          state={state}
          isEmpty={(d) => d.length === 0}
          empty="No tariffs have been recorded yet."
        >
          {(rows) => (
            <Table>
              <caption className="sr-only">Tariffs</caption>
              <thead>
                <tr>
                  <Th>Tariff</Th>
                  <Th>Provider</Th>
                  <Th>Supply group</Th>
                  <Th>Structure</Th>
                  <Th>Effective</Th>
                  <Th>Status</Th>
                  <Th>Compliance</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <Td>
                      <Link
                        to={`/electricity/tariffs/${t.id}`}
                        className="font-medium text-secondary hover:underline"
                      >
                        {t.name}
                      </Link>
                    </Td>
                    <Td>{t.provider}</Td>
                    <Td className="font-mono">{t.supplyGroupSgc ?? 'Any'}</Td>
                    <Td>
                      {t.structure === 'flat' ? 'Flat' : `Inclining block (${t.blocks.length})`}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {formatDate(t.effectiveFrom)}
                      {t.effectiveTo ? ` – ${formatDate(t.effectiveTo)}` : ' onwards'}
                    </Td>
                    <Td>
                      <Badge
                        tone={
                          t.status === 'active'
                            ? 'success'
                            : t.status === 'draft'
                              ? 'info'
                              : 'neutral'
                        }
                      >
                        {t.status === 'active'
                          ? 'Active'
                          : t.status === 'draft'
                            ? 'Draft'
                            : 'Retired'}
                      </Badge>
                    </Td>
                    <Td>
                      <ComplianceBadges compliance={t.compliance} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </ResourceBoundary>
      </Panel>
    </>
  )
}
