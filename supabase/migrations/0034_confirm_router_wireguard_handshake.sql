-- Confirm a router tunnel only after the private worker observes a recent
-- WireGuard handshake for the reserved /32 address.
create or replace function public.list_router_wireguard_handshake_candidates()
returns table (
  request_id uuid,
  router_id uuid,
  vpn_address text
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  return query
  select q.id, q.router_id, host(a.vpn_address)
  from public.router_tunnel_provisioning_requests q
  join public.router_tunnel_allocations a on a.id = q.allocation_id
  where q.status = 'peer_created'
    and a.status in ('reserved','active')
  order by q.updated_at asc
  limit 200;
end;
$function$;

revoke all on function public.list_router_wireguard_handshake_candidates() from public, anon, authenticated;
grant execute on function public.list_router_wireguard_handshake_candidates() to service_role;

create or replace function public.record_router_wireguard_handshake(
  p_request_id uuid,
  p_handshake_epoch bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.router_tunnel_provisioning_requests%rowtype;
  v_allocation public.router_tunnel_allocations%rowtype;
  v_handshake_at timestamptz;
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_request_id is null or p_handshake_epoch is null or p_handshake_epoch <= 0 then
    raise exception 'INVALID_HANDSHAKE';
  end if;
  v_handshake_at := to_timestamp(p_handshake_epoch);
  if v_handshake_at > now() + interval '60 seconds'
     or v_handshake_at < now() - interval '5 minutes' then
    return false;
  end if;

  select * into v_request
  from public.router_tunnel_provisioning_requests
  where id = p_request_id and status = 'peer_created'
  for update;
  if not found then return false; end if;

  select * into v_allocation
  from public.router_tunnel_allocations
  where id = v_request.allocation_id
    and router_id = v_request.router_id
    and organization_id = v_request.organization_id
    and status in ('reserved','active')
  for update;
  if not found then return false; end if;

  update public.router_tunnel_provisioning_requests
  set status = 'connected', completed_at = now(), updated_at = now(),
      last_error_code = null, lease_expires_at = null, worker_id = null
  where id = v_request.id and status = 'peer_created';

  update public.router_tunnel_allocations
  set status = 'active', updated_at = now()
  where id = v_allocation.id;

  update public.routers
  set tunnel_status = 'connected', updated_at = now()
  where id = v_request.router_id and organization_id = v_request.organization_id;

  update public.tunnel_sessions
  set status = 'connected',
      connected_at = coalesce(connected_at, v_handshake_at),
      last_seen_at = v_handshake_at
  where id = (
    select ts.id from public.tunnel_sessions ts
    where ts.router_id = v_request.router_id
      and ts.organization_id = v_request.organization_id
      and ts.tunnel_provider = 'wireguard'
      and ts.revoked_at is null
    order by ts.generated_at desc
    limit 1
  );

  insert into public.tunnel_sessions(
    organization_id, router_id, tunnel_provider, script_version,
    status, generated_at, connected_at, last_seen_at
  )
  select v_request.organization_id, v_request.router_id, 'wireguard',
    'routeros-v7-wireguard-1', 'connected', now(), v_handshake_at, v_handshake_at
  where not exists (
    select 1 from public.tunnel_sessions ts
    where ts.router_id = v_request.router_id
      and ts.organization_id = v_request.organization_id
      and ts.tunnel_provider = 'wireguard'
      and ts.revoked_at is null
  );

  return true;
end;
$function$;

revoke all on function public.record_router_wireguard_handshake(uuid,bigint) from public, anon, authenticated;
grant execute on function public.record_router_wireguard_handshake(uuid,bigint) to service_role;
