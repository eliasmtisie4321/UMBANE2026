import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { inlineLink } from '@/components/data/linkStyles'
import { PageHeader } from '@/components/data/PageHeader'
import { MonthBars } from '@/components/reports/MonthBars'
import { BarList, ChartPanel, FigureGrid } from '@/components/reports/ReportParts'
import { Badge, Button, Input, Modal, Select, Table, Td, Textarea, Th } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import {
  acknowledgeAlert,
  createAlertTask,
  getElectricityOverview,
  resolveAlert,
  runAlertCheck,
  saveAlertSettings,
} from '@/services/electricityMonitoring'
import { listTeam } from '@/services/team'
import {
  ALERT_KIND_LABEL,
  ALERT_TASK_CATEGORIES,
  SEVERITY_LABEL,
  SEVERITY_TONE,
  suggestedTaskCategory,
  type AlertRow,
  type AlertSettings,
  type AlertTaskCategory,
  type AlertThresholds,
  type ElectricityOverview,
} from '@/types/electricityMonitoring'
import { formatDateTime, formatNumber, formatRand, formatRandCompact } from '@/utils/format'
import { kwh, kwhAxis } from '@/utils/reportFormat'

/**
 * The administrator's electricity overview: meters, prepaid sales, balances, vending problems,
 * keys, tariffs, communication and open alerts. Every number comes from stored records
 * (electricity_overview); estimates are labelled as estimates.
 */
export default function ElectricityDashboardScreen() {
  const [version, setVersion] = useState(0)
  const [checking, setChecking] = useState(false)
  const [checkNotice, setCheckNotice] = useState<string | null>(null)
  const state = useResource(() => getElectricityOverview(), `electricity-overview-${version}`)

  async function onRunCheck() {
    setChecking(true)
    setCheckNotice(null)
    const r = await runAlertCheck()
    setChecking(false)
    setCheckNotice(
      r.ok
        ? `Check finished: ${r.data.done} new or worse, ${r.data.resolved} cleared${r.data.failed ? `, ${r.data.failed} failed` : ''}.`
        : r.error.message,
    )
    setVersion((v) => v + 1)
  }

  return (
    <>
      <PageHeader
        title="Electricity Dashboard"
        subtitle="Meters, prepaid sales, balances and alerts across your properties."
        actions={
          <>
            <Link className={inlineLink} to="/reports/vending">
              Prepaid electricity report
            </Link>
            <Button variant="secondary" onClick={onRunCheck} disabled={checking}>
              {checking ? 'Checking…' : 'Run check now'}
            </Button>
          </>
        }
      />
      {checkNotice && (
        <p role="status" className="mb-4 rounded-md bg-surface-container px-4 py-3 text-body-md">
          {checkNotice}
        </p>
      )}
      <ResourceBoundary state={state}>
        {(o) => <Overview o={o} onChanged={() => setVersion((v) => v + 1)} />}
      </ResourceBoundary>
    </>
  )
}

function figures(o: ElectricityOverview) {
  const comm = o.communication
  return [
    {
      label: 'Electricity meters',
      value: formatNumber(o.meters),
      detail: `${formatNumber(o.prepaidActive)} prepaid and ${formatNumber(o.creditActive)} credit in service${o.modeNotSet ? ` · ${formatNumber(o.modeNotSet)} not set up yet` : ''}`,
    },
    {
      label: 'Prepaid sales this month',
      value: formatRand(o.salesMonth),
      detail: `${kwh(o.unitsMonth)} issued · ${formatRand(o.sales12Months)} over 12 months`,
    },
    {
      label: 'Low balance (estimated)',
      value: formatNumber(o.lowBalance),
      detail:
        o.balancesKnown === 0
          ? 'No meter balances recorded yet'
          : `Within ${o.settings.warningDays} days of running out · ${formatNumber(o.balancesKnown)} meters with a balance`,
      tone: o.lowBalance > 0 ? ('warning' as const) : undefined,
    },
    {
      label: 'Vending problems',
      value: formatNumber(o.failedVends + o.pendingVends),
      detail: `${formatNumber(o.failedVends)} paid without a token · ${formatNumber(o.pendingVends)} awaiting the provider`,
      tone: o.failedVends > 0 ? ('error' as const) : undefined,
    },
    {
      label: 'Pending maintenance',
      value: formatNumber(o.pendingMaintenance),
      detail: 'Scheduled, pending or in progress',
    },
    {
      label: 'Expiring SGC keys',
      value: formatNumber(o.expiringKeys),
      detail: `Expired or within ${o.settings.expiryDays ?? 30} days`,
      tone: o.expiringKeys > 0 ? ('warning' as const) : undefined,
    },
    {
      label: 'Tariff compliance',
      value: `${formatNumber(o.tariffsActive - o.tariffIssues)} of ${formatNumber(o.tariffsActive)}`,
      detail:
        o.tariffIssues > 0
          ? `${formatNumber(o.tariffIssues)} active tariffs need attention`
          : 'Active tariffs without issues',
      tone: o.tariffIssues > 0 ? ('warning' as const) : undefined,
    },
    {
      label: 'Meter communication',
      value: `${formatNumber(comm.online)} online`,
      detail: `${formatNumber(comm.offline)} offline · ${formatNumber(comm.unknown)} unknown · ${formatNumber(comm.notApplicable)} not remote`,
      tone: comm.offline > 0 ? ('warning' as const) : undefined,
    },
  ]
}

