-- Electricity RLS tests (supply groups, tariffs, meter STS details, occupancy). Run AFTER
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

-- Supply groups, tariffs, meter STS details and occupancy (20261203000021) -------------------
set constraints all immediate;
select pg_temp.as_owner();
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');  -- manager, business 1
insert into public.supply_groups (id, sgc, utility_name, ownership)
  values ('5a000000-0000-0000-0000-000000000001', '600123', 'City Power', 'own');
select pg_temp.expect_error_like(
  $$insert into public.supply_groups (sgc, utility_name, ownership) values ('12345', 'Short', 'own')$$,
  'supply_groups_sgc_check', 'an SGC must be six digits');
select pg_temp.expect_error_like(
  $$insert into public.supply_groups (sgc, utility_name, ownership) values ('600123', 'Again', 'own')$$,
  'duplicate key', 'an SGC is registered once per business');
select pg_temp.expect_error_like(
  $$update public.supply_groups set status = 'active' where id = '5a000000-0000-0000-0000-000000000001'$$,
  'supply_group_activation_needs_authorisation', 'a supply group cannot be activated without authorisation documents');
update public.supply_groups
  set authorisation_reference = 'NRS-2026-001', authorisation_document_path = 'b1/sgc/600123.pdf',
      status = 'active', is_default = true
  where id = '5a000000-0000-0000-0000-000000000001';
select pg_temp.expect((select status from public.supply_groups where sgc = '600123') = 'active',
  'a documented supply group can be activated');
insert into public.supply_groups (id, sgc, utility_name, ownership)
  values ('5a000000-0000-0000-0000-000000000002', '600999', 'Council', 'council');

-- Tariffs: an active inclining-block tariff needs complete, rising blocks.
insert into public.tariffs (id, name, provider, supply_group_id, structure, vat_treatment, effective_from,
  fixed_charge_monthly, approved_fixed_charge_monthly)
  values ('7a000000-0000-0000-0000-000000000001', 'Residential IBT', 'City Power',
    '5a000000-0000-0000-0000-000000000001', 'inclining_block', 'inclusive', '2026-07-01', 0, 0);
select pg_temp.expect_error_like(
  $$update public.tariffs set status = 'active' where id = '7a000000-0000-0000-0000-000000000001'$$,
  'tariff_blocks_incomplete', 'an inclining-block tariff cannot be activated without blocks');
insert into public.tariff_blocks (tariff_id, block_order, units_up_to, rate, approved_rate) values
  ('7a000000-0000-0000-0000-000000000001', 1, 350, 2.10, 2.20),
  ('7a000000-0000-0000-0000-000000000001', 2, null, 3.40, 3.30);
update public.tariffs set status = 'active' where id = '7a000000-0000-0000-0000-000000000001';
select pg_temp.expect(
  (select exceeds_approved from public.tariff_compliance where tariff_id = '7a000000-0000-0000-0000-000000000001'),
  'a block charged above its approved rate is flagged');
select pg_temp.expect(
  (select missing_approval from public.tariff_compliance where tariff_id = '7a000000-0000-0000-0000-000000000001'),
  'a tariff without approval documents is flagged');
select pg_temp.expect_error_like(
  $$insert into public.tariffs (name, provider, structure, effective_from) values ('No VAT', 'X', 'flat', '2026-07-01')$$,
  'vat_treatment', 'a tariff is never saved with an assumed VAT treatment');
select pg_temp.expect_error_like(
  $$insert into public.tariff_blocks (tariff_id, block_order, units_up_to, rate) values ('7a000000-0000-0000-0000-000000000001', 3, 600, 4)$$,
  'tariff_block_after_open_block', 'nothing may follow the open-ended last block');

-- Meters: STS details, supply group and tariff.
update public.electricity_meters
  set payment_mode = 'prepaid', sts_meter_number = '04123456789',
      supply_group_id = '5a000000-0000-0000-0000-000000000001',
      tariff_id = '7a000000-0000-0000-0000-000000000001', key_revision = 1, tariff_index = '01'
  where id = 'e1000000-0000-0000-0000-000000000002';
select pg_temp.expect(
  (select sts_meter_number from public.electricity_meters where id = 'e1000000-0000-0000-0000-000000000002') = '04123456789',
  'a manager sets a meter''s STS details, supply group and tariff');
