-- 00777: the panel's business numbers leave out test accounts, and the panel can mark test rows (TG-143).
--
-- The panel audit (2026-12-08, finding N8) found QA accounts inside the numbers the team reads: the
-- top driver of /earnings and /reports was the demo driver, the /reports forecast leaned on QA days,
-- the segments that send real campaigns counted QA accounts. /launch-pulse (00621) already left them
-- out with one rule, and this migration reuses it:
--   * a person is real when NOT users.is_test;
--   * a ride is real when its CUSTOMER is real (since 00685 a test customer's ride only reaches test
--     drivers). Decision E6 (default): the driver does not decide.
--
-- What changes (plan docs/superpowers/plans/2026-12-18-tg143-test-accounts.md, R3-R12):
--   M1  public._panel_real_rides(): the rides whose customer is not a test account. LANGUAGE sql,
--       STABLE, not SECURITY DEFINER and with no SET clause, so the planner inlines it into the caller
--       and the created_at/status filters still reach the rides indexes. Every name is
--       schema-qualified instead (accepted advisor warning: function_search_path_mutable). Only its
--       owner runs it.
--   M2  in-place patches over the live bodies (md5 guarded): get_top_drivers, get_rides_by_day,
--       get_rides_by_service_type, get_rides_by_payment_method, get_peak_hours,
--       get_driver_utilization (test drivers out; a real driver on any ride is still busy),
--       get_platform_earnings (commission of real rides; platform_balance is the real wallet and is
--       not touched, decision E4), _campaign_segment_user_ids (test accounts out of every segment;
--       decision E8: they no longer receive segmented campaigns).
--   M3  get_admin_dashboard_metrics: business counts (rides today, completed, canceled, commission,
--       drivers online) leave out test accounts; work queues (active and searching rides,
--       incidents, drivers and businesses to review, tickets, place suggestions) keep them, so
--       nothing waiting is hidden (decision E5).
--   M4  panel_rides gets customer_is_test and driver_is_test, panel_driver_profiles gets is_test, as
--       their last columns, for the «Prueba» mark and the "sin cuentas de prueba" list filter.
--
-- Read-only: no row of any table is written; no ledger, wallet, payment or ride write. Gates and
-- grants do not change (asserted). A lock cycle with the app makes this migration yield and roll
-- back whole (lock_timeout half of prod's deadlock_timeout, as 00668): re-run on 55P03/40P01.

SET lock_timeout = '500ms';

-- The privileges each touched object has now; M6 asserts they are the same at the end.
DROP TABLE IF EXISTS pg_temp._777_acl;
CREATE TEMP TABLE _777_acl (obj text, grantee text, ok boolean);
INSERT INTO _777_acl
SELECT o.sig, g.r, has_function_privilege(g.r, o.sig, 'EXECUTE')
FROM unnest(ARRAY['public.get_top_drivers(integer)', 'public.get_rides_by_day(integer)',
                  'public.get_rides_by_service_type(integer)', 'public.get_rides_by_payment_method(integer)',
                  'public.get_peak_hours(integer)', 'public.get_driver_utilization()',
                  'public.get_platform_earnings()', 'public.get_admin_dashboard_metrics()',
                  'public._campaign_segment_user_ids(text,text,uuid)']) o(sig)
CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) g(r)
UNION ALL
SELECT v.name, g.r, has_table_privilege(g.r, v.name, 'SELECT')
FROM unnest(ARRAY['public.panel_rides', 'public.panel_driver_profiles']) v(name)
CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) g(r);

-- Occurrences of p_t in p_src.
CREATE OR REPLACE FUNCTION pg_temp._777_n(p_src text, p_t text) RETURNS int LANGUAGE sql IMMUTABLE AS
$$ SELECT (length(p_src) - length(replace(p_src, p_t, ''))) / length(p_t) $$;

-- M1 ------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._panel_real_rides()
RETURNS SETOF public.rides
LANGUAGE sql
STABLE
AS $function$
  SELECT r.* FROM public.rides r
  WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = r.customer_id AND u.is_test)
$function$;

