-- Scaffold of the rehearsal of migration 00725 (zone fare minimums, TG-36 part B): the objects the
-- migration reads or rewrites, as production had them on 2026-12-05. The six functions below are
-- production's bodies byte for byte (pg_get_functiondef, md5 checked at the end); the tables carry
-- only the columns those functions use. Production values: the 4 zones, the tariff of the four
-- passenger services, 980 CUP per dollar.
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

-- PostGIS lives in public in production (3.3.7).
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

-- Stand-ins for production's role checks: rehearsal.role = 'admin' / 'super_admin' in the session.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT auth.uid() IS NOT NULL AND coalesce(current_setting('rehearsal.role', true), '') IN ('admin', 'super_admin') $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT auth.uid() IS NOT NULL AND coalesce(current_setting('rehearsal.role', true), '') = 'super_admin' $$;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'in_progress', 'completed', 'canceled');
CREATE TYPE public.payment_method AS ENUM ('cash', 'tricicoin', 'mixed', 'corporate');
CREATE TYPE public.zone_type AS ENUM ('operational', 'surge', 'restricted');
CREATE TYPE public.pricing_snapshot_type AS ENUM ('estimate', 'final');

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
INSERT INTO public.platform_config VALUES ('exchange_rate_fallback_cup', '520'), ('commission_rate', '0.15');

CREATE TABLE public.exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), usd_cup_rate numeric NOT NULL, is_current boolean NOT NULL DEFAULT false);
INSERT INTO public.exchange_rates (usd_cup_rate, is_current) VALUES (980, true);

CREATE TABLE public.service_type_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_es text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL, per_minute_rate_cup integer NOT NULL,
  min_fare_cup integer NOT NULL, per_wait_minute_rate_cup integer NOT NULL DEFAULT 0,
  max_passengers integer NOT NULL DEFAULT 2,
  base_fare_usd numeric, per_km_rate_usd numeric, per_minute_rate_usd numeric, min_fare_usd numeric,
  per_wait_minute_rate_usd numeric,
  updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.service_type_configs (slug, name_es, base_fare_cup, per_km_rate_cup, per_minute_rate_cup,
  min_fare_cup, per_wait_minute_rate_cup, max_passengers, base_fare_usd, per_km_rate_usd, per_minute_rate_usd,
  min_fare_usd, per_wait_minute_rate_usd) VALUES
  ('auto_confort', 'Confort', 1908, 1618, 0, 2559, 117, 4, 1.9470, 1.6515, 0, 2.6111111111111111, 0.11969696969696969697),
  ('auto_standard', 'Auto', 293, 1170, 0, 1974, 117, 4, 0.298507, 1.194030, 0, 2.0138888888888889, 0.11969696969696969697),
  ('moto_standard', 'Moto', 0, 407, 0, 789, 117, 1, 0.0000, 0.4152, 0, 0.80555555555555555556, 0.11969696969696969697),
  ('triciclo_basico', 'Triciclo', 1030, 506, 0, 1701, 117, 4, 1.0515, 0.5167, 0, 1.7361111111111111, 0.11969696969696969697);

CREATE TABLE public.zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  type public.zone_type NOT NULL DEFAULT 'operational',
  boundary geography(Polygon, 4326) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  city_id uuid);
