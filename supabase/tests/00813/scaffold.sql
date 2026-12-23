-- Scaffold of the rehearsal of 00813: the tables the two live functions read, with the columns they
-- use, and those functions as 00725 left them (production's on 2026-12-23, md5 checked at the end).
-- Production values of that day: the tariff of every service involved.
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
-- As in production: a new function is executable by the clients until a migration revokes it.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

-- Stand-ins for production's role checks: rehearsal.role = 'admin' / 'super_admin' in the session.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT auth.uid() IS NOT NULL AND coalesce(current_setting('rehearsal.role', true), '') IN ('admin', 'super_admin') $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT auth.uid() IS NOT NULL AND coalesce(current_setting('rehearsal.role', true), '') = 'super_admin' $$;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'in_progress', 'completed', 'canceled');
CREATE TYPE public.payment_method AS ENUM ('cash', 'tricicoin', 'mixed', 'corporate');

CREATE TABLE public.users (id uuid PRIMARY KEY);
INSERT INTO public.users VALUES ('00000000-0000-0000-0000-000000000001'), ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL REFERENCES public.users(id), action text NOT NULL,
  target_type text NOT NULL, target_id text NOT NULL, old_values jsonb, new_values jsonb, reason text,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.feature_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL UNIQUE, value boolean NOT NULL DEFAULT false,
  description text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.feature_flags (key, value) VALUES ('scheduled_rides_enabled', true);
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
CREATE POLICY ff_select ON public.feature_flags FOR SELECT USING (true);
CREATE POLICY ff_super_admin_insert ON public.feature_flags FOR INSERT WITH CHECK (public.is_super_admin());
CREATE POLICY ff_super_admin_update ON public.feature_flags FOR UPDATE USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());
CREATE POLICY ff_super_admin_delete ON public.feature_flags FOR DELETE USING (public.is_super_admin());
GRANT ALL ON public.feature_flags TO anon, authenticated, service_role;

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.zones (id uuid PRIMARY KEY, name text, boundary geography(MultiPolygon, 4326), is_active boolean);
CREATE TABLE public.zone_fare_minimums (zone_id uuid, service_type text, min_fare_cup integer, is_active boolean);
CREATE TABLE public.pricing_experiments (status text, variant_a_multiplier numeric, variant_b_multiplier numeric, service_type text);
CREATE TABLE public.service_type_configs (
  slug text PRIMARY KEY, base_fare_cup integer, per_km_rate_cup integer, per_minute_rate_cup integer, min_fare_cup integer,
  is_active boolean DEFAULT true, max_passengers integer DEFAULT 4);
INSERT INTO public.service_type_configs VALUES
  ('auto_confort', 1889, 1602, 0, 2533, true, 4), ('auto_standard', 290, 1158, 0, 1953, true, 4), ('bicicleta_envio', 0, 322, 0, 625, true, 0),
  ('mensajeria', 571, 499, 43, 2568, true, 0), ('moto_deportiva', 0, 403, 0, 569, true, 1), ('moto_standard', 0, 403, 0, 781, true, 1),
  ('triciclo_basico', 1020, 501, 0, 1684, true, 4), ('triciclo_premium', 2016, 602, 23, 6030, false, 4);
CREATE TABLE public.pricing_rules (
  service_type text, time_window_start time, base_fare_cup integer, per_km_rate_cup integer, per_minute_rate_cup integer,
  min_fare_cup integer, is_active boolean DEFAULT true);
