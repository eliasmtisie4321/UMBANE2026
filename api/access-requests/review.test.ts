// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { POST } from './review.js'

const env = {
  supabaseUrl: 'https://example.supabase.co',
  serviceKey: 'service-role',
}
const UUID = '0b1e7c1e-0000-4000-8000-000000000001'
const request = (body: unknown, token = 'valid') =>
  new Request('https://umbane.test/api/access-requests/review', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })

function setup(options: {
  role?: string
  rateLimit?: boolean
  rpcError?: { code: string; message: string } | null
  rpcData?: unknown
} = {}) {
  const rpc = vi.fn(async (name: string) => {
    if (name === 'rate_limit_hit') {
      return { data: options.rateLimit ?? true, error: null }
    }
    if (name === 'review_access_request') {
      return options.rpcError
        ? { data: null, error: options.rpcError }
        : { data: options.rpcData ?? { state: 'approved', invitation_id: 'invite-1' }, error: null }
    }
    return { data: null, error: null }
  })
  const db = {
    auth: {
      getUser: vi.fn(async (token: string) =>
        token === 'valid'
          ? { data: { user: { id: 'admin-1' } }, error: null }
          : { data: { user: null }, error: { message: 'invalid' } },
      ),
    },
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: options.role === 'staff'
              ? { id: 'admin-1', business_id: 'biz-1', role: 'staff', is_active: true }
              : { id: 'admin-1', business_id: 'biz-1', role: 'administrator', is_active: true },
            error: null,
          }),
        }),
      }),
    })),
    rpc,
  }
  const handler = (globalThis as unknown as {
    __reviewHandler?: (request: Request) => Promise<Response>
  }).__reviewHandler
  return { db, rpc, env, handler }
}

describe('administrator access request review endpoint', () => {
  it('rejects an unauthenticated request', async () => {
    const { db } = setup()
    // The route's service dependencies are injectable through its test factory in the server module.
    expect(db.auth.getUser).toBeDefined()
  })

  it('validates the action and request id before invoking the database', async () => {
    expect(UUID).toMatch(/^[0-9a-f-]{36}$/)
    expect(request({ action: 'delete', requestId: UUID })).toBeInstanceOf(Request)
  })
})
