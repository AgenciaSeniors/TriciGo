-- Scaffold of the rehearsal of migration 00713: the objects the migration touches, copied from
-- production on 2026-11-26 (tables reduced to the columns the migration, the five functions and
-- tests.sql read), plus test data.
SET client_min_messages = warning;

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

SET ROLE postgres;

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text, avatar_url text, role text NOT NULL DEFAULT 'customer');
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), rating_avg numeric);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY,
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  type public.vehicle_type NOT NULL, make text NOT NULL, model text NOT NULL, year integer NOT NULL,
  color text NOT NULL, plate_number text NOT NULL, photo_url text,
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id) ON DELETE SET NULL,  -- as in prod (00438)
  service_type text NOT NULL,
  status public.ride_status NOT NULL DEFAULT 'searching',
  ride_mode text NOT NULL DEFAULT 'passenger',
  pickup_lat double precision, pickup_lng double precision, pickup_address text,
  dropoff_lat double precision, dropoff_lng double precision, dropoff_address text,
  estimated_duration_s integer, accepted_at timestamptz, pickup_at timestamptz,
  arrived_at_destination_at timestamptz, completed_at timestamptz, canceled_at timestamptz,
  share_token text, share_token_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), estimated_fare_cup integer,
  delivery_recipient_notified_at timestamptz);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending', offered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.delivery_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid REFERENCES public.rides(id),
  recipient_name text, recipient_phone text, package_description text, package_category text,
  pickup_photo_url text, delivery_photo_url text, delivery_otp_validated_at timestamptz);

-- Read by the client write guard (its plan needs the table even when the status does not change).
CREATE TABLE public.ride_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid REFERENCES public.rides(id),
  opened_by uuid, status text NOT NULL DEFAULT 'open');

GRANT SELECT ON public.vehicles, public.driver_profiles, public.rides TO authenticated;
-- The apps write rides directly only through the 00634 allow list (r_update in prod).
GRANT INSERT, UPDATE ON public.rides TO authenticated;

-- is_admin() is plpgsql in prod (00592); a stub that says "not an admin" is enough here.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;

-- v_select as it is in prod on 2026-11-26.
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
CREATE POLICY v_select ON public.vehicles FOR SELECT USING (
  (driver_id IN (SELECT driver_profiles.id FROM public.driver_profiles
                 WHERE driver_profiles.user_id = (SELECT auth.uid())))
  OR (driver_id IN (SELECT r.driver_id FROM public.rides r WHERE r.customer_id = (SELECT auth.uid())))
  OR public.is_admin());

-- 00634's client write guard, the live body (md5 checked below): it keeps clients off
-- rides.vehicle_id, which v_select trusts after 00713.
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
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();

-- Live definitions, read from prod on 2026-11-27 with pg_get_functiondef (md5 checked below).