COMMENT ON FUNCTION public._panel_real_rides() IS
  '00777 (TG-143): the rides whose customer is not a test account, the rule of admin_launch_pulse (00621). Inlined by the planner into the panel RPCs; only its owner runs it.';

REVOKE ALL ON FUNCTION public._panel_real_rides() FROM PUBLIC, anon, authenticated, service_role;

-- M2 ------------------------------------------------------------------------------------------------
-- Patch p_sig in place: from the live body (md5 p_old) replace each p_targets[i] (found exactly
-- p_counts[i] times) with p_repl[i]; skip when the body is already p_new; refuse any other body.
-- p_keep: texts whose number of occurrences must not change.
CREATE OR REPLACE FUNCTION pg_temp._777_patch(p_sig text, p_old text, p_new text, p_targets text[],
                                              p_repl text[], p_counts int[], p_keep text[] DEFAULT '{}')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_oid oid := to_regprocedure(p_sig);
  v_md5 text;
  v_def text;
  v_keep int[] := '{}';
  i int;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00777: % does not exist', p_sig;
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new THEN
    RETURN;
  END IF;
  IF v_md5 <> p_old THEN
    RAISE EXCEPTION '00777: % has an unknown body (md5 %); start again from the live one', p_sig, v_md5;
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  FOR i IN 1 .. coalesce(array_length(p_keep, 1), 0) LOOP
    v_keep := v_keep || pg_temp._777_n(v_def, p_keep[i]);
  END LOOP;
  FOR i IN 1 .. array_length(p_targets, 1) LOOP
    IF pg_temp._777_n(v_def, p_targets[i]) <> p_counts[i] THEN
      RAISE EXCEPTION '00777: % has % occurrences of [%], expected %', p_sig,
        pg_temp._777_n(v_def, p_targets[i]), p_targets[i], p_counts[i];
    END IF;
    v_def := replace(v_def, p_targets[i], p_repl[i]);
  END LOOP;
  FOR i IN 1 .. coalesce(array_length(p_keep, 1), 0) LOOP
    IF pg_temp._777_n(v_def, p_keep[i]) <> v_keep[i] THEN
      RAISE EXCEPTION '00777: the patch of % changed the occurrences of [%]', p_sig, p_keep[i];
    END IF;
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 <> p_new THEN
    RAISE EXCEPTION '00777: % patched to md5 %, expected %', p_sig, v_md5, p_new;
  END IF;
END
$$;

SELECT pg_temp._777_patch('public.get_top_drivers(integer)',
  'b3b7bfa483c01f678c53b05fb35d2942', '30268b5418aebc5323350ba64ca0fe28',
  ARRAY['LEFT JOIN rides r ON r.driver_id = dp.id', 'WHERE dp.status = ''approved'''],
  ARRAY['LEFT JOIN public._panel_real_rides() r ON r.driver_id = dp.id', 'WHERE dp.status = ''approved'' AND NOT u.is_test'],
  ARRAY[1, 1]);

SELECT pg_temp._777_patch('public.get_rides_by_day(integer)',
  'd3797fe1337d92a0d36baed6efc1746f', '2a7187e444adef691b2a93262e4d4715',
  ARRAY['LEFT JOIN rides r ON'], ARRAY['LEFT JOIN public._panel_real_rides() r ON'], ARRAY[1]);

SELECT pg_temp._777_patch('public.get_rides_by_service_type(integer)',
  '9da58ac98cc6d61f46cb541a24b61bc1', 'c6f65460383f9184ca87208472e789ee',
  ARRAY['FROM rides r'], ARRAY['FROM public._panel_real_rides() r'], ARRAY[1]);

SELECT pg_temp._777_patch('public.get_rides_by_payment_method(integer)',
  'b193b4680be7c6099f4f7f2a24ee48e5', '4463162999579e782daebc7c8d7d624f',
  ARRAY['FROM rides r'], ARRAY['FROM public._panel_real_rides() r'], ARRAY[1]);

SELECT pg_temp._777_patch('public.get_peak_hours(integer)',
  '4e78381d356c0814062a0dfa49a3a7ce', '88f3723566a2f59427431e71924af256',
  ARRAY['FROM rides r'], ARRAY['FROM public._panel_real_rides() r'], ARRAY[1]);

