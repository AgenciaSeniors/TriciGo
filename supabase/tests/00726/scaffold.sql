-- Scaffold of the rehearsal of 00726 (pause of offers for drivers who cancel, TG-64): the columns
-- the migration and the functions it touches read, and the live bodies of those functions (byte for
-- byte from production, checked by md5 at the end). PostGIS, as in production.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort');

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.users (
  id uuid PRIMARY KEY, full_name text NOT NULL DEFAULT 'Persona', role public.user_role NOT NULL DEFAULT 'customer',
  is_test boolean NOT NULL DEFAULT false, cancellation_count integer, last_cancellation_at timestamptz);
CREATE TABLE public.cities (id uuid PRIMARY KEY, is_active boolean);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), status text NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT true, current_location geography, rating_avg numeric NOT NULL DEFAULT 5.00,
  total_rides_completed integer NOT NULL DEFAULT 0, city_id uuid, is_financially_eligible boolean DEFAULT true,
  match_score numeric DEFAULT 50, acceptance_rate numeric, is_on_break boolean NOT NULL DEFAULT false,
  last_heartbeat_at timestamptz, preferences jsonb NOT NULL DEFAULT '{}');
CREATE TABLE public.customer_profiles (user_id uuid PRIMARY KEY, rating_avg numeric NOT NULL DEFAULT 5.00);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  type public.vehicle_type NOT NULL, is_active boolean NOT NULL DEFAULT true, accepts_cargo boolean,
  accepted_cargo_categories text[], max_cargo_weight_kg numeric, max_cargo_length_cm integer,
  max_cargo_width_cm integer, max_cargo_height_cm integer);
CREATE TABLE public.moto_deportiva_pilots (driver_profile_id uuid PRIMARY KEY);
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.service_type_configs VALUES ('moto_deportiva', true);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, is_fleet_owner boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid NOT NULL);
CREATE TABLE public.fleet_members (id uuid PRIMARY KEY, fleet_id uuid NOT NULL, driver_id uuid, status text NOT NULL);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES public.users(id), driver_id uuid,
  service_type text NOT NULL DEFAULT 'moto_standard', status public.ride_status NOT NULL DEFAULT 'accepted',
  pickup_location geography NOT NULL, dropoff_location geography NOT NULL,
  accepted_at timestamptz, driver_arrived_at timestamptz, pickup_at timestamptz,
  canceled_at timestamptz, canceled_by uuid, cancellation_reason text, cancellation_reason_code text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
-- The 00486 check, as in production before 00726.
ALTER TABLE public.rides ADD CONSTRAINT rides_cancellation_reason_code_chk
  CHECK (cancellation_reason_code IS NULL OR cancellation_reason_code = ANY (ARRAY[
    'changed_plans','driver_delay','wrong_price','other',
    'no_show','passenger_gone','breakdown','safety','emergency'
  ]));
CREATE TABLE public.ride_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, from_status public.ride_status,
  to_status public.ride_status NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id), status text NOT NULL DEFAULT 'pending',
  composite_score numeric, distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, responded_at timestamptz, UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.ride_location_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_id uuid NOT NULL,
  location geography NOT NULL, recorded_at timestamptz NOT NULL, received_at timestamptz);
CREATE TABLE public.cancellation_fee_configs (
  service_type text PRIMARY KEY, free_cancel_window_s integer NOT NULL, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.cancellation_fee_configs VALUES ('moto_standard', 120, true), ('mensajeria', 180, true);
CREATE TABLE public.cancellation_rating_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, ride_id uuid, rating_value numeric,
  role_at_event text, reason text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX cancellation_rating_events_user_ride ON public.cancellation_rating_events (user_id, ride_id)
  WHERE ride_id IS NOT NULL;
CREATE TABLE public.rpc_attempt_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid, action text NOT NULL, target_type text,
  target_id text, old_values jsonb, new_values jsonb, reason text, created_at timestamptz NOT NULL DEFAULT now());

-- Live function definitions, byte for byte from production.
\ir live-bodies.sql

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.cancel_ride(uuid,text)', 'a10b32faa70317e5bd2c02dfa9e1da5c'),
    ('public.find_best_drivers(double precision,double precision,text,integer,integer,boolean,integer,text,numeric,integer,integer,integer,uuid)', '401af5186bc34c13559d75a0f7e19cfe'),
    ('public._ride_trail_finish_proof(uuid)', 'ddd7866920eddf5a442f40e9f4f9d311'),
    ('public._md_driver_allowed(uuid,text)', 'f8e411514956d0ccaf0484363a4154f9'),
    ('public._moto_deportiva_is_on()', '2fda16649885f712b48463a8ac130298'),
    ('public._moto_deportiva_raw_status()', '3952fad16248c4bc3cd12a0c47de58fa'),
    ('public._ops_target_refusal(uuid)', '55a2f2930bbe799fe9617521330e5979')) v(fn, want)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn::regprocedure) IS DISTINCT FROM r.want THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END $md5$;

-- Production ACLs of the two RPCs the clients call.
REVOKE ALL ON FUNCTION public.cancel_ride(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_ride(uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.find_best_drivers(double precision,double precision,text,integer,integer,boolean,integer,text,numeric,integer,integer,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_best_drivers(double precision,double precision,text,integer,integer,boolean,integer,text,numeric,integer,integer,integer,uuid) TO service_role;
GRANT SELECT ON public.users, public.rides TO authenticated;

-- A driver cancellation from before 00726: the migration copies it in as history.
INSERT INTO public.users (id, full_name) VALUES ('00000000-0000-0000-0000-0000000000c9', 'Cliente Viejo'),
  ('00000000-0000-0000-0000-0000000000e9', 'Conductor Viejo');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('00000000-0000-0000-0000-00000000ee09', '00000000-0000-0000-0000-0000000000e9');
INSERT INTO public.rides (id, customer_id, driver_id, status, pickup_location, dropoff_location, accepted_at,
  canceled_at, canceled_by, cancellation_reason, cancellation_reason_code)
VALUES ('00000000-0000-0000-0000-0000000f0009', '00000000-0000-0000-0000-0000000000c9',
  '00000000-0000-0000-0000-00000000ee09', 'canceled',
  ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, ST_SetSRID(ST_MakePoint(-82.38, 23.14), 4326)::geography,
  now() - interval '3 days 5 minutes', now() - interval '3 days', '00000000-0000-0000-0000-0000000000e9',
  'other', 'other');
INSERT INTO public.ride_transitions (ride_id, from_status, to_status, created_at)
VALUES ('00000000-0000-0000-0000-0000000f0009', 'driver_en_route', 'canceled', now() - interval '3 days');

RESET ROLE;
