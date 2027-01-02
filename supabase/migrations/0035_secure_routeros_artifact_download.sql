-- Authorize and audit RouterOS WireGuard artifact downloads.
create table if not exists public.router_tunnel_artifact_downloads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  downloaded_by uuid not null references auth.users(id),
  downloaded_at timestamptz not null default now()
);

create index if not exists router_tunnel_artifact_downloads_router_idx
  on public.router_tunnel_artifact_downloads(router_id, downloaded_at desc);

alter table public.router_tunnel_artifact_downloads enable row level security;
revoke all on public.router_tunnel_artifact_downloads from public, anon, authenticated;

create or replace function public.authorize_router_tunnel_artifact_download(p_router_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_status text;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_router_id is null then raise exception 'INVALID_ROUTER_ID'; end if;

  select r.organization_id into v_org_id
  from public.routers r where r.id = p_router_id;
  if v_org_id is null then raise exception 'ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE'; end if;

  if not private.has_org_role(v_org_id, array[
    'super_admin'::public.sib_member_role,
    'technician'::public.sib_member_role
  ]) then
    raise exception 'INSUFFICIENT_ORGANIZATION_ROLE';
  end if;

  select q.status into v_status
  from public.router_tunnel_provisioning_requests q
  where q.router_id = p_router_id and q.organization_id = v_org_id
  order by q.requested_at desc limit 1;

  if v_status not in ('peer_created', 'connected') or v_status is null then
    raise exception 'ROUTEROS_ARTIFACT_NOT_READY';
  end if;

  insert into public.router_tunnel_artifact_downloads
    (organization_id, router_id, downloaded_by)
  values (v_org_id, p_router_id, v_user_id);

  return true;
end;
$function$;

revoke all on function public.authorize_router_tunnel_artifact_download(uuid) from public, anon;
grant execute on function public.authorize_router_tunnel_artifact_download(uuid) to authenticated;