function Overview({ o, onChanged }: { o: ElectricityOverview; onChanged: () => void }) {
  return (
    <>
      <FigureGrid label="Electricity summary" figures={figures(o)} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ChartPanel
          title="Monthly electricity sales"
          subtitle="Paid prepaid purchases, last 12 months"
        >
          {(asTable) => (
            <MonthBars
              points={o.months.map((m) => ({ month: m.month, values: [m.sales] }))}
              series={[{ name: 'Sales' }]}
              caption="Prepaid electricity sales by month"
              format={(v) => formatRand(v)}
              formatAxis={formatRandCompact}
              asTable={asTable}
            />
          )}
        </ChartPanel>
        <ChartPanel
          title="Monthly consumption"
          subtitle="kWh used (from readings) and kWh issued in tokens"
        >
          {(asTable) => (
            <MonthBars
              points={o.months.map((m) => ({ month: m.month, values: [m.kwh, m.units] }))}
              series={[{ name: 'Used' }, { name: 'Issued' }]}
              caption="Electricity used and issued by month"
              format={kwh}
              formatAxis={kwhAxis}
              asTable={asTable}
            />
          )}
        </ChartPanel>
        <Panel title="Purchases by property" subtitle="Last 12 months">
          <BarList
            items={o.byProperty.map((p) => ({
              label: p.name,
              value: p.sales,
              display: `${formatRand(p.sales)} · ${kwh(p.units ?? 0)}`,
            }))}
            empty="No prepaid purchases yet."
          />
        </Panel>
        <ChartPanel title="Failed vending" subtitle="Paid purchases the provider could not issue">
          {(asTable) => (
            <MonthBars
              points={o.months.map((m) => ({ month: m.month, values: [m.failed] }))}
              series={[{ name: 'Failed' }]}
              caption="Failed vending transactions by month"
              format={(v) => formatNumber(v)}
              formatAxis={(v) => formatNumber(v)}
              asTable={asTable}
            />
          )}
        </ChartPanel>
      </div>
      <AlertsPanel alerts={o.alerts} onChanged={onChanged} />
      <SettingsPanel settings={o.settings} onSaved={onChanged} />
    </>
  )
}

const FIELDS: Array<{
  name: keyof Omit<AlertThresholds, 'enabled'>
  label: string
  hint: string
  min: number
  max: number
}> = [
  {
    name: 'warningDays',
    label: 'Warn when days left',
    hint: 'Estimated from the last balance and average daily use.',
    min: 1,
    max: 30,
  },
  {
    name: 'urgentDays',
    label: 'Urgent when days left',
    hint: 'No more than the warning.',
    min: 1,
    max: 30,
  },
  {
    name: 'criticalDays',
    label: 'Critical when days left',
    hint: 'No more than the urgent one.',
    min: 0,
    max: 30,
  },
  {
    name: 'unusualPercent',
    label: 'Unusual use at (%)',
    hint: 'Last 14 days against the 90 before. 200 flags double or half.',
    min: 150,
    max: 1000,
  },
  {
    name: 'noPurchaseDays',
    label: 'No purchases for (days)',
    hint: 'Occupied prepaid meters. 0 switches this off.',
    min: 0,
    max: 365,
  },
  {
    name: 'expiryDays',
    label: 'Warn of expiring keys and tariffs (days)',
    hint: 'How far ahead.',
    min: 1,
    max: 180,
  },
]

