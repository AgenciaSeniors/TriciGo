-- 00851: the company that pays a ride is not asked about a fare that does not go up
--
-- WHY
--   Taking a stop out of a ride deletes its row of ride_waypoints, and
--   tg_recalc_fare_on_waypoint_change lowers the fare (recalc_ride_estimate_with_waypoints, 00795).
--   trg_rides_validate_corporate runs on every write of rides.estimated_fare_trc, also when it goes
--   down, and tg_rides_validate_corporate (00625, 00722) then asks again whether the company is
--   approved, the rider is an employee and the fare is under the cap per ride. If the rider left the
--   company, the company was suspended or its cap was lowered, it refused the LOWER fare, the recalc
--   swallowed that error, and the stop was gone while the company still paid its surcharge.
--   Reproduced in supabase/tests/00851. On 2026-12-25 no ride of production had been paid by a company.
--
-- WHAT
--   The rule goes in the trigger, not in the function. An UPDATE asks the company only when
--     * the company that pays, or the payment method, changes; or
--     * the fare goes up. The fare is the one the function reads: estimated_fare_trc, or
--       estimated_fare_cup when that one is 0.
--   A trigger for INSERT cannot look at OLD in its WHEN, so there are two now, over the same function:
--     trg_rides_validate_corporate         BEFORE INSERT: every rule, as before
--     trg_rides_validate_corporate_change  BEFORE UPDATE OF the same three columns, WHEN the above
--
-- WHY NOT IN THE FUNCTION
--   Its body does not change (md5 48e76f03 in production), so this goes in any order with the open
--   migrations that patch it and stop at a body they do not know: 00840 (48e76f03 -> 93ad95e3), 00847
--   (93ad95e3 -> 97fdd6c3) and 00848 (97fdd6c3 -> 2cd1ceec). What they add for an UPDATE is about a
--   change of company or of payment method, or about the balance when the fare goes up: the WHEN lets
--   all of it through. Also in any order with 00829, which does not touch this check.
--
-- 00834 GOES FIRST: WITHOUT IT THIS STOPS, WITH NOTHING CHANGED
--   Until 00834 an ADDED stop that the company refuses is saved without its surcharge. With this
--   migration alone, a rider the company no longer pays for could take a stop out (the fare goes down,
--   now) and add the same one again for free. With 00834 that second step is refused. So the first
--   check asks for the body of 00834 in tg_recalc_fare_on_waypoint_change(), run after every added stop.
--   A migration that changes that body and is applied before this one adds its md5 here, once it still
--   refuses that stop.
--   With both, a stop that adds nothing to the fare is saved: the company is not asked about it.
--
-- UNCHANGED
--   * A new ride, a higher fare, another company and another payment method: every rule and message.
--   * A company-paid ride whose fare only goes down already skipped the budget and the balance (00625).
--   * No client gains a write: the fare of a ride is written only by the server (00634), which writes
--     estimated_fare_trc and estimated_fare_cup together with the same amount (1 TRC = 1 CUP).
--
-- A later migration that adds to tg_rides_validate_corporate a rule for any other UPDATE has to widen
-- the WHEN too. One that creates trg_rides_validate_corporate again with UPDATE in it brings the
-- problem back.
--
-- IDEMPOTENT. LOCKS: SHARE ROW EXCLUSIVE on rides, for an instant; it gives up at 500 ms (55P03): run
-- it again. ROLLBACK: DROP TRIGGER trg_rides_validate_corporate_change ON public.rides, and
-- trg_rides_validate_corporate again with BEFORE INSERT OR UPDATE OF corporate_account_id,
-- payment_method, estimated_fare_trc. 00834 is not rolled back while this one is applied.
--
-- Rehearsal: supabase/tests/00851/run.sh

SET lock_timeout = '500ms';

