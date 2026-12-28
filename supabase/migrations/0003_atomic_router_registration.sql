-- Atomic router registration: charge the first subscription month at creation time.
-- VPN tunnel provisioning remains an independent workflow.
begin;

alter table public.organizations
  add column if not exists router_monthly_credits bigint not null default 1000
  check (router_monthly_credits > 0);

drop policy if exists "routers_insert_technician" on public.routers;

-- No direct client insert or privileged status mutation on routers.
revoke insert, update, delete on public.routers from anon, authenticated;
grant select on public.routers to authenticated;
grant update (display_name, model, routeros_version) on public.routers to authenticated;

create or replace function private.register_router_with_first_month(
  p_organization_id uuid,
  p_client_id uuid,
  p_site_id uuid,
  p_payer_wallet_id uuid,
  p_display_name text,
  p_model text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.sib_member_role;
  v_monthly_credits bigint;
  v_balance bigint;
  v_rate numeric(18,4);
  v_router_id uuid;
  v_transaction_id uuid;
  v_existing_router uuid;
  v_period_start timestamptz := now();
  v_period_end timestamptz := now() + interval '1 month';
  v_wallet_owner_user uuid;
  v_wallet_owner_client uuid;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  if coalesce(length(trim(p_display_name)), 0) < 2 then
    raise exception 'ROUTER_NAME_REQUIRED' using errcode = '22023';
  end if;

  if coalesce(length(trim(p_idempotency_key)), 0) < 12 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_idempotency_key, 0));

  select ct.router_id into v_existing_router
  from public.credit_transactions ct
  where ct.organization_id = p_organization_id
    and ct.idempotency_key = p_idempotency_key;

  if v_existing_router is not null then
    return v_existing_router;
  end if;

  select m.role into v_role
  from public.organization_members m
  where m.organization_id = p_organization_id
    and m.user_id = v_actor
    and m.is_active = true;

  if v_role is null or v_role not in ('super_admin','technician') then
    raise exception 'TECHNICIAN_PERMISSION_REQUIRED' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.clients c
    where c.id = p_client_id and c.organization_id = p_organization_id
  ) then
    raise exception 'CLIENT_NOT_FOUND' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.sites s
    where s.id = p_site_id
      and s.client_id = p_client_id
      and s.organization_id = p_organization_id
  ) then
    raise exception 'SITE_CLIENT_MISMATCH' using errcode = '22023';
  end if;

  select w.owner_user_id, w.owner_client_id, w.balance_credits
  into v_wallet_owner_user, v_wallet_owner_client, v_balance
  from public.credit_wallets w
  where w.id = p_payer_wallet_id
    and w.organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'PAYER_WALLET_NOT_FOUND' using errcode = '22023';
  end if;

  if v_wallet_owner_user is distinct from v_actor
     and v_wallet_owner_client is distinct from p_client_id then
    raise exception 'PAYER_WALLET_NOT_AUTHORIZED' using errcode = '42501';
  end if;

  select o.router_monthly_credits into v_monthly_credits
  from public.organizations o
  where o.id = p_organization_id;

  select er.gnf_per_credit into v_rate
  from public.exchange_rates er
  where er.organization_id = p_organization_id
    and er.effective_from <= now()
  order by er.effective_from desc
  limit 1;

  if v_monthly_credits is null or v_rate is null then
    raise exception 'BILLING_CONFIGURATION_MISSING' using errcode = '55000';
  end if;

  if v_balance < v_monthly_credits then
    raise exception 'INSUFFICIENT_CREDITS' using errcode = 'P0001';
  end if;

  insert into public.routers (
    organization_id, client_id, site_id, created_by, payer_wallet_id,
    display_name, model, subscription_status, tunnel_status, hotspot_status
  ) values (
    p_organization_id, p_client_id, p_site_id, v_actor, p_payer_wallet_id,
    trim(p_display_name), nullif(trim(coalesce(p_model,'')), ''),
    'active', 'not_configured', 'not_installed'
  )
  returning id into v_router_id;

  insert into public.credit_transactions (
    organization_id, wallet_id, router_id, transaction_type, credits_delta,
    gnf_per_credit, amount_gnf, period_start, period_end, idempotency_key,
    description, created_by
  ) values (
    p_organization_id, p_payer_wallet_id, v_router_id, 'router_first_month',
    -v_monthly_credits, v_rate, round(v_monthly_credits * v_rate, 2),
    v_period_start, v_period_end, p_idempotency_key,
    'Premier mois d’abonnement — enregistrement du routeur', v_actor
  )
  returning id into v_transaction_id;

  update public.credit_wallets
  set balance_credits = balance_credits - v_monthly_credits,
      updated_at = now()
  where id = p_payer_wallet_id;

  insert into public.router_subscriptions (
    organization_id, router_id, payer_wallet_id, status, monthly_credits,
    period_start, period_end, first_month_transaction_id
  ) values (
    p_organization_id, v_router_id, p_payer_wallet_id, 'active',
    v_monthly_credits, v_period_start, v_period_end, v_transaction_id
  );

  insert into public.audit_logs (
    organization_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_organization_id, v_actor, 'router.registered_and_billed', 'router',
    v_router_id::text,
    jsonb_build_object(
      'client_id', p_client_id,
      'site_id', p_site_id,
      'payer_wallet_id', p_payer_wallet_id,
      'credits_charged', v_monthly_credits,
      'gnf_per_credit', v_rate,
      'amount_gnf', round(v_monthly_credits * v_rate, 2),
      'period_start', v_period_start,
      'period_end', v_period_end
    )
  );

  return v_router_id;
end;
$$;

revoke all on function private.register_router_with_first_month(uuid,uuid,uuid,uuid,text,text,text) from public, anon;
grant execute on function private.register_router_with_first_month(uuid,uuid,uuid,uuid,text,text,text) to authenticated;

-- Exposed RPC is SECURITY INVOKER; privileged work stays in the non-exposed private schema.
create or replace function public.register_router_with_first_month(
  p_organization_id uuid,
  p_client_id uuid,
  p_site_id uuid,
  p_payer_wallet_id uuid,
  p_display_name text,
  p_model text,
  p_idempotency_key text
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.register_router_with_first_month(
    p_organization_id, p_client_id, p_site_id, p_payer_wallet_id,
    p_display_name, p_model, p_idempotency_key
  );
$$;

revoke all on function public.register_router_with_first_month(uuid,uuid,uuid,uuid,text,text,text) from public, anon;
grant execute on function public.register_router_with_first_month(uuid,uuid,uuid,uuid,text,text,text) to authenticated;

commit;
