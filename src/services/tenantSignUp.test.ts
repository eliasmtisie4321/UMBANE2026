import { describe, expect, it, vi } from 'vitest'
import { err, ok } from '@/utils/result'
import { signUpTenant as realSignUp } from './tenantSignUp'

describe('the sign-up request', () => {
  const answer = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

  it('posts the details to the server', async () => {
    const fetcher = answer(202, { state: 'check_email' })
    const input = { fullName: 'Thabo', email: 'thabo@example.test', phone: '' }
    expect(await realSignUp(input, fetcher)).toEqual(ok(null))
    expect(fetcher).toHaveBeenCalledWith('/api/tenant/sign-up', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  })

  it('turns the server’s errors into messages', async () => {
    const input = { fullName: 'T', email: 'x', phone: '' }
    const invalid = await realSignUp(
      input,
      answer(422, { error: 'invalid', field: 'fullName', message: 'Enter your full name.' }),
    )
    expect(invalid).toEqual(
      err({ code: 'validation', field: 'fullName', message: 'Enter your full name.' }),
    )
    const limited = await realSignUp(input, answer(429, { error: 'rate_limited' }))
    expect(!limited.ok && limited.error.message).toMatch(/Too many attempts/)
    const offline = await realSignUp(input, (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch)
    expect(!offline.ok && offline.error.code).toBe('network')
  })
})
