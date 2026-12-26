-- 00834: a stop the company cannot pay is refused, not saved for free
--
-- WHY
--   A stop written in ride_waypoints fires tg_recalc_fare_on_waypoint_change (00341), which raises
--   the fare of the ride and swallows every error, so that a failed recalc never stops a live ride.
--   When a company pays the ride, the higher estimated_fare_trc goes through
--   tg_rides_validate_corporate (00625, 00722). If it refuses it (the cap per ride, the monthly
--   budget, the balance, a rider who is no longer an employee, a company that is no longer
--   approved), that refusal was swallowed too: the stop stayed, the fare did not move, and the
--   driver drove the detour without being paid. The rider had just been shown the higher total.
--   Reproduced in supabase/tests/00834. Production has had no ride paid by a company yet.
--
-- WHAT
--   Only when a stop is ADDED, and only for a refusal of the company (P0001 with a DETAIL that
--   starts with corporate_, as every refusal of tg_rides_validate_corporate): the trigger raises
--   it again, so the stop is not saved. The DETAIL is kept, for the apps, and the MESSAGE is a
--   sentence for the rider: "No se puede agregar la parada. Con ella, el viaje cuesta 3500 CUP y la
--   empresa paga hasta 3000 CUP por viaje."
--
--   In a booking (create_ride_with_stops, create_ride_with_delivery) the ride and its stops are one
--   transaction, so nothing is created: createRide checks the cap and the budget with the stops
--   before, but not the balance nor what the company's rides under way already take of the budget.
--
--   The company is asked again whatever the stop costs: if it lowered its cap under what the ride
--   already cost, or the rider left the company, a stop on the way is refused too.
--
-- UNCHANGED
--   * Any other error of the recalc: a WARNING, and the stop is saved.
--   * An UPDATE: the driver marking a stop as reached or left is never stopped, whatever the company
--     says by then.
--   * A DELETE: the stop is removed even if the company refuses the ride. The fare then keeps that
--     stop's surcharge, as before.
--
-- OLDER APPS
--   Up to 1.8.1 the app shows its general "could not add the stop" on a ride in progress. It sends a
--   booking's stops in a second request and ignores its error, but it has no way to choose a company
--   (nothing calls setCorporateAccount): company rides are booked on the web, which sends the ride
--   and its stops together.
--
-- A later migration that redefines tg_recalc_fare_on_waypoint_change starts from this body and keeps
-- the lines marked 00834. In any order with 00829, which changes _waypoint_pricing, and with 00840 and
-- 00847, which change tg_rides_validate_corporate; to go before vehicle_routes_enabled is turned on.
--
-- IDEMPOTENT. LOCKS: none on a table. ROLLBACK: the body of 00341 as in
-- supabase/tests/00834/live-bodies.sql (md5 dee7178b).
--
-- Rehearsal: supabase/tests/00834/run.sh

-- The live body is production's (read on 2026-12-25), or this one.
DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5 FROM pg_catalog.pg_proc p
   WHERE p.oid = to_regprocedure('public.tg_recalc_fare_on_waypoint_change()');
  IF v_md5 IS NULL OR v_md5 NOT IN ('dee7178bdff433ee931ba8bcc90b45fb', '261c21e49a3d5ce5928c5fef7d6d22e5') THEN
    RAISE EXCEPTION '00834: tg_recalc_fare_on_waypoint_change() is missing or has an unknown body (md5 %): start again from the live one', v_md5;
  END IF;
END
$guard$;

-- replace(): pasted from Windows into the SQL Editor, the body arrives with carriage returns.
DO $install$
BEGIN
  EXECUTE replace($def$CREATE OR REPLACE FUNCTION public.tg_recalc_fare_on_waypoint_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride_id uuid;
  v_detail  text;  -- 00834
BEGIN
  v_ride_id := COALESCE(NEW.ride_id, OLD.ride_id);
  PERFORM public.recalc_ride_estimate_with_waypoints(v_ride_id);
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  -- 00834: the company that pays the ride refuses the fare with this stop
  -- (tg_rides_validate_corporate). The stop is not saved: it would be driven for free.
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF TG_OP = 'INSERT' AND SQLSTATE = 'P0001' AND starts_with(v_detail, 'corporate_') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No se puede agregar la parada. '
                || regexp_replace(SQLERRM, '^El viaje cuesta ', 'Con ella, el viaje cuesta '),
      DETAIL = v_detail;
  END IF;
  -- Anything else never stops a live ride.
  RAISE WARNING 'tg_recalc_fare_on_waypoint_change failed for ride %: % %',
    v_ride_id, SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$$def$, chr(13), '');
END
$install$;

COMMENT ON FUNCTION public.tg_recalc_fare_on_waypoint_change() IS
  '00341, 00834: keeps the fare of a ride in step with its stops. An error never stops the ride, except when a stop is added and the company that pays refuses the fare (DETAIL corporate_*): that stop is not saved.';

-- ── Checks. A failed one stops the migration ──
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
                  WHERE p.oid = 'public.tg_recalc_fare_on_waypoint_change()'::regprocedure
                    AND md5(p.prosrc) = '261c21e49a3d5ce5928c5fef7d6d22e5' AND p.prosecdef
                    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                    AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION '00834 check: tg_recalc_fare_on_waypoint_change() does not have the rehearsed body, is not SECURITY DEFINER or can be called by a client';
  END IF;
  -- tgtype: 1 row, 2 before, 4 insert, 8 delete, 16 update.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.ride_waypoints'::regclass AND NOT t.tgisinternal
                    AND t.tgfoid = 'public.tg_recalc_fare_on_waypoint_change()'::regprocedure
                    AND t.tgtype & 31 = 29 AND t.tgenabled IN ('O', 'A')) THEN
    RAISE EXCEPTION '00834 check: the fare is not recalculated after every change of a stop';
  END IF;
END
$check$;
