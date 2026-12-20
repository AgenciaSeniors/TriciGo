-- Scaffold of the rehearsal of migration 00795 (TG-353): the stops' recalc with the live bodies of
-- _waypoint_pricing, recalc_ride_estimate_with_waypoints and tg_recalc_fare_on_waypoint_change
-- (copied from production on 2026-12-19; the end of this file checks their md5), and the
-- columns of rides, ride_waypoints and ride_pricing_snapshots they read.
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

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO postgres;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
INSERT INTO public.platform_config VALUES ('commission_rate', '0.15');

CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, per_km_rate_cup integer, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.service_type_configs VALUES ('moto_standard', 300, true), ('triciclo_basico', 250, true);

CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  status public.ride_status NOT NULL DEFAULT 'searching',
  service_type text NOT NULL,
  pickup_location geography,
  dropoff_location geography,
  surge_multiplier numeric DEFAULT 1.0,
  driver_custom_rate_cup integer,
  estimated_distance_m integer DEFAULT 0,
  estimated_duration_s integer DEFAULT 0,
  estimated_fare_cup integer,
  estimated_fare_trc integer,
  fare_raise_cup integer DEFAULT 0,
  corporate_account_id uuid,
  actual_distance_m integer,
  actual_duration_s integer,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.ride_waypoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sort_order integer NOT NULL,
  location geography NOT NULL,
  address text,
  arrived_at timestamptz,
  departed_at timestamptz,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  snapshot_type text NOT NULL,
  distance_m integer,
  duration_s integer,
  subtotal integer,
  commission_amount integer DEFAULT 0,
  total integer,
  pre_waypoints_total integer,
  created_at timestamptz DEFAULT now()
);

