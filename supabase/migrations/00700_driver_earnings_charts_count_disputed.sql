-- 00700_driver_earnings_charts_count_disputed.sql
--
-- The two charts of the driver's earnings screen count a disputed trip.
--
-- Opening a dispute moves a completed ride to 'disputed' (disputeService.
-- createDispute), and resolving it moves it back to 'completed'. A disputed ride
-- was paid when it completed: process_dispute_refund refunds the rider from
-- platform_revenue and never touches the driver's wallet, and nothing changes
-- completed_at or the final pricing snapshot. The driver app already counts it in
-- its history and its earnings totals, but these two functions still asked for
-- status = 'completed', so the trip dropped out of the charts while the dispute
-- was open:
--
--   get_driver_earnings_by_zone     "Ganancias por zona"
--   get_driver_peak_hours_personal  "Tus horas pico"
--
-- Both now count 'completed' and 'disputed'. Each one already filters on
-- completed_at, so a ride that went to 'disputed' before completing
-- (valid_transitions still allows in_progress and arrived_at_destination ->
-- disputed; no ride ever did it) was never charged and stays out. On
-- 2026-11-23 there were no disputed rides and formal_disputes_enabled was off:
-- nothing that is shown today changes.
--
-- Patched in place from the live bodies, one guarded replacement each: a body
-- that is neither the expected one nor the patched one stops the migration.
-- CREATE OR REPLACE keeps the owner, the grants, SECURITY DEFINER and the
-- search_path. Re-running it is a no-op. A copy with Windows line ends patches
-- the same text, without carriage returns.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.patch_earnings_fn(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                                     p_from text, p_to text)
RETURNS text
LANGUAGE plpgsql
AS $f$
DECLARE
  v_from text := replace(p_from, chr(13), '');
  v_to   text := replace(p_to, chr(13), '');
  v_md5  text;
  v_src  text;
  v_def  text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN 'already';
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00700: % has an unknown body (md5 %), expected %', p_fn, v_md5, p_old_md5;
  END IF;
  IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00700: % does not contain the text to replace exactly once', p_fn;
  END IF;
  v_def := pg_get_functiondef(p_fn);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00700: the definition of % does not contain the text exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00700: % ended with md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
  RETURN 'patched';
END
$f$;

-- 1. get_driver_earnings_by_zone
SELECT pg_temp.patch_earnings_fn(
  'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)'::regprocedure,
  '6f18fb162ac4b8f1e1be7dc9ae6ee1d9', '646ea034f688a65c9140a3233ba18e21',
$from1$    AND r.status = 'completed'
$from1$,
$to1$    -- 00700: a disputed ride is a completed one under review; completed_at keeps out one that never completed.
    AND r.status IN ('completed', 'disputed')
$to1$);

-- 2. get_driver_peak_hours_personal
SELECT pg_temp.patch_earnings_fn(
  'public.get_driver_peak_hours_personal(uuid, integer)'::regprocedure,
  'e8821bc448a3384eaac2ec5d1c6b4d1b', '5a078920701b1ed09da794cbc3d4e1c2',
$from2$    AND status = 'completed'
$from2$,
$to2$    -- 00700: a disputed ride is a completed one under review; completed_at keeps out one that never completed.
    AND status IN ('completed', 'disputed')
$to2$);

-- Checks: the bodies, and that nothing else of the two functions changed.
DO $check$
DECLARE
  r record;
  v_md5 text;
  v_len integer;
  v_secdef boolean;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)', '646ea034f688a65c9140a3233ba18e21', 1070, true),
    ('public.get_driver_peak_hours_personal(uuid, integer)', '5a078920701b1ed09da794cbc3d4e1c2', 649, false)
  ) AS t(sig, md5, len, secdef)
  LOOP
    SELECT md5(prosrc), length(prosrc), prosecdef INTO v_md5, v_len, v_secdef
      FROM pg_proc WHERE oid = r.sig::regprocedure;
    IF v_md5 IS DISTINCT FROM r.md5 OR v_len IS DISTINCT FROM r.len THEN
      RAISE EXCEPTION '00700 check: % is %/% instead of %/%', r.sig, v_md5, v_len, r.md5, r.len;
    END IF;
    IF v_secdef IS DISTINCT FROM r.secdef THEN
      RAISE EXCEPTION '00700 check: % changed SECURITY DEFINER to %', r.sig, v_secdef;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION '00700 check: the grants of get_driver_earnings_by_zone changed';
  END IF;
END
$check$;

DROP FUNCTION pg_temp.patch_earnings_fn(regprocedure, text, text, text, text);
