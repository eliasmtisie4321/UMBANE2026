import { err, ok } from '@/utils/result'
import { guarded, mapReadError, mapWriteError, type DbClient } from './db'
import { getSupabase } from './supabase'
import type { ServerApi } from './messages'
import type { Result } from '@/types/api'

/**
 * Whether the signed-in tenant's login is linked to a customer yet. Row level security shows a
 * tenant only their own customer record, so any row means linked.
 */
export const isMyAccountLinked = (client?: DbClient) =>
  guarded<boolean>('your account', client, async (c) => {
    const { data, error } = await c.from('customers').select('id').limit(1)
    if (error) return err(mapReadError(error, 'Your account'))
    return ok(((data ?? []) as unknown[]).length > 0)
  })

/** Link an existing, active client login to a customer by matching business and email. */
export const linkCustomerPortalAccount = (customerId: string, client?: DbClient) =>
  guarded<{ profileId: string }>('tenant account', client, async (c) => {
    const { data, error } = await c.rpc('link_customer_portal_account', {
      p_customer_id: customerId,
    })
    if (error) {
      if (error.message?.includes('tenant_profile_not_found')) {
        return err({ code: 'not_found', message: 'No active tenant login matches this customer email yet. Invite them to create an account first.' })
      }
      if (error.message?.includes('tenant_profile_ambiguous')) {
        return err({ code: 'conflict', message: 'More than one tenant login uses this email. Resolve the duplicate accounts before linking.' })
      }
      if (error.message?.includes('tenant_profile_already_linked')) {
        return err({ code: 'conflict', message: 'This tenant login is already linked to another customer.' })
      }
      if (error.message?.includes('customer_email_required')) {
        return err({ code: 'validation', message: 'Add an email address to this customer before linking a tenant login.' })
      }
      return err(mapWriteError(error, 'tenant account'))
    }
    return ok({ profileId: String(data) })
  }, mapWriteError)

export interface TenantInvitationSummary {
  id: string
  status: 'pending' | 'accepted' | 'cancelled'
  deliveryStatus: 'pending' | 'sent' | 'failed'
  expiresAt: string
  isExpired: boolean
  sentAt: string | null
  lastError: string | null
}

export const getTenantInvitation = (customerId: string, client?: DbClient) =>
  guarded<TenantInvitationSummary | null>('tenant invitation', client, async (c) => {
    const { data, error } = await c
      .from('tenant_invitations')
      .select('id, status, delivery_status, expires_at, sent_at, last_error')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) return err(mapReadError(error, 'Tenant invitation'))
    if (!data) return ok(null)
    const row = data as Record<string, unknown>
    return ok({
      id: String(row.id),
      status: String(row.status) as TenantInvitationSummary['status'],
      deliveryStatus: String(row.delivery_status) as TenantInvitationSummary['deliveryStatus'],
      expiresAt: String(row.expires_at),
      isExpired: new Date(String(row.expires_at)).getTime() <= Date.now(),
      sentAt: row.sent_at ? String(row.sent_at) : null,
      lastError: row.last_error ? String(row.last_error) : null,
    })
  })

export type TenantInvitationAction = 'create' | 'resend' | 'link' | 'cancel'
export type TenantInvitationOutcome =
  | { state: 'sent'; invitationId: string; via: string | null }
  | { state: 'failed'; invitationId: string; error: string }
  | { state: 'link'; link: string }
  | { state: 'cancelled' }
  | { state: 'linked' }

const defaultServer = (): ServerApi => ({
  token: async () => (await getSupabase().auth.getSession()).data.session?.access_token ?? null,
  fetch: (url, init) => fetch(url, init),
})

/** Server-side Auth provisioning and email delivery. The service-role key never reaches the browser. */
export async function tenantInvitationAction(
  action: TenantInvitationAction,
  id: string,
  server: ServerApi = defaultServer(),
): Promise<Result<TenantInvitationOutcome>> {
  const failed = (message: string) => err({ code: 'unknown' as const, message })
  try {
    const token = await server.token()
    if (!token) return err({ code: 'unauthenticated', message: 'Please sign in again.' })
    const res = await server.fetch('/api/customers/tenant-invitations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'create'
        ? { action, customerId: id }
        : { action, invitationId: id }),
    })
    if (!(res.headers.get('content-type') ?? '').includes('application/json')) {
      return failed('The server could not be reached. Please try again.')
    }
    const body = (await res.json()) as Record<string, unknown>
    if (!res.ok) {
      if (body.error === 'forbidden') return failed('Only an administrator can manage tenant invitations.')
      if (body.error === 'not_found') return failed('This customer or invitation could not be found.')
      if (body.error === 'customer_email_required') return failed('Add an email address to this customer first.')
      if (body.error === 'customer_inactive') return failed('Reactivate this customer before inviting them.')
      if (body.error === 'invitation_exists') return failed('An invitation already exists for this email. Resend it from this customer profile.')
      if (body.error === 'account_conflict') return failed(typeof body.message === 'string' ? body.message : 'This email is already linked to another Umbane account.')
      if (body.error === 'closed') return failed('This invitation has already been accepted or cancelled.')
      if (body.error === 'not_configured') return failed('Tenant invitations are not configured on the server yet (APP_URL).')
      return failed(typeof body.message === 'string' ? body.message : 'The tenant invitation could not be processed.')
    }
    if (body.state === 'linked') return ok({ state: 'linked' })
    if (action === 'link' && typeof body.link === 'string') return ok({ state: 'link', link: body.link })
    if (body.state === 'cancelled') return ok({ state: 'cancelled' })
    const invitationId = typeof body.invitationId === 'string' ? body.invitationId : id
    if (body.state === 'sent') {
      return ok({ state: 'sent', invitationId, via: typeof body.via === 'string' ? body.via : null })
    }
    if (body.state === 'failed') {
      return ok({
        state: 'failed',
        invitationId,
        error: typeof body.error === 'string' ? body.error : 'The email could not be sent.',
      })
    }
    return failed('The server returned an unexpected response.')
  } catch {
    return failed('The server could not be reached. Please try again.')
  }
}
