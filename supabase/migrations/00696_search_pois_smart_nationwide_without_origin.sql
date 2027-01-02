-- 00696 — search_pois_smart: no origin, or an origin outside Cuba, searches the whole country
--
-- QA R5-07 (2026-11-21). search_pois_smart returned nothing without an origin
-- (`IF lat IS NULL OR lng IS NULL THEN RETURN`), and an origin outside Cuba (a relative
-- booking from abroad, a phone whose GPS is abroad) filtered every POI out with the 30 km
-- radius the apps send. Measured in production: 'capitolio' gave 0 rows from Paraguay and
-- with NULL, 10 from Havana. Riders who denied the location permission never saw a single
-- cuba_pois row.
--
-- Now an origin that is NULL, not a number, or outside the search stack's Cuba bbox
-- (lat 19.3..23.7, lng -85.2..-73.8: the box of search-places-google's post-fetch check and
-- of the dispatch geofence, 00526) is a nationwide search: no distance filter, no distance
-- term in the score, distance_m NULL. With an origin inside Cuba nothing changes (A/B in
-- production on 24 queries from Havana and Santiago: same ids in the same order).
--
-- The national branch skips ST_DWithin instead of widening the radius: a 1,000 km radius
-- from the centre of Cuba covers every active row, but cost 4-7 s for 'ca' and 'c' (a
-- geography distance per candidate). Skipping it: 65 ms at most.
--
-- In-place patch of the live body (the body of 00583, unchanged since): refuses any other
-- body, and is a no-op on the patched one.

DO $patch$
DECLARE
  c_fn       CONSTANT regprocedure := 'public.search_pois_smart(text,double precision,double precision,integer,integer)'::regprocedure;
  c_old_md5  CONSTANT text := '4591699c68d717c5cccd9ad11cebb447';
  c_new_md5  CONSTANT text := '35df27580333180ed2b64ee34d5449b8';
  v_from     text[] := ARRAY[
    E'  v_origin           geography;\n',
    E'  v_origin := ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography;\n',
    E'  IF lat IS NULL OR lng IS NULL THEN RETURN; END IF;   -- live behaviour: no proximity → no rows\n',
    'AND ST_DWithin(p.location, v_origin, radius_m)',
    E'        + LEAST(s.distance_m / 1000.0, 30)\n'];
  v_to       text[] := ARRAY[
    E'  v_origin           geography;\n  v_national         BOOLEAN;\n',
    E'  IF NOT v_national THEN\n    v_origin := ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography;\n  END IF;\n',
    E'  v_national := lat IS NULL OR lng IS NULL\n                OR NOT (lat BETWEEN 19.3 AND 23.7 AND lng BETWEEN -85.2 AND -73.8);\n',
    'AND (v_national OR ST_DWithin(p.location, v_origin, radius_m))',
    E'        + COALESCE(LEAST(s.distance_m / 1000.0, 30), 0)\n'];
  v_want     int[] := ARRAY[1, 1, 1, 2, 1];
  v_src      text;
  v_def      text;
  v_n        int;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_fn;
  IF md5(v_src) = c_new_md5 THEN
    RAISE NOTICE '00696: search_pois_smart is already patched';
    RETURN;
  END IF;
  IF md5(v_src) <> c_old_md5 THEN
    RAISE EXCEPTION '00696: search_pois_smart body drifted (md5 %), refusing to patch', md5(v_src);
  END IF;

  v_def := pg_get_functiondef(c_fn);
  FOR i IN 1 .. array_length(v_from, 1) LOOP
    v_n := (length(v_src) - length(replace(v_src, v_from[i], ''))) / length(v_from[i]);
    IF v_n <> v_want[i] THEN
      RAISE EXCEPTION '00696: patch target % found % times, expected %', i, v_n, v_want[i];
    END IF;
    v_def := replace(v_def, v_from[i], v_to[i]);
  END LOOP;
  EXECUTE v_def;

  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_fn;
  IF md5(v_src) <> c_new_md5 THEN
    RAISE EXCEPTION '00696: patched body has md5 %, expected %', md5(v_src), c_new_md5;
  END IF;
END
$patch$;

-- CREATE succeeding proves nothing for plpgsql: run both modes once.
DO $check$
BEGIN
  PERFORM count(*) FROM public.search_pois_smart('capitolio', NULL, NULL, 30000, 3);
  PERFORM count(*) FROM public.search_pois_smart('capitolio', -25.4572, -54.5894, 30000, 3);
  PERFORM count(*) FROM public.search_pois_smart('capitolio', 23.1352, -82.3597, 30000, 3);
  IF NOT has_function_privilege('anon', 'public.search_pois_smart(text,double precision,double precision,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00696: anon lost EXECUTE on search_pois_smart';
  END IF;
END
$check$;