select pg_temp.expect_error_like(
  $$update public.electricity_meters set supply_group_id = '5a000000-0000-0000-0000-000000000002' where id = 'e1000000-0000-0000-0000-000000000001'$$,
  'supply_group_not_active', 'a meter cannot join a supply group that is not active');
select pg_temp.expect_error_like(
  $$update public.electricity_meters set tariff_id = '7a000000-0000-0000-0000-000000000001' where id = 'e1000000-0000-0000-0000-000000000001'$$,
  'tariff_not_for_supply_group', 'a meter''s tariff must belong to its supply group');
select pg_temp.expect_error_like(
  $$update public.electricity_meters set sts_meter_number = '123' where id = 'e1000000-0000-0000-0000-000000000001'$$,
  'sts_meter_number', 'an STS meter number is 11 or 13 digits');

select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');  -- staff
select pg_temp.expect((select count(*) from public.supply_groups) = 2, 'staff can read supply groups');
select pg_temp.expect_error_like(
  $$insert into public.supply_groups (sgc, utility_name, ownership) values ('700001', 'Staff SGC', 'own')$$,
  'row-level security', 'staff cannot register supply groups');
-- Row security makes a staff update match no rows rather than fail.
update public.tariff_blocks set rate = 1 where tariff_id = '7a000000-0000-0000-0000-000000000001';
select pg_temp.expect(
  (select rate from public.tariff_blocks where tariff_id = '7a000000-0000-0000-0000-000000000001' and block_order = 1) = 2.10,
  'tariff rates are unchanged after a staff attempt');
select pg_temp.expect_error_like(
  $$update public.electricity_meters set tariff_id = null where id = 'e1000000-0000-0000-0000-000000000002'$$,
  'only managers', 'staff cannot change a meter''s tariff');
update public.electricity_meters set location = 'Plant room' where id = 'e1000000-0000-0000-0000-000000000002';
select pg_temp.expect(
  (select location from public.electricity_meters where id = 'e1000000-0000-0000-0000-000000000002') = 'Plant room',
  'staff can still update a meter''s everyday details');

select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');  -- client 1
select pg_temp.expect((select count(*) from public.supply_groups) = 0, 'tenants cannot see supply groups');
select pg_temp.expect((select count(*) from public.tariffs) = 0, 'tenants cannot see tariffs');

