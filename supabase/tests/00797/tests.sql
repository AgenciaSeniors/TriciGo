-- Checks of 00797: a rider's stop may not take the ride over 50 km, measured from the pickup to the
-- destination through every stop, and only with the switch on. The races are in run.sh, after this
-- file. A check that does not hold inserts a row into rehearsal._t_fail.
-- Every point is on one meridian, so a leg is the difference of its two distances from the pickup.
-- The destination is 2 km north of it.

INSERT INTO public.users VALUES
  ('a0000000-0000-4000-8000-000000000001', 'customer'),
  ('a0000000-0000-4000-8000-000000000002', 'customer'),
  ('d0000000-0000-4000-8000-000000000001', 'driver'),
  ('f0000000-0000-4000-8000-000000000001', 'admin');
INSERT INTO public.driver_profiles VALUES ('d1000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001');

-- A point `north_m` metres north of the pickup, on the sphere of ST_DistanceSphere.
CREATE FUNCTION rehearsal.pt(north_m double precision) RETURNS geography LANGUAGE sql IMMUTABLE AS
$$ SELECT ST_SetSRID(ST_MakePoint(-82, 23 + north_m / 111195.0797), 4326)::geography $$;

-- A new ride of the rider, in progress unless said otherwise. The rider has it as a live ride.
CREATE FUNCTION rehearsal.ride(p_status public.ride_status DEFAULT 'in_progress') RETURNS uuid LANGUAGE sql AS
$$ INSERT INTO public.rides (customer_id, driver_id, status, pickup_location, dropoff_location)
   VALUES ('a0000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', p_status,
           rehearsal.pt(0), rehearsal.pt(2000))
   RETURNING id $$;

-- Add stops as someone, in one statement. 'ok', or the DETAIL of the refusal.
CREATE FUNCTION rehearsal.add_stops(p_user uuid, p_role text, p_ride uuid, p_first int, VARIADIC p_north_m double precision[])
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  PERFORM set_config('role', p_role, true);
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
    SELECT p_ride, p_first + n::int - 1, rehearsal.pt(m), 'Parada'
      FROM unnest(p_north_m) WITH ORDINALITY AS t(m, n) ORDER BY n;
  PERFORM set_config('role', 'none', true);
  RETURN 'ok';
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_detail;
END $$;
GRANT USAGE ON SCHEMA rehearsal TO PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

CREATE FUNCTION rehearsal.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, format('expected %s, got %s', p_want, coalesce(p_got, 'NULL'))
    WHERE p_got IS DISTINCT FROM p_want $$;

-- The switch, as a super admin leaves it.
CREATE FUNCTION rehearsal.enforce(p_value jsonb) RETURNS void LANGUAGE sql AS
$$ INSERT INTO public.platform_config VALUES ('ride_stops_max_length_enforced', p_value)
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value $$;
CREATE FUNCTION rehearsal.logged(p_ride uuid) RETURNS text LANGUAGE sql AS
$$ SELECT coalesce(string_agg(outcome || ' ' || (metadata->>'length_m'), ', ' ORDER BY id), 'nothing')
     FROM public.rpc_attempt_log WHERE rpc_name = 'ride_stops_max_length' AND target_id = p_ride $$;

SELECT rehearsal.expect('S1 the switch starts off',
  (SELECT value::text FROM public.platform_config WHERE key = 'ride_stops_max_length_enforced'), 'false');

-- Switch off: every stop is saved, and a ride over the maximum leaves a row in the log.
DO $off$
DECLARE
  c_rider constant uuid := 'a0000000-0000-4000-8000-000000000001';
  r uuid;
  v_value jsonb;
