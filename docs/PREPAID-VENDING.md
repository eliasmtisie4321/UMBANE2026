# Prepaid utility vending

## Architecture

Umbane owns customer/property/meter relationships, tariffs, debt ledgers, transaction records and audit history. An accredited STS vending provider owns meter-key handling and STS token generation. Umbane must never derive or manufacture an STS token.

## Initial API contract

All routes are server-side Vercel functions. Require a valid Supabase bearer token, active profile, business scope and role authorization. Never expose service-role or vending credentials to the browser.

- `POST /api/utility/vend` — validate meter and amount, calculate tariff/VAT/fixed charge/debt recovery, reserve an idempotent pending transaction, call configured gateway, persist provider response and return token once.
- `GET /api/utility/meters?meterNumber=...` — list only meters visible to the signed-in customer or staff business.
- `GET /api/utility/vends/:id` — transaction status and token retrieval subject to ownership/role checks.
- `POST /api/utility/vends/:id/reprint` — record reprint audit before returning a token.
- `POST /api/utility/vends/:id/reverse` — administrator-only provider reversal; never delete a successful vend.
- `GET /api/utility/reports/vending` — administrator/manager aggregates and CSV export.
- `GET|POST /api/utility/tariffs` — list/create tariffs; manager/admin only.
- `GET|POST /api/utility/providers` — list/configure gateway connection; administrator only.

## Vending calculation

1. Resolve the meter within the caller's business; require active status and an active tariff assignment.
2. For electricity, require the provider-confirmed STS meter parameters (SGC, KRN, tariff index); water meters may use a provider-specific non-electricity vending product.
3. Calculate VAT according to whether rates are VAT-inclusive, subtract fixed charges and configured arrears recovery, then calculate units using flat or stepped blocks and free basic units.
4. Persist a pending transaction with an idempotency key before contacting the provider.
5. Call the configured accredited gateway. A timeout after submission is an `unknown` result and must be reconciled with the provider; never blindly retry a potentially successful vend.
6. Accept only a provider-confirmed successful response containing a valid 20-digit STS token. Persist token encrypted at rest, return it only to the authorized purchaser, and audit the result.

## Gateway contract

The production gateway adapter is intentionally not enabled until the accredited provider's API specification, authentication method, idempotency/reconciliation rules, STS profile and test credentials are supplied. No local token-generation fallback exists. The initial endpoint returns `503 vending_provider_not_configured` when no verified provider adapter is configured.

## Security

- Provider secrets, meter keys and token encryption keys are server-only.
- Role rules: administrator/manager configure tariffs and providers; cashier/staff can vend; customers can vend only for meters linked to their customer record.
- Transaction and audit rows are append-oriented; reprints and reversals are separate events.
- Token data is not selectable by ordinary authenticated clients.
