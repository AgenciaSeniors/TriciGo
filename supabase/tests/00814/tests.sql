-- Checks of the rehearsal of 00814. Each check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration T1 to T5 and T12 fail (and C1, C2 and C5 of
-- concurrency.sh); the others hold with and without it.
-- now() is the time of the transaction, so "the server's time" is an exact comparison here.
SET client_min_messages = warning;

DO $t$
DECLARE
  c_rider constant uuid := 'a0000000-0000-4000-8000-0000000000a1';
  c_admin constant uuid := 'a0000000-0000-4000-8000-0000000000ad';
  c_past  constant timestamptz := now() - interval '3 years';
  c_row   constant jsonb := jsonb_build_object('customer_id', c_rider, 'service_type', 'triciclo_basico',
    'pickup_location', 'POINT(-82.3599 23.1352)', 'pickup_address', 'Capitolio',
    'dropoff_location', 'POINT(-82.3964 23.1375)', 'dropoff_address', 'Hotel Nacional',
    'estimated_fare_cup', 2000, 'pickup_notes', 'portón azul');
  v_ride  public.rides;
  v_id    uuid;
  v_at    timestamptz;
BEGIN
  -- As the app: a rider's session.
  PERFORM set_config('request.jwt.claim.sub', c_rider::text, true);
  PERFORM set_config('role', 'authenticated', true);

  INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, created_at)
  VALUES (c_rider, 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', c_past)
  RETURNING created_at INTO v_at;
  IF v_at IS DISTINCT FROM now() THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 direct insert with a past date: the server''s time', v_at::text);
  END IF;

  INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, created_at)
  VALUES (c_rider, 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', now() + interval '10 years')
  RETURNING created_at INTO v_at;
  IF v_at IS DISTINCT FROM now() THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 direct insert with a future date: the server''s time', v_at::text);
  END IF;

  SELECT * INTO v_ride FROM public.create_ride_with_stops(c_row || jsonb_build_object('created_at', c_past),
    '[{"sort_order":0,"location":"POINT(-82.37 23.136)","address":"Parada"}]');
  IF v_ride.created_at IS DISTINCT FROM now() THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 create_ride_with_stops: the server''s time', v_ride.created_at::text);
  END IF;

  SELECT * INTO v_ride FROM public.create_ride_with_delivery(
    c_row || jsonb_build_object('created_at', c_past, 'ride_mode', 'cargo'),
    '{"package_description":"Caja","recipient_name":"Ana","recipient_phone":"+5350000099"}');
  IF v_ride.created_at IS DISTINCT FROM now() THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 create_ride_with_delivery: the server''s time', v_ride.created_at::text);
  END IF;

  -- A scheduled ride is a client insert too: its pickup time stays, its creation is now.
  INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, scheduled_at, created_at)
  VALUES (c_rider, 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', now() + interval '2 days', c_past)
  RETURNING * INTO v_ride;
  IF v_ride.created_at IS DISTINCT FROM now() OR v_ride.scheduled_at IS DISTINCT FROM now() + interval '2 days' OR NOT v_ride.is_scheduled THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 a scheduled ride: created now, scheduled when the rider said',
      concat_ws(' ', v_ride.created_at, v_ride.scheduled_at, v_ride.is_scheduled));
  END IF;

  -- An admin keeps the date it sends, as before.
  PERFORM set_config('request.jwt.claim.sub', c_admin::text, true);
  INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, created_at)
  VALUES (c_admin, 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', c_past)
  RETURNING created_at INTO v_at;
  IF v_at IS DISTINCT FROM c_past THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 an admin keeps the date it sends', v_at::text);
  END IF;

  -- What the apps send today, without the column: saved as sent, created now.
  PERFORM set_config('request.jwt.claim.sub', c_rider::text, true);
  SELECT * INTO v_ride FROM public.create_ride_with_stops(c_row, '[{"sort_order":0,"location":"POINT(-82.37 23.136)","address":"Parada"}]');
  IF v_ride.created_at IS DISTINCT FROM now() OR NOT to_jsonb(v_ride) @> (c_row - 'estimated_fare_cup')
     OR v_ride.estimated_fare_cup <> 2100 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T7 the app''s own booking is saved as sent, with its stop charged', to_jsonb(v_ride)::text);
  END IF;

  -- The server's own rides. A SECURITY DEFINER function called in a rider's session runs as its owner.
  v_id := public.server_creates_ride(c_rider, c_past);
  SELECT created_at INTO v_at FROM public.rides WHERE id = v_id;
  IF v_at IS DISTINCT FROM c_past THEN
    INSERT INTO rehearsal._t_fail VALUES ('T8 a server function keeps the time it writes', v_at::text);
  END IF;
  PERFORM set_config('role', 'none', true);

  -- Cron: no user, the owner of the tables. The recurring rides leave the column out.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('role', 'postgres', true);
  v_id := public.server_creates_ride(c_rider);
  SELECT * INTO v_ride FROM public.rides WHERE id = v_id;
  IF v_ride.created_at IS DISTINCT FROM now() OR NOT v_ride.is_scheduled THEN
    INSERT INTO rehearsal._t_fail VALUES ('T9 a recurring ride from cron is created now', concat_ws(' ', v_ride.created_at, v_ride.is_scheduled));
  END IF;
  PERFORM set_config('role', 'none', true);

  PERFORM set_config('role', 'service_role', true);
  INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, created_at)
  VALUES (c_rider, 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', c_past)
  RETURNING created_at INTO v_at;
  IF v_at IS DISTINCT FROM c_past THEN
    INSERT INTO rehearsal._t_fail VALUES ('T10 the service role keeps the time it writes', v_at::text);
  END IF;
  PERFORM set_config('role', 'none', true);
END
$t$;

-- A rider still books only for themselves (r_insert, unchanged).
DO $t$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000a1', true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address)
    VALUES ('a0000000-0000-4000-8000-0000000000ad', 'triciclo_basico', 'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional');
    INSERT INTO rehearsal._t_fail VALUES ('T11 a ride for someone else is refused', 'it was saved');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('role', 'none', true);
END
$t$;

-- The trigger: there, on, first of its kind, and its function runs as the caller and is no RPC.
DO $t$
DECLARE
  v_fn    regprocedure := to_regprocedure('public.tg_rides_client_insert_time()');
  v_first name;
BEGIN
  SELECT t.tgname INTO v_first FROM pg_trigger t
   WHERE t.tgrelid = 'public.rides'::regclass AND NOT t.tgisinternal AND t.tgtype & 7 = 7 AND t.tgenabled = 'O'
   ORDER BY t.tgname COLLATE "C" LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_insert_time' OR v_fn IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T12 rides_client_insert_time fires first on insert', v_first::text);
  ELSIF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn)
     OR has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T13 its function is SECURITY INVOKER and no client may call it', NULL);
  END IF;
