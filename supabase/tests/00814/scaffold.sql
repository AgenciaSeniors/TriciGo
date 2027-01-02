-- Scaffold of the rehearsal of migration 00814 (TG-468).
-- Real: the r_insert, r_update and customer policies of rides (00001), those of ride_waypoints
-- (00029, 00171), the grants of rides (Supabase's, minus what 00634 took away), the functions of
-- live-bodies.sql (the stops' guard and the fare recalc), and create_ride_with_delivery and
-- create_ride_with_stops, loaded from their own migrations.
-- Stand-ins, kept minimal and labelled:
--   * the tables have only the columns the rehearsal uses, and their points are text: PostGIS is
--     not needed, because _waypoint_pricing charges 100 CUP and 1 km per stop instead of measuring;
--   * r_select_driver leaves out the offers, and the trigger 00733 asks for on delivery_details
--     does nothing;
--   * the other triggers of rides are left out, except one BEFORE INSERT trigger with the name of
--     a real one (rides_normalize_scheduling, 00451 body), to check the order they fire in;
--   * server_creates_ride plays the server's own functions (create_rides_for_recurring, 00435) and
--     server_adds_stop any other one: SECURITY DEFINER, owned by postgres.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
-- As in production: the service role skips RLS.
ALTER ROLE service_role BYPASSRLS;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer');
GRANT SELECT ON public.users TO anon, authenticated, service_role;
INSERT INTO public.users (id, role) VALUES
  ('a0000000-0000-4000-8000-0000000000a1', 'customer'),
  ('b0000000-0000-4000-8000-0000000000b2', 'customer'),
  ('d0000000-0000-4000-8000-0000000000d4', 'driver'),
  ('a0000000-0000-4000-8000-0000000000ad', 'admin');

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('admin', 'super_admin'));
$$;

CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
GRANT SELECT ON public.driver_profiles TO anon, authenticated, service_role;
INSERT INTO public.driver_profiles VALUES ('d1000000-0000-4000-8000-0000000000d4', 'd0000000-0000-4000-8000-0000000000d4');
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL);
INSERT INTO public.platform_config VALUES ('commission_rate', '0.15');

CREATE TABLE public.rides (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id        uuid NOT NULL REFERENCES public.users(id),
  driver_id          uuid REFERENCES public.driver_profiles(id),
  corporate_account_id uuid REFERENCES public.corporate_accounts(id),
  service_type       text NOT NULL,
  status             public.ride_status NOT NULL DEFAULT 'searching',
  ride_mode          text NOT NULL DEFAULT 'passenger',
  pickup_location    text NOT NULL,
  pickup_address     text NOT NULL,
  dropoff_location   text NOT NULL,
  dropoff_address    text NOT NULL,
  estimated_fare_cup integer NOT NULL DEFAULT 0,
  estimated_fare_trc integer,
  estimated_distance_m integer,
  estimated_duration_s integer,
  fare_raise_cup     integer NOT NULL DEFAULT 0,
  pickup_notes       text,
  scheduled_at       timestamptz,
  is_scheduled       boolean NOT NULL DEFAULT false,
  scheduled_notified boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY "r_insert" ON public.rides FOR INSERT WITH CHECK (customer_id = (SELECT auth.uid()));
CREATE POLICY "r_update" ON public.rides FOR UPDATE USING (customer_id = (SELECT auth.uid()) OR driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())) OR public.is_admin());
CREATE POLICY "r_select_customer" ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()) OR public.is_admin());
CREATE POLICY "r_select_driver" ON public.rides FOR SELECT USING (driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())));
GRANT ALL ON public.rides TO anon, authenticated, service_role;
REVOKE TRUNCATE, TRIGGER ON public.rides FROM anon, authenticated;

-- 00451, the real body.
CREATE FUNCTION public.tg_rides_normalize_scheduling() RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  NEW.is_scheduled := (NEW.scheduled_at IS NOT NULL AND NEW.scheduled_at > now());
  NEW.scheduled_notified := false;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rides_normalize_scheduling BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_normalize_scheduling();

CREATE TYPE public.pricing_snapshot_type AS ENUM ('estimate', 'final');
CREATE TABLE public.ride_pricing_snapshots (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id             uuid NOT NULL REFERENCES public.rides(id),
  snapshot_type       public.pricing_snapshot_type NOT NULL,
  distance_m          integer NOT NULL DEFAULT 0,
  duration_s          integer NOT NULL DEFAULT 0,
  subtotal            integer NOT NULL,
  commission_amount   integer NOT NULL DEFAULT 0,
  total               integer NOT NULL,
  pre_waypoints_total integer
);

