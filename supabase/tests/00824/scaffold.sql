-- Scaffold of the rehearsal of migration 00824: user_devices as it is in production on 2026-12-24 (its
-- columns, the unique key, the two policies, the grants), auth.uid() from the claims, and the log.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
CREATE SCHEMA auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text);
CREATE TABLE public.user_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  push_token text,
  platform text NOT NULL DEFAULT 'android',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, push_token)
);
CREATE INDEX idx_user_devices_user_id ON public.user_devices USING btree (user_id);
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY ud_own ON public.user_devices FOR ALL USING (user_id = auth.uid());
CREATE POLICY ud_admin ON public.user_devices FOR ALL USING (public.is_admin());
GRANT ALL ON public.user_devices TO anon, authenticated, service_role;

CREATE TABLE public.rpc_attempt_log (
  rpc_name text, caller_uid uuid, target_id uuid, outcome text, metadata jsonb, created_at timestamptz DEFAULT now());
-- As in production.
CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $function$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$function$;

INSERT INTO public.users (id, full_name) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'Ana'), ('00000000-0000-0000-0000-0000000000b1', 'Beto'),
  ('00000000-0000-0000-0000-0000000000c1', 'Caro');
-- What production has before the migration: a phone registered for two accounts.
INSERT INTO public.user_devices (id, user_id, push_token, created_at) VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'ExponentPushToken[old-shared]', now() - interval '40 days'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b1', 'ExponentPushToken[old-shared]', now() - interval '20 days');
RESET ROLE;
