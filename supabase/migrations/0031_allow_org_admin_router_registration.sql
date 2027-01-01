do $migration$
declare v_definition text; v_updated text;
begin
 select pg_get_functiondef('private.register_router_with_first_month(uuid,uuid,uuid,uuid,text,text,text)'::regprocedure) into v_definition;
 v_updated := replace(v_definition,'v_role not in (''super_admin'',''technician'')','v_role not in (''super_admin'',''technician'',''organization_admin'')');
 if v_updated = v_definition then raise exception 'Expected permission clause was not found; migration stopped safely.'; end if;
 execute v_updated;
end;
$migration$;