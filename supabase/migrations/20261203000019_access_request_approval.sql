-- Complete the public account-request workflow.
-- Anonymous visitors can submit requests using request_access(); only an active administrator
-- can review them. Approval creates a pending STAFF invitation, never an active profile.
-- The API authenticates the administrator before calling this service-role-only function.

create or replace function public.review_access_request(
  p_request_id uuid,
  p_admin_id uuid,
  p_action text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  req public.access_requests%rowtype;
  invite_id uuid;
begin
  if p_action not in ('approve', 'decline') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_admin_id
      and p.is_active = true
      and p.role = 'administrator'
  ) then
    raise exception 'administrator_required' using errcode = '42501';
  end if;

  select * into req
  from public.access_requests
  where id = p_request_id
    and status = 'pending'
  for update;

  if not found then
    raise exception 'request_not_pending' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_admin_id and p.business_id = req.business_id
  ) then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  if p_action = 'decline' then
    update public.access_requests
    set status = 'declined',
        reviewed_by = p_admin_id,
        reviewed_at = now()
    where id = req.id;

    insert into public.notifications (business_id, user_id, title, body, category, link)
    select p.business_id, p.id,
           'Access request declined',
           'The access request for ' || req.full_name || ' was declined.',
           'general',
           '/team'
    from public.profiles p
    where p.id = p_admin_id;

    return jsonb_build_object('state', 'declined');
  end if;

  -- Do not expose whether an email has an Auth account. A confirmed existing account must
  -- be handled through the normal administrator Add Employee flow instead.
  if exists (
    select 1 from public.profiles p
    where p.business_id = req.business_id
      and lower(p.email) = lower(req.email)
  ) then
    raise exception 'account_already_exists' using errcode = '23505';
  end if;

  update public.staff_invitations
  set status = 'expired'
  where business_id = req.business_id
    and lower(email) = lower(req.email)
    and status = 'pending'
    and expires_at <= now();

  if exists (
    select 1 from public.staff_invitations i
    where i.business_id = req.business_id
      and lower(i.email) = lower(req.email)
      and i.status = 'pending'
  ) then
    raise exception 'invitation_already_exists' using errcode = '23505';
  end if;

  insert into public.staff_invitations (
    business_id, email, full_name, role, phone, status, invited_by
  ) values (
    req.business_id, lower(req.email), btrim(req.full_name), 'staff',
    req.phone, 'pending', p_admin_id
  ) returning id into invite_id;

  update public.access_requests
  set status = 'approved',
      reviewed_by = p_admin_id,
      reviewed_at = now()
  where id = req.id;

  insert into public.notifications (business_id, user_id, title, body, category, link)
  select p.business_id, p.id,
         'Access request approved',
         'An invitation has been created for ' || req.full_name || ' (' || req.email || ').',
         'general',
         '/team'
  from public.profiles p
  where p.id = p_admin_id;

  return jsonb_build_object('state', 'approved', 'invitation_id', invite_id);
end;
$$;

revoke all on function public.review_access_request(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.review_access_request(uuid, uuid, text) to service_role;