END
$t$;

-- ── The stops, one request at a time. concurrency.sh uses these helpers too ──
-- A ride of the rider, with a driver, a price of 2000 CUP and p_stops stops of 100 CUP each.
CREATE FUNCTION rehearsal.seed(p_stops int, p_status public.ride_status DEFAULT 'accepted') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.rides (customer_id, driver_id, service_type, status, pickup_location, pickup_address, dropoff_location, dropoff_address, estimated_fare_cup)
  VALUES ('a0000000-0000-4000-8000-0000000000a1', 'd1000000-0000-4000-8000-0000000000d4', 'triciclo_basico', 'accepted',
          'POINT(-82.3599 23.1352)', 'Capitolio', 'POINT(-82.3964 23.1375)', 'Hotel Nacional', 2000)
  RETURNING id INTO v_id;
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, subtotal, total) VALUES (v_id, 'estimate', 2000, 2000);
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
  SELECT v_id, n, 'POINT(-82.37 23.136)', 'Parada ' || n FROM generate_series(1, p_stops) n;
  UPDATE public.rides SET status = p_status WHERE id = v_id;
  RETURN v_id;
END;
$$;
-- For example '3 stops, ride 2300, snapshot 2300'.
CREATE FUNCTION rehearsal.state(p_ride uuid) RETURNS text LANGUAGE sql AS $$
  SELECT format('%s stops, ride %s, snapshot %s', (SELECT count(*) FROM public.ride_waypoints WHERE ride_id = r.id),
                r.estimated_fare_cup, (SELECT s.total FROM public.ride_pricing_snapshots s WHERE s.ride_id = r.id))
    FROM public.rides r WHERE r.id = p_ride;
$$;
-- Runs p_sql as a client (or as p_role). Answers 'ok <rows>', or the DETAIL of the refusal (its code if it has none).
CREATE FUNCTION rehearsal.act(p_user uuid, p_sql text, p_role text DEFAULT 'authenticated') RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows bigint; v_detail text; v_state text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  PERFORM set_config('role', p_role, true);
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    PERFORM set_config('role', 'none', true);
    RETURN 'ok ' || v_rows;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_state = RETURNED_SQLSTATE;
    PERFORM set_config('role', 'none', true);
    RETURN coalesce(nullif(v_detail, ''), v_state);
  END;
