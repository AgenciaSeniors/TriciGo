-- Scaffold of the rehearsal of migration 00773 (create_ride_with_stops, TG-10).
-- The scaffold of 00733 (create_ride_with_delivery), reused: the same tables and live bodies,
-- checked again against production on 2026-12-13 (md5 at the end of this file):
--   * rides with RLS, the INSERT policy r_insert (00001) and the SELECT policy the function's
--     re-read needs; delivery_details stays, unused here;
--   * the live bodies of on_ride_insert_dispatch, tg_dispatch_on_delivery_details,
--     tg_delivery_details_client_guard and generate_delivery_otp, copied with
--     pg_get_functiondef;
--   * _ride_context_for_caller as 00653 created it, and ride_waypoints with its production RLS
--     policies and tg_ride_waypoints_client_guard as 00655 created it: both bodies match
--     production's md5 on 2026-12-13.
-- Stand-ins, kept minimal and labelled:
--   * rides has only the columns the rehearsal writes;
--   * dispatch_ride keeps the live 00512 branch (a delivery without delivery_details is
--     deferred) and replaces the rest by a log row and dispatch_round + 1;
--   * tg_rides_client_insert_standin plays the client guards on rides (tg_rides_normalize_scheduling
--     and the others): for a client insert (current_user anon or authenticated) it clears driver_id.
--     It tells whether the function runs as the caller: under SECURITY DEFINER it would not fire.
--   * tg_recalc_fare_on_waypoint_change keeps the production trigger's name, timing and table but
--     not its pricing: each stop adds 500 CUP to rides.estimated_fare_cup, so a check can see
--     whether the dispatch saw the stops' surcharge;
--   * dispatch_log also records the fare and the number of stops the dispatch saw;
--   * is_admin reads users.role.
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

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.payment_method AS ENUM ('cash', 'tricicoin', 'mixed', 'corporate');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer');
-- As in production: a client reads its own row (the admin policy on ride_waypoints reads it).
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select_own ON public.users FOR SELECT USING (id = auth.uid());
GRANT SELECT ON public.users TO anon, authenticated, service_role;
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY dp_select_own ON public.driver_profiles FOR SELECT USING (user_id = auth.uid());
GRANT SELECT ON public.driver_profiles TO anon, authenticated, service_role;

CREATE TABLE public.rides (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id        uuid NOT NULL REFERENCES public.users(id),
  driver_id          uuid REFERENCES public.driver_profiles(id),
  service_type       text NOT NULL,
  status             public.ride_status NOT NULL DEFAULT 'searching',
  payment_method     public.payment_method NOT NULL DEFAULT 'cash',
  pickup_location    geography(Point, 4326) NOT NULL,
  pickup_address     text,
  dropoff_location   geography(Point, 4326) NOT NULL,
  dropoff_address    text,
  estimated_fare_cup integer NOT NULL DEFAULT 0,
  estimated_fare_trc integer NOT NULL DEFAULT 0,
  ride_mode          text NOT NULL DEFAULT 'passenger',
  rider_preferences  jsonb,
  pickup_notes       text,
  is_scheduled       boolean NOT NULL DEFAULT false,
  scheduled_at       timestamptz,
  scheduled_notified boolean NOT NULL DEFAULT false,
  dispatch_round     integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY "r_insert" ON public.rides FOR INSERT WITH CHECK (customer_id = (SELECT auth.uid()));
CREATE POLICY "r_select" ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()));
GRANT SELECT, INSERT, UPDATE ON public.rides TO authenticated, service_role;
GRANT SELECT ON public.rides TO anon;

CREATE TABLE public.delivery_details (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id                   uuid NOT NULL UNIQUE REFERENCES public.rides(id),
  package_description       text,
  recipient_name            text,
  recipient_phone           text,
  estimated_weight_kg       numeric,
  special_instructions      text,
  package_category          text,
  package_length_cm         integer,
  package_width_cm          integer,
  package_height_cm         integer,
  client_accompanies        boolean NOT NULL DEFAULT false,
  delivery_vehicle_type     text,
  pickup_photo_url          text,
  delivery_photo_url        text,
  delivery_otp              text,
  delivery_otp_validated_at timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.delivery_details ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Customers create delivery details" ON public.delivery_details
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM rides
      WHERE rides.id = ride_id AND rides.customer_id = auth.uid()
    )
  );
CREATE POLICY "Rider reads delivery" ON public.delivery_details FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.rides r WHERE r.id = delivery_details.ride_id AND r.customer_id = auth.uid()));
GRANT SELECT, INSERT, UPDATE ON public.delivery_details TO authenticated, service_role;

