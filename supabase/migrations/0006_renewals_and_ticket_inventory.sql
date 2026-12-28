-- Phase 4: subscription renewals and secure ticket inventory.
begin;

grant usage on schema private to service_role;


-- Public invoker wrapper lets the trusted backend call the private payment routine
-- through the Supabase Data API without exposing the private schema.
create or replace function public.confirm_credit_topup(
  p_payment_intent_id uuid,
  p_provider_reference text,
  p_provider_event_id text,
  p_event_type text,
  p_payload_digest text,
  p_paid_amount_gnf numeric
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.confirm_credit_topup(
    p_payment_intent_id,p_provider_reference,p_provider_event_id,
    p_event_type,p_payload_digest,p_paid_amount_gnf
  );
$$;
revoke all on function public.confirm_credit_topup(uuid,text,text,text,text,numeric) from public,anon,authenticated;
grant execute on function public.confirm_credit_topup(uuid,text,text,text,text,numeric) to service_role;

-- A trusted scheduled worker calls this function. No direct cron.job writes.
create or replace function private.process_due_router_renewals(p_grace_days integer default 3)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub record;
  v_balance bigint;
  v_rate numeric(18,4);
  v_tx uuid;
  v_processed integer := 0;
  v_renewed integer := 0;
  v_grace integer := 0;
  v_suspended integer := 0;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_key text;
begin
  if p_grace_days < 0 or p_grace_days > 30 then
    raise exception 'INVALID_GRACE_DAYS' using errcode = '22023';
  end if;

  for v_sub in
    select s.id, s.organization_id, s.router_id, s.payer_wallet_id,
           s.monthly_credits, s.period_end, s.status
    from public.router_subscriptions s
    where s.status in ('active','grace') and s.period_end <= now()
    order by s.period_end
    limit 500
    for update of s skip locked
  loop
    v_processed := v_processed + 1;
    v_period_start := v_sub.period_end;
    v_period_end := v_sub.period_end + interval '1 month';
    v_key := 'renewal:' || v_sub.id::text || ':' || extract(epoch from v_period_start)::bigint::text;

    select w.balance_credits into v_balance
    from public.credit_wallets w
    where w.id = v_sub.payer_wallet_id and w.organization_id = v_sub.organization_id
    for update;

    select er.gnf_per_credit into v_rate
    from public.exchange_rates er
    where er.organization_id = v_sub.organization_id and er.effective_from <= now()
    order by er.effective_from desc limit 1;

    if v_balance is not null and v_rate is not null and v_balance >= v_sub.monthly_credits then
      insert into public.credit_transactions(
        organization_id,wallet_id,router_id,transaction_type,credits_delta,
        gnf_per_credit,amount_gnf,period_start,period_end,idempotency_key,description
      ) values (
        v_sub.organization_id,v_sub.payer_wallet_id,v_sub.router_id,
        'router_renewal',-v_sub.monthly_credits,v_rate,
        round(v_sub.monthly_credits * v_rate,2),v_period_start,v_period_end,
        v_key,'Renouvellement automatique abonnement routeur'
      ) on conflict (organization_id,idempotency_key) do nothing
      returning id into v_tx;

      if v_tx is not null then
        update public.credit_wallets
        set balance_credits = balance_credits - v_sub.monthly_credits, updated_at = now()
        where id = v_sub.payer_wallet_id;
        update public.router_subscriptions
        set status='active',period_start=v_period_start,period_end=v_period_end,updated_at=now()
        where id=v_sub.id;
        update public.routers set subscription_status='active',updated_at=now()
        where id=v_sub.router_id;
        v_renewed := v_renewed + 1;
      end if;
    elsif now() <= v_sub.period_end + make_interval(days => p_grace_days) then
      update public.router_subscriptions set status='grace',updated_at=now() where id=v_sub.id;
      update public.routers set subscription_status='grace',updated_at=now() where id=v_sub.router_id;
      v_grace := v_grace + 1;
    else
      update public.router_subscriptions set status='suspended',updated_at=now() where id=v_sub.id;
      update public.routers set subscription_status='suspended',updated_at=now() where id=v_sub.router_id;
      v_suspended := v_suspended + 1;
    end if;
  end loop;

  return jsonb_build_object('processed',v_processed,'renewed',v_renewed,'in_grace',v_grace,'suspended',v_suspended);
end;
$$;

revoke all on function private.process_due_router_renewals(integer) from public,anon,authenticated;
grant execute on function private.process_due_router_renewals(integer) to service_role;

-- Exposed RPC wrapper is invoker-only and callable exclusively by service_role.
create or replace function public.process_due_router_renewals(p_grace_days integer default 3)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select private.process_due_router_renewals(p_grace_days); $$;
revoke all on function public.process_due_router_renewals(integer) from public,anon,authenticated;
grant execute on function public.process_due_router_renewals(integer) to service_role;

create table if not exists public.ticket_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete restrict,
  router_id uuid not null references public.routers(id) on delete restrict,
  label text not null,
  ticket_count integer not null check (ticket_count between 1 and 1000),
  duration_seconds bigint,
  data_limit_bytes bigint,
  price_gnf numeric(18,2) not null default 0 check (price_gnf >= 0),
  batch_type text not null default 'physical' check (batch_type in ('physical','online')),
  status text not null default 'generated' check (status in ('generated','partially_sold','sold_out','cancelled')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (duration_seconds is null or duration_seconds > 0),
  check (data_limit_bytes is null or data_limit_bytes > 0)
);

create table if not exists public.wifi_tickets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  batch_id uuid not null references public.ticket_batches(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete restrict,
  voucher_code text not null,
  username text not null,
  password_hash text not null,
  password_ciphertext text not null,
  status text not null default 'available'
    check (status in ('available','reserved','sold','active','used','expired','revoked')),
  price_gnf numeric(18,2) not null check (price_gnf >= 0),
  duration_seconds bigint,
  data_limit_bytes bigint,
  sold_at timestamptz,
  activated_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id,voucher_code),
  unique (router_id,username)
);

