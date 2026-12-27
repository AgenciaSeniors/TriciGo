-- Scaffold of the rehearsal of 00800: the live objects the migration leans on, read from
-- production on 2026-12-23. The last block checks the md5 of the bodies. A role named postgres that
-- is not a superuser owns everything, as in production, and new tables of public are born open to
-- the API roles, as production does until 2026-10-30: the REVOKE of the migration has to do its job.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
GRANT anon, authenticated, service_role TO postgres;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $function$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$function$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TABLE public.users (
  id uuid PRIMARY KEY, role public.user_role NOT NULL DEFAULT 'customer', full_name text);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL, action text NOT NULL,
  target_type text NOT NULL, target_id text NOT NULL, old_values jsonb, new_values jsonb, reason text,
  created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.admin_actions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(
    (SELECT role FROM users WHERE id = auth.uid()),
    'customer'::user_role
  );
$function$;
REVOKE EXECUTE ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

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

CREATE OR REPLACE FUNCTION public.is_marketing()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron. None of them is marketing, and anon may not
  -- call current_user_role() (00517). Same early return as is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() = 'marketing';
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_ops_staff()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- Admins, super admins and operators (00668). No JWT subject: false, with the early return of
  -- is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin', 'operator');
END;
$function$;

INSERT INTO public.users (id, role, full_name) VALUES
  ('00000000-0000-4000-8000-000000000001', 'admin', 'Ana Admin'),
  ('00000000-0000-4000-8000-000000000002', 'super_admin', 'Sofía Super'),
  ('00000000-0000-4000-8000-000000000003', 'driver', 'Dario Chofer'),
  ('00000000-0000-4000-8000-000000000004', 'marketing', 'Marta Marketing'),
  ('00000000-0000-4000-8000-000000000005', 'operator', 'Oscar Operador');

DO $md5$
BEGIN
  IF EXISTS (SELECT 1 FROM (VALUES
      ('22cb75e91980d512498034cd33e1eda2', 'is_admin'), ('cb4a7c12d4e21fe2997135833f141e25', 'current_user_role'),
      ('1903156b6a1218a543888ae2ebfb3656', 'is_marketing'), ('d6774e4677be1072e66b247492e9cb9a', 'is_ops_staff')) AS v(body, name)
     WHERE (SELECT md5(prosrc) FROM pg_proc WHERE oid = format('public.%I()', v.name)::regprocedure) IS DISTINCT FROM v.body) THEN
    RAISE EXCEPTION 'the scaffold does not have the production bodies';
  END IF;
END
$md5$;
RESET ROLE;