-- Test drivers out. The two occupancy subqueries stay on rides: a real driver on any ride is busy.
SELECT pg_temp._777_patch('public.get_driver_utilization()',
  '1f4c8030ad426c728d47008afe6567fb', '33f0ef21c99616dde84259e2bcf55c91',
  ARRAY['FROM driver_profiles dp WHERE dp.status = ''approved'''],
  ARRAY['FROM driver_profiles dp WHERE dp.status = ''approved'' AND NOT EXISTS (SELECT 1 FROM users tu WHERE tu.id = dp.user_id AND tu.is_test)'],
  ARRAY[1],
  ARRAY['SELECT 1 FROM rides r WHERE r.driver_id = dp.id AND r.status IN (']);

-- Commission of real rides. platform_balance (the platform wallet) is not touched (E4).
SELECT pg_temp._777_patch('public.get_platform_earnings()',
  'b1acbc03666c0abc6fc106e399bd3a9a', '115e9eba6603191db52ddbd56e0f7d88',
  ARRAY['JOIN rides r ON r.id = rps.ride_id'], ARRAY['JOIN public._panel_real_rides() r ON r.id = rps.ride_id'],
  ARRAY[3]);

-- Only AND NOT u.is_test on the account row itself: no real account is added or removed. The ride
-- counting inside the segments is unchanged (a real customer's rides are real).
SELECT pg_temp._777_patch('public._campaign_segment_user_ids(text,text,uuid)',
  '40a0f3820dcfe1d42edcf151cdc1bf44', '0214761cc6e7b38c8f5bcb66c8ee97e7',
  ARRAY['u.role::text = v_audience AND u.is_active', 'WHERE u.is_active GROUP BY r.customer_id',
        'WHERE u.is_active AND COALESCE(dp.total_rides_completed'],
  ARRAY['u.role::text = v_audience AND u.is_active AND NOT u.is_test',
        'WHERE u.is_active AND NOT u.is_test GROUP BY r.customer_id',
        'WHERE u.is_active AND NOT u.is_test AND COALESCE(dp.total_rides_completed'],
  ARRAY[5, 1, 1],
  ARRAY['FROM public.rides r']);

-- M3 ------------------------------------------------------------------------------------------------
DO $guard$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5 FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.get_admin_dashboard_metrics()');
  IF v_md5 IS DISTINCT FROM '69e210b9a8c206a386f46c549897c887'
     AND v_md5 IS DISTINCT FROM '0c7ede326a3e45b73903561a19c57ff3' THEN
    RAISE EXCEPTION '00777: get_admin_dashboard_metrics has an unknown body (md5 %); start again from the live one', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
 RETURNS TABLE(active_rides bigint, total_rides_today bigint, online_drivers bigint, total_revenue_today bigint, pending_verifications bigint, open_incidents bigint, searching_rides bigint, completed_today bigint, canceled_today bigint, online_with_signal bigint, commission_today bigint, drivers_to_review bigint, unfinished_signups bigint, pending_businesses bigint, open_tickets bigint, pending_poi_submissions bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
  v_online bigint;
  v_to_review bigint;
  v_unfinished bigint;
  v_commission bigint;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;

  -- 00777: drivers online is a business number, without test accounts.
  SELECT COUNT(*) INTO v_online
  FROM public.driver_profiles dp
  WHERE dp.is_online AND dp.last_heartbeat_at >= now() - interval '3 minutes'
    AND NOT EXISTS (SELECT 1 FROM public.users tu WHERE tu.id = dp.user_id AND tu.is_test);

  -- Work queues: test accounts included.
  SELECT COUNT(*) FILTER (WHERE dp.status = 'under_review'),
         COUNT(*) FILTER (WHERE dp.status = 'pending_verification')
    INTO v_to_review, v_unfinished
  FROM public.driver_profiles dp;

  IF public.is_admin() THEN
    SELECT COALESCE(SUM(rps.commission_amount), 0)::bigint INTO v_commission
    FROM public.ride_pricing_snapshots rps
    JOIN public._panel_real_rides() r ON r.id = rps.ride_id
    WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_day_start;
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM public.rides r
      WHERE r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                         'in_progress', 'arrived_at_destination')),
    t.requested,
    v_online,
    COALESCE(v_commission, 0),
    v_to_review,
    (SELECT COUNT(*) FROM public.incident_reports i WHERE i.status = 'open'),
    (SELECT COUNT(*) FROM public.rides r WHERE r.status = 'searching'),
    t.completed,
    t.canceled,
    v_online,
    v_commission,
    v_to_review,
    v_unfinished,
    (SELECT COUNT(*) FROM public.corporate_accounts c WHERE c.status = 'pending'),
    (SELECT COUNT(*) FROM public.support_tickets s WHERE s.status = 'open'),
    (SELECT COUNT(*) FROM public.cuba_pois_submissions p WHERE p.status = 'pending')
  FROM (
    SELECT COUNT(*) AS requested,
           COUNT(*) FILTER (WHERE r.status = 'completed') AS completed,
           COUNT(*) FILTER (WHERE r.status = 'canceled') AS canceled
    FROM public._panel_real_rides() r
    WHERE r.created_at >= v_day_start
  ) t;
