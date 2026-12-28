
-- Cover foreign-key columns that were missing a leading index.
CREATE INDEX IF NOT EXISTS audit_logs_actor_user_id_idx ON public.audit_logs (actor_user_id);
CREATE INDEX IF NOT EXISTS audit_logs_organization_id_idx ON public.audit_logs (organization_id);
CREATE INDEX IF NOT EXISTS client_users_user_id_idx ON public.client_users (user_id);
CREATE INDEX IF NOT EXISTS clients_assigned_technician_id_idx ON public.clients (assigned_technician_id);
CREATE INDEX IF NOT EXISTS clients_organization_id_idx ON public.clients (organization_id);
CREATE INDEX IF NOT EXISTS credit_transactions_created_by_idx ON public.credit_transactions (created_by);
CREATE INDEX IF NOT EXISTS credit_transactions_router_id_idx ON public.credit_transactions (router_id);
CREATE INDEX IF NOT EXISTS credit_transactions_wallet_id_idx ON public.credit_transactions (wallet_id);
CREATE INDEX IF NOT EXISTS credit_wallets_organization_id_idx ON public.credit_wallets (organization_id);
CREATE INDEX IF NOT EXISTS credit_wallets_owner_client_id_idx ON public.credit_wallets (owner_client_id);
CREATE INDEX IF NOT EXISTS credit_wallets_owner_user_id_idx ON public.credit_wallets (owner_user_id);
CREATE INDEX IF NOT EXISTS exchange_rates_created_by_idx ON public.exchange_rates (created_by);
CREATE INDEX IF NOT EXISTS exchange_rates_organization_id_idx ON public.exchange_rates (organization_id);
CREATE INDEX IF NOT EXISTS installations_client_id_idx ON public.installations (client_id);
CREATE INDEX IF NOT EXISTS installations_created_by_idx ON public.installations (created_by);
CREATE INDEX IF NOT EXISTS installations_organization_id_idx ON public.installations (organization_id);
CREATE INDEX IF NOT EXISTS installations_router_id_idx ON public.installations (router_id);
CREATE INDEX IF NOT EXISTS installations_site_id_idx ON public.installations (site_id);
CREATE INDEX IF NOT EXISTS organization_members_user_id_idx ON public.organization_members (user_id);
CREATE INDEX IF NOT EXISTS organizations_created_by_idx ON public.organizations (created_by);
CREATE INDEX IF NOT EXISTS payment_events_payment_intent_id_idx ON public.payment_events (payment_intent_id);
CREATE INDEX IF NOT EXISTS payment_intents_created_by_idx ON public.payment_intents (created_by);
CREATE INDEX IF NOT EXISTS payment_intents_ticket_order_id_idx ON public.payment_intents (ticket_order_id);
CREATE INDEX IF NOT EXISTS router_subscriptions_first_month_transaction_id_idx ON public.router_subscriptions (first_month_transaction_id);
CREATE INDEX IF NOT EXISTS router_subscriptions_organization_id_idx ON public.router_subscriptions (organization_id);
CREATE INDEX IF NOT EXISTS router_subscriptions_payer_wallet_id_idx ON public.router_subscriptions (payer_wallet_id);
CREATE INDEX IF NOT EXISTS router_subscriptions_router_id_idx ON public.router_subscriptions (router_id);
CREATE INDEX IF NOT EXISTS routers_client_id_idx ON public.routers (client_id);
CREATE INDEX IF NOT EXISTS routers_created_by_idx ON public.routers (created_by);
CREATE INDEX IF NOT EXISTS routers_payer_wallet_id_idx ON public.routers (payer_wallet_id);
CREATE INDEX IF NOT EXISTS routers_site_id_idx ON public.routers (site_id);
CREATE INDEX IF NOT EXISTS sites_client_id_idx ON public.sites (client_id);
CREATE INDEX IF NOT EXISTS sites_organization_id_idx ON public.sites (organization_id);
CREATE INDEX IF NOT EXISTS ticket_batches_client_id_idx ON public.ticket_batches (client_id);
CREATE INDEX IF NOT EXISTS ticket_batches_created_by_idx ON public.ticket_batches (created_by);
CREATE INDEX IF NOT EXISTS ticket_batches_organization_id_idx ON public.ticket_batches (organization_id);
CREATE INDEX IF NOT EXISTS ticket_batches_router_id_idx ON public.ticket_batches (router_id);
CREATE INDEX IF NOT EXISTS ticket_batches_site_id_idx ON public.ticket_batches (site_id);
CREATE INDEX IF NOT EXISTS tunnel_sessions_organization_id_idx ON public.tunnel_sessions (organization_id);
CREATE INDEX IF NOT EXISTS tunnel_sessions_router_id_idx ON public.tunnel_sessions (router_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_orders_client_id_idx ON public.wifi_ticket_orders (client_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_orders_plan_id_idx ON public.wifi_ticket_orders (plan_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_orders_router_id_idx ON public.wifi_ticket_orders (router_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_orders_site_id_idx ON public.wifi_ticket_orders (site_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_orders_ticket_batch_id_idx ON public.wifi_ticket_orders (ticket_batch_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_plans_client_id_idx ON public.wifi_ticket_plans (client_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_plans_router_id_idx ON public.wifi_ticket_plans (router_id);
CREATE INDEX IF NOT EXISTS wifi_ticket_plans_site_id_idx ON public.wifi_ticket_plans (site_id);

-- Avoid per-row evaluation of auth.uid() in profile policies.
ALTER POLICY profiles_select_self ON public.profiles
  USING (id = (SELECT auth.uid()));
ALTER POLICY profiles_update_self ON public.profiles
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));
