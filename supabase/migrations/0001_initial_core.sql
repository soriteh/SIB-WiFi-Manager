-- SIB WiFi Manager — foundational multi-tenant schema
-- Apply with Supabase CLI after reviewing the target project.
begin;

create extension if not exists pgcrypto;

do $$ begin
  create type public.sib_member_role as enum ('super_admin','technician','client','reseller');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.sib_subscription_status as enum ('pending_payment','active','grace','suspended','cancelled','expired');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.sib_tunnel_status as enum ('not_configured','script_generated','pending','connected','disconnected','revoked','error');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.sib_hotspot_status as enum ('not_installed','installing','active','degraded','failed');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.sib_installation_type as enum ('simple','premium');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.sib_installation_status as enum ('draft','diagnostic','quote_pending','payment_pending','paid','ready','running','verification','completed','failed','cancelled');
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  preferred_language text not null default 'fr',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  status text not null default 'active' check (status in ('active','suspended','closed')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.sib_member_role not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (organization_id,user_id)
);

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  assigned_technician_id uuid references auth.users(id),
  name text not null,
  phone text,
  email text,
  address text,
  status text not null default 'active' check (status in ('active','suspended','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.client_users (
  client_id uuid not null references public.clients(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  access_role text not null default 'owner' check (access_role in ('owner','manager','viewer')),
  created_at timestamptz not null default now(),
  primary key (client_id,user_id)
);

create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,
  address text,
  latitude numeric(10,7),
  longitude numeric(10,7),
  timezone text not null default 'Africa/Conakry',
  status text not null default 'active' check (status in ('active','inactive','maintenance')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.credit_wallets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  owner_user_id uuid references auth.users(id),
  owner_client_id uuid references public.clients(id) on delete cascade,
  balance_credits bigint not null default 0 check (balance_credits >= 0),
  currency text not null default 'GNF' check (currency = 'GNF'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((owner_user_id is not null)::int + (owner_client_id is not null)::int = 1)
);

create unique index if not exists credit_wallets_user_owner_uq
  on public.credit_wallets(organization_id,owner_user_id) where owner_user_id is not null;
create unique index if not exists credit_wallets_client_owner_uq
  on public.credit_wallets(organization_id,owner_client_id) where owner_client_id is not null;

create table if not exists public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  gnf_per_credit numeric(18,4) not null check (gnf_per_credit > 0),
  effective_from timestamptz not null default now(),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.routers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  payer_wallet_id uuid not null references public.credit_wallets(id),
  display_name text not null,
  model text,
  routeros_version text,
  serial_number text,
  subscription_status public.sib_subscription_status not null default 'pending_payment',
  tunnel_status public.sib_tunnel_status not null default 'not_configured',
  hotspot_status public.sib_hotspot_status not null default 'not_installed',
  registered_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id,serial_number)
);

create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  wallet_id uuid not null references public.credit_wallets(id) on delete restrict,
  router_id uuid references public.routers(id) on delete set null,
  transaction_type text not null check (transaction_type in ('topup','router_first_month','router_renewal','refund','adjustment','transfer_in','transfer_out')),
  credits_delta bigint not null check (credits_delta <> 0),
  gnf_per_credit numeric(18,4) not null check (gnf_per_credit > 0),
  amount_gnf numeric(18,2) not null check (amount_gnf >= 0),
  period_start timestamptz,
  period_end timestamptz,
  idempotency_key text not null,
  description text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id,idempotency_key)
);

create table if not exists public.router_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  payer_wallet_id uuid not null references public.credit_wallets(id),
  status public.sib_subscription_status not null default 'pending_payment',
  monthly_credits bigint not null check (monthly_credits > 0),
  period_start timestamptz not null,
  period_end timestamptz not null,
  first_month_transaction_id uuid references public.credit_transactions(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end > period_start)
);

create index if not exists router_subscriptions_due_idx
  on public.router_subscriptions(status,period_end);

