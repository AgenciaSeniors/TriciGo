-- 00795 (TG-353): a ride with stops keeps the trip length the rider booked.
--
-- recalc_ride_estimate_with_waypoints (00386, 00708) runs on every insert, update and delete of
-- ride_waypoints and rewrote the ride's estimated_distance_m with 1.3 x the straight line through
-- the stops and its estimated_duration_s with that distance at 25 km/h. The app books the road
-- route through the stops and its minutes with calculateTripDuration (packages/utils/src/geo.ts,
-- per-vehicle speeds): a moto booked at "5.1 km, ~16 min" searched at "~9 min" (3517 m, 506 s).
-- The driver's arrival and departure at a stop (an update of the waypoint row) rewrote them too.
--
-- Now:
--   * ride_pricing_snapshots.pre_waypoints_distance_m: the ride's shown distance minus the
--     stops' detour (_waypoint_pricing().extra_road_m, the detour the surcharge is priced on),
--     next to pre_waypoints_total (the fare without the stops). Only SECURITY DEFINER code writes
--     the snapshot (rps_select is its only policy).
--   * Booking stops keep the app's distance (00633 quotes the route through them), unless it is
--     more than 100 m under the straight line through the stops (plausibleRoute's own rule): then
--     it is lifted to that line.
--   * The same stops (an arrival or a departure, same detour): the distance stays.
--   * Changed stops: the base + the new detour, never under the straight line through the stops
--     left, measured like the app (_haversine_m, a copy of haversineDistance).
--   * A booked distance over 200 km (the limit of tg_rides_validate_actuals; the rider writes the
--     column) is not kept, and no change of stops takes a ride over it when the server's own
--     measure does not: the distance is that measure, as before. Booked minutes over 8 hours (the
--     same function's limit) are not kept either.
--   * tg_rides_validate_actuals multiplies the ride's estimates in bigint, so a huge stored one no
--     longer stops the driver from finishing the ride.
--   * The duration moves only when the distance moves, with _vehicle_trip_duration_s, a copy of
--     calculateTripDuration (packages/utils/src/__tests__/tripDurationSql.test.ts compares them).
--   * Fare, surcharge and commission are computed as before. A ride without an estimate snapshot
--     keeps the old numbers: there is nowhere to keep its base, and complete_ride_and_pay's legacy
--     branch caps the chargeable distance with rides.estimated_distance_m.
--
-- Rehearsal: supabase/tests/00795/run.sh. Plan: docs/superpowers/plans/2026-12-19-tg353-stop-trip-duration.md.

SET lock_timeout = '500ms';

-- ── The body this migration replaces, or its own ─────────────────────────────
DO $guard$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
  WHERE oid = to_regprocedure('public.recalc_ride_estimate_with_waypoints(uuid)');
  IF v_md5 IS NULL THEN
    RAISE EXCEPTION '00795: recalc_ride_estimate_with_waypoints(uuid) is missing';
  END IF;
  IF v_md5 NOT IN ('07dc4362dd5d8dff434bd950b9c8e67f', '6aeb8724195c124f266c974b3767acf5') THEN
    RAISE EXCEPTION '00795: recalc_ride_estimate_with_waypoints has an unknown body (md5 %)', v_md5;
  END IF;
  IF to_regprocedure('public._waypoint_pricing(uuid, double precision, double precision)') IS NULL THEN
    RAISE EXCEPTION '00795: _waypoint_pricing(uuid, double precision, double precision) is missing';
  END IF;
END
$guard$;

ALTER TABLE public.ride_pricing_snapshots ADD COLUMN IF NOT EXISTS pre_waypoints_distance_m integer;
ALTER TABLE public.ride_pricing_snapshots ADD COLUMN IF NOT EXISTS booked_distance_m integer;

COMMENT ON COLUMN public.ride_pricing_snapshots.pre_waypoints_distance_m IS
  '00795: road distance of the ride without its stops. The ride''s distance is this + the stops'' detour (_waypoint_pricing.extra_road_m).';
COMMENT ON COLUMN public.ride_pricing_snapshots.booked_distance_m IS
  '00795: the distance the app booked with its stops, before any recalc. The booking''s stops are judged against it, however they are inserted.';

-- ── The app's trip duration (calculateTripDuration) ──────────────────────────
-- A copy of calculateTripDuration and SPEED_PROFILES (packages/utils/src/geo.ts): the first 8 km
-- at the urban speed, up to 35 km at the suburban one, the rest at the intercity one (or the
-- suburban), times 1.10, rounded like Math.round. Double precision in the same order of
-- operations as the JavaScript, so both give the same second. A slug it does not know uses
-- triciclo_basico, as the TypeScript does. Change both together: tripDurationSql.test.ts fails
-- otherwise.
CREATE OR REPLACE FUNCTION public._vehicle_trip_duration_s(p_distance_m double precision, p_service_type text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_urban     double precision;
  v_suburban  double precision;
  v_intercity double precision;
  v_remaining double precision;
  v_part      double precision;
  v_seconds   double precision := 0;
BEGIN
  IF p_distance_m IS NULL OR p_distance_m <= 0 THEN
    RETURN 0;
  END IF;

  SELECT s.urban, s.suburban, s.intercity INTO v_urban, v_suburban, v_intercity
  FROM (VALUES
    -- speed profiles (km/h): slug, urban, suburban, intercity
    ('triciclo_basico',  18::double precision, 20::double precision, NULL::double precision),
    ('triciclo_premium', 18, 20, NULL),
    ('triciclo_cargo',    8, 10, NULL),
    ('moto_standard',    21, 40, 55),
    ('moto_deportiva',   21, 40, 55),
    ('auto_standard',    26, 35, 50),
    ('auto_confort',     26, 38, 55),
    ('bicicleta_envio',  12, 14, NULL),
    ('mensajeria',       15, 25, 40)
    -- end of speed profiles
  ) AS s(slug, urban, suburban, intercity)
  WHERE s.slug IN (p_service_type, 'triciclo_basico')
  ORDER BY s.slug IS NOT DISTINCT FROM p_service_type DESC
  LIMIT 1;

  v_remaining := p_distance_m;

  -- Urban: the first 8000 m.
  v_part := LEAST(v_remaining, 8000);
  v_seconds := v_seconds + v_part / ((v_urban * 1000) / 3600);
  v_remaining := v_remaining - v_part;

  -- Suburban: up to 35000 m.
  IF v_remaining > 0 THEN
    v_part := LEAST(v_remaining, 35000 - 8000);
    v_seconds := v_seconds + v_part / ((v_suburban * 1000) / 3600);
    v_remaining := v_remaining - v_part;
  END IF;

  -- Intercity: the rest.
  IF v_remaining > 0 THEN
    v_seconds := v_seconds + v_remaining / ((COALESCE(v_intercity, v_suburban) * 1000) / 3600);
  END IF;

  RETURN floor(v_seconds * 1.10::double precision + 0.5)::integer;
END;
$function$;

REVOKE ALL ON FUNCTION public._vehicle_trip_duration_s(double precision, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._vehicle_trip_duration_s(double precision, text) TO service_role;

-- ── The app's straight line (haversineDistance) ──────────────────────────────
-- A copy of haversineDistance (packages/utils/src/geo.ts): a sphere of 6371000 m, the same
-- operations in double precision. The floor of a changed set of stops is the line the app itself
-- measures (plausibleRoute), not PostGIS's ellipsoid, which differs by meters.
CREATE OR REPLACE FUNCTION public._haversine_m(p_lat1 double precision, p_lng1 double precision,
                                               p_lat2 double precision, p_lng2 double precision)
RETURNS double precision
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_dlat double precision;
  v_dlng double precision;
  v_lat1 double precision;
  v_lat2 double precision;
  v_a    double precision;
BEGIN
  IF p_lat1 IS NULL OR p_lng1 IS NULL OR p_lat2 IS NULL OR p_lng2 IS NULL THEN
    RETURN 0;
  END IF;
  v_dlat := ((p_lat2 - p_lat1) * pi()) / 180;
  v_dlng := ((p_lng2 - p_lng1) * pi()) / 180;
  v_lat1 := (p_lat1 * pi()) / 180;
  v_lat2 := (p_lat2 * pi()) / 180;
  v_a := sin(v_dlat / 2) * sin(v_dlat / 2) + cos(v_lat1) * cos(v_lat2) * (sin(v_dlng / 2) * sin(v_dlng / 2));
  RETURN 6371000 * (2 * atan2(sqrt(v_a), sqrt(1 - v_a)));
END;
$function$;

REVOKE ALL ON FUNCTION public._haversine_m(double precision, double precision, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._haversine_m(double precision, double precision, double precision, double precision) TO service_role;

-- ── The recalc ───────────────────────────────────────────────────────────────
-- From the live body (md5 07dc4362, 00708). The fare part is unchanged; the distance and the
-- duration follow the rule above (lines marked 00795).
CREATE OR REPLACE FUNCTION public.recalc_ride_estimate_with_waypoints(p_ride_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride                 rides%ROWTYPE;
  v_snap                 ride_pricing_snapshots%ROWTYPE;
  v_path_road_m          int;
  v_extra_road_m         int;
  v_surcharge            int;
  v_base                 int;
  v_new_total            int;
  v_dur_s                int;
  v_commission_rate      numeric;
  v_corp_commission_rate numeric;
  v_commission_amount    int;
  v_booked_m             int;      -- 00795
  v_base_m               int;      -- 00795
  v_new_m                int;      -- 00795
  v_floor_m              int;      -- 00795
  v_legs_m               double precision;  -- 00795
  v_booking              boolean := false;  -- 00795
  v_orig_m               int;      -- 00795
  c_max_trip_m           constant int := 200000;  -- 00795: tg_rides_validate_actuals
  c_max_trip_s           constant int := 28800;   -- 00795: tg_rides_validate_actuals
BEGIN
  -- 00795: one recalc of a ride at a time, before reading anything: a stop written by another
  -- transaction meanwhile is seen, so the surcharge, the detour, the line and the stored base all
  -- belong to the same stops. Same order as before (the stop's row, then the ride: the old body
  -- updated the ride last), so no new lock cycle.
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_ride.status NOT IN (
    'searching','accepted','driver_en_route',
    'arrived_at_pickup','in_progress','arrived_at_destination'
  ) THEN RETURN; END IF;

  SELECT path_road_m, extra_road_m, surcharge_cup
    INTO v_path_road_m, v_extra_road_m, v_surcharge
  FROM public._waypoint_pricing(p_ride_id);

  IF v_path_road_m IS NULL OR v_path_road_m < 100 THEN RETURN; END IF;

  v_dur_s := ROUND((v_path_road_m / 1000.0) / 25.0 * 3600.0)::int;

  SELECT * INTO v_snap FROM ride_pricing_snapshots
   WHERE ride_id = p_ride_id AND snapshot_type = 'estimate' LIMIT 1;

  IF FOUND THEN
    -- 00708: the rider's raise is added last; pre_waypoints_total never holds it.
    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total - COALESCE(v_ride.fare_raise_cup, 0));
    v_new_total := v_base + v_surcharge + COALESCE(v_ride.fare_raise_cup, 0);

    SELECT (value #>> '{}')::NUMERIC INTO v_commission_rate
      FROM platform_config WHERE key = 'commission_rate';
    v_commission_rate := COALESCE(v_commission_rate, 0.15);
    IF v_ride.corporate_account_id IS NOT NULL THEN
      SELECT commission_percent / 100.0 INTO v_corp_commission_rate
        FROM corporate_accounts WHERE id = v_ride.corporate_account_id;
    END IF;
    IF v_corp_commission_rate IS NOT NULL AND v_corp_commission_rate < v_commission_rate THEN
      v_commission_amount := ROUND(v_new_total * v_corp_commission_rate)::int;
    ELSE
      v_commission_amount := ROUND(v_new_total * v_commission_rate)::int;
    END IF;

    -- 00795: the distance. The stored base is always the shown distance minus the current detour.
    v_booked_m := COALESCE(v_ride.estimated_distance_m, 0);
    -- 00795: the rider writes estimated_distance_m. One over the limit of a finished ride
    -- (tg_rides_validate_actuals) is not kept: the server measures, as before 00795. It also keeps
    -- every sum below inside an integer: an overflow here would leave the stops without a charge.
    IF v_booked_m > c_max_trip_m THEN
      v_booked_m := 0;
    END IF;
    -- 00795: the app's straight line through the stops (_haversine_m, a copy of haversineDistance:
    -- the line plausibleRoute measures, not PostGIS's ellipsoid, which differs by meters).
    SELECT COALESCE(SUM(public._haversine_m(p.lat, p.lng, p.next_lat, p.next_lng)), 0)
      INTO v_legs_m
    FROM (
      SELECT lat, lng, lead(lat) OVER (ORDER BY ord) AS next_lat, lead(lng) OVER (ORDER BY ord) AS next_lng
      FROM (
        SELECT ST_Y(v_ride.pickup_location::geometry) AS lat, ST_X(v_ride.pickup_location::geometry) AS lng, 0 AS ord
        UNION ALL
        SELECT ST_Y(w.location::geometry), ST_X(w.location::geometry), w.sort_order + 1
          FROM ride_waypoints w WHERE w.ride_id = p_ride_id
        UNION ALL
        SELECT ST_Y(v_ride.dropoff_location::geometry), ST_X(v_ride.dropoff_location::geometry), 9999
      ) pts
    ) p
    WHERE p.next_lat IS NOT NULL;
    IF v_booked_m > 0 AND (
         (v_snap.created_at = now()                      -- 00795: stops sent with the ride (create_ride_with_stops),
          AND (v_snap.pre_waypoints_distance_m IS NULL   -- unless an earlier one already found the booked
               OR v_snap.booked_distance_m IS NOT NULL)) -- distance over the limit and measured
         OR (v_snap.pre_waypoints_distance_m IS NULL     -- 00795: or stops that came before any recalc,
             AND v_snap.pre_waypoints_total IS NULL      -- outside the trip (the apps offer "add a stop"
             AND v_ride.status NOT IN ('in_progress', 'arrived_at_destination'))) THEN  -- only in_progress)
      -- 00795: the booking's stops. The app's distance is its route through them, kept as booked:
      -- the search and the trip show what the rider saw. The one exception is plausibleRoute's own
      -- rule: a distance more than 100 m under the straight line through the stops is not a route
      -- through them (an older app's estimate without a router left them out), and is lifted to
      -- that line. A current app already lifted it, so its routes are never touched; the lift only
      -- raises, so stops inserted one by one end on the same distance.
      -- The rule is applied to the distance the app booked (kept in the snapshot the first time),
      -- so stops inserted one by one end where a batch insert ends.
      v_booking := true;
      v_orig_m := COALESCE(v_snap.booked_distance_m, v_booked_m);
      IF v_orig_m + 100 < v_legs_m THEN
        v_new_m := ROUND(v_legs_m)::int;
      ELSE
        v_new_m := v_orig_m;
      END IF;
    ELSIF v_snap.pre_waypoints_distance_m IS NOT NULL
          AND v_extra_road_m = v_booked_m - v_snap.pre_waypoints_distance_m THEN
      v_new_m := v_booked_m;                             -- 00795: the same stops (an arrival, a departure)
    ELSE
      IF v_snap.pre_waypoints_distance_m IS NOT NULL THEN
        v_base_m := v_snap.pre_waypoints_distance_m;     -- 00795
      ELSIF v_snap.pre_waypoints_total IS NULL AND v_booked_m > 0 THEN
        v_base_m := v_booked_m;                          -- 00795: the first stop added during the trip
      ELSE
        v_base_m := v_path_road_m - v_extra_road_m;      -- 00795: a ride the old recalc already measured
      END IF;
      -- 00795: never under the straight line through the stops left, measured like the app:
      -- no road is shorter. A removed out-and-back stop leaves the line, not 0 km.
      v_floor_m := FLOOR(v_legs_m)::int;
      v_new_m := GREATEST(v_base_m + v_extra_road_m, v_floor_m);
    END IF;
    -- 00795: nothing here takes a ride over that limit when the server's own measure does not.
    IF v_new_m > c_max_trip_m AND v_path_road_m < v_new_m THEN
      v_new_m := v_path_road_m;
    END IF;
    v_base_m := v_new_m - v_extra_road_m;                -- 00795: the next detour adds to what is shown
    -- 00795: same distance, same minutes. The rider writes them too: over the limit of a finished
    -- ride they are not kept (a huge one overflows when the driver finishes the ride).
    IF v_new_m = v_ride.estimated_distance_m AND v_ride.estimated_duration_s BETWEEN 1 AND c_max_trip_s THEN
      v_dur_s := v_ride.estimated_duration_s;
    ELSE
      v_dur_s := public._vehicle_trip_duration_s(v_new_m, v_ride.service_type);  -- 00795
    END IF;

    UPDATE ride_pricing_snapshots SET
      pre_waypoints_total = COALESCE(pre_waypoints_total, total - COALESCE(v_ride.fare_raise_cup, 0)),  -- 00708
      pre_waypoints_distance_m = v_base_m,               -- 00795
      booked_distance_m   = CASE WHEN v_booking THEN COALESCE(booked_distance_m, v_orig_m)
                                 ELSE booked_distance_m END,  -- 00795
      distance_m          = v_new_m,                     -- 00795
      duration_s          = v_dur_s,
      subtotal            = v_new_total,
      total               = v_new_total,
      commission_amount   = v_commission_amount
    WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';

    UPDATE rides SET
      estimated_distance_m = v_new_m,                    -- 00795
      estimated_duration_s = v_dur_s,
      estimated_fare_cup   = v_new_total,
      estimated_fare_trc   = v_new_total
    WHERE id = p_ride_id;
  ELSE
    v_base := COALESCE(v_ride.estimated_fare_cup, 0);
    v_new_total := v_base + v_surcharge;

    UPDATE rides SET
      estimated_distance_m = v_path_road_m,
      estimated_duration_s = v_dur_s,
      estimated_fare_cup   = v_new_total,
      estimated_fare_trc   = v_new_total
    WHERE id = p_ride_id;
  END IF;
END;
$function$;

-- ── The check of a finished ride does not overflow ───────────────────────────
-- tg_rides_validate_actuals (00671) compares the real distance and duration with 2 x and 3 x the
-- ride's estimates, which the rider writes. In integer, a huge one stored in a ride gave 22003 and
-- the driver could not finish the ride. The live body, with those two products in bigint: every
-- limit and warning stays.
DO $validate$
DECLARE
  v_def text;
  v_md5 text;
BEGIN
  SELECT pg_get_functiondef(p.oid), md5(p.prosrc) INTO v_def, v_md5
  FROM pg_proc p WHERE p.oid = to_regprocedure('public.tg_rides_validate_actuals()');
  IF v_md5 IS NULL OR v_md5 NOT IN ('801600c034effe8a139944be5c4ec82a', '90f23c96831272ff9e05faf06c8b3c01') THEN
    RAISE EXCEPTION '00795: tg_rides_validate_actuals has an unknown body (md5 %)', v_md5;
  END IF;
  v_def := replace(v_def, 'GREATEST(OLD.estimated_distance_m * 2, 5000)', 'GREATEST(OLD.estimated_distance_m::bigint * 2, 5000)');
  v_def := replace(v_def, 'GREATEST(OLD.estimated_duration_s * 3, 600)', 'GREATEST(OLD.estimated_duration_s::bigint * 3, 600)');
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.tg_rides_validate_actuals()'::regprocedure;
  IF v_md5 <> '90f23c96831272ff9e05faf06c8b3c01' THEN
    RAISE EXCEPTION '00795: the tg_rides_validate_actuals body is not this migration''s (md5 %)', v_md5;
  END IF;
END
$validate$;

-- ── Checks ───────────────────────────────────────────────────────────────────
DO $checks$
DECLARE
  v_md5 text;
  v_acl text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
  WHERE oid = 'public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure;
  IF v_md5 <> '6aeb8724195c124f266c974b3767acf5' THEN
    RAISE EXCEPTION '00795: the recalc body is not this migration''s (md5 %)', v_md5;
  END IF;
  IF position(chr(13) IN (SELECT prosrc FROM pg_proc WHERE oid = 'public._vehicle_trip_duration_s(double precision, text)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION '00795: _vehicle_trip_duration_s has carriage returns';
  END IF;
  -- The recalc has no check of who calls it: only its grants (00591) keep clients out.
  SELECT string_agg(f, ', ') INTO v_acl
  FROM unnest(ARRAY['public._vehicle_trip_duration_s(double precision, text)',
                    'public._haversine_m(double precision, double precision, double precision, double precision)',
                    'public.recalc_ride_estimate_with_waypoints(uuid)']) AS f
  WHERE has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE');
  IF v_acl IS NOT NULL THEN
    RAISE EXCEPTION '00795: clients can execute %', v_acl;
  END IF;
  -- The moto of the report: 5100 m is 16 minutes, like the booking card.
  IF public._vehicle_trip_duration_s(5100, 'moto_standard') <> 962 THEN
    RAISE EXCEPTION '00795: _vehicle_trip_duration_s(5100, moto_standard) = %, expected 962',
      public._vehicle_trip_duration_s(5100, 'moto_standard');
  END IF;
END
$checks$;

RESET lock_timeout;
