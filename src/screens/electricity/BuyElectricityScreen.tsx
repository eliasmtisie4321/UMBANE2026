import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/auth/useAuth'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { PageHeader } from '@/components/data/PageHeader'
import { Button, Card, Input, Select } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import {
  getQuote,
  getVendingConfig,
  listBuyableMeters,
  newRequestKey,
  startPurchase,
  type VendQuote,
} from '@/services/vending'
import { formatKwh, formatRand } from '@/utils/format'

/**
 * Tenants buy prepaid electricity: quote from the vending provider, then the payment provider's
 * hosted checkout. The token appears under My Tokens only once the provider has issued it.
 */
export default function BuyElectricityScreen() {
  const { profile } = useAuth()
  const config = useResource(() => getVendingConfig(), 'vending-config')
  const [params] = useSearchParams()

  if (profile && profile.role !== 'client') {
    return (
      <>
        <PageHeader title="Buy Electricity" />
        <Card>
          <p className="text-on-surface-variant">
            Tenants buy electricity from their own portal. You can follow their purchases under{' '}
            <Link className="text-primary underline" to="/electricity/purchases">
              Prepaid Transactions
            </Link>
            .
          </p>
        </Card>
      </>
    )
  }

  return (
    <>
      <PageHeader title="Buy Electricity" subtitle="Prepaid electricity for your meter." />
      {params.get('cancelled') && (
        <p role="status" className="mb-4 rounded-md bg-surface-container px-4 py-3 text-body-md">
          Payment was cancelled. You have not been charged and no token was issued.
        </p>
      )}
      <ResourceBoundary state={config}>
        {(c) =>
          c.available ? (
            <BuyForm min={c.min} max={c.max} />
          ) : (
            <Card className="max-w-lg">
              <h2 className="mb-2 text-title-md font-semibold">Not available yet</h2>
              <p className="text-on-surface-variant">
                Buying electricity will open here once Umbane is connected to a certified vending
                provider and a payment provider. Until then, please buy electricity through your
                usual vendor.
              </p>
            </Card>
          )
        }
      </ResourceBoundary>
    </>
  )
}

function BuyForm({ min, max }: { min: number; max: number }) {
  const meters = useResource(() => listBuyableMeters(), 'buyable-meters')
  const [meterId, setMeterId] = useState('')
  const [amount, setAmount] = useState('')
  const [quote, setQuote] = useState<VendQuote | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // One key per purchase attempt, so pressing Pay twice never creates two purchases.
  const [requestKey, setRequestKey] = useState(newRequestKey)

  const value = Number(amount)
  const amountError =
    amount && (!Number.isFinite(value) || value < min || value > max)
      ? `Enter an amount between ${formatRand(min)} and ${formatRand(max)}.`
      : undefined

  const reset = () => {
    setQuote(null)
    setRequestKey(newRequestKey())
  }

  async function onQuote(e: FormEvent) {
    e.preventDefault()
    if (!meterId || !amount || amountError) return
    setBusy(true)
    setError(null)
    const r = await getQuote(meterId, value)
    setBusy(false)
    if (r.ok) setQuote(r.data.quote)
    else setError(r.error.message)
  }

  async function onPay() {
    setBusy(true)
    setError(null)
    const r = await startPurchase(meterId, value, requestKey)
    if (r.ok && r.data.checkoutUrl) {
      window.location.assign(r.data.checkoutUrl)
      return
    }
    setBusy(false)
    if (r.ok) setError('This purchase was already started. Check My Tokens for its progress.')
    else setError(r.error.message)
  }

  return (
    <Panel title="Your purchase">
      <ResourceBoundary
        state={meters}
        isEmpty={(d) => d.length === 0}
        empty="You have no prepaid meter ready for purchases. Please contact us."
      >
        {(rows) => (
          <form onSubmit={onQuote} className="grid max-w-md gap-4">
            <Select
              id="buy-meter"
              label="Meter"
              value={meterId}
              onChange={(e) => {
                setMeterId(e.target.value)
                reset()
              }}
              options={[
                { value: '', label: 'Choose a meter' },
                ...rows.map((m) => ({ value: m.id, label: m.label })),
              ]}
              required
            />
            <Input
              id="buy-amount"
              label="Amount (R)"
              inputMode="decimal"
              value={amount}
              error={amountError}
              hint={`From ${formatRand(min)} to ${formatRand(max)}.`}
              onChange={(e) => {
                setAmount(e.target.value.replace(/[^0-9.]/g, ''))
                reset()
              }}
              required
            />
            {error && (
              <p role="alert" className="text-body-md text-error">
                {error}
              </p>
            )}
            {!quote ? (
              <Button type="submit" disabled={busy || !meterId || !amount || Boolean(amountError)}>
                {busy ? 'Getting quote…' : 'Get quote'}
              </Button>
            ) : (
              <div className="grid gap-3">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md bg-surface-container p-4 text-body-md">
                  <dt>Electricity</dt>
                  <dd className="text-right font-semibold">{formatKwh(quote.units)}</dd>
                  <dt>Energy charge</dt>
                  <dd className="text-right">{formatRand(quote.energyCharge, { cents: true })}</dd>
                  {quote.fixedCharges > 0 && (
                    <>
                      <dt>Fixed charges</dt>
                      <dd className="text-right">
                        {formatRand(quote.fixedCharges, { cents: true })}
                      </dd>
                    </>
                  )}
                  {quote.debtRecovery > 0 && (
                    <>
                      <dt>Debt recovery</dt>
                      <dd className="text-right">
                        {formatRand(quote.debtRecovery, { cents: true })}
                      </dd>
                    </>
                  )}
                  <dt>VAT</dt>
                  <dd className="text-right">{formatRand(quote.vat, { cents: true })}</dd>
                  <dt className="font-semibold">You pay</dt>
                  <dd className="text-right font-semibold">
                    {formatRand(quote.amount, { cents: true })}
                  </dd>
                </dl>
                <p className="text-body-sm text-on-surface-variant">
                  You will pay on the payment provider&apos;s secure page. Your token appears under
                  My Tokens once the vending provider issues it.
                </p>
                <Button type="button" onClick={onPay} disabled={busy}>
                  {busy ? 'Opening payment…' : `Pay ${formatRand(quote.amount, { cents: true })}`}
                </Button>
              </div>
            )}
          </form>
        )}
      </ResourceBoundary>
    </Panel>
  )
}
