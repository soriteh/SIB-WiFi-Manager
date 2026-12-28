-- Phase 5: online Wi-Fi ticket catalogue and direct-purchase orders.
begin;

alter table public.payment_intents
  alter column wallet_id drop not null;

alter table public.payment_intents
  add column if not exists ticket_order_id uuid;

create table if not exists public.wifi_ticket_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete restrict,
  router_id uuid not null references public.routers(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 100),
  description text,
  price_gnf numeric(18,2) not null check (price_gnf > 0),
  duration_seconds bigint,
  data_limit_bytes bigint,
  is_active boolean not null default true,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (duration_seconds is null or duration_seconds > 0),
  check (data_limit_bytes is null or data_limit_bytes > 0)
);

create table if not exists public.wifi_ticket_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  plan_id uuid not null references public.wifi_ticket_plans(id) on delete restrict,
  client_id uuid not null references public.clients(id) on delete restrict,
  site_id uuid not null references public.sites(id) on delete restrict,
  router_id uuid not null references public.routers(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 20),
  unit_price_gnf numeric(18,2) not null check (unit_price_gnf > 0),
  total_amount_gnf numeric(18,2) not null check (total_amount_gnf > 0),
  buyer_name text,
  buyer_phone text not null check (length(trim(buyer_phone)) between 6 and 30),
  buyer_email text,
  status text not null default 'pending_payment'
    check (status in ('pending_payment','paid','fulfilled','failed','expired','refunded')),
  payment_intent_id uuid unique references public.payment_intents(id) on delete restrict,
  idempotency_key text not null,
  fulfilled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.payment_intents
  add constraint payment_intents_ticket_order_fk
  foreign key (ticket_order_id) references public.wifi_ticket_orders(id) on delete restrict;

alter table public.payment_intents
  add constraint payment_intents_purpose_link_check
  check (
    (purpose = 'credit_topup' and wallet_id is not null and credits_to_add > 0)
    or (purpose = 'online_ticket' and wallet_id is null and ticket_order_id is not null)
    or (purpose not in ('credit_topup','online_ticket'))
  );

create unique index if not exists payment_intents_ticket_order_uq
  on public.payment_intents(ticket_order_id) where ticket_order_id is not null;

create index if not exists wifi_ticket_plans_public_idx
  on public.wifi_ticket_plans(organization_id,client_id,is_active,display_order);
create unique index if not exists wifi_ticket_orders_idempotency_uq\n  on public.wifi_ticket_orders(organization_id,idempotency_key);\ncreate index if not exists wifi_ticket_orders_status_created_idx
  on public.wifi_ticket_orders(status,created_at);

alter table public.wifi_ticket_plans enable row level security;
alter table public.wifi_ticket_orders enable row level security;

create policy "wifi_ticket_plans_read_active"
on public.wifi_ticket_plans for select to anon,authenticated
using (is_active = true);

create policy "wifi_ticket_orders_select_scoped"
on public.wifi_ticket_orders for select to authenticated
using (
  private.has_org_role(organization_id,array['super_admin']::public.sib_member_role[])
  or (private.has_org_role(organization_id,array['technician']::public.sib_member_role[]) and private.can_access_client(client_id))
  or exists (select 1 from public.client_users cu where cu.client_id=client_id and cu.user_id=(select auth.uid()))
);

revoke insert,update,delete on public.wifi_ticket_plans from anon,authenticated;
revoke insert,update,delete on public.wifi_ticket_orders from anon,authenticated;
grant select on public.wifi_ticket_plans to anon,authenticated;
grant select on public.wifi_ticket_orders to authenticated;

create or replace function private.create_online_ticket_order(
  p_plan_id uuid,
  p_quantity integer,
  p_buyer_name text,
  p_buyer_phone text,
  p_buyer_email text,
  p_provider text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.wifi_ticket_plans%rowtype;
  v_order_id uuid;
  v_payment_id uuid;
  v_total numeric(18,2);
begin
  if p_quantity < 1 or p_quantity > 20 then
    raise exception 'ORDER_QUANTITY_OUT_OF_RANGE' using errcode='22023';
  end if;
  if p_provider not in ('orange_money','mtn_momo','chap_chap_pay','monerails') then
    raise exception 'UNSUPPORTED_PAYMENT_PROVIDER' using errcode='22023';
  end if;
  if coalesce(length(trim(p_buyer_phone)),0) < 6
     or coalesce(length(trim(p_idempotency_key)),0) < 12 then
    raise exception 'BUYER_PHONE_AND_IDEMPOTENCY_KEY_REQUIRED' using errcode='22023';
  end if;

  select * into v_plan from public.wifi_ticket_plans
  where id=p_plan_id and is_active=true for share;
  if not found then raise exception 'TICKET_PLAN_NOT_AVAILABLE' using errcode='22023'; end if;
  if not exists (
    select 1 from public.routers r
    where r.id=v_plan.router_id and r.organization_id=v_plan.organization_id
      and r.client_id=v_plan.client_id and r.site_id=v_plan.site_id
      and r.subscription_status='active'
  ) then raise exception 'TICKET_ROUTER_NOT_ACTIVE' using errcode='55000'; end if;

  v_total := v_plan.price_gnf * p_quantity;

  -- A repeated idempotency key returns the original order instead of charging twice.
  select id,payment_intent_id into v_order_id,v_payment_id
  from public.wifi_ticket_orders
  where organization_id=v_plan.organization_id
    and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('order_id',v_order_id,'payment_intent_id',v_payment_id,'status','existing');
  end if;

  insert into public.wifi_ticket_orders(
    organization_id,plan_id,client_id,site_id,router_id,quantity,
    unit_price_gnf,total_amount_gnf,buyer_name,buyer_phone,buyer_email,idempotency_key
  ) values (
    v_plan.organization_id,v_plan.id,v_plan.client_id,v_plan.site_id,v_plan.router_id,
    p_quantity,v_plan.price_gnf,v_total,nullif(trim(p_buyer_name),''),
    trim(p_buyer_phone),nullif(trim(p_buyer_email),''),p_idempotency_key
  ) returning id into v_order_id;

  insert into public.payment_intents(
    organization_id,wallet_id,purpose,provider,status,amount_gnf,
    credits_to_add,provider_reference,idempotency_key,ticket_order_id
  ) values (
    v_plan.organization_id,null,'online_ticket',p_provider,'pending',v_total,
    0,null,p_idempotency_key,v_order_id
  ) returning id into v_payment_id;

  update public.wifi_ticket_orders set payment_intent_id=v_payment_id where id=v_order_id;
  return jsonb_build_object(
    'order_id',v_order_id,'payment_intent_id',v_payment_id,
    'amount_gnf',v_total,'status','pending_payment'
  );
end;
$$;

revoke all on function private.create_online_ticket_order(uuid,integer,text,text,text,text,text) from public,anon,authenticated;
grant execute on function private.create_online_ticket_order(uuid,integer,text,text,text,text,text) to service_role;

create or replace function public.create_online_ticket_order(
  p_plan_id uuid,p_quantity integer,p_buyer_name text,p_buyer_phone text,
  p_buyer_email text,p_provider text,p_idempotency_key text
)
returns jsonb language sql security invoker set search_path=''
as $$ select private.create_online_ticket_order(
  p_plan_id,p_quantity,p_buyer_name,p_buyer_phone,p_buyer_email,p_provider,p_idempotency_key
); $$;

revoke all on function public.create_online_ticket_order(uuid,integer,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_online_ticket_order(uuid,integer,text,text,text,text,text) to service_role;

commit;