CREATE INDEX idx_zones_boundary ON public.zones USING gist (boundary);
INSERT INTO public.zones (id, name, type, boundary, is_active) VALUES
  ('87884412-37f9-4ff3-8b2d-4bc2bfd312c5', 'Centro Habana', 'operational', ST_GeomFromText('POLYGON((-82.38 23.13,-82.35 23.13,-82.35 23.15,-82.38 23.15,-82.38 23.13))', 4326)::geography, 't'),
  ('6656493e-b84f-4cf0-a099-db4ef5356eac', 'Habana Vieja', 'surge', ST_GeomFromText('POLYGON((-82.36 23.135,-82.34 23.135,-82.34 23.15,-82.36 23.15,-82.36 23.135))', 4326)::geography, 't'),
  ('cec03381-44fe-40c9-89df-a26f5d84d70c', 'Miramar', 'operational', ST_GeomFromText('POLYGON((-82.45 23.1,-82.4 23.1,-82.4 23.13,-82.45 23.13,-82.45 23.1))', 4326)::geography, 't'),
  ('570d9508-f04a-4695-a878-2ecbdd4dfa4b', 'Vedado', 'operational', ST_GeomFromText('POLYGON((-82.42 23.12,-82.38 23.12,-82.38 23.14,-82.42 23.14,-82.42 23.12))', 4326)::geography, 't');
ALTER TABLE public.zones ENABLE ROW LEVEL SECURITY;
CREATE POLICY z_select ON public.zones FOR SELECT USING (true);
CREATE POLICY z_admin ON public.zones USING (public.is_admin());
-- Production's grants on zones (2026-12-05): authenticated may write; RLS decides.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zones TO anon, authenticated;

-- What the fare trigger reads of the pricing experiments (none exist in production).
CREATE TABLE public.pricing_experiments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'rehearsal',
  status text NOT NULL DEFAULT 'draft',
  variant_a_multiplier numeric(3,2) NOT NULL DEFAULT 1.0,
  variant_b_multiplier numeric(3,2) NOT NULL DEFAULT 1.0,
  service_type text);

CREATE TABLE public.pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid REFERENCES public.zones(id),
  service_type text NOT NULL,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL, per_minute_rate_cup integer NOT NULL,
  min_fare_cup integer NOT NULL,
  time_window_start time, time_window_end time, day_of_week integer[],
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  base_fare_usd numeric, per_km_rate_usd numeric, per_minute_rate_usd numeric, min_fare_usd numeric,
  per_wait_minute_rate_cup integer, per_wait_minute_rate_usd numeric);
INSERT INTO public.pricing_rules (service_type, time_window_start, time_window_end, base_fare_cup, per_km_rate_cup,
  per_minute_rate_cup, min_fare_cup, base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd,
  per_wait_minute_rate_cup, per_wait_minute_rate_usd) VALUES
  ('auto_confort', '00:00', '06:00', 858, 1565, 123, 4614, 0.875, 1.5972222222222222, 0.125, 4.7083333333333333, 392, 0.40),
  ('auto_confort', '06:00', '12:00', 299, 1361, 54, 2559, 0.30555555555555555556, 1.3888888888888889, 0.05555555555555555556, 2.6111111111111111, 98, 0.10),
  ('auto_confort', '12:00', '18:00', 994, 1048, 0, 2559, 1.0138888888888889, 1.0694444444444444, 0, 2.6111111111111111, NULL, NULL),
  ('auto_confort', '18:00', '00:00', 572, 1402, 82, 3593, 0.58333333333333333333, 1.4305555555555556, 0.08333333333333333333, 3.6666666666666667, 118, 0.12),
  ('auto_standard', '00:00', '06:00', 656, 1206, 98, 4184, 0.66969696969696969697, 1.2303030303030303, 0.10, 4.2696969696969697, 392, 0.40),
  ('auto_standard', '06:00', '12:00', 235, 1048, 39, 1974, 0.23939393939393939394, 1.0696969696969697, 0.03939393939393939394, 2.0138888888888889, 98, 0.10),
  ('auto_standard', '12:00', '18:00', 762, 809, 0, 1974, 0.77777777777777777778, 0.8256, 0, 2.0138888888888889, NULL, NULL),
  ('auto_standard', '18:00', '00:00', 441, 1078, 59, 3381, 0.45, 1.10, 0.06060606060606060606, 3.45, 118, 0.12),
  ('moto_standard', '00:00', '06:00', 245, 500, 49, 2469, 0.25, 0.51060606060606060606, 0.05, 2.5196969696969697, 392, 0.40),
  ('moto_standard', '06:00', '12:00', 0, 343, 19, 789, 0, 0.35, 0.01969696969696969697, 0.80555555555555555556, 98, 0.10),
  ('moto_standard', '12:00', '18:00', 436, 237, 0, 789, 0.44444444444444444444, 0.2421, 0, 0.80555555555555555556, NULL, NULL),
  ('moto_standard', '18:00', '00:00', 226, 431, 30, 1568, 0.23030303030303030303, 0.43939393939393939394, 0.03030303030303030303, 1.60, 118, 0.12),
  ('triciclo_basico', '00:00', '06:00', 833, 941, 79, 5332, 0.85, 0.96060606060606060606, 0.08030303030303030303, 5.4409090909090909, 392, 0.40),
  ('triciclo_basico', '06:00', '12:00', 254, 578, 30, 1701, 0.25909090909090909091, 0.58939393939393939394, 0.03030303030303030303, 1.7361111111111111, 98, 0.10),
  ('triciclo_basico', '12:00', '18:00', 1456, 162, 0, 1701, 1.4861111111111111, 0.1654, 0, 1.7361111111111111, NULL, NULL),
  ('triciclo_basico', '18:00', '00:00', 362, 744, 49, 3469, 0.36969696969696969697, 0.75909090909090909091, 0.05, 3.5393939393939394, 118, 0.12);

CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  service_type text NOT NULL,
  status public.ride_status NOT NULL DEFAULT 'searching',
  payment_method public.payment_method NOT NULL DEFAULT 'cash',
  ride_mode text NOT NULL DEFAULT 'passenger',
  pickup_location geography(Point, 4326) NOT NULL,
  dropoff_location geography(Point, 4326) NOT NULL,
  estimated_fare_cup integer NOT NULL DEFAULT 0,
  estimated_fare_trc integer,
  estimated_distance_m integer NOT NULL DEFAULT 0,
  estimated_duration_s integer NOT NULL DEFAULT 0,
  surge_multiplier numeric NOT NULL DEFAULT 1.0,
  exchange_rate_usd_cup numeric,
  corporate_account_id uuid REFERENCES public.corporate_accounts(id),
  driver_custom_rate_cup integer,
  is_scheduled boolean NOT NULL DEFAULT false,
  scheduled_at timestamptz,
  passenger_count integer NOT NULL DEFAULT 1);
GRANT SELECT, INSERT ON public.rides TO authenticated;

CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid REFERENCES public.rides(id),
  snapshot_type public.pricing_snapshot_type,
  base_fare integer, per_km_rate integer, per_minute_rate integer,
  distance_m integer, duration_s integer, surge_multiplier numeric, subtotal integer,
  commission_rate numeric, commission_amount integer, total integer,
  pricing_rule_id uuid REFERENCES public.pricing_rules(id),
  created_at timestamptz DEFAULT now(),
  exchange_rate_usd_cup numeric, total_trc integer, min_fare integer,
  corporate_commission_rate numeric, default_commission_rate_snapshot numeric,
  pre_waypoints_total integer);

CREATE TABLE public.ride_splits (ride_id uuid);
CREATE TABLE public.ride_waypoints (ride_id uuid);
CREATE TABLE public.wallet_accounts (user_id uuid, account_type text, balance integer, held_balance integer);

