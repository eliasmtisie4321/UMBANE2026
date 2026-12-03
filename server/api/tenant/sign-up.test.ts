import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeDb, type FakeOptions } from '../../../api/_lib/testing/fakeDb.js'
import type { OutgoingEmail, SendResult } from '../../../api/_lib/resend.js'
import { readEnv } from '../../../api/_lib/server.js'
import { createTenantSignUpHandler } from './sign-up.js'

const BUSINESS = '11111111-0000-0000-0000-000000000001'
const USER = '5e000000-0000-0000-0000-000000000001'

const env = readEnv({
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  APP_URL: 'https://umbane.example/',
})

const invited = () => ({
  data: { properties: { action_link: 'https://auth.example/confirm-token' }, user: { id: USER } },
  error: null,
})

function setup(
  options: FakeOptions = {},
  seed: Record<string, Record<string, unknown>[]> = {},
  emailSetUp = true,
) {
  const send = vi.fn<(e: OutgoingEmail) => Promise<SendResult>>(async () => ({
    ok: true,
    id: 're_1',
  }))
  const generateLink = vi.fn(options.auth?.generateLink ?? invited)
  const fake = fakeDb(
    { businesses: [{ id: BUSINESS, name: 'Umbane Energy' }], ...seed },
    {
      ...options,
      auth: { ...options.auth, generateLink },
      rpc: {
        tenant_signup_business: () => ({ data: BUSINESS, error: null }),
        record_tenant_signup: () => ({ data: { id: 's1', business_id: BUSINESS }, error: null }),
        ...options.rpc,
      },
    },
  )
  const signInWithOtp = vi.fn(async () => ({ data: {}, error: null as { message: string } | null }))
  Object.assign(fake.db.auth, { signInWithOtp })
  const handler = createTenantSignUpHandler({
    env,
    admin: () => fake.db as unknown as SupabaseClient,
    config: () => ({
      from: emailSetUp ? 'Umbane <hello@umbane.example>' : '',
      send,
      integrations: null,
    }),
  })
  return { ...fake, send, generateLink, signInWithOtp, handler }
}

const post = (body: Record<string, unknown>, address = '203.0.113.9') =>
  new Request('https://umbane.example/api/tenant/sign-up', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': address },
    body: JSON.stringify(body),
  })

const thabo = {
  fullName: '  Thabo   Mokoena ',
  email: ' Thabo@Example.test ',
  phone: '082 000 0002',
}

describe('tenant sign-up', () => {
  it('creates a login, records the sign-up and emails a confirmation link', async () => {
    const s = setup()
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ state: 'check_email' })
    expect(s.generateLink).toHaveBeenCalledWith({
      type: 'invite',
      email: 'thabo@example.test',
      options: {
        redirectTo: 'https://umbane.example/welcome',
        data: { full_name: 'Thabo Mokoena' },
      },
    })
    expect(s.rpcCalls).toContainEqual({
      fn: 'record_tenant_signup',
      args: { p_auth_user_id: USER, p_full_name: 'Thabo Mokoena', p_phone: '+27820000002' },
    })
    const email = s.send.mock.calls[0][0]
    expect(email).toMatchObject({
      to: 'thabo@example.test',
      subject: 'Confirm your Umbane Energy tenant account',
    })
    expect(email.text).toContain('https://auth.example/confirm-token')
    expect(s.deletedUsers).toEqual([])
  })

  it('checks the details before creating anything', async () => {
    const s = setup()
    for (const [body, field] of [
      [{ ...thabo, fullName: 'T' }, 'fullName'],
      [{ ...thabo, email: 'not-an-email' }, 'email'],
      [{ ...thabo, phone: '12345' }, 'phone'],
    ] as const) {
      const res = await s.handler(post(body))
      expect(res.status).toBe(422)
      expect(await res.json()).toMatchObject({ error: 'invalid', field })
    }
    expect(s.generateLink).not.toHaveBeenCalled()
  })

  it('accepts a sign-up without a phone number', async () => {
    const s = setup()
    expect((await s.handler(post({ ...thabo, phone: '' }))).status).toBe(202)
    expect(s.rpcCalls).toContainEqual(
      expect.objectContaining({
        fn: 'record_tenant_signup',
        args: expect.objectContaining({ p_phone: null }),
      }),
    )
  })

  it('says the same thing for an address that already has a login, and sends nothing', async () => {
    const s = setup({
      auth: { generateLink: () => ({ data: null, error: { message: 'already been registered' } }) },
    })
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ state: 'check_email' })
    expect(s.send).not.toHaveBeenCalled()
  })

  it('sends a fresh link to a sign-up still waiting for confirmation', async () => {
    const s = setup(
      {
        auth: {
          generateLink: (args) =>
            args.type === 'invite'
              ? { data: null, error: { message: 'already been registered' } }
              : {
                  data: {
                    properties: { action_link: 'https://auth.example/again' },
                    user: { id: USER },
                  },
                  error: null,
                },
        },
      },
      {
        tenant_signups: [
          {
            email: 'thabo@example.test',
            status: 'pending',
            business_id: BUSINESS,
            full_name: 'Thabo Mokoena',
          },
        ],
      },
    )
    expect((await s.handler(post(thabo))).status).toBe(202)
    expect(s.generateLink).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'magiclink' }))
    expect(s.send.mock.calls[0][0].text).toContain('https://auth.example/again')
  })

  it('removes the login again when the address belongs to someone in Umbane', async () => {
    const s = setup({
      rpc: {
        record_tenant_signup: () => ({ data: null, error: { message: 'tenant_signup_exists' } }),
      },
    })
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(202)
    expect(s.deletedUsers).toEqual([USER])
    expect(s.send).not.toHaveBeenCalled()
  })

  it('is closed when no business accepts sign-ups', async () => {
    const s = setup({ rpc: { tenant_signup_business: () => ({ data: null, error: null }) } })
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'closed' })
    expect(s.generateLink).not.toHaveBeenCalled()
  })

  it('removes the login when the confirmation cannot be sent', async () => {
    const s = setup()
    s.send.mockResolvedValue({ ok: false, retryable: true, error: 'Resend 500' })
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(502)
    expect(s.deletedUsers).toEqual([USER])
  })

  it('has Supabase email the link through its SMTP when no email account is connected', async () => {
    const s = setup({}, {}, false)
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(202)
    expect(s.send).not.toHaveBeenCalled()
    expect(s.signInWithOtp).toHaveBeenCalledWith({
      email: 'thabo@example.test',
      options: { shouldCreateUser: false, emailRedirectTo: 'https://umbane.example/welcome' },
    })
    expect(s.deletedUsers).toEqual([])
  })

  it('removes the login when Supabase cannot send the email either', async () => {
    const s = setup({}, {}, false)
    s.signInWithOtp.mockResolvedValue({ data: {}, error: { message: 'Error sending magic link' } })
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(502)
    expect(s.deletedUsers).toEqual([USER])
  })

  it('limits how often one address can sign up', async () => {
    const s = setup({ rpc: { rate_limit_hit: () => ({ data: false, error: null }) } })
    const res = await s.handler(post(thabo))
    expect(res.status).toBe(429)
    expect(s.rpcCalls[0]).toMatchObject({
      fn: 'rate_limit_hit',
      args: { p_key: 'tenant-signup:203.0.113.9' },
    })
    expect(s.generateLink).not.toHaveBeenCalled()
  })

  it('only accepts POST', async () => {
    const s = setup()
    const res = await s.handler(new Request('https://umbane.example/api/tenant/sign-up'))
    expect(res.status).toBe(405)
  })
})
