-- Electricity monitoring tests (balances, estimates, alerts, dashboards, reports). Run AFTER
-- migrations, seed.sql and rls.test.sql on a DEVELOPMENT/PREVIEW database
-- (Supabase SQL editor, or `psql -f`). Everything runs in one transaction and is rolled back.
-- Any failed expectation raises an exception with a clear message; success prints notices.

begin;

-- Helpers: act as a user (authenticated role + JWT claims) or as the table owner ------------
create function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  execute 'set local role authenticated';
end $$;

create function pg_temp.as_owner() returns void language plpgsql as $$
begin
  execute 'reset role';
end $$;

create function pg_temp.expect(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FAILED: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;

-- Succeeds only if the statement raises an error (e.g. RLS violation or permission denied).
create function pg_temp.expect_error(stmt text, msg text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok: % (%)', msg, sqlerrm;
    return;
  end;
  raise exception 'FAILED: % (statement succeeded but should have been blocked)', msg;
end $$;

-- As above, and the error must match: a statement failing for the wrong reason is not a pass.
create function pg_temp.expect_error_like(stmt text, pattern text, msg text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlerrm !~ pattern then
      raise exception 'FAILED: % (expected an error like "%", got "%")', msg, pattern, sqlerrm;
    end if;
    raise notice 'ok: % (%)', msg, sqlerrm;
    return;
  end;
  raise exception 'FAILED: % (statement succeeded but should have been blocked)', msg;
end $$;

-- The audit log, read as the database owner (people other than administrators cannot read it).
create function pg_temp.audit_rows() returns setof public.audit_logs language sql security definer as $$ select * from public.audit_logs $$;

-- Setup (as the database owner, standing in for managers and the server) -----------------------
select pg_temp.as_owner();
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;

-- Meter 1 is prepaid and occupied by Cleo (client 1); meter 2 is a credit meter with readings.
update public.electricity_meters set payment_mode = 'prepaid', sts_meter_number = '01234567890'
  where id = 'e1000000-0000-0000-0000-000000000001';
update public.electricity_meters set payment_mode = 'credit'
  where id = 'e1000000-0000-0000-0000-000000000002';
insert into public.meter_occupancies (business_id, meter_id, property_id, customer_id, starts_on)
  values ('11111111-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001',
    'd1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001',
    public.business_today() - 60);

-- Purchases on meter 1: 100 kWh lasting 30 days, 40 lasting 10, 19 lasting 5, then 10 today.
insert into public.vend_purchases (business_id, reference, meter_id, customer_id, idempotency_key, amount,
  units_kwh, payment_status, paid_at, vend_status, issued_at) values
  ('11111111-0000-0000-0000-000000000001', 'VND-AL0001', 'e1000000-0000-0000-0000-000000000001',
   'c1000000-0000-0000-0000-000000000001', 'alerts-key-000000001', 300, 100, 'paid', now() - interval '45 days',
   'issued', now() - interval '45 days'),
  ('11111111-0000-0000-0000-000000000001', 'VND-AL0002', 'e1000000-0000-0000-0000-000000000001',
   'c1000000-0000-0000-0000-000000000001', 'alerts-key-000000002', 120, 40, 'paid', now() - interval '15 days',
   'issued', now() - interval '15 days'),
  ('11111111-0000-0000-0000-000000000001', 'VND-AL0003', 'e1000000-0000-0000-0000-000000000001',
   'c1000000-0000-0000-0000-000000000001', 'alerts-key-000000003', 57, 19, 'paid', now() - interval '5 days',
   'issued', now() - interval '5 days'),
  ('11111111-0000-0000-0000-000000000001', 'VND-AL0004', 'e1000000-0000-0000-0000-000000000001',
   'c1000000-0000-0000-0000-000000000001', 'alerts-key-000000004', 30, 10, 'paid', now(),
   'issued', now());
-- And one paid purchase the provider could not issue.
insert into public.vend_purchases (business_id, reference, meter_id, customer_id, idempotency_key, amount,
  payment_status, paid_at, vend_status, failure_reason) values
  ('11111111-0000-0000-0000-000000000001', 'VND-AL0005', 'e1000000-0000-0000-0000-000000000001',
   'c1000000-0000-0000-0000-000000000001', 'alerts-key-000000005', 50, 'paid', now() - interval '1 day',
   'failed', 'Meter blocked');

-- Meter 2: steady use of about 13 kWh a day, then about 40 a day for the last two weeks.
insert into public.meter_readings (business_id, meter_id, reading_date, reading_value) values
  ('11111111-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002', public.business_today() - 104, 100),
  ('11111111-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002', public.business_today() - 14, 1277),
  ('11111111-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002', public.business_today() - 1, 1797);

-- A supply group whose key expires in ten days.
insert into public.supply_groups (id, business_id, sgc, utility_name, ownership, status,
  authorisation_reference, authorisation_document_path, key_expires_on)
  values ('5a000000-0000-0000-0000-0000000000a1', '11111111-0000-0000-0000-000000000001', '600777',
    'City Power', 'own', 'active', 'AUTH-1', '11111111-0000-0000-0000-000000000001/supply-groups/a.pdf',
    public.business_today() + 10);

-- Balances: who can record what ----------------------------------------------------------------
select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');  -- client 1 (Cleo)
insert into public.meter_telemetry (meter_id, remaining_kwh, source, is_verified)
  values ('e1000000-0000-0000-0000-000000000001', 10, 'remote', true);
select pg_temp.expect(
  (select source = 'tenant' and not is_verified and recorded_by = 'a4000000-0000-0000-0000-000000000001'
   from public.meter_telemetry where meter_id = 'e1000000-0000-0000-0000-000000000001'),
  'a tenant''s balance is recorded as theirs and unverified, whatever they send');
select pg_temp.expect_error(
  $$insert into public.meter_telemetry (meter_id, remaining_kwh) values ('e1000000-0000-0000-0000-000000000002', 5)$$,
  'a tenant cannot submit a balance for a meter they do not occupy');
select pg_temp.expect_error(
  $$insert into public.meter_telemetry (meter_id, demand_kw) values ('e1000000-0000-0000-0000-000000000001', 5)$$,
  'tenants submit balances only, not demand');
select pg_temp.expect_error(
  $$update public.meter_telemetry set remaining_kwh = 999$$, 'nobody edits a recorded balance');

select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');  -- staff
insert into public.meter_telemetry (meter_id, demand_kw) values ('e1000000-0000-0000-0000-000000000002', 3.2);
select pg_temp.expect(
  (select source = 'employee' and is_verified from public.meter_telemetry where meter_id = 'e1000000-0000-0000-0000-000000000002'),
  'an employee''s reading at the meter is recorded as verified');
select pg_temp.expect((select count(*) = 2 from public.meter_telemetry), 'staff see the business''s balances');

select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) = 1 from public.meter_telemetry), 'a tenant sees only their own meter''s values');
select pg_temp.as_user('b1000000-0000-0000-0000-000000000001');  -- admin of business 2
select pg_temp.expect((select count(*) = 0 from public.meter_telemetry), 'another business sees none');

