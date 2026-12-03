-- Electricity management, part 3: balances, usage estimates, alerts, dashboards and reports.
--
-- * meter_telemetry: what a meter itself reports, separately from cumulative readings: the prepaid
--   balance left on the meter (kWh) and instantaneous demand (kW). Each value says where it came
--   from (remote meter, an employee at the meter, or the tenant) and whether it is verified.
-- * meter_usage_estimates: average daily use and estimated days left. These are estimates and are
--   labelled as such everywhere; they never replace a reading.
-- * electricity_alerts: low balance, unusual use, no purchases, failed or uncertain vends, expiring
--   SGC keys and tariffs, meters offline. Raised by the daily electricity check (Vercel Cron, or
--   "Run check now") with thresholds managers set (electricity_alert_settings); one open alert per
--   subject; cleared automatically when the condition ends. Unusual use is flagged for a person to
--   look at, never treated as theft or tampering.
-- * Electricity work joins the existing Tasks: new task categories, and tasks can name a meter.
-- * report_vending, electricity_overview, tenant_electricity_overview: the reports and dashboards.
--   Every figure comes from stored data.
--
-- Run after 20261203000022.

-- A notification category for electricity -------------------------------------------------------
alter table public.notifications drop constraint notifications_category_check;
alter table public.notifications add constraint notifications_category_check check (category in (
  'tickets', 'tasks', 'invoices', 'inventory', 'customers', 'maintenance', 'electricity', 'general'));
alter table public.notification_preferences drop constraint notification_preferences_category_check;
alter table public.notification_preferences add constraint notification_preferences_category_check
  check (category in ('tickets', 'tasks', 'invoices', 'inventory', 'customers', 'maintenance',
                      'electricity', 'general'));

create or replace function public.notification_category(p_link text) returns text
language sql immutable as $$
  select case
    when p_link like '/support-tickets%' then 'tickets'
    when p_link like '/tasks%' then 'tasks'
    when p_link like '/invoices%' then 'invoices'
    when p_link like '/inventory%' then 'inventory'
    when p_link like '/customers%' then 'customers'
    when p_link like '/electricity-meters%' then 'maintenance'
    when p_link like '/electricity/%' then 'electricity'
    else 'general'
  end
$$;

-- Electricity work in Tasks ----------------------------------------------------------------------
alter table public.staff_tasks drop constraint staff_tasks_category_check;
alter table public.staff_tasks add constraint staff_tasks_category_check check (category in (
  'field_maintenance', 'meter_installation', 'billing_audit', 'customer_support', 'sales_follow_up',
  'meter_inspection', 'meter_replacement', 'meter_reading', 'meter_fault', 'key_change',
  'electricity_complaint', 'meter_communication', 'other'));
alter table public.staff_tasks
  add column meter_id uuid,
  add constraint tasks_meter_fkey foreign key (meter_id, business_id)
    references public.electricity_meters (id, business_id) on delete set null (meter_id);
create index tasks_meter_idx on public.staff_tasks (meter_id) where meter_id is not null;

-- Only managers change which meter a task is about.
create function public.check_task_meter() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.meter_id is distinct from old.meter_id and not is_manager_up() then
    raise exception 'task_manager_only' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.check_task_meter() from public, anon, authenticated;
create trigger check_task_meter before update of meter_id on public.staff_tasks
  for each row execute function public.check_task_meter();

