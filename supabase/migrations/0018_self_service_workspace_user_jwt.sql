-- Allow verified users to bootstrap only their own isolated workspace.
-- The API forwards the caller's Supabase JWT; no service-role key is needed.
begin;

create or replace function public.bootstrap_self_service_workspace(
  target_user_id uuid,
  workspace_name text,
  user_phone text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_email_confirmed timestamptz;
  v_slug text;
  v_name text := nullif(trim(workspace_name), '');
begin
  if auth.uid() is null or auth.uid() is distinct from target_user_id then
    raise exception 'USER_ID_MISMATCH';
  end if;

  if target_user_id is null or v_name is null or length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'INVALID_WORKSPACE_DETAILS';
  end if;

  select u.email_confirmed_at into v_email_confirmed
  from auth.users u where u.id = target_user_id;

  if v_email_confirmed is null then
    raise exception 'EMAIL_NOT_VERIFIED';
  end if;

  select m.organization_id into v_org_id
  from public.organization_members m
  where m.user_id = target_user_id and m.is_active = true
  order by m.created_at asc
  limit 1;

  if v_org_id is not null then
    return v_org_id;
  end if;

  insert into public.profiles (id, full_name, phone, preferred_language)
  select u.id,
         coalesce(nullif(trim(u.raw_user_meta_data->>'full_name'), ''), split_part(u.email, '@', 1)),
         nullif(trim(user_phone), ''),
         'fr'
  from auth.users u
  where u.id = target_user_id
  on conflict (id) do update
    set phone = coalesce(excluded.phone, public.profiles.phone);

  v_slug := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'))
            || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);

  insert into public.organizations (name, slug, status, created_by)
  values (v_name, v_slug, 'active', target_user_id)
  returning id into v_org_id;

  insert into public.organization_members (organization_id, user_id, role, is_active)
  values (v_org_id, target_user_id, 'technician', true);

  insert into public.credit_wallets (organization_id, owner_user_id, balance_credits, currency)
  values (v_org_id, target_user_id, 0, 'GNF');

  return v_org_id;
end;
$$;

revoke all on function public.bootstrap_self_service_workspace(uuid, text, text) from public, anon;
grant execute on function public.bootstrap_self_service_workspace(uuid, text, text) to authenticated, service_role;

commit;
