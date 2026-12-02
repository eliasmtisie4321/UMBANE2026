import { useEffect, useState } from 'react'
import { Link2, RefreshCw, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui'
import {
  getTenantInvitation,
  linkCustomerPortalAccount,
  tenantInvitationAction,
  type TenantInvitationSummary,
} from '@/services/customerPortal'
import { copyText } from '@/utils/browser'
import { formatDate } from '@/utils/format'

interface Props {
  customerId: string
  profileId: string | null
  email: string | null
  onLinked: () => void
}

export function TenantPortalAccess({ customerId, profileId, email, onLinked }: Props) {
  const [invitation, setInvitation] = useState<TenantInvitationSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [manualLink, setManualLink] = useState<string | null>(null)

  async function refresh() {
    const result = await getTenantInvitation(customerId)
    if (result.ok) setInvitation(result.data)
    else setError(result.error.message)
    setLoading(false)
  }

  useEffect(() => {
    let active = true
    void getTenantInvitation(customerId).then((result) => {
      if (!active) return
      if (result.ok) setInvitation(result.data)
      else setError(result.error.message)
      setLoading(false)
    })
    return () => { active = false }
  }, [customerId])

  async function run(action: 'create' | 'resend' | 'link' | 'cancel') {
    const id = action === 'create' ? customerId : invitation?.id
    if (!id) return
    setBusy(action)
    setError(null)
    setNotice(null)
    setManualLink(null)
    const result = await tenantInvitationAction(action, id)
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    switch (result.data.state) {
      case 'linked':
        setNotice('The existing tenant login has been linked.')
        onLinked()
        break
      case 'sent':
        setNotice(`Invitation sent to ${email}${result.data.via ? ` through ${result.data.via}` : ''}.`)
        break
      case 'failed':
        setError(`The account invitation was created, but the email was not sent: ${result.data.error}`)
        setNotice('You can still copy the secure invitation link and share it privately.')
        break
      case 'link':
        if (await copyText(result.data.link)) {
          setNotice('Invitation link copied. Share it privately with the tenant.')
        } else {
          setManualLink(result.data.link)
        }
        break
      case 'cancelled':
        setNotice('The tenant invitation has been cancelled.')
        break
    }
    await refresh()
  }

  const expired = Boolean(invitation && new Date(invitation.expiresAt).getTime() <= Date.now())
  const pending = invitation?.status === 'pending'
  const accepted = invitation?.status === 'accepted'

  return (
    <section className="rounded-xl border border-outline-variant bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-on-surface">Tenant portal access</h3>
          <p className="mt-1 text-sm text-on-surface-variant">
            Give this customer a secure login to view their own properties, meters, invoices and service information.
          </p>
          {email && <p className="mt-2 text-sm text-on-surface-variant">{email}</p>}
        </div>
        {profileId ? (
          <span className="rounded-full bg-success-container px-3 py-1 text-sm font-medium text-on-surface">
            Account linked
          </span>
        ) : pending ? (
          <span className={`rounded-full px-3 py-1 text-sm font-medium ${invitation.deliveryStatus === 'sent' ? 'bg-success-container text-on-surface' : 'bg-surface-container text-on-surface'}`}>
            {accepted ? 'Accepted' : expired ? 'Invitation expired' : invitation.deliveryStatus === 'sent' ? 'Invitation sent' : invitation.deliveryStatus === 'failed' ? 'Email not sent' : 'Invitation pending'}
          </span>
        ) : accepted ? (
          <span className="rounded-full bg-success-container px-3 py-1 text-sm font-medium text-on-surface">
            Invitation accepted
          </span>
        ) : null}
      </div>

      {!profileId && (
        <div className="mt-4 flex flex-wrap gap-2">
          {accepted ? (
            <Button variant="secondary" onClick={onLinked}>
              Refresh customer account status
            </Button>
          ) : pending ? (
            <>
              <Button
                variant="secondary"
                loading={busy === 'resend'}
                disabled={busy !== null}
                onClick={() => void run('resend')}
              >
                <RefreshCw size={16} aria-hidden="true" /> Resend invitation
              </Button>
              <Button
                variant="secondary"
                loading={busy === 'link'}
                disabled={busy !== null}
                onClick={() => void run('link')}
              >
                <Link2 size={16} aria-hidden="true" /> Copy invitation link
              </Button>
              <Button
                variant="ghost"
                disabled={busy !== null}
                onClick={() => void run('cancel')}
              >
                Cancel invitation
              </Button>
            </>
          ) : (
            <Button
              loading={busy === 'create'}
              disabled={busy !== null || !email || loading}
              onClick={() => void run('create')}
            >
              <UserPlus size={16} aria-hidden="true" /> Create tenant account & invite
            </Button>
          )}
          <Button
            variant="secondary"
            loading={busy === 'existing'}
            disabled={busy !== null || !email}
            onClick={async () => {
              setBusy('existing')
              setError(null)
              setNotice(null)
              const result = await linkCustomerPortalAccount(customerId)
              setBusy(null)
              if (!result.ok) setError(result.error.message)
              else {
                setNotice('Existing tenant login linked successfully.')
                onLinked()
              }
            }}
          >
            <Link2 size={16} aria-hidden="true" /> Link existing login
          </Button>
        </div>
      )}

      {invitation?.deliveryStatus === 'failed' && invitation.lastError && !profileId && (
        <p className="mt-2 text-xs text-error">{invitation.lastError}</p>
      )}
      {invitation?.sentAt && !profileId && (
        <p className="mt-2 text-xs text-on-surface-variant">
          Last sent {formatDate(invitation.sentAt)}
          {invitation.expiresAt ? ` · Link valid until ${formatDate(invitation.expiresAt)}` : ''}
        </p>
      )}
      {!email && !profileId && (
        <p className="mt-2 text-sm text-on-surface-variant">
          Add a customer email address before creating a tenant account.
        </p>
      )}
      {loading && !profileId && (
        <p className="mt-2 text-xs text-on-surface-variant">Checking invitation status…</p>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-error">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-secondary">{notice}</p>}
      {manualLink && (
        <label className="mt-3 flex flex-col gap-1 text-sm text-on-surface">
          Copy this private invitation link and send it only to the tenant.
          <input
            readOnly
            value={manualLink}
            onFocus={(event) => event.target.select()}
            className="w-full rounded-md border border-outline-variant bg-surface px-3 py-2 font-mono text-xs"
          />
        </label>
      )}
    </section>
  )
}
