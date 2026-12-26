-- Scaffold of the rehearsal of migration 00826: enforce_ride_transition byte for byte as production had it
-- on 2026-12-24 (md5 8081889d..., asserted by the migration), its trigger, the transitions table with the
-- rows of production, and rides with the columns it reads.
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

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TABLE public.users (id uuid PRIMARY KEY, role public.user_role NOT NULL);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), status text NOT NULL);
CREATE TABLE public.rides (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id), status public.ride_status NOT NULL, updated_at timestamptz);
CREATE TABLE public.ride_transitions (id bigserial PRIMARY KEY, ride_id uuid NOT NULL, from_status public.ride_status, to_status public.ride_status NOT NULL,
  actor_id uuid, actor_role public.user_role, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.valid_transitions (from_status public.ride_status NOT NULL, to_status public.ride_status NOT NULL,
  allowed_roles public.user_role[] NOT NULL, PRIMARY KEY (from_status, to_status));
INSERT INTO public.valid_transitions VALUES
  ('disputed', 'completed', '{admin,super_admin}'), ('searching', 'accepted', '{driver,admin,super_admin}'),
  ('accepted', 'driver_en_route', '{driver,admin,super_admin}'), ('driver_en_route', 'arrived_at_pickup', '{driver,admin,super_admin}'),
  ('arrived_at_pickup', 'in_progress', '{driver,admin,super_admin}'), ('in_progress', 'completed', '{driver,admin,super_admin}'),
  ('in_progress', 'disputed', '{customer,driver,admin,super_admin}'), ('searching', 'canceled', '{customer,admin,super_admin}'),
  ('accepted', 'canceled', '{customer,driver,admin,super_admin}'), ('arrived_at_pickup', 'canceled', '{customer,driver,admin,super_admin}'),
  ('in_progress', 'arrived_at_destination', '{driver,admin,super_admin}'), ('arrived_at_destination', 'completed', '{driver,admin,super_admin}'),
  ('arrived_at_destination', 'disputed', '{customer,driver,admin,super_admin}'), ('driver_en_route', 'canceled', '{customer,driver,admin,super_admin}'),
  ('completed', 'disputed', '{customer,driver,admin,super_admin}'), ('arrived_at_destination', 'canceled', '{admin,super_admin}'),
  ('in_progress', 'canceled', '{admin,driver,customer,super_admin}'), ('accepted', 'arrived_at_pickup', '{admin,super_admin}'),
  ('accepted', 'searching', '{customer,driver,admin,super_admin}'), ('driver_en_route', 'searching', '{customer,driver,admin,super_admin}'),
  ('arrived_at_pickup', 'searching', '{driver,customer}');
-- 00671: true only inside a support function. Not what this migration touches.
CREATE FUNCTION public._ops_acting_on(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;

CREATE OR REPLACE FUNCTION public.enforce_ride_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_user_role user_role;
  v_transition_valid BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    INSERT INTO ride_transitions (ride_id, from_status, to_status, actor_id, actor_role)
    VALUES (NEW.id, OLD.status, NEW.status, NULL, 'admin');
    RETURN NEW;
  END IF;

  SELECT role INTO v_user_role FROM users WHERE id = auth.uid();

  -- Marketing rides as a passenger: its rights over a ride are a customer's
  -- (or a driver's, below, when it owns the approved driver profile).
  -- 00671: inside an ops function acting on this ride (_ops_allow), the operator moves it as
  -- an admin.
  IF v_user_role = 'operator' AND public._ops_acting_on(NEW.id) THEN
    v_user_role := 'admin';
  ELSIF v_user_role IN ('marketing', 'operator') THEN
    v_user_role := 'customer';
  END IF;

  IF v_user_role NOT IN ('admin', 'super_admin')
     AND NEW.driver_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM driver_profiles dp
       WHERE dp.id = NEW.driver_id
         AND dp.user_id = auth.uid()
         AND dp.status = 'approved'
     ) THEN
    v_user_role := 'driver';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM valid_transitions
    WHERE from_status = OLD.status
      AND to_status = NEW.status
      AND v_user_role = ANY(allowed_roles)
  ) INTO v_transition_valid;

  IF NOT v_transition_valid THEN
    RAISE EXCEPTION 'Invalid ride transition from % to % for role %',
      OLD.status, NEW.status, v_user_role;
  END IF;

  INSERT INTO ride_transitions (ride_id, from_status, to_status, actor_id, actor_role)
  VALUES (NEW.id, OLD.status, NEW.status, auth.uid(), v_user_role);

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.enforce_ride_transition() FROM PUBLIC;
CREATE TRIGGER trg_enforce_ride_transition BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status) EXECUTE FUNCTION public.enforce_ride_transition();

INSERT INTO public.users VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'driver'),     -- drives, and asks for rides
  ('00000000-0000-0000-0000-0000000000d2', 'driver'),     -- another driver
  ('00000000-0000-0000-0000-0000000000d3', 'driver'),     -- suspended
  ('00000000-0000-0000-0000-0000000000c1', 'customer'), ('00000000-0000-0000-0000-0000000000a1', 'admin'),
  ('00000000-0000-0000-0000-0000000000b1', 'marketing');
INSERT INTO public.driver_profiles VALUES
  ('10000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1', 'approved'),
  ('10000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d2', 'approved'),
  ('10000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000d3', 'suspended');
RESET ROLE;
