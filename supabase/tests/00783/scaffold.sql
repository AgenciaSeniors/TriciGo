-- Synthetic subset of 00659 plus the post-00692 driver body captured in 00753.
SET client_min_messages = warning;

-- Supabase roles. postgres owns the objects and applies the migration, without superuser (as in
-- production). Roles are shared by every database of the server, so create them only once.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;
SET ROLE postgres;
CREATE TYPE public.ride_status AS ENUM ('searching','accepted','driver_en_route','arrived_at_pickup',
  'in_progress','arrived_at_destination','completed','canceled','disputed');
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL, driver_id uuid,
  status public.ride_status NOT NULL, ride_mode text DEFAULT 'passenger', requester_rides_along boolean DEFAULT true,
  pickup_location geography NOT NULL, dropoff_location geography NOT NULL,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
  accepted_at timestamptz DEFAULT now(), pickup_at timestamptz, driver_arrived_at timestamptz,
  arrived_at_destination_at timestamptz, completed_at timestamptz, actual_dropoff_location geography,
  driver_gps_status text DEFAULT 'healthy', completed_far_from_pin boolean NOT NULL DEFAULT false,
  gps_override_requested_at timestamptz, gps_override_confirmed_at timestamptz, gps_check_distance_m integer,
  estimated_fare_cup integer DEFAULT 1300, final_fare_cup integer, payment_method text DEFAULT 'tricicoin',
  currency text DEFAULT 'CUP', commission_amount integer DEFAULT 125, payment_status text DEFAULT 'pending',
  finish_requested_at timestamptz, finish_confirmed_at timestamptz, finish_rejected_at timestamptz,
  finished_via text, dispatch_round integer DEFAULT 2
);
CREATE TABLE public.ride_waypoints (ride_id uuid, departed_at timestamptz);
CREATE TABLE public.ride_location_events (ride_id uuid, driver_id uuid, location geography,
  recorded_at timestamptz, received_at timestamptz);
CREATE TABLE public.ride_disputes (ride_id uuid, opened_by uuid, status text);
GRANT SELECT ON public.ride_disputes TO authenticated;
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.ride_offers (ride_id uuid, driver_profile_id uuid, status text);
CREATE TABLE public.validation_events (driver_id uuid, ride_id uuid, event_type text, properties jsonb);
CREATE TABLE public.wallet_accounts (balance integer);
INSERT INTO public.wallet_accounts VALUES (4200);
CREATE TABLE public.ledger_entries (ride_id uuid, amount integer);
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
GRANT SELECT, UPDATE ON public.rides TO authenticated;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
-- Even a caller that can update the row must not be able to forge server fields.
CREATE POLICY test_access ON public.rides FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE TABLE public.test_push (ride_id uuid);
CREATE FUNCTION public.test_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.test_push VALUES (NEW.id);
  RETURN NEW;
END $$;
-- 00357 trigger condition, no network transport.
CREATE TRIGGER trg_notify_gps_override AFTER UPDATE OF gps_override_requested_at ON public.rides
FOR EACH ROW WHEN (NEW.gps_override_requested_at IS NOT NULL
  AND NEW.gps_override_requested_at IS DISTINCT FROM OLD.gps_override_requested_at
  AND (NEW.gps_override_confirmed_at IS NULL OR NEW.gps_override_confirmed_at < NEW.gps_override_requested_at))
EXECUTE FUNCTION public.test_notify();

-- Exact checked-in guard and RPC, including the 00634, 00659 and 00692 patches.
CREATE OR REPLACE FUNCTION public.tg_rides_client_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- The only columns the apps write on a ride directly: the share link, chained
  -- rides and the fare split. Everything else belongs to the ride RPCs.
  c_client_columns CONSTANT text[] := ARRAY[
    'share_token', 'share_token_expires_at', 'next_ride_id', 'is_chained',
    'is_split', 'status', 'updated_at'];
