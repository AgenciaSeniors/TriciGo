-- 00797 (TG-397): the longest ride counts its stops, also on the server. Behind a switch, off.
--
-- A ride may not be longer than 50 km in a straight line (RIDE_CONFIG.MAX_DISTANCE_M). The apps
-- measured only pickup to destination, so far stops could make a ride of more than 200 km, and
-- tg_rides_validate_actuals refuses that distance: the driver could not finish the trip. Eduardo
-- decided on 2026-12-23 that the 50 km count the stops. The rider app 2.0.0 and the web check it
-- before booking and before adding a stop, and do not need this migration. This is the same rule
-- for a stop that arrives some other way: an older app, or a direct request.
--
-- WHAT IT DOES
--   trg_ride_waypoints_max_length (BEFORE INSERT, after the client guard of 00655) measures
--   pickup -> stops -> destination for a stop added with a user's session.
--   * Switch off (platform_config.ride_stops_max_length_enforced, false here): the stop is saved, and a
--     ride over the maximum leaves a row in rpc_attempt_log (rpc_name 'ride_stops_max_length',
--     outcome 'over_limit', with the length). A failure to measure never blocks the stop.
--   * Switch on: the stop is refused with DETAIL 'waypoint_too_far'. create_ride_with_stops (00773)
--     and create_ride_with_delivery (00733) insert the stops in the same transaction, so the whole
--     booking is undone. The refusal leaves no row in the log: its transaction is undone too.
--   Admins, the service role and rides that already have their stops are not affected.
--
-- WHEN TO APPLY IT: any time. WHEN TO TURN IT ON: when this query gives 0.
--   The rider app 1.8.1 inserts the ride and then its stops, and ignores an error of the second
--   request: with the switch on, it would book a ride with a far stop without that stop and without
--   a word. Publishing the 2.0.0 does not change that for a phone that did not update.
--
--     SELECT count(*) FROM public.app_opens
--      WHERE app = 'client' AND last_opened_at > now() - interval '30 days'
--        AND (app_version IS NULL OR app_version !~ '^[0-9]+(\.[0-9]+)*$'
--             OR string_to_array(app_version, '.')::int[] < ARRAY[2, 0, 0]);
--
--   On 2026-12-23 it gives 947. app_opens knows the builds from 1.8.0 on: an older one does not
--   report itself, so look also at who booked without any report (the web, or one of those builds):
--
--     SELECT count(DISTINCT r.customer_id) FROM public.rides r JOIN public.users u ON u.id = r.customer_id
--      WHERE r.created_at > now() - interval '30 days' AND NOT coalesce(u.is_test, false)
--        AND NOT EXISTS (SELECT 1 FROM public.app_opens o WHERE o.user_id = r.customer_id
--                         AND o.app = 'client' AND o.last_opened_at > now() - interval '30 days');
--
-- LOCK ORDER: the ride's row first (FOR NO KEY UPDATE), before reading its stops. Two stops sent at
--   the same time are measured one after the other. accept_ride_v2, cancel_ride, raise_ride_fare,
--   update_ride_status_v2 and complete_ride_and_pay also lock the ride before its offers, its fare or
--   a wallet. A booking locks a ride of its own that nobody else can see yet.
--
-- ST_DistanceSphere is the sphere the apps measure with (0.2 m apart at 114 km), and the limit has
-- 100 m of slack, so a stop the app accepted is never refused here.

SET lock_timeout = '2s';

