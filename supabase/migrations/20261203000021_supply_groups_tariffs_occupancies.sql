-- Electricity management, part 1: supply group codes (SGCs), tariffs with compliance checks,
-- STS details on the existing electricity meters, and tenant occupancy of a meter.
--
-- Builds on public.electricity_meters and public.meter_readings rather than a second meter table.
-- (It supersedes 20261202000001_prepaid_utility_vending, which was never applied to production
-- and duplicated the meters table; see docs/ELECTRICITY.md.)
--
-- Nothing here stores STS key material or generates tokens: an SGC record is the business's
-- registration details and authorisation evidence only.

-- Supply groups ------------------------------------------------------------------------------
create table public.supply_groups (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null default public.current_business_id()
    references public.businesses (id) on delete restrict,
  sgc text not null check (sgc ~ '^[0-9]{6}$'),
  utility_name text not null check (char_length(btrim(utility_name)) between 2 and 120),
  ownership text not null check (ownership in ('own', 'client', 'council')),
  sts_edition text check (char_length(sts_edition) <= 40),
  key_revision smallint check (key_revision between 1 and 9),
  tariff_index text check (tariff_index ~ '^[0-9]{2}$'),
  key_expires_on date,
  authorisation_reference text check (char_length(authorisation_reference) <= 120),
  -- Path of the authorisation document in the private "electricity-documents" storage bucket.
  authorisation_document_path text check (char_length(authorisation_document_path) <= 500),
  is_default boolean not null default false,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'suspended', 'inactive')),
  notes text check (char_length(notes) <= 2000),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, business_id),
  unique (business_id, sgc),
  -- No supply group is used without documented authorisation.
  constraint supply_group_activation_needs_authorisation check (
    status <> 'active'
    or (authorisation_reference is not null and authorisation_document_path is not null)
  ),
  constraint supply_group_default_is_active check (not is_default or status = 'active')
);
create unique index supply_groups_one_default on public.supply_groups (business_id) where is_default;

-- Tariffs ------------------------------------------------------------------------------------
-- Charged rates are what Umbane bills; approved rates are what the regulator or utility approved.
-- Rates are rand per kWh excluding nothing implicitly: vat_treatment says how VAT applies, and
-- there is no default, so a tariff is never saved with an assumed tax treatment.
create table public.tariffs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null default public.current_business_id()
    references public.businesses (id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 2 and 120),
  provider text not null check (char_length(btrim(provider)) between 2 and 120),
  supply_group_id uuid,
  tariff_index text check (tariff_index ~ '^[0-9]{2}$'),
  structure text not null check (structure in ('flat', 'inclining_block')),
  energy_rate numeric(12, 6) check (energy_rate >= 0),
  approved_energy_rate numeric(12, 6) check (approved_energy_rate >= 0),
  fixed_charge_monthly numeric(12, 2) not null default 0 check (fixed_charge_monthly >= 0),
  approved_fixed_charge_monthly numeric(12, 2) check (approved_fixed_charge_monthly >= 0),
  vat_treatment text not null check (vat_treatment in ('inclusive', 'exclusive', 'zero_rated', 'exempt')),
  effective_from date not null,
  effective_to date,
  approval_reference text check (char_length(approval_reference) <= 120),
  approval_document_path text check (char_length(approval_document_path) <= 500),
  status text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  notes text check (char_length(notes) <= 2000),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, business_id),
  unique (business_id, name, effective_from),
  constraint tariff_supply_group_fkey foreign key (supply_group_id, business_id)
    references public.supply_groups (id, business_id) on delete restrict,
  constraint tariff_dates check (effective_to is null or effective_to >= effective_from),
  constraint tariff_flat_has_rate check (structure <> 'flat' or energy_rate is not null)
);

