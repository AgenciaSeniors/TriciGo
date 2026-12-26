-- Checks of the rehearsal of 00852. Each one that does not hold is a row of rehearsal._t_fail.
-- Without the migration the checks of A and B fail: the stop is saved, most times without its
-- surcharge. Those of C hold with and without it: they are what must not change.
-- The clients act as themselves (role authenticated, RLS on). The ride goes from El Capitolio to the
-- Hotel Nacional for 2000 CUP, paid in cash; the stop at Cojímar adds more than 4000.
SET client_min_messages = error;

CREATE FUNCTION rehearsal.chk(p_name text, p_got anyelement, p_want anyelement) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', p_got, p_want) WHERE p_got IS DISTINCT FROM p_want;
$$;
CREATE FUNCTION rehearsal.ride() RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  DELETE FROM public.delivery_details; DELETE FROM public.rides; DELETE FROM public.driver_profiles;
  INSERT INTO public.driver_profiles VALUES ('d1000000-0000-4000-8000-0000000000d4', 'd0000000-0000-4000-8000-0000000000d4');
  INSERT INTO public.rides (customer_id, driver_id, status, service_type, pickup_location, dropoff_location,
                            estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc)
  VALUES ('a0000000-0000-4000-8000-0000000000a1', 'd1000000-0000-4000-8000-0000000000d4', 'accepted', 'auto_standard',
          'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 5000, 900, 2000, 2000)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
-- Runs a statement as a client; 'saved', or the code, DETAIL and MESSAGE it was refused with.
CREATE FUNCTION rehearsal.as_client(p_sql text, p_user text DEFAULT 'a0000000-0000-4000-8000-0000000000a1') RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text; v_out text := 'saved';
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user, true), set_config('role', 'authenticated', true);
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    v_out := SQLSTATE || '|' || v_detail || '|' || SQLERRM;
  END;
  PERFORM set_config('role', 'none', true), set_config('request.jwt.claim.sub', '', true);
  RETURN v_out;
END $$;
CREATE FUNCTION rehearsal.stop_sql(p_ride uuid, p_order int, p_point text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES (%L, %s, %L, ''Parada'')', p_ride, p_order, p_point);
$$;
CREATE FUNCTION rehearsal.add_stop(p_ride uuid, p_order int, p_point text DEFAULT 'POINT(-82.296 23.1597)') RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.as_client(rehearsal.stop_sql(p_ride, p_order, p_point));
$$;
-- 'stops|fare|contract'
CREATE FUNCTION rehearsal.state(p_ride uuid) RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.ride_waypoints w WHERE w.ride_id = r.id) || '|' || r.estimated_fare_cup
         || '|' || (SELECT s.total FROM public.ride_pricing_snapshots s WHERE s.ride_id = r.id)
    FROM public.rides r WHERE r.id = p_ride;
$$;

DO $t$
DECLARE
  c_order constant text := 'P0001|waypoint_order|Las paradas de este viaje cambiaron. Inténtalo de nuevo.';
  c_place constant text := 'P0001|waypoint_place|La parada tiene que estar en Cuba.';
  c_near  constant text := 'POINT(-82.3577 23.1397)';
  v_ride uuid; v_order int; v_point text; v_got text; v_total int; v_id uuid;
