-- Scaffold of the rehearsal of 00797 (the 50 km maximum counts the stops, TG-397). Needs PostGIS.
-- rides and ride_waypoints with the columns, policies and grants the guard and the booking use, and
-- the live functions, copied from production on 2026-12-23 (md5 of each body next to it).
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
-- As in production: service_role is exempt from RLS.
ALTER ROLE service_role BYPASSRLS;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO postgres, anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer');
GRANT SELECT ON public.users TO anon, authenticated, service_role;
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
GRANT SELECT ON public.driver_profiles TO anon, authenticated, service_role;

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog' AS
$$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND role IN ('admin', 'super_admin')) $$;

CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id),
  status public.ride_status NOT NULL DEFAULT 'searching',
  ride_mode text NOT NULL DEFAULT 'passenger',
  pickup_location geography NOT NULL,
  dropoff_location geography NOT NULL,
  estimated_fare_cup integer NOT NULL DEFAULT 1000
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select_customer ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()) OR is_admin());
CREATE POLICY r_select_driver ON public.rides FOR SELECT USING (
  driver_id IN (SELECT driver_profiles.id FROM driver_profiles WHERE driver_profiles.user_id = (SELECT auth.uid())));
CREATE POLICY r_insert ON public.rides FOR INSERT WITH CHECK (customer_id = (SELECT auth.uid()));
GRANT SELECT, INSERT, UPDATE ON public.rides TO anon, authenticated, service_role;

CREATE TABLE public.ride_waypoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sort_order integer NOT NULL,
  location geography NOT NULL,
  address text NOT NULL,
  arrived_at timestamptz,
  departed_at timestamptz,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.ride_waypoints ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can manage waypoints" ON public.ride_waypoints USING (is_admin());
CREATE POLICY "Users can view their ride waypoints" ON public.ride_waypoints FOR SELECT USING (
  EXISTS (SELECT 1 FROM rides r WHERE r.id = ride_waypoints.ride_id AND (r.customer_id = auth.uid()
    OR r.driver_id IN (SELECT driver_profiles.id FROM driver_profiles WHERE driver_profiles.user_id = auth.uid()))));
CREATE POLICY ride_waypoints_customer_insert ON public.ride_waypoints FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM rides r WHERE r.id = ride_waypoints.ride_id AND r.customer_id = auth.uid()));
CREATE POLICY ride_waypoints_driver_update ON public.ride_waypoints FOR UPDATE USING (
  EXISTS (SELECT 1 FROM rides r JOIN driver_profiles dp ON dp.id = r.driver_id WHERE r.id = ride_waypoints.ride_id AND dp.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM rides r JOIN driver_profiles dp ON dp.id = r.driver_id WHERE r.id = ride_waypoints.ride_id AND dp.user_id = auth.uid()));
