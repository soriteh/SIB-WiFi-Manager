alter table public.router_network_alerts
  add column if not exists assigned_to uuid references auth.users(id) on delete set null,
  add column if not exists workflow_status text not null default 'new'
    check (workflow_status in ('new','assigned','in_progress','resolved')),
  add column if not exists resolution_note text,
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.router_network_alert_comments (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  alert_id bigint not null references public.router_network_alerts(id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete restrict,
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists router_network_alert_comments_alert_time_idx on public.router_network_alert_comments(alert_id,created_at asc);
alter table public.router_network_alert_comments enable row level security;
revoke all on public.router_network_alert_comments from anon,authenticated;

create or replace function public.update_router_network_alert(
  p_organization_id uuid,p_alert_id bigint,p_action text,p_assigned_to uuid default null,p_note text default null
) returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_user uuid:=auth.uid(); v_alert public.router_network_alerts%rowtype;
begin
  if v_user is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,'technician'::public.sib_member_role]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  select * into v_alert from public.router_network_alerts where id=p_alert_id and organization_id=p_organization_id for update;
  if not found then raise exception 'ALERT_NOT_FOUND'; end if;
  if p_action not in ('assign','start','comment','resolve','reopen') then raise exception 'INVALID_ALERT_ACTION'; end if;
  if p_action='assign' then
    if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role]) then raise exception 'ALERT_ASSIGNMENT_FORBIDDEN'; end if;
    if p_assigned_to is null or not exists(select 1 from public.organization_members m where m.organization_id=p_organization_id and m.user_id=p_assigned_to and m.is_active=true and m.role in ('technician'::public.sib_member_role,'organization_admin'::public.sib_member_role)) then raise exception 'INVALID_ASSIGNEE'; end if;
    update public.router_network_alerts set assigned_to=p_assigned_to,workflow_status='assigned',updated_at=now() where id=p_alert_id;
  elsif p_action='start' then
    if v_alert.assigned_to is not null and v_alert.assigned_to<>v_user and not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role]) then raise exception 'ALERT_NOT_ASSIGNED_TO_USER'; end if;
    update public.router_network_alerts set workflow_status='in_progress',updated_at=now() where id=p_alert_id and status='open';
  elsif p_action='comment' then
    if p_note is null or length(trim(p_note))<1 or length(p_note)>2000 then raise exception 'INVALID_ALERT_COMMENT'; end if;
    insert into public.router_network_alert_comments(organization_id,alert_id,author_user_id,body) values(p_organization_id,p_alert_id,v_user,trim(p_note));
    update public.router_network_alerts set updated_at=now() where id=p_alert_id;
  elsif p_action='resolve' then
    if p_note is null or length(trim(p_note))<3 or length(p_note)>2000 then raise exception 'RESOLUTION_NOTE_REQUIRED'; end if;
    update public.router_network_alerts set status='resolved',workflow_status='resolved',resolved_at=now(),resolution_note=trim(p_note),updated_at=now() where id=p_alert_id;
  elsif p_action='reopen' then
    if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role]) then raise exception 'ALERT_REOPEN_FORBIDDEN'; end if;
    update public.router_network_alerts set status='open',workflow_status='new',resolved_at=null,resolution_note=null,assigned_to=null,updated_at=now() where id=p_alert_id;
  end if;
  return jsonb_build_object('ok',true,'alertId',p_alert_id,'action',p_action);
end;
$function$;
revoke all on function public.update_router_network_alert(uuid,bigint,text,uuid,text) from public,anon;
grant execute on function public.update_router_network_alert(uuid,bigint,text,uuid,text) to authenticated;

create or replace function public.get_org_network_alerts(p_organization_id uuid,p_status text default 'open',p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_rows jsonb;
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_status not in ('open','resolved','all') then raise exception 'INVALID_ALERT_STATUS'; end if;
  if p_limit<1 or p_limit>100 then raise exception 'INVALID_ALERT_LIMIT'; end if;
  if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,'routerId',a.router_id,'routerName',r.display_name,'type',a.alert_type,'severity',a.severity,'status',a.status,
    'workflowStatus',a.workflow_status,'assignedTo',a.assigned_to,'resolutionNote',a.resolution_note,'reasonCode',a.reason_code,
    'openedAt',a.opened_at,'resolvedAt',a.resolved_at,'lastSeenAt',a.last_seen_at,
    'comments',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'authorUserId',c.author_user_id,'body',c.body,'createdAt',c.created_at) order by c.created_at),'[]'::jsonb) from public.router_network_alert_comments c where c.alert_id=a.id and c.organization_id=p_organization_id)
  ) order by a.opened_at desc),'[]'::jsonb) into v_rows
  from (select * from public.router_network_alerts where organization_id=p_organization_id and (p_status='all' or status=p_status) order by opened_at desc limit p_limit) a
  join public.routers r on r.id=a.router_id;
  return jsonb_build_object('organizationId',p_organization_id,'alerts',v_rows);
end;
$function$;
revoke all on function public.get_org_network_alerts(uuid,text,integer) from public,anon;
grant execute on function public.get_org_network_alerts(uuid,text,integer) to authenticated;
