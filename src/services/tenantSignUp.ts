import type { Result } from '@/types/api'
import { err, ok } from '@/utils/result'

export interface TenantSignUpInput {
  fullName: string
  email: string
  phone: string
}

/**
 * Asks the server to create a tenant account (POST /api/tenant/sign-up). The answer is the same
 * whether or not the address is new; the tenant finishes by following the emailed link. A
 * validation error names the field it belongs to.
 */
export async function signUpTenant(
  input: TenantSignUpInput,
  fetcher: typeof fetch = fetch,
): Promise<Result<null>> {
  let res: Response
  try {
    res = await fetcher('/api/tenant/sign-up', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
  } catch {
    return err({
      code: 'network',
      message: 'Cannot reach Umbane. Check your connection and try again.',
    })
  }
  if (res.ok) return ok(null)
  const body = (await res.json().catch(() => ({}))) as {
    error?: string
    field?: string
    message?: string
  }
  if (res.status === 429) {
    return err({
      code: 'conflict',
      message: 'Too many attempts. Please wait a minute and try again.',
    })
  }
  if (body.error === 'invalid') {
    return err({
      code: 'validation',
      field: body.field,
      message: body.message ?? 'Check your details.',
    })
  }
  if (body.error === 'closed') {
    return err({
      code: 'forbidden',
      message: body.message ?? 'Sign-ups are closed. Ask your property manager to invite you.',
    })
  }
  return err({
    code: 'unknown',
    message: body.message ?? 'Your account could not be created. Please try again later.',
  })
}