CREATE TABLE public.ride_waypoints (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id     uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sort_order  integer NOT NULL,
  location    text NOT NULL,
  address     text NOT NULL,
  arrived_at  timestamptz,
  departed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ride_waypoints ENABLE ROW LEVEL SECURITY;
CREATE POLICY waypoint_select ON public.ride_waypoints FOR SELECT USING (
  ride_id IN (SELECT id FROM public.rides WHERE customer_id = auth.uid())
  OR ride_id IN (SELECT r.id FROM public.rides r JOIN public.driver_profiles dp ON r.driver_id = dp.id WHERE dp.user_id = auth.uid())
  OR public.is_admin());
CREATE POLICY ride_waypoints_customer_insert ON public.ride_waypoints FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM public.rides r WHERE r.id = ride_waypoints.ride_id AND r.customer_id = auth.uid()));
CREATE POLICY ride_waypoints_customer_update ON public.ride_waypoints FOR UPDATE USING (
  EXISTS (SELECT 1 FROM public.rides r WHERE r.id = ride_waypoints.ride_id AND r.customer_id = auth.uid()));
CREATE POLICY ride_waypoints_customer_delete ON public.ride_waypoints FOR DELETE USING (
  EXISTS (SELECT 1 FROM public.rides r WHERE r.id = ride_waypoints.ride_id AND r.customer_id = auth.uid()));
CREATE POLICY ride_waypoints_driver_update ON public.ride_waypoints FOR UPDATE USING (
  EXISTS (SELECT 1 FROM public.rides r JOIN public.driver_profiles dp ON dp.id = r.driver_id
           WHERE r.id = ride_waypoints.ride_id AND dp.user_id = auth.uid()));

CREATE TABLE public.delivery_details (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id             uuid NOT NULL UNIQUE REFERENCES public.rides(id),
  package_description text,
  recipient_name      text,
  recipient_phone     text
);
GRANT ALL ON public.ride_waypoints, public.delivery_details TO anon, authenticated, service_role;
-- 00733 stops when this trigger is missing. Here it does nothing.
CREATE FUNCTION public.tg_nothing() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$;
CREATE TRIGGER trg_dispatch_on_delivery_details AFTER INSERT ON public.delivery_details
  FOR EACH ROW EXECUTE FUNCTION public.tg_nothing();

-- Stand-in for 00386 (see the header).
CREATE FUNCTION public._waypoint_pricing(p_ride_id uuid, p_extra_lat double precision DEFAULT NULL, p_extra_lng double precision DEFAULT NULL)
RETURNS TABLE(path_road_m int, extra_road_m int, surcharge_cup int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_catalog' AS $$
DECLARE v_stops int;
BEGIN
  SELECT count(*) INTO v_stops FROM ride_waypoints WHERE ride_id = p_ride_id;
  RETURN QUERY SELECT 5000 + 1000 * v_stops, 1000 * v_stops, 100 * v_stops;
END;
$$;

\ir live-bodies.sql
REVOKE ALL ON FUNCTION public.tg_ride_waypoints_client_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ride_waypoints_client_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_client_guard();
CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();

CREATE FUNCTION public.server_adds_stop(p_ride uuid) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog' AS $$
  INSERT INTO ride_waypoints (ride_id, sort_order, location, address) VALUES (p_ride, 9, 'POINT(-82.37 23.136)', 'Servidor');
$$;

CREATE FUNCTION public.server_creates_ride(p_customer uuid, p_created_at timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE v_id uuid;
BEGIN
  IF p_created_at IS NULL THEN
    INSERT INTO rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, scheduled_at)
    VALUES (p_customer, 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', now() + interval '1 day')
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, created_at)
    VALUES (p_customer, 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', p_created_at)
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;

\ir ../../migrations/00733_create_ride_with_delivery.sql
\ir ../../migrations/00773_create_ride_with_stops.sql

RESET ROLE;

-- The copied bodies are the ones production runs (see live-bodies.sql for where each md5 is from).
DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('_ride_context_for_caller',            '826331ee1be732c71ef99af7a5c1208e', 390),
      ('tg_ride_waypoints_client_guard',      '8acf68773b3636e42e4ae92cf2eb9f14', 2965),
      ('recalc_ride_estimate_with_waypoints', '07dc4362dd5d8dff434bd950b9c8e67f', 2727)) v(fn, md5, len)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                    AND p.proname = r.fn AND md5(p.prosrc) = r.md5 AND length(p.prosrc) = r.len) THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END
$md5$;
