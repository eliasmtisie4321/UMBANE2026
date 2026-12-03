-- Tenant self sign-up tests. Run AFTER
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

-- Setup (as the database owner, standing in for the server) -------------------------------------
select pg_temp.as_owner();
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

create function pg_temp.new_auth_user(uid uuid, addr text) returns void language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
    email_change, email_change_token_new)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', addr, 'x', null,
    '{}', '{"full_name": "Someone Else", "role": "administrator"}', now(), now(), '', '', '', '')
$$;

-- Sign-ups are closed until a business accepts them.
select pg_temp.new_auth_user('5e000000-0000-0000-0000-000000000001', 'thabo@example.test');
select pg_temp.expect_error_like(
  $$select public.record_tenant_signup('5e000000-0000-0000-0000-000000000001', 'Thabo Mokoena', '+27820000002')$$,
  'tenant_signup_unavailable', 'sign-ups are closed while no business accepts them');
update public.businesses set allow_tenant_signup = true where id = '11111111-0000-0000-0000-000000000001';
select pg_temp.expect_error(
  $$update public.businesses set allow_tenant_signup = true where id = '11111111-0000-0000-0000-000000000002'$$,
  'only one business can accept sign-ups');

-- Only the server records a sign-up.
select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');
select pg_temp.expect_error(
  $$select public.record_tenant_signup('5e000000-0000-0000-0000-000000000001', 'Thabo Mokoena', null)$$,
  'a signed-in person cannot record a sign-up');
select pg_temp.as_owner();
select pg_temp.expect(
  (select (r ->> 'business_id')::uuid = '11111111-0000-0000-0000-000000000001'
   from public.record_tenant_signup('5e000000-0000-0000-0000-000000000001', ' Thabo Mokoena ', '+27820000002') r),
  'the server records a sign-up for the business that accepts them');
select pg_temp.expect(
  not exists (select 1 from public.profiles where id = '5e000000-0000-0000-0000-000000000001'),
  'no profile before the email is confirmed');

-- Addresses already in Umbane cannot sign up.
select pg_temp.new_auth_user('5e000000-0000-0000-0000-000000000002', 'staff1@umbane.test');
select pg_temp.expect_error_like(
  $$select public.record_tenant_signup('5e000000-0000-0000-0000-000000000002', 'Sam', null)$$,
  'tenant_signup_exists', 'an address that already has an Umbane account cannot sign up');
insert into public.staff_invitations (business_id, email, full_name, role)
  values ('11111111-0000-0000-0000-000000000001', 'new.tech@example.test', 'New Tech', 'staff');
select pg_temp.new_auth_user('5e000000-0000-0000-0000-000000000003', 'new.tech@example.test');
select pg_temp.expect_error_like(
  $$select public.record_tenant_signup('5e000000-0000-0000-0000-000000000003', 'New Tech', null)$$,
  'tenant_signup_exists', 'nor can an address with a staff invitation waiting');
select pg_temp.expect_error(
  $$select public.record_tenant_signup('5e000000-0000-0000-0000-000000000001', 'Thabo Mokoena', null)$$,
  'a sign-up is recorded once');

-- Confirming the email creates an unlinked client profile and tells the managers.
update auth.users set email_confirmed_at = now() where id = '5e000000-0000-0000-0000-000000000001';
select pg_temp.expect(
  (select role = 'client' and business_id = '11111111-0000-0000-0000-000000000001' and is_active
     and full_name = 'Thabo Mokoena' and email = 'thabo@example.test' and phone = '+27820000002'
   from public.profiles where id = '5e000000-0000-0000-0000-000000000001'),
  'confirming creates a client profile from the recorded sign-up, not from Auth metadata');
select pg_temp.expect(
  (select status = 'confirmed' from public.tenant_signups where auth_user_id = '5e000000-0000-0000-0000-000000000001'),
  'the sign-up is marked confirmed');
select pg_temp.expect(
  (select count(*) = 2 from public.notifications where title = 'New tenant account: Thabo Mokoena'
     and user_id in ('a1000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001')),
  'the administrator and manager are told');
select pg_temp.expect(
  not exists (select 1 from public.customers where profile_id = '5e000000-0000-0000-0000-000000000001'),
  'the account is not linked to any customer by itself');

-- An invited employee who confirms gets their staff profile, not a tenant one.
update auth.users set email_confirmed_at = now() where id = '5e000000-0000-0000-0000-000000000003';
select pg_temp.expect(
  (select role = 'staff' from public.profiles where id = '5e000000-0000-0000-0000-000000000003'),
  'a staff invitation still wins over anything else');

-- Until linked, the new tenant sees nothing of the business.
select pg_temp.as_user('5e000000-0000-0000-0000-000000000001');
select pg_temp.expect(
  (select count(*) = 0 from public.customers) and (select count(*) = 0 from public.properties)
  and (select count(*) = 0 from public.electricity_meters) and (select count(*) = 0 from public.invoices)
  and (select count(*) = 0 from public.support_tickets) and (select count(*) = 0 from public.tenant_signups),
  'an unlinked tenant sees no customers, properties, meters, invoices, tickets or sign-ups');
select pg_temp.expect_error(
  $$insert into public.support_tickets (business_id, customer_id, subject, description) values ('11111111-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 'x', 'y')$$,
  'and cannot open a ticket for a customer');

-- Administrators see sign-ups and link the account; then the tenant sees their own property.
select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) = 0 from public.tenant_signups), 'managers do not see the sign-up list');
select pg_temp.as_user('b1000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) = 0 from public.tenant_signups), 'nor does another business');
select pg_temp.as_user('a1000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) = 1 from public.tenant_signups), 'administrators see sign-ups');
select public.link_customer_portal_account('c1000000-0000-0000-0000-000000000002');
select pg_temp.as_user('5e000000-0000-0000-0000-000000000001');
select pg_temp.expect(
  (select count(*) = 1 and bool_and(name = 'Karoo Office') from public.properties),
  'once an administrator links the account, the tenant sees their own property');

-- Unconfirmed sign-ups expire after a week.
select pg_temp.as_owner();
select pg_temp.new_auth_user('5e000000-0000-0000-0000-000000000004', 'late@example.test');
select public.record_tenant_signup('5e000000-0000-0000-0000-000000000004', 'Late Person', null);
update public.tenant_signups set created_at = now() - interval '8 days'
  where auth_user_id = '5e000000-0000-0000-0000-000000000004';
select pg_temp.expect((select public.purge_tenant_signups() = 1), 'an old unconfirmed sign-up is removed');
select pg_temp.expect(
  not exists (select 1 from auth.users where id = '5e000000-0000-0000-0000-000000000004')
  and exists (select 1 from auth.users where id = '5e000000-0000-0000-0000-000000000001'),
  'with its login, and confirmed accounts are kept');

rollback;
