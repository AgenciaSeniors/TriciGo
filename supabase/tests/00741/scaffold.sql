-- Scaffold of the rehearsal of 00741: production's functions and triggers around a driver's
-- heartbeat and position (live-bodies.sql, read on 2026-12-10, md5 checked below), with the columns
-- of the tables they use. Owned by postgres, as in production, with the Supabase default privileges
-- (every new function in public executable by anon, authenticated and service_role), so a migration
-- that forgets its REVOKE leaves anon able to call it. Needs PostGIS, in public as in production.
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;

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

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');

CREATE TABLE public.users (
  id uuid PRIMARY KEY, role public.user_role NOT NULL DEFAULT 'customer', is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT false,
  current_location geography(Point, 4326),
  current_heading numeric,
  last_heartbeat_at timestamptz DEFAULT now(),
  auto_offline_at timestamptz,
  is_financially_eligible boolean DEFAULT true, negative_balance_since timestamptz,
  match_score numeric DEFAULT 50, acceptance_rate numeric DEFAULT 100, rating_avg numeric DEFAULT 5,
  total_rides integer DEFAULT 0, total_rides_completed integer DEFAULT 0, total_rides_offered integer DEFAULT 0,
  approved_at timestamptz, suspended_at timestamptz, suspended_reason text,
  grace_trips_remaining integer, quota_blocked boolean DEFAULT false,
  identity_number text, has_criminal_record boolean, criminal_record_details text,
  custom_per_km_rate_cup integer, created_at timestamptz DEFAULT now());
CREATE TABLE public.vehicles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid, is_active boolean);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL, driver_id uuid, status public.ride_status NOT NULL,
  accepted_at timestamptz, completed_at timestamptz, canceled_at timestamptz,
  driver_custom_rate_cup integer, proximity_pickup_notified_at timestamptz);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid, driver_profile_id uuid, status text, responded_at timestamptz);
CREATE TABLE public.dead_driver_releases (
  ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL, accepted_at timestamptz, driver_custom_rate_cup integer,
  proximity_pickup_notified_at timestamptz, released_at timestamptz NOT NULL, reclaimed_at timestamptz);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.rpc_attempt_log (
  rpc_name text, caller_uid uuid, target_id uuid, outcome text, metadata jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE public.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY, table_name text, record_id text, operation text,
  old_values jsonb, new_values jsonb, changed_by uuid, created_at timestamptz DEFAULT now());
CREATE TABLE public.driver_heartbeat_log (driver_profile_id uuid NOT NULL, beat_at timestamptz NOT NULL, is_online boolean);
CREATE TABLE public.ride_location_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_id uuid NOT NULL,
  location geography(Point, 4326) NOT NULL, heading numeric, speed numeric,
  recorded_at timestamptz NOT NULL DEFAULT now(), accuracy numeric, client_event_id uuid,
  received_at timestamptz DEFAULT now());
CREATE INDEX idx_ride_location_events_driver_id ON public.ride_location_events (driver_id);
CREATE INDEX idx_ride_location_events_recorded_at ON public.ride_location_events (recorded_at);
CREATE UNIQUE INDEX idx_ride_location_dedup ON public.ride_location_events (ride_id, recorded_at);

-- Out of the rehearsal: no ops function is acting, and there is no key to send a push with.
CREATE FUNCTION public._ops_acting_on(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;

\ir live-bodies.sql

REVOKE ALL ON FUNCTION public.get_driver_position(uuid), public.driver_heartbeat(uuid),
  public.update_driver_position(uuid, double precision, double precision, double precision, double precision, uuid)
  FROM PUBLIC, anon;

CREATE TRIGGER audit_driver_profiles AFTER INSERT OR UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.record_audit();
CREATE TRIGGER trg_driver_profiles_inactive_stays_offline BEFORE UPDATE OF is_online ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_inactive_stays_offline();
CREATE TRIGGER trg_driver_profiles_protect_admin_fields BEFORE UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_protect_admin_fields();
CREATE TRIGGER trg_driver_profiles_shift_intent BEFORE UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_shift_intent();
CREATE TRIGGER trg_ride_location_events_guard BEFORE INSERT ON public.ride_location_events
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_location_events_guard();

-- The two policies a driver's own write goes through, as in production.
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY dp_select_own ON public.driver_profiles FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR is_admin());
CREATE POLICY dp_update_own ON public.driver_profiles FOR UPDATE
  USING (user_id = (SELECT auth.uid()) OR is_admin());
-- In production service_role has BYPASSRLS. Here the role may exist already, shared with other rehearsals.
CREATE POLICY rehearsal_service_role ON public.driver_profiles TO service_role USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.driver_profiles TO anon, authenticated, service_role;

RESET ROLE;

-- The scaffold has to be production's bodies, or the rehearsal tests something else.
DO $c$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('current_user_role', 'cb4a7c12d4e21fe2997135833f141e25'),
    ('is_admin', '22cb75e91980d512498034cd33e1eda2'),
    ('get_platform_config_numeric', '13d2587037eca74854cf2394ba42a90c'),
    ('log_rpc_attempt', '0a902c34a1148dac5686403a7c941bc0'),
    ('_reclaim_released_ride', '638c90286e1a40992a3e236014a0bf24'),
    ('driver_heartbeat', '81afe7bd583d08f172f99de4a2bac41c'),
    ('update_driver_position', 'bf109db435c78b428cba1d14fe4dc954'),
    ('get_driver_position', 'b89b7f2efdccdc71342df8fb5180dfed'),
    ('auto_offline_stale_drivers', 'ad40cec7307ddf957631d1886b73a0ce'),
    ('tg_ride_location_events_guard', '02a514c091d66eee721a7809ef4df644'),
    ('record_audit', 'd6c42cef8dcb7ab3639bed61cc3137be'),
    ('tg_driver_profiles_inactive_stays_offline', 'bfc0929eb03504ccf3ac4413b0de4eb3'),
    ('tg_driver_profiles_protect_admin_fields', 'eb950c28105cc3066e433bebcca03322'),
    ('tg_driver_profiles_shift_intent', '41124993d04add2f672606333db3b952')) AS v(fn, md)
  LOOP
    IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.fn)
       IS DISTINCT FROM r.md THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END
$c$;
