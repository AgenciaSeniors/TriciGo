-- Scaffold for the 00720 rehearsal (supabase/tests/00720/run.sh).
-- Only what tg_rides_require_delivery_proof reads, with prod's live body (md5
-- 96a9eb2e83ff763cc1b9067765589fd2, read with pg_get_functiondef on 2026-12-05)
-- and its trigger as prod has it. auth.uid() reads the JWT claim as in
-- Supabase; is_admin() answers from users.role as prod's does. The tables and
-- the function belong to tricigo_owner, a non-superuser (prod: postgres).

DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tricigo_owner') THEN CREATE ROLE tricigo_owner NOLOGIN; END IF;
  -- The API roles, so the migration can revoke and grant record_delivery_photo as in prod.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;
GRANT CREATE, USAGE ON SCHEMA public TO tricigo_owner;

CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
GRANT USAGE ON SCHEMA auth TO tricigo_owner;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');
ALTER TYPE public.ride_status OWNER TO tricigo_owner;

SET ROLE tricigo_owner;

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer');
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, driver_id uuid, ride_mode text NOT NULL DEFAULT 'passenger',
  status public.ride_status NOT NULL DEFAULT 'searching');
CREATE TABLE public.delivery_details (
  ride_id uuid NOT NULL, pickup_photo_url text, delivery_photo_url text, delivery_otp_validated_at timestamptz);

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $f$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('admin', 'super_admin')) $f$;

-- Prod's live body, byte for byte.
CREATE OR REPLACE FUNCTION public.tg_rides_require_delivery_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF is_admin() THEN RETURN NEW; END IF;
  IF NEW.ride_mode = 'cargo'
     AND NEW.status::text = 'completed'
     AND OLD.status::text IS DISTINCT FROM 'completed' THEN
    IF NOT EXISTS (
      SELECT 1 FROM delivery_details dd
      WHERE dd.ride_id = NEW.id
        AND dd.delivery_otp_validated_at IS NOT NULL
        AND dd.delivery_photo_url IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'cargo_delivery_proof_required: recipient OTP and delivery photo are required to complete a cargo ride';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_rides_require_delivery_proof BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW EXECUTE FUNCTION tg_rides_require_delivery_proof();

RESET ROLE;

DO $c$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_rides_require_delivery_proof()'::regprocedure)
     <> '96a9eb2e83ff763cc1b9067765589fd2' THEN
    RAISE EXCEPTION 'scaffold: tg_rides_require_delivery_proof is not the production body';
  END IF;
END $c$;
