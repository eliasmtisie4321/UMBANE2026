-- Tenants can create their own portal account.
--
-- The tenant enters their name, email and (optionally) phone on /tenant/sign-up. The server
-- (POST /api/tenant/sign-up, service role) creates an unconfirmed Auth user, records the sign-up
-- here for the business that accepts sign-ups (businesses.allow_tenant_signup) and emails a
-- confirmation link. When the tenant confirms their email, they get a client profile in the
-- business and choose a password on the Welcome page, and the managers are told. The account is
-- not linked to any customer yet, so it sees nothing of the business: an administrator links it to
-- the right customer from the customer's record (link_customer_portal_account) once they know who
-- the person is.
--
-- Nothing is taken from user-editable Auth metadata: the business, name and phone come from this
-- table, which only the server writes. Run after 20261203000023.

create table public.tenant_signups (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  auth_user_id uuid not null unique references auth.users (id) on delete cascade,
  email text not null check (
    email = lower(trim(email))
    and char_length(email) <= 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  full_name text not null check (char_length(trim(full_name)) between 2 and 120),
  phone text check (phone ~ '^\+27\d{9}$'),
  status text not null default 'pending' check (status in ('pending', 'confirmed')),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index tenant_signups_business_idx on public.tenant_signups (business_id, created_at desc);

alter table public.tenant_signups enable row level security;
revoke all on public.tenant_signups from anon, authenticated;
grant all on public.tenant_signups to service_role;
create policy tenant_signups_admin_select on public.tenant_signups for select to authenticated
  using (business_id = public.current_business_id() and public.is_admin());
grant select on public.tenant_signups to authenticated;

-- Which business accepts tenant sign-ups. Exactly one may (the sign-up page has no way to choose a
-- business); with none switched on, the page says sign-ups are closed. An installation with a
-- single business has it switched on here.
alter table public.businesses add column allow_tenant_signup boolean not null default false;
create unique index businesses_one_tenant_signup on public.businesses (allow_tenant_signup)
  where allow_tenant_signup;
update public.businesses set allow_tenant_signup = true
where (select count(*) from public.businesses) = 1;

create function public.tenant_signup_business() returns uuid
language sql stable security definer set search_path = public as $$
  select id from businesses where allow_tenant_signup
$$;
revoke execute on function public.tenant_signup_business() from public, anon, authenticated;
grant execute on function public.tenant_signup_business() to service_role;

-- Called by the server right after it creates the Auth user. Refuses an address that already
-- belongs to someone in Umbane or has an invitation waiting, so a sign-up never takes over a
-- staff or invited tenant account.
create function public.record_tenant_signup(
  p_auth_user_id uuid, p_full_name text, p_phone text
) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  u auth.users%rowtype;
  v_business uuid := tenant_signup_business();
  v_email text;
  v_id uuid;
begin
  if v_business is null then
    raise exception 'tenant_signup_unavailable' using errcode = '55000';
  end if;
  select * into u from auth.users where id = p_auth_user_id;
  if not found then
    raise exception 'auth_user_not_found' using errcode = 'P0002';
  end if;
  if u.email_confirmed_at is not null then
    raise exception 'tenant_signup_exists' using errcode = '23505';
  end if;
  v_email := lower(trim(u.email));
  if exists (select 1 from profiles where id = u.id or lower(trim(email)) = v_email)
     or exists (select 1 from staff_invitations where email = v_email and status = 'pending')
     or exists (select 1 from tenant_invitations where email = v_email and status = 'pending') then
    raise exception 'tenant_signup_exists' using errcode = '23505';
  end if;
  insert into tenant_signups (business_id, auth_user_id, email, full_name, phone)
  values (v_business, u.id, v_email, trim(p_full_name), nullif(trim(coalesce(p_phone, '')), ''))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'business_id', v_business);
end $$;
revoke execute on function public.record_tenant_signup(uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_tenant_signup(uuid, text, text) to service_role;

-- On email confirmation: a client profile with no customer linked, and a note to the managers.
-- Named to run after the staff and tenant invitation triggers, which take precedence. Never
-- blocks signing in: if anything fails, the sign-up stays pending.
create function public.accept_tenant_signup() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  s tenant_signups%rowtype;
begin
  if new.email_confirmed_at is null or exists (select 1 from profiles where id = new.id) then
    return new;
  end if;
  select * into s from tenant_signups
  where auth_user_id = new.id and status = 'pending' and email = lower(trim(new.email))
  for update;
  if not found then
    return new;
  end if;
  begin
    insert into profiles (id, business_id, role, full_name, email, phone, is_active)
    values (new.id, s.business_id, 'client', s.full_name, s.email, s.phone, true);
    update tenant_signups set status = 'confirmed', confirmed_at = now() where id = s.id;
    perform notify_people(business_managers(s.business_id), s.business_id, 'customers',
      'New tenant account: ' || s.full_name,
      s.email || ' signed up. Link the account from their customer record (the email must match) '
        || 'so they can see their property.',
      '/customers', 'tenant-signup:' || s.id, false);
  exception when others then
    raise warning 'tenant sign-up % could not be confirmed: %', s.id, sqlerrm;
  end;
  return new;
end $$;
revoke execute on function public.accept_tenant_signup() from public, anon, authenticated;
create trigger zz_accept_tenant_signup
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.accept_tenant_signup();

-- Unconfirmed sign-ups older than a week are removed with their Auth user by the daily clean-up.
create function public.purge_tenant_signups() returns integer
language plpgsql security definer set search_path = public, auth as $$
declare
  n integer;
begin
  with gone as (
    delete from auth.users u
    using tenant_signups s
    where s.auth_user_id = u.id and s.status = 'pending' and u.email_confirmed_at is null
      and s.created_at < now() - interval '7 days'
    returning u.id
  )
  select count(*) into n from gone;
  return n;
end $$;
revoke execute on function public.purge_tenant_signups() from public, anon, authenticated;
grant execute on function public.purge_tenant_signups() to service_role;