-- Estimates --------------------------------------------------------------------------------------
select pg_temp.as_owner();
select pg_temp.expect(
  (select avg_daily_kwh = 3.711 and avg_method = 'purchases' and balance_kwh = 10 and balance_source = 'tenant'
     and not balance_verified and est_days_remaining between 2.6 and 2.8
   from public.meter_usage_estimates where meter_id = 'e1000000-0000-0000-0000-000000000001'),
  'average daily use from purchases matches the worked example (3.71 kWh), and days left is about 2.7');
select pg_temp.expect(
  (select avg_method = 'readings' and avg_daily_kwh > 15
   from public.meter_usage_estimates where meter_id = 'e1000000-0000-0000-0000-000000000002'),
  'with two or more recent readings the average comes from the readings');

-- Settings ---------------------------------------------------------------------------------------
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');  -- manager
select pg_temp.expect_error_like(
  $$update public.electricity_alert_settings set warning_days = 3, urgent_days = 7$$,
  'alert_thresholds_in_order', 'the urgent threshold cannot be later than the warning one');
update public.electricity_alert_settings set unusual_percent = 250;
select pg_temp.expect(
  (select updated_by = 'a2000000-0000-0000-0000-000000000001' from public.electricity_alert_settings),
  'a manager changes the thresholds and is recorded as doing so');
update public.electricity_alert_settings set unusual_percent = 200;
select pg_temp.expect_error(
  $$update public.electricity_alert_settings set last_run_at = now()$$, 'but cannot fake a run');
select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) = 0 from public.electricity_alert_settings), 'staff do not see the alert settings');
select pg_temp.expect_error($$select public.run_my_electricity_alerts()$$, 'or run the check');

-- The daily run raises alerts --------------------------------------------------------------------
select pg_temp.as_owner();
select public.run_electricity_alerts('11111111-0000-0000-0000-000000000001');
select pg_temp.expect(
  (select severity = 'urgent' and tenant_visible and customer_id = 'c1000000-0000-0000-0000-000000000001'
     and status = 'open'
   from public.electricity_alerts where kind = 'low_balance'),
  'about 2.7 days left raises an urgent low-balance alert for the tenant');
