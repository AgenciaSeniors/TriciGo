-- Checks of 00829. A failed check inserts a row into rehearsal._t_fail (run.sh).
-- bank_routes: 48 trips between the two banks of the bay and the road of whoever may not use the
-- tunnel, in metres (the ones of 00813).
CREATE FUNCTION rehearsal.ko(p_name text, p_detail text) RETURNS void LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;
CREATE FUNCTION rehearsal.flag(p_on boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.feature_flags VALUES ('vehicle_routes_enabled', p_on) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value $$;
CREATE FUNCTION rehearsal.quote(p_service text, p float8[], q float8[], p_stops jsonb, p_surge numeric DEFAULT 1) RETURNS int LANGUAGE sql AS
$$ SELECT public.preview_stops_surcharge(p_service, p[1], p[2], q[1], q[2], p_stops, p_surge) $$;
CREATE FUNCTION rehearsal.quote_before(p_service text, p float8[], q float8[], p_stops jsonb, p_surge numeric DEFAULT 1) RETURNS int LANGUAGE sql AS
$$ SELECT before.preview_stops_surcharge(p_service, p[1], p[2], q[1], q[2], p_stops, p_surge) $$;
-- A ride as createRide books it: the direct fare, then its stops. Returns its id.
CREATE FUNCTION rehearsal.book(p_service text, p float8[], q float8[], p_stops jsonb, p_fare int DEFAULT 2000, p_surge numeric DEFAULT 1) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.rides (id, status, service_type, pickup_location, dropoff_location, surge_multiplier, estimated_distance_m, estimated_duration_s, estimated_fare_cup, customer_id)
  VALUES (v, 'in_progress', p_service, ST_SetSRID(ST_MakePoint(p[2], p[1]), 4326), ST_SetSRID(ST_MakePoint(q[2], q[1]), 4326), p_surge, 3000, 600, p_fare, '22222222-2222-4222-8222-222222222222');
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location)
  SELECT v, s.n - 1, ST_SetSRID(ST_MakePoint((s.value ->> 'lng')::float8, (s.value ->> 'lat')::float8), 4326)
  FROM jsonb_array_elements(p_stops) WITH ORDINALITY s(value, n) ORDER BY s.n;
  RETURN v;
END $$;
CREATE FUNCTION rehearsal.fare(p_id uuid) RETURNS int LANGUAGE sql AS $$ SELECT estimated_fare_cup FROM public.rides WHERE id = p_id $$;

-- 240 trips with 1 to 3 stops over the whole city, both shores and the bay itself, every service.
SELECT setseed(0.89);
CREATE TABLE rehearsal.trips AS
SELECT t AS trip, (ARRAY['moto_standard', 'moto_deportiva', 'triciclo_basico', 'bicicleta_envio', 'auto_standard', 'auto_confort', 'mensajeria'])[1 + t % 7] AS service,
       ARRAY[23.09 + random() * 0.08, -82.42 + random() * 0.14] AS p, ARRAY[23.09 + random() * 0.08, -82.42 + random() * 0.14] AS q,
       (SELECT jsonb_agg(jsonb_build_object('lat', 23.09 + random() * 0.08, 'lng', -82.42 + random() * 0.14)) FROM generate_series(1, 1 + t % 3)) AS stops,
       (ARRAY[1, 1.7, 2.2])[1 + t % 3]::numeric AS surge
FROM generate_series(1, 240) t;

DO $t$
DECLARE
  n int; m int; bad text; r record; a int; b int; c int; v uuid; w uuid; j jsonb;
  catedral float8[] := ARRAY[23.14118, -82.35193]; near float8[] := ARRAY[23.1408, -82.3549]; -- 300 m apart
  morro jsonb := '[{"lat": 23.15072, "lng": -82.35621}]';
