create table if not exists public.router_hotspot_snapshots (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  sampled_at timestamptz not null default now(),
  active_sessions integer not null check (active_sessions >= 0),
  hotspot_users integer not null check (hotspot_users >= 0),
  hotspot_profiles integer not null check (hotspot_profiles >= 0),
  bytes_in bigint not null default 0 check (bytes_in >= 0),
  bytes_out bigint not null default 0 check (bytes_out >= 0)
);
create index if not exists router_hotspot_snapshots_router_time_idx on public.router_hotspot_snapshots(router_id, sampled_at desc);
alter table public.router_hotspot_snapshots enable row level security;
revoke all on public.router_hotspot_snapshots from anon, authenticated;

create or replace function public.record_router_hotspot_snapshot(
  p_router_id uuid,p_active_sessions integer,p_hotspot_users integer,
  p_hotspot_profiles integer,p_bytes_in bigint,p_bytes_out bigint
) returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid(); v_org_id uuid; v_last_sample timestamptz;
  v_snapshot public.router_hotspot_snapshots%rowtype;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_active_sessions is null or p_active_sessions < 0 or p_active_sessions > 100000
     or p_hotspot_users is null or p_hotspot_users < 0 or p_hotspot_users > 1000000
     or p_hotspot_profiles is null or p_hotspot_profiles < 0 or p_hotspot_profiles > 10000
     or p_bytes_in is null or p_bytes_in < 0 or p_bytes_out is null or p_bytes_out < 0 then
    raise exception 'INVALID_HOTSPOT_SNAPSHOT';
  end if;
  select r.organization_id into v_org_id from public.routers r where r.id = p_router_id;
  if v_org_id is null then raise exception 'ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE'; end if;
  if not private.has_org_role(v_org_id, array[
    'super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,
    'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role
  ]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  select s.sampled_at into v_last_sample from public.router_hotspot_snapshots s
  where s.router_id = p_router_id order by s.sampled_at desc limit 1;
  if v_last_sample is not null and v_last_sample > now() - interval '4 minutes' then
    return jsonb_build_object('recorded',false,'reason','SAMPLE_COOLDOWN');
  end if;
  insert into public.router_hotspot_snapshots
    (organization_id,router_id,active_sessions,hotspot_users,hotspot_profiles,bytes_in,bytes_out)
  values (v_org_id,p_router_id,p_active_sessions,p_hotspot_users,p_hotspot_profiles,p_bytes_in,p_bytes_out)
  returning * into v_snapshot;
  return jsonb_build_object('recorded',true,'sampledAt',v_snapshot.sampled_at);
end;
$function$;

create or replace function public.get_router_hotspot_history(
  p_router_id uuid,p_since timestamptz default now() - interval '24 hours',p_limit integer default 100
) returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_user_id uuid := auth.uid(); v_org_id uuid; v_rows jsonb;
begin
  if v_user_id is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
  if p_limit < 1 or p_limit > 500 then raise exception 'INVALID_HISTORY_LIMIT'; end if;
  select r.organization_id into v_org_id from public.routers r where r.id = p_router_id;
  if v_org_id is null then raise exception 'ROUTER_NOT_FOUND_OR_NOT_ACCESSIBLE'; end if;
  if not private.has_org_role(v_org_id, array[
    'super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,
    'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role
  ]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'sampledAt',s.sampled_at,'activeSessions',s.active_sessions,'users',s.hotspot_users,
    'profiles',s.hotspot_profiles,'bytesIn',s.bytes_in,'bytesOut',s.bytes_out
  ) order by s.sampled_at asc),'[]'::jsonb) into v_rows
  from (select * from public.router_hotspot_snapshots
    where router_id=p_router_id and organization_id=v_org_id and sampled_at>=p_since
    order by sampled_at desc limit p_limit) s;
  return jsonb_build_object('routerId',p_router_id,'since',p_since,'samples',v_rows);
end;
$function$;
revoke all on function public.record_router_hotspot_snapshot(uuid,integer,integer,integer,bigint,bigint) from public,anon;
grant execute on function public.record_router_hotspot_snapshot(uuid,integer,integer,integer,bigint,bigint) to authenticated;
revoke all on function public.get_router_hotspot_history(uuid,timestamptz,integer) from public,anon;
grant execute on function public.get_router_hotspot_history(uuid,timestamptz,integer) to authenticated;
