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

-- 3,000 paths of five points: the city, the harbour, and one bank and the other.
CREATE TABLE rehearsal.webs AS
SELECT g, (SELECT array_agg(ST_SetSRID(ST_MakePoint(CASE g % 3 WHEN 0 THEN -82.42 + random() * 0.14 WHEN 1 THEN -82.36 + random() * 0.03 ELSE -82.37 + random() * 0.08 END,
                                                   CASE g % 3 WHEN 0 THEN 23.09 + random() * 0.08 WHEN 1 THEN 23.115 + random() * 0.035 ELSE 23.115 + random() * 0.045 END), 4326) ORDER BY s) FROM generate_series(1, 5) s) AS p
FROM generate_series(1, 3000) g;
-- The points of legs.psv (on every stretch and vertex of the two lines, and 0.000001 degrees beside
-- them), and the path between each two of them and 30 points of the city.
CREATE TABLE rehearsal.contacts AS
SELECT row_number() OVER () AS id, g FROM (
  SELECT DISTINCT ST_SetSRID(ST_MakePoint(lng1, lat1), 4326) AS g FROM rehearsal.legs
  UNION SELECT ST_SetSRID(ST_MakePoint(lng2, lat2), 4326) FROM rehearsal.legs
  UNION SELECT p[1] FROM rehearsal.webs WHERE g <= 30) x;
-- The fare with no stop, with one, two and three, and then with two, one and none again.
CREATE FUNCTION rehearsal.there_and_back(p_service text, p float8[], q float8[], p_stops jsonb) RETURNS int[] LANGUAGE plpgsql AS $$
DECLARE v uuid := rehearsal.book(p_service, p, q, '[]'); f int[] := ARRAY[rehearsal.fare(v)];
BEGIN
  FOR i IN 0 .. 2 LOOP
    INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES (v, i, ST_SetSRID(ST_MakePoint((p_stops -> i ->> 'lng')::float8, (p_stops -> i ->> 'lat')::float8), 4326));
    f := f || rehearsal.fare(v);
  END LOOP;
  FOR i IN REVERSE 2 .. 0 LOOP
    DELETE FROM public.ride_waypoints WHERE ride_id = v AND sort_order = i;
    f := f || rehearsal.fare(v);
  END LOOP;
  RETURN f;
