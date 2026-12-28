-- Phase 8: encrypted notification outbox for one-time ticket delivery.
begin;
create table if not exists public.ticket_delivery_notifications (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.wifi_ticket_orders(id) on delete cascade,
  channel text not null check (channel in ('sms','email','whatsapp')),
  destination text not null,
  token_ciphertext text not null,
  expires_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','sent','failed','expired')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error_code text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ticket_delivery_notifications_pending_idx
  on public.ticket_delivery_notifications(status,created_at)
  where status='pending';
alter table public.ticket_delivery_notifications enable row level security;
revoke all on public.ticket_delivery_notifications from public,anon,authenticated;
grant select,insert,update,delete on public.ticket_delivery_notifications to service_role;
commit;
