create table if not exists public.router_maintenance_jobs (
 id bigint generated always as identity primary key,
 organization_id uuid not null references public.organizations(id) on delete cascade,
 router_id uuid not null references public.routers(id) on delete cascade,
 title text not null check(length(trim(title)) between 3 and 120),
 description text check(description is null or length(description)<=2000),
 priority text not null default 'normal' check(priority in ('low','normal','high','critical')),
 status text not null default 'scheduled' check(status in ('scheduled','in_progress','completed','cancelled')),
 scheduled_at timestamptz not null,
 assigned_to uuid references auth.users(id) on delete set null,
 started_at timestamptz, completed_at timestamptz,
 resolution_note text check(resolution_note is null or length(resolution_note)<=2000),
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(status<>'completed' or completed_at is not null)
);
create index if not exists router_maintenance_org_schedule_idx on public.router_maintenance_jobs(organization_id,scheduled_at desc);
create index if not exists router_maintenance_router_idx on public.router_maintenance_jobs(router_id,scheduled_at desc);
alter table public.router_maintenance_jobs enable row level security;
revoke all on public.router_maintenance_jobs from anon,authenticated;

create or replace function public.get_org_router_maintenance(p_organization_id uuid,p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_rows jsonb;
begin
 if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
 if p_limit<1 or p_limit>200 then raise exception 'INVALID_MAINTENANCE_LIMIT'; end if;
 if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,'technician'::public.sib_member_role,'client'::public.sib_member_role,'reseller'::public.sib_member_role]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'routerId',m.router_id,'routerName',r.display_name,'title',m.title,'description',m.description,'priority',m.priority,'status',m.status,'scheduledAt',m.scheduled_at,'assignedTo',m.assigned_to,'startedAt',m.started_at,'completedAt',m.completed_at,'resolutionNote',m.resolution_note,'createdAt',m.created_at) order by m.scheduled_at desc),'[]'::jsonb)
 into v_rows from (select * from public.router_maintenance_jobs where organization_id=p_organization_id order by scheduled_at desc limit p_limit) m join public.routers r on r.id=m.router_id;
 return jsonb_build_object('organizationId',p_organization_id,'jobs',v_rows);
end;$function$;

create or replace function public.create_router_maintenance(p_organization_id uuid,p_router_id uuid,p_title text,p_description text,p_priority text,p_scheduled_at timestamptz,p_assigned_to uuid default null)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_id bigint;
begin
 if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
 if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,'technician'::public.sib_member_role]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
 if length(trim(coalesce(p_title,'')))<3 or length(p_title)>120 then raise exception 'INVALID_MAINTENANCE_TITLE'; end if;
 if p_priority not in ('low','normal','high','critical') then raise exception 'INVALID_MAINTENANCE_PRIORITY'; end if;
 if p_scheduled_at<now()-interval '1 minute' then raise exception 'MAINTENANCE_DATE_IN_PAST'; end if;
 if not exists(select 1 from public.routers where id=p_router_id and organization_id=p_organization_id) then raise exception 'ROUTER_NOT_FOUND'; end if;
 if p_assigned_to is not null and not exists(select 1 from public.organization_members where organization_id=p_organization_id and user_id=p_assigned_to and is_active and role in ('technician'::public.sib_member_role,'organization_admin'::public.sib_member_role,'super_admin'::public.sib_member_role)) then raise exception 'INVALID_ASSIGNEE'; end if;
 insert into public.router_maintenance_jobs(organization_id,router_id,title,description,priority,scheduled_at,assigned_to,created_by) values(p_organization_id,p_router_id,trim(p_title),nullif(trim(coalesce(p_description,'')),''),p_priority,p_scheduled_at,p_assigned_to,auth.uid()) returning id into v_id;
 return jsonb_build_object('ok',true,'id',v_id);
end;$function$;

create or replace function public.update_router_maintenance(p_organization_id uuid,p_job_id bigint,p_action text,p_note text default null)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_job public.router_maintenance_jobs%rowtype;
begin
 if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
 if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,'technician'::public.sib_member_role]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
 select * into v_job from public.router_maintenance_jobs where id=p_job_id and organization_id=p_organization_id for update;
 if not found then raise exception 'MAINTENANCE_NOT_FOUND'; end if;
 if p_action='start' then
  if v_job.status not in ('scheduled','in_progress') then raise exception 'INVALID_MAINTENANCE_STATE'; end if;
  if v_job.assigned_to is not null and v_job.assigned_to<>auth.uid() and not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role]) then raise exception 'MAINTENANCE_NOT_ASSIGNED_TO_USER'; end if;
  update public.router_maintenance_jobs set status='in_progress',started_at=coalesce(started_at,now()),updated_at=now() where id=p_job_id;
 elsif p_action='complete' then
  if length(trim(coalesce(p_note,'')))<3 then raise exception 'MAINTENANCE_RESOLUTION_REQUIRED'; end if;
  update public.router_maintenance_jobs set status='completed',completed_at=now(),resolution_note=trim(p_note),updated_at=now() where id=p_job_id and status='in_progress';
  if not found then raise exception 'MAINTENANCE_MUST_BE_IN_PROGRESS'; end if;
 elsif p_action='cancel' then
  if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role]) then raise exception 'MAINTENANCE_CANCEL_FORBIDDEN'; end if;
  update public.router_maintenance_jobs set status='cancelled',updated_at=now() where id=p_job_id and status in ('scheduled','in_progress');
 else raise exception 'INVALID_MAINTENANCE_ACTION'; end if;
 return jsonb_build_object('ok',true,'jobId',p_job_id,'action',p_action);
end;$function$;

revoke all on function public.get_org_router_maintenance(uuid,integer) from public,anon;
revoke all on function public.create_router_maintenance(uuid,uuid,text,text,text,timestamptz,uuid) from public,anon;
revoke all on function public.update_router_maintenance(uuid,bigint,text,text) from public,anon;
grant execute on function public.get_org_router_maintenance(uuid,integer) to authenticated;
grant execute on function public.create_router_maintenance(uuid,uuid,text,text,text,timestamptz,uuid) to authenticated;
grant execute on function public.update_router_maintenance(uuid,bigint,text,text) to authenticated;