END $$;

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
  -- ── One more stop never makes the trip cheaper ──
  -- Codex on #2128: Cathedral, El Morro, Regla and back was 27.1 km, and without Regla 35.3.
  a := rehearsal.quote('triciclo_basico', catedral, catedral, morro);
  b := rehearsal.quote('triciclo_basico', catedral, catedral, morro || '[{"lat": 23.1300, "lng": -82.3321}]');
  c := rehearsal.quote('triciclo_basico', catedral, catedral, '[{"lat": 23.1300, "lng": -82.3321}]' || morro);
  IF b < a OR c < a OR b <> c THEN PERFORM rehearsal.ko('B8 Regla after El Morro, or before, does not lower the price', a || ' > ' || b || ', ' || c); END IF;
  -- 3,000 trips with three stops, a third around the harbour, in every order and with each stop taken off.
  SELECT count(*), max(m.whole || ' m, without a stop ' || m.less) INTO n, bad FROM (
    SELECT public._vehicle_path_m('triciclo_basico', ST_MakeLine(ARRAY[g.p[1], g.p[o[1]], g.p[o[2]], g.p[o[3]], g.p[5]])) whole,
           GREATEST(public._vehicle_path_m('triciclo_basico', ST_MakeLine(ARRAY[g.p[1], g.p[o[2]], g.p[o[3]], g.p[5]])),
                    public._vehicle_path_m('triciclo_basico', ST_MakeLine(ARRAY[g.p[1], g.p[o[1]], g.p[o[3]], g.p[5]])),
                    public._vehicle_path_m('triciclo_basico', ST_MakeLine(ARRAY[g.p[1], g.p[o[1]], g.p[o[2]], g.p[5]]))) less
    FROM rehearsal.webs g, (VALUES (ARRAY[2,3,4]), (ARRAY[2,4,3]), (ARRAY[3,2,4]), (ARRAY[3,4,2]), (ARRAY[4,2,3]), (ARRAY[4,3,2])) v(o)) m
  WHERE m.whole < m.less - 1;
  IF n > 0 THEN PERFORM rehearsal.ko('B9 a stop never makes a path shorter, in any order', n || ' of 18000: ' || bad); END IF;
  -- A stop on a line, or a hair beside it, is a stop like any other (review of #2128).
  SELECT count(*), min(l.lat1 || ',' || l.lng1 || ' to ' || l.lat2 || ',' || l.lng2) INTO n, bad FROM rehearsal.legs l,
    LATERAL (SELECT ST_SetSRID(ST_MakePoint(lng1, lat1), 4326) f, ST_SetSRID(ST_MakePoint(lng2, lat2), 4326) t) g,
    LATERAL (SELECT array_agg(ST_GeomFromText(x[1], 4326)) a FROM regexp_matches((SELECT prosrc FROM pg_proc WHERE proname = '_vehicle_path_m'), '(LINESTRING[^'']*)', 'g') x) y
  WHERE public._leg_crosses(f, t, y.a[1]) <> l.cut OR public._leg_crosses(f, t, y.a[2]) <> l.shore
     OR public._leg_crosses(t, f, y.a[1]) <> l.cut OR public._leg_crosses(t, f, y.a[2]) <> l.shore;
  IF n > 0 OR (SELECT count(*) FROM rehearsal.legs) < 400 THEN PERFORM rehearsal.ko('B12 the side of a point on a line is the one of legs.psv', n || ': ' || bad); END IF;
  CREATE TEMP TABLE d ON COMMIT DROP AS
    SELECT a.id p, b.id q, public._vehicle_path_m('triciclo_basico', ST_MakeLine(a.g, b.g)) m FROM rehearsal.contacts a, rehearsal.contacts b;
  ANALYZE d;
  SELECT count(*), max(x.m - y.m - z.m) INTO n, bad FROM d x JOIN d y ON y.p = x.p JOIN d z ON z.p = y.q AND z.q = x.q WHERE y.m + z.m < x.m - 0.5;
  IF n > 0 THEN PERFORM rehearsal.ko('B13 a stop on a line never makes a path shorter', n || ' of ' || (SELECT count(*) FROM rehearsal.contacts) ^ 3 || ', up to ' || bad || ' m'); END IF;
  a := rehearsal.quote('triciclo_basico', catedral, near, morro);
  b := rehearsal.quote('triciclo_basico', catedral, near, morro || '[{"lat": 23.144, "lng": -82.352}]');
  IF b < a OR a < 17000 THEN PERFORM rehearsal.ko('B14 a stop where the two lines part keeps the way round', a || ' > ' || b); END IF;
  a := rehearsal.quote('triciclo_basico', ARRAY[23.14, -82.342], ARRAY[23.14, -82.336], '[{"lat": 23.14, "lng": -82.339}]');
  IF a <> 0 THEN PERFORM rehearsal.ko('B15 a stop along the shore costs nothing', a::text); END IF;
  -- And never shorter than the straight line, nor another the other way.
  SELECT count(*) INTO n FROM rehearsal.webs g, LATERAL (SELECT ST_MakeLine(g.p) l) x, LATERAL (SELECT public._vehicle_path_m('moto_standard', l) go, public._vehicle_path_m('moto_standard', ST_Reverse(l)) back) y
  WHERE y.go < ST_Length(x.l::geography) - 0.01 OR abs(y.go - y.back) > 0.01;
  IF n > 0 THEN PERFORM rehearsal.ko('B10 the same there and back', n::text); END IF;
  -- With a ride: each stop added raises or keeps the price, and taking them off one by one gives back each price.
  SELECT count(*), max(t.trip || ': ' || z.f::text) INTO n, bad FROM (SELECT * FROM rehearsal.trips WHERE jsonb_array_length(stops) = 3 AND service <> 'auto_standard' LIMIT 40) t,
    LATERAL rehearsal.there_and_back(t.service, t.p, t.q, t.stops) z(f) WHERE NOT (f[1] <= f[2] AND f[2] <= f[3] AND f[3] <= f[4] AND f[5] = f[3] AND f[6] = f[2] AND f[7] = f[1]);
  IF n > 0 THEN PERFORM rehearsal.ko('B11 adding a stop never lowers the fare, and taking it off gives back the one before', n || ', ' || bad); END IF;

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
