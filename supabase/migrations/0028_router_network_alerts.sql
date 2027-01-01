create table if not exists public.router_network_alerts (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  alert_type text not null check (alert_type in ('vpn_disconnected')),
  severity text not null default 'warning' check (severity in ('warning','critical')),
  status text not null default 'open' check (status in ('open','resolved')),
  reason_code text,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  last_seen_at timestamptz not null default now()
);
create unique index if not exists router_network_alerts_one_open_idx
  on public.router_network_alerts(router_id,alert_type) where status='open';
create index if not exists router_network_alerts_org_status_time_idx
  on public.router_network_alerts(organization_id,status,opened_at desc);
alter table public.router_network_alerts enable row level security;
revoke all on public.router_network_alerts from anon,authenticated;

create or replace function public.sync_router_connectivity_alert(
  p_organization_id uuid,p_router_id uuid,p_state text,p_reason_code text default null,
  p_threshold_minutes integer default 10
) returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_last_event timestamptz; v_alert_id bigint; v_status text;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_state not in ('connected','disconnected','unknown') then raise exception 'INVALID_CONNECTIVITY_STATE'; end if;
  if p_threshold_minutes<1 or p_threshold_minutes>1440 then raise exception 'INVALID_ALERT_THRESHOLD'; end if;
  if not exists(select 1 from public.routers r where r.id=p_router_id and r.organization_id=p_organization_id) then
    raise exception 'ROUTER_NOT_FOUND_OR_ORGANIZATION_MISMATCH';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('connectivity-alert:'||p_router_id::text,0));
  select e.occurred_at into v_last_event from public.router_connectivity_events e
   where e.router_id=p_router_id and e.organization_id=p_organization_id
   order by e.occurred_at desc,e.id desc limit 1;
  if p_state='connected' then
    update public.router_network_alerts set status='resolved',resolved_at=now(),last_seen_at=now()
    where router_id=p_router_id and organization_id=p_organization_id and alert_type='vpn_disconnected' and status='open'
    returning id into v_alert_id;
    return jsonb_build_object('status',case when v_alert_id is null then 'no_open_alert' else 'resolved' end,'alertId',v_alert_id);
  end if;
  if p_state<>'disconnected' or v_last_event is null or v_last_event>now()-make_interval(mins=>p_threshold_minutes) then
    return jsonb_build_object('status','threshold_not_reached');
  end if;
  insert into public.router_network_alerts(organization_id,router_id,alert_type,severity,status,reason_code,opened_at,last_seen_at)
  values(p_organization_id,p_router_id,'vpn_disconnected',
    case when now()-v_last_event>=interval '60 minutes' then 'critical' else 'warning' end,
    'open',left(coalesce(p_reason_code,'VPN_DISCONNECTED'),80),v_last_event,now())
  on conflict (router_id,alert_type) where status='open'
  do update set last_seen_at=now(),
    severity=case when now()-public.router_network_alerts.opened_at>=interval '60 minutes' then 'critical' else 'warning' end,
    reason_code=excluded.reason_code
  returning id,status into v_alert_id,v_status;
  return jsonb_build_object('status','open','alertId',v_alert_id);
end;
$function$;
revoke all on function public.sync_router_connectivity_alert(uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.sync_router_connectivity_alert(uuid,uuid,text,text,integer) to service_role;

create or replace function public.get_org_network_alerts(p_organization_id uuid,p_status text default 'open',p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_rows jsonb;
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_status not in ('open','resolved','all') then raise exception 'INVALID_ALERT_STATUS'; end if;
  if p_limit<1 or p_limit>100 then raise exception 'INVALID_ALERT_LIMIT'; end if;
  if not private.has_org_role(p_organization_id,array[
    'super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,
    'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role
  ]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,'routerId',a.router_id,'routerName',r.display_name,'type',a.alert_type,
    'severity',a.severity,'status',a.status,'reasonCode',a.reason_code,
    'openedAt',a.opened_at,'resolvedAt',a.resolved_at,'lastSeenAt',a.last_seen_at
  ) order by a.opened_at desc),'[]'::jsonb) into v_rows
  from (select * from public.router_network_alerts where organization_id=p_organization_id
    and (p_status='all' or status=p_status) order by opened_at desc limit p_limit) a
  join public.routers r on r.id=a.router_id;
  return jsonb_build_object('organizationId',p_organization_id,'alerts',v_rows);
end;
$function$;
revoke all on function public.get_org_network_alerts(uuid,text,integer) from public,anon;
grant execute on function public.get_org_network_alerts(uuid,text,integer) to authenticated;
