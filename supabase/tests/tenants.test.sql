-- Tenant list tests (list_tenants). Run AFTER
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

-- Setup (as the database owner) ---------------------------------------------------------------------
select pg_temp.as_owner();
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

-- Cleo (client 1) has a portal login. Thabo moves into meter 2 at Karoo Office and is invited.
-- Zara is an ordinary customer and is not a tenant.
insert into public.meter_occupancies (business_id, meter_id, property_id, customer_id, starts_on)
  values ('11111111-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002',
    'd1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000002',
    public.business_today() - 30);
insert into public.tenant_invitations (business_id, customer_id, email, full_name)
  values ('11111111-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002',
    'thabo@example.test', 'Thabo Mokoena');
insert into public.customers (business_id, name, email)
  values ('11111111-0000-0000-0000-000000000001', 'Zara Buyer', 'zara@example.test');

select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');  -- manager
select pg_temp.expect(
  (select (t ->> 'total')::int = 2 and (t ->> 'with_portal')::int = 1 and (t ->> 'without_home')::int = 1
     and jsonb_array_length(t -> 'rows') = 2
   from public.list_tenants() t),
  'tenants are customers with a home, a portal login or an invitation; other customers are not listed');
select pg_temp.expect(
  (select r ->> 'portal' = 'invited' and r ->> 'property_name' = 'Karoo Office'
     and r ->> 'serial_number' is not null and (r ->> 'starts_on')::date = public.business_today() - 30
   from public.list_tenants() t, jsonb_array_elements(t -> 'rows') r where r ->> 'name' = 'Thabo Mokoena'),
  'each tenant shows their current home, meter, move-in date and invitation');
select pg_temp.expect(
  (select r ->> 'portal' = 'linked' and r ->> 'property_name' is null
   from public.list_tenants() t, jsonb_array_elements(t -> 'rows') r where r ->> 'name' = 'Cleo Client'),
  'a tenant with a portal login shows as linked');
select pg_temp.expect(
  (select jsonb_array_length(t -> 'rows') = 1 and t #>> '{rows,0,name}' = 'Thabo Mokoena'
   from public.list_tenants('karoo') t),
  'the search finds tenants by property, meter, name, email or phone');

-- Moving out: no current home, one past home.
select pg_temp.as_owner();
update public.meter_occupancies set status = 'ended', ends_on = public.business_today() - 1
  where customer_id = 'c1000000-0000-0000-0000-000000000002';
select pg_temp.as_user('a1000000-0000-0000-0000-000000000001');  -- administrator
select pg_temp.expect(
  (select r ->> 'property_name' is null and (r ->> 'past_homes')::int = 1
   from public.list_tenants() t, jsonb_array_elements(t -> 'rows') r where r ->> 'name' = 'Thabo Mokoena'),
  'after moving out the tenant stays on the list, with no current home');

select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($$select public.list_tenants()$$, 'staff cannot list tenants');
select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($$select public.list_tenants()$$, 'nor can tenants');
select pg_temp.as_user('b1000000-0000-0000-0000-000000000001');
select pg_temp.expect(
  (select (t ->> 'total')::int = 0 from public.list_tenants() t), 'another business sees none of them');

rollback;
