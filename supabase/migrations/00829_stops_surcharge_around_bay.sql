-- 00829: the surcharge of a stop counts the way round the bay, for the vehicles that may not
--        use the tunnel (TG-89)
--
-- WHY
--   With vehicle_routes_enabled on, the apps price a motorbike, a tricycle or a bicycle the way
--   round the bay (#2076), but the surcharge of the stops is measured in a straight line. A
--   tricycle that leaves from the Cathedral, stops at El Morro and ends 300 m from the start pays
--   1,266 CUP for the stop, as if it were 2.5 km. The road, there and back, is 39.9 km: 19,978 CUP
--   at the same rate. With this migration it pays 17,481. The switch cannot be turned on before.
--
-- WHAT
--   1. _vehicle_path_m(service, path): the length of a path in straight legs. A leg between two
--      shores counts the way round for those vehicles, never for a car. There are two lines nobody
--      crosses: the bay down to its head, and the shore of El Morro and Casablanca as far as the
--      junction of the Vía Monumental. A leg that one of them cuts is the shortest way round their
--      ends, so it is a distance: one more stop never makes a trip shorter, in any order. Which
--      side a point is on is decided once, in _leg_crosses, also for a point on the line itself.
--   2. preview_stops_surcharge (the quote) and _waypoint_pricing (the charge, and the preview of a
--      stop added during the ride) measure with it, the direct trip as well as the one with
--      stops: a stop that is on the way round adds little or nothing.
--   3. ride_pricing_snapshots.stops_around_bay: the rule each ride was requested with. The
--      surcharge is computed again whenever a stop changes, also when the driver marks one as
--      reached: without this, turning the switch would change the price of a ride under way.
--      NULL for every ride there is now: they keep their price.
--
--   Nothing changes until vehicle_routes_enabled is created and turned on: with it off, the
--   functions return the same numbers as before for every ride.
--
-- HOW GOOD IS THE MEASURE (roads of OpenStreetMap, 2026-12-23; plan in docs/superpowers/plans)
--   The surcharge is 1.3 x straight legs, which between 600 street points of the city is the
--   middle value of the road (1.29). The way round is drawn with two points so that the same 1.3
--   holds: on the 48 trips between the two banks measured for 00813 the road is 1.01 to 1.19
--   times the result, so it does not charge more than the road.
--
-- LIMITS
--   * The rate per km is still the one in service_type_configs, not the band's.
--   * TURN THE SWITCH ON ONLY WHEN FEW PEOPLE USE A VERSION WITHOUT #2076. The direct trip counts
--     as already paid the way round. An older app prices it through the tunnel, so a stop on the far
--     side adds little to a base that is too low: Cathedral to El Morro by Guanabacoa loses the
--     7,100 CUP the stop adds today. The same happens for one quote when the router does not give
--     the way round. Such an app also shows the distance through the tunnel beside the new fare.
--   * Whoever sees a quote with a stop across the bay at the very moment the switch is turned on
--     and requests it seconds later is charged with the new rule. Turn it on at a quiet hour.
--   * From Regla or Guanabacoa to Casablanca or El Morro, on the same side of the bay, a leg now
--     goes by the junction too, as the road does.
--   * A ride whose vehicle support changes keeps the rule it was requested with.
--
-- A later migration that redefines _waypoint_pricing or preview_stops_surcharge must start from
-- these bodies and keep the lines marked 00829.
--
-- IDEMPOTENT. LOCKS: ride_pricing_snapshots for an instant (a column with no value and its
--   default, no rewrite); gives way after 500 ms: run it again.
--
-- ROLLBACK: turn vehicle_routes_enabled off: new rides are priced as before, and the ones already
--   requested keep the price they were shown. To undo it all, with no ride under way that has
--   stops (theirs would be measured again), re-create preview_stops_surcharge from 00633 and
--   _waypoint_pricing from 00386 with the line of 00816 (md5 eea411ce...), then
--   ALTER TABLE public.ride_pricing_snapshots DROP COLUMN stops_around_bay;
--   DROP FUNCTION public._stops_around_bay_on();
--   DROP FUNCTION public._vehicle_path_m(text, geometry);
--   DROP FUNCTION public._leg_crosses(geometry, geometry, geometry);
--
-- Rehearsal: supabase/tests/00829/run.sh

SET lock_timeout = '500ms';

-- ── Guard: the live functions are production's bodies (or this migration's) ──
DO $guard$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(b.src) || '/' || length(b.src), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('_waypoint_pricing',        'eea411ce6aeacbdcae95285270166fba/1598', 'eb2afad8f34feef921045e2559abb58e/2033'),
    ('preview_stops_surcharge',  'a5ee2672e5ec5425dba514fc61dc16fc/1808', '924295e8345fb971d37c20c93e7d136c/2066')
  ) AS e(name, old_sig, new_sig)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  LEFT JOIN LATERAL (SELECT replace(p.prosrc, chr(13), '') AS src) b ON true
  WHERE coalesce(md5(b.src) || '/' || length(b.src), '') NOT IN (e.old_sig, e.new_sig);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00829: a function is not the body this migration was written against: %', v_bad;
  END IF;
