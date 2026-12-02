import type { SupabaseClient } from '@supabase/supabase-js'
import { providerInfo } from '../../../shared/integrations.js'
import { builtInOf, type DeliveryConfig } from '../../../api/_lib/deliver.js'
import { isRoute, routeFor } from '../../../api/_lib/integrations/sender.js'
import { textToHtml } from '../../../api/_lib/resend.js'
import {
  adminCaller,
  adminClient,
  deliveryConfig,
  json,
  RATE_LIMITS,
  readEnv,
  tooManyRequests,
  withinRateLimit,
  type ServerEnv,
} from '../../../api/_lib/server.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

interface Deps {
  env: ServerEnv
  admin: () => SupabaseClient
  config: (env: ServerEnv, admin?: unknown) => DeliveryConfig
}

interface TenantInvitation {
  id: string
  business_id: string
  customer_id: string
  auth_user_id: string | null
  email: string
  full_name: string
  status: 'pending' | 'accepted' | 'cancelled'
  delivery_status: 'pending' | 'sent' | 'failed'
  expires_at: string
  send_count: number
}

type LinkResult =
  | { ok: true; link: string; userId: string; created: boolean }
  | { ok: false; message: string }

async function makeInvitationLink(
  db: SupabaseClient,
  email: string,
  fullName: string,
  appUrl: string,
): Promise<LinkResult> {
  const redirectTo = `${appUrl.replace(/\/$/, '')}/welcome`
  const options = { redirectTo, data: { full_name: fullName } }
  const invite = await db.auth.admin.generateLink({ type: 'invite', email, options })
  if (!invite.error && invite.data?.properties?.action_link && invite.data.user?.id) {
    return {
      ok: true,
      link: invite.data.properties.action_link,
      userId: invite.data.user.id,
      created: true,
    }
  }

  // An Auth user may already exist without an Umbane profile. Give that person a secure sign-in
  // link instead of trying to create a duplicate identity.
  const magic = await db.auth.admin.generateLink({ type: 'magiclink', email, options })
  if (!magic.error && magic.data?.properties?.action_link && magic.data.user?.id) {
    return {
      ok: true,
      link: magic.data.properties.action_link,
      userId: magic.data.user.id,
      created: false,
    }
  }
  return {
    ok: false,
    message: 'Supabase could not create an invitation link. Please try again in a minute.',
  }
}

function invitationEmail(
  invitation: Pick<TenantInvitation, 'email' | 'full_name'>,
  businessName: string,
  inviterName: string | null,
  link: string,
  expires: Date,
) {
  const until = expires.toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Johannesburg',
  })
  const intro = `Hello ${invitation.full_name},\n\n${inviterName ?? 'Your administrator'} has invited you to access your customer portal for ${businessName} on Umbane CRM.`
  const after = `This invitation is open until ${until}. The link is private and should only be used by you. If it has expired, contact ${inviterName ?? 'your administrator'} and ask for a new invitation.\n\nIf you were not expecting this invitation, you can ignore this email.`
  return {
    subject: `Your ${businessName} customer portal invitation`,
    text: `${intro}\n\nAccept your invitation and set your password:\n${link}\n\n${after}`,
  }
}

