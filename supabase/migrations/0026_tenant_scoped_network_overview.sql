create or replace function public.get_org_network_overview(p_organization_id uuid,p_limit integer default 10)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_user_id uuid:=auth.uid(); v_total integer; v_connected integer; v_attention integer; v_events jsonb;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_limit<1 or p_limit>50 then raise exception 'INVALID_OVERVIEW_LIMIT'; end if;
  if not private.has_org_role(p_organization_id,array[
    'super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,
    'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role
  ]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  select count(*)::integer,
    count(*) filter(where r.tunnel_status='connected' and t.status='connected' and t.revoked_at is null)::integer,
    count(*) filter(where r.tunnel_status<>'connected' or t.status is distinct from 'connected' or t.revoked_at is not null)::integer
  into v_total,v_connected,v_attention
  from public.routers r
  left join lateral(select ts.status,ts.revoked_at from public.tunnel_sessions ts
    where ts.router_id=r.id order by ts.generated_at desc limit 1)t on true
  where r.organization_id=p_organization_id;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'routerId',e.router_id,'routerName',r.display_name,'state',e.state,
    'reasonCode',e.reason_code,'occurredAt',e.occurred_at
  ) order by e.occurred_at desc),'[]'::jsonb) into v_events
  from(select * from public.router_connectivity_events where organization_id=p_organization_id
    order by occurred_at desc limit p_limit)e join public.routers r on r.id=e.router_id;
  return jsonb_build_object('organizationId',p_organization_id,'totalRouters',coalesce(v_total,0),
    'connectedRouters',coalesce(v_connected,0),'attentionRouters',coalesce(v_attention,0),'recentEvents',v_events);
end;
$function$;
revoke all on function public.get_org_network_overview(uuid,integer) from public,anon;
grant execute on function public.get_org_network_overview(uuid,integer) to authenticated;
