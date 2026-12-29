create table if not exists public.router_tunnel_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  vpn_address inet not null,
  provider text not null default 'wireguard' check (provider = 'wireguard'),
  status text not null default 'reserved' check (status in ('reserved','active','revoked')),
  allocated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint router_tunnel_allocations_ipv4 check (family(vpn_address) = 4),
  constraint router_tunnel_allocations_pool check (vpn_address <<= inet '10.80.0.0/24' and vpn_address <> inet '10.80.0.0' and vpn_address <> inet '10.80.0.255')
);
create unique index if not exists router_tunnel_allocations_router_active_uidx
  on public.router_tunnel_allocations(router_id) where status <> 'revoked';
create unique index if not exists router_tunnel_allocations_address_active_uidx
  on public.router_tunnel_allocations(vpn_address) where status <> 'revoked';
create index if not exists router_tunnel_allocations_org_idx
  on public.router_tunnel_allocations(organization_id);

alter table public.router_tunnel_allocations enable row level security;
revoke all on public.router_tunnel_allocations from anon, authenticated;

create or replace function public.reserve_router_tunnel_address(p_router_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_existing public.router_tunnel_allocations%rowtype;
  v_address inet;
  v_new public.router_tunnel_allocations%rowtype;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_router_id is null then raise exception 'INVALID_ROUTER_ID'; end if;

  select r.organization_id into v_org_id
  from public.routers r where r.id = p_router_id;

  if v_org_id is null then raise exception 'ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE'; end if;
  if not private.has_org_role(v_org_id, array['super_admin'::public.sib_member_role, 'technician'::public.sib_member_role]) then
    raise exception 'INSUFFICIENT_ORGANIZATION_ROLE';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('sib-wireguard-pool-10.80.0.0/24', 0));

  select a.* into v_existing
  from public.router_tunnel_allocations a
  where a.router_id = p_router_id and a.status <> 'revoked'
  limit 1;

  if found then
    return jsonb_build_object('allocationId',v_existing.id,'routerId',v_existing.router_id,
      'organizationId',v_existing.organization_id,'vpnAddress',host(v_existing.vpn_address),
      'status',v_existing.status,'reused',true);
  end if;

  select format('10.80.0.%s', candidate)::inet into v_address
  from generate_series(2,254) as candidate
  where not exists (
    select 1 from public.router_tunnel_allocations a
    where a.vpn_address = format('10.80.0.%s', candidate)::inet and a.status <> 'revoked'
  )
  order by candidate limit 1;

  if v_address is null then raise exception 'WIREGUARD_ADDRESS_POOL_EXHAUSTED'; end if;

  insert into public.router_tunnel_allocations(organization_id,router_id,vpn_address,allocated_by)
  values(v_org_id,p_router_id,v_address,v_user_id) returning * into v_new;

  return jsonb_build_object('allocationId',v_new.id,'routerId',v_new.router_id,
    'organizationId',v_new.organization_id,'vpnAddress',host(v_new.vpn_address),
    'status',v_new.status,'reused',false);
end;
$function$;

revoke all on function public.reserve_router_tunnel_address(uuid) from public, anon;
grant execute on function public.reserve_router_tunnel_address(uuid) to authenticated;
