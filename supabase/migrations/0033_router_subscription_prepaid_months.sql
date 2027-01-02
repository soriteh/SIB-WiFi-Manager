-- Multi-month prepayment when registering a router.
-- The existing one-month registration remains the atomic base operation.
begin;

create or replace function private.register_router_with_subscription_months(
  p_organization_id uuid,
  p_client_id uuid,
  p_site_id uuid,
  p_payer_wallet_id uuid,
  p_display_name text,
  p_model text,
  p_idempotency_key text,
  p_months integer default 1
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_router_id uuid;
  v_subscription public.router_subscriptions%rowtype;
  v_wallet_balance bigint;
  v_rate numeric(18,4);
  v_target_end timestamptz;
  v_current_months integer;
  v_extra_months integer;
  v_extra_credits bigint;
  v_extra_tx uuid;
  v_extension_key text;
begin
  if p_months is null or p_months < 1 or p_months > 24 then
    raise exception 'INVALID_SUBSCRIPTION_MONTHS' using errcode = '22023';
  end if;

  -- This existing SECURITY DEFINER function validates actor, role, client,
  -- site, payer wallet, available balance and charges the first month.
  v_router_id := private.register_router_with_first_month(
    p_organization_id, p_client_id, p_site_id, p_payer_wallet_id,
    p_display_name, p_model, p_idempotency_key
  );

  select * into v_subscription
  from public.router_subscriptions
  where organization_id = p_organization_id and router_id = v_router_id
  for update;

  if not found or v_subscription.payer_wallet_id <> p_payer_wallet_id then
    raise exception 'ROUTER_SUBSCRIPTION_NOT_FOUND' using errcode = '55000';
  end if;

  v_target_end := v_subscription.period_start + make_interval(months => p_months);
  if v_subscription.period_end >= v_target_end then
    return v_router_id;
  end if;

  v_current_months :=
    extract(year from age(v_subscription.period_end, v_subscription.period_start))::integer * 12
    + extract(month from age(v_subscription.period_end, v_subscription.period_start))::integer;
  v_extra_months := greatest(0, p_months - v_current_months);
  if v_extra_months = 0 then
    return v_router_id;
  end if;

  v_extra_credits := v_subscription.monthly_credits * v_extra_months;

  select balance_credits into v_wallet_balance
  from public.credit_wallets
  where id = p_payer_wallet_id and organization_id = p_organization_id
  for update;

  if not found or v_wallet_balance < v_extra_credits then
    raise exception 'INSUFFICIENT_CREDITS' using errcode = 'P0001';
  end if;

  select gnf_per_credit into v_rate
  from public.exchange_rates
  where organization_id = p_organization_id and effective_from <= now()
  order by effective_from desc limit 1;

  if v_rate is null then
    raise exception 'BILLING_CONFIGURATION_MISSING' using errcode = '55000';
  end if;

  v_extension_key := p_idempotency_key || ':prepaid:' || p_months::text;
  insert into public.credit_transactions(
    organization_id, wallet_id, router_id, transaction_type, credits_delta,
    gnf_per_credit, amount_gnf, period_start, period_end, idempotency_key,
    description, created_by
  ) values (
    p_organization_id, p_payer_wallet_id, v_router_id, 'router_first_month',
    -v_extra_credits, v_rate, round(v_extra_credits * v_rate, 2),
    v_subscription.period_end, v_target_end, v_extension_key,
    'Prépaiement complémentaire abonnement routeur — ' || v_extra_months || ' mois',
    auth.uid()
  )
  on conflict (organization_id, idempotency_key) do nothing
  returning id into v_extra_tx;

  if v_extra_tx is not null then
    update public.credit_wallets
    set balance_credits = balance_credits - v_extra_credits, updated_at = now()
    where id = p_payer_wallet_id;
  end if;

  update public.router_subscriptions
  set period_end = v_target_end, updated_at = now()
  where id = v_subscription.id;

  update public.credit_transactions
  set period_end = v_target_end
  where id = v_subscription.first_month_transaction_id;

  insert into public.audit_logs(
    organization_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_organization_id, auth.uid(), 'router.subscription.prepaid',
    'router', v_router_id::text,
    jsonb_build_object('months', p_months, 'additional_months', v_extra_months,
      'additional_credits', v_extra_credits, 'period_end', v_target_end)
  );

  return v_router_id;
end;
$$;

revoke all on function private.register_router_with_subscription_months(uuid,uuid,uuid,uuid,text,text,text,integer) from public, anon;
grant execute on function private.register_router_with_subscription_months(uuid,uuid,uuid,uuid,text,text,text,integer) to authenticated;

create or replace function public.register_router_with_subscription_months(
  p_organization_id uuid,
  p_client_id uuid,
  p_site_id uuid,
  p_payer_wallet_id uuid,
  p_display_name text,
  p_model text,
  p_idempotency_key text,
  p_months integer default 1
) returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.register_router_with_subscription_months(
    p_organization_id, p_client_id, p_site_id, p_payer_wallet_id,
    p_display_name, p_model, p_idempotency_key, p_months
  );
$$;

revoke all on function public.register_router_with_subscription_months(uuid,uuid,uuid,uuid,text,text,text,integer) from public, anon;
grant execute on function public.register_router_with_subscription_months(uuid,uuid,uuid,uuid,text,text,text,integer) to authenticated;

commit;