GRANT ALL ON public.ride_waypoints TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
 RETURNS TABLE(caller_role text, ride_status ride_status, other_user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN r.customer_id = auth.uid() THEN 'customer' ELSE 'driver' END,
         r.status,
         CASE WHEN r.customer_id = auth.uid() THEN dp.user_id ELSE r.customer_id END
  FROM public.rides r
  LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$function$;
REVOKE ALL ON FUNCTION public._ride_context_for_caller(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._ride_context_for_caller(uuid) TO authenticated, service_role;

-- Live body of 2026-12-23, md5 8acf68773b3636e42e4ae92cf2eb9f14, 2965 characters (00655's).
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
GRANT EXECUTE ON FUNCTION public.tg_ride_waypoints_client_guard() TO service_role;
CREATE TRIGGER trg_ride_waypoints_client_guard BEFORE INSERT OR DELETE OR UPDATE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_client_guard();

-- Live body of 2026-12-23, md5 9ae1671aac8e12a959fa201b4603fd43, 3869 characters (00773's).
CREATE OR REPLACE FUNCTION public.create_ride_with_stops(
  p_ride jsonb,
  p_waypoints jsonb
)
RETURNS public.rides
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $function$
DECLARE
  v_ride    public.rides;
  v_fresh   public.rides;
  v_stop    jsonb;
  v_unknown text;
  v_cols    text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Inicia sesión para pedir un viaje.',
      DETAIL = 'not_authenticated';
  END IF;

  IF jsonb_typeof(p_ride) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Faltan los datos del viaje.',
      DETAIL = 'ride_payload_invalid';
  END IF;

  -- The stops: an array of one or more objects. A ride without stops is a plain insert. Two
  -- steps, so jsonb_array_elements never sees something that is not an array.
  IF jsonb_typeof(p_waypoints) IS DISTINCT FROM 'array' OR jsonb_array_length(p_waypoints) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Faltan los datos de las paradas.',
      DETAIL = 'waypoints_payload_invalid';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_waypoints) AS e
              WHERE jsonb_typeof(e) IS DISTINCT FROM 'object') THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Faltan los datos de las paradas.',
      DETAIL = 'waypoints_payload_invalid';
  END IF;

  -- A delivery goes through create_ride_with_delivery (00733), with its package details:
  -- created here, it would wait forever for details that never come (00512).
  IF p_ride ->> 'ride_mode' = 'cargo' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Un envío se pide con sus datos del paquete.',
      DETAIL = 'cargo_ride_not_allowed';
  END IF;

  -- The ride. Every key has to be a column of rides: PostgREST refuses an unknown one too.
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
    FROM jsonb_object_keys(p_ride) AS k
   WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
                      WHERE a.attrelid = 'public.rides'::regclass
                        AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42703',
      MESSAGE = format('rides has no column %s', v_unknown),
      DETAIL = 'ride_column_unknown';
  END IF;

  SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
    FROM jsonb_object_keys(p_ride) AS k;
  EXECUTE format(
    'INSERT INTO public.rides (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.rides, $1) RETURNING *',
    v_cols)
    INTO v_ride USING p_ride;

  -- The stops, in the order sent. Their own guards (trg_ride_waypoints_client_guard: at most 3,
  -- the rider's ride) and the fare recalc run as for a plain insert, and a refused stop undoes
  -- the whole booking.
  FOR v_stop IN SELECT e FROM jsonb_array_elements(p_waypoints) WITH ORDINALITY AS t(e, n) ORDER BY n LOOP
    v_stop := (v_stop - 'ride_id') || jsonb_build_object('ride_id', v_ride.id);

    SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
      FROM jsonb_object_keys(v_stop) AS k
     WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
                        WHERE a.attrelid = 'public.ride_waypoints'::regclass
                          AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);
    IF v_unknown IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '42703',
        MESSAGE = format('ride_waypoints has no column %s', v_unknown),
        DETAIL = 'waypoint_column_unknown';
    END IF;

    SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
      FROM jsonb_object_keys(v_stop) AS k;
    EXECUTE format(
      'INSERT INTO public.ride_waypoints (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.ride_waypoints, $1)',
      v_cols)
      USING v_stop;
  END LOOP;

  -- Read the ride again: the stops changed its fare.
  SELECT * INTO v_fresh FROM public.rides WHERE id = v_ride.id;
  IF FOUND THEN
    RETURN v_fresh;
  END IF;
  RETURN v_ride;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_ride_with_stops(jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_ride_with_stops(jsonb, jsonb) TO authenticated;

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE public.rpc_attempt_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.rpc_attempt_log ENABLE ROW LEVEL SECURITY;

-- Live body of 2026-12-23.
CREATE OR REPLACE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) TO service_role;

-- A stand-in for the fare recalculation of a stop (trg_recalc_fare_on_waypoint_change): the same two
-- writes in the same order as recalc_ride_estimate_with_waypoints, the snapshot and then the ride.
CREATE TABLE public.ride_pricing_snapshots (ride_id uuid PRIMARY KEY REFERENCES public.rides(id), total integer NOT NULL DEFAULT 1000);
CREATE FUNCTION public.tg_recalc_fare_on_waypoint_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  UPDATE ride_pricing_snapshots SET total = total + 1 WHERE ride_id = coalesce(NEW.ride_id, OLD.ride_id);
  UPDATE rides SET estimated_fare_cup = estimated_fare_cup + 1 WHERE id = coalesce(NEW.ride_id, OLD.ride_id);
  RETURN NULL;
END $$;
CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR DELETE OR UPDATE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();
RESET ROLE;
