-- Phase 9: atomically rotate one-time delivery tokens and queue notifications.
begin;
create or replace function public.issue_ticket_delivery_token(
  p_order_id uuid,
  p_token_hash text,
  p_token_ciphertext text,
  p_channel text,
  p_destination text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.wifi_ticket_orders%rowtype;
begin
  if coalesce(p_token_hash,'') !~ '^[a-f0-9]{64}$'
     or coalesce(length(p_token_ciphertext),0)<20
     or p_channel not in ('sms','email','whatsapp')
     or coalesce(length(trim(p_destination)),0)=0
     or p_expires_at <= now() then
    raise exception 'INVALID_DELIVERY_TOKEN_INPUT' using errcode='22023';
  end if;
  select * into v_order from public.wifi_ticket_orders
  where id=p_order_id and status='fulfilled' for update;
  if not found then raise exception 'ORDER_NOT_FULFILLED' using errcode='55000'; end if;

  insert into public.ticket_delivery_tokens(order_id,token_hash,expires_at,consumed_at)
  values(p_order_id,p_token_hash,p_expires_at,null)
  on conflict(order_id) do update
    set token_hash=excluded.token_hash,expires_at=excluded.expires_at,
        consumed_at=null,created_at=now();

  insert into public.ticket_delivery_notifications(
    order_id,channel,destination,token_ciphertext,expires_at,status,attempts,last_error_code,sent_at,updated_at
  ) values(
    p_order_id,p_channel,trim(p_destination),p_token_ciphertext,p_expires_at,'pending',0,null,null,now()
  )
  on conflict(order_id) do update
    set channel=excluded.channel,destination=excluded.destination,
        token_ciphertext=excluded.token_ciphertext,expires_at=excluded.expires_at,
        status='pending',attempts=0,last_error_code=null,sent_at=null,updated_at=now();

  return jsonb_build_object('status','queued','order_id',p_order_id,'expires_at',p_expires_at);
end;
$$;
revoke all on function public.issue_ticket_delivery_token(uuid,text,text,text,text,timestamptz)
  from public,anon,authenticated;
grant execute on function public.issue_ticket_delivery_token(uuid,text,text,text,text,timestamptz)
  to service_role;
commit;
