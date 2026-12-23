-- 00797 (TG-397): the longest ride counts its stops, also on the server.
--
-- A ride may not be longer than 50 km in a straight line (RIDE_CONFIG.MAX_DISTANCE_M). The apps
-- measured only pickup to destination, so far stops could make a ride of more than 200 km, and
-- tg_rides_validate_actuals refuses that distance: the driver could not finish the trip. Eduardo
-- decided on 2026-12-23 that the 50 km count the stops. The apps check it before pricing and
-- before adding a stop. This is the same rule for a stop that arrives some other way: an older
-- app, or a direct request.
--
-- tg_ride_waypoints_client_guard refuses a rider's stop when pickup -> stops -> destination passes
-- the maximum, with DETAIL 'waypoint_too_far'. create_ride_with_stops (00773) and
-- create_ride_with_delivery (00733) insert the stops through this guard, so the whole booking is
-- undone. Staff, the service role and rides that already have their stops are not affected.
--
-- ST_DistanceSphere is the sphere the apps measure with (0.2 m apart at 114 km), and the limit has
-- 100 m of slack, so a stop the app accepted is never refused here.
--
-- Apply it once the rider app 2.0.0 is out. The 1.8.1 inserts the ride and then its stops, and
-- ignores an error of the second request: it would book a ride with a far stop without its stops.
--
-- Patched in place from the live body (md5 8acf6877..., 00655's), so nothing else in it can change.

DO $patch$
DECLARE
  c_fn   constant regprocedure := 'public.tg_ride_waypoints_client_guard()'::regprocedure;
  c_old  constant text := '8acf68773b3636e42e4ae92cf2eb9f14';
  c_new  constant text := '8dc2ae6fc4d6362cbb99d89eb5681164';
  c_decl constant text := E'  v_changed text[];\n';
  c_stop constant text := E'    NEW.arrived_at := NULL;\n    NEW.departed_at := NULL;\n';
  v_src  text;
  v_md5  text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = c_new THEN
    RETURN; -- already applied
  END IF;
  IF v_md5 <> c_old THEN
    RAISE EXCEPTION '00797: tg_ride_waypoints_client_guard has a body this migration does not know (md5 %)', v_md5;
  END IF;

  v_src := pg_get_functiondef(c_fn);
  v_src := replace(v_src, c_decl, c_decl || E'  v_length_m double precision;\n');
  v_src := replace(v_src, c_stop, $add$    -- 00797: the 50 km maximum of a ride counts its stops (RIDE_CONFIG.MAX_DISTANCE_M in the apps).
    -- The sphere the apps use, with 100 m of slack: a stop they accepted is never refused here.
    SELECT sum(legs.leg_m) INTO v_length_m FROM (
      SELECT ST_DistanceSphere(p.geom, lead(p.geom) OVER (ORDER BY p.ord)) AS leg_m
        FROM (
          SELECT r.pickup_location::geometry AS geom, -9999999999 AS ord FROM public.rides r WHERE r.id = NEW.ride_id
          UNION ALL
          SELECT w.location::geometry, w.sort_order FROM public.ride_waypoints w WHERE w.ride_id = NEW.ride_id
          UNION ALL
          SELECT NEW.location::geometry, NEW.sort_order
          UNION ALL
          SELECT r.dropoff_location::geometry, 9999999999 FROM public.rides r WHERE r.id = NEW.ride_id
        ) p
    ) legs;
    IF v_length_m > 50100 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.',
        DETAIL = 'waypoint_too_far';
    END IF;
$add$ || c_stop);
  EXECUTE v_src;
END
$patch$;

-- Check the result.
DO $check$
DECLARE
  v_fn pg_proc%ROWTYPE;
BEGIN
  SELECT * INTO v_fn FROM pg_proc WHERE oid = 'public.tg_ride_waypoints_client_guard()'::regprocedure;
  IF md5(v_fn.prosrc) <> '8dc2ae6fc4d6362cbb99d89eb5681164' THEN
    RAISE EXCEPTION '00797: the installed guard is not the expected one (md5 %, length %)', md5(v_fn.prosrc), length(v_fn.prosrc);
  END IF;
  -- It tells a client write by current_user: as SECURITY DEFINER it would let every write through.
  IF v_fn.prosecdef THEN
    RAISE EXCEPTION '00797: tg_ride_waypoints_client_guard must stay SECURITY INVOKER';
  END IF;
  IF has_function_privilege('anon', v_fn.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00797: clients may not execute tg_ride_waypoints_client_guard';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgrelid = 'public.ride_waypoints'::regclass AND tgfoid = v_fn.oid
                    AND tgname = 'trg_ride_waypoints_client_guard' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00797: trg_ride_waypoints_client_guard is missing or off';
  END IF;
END
$check$;
