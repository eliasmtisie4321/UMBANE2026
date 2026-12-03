import { Link } from 'react-router-dom'
import { Panel } from '@/components/dashboard/Panel'
import { inlineLink } from '@/components/data/linkStyles'
import { MonthBars } from '@/components/reports/MonthBars'
import { ReportFrame } from '@/components/reports/ReportFrame'
import {
  BarList,
  ChartPanel,
  FigureGrid,
  FilterSelect,
  ReportTable,
  type ReportColumn,
} from '@/components/reports/ReportParts'
import { Table, Td, Th } from '@/components/ui'
import { useReportParams } from '@/hooks/useReportParams'
import { useResource } from '@/hooks/useResource'
import { getVendingReport } from '@/services/reports'
import { purchaseState } from '@/services/vending'
import {
  ALERT_KIND_LABEL,
  BALANCE_SOURCE_LABEL,
  SEVERITY_LABEL,
  type VendingReport,
  type VendingReportRow,
} from '@/types/electricityMonitoring'
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatRand,
  formatRandCompact,
  monthLabel,
} from '@/utils/format'
import { filterNote, kwh, percent, versus } from '@/utils/reportFormat'
import type { ReportSection } from '@/utils/reportPdf'

const meterOf = (r: { stsMeterNumber: string | null; serialNumber: string }) =>
  r.stsMeterNumber ?? r.serialNumber

const status = (r: VendingReportRow) =>
  purchaseState({
    paymentStatus: r.paymentStatus as Parameters<typeof purchaseState>[0]['paymentStatus'],
    vendStatus: r.vendStatus as Parameters<typeof purchaseState>[0]['vendStatus'],
  }).label

const COLUMNS: ReportColumn<VendingReportRow>[] = [
  { label: 'Date', text: (r) => formatDate(r.day), csv: (r) => r.day },
  { label: 'Reference', text: (r) => r.reference, csv: (r) => r.reference },
  { label: 'Tenant', weight: 1.5, text: (r) => r.customerName ?? '-', csv: (r) => r.customerName },
  { label: 'Meter', text: meterOf, csv: meterOf },
  { label: 'Property', weight: 1.5, text: (r) => r.propertyName, csv: (r) => r.propertyName },
  {
    label: 'Amount',
    align: 'right',
    text: (r) => formatRand(r.amount, { cents: true }),
    csv: (r) => r.amount,
  },
  {
    label: 'Units (kWh)',
    align: 'right',
    text: (r) => (r.units === null ? '-' : formatNumber(r.units)),
    csv: (r) => r.units,
  },
  {
    label: 'Status',
    weight: 1.5,
    text: (r) => status(r) + (r.failureReason ? ` (${r.failureReason})` : ''),
    csv: (r) => `${r.paymentStatus}/${r.vendStatus}`,
  },
]

function figures(r: VendingReport) {
  const answered = r.issued + r.failed
  return [
    {
      label: 'Electricity sales',
      value: formatRand(r.sales),
      detail: versus(r.sales, r.salesPrior),
    },
    {
      label: 'Units issued',
      value: kwh(r.units),
      detail: `${formatNumber(r.purchases)} paid purchases · average ${formatRand(r.averagePurchase, { cents: true })}`,
    },
    {
      label: 'Token delivery success',
      value: answered > 0 ? percent(r.issued, answered) : '-',
      detail: `${formatNumber(r.issued)} issued · ${formatNumber(r.failed)} failed · ${formatNumber(r.pending)} awaiting the provider`,
      tone: r.failed > 0 ? ('error' as const) : undefined,
    },
    {
      label: 'Refunds and failed payments',
      value: formatRand(r.refundedAmount),
      detail: `${formatNumber(r.refunded)} refunded · ${formatNumber(r.paymentFailed)} payments failed or cancelled`,
    },
  ]
}

const TARIFF_ISSUES: Array<[keyof VendingReport['tariffIssues'][number], string]> = [
  ['isExpired', 'Ended'],
  ['expiresWithin30Days', 'Ends within 30 days'],
  ['missingApproval', 'No approval document'],
  ['exceedsApproved', 'Above the approved rate'],
  ['approvedRatesMissing', 'Approved rates missing'],
]
const tariffIssueText = (t: VendingReport['tariffIssues'][number]) =>
  TARIFF_ISSUES.filter(([k]) => t[k])
    .map(([, l]) => l)
    .join(', ')