select pg_temp.expect(
  (select count(*) = 1 and bool_and(severity = 'warning' and not tenant_visible and detail like '%ordinary explanation%')
   from public.electricity_alerts where kind = 'unusual_usage' and meter_id = 'e1000000-0000-0000-0000-000000000002'),
  'a jump in use is flagged for a person to check, in neutral words, and not shown to the tenant');
select pg_temp.expect(
  (select count(*) = 1 and bool_and(severity = 'urgent' and tenant_visible) from public.electricity_alerts where kind = 'vend_failed'),
  'a paid purchase without a token raises an urgent alert');
select pg_temp.expect(
  (select count(*) = 1 and bool_and(severity = 'warning') from public.electricity_alerts where kind = 'sgc_key_expiring'),
  'an SGC key expiring within 30 days raises a warning');
select pg_temp.expect(not exists (select 1 from public.electricity_alerts where kind = 'no_purchases'),
  'the "no purchases" alert is off until a manager sets a period');
select pg_temp.expect(
  (select count(*) = 2 from public.notifications where category = 'electricity' and title like 'Low electricity balance%'
     and user_id in ('a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001')),
  'the managers are notified');
select pg_temp.expect(
  (select count(*) = 1 and bool_and(link = '/electricity/usage') from public.notifications
   where user_id = 'a4000000-0000-0000-0000-000000000001' and title like 'Low electricity balance%'),
  'and so is the tenant, with a link to their usage page');
insert into ids select 'low', id from public.electricity_alerts where kind = 'low_balance';
insert into ids select 'unusual', id from public.electricity_alerts where kind = 'unusual_usage';

select public.run_electricity_alerts('11111111-0000-0000-0000-000000000001');
select pg_temp.expect(
  (select count(*) = 4 from public.electricity_alerts) and
  (select count(*) = 3 from public.notifications where title like 'Low electricity balance%'),
  'running again raises no duplicate alerts or notifications');

-- Worse news escalates the same alert and notifies again.
select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');  -- staff at the meter
insert into public.meter_telemetry (meter_id, remaining_kwh) values ('e1000000-0000-0000-0000-000000000001', 2);
select pg_temp.as_owner();
select public.run_electricity_alerts('11111111-0000-0000-0000-000000000001');
select pg_temp.expect(
  (select id = (select id from ids where name = 'low') and severity = 'critical' and status = 'open'
   from public.electricity_alerts where kind = 'low_balance' and status <> 'resolved'),
  'half a day left makes the same alert critical');
select pg_temp.expect(
  (select count(*) = 6 from public.notifications where title like 'Low electricity balance%'),
  'and everyone hears about it once more');

-- Who sees alerts ----------------------------------------------------------------------------------
select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');  -- Cleo
select pg_temp.expect(
  (select count(*) = 2 and bool_and(kind in ('low_balance', 'vend_failed')) from public.electricity_alerts),
  'a tenant sees only their own balance and purchase alerts');
select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) = 0 from public.electricity_alerts), 'staff do not see the alert list');
select pg_temp.expect_error(
  $$select public.acknowledge_electricity_alert((select id from ids where name = 'unusual'))$$,
  'staff cannot act on alerts');
