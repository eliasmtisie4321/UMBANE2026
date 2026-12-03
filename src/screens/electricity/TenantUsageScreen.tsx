import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/auth/useAuth'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { inlineLink } from '@/components/data/linkStyles'
import { PageHeader } from '@/components/data/PageHeader'
import { Badge, Button, Card, Input } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import { getTenantElectricity, submitBalance } from '@/services/electricityMonitoring'
import { purchaseState } from '@/services/vending'
import {
  balanceLabel,
  balanceLevel,
  SEVERITY_LABEL,
  SEVERITY_TONE,
  type TenantElectricity,
  type TenantMeter,
} from '@/types/electricityMonitoring'
import { formatDate, formatKwh, formatRand } from '@/utils/format'

export default function TenantUsageScreen() {
  const { profile } = useAuth()
  const [version, setVersion] = useState(0)
  const state = useResource(() => getTenantElectricity(), `tenant-electricity-${version}`)

  if (profile && profile.role !== 'client') {
    return (
      <>
        <PageHeader title="Electricity Usage" />
        <Card>
          <p className="text-on-surface-variant">
            This page is for tenants. Managers see every meter on the{' '}
            <Link className={inlineLink} to="/electricity/overview">
              Electricity Dashboard
            </Link>
            .
          </p>
        </Card>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title="Electricity Usage"
        subtitle="Your meter, balance, usage and purchases. Estimates are marked as estimates."
      />
      <ResourceBoundary state={state}>
        {(t) => <Usage t={t} onChanged={() => setVersion((v) => v + 1)} />}
      </ResourceBoundary>
    </>
  )
}

function Usage({ t, onChanged }: { t: TenantElectricity; onChanged: () => void }) {
  if (t.meters.length === 0) {
    return (
      <Card>
        <p className="text-on-surface-variant">
          No electricity meter is linked to your account yet. Please{' '}
          <Link className={inlineLink} to="/tenant/support/new">
            contact us
          </Link>{' '}
          if you think this is a mistake.
        </p>
      </Card>
    )
  }
  return (
    <div className="grid gap-6">
      {t.alerts.length > 0 && (
        <section aria-label="Electricity alerts" className="grid gap-2">
          {t.alerts.map((a) => (
            <div
              key={a.id}
              role="status"
              className="rounded-md border border-outline-variant bg-surface-container px-4 py-3"
            >
              <Badge tone={SEVERITY_TONE[a.severity]}>{SEVERITY_LABEL[a.severity]}</Badge>{' '}
              <span className="font-medium">{a.title}</span>
              {a.detail && <span className="block text-body-sm">{a.detail}</span>}
            </div>
          ))}
        </section>
      )}
      {t.meters.map((m) => (
        <MeterCard key={m.meterId} m={m} settings={t.settings} onChanged={onChanged} />
      ))}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Panel
          title="Recent purchases"
          action={
            <Link className={inlineLink} to="/tenant/tokens">
              My Tokens
            </Link>
          }
        >
          {t.purchases.length === 0 ? (
            <p className="text-on-surface-variant">No purchases through Umbane yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {t.purchases.map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-2">
                  <span>
                    {formatDate(p.createdAt)} · {formatRand(p.amount, { cents: true })}
                    {p.units !== null && ` · ${formatKwh(p.units)}`}
                  </span>
                  <span className="text-on-surface-variant">{purchaseState(p).label}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Your support requests"
          action={
            <Link className={inlineLink} to="/tenant/support/new">
              Report a problem
            </Link>
          }
        >
          {t.tickets.length === 0 ? (
            <p className="text-on-surface-variant">No open requests.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {t.tickets.map((k) => (
                <li key={k.id}>
                  <Link className={inlineLink} to={`/tenant/support/${k.id}`}>
                    {k.reference}
                  </Link>{' '}
                  · {k.subject} · {k.status.replace('_', ' ')}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  )
}

function MeterCard({
  m,
  settings,
  onChanged,
}: {
  m: TenantMeter
  settings: TenantElectricity['settings']
  onChanged: () => void
}) {
  const level = balanceLevel(m.estDaysRemaining, settings)
  const source = balanceLabel(m)
  const place = [m.propertyName, m.propertyAddress, m.propertyCity].filter(Boolean).join(', ')
  return (
    <Panel
      title={`Meter ${m.stsMeterNumber ?? m.serialNumber}`}
      subtitle={`${place}${m.isCurrent ? '' : ' (a previous home)'}`}
    >
      {m.paymentMode === 'prepaid' &&
        (level === 'warning' || level === 'urgent' || level === 'critical') && (
          <p
            role="alert"
            className="mb-4 rounded-md bg-error-container px-4 py-3 text-on-error-container"
          >
            {level === 'critical'
              ? 'Your electricity may run out within a day.'
              : `Your electricity may run out in about ${m.estDaysRemaining} days.`}{' '}
            This is an estimate.{' '}
            <Link className="underline" to="/tenant/buy-electricity">
              Buy electricity
            </Link>
          </p>
        )}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
        <Item label="Meter">
          {m.paymentMode === 'prepaid'
            ? 'Prepaid'
            : m.paymentMode === 'credit'
              ? 'Credit'
              : 'Not set up'}
          {m.stsMeterNumber && <span className="block text-body-sm">Serial {m.serialNumber}</span>}
        </Item>
        <Item label="Remaining units on the meter">
          {m.balanceKwh === null ? (
            <span className="text-on-surface-variant">Not reported yet</span>
          ) : (
            <>
              {formatKwh(m.balanceKwh)}
              <span className="block text-body-sm text-on-surface-variant">{source}</span>
            </>
          )}
        </Item>
        <Item label="Estimated remaining now" estimate>
          {m.estRemainingKwh === null ? (
            <span className="text-on-surface-variant">Not enough information yet</span>
          ) : (
            <>
              {formatKwh(m.estRemainingKwh)}
              {m.estDaysRemaining !== null && (
                <span className="block text-body-sm">About {m.estDaysRemaining} days left</span>
              )}
            </>
          )}
        </Item>
        <Item label="Average daily use" estimate>
          {m.avgDailyKwh === null ? (
            <span className="text-on-surface-variant">Not enough information yet</span>
          ) : (
            <>
              {formatKwh(m.avgDailyKwh)} a day
              <span className="block text-body-sm text-on-surface-variant">
                {m.avgMethod === 'readings'
                  ? 'From meter readings over the last 90 days'
                  : 'From your purchases over the last 90 days'}
              </span>
            </>
          )}
        </Item>
        <Item label="Latest meter reading">
          {m.latestReadingDate === null || m.latestReadingKwh === null ? (
            <span className="text-on-surface-variant">No readings yet</span>
          ) : (
            <>
              {formatKwh(m.latestReadingKwh)} total
              <span className="block text-body-sm text-on-surface-variant">
                {formatDate(m.latestReadingDate)}
                {m.latestReadingIsEstimate ? ' · estimated reading' : ' · actual reading'}
                {m.latestReadingMethod === 'remote' && ' · received remotely'}
              </span>
            </>
          )}
        </Item>
        <Item label="Last purchase">
          {m.lastPurchaseAt === null ? (
            <span className="text-on-surface-variant">None through Umbane</span>
          ) : (
            <>
              {formatDate(m.lastPurchaseAt)}
              {m.lastPurchaseKwh !== null && ` · ${formatKwh(m.lastPurchaseKwh)}`}
            </>
          )}
        </Item>
      </dl>
      {m.isCurrent && m.paymentMode === 'prepaid' && (
        <BalanceForm meterId={m.meterId} onSaved={onChanged} />
      )}
    </Panel>
  )
}

function Item({
  label,
  estimate,
  children,
}: {
  label: string
  estimate?: boolean
  children: React.ReactNode
}) {
  return (
    <div>
      <dt className="text-label-md text-on-surface-variant">
        {label} {estimate && <Badge tone="neutral">Estimate</Badge>}
      </dt>
      <dd className="mt-1 text-body-lg font-semibold">{children}</dd>
    </div>
  )
}

function BalanceForm({ meterId, onSaved }: { meterId: string; onSaved: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const n = Number(value)
    if (!value || !Number.isFinite(n) || n < 0 || n >= 1_000_000) {
      setError('Enter the units shown on your meter, for example 85.4.')
      return
    }
    setBusy(true)
    setError(null)
    const r = await submitBalance(meterId, Math.round(n * 1000) / 1000)
    setBusy(false)
    if (r.ok) {
      setSaved(true)
      setValue('')
      onSaved()
    } else setError(r.error.message)
  }

  return (
    <form
      onSubmit={onSubmit}
      className="mt-6 grid max-w-md gap-3 border-t border-outline-variant pt-4"
    >
      <h3 className="text-title-sm font-semibold">Tell us what your meter shows</h3>
      <p className="text-body-sm text-on-surface-variant">
        Enter the units left on your meter&apos;s display. It helps us estimate when you will run
        out.
      </p>
      <Input
        id={`balance-${meterId}`}
        label="Units left (kWh)"
        inputMode="decimal"
        value={value}
        error={error ?? undefined}
        onChange={(e) => {
          setValue(e.target.value.replace(/[^0-9.]/g, ''))
          setSaved(false)
        }}
      />
      {saved && <p role="status">Thank you. Your reading has been saved.</p>}
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save reading'}
        </Button>
      </div>
    </form>
  )
}
