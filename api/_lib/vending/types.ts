/**
 * The contracts a certified electricity vending provider and a hosted payment provider must meet
 * to work with Umbane (docs/VENDING.md). Umbane has no provider of its own and never generates
 * tokens: until a provider is connected and configured, vending reports itself unavailable.
 *
 * Adapters live in api/_lib/vending/providers.ts. Each one wraps one provider's documented API;
 * none may simulate success.
 */

/** The meter as the provider needs it. */
export interface MeterRef {
  stsMeterNumber: string
  supplyGroupCode: string
  keyRevision: number | null
  tariffIndex: string | null
}

/** What the provider says a purchase of `amount` would give, before payment. */
export interface Quote {
  amount: number
  currency: 'ZAR'
  /** kWh the token will carry. */
  units: number
  /** Rand amounts the provider deducts before energy (fixed charges, debt recovery) and VAT. */
  energyCharge: number
  fixedCharges: number
  debtRecovery: number
  vat: number
  /** When the provider stops honouring the quote, if it says. */
  expiresAt: string | null
  /** The provider's own reference for the quote, if any. */
  providerQuoteId: string | null
}

export type ProviderFailure = {
  ok: false
  /** Plain words, safe to show the buyer. */
  reason: string
  /** True when trying again later may work (timeouts, the provider being down). */
  retryable: boolean
}

/**
 * What a vend (or a status check) came to. `unknown` means the provider did not say for certain
 * (a timeout): the purchase must be checked again with `status`, never vended a second time.
 */
export type VendOutcome =
  | { state: 'issued'; token: string; units: number; providerReference: string }
  | { state: 'failed'; reason: string; providerReference: string | null }
  | { state: 'unknown'; providerReference: string | null }

export interface VendingProvider {
  /** Short name stored on each purchase, e.g. the provider's brand. */
  key: string
  /** Confirms the meter exists and can be vended to. */
  checkMeter(meter: MeterRef): Promise<{ ok: true } | ProviderFailure>
  quote(meter: MeterRef, amount: number): Promise<{ ok: true; quote: Quote } | ProviderFailure>
  /**
   * Asks for a token. `idempotencyKey` is the same on every attempt for one purchase, so a
   * provider that supports it never issues two tokens for one payment.
   */
  vend(request: {
    meter: MeterRef
    amount: number
    reference: string
    idempotencyKey: string
  }): Promise<VendOutcome>
  /** Asks what became of an earlier vend, by Umbane's reference. */
  status(request: { reference: string; providerReference: string | null }): Promise<VendOutcome>
  /** Asks for the same token again. Never a new vend. */
  reprint(request: {
    reference: string
    providerReference: string | null
  }): Promise<{ ok: true; token: string } | ProviderFailure>
}

/** A payment event from the provider's signed webhook. */
export interface PaymentEvent {
  /** The provider's id for this event: a repeated delivery has the same id. */
  eventId: string
  /** Umbane's purchase reference, as sent at checkout. */
  reference: string
  status: 'paid' | 'failed' | 'cancelled'
  /** Rand the provider says was paid. */
  amount: number
  paymentReference: string
}

export interface PaymentProvider {
  key: string
  /** Starts a hosted checkout and returns where to send the buyer. */
  createCheckout(request: {
    reference: string
    amount: number
    description: string
    returnUrl: string
    cancelUrl: string
    notifyUrl: string
    buyerEmail: string | null
  }): Promise<{ ok: true; checkoutUrl: string; paymentReference: string | null } | ProviderFailure>
  /** Checks the webhook's signature and reads it. Anything unsigned or altered is refused. */
  parseWebhook(request: Request): Promise<{ ok: true; event: PaymentEvent } | { ok: false }>
}