function SettingsPanel({ settings, onSaved }: { settings: AlertSettings; onSaved: () => void }) {
  const [form, setForm] = useState<AlertThresholds>({
    enabled: settings.enabled,
    warningDays: settings.warningDays,
    urgentDays: settings.urgentDays,
    criticalDays: settings.criticalDays,
    unusualPercent: settings.unusualPercent,
    noPurchaseDays: settings.noPurchaseDays,
    expiryDays: settings.expiryDays,
  })
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const bad = FIELDS.find((f) => {
      const v = form[f.name]
      return !Number.isInteger(v) || v < f.min || v > f.max
    })
    if (bad) {
      setMessage({
        ok: false,
        text: `${bad.label}: enter a whole number from ${bad.min} to ${bad.max}.`,
      })
      return
    }
    setBusy(true)
    const r = await saveAlertSettings(form)
    setBusy(false)
    setMessage(
      r.ok ? { ok: true, text: 'Alert settings saved.' } : { ok: false, text: r.error.message },
    )
    if (r.ok) onSaved()
  }

  const last = settings.lastResult
  return (
    <Panel
      title="Alert settings"
      subtitle={
        settings.lastRunAt
          ? `Checked daily. Last check ${formatDateTime(settings.lastRunAt)}${last?.error ? ` failed: ${last.error}` : `: ${last?.checked ?? 0} conditions found, ${last?.resolved ?? 0} cleared`}.`
          : 'Checked daily. Not run yet.'
      }
      className="mt-6"
    >
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <label className="flex items-center gap-2 text-body-md">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          Run the electricity check every morning
        </label>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {FIELDS.map((f) => (
            <Input
              key={f.name}
              id={`alert-${f.name}`}
              label={f.label}
              hint={f.hint}
              type="number"
              min={f.min}
              max={f.max}
              value={String(form[f.name])}
              onChange={(e) => setForm({ ...form, [f.name]: Number(e.target.value) })}
            />
          ))}
        </div>
        {message && (
          <p role={message.ok ? 'status' : 'alert'} className={message.ok ? '' : 'text-error'}>
            {message.text}
          </p>
        )}
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      </form>
    </Panel>
  )
}

type Action = { kind: 'task' | 'resolve'; alert: AlertRow } | null

