create or replace function public.record_router_hotspot_snapshot_worker(
  p_organization_id uuid,p_router_id uuid,p_active_sessions integer,
  p_hotspot_users integer,p_hotspot_profiles integer,p_bytes_in bigint,p_bytes_out bigint
) returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_last_sample timestamptz; v_snapshot public.router_hotspot_snapshots%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if p_active_sessions is null or p_active_sessions < 0 or p_active_sessions > 100000
     or p_hotspot_users is null or p_hotspot_users < 0 or p_hotspot_users > 1000000
     or p_hotspot_profiles is null or p_hotspot_profiles < 0 or p_hotspot_profiles > 10000
     or p_bytes_in is null or p_bytes_in < 0 or p_bytes_out is null or p_bytes_out < 0 then
    raise exception 'INVALID_HOTSPOT_SNAPSHOT';
  end if;
  if not exists(select 1 from public.routers r where r.id=p_router_id
    and r.organization_id=p_organization_id and r.tunnel_status='connected') then
    raise exception 'ROUTER_NOT_CONNECTED_OR_ORGANIZATION_MISMATCH';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_router_id::text,0));
  select s.sampled_at into v_last_sample from public.router_hotspot_snapshots s
    where s.router_id=p_router_id order by s.sampled_at desc limit 1;
  if v_last_sample is not null and v_last_sample > now()-interval '4 minutes' then
    return jsonb_build_object('recorded',false,'reason','SAMPLE_COOLDOWN');
  end if;
  insert into public.router_hotspot_snapshots
    (organization_id,router_id,active_sessions,hotspot_users,hotspot_profiles,bytes_in,bytes_out)
  values (p_organization_id,p_router_id,p_active_sessions,p_hotspot_users,p_hotspot_profiles,p_bytes_in,p_bytes_out)
  returning * into v_snapshot;
  return jsonb_build_object('recorded',true,'sampledAt',v_snapshot.sampled_at);
end;
$function$;
revoke all on function public.record_router_hotspot_snapshot_worker(uuid,uuid,integer,integer,integer,bigint,bigint) from public,anon,authenticated;
grant execute on function public.record_router_hotspot_snapshot_worker(uuid,uuid,integer,integer,integer,bigint,bigint) to service_role;