INSERT INTO public.platform_config (key, value) VALUES ('ride_stops_max_length_enforced', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The panel saves platform_config as text, so both the JSON boolean and the string count.
CREATE OR REPLACE FUNCTION public._ride_stops_max_length_enforced()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT coalesce(lower((SELECT pc.value #>> '{}' FROM public.platform_config pc
                          WHERE pc.key = 'ride_stops_max_length_enforced')) = 'true', false)
$function$;

-- The straight line of a ride through its stops and one more, in metres. It locks the ride until
-- the end of the transaction. VOLATILE: after waiting for the lock, the next statement has to see
-- the stop the other transaction saved.
CREATE OR REPLACE FUNCTION public._ride_length_with_stop_m(p_ride_id uuid, p_location geography, p_sort_order integer)
 RETURNS double precision
 LANGUAGE plpgsql
 VOLATILE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_length_m double precision;
BEGIN
  PERFORM 1 FROM public.rides WHERE id = p_ride_id FOR NO KEY UPDATE;

  SELECT sum(legs.leg_m) INTO v_length_m FROM (
    SELECT ST_DistanceSphere(p.geom, lead(p.geom) OVER (ORDER BY p.ord)) AS leg_m
      FROM (
        SELECT r.pickup_location::geometry AS geom, -9999999999 AS ord FROM public.rides r WHERE r.id = p_ride_id
        UNION ALL
        SELECT w.location::geometry, w.sort_order FROM public.ride_waypoints w WHERE w.ride_id = p_ride_id
        UNION ALL
        SELECT p_location::geometry, p_sort_order
        UNION ALL
        SELECT r.dropoff_location::geometry, 9999999999 FROM public.rides r WHERE r.id = p_ride_id
      ) p
  ) legs;
  RETURN v_length_m;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_waypoints_max_length()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- RIDE_CONFIG.MAX_DISTANCE_M in the apps, plus 100 m of slack.
  c_limit_m constant integer := 50100;
  v_length_m double precision;
BEGIN
  IF auth.uid() IS NULL OR is_admin() THEN RETURN NEW; END IF;

  IF public._ride_stops_max_length_enforced() THEN
    v_length_m := public._ride_length_with_stop_m(NEW.ride_id, NEW.location, NEW.sort_order);
    IF v_length_m > c_limit_m THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.',
        DETAIL = 'waypoint_too_far';
    END IF;
    RETURN NEW;
  END IF;

  BEGIN
    v_length_m := public._ride_length_with_stop_m(NEW.ride_id, NEW.location, NEW.sort_order);
    IF v_length_m > c_limit_m THEN
      PERFORM public.log_rpc_attempt('ride_stops_max_length', auth.uid(), NEW.ride_id, 'over_limit',
        jsonb_build_object('length_m', round(v_length_m), 'limit_m', c_limit_m, 'sort_order', NEW.sort_order));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'tg_ride_waypoints_max_length: could not measure ride %: % %', NEW.ride_id, SQLSTATE, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public._ride_stops_max_length_enforced() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ride_length_with_stop_m(uuid, geography, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_ride_waypoints_max_length() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_stops_max_length_enforced() TO service_role;
GRANT EXECUTE ON FUNCTION public._ride_length_with_stop_m(uuid, geography, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.tg_ride_waypoints_max_length() TO service_role;

CREATE OR REPLACE TRIGGER trg_ride_waypoints_max_length BEFORE INSERT ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_max_length();

RESET lock_timeout;

-- Check the result.
DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._ride_stops_max_length_enforced()',
      'public._ride_length_with_stop_m(uuid, geography, integer)', 'public.tg_ride_waypoints_max_length()']::regprocedure[] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00797: clients may not execute %', v_fn;
    END IF;
  END LOOP;
  -- As the rider it could not lock the ride, write the log or see every stop.
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.tg_ride_waypoints_max_length()'::regprocedure) THEN
    RAISE EXCEPTION '00797: tg_ride_waypoints_max_length must be SECURITY DEFINER';
  END IF;
  -- Triggers fire by name: who may add a stop (00655) is decided before measuring it.
  IF (SELECT array_agg(tgname::text ORDER BY tgname COLLATE "C") FROM pg_trigger
       WHERE tgrelid = 'public.ride_waypoints'::regclass AND tgenabled = 'O'
         AND tgname IN ('trg_ride_waypoints_client_guard', 'trg_ride_waypoints_max_length'))
     IS DISTINCT FROM ARRAY['trg_ride_waypoints_client_guard', 'trg_ride_waypoints_max_length'] THEN
    RAISE EXCEPTION '00797: ride_waypoints needs its client guard and trg_ride_waypoints_max_length, both on';
  END IF;
END
$check$;
