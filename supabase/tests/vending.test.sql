-- Vending RLS tests (prepaid purchases, tokens, events, webhooks). Run AFTER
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

-- Prepaid purchases (20261203000022) -----------------------------------------------------------
select pg_temp.as_owner();
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

-- The server (service role) records purchases; here the owner stands in for it.
insert into public.vend_purchases (id, business_id, reference, meter_id, customer_id, idempotency_key, amount)
values
  ('9a000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'VND-000001',
   'e1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'key-cleo-0000000001', 150),
  ('9a000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'VND-000002',
   'e1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000002', 'key-thabo-000000001', 200);
insert into public.vend_purchase_events (purchase_id, business_id, event) values
  ('9a000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'created'),
  ('9a000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'created');

select pg_temp.expect_error_like(
  $$insert into public.vend_purchases (business_id, reference, meter_id, customer_id, idempotency_key, amount) values ('11111111-0000-0000-0000-000000000001', 'VND-000003', 'e1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'key-cleo-0000000001', 150)$$,
  'duplicate key', 'the same idempotency key never makes a second purchase');
select pg_temp.expect_error_like(
  $$update public.vend_purchases set vend_status = 'requested' where id = '9a000000-0000-0000-0000-000000000001'$$,
  'vend_needs_payment', 'electricity is never vended before payment is confirmed');
update public.vend_purchases set payment_status = 'paid', paid_at = now()
  where id = '9a000000-0000-0000-0000-000000000001';
select pg_temp.expect_error_like(
  $$update public.vend_purchases set vend_status = 'issued' where id = '9a000000-0000-0000-0000-000000000001'$$,
  'issued_has_time', 'an issued token records when it was issued');
update public.vend_purchases set vend_status = 'issued', issued_at = now(), units_kwh = 52.4
  where id = '9a000000-0000-0000-0000-000000000001';
insert into public.vend_tokens (purchase_id, business_id, token_ciphertext, token_last_four)
  values ('9a000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'v1.cipher', '4321');
select pg_temp.expect_error_like(
  $$update public.vend_purchases set payment_status = 'refunded' where id = '9a000000-0000-0000-0000-000000000001'$$,
  'issued_not_refunded', 'a purchase whose token was issued is not marked refunded');
select pg_temp.expect_error_like(
  $$insert into public.vend_purchases (business_id, reference, meter_id, customer_id, idempotency_key, amount) values ('11111111-0000-0000-0000-000000000001', 'VND-000004', 'e1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'key-cleo-0000000002', 0)$$,
  'vend_purchases_amount_check', 'a purchase must be for more than R0');
insert into public.vending_webhook_events (provider, event_id) values ('payfast', 'evt-1');
select pg_temp.expect_error_like(
  $$insert into public.vending_webhook_events (provider, event_id) values ('payfast', 'evt-1')$$,
  'duplicate key', 'a webhook delivered twice is recorded once');

select pg_temp.as_user('a4000000-0000-0000-0000-000000000001');  -- client 1 (Cleo)
select pg_temp.expect(
  (select array_agg(reference) from public.vend_purchases) = array['VND-000001'],
  'a tenant sees only their own purchases');
select pg_temp.expect((select count(*) from public.vend_purchase_events) = 1,
  'a tenant sees only their own purchase history');
select pg_temp.expect_error(
  $$select token_ciphertext from public.vend_tokens$$, 'tenants can never read stored tokens');
select pg_temp.expect_error(
  $$insert into public.vend_purchases (business_id, reference, meter_id, customer_id, idempotency_key, amount) values ('11111111-0000-0000-0000-000000000001', 'VND-000009', 'e1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'key-cleo-0000000009', 50)$$,
  'tenants cannot create purchases directly (only the server can)');
select pg_temp.expect_error(
  $$update public.vend_purchases set vend_status = 'issued' where id = '9a000000-0000-0000-0000-000000000002'$$,
  'tenants cannot change a purchase');

select pg_temp.as_user('a3000000-0000-0000-0000-000000000001');  -- staff
select pg_temp.expect((select count(*) from public.vend_purchases) = 0,
  'staff do not see tenants'' purchases');
select pg_temp.expect_error($$select * from public.vend_tokens$$, 'staff cannot read stored tokens');

select pg_temp.as_user('a2000000-0000-0000-0000-000000000001');  -- manager
select pg_temp.expect((select count(*) from public.vend_purchases) = 2,
  'managers monitor every purchase in their business');
select pg_temp.expect_error($$select * from public.vend_tokens$$, 'even managers cannot read stored tokens');
select pg_temp.expect_error($$select * from public.vending_webhook_events$$,
  'webhook records are for the server only');

select pg_temp.as_user('b1000000-0000-0000-0000-000000000001');  -- admin of business 2
select pg_temp.expect((select count(*) from public.vend_purchases) = 0,
  'another business never sees these purchases');
select pg_temp.as_owner();

rollback;
