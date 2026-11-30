import { adminCaller, adminClient, json, RATE_LIMITS, readEnv, tooManyRequests, withinRateLimit } from '../../../api/_lib/server.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  const env = readEnv()
  if (!env.supabaseUrl || !env.serviceKey) return json({ error: 'not_configured' }, 503)

  const db = adminClient(env)
  const caller = await adminCaller(db, request)
  if (!caller) return json({ error: 'forbidden' }, 403)
  if (!(await withinRateLimit(db, `access-requests:${caller.id}`, RATE_LIMITS.accessRequests))) {
    return tooManyRequests()
  }

  let body: { action?: unknown; requestId?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return json({ error: 'bad_request' }, 400)
  }

  const action = String(body.action ?? '')
  const requestId = String(body.requestId ?? '')
  if (!UUID.test(requestId) || !['approve', 'decline'].includes(action)) {
    return json({ error: 'bad_request' }, 400)
  }

  const { data, error } = await db.rpc('review_access_request', {
    p_request_id: requestId,
    p_admin_id: caller.id,
    p_action: action,
  })
  if (error) {
    if (error.code === '42501') return json({ error: 'forbidden' }, 403)
    if (error.code === 'P0002') return json({ error: 'not_found' }, 404)
    if (error.code === '23505' || /already_exists/i.test(error.message ?? '')) {
      return json({ error: 'already_exists' }, 409)
    }
    if (/not configured/i.test(error.message ?? '')) return json({ error: 'not_configured' }, 503)
    return json({ error: 'review_failed', message: 'The request could not be reviewed. Please try again.' }, 500)
  }

  const result = (data ?? {}) as Record<string, unknown>
  if (result.state === 'declined') return json({ state: 'declined' })
  if (result.state === 'approved' && typeof result.invitation_id === 'string') {
    return json({ state: 'approved', invitationId: result.invitation_id })
  }
  return json({ error: 'review_failed' }, 500)
}
