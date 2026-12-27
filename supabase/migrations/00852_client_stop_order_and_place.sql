-- 00852: a stop a client adds goes after the others, and inside Cuba
--
-- WHY
--   The surcharge of a stop is measured on the line pickup, stops by sort_order, dropoff
--   (_waypoint_pricing, 00386). tg_ride_waypoints_client_guard (00655, 00814) looked at who adds the
--   stop, when, and how many there are, but not at its sort_order nor its location. The apps send
--   good ones; a request sent without the app could carry values that the line cannot use. The recalc
--   then failed, or measured another trip, and as an error of the recalc never stops a live ride
--   (00341) the stop was saved without its surcharge: the driver drove it for free. Reproduced in
--   supabase/tests/00852. On 2026-12-25 the 27 stops of production all meet the rule below.
--
-- WHAT
--   On an INSERT by a client, the guard refuses (P0001):
--     * a sort_order that is not from 0 to 99, or not above that of the ride's other stops. The apps
--       send 1, 2, 3, always the last one plus one. DETAIL waypoint_order.
--     * a location with no coordinates, or outside the box 19.3..23.7 / -85.2..-73.8, the one the
--       dispatch uses (00526), wider than the one of the apps. DETAIL waypoint_place.
--   In a booking (create_ride_with_stops, create_ride_with_delivery) a refused stop undoes it all.
--
-- UNCHANGED: every other rule of the guard, updates and deletes, the stops that exist, and admins,
-- support, cron, the service role and SQL sessions, which the guard lets through.
--
-- NOT HERE: only the stop is checked. The two ends of the ride are on the same line, and rides does
-- not check their place on the server (as before).
--
-- A repeated number is now refused (it can be sent again) instead of saved: two stops added at the
-- same moment, both read as "the next one is 1", or app 1.8.1 when its read of the stops failed.
--
-- BODY: patched from the live one (md5 7435438c, read in production on 2026-12-25); any other body
-- stops the migration. A later migration that redefines it keeps the lines marked 00852. In any order
-- with 00829, 00834, 00848 and 00851, which do not touch it.
--
-- IDEMPOTENT. LOCKS: none on a table. ROLLBACK: the body in supabase/tests/00834/live-bodies.sql.
--
-- Rehearsal: supabase/tests/00852/run.sh

DO $patch$
DECLARE
  v_proc regprocedure := to_regprocedure('public.tg_ride_waypoints_client_guard()');
  c_live constant text := '7435438c4d001ff9e089b1a036b928a0';
  c_own  constant text := 'b57221ed2c68100d9053cc0689bd6220';
  v_md5  text;
  v_def  text;
  v_pair text[];
  -- What is replaced, and with what.
  c_pairs constant text[] := ARRAY[
    ARRAY[$a$  v_count int;
$a$, $b$  v_count int;
  v_last int;  -- 00852
$b$],
    ARRAY[$a$    SELECT count(*) INTO v_count FROM public.ride_waypoints WHERE ride_id = NEW.ride_id;
$a$, $b$    SELECT count(*), max(sort_order) INTO v_count, v_last  -- 00852: and the last one
      FROM public.ride_waypoints WHERE ride_id = NEW.ride_id;
$b$],
    ARRAY[$a$    NEW.arrived_at := NULL;
$a$, $b$    -- 00852: the surcharge is measured on the line through the stops, in this order. IS NOT TRUE:
    -- an empty point has no coordinates (NULL), and NaN is above any number.
    IF (NEW.sort_order BETWEEN 0 AND 99 AND NEW.sort_order > coalesce(v_last, -1)) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Las paradas de este viaje cambiaron. Inténtalo de nuevo.',
        DETAIL = 'waypoint_order';
    END IF;
    IF (public.ST_Y(NEW.location::public.geometry) BETWEEN 19.3 AND 23.7
        AND public.ST_X(NEW.location::public.geometry) BETWEEN -85.2 AND -73.8) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'La parada tiene que estar en Cuba.',
        DETAIL = 'waypoint_place';
    END IF;
    NEW.arrived_at := NULL;
$b$]];
BEGIN
  IF v_proc IS NULL THEN
    RAISE EXCEPTION '00852: tg_ride_waypoints_client_guard() is missing (00655)';
  END IF;
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5 FROM pg_catalog.pg_proc p WHERE p.oid = v_proc;
  IF v_md5 NOT IN (c_live, c_own) THEN
    RAISE EXCEPTION '00852: tg_ride_waypoints_client_guard() has an unknown body (md5 %): start again from the live one', v_md5;
  END IF;
  -- Without carriage returns, whatever the line endings of this file or of the live body.
  v_def := replace(pg_get_functiondef(v_proc), chr(13), '');
  IF v_md5 = c_live THEN
    FOREACH v_pair SLICE 1 IN ARRAY c_pairs LOOP
      v_pair := ARRAY[replace(v_pair[1], chr(13), ''), replace(v_pair[2], chr(13), '')];
      IF (length(v_def) - length(replace(v_def, v_pair[1], ''))) / length(v_pair[1]) <> 1 THEN
        RAISE EXCEPTION '00852: anchor not found exactly once in tg_ride_waypoints_client_guard(): %', v_pair[1];
      END IF;
      v_def := replace(v_def, v_pair[1], v_pair[2]);
    END LOOP;
  END IF;
  EXECUTE v_def;
END
$patch$;

-- ── Checks. A failed one stops the migration ──
DO $check$
BEGIN
  -- SECURITY INVOKER: as SECURITY DEFINER, current_user would be the owner and the guard would never act.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
                  WHERE p.oid = 'public.tg_ride_waypoints_client_guard()'::regprocedure
                    AND md5(p.prosrc) = 'b57221ed2c68100d9053cc0689bd6220' AND NOT p.prosecdef
                    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                    AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION '00852 check: tg_ride_waypoints_client_guard() does not have the rehearsed body, is SECURITY DEFINER or can be called by a client';
  END IF;
  -- tgtype: 1 row, 2 before, 4 insert, 8 delete, 16 update.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.ride_waypoints'::regclass AND NOT t.tgisinternal
                    AND t.tgfoid = 'public.tg_ride_waypoints_client_guard()'::regprocedure
                    AND t.tgtype & 31 = 31 AND t.tgqual IS NULL AND t.tgenabled IN ('O', 'A')) THEN
    RAISE EXCEPTION '00852 check: tg_ride_waypoints_client_guard() does not guard insert, update and delete of ride_waypoints';
  END IF;
END
$check$;
