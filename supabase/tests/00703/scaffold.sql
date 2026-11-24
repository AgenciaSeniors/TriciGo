-- Scaffold of the rehearsal of migration 00703: ride_location_events with its two policies as they
-- were in production on 2026-11-23 (rl_select's USING has md5 12d0ba590cacf4f790f2572c35a706ee as
-- printed by pg_get_expr, checked when copied), and the columns of rides and driver_profiles they read.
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

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE);
CREATE TABLE public.rides (id uuid PRIMARY KEY, customer_id uuid NOT NULL, driver_id uuid REFERENCES public.driver_profiles (id),
  status public.ride_status NOT NULL);
CREATE TABLE public.ride_location_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ride_id uuid NOT NULL REFERENCES public.rides (id),
  driver_id uuid NOT NULL REFERENCES public.driver_profiles (id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  client_event_id uuid);
CREATE UNIQUE INDEX idx_ride_location_dedup ON public.ride_location_events (ride_id, recorded_at);

-- Stand-in for is_admin(): an admin only when the rehearsal says so. The real one is plpgsql (00592);
-- pg_get_expr prints the call the same way, so the md5 guard does not depend on it.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('rehearsal.is_admin', true), '') = '1' $$;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

ALTER TABLE public.ride_location_events ENABLE ROW LEVEL SECURITY;

-- The live policies (pg_get_expr), unchanged.
CREATE POLICY rl_insert ON public.ride_location_events FOR INSERT
  WITH CHECK ((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))));
CREATE POLICY rl_select ON public.ride_location_events FOR SELECT
  USING ((is_admin() OR (ride_id IN ( SELECT rides.id
   FROM rides
  WHERE (rides.customer_id = ( SELECT auth.uid() AS uid)))) OR (ride_id IN ( SELECT r.id
   FROM rides r
  WHERE ((r.driver_id IN ( SELECT dp.id
           FROM driver_profiles dp
          WHERE (dp.user_id = ( SELECT auth.uid() AS uid)))) AND (r.status = ANY (ARRAY['accepted'::ride_status, 'driver_en_route'::ride_status, 'arrived_at_pickup'::ride_status, 'in_progress'::ride_status, 'arrived_at_destination'::ride_status, 'disputed'::ride_status])))))));

-- Grants as in production: authenticated inserts and reads, anon reads (00659).
GRANT SELECT ON public.ride_location_events TO anon;
GRANT SELECT, INSERT ON public.ride_location_events TO authenticated;
GRANT ALL ON public.ride_location_events TO service_role;
GRANT SELECT ON public.rides, public.driver_profiles TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.ride_location_events_id_seq TO authenticated, service_role;

RESET ROLE;