select pg_temp.as_user('b1000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) = 0 from public.electricity_alerts), 'another business sees none');

-- Acting on alerts -----------------------------------------------------------------------------------
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');  -- manager
select pg_temp.expect((select count(*) = 4 from public.electricity_alerts), 'managers see every alert');
select public.acknowledge_electricity_alert((select id from ids where name = 'unusual'));
select pg_temp.expect(
  (select status = 'acknowledged' and acknowledged_by = 'a2000000-0000-0000-0000-000000000001'
   from public.electricity_alerts where id = (select id from ids where name = 'unusual')),
  'a manager acknowledges an alert');
select public.create_alert_task((select id from ids where name = 'unusual'),
  'a3000000-0000-0000-0000-000000000001', 'meter_inspection', public.business_today() + 2, 'Check for a fault first.');
select pg_temp.expect(
  (select t.meter_id = 'e1000000-0000-0000-0000-000000000002' and t.property_id = 'd1000000-0000-0000-0000-000000000002'
     and t.category = 'meter_inspection' and t.assigned_to = 'a3000000-0000-0000-0000-000000000001'
     and t.description like '%Check for a fault first.%'
   from public.staff_tasks t join public.electricity_alerts a on a.task_id = t.id
   where a.id = (select id from ids where name = 'unusual')),
  'a follow-up task is linked to the meter and property and assigned');
select pg_temp.expect_error_like(
  $$select public.create_alert_task((select id from ids where name = 'unusual'), 'a3000000-0000-0000-0000-000000000001', 'meter_inspection', null, null)$$,
  'alert_task_exists', 'an alert gets one open follow-up task');
select pg_temp.as_owner();
select pg_temp.expect(
  exists (select 1 from public.notifications where user_id = 'a3000000-0000-0000-0000-000000000001'
          and title = 'Task assigned to you'),
  'the employee is told about the task');
select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');
select pg_temp.expect_error_like(
  $$update public.staff_tasks set meter_id = 'e1000000-0000-0000-0000-000000000001' where meter_id = 'e1000000-0000-0000-0000-000000000002'$$,
  'task_manager_only', 'the employee cannot move the task to another meter');

select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');
select pg_temp.expect_error_like(
  $$select public.resolve_electricity_alert((select id from ids where name = 'unusual'), '  ')$$,
  'alert_note_required', 'resolving an alert needs a note');
select public.resolve_electricity_alert((select id from ids where name = 'unusual'), 'Geyser element replaced.');
select pg_temp.expect(
  (select status = 'resolved' and resolution_note = 'Geyser element replaced.'
   from public.electricity_alerts where id = (select id from ids where name = 'unusual')),
  'and a manager resolves it with that note');

-- A balance topped up clears the low-balance alert by itself (here with a manager's "Run check now").
select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');
insert into public.meter_telemetry (meter_id, remaining_kwh) values ('e1000000-0000-0000-0000-000000000001', 500);
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');
select public.run_my_electricity_alerts();
select pg_temp.expect(
  (select last_run_at is not null and (last_result ->> 'resolved')::int >= 1 from public.electricity_alert_settings),
  'a manager runs the check now, and the run is recorded');
select pg_temp.as_owner();
select pg_temp.expect(
  (select status = 'resolved' and resolution_note like 'Cleared automatically%'
   from public.electricity_alerts where id = (select id from ids where name = 'low')),
  'a low-balance alert clears itself once the balance is healthy');
select pg_temp.expect(
  not exists (select 1 from public.electricity_alerts where kind = 'unusual_usage' and status <> 'resolved'),
  'an alert a manager resolved is not raised again the next day while nothing got worse');

-- Dashboards and reports ------------------------------------------------------------------------------
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');  -- manager
select pg_temp.expect(
  (select (o ->> 'prepaid_active')::int = 1 and (o ->> 'credit_active')::int = 1 and (o ->> 'failed_vends')::int = 1
     and (o ->> 'expiring_keys')::int = 1 and (o ->> 'sales_12_months')::numeric = 557
     and (o ->> 'units_12_months')::numeric = 169 and jsonb_array_length(o -> 'months') = 12
   from public.electricity_overview() o),
  'the dashboard counts meters, sales, units, failed vends and expiring keys from real records');
select pg_temp.expect(
  (select (r ->> 'sales')::numeric = 557 and (r ->> 'purchases')::int = 5 and (r ->> 'issued')::int = 4
     and (r ->> 'failed')::int = 1 and (r ->> 'units')::numeric = 169 and (r ->> 'row_count')::int = 5
     and jsonb_array_length(r -> 'revenue_protection') = 1
   from public.report_vending(public.business_today() - 60, public.business_today()) r),
  'the vending report adds up sales, units, issued and failed tokens');

select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($$select public.electricity_overview()$$, 'staff cannot open the dashboard');
select pg_temp.expect_error($$select public.report_vending(current_date - 30, current_date)$$, 'or the vending report');

select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');  -- Cleo
select pg_temp.expect(
  (select jsonb_array_length(t -> 'meters') = 1
     and (t #>> '{meters,0,meter_id}') = 'e1000000-0000-0000-0000-000000000001'
     and (t #>> '{meters,0,balance_source}') = 'tenant'
     and (t #>> '{meters,0,avg_method}') = 'purchases'
     and jsonb_array_length(t -> 'purchases') = 5
     and jsonb_array_length(t -> 'alerts') = 1
   from public.tenant_electricity_overview() t),
  'the tenant dashboard shows their meter, its labelled balance and estimate, purchases and alerts');
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($$select public.tenant_electricity_overview()$$, 'the tenant dashboard is for tenants');

-- The columns the app reads must exist (a renamed column fails here, not in production).
select pg_temp.as_owner();
select e.meter_id, e.serial_number, e.sts_meter_number, e.payment_mode, e.status, e.communication_status,
  e.latest_reading_date, e.latest_reading_kwh, e.balance_kwh, e.balance_recorded_at, e.balance_source,
  e.balance_verified, e.avg_daily_kwh, e.avg_method, e.est_remaining_kwh, e.est_days_remaining,
  e.last_purchase_at from public.meter_usage_estimates e limit 0;
select t.id, t.meter_id, t.recorded_at, t.remaining_kwh, t.demand_kw, t.source, t.is_verified, t.notes
  from public.meter_telemetry t limit 0;
select pg_temp.expect(true, 'every column the app reads exists');

rollback;
