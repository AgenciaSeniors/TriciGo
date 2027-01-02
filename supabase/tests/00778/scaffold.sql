-- Scaffold of the rehearsal of migration 00778 (TG-122).
--   * Roles as in production: postgres (owner, not a superuser), anon, authenticated, service_role.
--   * The money tables the wallet history reads, with their production read policies
--     (wa_select, lt_select, le_select from 00001; the operator policies of 00668), RLS on, and
--     client writes revoked (00627).
--   * wallet_transfers (00009 + 00343), rides with the columns the month aggregate reads.
--   * auth.uid(), is_admin() and is_operator() shims.
--   * public.cuba_tz() exactly as 00670 defines it (Cuba's clock: UTC-4 from 2026-11-01 05:00Z to
--     2027-11-07 05:00Z, where tzdata still says UTC-5).
SET client_min_messages = warning;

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
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO PUBLIC;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue',
  'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');
CREATE TYPE public.ledger_entry_type AS ENUM ('recharge', 'ride_payment', 'ride_hold', 'ride_hold_release',
  'commission', 'transfer_in', 'transfer_out', 'promo_credit', 'redemption', 'adjustment', 'quota_deduction',
  'quota_recharge', 'insurance_premium', 'refund', 'fx_revaluation');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending', 'posted', 'archived', 'reversed');

-- 00670, verbatim.
CREATE OR REPLACE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now())
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $cuba_tz$ SELECT CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END $cuba_tz$;
REVOKE ALL ON FUNCTION public.cuba_tz(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cuba_tz(timestamptz) TO anon, authenticated, service_role;

CREATE TABLE public.users (id uuid PRIMARY KEY, role public.user_role NOT NULL DEFAULT 'customer',
  full_name text);
CREATE TABLE public.rides (id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES public.users(id),
  status public.ride_status NOT NULL, payment_method text NOT NULL DEFAULT 'cash',
  final_fare_cup integer, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz);

CREATE TABLE public.wallet_accounts (id uuid PRIMARY KEY, user_id uuid REFERENCES public.users(id),
  account_type public.wallet_account_type NOT NULL, balance integer NOT NULL DEFAULT 0,
  held_balance integer NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  type public.ledger_entry_type NOT NULL,
  status public.ledger_transaction_status NOT NULL DEFAULT 'pending',
  reference_type text,
  reference_id uuid,
  description text NOT NULL DEFAULT '',
  metadata jsonb,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.ledger_transactions(id),
  account_id uuid NOT NULL REFERENCES public.wallet_accounts(id),
  amount integer NOT NULL,
  balance_after integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX idx_ledger_entries_account ON public.ledger_entries(account_id);
CREATE INDEX idx_ledger_entries_transaction ON public.ledger_entries(transaction_id);
CREATE TABLE public.wallet_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id uuid REFERENCES public.users(id),
  to_user_id uuid NOT NULL REFERENCES public.users(id),
  amount integer NOT NULL CHECK (amount > 0),
  note text,
  transaction_id uuid REFERENCES public.ledger_transactions(id),
  kind text NOT NULL DEFAULT 'gift',
  reversed_at timestamptz,
  reversed_by uuid REFERENCES public.users(id),
  reversal_of uuid REFERENCES public.wallet_transfers(id),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role::text IN ('admin', 'super_admin'));
END $$;
CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role::text = 'operator');
END $$;
GRANT EXECUTE ON FUNCTION public.is_admin(), public.is_operator() TO anon, authenticated, service_role;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select_own ON public.users FOR SELECT USING (id = (SELECT auth.uid()) OR public.is_admin());
CREATE POLICY r_select_customer ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()) OR public.is_admin());
-- The production read policies (00001 and 00668).
CREATE POLICY wa_select ON public.wallet_accounts FOR SELECT USING (user_id = (SELECT auth.uid()) OR public.is_admin());
CREATE POLICY lt_select ON public.ledger_transactions FOR SELECT
  USING (((created_by = ( SELECT auth.uid() AS uid)) OR public.is_admin()));
CREATE POLICY le_select ON public.ledger_entries FOR SELECT
  USING (((account_id IN ( SELECT wallet_accounts.id FROM public.wallet_accounts
                            WHERE (wallet_accounts.user_id = ( SELECT auth.uid() AS uid)))) OR public.is_admin()));
CREATE POLICY wallet_accounts_select_operator ON public.wallet_accounts FOR SELECT TO authenticated USING ((SELECT public.is_operator()));
CREATE POLICY ledger_transactions_select_operator ON public.ledger_transactions FOR SELECT TO authenticated USING ((SELECT public.is_operator()));
CREATE POLICY ledger_entries_select_operator ON public.ledger_entries FOR SELECT TO authenticated USING ((SELECT public.is_operator()));
CREATE POLICY wt_select ON public.wallet_transfers FOR SELECT
  USING (from_user_id = (SELECT auth.uid()) OR to_user_id = (SELECT auth.uid()) OR public.is_admin());

GRANT SELECT ON public.users, public.rides, public.wallet_accounts, public.ledger_transactions,
  public.ledger_entries, public.wallet_transfers TO anon, authenticated, service_role;
GRANT ALL ON public.wallet_accounts, public.ledger_transactions, public.ledger_entries, public.wallet_transfers
  TO service_role;
-- 00627: no client writes on the money tables.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wallet_accounts, public.ledger_transactions,
  public.ledger_entries FROM anon, authenticated;

RESET ROLE;
