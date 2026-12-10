-- Scaffold for the 00721 rehearsal (supabase/tests/00721/run.sh).
-- Only what get_offer_package reads, with prod's column types. auth.uid()
-- reads the JWT claim as in Supabase; is_admin() answers from users.role as
-- prod's does. The tables belong to tricigo_owner, a non-superuser (prod:
-- postgres); the roles anon and authenticated exist so the grants can be checked.

DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tricigo_owner') THEN CREATE ROLE tricigo_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;
GRANT CREATE, USAGE ON SCHEMA public TO tricigo_owner;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, tricigo_owner;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

SET ROLE tricigo_owner;

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer');
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE public.rides (id uuid PRIMARY KEY, customer_id uuid NOT NULL, driver_id uuid, ride_mode text NOT NULL DEFAULT 'passenger');
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending', expires_at timestamptz);
CREATE TABLE public.delivery_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, package_description text,
  recipient_name text, recipient_phone text, estimated_weight_kg numeric, special_instructions text,
  package_category text, package_length_cm integer, package_width_cm integer, package_height_cm integer,
  client_accompanies boolean, pickup_photo_url text, delivery_photo_url text, delivery_otp text);

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $f$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('admin', 'super_admin')) $f$;
GRANT EXECUTE ON FUNCTION public.is_admin() TO PUBLIC;

RESET ROLE;
