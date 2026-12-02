import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { Button } from '@/components/ui'
import { linkCustomerPortalAccount } from '@/services/customerPortal'

interface Props {
  customerId: string
  profileId: string | null
  email: string | null
  onLinked: () => void
}

export function TenantPortalAccess({ customerId, profileId, email, onLinked }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function linkAccount() {
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await linkCustomerPortalAccount(customerId)
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setNotice('Tenant portal account linked successfully.')
    onLinked()
  }

  return (
    <section className="rounded-xl border border-outline-variant bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-on-surface">Tenant portal access</h3>
          <p className="mt-1 text-sm text-on-surface-variant">
            {profileId
              ? 'This customer has a linked sign-in account and can access their own portal records.'
              : 'Link an existing tenant login that uses the same email address as this customer.'}
          </p>
          {email && <p className="mt-2 text-sm text-on-surface-variant">{email}</p>}
        </div>
        {profileId ? (
          <span className="rounded-full bg-success-container px-3 py-1 text-sm font-medium text-on-surface">Linked</span>
        ) : (
          <Button onClick={() => void linkAccount()} disabled={busy || !email}>
            <Link2 size={16} aria-hidden="true" />
            {busy ? 'Linking…' : 'Link tenant login'}
          </Button>
        )}
      </div>
      {!email && !profileId && (
        <p className="mt-2 text-sm text-on-surface-variant">Add a customer email address before linking a portal account.</p>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-error">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-secondary">{notice}</p>}
    </section>
  )
}
