-- Checks of the rehearsal of 00795 (TG-353). Each check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration the booking, the stop added during the trip and the
-- duration copy fail; the fare checks hold in both, because the fare must not change.
--
-- A moto ride Capitolio -> Hotel Nacional. The app booked it through its stops at 5100 m and
-- 962 s (calculateTripDuration(5100, moto_standard)), and 2000 CUP without the stops' surcharge
-- (00633). The waypoint trigger adds the surcharge.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.chk(p_name text, p_got anyelement, p_want anyelement) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %s, want %s', p_got, p_want));
  END IF;
END $$;

-- What the live helper says about a ride's stops: the detour, the surcharge, the straight path.
CREATE FUNCTION rehearsal.extra(p_ride uuid) RETURNS int LANGUAGE sql AS
$$ SELECT extra_road_m FROM public._waypoint_pricing(p_ride) $$;
CREATE FUNCTION rehearsal.surcharge(p_ride uuid) RETURNS int LANGUAGE sql AS
$$ SELECT surcharge_cup FROM public._waypoint_pricing(p_ride) $$;
CREATE FUNCTION rehearsal.path(p_ride uuid) RETURNS int LANGUAGE sql AS
$$ SELECT path_road_m FROM public._waypoint_pricing(p_ride) $$;
CREATE FUNCTION rehearsal.snap(p_ride uuid) RETURNS jsonb LANGUAGE sql AS
$$ SELECT to_jsonb(s) FROM public.ride_pricing_snapshots s WHERE s.ride_id = p_ride AND s.snapshot_type = 'estimate' $$;
-- The app's straight line through a ride's stops (_haversine_m), floored; NULL without the migration.
CREATE FUNCTION rehearsal.hline(p_ride uuid) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v double precision;
BEGIN
  IF to_regprocedure('public._haversine_m(double precision, double precision, double precision, double precision)') IS NULL THEN RETURN NULL; END IF;
  EXECUTE $q$
    SELECT COALESCE(SUM(public._haversine_m(lat, lng, nlat, nlng)), 0) FROM (
      SELECT lat, lng, lead(lat) OVER (ORDER BY ord) nlat, lead(lng) OVER (ORDER BY ord) nlng FROM (
        SELECT ST_Y(pickup_location::geometry) lat, ST_X(pickup_location::geometry) lng, 0 ord FROM public.rides WHERE id = $1
        UNION ALL SELECT ST_Y(location::geometry), ST_X(location::geometry), sort_order + 1 FROM public.ride_waypoints WHERE ride_id = $1
        UNION ALL SELECT ST_Y(dropoff_location::geometry), ST_X(dropoff_location::geometry), 9999 FROM public.rides WHERE id = $1) a) b
    WHERE nlat IS NOT NULL $q$ INTO v USING p_ride;
  RETURN FLOOR(v)::int;
END $$;
-- The copy of calculateTripDuration, NULL without the migration.
CREATE FUNCTION rehearsal.trip_s(p_m int) RETURNS int LANGUAGE plpgsql AS $$
DECLARE v int;
BEGIN
  IF to_regprocedure('public._vehicle_trip_duration_s(double precision, text)') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT public._vehicle_trip_duration_s($1, $2)' INTO v USING p_m::double precision, 'moto_standard';
  RETURN v;
END $$;

-- A ride and its estimate snapshot, as createRide and _write_ride_estimate_snapshot leave them.
CREATE FUNCTION rehearsal.book(p_id uuid, p_status public.ride_status, p_m int, p_s int, p_fare int, p_snapshot boolean DEFAULT true)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rides (id, status, service_type, pickup_location, dropoff_location,
                            estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc)
  VALUES (p_id, p_status, 'moto_standard', 'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', p_m, p_s, p_fare, p_fare);
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, distance_m, duration_s, subtotal, total)
  SELECT p_id, 'estimate', p_m, p_s, p_fare, p_fare WHERE p_snapshot;
$$;

-- ── B1: booked with create_ride_with_stops (one transaction, one statement per stop) ──
BEGIN;
SELECT rehearsal.book('e0000000-0000-4000-8000-000000000001', 'searching', 5100, 962, 2000);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000001', 0, 'POINT(-82.3577 23.1397)', 'Parque Central');
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000001', 1, 'POINT(-82.3800 23.1450)', 'Parada 2');
COMMIT;

