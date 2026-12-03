import type { SupabaseClient } from '@supabase/supabase-js'
import { builtInOf, type DeliveryConfig } from '../../../api/_lib/deliver.js'
import { isRoute, routeFor } from '../../../api/_lib/integrations/sender.js'
import { textToHtml } from '../../../api/_lib/resend.js'
import {
  adminClient,
  clientAddress,
  deliveryConfig,
  json,
  RATE_LIMITS,
  readEnv,
  tooManyRequests,
  withinRateLimit,
  type ServerEnv,
} from '../../../api/_lib/server.js'

interface Deps {
  env: ServerEnv
  admin: () => SupabaseClient
  config: (env: ServerEnv, admin?: unknown) => DeliveryConfig
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** +27 numbers only, as the rest of Umbane stores them; null when left empty; false when invalid. */
function phoneOf(input: unknown): string | null | false {
  let n = String(input ?? '')
    .trim()
    .replace(/[\s\-().]/g, '')
  if (!n) return null
  if (n.startsWith('0')) n = `+27${n.slice(1)}`
  else if (/^27\d{9}$/.test(n)) n = `+${n}`
  return /^\+27\d{9}$/.test(n) ? n : false
}

// The same answer whether or not the address is new, so nobody can find out who has an account.
const CHECK_EMAIL = { state: 'check_email' }
const CLOSED = {
  error: 'closed',
  message: 'Sign-ups are closed. Ask your property manager to invite you.',
}

/**
 * Sends the confirmation link through the business's email account (Settings → Integrations, or
 * the built-in sender). With neither set up, Supabase Auth emails a sign-in link instead, through
 * the SMTP server configured in Supabase (Authentication → SMTP Settings). Either link confirms
 * the address and opens the Welcome page.
 */
async function sendConfirmation(
  db: SupabaseClient,
  config: DeliveryConfig,
  businessId: string,
  userId: string,
  email: string,
  fullName: string,
  link: string,
  redirectTo: string,
): Promise<'sent' | 'failed'> {
  const route = await routeFor(
    config.integrations ?? null,
    builtInOf(config),
    businessId,
    'email',
    null,
  )
  if (!isRoute(route)) {
    const viaSupabase = await db.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
    })
    return viaSupabase.error ? 'failed' : 'sent'
  }
  const found = await db.from('businesses').select('name').eq('id', businessId).maybeSingle()
  const businessName = (found.data as { name?: string } | null)?.name ?? 'Umbane'
  const message = confirmationEmail(fullName, businessName, link)
  try {
    const sent = await route.send({
      id: userId,
      to: email,
      toName: fullName,
      subject: message.subject,
      text: message.text,
      html: textToHtml(message.text),
      attachments: [],
      documentUrl: null,
      linkUrl: null,
      imageUrl: null,
      idempotencyKey: `tenant-signup:${userId}:${Date.now()}`,
      purpose: 'transactional',
    })
    return sent.ok ? 'sent' : 'failed'
  } catch {
    return 'failed'
  }
}

function confirmationEmail(name: string, businessName: string, link: string) {
  return {
    subject: `Confirm your ${businessName} tenant account`,
    text:
      `Hello ${name},\n\nThank you for signing up for the ${businessName} tenant portal on Umbane.\n\n` +
      `Confirm your email address and choose your password:\n${link}\n\n` +
      `The link works once and expires after an hour. If it expires, sign up again.\n\n` +
      `Once you are in, ${businessName} will link your account to your home, and you will see ` +
      `your property, electricity, purchases and support requests.\n\n` +
      `If you did not sign up, ignore this email and no account will be created.`,
  }
}

/**
 * POST /api/tenant/sign-up { fullName, email, phone? }
 * Anyone may call it (it is the public sign-up form), so it is rate limited by address and by
 * email. Creates an unconfirmed login, records the sign-up (record_tenant_signup) and emails a
 * confirmation link (sendConfirmation). Confirming creates a client profile with
 * no customer linked (migration 20261203000024); an administrator links it later.
 */