BEGIN
  -- Inside a SECURITY DEFINER RPC current_user is the function's owner, and the
  -- service role, cron and SQL sessions are other roles: only a raw PostgREST
  -- write from an app arrives here as anon or authenticated.
  IF current_user NOT IN ('anon', 'authenticated') OR is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'completed' AND NEW.status = 'disputed'
              AND EXISTS (SELECT 1 FROM ride_disputes d
                          WHERE d.ride_id = NEW.id
                            AND d.opened_by = auth.uid()
                            AND d.status IN ('open', 'under_review', 'escalated'))) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'El estado del viaje solo cambia desde la app: aceptar, llegar, iniciar, terminar o cancelar.',
      DETAIL  = 'ride_status_via_rpc';
  END IF;

  IF (to_jsonb(NEW) - c_client_columns) IS DISTINCT FROM (to_jsonb(OLD) - c_client_columns) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'Ese dato del viaje no se puede cambiar desde la app.',
      DETAIL  = 'ride_column_via_rpc';
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_ride_status_v2(p_ride_id uuid, p_new_status text, p_driver_lat double precision DEFAULT NULL::double precision, p_driver_lng double precision DEFAULT NULL::double precision, p_no_gps_mode boolean DEFAULT false, p_confirm_far boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ride          rides%ROWTYPE;
  v_driver_user_id UUID;
  v_driver_pos    GEOGRAPHY;
  v_distance_m    DOUBLE PRECISION;
  v_target        GEOGRAPHY;
  v_target_label  TEXT;
  v_target_es     TEXT;
  v_trail_since   TIMESTAMPTZ;
  v_trail_at      TIMESTAMPTZ;
  v_threshold_m   INTEGER := 100;
  v_bypass_max_m  INTEGER := 500;
BEGIN
  -- RLC-01 (audit round 6): reject terminal / payment-bearing transitions.
  -- complete_ride_and_pay is the ONLY path allowed to set 'completed' (it moves
  -- money + writes the final snapshot); cancel_ride owns 'canceled'/'disputed'.
  -- The FSM trigger allows in_progress->completed for role 'driver' and cannot
  -- distinguish complete_ride_and_pay's UPDATE from a raw one, so the guard must
  -- live in this RPC.
  IF p_new_status IN ('completed', 'canceled', 'disputed') THEN
    RAISE EXCEPTION 'use complete_ride_and_pay / cancel_ride for terminal transitions';
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF v_ride IS NULL THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;

  SELECT user_id INTO v_driver_user_id FROM driver_profiles WHERE id = v_ride.driver_id;
  IF NOT is_admin() AND auth.uid() IS DISTINCT FROM v_driver_user_id THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF p_new_status = 'arrived_at_pickup' THEN
    v_target := v_ride.pickup_location::geography;
    v_target_label := 'pickup';
    v_target_es := 'punto de recogida';
    v_trail_since := COALESCE(v_ride.accepted_at, v_ride.created_at);
  ELSIF p_new_status = 'arrived_at_destination' THEN
    v_target := v_ride.dropoff_location::geography;
    v_target_label := 'destination';
    v_target_es := 'destino';
    -- Solo el tramo en curso: pasar cerca del destino camino a la recogida
    -- no debe habilitar la llegada.
    v_trail_since := COALESCE(v_ride.pickup_at, v_ride.accepted_at, v_ride.created_at);
  ELSE
    -- BUG-254: cast text -> ride_status. BUG-255: removed the
    -- "UPDATE rides SET driver_en_route_at = ..." line because that
    -- column does not exist; status='driver_en_route' + updated_at
    -- already track the transition.
    UPDATE rides SET status = p_new_status::ride_status, updated_at = now() WHERE id = p_ride_id;
    IF p_new_status = 'in_progress' THEN
      UPDATE rides SET pickup_at = COALESCE(pickup_at, now()) WHERE id = p_ride_id;
    END IF;
    RETURN jsonb_build_object('success', true, 'gated', false, 'new_status', p_new_status);
  END IF;

  -- BUG-246: rider consented to no-GPS mode -> skip proximity gate entirely
  IF v_ride.driver_gps_status = 'rider_consented' THEN
    UPDATE rides SET status = p_new_status::ride_status, updated_at = now() WHERE id = p_ride_id;
    IF p_new_status = 'arrived_at_pickup' THEN
      UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, now()) WHERE id = p_ride_id;
    END IF;
    RETURN jsonb_build_object(
      'success', true,
      'gated', false,
      'new_status', p_new_status,
      'rider_consented_no_gps', true
    );
  END IF;

  -- Path B: con coordenadas, la verja de proximidad en vivo (B.1 / B.2 / B.3 / B.4).
  -- Sin coordenadas se cae directo al rastro (Path C).
  IF p_driver_lat IS NOT NULL AND p_driver_lng IS NOT NULL THEN
    v_driver_pos := ST_SetSRID(ST_MakePoint(p_driver_lng, p_driver_lat), 4326)::geography;
    v_distance_m := ST_Distance(v_driver_pos, v_target);

    -- Path B.1: GPS within threshold -> auto-allow
    IF v_distance_m <= v_threshold_m THEN
      UPDATE rides SET
        status = p_new_status::ride_status,
        gps_check_distance_m = v_distance_m::integer,
        updated_at = now()
      WHERE id = p_ride_id;
      IF p_new_status = 'arrived_at_pickup' THEN
        UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, now()) WHERE id = p_ride_id;
      END IF;
      RETURN jsonb_build_object('success', true, 'gated', false, 'new_status', p_new_status, 'distance_m', v_distance_m::integer);
    END IF;

    -- Path B.2: rider already confirmed bypass (GPS jitter case)
    IF v_ride.gps_override_confirmed_at IS NOT NULL
       AND v_ride.gps_override_confirmed_at > now() - INTERVAL '5 minutes' THEN
      UPDATE rides SET status = p_new_status::ride_status, gps_check_distance_m = v_distance_m::integer, updated_at = now() WHERE id = p_ride_id;
      IF p_new_status = 'arrived_at_pickup' THEN
        UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, now()) WHERE id = p_ride_id;
      END IF;
      RETURN jsonb_build_object('success', true, 'gated', false, 'new_status', p_new_status, 'distance_m', v_distance_m::integer, 'rider_bypass_used', true);
    END IF;

    -- Path B.3: between threshold and bypass max -> request rider confirm
    IF v_distance_m <= v_bypass_max_m THEN
      UPDATE rides SET gps_override_requested_at = now(), gps_check_distance_m = v_distance_m::integer WHERE id = p_ride_id;
      RETURN jsonb_build_object('success', false, 'gated', true, 'reason', 'pending_rider_confirmation', 'distance_m', v_distance_m::integer, 'target', v_target_label, 'threshold_m', v_threshold_m);
    END IF;

    -- Path B.4 (fix viaje b428022b): pin de destino mal geocodificado. A más de
    -- v_bypass_max_m del pin, el conductor puede confirmar explícitamente que el
    -- pasajero ya llegó (p_confirm_far=true desde el modal de la app). Se guarda
    -- la posición real como actual_dropoff_location y se emite validation_event
    -- para revisión en admin y corrección del geocoder. Solo destino: en pickup
    -- el override del conductor permitiría inflar el cargo por espera.
    IF p_new_status = 'arrived_at_destination' AND p_confirm_far THEN
      UPDATE rides SET
        status = p_new_status::ride_status,
        gps_check_distance_m = v_distance_m::integer,
        completed_far_from_pin = true,
        actual_dropoff_location = v_driver_pos,
        updated_at = now()
      WHERE id = p_ride_id;
      INSERT INTO validation_events (driver_id, event_type, ride_id, properties)
      VALUES (
        v_driver_user_id,
        'arrived_far_from_pin',
        p_ride_id,
        jsonb_build_object(
          'distance_m', v_distance_m::integer,
          'driver_lat', p_driver_lat,
          'driver_lng', p_driver_lng,
          'bypass_max_m', v_bypass_max_m
        )
      );
      RETURN jsonb_build_object(
        'success', true,
        'gated', false,
        'new_status', p_new_status,
        'distance_m', v_distance_m::integer,
        'far_from_pin_override', true
      );
    END IF;
  END IF;

  -- Path C: sin coordenadas, o demasiado lejos. Último recurso antes de
  -- rechazar: ¿el rastro GPS del propio viaje ya prueba que estuvo ahí?
  -- Cubre el corte de red al llegar — los breadcrumbs se bufferean y se
  -- reinyectan al reconectar, el toque de estado no.
  -- Usa idx_ride_locations_ride (ride_id, recorded_at DESC).
  SELECT MIN(GREATEST(le.recorded_at, le.received_at)) INTO v_trail_at
  FROM ride_location_events le
  WHERE le.ride_id = p_ride_id
    -- 00692: only this driver's points. Since 00686 a ride can keep the points of a
    -- driver it was taken from, and one near the target would prove nothing here.
    AND le.driver_id = v_ride.driver_id
    AND le.recorded_at >= v_trail_since
    AND ST_Distance(le.location::geography, v_target) <= v_threshold_m;

  IF v_trail_at IS NOT NULL THEN
    UPDATE rides SET
      status = p_new_status::ride_status,
      gps_check_distance_m = COALESCE(v_distance_m::integer, gps_check_distance_m),
      updated_at = now()
    WHERE id = p_ride_id;
    IF p_new_status = 'arrived_at_pickup' THEN
      -- 00659: bill from when the server received the point, or the
      -- phone's time if later. The phone's time alone can be backdated,
      -- and the wait charge is (pickup_at - driver_arrived_at).
      UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, v_trail_at) WHERE id = p_ride_id;
    END IF;
    RETURN jsonb_build_object(
      'success', true,
      'gated', false,
      'new_status', p_new_status,
      'distance_m', v_distance_m::integer,
      'offline_trail_used', true,
      'trail_arrived_at', v_trail_at
    );
  END IF;

  -- Path D: ni coordenadas en vivo ni rastro que lo respalde -> rechazar.
  IF p_driver_lat IS NULL OR p_driver_lng IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'No pudimos leer tu GPS. Activa la ubicación e intenta de nuevo; si sigue fallando, el pasajero puede confirmar por ti.',
      DETAIL  = 'gps_required';
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = 'P0001',
    MESSAGE = format('Estás a %s m del %s. Acércate más para confirmar.', v_distance_m::integer, v_target_es),
    DETAIL  = 'too_far_for_bypass';
