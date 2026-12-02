import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '@/auth/useAuth'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { PageHeader } from '@/components/data/PageHeader'
import { Badge, Button, Modal, Table, Td, Th } from '@/components/ui'
import { useResource } from '@/hooks/useResource'
import {
  checkPendingVends,
  formatToken,
  getPurchaseStatus,
  listPurchases,
  purchaseState,
  reprintToken,
  type PurchaseRow,
  type PurchaseStatus,
} from '@/services/vending'
import { formatDateTime, formatKwh, formatRand } from '@/utils/format'

/**
 * Tenants: My Tokens (their own purchases, and each token once issued).
 * Managers and administrators: Prepaid Transactions for the business, never the tokens.
 */
export default function PurchasesScreen() {
  const { profile } = useAuth()
  const isTenant = profile?.role === 'client'
  const [version, setVersion] = useState(0)
  const [params] = useSearchParams()
  const [open, setOpen] = useState<string | null>(params.get('purchase'))
  const [notice, setNotice] = useState<string | null>(null)
  const state = useResource(() => listPurchases(), `vend-purchases-${version}`)

  async function onCheck() {
    setNotice(null)
    const r = await checkPendingVends()
    setNotice(
      r.ok
        ? r.data.checked === 0
          ? 'No purchases are waiting on the vending provider.'
          : `Checked ${r.data.checked} purchase(s) with the provider; ${r.data.settled} now settled.`
        : r.error.message,
    )
    setVersion((v) => v + 1)
  }

  return (
    <>
      <PageHeader
        title={isTenant ? 'My Tokens' : 'Prepaid Transactions'}
        subtitle={
          isTenant
            ? 'Your electricity purchases and their tokens.'
            : 'Prepaid electricity purchases, payments and vends.'
        }
        actions={
          !isTenant ? (
            <Button variant="secondary" onClick={onCheck}>
              Check pending vends
            </Button>
          ) : undefined
        }
      />
      {notice && (
        <p role="status" className="mb-4 rounded-md bg-surface-container px-4 py-3 text-body-md">
          {notice}
        </p>
      )}
      <Panel title="Purchases">
        <ResourceBoundary
          state={state}
          isEmpty={(d) => d.length === 0}
          empty={
            isTenant
              ? 'You have not bought electricity through Umbane yet.'
              : 'No prepaid purchases yet.'
          }
        >
          {(rows) => <PurchaseTable rows={rows} isTenant={isTenant} onOpen={setOpen} />}
        </ResourceBoundary>
      </Panel>
      {isTenant && open && <TokenModal purchaseId={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function PurchaseTable({
  rows,
  isTenant,
  onOpen,
}: {
  rows: PurchaseRow[]
  isTenant: boolean
  onOpen: (id: string) => void
}) {
  return (
    <Table>
      <caption className="sr-only">Prepaid purchases</caption>
      <thead>
        <tr>
          <Th>Date</Th>
          <Th>Reference</Th>
          {!isTenant && <Th>Tenant</Th>}
          <Th>Meter</Th>
          <Th>Amount</Th>
          <Th>Units</Th>
          <Th>Status</Th>
          {isTenant && <Th>Token</Th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => {
          const s = purchaseState(p)
          return (
            <tr key={p.id}>
              <Td>{formatDateTime(p.createdAt)}</Td>
              <Td className="font-mono">{p.reference}</Td>
              {!isTenant && <Td>{p.customerName ?? '—'}</Td>}
              <Td className="font-mono">{p.meterNumber}</Td>
              <Td>{formatRand(p.amount, { cents: true })}</Td>
              <Td>{p.units === null ? '—' : formatKwh(p.units)}</Td>
              <Td>
                <Badge tone={s.tone}>{s.label}</Badge>
                {!isTenant && p.failureReason && (
                  <span className="mt-1 block text-body-sm text-on-surface-variant">
                    {p.failureReason}
                  </span>
                )}
              </Td>
              {isTenant && (
                <Td>
                  <Button variant="secondary" onClick={() => onOpen(p.id)}>
                    {p.vendStatus === 'issued' ? 'View token' : 'Details'}
                  </Button>
                </Td>
              )}
            </tr>
          )
        })}
      </tbody>
    </Table>
  )
}

function TokenModal({ purchaseId, onClose }: { purchaseId: string; onClose: () => void }) {
  const [status, setStatus] = useState<PurchaseStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    getPurchaseStatus(purchaseId).then((r) => {
      if (!live) return
      if (r.ok) setStatus(r.data)
      else setError(r.error.message)
    })
    return () => {
      live = false
    }
  }, [purchaseId])

  async function onReprint() {
    setNotice(null)
    const r = await reprintToken(purchaseId)
    if (r.ok) {
      setStatus((s) => (s ? { ...s, token: r.data.token } : s))
      setNotice('The vending provider confirmed this token.')
    } else setError(r.error.message)
  }

  const s = status ? purchaseState(status) : null
  return (
    <Modal open title={status ? `Purchase ${status.reference}` : 'Purchase'} onClose={onClose}>
      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
      {!status && !error && <p>Loading…</p>}
      {status && s && (
        <div className="grid gap-3">
          <p>
            <Badge tone={s.tone}>{s.label}</Badge>
          </p>
          <p>
            {formatRand(status.amount, { cents: true })}
            {status.units !== null && ` · ${formatKwh(status.units)}`}
          </p>
          {status.token ? (
            <>
              <p className="text-body-sm text-on-surface-variant">
                Enter this token on your meter:
              </p>
              <p className="rounded-md bg-surface-container p-4 text-center font-mono text-headline-sm tracking-wider">
                {formatToken(status.token)}
              </p>
              <Button variant="secondary" onClick={onReprint}>
                Reprint token
              </Button>
            </>
          ) : status.paymentStatus === 'paid' && status.vendStatus !== 'failed' ? (
            <p className="text-on-surface-variant">
              Your payment went through. The token will appear here as soon as the vending provider
              confirms it. You will not be charged twice.
            </p>
          ) : status.vendStatus === 'failed' ? (
            <p className="text-on-surface-variant">
              The vending provider could not issue a token for this payment
              {status.failureReason ? ` (${status.failureReason})` : ''}. We will contact you about
              a refund; no token was issued.
            </p>
          ) : null}
          {notice && <p role="status">{notice}</p>}
        </div>
      )}
    </Modal>
  )
}