BEGIN
  -- ── With the switch off, or without its row, everything is as before ──
  SELECT count(*) INTO n FROM rehearsal.trips t WHERE rehearsal.quote(service, p, q, stops, surge) <> rehearsal.quote_before(service, p, q, stops, surge);
  PERFORM rehearsal.flag(false);
  SELECT n + count(*) INTO n FROM rehearsal.trips t WHERE rehearsal.quote(service, p, q, stops, surge) <> rehearsal.quote_before(service, p, q, stops, surge);
  IF n > 0 THEN PERFORM rehearsal.ko('O1 off, the quote is the one before', n || ' differ'); END IF;
  SELECT count(*) INTO n FROM rehearsal.trips t, LATERAL rehearsal.book(service, p, q, stops, 2000, surge) id,
    LATERAL public._waypoint_pricing(id) x, LATERAL before._waypoint_pricing(id) y WHERE x IS DISTINCT FROM y;
  IF n > 0 THEN PERFORM rehearsal.ko('O2 off, the charge is the one before', n || ' differ'); END IF;

  -- ── On ──
  PERFORM rehearsal.flag(true);
  SELECT count(*) FILTER (WHERE new <> old AND service IN ('auto_standard', 'auto_confort', 'mensajeria')), count(*) FILTER (WHERE new <> old),
         count(*) FILTER (WHERE new < 0) INTO n, m, c
  FROM (SELECT service, rehearsal.quote(service, p, q, stops, surge) new, rehearsal.quote_before(service, p, q, stops, surge) old FROM rehearsal.trips) x;
  IF n > 0 THEN PERFORM rehearsal.ko('B1 a car pays what it paid', n || ' differ'); END IF;
  IF m < 20 OR c > 0 THEN PERFORM rehearsal.ko('B2 the others pay the way round', m || ' changed, ' || c || ' negative'); END IF;
  -- On one side of the bay nobody pays more: these trips stay west of it.
  SELECT count(*) INTO n FROM rehearsal.trips, LATERAL (SELECT ARRAY[p[1], p[2] - 0.08] p2, ARRAY[q[1], q[2] - 0.08] q2,
      (SELECT jsonb_agg(jsonb_build_object('lat', (s ->> 'lat')::float8, 'lng', (s ->> 'lng')::float8 - 0.08)) FROM jsonb_array_elements(stops) s) s2) z
    WHERE rehearsal.quote(service, p2, q2, s2, surge) <> rehearsal.quote_before(service, p2, q2, s2, surge);
  IF n > 0 THEN PERFORM rehearsal.ko('B3 on one side of the bay nothing changes', n || ' differ'); END IF;

  -- There and back between the banks: the road they drive, and never more than it.
  SELECT count(*), min(name || ' ' || round(x.k, 2)) INTO n, bad FROM (
    SELECT g.name, rehearsal.quote('triciclo_basico', ARRAY[g.lat1, g.lng1], ARRAY[g.lat1, g.lng1], jsonb_build_array(jsonb_build_object('lat', g.lat2, 'lng', g.lng2)))
             / (501 * (g.m + h.m) / 1000.0)::numeric AS k
    FROM rehearsal.bank_routes g JOIN rehearsal.bank_routes h ON h.lat1 = g.lat2 AND h.lng1 = g.lng2 AND h.lat2 = g.lat1 AND h.lng2 = g.lng1) x
  WHERE x.k NOT BETWEEN 0.84 AND 1.0;
  IF n > 0 THEN PERFORM rehearsal.ko('B4 there and back is the road, never more', n || ' of 48, ' || bad); END IF;

  -- The case that kept the switch off: El Morro as a stop, and back to 300 m from the start.
  a := rehearsal.fare(rehearsal.book('triciclo_basico', catedral, near, morro, 1684));
  IF a NOT BETWEEN 19000 AND 22200 THEN PERFORM rehearsal.ko('B5 a stop at El Morro is not a quarter of the trip', a::text); END IF;
  -- A stop on the way round adds little; at the head of the bay, nothing.
  a := rehearsal.quote('moto_standard', catedral, ARRAY[23.15072, -82.35621], '[{"lat": 23.1185, "lng": -82.3425}]');
  b := rehearsal.quote('moto_standard', catedral, ARRAY[23.15072, -82.35621], '[{"lat": 23.1225, "lng": -82.2975}]');
  IF a > 5 OR b > 403 * 3 THEN PERFORM rehearsal.ko('B6 a stop on the way round adds little', a || ' and ' || b); END IF;
  -- A pin in the sea beside the line does not add 60 km a leg.
  a := rehearsal.quote('moto_standard', ARRAY[23.39, -82.358], ARRAY[23.39, -82.358], '[{"lat": 23.39, "lng": -82.356}]');
  IF a > 403 * 1.3 * 31 THEN PERFORM rehearsal.ko('B7 a pin in the sea has a limit', a::text); END IF;

  -- ── What is quoted is what is charged ──
  SELECT count(*) INTO n FROM rehearsal.trips WHERE rehearsal.fare(rehearsal.book(service, p, q, stops, 2000, surge)) <> 2000 + rehearsal.quote(service, p, q, stops, surge);
  IF n > 0 THEN PERFORM rehearsal.ko('C1 the quote is the charge', n || ' differ'); END IF;
  -- A stop added during the ride: its preview is its charge, and the distance grows with it.
  v := rehearsal.book('triciclo_basico', catedral, near, '[]', 1684);
  UPDATE public.ride_pricing_snapshots SET created_at = now() - interval '10 minutes' WHERE ride_id = v;
  PERFORM set_config('x.uid', '22222222-2222-4222-8222-222222222222', true);
  j := public.estimate_waypoint_surcharge_preview(v, 23.15072, -82.35621);
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES (v, 0, 'POINT(-82.35621 23.15072)');
  SELECT estimated_distance_m INTO a FROM public.rides WHERE id = v;
  IF (j ->> 'new_total_cup')::int IS DISTINCT FROM rehearsal.fare(v) OR rehearsal.fare(v) < 19000 OR a NOT BETWEEN 35000 AND 41000 THEN
    PERFORM rehearsal.ko('C2 a stop added during the ride', j::text || ', charged ' || rehearsal.fare(v) || ', ' || a || ' m');
  END IF;

  -- ── The switch never changes the price of a ride already requested ──
  UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = 'b0000000-0000-4000-8000-000000000001';
  a := rehearsal.fare('b0000000-0000-4000-8000-000000000001');
  IF a <> 2950 THEN PERFORM rehearsal.ko('D1 a ride from before the migration keeps its price', a::text); END IF;
  PERFORM rehearsal.flag(false);
  w := rehearsal.book('triciclo_basico', catedral, near, morro, 1684);
  b := rehearsal.fare(w);
  a := rehearsal.fare(v);
  UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = v;
  IF rehearsal.fare(v) <> a THEN PERFORM rehearsal.ko('D2 turned off in the middle, the price stays', a || ' > ' || rehearsal.fare(v)); END IF;
  PERFORM rehearsal.flag(true);
  UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = w;
  IF rehearsal.fare(w) <> b OR b > 4000 THEN PERFORM rehearsal.ko('D3 turned on in the middle, the price stays', b || ' > ' || rehearsal.fare(w)); END IF;
  -- And a stop added to it is shown and charged with the same rule.
  j := public.estimate_waypoint_surcharge_preview(w, 23.1476, -82.3501);
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES (w, 1, 'POINT(-82.3501 23.1476)');
  IF (j ->> 'new_total_cup')::int IS DISTINCT FROM rehearsal.fare(w) OR rehearsal.fare(w) > 5000 THEN
    PERFORM rehearsal.ko('D4 its next stop has the same rule', j::text || ', charged ' || rehearsal.fare(w));
  END IF;
  -- Taking the stops off gives back the price without them.
  DELETE FROM public.ride_waypoints WHERE ride_id = v;
  IF rehearsal.fare(v) <> 1684 THEN PERFORM rehearsal.ko('D5 without the stop, the price without it', rehearsal.fare(v)::text); END IF;
END
$t$;

-- ── The clients quote, also before signing in, and get the same number ──
SELECT set_config('rehearsal.n', rehearsal.quote('triciclo_basico', ARRAY[23.14118, -82.35193], ARRAY[23.1408, -82.3549], '[{"lat": 23.15072, "lng": -82.35621}]')::text, false);
CREATE TABLE rehearsal.seen (who text, n int);
GRANT INSERT ON rehearsal.seen TO PUBLIC;
SET ROLE anon;
INSERT INTO rehearsal.seen SELECT 'anon', public.preview_stops_surcharge('triciclo_basico', 23.14118, -82.35193, 23.1408, -82.3549, '[{"lat": 23.15072, "lng": -82.35621}]', 1);
SET ROLE authenticated;
INSERT INTO rehearsal.seen SELECT 'authenticated', public.preview_stops_surcharge('triciclo_basico', 23.14118, -82.35193, 23.1408, -82.3549, '[{"lat": 23.15072, "lng": -82.35621}]', 1);
RESET ROLE;
INSERT INTO rehearsal._t_fail SELECT 'E1 a client gets the server''s number', who || ' ' || n FROM rehearsal.seen
WHERE n <> current_setting('rehearsal.n')::int OR n < 17000;