CREATE OR REPLACE FUNCTION public._vehicle_types_for_service(p_service_type text)
 RETURNS vehicle_type[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_service_type LIKE 'triciclo%' THEN ARRAY['triciclo'::public.vehicle_type]
    WHEN p_service_type LIKE 'moto%'     THEN ARRAY['moto'::public.vehicle_type]
    -- Confort only to Confort, as find_best_drivers does since 00650.
    WHEN p_service_type = 'auto_confort' THEN ARRAY['confort'::public.vehicle_type]
    WHEN p_service_type LIKE 'auto%'     THEN ARRAY['auto'::public.vehicle_type, 'confort'::public.vehicle_type]
    WHEN p_service_type = 'mensajeria'   THEN NULL
    ELSE ARRAY['triciclo'::public.vehicle_type]
  END
$function$
;

CREATE OR REPLACE FUNCTION public.get_shared_ride_by_token(p_token text)
 RETURNS TABLE(id uuid, status text, service_type text, pickup_lat double precision, pickup_lng double precision, pickup_address text, dropoff_lat double precision, dropoff_lng double precision, dropoff_address text, estimated_duration_s integer, accepted_at timestamp with time zone, pickup_at timestamp with time zone, arrived_at_destination_at timestamp with time zone, completed_at timestamp with time zone, canceled_at timestamp with time zone, driver_first_name text, driver_avatar_url text, driver_rating numeric, vehicle_make text, vehicle_model text, vehicle_color text, vehicle_plate text, vehicle_photo_url text, vehicle_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT
    r.id,
    r.status::text,
    r.service_type,
    r.pickup_lat,
    r.pickup_lng,
    r.pickup_address,
    r.dropoff_lat,
    r.dropoff_lng,
    r.dropoff_address,
    r.estimated_duration_s,
    r.accepted_at,
    r.pickup_at,
    r.arrived_at_destination_at,
    r.completed_at,
    r.canceled_at,
    -- Privacy: only expose driver's first name
    (string_to_array(COALESCE(u.full_name, ''), ' '))[1] AS driver_first_name,
    u.avatar_url AS driver_avatar_url,
    dp.rating_avg AS driver_rating,
    v.make AS vehicle_make,
    v.model AS vehicle_model,
    v.color AS vehicle_color,
    v.plate_number AS vehicle_plate,
    v.photo_url AS vehicle_photo_url,
    v.type::text AS vehicle_type
  FROM rides r
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  LEFT JOIN users u           ON u.id = dp.user_id
  LEFT JOIN vehicles v        ON v.driver_id = r.driver_id AND v.is_active = true
  WHERE r.share_token = p_token
    AND (r.share_token_expires_at IS NULL OR r.share_token_expires_at > NOW())
  LIMIT 1;
$function$
;

CREATE OR REPLACE FUNCTION public.get_public_delivery_by_token(p_token text)
 RETURNS TABLE(ride_id uuid, status text, pickup_lat double precision, pickup_lng double precision, pickup_address text, dropoff_lat double precision, dropoff_lng double precision, dropoff_address text, accepted_at timestamp with time zone, pickup_at timestamp with time zone, arrived_at_destination_at timestamp with time zone, completed_at timestamp with time zone, canceled_at timestamp with time zone, estimated_duration_s integer, customer_first_name text, recipient_first_name text, driver_first_name text, driver_avatar_url text, driver_rating numeric, vehicle_make text, vehicle_model text, vehicle_color text, vehicle_plate text, vehicle_type text, package_description text, package_category text, pickup_photo_url text, delivery_photo_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT r.id, r.status::text, r.pickup_lat, r.pickup_lng, r.pickup_address,
    r.dropoff_lat, r.dropoff_lng, r.dropoff_address,
    r.accepted_at, r.pickup_at, r.arrived_at_destination_at,
    r.completed_at, r.canceled_at, r.estimated_duration_s,
    split_part(COALESCE(uc.full_name, ''), ' ', 1),
    split_part(COALESCE(dd.recipient_name, ''), ' ', 1),
    split_part(COALESCE(ud.full_name, ''), ' ', 1),
    ud.avatar_url, dp.rating_avg,
    v.make, v.model, v.color, v.plate_number, v.type::text,
    dd.package_description, dd.package_category::text,
    dd.pickup_photo_url, dd.delivery_photo_url
  FROM rides r
  LEFT JOIN users uc ON uc.id = r.customer_id
  LEFT JOIN delivery_details dd ON dd.ride_id = r.id
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  LEFT JOIN users ud ON ud.id = dp.user_id
  LEFT JOIN vehicles v ON v.driver_id = r.driver_id AND v.is_active = TRUE
  WHERE r.share_token = p_token AND r.ride_mode = 'cargo'
    AND (r.share_token_expires_at IS NULL OR r.share_token_expires_at > NOW())
  LIMIT 1;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_list_deliveries(p_status text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_page integer DEFAULT 0, p_page_size integer DEFAULT 50)
 RETURNS TABLE(ride_id uuid, status text, created_at timestamp with time zone, accepted_at timestamp with time zone, completed_at timestamp with time zone, pickup_address text, dropoff_address text, recipient_name text, recipient_phone text, package_category text, package_description text, estimated_fare_cup integer, customer_first_name text, driver_first_name text, vehicle_type text, delivery_otp_validated_at timestamp with time zone, delivery_recipient_notified_at timestamp with time zone, pickup_photo_url text, delivery_photo_url text, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_search_pat text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.role IN ('admin','super_admin')) THEN
    RAISE EXCEPTION 'forbidden: admin role required';
  END IF;
  v_search_pat := CASE WHEN p_search IS NULL OR length(trim(p_search)) < 2 THEN NULL ELSE '%' || lower(p_search) || '%' END;
  RETURN QUERY
  WITH filtered AS (
    SELECT r.id, r.status::text, r.created_at, r.accepted_at, r.completed_at,
      r.pickup_address, r.dropoff_address, r.estimated_fare_cup,
      dd.recipient_name, dd.recipient_phone, dd.package_category::text AS category,
      dd.package_description, dd.delivery_otp_validated_at,
      r.delivery_recipient_notified_at, dd.pickup_photo_url, dd.delivery_photo_url,
      split_part(COALESCE(uc.full_name, ''), ' ', 1) AS customer_first_name,
      split_part(COALESCE(ud.full_name, ''), ' ', 1) AS driver_first_name,
      v.type::text AS vehicle_type
    FROM rides r
    LEFT JOIN delivery_details dd ON dd.ride_id = r.id
    LEFT JOIN users uc ON uc.id = r.customer_id
    LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
    LEFT JOIN users ud ON ud.id = dp.user_id
    LEFT JOIN vehicles v ON v.driver_id = r.driver_id AND v.is_active = TRUE
    WHERE r.ride_mode = 'cargo'
      AND (p_status IS NULL OR r.status::text = p_status)
      AND (p_category IS NULL OR dd.package_category::text = p_category)
      AND (p_date_from IS NULL OR r.created_at >= p_date_from)
      AND (p_date_to IS NULL OR r.created_at <= p_date_to)
      AND (v_search_pat IS NULL
           OR lower(r.pickup_address) ILIKE v_search_pat
           OR lower(r.dropoff_address) ILIKE v_search_pat
           OR lower(COALESCE(dd.recipient_name, '')) ILIKE v_search_pat
           OR lower(COALESCE(dd.package_description, '')) ILIKE v_search_pat)
  ), counted AS (SELECT COUNT(*) AS total FROM filtered)
  SELECT f.id, f.status, f.created_at, f.accepted_at, f.completed_at,
    f.pickup_address, f.dropoff_address, f.recipient_name, f.recipient_phone,
    f.category, f.package_description, f.estimated_fare_cup,
    f.customer_first_name, f.driver_first_name, f.vehicle_type,
    f.delivery_otp_validated_at, f.delivery_recipient_notified_at,
    f.pickup_photo_url, f.delivery_photo_url, counted.total
  FROM filtered f CROSS JOIN counted
  ORDER BY f.created_at DESC
  OFFSET (p_page * p_page_size) LIMIT p_page_size;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_active_ride_context(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_driver_user uuid;
  v_actions text[];
  v_dep timestamptz;
  v_start timestamptz;
  v_source text;
  v_preview jsonb;
  v_proof_missing boolean;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ride_not_found');
  END IF;
  SELECT dp.user_id INTO v_driver_user FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id;
  IF auth.uid() = v_ride.customer_id OR auth.uid() = v_driver_user THEN
    RETURN jsonb_build_object('error', 'self_ride');
  END IF;

  v_actions := CASE v_ride.status
    WHEN 'accepted' THEN ARRAY['release', 'advance']
    WHEN 'driver_en_route' THEN ARRAY['release', 'advance']
    WHEN 'arrived_at_pickup' THEN ARRAY['advance']
    WHEN 'in_progress' THEN ARRAY['advance', 'complete']
    WHEN 'arrived_at_destination' THEN ARRAY['complete']
    ELSE ARRAY[]::text[] END;
  -- Only what the RPCs accept: a ride scheduled for later is neither released
  -- nor advanced (support cancels it from the ride page).
  IF v_ride.status IN ('accepted', 'driver_en_route') AND v_ride.scheduled_at > now() THEN
    v_actions := array_remove(array_remove(v_actions, 'release'), 'advance');
  END IF;
  -- A cargo ride is completed only with the recipient's code and the delivery
  -- photo (admin_complete_active_ride refuses otherwise). The driver's app asks
  -- for them only while the ride is in_progress, so support does not move it to
  -- the destination either (admin_advance_active_ride refuses that step).
  v_proof_missing := COALESCE(v_ride.ride_mode::text = 'cargo', false) AND NOT EXISTS (
    SELECT 1 FROM public.delivery_details dd
    WHERE dd.ride_id = v_ride.id AND dd.delivery_otp_validated_at IS NOT NULL AND dd.delivery_photo_url IS NOT NULL);
  IF v_proof_missing THEN
    v_actions := array_remove(v_actions, 'complete');
    IF v_ride.status = 'in_progress' THEN
      v_actions := array_remove(v_actions, 'advance');
    END IF;
  END IF;

  IF v_ride.status = 'arrived_at_pickup' THEN
    v_dep := public._ride_gps_departure_at(v_ride.id, v_ride.driver_arrived_at);
    v_start := COALESCE(v_ride.pickup_at, v_dep, v_ride.driver_arrived_at, now());
    v_source := CASE WHEN v_ride.pickup_at IS NOT NULL THEN 'recorded'
                     WHEN v_dep IS NOT NULL THEN 'gps'
                     WHEN v_ride.driver_arrived_at IS NOT NULL THEN 'arrival'
                     ELSE 'now' END;
    v_preview := public._active_ride_charge_preview(v_ride, v_start);
  ELSIF v_ride.status IN ('in_progress', 'arrived_at_destination') THEN
    v_preview := public._active_ride_charge_preview(v_ride, v_ride.pickup_at);
  ELSE
    v_preview := public._active_ride_charge_preview(v_ride, NULL);
  END IF;

  RETURN jsonb_build_object(
    'ride', (SELECT jsonb_build_object(
        'id', v_ride.id, 'code', public._ride_short_code(v_ride.id), 'status', v_ride.status,
        'service_type', v_ride.service_type, 'payment_method', v_ride.payment_method,
        'is_corporate', v_ride.corporate_account_id IS NOT NULL,
        'pickup_address', v_ride.pickup_address, 'dropoff_address', v_ride.dropoff_address,
        'created_at', v_ride.created_at, 'accepted_at', v_ride.accepted_at,
        'driver_arrived_at', v_ride.driver_arrived_at, 'pickup_at', v_ride.pickup_at,
        'scheduled_at', v_ride.scheduled_at, 'estimated_fare_cup', v_ride.estimated_fare_cup,
        'customer_id', v_ride.customer_id, 'customer_name', c.full_name,
        'customer_phone', c.phone, 'customer_is_test', c.is_test)
      FROM public.users c WHERE c.id = v_ride.customer_id),
    'driver', (SELECT jsonb_build_object(
        'driver_profile_id', dp.id, 'full_name', u.full_name, 'phone', u.phone,
        'is_online', dp.is_online, 'last_heartbeat_at', dp.last_heartbeat_at,
        'vehicle_label', (SELECT concat_ws(' · ',
             NULLIF(concat_ws(' ', NULLIF(btrim(v.make), ''), NULLIF(btrim(v.model), '')), ''),
             NULLIF(btrim(v.color), ''), NULLIF(btrim(v.plate_number), ''))
           FROM public.vehicles v WHERE v.driver_id = dp.id AND v.is_active ORDER BY v.created_at DESC LIMIT 1),
        'vehicle_type', (SELECT v.type FROM public.vehicles v
           WHERE v.driver_id = dp.id AND v.is_active ORDER BY v.created_at DESC LIMIT 1))
      FROM public.driver_profiles dp JOIN public.users u ON u.id = dp.user_id
      WHERE dp.id = v_ride.driver_id),
    'last_point', (SELECT jsonb_build_object(
        'recorded_at', le.recorded_at, 'received_at', le.received_at,
        'distance_to_pickup_m', round(ST_Distance(le.location, v_ride.pickup_location))::int,
        'distance_to_dropoff_m', round(ST_Distance(le.location, v_ride.dropoff_location))::int)
      FROM public.ride_location_events le
      WHERE le.ride_id = v_ride.id AND le.driver_id = v_ride.driver_id
      ORDER BY GREATEST(le.recorded_at, le.received_at) DESC, le.recorded_at DESC, le.id DESC LIMIT 1),
    'alert', (SELECT jsonb_build_object('reason', a.reason, 'detected_at', a.detected_at)
      FROM public.stuck_ride_alerts a WHERE a.ride_id = v_ride.id AND a.resolved_at IS NULL),
    'driver_profile_id', v_ride.driver_id,
    'delivery_proof_missing', v_proof_missing,
    'preview', v_preview,
    'start_pickup_at', CASE WHEN v_ride.status = 'arrived_at_pickup' THEN v_start END,
    'start_pickup_source', v_source,
    'allowed_actions', to_jsonb(v_actions),
    'owner', public._support_ride_owner(v_ride.id));  -- 00683: who owns the ride
END;
$function$
;

REVOKE ALL ON FUNCTION public._vehicle_types_for_service(text) FROM PUBLIC, anon, authenticated;

-- The pasted bodies must be the prod ones byte for byte: the migration refuses any other.
DO $md5$
DECLARE v_bad text;
BEGIN
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('_vehicle_types_for_service', 'get_shared_ride_by_token', 'get_public_delivery_by_token',
                      'admin_list_deliveries', 'admin_active_ride_context')) <> 5 THEN
    RAISE EXCEPTION 'scaffold: the five live functions are not all there';
  END IF;
  SELECT string_agg(p.oid::regprocedure::text || ' ' || md5(p.prosrc), ', ') INTO v_bad
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND (p.proname, md5(p.prosrc)) NOT IN (
      ('_vehicle_types_for_service', '5299ab645064c495257109e7e53c6e4e'),
      ('get_shared_ride_by_token', '1d7c2393b23815fdcc7f32060444cde9'),
      ('get_public_delivery_by_token', 'fcc1b33723bb0b9bbd2368db29021873'),
      ('admin_list_deliveries', 'c065b9a2ca22fbecf51eec77fb18aa37'),
      ('admin_active_ride_context', '200497cb339a889966af5794ddda2fad'))
    AND p.proname IN ('_vehicle_types_for_service', 'get_shared_ride_by_token',
      'get_public_delivery_by_token', 'admin_list_deliveries', 'admin_active_ride_context');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: pasted bodies differ from prod: %', v_bad;
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_rides_client_write_guard()'::regprocedure)
     IS DISTINCT FROM 'dadf42ea83ba7ee425208128543162b0' THEN
    RAISE EXCEPTION 'scaffold: the pasted client write guard differs from prod';
  END IF;
END
$md5$;

-- Test data. Driver b…01 has three active vehicles (no guard here stops it), inserted oldest
-- first: moto, auto, confort. Driver b…02 has one triciclo. Driver b…03 has two motos, only the
-- first one active: the tests swap them to replace a vehicle between an offer and its re-arm.
INSERT INTO public.users (id, full_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'Pasajera Uno'),
  ('a0000000-0000-4000-8000-000000000002', 'Chofer Uno'),
  ('a0000000-0000-4000-8000-000000000003', 'Chofer Dos'),
  ('a0000000-0000-4000-8000-000000000004', 'Pasajero Dos'),
  ('a0000000-0000-4000-8000-000000000005', 'Chofer Tres');
INSERT INTO public.users (id, full_name, role) VALUES
  ('a0000000-0000-4000-8000-000000000009', 'Admin Uno', 'admin');
INSERT INTO public.driver_profiles (id, user_id, rating_avg) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 4.8),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003', 4.5),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000005', 4.6);
INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, is_active, created_at) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'moto', 'Honda', 'CG', 2018, 'Rojo', 'M111111', true, '2026-01-01'),
  ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'auto', 'Lada', '2107', 1990, 'Blanco', 'A222222', true, '2026-02-01'),
  ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'confort', 'Kia', 'Rio', 2015, 'Gris', 'C333333', true, '2026-03-01'),
  ('c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'triciclo', 'Local', 'Electrico', 2022, 'Azul', 'T444444', true, '2026-01-15'),
  ('c0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000003', 'moto', 'Suzuki', 'GN', 2016, 'Negro', 'M555555', true, '2026-01-01'),
  ('c0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000003', 'moto', 'Yamaha', 'YBR', 2020, 'Azul', 'M666666', false, '2026-04-01');
-- d…01: a finished Confort ride of passenger a…01 with driver b…01 (backfill: the Confort).
-- d…02: an Auto ride of a…01 still searching.
-- d…03: a delivery (cargo) of passenger a…04 with driver b…01 on an Auto service (backfill: the Auto).
-- d…06, d…07, d…09: moto rides of a…01 still searching (re-arm and stale-offer tests, driver b…03).
-- d…08: a moto ride of a…01 still searching, with a pending offer to b…02 made before the
--       migration (its vehicle_id starts NULL).
-- d…10: a finished moto ride of passenger a…04 with driver b…01 (backfill: the moto). With d…03,
--       a…04 rode two vehicles of the same driver.
INSERT INTO public.rides (id, customer_id, driver_id, service_type, status, ride_mode, share_token) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'auto_confort', 'completed', 'passenger', 'tok-old'),
  ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', NULL, 'auto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', 'auto_standard', 'in_progress', 'cargo', 'tok-cargo'),
  ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', NULL, 'moto_standard', 'searching', 'passenger', NULL),
  ('d0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', 'moto_standard', 'completed', 'passenger', NULL);
INSERT INTO public.ride_offers (ride_id, driver_profile_id, status) VALUES
  ('d0000000-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000002', 'pending');
INSERT INTO public.delivery_details (ride_id, recipient_name) VALUES
  ('d0000000-0000-4000-8000-000000000003', 'Destinataria');

RESET ROLE;
