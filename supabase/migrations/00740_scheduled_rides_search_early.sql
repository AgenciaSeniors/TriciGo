-- ============================================================
-- 00740 — scheduled rides look for a driver 20 minutes before their hour (TG-90)
--
-- WHY
--   00739 opens the search of a scheduled ride at its hour exactly. Then the driver arrives after
--   the hour and the rider waits. Eduardo chose (2026-12-11) to open it 20 minutes early, and to
--   keep the limits of 30 minutes and 7 days ahead.
--   A driver who arrives early must not cost the rider anything for it. Two things counted from the
--   driver's arrival, so an arrival before the hour would have:
--     * the waiting charge (_wait_charge_for: 5 free minutes, then 79 to 314 CUP a minute, at most
--       20 minutes), and
--     * the verified no-show of 00726 (_driver_cancellation_assess: 5 minutes after the arrival the
--       driver can cancel as "pasajero no apareció" without it counting against them).
--
-- WHAT
--   * _ride_wait_starts_at(ride): when the wait starts. For a scheduled ride, the later of the
--     arrival and the agreed hour; otherwise the arrival. NULL without an arrival.
--   * The three callers of _wait_charge_for (calculate_wait_charge, which complete_ride_and_pay
--     uses; _active_ride_charge_preview and admin_advance_active_ride, support's) and the no-show
--     of _driver_cancellation_assess count from it. _wait_charge_for does not change. A ride asked
--     for now gives the same as before.
--   * scheduled_search_lead_min goes from 0 to 20. A value someone set in the panel stays.
--
-- Needs 00739 (the lead setting and the opening) and 00726 (the verified no-show) applied: it stops
-- without either, before changing anything. The driver app shows the wait and the no-show button
-- from the same moment (waitStartsAt, @tricigo/utils); an installed app shows them from the arrival
-- until it updates, and the server charges from the agreed hour from the first day.
-- A later migration that redefines a patched function keeps its "-- 00740" line.
-- Rehearsal: supabase/tests/00740/run.sh
-- ============================================================

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regprocedure('public._ride_search_open(public.rides)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'scheduled_search_lead_min') THEN
    RAISE EXCEPTION '00740 needs 00739 applied first: there is no search lead to raise';
  END IF;
  IF to_regprocedure('public._driver_cancellation_assess(public.rides,text)') IS NULL THEN
    RAISE EXCEPTION '00740 needs 00726 applied first: without it a no-show is not verified, and the agreed hour could not be protected there';
  END IF;
END
$pre$;

-- 1. When the wait starts. ---------------------------------------------------
CREATE OR REPLACE FUNCTION public._ride_wait_starts_at(p_ride public.rides)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT CASE WHEN p_ride.driver_arrived_at IS NULL THEN NULL WHEN COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL THEN GREATEST(p_ride.driver_arrived_at, p_ride.scheduled_at) ELSE p_ride.driver_arrived_at END $fn$;

COMMENT ON FUNCTION public._ride_wait_starts_at(public.rides) IS
  '00740: when the rider starts to wait for the driver. A scheduled ride: the later of the arrival and the agreed hour. NULL without an arrival.';
REVOKE ALL ON FUNCTION public._ride_wait_starts_at(public.rides) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_wait_starts_at(public.rides) TO service_role;

-- 2. The live functions, patched in place. -----------------------------------
-- Every text in p_olds must be there exactly once; the result must have p_new_md5. Carriage returns are
-- left out: 00726 does not strip them, and a copy pasted from Windows in the SQL Editor has them.
CREATE OR REPLACE FUNCTION pg_temp.m00740_patch(p_fn text, p_old_md5 text, p_new_md5 text, p_olds text[], p_news text[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_oid oid := to_regprocedure(p_fn);
  v_md5 text;
  v_def text;
  i     integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00740: % is missing', p_fn;
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new_md5 THEN
    RETURN;  -- already patched
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00740: % has a body this migration does not know (md5 %, expected %)', p_fn, v_md5, p_old_md5;
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  FOR i IN 1 .. array_length(p_olds, 1) LOOP
    IF (length(v_def) - length(replace(v_def, p_olds[i], ''))) / length(p_olds[i]) <> 1 THEN
      RAISE EXCEPTION '00740: % does not have text % exactly once', p_fn, i;
    END IF;
    v_def := replace(v_def, p_olds[i], p_news[i]);
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00740: % was patched to md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
END
$function$;

-- The charge at the end of the trip (complete_ride_and_pay calls it).
SELECT pg_temp.m00740_patch('public.calculate_wait_charge(uuid)',
  'dcf518cffa45073e26fbd84833776bc5', 'ab75e746d02c241fa12daeddf8bd922b',
  ARRAY[E'_wait_charge_for(v_ride.service_type, v_ride.driver_arrived_at, v_ride.pickup_at);\n'],
  ARRAY[E'_wait_charge_for(v_ride.service_type, public._ride_wait_starts_at(v_ride), v_ride.pickup_at);  -- 00740\n']);

-- What support sees before acting, and the step it marks.
SELECT pg_temp.m00740_patch('public._active_ride_charge_preview(public.rides,timestamptz)',
  '967c581fec575a08b19ff76bbcf88da8', '6e9a8ffad3f2eda7b7fa1bf93699fd3a',
  ARRAY[E'_wait_charge_for(p_ride.service_type, p_ride.driver_arrived_at, p_pickup_at);\n'],
  ARRAY[E'_wait_charge_for(p_ride.service_type, public._ride_wait_starts_at(p_ride), p_pickup_at);  -- 00740\n']);
SELECT pg_temp.m00740_patch('public.admin_advance_active_ride(uuid,text,uuid,text)',
  '1bd366aeeb295f65c3be1a34d6dc510f', '3b7ca01197882361e052d1476643ac85',
  ARRAY[E'_wait_charge_for(v_new.service_type, v_new.driver_arrived_at, v_new.pickup_at);\n'],
  ARRAY[E'_wait_charge_for(v_new.service_type, public._ride_wait_starts_at(v_new), v_new.pickup_at);  -- 00740\n']);

-- The verified no-show (00726): 5 minutes of waiting, not of being there before the hour. And when that
-- verdict changes, which the driver's cancel sheet asks again at.
SELECT pg_temp.m00740_patch('public._driver_cancellation_assess(public.rides,text)',
  '84fd2239cb4fc21674707b8c50c50d5d', 'd6ecba7e7ee666efdd22d08ebd62a946',
  ARRAY[E'      AND p_ride.driver_arrived_at <= now() - make_interval(secs => v_wait_s)\n',
        E'        AND p_ride.driver_arrived_at > now() - make_interval(secs => v_wait_s) THEN\n    v_changes_at := p_ride.driver_arrived_at + make_interval(secs => v_wait_s);\n'],
  ARRAY[E'      AND public._ride_wait_starts_at(p_ride) <= now() - make_interval(secs => v_wait_s)  -- 00740\n',
        E'        AND public._ride_wait_starts_at(p_ride) > now() - make_interval(secs => v_wait_s) THEN  -- 00740\n    v_changes_at := public._ride_wait_starts_at(p_ride) + make_interval(secs => v_wait_s);\n']);

-- 3. The lead. ----------------------------------------------------------------
UPDATE public.platform_config SET value = '20'::jsonb
 WHERE key = 'scheduled_search_lead_min' AND value IN ('0'::jsonb, '"0"'::jsonb);

-- 4. Checks. ------------------------------------------------------------------
DO $check$
BEGIN
  IF has_function_privilege('anon', 'public._ride_wait_starts_at(public.rides)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._ride_wait_starts_at(public.rides)', 'EXECUTE') THEN
    RAISE EXCEPTION '00740: a client can execute _ride_wait_starts_at';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace
                AND p.prosrc ~ '_wait_charge_for\(\s*[a-z_]+\.service_type,\s*[a-z_]+\.driver_arrived_at') THEN
    RAISE EXCEPTION '00740: a function still charges the wait from the arrival';
  END IF;
END
$check$;