-- Production's live functions, byte for byte (pg_get_functiondef, 2026-12-05).
CREATE OR REPLACE FUNCTION public.cuba_tz(p_at timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$ SELECT CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END $function$;
CREATE OR REPLACE FUNCTION public.recompute_cup_from_usd_prices()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rate numeric;
BEGIN
  SELECT usd_cup_rate INTO v_rate FROM public.exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL OR v_rate <= 0 THEN
    SELECT (value #>> '{}')::numeric INTO v_rate FROM public.platform_config WHERE key = 'exchange_rate_fallback_cup';
  END IF;
  v_rate := COALESCE(v_rate, 520);

  UPDATE public.service_type_configs SET
    base_fare_cup            = ROUND(base_fare_usd            * v_rate),
    per_km_rate_cup          = ROUND(per_km_rate_usd          * v_rate),
    per_minute_rate_cup      = ROUND(per_minute_rate_usd      * v_rate),
    min_fare_cup             = ROUND(min_fare_usd             * v_rate),
    per_wait_minute_rate_cup = ROUND(per_wait_minute_rate_usd * v_rate),
    updated_at = now()
  WHERE base_fare_usd IS NOT NULL;

  UPDATE public.pricing_rules SET
    base_fare_cup       = ROUND(base_fare_usd       * v_rate),
    per_km_rate_cup     = ROUND(per_km_rate_usd     * v_rate),
    per_minute_rate_cup = ROUND(per_minute_rate_usd * v_rate),
    min_fare_cup        = ROUND(min_fare_usd        * v_rate),
    -- 00502: NULL stays NULL (band has no rate of its own -> vehicle fallback).
    per_wait_minute_rate_cup = ROUND(per_wait_minute_rate_usd * v_rate),
    updated_at = now()
  WHERE base_fare_usd IS NOT NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.tg_rides_validate_estimated_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_min integer;
  v_client boolean := auth.uid() IS NOT NULL AND NOT is_admin();
  v_base numeric;
  v_per_km numeric;
  v_per_min numeric;
  v_min_fare numeric;
  v_route_km numeric;
  v_ceiling numeric;
BEGIN
  -- 00631: the only surge left is the weather one, which get_weather_surge()
  -- keeps in [1, 3]. A client may not declare more (the snapshot keeps it and
  -- the waypoint surcharge multiplies by it).
  IF v_client THEN
    NEW.surge_multiplier := LEAST(GREATEST(COALESCE(NEW.surge_multiplier, 1), 1), 3);
  END IF;

  IF NEW.estimated_fare_cup IS NULL OR NEW.estimated_fare_cup <= 0 THEN
    -- 00655: without a price there is no floor, no ceiling and no estimate
    -- snapshot, and complete_ride_and_pay charges the uncapped GPS trail.
    IF v_client THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos calcular el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_required';
    END IF;
    RETURN NEW;
  END IF;

  SELECT min_fare_cup INTO v_min
  FROM service_type_configs
  WHERE slug = NEW.service_type AND is_active = true
  LIMIT 1;

  IF v_min IS NULL THEN
    SELECT MIN(min_fare_cup) INTO v_min
    FROM pricing_rules
    WHERE service_type = NEW.service_type AND is_active = true;
  END IF;

  IF v_min IS NOT NULL AND v_min > 0 AND NEW.estimated_fare_cup < v_min THEN
    RAISE EXCEPTION 'estimated_fare_cup % is below the minimum fare % for service % (server-side fare floor / tamper guard)',
      NEW.estimated_fare_cup, v_min, NEW.service_type;
  END IF;

  -- 00631: the ceiling. The snapshot taken after this insert is what
  -- complete_ride_and_pay charges, and a promo above the commission pays the
  -- driver a share of it, so the fare a client declares must be one the
  -- tariff could produce: the most expensive band of the service, a route of
  -- 4 x the straight distance + 5 km driven at 10 km/h (6 min per km), the
  -- surge, and 50 % on top.
  IF v_client THEN
    SELECT max(t.base_fare_cup), max(t.per_km_rate_cup), max(t.per_minute_rate_cup), max(t.min_fare_cup)
      INTO v_base, v_per_km, v_per_min, v_min_fare
    FROM (
      SELECT s.base_fare_cup, s.per_km_rate_cup, s.per_minute_rate_cup, s.min_fare_cup
      FROM service_type_configs s WHERE s.slug = NEW.service_type
      UNION ALL
      SELECT p.base_fare_cup, p.per_km_rate_cup, p.per_minute_rate_cup, p.min_fare_cup
      FROM pricing_rules p WHERE p.service_type = NEW.service_type AND p.is_active
    ) t;

    v_route_km := ST_Distance(NEW.pickup_location, NEW.dropoff_location) / 1000.0 * 4 + 5;
    v_ceiling := ceil(
      GREATEST(COALESCE(v_min_fare, 0),
               COALESCE(v_base, 0) + COALESCE(v_per_km, 0) * v_route_km
                 + COALESCE(v_per_min, 0) * v_route_km * 6)
      * NEW.surge_multiplier * 1.5);

    IF v_ceiling > 0 AND NEW.estimated_fare_cup > v_ceiling THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos confirmar el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_above_ceiling',
        HINT = format('estimated_fare_cup %s is above the ceiling %s for %s', NEW.estimated_fare_cup, v_ceiling, NEW.service_type);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public._write_ride_estimate_snapshot(p_ride rides, p_replace boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_svc                  RECORD;
  v_commission_rate      NUMERIC;
  v_corp_commission_rate NUMERIC;
  v_eff_per_km           INTEGER;
  v_commission_amount    INTEGER;
  v_rule_id              uuid;
  v_now_t                time;
  v_now_dow              int;
  v_exists               boolean;
BEGIN
  IF p_ride.estimated_fare_cup IS NULL OR p_ride.estimated_fare_cup <= 0 THEN
    RETURN;
  END IF;

  v_exists := EXISTS (
    SELECT 1 FROM public.ride_pricing_snapshots
    WHERE ride_id = p_ride.id AND snapshot_type = 'estimate'
  );
  IF v_exists AND NOT p_replace THEN
    RETURN;
  END IF;

  SELECT * INTO v_svc
  FROM public.service_type_configs
  WHERE slug = p_ride.service_type AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  BEGIN
    v_now_t   := (now() AT TIME ZONE public.cuba_tz())::time;
    v_now_dow := EXTRACT(dow FROM now() AT TIME ZONE public.cuba_tz())::int;
    SELECT pr.id INTO v_rule_id
    FROM public.pricing_rules pr
    WHERE pr.service_type = p_ride.service_type
      AND pr.is_active = true
      AND (pr.time_window_start IS NULL OR pr.time_window_end IS NULL OR
           CASE WHEN pr.time_window_start <= pr.time_window_end
                THEN v_now_t >= pr.time_window_start AND v_now_t < pr.time_window_end
                ELSE v_now_t >= pr.time_window_start OR v_now_t < pr.time_window_end END)
      AND (pr.day_of_week IS NULL OR array_length(pr.day_of_week, 1) IS NULL
           OR v_now_dow = ANY(pr.day_of_week))
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_rule_id := NULL;
  END;

  v_eff_per_km := COALESCE(p_ride.driver_custom_rate_cup, v_svc.per_km_rate_cup);

  SELECT (value #>> '{}')::NUMERIC INTO v_commission_rate
  FROM public.platform_config WHERE key = 'commission_rate';
  -- Guard: 0 / NULL / out-of-range (>=1) is invalid -> fall back to 15%.
  IF v_commission_rate IS NULL OR v_commission_rate <= 0 OR v_commission_rate >= 1 THEN
    v_commission_rate := 0.15;
  END IF;

  IF p_ride.corporate_account_id IS NOT NULL THEN
    SELECT commission_percent / 100.0 INTO v_corp_commission_rate
    FROM public.corporate_accounts WHERE id = p_ride.corporate_account_id;
  END IF;

  IF v_corp_commission_rate IS NOT NULL AND v_corp_commission_rate < v_commission_rate THEN
    v_commission_amount := ROUND(p_ride.estimated_fare_cup * v_corp_commission_rate)::int;
  ELSE
    v_commission_amount := ROUND(p_ride.estimated_fare_cup * v_commission_rate)::int;
  END IF;

  IF v_exists THEN
    UPDATE public.ride_pricing_snapshots SET (
      base_fare, per_km_rate, per_minute_rate,
      distance_m, duration_s, surge_multiplier, subtotal,
      commission_rate, commission_amount, total, pricing_rule_id,
      exchange_rate_usd_cup, total_trc,
      min_fare, corporate_commission_rate, default_commission_rate_snapshot
    ) = (
      v_svc.base_fare_cup, v_eff_per_km, v_svc.per_minute_rate_cup,
      p_ride.estimated_distance_m, p_ride.estimated_duration_s, p_ride.surge_multiplier,
      p_ride.estimated_fare_cup,
      COALESCE(v_corp_commission_rate, v_commission_rate),
      v_commission_amount,
      p_ride.estimated_fare_cup,
      v_rule_id,
      p_ride.exchange_rate_usd_cup, p_ride.estimated_fare_trc,
      v_svc.min_fare_cup, v_corp_commission_rate, v_commission_rate
    )
    WHERE ride_id = p_ride.id AND snapshot_type = 'estimate';
  ELSE
    INSERT INTO public.ride_pricing_snapshots (
      ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
      distance_m, duration_s, surge_multiplier, subtotal,
      commission_rate, commission_amount, total, pricing_rule_id,
      exchange_rate_usd_cup, total_trc,
      min_fare, corporate_commission_rate, default_commission_rate_snapshot
    ) VALUES (
      p_ride.id, 'estimate',
      v_svc.base_fare_cup, v_eff_per_km, v_svc.per_minute_rate_cup,
      p_ride.estimated_distance_m, p_ride.estimated_duration_s, p_ride.surge_multiplier,
      p_ride.estimated_fare_cup,
      COALESCE(v_corp_commission_rate, v_commission_rate),
      v_commission_amount,
      p_ride.estimated_fare_cup,
      v_rule_id,
      p_ride.exchange_rate_usd_cup, p_ride.estimated_fare_trc,
      v_svc.min_fare_cup, v_corp_commission_rate, v_commission_rate
    );
  END IF;
END;
$function$;
CREATE OR REPLACE FUNCTION public.tg_rides_create_estimate_snapshot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  -- 00628: the body moved to _write_ride_estimate_snapshot, shared with the type change.
  PERFORM public._write_ride_estimate_snapshot(NEW, false);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'tg_rides_create_estimate_snapshot failed for ride %: % %',
    NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public._ride_service_change_error(p_ride rides, p_service_type text, p_fare_cup integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_svc public.service_type_configs%ROWTYPE;
BEGIN
  IF p_ride.status <> 'searching' THEN
    RETURN 'ride_not_searching';
  END IF;
  -- The change dispatches the ride at once, and a driver who accepts it hours early is
  -- cancelled by stale_pre_pickup (00282). The predicate of on_ride_insert_dispatch.
  IF COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now() THEN
    RETURN 'scheduled_not_due';
  END IF;
  IF COALESCE(p_ride.ride_mode, 'passenger') <> 'passenger' THEN
    RETURN 'cargo_not_supported';
  END IF;
  IF p_ride.corporate_account_id IS NOT NULL THEN
    RETURN 'corporate_not_supported';
  END IF;
  -- A prepaid ride cannot change its amount silently. Mixed can: its wallet part is capped at
  -- the balance when the ride completes.
  IF p_ride.payment_method::text NOT IN ('cash', 'tricicoin', 'mixed') THEN
    RETURN 'payment_method_not_supported';
  END IF;
  -- An accepted invitee would be charged a share of a fare they never saw.
  IF EXISTS (SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride.id) THEN
    RETURN 'split_not_supported';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ride_waypoints w WHERE w.ride_id = p_ride.id) THEN
    RETURN 'waypoints_not_supported';
  END IF;
  IF NULLIF(btrim(COALESCE(p_service_type, '')), '') IS NULL THEN
    RETURN 'invalid_service_type';
  END IF;
  IF p_service_type = p_ride.service_type THEN
    RETURN 'same_service_type';
  END IF;
  -- A passenger ride only goes to a type that carries passengers: max_passengers 0 marks a
  -- cargo type (mensajeria, or triciclo_cargo from 00058 if it is ever activated).
  SELECT * INTO v_svc FROM public.service_type_configs WHERE slug = p_service_type AND is_active;
  IF NOT FOUND OR p_service_type IN ('mensajeria', 'moto_deportiva')  -- 00679: never changed into Moto Deportiva
     OR COALESCE(v_svc.max_passengers, 0) <= 0 THEN
    RETURN 'service_type_unavailable';
  END IF;
  IF COALESCE(p_ride.passenger_count, 1) > v_svc.max_passengers THEN
    RETURN 'too_many_passengers';
  END IF;
  IF p_fare_cup IS NULL OR p_fare_cup < v_svc.min_fare_cup THEN
    RETURN 'fare_below_minimum';
  END IF;
  -- A typo guard: at most five times the larger of the current fare and the new type's minimum
  -- fare. The minimum keeps the bound usable for a ride with a 0 fare and for a much pricier type.
  IF p_fare_cup > 5 * GREATEST(COALESCE(p_ride.estimated_fare_cup, 0), v_svc.min_fare_cup) THEN
    RETURN 'fare_out_of_range';
  END IF;
  -- complete_ride_and_pay charges a TriciCoin ride from the rider's customer_cash, uncapped, and
  -- that balance may not go negative: a fare the rider cannot pay would leave the driver unable
  -- to finish the ride. The rider app books it only with 1.2 times the fare.
  IF p_ride.payment_method::text = 'tricicoin' AND NOT EXISTS (
       SELECT 1 FROM public.wallet_accounts w
       WHERE w.user_id = p_ride.customer_id
         AND w.account_type = 'customer_cash'
         AND w.balance - COALESCE(w.held_balance, 0) >= ceil(p_fare_cup * 1.2)) THEN
    RETURN 'rider_balance_too_low';
  END IF;
  RETURN NULL;
END;
$function$;

CREATE TRIGGER trg_rides_validate_estimated_fare BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION tg_rides_validate_estimated_fare();
CREATE TRIGGER rides_create_estimate_snapshot AFTER INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION tg_rides_create_estimate_snapshot();

-- Production's grants on these functions.
REVOKE ALL ON FUNCTION public._ride_service_change_error(public.rides, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._write_ride_estimate_snapshot(public.rides, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.recompute_cup_from_usd_prices() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tg_rides_create_estimate_snapshot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._ride_service_change_error(public.rides, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public._write_ride_estimate_snapshot(public.rides, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.recompute_cup_from_usd_prices() TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_rides_create_estimate_snapshot() TO service_role;

RESET ROLE;

-- The scaffold must hold production's bodies byte for byte.
DO $md5$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc) || '/' || length(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('tg_rides_validate_estimated_fare', '7640f61352e98a66fb890eb03f1f036c/3283'),
    ('_write_ride_estimate_snapshot',    '34756a7ea1e38b482cd1c1e0aa9865a7/4248'),
    ('_ride_service_change_error',       'f782b9188ac8807f9592be7e5508e09e/3148'),
    ('recompute_cup_from_usd_prices',    'efe8f2d7403b9637be4caff2250b841e/1300'),
    ('tg_rides_create_estimate_snapshot','cf0cdf9863bc96a4422e96f4006eab74/324'),
    ('cuba_tz',                          '473c67ed19be15450f4bba4b42745ec5/166')
  ) AS e(name, sig)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE coalesce(md5(p.prosrc) || '/' || length(p.prosrc), '') <> e.sig;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: not production''s body: %', v_bad;
  END IF;
END
$md5$;
