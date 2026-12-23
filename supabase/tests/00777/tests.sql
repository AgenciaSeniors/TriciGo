-- Checks of the 00777 rehearsal (TG-143). A failed check inserts a row into rehearsal._t_fail.
-- Fixture in scaffold.sql: R1, R2 real customers, T1, T2 test customers, RD real and TD test
-- drivers. Today (10:00 Cuba): R1->RD completed 1000 (commission 150), R2->RD canceled,
-- T1->TD completed 5000 (750), T1 searching, R1->TD completed 2000 (300). Ten days ago: 11 rides
-- R1->RD and 11 rides T1->TD, 100 each.
-- Checks that read a column or function 00777 adds run through EXECUTE inside an exception block,
-- so without the migration they record a failure instead of stopping the file.

CREATE FUNCTION pg_temp.chk(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, p_got));
  END IF;
END
$$;

CREATE FUNCTION pg_temp.q(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  EXECUTE format('SELECT string_agg(x.v::text, %L) FROM (%s) x(v)', ';', p_sql) INTO v;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERROR ' || SQLERRM;
END
$$;

CREATE FUNCTION pg_temp.n(p_src text, p_t text) RETURNS int LANGUAGE sql IMMUTABLE AS
$$ SELECT (length(p_src) - length(replace(p_src, p_t, ''))) / length(p_t) $$;

CREATE FUNCTION pg_temp.src(p_sig text) RETURNS text LANGUAGE sql STABLE AS
$$ SELECT prosrc FROM pg_proc WHERE oid = p_sig::regprocedure $$;

-- As the admin.
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', false);

SELECT pg_temp.chk('A1 get_rides_by_day(1) leaves out the test customer''s rides',
  pg_temp.q('SELECT (total, completed, canceled, revenue) FROM public.get_rides_by_day(1)'), '(3,2,1,3000)');
SELECT pg_temp.chk('A2 get_top_drivers leaves out the test driver and the test customer''s rides',
  pg_temp.q('SELECT (driver_name, rides_count, revenue) FROM public.get_top_drivers(10)'), '("RD real",12,2100)');
SELECT pg_temp.chk('A3 get_platform_earnings counts only real rides; the balance is untouched',
  pg_temp.q('SELECT (earnings_today, platform_balance) FROM public.get_platform_earnings()'), '(450,99999)');
SELECT pg_temp.chk('A4 dashboard business numbers leave out test accounts',
  pg_temp.q('SELECT (total_rides_today, completed_today, canceled_today, commission_today, online_with_signal, total_revenue_today, online_drivers) FROM public.get_admin_dashboard_metrics()'),
  '(3,2,1,450,1,450,1)');
SELECT pg_temp.chk('A5 dashboard work queues keep test accounts',
  pg_temp.q('SELECT (active_rides, searching_rides) FROM public.get_admin_dashboard_metrics()'), '(1,1)');
SELECT pg_temp.chk('A7a get_rides_by_service_type(0)',
  pg_temp.q('SELECT (service_type, count, revenue) FROM public.get_rides_by_service_type(0)'), '(triciclo_basico,2,3000)');
SELECT pg_temp.chk('A7b get_rides_by_payment_method(0)',
  pg_temp.q('SELECT (payment_method, count, revenue) FROM public.get_rides_by_payment_method(0)'), '(cash,2,3000)');
SELECT pg_temp.chk('A7c get_rides_by_service_type()',
  pg_temp.q('SELECT (service_type, count, revenue) FROM public.get_rides_by_service_type()'), '(triciclo_basico,13,4100)');
SELECT pg_temp.chk('A7d get_rides_by_payment_method()',
  pg_temp.q('SELECT (payment_method, count, revenue) FROM public.get_rides_by_payment_method()'), '(cash,13,4100)');
SELECT pg_temp.chk('A7e get_peak_hours(0)',
  pg_temp.q('SELECT (hour, avg_rides) FROM public.get_peak_hours(0)'), '(10,3.0)');
SELECT pg_temp.chk('A7f get_peak_hours()',
  pg_temp.q('SELECT (hour, avg_rides) FROM public.get_peak_hours()'), '(10,7.0)');
SELECT pg_temp.chk('A8 get_driver_utilization leaves out the test driver',
  pg_temp.q('SELECT (online, busy, idle, offline) FROM public.get_driver_utilization()'), '(1,0,1,0)');
SELECT pg_temp.chk('A8b get_driver_utilization keeps both occupancy subqueries on rides',
  pg_temp.n(pg_temp.src('public.get_driver_utilization()'),
            'SELECT 1 FROM rides r WHERE r.driver_id = dp.id AND r.status IN (')::text, '2');
SELECT pg_temp.chk('A9 panel_rides marks test customers and test drivers',
  pg_temp.q($q$SELECT (customer_is_test, driver_is_test) FROM public.panel_rides
              WHERE id IN ('33333333-0000-4000-8000-000000000003', '33333333-0000-4000-8000-000000000005',
                           '33333333-0000-4000-8000-000000000001') ORDER BY id DESC$q$),
  '(f,t);(t,t);(f,f)');
SELECT pg_temp.chk('A9b the two marks are the last columns of panel_rides',
  pg_temp.q($q$SELECT attname FROM pg_attribute WHERE attrelid = 'public.panel_rides'::regclass AND attnum > 0
              AND NOT attisdropped ORDER BY attnum DESC LIMIT 2$q$), 'driver_is_test;customer_is_test');
SELECT pg_temp.chk('A10 panel_driver_profiles.is_test',
  pg_temp.q($q$SELECT (full_name, is_test) FROM public.panel_driver_profiles ORDER BY full_name$q$),
  '("RD real",f);("TD test",t)');
SELECT pg_temp.chk('A10b is_test is the last column of panel_driver_profiles',
  pg_temp.q($q$SELECT attname FROM pg_attribute WHERE attrelid = 'public.panel_driver_profiles'::regclass AND attnum > 0
              AND NOT attisdropped ORDER BY attnum DESC LIMIT 1$q$), 'is_test');

-- As marketing (A6) and back.
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000002', false);
SELECT pg_temp.chk('A6 marketing sees the same business numbers, commission NULL',
  pg_temp.q('SELECT (total_rides_today, completed_today, canceled_today, commission_today IS NULL, online_with_signal) FROM public.get_admin_dashboard_metrics()'),
  '(3,2,1,t,1)');
SELECT pg_temp.chk('A11 segments: test accounts out of new_users, power_users, inactive',
  pg_temp.q($q$SELECT public.admin_segment_counts() - 'never_rode' - 'missed_ride' - 'lapsed'$q$),
  '{"inactive": 1, "new_users": 1, "power_users": 1}');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', false);

-- A12: for every segment and audience, the new set is the old one minus the test accounts.
DO $a12$
DECLARE
  r record;
  v_new uuid[];
  v_want uuid[];
BEGIN
  FOR r IN SELECT * FROM zz.segments_before LOOP
    v_new := public._campaign_segment_user_ids(r.seg, r.aud, NULL);
    SELECT coalesce(array_agg(x ORDER BY x), '{}') INTO v_want FROM unnest(r.ids) x
      WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x AND u.is_test);
    IF (SELECT coalesce(array_agg(x ORDER BY x), '{}') FROM unnest(v_new) x) IS DISTINCT FROM v_want THEN
      INSERT INTO rehearsal._t_fail VALUES ('A12 segment ' || r.seg || '/' || r.aud || ' = old minus test accounts',
        format('want %s, got %s', v_want, v_new));
    END IF;
  END LOOP;
