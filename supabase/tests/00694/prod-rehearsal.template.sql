-- Rehearsal of migration 00694 (the silent keepalive nudge) against prod.
--
-- Everything runs in one DO block that always ends with an error, so the transaction rolls back and
-- prod is left as it was: the error message is the result,
--   "REHEARSAL 00694: <n> checks, <f> failures. <ms> ms | <each failure>".
-- Nothing reaches a phone: pg_net only sends what is committed. Real drivers who happen to be in a
-- heartbeat gap get nudge rows inside the block too; they roll back with everything else.
-- QA Moto (2cde9fb0…, is_test) is the driver; QA Pasajero (ebdf285e…) is the other account.
-- The block moves times back 6 minutes at a time instead of waiting.
--
-- prod-rehearsal.sql is this file with the migration pasted in; make-rehearsal.py builds it:
--   python -I supabase/tests/00694/make-rehearsal.py
-- Run prod-rehearsal.sql in the SQL Editor or through execute_sql, before applying 00694.
DO $rehearsal$
DECLARE
  c_mig_md5  constant text := '__MIGRATION_MD5__';
  v_mig      text := $mig$__MIGRATION__$mig$;
  c_qa       constant uuid := '2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f';  -- QA Moto, driver profile
  c_qa_user  constant uuid := 'defc7431-e647-4f66-972d-468416624750';  -- QA Moto, user
  c_other    constant uuid := 'ebdf285e-5016-4a86-9d52-013da2eadb25';  -- QA Pasajero
  v_t0       timestamptz := clock_timestamp();
  v_checks   integer := 0;
  v_fails    text := '';
  v_rows     integer;
  v_streak   integer;
  v_ans      boolean;
  v_loc      boolean;
  v_got      text;
  v_err      text;
  i          integer;