END;
$$;
CREATE FUNCTION rehearsal.add_sql(p_ride uuid, p_n int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
    SELECT %L, 9, ''POINT(-82.37 23.136)'', ''Otra'' FROM generate_series(1, %s)', p_ride, p_n);
$$;
CREATE FUNCTION rehearsal.same(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('%s, expected %s', coalesce(p_got, 'null'), p_want) WHERE p_got IS DISTINCT FROM p_want;
$$;

DO $t$
DECLARE
  c_rider  constant uuid := 'a0000000-0000-4000-8000-0000000000a1';
  c_other  constant uuid := 'b0000000-0000-4000-8000-0000000000b2';
  c_driver constant uuid := 'd0000000-0000-4000-8000-0000000000d4';
  c_admin  constant uuid := 'a0000000-0000-4000-8000-0000000000ad';
  v        uuid;
  v_status public.ride_status;
  v_stop   public.ride_waypoints;
BEGIN
  v := rehearsal.seed(2);
  PERFORM rehearsal.same('T14 the third stop', rehearsal.act(c_rider, rehearsal.add_sql(v)), 'ok 1');
  PERFORM rehearsal.same('T15 the fourth stop is refused', rehearsal.act(c_rider, rehearsal.add_sql(v)), 'waypoint_limit');
  PERFORM rehearsal.same('T16 three stops, all of them charged', rehearsal.state(v), '3 stops, ride 2300, snapshot 2300');
  v := rehearsal.seed(0);
  PERFORM rehearsal.same('T17 four stops in one request are refused', rehearsal.act(c_rider, rehearsal.add_sql(v, 4)), 'waypoint_limit');
  PERFORM rehearsal.same('T18 three stops in one request', rehearsal.act(c_rider, rehearsal.add_sql(v, 3)), 'ok 3');

  v := rehearsal.seed(1);
  PERFORM rehearsal.same('T19 someone else''s ride', rehearsal.act(c_other, rehearsal.add_sql(v)), 'waypoint_not_your_ride');
  PERFORM rehearsal.same('T20 no session', rehearsal.act(NULL, rehearsal.add_sql(v), 'anon'), 'waypoint_not_your_ride');
  PERFORM rehearsal.same('T21 a ride that does not exist', rehearsal.act(c_rider, rehearsal.add_sql(gen_random_uuid())), 'waypoint_not_your_ride');
  PERFORM rehearsal.same('T22 the driver adds no stops', rehearsal.act(c_driver, rehearsal.add_sql(v)), 'waypoint_not_your_ride');
  PERFORM rehearsal.same('T23 a stop does not change', rehearsal.act(c_rider, format('UPDATE public.ride_waypoints SET address = ''x'' WHERE ride_id = %L', v)), 'waypoint_column');
  PERFORM rehearsal.same('T24 the refused changes left nothing', rehearsal.state(v), '1 stops, ride 2100, snapshot 2100');

  FOR v_status IN SELECT unnest(enum_range(NULL::public.ride_status)) LOOP
    PERFORM rehearsal.same('T25 a stop on a ride ' || v_status, rehearsal.act(c_rider, rehearsal.add_sql(rehearsal.seed(1, v_status))),
      CASE WHEN v_status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress') THEN 'ok 1' ELSE 'waypoint_locked' END);
  END LOOP;

  PERFORM rehearsal.same('T26 the rider takes a stop out', rehearsal.act(c_rider, format('DELETE FROM public.ride_waypoints WHERE ride_id = %L', v)), 'ok 1');
  PERFORM rehearsal.same('T27 and no longer pays for it', rehearsal.state(v), '0 stops, ride 2000, snapshot 2000');

  v := rehearsal.seed(1, 'in_progress');
  PERFORM rehearsal.same('T28 the driver arrives at a stop', rehearsal.act(c_driver,
    format('UPDATE public.ride_waypoints SET arrived_at = ''2020-01-01'' WHERE ride_id = %L', v)), 'ok 1');
  SELECT * INTO v_stop FROM public.ride_waypoints WHERE ride_id = v;
  PERFORM rehearsal.same('T29 at the server''s time', v_stop.arrived_at::text, now()::text);
  PERFORM rehearsal.same('T30 only once', rehearsal.act(c_driver,
    format('UPDATE public.ride_waypoints SET arrived_at = now() + interval ''1 day'' WHERE ride_id = %L', v)), 'waypoint_column');
  PERFORM rehearsal.same('T31 a stop of a trip that began stays', rehearsal.act(c_rider, format('DELETE FROM public.ride_waypoints WHERE ride_id = %L', v)), 'waypoint_locked');

  -- The server and an admin are not limited, as before.
  v := rehearsal.seed(3);
  PERFORM rehearsal.same('T32 the service role', rehearsal.act(NULL, rehearsal.add_sql(v), 'service_role'), 'ok 1');
  PERFORM rehearsal.same('T33 a server function in a rider''s session', rehearsal.act(c_rider, format('SELECT public.server_adds_stop(%L)', v)), 'ok 1');
  PERFORM rehearsal.same('T34 SQL of the owner', rehearsal.act(NULL, rehearsal.add_sql(v), 'postgres'), 'ok 1');
  UPDATE public.rides SET customer_id = c_admin WHERE id = v;
  PERFORM rehearsal.same('T35 an admin', rehearsal.act(c_admin, rehearsal.add_sql(v)), 'ok 1');
END
$t$;