-- Balance and demand reported by a meter ---------------------------------------------------------
create table public.meter_telemetry (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null default public.current_business_id()
    references public.businesses (id) on delete restrict,
  meter_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  -- Prepaid units left on the meter (kWh), as its display or remote interface shows them.
  remaining_kwh numeric(12, 3) check (remaining_kwh >= 0 and remaining_kwh < 1000000),
  -- Instantaneous demand (kW). Not consumption, not a balance.
  demand_kw numeric(10, 3) check (demand_kw >= 0 and demand_kw < 100000),
  source text not null check (source in ('remote', 'employee', 'tenant')),
  is_verified boolean not null default false,
  recorded_by uuid references public.profiles (id) on delete set null,
  notes text check (char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  constraint telemetry_meter_fkey foreign key (meter_id, business_id)
    references public.electricity_meters (id, business_id) on delete restrict,
  constraint telemetry_has_value check (remaining_kwh is not null or demand_kw is not null)
);
create index telemetry_meter_time_idx on public.meter_telemetry (meter_id, recorded_at desc);
create index telemetry_business_idx on public.meter_telemetry (business_id, recorded_at desc);

-- People cannot choose the source, the verified flag or who recorded it. Employees and managers
-- record what they saw at the meter (verified); tenants submit what their meter shows (not
-- verified until someone checks it); only the server records remote values.
create function public.check_meter_telemetry() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_role text;
begin
  if auth.uid() is not null then
    select role into v_role from profiles where id = auth.uid() and is_active;
    new.recorded_by := auth.uid();
    new.source := case when v_role = 'client' then 'tenant' else 'employee' end;
    new.is_verified := v_role <> 'client';
    if new.recorded_at > now() + interval '5 minutes' then
      raise exception 'telemetry_in_future' using errcode = '23514';
    end if;
    if new.recorded_at < now() - interval '30 days' then
      raise exception 'telemetry_too_old' using errcode = '23514';
    end if;
  end if;
  new.created_at := clock_timestamp();
  return new;
end $$;
revoke execute on function public.check_meter_telemetry() from public, anon, authenticated;
create trigger check_meter_telemetry before insert on public.meter_telemetry
  for each row execute function public.check_meter_telemetry();

-- A tenant's meters that they occupy today.
create function public.tenant_current_meter_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select meter_id from meter_occupancies
  where customer_id = public.current_customer_id() and status = 'active'
    and starts_on <= business_today() and (ends_on is null or ends_on >= business_today())
$$;
revoke execute on function public.tenant_current_meter_ids() from public, anon;

alter table public.meter_telemetry enable row level security;
revoke all on public.meter_telemetry from anon;
revoke update, delete, truncate on public.meter_telemetry from authenticated;
create policy telemetry_staff_select on public.meter_telemetry for select to authenticated
  using (business_id = public.current_business_id() and public.is_staff_up());
create policy telemetry_staff_insert on public.meter_telemetry for insert to authenticated
  with check (business_id = public.current_business_id() and public.is_staff_up());
-- Tenants see values from while they lived there, and submit for the meter they occupy now.
create policy telemetry_tenant_select on public.meter_telemetry for select to authenticated
  using (exists (
    select 1 from public.meter_occupancies o
    where o.meter_id = meter_telemetry.meter_id and o.customer_id = public.current_customer_id()
      and public.sa_date(meter_telemetry.recorded_at) >= o.starts_on
      and (o.ends_on is null or public.sa_date(meter_telemetry.recorded_at) <= o.ends_on)
  ));
create policy telemetry_tenant_insert on public.meter_telemetry for insert to authenticated
  with check (
    meter_id in (select public.tenant_current_meter_ids())
    and business_id = public.current_business_id()
    and demand_kw is null
  );

-- Usage estimates ---------------------------------------------------------------------------------
-- Average daily use comes from cumulative readings over the last 90 days when there are at least
-- two; otherwise from prepaid purchases: each purchase's units over the days until the next
-- purchase, averaged (100 units over 30 days, 40 over 10 and 19 over 5 give about 3.71 a day).
-- The estimated balance is the last balance reported, less estimated use since then, plus units
-- issued since then. All of it is an estimate, and labelled so.
create view public.meter_usage_estimates with (security_invoker = true) as
with base as (
  select m.id as meter_id, m.business_id, m.property_id, m.serial_number, m.sts_meter_number,
    m.payment_mode, m.status, m.communication_status, m.last_remote_reading_at
  from public.electricity_meters m
  where m.retired_on is null
),
by_readings as (
  select r.meter_id,
    case when count(*) >= 2 and max(r.reading_date) > min(r.reading_date)
      then (max(r.reading_value) - min(r.reading_value)) / (max(r.reading_date) - min(r.reading_date))
    end as kwh_per_day,
    max(r.reading_date) as latest_date
  from public.meter_readings r
  where r.reading_date >= public.business_today() - 90
  group by r.meter_id
),
purchase_gaps as (
  select p.meter_id, p.units_kwh,
    extract(epoch from lead(p.issued_at) over (partition by p.meter_id order by p.issued_at) - p.issued_at)
      / 86400.0 as days
  from public.vend_purchases p
  where p.vend_status = 'issued' and p.issued_at >= now() - interval '90 days' and p.units_kwh > 0
),
by_purchases as (
  select meter_id, avg(units_kwh / greatest(days, 1)) as kwh_per_day
  from purchase_gaps where days is not null
  group by meter_id
)
select
  b.*,
  lr.reading_date as latest_reading_date,
  lr.reading_value as latest_reading_kwh,
  lr.is_estimate as latest_reading_is_estimate,
  lr.method as latest_reading_method,
  bal.remaining_kwh as balance_kwh,
  bal.recorded_at as balance_recorded_at,
  bal.source as balance_source,
  bal.is_verified as balance_verified,
  round(coalesce(br.kwh_per_day, bp.kwh_per_day), 3) as avg_daily_kwh,
  case when br.kwh_per_day is not null then 'readings'
       when bp.kwh_per_day is not null then 'purchases' end as avg_method,
  est.remaining as est_remaining_kwh,
  case when est.remaining is not null and coalesce(br.kwh_per_day, bp.kwh_per_day) > 0
    then round(est.remaining / coalesce(br.kwh_per_day, bp.kwh_per_day), 1) end as est_days_remaining,
  lp.issued_at as last_purchase_at,
  lp.units_kwh as last_purchase_kwh
from base b
left join by_readings br on br.meter_id = b.meter_id
left join by_purchases bp on bp.meter_id = b.meter_id
left join lateral (
  select r.reading_date, r.reading_value, r.is_estimate, r.method from public.meter_readings r
  where r.meter_id = b.meter_id order by r.reading_date desc limit 1
) lr on true
left join lateral (
  select t.remaining_kwh, t.recorded_at, t.source, t.is_verified from public.meter_telemetry t
  where t.meter_id = b.meter_id and t.remaining_kwh is not null
  order by t.recorded_at desc, t.created_at desc limit 1
) bal on true
left join lateral (
  select p.issued_at, p.units_kwh from public.vend_purchases p
  where p.meter_id = b.meter_id and p.vend_status = 'issued'
  order by p.issued_at desc limit 1
) lp on true
left join lateral (
  select case when bal.remaining_kwh is null then null else round(greatest(0,
    bal.remaining_kwh
    - coalesce(br.kwh_per_day, bp.kwh_per_day, 0)
      * greatest(0, extract(epoch from now() - bal.recorded_at) / 86400.0)
    + coalesce((select sum(p.units_kwh) from public.vend_purchases p
                where p.meter_id = b.meter_id and p.vend_status = 'issued'
                  and p.issued_at > bal.recorded_at), 0)
  ), 1) end as remaining
) est on true;
revoke all on public.meter_usage_estimates from anon;

-- Alerts --------------------------------------------------------------------------------------------
create table public.electricity_alerts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('low_balance', 'unusual_usage', 'no_purchases', 'vend_failed',
    'vend_uncertain', 'sgc_key_expiring', 'tariff_expiring', 'meter_offline')),
  severity text not null check (severity in ('warning', 'urgent', 'critical')),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  -- What the alert is about (a meter, purchase, supply group or tariff id): one open alert each.
  subject_key text not null check (char_length(subject_key) <= 100),
  meter_id uuid,
  property_id uuid,
  customer_id uuid,
  purchase_id uuid,
  supply_group_id uuid,
  tariff_id uuid,
  title text not null check (char_length(title) between 1 and 200),
  detail text check (char_length(detail) <= 500),
  -- Shown to the tenant in their portal (their own balance or purchase only).
  tenant_visible boolean not null default false,
  task_id uuid,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolution_note text check (char_length(resolution_note) <= 500),
  unique (id, business_id),
  constraint alert_meter_fkey foreign key (meter_id, business_id)
    references public.electricity_meters (id, business_id) on delete cascade,
  constraint alert_property_fkey foreign key (property_id, business_id)
    references public.properties (id, business_id) on delete set null (property_id),
  constraint alert_customer_fkey foreign key (customer_id, business_id)
    references public.customers (id, business_id) on delete set null (customer_id),
  constraint alert_purchase_fkey foreign key (purchase_id, business_id)
    references public.vend_purchases (id, business_id) on delete cascade,
  constraint alert_supply_group_fkey foreign key (supply_group_id, business_id)
    references public.supply_groups (id, business_id) on delete cascade,
  constraint alert_tariff_fkey foreign key (tariff_id, business_id)
    references public.tariffs (id, business_id) on delete cascade,
  constraint alert_task_fkey foreign key (task_id, business_id)
    references public.staff_tasks (id, business_id) on delete set null (task_id),
  constraint alert_resolved_time check ((status = 'resolved') = (resolved_at is not null))
);
create unique index electricity_alerts_open_uniq on public.electricity_alerts (business_id, kind, subject_key)
  where status <> 'resolved';