BEGIN
  IF md5(v_mig) <> c_mig_md5 THEN
    RAISE EXCEPTION 'REHEARSAL 00694: the migration text changed on the way (md5 %, length %)',
      md5(v_mig), length(v_mig);
  END IF;
  EXECUTE v_mig;

  -- QA Moto online, 6 minutes without a heartbeat.
  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() - interval '6 minutes'
   WHERE id = c_qa;

  -- A. The first nudge: one row, streak 1, one push queued.
  PERFORM public.nudge_stale_drivers();
  SELECT count(*), max(streak) INTO v_rows, v_streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_qa;
  v_checks := v_checks + 1;
  IF (v_rows, v_streak) IS DISTINCT FROM (1, 1) THEN
    v_fails := v_fails || format(' | A1 first nudge rows/streak %s/%s', v_rows, v_streak);
  END IF;
  SELECT count(*) INTO v_rows FROM public.cron_http_calls WHERE jobname = 'driver-keepalive' AND called_at >= now();
  v_checks := v_checks + 1;
  IF v_rows <> 1 THEN v_fails := v_fails || format(' | A2 pushes queued %s', v_rows); END IF;

  -- B. The same gap gets no second nudge.
  PERFORM public.nudge_stale_drivers();
  SELECT count(*) INTO v_rows FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_qa;
  v_checks := v_checks + 1;
  IF v_rows <> 1 THEN v_fails := v_fails || format(' | B1 same gap rows %s', v_rows); END IF;

  -- C, D. QA Moto answers without a position, six minutes pass, the cron runs again. The streak
  -- grows to 3 (driver_keepalive_max_without_location) and the fourth nudge does not go out.
  FOR i IN 2..4 LOOP
    PERFORM set_config('request.jwt.claim.sub', c_qa_user::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c_qa_user, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.driver_keepalive(c_qa, NULL, NULL);
    EXECUTE 'RESET ROLE';
    IF i = 2 THEN
      SELECT answered_at IS NOT NULL, with_location INTO v_ans, v_loc
      FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_qa ORDER BY sent_at DESC LIMIT 1;
      v_checks := v_checks + 1;
      IF (v_ans, v_loc) IS DISTINCT FROM (true, false) THEN
        v_fails := v_fails || format(' | C1 answered/with_location %s/%s', v_ans, v_loc);
      END IF;
      v_checks := v_checks + 1;
      IF (SELECT last_heartbeat_at = now() FROM public.driver_profiles WHERE id = c_qa) IS NOT TRUE THEN
        v_fails := v_fails || ' | C2 the answer did not move the heartbeat';
      END IF;
    END IF;
    UPDATE public.driver_keepalive_nudges
       SET sent_at = sent_at - interval '6 minutes', answered_at = answered_at - interval '6 minutes'
     WHERE driver_profile_id = c_qa;
    UPDATE public.driver_profiles SET last_heartbeat_at = last_heartbeat_at - interval '6 minutes' WHERE id = c_qa;
    PERFORM public.nudge_stale_drivers();
    SELECT count(*), max(streak) INTO v_rows, v_streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_qa;
    v_checks := v_checks + 1;
    IF (v_rows, v_streak) IS DISTINCT FROM (LEAST(i, 3), LEAST(i, 3)) THEN
      v_fails := v_fails || format(' | D%s rows/streak %s/%s, expected %s/%s', i, v_rows, v_streak, LEAST(i, 3), LEAST(i, 3));
    END IF;
  END LOOP;

  -- E. An answer with a position is a real heartbeat: the next gap starts the count again.
  PERFORM set_config('request.jwt.claim.sub', c_qa_user::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c_qa_user, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_got := public.driver_keepalive(c_qa, 23.1352, -82.3597)::text;
  EXECUTE 'RESET ROLE';
  v_checks := v_checks + 1;
  IF v_got IS DISTINCT FROM '{"ok": true, "with_location": true}' THEN
    v_fails := v_fails || ' | E1 answer with position returned ' || COALESCE(v_got, 'null');
  END IF;
  UPDATE public.driver_keepalive_nudges
     SET sent_at = sent_at - interval '6 minutes', answered_at = answered_at - interval '6 minutes'
   WHERE driver_profile_id = c_qa;
  UPDATE public.driver_profiles SET last_heartbeat_at = last_heartbeat_at - interval '6 minutes' WHERE id = c_qa;
  PERFORM public.nudge_stale_drivers();
  SELECT count(*), (SELECT streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_qa ORDER BY sent_at DESC LIMIT 1)
    INTO v_rows, v_streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_qa;
  v_checks := v_checks + 1;
  IF (v_rows, v_streak) IS DISTINCT FROM (4, 1) THEN
    v_fails := v_fails || format(' | E2 after a real heartbeat rows/last streak %s/%s', v_rows, v_streak);
  END IF;

  -- F. Daily cap: with a cap of 4 a new gap gets no nudge.
  UPDATE public.platform_config SET value = '4'::jsonb WHERE key = 'driver_keepalive_daily_cap';
  UPDATE public.driver_keepalive_nudges
     SET sent_at = sent_at - interval '6 minutes', answered_at = COALESCE(answered_at, now()) - interval '6 minutes'
   WHERE driver_profile_id = c_qa;
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '6 minutes' WHERE id = c_qa;
  PERFORM public.nudge_stale_drivers();
  SELECT count(*) INTO v_rows FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_qa;
  v_checks := v_checks + 1;
  IF v_rows <> 4 THEN v_fails := v_fails || format(' | F1 past the daily cap rows %s', v_rows); END IF;
  UPDATE public.platform_config SET value = '12'::jsonb WHERE key = 'driver_keepalive_daily_cap';

  -- G. Switched off: nothing.
  UPDATE public.platform_config SET value = 'false'::jsonb WHERE key = 'driver_keepalive_enabled';
  v_checks := v_checks + 1;
  IF public.nudge_stale_drivers() <> 0 THEN v_fails := v_fails || ' | G1 switched off still nudged'; END IF;
  UPDATE public.platform_config SET value = 'true'::jsonb WHERE key = 'driver_keepalive_enabled';

  -- H. Another account cannot answer for QA Moto.
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', c_other::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', c_other, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.driver_keepalive(c_qa, NULL, NULL);
    v_err := 'allowed';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  EXECUTE 'RESET ROLE';
  v_checks := v_checks + 1;
  IF v_err IS DISTINCT FROM '42501' THEN v_fails := v_fails || ' | H1 another account answered: ' || v_err; END IF;

  -- I. A client cannot run the nudge.
  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.nudge_stale_drivers();
    v_err := 'allowed';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  EXECUTE 'RESET ROLE';
  v_checks := v_checks + 1;
  IF v_err IS DISTINCT FROM '42501' THEN v_fails := v_fails || ' | I1 a client ran the nudge: ' || v_err; END IF;

  RAISE EXCEPTION 'REHEARSAL 00694: % checks, % failures. % ms%',
    v_checks, (length(v_fails) - length(replace(v_fails, ' | ', ''))) / 3,
    round(extract(epoch FROM clock_timestamp() - v_t0) * 1000), v_fails;
END
$rehearsal$;