async function deliverInvitation(
  db: SupabaseClient,
  config: DeliveryConfig,
  invitation: TenantInvitation,
  link: string,
  inviterId: string,
) {
  const [business, inviter] = await Promise.all([
    db.from('businesses').select('name').eq('id', invitation.business_id).maybeSingle(),
    db.from('profiles').select('full_name').eq('id', inviterId).maybeSingle(),
  ])
  const businessName = (business.data as { name?: string } | null)?.name ?? 'your service provider'
  const inviterName = (inviter.data as { full_name?: string } | null)?.full_name ?? null
  const expires = new Date(Date.now() + WEEK_MS)
  const email = invitationEmail(invitation, businessName, inviterName, link, expires)
  const route = await routeFor(
    config.integrations ?? null,
    builtInOf(config),
    invitation.business_id,
    'email',
    null,
  )
  const attempt = (invitation.send_count ?? 0) + 1

  if (!isRoute(route)) {
    await db.from('tenant_invitations').update({
      delivery_status: 'failed',
      last_error: route.error.slice(0, 500),
      expires_at: expires.toISOString(),
    }).eq('id', invitation.id)
    return { state: 'failed' as const, error: route.error }
  }

  let result
  try {
    result = await route.send({
      id: invitation.id,
      to: invitation.email,
      toName: invitation.full_name,
      subject: email.subject,
      text: email.text,
      html: textToHtml(email.text),
      attachments: [],
      documentUrl: null,
      linkUrl: null,
      imageUrl: null,
      idempotencyKey: `tenant-invitation:${invitation.id}:${attempt}`,
      purpose: 'transactional',
    })
  } catch (e) {
    result = {
      ok: false as const,
      retryable: false,
      error: `Send failed: ${(e as Error).message}`,
    }
  }

  const via = `${providerInfo(route.provider)?.label ?? route.provider}${route.sender ? ` (${route.sender})` : ''}`
  const now = new Date().toISOString()
  await db.from('tenant_invitations').update({
    delivery_status: result.ok ? 'sent' : 'failed',
    sent_at: result.ok ? now : null,
    send_count: attempt,
    sent_via: via.slice(0, 200),
    last_error: result.ok ? null : result.error.slice(0, 500),
    expires_at: expires.toISOString(),
  }).eq('id', invitation.id)

  return result.ok
    ? { state: 'sent' as const, via }
    : { state: 'failed' as const, error: result.error }
}

/**
 * POST /api/customers/tenant-invitations
 * { action: 'create', customerId } or { action: 'resend'|'link'|'cancel', invitationId }
 * Only an active administrator may create, share, resend or cancel a tenant invitation.
 */
