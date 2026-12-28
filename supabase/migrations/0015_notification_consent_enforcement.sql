-- Phase 10 hardening: return channel-specific consent flags with each claimed notification.
begin;
create or replace function public.claim_ticket_delivery_notifications(
  p_limit integer default 10,
  p_lease_seconds integer default 90
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_rows jsonb;
begin
  if p_limit < 1 or p_limit > 50 or p_lease_seconds < 30 or p_lease_seconds > 600 then
    raise exception 'INVALID_NOTIFICATION_CLAIM_LIMIT' using errcode='22023';
  end if;
  update public.ticket_delivery_notifications
  set status='expired',lease_until=null,updated_at=now()
  where status in ('pending','processing') and expires_at<=now();
  with candidates as (
    select n.id from public.ticket_delivery_notifications n
    where n.expires_at>now()
      and ((n.status='pending' and n.next_attempt_at<=now())
        or (n.status='processing' and n.lease_until<now()))
    order by n.next_attempt_at,n.created_at
    limit p_limit
    for update skip locked
  ), claimed as (
    update public.ticket_delivery_notifications n
    set status='processing',attempts=n.attempts+1,last_attempt_at=now(),
        lease_until=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
    from candidates c where n.id=c.id
    returning n.id,n.order_id,n.channel,n.destination,n.token_ciphertext,n.expires_at,n.attempts
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',c.id,'order_id',c.order_id,'channel',c.channel,'destination',c.destination,
    'token_ciphertext',c.token_ciphertext,'expires_at',c.expires_at,'attempts',c.attempts,
    'buyer_name',o.buyer_name,
    'buyer_whatsapp_opt_in',o.buyer_whatsapp_opt_in,
    'buyer_sms_opt_in',o.buyer_sms_opt_in
  ) order by c.order_id),'[]'::jsonb)
  into v_rows from claimed c join public.wifi_ticket_orders o on o.id=c.order_id;
  return v_rows;
end;
$$;
revoke all on function public.claim_ticket_delivery_notifications(integer,integer) from public,anon,authenticated;
grant execute on function public.claim_ticket_delivery_notifications(integer,integer) to service_role;
commit;