create index electricity_alerts_business_idx on public.electricity_alerts (business_id, status, last_seen_at desc);
create index electricity_alerts_customer_idx on public.electricity_alerts (customer_id) where tenant_visible;

alter table public.electricity_alerts enable row level security;
revoke all on public.electricity_alerts from anon;
revoke insert, update, delete, truncate on public.electricity_alerts from authenticated;
create policy electricity_alerts_manager_select on public.electricity_alerts for select to authenticated
  using (business_id = public.current_business_id() and public.is_manager_up());
create policy electricity_alerts_tenant_select on public.electricity_alerts for select to authenticated
  using (tenant_visible and customer_id = public.current_customer_id());

-- Alert settings (one row per business) ----------------------------------------------------------------
create table public.electricity_alert_settings (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  enabled boolean not null default true,
  warning_days smallint not null default 7 check (warning_days between 1 and 30),
  urgent_days smallint not null default 3 check (urgent_days between 1 and 30),
  critical_days smallint not null default 1 check (critical_days between 0 and 30),
  -- Use over the last 14 days at or above this percentage of the 90 days before (or at or below
  -- 100/this) is flagged.
  unusual_percent smallint not null default 200 check (unusual_percent between 150 and 1000),
  -- Occupied prepaid meters with no token for this many days; 0 switches the check off.
  no_purchase_days smallint not null default 0 check (no_purchase_days between 0 and 365),
  expiry_days smallint not null default 30 check (expiry_days between 1 and 180),
  last_run_at timestamptz,
  last_result jsonb,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint alert_thresholds_in_order check (warning_days >= urgent_days and urgent_days >= critical_days)
);
create trigger set_updated_at before update on public.electricity_alert_settings
  for each row execute function public.set_updated_at();

create function public.stamp_alert_settings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- People can only update the thresholds (column grants); the check records its own runs.
  if auth.uid() is not null
     and (new.enabled, new.warning_days, new.urgent_days, new.critical_days, new.unusual_percent,
          new.no_purchase_days, new.expiry_days)
         is distinct from
         (old.enabled, old.warning_days, old.urgent_days, old.critical_days, old.unusual_percent,
          old.no_purchase_days, old.expiry_days) then
    new.updated_by := auth.uid();
  end if;
  return new;
end $$;
revoke execute on function public.stamp_alert_settings() from public, anon, authenticated;
create trigger stamp_alert_settings before update on public.electricity_alert_settings
  for each row execute function public.stamp_alert_settings();

insert into public.electricity_alert_settings (business_id) select id from public.businesses
on conflict do nothing;
create function public.seed_electricity_alert_settings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into electricity_alert_settings (business_id) values (new.id) on conflict do nothing;
  return null;
end $$;
revoke execute on function public.seed_electricity_alert_settings() from public, anon, authenticated;
create trigger seed_electricity_alert_settings after insert on public.businesses
  for each row execute function public.seed_electricity_alert_settings();

alter table public.electricity_alert_settings enable row level security;
revoke all on public.electricity_alert_settings from anon;
revoke insert, delete, truncate on public.electricity_alert_settings from authenticated;
revoke update on public.electricity_alert_settings from authenticated;
grant update (enabled, warning_days, urgent_days, critical_days, unusual_percent, no_purchase_days,
  expiry_days) on public.electricity_alert_settings to authenticated;
create policy alert_settings_manager_select on public.electricity_alert_settings for select to authenticated
  using (business_id = public.current_business_id() and public.is_manager_up());
create policy alert_settings_manager_update on public.electricity_alert_settings for update to authenticated
  using (business_id = public.current_business_id() and public.is_manager_up())
  with check (business_id = public.current_business_id() and public.is_manager_up());

-- The thresholds the caller's business uses (for the tenant dashboard's warning; not sensitive).
create function public.electricity_alert_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('enabled', enabled, 'warning_days', warning_days,
       'urgent_days', urgent_days, 'critical_days', critical_days, 'unusual_percent', unusual_percent,
       'no_purchase_days', no_purchase_days, 'expiry_days', expiry_days,
       'last_run_at', last_run_at, 'last_result', last_result)
     from electricity_alert_settings where business_id = current_business_id()),
    '{"enabled": false, "warning_days": 7, "urgent_days": 3, "critical_days": 1, "unusual_percent": 200, "no_purchase_days": 0, "expiry_days": 30}'::jsonb)
$$;
revoke execute on function public.electricity_alert_settings() from public, anon;

-- Raises or refreshes one alert. Says whether it is new or became more severe (worth telling
-- people about).
create function public.raise_electricity_alert(
  p_business_id uuid, p_kind text, p_subject text, p_severity text, p_title text, p_detail text,
  p_meter uuid, p_property uuid, p_customer uuid, p_purchase uuid, p_supply_group uuid,
  p_tariff uuid, p_tenant_visible boolean, out alert_id uuid, out is_news boolean
)
language plpgsql security definer set search_path = public as $$
declare
  v_old electricity_alerts;
  rank_of constant jsonb := '{"warning": 1, "urgent": 2, "critical": 3}';
begin
  select * into v_old from electricity_alerts
  where business_id = p_business_id and kind = p_kind and subject_key = p_subject and status <> 'resolved'
  for update;
  if not found then
    -- Someone resolved this in the last 14 days: do not raise it again unless it got worse.
    if exists (select 1 from electricity_alerts
               where business_id = p_business_id and kind = p_kind and subject_key = p_subject
                 and status = 'resolved' and resolved_by is not null
                 and resolved_at > now() - interval '14 days'
                 and (rank_of ->> severity)::int >= (rank_of ->> p_severity)::int) then
      is_news := false;
      return;
    end if;
    insert into electricity_alerts (business_id, kind, subject_key, severity, title, detail, meter_id,
      property_id, customer_id, purchase_id, supply_group_id, tariff_id, tenant_visible)
    values (p_business_id, p_kind, p_subject, p_severity, left(p_title, 200), left(p_detail, 500),
      p_meter, p_property, p_customer, p_purchase, p_supply_group, p_tariff, p_tenant_visible)
    returning id into alert_id;
    is_news := true;
    return;
  end if;
  update electricity_alerts set last_seen_at = now(), severity = p_severity, title = left(p_title, 200),
    detail = left(p_detail, 500), customer_id = p_customer, tenant_visible = p_tenant_visible,
    -- Getting worse reopens an acknowledged alert.
    status = case when (rank_of ->> p_severity)::int > (rank_of ->> v_old.severity)::int then 'open'
                  else v_old.status end
  where id = v_old.id;
  alert_id := v_old.id;
  is_news := (rank_of ->> p_severity)::int > (rank_of ->> v_old.severity)::int;
