import type { PaymentProvider, VendingProvider } from './types.js'

/**
 * The providers Umbane can use, chosen by VENDING_PROVIDER and PAYMENT_PROVIDER on the server.
 *
 * Both lists are empty on purpose: Umbane has no certified vending provider or payment provider
 * contract yet. To add one, write an adapter for its documented API (see docs/VENDING.md), test it
 * against the provider's sandbox, and register it here. Never register anything that pretends to
 * vend: a token must only ever come from a certified provider.
 */
export const VENDING_PROVIDERS: Record<
  string,
  (env: Record<string, string | undefined>) => VendingProvider
> = {}

export const PAYMENT_PROVIDERS: Record<
  string,
  (env: Record<string, string | undefined>) => PaymentProvider
> = {}

export interface VendingSetup {
  vending: VendingProvider | null
  payment: PaymentProvider | null
  /** What is missing before tenants can buy electricity, in plain words. Empty when ready. */
  missing: string[]
}

export function vendingSetup(env: Record<string, string | undefined> = process.env): VendingSetup {
  const vendingKey = env.VENDING_PROVIDER?.trim() ?? ''
  const paymentKey = env.PAYMENT_PROVIDER?.trim() ?? ''
  const vending =
    vendingKey && VENDING_PROVIDERS[vendingKey] ? VENDING_PROVIDERS[vendingKey](env) : null
  const payment =
    paymentKey && PAYMENT_PROVIDERS[paymentKey] ? PAYMENT_PROVIDERS[paymentKey](env) : null
  const missing: string[] = []
  if (!vending) missing.push('a certified electricity vending provider')
  if (!payment) missing.push('a payment provider')
  if (!env.INTEGRATIONS_KEY?.trim()) missing.push('the token encryption key (INTEGRATIONS_KEY)')
  if (!env.APP_URL?.trim() && !env.VERCEL_PROJECT_PRODUCTION_URL?.trim())
    missing.push("the app's address (APP_URL)")
  return { vending, payment, missing }
}
