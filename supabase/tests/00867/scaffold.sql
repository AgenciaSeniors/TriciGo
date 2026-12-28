-- Scaffold of the rehearsal of migration <number>: the objects the migration touches, copied from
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
-- CREATE TABLE public.something (...);   -- copied from production
RESET ROLE;

CREATE SCHEMA cron AUTHORIZATION postgres;
SET ROLE postgres;
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE cron.job (jobname text PRIMARY KEY, schedule text, command text);
CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO cron.job VALUES ($1,$2,$3) ON CONFLICT (jobname)
 DO UPDATE SET schedule=excluded.schedule, command=excluded.command;
 RETURN 1;
END $$;
-- The weather of the moment, as in production (md5 f34b488d5a039c39c77c12aaefb212ed).
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS $$
 SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_default) $$;
CREATE OR REPLACE FUNCTION public.get_weather_surge()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_enabled TEXT;
  v_mult NUMERIC;
  v_until TIMESTAMPTZ;
BEGIN
  SELECT (value #>> '{}') INTO v_enabled FROM platform_config WHERE key = 'weather_surge_enabled';
  IF v_enabled IS NOT NULL AND lower(v_enabled) = 'false' THEN
    RETURN 1.0;
  END IF;
  v_mult := get_platform_config_numeric('weather_surge_multiplier', 1.0);
  -- 00775 (TG-168): rain declared by hand in the panel, until the time it was given. The higher
  -- multiplier wins. A value that is not a time counts as off.
  BEGIN
    SELECT (value #>> '{}')::timestamptz INTO v_until FROM platform_config WHERE key = 'weather_manual_surge_until';
  EXCEPTION WHEN OTHERS THEN
    v_until := NULL;
  END;
  IF v_until IS NOT NULL AND v_until > now() THEN
    v_mult := GREATEST(COALESCE(v_mult, 1.0),
                       COALESCE(get_platform_config_numeric('weather_manual_surge_multiplier', 1.7), 1.0));
  END IF;
  RETURN LEAST(GREATEST(COALESCE(v_mult, 1.0), 1.0), 3.0);
END;
$fn$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'test-only'::text $$;
RESET ROLE;