end $$;
revoke execute on function public.raise_electricity_alert(uuid, text, text, text, text, text, uuid,
  uuid, uuid, uuid, uuid, uuid, boolean) from public, anon, authenticated;

create function public.electricity_alert_scan(p_business_id uuid, p_settings jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_warning int := (p_settings ->> 'warning_days')::int;
  v_urgent int := (p_settings ->> 'urgent_days')::int;
  v_critical int := (p_settings ->> 'critical_days')::int;
  v_unusual numeric := (p_settings ->> 'unusual_percent')::numeric / 100;
  v_no_purchase int := (p_settings ->> 'no_purchase_days')::int;
  v_expiry int := (p_settings ->> 'expiry_days')::int;
  v_today date := business_today();
  -- Every condition found this run (kind:subject), raised or not; only the others are cleared.
  v_seen text[] := '{}';
  r record;
  v_alert uuid;
  v_news boolean;
  v_tenant uuid;
  v_n int;
  c_checked int := 0;
  c_done int := 0;
  c_skipped int := 0;
  c_failed int := 0;
  v_resolved int;
begin
  for r in
    -- Low balance: prepaid meters with a reported balance and an estimate of days left.
    select 'low_balance' as kind, e.meter_id::text as subject, e.meter_id, e.property_id,
      null::uuid as purchase_id, null::uuid as supply_group_id, null::uuid as tariff_id,
      case when e.est_days_remaining <= v_critical then 'critical'
           when e.est_days_remaining <= v_urgent then 'urgent' else 'warning' end as severity,
      'Low electricity balance on meter ' || coalesce(e.sts_meter_number, e.serial_number) as title,
      'About ' || e.est_remaining_kwh || ' kWh left, roughly ' || e.est_days_remaining
        || ' days at ' || e.avg_daily_kwh || ' kWh a day (estimate).' as detail,
      true as tenant_visible
    from meter_usage_estimates e
    where e.business_id = p_business_id and e.payment_mode = 'prepaid' and e.status = 'active'
      and e.est_days_remaining is not null and e.est_days_remaining <= v_warning
    union all
    -- Unusual use: the last 14 days against the 90 days before. Flagged for a person to look at.
    select 'unusual_usage', u.meter_id::text, u.meter_id, m.property_id, null, null, null,
      'warning',
      'Unusual electricity use on meter ' || coalesce(m.sts_meter_number, m.serial_number),
      case when u.recent > u.usual
        then 'Recent use is ' || round(u.recent / u.usual, 1) || '× the usual daily amount.'
        else 'Recent use is ' || round(100 * u.recent / u.usual) || '% of the usual daily amount.'
      end || ' Worth checking; it may have an ordinary explanation.',
      false
    from (
      select h.meter_id,
        sum(h.consumption) filter (where h.reading_date > v_today - 14)
          / nullif(sum(h.days) filter (where h.reading_date > v_today - 14), 0) as recent,
        sum(h.consumption) filter (where h.reading_date <= v_today - 14 and h.reading_date > v_today - 104)
          / nullif(sum(h.days) filter (where h.reading_date <= v_today - 14 and h.reading_date > v_today - 104), 0) as usual
      from meter_reading_history h
      where h.business_id = p_business_id and h.previous_date is not null and h.days > 0
        and h.reading_date > v_today - 104
      group by h.meter_id
    ) u
    join electricity_meters m on m.id = u.meter_id and m.retired_on is null
    where u.usual >= 0.5 and u.recent is not null
      and (u.recent >= u.usual * v_unusual or u.recent <= u.usual / v_unusual)
    union all
    -- No purchases (when switched on): an occupied prepaid meter with no token for a while.
    select 'no_purchases', m.id::text, m.id, m.property_id, null, null, null, 'warning',
      'No electricity bought for meter ' || coalesce(m.sts_meter_number, m.serial_number),
      'No token issued in the last ' || v_no_purchase || ' days while the meter is occupied.', false
    from electricity_meters m
    where v_no_purchase > 0 and m.business_id = p_business_id and m.payment_mode = 'prepaid'
      and m.status = 'active' and m.retired_on is null
      and exists (select 1 from meter_occupancies o where o.meter_id = m.id and o.status = 'active'
                  and o.starts_on <= v_today - v_no_purchase)
      and not exists (select 1 from vend_purchases p where p.meter_id = m.id and p.vend_status = 'issued'
                      and p.issued_at >= now() - make_interval(days => v_no_purchase))
    union all
    -- Paid, but the provider could not issue a token: the tenant needs a refund or a retry.
    select 'vend_failed', p.id::text, p.meter_id, null, p.id, null, null, 'urgent',
      'Paid purchase ' || p.reference || ' has no token',
      'The vending provider could not issue a token' || coalesce(' (' || p.failure_reason || ')', '')
        || '. Arrange a refund or another purchase.', true
    from vend_purchases p
    where p.business_id = p_business_id and p.payment_status = 'paid' and p.vend_status = 'failed'
    union all
    -- Paid, and the provider has not confirmed either way for over an hour.
    select 'vend_uncertain', p.id::text, p.meter_id, null, p.id, null, null, 'urgent',
      'Purchase ' || p.reference || ' is waiting on the vending provider',
      'Paid, but the provider has not confirmed the token. The daily check asks it again; contact the provider if this continues.',
      false
    from vend_purchases p
    where p.business_id = p_business_id and p.payment_status = 'paid'
      and p.vend_status in ('requested', 'unknown') and p.updated_at < now() - interval '1 hour'
    union all
    select 'sgc_key_expiring', s.id::text, null, null, null, s.id, null,
      case when s.key_expires_on < v_today then 'critical'
           when s.key_expires_on <= v_today + 7 then 'urgent' else 'warning' end,
      'SGC ' || s.sgc || ' key ' || case when s.key_expires_on < v_today then 'has expired' else 'expires soon' end,
      'The key for ' || s.utility_name || ' (SGC ' || s.sgc || ') '
        || case when s.key_expires_on < v_today then 'expired' else 'expires' end
        || ' on ' || format_sa_date(s.key_expires_on) || '. Plan the key change with the provider.', false
    from supply_groups s
    where s.business_id = p_business_id and s.status = 'active' and s.key_expires_on <= v_today + v_expiry
    union all
    select 'tariff_expiring', t.id::text, null, null, null, null, t.id,
      case when t.effective_to < v_today then 'critical'
           when t.effective_to <= v_today + 7 then 'urgent' else 'warning' end,
      'Tariff "' || t.name || '" ' || case when t.effective_to < v_today then 'has ended' else 'ends soon' end,
      'It ' || case when t.effective_to < v_today then 'ended' else 'ends' end || ' on '
        || format_sa_date(t.effective_to) || '. Add the next approved tariff before then.', false
    from tariffs t
    where t.business_id = p_business_id and t.status = 'active' and t.effective_to <= v_today + v_expiry
    union all
    select 'meter_offline', m.id::text, m.id, m.property_id, null, null, null, 'warning',
      'Meter ' || coalesce(m.sts_meter_number, m.serial_number) || ' is not communicating',
      'Last remote reading: ' || coalesce(to_char(m.last_remote_reading_at at time zone 'Africa/Johannesburg',
        'DD Mon YYYY HH24:MI'), 'never') || '.', false
    from electricity_meters m
    where m.business_id = p_business_id and m.retired_on is null and m.communication_status = 'offline'
  loop
    c_checked := c_checked + 1;
    v_seen := v_seen || (r.kind || ':' || r.subject);
    begin
      -- The tenant now on the meter, or the property's owner.
      v_tenant := null;
      if r.meter_id is not null then
        select o.customer_id into v_tenant from meter_occupancies o
        where o.meter_id = r.meter_id and o.status = 'active' and o.starts_on <= v_today
          and (o.ends_on is null or o.ends_on >= v_today)
        order by o.starts_on desc limit 1;
        if v_tenant is null then
          select p.customer_id into v_tenant from electricity_meters m join properties p on p.id = m.property_id
          where m.id = r.meter_id;
        end if;
      end if;
      if r.purchase_id is not null then
        select customer_id into v_tenant from vend_purchases where id = r.purchase_id;
      end if;
      select x.alert_id, x.is_news into v_alert, v_news
      from raise_electricity_alert(p_business_id, r.kind, r.subject, r.severity, r.title, r.detail,
        r.meter_id, coalesce(r.property_id, (select property_id from electricity_meters where id = r.meter_id)),
        v_tenant, r.purchase_id, r.supply_group_id, r.tariff_id, r.tenant_visible) x;
      if not v_news then
        c_skipped := c_skipped + 1;
        continue;
      end if;
      -- The dedupe key makes a repeated run never notify anyone twice about the same news.
      v_n := notify_people(business_managers(p_business_id), p_business_id, 'electricity', r.title,
        r.detail, '/electricity/overview', 'elec-alert:' || v_alert || ':' || r.severity, false);
      if r.tenant_visible and v_tenant is not null then
        v_n := v_n + notify_people(array(select profile_id from customers where id = v_tenant and profile_id is not null),
          p_business_id, 'electricity', r.title, r.detail, '/electricity/usage',
          'elec-alert:' || v_alert || ':' || r.severity, false);
      end if;
      if v_n > 0 then c_done := c_done + 1; else c_skipped := c_skipped + 1; end if;
    exception when others then
      c_failed := c_failed + 1;
      raise warning 'electricity alert % % failed: %', r.kind, r.subject, sqlerrm;
    end;
  end loop;

  -- Conditions that have ended clear their alerts.
  update electricity_alerts set status = 'resolved', resolved_at = now(),
    resolution_note = 'Cleared automatically: the condition no longer applies.'
  where business_id = p_business_id and status <> 'resolved'
    and not ((kind || ':' || subject_key) = any (v_seen));
  get diagnostics v_resolved = row_count;

  return jsonb_build_object('checked', c_checked, 'done', c_done, 'skipped', c_skipped,
    'failed', c_failed, 'resolved', v_resolved);
end $$;
revoke execute on function public.electricity_alert_scan(uuid, jsonb) from public, anon, authenticated;

-- Runs the check for one business or all (the daily cron, with the service role). A business already
-- being checked is skipped rather than checked twice at once.
create function public.run_electricity_alerts(p_business_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st electricity_alert_settings;
  v_res jsonb;
  v_results jsonb := '[]';
begin
  for st in select * from electricity_alert_settings
            where enabled and (p_business_id is null or business_id = p_business_id)
            order by business_id loop
    if not pg_try_advisory_xact_lock(hashtext('umbane-electricity-alerts'), hashtext(st.business_id::text)) then
      v_results := v_results || jsonb_build_array(jsonb_build_object('business_id', st.business_id, 'status', 'busy'));
      continue;
    end if;
    begin
      v_res := electricity_alert_scan(st.business_id, to_jsonb(st));
    exception when others then
      v_res := jsonb_build_object('error', left(sqlerrm, 500));
    end;
    update electricity_alert_settings set last_run_at = now(), last_result = v_res
    where business_id = st.business_id;
    v_results := v_results || jsonb_build_array(jsonb_build_object('business_id', st.business_id) || v_res);
  end loop;
  return jsonb_build_object('runs', v_results);
end $$;
revoke execute on function public.run_electricity_alerts(uuid) from public, anon, authenticated;

-- "Run check now", for managers: their own business, even while the daily check is switched off.
create function public.run_my_electricity_alerts() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st electricity_alert_settings;
  v_res jsonb;
begin
  if auth.uid() is null or not is_manager_up() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select * into st from electricity_alert_settings where business_id = current_business_id();
  if not found then
    insert into electricity_alert_settings (business_id) values (current_business_id()) returning * into st;
  end if;
  if not pg_try_advisory_xact_lock(hashtext('umbane-electricity-alerts'), hashtext(st.business_id::text)) then
    raise exception 'alert_check_busy' using errcode = '55P03';
  end if;
  v_res := electricity_alert_scan(st.business_id, to_jsonb(st));
  update electricity_alert_settings set last_run_at = now(), last_result = v_res
  where business_id = st.business_id;
  return v_res;
end $$;
revoke execute on function public.run_my_electricity_alerts() from public, anon;
grant execute on function public.run_my_electricity_alerts() to authenticated;

-- Acting on alerts (managers) -----------------------------------------------------------------------
create function public.electricity_alert_for_manager(p_id uuid) returns electricity_alerts
language plpgsql security definer set search_path = public as $$
declare
  a electricity_alerts;
begin
  if auth.uid() is null or not is_manager_up() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  select * into a from electricity_alerts where id = p_id and business_id = current_business_id() for update;
  if not found then
    raise exception 'alert_not_found' using errcode = 'P0002';
  end if;
  return a;
end $$;
revoke execute on function public.electricity_alert_for_manager(uuid) from public, anon, authenticated;

create function public.acknowledge_electricity_alert(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  a electricity_alerts := electricity_alert_for_manager(p_id);
begin
  if a.status = 'open' then
    update electricity_alerts set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = auth.uid()
    where id = a.id;
  end if;
end $$;

create function public.resolve_electricity_alert(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare
  a electricity_alerts := electricity_alert_for_manager(p_id);
begin
  if nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'alert_note_required' using errcode = '23514';
  end if;
  if a.status <> 'resolved' then
    update electricity_alerts set status = 'resolved', resolved_at = now(), resolved_by = auth.uid(),
      resolution_note = left(btrim(p_note), 500)
    where id = a.id;
  end if;
end $$;

-- Creates a follow-up task for an alert, linked to its meter and property, and assigns it.
create function public.create_alert_task(
  p_id uuid, p_assigned_to uuid, p_category text, p_due_date date, p_notes text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  a electricity_alerts := electricity_alert_for_manager(p_id);
  v_task uuid;
  v_tenant text;
begin
  if a.task_id is not null and exists (select 1 from staff_tasks where id = a.task_id
                                       and status in ('todo', 'in_progress')) then
    raise exception 'alert_task_exists' using errcode = '23505';
  end if;
  if p_category not in ('meter_inspection', 'meter_replacement', 'meter_reading', 'meter_fault',
                        'key_change', 'electricity_complaint', 'meter_communication', 'field_maintenance') then
    raise exception 'alert_task_category' using errcode = '23514';
  end if;
  select name into v_tenant from customers where id = a.customer_id;
  insert into staff_tasks (business_id, title, description, category, priority, due_date, assigned_to,
    property_id, meter_id)
  values (a.business_id, left(a.title, 150),
    left(concat_ws(E'\n\n', a.detail, case when v_tenant is not null then 'Tenant: ' || v_tenant end,
                   nullif(btrim(coalesce(p_notes, '')), '')), 5000),
    p_category,
    case a.severity when 'critical' then 'urgent' when 'urgent' then 'high' else 'normal' end,
    p_due_date, p_assigned_to, a.property_id, a.meter_id)
  returning id into v_task;
  update electricity_alerts set task_id = v_task,
    status = case when status = 'open' then 'acknowledged' else status end,
    acknowledged_at = coalesce(acknowledged_at, now()), acknowledged_by = coalesce(acknowledged_by, auth.uid())
  where id = a.id;
  return v_task;
end $$;

revoke execute on function public.acknowledge_electricity_alert(uuid) from public, anon;
revoke execute on function public.resolve_electricity_alert(uuid, text) from public, anon;
revoke execute on function public.create_alert_task(uuid, uuid, text, date, text) from public, anon;
grant execute on function public.acknowledge_electricity_alert(uuid) to authenticated;
grant execute on function public.resolve_electricity_alert(uuid, text) to authenticated;
grant execute on function public.create_alert_task(uuid, uuid, text, date, text) to authenticated;

-- Vending report --------------------------------------------------------------------------------------
-- "Sales" are paid purchases not refunded, by the day they were paid. Token delivery success is
-- issued tokens out of paid purchases the provider has answered for.
create function public.report_vending(
  p_from date, p_to date, p_property_id uuid default null
) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  biz uuid := current_business_id();
  prev_from date := p_from - (p_to - p_from + 1);
  prev_to date := p_from - 1;
  s jsonb := electricity_alert_settings();
begin
  perform report_check(p_from, p_to);
  return (
    with meters as (
      select m.id, m.serial_number, m.sts_meter_number, m.property_id, m.payment_mode, m.status,
        m.retired_on, coalesce(p.name, p.address) as property_name
      from electricity_meters m join properties p on p.id = m.property_id
      where m.business_id = biz and (p_property_id is null or m.property_id = p_property_id)
    ),
    purchases as (
      select v.*, sa_date(coalesce(v.paid_at, v.created_at)) as day, m.serial_number,
        m.sts_meter_number, m.property_id, m.property_name, c.name as customer_name
      from vend_purchases v join meters m on m.id = v.meter_id
      left join customers c on c.id = v.customer_id
      where v.business_id = biz
    ),
    in_period as (select * from purchases where day between p_from and p_to),
    sold as (select * from in_period where payment_status = 'paid')
    select jsonb_build_object(
      'sales', (select coalesce(sum(amount), 0) from sold),
      'sales_prior', (select coalesce(sum(amount), 0) from purchases
                      where payment_status = 'paid' and day between prev_from and prev_to),
      'units', (select coalesce(round(sum(units_kwh) filter (where vend_status = 'issued'), 3), 0) from sold),
      'purchases', (select count(*) from sold),
      'average_purchase', (select coalesce(round(avg(amount), 2), 0) from sold),
      'issued', (select count(*) from sold where vend_status = 'issued'),
      'failed', (select count(*) from sold where vend_status = 'failed'),
      'pending', (select count(*) from sold where vend_status in ('not_started', 'requested', 'unknown')),
      'refunded', (select count(*) from in_period where payment_status = 'refunded'),
      'refunded_amount', (select coalesce(sum(amount), 0) from in_period where payment_status = 'refunded'),
      'payment_failed', (select count(*) from in_period where payment_status in ('failed', 'cancelled')),
      'months', (
        select jsonb_agg(jsonb_build_object(
          'month', mo.month,
          'sales', (select coalesce(sum(amount), 0) from purchases
                    where payment_status = 'paid' and day between mo.first_day and mo.last_day),
          'units', (select coalesce(round(sum(units_kwh), 3), 0) from purchases
                    where payment_status = 'paid' and vend_status = 'issued'
                      and day between mo.first_day and mo.last_day),
          'failed', (select count(*) from purchases
                     where payment_status in ('paid', 'refunded') and vend_status = 'failed'
                       and day between mo.first_day and mo.last_day)
        ) order by mo.month)
        from report_months(p_from, p_to) mo
      ),
      'by_property', (select coalesce(jsonb_agg(jsonb_build_object('id', property_id, 'name', property_name,
                        'sales', sales, 'units', units, 'purchases', n) order by sales desc, property_name), '[]')
                      from (select property_id, property_name, sum(amount) as sales,
                              round(sum(units_kwh) filter (where vend_status = 'issued'), 3) as units, count(*) as n
                            from sold group by property_id, property_name
                            order by sum(amount) desc, property_name limit 50) x),
      'no_purchase_meters', (
        select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'serial_number', m.serial_number,
                 'sts_meter_number', m.sts_meter_number, 'property_name', m.property_name,
                 'last_purchase_at', (select max(issued_at) from purchases p
                                      where p.meter_id = m.id and p.vend_status = 'issued'))
                 order by m.property_name, m.serial_number), '[]')
        from meters m
        where m.payment_mode = 'prepaid' and m.status = 'active' and m.retired_on is null
          and not exists (select 1 from sold p where p.meter_id = m.id and p.vend_status = 'issued')
      ),
      'low_balance', (
        select coalesce(jsonb_agg(jsonb_build_object('id', e.meter_id, 'serial_number', e.serial_number,
                 'sts_meter_number', e.sts_meter_number, 'property_name', m.property_name,
                 'est_remaining_kwh', e.est_remaining_kwh, 'est_days_remaining', e.est_days_remaining,
                 'avg_daily_kwh', e.avg_daily_kwh, 'balance_recorded_at', e.balance_recorded_at,
                 'balance_source', e.balance_source) order by e.est_days_remaining, e.serial_number), '[]')
        from meter_usage_estimates e join meters m on m.id = e.meter_id
        where e.payment_mode = 'prepaid' and e.est_days_remaining <= (s ->> 'warning_days')::numeric
      ),
      'tariff_issues', (
        select coalesce(jsonb_agg(jsonb_build_object('id', t.tariff_id, 'name', t.name, 'status', t.status,
                 'is_expired', t.is_expired, 'expires_within_30_days', t.expires_within_30_days,
                 'missing_approval', t.missing_approval, 'exceeds_approved', t.exceeds_approved,
                 'approved_rates_missing', t.approved_rates_missing) order by t.name), '[]')
        from tariff_compliance t
        where t.business_id = biz and t.status = 'active'
          and (t.is_expired or t.expires_within_30_days or t.missing_approval or t.exceeds_approved
               or t.approved_rates_missing)
      ),
      'revenue_protection', (
        select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'severity', a.severity,
                 'title', a.title, 'detail', a.detail, 'status', a.status, 'first_seen_at', a.first_seen_at,
                 'meter_id', a.meter_id) order by a.first_seen_at desc), '[]')
        from electricity_alerts a
        where a.business_id = biz and a.status <> 'resolved'
          and a.kind in ('unusual_usage', 'no_purchases', 'vend_failed', 'vend_uncertain')
          and (p_property_id is null or a.property_id = p_property_id)
      ),
      'properties', (select coalesce(jsonb_agg(jsonb_build_object('id', pr.id, 'name', coalesce(pr.name, pr.address))
                       order by coalesce(pr.name, pr.address)), '[]')
                     from properties pr where pr.business_id = biz
                       and exists (select 1 from electricity_meters m where m.property_id = pr.id
                                   and m.payment_mode = 'prepaid')),
      'row_count', (select count(*) from in_period),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'day', day, 'reference', reference,
                 'customer_name', customer_name, 'serial_number', serial_number,
                 'sts_meter_number', sts_meter_number, 'property_name', property_name, 'amount', amount,
                 'units', units_kwh, 'payment_status', payment_status, 'vend_status', vend_status,
                 'failure_reason', failure_reason) order by day desc, reference), '[]')
               from (select * from in_period order by day desc, reference limit 5000) r)
    )
  );
