-- Rehearsal 00752: live zone function reconstructed from master tests/00700/scaffold.sql
-- and migrations/00700. Expected md5 646ea034f688a65c9140a3233ba18e21, length 1070.
-- Only the referenced tables and columns; MultiPolygon geography matches 00725.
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

-- In production PostGIS lives in public (spatial_ref_sys is there), and get_driver_earnings_by_zone
-- calls ST_Contains with search_path public, pg_catalog.
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.zones (id uuid PRIMARY KEY, name text NOT NULL, is_active boolean NOT NULL DEFAULT true,
  boundary geography(MultiPolygon, 4326));
CREATE TABLE public.rides (id uuid PRIMARY KEY, driver_id uuid, status public.ride_status NOT NULL,
  completed_at timestamptz, final_fare_cup integer, pickup_location geography(Point, 4326));

-- Stand-in for is_admin(): an admin only when the rehearsal says so.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('rehearsal.is_admin', true), '') = '1' $$;

-- The live definitions (pg_get_functiondef), unchanged.
CREATE OR REPLACE FUNCTION public.get_driver_earnings_by_zone(p_driver_id uuid, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(zone_id uuid, zone_name text, trip_count integer, total_fare_cup bigint, total_earnings_cup bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_commission numeric;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM driver_profiles
    WHERE id = p_driver_id AND user_id = auth.uid()
  ) AND NOT is_admin() THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  SELECT COALESCE((value #>> '{}')::numeric, 0.15)
  INTO v_commission
  FROM platform_config WHERE key = 'commission_rate' LIMIT 1;

  IF v_commission IS NULL THEN
    v_commission := 0.15;
  END IF;

  RETURN QUERY
  SELECT
    z.id,
    z.name,
    count(r.id)::int,
    COALESCE(sum(r.final_fare_cup), 0)::bigint,
    COALESCE(sum((r.final_fare_cup * (1.0 - v_commission))::int), 0)::bigint
  FROM rides r
  JOIN zones z ON z.is_active
    AND ST_Contains(z.boundary::geometry, r.pickup_location::geometry)
  WHERE r.driver_id = p_driver_id
    -- 00700: a disputed ride is a completed one under review; completed_at keeps out one that never completed.
    AND r.status IN ('completed', 'disputed')
    AND r.completed_at BETWEEN p_start AND p_end
  GROUP BY z.id, z.name
  HAVING count(r.id) > 0
  ORDER BY total_earnings_cup DESC
  LIMIT 5;
END;
$function$
;

REVOKE ALL ON FUNCTION public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz) TO authenticated, service_role;
RESET ROLE;
DO $baseline$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc
    WHERE oid = 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)'::regprocedure
      AND md5(prosrc) = '646ea034f688a65c9140a3233ba18e21' AND length(prosrc) = 1070) THEN
    RAISE EXCEPTION '00752 scaffold does not match the live body';
  END IF;
END
$baseline$;