create table public.tariff_blocks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null default public.current_business_id()
    references public.businesses (id) on delete restrict,
  tariff_id uuid not null,
  block_order smallint not null check (block_order between 1 and 20),
  -- Monthly kWh at which this block ends; null for the last, open-ended block.
  units_up_to numeric(14, 3) check (units_up_to > 0),
  rate numeric(12, 6) not null check (rate >= 0),
  approved_rate numeric(12, 6) check (approved_rate >= 0),
  created_at timestamptz not null default now(),
  constraint tariff_block_tariff_fkey foreign key (tariff_id, business_id)
    references public.tariffs (id, business_id) on delete cascade,
  unique (tariff_id, block_order)
);

-- An active tariff must be complete: blocks for an inclining-block tariff, and blocks that rise
-- in order with one open-ended last block.
create function public.check_tariff_complete(p_tariff_id uuid) returns void
language plpgsql set search_path = public as $$
declare
  t public.tariffs;
  prev numeric := 0;
  b record;
  n int := 0;
  open_ended int := 0;
begin
  select * into t from tariffs where id = p_tariff_id;
  if not found or t.status <> 'active' or t.structure <> 'inclining_block' then return; end if;
  for b in select * from tariff_blocks where tariff_id = p_tariff_id order by block_order loop
    n := n + 1;
    if open_ended > 0 then
      raise exception 'tariff_block_after_open_block' using errcode = '23514';
    end if;
    if b.units_up_to is null then
      open_ended := 1;
    elsif b.units_up_to <= prev then
      raise exception 'tariff_blocks_must_rise' using errcode = '23514';
    else
      prev := b.units_up_to;
    end if;
  end loop;
  if n = 0 or open_ended = 0 then
    raise exception 'tariff_blocks_incomplete' using errcode = '23514';
  end if;
end;
$$;

create function public.check_tariff_row() returns trigger
language plpgsql set search_path = public as $$
begin
  perform public.check_tariff_complete(new.id);
  return new;
end;
$$;
create constraint trigger check_tariff_complete after insert or update on public.tariffs
  deferrable initially deferred for each row execute function public.check_tariff_row();

create function public.check_tariff_block_row() returns trigger
language plpgsql set search_path = public as $$
begin
  perform public.check_tariff_complete(case when tg_op = 'DELETE' then old.tariff_id else new.tariff_id end);
  return null;
end;
$$;
create constraint trigger check_tariff_blocks after insert or update or delete on public.tariff_blocks
  deferrable initially deferred for each row execute function public.check_tariff_block_row();

