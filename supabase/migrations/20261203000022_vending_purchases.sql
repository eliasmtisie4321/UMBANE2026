-- Electricity management, part 2: prepaid purchases (payment and vending), tokens and webhooks.
--
-- Umbane never generates tokens. A token exists only when a certified vending provider confirms it
-- issued one; the server stores it encrypted, and nobody reads token rows directly. Every write
-- here comes from the server (service role): tenants and staff only read.
--
-- A purchase moves through two independent states:
--   payment: awaiting_payment -> paid | failed | cancelled -> refunded
--   vend:    not_started -> requested -> issued | failed | unknown (checked with the provider later)
-- Payment confirmation is not a vend: a token is "issued" only after payment AND provider
-- confirmation, and a refund is only possible when no token was issued.

create table public.vend_purchases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete restrict,
  reference text not null check (reference ~ '^VND-[0-9A-Z]{6,20}$'),
  meter_id uuid not null,
  customer_id uuid not null,
  occupancy_id uuid references public.meter_occupancies (id) on delete set null,
  -- A request repeated with the same key returns the same purchase: no double charge or vend.
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 100),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 10000),
  currency text not null default 'ZAR' check (currency = 'ZAR'),
  -- The provider's quote as shown to the buyer (units, charges, VAT), kept as it was.
  quote jsonb not null default '{}'::jsonb,
  units_kwh numeric(14, 3) check (units_kwh >= 0),
  payment_provider text check (char_length(payment_provider) <= 40),
  payment_reference text check (char_length(payment_reference) <= 120),
  payment_status text not null default 'awaiting_payment'
    check (payment_status in ('awaiting_payment', 'paid', 'failed', 'cancelled', 'refunded')),
  vend_provider text check (char_length(vend_provider) <= 40),
  provider_reference text check (char_length(provider_reference) <= 120),
  vend_status text not null default 'not_started'
    check (vend_status in ('not_started', 'requested', 'issued', 'failed', 'unknown')),
  failure_reason text check (char_length(failure_reason) <= 500),
  vend_attempts smallint not null default 0 check (vend_attempts between 0 and 10),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  issued_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (id, business_id),
  unique (business_id, reference),
  unique (business_id, idempotency_key),
  constraint vend_purchase_meter_fkey foreign key (meter_id, business_id)
    references public.electricity_meters (id, business_id) on delete restrict,
  constraint vend_purchase_customer_fkey foreign key (customer_id, business_id)
    references public.customers (id, business_id) on delete restrict,
  -- Electricity is only vended for a paid purchase, and an issued token is never refunded here.
  constraint vend_needs_payment check (vend_status = 'not_started' or payment_status in ('paid', 'refunded')),
  constraint issued_not_refunded check (not (vend_status = 'issued' and payment_status = 'refunded')),
  constraint issued_has_time check (vend_status <> 'issued' or issued_at is not null)
);
create index vend_purchases_business_date_idx on public.vend_purchases (business_id, created_at desc);
create index vend_purchases_customer_idx on public.vend_purchases (customer_id, created_at desc);
create index vend_purchases_meter_idx on public.vend_purchases (meter_id, created_at desc);
create index vend_purchases_unknown_idx on public.vend_purchases (vend_status)
  where vend_status in ('requested', 'unknown');

-- Tokens: encrypted by the server (AES-256-GCM, INTEGRATIONS_KEY) and bound to the purchase.
create table public.vend_tokens (
  purchase_id uuid primary key references public.vend_purchases (id) on delete restrict,
  business_id uuid not null references public.businesses (id) on delete restrict,
  token_ciphertext text not null check (token_ciphertext like 'v1.%'),
  token_last_four text not null check (token_last_four ~ '^[0-9]{4}$'),
  issued_at timestamptz not null default now(),
  reprint_count smallint not null default 0 check (reprint_count between 0 and 50)
);

-- What happened to each purchase, in order: the audit trail tenants and managers read.
create table public.vend_purchase_events (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.vend_purchases (id) on delete restrict,
  business_id uuid not null references public.businesses (id) on delete restrict,
  event text not null check (event in (
    'created', 'checkout_started', 'payment_confirmed', 'payment_failed', 'payment_cancelled',
    'vend_requested', 'token_issued', 'vend_failed', 'vend_uncertain', 'status_checked',
    'token_reprinted', 'refund_recorded'
  )),
  detail jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index vend_purchase_events_purchase_idx on public.vend_purchase_events (purchase_id, created_at);

-- Signed webhooks seen from providers, so a repeated delivery is processed once.
create table public.vending_webhook_events (
  provider text not null check (char_length(provider) between 2 and 40),
  event_id text not null check (char_length(event_id) between 1 and 200),
  business_id uuid references public.businesses (id) on delete restrict,
  purchase_id uuid references public.vend_purchases (id) on delete set null,
  received_at timestamptz not null default now(),
  outcome text check (char_length(outcome) <= 200),
  primary key (provider, event_id)
);

create trigger set_updated_at before update on public.vend_purchases
  for each row execute function public.set_updated_at();
create trigger audit_row_change after insert or update or delete on public.vend_purchases
  for each row execute function public.audit_row_change();

-- Row Level Security: reads only; every write is the server's.
alter table public.vend_purchases enable row level security;
alter table public.vend_tokens enable row level security;
alter table public.vend_purchase_events enable row level security;
alter table public.vending_webhook_events enable row level security;

create policy vend_purchases_manager_select on public.vend_purchases for select to authenticated
  using (business_id = public.current_business_id() and public.is_manager_up());
-- A tenant sees only their own purchases (never another tenant's, even on the same meter).
create policy vend_purchases_tenant_select on public.vend_purchases for select to authenticated
  using (customer_id = public.current_customer_id());

create policy vend_events_manager_select on public.vend_purchase_events for select to authenticated
  using (business_id = public.current_business_id() and public.is_manager_up());
create policy vend_events_tenant_select on public.vend_purchase_events for select to authenticated
  using (purchase_id in (
    select p.id from public.vend_purchases p where p.customer_id = public.current_customer_id()
  ));

revoke all on public.vend_purchases, public.vend_purchase_events from anon;
revoke insert, update, delete on public.vend_purchases, public.vend_purchase_events from authenticated;
-- Tokens and webhook records are server-only: no policies, and no grants to signed-in people.
revoke all on public.vend_tokens, public.vending_webhook_events from anon, authenticated;