CREATE OR REPLACE FUNCTION public._waypoint_pricing(p_ride_id uuid, p_extra_lat double precision DEFAULT NULL::double precision, p_extra_lng double precision DEFAULT NULL::double precision)
 RETURNS TABLE(path_road_m integer, extra_road_m integer, surcharge_cup integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride       rides%ROWTYPE;
  v_direct_m   numeric;
  v_path_m     numeric;
  v_extra_road numeric;
  v_per_km     numeric;
  v_surge      numeric;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, 0, 0; RETURN;
  END IF;

  v_surge := COALESCE(NULLIF(v_ride.surge_multiplier, 0), 1.0);

  v_direct_m := ST_Length(
    ST_MakeLine(v_ride.pickup_location::geometry, v_ride.dropoff_location::geometry)::geography
  );

  WITH pts AS (
    SELECT v_ride.pickup_location::geometry AS geom, 0 AS ord
    UNION ALL
    SELECT w.location::geometry, w.sort_order + 1
      FROM ride_waypoints w WHERE w.ride_id = p_ride_id
    UNION ALL
    SELECT ST_SetSRID(ST_MakePoint(p_extra_lng, p_extra_lat), 4326), 9000
      WHERE p_extra_lat IS NOT NULL AND p_extra_lng IS NOT NULL
    UNION ALL
    SELECT v_ride.dropoff_location::geometry, 9999
  )
  SELECT ST_Length(ST_MakeLine(geom ORDER BY ord)::geography) INTO v_path_m FROM pts;

  IF v_path_m IS NULL THEN
    RETURN QUERY SELECT 0, 0, 0; RETURN;
  END IF;

  v_extra_road := GREATEST(v_path_m - v_direct_m, 0) * 1.3;

  v_per_km := COALESCE(
    v_ride.driver_custom_rate_cup,
    (SELECT per_km_rate_cup FROM service_type_configs
       WHERE slug = v_ride.service_type AND is_active = true LIMIT 1)
  );
  IF v_per_km IS NULL THEN
    RETURN QUERY SELECT ROUND(v_path_m * 1.3)::int, ROUND(v_extra_road)::int, 0; RETURN;
  END IF;

  RETURN QUERY SELECT
    ROUND(v_path_m * 1.3)::int,
    ROUND(v_extra_road)::int,
    ROUND(v_extra_road / 1000.0 * v_per_km * v_surge)::int;
END;
$function$;

CREATE OR REPLACE FUNCTION public.recalc_ride_estimate_with_waypoints(p_ride_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride                 rides%ROWTYPE;
  v_snap                 ride_pricing_snapshots%ROWTYPE;
  v_path_road_m          int;
  v_extra_road_m         int;
  v_surcharge            int;
  v_base                 int;
  v_new_total            int;
  v_dur_s                int;
  v_commission_rate      numeric;
  v_corp_commission_rate numeric;
  v_commission_amount    int;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_ride.status NOT IN (
    'searching','accepted','driver_en_route',
    'arrived_at_pickup','in_progress','arrived_at_destination'
  ) THEN RETURN; END IF;

  SELECT path_road_m, extra_road_m, surcharge_cup
    INTO v_path_road_m, v_extra_road_m, v_surcharge
  FROM public._waypoint_pricing(p_ride_id);

  IF v_path_road_m IS NULL OR v_path_road_m < 100 THEN RETURN; END IF;

  v_dur_s := ROUND((v_path_road_m / 1000.0) / 25.0 * 3600.0)::int;

  SELECT * INTO v_snap FROM ride_pricing_snapshots
   WHERE ride_id = p_ride_id AND snapshot_type = 'estimate' LIMIT 1;

  IF FOUND THEN
    -- 00708: the rider's raise is added last; pre_waypoints_total never holds it.
    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total - COALESCE(v_ride.fare_raise_cup, 0));
    v_new_total := v_base + v_surcharge + COALESCE(v_ride.fare_raise_cup, 0);

    SELECT (value #>> '{}')::NUMERIC INTO v_commission_rate
      FROM platform_config WHERE key = 'commission_rate';
    v_commission_rate := COALESCE(v_commission_rate, 0.15);
    IF v_ride.corporate_account_id IS NOT NULL THEN
      SELECT commission_percent / 100.0 INTO v_corp_commission_rate
        FROM corporate_accounts WHERE id = v_ride.corporate_account_id;
    END IF;
    IF v_corp_commission_rate IS NOT NULL AND v_corp_commission_rate < v_commission_rate THEN
      v_commission_amount := ROUND(v_new_total * v_corp_commission_rate)::int;
    ELSE
      v_commission_amount := ROUND(v_new_total * v_commission_rate)::int;
    END IF;

    UPDATE ride_pricing_snapshots SET
      pre_waypoints_total = COALESCE(pre_waypoints_total, total - COALESCE(v_ride.fare_raise_cup, 0)),  -- 00708
      distance_m          = v_path_road_m,
      duration_s          = v_dur_s,
      subtotal            = v_new_total,
      total               = v_new_total,
      commission_amount   = v_commission_amount
    WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';
  ELSE
    v_base := COALESCE(v_ride.estimated_fare_cup, 0);
    v_new_total := v_base + v_surcharge;
  END IF;

  UPDATE rides SET
    estimated_distance_m = v_path_road_m,
    estimated_duration_s = v_dur_s,
    estimated_fare_cup   = v_new_total,
    estimated_fare_trc   = v_new_total
  WHERE id = p_ride_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_recalc_fare_on_waypoint_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride_id uuid;
BEGIN
  v_ride_id := COALESCE(NEW.ride_id, OLD.ride_id);
  PERFORM public.recalc_ride_estimate_with_waypoints(v_ride_id);
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'tg_recalc_fare_on_waypoint_change failed for ride %: % %',
    v_ride_id, SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR DELETE OR UPDATE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION tg_recalc_fare_on_waypoint_change();

-- What a driver's app goes through when it finishes a ride: production's check of the real distance
-- and duration. auth.uid() is the x.uid setting; nobody here is an admin or support.
RESET ROLE;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('x.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO PUBLIC;
SET ROLE postgres;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._ops_acting_on(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_actuals()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00671: ops staff inside an ops function acting on this ride.
  IF is_admin() OR public._ops_acting_on(NEW.id) THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.actual_distance_m IS NOT DISTINCT FROM OLD.actual_distance_m
     AND NEW.actual_duration_s IS NOT DISTINCT FROM OLD.actual_duration_s THEN
    RETURN NEW;
  END IF;

  IF NEW.actual_distance_m IS NOT NULL THEN
    IF NEW.actual_distance_m < 0 THEN
      RAISE EXCEPTION 'actual_distance_m cannot be negative (got %)', NEW.actual_distance_m;
    END IF;
    IF NEW.actual_distance_m > 200000 THEN
      RAISE EXCEPTION 'actual_distance_m exceeds 200km absolute limit (got % m)', NEW.actual_distance_m;
    END IF;
    IF OLD.estimated_distance_m IS NOT NULL
       AND OLD.estimated_distance_m > 0
       AND NEW.actual_distance_m > GREATEST(OLD.estimated_distance_m * 2, 5000) THEN
      RAISE WARNING 'actual_distance_m (%) exceeds 2x estimate (% m) for ride %. Flagged for review; completion allowed.',
        NEW.actual_distance_m, OLD.estimated_distance_m, NEW.id;
    END IF;
  END IF;

  IF NEW.actual_duration_s IS NOT NULL THEN
    IF NEW.actual_duration_s < 0 THEN
      RAISE EXCEPTION 'actual_duration_s cannot be negative (got %)', NEW.actual_duration_s;
    END IF;
    IF NEW.actual_duration_s > 28800 THEN
      RAISE EXCEPTION 'actual_duration_s exceeds 8h absolute limit (got % s)', NEW.actual_duration_s;
    END IF;
    IF OLD.estimated_duration_s IS NOT NULL
       AND OLD.estimated_duration_s > 0
       AND NEW.actual_duration_s > GREATEST(OLD.estimated_duration_s * 3, 600) THEN
      RAISE WARNING 'actual_duration_s (%) exceeds 3x estimate (% s) for ride %. Flagged for review; completion allowed.',
        NEW.actual_duration_s, OLD.estimated_duration_s, NEW.id;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$
;

CREATE TRIGGER trg_rides_validate_actuals BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_actuals();

-- Production's grants (00591): only the owner and service_role.
REVOKE ALL ON FUNCTION public._waypoint_pricing(uuid, double precision, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recalc_ride_estimate_with_waypoints(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._waypoint_pricing(uuid, double precision, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.recalc_ride_estimate_with_waypoints(uuid) TO service_role;

-- The tests write and read these as the scaffold's superuser.
RESET ROLE;

-- The bodies are production's, to the byte.
DO $md5$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public._waypoint_pricing(uuid, double precision, double precision)', '4f31a24cb67d82b2e8dd240eb45f5501'),
    ('public.recalc_ride_estimate_with_waypoints(uuid)', '07dc4362dd5d8dff434bd950b9c8e67f'),
    ('public.tg_recalc_fare_on_waypoint_change()', 'dee7178bdff433ee931ba8bcc90b45fb'),
    ('public.tg_rides_validate_actuals()', '801600c034effe8a139944be5c4ec82a')
  ) AS v(fn, md5) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn::regprocedure) <> r.md5 THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END
$md5$;