END;
$function$;

COMMENT ON FUNCTION public.get_admin_dashboard_metrics() IS
  '00777 (TG-143, over 00737): the counts of the panel home, bell and /reports. Business counts (rides today, completed, canceled, commission, drivers online) exclude test accounts; work queues (active and searching rides, incidents, drivers and businesses to review, tickets, place suggestions) include them. Admin, operator and marketing; commission_today only for admins. online_drivers, total_revenue_today and pending_verifications are kept for older panel tabs.';

REVOKE ALL ON FUNCTION public.get_admin_dashboard_metrics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() TO authenticated, service_role;

-- M4 ------------------------------------------------------------------------------------------------
-- From the live viewdef (search_path = pg_catalog, as 00668), the new columns appended at the end.
-- CREATE OR REPLACE VIEW of views that exist keeps their grants (M6 asserts it):
-- grants-exempt: public.panel_rides existing view replaced in place, grants kept and asserted in M6
-- grants-exempt: public.panel_driver_profiles existing view replaced in place, grants kept and asserted in M6
DO $views$
DECLARE
  v_def text;
  v_md5 text;
  v_anchor text;
BEGIN
  PERFORM set_config('search_path', 'pg_catalog', true);

  v_def := pg_get_viewdef('public.panel_rides'::regclass);
  v_md5 := md5(v_def);
  IF v_md5 <> '65c5849302a4794352aefdd7d1b037ac' THEN
    IF v_md5 <> '8c6989cdaa84779f548e7efe0ebe2ce4' THEN
      RAISE EXCEPTION '00777: panel_rides has an unknown definition (md5 %)', v_md5;
    END IF;
    v_anchor := 'payment_status' || chr(10) || '   FROM public.rides r';
    IF pg_temp._777_n(v_def, v_anchor) <> 1 THEN
      RAISE EXCEPTION '00777: panel_rides: the end of the select list is not where expected';
    END IF;
    v_def := replace(v_def, v_anchor,
      'payment_status,' || chr(10)
      || '    EXISTS (SELECT 1 FROM public.users cu WHERE cu.id = r.customer_id AND cu.is_test) AS customer_is_test,' || chr(10)
      || '    EXISTS (SELECT 1 FROM public.driver_profiles xdp JOIN public.users du ON du.id = xdp.user_id'
      || ' WHERE xdp.id = r.driver_id AND du.is_test) AS driver_is_test' || chr(10)
      || '   FROM public.rides r');
    EXECUTE 'CREATE OR REPLACE VIEW public.panel_rides WITH (security_barrier = true, security_invoker = false) AS '
      || v_def;
    v_md5 := md5(pg_get_viewdef('public.panel_rides'::regclass));
    IF v_md5 <> '65c5849302a4794352aefdd7d1b037ac' THEN
      RAISE EXCEPTION '00777: panel_rides ended with md5 %', v_md5;
    END IF;
  END IF;

  v_def := pg_get_viewdef('public.panel_driver_profiles'::regclass);
  v_md5 := md5(v_def);
  IF v_md5 <> '2853aa1c9586f34c31c263611bc1fa14' THEN
    IF v_md5 <> '552b909c14c563224028f51856b8694f' THEN
      RAISE EXCEPTION '00777: panel_driver_profiles has an unknown definition (md5 %)', v_md5;
    END IF;
    -- The view already joins users as u.
    v_anchor := 'v.year AS vehicle_year' || chr(10) || '   FROM ((public.driver_profiles dp';
    IF pg_temp._777_n(v_def, v_anchor) <> 1 THEN
      RAISE EXCEPTION '00777: panel_driver_profiles: the end of the select list is not where expected';
    END IF;
    v_def := replace(v_def, v_anchor,
      'v.year AS vehicle_year,' || chr(10) || '    u.is_test' || chr(10) || '   FROM ((public.driver_profiles dp');
    EXECUTE 'CREATE OR REPLACE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS '
      || v_def;
    v_md5 := md5(pg_get_viewdef('public.panel_driver_profiles'::regclass));
    IF v_md5 <> '2853aa1c9586f34c31c263611bc1fa14' THEN
      RAISE EXCEPTION '00777: panel_driver_profiles ended with md5 %', v_md5;
    END IF;
  END IF;
