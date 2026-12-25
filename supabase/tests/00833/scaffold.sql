-- Scaffold of the rehearsal of migration 00833: the objects the migration touches, copied from
-- production (scripts/sql/live-definitions.sql prints their current definitions and md5). Keep it
-- minimal: only what the migration and tests.sql read or write.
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
CREATE SCHEMA cron AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

-- The live objects, read in production on 25/12/2026 (read only). Tables: only the columns the rule uses.
SET ROLE postgres;
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue',
  'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  is_financially_eligible boolean DEFAULT true,
  negative_balance_since timestamptz
);
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.driver_profiles, public.wallet_accounts TO service_role;

CREATE TABLE cron.job (jobid bigint GENERATED ALWAYS AS IDENTITY, jobname text, command text NOT NULL);

CREATE FUNCTION public.check_driver_eligibility(p_driver_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_user_id UUID;
  v_balance INTEGER;
  v_neg_since TIMESTAMPTZ;
  v_eligible BOOLEAN;
BEGIN
  -- Get user_id from driver profile
  SELECT user_id INTO v_user_id
  FROM driver_profiles WHERE id = p_driver_id;

  IF v_user_id IS NULL THEN
    RETURN false;
  END IF;

  -- Get driver wallet balance
  SELECT COALESCE(balance, 0) INTO v_balance
  FROM wallet_accounts
  WHERE user_id = v_user_id AND account_type = 'driver_cash';

  -- Get current negative_balance_since
  SELECT negative_balance_since INTO v_neg_since
  FROM driver_profiles WHERE id = p_driver_id;

  IF v_balance < -5000 THEN
    -- Balance is below -50 CUP threshold
    IF v_neg_since IS NULL THEN
      -- Start tracking negative balance
      UPDATE driver_profiles
      SET negative_balance_since = NOW()
      WHERE id = p_driver_id;
      v_eligible := true; -- Not yet 24h
    ELSIF v_neg_since < NOW() - INTERVAL '24 hours' THEN
      -- Over 24h with negative balance → block
      UPDATE driver_profiles
      SET is_financially_eligible = false
      WHERE id = p_driver_id;
      v_eligible := false;
    ELSE
      v_eligible := true; -- Under 24h
    END IF;
  ELSE
    -- Balance OK, reset tracking
    UPDATE driver_profiles
    SET negative_balance_since = NULL,
        is_financially_eligible = true
    WHERE id = p_driver_id;
    v_eligible := true;
  END IF;

  RETURN v_eligible;
END;
$function$;
REVOKE ALL ON FUNCTION public.check_driver_eligibility(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_driver_eligibility(uuid) TO service_role;

-- It reads the mark, and stays.
CREATE FUNCTION public.check_accept_ride_eligibility(p_driver_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_eligible BOOLEAN;
BEGIN SELECT is_financially_eligible INTO v_eligible FROM driver_profiles WHERE id = p_driver_id;
  RETURN COALESCE(v_eligible, true);
END; $function$;
RESET ROLE;

DO $same$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'check_driver_eligibility') <> '43ae9efde7b0c641a8b2d29d7c284311' THEN
    RAISE EXCEPTION 'check_driver_eligibility is not the production body';
  END IF;
END
$same$;
