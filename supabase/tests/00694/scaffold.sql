-- Scaffold of the rehearsal of migration 00694 (the silent keepalive nudge).
-- Every object belongs to a non-superuser role named postgres, as in prod. get_platform_config_numeric
-- and is_admin are the live bodies (2026-11-21); driver_heartbeat, update_driver_position,
-- cron_http_post and get_service_role_key are stubs that do what the migration relies on and record
-- what they were asked. supabase/tests/00694/prod-rehearsal.sql runs the migration against the real
-- ones, in prod, inside a block that rolls back.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
END
$roles$;
GRANT anon, authenticated, service_role, postgres TO CURRENT_USER;
GRANT anon, authenticated, service_role TO postgres;

CREATE SCHEMA auth AUTHORIZATION postgres;
CREATE SCHEMA cron AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
GRANT CREATE ON SCHEMA public TO postgres;

SET ROLE postgres;
-- The worst case for the migration's own REVOKEs: every new table and function open to the API roles.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

-- pg_cron stub: the job table, schedule() (updates a job of the same name, like pg_cron) and
-- alter_job().
CREATE TABLE cron.job (
  jobid bigserial PRIMARY KEY,
  schedule text NOT NULL,
  command text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  jobname text UNIQUE
);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint
LANGUAGE sql AS $f$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command
  RETURNING jobid
$f$;
CREATE FUNCTION cron.alter_job(job_id bigint, schedule text DEFAULT NULL, command text DEFAULT NULL,
                               database text DEFAULT NULL, username text DEFAULT NULL,
                               active boolean DEFAULT NULL) RETURNS void
LANGUAGE sql AS $f$
  UPDATE cron.job SET schedule = COALESCE(alter_job.schedule, job.schedule),
                      command = COALESCE(alter_job.command, job.command),
                      active = COALESCE(alter_job.active, job.active)
  WHERE jobid = job_id
$f$;

CREATE OR REPLACE FUNCTION auth.uid()
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  select
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$function$;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE TABLE public.platform_config (
  key   text PRIMARY KEY,
  value jsonb
);

CREATE TABLE public.users (
  id   uuid PRIMARY KEY,
  role text NOT NULL DEFAULT 'customer'
);

CREATE TABLE public.driver_profiles (
  id                uuid PRIMARY KEY,
  user_id           uuid NOT NULL REFERENCES public.users(id),
  is_online         boolean NOT NULL DEFAULT false,
  last_heartbeat_at timestamptz
);

-- What the stubs record.
CREATE TABLE public.test_pushes (
  id    bigserial PRIMARY KEY,
  label text,
  body  jsonb
);
CREATE TABLE public.test_positions (
  id        bigserial PRIMARY KEY,
  driver_id uuid,
  latitude  double precision,
  longitude double precision
);

CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;

  -- `#>> '{}'` unwraps the JSONB scalar safely whether it was written
  -- as a string ('"0.15"') or as a JSON number (0.15). Cast to NUMERIC
  -- after.
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;

  RETURN COALESCE(v_out, p_fallback);
END;
$function$;

-- Stub: prod returns the user_role enum of the caller's row.
CREATE FUNCTION public.current_user_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT role FROM public.users WHERE id = auth.uid() $function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron, triggers without a user. None of
  -- them is an admin, and anon may not even call current_user_role().
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$function$;

-- Stub of driver_heartbeat: the owner or an admin, the heartbeat at now().
CREATE FUNCTION public.driver_heartbeat(p_driver_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.driver_profiles WHERE id = p_driver_id AND user_id = auth.uid())
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.driver_profiles SET last_heartbeat_at = now() WHERE id = p_driver_id;
END;
$function$;

-- Stub of update_driver_position: records the position.
CREATE FUNCTION public.update_driver_position(p_driver_id uuid, p_latitude double precision,
  p_longitude double precision, p_heading double precision, p_speed double precision, p_ride_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO public.test_positions (driver_id, latitude, longitude) VALUES (p_driver_id, p_latitude, p_longitude);
END;
$function$;

-- Stubs: cron_http_post records each call; get_service_role_key returns a key unless test.no_key is set.
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb,
                                      body jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 30000)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_id bigint;
BEGIN
  INSERT INTO public.test_pushes (label, body) VALUES (p_jobname, body) RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;

CREATE FUNCTION public.get_service_role_key()
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  SELECT CASE WHEN current_setting('test.no_key', true) = '1' THEN '' ELSE 'test-service-key' END
$function$;

REVOKE ALL ON FUNCTION public.cron_http_post(text, text, jsonb, jsonb, integer), public.get_service_role_key()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cron_http_post(text, text, jsonb, jsonb, integer), public.get_service_role_key()
  TO service_role;
RESET ROLE;

-- Data: a driver (D) online 6 minutes without a heartbeat, a second driver (E) online with a fresh
-- heartbeat, a third (F) offline, a fourth (G) silent for 20 minutes (past the window), another
-- account (O) and an admin (A).
INSERT INTO public.users (id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'driver'),
  ('00000000-0000-0000-0000-0000000000e1', 'driver'),
  ('00000000-0000-0000-0000-0000000000f1', 'driver'),
  ('00000000-0000-0000-0000-0000000000a1', 'driver'),
  ('00000000-0000-0000-0000-0000000000b1', 'customer'),
  ('00000000-0000-0000-0000-0000000000c1', 'admin');
INSERT INTO public.driver_profiles (id, user_id, is_online, last_heartbeat_at) VALUES
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d1', true,  now() - interval '6 minutes'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e1', true,  now()),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f1', false, now() - interval '6 minutes'),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1', true,  now() - interval '20 minutes');
INSERT INTO public.platform_config (key, value) VALUES ('driver_offline_after_minutes', '10'::jsonb);