-- Stand-in: what dispatch_ride leaves behind, for the checks.
CREATE TABLE public.dispatch_log (n bigserial PRIMARY KEY, ride_id uuid NOT NULL, outcome text NOT NULL, has_details boolean NOT NULL,
  fare integer, stops integer);

-- ride_waypoints as production has it, with its policies (00029, 00171 and the admin one).
CREATE TABLE public.ride_waypoints (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id     uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sort_order  integer NOT NULL,
  location    geography NOT NULL,
  address     text NOT NULL,
  arrived_at  timestamptz,
  departed_at timestamptz,
  created_at  timestamptz DEFAULT now()
);
ALTER TABLE public.ride_waypoints ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can manage waypoints" ON public.ride_waypoints USING (
  EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid() AND users.role IN ('admin', 'super_admin')));
CREATE POLICY "Users can view their ride waypoints" ON public.ride_waypoints FOR SELECT USING (
  EXISTS (SELECT 1 FROM rides r WHERE r.id = ride_waypoints.ride_id AND (r.customer_id = auth.uid()
    OR r.driver_id IN (SELECT driver_profiles.id FROM driver_profiles WHERE driver_profiles.user_id = auth.uid()))));
CREATE POLICY ride_waypoints_customer_insert ON public.ride_waypoints FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM rides r WHERE r.id = ride_waypoints.ride_id AND r.customer_id = auth.uid()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ride_waypoints TO anon, authenticated, service_role;

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('admin', 'super_admin'));
END $$;

