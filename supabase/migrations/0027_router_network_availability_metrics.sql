create or replace function public.get_org_network_availability(p_organization_id uuid,p_hours integer default 24)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_since timestamptz;
  v_now timestamptz := now();
  v_result jsonb;
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_hours < 1 or p_hours > 720 then raise exception 'INVALID_AVAILABILITY_WINDOW'; end if;
  if not private.has_org_role(p_organization_id,array[
    'super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,
    'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role
  ]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  v_since := v_now - make_interval(hours => p_hours);
  with router_list as (
    select r.id,r.display_name from public.routers r where r.organization_id=p_organization_id
  ), per_router as (
    select rl.id,rl.display_name,
      (select e.state from public.router_connectivity_events e
       where e.router_id=rl.id and e.organization_id=p_organization_id and e.occurred_at<=v_since
       order by e.occurred_at desc,e.id desc limit 1) as initial_state
    from router_list rl
  ), timeline as (
    select p.id,p.display_name,v_since as at,p.initial_state as state
    from per_router p where p.initial_state is not null
    union all
    select e.router_id,p.display_name,e.occurred_at,e.state
    from public.router_connectivity_events e join per_router p on p.id=e.router_id
    where e.organization_id=p_organization_id and e.occurred_at>v_since and e.occurred_at<=v_now
  ), segments as (
    select t.id,t.display_name,t.state,t.at,
      coalesce(lead(t.at) over(partition by t.id order by t.at),v_now) as ends_at
    from timeline t
  ), totals as (
    select rl.id,rl.display_name,
      coalesce(sum(extract(epoch from (s.ends_at-s.at))) filter(where s.state='connected'),0) as connected_seconds,
      coalesce(sum(extract(epoch from (s.ends_at-s.at))),0) as monitored_seconds,
      count(s.at)::integer as observations
    from router_list rl left join segments s on s.id=rl.id
    group by rl.id,rl.display_name
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'routerId',t.id,'routerName',t.display_name,
    'availabilityPercent',case when t.monitored_seconds>0 then round((t.connected_seconds/t.monitored_seconds*100)::numeric,2) else null end,
    'connectedSeconds',round(t.connected_seconds)::bigint,
    'disconnectedSeconds',case when t.monitored_seconds>0 then round(t.monitored_seconds-t.connected_seconds)::bigint else null end,
    'monitoredSeconds',round(t.monitored_seconds)::bigint,
    'observations',t.observations
  ) order by t.display_name),'[]'::jsonb) into v_result from totals t;
  return jsonb_build_object('organizationId',p_organization_id,'windowHours',p_hours,'generatedAt',v_now,'routers',v_result);
end;
$function$;
revoke all on function public.get_org_network_availability(uuid,integer) from public,anon;
grant execute on function public.get_org_network_availability(uuid,integer) to authenticated;
