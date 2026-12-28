-- Phase 10: capture explicit WhatsApp opt-in for transactional ticket delivery.
begin;
alter table public.wifi_ticket_orders
  add column if not exists buyer_whatsapp_opt_in boolean not null default false;
comment on column public.wifi_ticket_orders.buyer_whatsapp_opt_in is
  'Explicit buyer consent to receive ticket-delivery notifications on WhatsApp.';
commit;