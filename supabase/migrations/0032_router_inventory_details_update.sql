create or replace function public.update_router_inventory_details(
 p_organization_id uuid,p_router_id uuid,p_display_name text,p_model text default null,
 p_routeros_version text default null,p_serial_number text default null
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
begin
 if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED'; end if;
 if not private.has_org_role(p_organization_id,array['super_admin'::public.sib_member_role,'organization_admin'::public.sib_member_role,'technician'::public.sib_member_role]) then raise exception 'ORGANIZATION_ACCESS_REQUIRED'; end if;
 if length(trim(coalesce(p_display_name,'')))<2 or length(p_display_name)>120 then raise exception 'INVALID_ROUTER_NAME'; end if;
 if p_model is not null and length(p_model)>120 then raise exception 'INVALID_ROUTER_MODEL'; end if;
 if p_routeros_version is not null and length(p_routeros_version)>60 then raise exception 'INVALID_ROUTEROS_VERSION'; end if;
 if p_serial_number is not null and length(p_serial_number)>120 then raise exception 'INVALID_ROUTER_SERIAL'; end if;
 update public.routers set display_name=trim(p_display_name),model=nullif(trim(coalesce(p_model,'')),''),routeros_version=nullif(trim(coalesce(p_routeros_version,'')),''),serial_number=nullif(trim(coalesce(p_serial_number,'')),''),updated_at=now()
 where id=p_router_id and organization_id=p_organization_id;
 if not found then raise exception 'ROUTER_NOT_FOUND'; end if;
 insert into public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(p_organization_id,auth.uid(),'router.inventory_details_updated','router',p_router_id::text,
 jsonb_build_object('display_name',trim(p_display_name),'model',p_model,'routeros_version',p_routeros_version,'serial_number',p_serial_number));
 return jsonb_build_object('ok',true,'routerId',p_router_id);
end;$function$;
revoke all on function public.update_router_inventory_details(uuid,uuid,text,text,text,text) from public,anon;
grant execute on function public.update_router_inventory_details(uuid,uuid,text,text,text,text) to authenticated;