-- Harden tenant isolation and role-based access for SIB WiFi Manager.
begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create or replace function private.has_org_role(target_org uuid, allowed_roles public.sib_member_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.organization_members m
    where m.organization_id = target_org
      and m.user_id = auth.uid()
      and m.is_active = true
      and m.role = any(allowed_roles)
  );
$$;

create or replace function private.can_access_client(target_client uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.clients c
    where c.id = target_client
      and (
        private.has_org_role(c.organization_id, array['super_admin','technician']::public.sib_member_role[])
        or exists (
          select 1 from public.client_users cu
          where cu.client_id = c.id and cu.user_id = auth.uid()
        )
      )
  );
$$;

revoke all on function private.has_org_role(uuid, public.sib_member_role[]) from public, anon;
revoke all on function private.can_access_client(uuid) from public, anon;
grant execute on function private.has_org_role(uuid, public.sib_member_role[]) to authenticated;
grant execute on function private.can_access_client(uuid) to authenticated;

-- Remove the original broad membership helper from the exposed public schema.
drop policy if exists "organizations_select_member" on public.organizations;
drop policy if exists "members_select_org" on public.organization_members;
drop policy if exists "clients_select_org" on public.clients;
drop policy if exists "clients_insert_org" on public.clients;
drop policy if exists "clients_update_org" on public.clients;
drop policy if exists "client_users_select_org" on public.client_users;
drop policy if exists "sites_select_org" on public.sites;
drop policy if exists "sites_insert_org" on public.sites;
drop policy if exists "sites_update_org" on public.sites;
drop policy if exists "wallets_select_org" on public.credit_wallets;
drop policy if exists "rates_select_org" on public.exchange_rates;
drop policy if exists "routers_select_org" on public.routers;
drop policy if exists "routers_insert_org" on public.routers;
drop policy if exists "routers_update_org" on public.routers;
drop policy if exists "credit_transactions_select_org" on public.credit_transactions;
drop policy if exists "subscriptions_select_org" on public.router_subscriptions;
drop policy if exists "tunnel_sessions_select_org" on public.tunnel_sessions;
drop policy if exists "installations_select_org" on public.installations;
drop policy if exists "installations_insert_org" on public.installations;
drop policy if exists "installations_update_org" on public.installations;
drop policy if exists "audit_logs_select_org" on public.audit_logs;

drop function if exists public.is_org_member(uuid);
drop function if exists private.is_org_member(uuid);

-- Organization visibility: technicians/admins see the workspace; clients see only
-- organizations in which they are explicitly members.
create policy "organizations_select_member"
on public.organizations for select to authenticated
using (
  exists (
    select 1 from public.organization_members m
    where m.organization_id = id
      and m.user_id = (select auth.uid())
      and m.is_active = true
  )
);

create policy "members_select_self_or_admin"
on public.organization_members for select to authenticated
using (
  user_id = (select auth.uid())
  or private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
);

create policy "clients_select_scoped"
on public.clients for select to authenticated
using (private.can_access_client(id));

create policy "clients_insert_technician"
on public.clients for insert to authenticated
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and (assigned_technician_id is null or assigned_technician_id = (select auth.uid())
       or private.has_org_role(organization_id, array['super_admin']::public.sib_member_role[]))
);

create policy "clients_update_technician"
on public.clients for update to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
)
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
);

create policy "client_users_select_scoped"
on public.client_users for select to authenticated
using (
  user_id = (select auth.uid())
  or private.can_access_client(client_id)
);

create policy "sites_select_scoped"
on public.sites for select to authenticated
using (private.can_access_client(client_id));

create policy "sites_insert_technician"
on public.sites for insert to authenticated
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
);

create policy "sites_update_technician"
on public.sites for update to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
)
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
);

create policy "wallets_select_owner_or_tech"
on public.credit_wallets for select to authenticated
using (
  owner_user_id = (select auth.uid())
  or (owner_client_id is not null and private.can_access_client(owner_client_id))
  or private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
);

create policy "rates_select_tech_admin"
on public.exchange_rates for select to authenticated
using (private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[]));

create policy "routers_select_scoped"
on public.routers for select to authenticated
using (
  private.can_access_client(client_id)
  and private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  or (
    private.can_access_client(client_id)
    and exists (select 1 from public.client_users cu where cu.client_id = client_id and cu.user_id = (select auth.uid()))
  )
);

create policy "routers_insert_technician"
on public.routers for insert to authenticated
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
  and exists (
    select 1 from public.sites s
    where s.id = site_id and s.client_id = routers.client_id and s.organization_id = routers.organization_id
  )
);

create policy "routers_update_technician"
on public.routers for update to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
)
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
);

create policy "credit_transactions_select_scoped"
on public.credit_transactions for select to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  or exists (
    select 1 from public.routers r
    where r.id = router_id and private.can_access_client(r.client_id)
  )
);

create policy "subscriptions_select_scoped"
on public.router_subscriptions for select to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  or exists (
    select 1 from public.routers r
    where r.id = router_id and private.can_access_client(r.client_id)
  )
);

create policy "tunnel_sessions_select_scoped"
on public.tunnel_sessions for select to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  or exists (
    select 1 from public.routers r
    where r.id = router_id and private.can_access_client(r.client_id)
  )
);

create policy "installations_select_scoped"
on public.installations for select to authenticated
using (private.can_access_client(client_id));

create policy "installations_insert_technician"
on public.installations for insert to authenticated
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
);

create policy "installations_update_technician"
on public.installations for update to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
)
with check (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  and private.can_access_client(client_id)
);

create policy "audit_logs_select_admin"
on public.audit_logs for select to authenticated
using (private.has_org_role(organization_id, array['super_admin']::public.sib_member_role[]));

commit;
