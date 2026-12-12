-- Scaffold of the rehearsal of 00728 (TG-27). Copied from production on 2026-12-06:
--   public.spatial_ref_sys: owner supabase_admin, its columns, primary key and CHECK, row 4326
--     byte for byte (md5 of srtext b15bafbdc1d2d38b9f1e31bd95f3082e, of proj4text
--     723f5f14abf4ef619865a2c068974932), 8500 rows and the same ACL
--     {supabase_admin=arwdDxtm/supabase_admin,postgres=arwdDxtm/supabase_admin,anon=...,=r/supabase_admin}.
--     The other 8499 rows are filler: only their number matters.
--   cron_http_post (md5 15d9ded451c60f92a0fd0a3c4e1ee0ab), _html_escape (11824274e20a4bc4e469ca12e4dc7c10),
--   platform_config, cron_http_calls; stubs of pg_cron, pg_net (a queue) and the vault key.
-- Not PostGIS: its own spatial_ref_sys would carry another version's rows, and the rehearsal
-- needs production's.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  -- Not a superuser here either: in production postgres cannot act as it.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN CREATE ROLE supabase_admin NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres, supabase_admin;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA cron AUTHORIZATION postgres;
CREATE SCHEMA net AUTHORIZATION postgres;

-- PostGIS's table, as supabase_admin creates it.
SET ROLE supabase_admin;
CREATE TABLE public.spatial_ref_sys (
  srid      integer NOT NULL,
  auth_name varchar(256),
  auth_srid integer,
  srtext    varchar(2048),
  proj4text varchar(2048),
  CONSTRAINT spatial_ref_sys_pkey PRIMARY KEY (srid),
  CONSTRAINT spatial_ref_sys_srid_check CHECK (((srid > 0) AND (srid <= 998999)))
);
INSERT INTO public.spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text) VALUES
  (4326, 'EPSG', 4326,
   'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]',
   '+proj=longlat +datum=WGS84 +no_defs ');
INSERT INTO public.spatial_ref_sys (srid, auth_name, auth_srid, srtext, proj4text)
SELECT g, 'EPSG', g, 'filler ' || g, '+proj=filler'
FROM generate_series(2000, 10499) AS g WHERE g <> 4326;
GRANT ALL ON public.spatial_ref_sys TO postgres, anon, authenticated, service_role;
GRANT SELECT ON public.spatial_ref_sys TO PUBLIC;
RESET ROLE;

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
  ('business_notification_email', '"ops@example.com, dueno@example.com"'::jsonb);

CREATE TABLE public.cron_http_calls (
  request_id bigint PRIMARY KEY,
  jobname    text NOT NULL,
  url        text,
  called_at  timestamptz NOT NULL DEFAULT now()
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

-- The copies must be production's, or the rehearsal is testing something else.
DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.cron_http_post(text,text,jsonb,jsonb,integer)'::regprocedure) <> '15d9ded451c60f92a0fd0a3c4e1ee0ab'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._html_escape(text)'::regprocedure) <> '11824274e20a4bc4e469ca12e4dc7c10' THEN
    RAISE EXCEPTION 'scaffold: a copied body is not the production one';
  END IF;
  IF (SELECT md5(srtext) || md5(proj4text) || auth_name || auth_srid FROM public.spatial_ref_sys WHERE srid = 4326)
       <> 'b15bafbdc1d2d38b9f1e31bd95f3082e' || '723f5f14abf4ef619865a2c068974932' || 'EPSG4326'
     OR (SELECT count(*) FROM public.spatial_ref_sys) <> 8500 THEN
    RAISE EXCEPTION 'scaffold: spatial_ref_sys is not production''s';
  END IF;
  IF (SELECT relacl::text FROM pg_class WHERE oid = 'public.spatial_ref_sys'::regclass)
       <> '{supabase_admin=arwdDxtm/supabase_admin,postgres=arwdDxtm/supabase_admin,anon=arwdDxtm/supabase_admin,authenticated=arwdDxtm/supabase_admin,service_role=arwdDxtm/supabase_admin,=r/supabase_admin}' THEN
    RAISE EXCEPTION 'scaffold: the ACL of spatial_ref_sys is not production''s: %',
      (SELECT relacl::text FROM pg_class WHERE oid = 'public.spatial_ref_sys'::regclass);
  END IF;
END
$check$;
