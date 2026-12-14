-- Scaffold of the rehearsal of 00737: get_admin_dashboard_metrics and get_platform_earnings with
-- their live bodies (00668 capture plus the 00670 patch, md5 checked below), the role helpers, and
-- the columns those functions read. Owned by postgres, with Supabase's default privileges on new
-- functions, so a migration that forgets its REVOKE leaves anon able to call them.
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
CREATE SCHEMA auth AUTHORIZATION postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status public.driver_status NOT NULL,
  is_online boolean NOT NULL DEFAULT false, last_heartbeat_at timestamptz);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status public.ride_status NOT NULL, final_fare_cup integer,
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz);
CREATE TABLE public.ride_pricing_snapshots (
  ride_id uuid NOT NULL REFERENCES public.rides(id), snapshot_type text NOT NULL, commission_amount integer NOT NULL);
CREATE TABLE public.incident_reports (status text NOT NULL);
CREATE TABLE public.corporate_accounts (status text NOT NULL);
CREATE TABLE public.support_tickets (status text NOT NULL);
CREATE TABLE public.cuba_pois_submissions (status text NOT NULL);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.wallet_accounts (user_id uuid, account_type text, balance bigint);

CREATE FUNCTION public.current_user_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_catalog AS $$ SELECT role FROM public.users WHERE id = auth.uid() $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END
$$;
CREATE FUNCTION public.is_marketing() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN public.current_user_role() IN ('marketing');
END
$$;
CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN public.current_user_role() IN ('operator');
END
$$;

CREATE OR REPLACE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now())
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $cuba_tz$ SELECT CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END $cuba_tz$;

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
 RETURNS TABLE(active_rides bigint, total_rides_today bigint, online_drivers bigint, total_revenue_today bigint, pending_verifications bigint, open_incidents bigint, searching_rides bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM rides
     WHERE status IN ('searching','accepted','driver_en_route','arrived_at_pickup','in_progress'))
      AS active_rides,
    (SELECT COUNT(*) FROM rides
     WHERE created_at >= v_day_start)
      AS total_rides_today,
    (SELECT COUNT(*) FROM driver_profiles
     WHERE is_online = true)
      AS online_drivers,
    (SELECT COALESCE(SUM(final_fare_cup), 0) FROM rides
     WHERE status = 'completed' AND completed_at >= v_day_start)
      AS total_revenue_today,
    (SELECT COUNT(*) FROM driver_profiles
     WHERE status IN ('pending_verification','under_review'))
      AS pending_verifications,
    (SELECT COUNT(*) FROM incident_reports
     WHERE status IN ('open','investigating'))
      AS open_incidents,
    (SELECT COUNT(*) FROM rides
     WHERE status = 'searching')
      AS searching_rides;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_platform_earnings()
 RETURNS TABLE(platform_balance bigint, earnings_today bigint, earnings_this_week bigint, earnings_this_month bigint, commission_rate numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
  v_week_start timestamptz := ((v_today - 7)::timestamp AT TIME ZONE public.cuba_tz());
  v_month_start timestamptz := (date_trunc('month', v_today::timestamp) AT TIME ZONE public.cuba_tz());
BEGIN
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  RETURN QUERY
  SELECT
    COALESCE((
      SELECT wa.balance FROM wallet_accounts wa
      WHERE wa.user_id = '00000000-0000-0000-0000-000000000001'
      AND wa.account_type = 'platform_revenue'
    ), 0)::BIGINT AS platform_balance,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN rides r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_day_start
    ), 0)::BIGINT AS earnings_today,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN rides r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_week_start
    ), 0)::BIGINT AS earnings_this_week,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN rides r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_month_start
    ), 0)::BIGINT AS earnings_this_month,

    COALESCE((
      SELECT (pc.value #>> '{}')::NUMERIC FROM platform_config pc WHERE pc.key = 'commission_rate'
    ), 0.15) AS commission_rate;
END;
$function$;

DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_admin_dashboard_metrics()'::regprocedure) <> 'a8928a91483088931f8457e3f71b2f70'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_platform_earnings()'::regprocedure) <> 'b1acbc03666c0abc6fc106e399bd3a9a' THEN
    RAISE EXCEPTION 'the scaffold does not carry the production bodies';
  END IF;
END
$md5$;
RESET ROLE;
