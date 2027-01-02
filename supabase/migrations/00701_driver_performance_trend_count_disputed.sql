-- 00701_driver_performance_trend_count_disputed.sql
--
-- The performance trend of the driver counts a disputed trip as completed.
--
-- get_driver_performance_trend feeds the 30-day sparklines of the driver's
-- /profile/performance screen: completed, canceled and accepted trips per day.
-- Its completed series asked for status = 'completed', so a trip dropped out of
-- its day while the rider had a dispute open on it, and the cancellation rate the
-- screen draws (canceled / (completed + canceled)) went up: a day with one
-- completed and one canceled trip read 100 % instead of 50 %.
--
-- Opening a dispute moves a completed ride to 'disputed', and resolving it moves
-- it back to 'completed'; a disputed ride was charged when it completed, and
-- nothing changes its completed_at. The completed series now counts 'completed'
-- and 'disputed'. It already filters completed_at IS NOT NULL, so a ride that
-- went to 'disputed' before completing (valid_transitions still allows
-- in_progress and arrived_at_destination -> disputed; no ride ever did it) stays
-- out. The canceled and accepted series do not change. Same change as 00700 for
-- the earnings charts. On 2026-11-23 there were no disputed rides and
-- formal_disputes_enabled was off: nothing that is shown today changes.
--
-- Patched in place from the live body, one guarded replacement: a body that is
-- neither the expected one nor the patched one stops the migration. The owner,
-- the grants, the search_path and SECURITY INVOKER are read before the patch and
-- checked after it. Re-running it is a no-op. A copy with Windows line ends
-- patches the same text, without carriage returns.

SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  c_fn       constant regprocedure := 'public.get_driver_performance_trend(uuid, integer)'::regprocedure;
  c_old_md5  constant text := '6872c7206b684dddc0d64b2e66f89c40';
  c_new_md5  constant text := '49532a71c2fa81ccef69792862ece4be';
  c_new_len  constant integer := 2043;
  v_from     text := replace($from$        AND status = 'completed'
$from$, chr(13), '');
  v_to       text := replace($to$        -- 00701: a disputed ride is a completed one under review; completed_at keeps out one that never completed.
        AND status IN ('completed', 'disputed')
$to$, chr(13), '');
  v_md5      text;
  v_src      text;
  v_def      text;
  v_len      integer;
  v_before   text;
  v_after    text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    IF v_md5 IS DISTINCT FROM c_old_md5 THEN
      RAISE EXCEPTION '00701: % has an unknown body (md5 %), expected %', c_fn, v_md5, c_old_md5;
    END IF;
    IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
      RAISE EXCEPTION '00701: % does not contain the text to replace exactly once', c_fn;
    END IF;
    v_def := pg_get_functiondef(c_fn);
    IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
      RAISE EXCEPTION '00701: the definition of % does not contain the text exactly once', c_fn;
    END IF;
    SELECT concat_ws('|', pg_get_userbyid(proowner), proacl::text, proconfig::text, prosecdef, provolatile, lanname)
      INTO v_before FROM pg_proc JOIN pg_language l ON l.oid = prolang WHERE pg_proc.oid = c_fn;
    EXECUTE replace(v_def, v_from, v_to);
    SELECT concat_ws('|', pg_get_userbyid(proowner), proacl::text, proconfig::text, prosecdef, provolatile, lanname)
      INTO v_after FROM pg_proc JOIN pg_language l ON l.oid = prolang WHERE pg_proc.oid = c_fn;
    IF v_after IS DISTINCT FROM v_before THEN
      RAISE EXCEPTION '00701: % changed more than its body: % -> %', c_fn, v_before, v_after;
    END IF;
  END IF;

  SELECT md5(prosrc), length(prosrc) INTO v_md5, v_len FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 OR v_len IS DISTINCT FROM c_new_len THEN
    RAISE EXCEPTION '00701 check: % is %/% instead of %/%', c_fn, v_md5, v_len, c_new_md5, c_new_len;
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = c_fn) THEN
    RAISE EXCEPTION '00701 check: % must stay SECURITY INVOKER', c_fn;
  END IF;
END
$patch$;