END
$guard$;

-- ── 1. The length of a path for a vehicle ──
CREATE OR REPLACE FUNCTION public._leg_crosses(p_from geometry, p_to geometry, p_line geometry)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  -- Every point is taken a tenth of a millimetre to the north-east, so none is on a line: the pins
  -- have six decimals. North of the end of the lines, at sea, a point counts as beside them.
  fx double precision := ST_X(p_from) + 1.1e-9;
  fy double precision := LEAST(ST_Y(p_from), 23.39) + 1.7e-9;
  tx double precision := ST_X(p_to) + 1.1e-9;
  ty double precision := LEAST(ST_Y(p_to), 23.39) + 1.7e-9;
BEGIN
  -- 00829: true when a straight leg ends on the other side of the line: it cuts it an odd number of
  -- times. crossesBayLines (packages/utils/src/bayStops.ts) is the same sum: change them together.
  RETURN (
    SELECT count(*) % 2 = 1
    FROM (SELECT ST_X(ST_PointN(p_line, k)) AS ax, ST_Y(ST_PointN(p_line, k)) AS ay,
                 ST_X(ST_PointN(p_line, k + 1)) AS bx, ST_Y(ST_PointN(p_line, k + 1)) AS by
          FROM generate_series(1, ST_NumPoints(p_line) - 1) k) s
    WHERE ((bx - ax) * (fy - ay) - (by - ay) * (fx - ax) > 0) <> ((bx - ax) * (ty - ay) - (by - ay) * (tx - ax) > 0)
      AND ((tx - fx) * (ay - fy) - (ty - fy) * (ax - fx) > 0) <> ((tx - fx) * (by - fy) - (ty - fy) * (bx - fx) > 0)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public._vehicle_path_m(p_service_type text, p_path geometry)
 RETURNS double precision
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  -- Down the channel and the bay to its head, [lng lat]. The line of _vehicle_bay_detour_km (00813)
  -- and of BAY_CUT (packages/utils/src/vehicleRouteRules.ts): change them together.
  c_cut   constant geometry := ST_GeomFromText(
    'LINESTRING(-82.357 23.4, -82.357 23.15, -82.352 23.144, -82.346 23.139, -82.343 23.133, -82.342 23.124, -82.3425 23.1185)', 4326);
  -- The same down to c_shore and along it: the shore of El Morro, La Cabaña and Casablanca has no
  -- way south but the junction of the Vía Monumental, also for whoever comes from Regla.
  c_shore constant geometry := ST_GeomFromText(
    'LINESTRING(-82.357 23.4, -82.357 23.15, -82.352 23.144, -82.3472 23.14, -82.300 23.14)', 4326);
  -- The ends of the two lines: whoever may not use the tunnel goes round them.
  c_head  constant geometry := ST_SetSRID(ST_MakePoint(-82.3425, 23.1185), 4326);
  c_junct constant geometry := ST_SetSRID(ST_MakePoint(-82.300, 23.140), 4326);
  c_between constant double precision := ST_Length(ST_MakeLine(c_head, c_junct)::geography);
  v_straight double precision := ST_Length(p_path::geography);
  v_extra    double precision := 0;
  v_from     geometry;
  v_to       geometry;
  v_from_head  double precision;
  v_from_junct double precision;
  v_to_head    double precision;
  v_to_junct   double precision;
BEGIN
  -- 00829: metres of a path in straight legs. For a vehicle that may not use the bay tunnel, a leg
  -- that a line cuts is the shortest way round the ends of the lines. It is a distance: a stop in
  -- between never makes a path shorter, in any order.
  IF p_service_type IS NULL OR p_service_type NOT IN (
       'moto_standard', 'moto_deportiva', 'triciclo_basico', 'triciclo_premium', 'triciclo_cargo', 'bicicleta_envio')
     OR p_path IS NULL OR ST_NumPoints(p_path) > 12 THEN
    RETURN v_straight;
  END IF;
  FOR i IN 2 .. ST_NumPoints(p_path) LOOP
    v_from := ST_PointN(p_path, i - 1);
    v_to   := ST_PointN(p_path, i);
    CONTINUE WHEN NOT public._leg_crosses(v_from, v_to, c_cut) AND NOT public._leg_crosses(v_from, v_to, c_shore);
    v_from_head  := ST_Length(ST_MakeLine(v_from, c_head)::geography);
    v_from_junct := ST_Length(ST_MakeLine(v_from, c_junct)::geography);
    v_to_head    := ST_Length(ST_MakeLine(v_to, c_head)::geography);
    v_to_junct   := ST_Length(ST_MakeLine(v_to, c_junct)::geography);
    -- Round the end of one line when the other leaves both points on the same side; round the two
    -- ends always, so there is always a way. The cut runs out to sea, where a point beside it would
    -- add 60 km. On land it is 14 at most.
    v_extra := v_extra + LEAST(15000, GREATEST(0, LEAST(
      CASE WHEN public._leg_crosses(v_from, c_head, c_shore) = public._leg_crosses(v_to, c_head, c_shore) THEN v_from_head + v_to_head END,
      CASE WHEN public._leg_crosses(v_from, c_junct, c_cut) = public._leg_crosses(v_to, c_junct, c_cut) THEN v_from_junct + v_to_junct END,
      v_from_head + c_between + v_to_junct,
      v_from_junct + c_between + v_to_head
    ) - ST_Length(ST_MakeLine(v_from, v_to)::geography)));
  END LOOP;
  RETURN v_straight + v_extra;
EXCEPTION WHEN OTHERS THEN
  -- A point the geometry cannot read keeps the price it had: an error here would leave the
  -- stops of a ride without a charge.
  RETURN v_straight;
END;
$function$;

-- ── 2. The rule each ride was requested with ──
CREATE OR REPLACE FUNCTION public._stops_around_bay_on()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00829: the switch of the routes by vehicle (TG-89). No row is off.
  SELECT EXISTS (SELECT 1 FROM public.feature_flags f WHERE f.key = 'vehicle_routes_enabled' AND f.value);
$function$;

-- The quote runs as the client (preview_stops_surcharge is SECURITY INVOKER, also before signing
-- in), so the clients execute the three. They read nothing but the switch, which is public.
REVOKE ALL ON FUNCTION public._leg_crosses(geometry, geometry, geometry) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._vehicle_path_m(text, geometry) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._stops_around_bay_on() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._leg_crosses(geometry, geometry, geometry) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._vehicle_path_m(text, geometry) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._stops_around_bay_on() TO anon, authenticated, service_role;

-- In two steps: a column added with this default would be filled for the rides there are.
ALTER TABLE public.ride_pricing_snapshots ADD COLUMN IF NOT EXISTS stops_around_bay boolean;
ALTER TABLE public.ride_pricing_snapshots ALTER COLUMN stops_around_bay SET DEFAULT public._stops_around_bay_on();
COMMENT ON COLUMN public.ride_pricing_snapshots.stops_around_bay IS
  '00829: vehicle_routes_enabled when the ride was requested. The surcharge of its stops keeps that rule (_waypoint_pricing). It means something only in the estimate row.';

-- ── 3. The charge ──
CREATE OR REPLACE FUNCTION public._waypoint_pricing(p_ride_id uuid, p_extra_lat double precision DEFAULT NULL::double precision, p_extra_lng double precision DEFAULT NULL::double precision)
 RETURNS TABLE(path_road_m integer, extra_road_m integer, surcharge_cup integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride       rides%ROWTYPE;
  v_direct_m   numeric;
  v_path_m     numeric;
  v_extra_road numeric;
  v_per_km     numeric;
  v_surge      numeric;
  v_around     text;  -- 00829: the service, when its legs go round the bay
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, 0, 0; RETURN;
  END IF;

  v_surge := COALESCE(NULLIF(v_ride.surge_multiplier, 0), 1.0);

  -- 00829: the rule the ride was requested with. The switch never changes the price of a
  -- ride already requested (this runs again when the driver marks a stop).
  SELECT v_ride.service_type INTO v_around
  FROM ride_pricing_snapshots s
  WHERE s.ride_id = p_ride_id AND s.snapshot_type = 'estimate' AND s.stops_around_bay
  LIMIT 1;

  v_direct_m := public._vehicle_path_m(v_around,
    ST_MakeLine(v_ride.pickup_location::geometry, v_ride.dropoff_location::geometry));

  WITH pts AS (
    SELECT v_ride.pickup_location::geometry AS geom, 0 AS ord
    UNION ALL
    SELECT w.location::geometry, w.sort_order + 1
      FROM ride_waypoints w WHERE w.ride_id = p_ride_id
    UNION ALL
    SELECT ST_SetSRID(ST_MakePoint(p_extra_lng, p_extra_lat), 4326), 9000
      WHERE p_extra_lat IS NOT NULL AND p_extra_lng IS NOT NULL
    UNION ALL
    SELECT v_ride.dropoff_location::geometry, 9999
  )
  SELECT public._vehicle_path_m(v_around, ST_MakeLine(geom ORDER BY ord)) INTO v_path_m FROM pts;

  IF v_path_m IS NULL THEN
    RETURN QUERY SELECT 0, 0, 0; RETURN;
  END IF;

  v_extra_road := GREATEST(v_path_m - v_direct_m, 0) * 1.3;

  v_per_km := COALESCE(
    v_ride.driver_custom_rate_cup,
    (SELECT per_km_rate_cup FROM service_type_configs
       WHERE slug = v_ride.service_type LIMIT 1)  -- 00816: off or not
  );
  IF v_per_km IS NULL THEN
    RETURN QUERY SELECT ROUND(v_path_m * 1.3)::int, ROUND(v_extra_road)::int, 0; RETURN;
  END IF;

  RETURN QUERY SELECT
    ROUND(v_path_m * 1.3)::int,
    ROUND(v_extra_road)::int,
    ROUND(v_extra_road / 1000.0 * v_per_km * v_surge)::int;
END;
$function$;

-- ── 4. The quote ──
CREATE OR REPLACE FUNCTION public.preview_stops_surcharge(
  p_service_type text,
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_stops jsonb,
  p_surge numeric DEFAULT 1
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_n        integer;
  v_pickup   geometry;
  v_dropoff  geometry;
  v_direct_m numeric;
  v_path_m   numeric;
  v_extra    numeric;
  v_per_km   numeric;
  v_surge    numeric;
  v_around   text;  -- 00829: the service, when its legs go round the bay
BEGIN
  IF p_stops IS NULL OR jsonb_typeof(p_stops) <> 'array' THEN
    RETURN 0;
  END IF;
  v_n := jsonb_array_length(p_stops);
  IF v_n = 0 THEN
    RETURN 0;
  END IF;
  IF v_n > 10 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'too many stops', DETAIL = 'stops_limit';
  END IF;
  IF p_pickup_lat IS NULL OR p_pickup_lng IS NULL OR p_dropoff_lat IS NULL OR p_dropoff_lng IS NULL THEN
    RETURN 0;
  END IF;

  -- Same points _waypoint_pricing reads back from rides and ride_waypoints.
  v_pickup  := ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326);
  v_dropoff := ST_SetSRID(ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326);

  -- 00829: the ride keeps the rule it is requested with (stops_around_bay).
  IF public._stops_around_bay_on() THEN
    v_around := p_service_type;
  END IF;

  v_direct_m := public._vehicle_path_m(v_around, ST_MakeLine(v_pickup, v_dropoff));

  WITH pts AS (
    SELECT v_pickup AS geom, 0 AS ord
    UNION ALL
    SELECT ST_SetSRID(ST_MakePoint((s.value ->> 'lng')::double precision,
                                   (s.value ->> 'lat')::double precision), 4326),
           s.ordinality::int
      FROM jsonb_array_elements(p_stops) WITH ORDINALITY AS s(value, ordinality)
    UNION ALL
    SELECT v_dropoff, 9999
  )
  SELECT public._vehicle_path_m(v_around, ST_MakeLine(geom ORDER BY ord)) INTO v_path_m FROM pts;

  IF v_path_m IS NULL THEN
    RETURN 0;
  END IF;

  v_extra := GREATEST(v_path_m - v_direct_m, 0) * 1.3;

  SELECT per_km_rate_cup INTO v_per_km
  FROM service_type_configs
  WHERE slug = p_service_type AND is_active = true
  LIMIT 1;
  IF v_per_km IS NULL THEN
    RETURN 0;
  END IF;

  v_surge := LEAST(GREATEST(COALESCE(NULLIF(p_surge, 0), 1), 1), 3);

  RETURN ROUND(v_extra / 1000.0 * v_per_km * v_surge)::int;
END;
$function$;

-- ── 5. A copy pasted with CRLF leaves \r in the bodies: re-create them without it ──
DO $crlf$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_leg_crosses', '_vehicle_path_m', '_stops_around_bay_on', '_waypoint_pricing', 'preview_stops_surcharge')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;

-- ── 6. Assertions: abort the whole migration if anything did not land ──
DO $check$
DECLARE
  v_bad text;
  c_line constant text := 'LINESTRING\(-82\.357 [^)]*\)';
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc) || '/' || length(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('_leg_crosses',            'e1a7348695a5dfe6f3ae88464c347787/1151', false),
    ('_vehicle_path_m',         'f46d968bcb2a444a26971496ce67bed4/3321', false),
    ('_stops_around_bay_on',    'c9f1001d5418a837e340dea88e4f69dd/180', false),
    ('_waypoint_pricing',       'eb2afad8f34feef921045e2559abb58e/2033', true),
    ('preview_stops_surcharge', '924295e8345fb971d37c20c93e7d136c/2066', false)
  ) AS e(name, sig, definer)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE coalesce(md5(p.prosrc) || '/' || length(p.prosrc), '') <> e.sig OR p.prosecdef <> e.definer;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00829: unexpected function body: %', v_bad;
  END IF;

  -- The ceiling of the fare (00813) and the surcharge draw the bay with the same line.
  IF (SELECT substring(prosrc FROM c_line) FROM pg_proc WHERE oid = 'public._vehicle_path_m(text, geometry)'::regprocedure)
     IS DISTINCT FROM
     (SELECT substring(prosrc FROM c_line) FROM pg_proc WHERE oid = 'public._vehicle_bay_detour_km(text, geography, geography)'::regprocedure) THEN
    RAISE EXCEPTION '00829: the bay is not the one of 00813';
  END IF;

  IF has_function_privilege('anon', 'public._waypoint_pricing(uuid, double precision, double precision)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._waypoint_pricing(uuid, double precision, double precision)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public._leg_crosses(geometry, geometry, geometry)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public._vehicle_path_m(text, geometry)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public._stops_around_bay_on()', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.preview_stops_surcharge(text, double precision, double precision, double precision, double precision, jsonb, numeric)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.preview_stops_surcharge(text, double precision, double precision, double precision, double precision, jsonb, numeric)', 'EXECUTE') THEN
    RAISE EXCEPTION '00829: unexpected grants';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
                 WHERE d.adrelid = 'public.ride_pricing_snapshots'::regclass AND a.attname = 'stops_around_bay'
                   AND pg_get_expr(d.adbin, d.adrelid) LIKE '%\_stops\_around\_bay\_on()') THEN
    RAISE EXCEPTION '00829: a new ride would not keep the rule it was requested with';
  END IF;
END
$check$;

RESET lock_timeout;