END
$a12$;

-- A13: privileges.
DO $a13$
DECLARE
  v_sig text;
BEGIN
  IF to_regprocedure('public._panel_real_rides()') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('A13 public._panel_real_rides() exists', NULL);
  ELSIF has_function_privilege('anon', 'public._panel_real_rides()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._panel_real_rides()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public._panel_real_rides()', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('A13 _panel_real_rides is closed to clients', NULL);
  END IF;
  FOREACH v_sig IN ARRAY ARRAY['public.get_rides_by_day(integer)', 'public.get_rides_by_service_type(integer)',
    'public.get_rides_by_payment_method(integer)', 'public.get_peak_hours(integer)', 'public.get_platform_earnings()',
    'public.get_admin_dashboard_metrics()', 'public.get_top_drivers(integer)', 'public.get_driver_utilization()'] LOOP
    IF has_function_privilege('anon', v_sig, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_sig, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_sig, 'EXECUTE') THEN
      INSERT INTO rehearsal._t_fail VALUES ('A13 privileges of ' || v_sig, NULL);
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public._campaign_segment_user_ids(text,text,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._campaign_segment_user_ids(text,text,uuid)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('A13 privileges of _campaign_segment_user_ids', NULL);
  END IF;
  IF has_table_privilege('anon', 'public.panel_rides', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.panel_rides', 'SELECT')
     OR has_table_privilege('anon', 'public.panel_driver_profiles', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.panel_driver_profiles', 'SELECT') THEN
    INSERT INTO rehearsal._t_fail VALUES ('A13 privileges of the panel views', NULL);
  END IF;
END
$a13$;

-- A14: the planner inlines _panel_real_rides() (no Function Scan), so the rides indexes still serve it.
DO $a14$
DECLARE
  v_line text;
  v_plan text := '';
BEGIN
  SET LOCAL ROLE postgres;
  FOR v_line IN EXECUTE $e$EXPLAIN SELECT count(*) FROM public._panel_real_rides() r
                            WHERE r.created_at >= now() - interval '1 day'$e$ LOOP
    v_plan := v_plan || v_line || chr(10);
  END LOOP;
  IF v_plan LIKE '%Function Scan%' THEN
    INSERT INTO rehearsal._t_fail VALUES ('A14 _panel_real_rides() is inlined', v_plan);
  END IF;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('A14 _panel_real_rides() is inlined', SQLERRM);
END
$a14$;

-- A15 (second half): after two applications, the bodies are the ones the migration names, and the
-- ride sources are where the plan puts them.
SELECT pg_temp.chk('A15 ' || s.sig || ' source counts', s.got, s.want)
FROM (VALUES
  ('get_top_drivers', (SELECT pg_temp.n(pg_temp.src('public.get_top_drivers(integer)'), 'public._panel_real_rides() r')::text), '1'),
  ('get_rides_by_day', (SELECT pg_temp.n(pg_temp.src('public.get_rides_by_day(integer)'), 'public._panel_real_rides() r')::text), '1'),
  ('get_rides_by_service_type', (SELECT pg_temp.n(pg_temp.src('public.get_rides_by_service_type(integer)'), 'public._panel_real_rides() r')::text), '1'),
  ('get_rides_by_payment_method', (SELECT pg_temp.n(pg_temp.src('public.get_rides_by_payment_method(integer)'), 'public._panel_real_rides() r')::text), '1'),
  ('get_peak_hours', (SELECT pg_temp.n(pg_temp.src('public.get_peak_hours(integer)'), 'public._panel_real_rides() r')::text), '1'),
  ('get_platform_earnings', (SELECT pg_temp.n(pg_temp.src('public.get_platform_earnings()'), 'public._panel_real_rides() r')::text), '3'),
  ('dashboard real rides', (SELECT pg_temp.n(pg_temp.src('public.get_admin_dashboard_metrics()'), 'public._panel_real_rides() r')::text), '2'),
  ('dashboard queues', (SELECT pg_temp.n(pg_temp.src('public.get_admin_dashboard_metrics()'), 'FROM public.rides r')::text), '2'),
  ('segments', (SELECT pg_temp.n(pg_temp.src('public._campaign_segment_user_ids(text,text,uuid)'), 'AND NOT u.is_test')::text), '7')
) s(sig, got, want);
