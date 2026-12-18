-- Scaffold of 00780: the price tables, the columns the guards read, and the two band readers as
-- 00628/00660 + 00670 leave them (the md5 check at the end compares them with 00670).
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

SET ROLE postgres;
CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TABLE public.users (id uuid PRIMARY KEY, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.exchange_rates (usd_cup_rate numeric, is_current boolean);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric);
CREATE TABLE public.service_type_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE,
  name_es text NOT NULL, name_en text NOT NULL,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL,
  per_minute_rate_cup integer NOT NULL, min_fare_cup integer NOT NULL,
  base_fare_usd numeric, per_km_rate_usd numeric, per_minute_rate_usd numeric, min_fare_usd numeric,
  per_wait_minute_rate_usd numeric,
  per_wait_minute_rate_cup integer NOT NULL DEFAULT 0, free_wait_minutes integer NOT NULL DEFAULT 5,
  max_passengers integer NOT NULL DEFAULT 2, icon_name text NOT NULL DEFAULT 'car',
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), zone_id uuid, city_id uuid, service_type text NOT NULL,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL,
  per_minute_rate_cup integer NOT NULL, min_fare_cup integer NOT NULL,
  base_fare_usd numeric, per_km_rate_usd numeric, per_minute_rate_usd numeric, min_fare_usd numeric,
  per_wait_minute_rate_usd numeric,
  per_wait_minute_rate_cup integer,
  time_window_start time, time_window_end time, day_of_week integer[],
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid, service_type text NOT NULL, ride_mode text NOT NULL DEFAULT 'passenger',
  estimated_fare_cup integer, estimated_fare_trc integer, estimated_distance_m integer, estimated_duration_s integer,
  surge_multiplier numeric DEFAULT 1, driver_custom_rate_cup integer, corporate_account_id uuid, exchange_rate_usd_cup numeric);
CREATE TABLE public.delivery_details (ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE CASCADE, estimated_weight_kg numeric(6,2),  -- 00084, as in production
  client_accompanies boolean NOT NULL DEFAULT false);
CREATE TABLE public.ride_pricing_snapshots (
  ride_id uuid, snapshot_type text, base_fare integer, per_km_rate integer, per_minute_rate integer, distance_m integer,
  duration_s integer, surge_multiplier numeric, subtotal integer, commission_rate numeric, commission_amount integer, total integer,
  pricing_rule_id uuid REFERENCES public.pricing_rules(id), exchange_rate_usd_cup numeric, total_trc integer,
  min_fare integer, corporate_commission_rate numeric, default_commission_rate_snapshot numeric, created_at timestamptz DEFAULT now(),
  zone_min_fare integer, pricing_zone_id uuid);
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'Etc/GMT+4' $$;
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_default) $$;
-- Only its presence matters to 00780.
CREATE FUNCTION public.create_ride_with_delivery(p_ride jsonb, p_delivery jsonb, p_waypoints jsonb DEFAULT NULL)
RETURNS public.rides LANGUAGE sql AS $$ SELECT NULL::public.rides $$;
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