export function createTenantSignUpHandler(deps: Deps) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    const { env } = deps
    if (!env.supabaseUrl || !env.serviceKey) return json({ error: 'not_configured' }, 503)
    if (!env.appUrl) return json({ error: 'not_configured', missing: ['APP_URL'] }, 503)

    const db = deps.admin()
    if (
      !(await withinRateLimit(db, `tenant-signup:${clientAddress(request)}`, RATE_LIMITS.signUp))
    ) {
      return tooManyRequests()
    }

    let body: { fullName?: unknown; email?: unknown; phone?: unknown }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return json({ error: 'bad_request' }, 400)
    }
    const fullName = String(body.fullName ?? '')
      .trim()
      .replace(/\s+/g, ' ')
    const email = String(body.email ?? '')
      .trim()
      .toLowerCase()
    const phone = phoneOf(body.phone)
    if (fullName.length < 2 || fullName.length > 120) {
      return json({ error: 'invalid', field: 'fullName', message: 'Enter your full name.' }, 422)
    }
    if (!EMAIL.test(email) || email.length > 254) {
      return json(
        { error: 'invalid', field: 'email', message: 'Enter a valid email address.' },
        422,
      )
    }
    if (phone === false) {
      return json(
        {
          error: 'invalid',
          field: 'phone',
          message: 'Enter a South African number, for example 082 441 9082.',
        },
        422,
      )
    }
    if (!(await withinRateLimit(db, `tenant-signup-email:${email}`, 3))) return tooManyRequests()

    const business = await db.rpc('tenant_signup_business', {})
    const businessId = typeof business.data === 'string' ? business.data : null
    if (business.error || !businessId) {
      return json(CLOSED, 409)
    }

    const redirectTo = `${env.appUrl.replace(/\/$/, '')}/welcome`
    const config = deps.config(env, db)
    const invite = await db.auth.admin.generateLink({
      type: 'invite',
      email,
      options: { redirectTo, data: { full_name: fullName } },
    })
    const userId = invite.data?.user?.id
    const link = invite.data?.properties?.action_link
    if (invite.error || !userId || !link) {
      // The address already has a login. If it is a sign-up still waiting for confirmation, send
      // a fresh link; otherwise say nothing different and send nothing.
      const waiting = await db
        .from('tenant_signups')
        .select('business_id, full_name')
        .eq('email', email)
        .eq('status', 'pending')
        .maybeSingle()
      const pending = waiting.data as { business_id: string; full_name: string } | null
      if (!pending) return json(CHECK_EMAIL, 202)
      const again = await db.auth.admin.generateLink({
        type: 'magiclink',
        email,
        options: { redirectTo },
      })
      const fresh = again.data?.properties?.action_link
      if (fresh && again.data?.user?.id) {
        await sendConfirmation(
          db,
          config,
          pending.business_id,
          again.data.user.id,
          email,
          pending.full_name,
          fresh,
          redirectTo,
        )
      }
      return json(CHECK_EMAIL, 202)
    }

    const undo = async () => {
      await db.auth.admin.deleteUser(userId)
    }

    const recorded = await db.rpc('record_tenant_signup', {
      p_auth_user_id: userId,
      p_full_name: fullName,
      p_phone: phone,
    })
    if (recorded.error) {
      await undo()
      if (/tenant_signup_exists/.test(recorded.error.message ?? '')) return json(CHECK_EMAIL, 202)
      if (/tenant_signup_unavailable/.test(recorded.error.message ?? '')) return json(CLOSED, 409)
      return json(
        { error: 'failed', message: 'Your account could not be created. Please try again.' },
        500,
      )
    }

    const outcome = await sendConfirmation(
      db,
      config,
      businessId,
      userId,
      email,
      fullName,
      link,
      redirectTo,
    )
    if (outcome !== 'sent') {
      await undo()
      return json(
        {
          error: 'send_failed',
          message: 'We could not send your confirmation email. Please try again later.',
        },
        502,
      )
    }
    return json(CHECK_EMAIL, 202)
  }
}

export function POST(request: Request) {
  const env = readEnv()
  return createTenantSignUpHandler({
    env,
    admin: () => adminClient(env),
    config: deliveryConfig,
  })(request)
}