function sections(r: VendingReport): ReportSection[] {
  return [
    { kind: 'figures', heading: 'Summary', items: figures(r) },
    {
      kind: 'table',
      heading: 'By month',
      columns: [
        { label: 'Month' },
        { label: 'Sales', align: 'right' },
        { label: 'Units', align: 'right' },
        { label: 'Failed', align: 'right' },
      ],
      rows: r.months.map((m) => [
        monthLabel(m.month, 'long'),
        formatRand(m.sales),
        kwh(m.units),
        formatNumber(m.failed),
      ]),
    },
    {
      kind: 'table',
      heading: 'By property',
      columns: [
        { label: 'Property', weight: 3 },
        { label: 'Purchases', align: 'right' },
        { label: 'Sales', align: 'right' },
        { label: 'Units', align: 'right' },
      ],
      rows: r.byProperty.map((p) => [
        p.name,
        formatNumber(p.purchases),
        formatRand(p.sales),
        kwh(p.units ?? 0),
      ]),
    },
    {
      kind: 'table',
      heading: 'Low balance (estimated)',
      columns: [
        { label: 'Meter' },
        { label: 'Property', weight: 2 },
        { label: 'Estimated left', align: 'right' },
        { label: 'Days left', align: 'right' },
      ],
      rows: r.lowBalance.map((m) => [
        meterOf(m),
        m.propertyName,
        kwh(m.estRemainingKwh ?? 0),
        String(m.estDaysRemaining ?? '-'),
      ]),
    },
    {
      kind: 'table',
      heading: 'Prepaid meters with no purchase in the period',
      columns: [{ label: 'Meter' }, { label: 'Property', weight: 2 }, { label: 'Last purchase' }],
      rows: r.noPurchaseMeters.map((m) => [
        meterOf(m),
        m.propertyName,
        m.lastPurchaseAt ? formatDate(m.lastPurchaseAt) : 'Never',
      ]),
    },
    {
      kind: 'table',
      heading: 'Tariff compliance issues',
      columns: [
        { label: 'Tariff', weight: 2 },
        { label: 'Issues', weight: 3 },
      ],
      rows: r.tariffIssues.map((t) => [t.name, tariffIssueText(t)]),
    },
    {
      kind: 'table',
      heading: 'Revenue protection: for investigation',
      columns: [{ label: 'Type' }, { label: 'Severity' }, { label: 'Detail', weight: 4 }],
      rows: r.revenueProtection.map((a) => [
        ALERT_KIND_LABEL[a.kind],
        SEVERITY_LABEL[a.severity],
        `${a.title}. ${a.detail ?? ''}`,
      ]),
    },
    {
      kind: 'table',
      heading: 'Purchases',
      columns: COLUMNS.map((c) => ({ label: c.label, align: c.align, weight: c.weight })),
      rows: r.rows.map((row) => COLUMNS.map((c) => c.text(row))),
    },
  ]
}

