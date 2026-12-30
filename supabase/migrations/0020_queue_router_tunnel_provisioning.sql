create table if not exists public.router_tunnel_provisioning_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  allocation_id uuid not null references public.router_tunnel_allocations(id) on delete restrict,
  requested_by uuid not null references auth.users(id),
  status text not null default 'queued'
    check (status in ('queued','processing','peer_created','connected','failed','cancelled')),
  attempt_count integer not null default 0 check (attempt_count >= 0 and attempt_count <= 10),
  last_error_code text,
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists router_tunnel_provisioning_requests_queue_idx
  on public.router_tunnel_provisioning_requests(status, requested_at)
  where status in ('queued','failed');
create index if not exists router_tunnel_provisioning_requests_org_idx
  on public.router_tunnel_provisioning_requests(organization_id, requested_at desc);
create unique index if not exists router_tunnel_provisioning_requests_one_open_per_router_uidx
  on public.router_tunnel_provisioning_requests(router_id)
  where status in ('queued','processing','peer_created');

alter table public.router_tunnel_provisioning_requests enable row level security;
revoke all on public.router_tunnel_provisioning_requests from anon, authenticated;

create or replace function public.request_router_tunnel_provisioning(p_router_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_allocation public.router_tunnel_allocations%rowtype;
  v_request public.router_tunnel_provisioning_requests%rowtype;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_router_id is null then raise exception 'INVALID_ROUTER_ID'; end if;

  select r.organization_id into v_org_id
  from public.routers r where r.id = p_router_id;
  if v_org_id is null then raise exception 'ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE'; end if;
  if not private.has_org_role(v_org_id, array['super_admin'::public.sib_member_role, 'technician'::public.sib_member_role]) then
    raise exception 'INSUFFICIENT_ORGANIZATION_ROLE';
  end if;

  select a.* into v_allocation
  from public.router_tunnel_allocations a
  where a.router_id = p_router_id and a.organization_id = v_org_id and a.status = 'reserved'
  limit 1;
  if not found then raise exception 'ACTIVE_TUNNEL_ADDRESS_RESERVATION_REQUIRED'; end if;

  select q.* into v_request
  from public.router_tunnel_provisioning_requests q
  where q.router_id = p_router_id and q.status in ('queued','processing','peer_created')
  order by q.requested_at desc limit 1;
  if found then
    return jsonb_build_object('requestId',v_request.id,'routerId',v_request.router_id,
      'status',v_request.status,'reused',true);
  end if;

  insert into public.router_tunnel_provisioning_requests
    (organization_id,router_id,allocation_id,requested_by,status)
  values (v_org_id,p_router_id,v_allocation.id,v_user_id,'queued')
  returning * into v_request;

  return jsonb_build_object('requestId',v_request.id,'routerId',v_request.router_id,
    'status',v_request.status,'reused',false);
exception when unique_violation then
  select q.* into v_request from public.router_tunnel_provisioning_requests q
  where q.router_id = p_router_id and q.status in ('queued','processing','peer_created')
  order by q.requested_at desc limit 1;
  if found then
    return jsonb_build_object('requestId',v_request.id,'routerId',v_request.router_id,
      'status',v_request.status,'reused',true);
  end if;
  raise;
end;
$function$;

revoke all on function public.request_router_tunnel_provisioning(uuid) from public, anon;
grant execute on function public.request_router_tunnel_provisioning(uuid) to authenticated;
