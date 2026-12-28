-- SIB WiFi Manager — payment intents and idempotent credit top-ups.
-- Provider credentials and webhook verification stay in the trusted backend.
begin;

do $$ begin
  create type public.sib_payment_status as enum ('pending','processing','paid','failed','expired','refunded');
exception when duplicate_object then null; end $$;

create table if not exists public.payment_intents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  wallet_id uuid not null references public.credit_wallets(id) on delete restrict,
  purpose text not null check (purpose in ('credit_topup','installation','online_ticket')),
  provider text not null check (provider in ('orange_money','mtn_momo','chap_chap_pay','monerails','manual')),
  status public.sib_payment_status not null default 'pending',
  amount_gnf numeric(18,2) not null check (amount_gnf > 0),
  credits_to_add bigint not null default 0 check (credits_to_add >= 0),
  gnf_per_credit numeric(18,4),
  provider_reference text,
  idempotency_key text not null,
  checkout_url text,
  expires_at timestamptz,
  paid_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id,idempotency_key),
  check (
    (purpose = 'credit_topup' and credits_to_add > 0 and gnf_per_credit is not null and gnf_per_credit > 0)
    or purpose <> 'credit_topup'
  )
);

create unique index if not exists payment_intents_provider_reference_uq
  on public.payment_intents(provider,provider_reference)
  where provider_reference is not null;

create index if not exists payment_intents_wallet_created_idx
  on public.payment_intents(wallet_id,created_at desc);

create table if not exists public.payment_events (
  id bigint generated always as identity primary key,
  provider text not null,
  provider_event_id text not null,
  payment_intent_id uuid references public.payment_intents(id) on delete set null,
  event_type text not null,
  payload_digest text not null,
  processing_status text not null default 'received'
    check (processing_status in ('received','processed','rejected','duplicate')),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider,provider_event_id)
);

alter table public.payment_intents enable row level security;
alter table public.payment_events enable row level security;

create policy "payment_intents_select_scoped"
on public.payment_intents for select to authenticated
using (
  private.has_org_role(organization_id, array['super_admin','technician']::public.sib_member_role[])
  or exists (
    select 1 from public.credit_wallets w
    where w.id = wallet_id and (
      w.owner_user_id = (select auth.uid())
      or (w.owner_client_id is not null and private.can_access_client(w.owner_client_id))
    )
  )
);

create policy "payment_events_admin_select"
on public.payment_events for select to authenticated
using (
  exists (
    select 1 from public.payment_intents p
    where p.id = payment_intent_id
      and private.has_org_role(p.organization_id, array['super_admin']::public.sib_member_role[])
  )
);

revoke insert, update, delete on public.payment_intents from anon, authenticated;
revoke all on public.payment_events from anon, authenticated;
grant select on public.payment_intents to authenticated;
grant select on public.payment_events to authenticated;

create or replace function private.confirm_credit_topup(
  p_payment_intent_id uuid,
  p_provider_reference text,
  p_provider_event_id text,
  p_event_type text,
  p_payload_digest text,
  p_paid_amount_gnf numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.payment_intents%rowtype;
  v_event_id bigint;
  v_existing_event bigint;
  v_transaction_id uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED' using errcode = '42501';
  end if;
  if coalesce(length(trim(p_provider_reference)),0) = 0
     or coalesce(length(trim(p_provider_event_id)),0) = 0
     or coalesce(length(trim(p_payload_digest)),0) = 0 then
    raise exception 'PAYMENT_EVENT_FIELDS_REQUIRED' using errcode = '22023';
  end if;

  select * into v_intent
  from public.payment_intents
  where id = p_payment_intent_id
  for update;

  if not found then
    raise exception 'PAYMENT_INTENT_NOT_FOUND' using errcode = '22023';
  end if;
  if v_intent.purpose <> 'credit_topup' then
    raise exception 'PAYMENT_PURPOSE_NOT_TOPUP' using errcode = '22023';
  end if;
  if round(p_paid_amount_gnf,2) <> v_intent.amount_gnf then
    raise exception 'PAYMENT_AMOUNT_MISMATCH' using errcode = '22023';
  end if;
  if v_intent.provider_reference is not null
     and v_intent.provider_reference <> p_provider_reference then
    raise exception 'PAYMENT_REFERENCE_MISMATCH' using errcode = '22023';
  end if;

  select id into v_existing_event
  from public.payment_events
  where provider = v_intent.provider and provider_event_id = p_provider_event_id;

  if v_existing_event is not null then
    return jsonb_build_object('status','duplicate','payment_intent_id',v_intent.id);
  end if;

  insert into public.payment_events(
    provider,provider_event_id,payment_intent_id,event_type,payload_digest
  ) values (
    v_intent.provider,p_provider_event_id,v_intent.id,p_event_type,p_payload_digest
  ) returning id into v_event_id;

  if v_intent.status = 'paid' then
    update public.payment_events set processing_status='duplicate',processed_at=now()
    where id=v_event_id;
    return jsonb_build_object('status','already_paid','payment_intent_id',v_intent.id);
  end if;
  if v_intent.status <> 'pending' and v_intent.status <> 'processing' then
    update public.payment_events set processing_status='rejected',processed_at=now()
    where id=v_event_id;
    raise exception 'PAYMENT_INTENT_NOT_PAYABLE' using errcode = '55000';
  end if;

  update public.credit_wallets
  set balance_credits = balance_credits + v_intent.credits_to_add,
      updated_at = now()
  where id = v_intent.wallet_id
    and organization_id = v_intent.organization_id;

  if not found then
    raise exception 'PAYMENT_WALLET_NOT_FOUND' using errcode = '22023';
  end if;

  insert into public.credit_transactions(
    organization_id,wallet_id,transaction_type,credits_delta,
    gnf_per_credit,amount_gnf,idempotency_key,description,created_by
  ) values (
    v_intent.organization_id,v_intent.wallet_id,'topup',
    v_intent.credits_to_add,v_intent.gnf_per_credit,v_intent.amount_gnf,
    'payment-intent:' || v_intent.id::text,
    'Recharge de crédits confirmée — ' || v_intent.provider,
    v_intent.created_by
  ) returning id into v_transaction_id;

  update public.payment_intents
  set status='paid',provider_reference=p_provider_reference,paid_at=now(),updated_at=now()
  where id=v_intent.id;

  update public.payment_events set processing_status='processed',processed_at=now()
  where id=v_event_id;

  insert into public.audit_logs(
    organization_id,actor_user_id,action,entity_type,entity_id,metadata
  ) values (
    v_intent.organization_id,v_intent.created_by,'wallet.topup_paid',
    'payment_intent',v_intent.id::text,
    jsonb_build_object('provider',v_intent.provider,'provider_reference',p_provider_reference,
      'amount_gnf',v_intent.amount_gnf,'credits_added',v_intent.credits_to_add,
      'credit_transaction_id',v_transaction_id)
  );

  return jsonb_build_object(
    'status','paid','payment_intent_id',v_intent.id,
    'credit_transaction_id',v_transaction_id,
    'credits_added',v_intent.credits_to_add
  );
end;
$$;

revoke all on function private.confirm_credit_topup(uuid,text,text,text,text,numeric) from public,anon,authenticated;
grant execute on function private.confirm_credit_topup(uuid,text,text,text,text,numeric) to service_role;

commit;
