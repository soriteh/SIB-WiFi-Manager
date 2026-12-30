create or replace function public.get_router_tunnel_provisioning_status(p_router_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_request public.router_tunnel_provisioning_requests%rowtype;
  v_allocation public.router_tunnel_allocations%rowtype;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  select r.organization_id into v_org_id from public.routers r where r.id = p_router_id;
  if v_org_id is null then raise exception 'ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE'; end if;
  if not private.has_org_role(v_org_id, array[
    'super_admin'::public.sib_member_role,
    'organization_admin'::public.sib_member_role,
    'technician'::public.sib_member_role,
    'client'::public.sib_member_role,
    'reseller'::public.sib_member_role
  ]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;

  select q.* into v_request from public.router_tunnel_provisioning_requests q
  where q.router_id = p_router_id and q.organization_id = v_org_id
  order by q.requested_at desc limit 1;
  select a.* into v_allocation from public.router_tunnel_allocations a
  where a.router_id = p_router_id and a.organization_id = v_org_id
  order by a.created_at desc limit 1;

  return jsonb_build_object(
    'routerId',p_router_id,
    'allocation',case when v_allocation.id is null then null else jsonb_build_object(
      'vpnAddress',host(v_allocation.vpn_address),'status',v_allocation.status) end,
    'request',case when v_request.id is null then null else jsonb_build_object(
      'id',v_request.id,'status',v_request.status,'attemptCount',v_request.attempt_count,
      'lastErrorCode',v_request.last_error_code,'requestedAt',v_request.requested_at,
      'updatedAt',v_request.updated_at) end
  );
end;
$function$;
revoke all on function public.get_router_tunnel_provisioning_status(uuid) from public, anon;
grant execute on function public.get_router_tunnel_provisioning_status(uuid) to authenticated;
