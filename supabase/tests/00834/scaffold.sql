-- Scaffold of the rehearsal of 00834: a stop added to a ride paid by a company, with production's
-- bodies (live-bodies.sql; the end of this file checks each md5) and the policies of rides and
-- ride_waypoints (00001, 00029, 00171).
-- Stand-ins: the tables have only the columns those bodies use; cuba_tz() and is_admin() are short
-- versions; tg_snapshot leaves the estimate a ride is created with; the other triggers of rides are
-- left out, except stand_in_error, which plays any other error that a new fare can meet.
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
GRANT USAGE ON SCHEMA extensions TO postgres, anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE FUNCTION public.cuba_tz() RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'America/Havana'::text $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
INSERT INTO public.platform_config VALUES ('commission_rate', '0.15');
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, per_km_rate_cup integer, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.service_type_configs VALUES ('auto_standard', 300, true);

CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL);
GRANT SELECT ON public.driver_profiles TO authenticated;

CREATE TABLE public.corporate_accounts (
  id uuid PRIMARY KEY, status text NOT NULL, created_by uuid NOT NULL, commission_percent numeric,
  per_ride_cap_trc integer NOT NULL DEFAULT 0, monthly_budget_trc integer NOT NULL DEFAULT 0,
  allowed_service_types text[] NOT NULL DEFAULT '{}'::text[]);
CREATE TABLE public.corporate_employees (corporate_account_id uuid NOT NULL, user_id uuid NOT NULL, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, account_type text NOT NULL,
  balance integer NOT NULL DEFAULT 0, held_balance integer NOT NULL DEFAULT 0);
CREATE TABLE public.corporate_rides (corporate_account_id uuid NOT NULL, fare_trc integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  driver_id uuid,
  status public.ride_status NOT NULL DEFAULT 'searching',
  service_type text NOT NULL,
  ride_mode text NOT NULL DEFAULT 'passenger',
  payment_method text NOT NULL DEFAULT 'cash',
  corporate_account_id uuid,
  pickup_location geography, dropoff_location geography,
  surge_multiplier numeric DEFAULT 1.0,
  driver_custom_rate_cup integer,
  estimated_distance_m integer DEFAULT 0,
  estimated_duration_s integer DEFAULT 0,
  estimated_fare_cup integer NOT NULL DEFAULT 0,
  estimated_fare_trc integer NOT NULL DEFAULT 0,
  fare_raise_cup integer NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_insert ON public.rides FOR INSERT WITH CHECK (customer_id = (SELECT auth.uid()));
CREATE POLICY r_update ON public.rides FOR UPDATE USING (customer_id = (SELECT auth.uid()) OR driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())) OR public.is_admin());
CREATE POLICY r_select ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()) OR driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())));
GRANT SELECT, INSERT, UPDATE ON public.rides TO authenticated;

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
ALTER TABLE public.ride_waypoints ENABLE ROW LEVEL SECURITY;
CREATE POLICY waypoint_select ON public.ride_waypoints FOR SELECT USING (ride_id IN (SELECT id FROM public.rides));
CREATE POLICY ride_waypoints_customer_insert ON public.ride_waypoints FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM public.rides r WHERE r.id = ride_waypoints.ride_id AND r.customer_id = auth.uid()));
CREATE POLICY ride_waypoints_customer_delete ON public.ride_waypoints FOR DELETE USING (
  EXISTS (SELECT 1 FROM public.rides r WHERE r.id = ride_waypoints.ride_id AND r.customer_id = auth.uid()));
CREATE POLICY ride_waypoints_driver_update ON public.ride_waypoints FOR UPDATE USING (
  EXISTS (SELECT 1 FROM public.rides r JOIN public.driver_profiles dp ON dp.id = r.driver_id
           WHERE r.id = ride_waypoints.ride_id AND dp.user_id = auth.uid()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ride_waypoints TO authenticated;

CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  snapshot_type text NOT NULL,
  distance_m integer, duration_s integer, subtotal integer, commission_amount integer DEFAULT 0, total integer,
  pre_waypoints_total integer, pre_waypoints_distance_m integer, booked_distance_m integer,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.delivery_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES public.rides(id),
  package_description text, recipient_name text, recipient_phone text);
GRANT SELECT, INSERT ON public.delivery_details TO authenticated;

\ir live-bodies.sql
REVOKE ALL ON FUNCTION public.tg_recalc_fare_on_waypoint_change(), public.recalc_ride_estimate_with_waypoints(uuid),
  public._waypoint_pricing(uuid, double precision, double precision), public.tg_ride_waypoints_client_guard() FROM PUBLIC;

CREATE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF corporate_account_id, payment_method, estimated_fare_trc
  ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate();
CREATE TRIGGER trg_ride_waypoints_client_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_client_guard();
CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();

CREATE FUNCTION public.tg_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, distance_m, duration_s, subtotal, total)
  VALUES (NEW.id, 'estimate', NEW.estimated_distance_m, NEW.estimated_duration_s, NEW.estimated_fare_cup, NEW.estimated_fare_cup);
  RETURN NULL;
END $$;
CREATE TRIGGER trg_snapshot AFTER INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_snapshot();

-- The errors a test asks for with rehearsal.error = '<sqlstate>|<detail>'.
CREATE FUNCTION public.tg_stand_in_error() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v text := nullif(current_setting('rehearsal.error', true), '');
BEGIN
  IF v IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = split_part(v, '|', 1), MESSAGE = 'otro error', DETAIL = split_part(v, '|', 2);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stand_in_error BEFORE UPDATE OF estimated_fare_trc ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_stand_in_error();

RESET ROLE;

-- The md5 read in production on 2026-12-25.
DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('_waypoint_pricing',                   'eea411ce6aeacbdcae95285270166fba'),
      ('_haversine_m',                        '208982f90a2c34e72cccef29542b145a'),
      ('_vehicle_trip_duration_s',            '1bed2bde832a1bfa7494044eafc2b51a'),
      ('recalc_ride_estimate_with_waypoints', '6aeb8724195c124f266c974b3767acf5'),
      ('tg_recalc_fare_on_waypoint_change',   'dee7178bdff433ee931ba8bcc90b45fb'),
      ('tg_rides_validate_corporate',         '48e76f032b380bf3fbe8d1814b4adb5c'),
      ('_ride_context_for_caller',            '826331ee1be732c71ef99af7a5c1208e'),
      ('tg_ride_waypoints_client_guard',      '7435438c4d001ff9e089b1a036b928a0'),
      ('create_ride_with_stops',              '6cc9baf87f8256b80aa5b8e2bdccdea3'),
      ('create_ride_with_delivery',           '7ed843f890417066734778d99a8fad52')) v(fn, md5)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                    AND p.proname = r.fn AND md5(p.prosrc) = r.md5) THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END
$md5$;