SELECT rehearsal.chk('B1a booking with stops keeps the app''s distance', estimated_distance_m, 5100),
       rehearsal.chk('B1b booking with stops keeps the app''s minutes', estimated_duration_s, 962),
       rehearsal.chk('B1c the fare is the booked one + the surcharge of the two stops', estimated_fare_cup,
                     2000 + rehearsal.surcharge(id)),
       rehearsal.chk('B1d the snapshot keeps the distance and the minutes',
                     (rehearsal.snap(id)->>'distance_m') || '|' || (rehearsal.snap(id)->>'duration_s'), '5100|962'),
       rehearsal.chk('B1e the snapshot keeps the distance without the stops',
                     (rehearsal.snap(id)->>'pre_waypoints_distance_m')::int, 5100 - rehearsal.extra(id)),
       rehearsal.chk('B1f the snapshot total is the ride''s fare', (rehearsal.snap(id)->>'total')::int, estimated_fare_cup)
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000001';

-- ── B2: an older app: the ride, then its stops in one statement of another transaction ──
SELECT rehearsal.book('e0000000-0000-4000-8000-000000000002', 'searching', 5100, 962, 2000);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  ('e0000000-0000-4000-8000-000000000002', 0, 'POINT(-82.3577 23.1397)', 'Parque Central'),
  ('e0000000-0000-4000-8000-000000000002', 1, 'POINT(-82.3800 23.1450)', 'Parada 2');