INSERT INTO public.pricing_rules (service_type, time_window_start, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup) VALUES
  ('auto_standard', '00:00', 650, 1193, 97, 4142), ('auto_standard', '06:00', 232, 1038, 38, 1953),
  ('auto_standard', '12:00', 754, 801, 0, 1953), ('auto_standard', '18:00', 437, 1067, 59, 3347),
  ('bicicleta_envio', '00:00', 194, 396, 39, 1955), ('bicicleta_envio', '06:00', 0, 272, 15, 625),
  ('bicicleta_envio', '12:00', 345, 272, 0, 625), ('bicicleta_envio', '18:00', 178, 341, 23, 1242),
  ('moto_deportiva', '00:00', 243, 495, 49, 2232), ('moto_deportiva', '06:00', 0, 340, 19, 569),
  ('moto_deportiva', '12:00', 431, 340, 0, 569), ('moto_deportiva', '18:00', 223, 426, 29, 1340),
  ('moto_standard', '00:00', 243, 495, 49, 2444), ('moto_standard', '06:00', 0, 340, 19, 781),
  ('moto_standard', '12:00', 431, 340, 0, 781), ('moto_standard', '18:00', 223, 426, 29, 1552),
  ('triciclo_basico', '00:00', 825, 932, 78, 5278), ('triciclo_basico', '06:00', 251, 572, 29, 1684),
  ('triciclo_basico', '12:00', 1442, 430, 0, 1684), ('triciclo_basico', '18:00', 359, 736, 49, 3433);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid, service_type text NOT NULL,
  status public.ride_status NOT NULL DEFAULT 'searching', payment_method public.payment_method NOT NULL DEFAULT 'cash',
  ride_mode text NOT NULL DEFAULT 'passenger',
  pickup_location geography(Point, 4326) NOT NULL, dropoff_location geography(Point, 4326) NOT NULL,
  estimated_fare_cup integer NOT NULL DEFAULT 0, surge_multiplier numeric NOT NULL DEFAULT 1.0, corporate_account_id uuid,
  is_scheduled boolean NOT NULL DEFAULT false, scheduled_at timestamptz, passenger_count integer NOT NULL DEFAULT 1);
GRANT SELECT, INSERT ON public.rides TO authenticated;
CREATE TABLE public.ride_splits (ride_id uuid);
CREATE TABLE public.ride_waypoints (ride_id uuid);
CREATE TABLE public.wallet_accounts (user_id uuid, account_type text, balance integer, held_balance integer);