function AlertsPanel({ alerts, onChanged }: { alerts: AlertRow[]; onChanged: () => void }) {
  const [action, setAction] = useState<Action>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function onAcknowledge(a: AlertRow) {
    const r = await acknowledgeAlert(a.id)
    setNotice(r.ok ? `Acknowledged: ${a.title}` : r.error.message)
    onChanged()
  }

  return (
    <Panel
      title="Open alerts"
      subtitle="Raised by the daily electricity check. Unusual use is flagged for a person to look at; it is not an accusation."
      className="mt-6"
    >
      {notice && (
        <p role="status" className="mb-3 text-body-md">
          {notice}
        </p>
      )}
      {alerts.length === 0 ? (
        <p className="text-on-surface-variant">No open alerts.</p>
      ) : (
        <Table>
          <caption className="sr-only">Open electricity alerts</caption>
          <thead>
            <tr>
              <Th>Severity</Th>
              <Th>Alert</Th>
              <Th>Where</Th>
              <Th>Since</Th>
              <Th>Follow-up</Th>
              <Th>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {alerts.map((a) => (
              <tr key={a.id}>
                <Td>
                  <Badge tone={SEVERITY_TONE[a.severity]}>{SEVERITY_LABEL[a.severity]}</Badge>
                  {a.status === 'acknowledged' && (
                    <span className="mt-1 block text-body-sm text-on-surface-variant">
                      Acknowledged
                    </span>
                  )}
                </Td>
                <Td>
                  <span className="block text-label-md text-on-surface-variant">
                    {ALERT_KIND_LABEL[a.kind]}
                  </span>
                  <span className="block font-medium">{a.title}</span>
                  {a.detail && <span className="block text-body-sm">{a.detail}</span>}
                </Td>
                <Td>
                  {a.meterId ? (
                    <Link className={inlineLink} to={`/electricity-meters/${a.meterId}`}>
                      {a.propertyName ?? 'Meter'}
                    </Link>
                  ) : (
                    (a.propertyName ?? '—')
                  )}
                  {a.customerName && (
                    <span className="block text-body-sm text-on-surface-variant">
                      {a.customerName}
                    </span>
                  )}
                </Td>
                <Td>{formatDateTime(a.firstSeenAt)}</Td>
                <Td>
                  {a.taskId ? (
                    <Link className={inlineLink} to={`/tasks/${a.taskId}`}>
                      {a.taskReference ?? 'Task'}
                    </Link>
                  ) : (
                    '—'
                  )}
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-2">
                    {a.status === 'open' && (
                      <Button variant="secondary" onClick={() => onAcknowledge(a)}>
                        Acknowledge
                      </Button>
                    )}
                    {(!a.taskId || a.taskStatus === 'done' || a.taskStatus === 'cancelled') && (
                      <Button
                        variant="secondary"
                        onClick={() => setAction({ kind: 'task', alert: a })}
                      >
                        Create task
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      onClick={() => setAction({ kind: 'resolve', alert: a })}
                    >
                      Resolve
                    </Button>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {action?.kind === 'task' && (
        <TaskModal
          alert={action.alert}
          onClose={() => setAction(null)}
          onDone={(m) => {
            setAction(null)
            setNotice(m)
            onChanged()
          }}
        />
      )}
      {action?.kind === 'resolve' && (
        <ResolveModal
          alert={action.alert}
          onClose={() => setAction(null)}
          onDone={(m) => {
            setAction(null)
            setNotice(m)
            onChanged()
          }}
        />
      )}
    </Panel>
  )
}

function TaskModal({
  alert,
  onClose,
  onDone,
}: {
  alert: AlertRow
  onClose: () => void
  onDone: (message: string) => void
}) {
  const team = useResource(() => listTeam(), 'alert-task-team')
  const [assignee, setAssignee] = useState('')
  const [category, setCategory] = useState<AlertTaskCategory>(suggestedTaskCategory(alert.kind))
  const [due, setDue] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const r = await createAlertTask(alert.id, {
      assignedTo: assignee || null,
      category,
      dueDate: due || null,
      notes,
    })
    setBusy(false)
    if (r.ok) onDone(`Follow-up task created for: ${alert.title}`)
    else setError(r.error.message)
  }

  const people = (team.data ?? []).filter((m) => m.isActive)
  return (
    <Modal open title="Create a follow-up task" onClose={onClose}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <p className="text-body-md">{alert.title}</p>
        <Select
          id="alert-task-category"
          label="Type of work"
          value={category}
          onChange={(e) => setCategory(e.target.value as AlertTaskCategory)}
          options={ALERT_TASK_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
        />
        <Select
          id="alert-task-assignee"
          label="Assign to"
          value={assignee}
          onChange={(e) => setAssignee(e.target.value)}
          options={[
            { value: '', label: 'Nobody yet' },
            ...people.map((m) => ({ value: m.id, label: m.fullName })),
          ]}
        />
        <Input
          id="alert-task-due"
          label="Due date (optional)"
          type="date"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
        <Textarea
          id="alert-task-notes"
          label="Notes for the employee (optional)"
          value={notes}
          maxLength={1000}
          onChange={(e) => setNotes(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Creating…' : 'Create task'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function ResolveModal({
  alert,
  onClose,
  onDone,
}: {
  alert: AlertRow
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!note.trim()) {
      setError('Say what was done before resolving the alert.')
      return
    }
    setBusy(true)
    const r = await resolveAlert(alert.id, note.trim())
    setBusy(false)
    if (r.ok) onDone(`Resolved: ${alert.title}`)
    else setError(r.error.message)
  }

  return (
    <Modal open title="Resolve alert" onClose={onClose}>
      <form onSubmit={onSubmit} className="grid gap-4">
        <p className="text-body-md">{alert.title}</p>
        <Textarea
          id="alert-resolve-note"
          label="What was done"
          value={note}
          maxLength={500}
          error={error ?? undefined}
          hint="The alert will not be raised again for 14 days unless it gets worse."
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Resolve'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