-- 00653, as created there.
CREATE OR REPLACE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
RETURNS TABLE (caller_role text, ride_status public.ride_status, other_user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT CASE WHEN r.customer_id = auth.uid() THEN 'customer' ELSE 'driver' END,
         r.status,
         CASE WHEN r.customer_id = auth.uid() THEN dp.user_id ELSE r.customer_id END
  FROM public.rides r
  LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public._ride_context_for_caller(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._ride_context_for_caller(uuid) TO authenticated, service_role;

-- Stand-in for dispatch_ride. The defer branch is the live one (00512), verbatim.
CREATE FUNCTION public.dispatch_ride(p_ride_id uuid, p_radius_m integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride         rides%ROWTYPE;
  v_is_delivery  boolean;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','ride_not_found'); END IF;
  IF v_ride.status <> 'searching' THEN
    RETURN jsonb_build_object('error','ride_not_searching','status',v_ride.status);
  END IF;

  v_is_delivery := (v_ride.ride_mode = 'cargo' OR v_ride.service_type = 'mensajeria');

  -- 00512: a cargo ride is INSERTed before its delivery_details row exists, and
  -- this runs inside the ride's own INSERT trigger. Dispatching now would mean
  -- dispatching without the package specs. Defer; trg_dispatch_on_delivery_details
  -- re-dispatches as soon as the specs land.
  IF v_is_delivery AND NOT EXISTS (
    SELECT 1 FROM delivery_details dd WHERE dd.ride_id = p_ride_id
  ) THEN
    INSERT INTO dispatch_log (ride_id, outcome, has_details, fare, stops)
    VALUES (p_ride_id, 'deferred', false, v_ride.estimated_fare_cup,
            (SELECT count(*) FROM ride_waypoints w WHERE w.ride_id = p_ride_id));
    RETURN jsonb_build_object('success', true, 'offers_created', 0,
                              'dispatch_round', v_ride.dispatch_round,
                              'deferred', 'awaiting_delivery_details');
  END IF;

  UPDATE rides SET dispatch_round = dispatch_round + 1 WHERE id = p_ride_id;
  INSERT INTO dispatch_log (ride_id, outcome, has_details, fare, stops)
  VALUES (p_ride_id, 'dispatched', EXISTS (SELECT 1 FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
          v_ride.estimated_fare_cup, (SELECT count(*) FROM ride_waypoints w WHERE w.ride_id = p_ride_id));
  RETURN jsonb_build_object('success', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.dispatch_ride(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_ride(uuid, integer) TO service_role;

-- Stand-in for the client guards on rides (see the header).
CREATE FUNCTION public.tg_rides_client_insert_standin() RETURNS trigger LANGUAGE plpgsql
SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT public.is_admin() THEN
    NEW.driver_id := NULL;
    NEW.status := 'searching';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rides_client_insert_standin BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_insert_standin();

-- Live bodies (pg_get_functiondef, 2026-12-08).
CREATE OR REPLACE FUNCTION public.on_ride_insert_dispatch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.status = 'searching'
     AND (NEW.is_scheduled IS NOT TRUE
          OR NEW.scheduled_at IS NULL
          OR NEW.scheduled_at <= now()) THEN
    IF NEW.is_scheduled IS TRUE AND NEW.scheduled_at IS NOT NULL AND NEW.scheduled_at <= now() THEN
      UPDATE rides SET scheduled_notified = true WHERE id = NEW.id;
    END IF;
    PERFORM dispatch_ride(NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_dispatch_on_delivery_details()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status       TEXT;
  v_is_scheduled BOOLEAN;
  v_scheduled_at TIMESTAMPTZ;
BEGIN
  SELECT r.status::text, r.is_scheduled, r.scheduled_at
    INTO v_status, v_is_scheduled, v_scheduled_at
  FROM rides r WHERE r.id = NEW.ride_id;

  IF v_status = 'searching'
     AND (v_is_scheduled IS NOT TRUE
          OR v_scheduled_at IS NULL
          OR v_scheduled_at <= now()) THEN
    PERFORM dispatch_ride(NEW.ride_id);
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[dispatch_on_delivery_details] ride %: % %', NEW.ride_id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_delivery_details_client_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ctx record;
  v_mode text;
  v_changed text[];
  v_prefix text;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT * INTO v_ctx FROM public._ride_context_for_caller(
      CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END);
  END IF;
  IF auth.uid() IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este envío no es de uno de tus viajes.',
      DETAIL = 'delivery_not_your_ride';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT r.ride_mode INTO v_mode FROM public.rides r WHERE r.id = NEW.ride_id;
    IF v_ctx.caller_role <> 'customer' OR v_mode IS DISTINCT FROM 'cargo' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Este envío no es de uno de tus viajes.',
        DETAIL = 'delivery_not_your_ride';
    END IF;
    IF v_ctx.ride_status NOT IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ya no puedes cambiar los datos de este envío.',
        DETAIL = 'delivery_locked';
    END IF;
    NEW.delivery_otp := NULL;
    NEW.delivery_otp_validated_at := NULL;
    NEW.delivery_photo_url := NULL;
    NEW.pickup_photo_url := NULL;
    NEW.created_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE: only the driver's two proof photos, and only into the ride's folder
  -- of the delivery-photos bucket (the upload Edge Function writes them itself).
  SELECT coalesce(array_agg(n.key), '{}') INTO v_changed
    FROM jsonb_each(to_jsonb(NEW)) n
   WHERE n.value IS DISTINCT FROM (to_jsonb(OLD) -> n.key);
  IF cardinality(v_changed) = 0 THEN
    RETURN NEW;
  END IF;

  v_prefix := '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/delivery-photos/'
              || OLD.ride_id::text || '/[^/?#]+$';
  IF v_ctx.caller_role <> 'driver'
     OR EXISTS (SELECT 1 FROM unnest(v_changed) c WHERE c NOT IN ('delivery_photo_url', 'pickup_photo_url'))
     OR (NEW.delivery_photo_url IS DISTINCT FROM OLD.delivery_photo_url
         AND (NEW.delivery_photo_url IS NULL OR NEW.delivery_photo_url !~ v_prefix))
     OR (NEW.pickup_photo_url IS DISTINCT FROM OLD.pickup_photo_url
         AND (NEW.pickup_photo_url IS NULL OR NEW.pickup_photo_url !~ v_prefix)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No puedes cambiar ese dato del envío.',
      DETAIL = 'delivery_column';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_delivery_otp()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.delivery_otp IS NULL THEN
    NEW.delivery_otp := lpad((floor(random() * 10000))::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_on_ride_insert_dispatch AFTER INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION on_ride_insert_dispatch();
CREATE TRIGGER delivery_details_client_guard BEFORE INSERT OR UPDATE ON public.delivery_details FOR EACH ROW EXECUTE FUNCTION tg_delivery_details_client_guard();
CREATE TRIGGER trg_delivery_details_generate_otp BEFORE INSERT ON public.delivery_details FOR EACH ROW EXECUTE FUNCTION generate_delivery_otp();
CREATE TRIGGER trg_dispatch_on_delivery_details AFTER INSERT ON public.delivery_details FOR EACH ROW EXECUTE FUNCTION tg_dispatch_on_delivery_details();

-- 00655, as created there (production runs this body).
CREATE OR REPLACE FUNCTION public.tg_ride_waypoints_client_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_ctx record;
  v_count int;
  v_changed text[];
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT * INTO v_ctx FROM public._ride_context_for_caller(
      CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END);
  END IF;
  IF auth.uid() IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esta parada no es de uno de tus viajes.',
      DETAIL = 'waypoint_not_your_ride';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_ctx.caller_role <> 'customer' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Solo el pasajero puede agregar paradas.',
        DETAIL = 'waypoint_not_your_ride';
    END IF;
    IF v_ctx.ride_status NOT IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ya no puedes cambiar las paradas de este viaje.',
        DETAIL = 'waypoint_locked';
    END IF;
    SELECT count(*) INTO v_count FROM public.ride_waypoints WHERE ride_id = NEW.ride_id;
    IF v_count >= 3 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Un viaje puede tener como máximo 3 paradas.',
        DETAIL = 'waypoint_limit';
    END IF;
    NEW.arrived_at := NULL;
    NEW.departed_at := NULL;
    NEW.created_at := now();
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF v_ctx.caller_role <> 'customer'
       OR v_ctx.ride_status NOT IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup')
       OR OLD.arrived_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ya no puedes quitar esta parada: el viaje ya empezó.',
        DETAIL = 'waypoint_locked';
    END IF;
    RETURN OLD;
  END IF;

  -- UPDATE: which columns changed.
  SELECT coalesce(array_agg(n.key), '{}') INTO v_changed
    FROM jsonb_each(to_jsonb(NEW)) n
   WHERE n.value IS DISTINCT FROM (to_jsonb(OLD) -> n.key);

  IF v_ctx.caller_role = 'driver'
     AND NOT EXISTS (SELECT 1 FROM unnest(v_changed) c WHERE c NOT IN ('arrived_at', 'departed_at'))
     AND NOT (NEW.arrived_at IS DISTINCT FROM OLD.arrived_at AND (OLD.arrived_at IS NOT NULL OR NEW.arrived_at IS NULL))
     AND NOT (NEW.departed_at IS DISTINCT FROM OLD.departed_at AND (OLD.departed_at IS NOT NULL OR NEW.departed_at IS NULL)) THEN
    -- The driver stamps arrival and departure once each, with the server's time.
    IF NEW.arrived_at IS DISTINCT FROM OLD.arrived_at THEN
      NEW.arrived_at := now();
    END IF;
    IF NEW.departed_at IS DISTINCT FROM OLD.departed_at THEN
      NEW.departed_at := now();
    END IF;
    RETURN NEW;
  END IF;

  IF cardinality(v_changed) = 0 THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'P0001',
    MESSAGE = 'Una parada ya agregada no se puede cambiar.',
    DETAIL = 'waypoint_column';
END;
$$;
REVOKE ALL ON FUNCTION public.tg_ride_waypoints_client_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ride_waypoints_client_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_client_guard();

-- Stand-in for the fare recalc on a stop (see the header): production runs
-- recalc_ride_estimate_with_waypoints from this SECURITY DEFINER trigger.
CREATE FUNCTION public.tg_recalc_fare_on_waypoint_change() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_catalog' AS $$
BEGIN
  UPDATE public.rides SET estimated_fare_cup = estimated_fare_cup + 500 WHERE id = NEW.ride_id;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();

-- Seed: two customers, an admin and a driver.
INSERT INTO public.users (id, role) VALUES
  ('a0000000-0000-4000-8000-0000000000a1', 'customer'),
  ('b0000000-0000-4000-8000-0000000000b2', 'customer'),
  ('d0000000-0000-4000-8000-0000000000d4', 'driver');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('d1000000-0000-4000-8000-0000000000d4', 'd0000000-0000-4000-8000-0000000000d4');

RESET ROLE;

-- The copied bodies are the ones production runs.
DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('on_ride_insert_dispatch', '93a4c0c44b85f4ed41ff6ba9785e9fd4', 403),
      ('tg_dispatch_on_delivery_details', '88a12f75dfa77176dfdadb48376819a3', 591),
      ('tg_delivery_details_client_guard', '8f47c33d637d1522c9cb34c43a150a88', 2519),
      ('generate_delivery_otp', 'e4b1722be41bfe7d25591743cd16f653', 142),
      ('tg_ride_waypoints_client_guard', '8acf68773b3636e42e4ae92cf2eb9f14', 2965),
      ('_ride_context_for_caller', '826331ee1be732c71ef99af7a5c1208e', 390)) v(fn, md5, len)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                    AND p.proname = r.fn AND md5(p.prosrc) = r.md5 AND length(p.prosrc) = r.len) THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END
$md5$;
