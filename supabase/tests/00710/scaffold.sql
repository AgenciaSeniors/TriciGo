-- Scaffold of the rehearsal of 00710: the objects the migration reads or replaces, copied from
-- production on 2026-11-28 (cron_http_post md5 15d9ded451c60f92a0fd0a3c4e1ee0ab,
-- _platform_config_is_telemetry md5 f9a571619f76ddd653767f4211c19912, _html_escape md5
-- 11824274e20a4bc4e469ca12e4dc7c10, sms_deliveries and its CHECK, rate_limits, otp_codes), plus
-- stubs of pg_cron, pg_net (queue and responses) and the vault key. Owned by postgres, as in production.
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
CREATE SCHEMA cron AUTHORIZATION postgres;
CREATE SCHEMA net AUTHORIZATION postgres;

SET ROLE postgres;

-- pg_cron, as far as the migration uses it.
CREATE TABLE cron.job (
  jobid    bigserial PRIMARY KEY,
  jobname  text UNIQUE,
  schedule text NOT NULL,
  command  text NOT NULL,
  active   boolean NOT NULL DEFAULT true
);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint
LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command
  RETURNING jobid
$$;
CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean
LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobname = job_name RETURNING true $$;
-- The job 00557 created, so the migration has something to replace.
INSERT INTO cron.job (jobname, schedule, command) VALUES ('check-sms-balance', '17 */6 * * *', 'SELECT 1');

-- pg_net: a queue instead of HTTP. Like the real one, it is transactional.
CREATE TABLE net.http_request_queue (
  id      bigserial PRIMARY KEY,
  url     text NOT NULL,
  headers jsonb,
  body    jsonb
);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
                              headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO net.http_request_queue (url, headers, body) VALUES (url, headers, body) RETURNING id
$$;
-- pg_net's responses, with the columns of production. Tests write them by hand.
CREATE TABLE net._http_response (
  id           bigint,
  status_code  integer,
  content_type text,
  headers      jsonb,
  content      text,
  timed_out    boolean,
  error_msg    text,
  created      timestamptz NOT NULL DEFAULT now()
);

-- Vault key: 'test-key', or NULL when the session sets rehearsal.service_key = 'none'.
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN current_setting('rehearsal.service_key', true) = 'none' THEN NULL ELSE 'test-key' END
$$;
REVOKE ALL ON FUNCTION public.get_service_role_key() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_service_role_key() TO service_role;

CREATE TABLE public.platform_config (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.platform_config ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_config TO service_role;
INSERT INTO public.platform_config (key, value) VALUES
  ('business_notification_email', '"ops@example.com, dueno@example.com"'::jsonb),
  ('sms_balance_usd', '13.473'::jsonb),
  ('sms_balance_status', '"low"'::jsonb),
  -- A tunable that already exists in production: the migration must not overwrite it.
  ('sms_balance_alert_usd', '20'::jsonb);

CREATE TABLE public.cron_http_calls (
  request_id bigint PRIMARY KEY,
  jobname    text NOT NULL,
  url        text,
  called_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.rate_limits (
  key          text NOT NULL,
  window_start timestamptz NOT NULL,
  count        integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE public.otp_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       text NOT NULL,
  code        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  verified_at timestamptz,
  attempts    integer NOT NULL DEFAULT 0
);

CREATE TABLE public.sms_deliveries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id    text UNIQUE NOT NULL,
  msg_id        text,
  recipient     text,
  originator    text,
  provider      text,
  status        text NOT NULL DEFAULT 'sent',
  tag           text,
  raw_dlr       jsonb,
  sent_at       timestamptz DEFAULT now(),
  delivered_at  timestamptz,
  last_event_at timestamptz,
  created_at    timestamptz DEFAULT now(),
  CONSTRAINT sms_deliveries_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'scheduled'::text, 'delivered'::text, 'un_delivered'::text, 'expired'::text, 'failed'::text, 'rejected'::text, 'unknown'::text])))
);

CREATE OR REPLACE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 30000)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net', 'pg_catalog'
AS $function$
DECLARE
  v_url     text := url;
  v_headers jsonb := headers;
  v_body    jsonb := body;
  v_timeout integer := timeout_milliseconds;
  v_id      bigint;
BEGIN
  v_id := net.http_post(url := v_url, headers := v_headers, body := v_body,
                        timeout_milliseconds := v_timeout);
  BEGIN
    INSERT INTO public.cron_http_calls (request_id, jobname, url)
    VALUES (v_id, p_jobname, v_url)
    ON CONFLICT (request_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'cron_http_post: bookkeeping failed for % (request %): % %',
      p_jobname, v_id, SQLSTATE, SQLERRM;
  END;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.cron_http_post(text, text, jsonb, jsonb, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cron_http_post(text, text, jsonb, jsonb, integer) TO service_role;

CREATE OR REPLACE FUNCTION public._platform_config_is_telemetry(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p_key ~ '_(at|detail)$' OR p_key = 'weather_last_check';
$function$;
REVOKE ALL ON FUNCTION public._platform_config_is_telemetry(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._platform_config_is_telemetry(text) TO service_role;

CREATE OR REPLACE FUNCTION public._html_escape(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT replace(replace(replace(replace(replace(coalesce(p_text, ''),
    '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;')
$function$;
REVOKE ALL ON FUNCTION public._html_escape(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._html_escape(text) TO service_role;

RESET ROLE;

-- The md5 of the copies must be production's, or the rehearsal is testing something else.
DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.cron_http_post(text,text,jsonb,jsonb,integer)'::regprocedure) <> '15d9ded451c60f92a0fd0a3c4e1ee0ab'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._platform_config_is_telemetry(text)'::regprocedure) <> 'f9a571619f76ddd653767f4211c19912'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._html_escape(text)'::regprocedure) <> '11824274e20a4bc4e469ca12e4dc7c10' THEN
    RAISE EXCEPTION 'scaffold: a copied body is not the production one';
  END IF;
END
$check$;
