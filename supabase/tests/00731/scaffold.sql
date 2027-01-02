-- Scaffold of the rehearsal of 00731 (ride version). A minimal rides table with the parts the
-- migration and the checks touch: RLS for the driver, two BEFORE UPDATE triggers that sort before
-- zz_ (as rides_client_write_guard and trg_enforce_ride_transition do in production), and stand-ins
-- for the three trip actions with their production signatures. The stand-ins update the row the way
-- the real ones do; what is rehearsed is the version and the wrappers, not their bodies.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
-- Roles belong to the cluster: in CI another rehearsal may have created this one without it.
ALTER ROLE service_role BYPASSRLS;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

-- Production gives every new sequence and table of public to the API roles (pg_default_acl, read on
-- 2026-09-27): the migration has to take the sequence away from them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

CREATE TYPE public.ride_status AS ENUM (
  'searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed'
);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL,
  driver_id uuid,
  status public.ride_status NOT NULL DEFAULT 'searching',
  updated_at timestamptz NOT NULL DEFAULT now(),
  share_token text,
  searching_seen_at timestamptz,
  vehicle_id uuid,
  touched_by text
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select ON public.rides FOR SELECT
  USING (customer_id = (SELECT auth.uid()) OR driver_id = (SELECT auth.uid()));
CREATE POLICY r_insert ON public.rides FOR INSERT WITH CHECK (customer_id = (SELECT auth.uid()));
CREATE POLICY r_update ON public.rides FOR UPDATE
  USING (customer_id = (SELECT auth.uid()) OR driver_id = (SELECT auth.uid()));
GRANT SELECT, INSERT, UPDATE ON public.rides TO authenticated;
GRANT SELECT ON public.rides TO anon;
GRANT ALL ON public.rides TO service_role;

-- Two BEFORE UPDATE triggers that sort before zz_, as in production. The first one is the 00634
-- guard as it runs in production (without its is_admin() bypass and its dispute exception): a raw
-- write from an app may change only the client columns, compared on the whole row. It runs before
-- the version trigger, so it never sees a changed version unless the client sent one.
CREATE FUNCTION public.tg_rides_client_write_guard() RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'public', 'pg_catalog' AS $f$
DECLARE
  c_client_columns CONSTANT text[] := ARRAY[
    'share_token', 'share_token_expires_at', 'next_ride_id', 'is_chained',
    'is_split', 'status', 'updated_at'];
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION USING MESSAGE = 'ride status via rpc', DETAIL = 'ride_status_via_rpc';
  END IF;
  IF (to_jsonb(NEW) - c_client_columns) IS DISTINCT FROM (to_jsonb(OLD) - c_client_columns) THEN
    RAISE EXCEPTION USING MESSAGE = 'ride column via rpc', DETAIL = 'ride_column_via_rpc';
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.tg_rides_client_write_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();

CREATE FUNCTION public.tg_scaffold_touch() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  NEW.touched_by := TG_NAME;
  RETURN NEW;
END $f$;
CREATE TRIGGER trg_enforce_ride_transition BEFORE UPDATE OF status ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_scaffold_touch();

-- The rider's search heartbeat, as in production (00269): SECURITY DEFINER, owner postgres.
CREATE FUNCTION public.touch_searching_ride(p_ride_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $f$
  UPDATE rides SET searching_seen_at = now()
  WHERE id = p_ride_id
    AND status = 'searching'
    AND customer_id = auth.uid();
$f$;
GRANT EXECUTE ON FUNCTION public.touch_searching_ride(uuid) TO authenticated;

-- Stand-ins with the production signatures. They refuse a ride that is not the caller's with a
-- jsonb answer (as driver_finish_ride does), and raise on 'boom'.
CREATE FUNCTION public.update_ride_status_v2(p_ride_id uuid, p_new_status text,
  p_driver_lat double precision DEFAULT NULL::double precision, p_driver_lng double precision DEFAULT NULL::double precision,
  p_no_gps_mode boolean DEFAULT false, p_confirm_far boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF p_new_status = 'boom' THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF NOT EXISTS (SELECT 1 FROM rides WHERE id = p_ride_id AND driver_id = auth.uid()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'not_your_ride');
  END IF;
  UPDATE rides SET status = p_new_status::ride_status WHERE id = p_ride_id;
  RETURN jsonb_build_object('success', true);
END $f$;
CREATE FUNCTION public.driver_finish_ride(p_ride_id uuid, p_expected_status text, p_cash_fallback boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM rides WHERE id = p_ride_id AND driver_id = auth.uid()) THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_your_ride');
  END IF;
  UPDATE rides SET status = 'arrived_at_destination' WHERE id = p_ride_id;
  UPDATE rides SET status = 'completed' WHERE id = p_ride_id;
  RETURN jsonb_build_object('status', 'completed', 'final_fare_cup', 2600);
END $f$;
CREATE FUNCTION public.complete_ride_and_pay(p_ride_id uuid, p_driver_id uuid, p_actual_distance_m integer, p_actual_duration_s integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $f$
BEGIN
  UPDATE rides SET status = 'completed' WHERE id = p_ride_id;
  RETURN jsonb_build_object('final_fare_cup', 2600);
END $f$;
REVOKE ALL ON FUNCTION public.update_ride_status_v2(uuid, text, double precision, double precision, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_ride_status_v2(uuid, text, double precision, double precision, boolean, boolean) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.driver_finish_ride(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_finish_ride(uuid, text, boolean) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer) TO authenticated, service_role;

-- A ride written before the migration.
INSERT INTO public.rides (id, customer_id, driver_id, status)
VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000c1',
        '00000000-0000-4000-8000-0000000000d1', 'accepted');

RESET ROLE;
