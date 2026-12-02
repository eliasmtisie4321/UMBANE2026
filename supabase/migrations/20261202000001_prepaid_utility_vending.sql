-- Prepaid electricity and water vending foundation.
-- The vending gateway is the only authority allowed to generate STS tokens.
create table public.utility_vending_providers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  provider_key text not null check (provider_key in ('http_sts_gateway')),
  endpoint_url text,
  credential_secret_ref text,
  is_active boolean not null default false,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, business_id),
  unique (business_id, name)
);
create table public.utility_meters (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  customer_id uuid not null,
  property_id uuid not null,
  meter_number text not null check (char_length(btrim(meter_number)) between 5 and 40),
  meter_type text not null check (meter_type in ('electricity','water')),
  sgc text,
  key_revision_number smallint,
  tariff_index smallint,
  status text not null default 'active' check (status in ('active','inactive','faulty','replaced','decommissioned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint utility_meter_customer_fkey foreign key (customer_id,business_id)
    references public.customers(id,business_id) on delete restrict,
  constraint utility_meter_property_fkey foreign key (property_id,business_id)
    references public.properties(id,business_id) on delete restrict,
  constraint utility_meter_provider_config check (
    meter_type <> 'electricity' or
    (sgc is null or char_length(sgc) between 1 and 12)
  ),
  unique (id,business_id),
  unique (business_id,meter_number)
);
create index utility_meters_customer_idx on public.utility_meters(customer_id);
create index utility_meters_property_idx on public.utility_meters(property_id);
create table public.utility_tariffs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  meter_type text not null check (meter_type in ('electricity','water')),
  pricing_model text not null default 'flat' check (pricing_model in ('flat','stepped')),
  flat_rate numeric(14,6) check (flat_rate >= 0),
  vat_rate numeric(7,5) not null default 0.15 check (vat_rate between 0 and 1),
  vat_inclusive boolean not null default false,
  fixed_monthly_charge numeric(12,2) not null default 0 check (fixed_monthly_charge >= 0),
  free_basic_units numeric(14,3) not null default 0 check (free_basic_units >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id,business_id),
  unique (business_id,name),
  check ((pricing_model = 'flat' and flat_rate is not null) or pricing_model = 'stepped')
);
create table public.utility_tariff_blocks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  tariff_id uuid not null,
  block_order smallint not null check (block_order > 0),
  units_up_to numeric(14,3),
  rate numeric(14,6) not null check (rate >= 0),
  created_at timestamptz not null default now(),
  constraint utility_tariff_block_tariff_fkey foreign key (tariff_id,business_id)
    references public.utility_tariffs(id,business_id) on delete cascade,
  unique (tariff_id,block_order),
  check (units_up_to is null or units_up_to > 0)
);
create table public.utility_meter_tariffs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  meter_id uuid not null,
  tariff_id uuid not null,
  effective_from date not null default current_date,
  effective_to date,
  created_at timestamptz not null default now(),
  constraint utility_meter_tariff_meter_fkey foreign key (meter_id,business_id)
    references public.utility_meters(id,business_id) on delete restrict,
  constraint utility_meter_tariff_tariff_fkey foreign key (tariff_id,business_id)
    references public.utility_tariffs(id,business_id) on delete restrict,
  check (effective_to is null or effective_to >= effective_from)
);
create unique index utility_meter_tariff_current_uniq
  on public.utility_meter_tariffs(meter_id) where effective_to is null;
create table public.utility_debts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  meter_id uuid not null,
  original_amount numeric(12,2) not null check (original_amount >= 0),
  outstanding_amount numeric(12,2) not null check (outstanding_amount >= 0),
  recovery_percent numeric(5,2) not null default 0 check (recovery_percent between 0 and 100),
  status text not null default 'open' check (status in ('open','settled','waived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint utility_debt_meter_fkey foreign key (meter_id,business_id)
    references public.utility_meters(id,business_id) on delete restrict
);
create table public.utility_vend_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 128),
  meter_id uuid not null,
  customer_id uuid not null,
  initiated_by uuid references public.profiles(id) on delete set null,
  channel text not null check (channel in ('customer_portal','cashier','admin')),
  requested_amount numeric(12,2) not null check (requested_amount > 0),
  vat_amount numeric(12,2) not null default 0 check (vat_amount >= 0),
  fixed_charge numeric(12,2) not null default 0 check (fixed_charge >= 0),
  debt_recovery numeric(12,2) not null default 0 check (debt_recovery >= 0),
  vendable_amount numeric(12,2) not null default 0 check (vendable_amount >= 0),
  units numeric(14,3),
  unit_label text check (unit_label in ('kWh','kL')),
  tariff_snapshot jsonb not null default '{}'::jsonb,
  provider_id uuid,
  provider_reference text,
  status text not null default 'pending' check (status in ('pending','processing','succeeded','failed','reversed','unknown')),
  failure_code text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint utility_vend_meter_fkey foreign key (meter_id,business_id)
    references public.utility_meters(id,business_id) on delete restrict,
  constraint utility_vend_customer_fkey foreign key (customer_id,business_id)
    references public.customers(id,business_id) on delete restrict,
  constraint utility_vend_provider_fkey foreign key (provider_id,business_id)
    references public.utility_vending_providers(id,business_id) on delete restrict,
  unique (business_id,idempotency_key)
);
create index utility_vend_business_date_idx on public.utility_vend_transactions(business_id,created_at desc);
create index utility_vend_meter_date_idx on public.utility_vend_transactions(meter_id,created_at desc);
create table public.utility_vend_tokens (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  transaction_id uuid not null,
  token_ciphertext text not null,
  token_last_four text not null check (char_length(token_last_four) = 4),
  created_at timestamptz not null default now(),
  constraint utility_vend_token_transaction_fkey foreign key (transaction_id)
    references public.utility_vend_transactions(id) on delete restrict,
  unique (transaction_id)
);
create table public.utility_vend_audit_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete restrict,
  transaction_id uuid references public.utility_vend_transactions(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('vend_requested','vend_succeeded','vend_failed','token_reprinted','reversed')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
-- All tables are private to the business. Provider credentials and token ciphertext are server-only.
do $$
declare t text;
begin
  foreach t in array array['utility_vending_providers','utility_meters','utility_tariffs',
    'utility_tariff_blocks','utility_meter_tariffs','utility_debts','utility_vend_transactions',
    'utility_vend_tokens','utility_vend_audit_logs']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('create policy %I on public.%I for select to authenticated using (business_id = public.current_business_id() and public.is_staff_up())',t||'_staff_select',t);
    execute format('create policy %I on public.%I for all to authenticated using (business_id = public.current_business_id() and public.is_manager_up()) with check (business_id = public.current_business_id() and public.is_manager_up())',t||'_manager_write',t);
    execute format('revoke all on public.%I from anon',t);
  end loop;
end $$;
-- Clients use the authenticated server endpoint; never expose vending/token tables directly.
revoke all on public.utility_vend_tokens, public.utility_vending_providers from authenticated;
