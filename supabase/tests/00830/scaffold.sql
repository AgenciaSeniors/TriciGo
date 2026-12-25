-- Scaffold of the rehearsal of migration 00830: what get_weather_surge_at() leans on, as in
-- production after 00775 (get_weather_surge() and get_platform_config_numeric() are its bodies), with
-- pg_cron and cron_http_post reduced to what the migration calls. Supabase's default privileges for
-- the API roles are on, so what keeps clients out of the table is the migration's own REVOKE.
SET client_min_messages = warning;

DO $roles$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END
$roles$;
ALTER ROLE service_role BYPASSRLS;   -- as in Supabase
GRANT anon, authenticated, service_role TO postgres;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA cron AUTHORIZATION postgres;
SET ROLE postgres;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text);
CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (p_name, p_schedule, p_command) RETURNING jobid $$;
CREATE FUNCTION cron.unschedule(p_name text) RETURNS boolean LANGUAGE sql AS $$
  WITH gone AS (DELETE FROM cron.job WHERE jobname = p_name RETURNING 1) SELECT count(*) > 0 FROM gone $$;
CREATE FUNCTION public.cron_http_post(p_job text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 30000)
RETURNS bigint LANGUAGE sql AS 'SELECT 1::bigint';
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'the vault' $$;
-- Production's cuba_tz, unless the test says in which zone it is: that is how it is noon, or ten at night, now.
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('test.zone', true), ''),
    CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END) $$;

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.platform_config ENABLE ROW LEVEL SECURITY;   -- no policy here: a client reads nothing
INSERT INTO public.platform_config (key, value) VALUES
  ('weather_surge_enabled', '"true"'), ('weather_surge_multiplier', '"1.7"'),
  ('weather_manual_surge_until', 'null'), ('weather_manual_surge_multiplier', '1.7');

CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric)
 RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;
  RETURN COALESCE(v_out, p_fallback);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.get_platform_config_numeric(text, numeric) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_weather_surge()
 RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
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
$function$;
RESET ROLE;
