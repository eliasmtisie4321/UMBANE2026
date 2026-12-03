-- The tenant list (Quick Add → Manage tenants, /tenants), for managers and administrators.
--
-- A tenant is a customer who lives at (or lived at) a meter (meter_occupancies), has a portal login
-- (customers.profile_id) or has been invited to the portal (tenant_invitations). For each: their
-- current home and meter, when they moved in, and where their portal account stands. Read-only.
-- Run after 20261203000024.

create function public.list_tenants(p_search text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  biz uuid := current_business_id();
  q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if auth.uid() is null or not is_manager_up() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  return (
    with tenants as (
      select c.* from customers c
      where c.business_id = biz
        and (c.profile_id is not null
             or exists (select 1 from meter_occupancies o where o.customer_id = c.id)
             or exists (select 1 from tenant_invitations i where i.customer_id = c.id))
    ),
    shown as (
      select t.* from tenants t
      where q is null
         or t.name ilike '%' || q || '%' or coalesce(t.email, '') ilike '%' || q || '%'
         or coalesce(t.phone, '') ilike '%' || q || '%'
         or exists (select 1 from meter_occupancies o
                    join electricity_meters m on m.id = o.meter_id
                    join properties p on p.id = o.property_id
                    where o.customer_id = t.id
                      and (coalesce(p.name, '') ilike '%' || q || '%' or p.address ilike '%' || q || '%'
                           or m.serial_number ilike '%' || q || '%'
                           or coalesce(m.sts_meter_number, '') ilike '%' || q || '%'))
    ),
    rows as (
      select t.id, t.name, t.email, t.phone, t.status,
        case
          when t.profile_id is not null then 'linked'
          when inv.status = 'pending' and inv.expires_at > now() then 'invited'
          when inv.status = 'pending' then 'invite_expired'
          else 'none'
        end as portal,
        home.property_id, home.property_name, home.meter_id, home.serial_number,
        home.sts_meter_number, home.starts_on,
        (select count(*) from meter_occupancies o where o.customer_id = t.id and o.status = 'ended')
          as past_homes
      from shown t
      left join lateral (
        select i.status, i.expires_at from tenant_invitations i
        where i.customer_id = t.id order by i.created_at desc limit 1
      ) inv on true
      left join lateral (
        select o.property_id, coalesce(p.name, p.address) as property_name, o.meter_id,
          m.serial_number, m.sts_meter_number, o.starts_on
        from meter_occupancies o
        join properties p on p.id = o.property_id
        join electricity_meters m on m.id = o.meter_id
        where o.customer_id = t.id and o.status = 'active'
          and (o.ends_on is null or o.ends_on >= business_today())
        order by o.starts_on desc limit 1
      ) home on true
    )
    select jsonb_build_object(
      'total', (select count(*) from tenants),
      'with_portal', (select count(*) from tenants where profile_id is not null),
      'without_home', (select count(*) from tenants t where not exists (
                         select 1 from meter_occupancies o where o.customer_id = t.id
                           and o.status = 'active'
                           and (o.ends_on is null or o.ends_on >= business_today()))),
      'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.name, r.id)
                        from (select * from rows order by name, id limit 500) r), '[]')
    )
  );
end $$;
revoke execute on function public.list_tenants(text) from public, anon;
grant execute on function public.list_tenants(text) to authenticated;