end $$;
revoke execute on function public.report_vending(date, date, uuid) from public, anon;
grant execute on function public.report_vending(date, date, uuid) to authenticated;

-- The administrator electricity dashboard ---------------------------------------------------------------
create function public.electricity_overview() returns jsonb
language plpgsql stable set search_path = public as $$
declare
  biz uuid := current_business_id();
  v_today date := business_today();
  v_from date := (date_trunc('month', v_today::timestamp) - interval '11 months')::date;
  s jsonb := electricity_alert_settings();
begin
  if auth.uid() is null or not is_manager_up() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return (
    with meters as (select * from electricity_meters where business_id = biz and retired_on is null),
    paid as (
      select v.*, sa_date(coalesce(v.paid_at, v.created_at)) as day from vend_purchases v
      where v.business_id = biz and v.payment_status = 'paid'
    )
    select jsonb_build_object(
      'meters', (select count(*) from meters),
      'prepaid_active', (select count(*) from meters where payment_mode = 'prepaid' and status = 'active'),
      'credit_active', (select count(*) from meters where payment_mode = 'credit' and status = 'active'),
      'mode_not_set', (select count(*) from meters where payment_mode is null),
      'sales_month', (select coalesce(sum(amount), 0) from paid where day >= date_trunc('month', v_today::timestamp)::date),
      'units_month', (select coalesce(round(sum(units_kwh), 3), 0) from paid
                      where vend_status = 'issued' and day >= date_trunc('month', v_today::timestamp)::date),
      'sales_12_months', (select coalesce(sum(amount), 0) from paid where day >= v_from),
      'units_12_months', (select coalesce(round(sum(units_kwh), 3), 0) from paid
                          where vend_status = 'issued' and day >= v_from),
      'low_balance', (select count(*) from meter_usage_estimates e
                      where e.business_id = biz and e.payment_mode = 'prepaid'
                        and e.est_days_remaining <= (s ->> 'warning_days')::numeric),
      'balances_known', (select count(*) from meter_usage_estimates e
                         where e.business_id = biz and e.payment_mode = 'prepaid' and e.balance_kwh is not null),
      'failed_vends', (select count(*) from paid where vend_status = 'failed'),
      'pending_vends', (select count(*) from paid where vend_status in ('requested', 'unknown')),
      'pending_maintenance', (select count(*) from meter_maintenance
                              where business_id = biz and status in ('scheduled', 'pending', 'in_progress')),
      'expiring_keys', (select count(*) from supply_groups where business_id = biz and status = 'active'
                        and key_expires_on <= v_today + (s ->> 'expiry_days')::int),
      'tariffs_active', (select count(*) from tariff_compliance where business_id = biz and status = 'active'),
      'tariff_issues', (select count(*) from tariff_compliance where business_id = biz and status = 'active'
                        and (is_expired or expires_within_30_days or missing_approval or exceeds_approved
                             or approved_rates_missing)),
      'communication', (select jsonb_build_object(
                          'online', count(*) filter (where communication_status = 'online'),
                          'offline', count(*) filter (where communication_status = 'offline'),
                          'unknown', count(*) filter (where communication_status = 'unknown'),
                          'not_applicable', count(*) filter (where communication_status = 'not_applicable'))
                        from meters),
      'alerts_open', (select count(*) from electricity_alerts where business_id = biz and status <> 'resolved'),
      'months', (
        select jsonb_agg(jsonb_build_object(
          'month', mo.month,
          'sales', (select coalesce(sum(amount), 0) from paid where day between mo.first_day and mo.last_day),
          'units', (select coalesce(round(sum(units_kwh), 3), 0) from paid
                    where vend_status = 'issued' and day between mo.first_day and mo.last_day),
          'kwh', (select coalesce(round(sum(kwh), 3), 0) from report_consumption(mo.first_day, mo.last_day)),
          'failed', (select count(*) from vend_purchases v where v.business_id = biz and v.vend_status = 'failed'
                     and sa_date(coalesce(v.paid_at, v.created_at)) between mo.first_day and mo.last_day)
        ) order by mo.month)
        from report_months(v_from, v_today) mo
      ),
      'by_property', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'sales', sales, 'units', units)
                        order by sales desc, name), '[]')
                      from (select coalesce(pr.name, pr.address) as name, sum(p.amount) as sales,
                              round(sum(p.units_kwh) filter (where p.vend_status = 'issued'), 3) as units
                            from paid p join electricity_meters m on m.id = p.meter_id
                            join properties pr on pr.id = m.property_id
                            where p.day >= v_from
                            group by coalesce(pr.name, pr.address)
                            order by sum(p.amount) desc limit 10) x),
      'alerts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'severity', a.severity,
                   'status', a.status, 'title', a.title, 'detail', a.detail, 'meter_id', a.meter_id,
                   'property_name', coalesce(pr.name, pr.address), 'customer_name', c.name,
                   'task_id', a.task_id, 'task_status', t.status,
                   'task_reference', case when t.id is not null then 'TSK-' || lpad(t.number::text, 5, '0') end,
                   'first_seen_at', a.first_seen_at, 'last_seen_at', a.last_seen_at)
                   order by case a.severity when 'critical' then 0 when 'urgent' then 1 else 2 end,
                            a.first_seen_at desc), '[]')
                 from (select * from electricity_alerts where business_id = biz and status <> 'resolved'
                       order by first_seen_at desc limit 100) a
                 left join properties pr on pr.id = a.property_id
                 left join customers c on c.id = a.customer_id
                 left join staff_tasks t on t.id = a.task_id),
      'settings', s
    )
  );
