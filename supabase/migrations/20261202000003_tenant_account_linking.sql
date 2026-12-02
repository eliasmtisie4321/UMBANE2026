-- Tenant portal account linking.
-- A customer may be linked only to an active client profile in the same business
-- whose verified application email matches the customer's contact email.

create or replace function public.guard_customer_profile_link() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_business_id uuid;
  v_role public.user_role;
  v_email text;
begin
  if new.profile_id is not distinct from old.profile_id then
    return new;
  end if;

  if auth.uid() is not null and not public.is_admin() then
    raise exception 'only administrators can link a tenant account' using errcode = '42501';
  end if;

  if new.profile_id is null then
    return new;
  end if;

  select p.business_id, p.role, p.email
    into v_business_id, v_role, v_email
    from public.profiles p
   where p.id = new.profile_id and p.is_active;

  if not found
     or v_business_id <> new.business_id
     or v_role <> 'client'
     or nullif(lower(trim(new.email)), '') is null
     or lower(trim(v_email)) <> lower(trim(new.email)) then
    raise exception 'tenant_profile_mismatch' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.customers c
     where c.profile_id = new.profile_id and c.id <> new.id
  ) then
    raise exception 'tenant_profile_already_linked' using errcode = '23505';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_customer_profile_link on public.customers;
create trigger guard_customer_profile_link
before update of profile_id on public.customers
for each row execute function public.guard_customer_profile_link();

create or replace function public.link_customer_portal_account(p_customer_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_customer public.customers%rowtype;
  v_profile_id uuid;
  v_count integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  select * into v_customer
    from public.customers
   where id = p_customer_id
     and business_id = public.current_business_id()
   for update;

  if not found then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;

  if v_customer.profile_id is not null then
    return v_customer.profile_id;
  end if;

  if nullif(trim(v_customer.email), '') is null then
    raise exception 'customer_email_required' using errcode = '23514';
  end if;

  select count(*), (array_agg(p.id))[1]
    into v_count, v_profile_id
    from public.profiles p
   where p.business_id = v_customer.business_id
     and p.role = 'client'
     and p.is_active
     and lower(trim(p.email)) = lower(trim(v_customer.email));

  if v_count = 0 then
    raise exception 'tenant_profile_not_found' using errcode = 'P0002';
  elsif v_count > 1 then
    raise exception 'tenant_profile_ambiguous' using errcode = '23505';
  end if;

  if exists (
    select 1 from public.customers c
     where c.profile_id = v_profile_id and c.id <> p_customer_id
  ) then
    raise exception 'tenant_profile_already_linked' using errcode = '23505';
  end if;

  update public.customers
     set profile_id = v_profile_id
   where id = p_customer_id;

  return v_profile_id;
end;
$$;

revoke execute on function public.link_customer_portal_account(uuid) from public, anon;
grant execute on function public.link_customer_portal_account(uuid) to authenticated;
revoke execute on function public.guard_customer_profile_link() from public, anon, authenticated;
