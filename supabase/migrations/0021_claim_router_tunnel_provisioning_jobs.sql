alter table public.router_tunnel_provisioning_requests
  add column if not exists lease_expires_at timestamptz,
  add column if not exists worker_id text;

create index if not exists router_tunnel_provisioning_requests_lease_idx
  on public.router_tunnel_provisioning_requests(lease_expires_at)
  where status = 'processing';

create or replace function public.claim_router_tunnel_provisioning_requests(
  p_worker_id text,
  p_limit integer default 5,
  p_lease_seconds integer default 120
)
returns table (
  request_id uuid,
  organization_id uuid,
  router_id uuid,
  allocation_id uuid,
  vpn_address text,
  attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_worker_id is null or length(trim(p_worker_id)) < 3 or length(p_worker_id) > 80 then raise exception 'INVALID_WORKER_ID'; end if;
  if p_limit < 1 or p_limit > 10 then raise exception 'INVALID_BATCH_LIMIT'; end if;
  if p_lease_seconds < 30 or p_lease_seconds > 600 then raise exception 'INVALID_LEASE_DURATION'; end if;

  return query
  with candidates as (
    select q.id
    from public.router_tunnel_provisioning_requests q
    where q.attempt_count < 10
      and (q.status = 'queued' or (q.status = 'processing' and q.lease_expires_at < now()))
    order by q.requested_at asc
    for update skip locked
    limit p_limit
  ),
  claimed as (
    update public.router_tunnel_provisioning_requests q
    set status = 'processing',
        worker_id = p_worker_id,
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        started_at = coalesce(q.started_at, now()),
        attempt_count = q.attempt_count + 1,
        updated_at = now()
    from candidates c
    where q.id = c.id
    returning q.id, q.organization_id, q.router_id, q.allocation_id, q.attempt_count
  )
  select c.id, c.organization_id, c.router_id, c.allocation_id, host(a.vpn_address), c.attempt_count
  from claimed c
  join public.router_tunnel_allocations a on a.id = c.allocation_id;
end;
$function$;

revoke all on function public.claim_router_tunnel_provisioning_requests(text,integer,integer) from public, anon, authenticated;
grant execute on function public.claim_router_tunnel_provisioning_requests(text,integer,integer) to service_role;

create or replace function public.finish_router_tunnel_provisioning_request(
  p_request_id uuid,
  p_worker_id text,
  p_status text,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.role() <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_status not in ('peer_created','connected','failed') then raise exception 'INVALID_FINAL_STATUS'; end if;
  if p_error_code is not null and p_error_code !~ '^[A-Z0-9_]{2,64}$' then raise exception 'INVALID_ERROR_CODE'; end if;

  update public.router_tunnel_provisioning_requests
  set status = p_status, last_error_code = p_error_code,
      lease_expires_at = null, worker_id = null,
      completed_at = case when p_status in ('connected','failed') then now() else completed_at end,
      updated_at = now()
  where id = p_request_id and status = 'processing' and worker_id = p_worker_id;
  return found;
end;
$function$;

revoke all on function public.finish_router_tunnel_provisioning_request(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.finish_router_tunnel_provisioning_request(uuid,text,text,text) to service_role;