END;
$function$;

REVOKE ALL ON FUNCTION public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean) TO authenticated,service_role;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
-- Version trigger and wrapper from 00731.
CREATE SEQUENCE IF NOT EXISTS public.rides_version_seq AS bigint;
REVOKE ALL ON SEQUENCE public.rides_version_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.rides_version_seq TO service_role;

-- A constant default: no table rewrite. Rows written before this migration stay at 0 until their
-- next change.
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.rides.version IS
  'Grows on every insert or update of the ride (global sequence rides_version_seq, trigger zz_rides_version). '
  'The driver app applies a snapshot of a ride only when its version is greater than the last one applied (TG-96).';

CREATE OR REPLACE FUNCTION public.tg_rides_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $f$
BEGIN
  NEW.version := nextval('public.rides_version_seq');
  RETURN NEW;
END
$f$;
REVOKE ALL ON FUNCTION public.tg_rides_version() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER zz_rides_version
  BEFORE INSERT OR UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_version();

-- 2. The trip actions with the version -----------------------------------------------------------

-- plpgsql, VOLATILE and in a statement of its own after the inner call: a single SQL statement
-- would read the row with the snapshot it started with, before the inner function's update.
CREATE OR REPLACE FUNCTION public._ride_with_version(p_result jsonb, p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $f$
DECLARE
  v_version bigint;
  v_status text;
BEGIN
  -- The read runs the caller's RLS after the ride was already charged or moved. Whatever fails here
  -- must not undo that: the app then applies the answer without a version.
  BEGIN
    SELECT r.version, r.status::text INTO v_version, v_status FROM public.rides r WHERE r.id = p_ride_id;
  EXCEPTION WHEN OTHERS THEN
    v_version := NULL;
    v_status := NULL;
    RAISE WARNING '_ride_with_version: could not read the ride: % %', SQLSTATE, SQLERRM;
  END;
  RETURN coalesce(p_result, '{}'::jsonb) || jsonb_build_object('ride_version', v_version, 'ride_status', v_status);
END
$f$;
REVOKE ALL ON FUNCTION public._ride_with_version(jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._ride_with_version(jsonb, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_ride_status_versioned(
  p_ride_id uuid,
  p_new_status text,
  p_driver_lat double precision DEFAULT NULL,
  p_driver_lng double precision DEFAULT NULL,
  p_no_gps_mode boolean DEFAULT false,
  p_confirm_far boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $f$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.update_ride_status_v2(p_ride_id, p_new_status, p_driver_lat, p_driver_lng, p_no_gps_mode, p_confirm_far);
  RETURN public._ride_with_version(v_result, p_ride_id);
END
$f$;
REVOKE ALL ON FUNCTION public.update_ride_status_versioned(uuid, text, double precision, double precision, boolean, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_ride_status_versioned(uuid, text, double precision, double precision, boolean, boolean)
  TO authenticated, service_role;

-- Legacy rider answer, byte for byte as installed in production (read 2026-12-18,
-- prosrc md5 ee77a5feeaa7c8c1978832144967b6dc, 562 chars). Installed 1.8.x rider
-- apps and the current web call it. Owner postgres, as in production.
CREATE OR REPLACE FUNCTION public.rider_confirm_driver_arrival(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride rides%ROWTYPE;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF v_ride IS NULL THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;
  IF NOT is_admin() AND auth.uid() <> v_ride.customer_id THEN
    RAISE EXCEPTION 'Forbidden: only the rider can confirm arrival';
  END IF;
  IF v_ride.gps_override_requested_at IS NULL THEN
    RAISE EXCEPTION 'No pending GPS override request';
  END IF;
  UPDATE rides SET gps_override_confirmed_at = now() WHERE id = p_ride_id;
  RETURN jsonb_build_object('success', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.rider_confirm_driver_arrival(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rider_confirm_driver_arrival(uuid) TO authenticated, service_role;
DO $legacy_md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.rider_confirm_driver_arrival(uuid)'::regprocedure)
     IS DISTINCT FROM 'ee77a5feeaa7c8c1978832144967b6dc' THEN
    RAISE EXCEPTION 'scaffold: rider_confirm_driver_arrival is not the production body';
  END IF;
END
$legacy_md5$;
RESET ROLE;