-- Saves a tariff and replaces its blocks in one transaction, so a tariff is never left half-saved
-- (and the completeness check sees the final blocks). Runs as the caller: row security decides
-- who may save, exactly as for a direct write.
create function public.save_tariff(p_id uuid, p_tariff jsonb, p_blocks jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid;
begin
  if p_id is null then
    insert into tariffs (name, provider, supply_group_id, tariff_index, structure, energy_rate,
      approved_energy_rate, fixed_charge_monthly, approved_fixed_charge_monthly, vat_treatment,
      effective_from, effective_to, approval_reference, approval_document_path, status, notes)
    values (
      p_tariff->>'name', p_tariff->>'provider', (p_tariff->>'supply_group_id')::uuid,
      p_tariff->>'tariff_index', p_tariff->>'structure', (p_tariff->>'energy_rate')::numeric,
      (p_tariff->>'approved_energy_rate')::numeric,
      coalesce((p_tariff->>'fixed_charge_monthly')::numeric, 0),
      (p_tariff->>'approved_fixed_charge_monthly')::numeric, p_tariff->>'vat_treatment',
      (p_tariff->>'effective_from')::date, (p_tariff->>'effective_to')::date,
      p_tariff->>'approval_reference', p_tariff->>'approval_document_path',
      'draft', p_tariff->>'notes')
    returning id into v_id;
  else
    update tariffs set
      name = p_tariff->>'name', provider = p_tariff->>'provider',
      supply_group_id = (p_tariff->>'supply_group_id')::uuid,
      tariff_index = p_tariff->>'tariff_index', structure = p_tariff->>'structure',
      energy_rate = (p_tariff->>'energy_rate')::numeric,
      approved_energy_rate = (p_tariff->>'approved_energy_rate')::numeric,
      fixed_charge_monthly = coalesce((p_tariff->>'fixed_charge_monthly')::numeric, 0),
      approved_fixed_charge_monthly = (p_tariff->>'approved_fixed_charge_monthly')::numeric,
      vat_treatment = p_tariff->>'vat_treatment',
      effective_from = (p_tariff->>'effective_from')::date,
      effective_to = (p_tariff->>'effective_to')::date,
      approval_reference = p_tariff->>'approval_reference',
      approval_document_path = p_tariff->>'approval_document_path',
      notes = p_tariff->>'notes'
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'tariff_not_found' using errcode = 'P0002';
    end if;
  end if;

  delete from tariff_blocks where tariff_id = v_id;
  if (p_tariff->>'structure') = 'inclining_block' then
    insert into tariff_blocks (business_id, tariff_id, block_order, units_up_to, rate, approved_rate)
    select t.business_id, v_id, b.ord::smallint, (b.value->>'units_up_to')::numeric,
      (b.value->>'rate')::numeric, (b.value->>'approved_rate')::numeric
    from jsonb_array_elements(coalesce(p_blocks, '[]'::jsonb)) with ordinality as b(value, ord)
    cross join (select business_id from tariffs where id = v_id) t;
  end if;
  -- The status last, so the completeness check sees the new blocks.
  if p_tariff ? 'status' then
    update tariffs set status = p_tariff->>'status' where id = v_id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.save_tariff(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_tariff(uuid, jsonb, jsonb) to authenticated;

-- Compliance flags, worked out from the data: nothing is assumed. "today" is the business day.
create view public.tariff_compliance with (security_invoker = true) as
select
  t.id as tariff_id,
  t.business_id,
  t.name,
  t.status,
  t.effective_from,
  t.effective_to,
  (t.effective_to is not null and t.effective_to < public.business_today()) as is_expired,
  (t.effective_to is not null and t.effective_to >= public.business_today()
    and t.effective_to <= public.business_today() + 30) as expires_within_30_days,
  (t.approval_reference is null or t.approval_document_path is null) as missing_approval,
  (
    (t.energy_rate is not null and t.approved_energy_rate is not null
      and t.energy_rate > t.approved_energy_rate)
    or (t.approved_fixed_charge_monthly is not null
      and t.fixed_charge_monthly > t.approved_fixed_charge_monthly)
    or exists (
      select 1 from public.tariff_blocks b
      where b.tariff_id = t.id and b.approved_rate is not null and b.rate > b.approved_rate
    )
  ) as exceeds_approved,
  (
    (t.structure = 'flat' and t.approved_energy_rate is null)
    or exists (
      select 1 from public.tariff_blocks b where b.tariff_id = t.id and b.approved_rate is null
    )
  ) as approved_rates_missing
from public.tariffs t;

-- STS details on the existing meters ----------------------------------------------------------
alter table public.electricity_meters
  add column payment_mode text check (payment_mode in ('prepaid', 'credit')),
  add column sts_meter_number text check (sts_meter_number ~ '^[0-9]{11}([0-9]{2})?$'),
  add column supply_group_id uuid,
  add column tariff_id uuid,
  add column key_revision smallint check (key_revision between 1 and 9),
  add column tariff_index text check (tariff_index ~ '^[0-9]{2}$'),
  add column communication_status text not null default 'unknown'
    check (communication_status in ('online', 'offline', 'unknown', 'not_applicable')),
  add column last_remote_reading_at timestamptz,
  add constraint meter_supply_group_fkey foreign key (supply_group_id, business_id)
    references public.supply_groups (id, business_id) on delete restrict,
  add constraint meter_tariff_fkey foreign key (tariff_id, business_id)
    references public.tariffs (id, business_id) on delete restrict;
create unique index meters_sts_number_uniq
  on public.electricity_meters (business_id, sts_meter_number) where sts_meter_number is not null;
create index meters_supply_group_idx on public.electricity_meters (supply_group_id);
create index meters_tariff_idx on public.electricity_meters (tariff_id);

-- Staff may update meters (location, status...), but only managers and administrators may change
-- what decides how a meter is vended and billed. A meter's tariff must belong to its supply group,
-- and a meter cannot be put on a supply group that is not active.
create function public.check_meter_supply() returns trigger
language plpgsql set search_path = public as $$
declare
  sg public.supply_groups;
  tf public.tariffs;
begin
  if auth.uid() is not null and not public.is_manager_up() and (
    tg_op = 'INSERT' and (new.supply_group_id is not null or new.tariff_id is not null
      or new.sts_meter_number is not null or new.key_revision is not null or new.tariff_index is not null
      or new.payment_mode is not null)
    or tg_op = 'UPDATE' and (
      new.supply_group_id is distinct from old.supply_group_id
      or new.tariff_id is distinct from old.tariff_id
      or new.sts_meter_number is distinct from old.sts_meter_number
      or new.key_revision is distinct from old.key_revision
      or new.tariff_index is distinct from old.tariff_index
      or new.payment_mode is distinct from old.payment_mode)
  ) then
    raise exception 'only managers can change a meter''s supply group, tariff or STS details'
      using errcode = '42501';
  end if;

  if new.supply_group_id is not null
     and (tg_op = 'INSERT' or new.supply_group_id is distinct from old.supply_group_id) then
    select * into sg from supply_groups where id = new.supply_group_id;
    if sg.status <> 'active' then
      raise exception 'supply_group_not_active' using errcode = '23514';
    end if;
  end if;

  if new.tariff_id is not null then
    select * into tf from tariffs where id = new.tariff_id;
    if tf.supply_group_id is not null and tf.supply_group_id is distinct from new.supply_group_id then
      raise exception 'tariff_not_for_supply_group' using errcode = '23514';
    end if;
    if tg_op = 'INSERT' or new.tariff_id is distinct from old.tariff_id then
      if tf.status <> 'active' then
        raise exception 'tariff_not_active' using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end;
$$;
create trigger check_meter_supply before insert or update on public.electricity_meters
  for each row execute function public.check_meter_supply();

-- Occupancy: which tenant (a customer) occupies a meter, and when ----------------------------
create table public.meter_occupancies (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null default public.current_business_id()
    references public.businesses (id) on delete restrict,
  meter_id uuid not null,
  property_id uuid not null,
  customer_id uuid not null,
  starts_on date not null,
  ends_on date,
  status text not null default 'active' check (status in ('active', 'ended')),
  notes text check (char_length(notes) <= 1000),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint occupancy_meter_fkey foreign key (meter_id, business_id)
    references public.electricity_meters (id, business_id) on delete restrict,
  constraint occupancy_property_fkey foreign key (property_id, business_id)
    references public.properties (id, business_id) on delete restrict,
  constraint occupancy_customer_fkey foreign key (customer_id, business_id)
    references public.customers (id, business_id) on delete restrict,
  constraint occupancy_dates check (ends_on is null or ends_on >= starts_on),
  constraint occupancy_ended_has_date check (status <> 'ended' or ends_on is not null)
);
create index occupancies_meter_idx on public.meter_occupancies (meter_id, starts_on);
create index occupancies_customer_idx on public.meter_occupancies (customer_id);

-- The occupancy must be at the meter's own property, and two occupancies of one meter may not
-- overlap in time (a move-out and the next move-in may share a day only if one ends before).
create function public.check_meter_occupancy() returns trigger
language plpgsql set search_path = public as $$
declare
  m public.electricity_meters;
begin
  -- Serialise occupancy changes per meter so two overlapping inserts cannot both pass.
  select * into m from electricity_meters where id = new.meter_id for update;
  if m.property_id <> new.property_id then
    raise exception 'occupancy_property_mismatch' using errcode = '23514';
  end if;
  if exists (
    select 1 from meter_occupancies o
    where o.meter_id = new.meter_id and o.id <> new.id
      and daterange(o.starts_on, coalesce(o.ends_on, 'infinity'::date), '[]')
       && daterange(new.starts_on, coalesce(new.ends_on, 'infinity'::date), '[]')
  ) then
    raise exception 'occupancy_overlaps' using errcode = '23P01';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger check_meter_occupancy before insert or update on public.meter_occupancies
  for each row execute function public.check_meter_occupancy();

-- updated_at on the new tables
create trigger set_updated_at before update on public.supply_groups
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.tariffs
  for each row execute function public.set_updated_at();

-- Audit history (who changed what, when) ------------------------------------------------------
create trigger audit_row_change after insert or update or delete on public.supply_groups
  for each row execute function public.audit_row_change();
create trigger audit_row_change after insert or update or delete on public.tariffs
  for each row execute function public.audit_row_change();
create trigger audit_row_change after insert or update or delete on public.meter_occupancies
  for each row execute function public.audit_row_change();

-- Row Level Security ---------------------------------------------------------------------------
alter table public.supply_groups enable row level security;
alter table public.tariffs enable row level security;
alter table public.tariff_blocks enable row level security;
alter table public.meter_occupancies enable row level security;

-- Staff read supply groups and tariffs (to see a meter's setup); only managers+ change them.
-- Tenants and anonymous visitors never see them.
do $$
declare t text;
begin
  foreach t in array array['supply_groups', 'tariffs', 'tariff_blocks', 'meter_occupancies'] loop
    execute format(
      'create policy %1$s_staff_select on public.%1$I for select to authenticated
         using (business_id = public.current_business_id() and public.is_staff_up())', t);
    execute format(
      'create policy %1$s_manager_write on public.%1$I for all to authenticated
         using (business_id = public.current_business_id() and public.is_manager_up())
         with check (business_id = public.current_business_id() and public.is_manager_up())', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
revoke all on public.tariff_compliance from anon;

-- A tenant sees their own occupancies.
create policy occupancies_tenant_select on public.meter_occupancies for select to authenticated
  using (customer_id = public.current_customer_id());

-- A tenant sees the meters and properties they occupy, and only the readings taken while they
-- lived there: a new tenant never sees the previous tenant's history.
create function public.tenant_meter_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select meter_id from meter_occupancies where customer_id = public.current_customer_id()
$$;
revoke execute on function public.tenant_meter_ids() from public, anon;

create policy meters_tenant_select on public.electricity_meters for select to authenticated
  using (id in (select public.tenant_meter_ids()));
create policy properties_tenant_select on public.properties for select to authenticated
  using (id in (
    select o.property_id from public.meter_occupancies o
    where o.customer_id = public.current_customer_id()
  ));
create policy readings_tenant_select on public.meter_readings for select to authenticated
  using (exists (
    select 1 from public.meter_occupancies o
    where o.meter_id = meter_readings.meter_id
      and o.customer_id = public.current_customer_id()
      and meter_readings.reading_date >= o.starts_on
      and (o.ends_on is null or meter_readings.reading_date <= o.ends_on)
  ));

-- Storage: SGC authorisation and tariff approval documents ------------------------------------
-- Private; files live under <business id>/<supply-groups|tariffs>/<file>, and only managers and
-- administrators of that business can upload or open them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('electricity-documents', 'electricity-documents', false, 10485760, array[
  'application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create function public.electricity_document_access(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  parts text[] := string_to_array(p_name, '/');
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if coalesce(array_length(parts, 1), 0) <> 3 or parts[1] !~ uuid_re
     or parts[2] not in ('supply-groups', 'tariffs') or parts[3] = '' then
    return false;
  end if;
  return parts[1]::uuid = current_business_id() and is_manager_up();
end;
$$;
revoke execute on function public.electricity_document_access(text) from public, anon;
grant execute on function public.electricity_document_access(text) to authenticated;

create policy umbane_electricity_docs_select on storage.objects for select to authenticated
  using (bucket_id = 'electricity-documents' and public.electricity_document_access(name));
create policy umbane_electricity_docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'electricity-documents' and public.electricity_document_access(name));