BEGIN
  r := rehearsal.ride();
  PERFORM rehearsal.expect('F1 off: a far stop is added', rehearsal.add_stops(c_rider, 'authenticated', r, 1, 30000), 'ok');
  PERFORM rehearsal.expect('F2 off: and it is saved', (SELECT count(*)::text FROM public.ride_waypoints WHERE ride_id = r), '1');
  PERFORM rehearsal.expect('F3 off: its length is logged', rehearsal.logged(r), 'over_limit 58000');
  PERFORM rehearsal.expect('F4 off: with who added it and the limit',
    (SELECT caller_uid::text || ' ' || (metadata->>'limit_m') || ' ' || (metadata->>'sort_order') FROM public.rpc_attempt_log WHERE target_id = r),
    c_rider || ' 50100 1');
  r := rehearsal.ride();
  PERFORM rehearsal.expect('F5 off: a near stop is added', rehearsal.add_stops(c_rider, 'authenticated', r, 1, 10000), 'ok');
  PERFORM rehearsal.expect('F6 off: and leaves nothing in the log', rehearsal.logged(r), 'nothing');
  -- What the panel or a hand could leave there. Only true turns it on.
  FOREACH v_value IN ARRAY ARRAY['"false"', '""', '"yes"', '1', 'null', '{}']::jsonb[] LOOP
    PERFORM rehearsal.enforce(v_value);
    r := rehearsal.ride();
    PERFORM rehearsal.expect('F7 ' || v_value::text || ' is off', rehearsal.add_stops(c_rider, 'authenticated', r, 1, 30000), 'ok');
  END LOOP;
  DELETE FROM public.platform_config WHERE key = 'ride_stops_max_length_enforced';
  r := rehearsal.ride();
  PERFORM rehearsal.expect('F8 no row is off', rehearsal.add_stops(c_rider, 'authenticated', r, 1, 30000), 'ok');
  -- The panel saves text.
  PERFORM rehearsal.enforce('"true"');
  r := rehearsal.ride();
  PERFORM rehearsal.expect('F9 "true" as text is on', rehearsal.add_stops(c_rider, 'authenticated', r, 1, 30000), 'waypoint_too_far');
END
$off$;

-- Off: a failure to measure never blocks a stop. The broken function goes away with the block.
SELECT rehearsal.enforce('false');
SET client_min_messages = error;
DO $broken$
DECLARE r uuid; v_got text;
BEGIN
  r := rehearsal.ride();
  BEGIN
    CREATE OR REPLACE FUNCTION public._ride_length_with_stop_m(p_ride_id uuid, p_location geography, p_sort_order integer)
      RETURNS double precision LANGUAGE plpgsql AS 'BEGIN RETURN 1 / (p_sort_order - p_sort_order); END';
    v_got := rehearsal.add_stops('a0000000-0000-4000-8000-000000000001', 'authenticated', r, 1, 1000);
    RAISE EXCEPTION 'undo';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  PERFORM rehearsal.expect('F10 off: a ride that cannot be measured still takes its stop', v_got, 'ok');
END
$broken$;
SET client_min_messages = notice;

-- Switch on, from here to the end of the file.
SELECT rehearsal.enforce('true');

DO $t$
DECLARE
  c_rider  constant uuid := 'a0000000-0000-4000-8000-000000000001';
  c_other  constant uuid := 'a0000000-0000-4000-8000-000000000002';
  c_driver constant uuid := 'd0000000-0000-4000-8000-000000000001';
  c_admin  constant uuid := 'f0000000-0000-4000-8000-000000000001';
  r uuid;