-- Production's live functions, byte for byte (supabase/migrations/00725_zone_fare_minimums.sql).
CREATE OR REPLACE FUNCTION public._zone_fare_minimum(
  p_service_type text, p_ride_mode text, p_pickup geography, p_dropoff geography)
 RETURNS TABLE(min_fare_cup integer, zone_id uuid, zone_name text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00725: the minimum of an active zone for a passenger ride that enters or
  -- leaves it (exactly one end inside). The highest one if two zones apply.
  SELECT m.min_fare_cup, z.id, z.name
  FROM public.zone_fare_minimums m
  JOIN public.zones z ON z.id = m.zone_id
  WHERE m.service_type = p_service_type
    AND m.is_active
    AND z.is_active
    AND COALESCE(p_ride_mode, 'passenger') = 'passenger'
    AND p_pickup IS NOT NULL
    AND p_dropoff IS NOT NULL
    AND ST_Covers(z.boundary, p_pickup) <> ST_Covers(z.boundary, p_dropoff)
  ORDER BY m.min_fare_cup DESC, z.id
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public._zone_fare_floor_enforced()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00725: the switch of the zone floor. The panel saves platform_config as
  -- text, so both the JSON boolean and the string count.
  SELECT COALESCE(lower((SELECT pc.value #>> '{}' FROM public.platform_config pc
                         WHERE pc.key = 'zone_fare_floor_enforced')) = 'true', false)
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
  v_zone_min integer;
  v_zone_mult numeric := 1;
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

  -- 00725: the zone minimum (the airport): a passenger ride that enters or
  -- leaves an active zone with a minimum for its service. The ceiling always
  -- counts it; the floor only with zone_fare_floor_enforced on, because the
  -- installed apps that predate the zone quote less. A failed lookup never
  -- blocks a ride.
  BEGIN
    SELECT zm.min_fare_cup INTO v_zone_min
    FROM public._zone_fare_minimum(NEW.service_type, NEW.ride_mode,
                                   NEW.pickup_location, NEW.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
    RAISE WARNING 'tg_rides_validate_estimated_fare: zone lookup failed: % %', SQLSTATE, SQLERRM;
  END;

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

  IF v_client AND v_zone_min IS NOT NULL AND NEW.estimated_fare_cup < v_zone_min
     AND public._zone_fare_floor_enforced() THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'El precio de este viaje cambió. Vuelve a calcularlo; si sigue igual, actualiza la app.',
      DETAIL = 'zone_fare_minimum',
      HINT = format('estimated_fare_cup %s is below the zone minimum %s for %s',
                    NEW.estimated_fare_cup, v_zone_min, NEW.service_type);
  END IF;

  -- 00631: the ceiling. The snapshot taken after this insert is what
  -- complete_ride_and_pay charges, and a promo above the commission pays the
  -- driver a share of it, so the fare a client declares must be one the
  -- tariff could produce: the most expensive band of the service, a route of
  -- 4 x the straight distance + 5 km driven at 10 km/h (6 min per km), the
  -- surge, and 50 % on top. 00725: and the zone minimum, below.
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

    -- 00725: the zone minimum times the surge and the highest active pricing
    -- experiment of the service. No 50 % on top: that margin is for the route,
    -- and the minimum does not depend on it (a promo above the commission pays
    -- the driver a share of whatever fits under the ceiling).
    IF v_zone_min IS NOT NULL THEN
      BEGIN
        SELECT GREATEST(1, COALESCE(max(GREATEST(e.variant_a_multiplier, e.variant_b_multiplier)), 1))
          INTO v_zone_mult
        FROM public.pricing_experiments e
        WHERE e.status = 'active' AND e.service_type = NEW.service_type;
      EXCEPTION WHEN OTHERS THEN
        v_zone_mult := 1.5;
      END;
      v_ceiling := GREATEST(v_ceiling, ceil(v_zone_min * NEW.surge_multiplier * v_zone_mult));
    END IF;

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

CREATE OR REPLACE FUNCTION public._ride_service_change_error(p_ride rides, p_service_type text, p_fare_cup integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_svc public.service_type_configs%ROWTYPE;
  v_zone_min integer;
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
  -- 00725: the zone minimum of the new type (the airport). It always widens the
  -- range below; it is a floor only with zone_fare_floor_enforced on. A failed
  -- lookup means no zone.
  BEGIN
    SELECT zm.min_fare_cup INTO v_zone_min
    FROM public._zone_fare_minimum(p_service_type, p_ride.ride_mode,
                                   p_ride.pickup_location, p_ride.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
  END;
  IF v_zone_min IS NOT NULL AND p_fare_cup < v_zone_min AND public._zone_fare_floor_enforced() THEN
    RETURN 'fare_below_minimum';
  END IF;
  -- A typo guard: at most five times the larger of the current fare and the new type's minimum
  -- fare. The minimum keeps the bound usable for a ride with a 0 fare and for a much pricier type.
  IF p_fare_cup > 5 * GREATEST(COALESCE(p_ride.estimated_fare_cup, 0), v_svc.min_fare_cup,
                               COALESCE(v_zone_min, 0)) THEN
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
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_estimated_fare();
REVOKE ALL ON FUNCTION public._ride_service_change_error(public.rides, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._zone_fare_minimum(text, text, geography, geography) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._zone_fare_floor_enforced() FROM PUBLIC, anon, authenticated;
RESET ROLE;

DO $sig$
BEGIN
  IF (SELECT string_agg(md5(prosrc) || '/' || length(prosrc), ',' ORDER BY length(prosrc)) FROM pg_proc
      WHERE proname IN ('tg_rides_validate_estimated_fare', '_ride_service_change_error'))
     <> 'f0a582bb615ed4c710e4973b7455a419/3825,dd6175282efbc6d805c19a77cedba82b/5319' THEN
    RAISE EXCEPTION 'the scaffold is not the production body';
  END IF;
END
$sig$;
