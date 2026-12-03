/// <reference types="node" />
import * as accessReview from '../server/api/access-requests/review.js'
import * as calendar from '../server/api/calendar.js'
import * as dailyCron from '../server/api/cron/daily.js'
import * as documents from '../server/api/documents.js'
import * as integrationCallback from '../server/api/integrations/callback.js'
import * as integrations from '../server/api/integrations/index.js'
import * as retryDue from '../server/api/messages/retry-due.js'
import * as sendMessage from '../server/api/messages/send.js'
import * as messageStatus from '../server/api/messages/status.js'
import * as flushNotifications from '../server/api/notifications/flush.js'
import * as invitations from '../server/api/team/invitations.js'
import * as tenantInvitations from '../server/api/customers/tenant-invitations.js'
import * as tenantSignUp from '../server/api/tenant/sign-up.js'
import { vendingRoutes } from '../server/api/vending.js'
import * as messagingWebhook from '../server/api/webhooks/messaging.js'
import * as resendWebhook from '../server/api/webhooks/resend.js'

type Method = 'GET' | 'POST'
type Route = Partial<Record<Method, (request: Request) => Response | Promise<Response>>>

// Keep one Vercel Function while preserving the public API paths and their existing handlers.
const routes: Record<string, Route> = {
  '/api/access-requests/review': accessReview,
  '/api/calendar': calendar,
  '/api/cron/daily': dailyCron,
  '/api/customers/tenant-invitations': tenantInvitations,
  '/api/documents': documents,
  '/api/integrations': integrations,
  '/api/integrations/callback': integrationCallback,
  '/api/messages/retry-due': retryDue,
  '/api/messages/send': sendMessage,
  '/api/messages/status': messageStatus,
  '/api/notifications/flush': flushNotifications,
  '/api/team/invitations': invitations,
  '/api/tenant/sign-up': tenantSignUp,
  '/api/webhooks/messaging': messagingWebhook,
  '/api/webhooks/resend': resendWebhook,
  ...vendingRoutes,
}

const json = (body: Record<string, string>, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  })

async function dispatch(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/'
  const route = routes[path]
  if (!route) return json({ error: 'not_found' }, 404)

  const method = request.method.toUpperCase() as Method
  const action = route[method]
  if (!action) {
    const allowed = (['GET', 'POST'] as const)
      .filter((candidate) => typeof route[candidate] === 'function')
      .join(', ')
    return json({ error: 'method_not_allowed' }, 405, { allow: allowed })
  }

  return action(request)
}

export function GET(request: Request): Promise<Response> {
  return dispatch(request)
}

export function POST(request: Request): Promise<Response> {
  return dispatch(request)
}
