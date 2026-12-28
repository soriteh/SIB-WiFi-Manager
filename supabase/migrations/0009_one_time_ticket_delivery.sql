-- Phase 7: one-time, expiring buyer ticket delivery.
begin;

create table if not exists public.ticket_delivery_tokens (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.wifi_ticket_orders(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists ticket_delivery_tokens_expiry_idx
  on public.ticket_delivery_tokens(expires_at) where consumed_at is null;

alter table public.ticket_delivery_tokens enable row level security;
revoke all on public.ticket_delivery_tokens from public, anon, authenticated;
grant select,insert,update,delete on public.ticket_delivery_tokens to service_role;

create or replace function public.claim_online_ticket_delivery(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token public.ticket_delivery_tokens%rowtype;
  v_order public.wifi_ticket_orders%rowtype;
  v_tickets jsonb;
begin
  if coalesce(p_token_hash,'') !~ '^[a-f0-9]{64}$' then
    raise exception 'INVALID_DELIVERY_TOKEN' using errcode='22023';
  end if;

  select * into v_token
  from public.ticket_delivery_tokens
  where token_hash=p_token_hash
  for update;

  if not found or v_token.consumed_at is not null or v_token.expires_at <= now() then
    raise exception 'DELIVERY_TOKEN_INVALID_OR_EXPIRED' using errcode='22023';
  end if;

  select * into v_order from public.wifi_ticket_orders
  where id=v_token.order_id and status='fulfilled'
  for update;
  if not found then
    raise exception 'TICKET_ORDER_NOT_FULFILLED' using errcode='55000';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'voucher_code',t.voucher_code,
    'username',t.username,
    'password_ciphertext',t.password_ciphertext,
    'duration_seconds',t.duration_seconds,
    'data_limit_bytes',t.data_limit_bytes
  ) order by t.created_at,t.id),'[]'::jsonb)
  into v_tickets
  from public.wifi_tickets t
  join public.ticket_batches b on b.id=t.batch_id
  where b.label='Commande en ligne ' || left(v_order.id::text,8)
    and b.organization_id=v_order.organization_id
    and b.router_id=v_order.router_id;

  if jsonb_array_length(v_tickets) <> v_order.quantity then
    raise exception 'TICKET_DELIVERY_INCOMPLETE' using errcode='55000';
  end if;

  update public.ticket_delivery_tokens
  set consumed_at=now()
  where id=v_token.id and consumed_at is null;

  if not found then
    raise exception 'DELIVERY_TOKEN_ALREADY_USED' using errcode='55000';
  end if;

  return jsonb_build_object(
    'order_id',v_order.id,
    'ticket_count',jsonb_array_length(v_tickets),
    'tickets',v_tickets
  );
end;
$$;

revoke all on function public.claim_online_ticket_delivery(text) from public,anon,authenticated;
grant execute on function public.claim_online_ticket_delivery(text) to service_role;

commit;