end $$;
revoke execute on function public.electricity_overview() from public, anon;
grant execute on function public.electricity_overview() to authenticated;

-- The tenant's electricity dashboard ---------------------------------------------------------------------
-- Runs as the tenant: they only ever see what row level security already lets them see.
create function public.tenant_electricity_overview() returns jsonb
language plpgsql stable set search_path = public as $$
declare
  v_customer uuid := current_customer_id();
  s jsonb := electricity_alert_settings();
begin
  if auth.uid() is null or v_customer is null then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'settings', jsonb_build_object('warning_days', s -> 'warning_days', 'urgent_days', s -> 'urgent_days',
                                   'critical_days', s -> 'critical_days'),
    'meters', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'meter_id', e.meter_id, 'serial_number', e.serial_number, 'sts_meter_number', e.sts_meter_number,
        'payment_mode', e.payment_mode, 'status', e.status, 'communication_status', e.communication_status,
        'property_name', pr.name, 'property_address', pr.address, 'property_city', pr.city,
        'is_current', e.meter_id in (select tenant_current_meter_ids()),
        'latest_reading_date', e.latest_reading_date, 'latest_reading_kwh', e.latest_reading_kwh,
        'latest_reading_is_estimate', e.latest_reading_is_estimate,
        'latest_reading_method', e.latest_reading_method,
        'balance_kwh', e.balance_kwh, 'balance_recorded_at', e.balance_recorded_at,
        'balance_source', e.balance_source, 'balance_verified', e.balance_verified,
        'avg_daily_kwh', e.avg_daily_kwh, 'avg_method', e.avg_method,
        'est_remaining_kwh', e.est_remaining_kwh, 'est_days_remaining', e.est_days_remaining,
        'last_purchase_at', e.last_purchase_at, 'last_purchase_kwh', e.last_purchase_kwh
      ) order by e.meter_id in (select tenant_current_meter_ids()) desc, pr.name, e.serial_number), '[]')
      from meter_usage_estimates e join properties pr on pr.id = e.property_id
    ),
    'purchases', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'reference', reference, 'created_at', created_at,
               'amount', amount, 'units', units_kwh, 'payment_status', payment_status, 'vend_status', vend_status)
               order by created_at desc), '[]')
      from (select * from vend_purchases where customer_id = v_customer order by created_at desc limit 10) p
    ),
    'alerts', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'severity', severity,
               'title', title, 'detail', detail, 'first_seen_at', first_seen_at) order by first_seen_at desc), '[]')
      from electricity_alerts where tenant_visible and customer_id = v_customer and status <> 'resolved'
    ),
    'tickets', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'reference', reference, 'subject', subject,
               'status', status, 'created_at', created_at) order by created_at desc), '[]')
      from (select * from support_tickets where customer_id = v_customer
              and status not in ('resolved', 'closed')
            order by created_at desc limit 5) t
    )
  );
end $$;
revoke execute on function public.tenant_electricity_overview() from public, anon;
grant execute on function public.tenant_electricity_overview() to authenticated;