END
$views$;

-- M5 ------------------------------------------------------------------------------------------------
-- A copy pasted from Windows carries chr(13) inside the body written whole (M3) and in _panel_real_rides.
DO $crlf$
DECLARE
  v_sig text;
  v_def text;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY['public._panel_real_rides()', 'public.get_admin_dashboard_metrics()'] LOOP
    v_def := pg_get_functiondef(v_sig::regprocedure);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- M6 ------------------------------------------------------------------------------------------------
DO $check$
DECLARE
  r record;
  v_src text;
  v_cols text[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.get_top_drivers(integer)', '30268b5418aebc5323350ba64ca0fe28'),
    ('public.get_rides_by_day(integer)', '2a7187e444adef691b2a93262e4d4715'),
    ('public.get_rides_by_service_type(integer)', 'c6f65460383f9184ca87208472e789ee'),
    ('public.get_rides_by_payment_method(integer)', '4463162999579e782daebc7c8d7d624f'),
    ('public.get_peak_hours(integer)', '88f3723566a2f59427431e71924af256'),
    ('public.get_driver_utilization()', '33f0ef21c99616dde84259e2bcf55c91'),
    ('public.get_platform_earnings()', '115e9eba6603191db52ddbd56e0f7d88'),
    ('public._campaign_segment_user_ids(text,text,uuid)', '0214761cc6e7b38c8f5bcb66c8ee97e7'),
    ('public.get_admin_dashboard_metrics()', '0c7ede326a3e45b73903561a19c57ff3'),
    ('public._panel_real_rides()', '7695058ec3f702081a724222195eabe8')) v(sig, m)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.sig::regprocedure) IS DISTINCT FROM r.m THEN
      RAISE EXCEPTION '00777: % does not have the expected body', r.sig;
    END IF;
  END LOOP;

  -- Ride sources, per function (plan §M6).
  FOR r IN SELECT * FROM (VALUES
    ('public.get_top_drivers(integer)', 1), ('public.get_rides_by_day(integer)', 1),
    ('public.get_rides_by_service_type(integer)', 1), ('public.get_rides_by_payment_method(integer)', 1),
    ('public.get_peak_hours(integer)', 1), ('public.get_platform_earnings()', 3)) v(sig, k)
  LOOP
    v_src := (SELECT prosrc FROM pg_proc WHERE oid = r.sig::regprocedure);
    IF pg_temp._777_n(v_src, 'FROM rides r') <> 0 OR pg_temp._777_n(v_src, 'JOIN rides r') <> 0
       OR pg_temp._777_n(v_src, 'public._panel_real_rides() r') <> r.k THEN
      RAISE EXCEPTION '00777: % does not read only public._panel_real_rides()', r.sig;
    END IF;
  END LOOP;
  v_src := (SELECT prosrc FROM pg_proc WHERE oid = 'public.get_driver_utilization()'::regprocedure);
  IF pg_temp._777_n(v_src, 'SELECT 1 FROM rides r WHERE r.driver_id = dp.id AND r.status IN (') <> 2
     OR pg_temp._777_n(v_src, '_panel_real_rides') <> 0
     OR pg_temp._777_n(v_src, 'AND NOT EXISTS (SELECT 1 FROM users tu WHERE tu.id = dp.user_id AND tu.is_test)') <> 1 THEN
    RAISE EXCEPTION '00777: get_driver_utilization is not as the plan says';
  END IF;
  v_src := (SELECT prosrc FROM pg_proc WHERE oid = 'public._campaign_segment_user_ids(text,text,uuid)'::regprocedure);
  IF pg_temp._777_n(v_src, 'FROM public.rides r') <> 6 OR pg_temp._777_n(v_src, '_panel_real_rides') <> 0
     OR pg_temp._777_n(v_src, 'AND NOT u.is_test') <> 7 THEN
    RAISE EXCEPTION '00777: _campaign_segment_user_ids is not as the plan says';
  END IF;
  v_src := (SELECT prosrc FROM pg_proc WHERE oid = 'public.get_admin_dashboard_metrics()'::regprocedure);
  IF pg_temp._777_n(v_src, 'FROM public.rides r') <> 2 OR pg_temp._777_n(v_src, 'JOIN public.rides r') <> 0
     OR pg_temp._777_n(v_src, 'public._panel_real_rides() r') <> 2 THEN
    RAISE EXCEPTION '00777: get_admin_dashboard_metrics is not as the plan says';
  END IF;

  -- _panel_real_rides: owner only, inlinable.
  IF has_function_privilege('anon', 'public._panel_real_rides()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._panel_real_rides()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public._panel_real_rides()', 'EXECUTE') THEN
    RAISE EXCEPTION '00777: _panel_real_rides must be closed to clients';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public._panel_real_rides()'::regprocedure
             AND (prosecdef OR proconfig IS NOT NULL OR prolang <> (SELECT oid FROM pg_language WHERE lanname = 'sql'))) THEN
    RAISE EXCEPTION '00777: _panel_real_rides must be plain LANGUAGE sql to be inlined';
  END IF;

  -- Privileges unchanged.
  IF EXISTS (
    SELECT 1 FROM _777_acl a
    WHERE a.ok IS DISTINCT FROM CASE WHEN a.obj LIKE '%(%'
                                     THEN has_function_privilege(a.grantee, a.obj, 'EXECUTE')
                                     ELSE has_table_privilege(a.grantee, a.obj, 'SELECT') END) THEN
    RAISE EXCEPTION '00777: the privileges of a touched function or view changed';
  END IF;

  -- The view columns, last.
  SELECT array_agg(attname::text ORDER BY attnum DESC) INTO v_cols FROM (
    SELECT attname, attnum FROM pg_attribute WHERE attrelid = 'public.panel_rides'::regclass
      AND attnum > 0 AND NOT attisdropped ORDER BY attnum DESC LIMIT 2) x;
  IF v_cols IS DISTINCT FROM ARRAY['driver_is_test', 'customer_is_test'] THEN
    RAISE EXCEPTION '00777: panel_rides does not end with customer_is_test, driver_is_test';
  END IF;
  IF (SELECT attname::text FROM pg_attribute WHERE attrelid = 'public.panel_driver_profiles'::regclass
        AND attnum > 0 AND NOT attisdropped ORDER BY attnum DESC LIMIT 1) IS DISTINCT FROM 'is_test' THEN
    RAISE EXCEPTION '00777: panel_driver_profiles does not end with is_test';
  END IF;
END
$check$;

DROP FUNCTION pg_temp._777_patch(text, text, text, text[], text[], int[], text[]);
DROP FUNCTION pg_temp._777_n(text, text);
DROP TABLE pg_temp._777_acl;

RESET lock_timeout;

NOTIFY pgrst, 'reload schema';
