-- Secure tenant portal account invitations.
-- The account is created by Supabase Auth, but the tenant profile is created only after
-- the invitee confirms their email. The service-role API sends the generated one-time link.

create table public.tenant_invitations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  auth_user_id uuid references auth.users (id) on delete set null,
  email text not null check (
    email = lower(trim(email))
    and char_length(email) <= 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  full_name text not null check (char_length(trim(full_name)) between 2 and 120),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'cancelled')),
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'sent', 'failed')),
  expires_at timestamptz not null default (now() + interval '1 hour'),
  sent_at timestamptz,
  send_count integer not null default 0 check (send_count >= 0),
  sent_via text,
  last_error text,
  invited_by uuid references public.profiles (id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index tenant_invitations_pending_email_uniq
  on public.tenant_invitations (lower(email)) where status = 'pending';
create index tenant_invitations_customer_idx
  on public.tenant_invitations (business_id, customer_id, created_at desc);

create trigger tenant_invitations_updated_at before update on public.tenant_invitations
  for each row execute function public.set_updated_at();

alter table public.tenant_invitations enable row level security;
revoke all on public.tenant_invitations from anon, authenticated;
grant select on public.tenant_invitations to authenticated;
grant all on public.tenant_invitations to service_role;
create policy tenant_invitations_admin_select on public.tenant_invitations
  for select to authenticated
  using (business_id = public.current_business_id() and public.is_admin());

-- Called only by the server after it has authenticated an active administrator and generated
-- the Auth invitation. The administrator ID is checked again inside the transaction.
create function public.create_tenant_invitation(
  p_customer_id uuid,
  p_auth_user_id uuid,
  p_admin_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  c public.customers%rowtype;
  u auth.users%rowtype;
  p public.profiles%rowtype;
  invitation_id uuid;
begin
  if not exists (
    select 1 from public.profiles
    where id = p_admin_id and is_active and role = 'administrator'
  ) then
    raise exception 'administrator_required' using errcode = '42501';
  end if;

  select * into c
  from public.customers
  where id = p_customer_id
    and business_id = (select business_id from public.profiles where id = p_admin_id)
  for update;

  if not found then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;
  if c.status = 'inactive' then
    raise exception 'customer_inactive' using errcode = '23514';
  end if;
  if nullif(trim(c.email), '') is null then
    raise exception 'customer_email_required' using errcode = '23514';
  end if;

  select * into u from auth.users where id = p_auth_user_id;
  if not found or lower(trim(u.email)) <> lower(trim(c.email)) then
    raise exception 'auth_email_mismatch' using errcode = '23514';
  end if;

  update public.tenant_invitations
  set status = 'cancelled'
  where lower(email) = lower(trim(c.email))
    and status = 'pending'
    and expires_at <= now();

  if c.profile_id is not null then
    return jsonb_build_object('state', 'linked', 'profile_id', c.profile_id);
  end if;

  -- A customer may reuse an existing client login in this business, but never a staff login,
  -- another business's account, or a login already attached to a different customer.
  select * into p
  from public.profiles
  where id = p_auth_user_id or lower(trim(email)) = lower(trim(c.email))
  limit 1;

  if found then
    if p.id <> p_auth_user_id or p.business_id <> c.business_id
       or p.role <> 'client' or not p.is_active
       or lower(trim(p.email)) <> lower(trim(c.email)) then
      raise exception 'tenant_account_conflict' using errcode = '23505';
    end if;
    if exists (select 1 from public.customers where profile_id = p.id and id <> c.id) then
      raise exception 'tenant_account_already_linked' using errcode = '23505';
    end if;
    update public.customers set profile_id = p.id where id = c.id;
    update public.tenant_invitations
    set status = 'accepted', accepted_at = now()
    where auth_user_id = p.id and status = 'pending';
    return jsonb_build_object('state', 'linked', 'profile_id', p.id);
  end if;

  -- Already-confirmed Auth accounts can be linked immediately; the generated magic link still
  -- gives the customer a convenient sign-in path. Unconfirmed invitees are provisioned by trigger.
  if u.email_confirmed_at is not null then
    insert into public.profiles (id, business_id, role, full_name, email, phone, is_active)
    values (u.id, c.business_id, 'client', trim(c.name), lower(trim(c.email)), c.phone, true);
    update public.customers set profile_id = u.id where id = c.id;
    select id into invitation_id
    from public.tenant_invitations
    where auth_user_id = u.id and status = 'pending' and expires_at > now()
    order by created_at desc
    limit 1
    for update;
    if invitation_id is null then
      insert into public.tenant_invitations (
        business_id, customer_id, auth_user_id, email, full_name, status,
        delivery_status, invited_by, accepted_at
      ) values (
        c.business_id, c.id, u.id, lower(trim(c.email)), trim(c.name), 'accepted',
        'pending', p_admin_id, now()
      ) returning id into invitation_id;
    else
      update public.tenant_invitations
      set status = 'accepted', accepted_at = now()
      where id = invitation_id;
    end if;
    return jsonb_build_object('state', 'linked', 'profile_id', u.id, 'invitation_id', invitation_id);
  end if;

  insert into public.tenant_invitations (
    business_id, customer_id, auth_user_id, email, full_name, invited_by
  ) values (
    c.business_id, c.id, u.id, lower(trim(c.email)), trim(c.name), p_admin_id
  ) returning id into invitation_id;

  return jsonb_build_object('state', 'invited', 'invitation_id', invitation_id);
end;
$$;

revoke all on function public.create_tenant_invitation(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.create_tenant_invitation(uuid, uuid, uuid) to service_role;

-- Confirmation creates the client profile and links it to exactly the customer on the invitation.
-- It never trusts user-editable Auth metadata for business, role, or customer ownership.
create function public.accept_tenant_invitation() returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  inv public.tenant_invitations%rowtype;
  c public.customers%rowtype;
  existing public.profiles%rowtype;
begin
  if new.email_confirmed_at is null then
    return new;
  end if;
  select * into inv
  from public.tenant_invitations
  where auth_user_id = new.id and lower(email) = lower(new.email) and status = 'pending' and expires_at > now()
  order by created_at desc
  limit 1
  for update;
  if not found then
    return new;
  end if;

  select * into c from public.customers
  where id = inv.customer_id and business_id = inv.business_id
  for update;
  if not found or lower(trim(c.email)) <> lower(inv.email) then
    raise warning 'Tenant invitation % no longer matches its customer', inv.id;
    return new;
  end if;

  select * into existing from public.profiles where id = new.id;
  if found then
    if existing.business_id <> inv.business_id or existing.role <> 'client'
       or not existing.is_active or lower(trim(existing.email)) <> lower(new.email) then
      raise warning 'Tenant invitation % conflicts with an existing profile', inv.id;
      return new;
    end if;
  else
    insert into public.profiles (id, business_id, role, full_name, email, phone, is_active)
    values (new.id, inv.business_id, 'client', inv.full_name, lower(new.email), c.phone, true);
  end if;

  if c.profile_id is not null and c.profile_id <> new.id then
    raise warning 'Tenant invitation % customer is already linked', inv.id;
    return new;
  end if;
  update public.customers set profile_id = new.id where id = c.id;
  update public.tenant_invitations
  set status = 'accepted', accepted_at = now(), last_error = null
  where id = inv.id;
  return new;
exception when others then
  raise warning 'Tenant invitation for Auth user % could not be accepted: %', new.id, sqlerrm;
  return new;
end;
$$;

revoke all on function public.accept_tenant_invitation() from public, anon, authenticated;
create trigger accept_tenant_invitation
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.accept_tenant_invitation();