-- The body 00725 left in production (zone minimums), copied from supabase/migrations/00725_zone_fare_minimums.sql.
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
  v_zone_min             integer;
  v_zone_id              uuid;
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

  -- 00725: the zone minimum of the route, for reports (the charge is still the
  -- declared fare).
  BEGIN
    SELECT zm.min_fare_cup, zm.zone_id INTO v_zone_min, v_zone_id
    FROM public._zone_fare_minimum(p_ride.service_type, p_ride.ride_mode,
                                   p_ride.pickup_location, p_ride.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
    v_zone_id  := NULL;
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
      min_fare, corporate_commission_rate, default_commission_rate_snapshot,
      zone_min_fare, pricing_zone_id
    ) = (
      v_svc.base_fare_cup, v_eff_per_km, v_svc.per_minute_rate_cup,
      p_ride.estimated_distance_m, p_ride.estimated_duration_s, p_ride.surge_multiplier,
      p_ride.estimated_fare_cup,
      COALESCE(v_corp_commission_rate, v_commission_rate),
      v_commission_amount,
      p_ride.estimated_fare_cup,
      v_rule_id,
      p_ride.exchange_rate_usd_cup, p_ride.estimated_fare_trc,
      v_svc.min_fare_cup, v_corp_commission_rate, v_commission_rate,
      v_zone_min, v_zone_id
    )
    WHERE ride_id = p_ride.id AND snapshot_type = 'estimate';
  ELSE
    INSERT INTO public.ride_pricing_snapshots (
      ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
      distance_m, duration_s, surge_multiplier, subtotal,
      commission_rate, commission_amount, total, pricing_rule_id,
      exchange_rate_usd_cup, total_trc,
      min_fare, corporate_commission_rate, default_commission_rate_snapshot,
      zone_min_fare, pricing_zone_id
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
      v_svc.min_fare_cup, v_corp_commission_rate, v_commission_rate,
      v_zone_min, v_zone_id
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public._wait_charge_for(
  p_service_type text, p_arrived_at timestamptz, p_pickup_at timestamptz,
  OUT wait_minutes integer, OUT billable_minutes integer, OUT charge integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_svc public.service_type_configs%ROWTYPE;
  v_wait_seconds numeric;
  v_max_billable integer;
  v_band_rate integer;
  v_at_t time;
  v_at_dow int;
BEGIN
  IF p_arrived_at IS NULL OR p_pickup_at IS NULL THEN
    wait_minutes := 0; billable_minutes := 0; charge := 0;
    RETURN;
  END IF;
  SELECT * INTO v_svc FROM public.service_type_configs WHERE slug = p_service_type;
  v_wait_seconds := EXTRACT(EPOCH FROM (p_pickup_at - p_arrived_at));
  wait_minutes := GREATEST(0, FLOOR(v_wait_seconds / 60)::integer);
  billable_minutes := GREATEST(0, wait_minutes - COALESCE(v_svc.free_wait_minutes, 5));
  v_max_billable := GREATEST(0, public.get_platform_config_numeric('max_billable_wait_minutes', 20)::integer);
  billable_minutes := LEAST(billable_minutes, v_max_billable);

  -- 00502: the rate of the band the wait STARTED in (Havana time).
  BEGIN
    v_at_t   := (p_arrived_at AT TIME ZONE public.cuba_tz(p_arrived_at))::time;
    v_at_dow := EXTRACT(dow FROM (p_arrived_at AT TIME ZONE public.cuba_tz(p_arrived_at)))::int;
    SELECT pr.per_wait_minute_rate_cup INTO v_band_rate
    FROM public.pricing_rules pr
    WHERE pr.service_type = p_service_type
      AND pr.is_active = true
      AND pr.per_wait_minute_rate_cup IS NOT NULL
      AND (pr.time_window_start IS NULL OR pr.time_window_end IS NULL OR
           CASE WHEN pr.time_window_start <= pr.time_window_end
                THEN v_at_t >= pr.time_window_start AND v_at_t < pr.time_window_end
                ELSE v_at_t >= pr.time_window_start OR v_at_t < pr.time_window_end END)
      AND (pr.day_of_week IS NULL OR array_length(pr.day_of_week, 1) IS NULL
           OR v_at_dow = ANY(pr.day_of_week))
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_band_rate := NULL;
  END;

  charge := billable_minutes * COALESCE(v_band_rate, v_svc.per_wait_minute_rate_cup, 0);
END;
$function$;

INSERT INTO public.exchange_rates VALUES (500, true);
INSERT INTO public.users VALUES ('00000000-0000-4000-8000-000000000001', false), ('00000000-0000-4000-8000-000000000002', true);
INSERT INTO public.service_type_configs (slug, name_es, name_en, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup,
  base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd, per_wait_minute_rate_cup, per_wait_minute_rate_usd, max_passengers)
VALUES ('moto_standard', 'Moto', 'Moto', 500, 100, 10, 1000, 1, 0.2, 0.02, 2, 50, 0.1, 1),
       ('triciclo_basico', 'Triciclo', 'Triciclo', 1000, 200, 20, 1500, 2, 0.4, 0.04, 3, 50, 0.1, 4);
-- b covers the same hours as a; c is another window.
INSERT INTO public.pricing_rules (id, service_type, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup,
  base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd, per_wait_minute_rate_cup, per_wait_minute_rate_usd, time_window_start, time_window_end)
VALUES ('bbbbbbbb-0000-4000-8000-000000000000', 'moto_standard', 1500, 100, 10, 1000, 3, 0.2, 0.02, 2, 90, 0.18, '00:00', '12:00'),
       ('aaaaaaaa-0000-4000-8000-000000000000', 'moto_standard', 1200, 100, 10, 1000, 2.4, 0.2, 0.02, 2, 60, 0.12, '00:00', '12:00'),
       ('cccccccc-0000-4000-8000-000000000000', 'moto_standard', 700, 100, 10, 1000, 1.4, 0.2, 0.02, 2, NULL, NULL, '12:00', '00:00');
DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = '_write_ride_estimate_snapshot') <> '73b01d2c08c3df99ce319a203d380b55'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE proname = '_wait_charge_for') <> 'cd7a8577019dd8945d6e5575639e63ea' THEN
    RAISE EXCEPTION 'the band readers are not the bodies of 00670 and 00725';
  END IF;
END
$md5$;
RESET ROLE;