SELECT rehearsal.chk('B2a stops sent apart from the ride keep the app''s distance and minutes',
                     estimated_distance_m || '|' || estimated_duration_s, '5100|962'),
       rehearsal.chk('B2b the fare is the booked one + the surcharge', estimated_fare_cup, 2000 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000002';

-- ── A: the driver arrives at a stop and leaves it ──
UPDATE public.rides SET status = 'in_progress' WHERE id = 'e0000000-0000-4000-8000-000000000001';
UPDATE public.ride_waypoints SET arrived_at = now()
WHERE ride_id = 'e0000000-0000-4000-8000-000000000001' AND sort_order = 0;
UPDATE public.ride_waypoints SET departed_at = now()
WHERE ride_id = 'e0000000-0000-4000-8000-000000000001' AND sort_order = 0;

SELECT rehearsal.chk('A1 arriving at and leaving a stop keeps the distance and the minutes',
                     estimated_distance_m || '|' || estimated_duration_s, '5100|962'),
       rehearsal.chk('A2 and the fare', estimated_fare_cup, 2000 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000001';

-- ── M: a stop added during the trip to a ride booked without stops, then removed ──
SELECT rehearsal.book('e0000000-0000-4000-8000-000000000003', 'in_progress', 4000, 777, 1800);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000003', 0, 'POINT(-82.3577 23.1397)', 'Parque Central');

SELECT rehearsal.chk('M1 the distance is the booked road + the stop''s detour',
                     estimated_distance_m, 4000 + rehearsal.extra(id)),
       rehearsal.chk('M2 the minutes are the moto''s for that distance',
                     estimated_duration_s, rehearsal.trip_s(4000 + rehearsal.extra(id))),
       rehearsal.chk('M3 the fare is the booked one + the surcharge', estimated_fare_cup, 1800 + rehearsal.surcharge(id)),
       rehearsal.chk('M4 the snapshot keeps the road distance without the stop',
                     (rehearsal.snap(id)->>'pre_waypoints_distance_m')::int, 4000)
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000003';

DELETE FROM public.ride_waypoints WHERE ride_id = 'e0000000-0000-4000-8000-000000000003';

SELECT rehearsal.chk('M5 without the stop the distance is the booked one again', estimated_distance_m, 4000),
       rehearsal.chk('M6 and the minutes the moto''s for it', estimated_duration_s, rehearsal.trip_s(4000)),
       rehearsal.chk('M7 and the fare the booked one', estimated_fare_cup, 1800)
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000003';

-- ── O: a ride with a stop the old recalc already measured (in flight when the migration runs) ──
SELECT rehearsal.book('e0000000-0000-4000-8000-000000000004', 'in_progress', 4000, 777, 1800);
ALTER TABLE public.ride_waypoints DISABLE TRIGGER trg_recalc_fare_on_waypoint_change;
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000004', 0, 'POINT(-82.3577 23.1397)', 'Parque Central');
ALTER TABLE public.ride_waypoints ENABLE TRIGGER trg_recalc_fare_on_waypoint_change;
UPDATE public.rides SET estimated_distance_m = rehearsal.path(id), estimated_duration_s = 555,
                        estimated_fare_cup = 1800 + rehearsal.surcharge(id)
WHERE id = 'e0000000-0000-4000-8000-000000000004';
UPDATE public.ride_pricing_snapshots SET pre_waypoints_total = 1800, total = 1800 + rehearsal.surcharge(ride_id)
WHERE ride_id = 'e0000000-0000-4000-8000-000000000004';
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000004', 1, 'POINT(-82.3800 23.1450)', 'Parada 2');

SELECT rehearsal.chk('O1 an old ride keeps the old measure: 1.3 x the straight path', estimated_distance_m, rehearsal.path(id)),
       rehearsal.chk('O2 and the fare', estimated_fare_cup, 1800 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000004';

-- ── N: a ride without an estimate snapshot keeps the old numbers ──
SELECT rehearsal.book('e0000000-0000-4000-8000-000000000005', 'in_progress', 4000, 777, 1800, false);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000005', 0, 'POINT(-82.3577 23.1397)', 'Parque Central');

SELECT rehearsal.chk('N1 no snapshot: 1.3 x the straight path at 25 km/h, as before',
                     estimated_distance_m || '|' || estimated_duration_s,
                     rehearsal.path(id) || '|' || ROUND((rehearsal.path(id) / 1000.0) / 25.0 * 3600.0)::int),
       rehearsal.chk('N2 and the fare', estimated_fare_cup, 1800 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000005';

-- ── C: a finished ride does not move ──
SELECT rehearsal.book('e0000000-0000-4000-8000-000000000006', 'completed', 4000, 777, 1800);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000006', 0, 'POINT(-82.3577 23.1397)', 'Parque Central');
SELECT rehearsal.chk('C1 a completed ride keeps its numbers',
                     estimated_distance_m || '|' || estimated_duration_s || '|' || estimated_fare_cup, '4000|777|1800')
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000006';

-- ── D: the copy of calculateTripDuration gives the TypeScript's seconds (durations.psv) ──
SELECT rehearsal.chk('D1 _vehicle_trip_duration_s exists',
                     to_regprocedure('public._vehicle_trip_duration_s(double precision, text)') IS NOT NULL, true);
DO $d$
DECLARE r record; v int;
BEGIN
  IF to_regprocedure('public._vehicle_trip_duration_s(double precision, text)') IS NULL THEN RETURN; END IF;
  FOR r IN SELECT * FROM rehearsal.durations LOOP
    EXECUTE 'SELECT public._vehicle_trip_duration_s($1, $2)' INTO v USING r.distance_m, r.slug;
    IF v IS DISTINCT FROM r.seconds THEN
      INSERT INTO rehearsal._t_fail VALUES ('D2 ' || r.slug || ' ' || r.distance_m || ' m', format('got %s, want %s', v, r.seconds));
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM rehearsal.durations) < 100 THEN
    INSERT INTO rehearsal._t_fail VALUES ('D3 durations.psv was loaded', NULL);
  END IF;
END
$d$;
SELECT rehearsal.chk('D4 clients cannot execute it',
  CASE WHEN to_regprocedure('public._vehicle_trip_duration_s(double precision, text)') IS NULL THEN NULL
       ELSE has_function_privilege('anon', 'public._vehicle_trip_duration_s(double precision, text)', 'EXECUTE')
         OR has_function_privilege('authenticated', 'public._vehicle_trip_duration_s(double precision, text)', 'EXECUTE') END,
  false);

-- ── R: an out-and-back stop (pickup and dropoff ~300 m apart, the stop ~2 km away) ──
-- 1.3 x the straight detour is longer than the road the app measured: the base goes under the
-- direct line (schema and dispatch reviews, 2026-12-19).
BEGIN;
INSERT INTO public.rides (id, status, service_type, pickup_location, dropoff_location,
                          estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc)
VALUES ('e0000000-0000-4000-8000-000000000007', 'searching', 'moto_standard',
        'POINT(-82.3599 23.1352)', 'POINT(-82.3570 23.1352)', 4300, 810, 1200, 1200);
INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, distance_m, duration_s, subtotal, total)
VALUES ('e0000000-0000-4000-8000-000000000007', 'estimate', 4300, 810, 1200, 1200);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000007', 0, 'POINT(-82.3599 23.1532)', 'Lejos');
COMMIT;

SELECT rehearsal.chk('R0 the case is an out-and-back: 1.3 x the detour is over the booked road', rehearsal.extra(id) > 4300, true),
       rehearsal.chk('R1 an out-and-back booking keeps the app''s distance and minutes',
                     estimated_distance_m || '|' || estimated_duration_s, '4300|810'),
       rehearsal.chk('R2 and the fare', estimated_fare_cup, 1200 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000007';

UPDATE public.rides SET status = 'in_progress' WHERE id = 'e0000000-0000-4000-8000-000000000007';
UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000007';
SELECT rehearsal.chk('R3 arriving at the far stop keeps them',
                     estimated_distance_m || '|' || estimated_duration_s, '4300|810')
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000007';

DELETE FROM public.ride_waypoints WHERE ride_id = 'e0000000-0000-4000-8000-000000000007';
SELECT rehearsal.chk('R4 without the stop the distance is the straight line, not 0 km',
                     estimated_distance_m, rehearsal.hline(id)),
       rehearsal.chk('R5 the straight line is the ~300 m between pickup and dropoff',
                     estimated_distance_m BETWEEN 280 AND 320, true),
       rehearsal.chk('R6 and the fare the booked one', estimated_fare_cup, 1200)
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000007';

-- ── X: the cross-review's cases (Codex, round 1), on a meridian (longitude -82.38) ──
CREATE FUNCTION rehearsal.book_at(p_id uuid, p_status public.ride_status, p_pickup_lat double precision,
                                  p_dropoff_lat double precision, p_m int, p_s int, p_fare int)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rides (id, status, service_type, pickup_location, dropoff_location,
                            estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc)
  VALUES (p_id, p_status, 'moto_standard',
          ST_SetSRID(ST_MakePoint(-82.38, p_pickup_lat), 4326)::geography,
          ST_SetSRID(ST_MakePoint(-82.38, p_dropoff_lat), 4326)::geography, p_m, p_s, p_fare, p_fare);
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, distance_m, duration_s, subtotal, total)
  VALUES (p_id, 'estimate', p_m, p_s, p_fare, p_fare);
$$;
CREATE FUNCTION rehearsal.stop_at(p_id uuid, p_order int, p_lat double precision) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
  VALUES (p_id, p_order, ST_SetSRID(ST_MakePoint(-82.38, p_lat), 4326)::geography, 'Parada');
$$;

-- X1 (B1): the router's route is up to 100 m under the straight line (plausibleRoute): the
-- booking keeps it, and arriving and leaving do not lift it to the straight line.
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000011', 'searching', 23.100, 23.112, 1250, 236, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000011', 0, 23.106);
COMMIT;
SELECT rehearsal.chk('X1a the case: the booked route is under the straight line', 1250 < FLOOR(rehearsal.path(id) / 1.3), true),
       rehearsal.chk('X1b a booked route a little under the straight line stays', estimated_distance_m || '|' || estimated_duration_s, '1250|236')
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000011';
UPDATE public.rides SET status = 'in_progress' WHERE id = 'e0000000-0000-4000-8000-000000000011';
UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000011';
UPDATE public.ride_waypoints SET departed_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000011';
SELECT rehearsal.chk('X1c arriving and leaving keep it, on the ride and the snapshot',
                     estimated_distance_m || '|' || estimated_duration_s || '|' || (rehearsal.snap(id)->>'distance_m') || '|' || (rehearsal.snap(id)->>'duration_s'),
                     '1250|236|1250|236'),
       rehearsal.chk('X1d and the fare is the booked one + the surcharge', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000011';

-- X2 (B2, round 1; B2, extra round 2): a booked distance that left a far stop out (an older app
-- without a router) is more than 100 m under the straight line through the stop: it is lifted to
-- that line, plausibleRoute's own rule, so the trip summaries that cap the distance travelled at
-- 1.5 x the estimate do not cut a real 13.5 km ride. Apps from TG-353 on measure through the
-- stops without a router (ride.test.ts).
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000012', 'searching', 23.100, 23.110, 1446, 273, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000012', 0, 23.160);
COMMIT;
SELECT rehearsal.chk('X2a a booking under the line through the stop is lifted to it', abs(estimated_distance_m - rehearsal.hline(id)) <= 1, true),
       rehearsal.chk('X2b and the moto''s minutes for it', estimated_duration_s, rehearsal.trip_s(estimated_distance_m)),
       rehearsal.chk('X2c 13.5 km travelled fits under 1.5 x that estimate', estimated_distance_m * 1.5 >= 13500, true),
       rehearsal.chk('X2d and the fare is the booked one + the surcharge', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000012';

-- X3 (B3): an out-and-back stop removed before the trip, then a stop added during it: the new
-- detour adds to the distance shown, it is not swallowed by the floor.
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000013', 'searching', 23.100, 23.103, 4300, 810, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000013', 0, 23.120);
COMMIT;
DELETE FROM public.ride_waypoints WHERE ride_id = 'e0000000-0000-4000-8000-000000000013';
SELECT rehearsal.chk('X3a without the stop: the straight line', estimated_distance_m, rehearsal.hline(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000013';
CREATE TEMP TABLE x3 AS SELECT estimated_distance_m AS before_m FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000013';
UPDATE public.rides SET status = 'in_progress' WHERE id = 'e0000000-0000-4000-8000-000000000013';
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000013', 0, 23.105);
SELECT rehearsal.chk('X3b a stop added during the trip adds its detour', estimated_distance_m, (SELECT before_m FROM x3) + rehearsal.extra(id)),
       rehearsal.chk('X3c and the moto''s minutes for it', estimated_duration_s, rehearsal.trip_s(estimated_distance_m)),
       rehearsal.chk('X3d and the fare is the booked one + the surcharge', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000013';

-- X4 (R1): an older app sends the stops in a second request and a driver accepted in between:
-- they are still the booking's stops.
SELECT rehearsal.book('e0000000-0000-4000-8000-000000000014', 'searching', 5100, 962, 2000);
UPDATE public.rides SET status = 'accepted' WHERE id = 'e0000000-0000-4000-8000-000000000014';
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000014', 0, 'POINT(-82.3577 23.1397)', 'Parque Central');
SELECT rehearsal.chk('X4 stops that arrive after the driver accepted keep the booked distance and minutes',
                     estimated_distance_m || '|' || estimated_duration_s, '5100|962'),
       rehearsal.chk('X4b and the fare', estimated_fare_cup, 2000 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000014';

-- ── Y: round 2 of the cross-review (Codex): the app's own straight line, the older fallback ──
-- Y1 (B1): east-west, where PostGIS's ellipsoid and the app's sphere differ by meters. The route
-- (5018 m) is within plausibleRoute's 100 m of the app's line through the stop (5113.97 m).
BEGIN;
INSERT INTO public.rides (id, status, service_type, pickup_location, dropoff_location,
                          estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc)
VALUES ('e0000000-0000-4000-8000-000000000021', 'searching', 'moto_standard',
        'POINT(-82.400 23.100)', 'POINT(-82.370 23.100)', 5018, 946, 1500, 1500);
INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, distance_m, duration_s, subtotal, total)
VALUES ('e0000000-0000-4000-8000-000000000021', 'estimate', 5018, 946, 1500, 1500);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
VALUES ('e0000000-0000-4000-8000-000000000021', 0, 'POINT(-82.360 23.100)', 'Parada');
COMMIT;
UPDATE public.rides SET status = 'in_progress' WHERE id = 'e0000000-0000-4000-8000-000000000021';
UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000021';
UPDATE public.ride_waypoints SET departed_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000021';
SELECT rehearsal.chk('Y1 an east-west route the app accepted keeps its distance and minutes, through arrival and departure',
                     estimated_distance_m || '|' || estimated_duration_s || '|' || (rehearsal.snap(id)->>'distance_m') || '|' || (rehearsal.snap(id)->>'duration_s'),
                     '5018|946|5018|946'),
       rehearsal.chk('Y1b and the fare', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000021';

-- Y2 (B2, round 2): the older estimate without a router with a stop near the line is within
-- 100 m of the line through the stop: kept as booked, like any route plausibleRoute accepts.
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000022', 'searching', 23.100, 23.1691, 9989, 1705, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000022', 0, 23.1798);
COMMIT;
SELECT rehearsal.chk('Y2 an older booking near 10 km keeps what the rider saw',
                     (SELECT estimated_distance_m || '|' || estimated_duration_s FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000022'),
                     '9989|1705'),
       rehearsal.chk('Y2b the fare is the booked one + the surcharge',
                     (SELECT estimated_fare_cup FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000022'),
                     1500 + rehearsal.surcharge('e0000000-0000-4000-8000-000000000022'));

-- Y4: the copy of haversineDistance gives the TypeScript's meters (haversine.psv).
DO $h$
DECLARE r record; v double precision;
BEGIN
  IF to_regprocedure('public._haversine_m(double precision, double precision, double precision, double precision)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('Y4 _haversine_m exists', NULL); RETURN;
  END IF;
  FOR r IN SELECT * FROM rehearsal.haversine LOOP
    EXECUTE 'SELECT public._haversine_m($1, $2, $3, $4)' INTO v USING r.lat1, r.lng1, r.lat2, r.lng2;
    IF abs(v - r.meters) > 1e-6 THEN
      INSERT INTO rehearsal._t_fail VALUES ('Y4 haversine ' || r.lat1 || ',' || r.lng1 || ' -> ' || r.lat2 || ',' || r.lng2, format('got %s, want %s', v, r.meters));
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM rehearsal.haversine) < 12 THEN
    INSERT INTO rehearsal._t_fail VALUES ('Y4b haversine.psv was loaded', NULL);
  END IF;
  IF has_function_privilege('anon', 'public._haversine_m(double precision, double precision, double precision, double precision)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._haversine_m(double precision, double precision, double precision, double precision)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('Y4c clients cannot execute _haversine_m', NULL);
  END IF;
END
$h$;

-- ── Z: the extra round of the cross-review (Codex) ──
-- Z1 (B1): a router route that equals 1.3 x the direct line is a route: it stays.
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000031', 'searching', 23.030, 23.090, 8673, 1575, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000031', 0, 23.097);
COMMIT;
UPDATE public.rides SET status = 'in_progress' WHERE id = 'e0000000-0000-4000-8000-000000000031';
UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000031';
UPDATE public.ride_waypoints SET departed_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000031';
SELECT rehearsal.chk('Z1 a route equal to 1.3 x the direct line stays, through arrival and departure',
                     estimated_distance_m || '|' || estimated_duration_s || '|' || (rehearsal.snap(id)->>'distance_m') || '|' || (rehearsal.snap(id)->>'duration_s'),
                     '8673|1575|8673|1575'),
       rehearsal.chk('Z1b and the fare', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000031';

-- Z2 (B2): two stops, one statement each, in the booking's transaction. 8673 m is an older
-- estimate without a router (1.3 x the direct line); the line through both stops is 8895.6 m, more
-- than 100 m over it, so it ends on that line however the stops arrive; the fare has both
-- surcharges.
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000032', 'searching', 23.030, 23.090, 8673, 1575, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000032', 0, 23.094);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000032', 1, 23.084);
COMMIT;
SELECT rehearsal.chk('Z2 stops inserted one by one end on the line through both', abs(estimated_distance_m - rehearsal.hline(id)) <= 1, true),
       rehearsal.chk('Z2c and the moto''s minutes for it', estimated_duration_s, rehearsal.trip_s(estimated_distance_m)),
       rehearsal.chk('Z2b and the fare has the surcharge of both', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000032';

-- Z3 (B3): removing one of several stops never leaves less than the line through the stops left.
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000033', 'searching', 22.940, 22.943, 39000, 5000, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000033', 0, 22.991);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000033', 1, 23.105);
COMMIT;
DELETE FROM public.ride_waypoints WHERE ride_id = 'e0000000-0000-4000-8000-000000000033' AND sort_order = 1;
SELECT rehearsal.chk('Z3 without one stop: at least the line through the stops left (~11008 m)', estimated_distance_m, rehearsal.hline(id)),
       rehearsal.chk('Z3b which is over 10 km', estimated_distance_m BETWEEN 11000 AND 11016, true),
       rehearsal.chk('Z3c the moto''s minutes for it', estimated_duration_s, rehearsal.trip_s(estimated_distance_m)),
       rehearsal.chk('Z3d the fare is the booked one + the surcharge of the stop left', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000033';

-- ── W: extra round 3 of the cross-review (Codex) ──
-- W1 (B2): an older estimate without a router (1489 m) with two booking stops: inserted one by one
-- in the booking's transaction or in one statement, it ends on the same line through both.
BEGIN;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000041', 'searching', 23.100, 23.1103, 1489, 300, 1500);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  ('e0000000-0000-4000-8000-000000000041', 0, 'POINT(-82.380 23.150)', 'Parada');
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  ('e0000000-0000-4000-8000-000000000041', 1, 'POINT(-82.376 23.130)', 'Parada');
COMMIT;
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000042', 'searching', 23.100, 23.1103, 1489, 300, 1500);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  ('e0000000-0000-4000-8000-000000000042', 0, 'POINT(-82.380 23.150)', 'Parada'),
  ('e0000000-0000-4000-8000-000000000042', 1, 'POINT(-82.376 23.130)', 'Parada');
SELECT rehearsal.chk('W1 stops one by one end where a batch ends',
                     (SELECT estimated_distance_m || '|' || estimated_duration_s FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000041'),
                     (SELECT estimated_distance_m || '|' || estimated_duration_s FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000042')),
       rehearsal.chk('W1b on the line through both stops (~10049 m)',
                     (SELECT abs(estimated_distance_m - rehearsal.hline(id)) <= 1 FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000041'), true),
       rehearsal.chk('W1c the booked distance is kept in the snapshot',
                     (rehearsal.snap('e0000000-0000-4000-8000-000000000041')->>'booked_distance_m')::int, 1489);

-- ── V: a distance over 200 km (access review) ──
-- The rider writes estimated_distance_m. One over the server's own limit for a finished ride
-- (tg_rides_validate_actuals, 200000 m) is not kept: the ride has the distance the server measured
-- before 00795. A declared 2147483647 m used to overflow and, with the trigger swallowing the
-- error, the stops were free.
DO $v$
DECLARE
  r record;
  v_id uuid;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (1, 2147483647, 'searching'), (2, 5000000, 'searching'), (3, 200001, 'searching'),
    (4, 2147483647, 'in_progress')) AS t(n, m, st) LOOP
    v_id := ('e0000000-0000-4000-8000-00000000005' || r.n)::uuid;
    PERFORM rehearsal.book_at(v_id, r.st::public.ride_status, 23.030, 23.090, r.m, 273, 1500);
    PERFORM rehearsal.stop_at(v_id, 0, 23.094);
    PERFORM rehearsal.stop_at(v_id, 1, 23.084);
    PERFORM rehearsal.chk(format('V%s a declared %s m (%s) ends on the server''s measure', r.n, r.m, r.st),
                          (SELECT estimated_distance_m FROM public.rides WHERE id = v_id), rehearsal.path(v_id));
    PERFORM rehearsal.chk(format('V%sb with the surcharge of both stops', r.n),
                          (SELECT estimated_fare_cup FROM public.rides WHERE id = v_id), 1500 + rehearsal.surcharge(v_id));
    PERFORM rehearsal.chk(format('V%sc and the moto''s minutes', r.n),
                          (SELECT estimated_duration_s FROM public.rides WHERE id = v_id), rehearsal.trip_s(rehearsal.path(v_id)));
  END LOOP;
END
$v$;

-- V5: up to 200 km the booked distance stays; a stop added in the trip that takes it over ends on
-- the server's measure, as before 00795.
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000055', 'searching', 23.030, 23.090, 200000, 9000, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000055', 0, 23.094);
SELECT rehearsal.chk('V5 200000 m booked stays', estimated_distance_m || '|' || estimated_duration_s, '200000|9000')
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000055';
UPDATE public.rides SET status = 'in_progress' WHERE id = 'e0000000-0000-4000-8000-000000000055';
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000055', 1, 23.200);
SELECT rehearsal.chk('V5b a stop that takes it over 200 km ends on the server''s measure', estimated_distance_m, rehearsal.path(id)),
       rehearsal.chk('V5c with the surcharge of both stops', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000055';
-- And the trip goes on from that measure: marking a stop moves nothing, removing one takes its detour.
UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000055' AND sort_order = 0;
SELECT rehearsal.chk('V5d an arrival keeps it', estimated_distance_m, rehearsal.path(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000055';
DELETE FROM public.ride_waypoints WHERE ride_id = 'e0000000-0000-4000-8000-000000000055' AND sort_order = 1;
SELECT rehearsal.chk('V5e a removed stop takes its detour', estimated_distance_m, rehearsal.path(id)),
       rehearsal.chk('V5f and its surcharge', estimated_fare_cup, 1500 + rehearsal.surcharge(id))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000055';

-- V6: a route that is over 200 km by the server's own measure keeps that measure, stop by stop.
SELECT rehearsal.book_at('e0000000-0000-4000-8000-000000000056', 'searching', 23.030, 23.090, 260000, 9000, 1500);
SELECT rehearsal.stop_at('e0000000-0000-4000-8000-000000000056', 0, 22.100);
UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = 'e0000000-0000-4000-8000-000000000056';
SELECT rehearsal.chk('V6 over 200 km both ways: the server''s measure, as before', estimated_distance_m, rehearsal.path(id)),
       rehearsal.chk('V6b which is over 200 km', rehearsal.path(id) > 200000, true),
       rehearsal.chk('V6c the moto''s minutes', estimated_duration_s, rehearsal.trip_s(estimated_distance_m))
FROM public.rides WHERE id = 'e0000000-0000-4000-8000-000000000056';

-- ── U: declared minutes (cross-review, extra round 5, B1) ──
-- The rider writes estimated_duration_s too. Over the 8 h of a finished ride it is not kept: when
-- the driver finishes, tg_rides_validate_actuals multiplies it by 3, and a huge one overflowed and
-- stopped the ride from being finished and charged. The old recalc replaced it.
DO $u$
DECLARE
  r record;
  v_id uuid;
BEGIN
  FOR r IN SELECT * FROM (VALUES (1, 715827883, 962), (2, 2147483647, 962), (3, 28801, 962), (4, 28800, 28800)) AS t(n, s, want) LOOP
    v_id := ('e0000000-0000-4000-8000-00000000006' || r.n)::uuid;
    PERFORM rehearsal.book(v_id, 'searching', 5100, r.s, 2000);
    INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
      (v_id, 0, 'POINT(-82.3577 23.1397)', 'Parque Central'), (v_id, 1, 'POINT(-82.3800 23.1450)', 'Parada 2');
    PERFORM rehearsal.chk(format('U%s booked with %s s: the distance and the minutes', r.n, r.s),
                          (SELECT estimated_distance_m || '|' || estimated_duration_s FROM public.rides WHERE id = v_id), '5100|' || r.want);
    UPDATE public.rides SET status = 'in_progress' WHERE id = v_id;
    UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = v_id AND sort_order = 0;
    PERFORM set_config('x.uid', 'd0000000-0000-4000-8000-000000000001', true);
    BEGIN
      UPDATE public.rides SET status = 'completed', actual_distance_m = 5200, actual_duration_s = 1000 WHERE id = v_id;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO rehearsal._t_fail VALUES (format('U%sb the driver finishes it', r.n), SQLSTATE || ' ' || SQLERRM);
    END;
    PERFORM set_config('x.uid', '', true);
    PERFORM rehearsal.chk(format('U%sc finished, with the fare and the commission of its stops', r.n),
                          (SELECT status || '|' || estimated_fare_cup || '|' || (rehearsal.snap(id)->>'commission_amount') FROM public.rides WHERE id = v_id),
                          'completed|' || (2000 + rehearsal.surcharge(v_id)) || '|' || ROUND((2000 + rehearsal.surcharge(v_id)) * 0.15)::int);
  END LOOP;
END
$u$;

-- U5-U7 (round 2 of the same review): a ride that already carries a huge estimate and never goes
-- through the recalc again (no stops) can be finished too, and the validator's limits still hold.
DO $u5$
DECLARE
  r record;
  v_id uuid;
BEGIN
  PERFORM set_config('x.uid', 'd0000000-0000-4000-8000-000000000001', true);
  FOR r IN SELECT * FROM (VALUES (5, 5100, 715827883), (6, 2147483647, 2147483647), (7, 1073741824, 962)) AS t(n, m, s) LOOP
    v_id := ('e0000000-0000-4000-8000-00000000006' || r.n)::uuid;
    PERFORM rehearsal.book(v_id, 'in_progress', r.m, r.s, 2000);
    BEGIN
      UPDATE public.rides SET status = 'completed', actual_distance_m = 5200, actual_duration_s = 1000 WHERE id = v_id;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO rehearsal._t_fail VALUES (format('U%s a stored estimate of %s m and %s s does not stop the driver', r.n, r.m, r.s), SQLSTATE || ' ' || SQLERRM);
    END;
    PERFORM rehearsal.chk(format('U%sb finished with its fare', r.n),
                          (SELECT status || '|' || estimated_fare_cup FROM public.rides WHERE id = v_id), 'completed|2000');
  END LOOP;
  -- The limits: 200 km, 8 h and negatives are still refused; more than 2x or 3x the estimate is not.
  v_id := 'e0000000-0000-4000-8000-000000000068';
  PERFORM rehearsal.book(v_id, 'in_progress', 5100, 962, 2000);
  FOR r IN SELECT * FROM (VALUES (200001, 1000, false), (5200, 28801, false), (-1, 1000, false), (5200, -1, false), (200000, 28800, true)) AS t(m, s, ok) LOOP
    BEGIN
      UPDATE public.rides SET actual_distance_m = r.m, actual_duration_s = r.s WHERE id = v_id;
      PERFORM rehearsal.chk(format('U8 %s m and %s s are accepted', r.m, r.s), true, r.ok);
    EXCEPTION WHEN raise_exception THEN
      PERFORM rehearsal.chk(format('U8 %s m and %s s are refused', r.m, r.s), false, r.ok);
    END;
  END LOOP;
  PERFORM set_config('x.uid', '', true);
END
$u5$;