create index if not exists wifi_tickets_batch_status_idx on public.wifi_tickets(batch_id,status);
create index if not exists wifi_tickets_router_status_idx on public.wifi_tickets(router_id,status);

alter table public.ticket_batches enable row level security;
alter table public.wifi_tickets enable row level security;

create policy "ticket_batches_select_scoped"
on public.ticket_batches for select to authenticated
using (
  private.has_org_role(organization_id,array['super_admin']::public.sib_member_role[])
  or (private.has_org_role(organization_id,array['technician']::public.sib_member_role[]) and private.can_access_client(client_id))
  or exists (select 1 from public.client_users cu where cu.client_id=client_id and cu.user_id=(select auth.uid()))
);

create policy "wifi_tickets_select_scoped"
on public.wifi_tickets for select to authenticated
using (
  private.has_org_role(organization_id,array['super_admin']::public.sib_member_role[])
  or exists (
    select 1 from public.ticket_batches b
    where b.id=batch_id and (
      private.has_org_role(b.organization_id,array['super_admin']::public.sib_member_role[])
      or (private.has_org_role(b.organization_id,array['technician']::public.sib_member_role[]) and private.can_access_client(b.client_id))
      or exists (select 1 from public.client_users cu where cu.client_id=b.client_id and cu.user_id=(select auth.uid()))
    )
  )
);

revoke insert,update,delete on public.ticket_batches from anon,authenticated;
revoke insert,update,delete on public.wifi_tickets from anon,authenticated;
grant select on public.ticket_batches,public.wifi_tickets to authenticated;

create or replace function private.create_ticket_batch(p_batch jsonb,p_tickets jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch_id uuid;
  v_ticket_count integer;
  v_org uuid := (p_batch->>'organization_id')::uuid;
  v_client uuid := (p_batch->>'client_id')::uuid;
  v_site uuid := (p_batch->>'site_id')::uuid;
  v_router uuid := (p_batch->>'router_id')::uuid;
begin
  if jsonb_typeof(p_tickets) <> 'array' then
    raise exception 'TICKETS_MUST_BE_ARRAY' using errcode = '22023';
  end if;
  v_ticket_count := jsonb_array_length(p_tickets);
  if v_ticket_count < 1 or v_ticket_count > 1000 then
    raise exception 'TICKET_COUNT_OUT_OF_RANGE' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.routers r
    where r.id=v_router and r.organization_id=v_org and r.client_id=v_client
      and r.site_id=v_site and r.subscription_status='active'
  ) then
    raise exception 'ACTIVE_ROUTER_REQUIRED' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.sites s
    where s.id=v_site and s.client_id=v_client and s.organization_id=v_org
  ) then
    raise exception 'SITE_CLIENT_MISMATCH' using errcode = '22023';
  end if;

  insert into public.ticket_batches(
    organization_id,client_id,site_id,router_id,label,ticket_count,
    duration_seconds,data_limit_bytes,price_gnf,batch_type,created_by
  ) values (
    v_org,v_client,v_site,v_router,
    coalesce(nullif(p_batch->>'label',''),'Lot de tickets'),
    v_ticket_count,nullif(p_batch->>'duration_seconds','')::bigint,
    nullif(p_batch->>'data_limit_bytes','')::bigint,
    (p_batch->>'price_gnf')::numeric,coalesce(p_batch->>'batch_type','physical'),
    nullif(p_batch->>'created_by','')::uuid
  ) returning id into v_batch_id;

  insert into public.wifi_tickets(
    organization_id,batch_id,router_id,voucher_code,username,password_hash,
    password_ciphertext,status,price_gnf,duration_seconds,data_limit_bytes
  )
  select v_org,v_batch_id,v_router,x->>'voucher_code',x->>'username',
    x->>'password_hash',x->>'password_ciphertext','available',
    coalesce((x->>'price_gnf')::numeric,(p_batch->>'price_gnf')::numeric),
    nullif(x->>'duration_seconds','')::bigint,nullif(x->>'data_limit_bytes','')::bigint
  from jsonb_array_elements(p_tickets) x;

  return v_batch_id;
end;
$$;

revoke all on function private.create_ticket_batch(jsonb,jsonb) from public,anon,authenticated;
grant execute on function private.create_ticket_batch(jsonb,jsonb) to service_role;

create or replace function public.create_ticket_batch(p_batch jsonb,p_tickets jsonb)
returns uuid
language sql
security invoker
set search_path = ''
as $$ select private.create_ticket_batch(p_batch,p_tickets); $$;
revoke all on function public.create_ticket_batch(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_ticket_batch(jsonb,jsonb) to service_role;

commit;
