create table if not exists public.router_connectivity_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  state text not null check (state in ('connected','disconnected','unknown')),
  reason_code text,
  occurred_at timestamptz not null default now()
);
create index if not exists router_connectivity_events_router_time_idx
  on public.router_connectivity_events(router_id, occurred_at desc);
alter table public.router_connectivity_events enable row level security;
revoke all on public.router_connectivity_events from anon, authenticated;

create or replace function public.record_router_connectivity_state(
  p_organization_id uuid,p_router_id uuid,p_state text,p_reason_code text default null
) returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_previous text; v_event public.router_connectivity_events%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_state not in ('connected','disconnected','unknown') then raise exception 'INVALID_CONNECTIVITY_STATE'; end if;
  if not exists(select 1 from public.routers r where r.id=p_router_id and r.organization_id=p_organization_id) then
    raise exception 'ROUTER_NOT_FOUND_OR_ORGANIZATION_MISMATCH';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('connectivity:'||p_router_id::text,0));
  select e.state into v_previous from public.router_connectivity_events e
    where e.router_id=p_router_id order by e.occurred_at desc,e.id desc limit 1;
  if v_previous is not distinct from p_state then return jsonb_build_object('recorded',false,'reason','STATE_UNCHANGED'); end if;
  insert into public.router_connectivity_events(organization_id,router_id,state,reason_code)
    values(p_organization_id,p_router_id,p_state,left(coalesce(p_reason_code,''),80))
    returning * into v_event;
  return jsonb_build_object('recorded',true,'eventId',v_event.id,'occurredAt',v_event.occurred_at);
end;
$function$;
revoke all on function public.record_router_connectivity_state(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.record_router_connectivity_state(uuid,uuid,text,text) to service_role;

create or replace function public.get_router_connectivity_history(
  p_router_id uuid,p_since timestamptz default now()-interval '30 days',p_limit integer default 100
) returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_user_id uuid:=auth.uid(); v_org_id uuid; v_rows jsonb;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_limit<1 or p_limit>500 then raise exception 'INVALID_HISTORY_LIMIT'; end if;
  select r.organization_id into v_org_id from public.routers r where r.id=p_router_id;
  if v_org_id is null then raise exception 'ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE'; end if;
  if not private.has_org_role(v_org_id,array[
    'super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,
    'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role
  ]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'state',e.state,'reasonCode',e.reason_code,'occurredAt',e.occurred_at
  ) order by e.occurred_at desc),'[]'::jsonb) into v_rows
  from(select * from public.router_connectivity_events where router_id=p_router_id
    and organization_id=v_org_id and occurred_at>=p_since order by occurred_at desc limit p_limit)e;
  return jsonb_build_object('routerId',p_router_id,'events',v_rows);
end;
$function$;
revoke all on function public.get_router_connectivity_history(uuid,timestamptz,integer) from public,anon;
grant execute on function public.get_router_connectivity_history(uuid,timestamptz,integer) to authenticated;