BEGIN
  -- One stop.
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T1 a stop 10 km away is added',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 10000), 'ok');
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T2 a stop 30 km away (58 km in all) is refused',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 30000), 'waypoint_too_far');
  PERFORM rehearsal.expect('T3 the refused stop is not saved',
    (SELECT count(*)::text FROM public.ride_waypoints WHERE ride_id = r), '0');

  -- Several stops: the whole path counts, in the order of the stops.
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T4 a first stop of a 38 km path is added',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 20000), 'ok');
  PERFORM rehearsal.expect('T5 a second stop that makes it 62 km is refused',
    rehearsal.add_stops(c_rider, 'authenticated', r, 2, -10000), 'waypoint_too_far');
  PERFORM rehearsal.expect('T6 a second stop on the way back is added',
    rehearsal.add_stops(c_rider, 'authenticated', r, 2, 10000), 'ok');
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T7 going back and forth counts both ways (62 km)',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 16000, 0, 16000), 'waypoint_too_far');
  PERFORM rehearsal.expect('T8 stops sent together are refused together',
    (SELECT count(*)::text FROM public.ride_waypoints WHERE ride_id = r), '0');
  PERFORM rehearsal.expect('T9 three stops in line are added',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 5000, 10000, 16000), 'ok');

  -- The limit, with the slack that keeps a stop the app accepted from being refused.
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T10 50,050 m is accepted',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 26025), 'ok');
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T11 50,200 m is refused',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 26100), 'waypoint_too_far');

  -- Who the rule is for.
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T12 an admin can add a far stop',
    rehearsal.add_stops(c_admin, 'authenticated', r, 1, 30000), 'ok');
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T13 the service role can add a far stop',
    rehearsal.add_stops(NULL, 'service_role', r, 1, 30000), 'ok');

  -- A ride that already has far stops goes on: the driver stamps the arrival.
  PERFORM set_config('request.jwt.claim.sub', c_driver::text, true);
  PERFORM set_config('role', 'authenticated', true);
  UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = r;
  PERFORM set_config('role', 'none', true);
  PERFORM rehearsal.expect('T14 a ride with far stops can still be worked',
    (SELECT (arrived_at IS NOT NULL)::text FROM public.ride_waypoints WHERE ride_id = r), 'true');

  -- The rules of 00655 hold.
  r := rehearsal.ride();
  PERFORM rehearsal.expect('T15 a fourth stop is still over the limit of stops',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 1000, 1200, 1400, 1600), 'waypoint_limit');
  PERFORM rehearsal.expect('T16 the driver still cannot add a stop',
    rehearsal.add_stops(c_driver, 'authenticated', r, 1, 1000), 'waypoint_not_your_ride');
  PERFORM rehearsal.expect('T17 another rider still cannot add a stop',
    rehearsal.add_stops(c_other, 'authenticated', r, 1, 1000), 'waypoint_not_your_ride');
  r := rehearsal.ride('completed');
  PERFORM rehearsal.expect('T18 a finished ride still takes no stops',
    rehearsal.add_stops(c_rider, 'authenticated', r, 1, 30000), 'waypoint_locked');
END
$t$;

-- Booking with stops (create_ride_with_stops): a far stop undoes the whole booking.
CREATE FUNCTION rehearsal.book(p_id uuid, p_stop_m double precision) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000001', true);
  PERFORM set_config('role', 'authenticated', true);
  PERFORM public.create_ride_with_stops(
    jsonb_build_object('id', p_id, 'customer_id', 'a0000000-0000-4000-8000-000000000001', 'status', 'searching',
      'ride_mode', 'passenger', 'pickup_location', ST_AsText(rehearsal.pt(0)), 'dropoff_location', ST_AsText(rehearsal.pt(2000))),
    jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'sort_order', 1, 'address', 'Parada',
      'location', ST_AsText(rehearsal.pt(p_stop_m)))));
  PERFORM set_config('role', 'none', true);
  RETURN 'ok';
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_detail;
END $$;

SELECT rehearsal.expect('T19 a booking with a far stop is refused',
  rehearsal.book('e0000000-0000-4000-8000-000000000001', 30000), 'waypoint_too_far');
SELECT rehearsal.expect('T20 the refused booking leaves no ride',
  (SELECT count(*)::text FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000001'), '0');
SELECT rehearsal.expect('T21 a booking with a near stop is made',
  rehearsal.book('e0000000-0000-4000-8000-000000000002', 5000), 'ok');
SELECT rehearsal.expect('T22 it keeps its stop',
  (SELECT count(*)::text FROM public.ride_waypoints WHERE ride_id = 'e0000000-0000-4000-8000-000000000002'), '1');

-- The rows of a refusal go with it: the log of the switch off is not the log of the refusals.
SELECT rehearsal.expect('T23 a refused booking leaves nothing in the log',
  rehearsal.logged('e0000000-0000-4000-8000-000000000001'), 'nothing');

-- The rides of the races in run.sh.
INSERT INTO public.rides (id, customer_id, driver_id, status, pickup_location, dropoff_location)
  SELECT ('b0000000-0000-4000-8000-00000000000' || n)::uuid, 'a0000000-0000-4000-8000-000000000001',
         'd1000000-0000-4000-8000-000000000001', 'in_progress', rehearsal.pt(0), rehearsal.pt(2000)
    FROM generate_series(1, 3) n;
INSERT INTO public.ride_pricing_snapshots (ride_id) SELECT id FROM public.rides WHERE id::text LIKE 'b0000000%';

-- Wait up to 10 s for the other session of a race to be stopped by a lock.
CREATE FUNCTION rehearsal.wait_for_second() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  FOR i IN 1..200 LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_second'
                AND datname = current_database() AND wait_event_type = 'Lock') THEN RETURN; END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  RAISE EXCEPTION USING ERRCODE = 'XX000', MESSAGE = 'the second session never waited for a lock';
END $$;
