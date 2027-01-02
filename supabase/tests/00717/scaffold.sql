-- Scaffold for the 00717 rehearsal (supabase/tests/00717/run.sh).
-- delivery_details with the columns the test writes, prod's types
-- (information_schema, 2026-12-04), owned by tricigo_owner, a non-superuser
-- (prod: postgres). authenticated can write it, as the rider app does through
-- RLS in prod.

DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tricigo_owner') THEN CREATE ROLE tricigo_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;
GRANT CREATE, USAGE ON SCHEMA public TO tricigo_owner;
GRANT USAGE ON SCHEMA public TO authenticated;

SET ROLE tricigo_owner;
CREATE TABLE public.delivery_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL,
  recipient_name text,
  recipient_phone text,
  package_description text,
  notes text);
GRANT SELECT, INSERT, UPDATE ON public.delivery_details TO authenticated;
RESET ROLE;