BEGIN
  -- ── A. The position ──
  FOREACH v_order IN ARRAY ARRAY[2147483647, 20000, 9998, 100, -1, -2147483648] LOOP
    v_ride := rehearsal.ride();
    PERFORM rehearsal.chk('A1 sort_order ' || v_order, rehearsal.add_stop(v_ride, v_order), c_order);
    PERFORM rehearsal.chk('A1 nothing is saved: ' || v_order, rehearsal.state(v_ride), '0|2000|2000');
  END LOOP;
  v_ride := rehearsal.ride();
  PERFORM rehearsal.add_stop(v_ride, 2, c_near);
  v_got := rehearsal.state(v_ride);
  PERFORM rehearsal.chk('A2 the number of another stop', rehearsal.add_stop(v_ride, 2), c_order);
  PERFORM rehearsal.chk('A3 before another stop', rehearsal.add_stop(v_ride, 1), c_order);
  PERFORM rehearsal.chk('A3 the first one stays as it was', rehearsal.state(v_ride), v_got);
  v_ride := rehearsal.ride();
  PERFORM rehearsal.chk('A4 two in one request, the second one before', rehearsal.as_client(
    rehearsal.stop_sql(v_ride, 2, c_near) || format(', (%L, 1, %L, ''Otra'')', v_ride, c_near)), c_order);
  PERFORM rehearsal.chk('A4 neither is saved', rehearsal.state(v_ride), '0|2000|2000');

  -- ── B. The place ──
  FOREACH v_point IN ARRAY ARRAY['POINT(NaN NaN)', 'POINT(-82.296 NaN)', 'POINT(NaN 23.1597)', 'POINT EMPTY',
                                 ST_AsHEXEWKB(ST_SetSRID(ST_MakePoint('Infinity', 23.1597), 4326)),
                                 'POINT(0 0)', 'POINT(23.1597 -82.296)', 'POINT(-80.19 25.76)', 'POINT(-82.3 19.2)', 'POINT(-85.3 22)', 'POINT(-73.7 20)'] LOOP
    v_ride := rehearsal.ride();
    PERFORM rehearsal.chk('B1 ' || v_point, rehearsal.add_stop(v_ride, 1, v_point), c_place);
    PERFORM rehearsal.chk('B1 nothing is saved: ' || v_point, rehearsal.state(v_ride), '0|2000|2000');
  END LOOP;
  -- A booking with one is undone.
  DELETE FROM public.rides;
  PERFORM rehearsal.chk('B2 a booking', split_part(rehearsal.as_client(format('SELECT public.create_ride_with_stops(%L, %L)',
    '{"customer_id":"a0000000-0000-4000-8000-0000000000a1","service_type":"auto_standard","pickup_location":"POINT(-82.3599 23.1352)","dropoff_location":"POINT(-82.3964 23.1375)","estimated_distance_m":5000,"estimated_duration_s":900,"estimated_fare_cup":2000,"estimated_fare_trc":2000}',
    '[{"sort_order":1,"location":"POINT(-82.3577 23.1397)","address":"Parque Central"},{"sort_order":2,"location":"POINT(NaN NaN)","address":"Cojímar"}]')), '|', 2), 'waypoint_place');
  PERFORM rehearsal.chk('B2 no ride is left', (SELECT count(*)::int FROM public.rides), 0);

  -- ── C. What does not change ──
  v_ride := rehearsal.ride();
  SELECT 2000 + surcharge_cup INTO v_total FROM public._waypoint_pricing(v_ride, 23.1597, -82.296);
  PERFORM rehearsal.chk('C1 the stop of the app is saved', rehearsal.add_stop(v_ride, 1), 'saved');
  PERFORM rehearsal.chk('C1 with its surcharge', rehearsal.state(v_ride), format('1|%s|%1$s', v_total));
  PERFORM rehearsal.chk('C1 more than 4000', v_total > 6000, true);
  PERFORM rehearsal.chk('C2 the second', rehearsal.add_stop(v_ride, 2, c_near), 'saved');
  PERFORM rehearsal.chk('C2 the third', rehearsal.add_stop(v_ride, 3, c_near), 'saved');
  PERFORM rehearsal.chk('C2 a fourth: the limit says it', split_part(rehearsal.add_stop(v_ride, 4, c_near), '|', 2), 'waypoint_limit');
  -- The rider takes the first one out and adds another: the last one plus one, also over 3.
  PERFORM rehearsal.chk('C3 the first one is taken out', rehearsal.as_client(format('DELETE FROM public.ride_waypoints WHERE ride_id = %L AND sort_order = 1', v_ride)), 'saved');
  PERFORM rehearsal.chk('C3 and another one added', rehearsal.add_stop(v_ride, 4), 'saved');
  PERFORM rehearsal.chk('C3 there are three', split_part(rehearsal.state(v_ride), '|', 1), '3');
  -- The two ends of the numbers, and the app's box (cubaLatSchema and cubaLngSchema of schemas.ts).
  v_ride := rehearsal.ride();
  PERFORM rehearsal.chk('C4 0', rehearsal.add_stop(v_ride, 0, 'POINT(-85 19.5)'), 'saved');
  PERFORM rehearsal.chk('C4 99', rehearsal.add_stop(v_ride, 99, 'POINT(-74 23.5)'), 'saved');
  v_ride := rehearsal.ride();
  PERFORM rehearsal.chk('C5 three in one request, in order', rehearsal.as_client(rehearsal.stop_sql(v_ride, 1, c_near)
    || format(', (%L, 2, %L, ''Otra''), (%1$L, 3, %2$L, ''Otra'')', v_ride, c_near)), 'saved');
  -- The driver's arrival and departure do not go through the new rule, whatever the stop has.
  v_ride := rehearsal.ride();
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES (v_ride, 500, 'POINT(-80.19 25.76)') RETURNING id INTO v_id;
  PERFORM rehearsal.chk('C6 a SQL session is not a client', split_part(rehearsal.state(v_ride), '|', 1), '1');
  PERFORM rehearsal.chk('C6 the driver marks the arrival', rehearsal.as_client(
    format('UPDATE public.ride_waypoints SET arrived_at = now() WHERE id = %L', v_id), 'd0000000-0000-4000-8000-0000000000d4'), 'saved');
  PERFORM rehearsal.chk('C6 it is saved', (SELECT arrived_at IS NOT NULL FROM public.ride_waypoints WHERE id = v_id), true);
END
$t$;
