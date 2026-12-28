-- Phase 10: leased notification worker with bounded retries and delivery receipts.
begin;
alter table public.ticket_delivery_notifications
  drop constraint if exists ticket_delivery_notifications_status_check;
alter table public.ticket_delivery_notifications
  add constraint ticket_delivery_notifications_status_check
  check (status in ('pending','processing','submitted','delivered','sent','failed','dead_letter','expired'));
alter table public.ticket_delivery_notifications
  add column if not exists lease_until timestamptz,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists last_attempt_at timestamptz,
  add column if not exists provider_message_id text;
create index if not exists ticket_delivery_notifications_ready_idx
  on public.ticket_delivery_notifications(next_attempt_at,created_at)
  where status in ('pending','processing');

create or replace function public.claim_ticket_delivery_notifications(
  p_limit integer default 10,
  p_lease_seconds integer default 90
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_rows jsonb;
begin
  if p_limit < 1 or p_limit > 50 or p_lease_seconds < 30 or p_lease_seconds > 600 then
    raise exception 'INVALID_NOTIFICATION_CLAIM_LIMIT' using errcode='22023';
  end if;
  update public.ticket_delivery_notifications
  set status='expired', lease_until=null, updated_at=now()
  where status in ('pending','processing') and expires_at <= now();

  with candidates as (
    select n.id
    from public.ticket_delivery_notifications n
    where n.expires_at > now()
      and ((n.status='pending' and n.next_attempt_at <= now())
        or (n.status='processing' and n.lease_until < now()))
    order by n.next_attempt_at,n.created_at
    for update skip locked
    limit p_limit
  ), claimed as (
    update public.ticket_delivery_notifications n
    set status='processing', attempts=n.attempts+1,
        last_attempt_at=now(), lease_until=now()+make_interval(secs=>p_lease_seconds),
        updated_at=now()
    from candidates c
    where n.id=c.id
    returning n.id,n.order_id,n.channel,n.destination,n.token_ciphertext,n.expires_at,n.attempts
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',c.id,'order_id',c.order_id,'channel',c.channel,'destination',c.destination,
    'token_ciphertext',c.token_ciphertext,'expires_at',c.expires_at,'attempts',c.attempts,
    'buyer_name',o.buyer_name
  ) order by c.order_id),'[]'::jsonb)
  into v_rows
  from claimed c join public.wifi_ticket_orders o on o.id=c.order_id;
  return v_rows;
end;
$$;

create or replace function public.complete_ticket_delivery_notification(
  p_notification_id uuid,p_provider_message_id text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.ticket_delivery_notifications
  set status='submitted',sent_at=now(),provider_message_id=nullif(p_provider_message_id,''),
      last_error_code=null,lease_until=null,updated_at=now()
  where id=p_notification_id and status='processing';
  return found;
end;
$$;

create or replace function public.retry_ticket_delivery_notification(
  p_notification_id uuid,p_error_code text,p_retryable boolean default true
) returns text language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  update public.ticket_delivery_notifications
  set status=case when not p_retryable or attempts >= 5 then 'dead_letter' else 'pending' end,
      next_attempt_at=case when p_retryable and attempts < 5
        then now()+make_interval(secs=>least(3600,30*power(2,greatest(attempts-1,0))::integer))
        else next_attempt_at end,
      last_error_code=left(coalesce(p_error_code,'DELIVERY_FAILED'),80),
      lease_until=null,updated_at=now()
  where id=p_notification_id and status='processing'
  returning status into v_status;
  return coalesce(v_status,'not_claimed');
end;
$$;

revoke all on function public.claim_ticket_delivery_notifications(integer,integer) from public,anon,authenticated;
revoke all on function public.complete_ticket_delivery_notification(uuid,text) from public,anon,authenticated;
revoke all on function public.retry_ticket_delivery_notification(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.claim_ticket_delivery_notifications(integer,integer) to service_role;
grant execute on function public.complete_ticket_delivery_notification(uuid,text) to service_role;
grant execute on function public.retry_ticket_delivery_notification(uuid,text,boolean) to service_role;
commit;