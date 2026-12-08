-- Scaffold of the rehearsal of migration 00729 (TG-97).
--   * get_driver_performance_trend as it is in production since 00701 (md5 of prosrc
--     49532a71c2fa81ccef69792862ece4be, checked below), with its grants.
--   * The money tables the wallet lists read: users, wallet_accounts, ledger_transactions and
--     ledger_entries, with the production read policies lt_select and le_select (00001) and the
--     columns the function reads.
--   * auth.uid() and is_admin() shims, and rides / driver_profiles with the columns both read.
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
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO PUBLIC;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.ledger_entry_type AS ENUM ('recharge', 'ride_payment', 'commission', 'promo_credit',
  'adjustment', 'transfer_in', 'transfer_out', 'fx_revaluation');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending', 'posted', 'reversed');

CREATE TABLE public.users (id uuid PRIMARY KEY, role public.user_role NOT NULL DEFAULT 'customer');
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
CREATE TABLE public.rides (id uuid PRIMARY KEY, driver_id uuid, customer_id uuid, status public.ride_status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz, completed_at timestamptz, canceled_at timestamptz, canceled_by uuid,
  cancellation_reason text, cancellation_reason_code text);

CREATE TABLE public.wallet_accounts (id uuid PRIMARY KEY, user_id uuid REFERENCES public.users(id),
  account_type text NOT NULL, balance integer NOT NULL DEFAULT 0);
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

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role::text IN ('admin', 'super_admin'));
END $$;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select_own ON public.users FOR SELECT USING (id = (SELECT auth.uid()) OR public.is_admin());
CREATE POLICY wa_select ON public.wallet_accounts FOR SELECT USING (user_id = (SELECT auth.uid()) OR public.is_admin());
-- The production read policies (00001, unchanged since).
CREATE POLICY lt_select ON public.ledger_transactions FOR SELECT
  USING (((created_by = ( SELECT auth.uid() AS uid)) OR public.is_admin()));
CREATE POLICY le_select ON public.ledger_entries FOR SELECT
  USING (((account_id IN ( SELECT wallet_accounts.id FROM public.wallet_accounts
                            WHERE (wallet_accounts.user_id = ( SELECT auth.uid() AS uid)))) OR public.is_admin()));
GRANT SELECT ON public.users, public.wallet_accounts, public.ledger_transactions, public.ledger_entries,
  public.rides, public.driver_profiles TO authenticated, service_role;

-- The live definition (pg_get_functiondef) since 00701.
CREATE OR REPLACE FUNCTION public.get_driver_performance_trend(p_driver_id uuid, p_days integer DEFAULT 30)
 RETURNS TABLE(day date, completed_count integer, canceled_count integer, accepted_count integer, avg_response_time_s numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
  WITH day_series AS (
    SELECT generate_series(
      (NOW() - (p_days || ' days')::INTERVAL)::DATE,
      NOW()::DATE,
      INTERVAL '1 day'
    )::DATE AS day
  ),
  ride_rollup AS (
    SELECT
      day,
      SUM(CASE WHEN bucket = 'completed' THEN 1 ELSE 0 END)::INTEGER AS completed_count,
      SUM(CASE WHEN bucket = 'canceled' THEN 1 ELSE 0 END)::INTEGER AS canceled_count,
      SUM(CASE WHEN bucket = 'accepted' THEN 1 ELSE 0 END)::INTEGER AS accepted_count,
      AVG(CASE WHEN bucket = 'accepted' AND response_seconds IS NOT NULL THEN response_seconds END) AS avg_response_time_s
    FROM (
      SELECT
        completed_at::DATE AS day,
        'completed'::TEXT AS bucket,
        NULL::NUMERIC AS response_seconds
      FROM rides
      WHERE driver_id = p_driver_id
        -- 00701: a disputed ride is a completed one under review; completed_at keeps out one that never completed.
        AND status IN ('completed', 'disputed')
        AND completed_at IS NOT NULL
        AND completed_at > NOW() - (p_days || ' days')::INTERVAL
      UNION ALL
      SELECT
        COALESCE(canceled_at, updated_at)::DATE AS day,
        'canceled'::TEXT AS bucket,
        NULL::NUMERIC AS response_seconds
      FROM rides
      WHERE driver_id = p_driver_id
        AND status = 'canceled'
        AND COALESCE(canceled_at, updated_at) > NOW() - (p_days || ' days')::INTERVAL
      UNION ALL
      SELECT
        accepted_at::DATE AS day,
        'accepted'::TEXT AS bucket,
        EXTRACT(EPOCH FROM (accepted_at - created_at))::NUMERIC AS response_seconds
      FROM rides
      WHERE driver_id = p_driver_id
        AND accepted_at IS NOT NULL
        AND accepted_at > NOW() - (p_days || ' days')::INTERVAL
    ) sub
    GROUP BY day
  )
  SELECT
    s.day,
    COALESCE(r.completed_count, 0) AS completed_count,
    COALESCE(r.canceled_count, 0) AS canceled_count,
    COALESCE(r.accepted_count, 0) AS accepted_count,
    r.avg_response_time_s
  FROM day_series s
  LEFT JOIN ride_rollup r USING (day)
  ORDER BY s.day ASC;
$function$
;

-- Its grants in production: {PUBLIC, postgres, service_role}.
GRANT EXECUTE ON FUNCTION public.get_driver_performance_trend(uuid, integer) TO service_role;

DO $live$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_driver_performance_trend(uuid, integer)'::regprocedure)
       IS DISTINCT FROM '49532a71c2fa81ccef69792862ece4be' THEN
    RAISE EXCEPTION 'scaffold: get_driver_performance_trend is not the production body';
  END IF;
END
$live$;

RESET ROLE;
