-- Enforce technician ownership of assigned client portfolios.
begin;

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
        private.has_org_role(c.organization_id, array['super_admin']::public.sib_member_role[])
        or (
          private.has_org_role(c.organization_id, array['technician']::public.sib_member_role[])
          and c.assigned_technician_id = auth.uid()
        )
        or exists (
          select 1 from public.client_users cu
          where cu.client_id = c.id and cu.user_id = auth.uid()
        )
      )
  );
$$;

create or replace function private.can_access_wallet(target_wallet uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.credit_wallets w
    where w.id = target_wallet
      and (
        w.owner_user_id = auth.uid()
        or (w.owner_client_id is not null and private.can_access_client(w.owner_client_id))
        or private.has_org_role(w.organization_id, array['super_admin']::public.sib_member_role[])
      )
  );
$$;

revoke all on function private.can_access_client(uuid) from public, anon;
revoke all on function private.can_access_wallet(uuid) from public, anon;
grant execute on function private.can_access_client(uuid) to authenticated;
grant execute on function private.can_access_wallet(uuid) to authenticated;

drop policy if exists "clients_update_technician" on public.clients;
create policy "clients_update_assigned_technician"
on public.clients for update to authenticated
using (
  private.has_org_role(organization_id, array['super_admin']::public.sib_member_role[])
  or (
    private.has_org_role(organization_id, array['technician']::public.sib_member_role[])
    and assigned_technician_id = (select auth.uid())
  )
)
with check (
  private.has_org_role(organization_id, array['super_admin']::public.sib_member_role[])
  or (
    private.has_org_role(organization_id, array['technician']::public.sib_member_role[])
    and assigned_technician_id = (select auth.uid())
  )
);

drop policy if exists "wallets_select_owner_or_tech" on public.credit_wallets;
create policy "wallets_select_scoped"
on public.credit_wallets for select to authenticated
using (private.can_access_wallet(id));

drop policy if exists "credit_transactions_select_scoped" on public.credit_transactions;
create policy "credit_transactions_select_scoped"
on public.credit_transactions for select to authenticated
using (
  private.has_org_role(organization_id, array['super_admin']::public.sib_member_role[])
  or private.can_access_wallet(wallet_id)
);

drop policy if exists "subscriptions_select_scoped" on public.router_subscriptions;
create policy "subscriptions_select_scoped"
on public.router_subscriptions for select to authenticated
using (
  private.has_org_role(organization_id, array['super_admin']::public.sib_member_role[])
  or exists (
    select 1 from public.routers r
    where r.id = router_id and private.can_access_client(r.client_id)
  )
);

drop policy if exists "tunnel_sessions_select_scoped" on public.tunnel_sessions;
create policy "tunnel_sessions_select_scoped"
on public.tunnel_sessions for select to authenticated
using (
  private.has_org_role(organization_id, array['super_admin']::public.sib_member_role[])
  or exists (
    select 1 from public.routers r
    where r.id = router_id and private.can_access_client(r.client_id)
  )
);

-- Defense in depth: even privileged registration cannot bind a router to a client
-- outside the technician's assigned portfolio.
create or replace function private.enforce_router_client_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.can_access_client(new.client_id) then
    raise exception 'CLIENT_NOT_ASSIGNED_TO_TECHNICIAN' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_router_client_assignment() from public, anon, authenticated;

drop trigger if exists enforce_router_client_assignment on public.routers;
create trigger enforce_router_client_assignment
before insert on public.routers
for each row execute function private.enforce_router_client_assignment();

commit;