-- An added stop that the company refuses is not saved (00834). Before anything is touched.
DO $stop$
BEGIN
  -- tgtype: 1 row, 2 before, 4 insert, 8 delete, 16 update.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
                  WHERE t.tgrelid = 'public.ride_waypoints'::regclass AND NOT t.tgisinternal
                    AND p.oid = to_regprocedure('public.tg_recalc_fare_on_waypoint_change()')
                    AND md5(replace(p.prosrc, chr(13), '')) = '261c21e49a3d5ce5928c5fef7d6d22e5'
                    AND t.tgtype & 31 = 29 AND t.tgenabled IN ('O', 'A')) THEN
    RAISE EXCEPTION '00851: apply 00834 first. Without it a stop taken out of a company ride can be added again without its surcharge. Nothing was changed';
  END IF;
END
$stop$;

-- The trigger is production's (read on 2026-12-25), or this one.
DO $guard$
BEGIN
  -- tgtype: 1 row, 2 before, 4 insert, 8 delete, 16 update. An UPDATE only of the three columns.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.rides'::regclass AND t.tgname = 'trg_rides_validate_corporate'
                    AND t.tgfoid = to_regprocedure('public.tg_rides_validate_corporate()')
                    AND t.tgqual IS NULL AND t.tgenabled = 'O'
                    AND (t.tgtype = 7 OR (t.tgtype = 23
                      AND (SELECT array_agg(a.attname::text ORDER BY a.attname COLLATE "C") FROM pg_catalog.pg_attribute a
                            WHERE a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr))
                          = ARRAY['corporate_account_id', 'estimated_fare_trc', 'payment_method']))) THEN
    RAISE EXCEPTION '00851: trg_rides_validate_corporate is missing, off or not the one expected on rides: read it again from production';
  END IF;
END
$guard$;

-- The new one first: at no moment is an UPDATE left without the check.
CREATE OR REPLACE TRIGGER trg_rides_validate_corporate_change
  BEFORE UPDATE OF corporate_account_id, payment_method, estimated_fare_trc ON public.rides
  FOR EACH ROW
  WHEN (NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
        OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
        OR COALESCE(NULLIF(NEW.estimated_fare_trc, 0), NULLIF(NEW.estimated_fare_cup, 0), 0)
           > COALESCE(NULLIF(OLD.estimated_fare_trc, 0), NULLIF(OLD.estimated_fare_cup, 0), 0))
  EXECUTE FUNCTION public.tg_rides_validate_corporate();

CREATE OR REPLACE TRIGGER trg_rides_validate_corporate
  BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate();

COMMENT ON TRIGGER trg_rides_validate_corporate_change ON public.rides IS
  '00851: the company is asked about an UPDATE only when the company or the payment method changes, or the fare goes up. A rule of tg_rides_validate_corporate() for any other UPDATE needs a wider WHEN.';
COMMENT ON FUNCTION public.tg_rides_validate_corporate() IS
  '00625, 00722: the rules of a ride paid by a company. 00851: runs on INSERT, and on an UPDATE only when the company or the payment method changes, or the fare goes up (the WHEN of trg_rides_validate_corporate_change).';

-- ── Checks. A failed one stops the migration ──
DO $check$
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_trigger t
       WHERE t.tgrelid = 'public.rides'::regclass AND t.tgenabled = 'O'
         AND t.tgfoid = 'public.tg_rides_validate_corporate()'::regprocedure
         AND ((t.tgname = 'trg_rides_validate_corporate' AND t.tgtype = 7 AND t.tgqual IS NULL)
           OR (t.tgname = 'trg_rides_validate_corporate_change' AND t.tgtype = 19 AND t.tgqual IS NOT NULL
               AND (SELECT array_agg(a.attname::text ORDER BY a.attname COLLATE "C") FROM pg_catalog.pg_attribute a
                     WHERE a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr))
                   = ARRAY['corporate_account_id', 'estimated_fare_trc', 'payment_method']))) <> 2
     OR (SELECT count(*) FROM pg_catalog.pg_trigger t
          WHERE t.tgfoid = 'public.tg_rides_validate_corporate()'::regprocedure) <> 2 THEN
    RAISE EXCEPTION '00851 check: rides does not have exactly the two checks of the company, on';
  END IF;
END
$check$;

RESET lock_timeout;
