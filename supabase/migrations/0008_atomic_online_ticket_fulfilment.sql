-- Phase 6: atomic online payment confirmation and ticket fulfilment.
begin;

create or replace function private.fulfil_paid_online_ticket_order(
  p_payment_intent_id uuid,
  p_provider_reference text,
  p_provider_event_id text,
  p_event_type text,
  p_payload_digest text,
  p_paid_amount_gnf numeric,
  p_tickets jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.payment_intents%rowtype;
  v_order public.wifi_ticket_orders%rowtype;
  v_plan public.wifi_ticket_plans%rowtype;
  v_event_id bigint;
  v_batch_id uuid;
  v_count integer;
begin
  if coalesce(length(trim(p_provider_reference)),0)=0
     or coalesce(length(trim(p_provider_event_id)),0)=0
     or coalesce(length(trim(p_payload_digest)),0)=0 then
    raise exception 'VERIFIED_PAYMENT_EVENT_FIELDS_REQUIRED' using errcode='22023';
  end if;
  if jsonb_typeof(p_tickets) <> 'array' then
    raise exception 'TICKETS_MUST_BE_ARRAY' using errcode='22023';
  end if;

  select * into v_intent from public.payment_intents
  where id=p_payment_intent_id for update;
  if not found then raise exception 'PAYMENT_INTENT_NOT_FOUND' using errcode='22023'; end if;
  if v_intent.purpose <> 'online_ticket' or v_intent.ticket_order_id is null then
    raise exception 'PAYMENT_PURPOSE_NOT_ONLINE_TICKET' using errcode='22023';
  end if;
  if round(p_paid_amount_gnf,2) <> v_intent.amount_gnf then
    raise exception 'PAYMENT_AMOUNT_MISMATCH' using errcode='22023';
  end if;
  if v_intent.provider_reference is not null and v_intent.provider_reference <> p_provider_reference then
    raise exception 'PAYMENT_REFERENCE_MISMATCH' using errcode='22023';
  end if;

  select * into v_order from public.wifi_ticket_orders
  where id=v_intent.ticket_order_id for update;
  if not found then raise exception 'TICKET_ORDER_NOT_FOUND' using errcode='22023'; end if;

  select * into v_plan from public.wifi_ticket_plans where id=v_order.plan_id;
  if not found then raise exception 'TICKET_PLAN_NOT_FOUND' using errcode='22023'; end if;

  v_count := jsonb_array_length(p_tickets);
  if v_count <> v_order.quantity then
    raise exception 'TICKET_QUANTITY_MISMATCH' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_tickets) x
    where coalesce(length(x->>'voucher_code'),0)<8
       or coalesce(length(x->>'username'),0)<8
       or coalesce(length(x->>'password_hash'),0)<32
       or coalesce(length(x->>'password_ciphertext'),0)<20
  ) then
    raise exception 'INVALID_TICKET_CREDENTIALS' using errcode='22023';
  end if;

  if v_intent.status='paid' and v_order.status='fulfilled' then
    return jsonb_build_object('status','already_fulfilled','order_id',v_order.id);
  end if;
  if v_intent.status not in ('pending','processing') or v_order.status <> 'pending_payment' then
    raise exception 'ORDER_NOT_PAYABLE' using errcode='55000';
  end if;

  insert into public.payment_events(
    provider,provider_event_id,payment_intent_id,event_type,payload_digest
  ) values (
    v_intent.provider,p_provider_event_id,v_intent.id,p_event_type,p_payload_digest
  ) on conflict (provider,provider_event_id) do nothing
  returning id into v_event_id;

  if v_event_id is null then
    return jsonb_build_object('status','duplicate_event','order_id',v_order.id);
  end if;

  insert into public.ticket_batches(
    organization_id,client_id,site_id,router_id,label,ticket_count,
    duration_seconds,data_limit_bytes,price_gnf,batch_type,status
  ) values (
    v_order.organization_id,v_order.client_id,v_order.site_id,v_order.router_id,
    'Commande en ligne ' || left(v_order.id::text,8),v_order.quantity,
    v_plan.duration_seconds,v_plan.data_limit_bytes,v_order.unit_price_gnf,'online','sold_out'
  ) returning id into v_batch_id;

  insert into public.wifi_tickets(
    organization_id,batch_id,router_id,voucher_code,username,password_hash,
    password_ciphertext,status,price_gnf,duration_seconds,data_limit_bytes,sold_at
  )
  select v_order.organization_id,v_batch_id,v_order.router_id,
    x->>'voucher_code',x->>'username',x->>'password_hash',x->>'password_ciphertext',
    'sold',v_order.unit_price_gnf,v_plan.duration_seconds,v_plan.data_limit_bytes,now()
  from jsonb_array_elements(p_tickets) x;

  update public.payment_intents
  set status='paid',provider_reference=p_provider_reference,paid_at=now(),updated_at=now()
  where id=v_intent.id;

  update public.wifi_ticket_orders
  set status='fulfilled',fulfilled_at=now(),updated_at=now()
  where id=v_order.id;

  update public.payment_events
  set processing_status='processed',processed_at=now()
  where id=v_event_id;

  insert into public.audit_logs(
    organization_id,actor_user_id,action,entity_type,entity_id,metadata
  ) values (
    v_order.organization_id,null,'ticket_order.fulfilled','wifi_ticket_order',v_order.id::text,
    jsonb_build_object(
      'payment_intent_id',v_intent.id,'provider',v_intent.provider,
      'provider_reference',p_provider_reference,'amount_gnf',v_order.total_amount_gnf,
      'ticket_count',v_order.quantity,'ticket_batch_id',v_batch_id
    )
  );

  return jsonb_build_object(
    'status','fulfilled','order_id',v_order.id,'ticket_batch_id',v_batch_id,
    'ticket_count',v_count
  );
end;
$$;

revoke all on function private.fulfil_paid_online_ticket_order(uuid,text,text,text,text,numeric,jsonb)
  from public,anon,authenticated;
grant execute on function private.fulfil_paid_online_ticket_order(uuid,text,text,text,text,numeric,jsonb)
  to service_role;

create or replace function public.fulfil_paid_online_ticket_order(
  p_payment_intent_id uuid,p_provider_reference text,p_provider_event_id text,
  p_event_type text,p_payload_digest text,p_paid_amount_gnf numeric,p_tickets jsonb
)
returns jsonb
language sql
security invoker
set search_path=''
as $$
  select private.fulfil_paid_online_ticket_order(
    p_payment_intent_id,p_provider_reference,p_provider_event_id,
    p_event_type,p_payload_digest,p_paid_amount_gnf,p_tickets
  );
$$;

revoke all on function public.fulfil_paid_online_ticket_order(uuid,text,text,text,text,numeric,jsonb)
  from public,anon,authenticated;
grant execute on function public.fulfil_paid_online_ticket_order(uuid,text,text,text,text,numeric,jsonb)
  to service_role;

commit;
