-- Scaffold of the rehearsal of 00877 (the reminder to offline drivers goes only near the pickup): what
-- notify_offline_drivers_for_searching_rides reads, with production's bodies (live-bodies.sql, byte for
-- byte), the columns of production those bodies use, and three provinces drawn as rectangles.
-- Only two are stand-ins: get_service_role_key, and cron_http_post, which writes down each call.
SET client_min_messages = warning;

DO $roles$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS postgis;

SET ROLE postgres;
-- As production: a new function of postgres is born open to the apps, so the REVOKE of the migration is tried for real.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  status public.driver_status NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT false,
  current_location geography(Point, 4326),
  province text,
  is_financially_eligible boolean DEFAULT true,
  match_score numeric DEFAULT 50.0,
  cargo_only boolean NOT NULL DEFAULT false
);
CREATE INDEX idx_driver_profiles_location ON public.driver_profiles USING gist (current_location);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL,
  type public.vehicle_type NOT NULL,
  capacity integer NOT NULL DEFAULT 2,
  is_active boolean NOT NULL DEFAULT true,
  accepts_cargo boolean DEFAULT false,
  accepted_cargo_categories text[] DEFAULT '{}'::text[],
  max_cargo_weight_kg numeric(8,2),
  max_cargo_length_cm integer,
  max_cargo_width_cm integer,
  max_cargo_height_cm integer
);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  service_type text NOT NULL,
  status public.ride_status NOT NULL DEFAULT 'searching',
  pickup_location geography(Point, 4326) NOT NULL,
  ride_mode text NOT NULL DEFAULT 'passenger',
  passenger_count integer NOT NULL DEFAULT 1,
  shared_ride boolean NOT NULL DEFAULT false,
  shared_ride_seats_occupied integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  scheduled_at timestamptz,
  is_scheduled boolean NOT NULL DEFAULT false,
  scheduled_notified boolean DEFAULT false,
  search_started_at timestamptz
);
CREATE INDEX idx_rides_searching ON public.rides USING gist (pickup_location) WHERE status = 'searching';
CREATE TABLE public.delivery_details (
  ride_id uuid NOT NULL,
  package_category text,
  estimated_weight_kg numeric(6,2),
  package_length_cm integer,
  package_width_cm integer,
  package_height_cm integer
);
CREATE TABLE public.user_blocks (blocker_id uuid, blocked_id uuid);
CREATE TABLE public.moto_deportiva_pilots (driver_profile_id uuid PRIMARY KEY);
CREATE TABLE public.driver_reactivation_pushes (
  driver_profile_id uuid PRIMARY KEY,
  last_pushed_at timestamptz NOT NULL DEFAULT now(),
  push_day date,
  pushes_today integer NOT NULL DEFAULT 0,
  ignored_streak integer NOT NULL DEFAULT 0
);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
-- The reactivation settings of production on 2027-01-01.
INSERT INTO public.platform_config (key, value) VALUES
  ('reactivation_push_enabled', 'true'), ('reactivation_push_after_s', '60'), ('reactivation_push_cooldown_s', '1800'),
  ('reactivation_push_daily_cap', '2'), ('reactivation_push_ignored_limit', '5'), ('reactivation_push_ignored_pause_days', '7');

-- Provinces (level 4) as rectangles, and a municipality (level 6) over the same point of Havana, which
-- is first by id: whoever forgets the level takes it for a province.
CREATE TABLE public.cuba_admin_areas (
  id bigint PRIMARY KEY, admin_level integer NOT NULL, name_es text, iso_code text, geom geometry NOT NULL);
CREATE INDEX idx_cuba_admin_areas_geom ON public.cuba_admin_areas USING gist (geom);
INSERT INTO public.cuba_admin_areas (id, admin_level, name_es, iso_code, geom) VALUES
  (1, 6, 'La Habana Vieja', 'not-a-province', ST_MakeEnvelope(-82.40, 23.10, -82.30, 23.20, 4326)),
  (2, 4, 'La Habana', 'CU-03', ST_MakeEnvelope(-82.55, 22.90, -82.10, 23.25, 4326)),
  (3, 4, 'Matanzas', 'CU-04', ST_MakeEnvelope(-82.00, 22.20, -80.50, 23.30, 4326)),
  (4, 4, 'Santiago de Cuba', 'CU-13', ST_MakeEnvelope(-76.50, 19.80, -75.40, 20.50, 4326));

CREATE TABLE public.test_http_calls (id bigserial PRIMARY KEY, label text, body jsonb);
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'k'::text $$;
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}',
  timeout_milliseconds integer DEFAULT 30000) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO public.test_http_calls (label, body) VALUES (p_jobname, body) RETURNING id $$;

-- _chosen_vehicle_carries calls _ride_people, and they are checked when they are created.
\ir live-bodies.sql

-- Production's grants: only the owner and service_role.
DO $grants$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS fn FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proowner = 'postgres'::regrole LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.fn);
  END LOOP;
END
$grants$;

RESET ROLE;

DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('get_platform_config_numeric', '13d2587037eca74854cf2394ba42a90c'),
    ('_ride_search_started_at', 'afa9af5f2eb4355c7a2c6cdd5900072b'),
    ('_dispatch_same_test_world', '913ddc01754700cce97cdb4fc52b4380'),
    ('_md_driver_allowed', '05d838b86f232c27e1009a24400ee503'),
    ('_ride_people', '8fa8ed54ef2bb0bdd1e8ac1c5b172fd1'),
    ('_chosen_vehicle_carries', '3d2a408396d2ee894281a12a009a6464'),
    ('notify_offline_drivers_for_searching_rides', '63ae1dd2e2d6c203204842c1ea909b47')
  ) AS e(name, want)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: not the production body: %', v_bad;
  END IF;
END
$same$;
