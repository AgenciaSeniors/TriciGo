-- Scaffold of the rehearsal of migration 00864 (TG-500): the wallets, the ledger and the audit of the panel,
-- with the columns that are used here, and the live bodies of live-bodies.sql.
-- Every new object starts open to the clients, as production does until its default privileges change
-- (pg_default_acl, 2026-09-27), so a REVOKE that is missing is seen.
SET client_min_messages = warning;

-- Supabase roles. postgres owns the objects and applies the migration, without superuser (as in
-- production). Roles are shared by every database of the server, so create them only once.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
SET ROLE postgres;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue', 'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');
CREATE TYPE public.ledger_entry_type AS ENUM ('recharge', 'ride_payment', 'ride_hold', 'ride_hold_release', 'commission', 'transfer_in', 'transfer_out', 'promo_credit', 'redemption', 'adjustment', 'insurance_premium', 'refund', 'quota_deduction', 'quota_recharge', 'fx_revaluation');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending', 'posted', 'archived', 'reversed');

CREATE TABLE public.users (
  id uuid PRIMARY KEY, full_name text NOT NULL DEFAULT '', role public.user_role NOT NULL DEFAULT 'customer',
  is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
CREATE TABLE public.rides (id uuid PRIMARY KEY, driver_id uuid REFERENCES public.driver_profiles(id));
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id),
  account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0,
  held_balance integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'TRC',
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  anchor_usd_cents numeric,
  unbacked_cup integer NOT NULL DEFAULT 0,
  UNIQUE (user_id, account_type),
  CONSTRAINT wallet_accounts_customer_balance_non_negative CHECK (account_type <> 'customer_cash' OR balance >= 0));
CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  type public.ledger_entry_type NOT NULL,
  status public.ledger_transaction_status NOT NULL DEFAULT 'pending',
  reference_type text, reference_id uuid,
  description text NOT NULL DEFAULT '',
  metadata jsonb, created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.ledger_transactions(id),
  account_id uuid NOT NULL REFERENCES public.wallet_accounts(id),
  amount integer NOT NULL, balance_after integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.wallet_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id uuid REFERENCES public.users(id), to_user_id uuid REFERENCES public.users(id),
  amount integer NOT NULL CHECK (amount > 0), note text,
  transaction_id uuid REFERENCES public.ledger_transactions(id),
  kind text NOT NULL DEFAULT 'gift', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.users(id),
  action text NOT NULL, target_type text NOT NULL, target_id text NOT NULL,
  old_values jsonb, new_values jsonb, reason text,
  created_at timestamptz NOT NULL DEFAULT now());

-- Stand-in: 1 USD is 500 CUP.
CREATE FUNCTION public.get_current_exchange_rate() RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT 500::numeric $$;

\ir live-bodies.sql

INSERT INTO public.users (id, full_name, role) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Plataforma TriciGo', 'customer'),
  ('a0000000-0000-4000-8000-0000000000a1', 'Ada Admin', 'admin'),
  ('a0000000-0000-4000-8000-0000000000a2', 'Sara Súper', 'super_admin'),
  ('b0000000-0000-4000-8000-0000000000b1', 'Olga Operadora', 'operator'),
  ('b0000000-0000-4000-8000-0000000000b2', 'Mía Marketing', 'marketing'),
  ('c0000000-0000-4000-8000-0000000000c1', 'Rosa Pasajera', 'customer'),
  ('c0000000-0000-4000-8000-0000000000c2', 'Beto Pasajero', 'customer'),
  ('d0000000-0000-4000-8000-0000000000d1', 'Dany Conductor', 'driver');
INSERT INTO public.driver_profiles VALUES ('d1000000-0000-4000-8000-0000000000d1', 'd0000000-0000-4000-8000-0000000000d1');
INSERT INTO public.rides VALUES ('e0000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-0000000000d1'), ('e0000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-0000000000d1');
-- Rosa: 10,000 CUP, all of them bought (20 USD). Dany: 5,000 CUP, of a bonus.
INSERT INTO public.wallet_accounts (id, user_id, account_type, balance, anchor_usd_cents, unbacked_cup) VALUES
  ('f0000000-0000-4000-8000-0000000000c1', 'c0000000-0000-4000-8000-0000000000c1', 'customer_cash', 10000, 2000, 0),
  ('f0000000-0000-4000-8000-0000000000c2', 'c0000000-0000-4000-8000-0000000000c2', 'customer_cash', 0, 0, 0),
  ('f0000000-0000-4000-8000-0000000000d1', 'd0000000-0000-4000-8000-0000000000d1', 'tricicoin', 5000, 0, 5000),
  ('f0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'platform_promotions', 0, NULL, 0);
-- What the two rides charged Dany.
INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id) VALUES
  ('ee000000-0000-4000-8000-000000000001', 'commission:1', 'commission', 'posted', 'ride', 'e0000000-0000-4000-8000-000000000001'),
  ('ee000000-0000-4000-8000-000000000002', 'commission:2', 'commission', 'posted', 'ride', 'e0000000-0000-4000-8000-000000000002');
ALTER TABLE public.ledger_entries DISABLE TRIGGER trg_ledger_maintain_usd_anchor;
INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES
  ('ee000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-0000000000d1', -375, 5400),
  ('ee000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-0000000000d1', -400, 5000);
ALTER TABLE public.ledger_entries ENABLE TRIGGER trg_ledger_maintain_usd_anchor;
RESET ROLE;