export default function VendingReportScreen() {
  const p = useReportParams()
  const property = /^[0-9a-f-]{36}$/i.test(p.filter('property')) ? p.filter('property') : ''
  const state = useResource(
    () => getVendingReport(p.range, { property }),
    JSON.stringify([p.range, property]),
  )
  const propertyOptions = (state.data?.properties ?? []).map((x) => ({
    value: x.id,
    label: x.name,
  }))
  return (
    <ReportFrame
      title="Prepaid electricity report"
      subtitle="Sales, units issued, token delivery, refunds, low balances, tariff compliance and patterns to investigate."
      params={p}
      state={state}
      filters={
        <FilterSelect
          id="property"
          label="Property"
          value={property}
          options={propertyOptions}
          onChange={(v) => p.update({ property: v })}
        />
      }
      filterSummary={filterNote('Property', property, propertyOptions)}
      exports={{ columns: COLUMNS, rows: (r) => r.rows, sections }}
    >
      {(r) => (
        <>
          <FigureGrid label="Summary" figures={figures(r)} />
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <ChartPanel title="Monthly sales" subtitle="Paid purchases" className="xl:col-span-2">
              {(asTable) => (
                <MonthBars
                  points={r.months.map((m) => ({ month: m.month, values: [m.sales] }))}
                  series={[{ name: 'Sales' }]}
                  caption="Prepaid electricity sales by month"
                  format={(v) => formatRand(v)}
                  formatAxis={formatRandCompact}
                  asTable={asTable}
                />
              )}
            </ChartPanel>
            <Panel title="By property" subtitle="Highest sales first">
              <BarList
                items={r.byProperty.map((x) => ({
                  label: x.name,
                  value: x.sales,
                  display: `${formatRand(x.sales)} (${percent(x.sales, r.sales)})`,
                }))}
                formatOther={(v) => formatRand(v)}
                empty="No purchases in this period."
              />
            </Panel>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Panel
              title="Low balance"
              subtitle="Estimated from the last balance reported and average daily use"
            >
              {r.lowBalance.length === 0 ? (
                <p className="text-on-surface-variant">No meters close to running out.</p>
              ) : (
                <Table>
                  <caption className="sr-only">Meters with a low estimated balance</caption>
                  <thead>
                    <tr>
                      <Th>Meter</Th>
                      <Th className="text-right">Estimated left</Th>
                      <Th className="text-right">Days left</Th>
                      <Th>Balance from</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.lowBalance.map((m) => (
                      <tr key={m.id}>
                        <Td>
                          <Link className={inlineLink} to={`/electricity-meters/${m.id}`}>
                            {meterOf(m)}
                          </Link>
                          <span className="block text-body-sm">{m.propertyName}</span>
                        </Td>
                        <Td className="text-right">{kwh(m.estRemainingKwh ?? 0)}</Td>
                        <Td className="text-right">{m.estDaysRemaining ?? '-'}</Td>
                        <Td>
                          {m.balanceSource ? BALANCE_SOURCE_LABEL[m.balanceSource] : '-'}
                          {m.balanceRecordedAt && (
                            <span className="block text-body-sm">
                              {formatDateTime(m.balanceRecordedAt)}
                            </span>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Panel>
            <Panel
              title="Revenue protection"
              subtitle="Patterns for a person to investigate. None of these is proof of wrongdoing."
            >
              {r.revenueProtection.length === 0 ? (
                <p className="text-on-surface-variant">Nothing to investigate.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {r.revenueProtection.map((a) => (
                    <li key={a.id}>
                      <span className="block text-label-md text-on-surface-variant">
                        {ALERT_KIND_LABEL[a.kind]} · {SEVERITY_LABEL[a.severity]}
                      </span>
                      <span className="block font-medium">{a.title}</span>
                      {a.detail && <span className="block text-body-sm">{a.detail}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="No purchases in this period" subtitle="Prepaid meters in service">
              {r.noPurchaseMeters.length === 0 ? (
                <p className="text-on-surface-variant">Every prepaid meter had a purchase.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {r.noPurchaseMeters.slice(0, 20).map((m) => (
                    <li key={m.id}>
                      <Link className={inlineLink} to={`/electricity-meters/${m.id}`}>
                        {meterOf(m)}
                      </Link>{' '}
                      · {m.propertyName} · last purchase{' '}
                      {m.lastPurchaseAt ? formatDate(m.lastPurchaseAt) : 'never'}
                    </li>
                  ))}
                  {r.noPurchaseMeters.length > 20 && (
                    <li className="text-on-surface-variant">
                      And {formatNumber(r.noPurchaseMeters.length - 20)} more (in the PDF).
                    </li>
                  )}
                </ul>
              )}
            </Panel>
            <Panel title="Tariff compliance" subtitle="Active tariffs that need attention">
              {r.tariffIssues.length === 0 ? (
                <p className="text-on-surface-variant">No issues with active tariffs.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {r.tariffIssues.map((t) => (
                    <li key={t.id}>
                      <Link className={inlineLink} to={`/electricity/tariffs/${t.id}`}>
                        {t.name}
                      </Link>
                      : {tariffIssueText(t)}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <ReportTable
            title="Purchases"
            subtitle="Every purchase in the period, newest first."
            columns={COLUMNS}
            rows={r.rows}
            rowCount={r.rowCount}
            empty="No purchases in this period."
          />
        </>
      )}
    </ReportFrame>
  )
}
