-- Scaffold of the rehearsal of migration 00858: the objects the migration touches, copied from
-- production (scripts/sql/live-definitions.sql prints their current definitions and md5). Keep it
-- minimal: only what the migration and tests.sql read or write.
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

-- The live objects of this migration go below, created by their owner:
SET ROLE postgres;
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE);
CREATE TABLE public.rides (id uuid PRIMARY KEY, customer_id uuid NOT NULL,
  driver_id uuid REFERENCES public.driver_profiles (id), status public.ride_status NOT NULL);
CREATE TABLE public.ride_offers (ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL, status text NOT NULL,
  UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.ride_transitions (ride_id uuid NOT NULL, actor_id uuid, to_status public.ride_status NOT NULL);
CREATE TABLE public.ride_messages (ride_id uuid NOT NULL, sender_id uuid NOT NULL, body text NOT NULL);
-- As in production: only SECURITY DEFINER functions and the service role read it (00686).
CREATE TABLE public.dead_driver_releases (ride_id uuid PRIMARY KEY, driver_profile_id uuid NOT NULL,
  released_at timestamptz NOT NULL DEFAULT now(), reclaimed_at timestamptz);
ALTER TABLE public.dead_driver_releases ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_default) $$;
RESET ROLE;