export function createTenantInvitationsHandler(deps: Deps) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    const { env } = deps
    if (!env.supabaseUrl || !env.serviceKey) return json({ error: 'not_configured' }, 503)

    const db = deps.admin()
    const caller = await adminCaller(db, request)
    if (!caller) return json({ error: 'forbidden' }, 403)
    if (!(await withinRateLimit(db, `tenant-invitations:${caller.id}`, RATE_LIMITS.invitations))) {
      return tooManyRequests()
    }

    let body: { action?: unknown; customerId?: unknown; invitationId?: unknown }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return json({ error: 'bad_request' }, 400)
    }

    const action = String(body.action ?? '')
    if (action === 'create') {
      const customerId = String(body.customerId ?? '')
      if (!UUID.test(customerId)) return json({ error: 'bad_request' }, 400)
      if (!env.appUrl) return json({ error: 'not_configured', missing: ['APP_URL'] }, 503)

      const found = await db.from('customers')
        .select('id, business_id, name, email, phone, profile_id, status')
        .eq('id', customerId)
        .eq('business_id', caller.businessId)
        .maybeSingle()
      const customer = found.data as {
        id: string; business_id: string; name: string; email: string | null;
        phone: string | null; profile_id: string | null; status: string
      } | null
      if (found.error || !customer) return json({ error: 'not_found' }, 404)
      if (customer.profile_id) return json({ state: 'linked' })
      if (customer.status !== 'active') return json({ error: 'customer_inactive' }, 409)
      const email = customer.email?.trim().toLowerCase()
      if (!email) return json({ error: 'customer_email_required' }, 422)

      const generated = await makeInvitationLink(db, email, customer.name, env.appUrl)
      if (!generated.ok) return json({ error: 'link_failed', message: generated.message }, 502)

      const created = await db.rpc('create_tenant_invitation', {
        p_customer_id: customer.id,
        p_auth_user_id: generated.userId,
        p_admin_id: caller.id,
      })
      if (created.error) {
        if (generated.created) await db.auth.admin.deleteUser(generated.userId)
        if (/tenant_account_already_linked|tenant_account_conflict/.test(created.error.message ?? '')) {
          return json({ error: 'account_conflict', message: 'This email is already linked to another Umbane account. Check the existing customer or team profile.' }, 409)
        }
        if (created.error.code === '23505') {
          return json({ error: 'invitation_exists', message: 'An invitation already exists for this email. Resend it from the customer profile.' }, 409)
        }
        if (created.error.code === 'P0002') return json({ error: 'not_found' }, 404)
        if (created.error.code === '42501') return json({ error: 'forbidden' }, 403)
        if (/customer_email_required/.test(created.error.message ?? '')) {
          return json({ error: 'customer_email_required' }, 422)
        }
        if (/customer_inactive/.test(created.error.message ?? '')) {
          return json({ error: 'customer_inactive' }, 409)
        }
        return json({ error: 'create_failed', message: 'The tenant account could not be prepared. Please try again.' }, 500)
      }

      const result = (created.data ?? {}) as { state?: string; invitation_id?: string; profile_id?: string }
      if (result.state === 'linked') return json({ state: 'linked' })
      if (typeof result.invitation_id !== 'string') return json({ error: 'create_failed' }, 500)

      const invitation = {
        id: result.invitation_id,
        business_id: customer.business_id,
        customer_id: customer.id,
        auth_user_id: generated.userId,
        email,
        full_name: customer.name,
        status: 'pending' as const,
        delivery_status: 'pending' as const,
        expires_at: new Date(Date.now() + WEEK_MS).toISOString(),
        send_count: 0,
      }
      const delivery = await deliverInvitation(db, deps.config(env, db), invitation, generated.link, caller.id)
      return json({ state: delivery.state, invitationId: invitation.id, ...delivery })
    }

    const invitationId = String(body.invitationId ?? '')
    if (!UUID.test(invitationId) || !['resend', 'link', 'cancel'].includes(action)) {
      return json({ error: 'bad_request' }, 400)
    }
    const found = await db.from('tenant_invitations').select('*')
      .eq('id', invitationId).eq('business_id', caller.businessId).maybeSingle()
    const invitation = found.data as TenantInvitation | null
    if (found.error || !invitation) return json({ error: 'not_found' }, 404)
    if (invitation.status !== 'pending') return json({ error: 'closed' }, 409)

    // Recover safely if the invitee confirmed their Auth email but profile creation previously
    // failed. The database function rechecks the admin, email, business and customer ownership.
    if (action !== 'cancel' && invitation.auth_user_id) {
      const authUser = await db.auth.admin.getUserById(invitation.auth_user_id)
      if (authUser.data?.user?.email_confirmed_at) {
        const repaired = await db.rpc('create_tenant_invitation', {
          p_customer_id: invitation.customer_id,
          p_auth_user_id: invitation.auth_user_id,
          p_admin_id: caller.id,
        })
        if (!repaired.error && (repaired.data as { state?: string } | null)?.state === 'linked') {
          return json({ state: 'linked' })
        }
      }
    }

    if (action === 'cancel') {
      await db.from('tenant_invitations').update({ status: 'cancelled' })
        .eq('id', invitation.id).eq('status', 'pending')
      if (invitation.auth_user_id) {
        const user = await db.auth.admin.getUserById(invitation.auth_user_id)
        if (user.data?.user && !user.data.user.email_confirmed_at) {
          await db.auth.admin.deleteUser(invitation.auth_user_id)
        }
      }
      return json({ state: 'cancelled' })
    }

    if (!env.appUrl) return json({ error: 'not_configured', missing: ['APP_URL'] }, 503)
    const generated = await makeInvitationLink(db, invitation.email, invitation.full_name, env.appUrl)
    if (!generated.ok) return json({ error: 'link_failed', message: generated.message }, 502)
    if (action === 'link') {
      await db.from('tenant_invitations').update({
        auth_user_id: generated.userId,
        expires_at: new Date(Date.now() + WEEK_MS).toISOString(),
      }).eq('id', invitation.id)
      return json({ state: 'link', link: generated.link })
    }

    await db.from('tenant_invitations').update({ auth_user_id: generated.userId })
      .eq('id', invitation.id)
    const delivery = await deliverInvitation(
      db,
      deps.config(env, db),
      { ...invitation, auth_user_id: generated.userId },
      generated.link,
      caller.id,
    )
    return json({ state: delivery.state, invitationId: invitation.id, ...delivery })
  }
}

export function POST(request: Request) {
  const env = readEnv()
  return createTenantInvitationsHandler({
    env,
    admin: () => adminClient(env),
    config: deliveryConfig,
  })(request)
}