-- Occupancy: a tenant (Tina) moves into Karoo Office's meter on 15 October.
select pg_temp.as_owner();
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);
insert into auth.users (id, aud, role, email, email_confirmed_at, created_at, updated_at)
  values ('f6000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'tina@example.test', now(), now(), now())
  on conflict (id) do nothing;
insert into public.profiles (id, business_id, role, full_name, email)
  values ('f6000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'client', 'Tina Tenant', 'tina@example.test')
  on conflict (id) do update set role = 'client', business_id = excluded.business_id, is_active = true;
insert into public.customers (id, business_id, profile_id, name, email)
  values ('c1000000-0000-0000-0000-000000000009', '11111111-0000-0000-0000-000000000001',
    'f6000000-0000-0000-0000-000000000001', 'Tina Tenant', 'tina@example.test');
insert into public.meter_readings (business_id, meter_id, reading_date, reading_value) values
  ('11111111-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002', '2026-11-01', 702.000);

select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');  -- manager
insert into public.meter_occupancies (meter_id, property_id, customer_id, starts_on)
  values ('e1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002',
    'c1000000-0000-0000-0000-000000000009', '2026-10-15');
select pg_temp.expect_error_like(
  $$insert into public.meter_occupancies (meter_id, property_id, customer_id, starts_on) values ('e1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000002', '2026-12-01')$$,
  'occupancy_overlaps', 'two tenants cannot occupy one meter at the same time');
select pg_temp.expect_error_like(
  $$insert into public.meter_occupancies (meter_id, property_id, customer_id, starts_on) values ('e1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', '2025-01-01')$$,
  'occupancy_property_mismatch', 'an occupancy must be at the meter''s own property');
select pg_temp.expect_error_like(
  $$update public.meter_occupancies set status = 'ended' where customer_id = 'c1000000-0000-0000-0000-000000000009'$$,
  'occupancy_ended_has_date', 'an ended occupancy needs its end date');

select pg_temp.as_user('f6000000-0000-0000-0000-000000000001');  -- Tina, the tenant
select pg_temp.expect((select count(*) from public.meter_occupancies) = 1, 'a tenant sees their own occupancy');
select pg_temp.expect(
  (select array_agg(id) from public.electricity_meters) = array['e1000000-0000-0000-0000-000000000002'::uuid],
  'a tenant sees only the meter they occupy');
select pg_temp.expect(
  (select array_agg(id) from public.properties) = array['d1000000-0000-0000-0000-000000000002'::uuid],
  'a tenant sees only the property they occupy');
select pg_temp.expect(
  (select array_agg(reading_date) from public.meter_readings) = array['2026-11-01'::date],
  'a tenant sees readings from their own occupancy, never the previous occupant''s');
select pg_temp.expect_error_like(
  $$insert into public.meter_occupancies (meter_id, property_id, customer_id, starts_on) values ('e1000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000009', '2027-01-01')$$,
  'row-level security', 'a tenant cannot give themselves another meter');

-- When Tina moves out, her history stays hers and the next tenant starts afresh.
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');
update public.meter_occupancies set ends_on = '2026-11-10', status = 'ended'
  where customer_id = 'c1000000-0000-0000-0000-000000000009';
insert into public.meter_occupancies (meter_id, property_id, customer_id, starts_on)
  values ('e1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002',
    'c1000000-0000-0000-0000-000000000002', '2026-11-11');
select pg_temp.expect((select count(*) from public.meter_occupancies where meter_id = 'e1000000-0000-0000-0000-000000000002') = 2,
  'occupancy history is kept when a tenant moves out');
select pg_temp.as_user('f6000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) from public.meter_readings) = 1,
  'a former tenant still sees the readings from their own stay');
select pg_temp.expect((select count(*) from public.audit_logs) = 0, 'tenants cannot read the audit log');
select pg_temp.as_owner();
select pg_temp.expect(
  (select count(*) from pg_temp.audit_rows() where table_name in ('supply_groups', 'tariffs', 'meter_occupancies')) >= 5,
  'supply group, tariff and occupancy changes are audited');
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');
create temp table saved_tariff as select public.save_tariff(null,
  '{"name":"Business IBT","provider":"City Power","structure":"inclining_block","vat_treatment":"exclusive","effective_from":"2026-07-01","status":"active"}',
  '[{"units_up_to":500,"rate":2.5},{"units_up_to":null,"rate":3}]') as id;
select pg_temp.expect(
  (select count(*) from public.tariff_blocks b join saved_tariff s on b.tariff_id = s.id) = 2
  and (select status from public.tariffs t join saved_tariff s on t.id = s.id) = 'active',
  'a manager saves an active tariff and its blocks in one step');
select pg_temp.expect_error_like(
  $$select public.save_tariff(null, '{"name":"Broken","provider":"Eskom","structure":"inclining_block","vat_treatment":"exclusive","effective_from":"2026-07-01","status":"active"}', '[{"units_up_to":500,"rate":2.5}]')$$,
  'tariff_blocks_incomplete', 'save_tariff refuses an active tariff without an open-ended block');
select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');
select pg_temp.expect_error_like(
  $$select public.save_tariff(null, '{"name":"Staff","provider":"Eskom","structure":"flat","energy_rate":1,"vat_treatment":"exclusive","effective_from":"2026-07-01"}', '[]')$$,
  'row-level security', 'staff cannot save tariffs');
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');
select pg_temp.expect(public.electricity_document_access('11111111-0000-0000-0000-000000000001/supply-groups/a.pdf'),
  'managers may store SGC documents for their business');
select pg_temp.expect(not public.electricity_document_access('11111111-0000-0000-0000-000000000002/supply-groups/a.pdf'),
  'but not under another business');
select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');
select pg_temp.expect(not public.electricity_document_access('11111111-0000-0000-0000-000000000001/tariffs/a.pdf'),
  'staff cannot open tariff approval documents');
select pg_temp.as_owner();
set constraints all deferred;

rollback;
