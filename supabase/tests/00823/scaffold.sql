-- Scaffold of the rehearsal of migration 00823: public.users with the consent of 00618, applied from its
-- own migration file, so the constraint and the trigger are the ones of production (the constraint was
-- read there on 2026-12-24 and is the same).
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
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text);
\ir ../../migrations/00618_users_marketing_opt_in.sql
GRANT ALL ON public.users TO service_role;
RESET ROLE;
