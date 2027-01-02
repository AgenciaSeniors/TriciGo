-- Checks of the 00694 rehearsal. Each check that does not hold inserts a row into rehearsal._t_fail.
-- Everything runs in one transaction, so now() does not move: the block moves the times back
-- 6 minutes at a time instead of waiting.
--   D = driver d2 (user d1), online 6 minutes without a heartbeat: the one that gets nudged.
--   E = online with a fresh heartbeat, F = offline, G = silent for 20 minutes (past the window).
--   O = another account (b1), A = an admin (c1).
DO $t$
DECLARE
  c_d       constant uuid := '00000000-0000-0000-0000-0000000000d2';
  c_d_user  constant uuid := '00000000-0000-0000-0000-0000000000d1';
  c_other   constant uuid := '00000000-0000-0000-0000-0000000000b1';
  c_admin   constant uuid := '00000000-0000-0000-0000-0000000000c1';
  v_rows    integer;
  v_streak  integer;
  v_ans     boolean;
  v_loc     boolean;
  v_got     jsonb;
  v_err     text;
  v_cmd     text;
  i         integer;
BEGIN
  IF to_regprocedure('public.nudge_stale_drivers()') IS NULL
     OR to_regprocedure('public.driver_keepalive(uuid,double precision,double precision)') IS NULL
     OR to_regclass('public.driver_keepalive_nudges') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T0 the migration creates driver_keepalive_nudges, nudge_stale_drivers and driver_keepalive', NULL);
    RETURN;
  END IF;

  -- A. The first run nudges D and only D, with one push to send-push for its user.
  v_rows := public.nudge_stale_drivers();
  IF v_rows <> 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('A1 the first run nudges one driver', v_rows::text);
  END IF;
  SELECT count(*), max(streak) INTO v_rows, v_streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_d;
  IF (v_rows, v_streak) IS DISTINCT FROM (1, 1) THEN
    INSERT INTO rehearsal._t_fail VALUES ('A2 D has one nudge with streak 1', format('%s/%s', v_rows, v_streak));
  END IF;
  IF (SELECT count(*) FROM public.driver_keepalive_nudges WHERE driver_profile_id <> c_d) <> 0 THEN
    INSERT INTO rehearsal._t_fail VALUES ('A3 the fresh, the offline and the long-silent drivers are not nudged', NULL);
  END IF;
  IF (SELECT count(*) FROM public.test_pushes) <> 1
     OR (SELECT label FROM public.test_pushes) IS DISTINCT FROM 'driver-keepalive'
     OR (SELECT body FROM public.test_pushes) IS DISTINCT FROM
        jsonb_build_object('user_ids', jsonb_build_array(c_d_user), 'category', 'driver_keepalive') THEN
    INSERT INTO rehearsal._t_fail VALUES ('A4 one push: label driver-keepalive, category driver_keepalive, D''s user',
      (SELECT string_agg(label || ' ' || body::text, '; ') FROM public.test_pushes));
  END IF;

  -- B. The same gap gets no second nudge.
  IF public.nudge_stale_drivers() <> 0
     OR (SELECT count(*) FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_d) <> 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('B1 no second nudge for the same gap', NULL);
  END IF;

  -- C, D. D answers without a position, six minutes pass, the cron runs again: the streak grows to 3
  -- and the fourth nudge does not go out.
  FOR i IN 2..4 LOOP
    PERFORM set_config('request.jwt.claim.sub', c_d_user::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_got := public.driver_keepalive(c_d, NULL, NULL);
    EXECUTE 'RESET ROLE';
    IF i = 2 THEN
      IF v_got IS DISTINCT FROM '{"ok": true, "with_location": false}'::jsonb THEN
        INSERT INTO rehearsal._t_fail VALUES ('C1 an answer without a position returns ok, with_location false', v_got::text);
      END IF;
      SELECT answered_at IS NOT NULL, with_location INTO v_ans, v_loc
      FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_d ORDER BY sent_at DESC LIMIT 1;
      IF (v_ans, v_loc) IS DISTINCT FROM (true, false) THEN
        INSERT INTO rehearsal._t_fail VALUES ('C2 the nudge is marked answered without a position', format('%s/%s', v_ans, v_loc));
      END IF;
      IF (SELECT last_heartbeat_at = now() FROM public.driver_profiles WHERE id = c_d) IS NOT TRUE THEN
        INSERT INTO rehearsal._t_fail VALUES ('C3 the answer writes the heartbeat', NULL);
      END IF;
      IF (SELECT count(*) FROM public.test_positions) <> 0 THEN
        INSERT INTO rehearsal._t_fail VALUES ('C4 an answer without a position writes no position', NULL);
      END IF;
    END IF;
    UPDATE public.driver_keepalive_nudges
       SET sent_at = sent_at - interval '6 minutes', answered_at = answered_at - interval '6 minutes'
     WHERE driver_profile_id = c_d;
    UPDATE public.driver_profiles SET last_heartbeat_at = last_heartbeat_at - interval '6 minutes' WHERE id = c_d;
    PERFORM public.nudge_stale_drivers();
    SELECT count(*), max(streak) INTO v_rows, v_streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_d;
    IF (v_rows, v_streak) IS DISTINCT FROM (LEAST(i, 3), LEAST(i, 3)) THEN
      INSERT INTO rehearsal._t_fail VALUES (format('D%s rows and streak after answer %s', i, i - 1),
        format('%s/%s, expected %s/%s', v_rows, v_streak, LEAST(i, 3), LEAST(i, 3)));
    END IF;
  END LOOP;

  -- E. An answer with a position writes it and starts the count again at the next gap.
  PERFORM set_config('request.jwt.claim.sub', c_d_user::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_got := public.driver_keepalive(c_d, 23.1352, -82.3597);
  EXECUTE 'RESET ROLE';
  IF v_got IS DISTINCT FROM '{"ok": true, "with_location": true}'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('E1 an answer with a position returns with_location true', v_got::text);
  END IF;
  IF (SELECT count(*) FROM public.test_positions WHERE driver_id = c_d AND latitude = 23.1352 AND longitude = -82.3597) <> 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('E2 the position goes to update_driver_position', NULL);
  END IF;
  UPDATE public.driver_keepalive_nudges
     SET sent_at = sent_at - interval '6 minutes', answered_at = answered_at - interval '6 minutes'
   WHERE driver_profile_id = c_d;
  UPDATE public.driver_profiles SET last_heartbeat_at = last_heartbeat_at - interval '6 minutes' WHERE id = c_d;
  PERFORM public.nudge_stale_drivers();
  SELECT count(*), (SELECT streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_d ORDER BY sent_at DESC LIMIT 1)
    INTO v_rows, v_streak FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_d;
  IF (v_rows, v_streak) IS DISTINCT FROM (4, 1) THEN
    INSERT INTO rehearsal._t_fail VALUES ('E3 after a real heartbeat the next nudge has streak 1', format('%s/%s', v_rows, v_streak));
  END IF;

  -- F. A position out of range (or NaN) is not a position.
  PERFORM set_config('request.jwt.claim.sub', c_d_user::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_got := public.driver_keepalive(c_d, 'NaN'::double precision, -82.3597);
  EXECUTE 'RESET ROLE';
  IF v_got->>'with_location' IS DISTINCT FROM 'false' OR (SELECT count(*) FROM public.test_positions) <> 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('F1 NaN is not written as a position', v_got::text);
  END IF;

  -- G. Daily cap: with a cap of 4 a new gap gets no nudge.
  UPDATE public.platform_config SET value = '4'::jsonb WHERE key = 'driver_keepalive_daily_cap';
  UPDATE public.driver_keepalive_nudges
     SET sent_at = sent_at - interval '6 minutes', answered_at = COALESCE(answered_at, now()) - interval '6 minutes'
   WHERE driver_profile_id = c_d;
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '6 minutes' WHERE id = c_d;
  PERFORM public.nudge_stale_drivers();
  IF (SELECT count(*) FROM public.driver_keepalive_nudges WHERE driver_profile_id = c_d) <> 4 THEN
    INSERT INTO rehearsal._t_fail VALUES ('G1 the daily cap stops the nudges', NULL);
  END IF;
  UPDATE public.platform_config SET value = '12'::jsonb WHERE key = 'driver_keepalive_daily_cap';

  -- H. Switched off: nothing.
  UPDATE public.platform_config SET value = 'false'::jsonb WHERE key = 'driver_keepalive_enabled';
  IF public.nudge_stale_drivers() <> 0 THEN
    INSERT INTO rehearsal._t_fail VALUES ('H1 driver_keepalive_enabled false stops the nudges', NULL);
  END IF;
  UPDATE public.platform_config SET value = 'true'::jsonb WHERE key = 'driver_keepalive_enabled';

  -- I. Without the service key the run fails, so the cron watchdog sees it, and leaves no nudge row.
  v_rows := (SELECT count(*) FROM public.driver_keepalive_nudges);
  BEGIN
    PERFORM set_config('test.no_key', '1', true);
    PERFORM public.nudge_stale_drivers();
    v_err := 'no error';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = PG_EXCEPTION_DETAIL;
  END;
  PERFORM set_config('test.no_key', '', true);
  IF v_err IS DISTINCT FROM 'driver_keepalive_no_service_key'
     OR (SELECT count(*) FROM public.driver_keepalive_nudges) <> v_rows THEN
    INSERT INTO rehearsal._t_fail VALUES ('I1 no service key fails the run and leaves no nudge', v_err);
  END IF;

  -- J. Another account cannot answer for D; an admin can.
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', c_other::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.driver_keepalive(c_d, NULL, NULL);
    v_err := 'allowed';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  EXECUTE 'RESET ROLE';
  IF v_err IS DISTINCT FROM '42501' THEN
    INSERT INTO rehearsal._t_fail VALUES ('J1 another account cannot answer for the driver', v_err);
  END IF;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', c_admin::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.driver_keepalive(c_d, NULL, NULL);
    v_err := 'allowed';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLSTATE;
  END;
  EXECUTE 'RESET ROLE';
  IF v_err IS DISTINCT FROM 'allowed' THEN
    INSERT INTO rehearsal._t_fail VALUES ('J2 an admin can answer for the driver', v_err);
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  -- K. Who can call and read what.
  IF has_function_privilege('anon', 'public.nudge_stale_drivers()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.nudge_stale_drivers()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.driver_keepalive(uuid,double precision,double precision)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.driver_keepalive(uuid,double precision,double precision)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('K1 only drivers call driver_keepalive and only the server runs the nudge', NULL);
  END IF;
  IF has_table_privilege('anon', 'public.driver_keepalive_nudges', 'SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated', 'public.driver_keepalive_nudges', 'SELECT,INSERT,UPDATE,DELETE')
     OR NOT has_table_privilege('service_role', 'public.driver_keepalive_nudges', 'SELECT,INSERT,UPDATE,DELETE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('K2 driver_keepalive_nudges is a lock table', NULL);
  END IF;

  -- L. The jobs: the nudge every minute, and a retention that keeps 30 days.
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'nudge-stale-drivers' AND schedule = '* * * * *'
                 AND command = 'SELECT public.nudge_stale_drivers();' AND active) THEN
    INSERT INTO rehearsal._t_fail VALUES ('L1 nudge-stale-drivers runs every minute', NULL);
  END IF;
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'prune-driver-keepalive-nudges' AND active;
  IF v_cmd IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('L2 prune-driver-keepalive-nudges is scheduled', NULL);
  ELSE
    UPDATE public.driver_keepalive_nudges SET sent_at = now() - interval '31 days'
     WHERE id = (SELECT min(id) FROM public.driver_keepalive_nudges);
    v_rows := (SELECT count(*) FROM public.driver_keepalive_nudges);
    EXECUTE v_cmd;
    IF (SELECT count(*) FROM public.driver_keepalive_nudges) <> v_rows - 1
       OR EXISTS (SELECT 1 FROM public.driver_keepalive_nudges WHERE sent_at < now() - interval '30 days') THEN
      INSERT INTO rehearsal._t_fail VALUES ('L3 the retention removes the rows older than 30 days and keeps the rest', NULL);
    END IF;
  END IF;
END
$t$;