create table if not exists public.tunnel_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  router_id uuid not null references public.routers(id) on delete cascade,
  tunnel_provider text not null default 'wireguard',
  public_key_fingerprint text,
  script_version text,
  status public.sib_tunnel_status not null default 'script_generated',
  generated_at timestamptz not null default now(),
  connected_at timestamptz,
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create table if not exists public.installations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete restrict,
  router_id uuid not null references public.routers(id) on delete restrict,
  installation_type public.sib_installation_type not null,
  status public.sib_installation_status not null default 'draft',
  quote_amount_gnf numeric(18,2) not null default 0 check (quote_amount_gnf >= 0),
  currency text not null default 'GNF' check (currency = 'GNF'),
  questionnaire jsonb not null default '{}'::jsonb,
  diagnostic jsonb not null default '{}'::jsonb,
  plan jsonb not null default '{}'::jsonb,
  created_by uuid not null references auth.users(id),
  paid_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Tenant access helper is kept in a non-exposed schema. It only returns whether
-- the signed-in user is an active member of the requested organization.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create or replace function private.is_org_member(target_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.organization_members m
    where m.organization_id = target_org
      and m.user_id = auth.uid()
      and m.is_active = true
  );
$$;
revoke all on function private.is_org_member(uuid) from public, anon;
grant execute on function private.is_org_member(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.clients enable row level security;
alter table public.client_users enable row level security;
alter table public.sites enable row level security;
alter table public.credit_wallets enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.routers enable row level security;
alter table public.credit_transactions enable row level security;
alter table public.router_subscriptions enable row level security;
alter table public.tunnel_sessions enable row level security;
alter table public.installations enable row level security;
alter table public.audit_logs enable row level security;

create policy "profiles_select_self" on public.profiles for select using (id = auth.uid());
create policy "profiles_update_self" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy "organizations_select_member" on public.organizations for select using (private.is_org_member(id));
create policy "members_select_org" on public.organization_members for select using (private.is_org_member(organization_id));

create policy "clients_select_org" on public.clients for select using (private.is_org_member(organization_id));
create policy "clients_insert_org" on public.clients for insert with check (private.is_org_member(organization_id));
create policy "clients_update_org" on public.clients for update using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));

create policy "client_users_select_org" on public.client_users for select using (
  exists (select 1 from public.clients c where c.id = client_id and private.is_org_member(c.organization_id))
);

create policy "sites_select_org" on public.sites for select using (private.is_org_member(organization_id));
create policy "sites_insert_org" on public.sites for insert with check (private.is_org_member(organization_id));
create policy "sites_update_org" on public.sites for update using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));

create policy "wallets_select_org" on public.credit_wallets for select using (private.is_org_member(organization_id));
create policy "rates_select_org" on public.exchange_rates for select using (private.is_org_member(organization_id));
create policy "routers_select_org" on public.routers for select using (private.is_org_member(organization_id));
create policy "routers_insert_org" on public.routers for insert with check (private.is_org_member(organization_id));
create policy "routers_update_org" on public.routers for update using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));

create policy "credit_transactions_select_org" on public.credit_transactions for select using (private.is_org_member(organization_id));
create policy "subscriptions_select_org" on public.router_subscriptions for select using (private.is_org_member(organization_id));
create policy "tunnel_sessions_select_org" on public.tunnel_sessions for select using (private.is_org_member(organization_id));
create policy "installations_select_org" on public.installations for select using (private.is_org_member(organization_id));
create policy "installations_insert_org" on public.installations for insert with check (private.is_org_member(organization_id));
create policy "installations_update_org" on public.installations for update using (private.is_org_member(organization_id)) with check (private.is_org_member(organization_id));
create policy "audit_logs_select_org" on public.audit_logs for select using (private.is_org_member(organization_id));

-- Financial writes and privileged router provisioning must go through backend service-role
-- endpoints / database functions. No client INSERT/UPDATE/DELETE policy is intentionally
-- provided for wallets, ledgers, subscriptions, tunnel credentials or audit records.

commit;
