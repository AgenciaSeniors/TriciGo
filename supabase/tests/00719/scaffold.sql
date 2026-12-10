-- Scaffold for the 00719 rehearsal (supabase/tests/00719/run.sh).
-- Only what get_cargo_vehicle_caps reads, with prod's live body (md5
-- e4d063916fcd783dbec9371253d9fbfb, read with pg_get_functiondef on 2026-12-05)
-- and its ACL. The column types are prod's. auth.uid() reads the JWT claim as
-- in Supabase. The tables and the function belong to tricigo_owner, a
-- non-superuser (prod: postgres).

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

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
ALTER TYPE public.vehicle_type OWNER TO tricigo_owner;
ALTER TYPE public.driver_status OWNER TO tricigo_owner;

SET ROLE tricigo_owner;

CREATE TABLE public.users (id uuid PRIMARY KEY, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL, status public.driver_status NOT NULL,
  is_online boolean NOT NULL DEFAULT false, last_heartbeat_at timestamptz);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY, driver_id uuid NOT NULL, type public.vehicle_type NOT NULL, is_active boolean NOT NULL,
  max_cargo_length_cm integer, max_cargo_width_cm integer, max_cargo_height_cm integer,
  accepted_cargo_categories text[], accepts_cargo boolean, max_cargo_weight_kg numeric);

-- Prod's live body, byte for byte.
CREATE OR REPLACE FUNCTION public.get_cargo_vehicle_caps()
 RETURNS TABLE(vehicle_type text, max_weight_kg numeric, max_length_cm integer, max_width_cm integer, max_height_cm integer, accepted_categories text[], available_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00644: what the delivery selector needs, per vehicle type, from every
  -- active cargo vehicle. No plate, photo or driver id.
  SELECT
    v.type::text,
    max(v.max_cargo_weight_kg),
    max(v.max_cargo_length_cm),
    max(v.max_cargo_width_cm),
    max(v.max_cargo_height_cm),
    COALESCE((
      SELECT array_agg(DISTINCT c ORDER BY c)
      FROM vehicles v2, unnest(v2.accepted_cargo_categories) c
      WHERE v2.type = v.type AND v2.is_active AND v2.accepts_cargo
    ), '{}'::text[]),
    count(*)::integer
  FROM vehicles v
  WHERE v.is_active AND v.accepts_cargo
  GROUP BY v.type
  ORDER BY v.type;
$function$;

REVOKE ALL ON FUNCTION public.get_cargo_vehicle_caps() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_cargo_vehicle_caps() TO authenticated, service_role;

RESET ROLE;

DO $c$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_cargo_vehicle_caps()'::regprocedure)
     <> 'e4d063916fcd783dbec9371253d9fbfb' THEN
    RAISE EXCEPTION 'scaffold: get_cargo_vehicle_caps is not the production body';
  END IF;
END $c$;
