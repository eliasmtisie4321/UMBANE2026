import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { readEnv } from '../../api/_lib/server'
import { vendingSetup } from '../../api/_lib/vending/providers'
import { createVendingHandlers } from './vending'

const env = readEnv({
  SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  CRON_SECRET: 'cron-secret',
  INTEGRATIONS_KEY: Buffer.alloc(32, 1).toString('base64'),
  APP_URL: 'https://app.example',
})

// A database where nobody is signed in and the rate limiter allows everything.
const db = {
  auth: { getUser: async () => ({ data: { user: null }, error: { message: 'no' } }) },
  rpc: async () => ({ data: true, error: null }),
} as unknown as SupabaseClient

const handlers = (overrides: Partial<typeof env> = {}) =>
  createVendingHandlers({ env: { ...env, ...overrides }, setup: vendingSetup({}), db: () => db })

const req = (path: string, init: RequestInit = {}) =>
  new Request(`https://app.example/api/vending/${path}`, init)

describe('/api/vending', () => {
  it('reports buying as unavailable, and why, when no provider is configured', async () => {
    const res = await handlers({ supabaseUrl: null }).config.GET(req('config'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.available).toBe(false)
    expect(body.missing).toContain('a certified electricity vending provider')
    expect(body.missing).toContain('a payment provider')
  })

  it('refuses signed-out callers', async () => {
    for (const r of [
      handlers().config.GET(req('config')),
      handlers().quote.POST(req('quote', { method: 'POST', body: '{}' })),
      handlers().purchase.POST(req('purchase', { method: 'POST', body: '{}' })),
      handlers().status.GET(req('status?purchase=x')),
      handlers().reprint.POST(req('reprint', { method: 'POST', body: '{}' })),
    ])
      expect((await r).status).toBe(401)
  })

  it('accepts no webhook while no payment provider is configured', async () => {
    const res = await handlers().webhook.POST(
      req('webhook', { method: 'POST', body: '{"status":"paid"}' }),
    )
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('vending_not_configured')
  })

  it('runs the scheduled check only with the cron secret', async () => {
    expect((await handlers().check.GET(req('check'))).status).toBe(401)
    const res = await handlers().check.GET(
      req('check', { headers: { authorization: 'Bearer cron-secret' } }),
    )
    expect(res.status).toBe(503)
  })

  it('lets only managers and administrators ask for a check', async () => {
    expect((await handlers().check.POST(req('check', { method: 'POST' }))).status).toBe(403)
  })
})
