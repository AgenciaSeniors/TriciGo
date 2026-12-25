-- Scaffold of the 00842 and 00843 rehearsals: the one of 00840 (company tables with every live policy,
-- the ride gate) with 00840 applied and company A in the pilot. Added here: the accounts of GoTrue
-- (numbers and whether a code confirmed them), pg_cron, and what a push leaves behind. lib.sh adds the
-- live phone and name functions from their migrations.
-- People of the 00675 scaffold: Ana created company A, Beto is A's second admin, Cora its employee, Fede
-- a former one, Dani owns B (not in the pilot), Gil belongs to nobody, Eva is a platform admin, Olga an
-- operator. Added: Hugo, whose number nobody confirmed, and Irma, with a number of another country.
\ir ../00840/scaffold.sql
CREATE SCHEMA cron AUTHORIZATION tricigo_owner;
SET SESSION AUTHORIZATION tricigo_owner;
CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text NOT NULL, command text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING jobid $$;
CREATE TABLE auth.users (id uuid PRIMARY KEY, phone text UNIQUE, phone_confirmed_at timestamptz);
CREATE TABLE public.http_calls (n bigserial, label text, body jsonb, url text, headers jsonb);
CREATE TABLE public.rpc_log (rpc text, target uuid, outcome text);
REVOKE ALL ON public.http_calls, public.rpc_log FROM anon, authenticated;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN current_setting('test.no_key', true) = 'x' THEN NULL ELSE 'key' END $$;
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb, body jsonb, timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO public.http_calls (label, body, url, headers) VALUES (p_jobname, body, url, headers) RETURNING n $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc text, p_caller uuid, p_target uuid, p_outcome text, p_metadata jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rpc_log VALUES (p_rpc, p_target, p_outcome) $$;
REVOKE ALL ON FUNCTION public.get_service_role_key(), public.cron_http_post(text, text, jsonb, jsonb, integer), public.log_rpc_attempt(text, uuid, uuid, text, jsonb) FROM PUBLIC;
INSERT INTO public.users (id, full_name, phone) VALUES
  ('30000000-0000-4000-8000-000000000009', 'Hugo', '+5350000009'),
  ('40000000-0000-4000-8000-000000000010', 'Irma Roe http://x.y', '+13055550142');
UPDATE public.users SET full_name = 'Ana Pérez www.estafa.com' WHERE full_name = 'Ana';
INSERT INTO auth.users (id, phone, phone_confirmed_at)
  SELECT id, ltrim(phone, '+'), CASE WHEN full_name <> 'Hugo' THEN now() END FROM public.users WHERE phone IS NOT NULL;
\ir ../../migrations/00840_business_pilot_switch.sql
INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled) VALUES ('aaaaaaaa-0000-4000-8000-00000000000a', true);
RESET SESSION AUTHORIZATION;
