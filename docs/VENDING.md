# Prepaid electricity vending

Tenants buy prepaid electricity from the Tenant Portal (**Buy Electricity**, **My Tokens**).
Managers and administrators follow every purchase under **Electricity → Prepaid Transactions**.

**Umbane does not generate tokens and has no vending provider yet.** The provider and payment
lists in `api/_lib/vending/providers.ts` are empty, so the Buy Electricity page says "Not available
yet" and every purchase endpoint answers `503 vending_not_configured`. A token only ever comes from
a certified STS vending provider, through an adapter written for that provider's documented API.

## How a purchase works

```
Tenant: meter + amount
  -> quote from the vending provider (units, charges, VAT)
  -> purchase created: awaiting_payment, with the browser's idempotency key
  -> hosted checkout at the payment provider
  -> signed payment webhook: paid (full amount only)
  -> vend once, with the purchase's idempotency key
       issued   -> token stored encrypted, shown under My Tokens
       failed   -> recorded; no token; refund is handled by people
       unknown  -> asked again later with the provider's status call, never vended again
```

Rules the engine (`api/_lib/vending/engine.ts`) and the database (migration
`20261203000022_vending_purchases.sql`) both keep:

- **Payment is not vending.** Nothing is vended until the payment provider's signed webhook says
  the purchase was paid, for the exact amount. The database refuses a vend status on an unpaid
  purchase (`vend_needs_payment`).
- **One vend per purchase.** The move from `not_started` to `requested` is conditional, so repeated
  or simultaneous webhooks cannot both vend. Webhook deliveries are recorded by event id and
  processed once (`vending_webhook_events`).
- **Uncertain means check, not retry.** A timeout or unexpected answer marks the vend `unknown`.
  The daily check (`GET /api/vending/check`, Vercel Cron) and the managers' **Check pending vends**
  button only call the provider's status endpoint. A paid purchase whose vend never started (the
  server stopped in between) is started once.
- **Tokens are protected.** Tokens are encrypted with AES-256-GCM (`INTEGRATIONS_KEY`), bound to the
  purchase id, in `vend_tokens`, which no signed-in user can read, not even administrators. Only the
  tenant who bought it sees it, through `GET /api/vending/status`. Anything other than a 20-digit
  token from the provider is not stored.
- **Refunds only without a token.** A purchase with an issued token can never be marked refunded
  (`issued_not_refunded`).
- **No STS key material.** Umbane stores supply group codes, key revisions and tariff indexes only.
- **Audit.** Every step writes `vend_purchase_events`; purchases are also in the audit log.

Tenants may buy for a meter that is active, prepaid, has an STS meter number, an active supply group
and an active tariff, and that they occupy now (or whose property is theirs). Each purchase is
between R10 and R5 000 (Umbane's own policy, `MIN_PURCHASE` / `MAX_PURCHASE`).

## API (all in the single `api/[...].ts` function)

| Path                         | Who                         | What                                                 |
| ---------------------------- | --------------------------- | ---------------------------------------------------- |
| `GET /api/vending/config`    | signed in                   | Whether buying is available, what is missing, limits |
| `POST /api/vending/quote`    | tenant                      | `{ meterId, amount }` → provider quote               |
| `POST /api/vending/purchase` | tenant                      | `{ meterId, amount, idempotencyKey }` → checkout URL |
| `GET /api/vending/status`    | the buying tenant           | `?purchase=<id>` → status and, once issued, token    |
| `POST /api/vending/reprint`  | the buying tenant           | Same token again, from the provider                  |
| `POST /api/vending/webhook`  | payment provider (signed)   | Payment result                                       |
| `GET /api/vending/check`     | Vercel Cron (`CRON_SECRET`) | Settle uncertain vends, all businesses               |
| `POST /api/vending/check`    | manager, administrator      | Settle uncertain vends, own business                 |

## Connecting a provider

1. Sign a contract with a certified STS vending provider and a payment provider; get sandbox access.
2. Write adapters implementing `VendingProvider` and `PaymentProvider` (`api/_lib/vending/types.ts`)
   against their documented APIs. The vending adapter must pass the idempotency key through, map a
   timeout to `unknown` (never `failed`), and implement `status` and `reprint`. The payment adapter's
   `parseWebhook` must verify the provider's signature and refuse anything unsigned.
3. Register them in `VENDING_PROVIDERS` / `PAYMENT_PROVIDERS`, with tests against the sandbox.
4. In Vercel, set `VENDING_PROVIDER`, `PAYMENT_PROVIDER` and the provider credentials (server only,
   never `VITE_`), plus `INTEGRATIONS_KEY`, `APP_URL` and `CRON_SECRET`.
5. Point the payment provider's notifications at `https://<app>/api/vending/webhook`.

Never register an adapter that simulates a vend or returns made-up tokens.
