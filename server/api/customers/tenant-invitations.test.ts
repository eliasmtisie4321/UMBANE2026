import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeDb } from '../../../api/_lib/testing/fakeDb.js'
import { readEnv } from '../../../api/_lib/server.js'
import { createTenantInvitationsHandler } from './tenant-invitations.js'

const ADMIN = 'a1000000-0000-0000-0000-000000000001'
const CUSTOMER = 'c1000000-0000-0000-0000-000000000003'
const USER = 'e5000000-0000-0000-0000-000000000001'
const INVITATION = 'f5000000-0000-0000-0000-000000000001'

const env = readEnv({
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  APP_URL: 'https://umbane.example',
})

function handlerFor(
  db: ReturnType<typeof fakeDb>['db'],
  config = {
    from: '',
    send: async () => ({ ok: false as const, retryable: false, error: 'not configured' }),
    integrations: null,
  },
) {
  return createTenantInvitationsHandler({
    env,
    admin: () => db as unknown as SupabaseClient,
    config: () => config,
  })
}

function request(body: Record<string, unknown>) {
  return new Request('https://umbane.example/api/customers/tenant-invitations', {
    method: 'POST',
    headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('tenant account invitations API', () => {
  it('rejects a staff member before creating an Auth user', async () => {
    const generateLink = vi.fn()
    const { db } = fakeDb(
      { profiles: [{ id: ADMIN, business_id: '11111111-0000-0000-0000-000000000001', role: 'staff', is_active: true }] },
      { auth: { users: { 'admin-token': { id: ADMIN } }, generateLink } },
    )
    const response = await handlerFor(db)(request({ action: 'create', customerId: CUSTOMER }))
    expect(response.status).toBe(403)
    expect(generateLink).not.toHaveBeenCalled()
  })

  it('creates a tenant invitation and reports when no email route is configured', async () => {
    const { db, rpcCalls } = fakeDb(
      {
        profiles: [{ id: ADMIN, business_id: '11111111-0000-0000-0000-000000000001', role: 'administrator', is_active: true, full_name: 'Ada Admin' }],
        customers: [{
          id: CUSTOMER,
          business_id: '11111111-0000-0000-0000-000000000001',
          name: 'Nomsa Tenant',
          email: 'nomsa@example.test',
          phone: null,
          profile_id: null,
          status: 'active',
        }],
        businesses: [{ id: '11111111-0000-0000-0000-000000000001', name: 'Umbane Energy' }],
      },
      {
        auth: {
          users: { 'admin-token': { id: ADMIN } },
          generateLink: () => ({
            data: { properties: { action_link: 'https://auth.example/invite-token' }, user: { id: USER } },
            error: null,
          }),
        },
        rpc: {
          create_tenant_invitation: () => ({
            data: { state: 'invited', invitation_id: INVITATION },
            error: null,
          }),
        },
      },
    )
    const response = await handlerFor(db)(request({ action: 'create', customerId: CUSTOMER }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ state: 'failed', invitationId: INVITATION })
    expect(String(body.error)).toMatch(/No email account is connected/)
    expect(rpcCalls).toContainEqual({
      fn: 'create_tenant_invitation',
      args: { p_customer_id: CUSTOMER, p_auth_user_id: USER, p_admin_id: ADMIN },
    })
  })

  it('rejects malformed customer identifiers without querying Auth', async () => {
    const generateLink = vi.fn()
    const { db } = fakeDb(
      { profiles: [{ id: ADMIN, business_id: '11111111-0000-0000-0000-000000000001', role: 'administrator', is_active: true }] },
      { auth: { users: { 'admin-token': { id: ADMIN } }, generateLink } },
    )
    const response = await handlerFor(db)(request({ action: 'create', customerId: 'not-a-uuid' }))
    expect(response.status).toBe(400)
    expect(generateLink).not.toHaveBeenCalled()
  })
})
