-- Checks of 00850. Each one that does not hold is a row of rehearsal._t_fail.
-- Without the migration W1, I1, I2 and P1 fail; S1 to S4 hold on both sides, because they are about
-- what must not change.
SET client_min_messages = warning;

DO $t$
DECLARE
  c_tables constant text[] := ARRAY(SELECT tbl FROM probe.tables ORDER BY tbl);
  r record;
  v_n bigint;
  v_line text;
BEGIN
  -- S1: every caller sees, updates, deletes and inserts exactly what they did before.
  CREATE TEMP TABLE after_mig AS SELECT * FROM probe.matrix();
  INSERT INTO rehearsal._t_fail
  SELECT 'S1 ' || caller || ', ' || tbl || ', ' || what, 'before: ' || b.result || '; after: ' || a.result
    FROM probe.before b FULL JOIN after_mig a USING (caller, tbl, what)
   WHERE a.result IS DISTINCT FROM b.result;
  -- S2: and the matrix does tell callers apart, or S1 would prove nothing.
  SELECT count(*) INTO v_n FROM after_mig WHERE what = 'sees' AND caller = 'admin' AND result LIKE '0 %';
  IF v_n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('S2 the admin sees rows in every table', v_n || ' tables empty'); END IF;
  SELECT count(*) INTO v_n FROM after_mig WHERE what = 'sees' AND caller = 'no session' AND result NOT LIKE '0 %';
  IF v_n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('S2 nobody without a session sees a row', v_n || ' tables'); END IF;
  SELECT count(DISTINCT result) INTO v_n FROM after_mig WHERE what = 'sees' AND tbl = 'ride_location_events'
     AND caller IN ('passenger 1', 'passenger 2', 'driver 3', 'driver 4', 'admin', 'no session');
  IF v_n <> 6 THEN INSERT INTO rehearsal._t_fail VALUES ('S2 each person sees their own trail', v_n || ' different answers of 6'); END IF;
  IF NOT EXISTS (SELECT 1 FROM after_mig WHERE caller = 'admin' AND tbl = 'notifications' AND what LIKE 'inserts for%' AND result = 'inserted 1')
     OR EXISTS (SELECT 1 FROM after_mig WHERE caller IN ('passenger 2', 'driver 3', 'marketing', 'operator', 'no session') AND tbl = 'notifications' AND what LIKE 'inserts%' AND result NOT LIKE 'error 42501') THEN
    INSERT INTO rehearsal._t_fail VALUES ('S2 only an admin inserts a notification', NULL);
  END IF;
  IF (SELECT string_agg(what || ' ' || result, '; ' ORDER BY what COLLATE "C") FROM after_mig WHERE caller = 'driver 3' AND what LIKE 'uploads%')
     <> 'uploads the trail, completed error 42501; uploads the trail, in_progress inserted 1' THEN
    INSERT INTO rehearsal._t_fail VALUES ('S2 a driver uploads the trail of the ride in progress only', NULL);
  END IF;

  -- S3: 45 policies, each with its command and roles; none added or gone.
  SELECT count(*) INTO v_n FROM pg_policies WHERE schemaname = 'public' AND tablename = ANY (c_tables);
  IF v_n <> 45 THEN INSERT INTO rehearsal._t_fail VALUES ('S3 the tables keep their 45 policies', v_n::text); END IF;
  -- S4: apart from the wrapped call, no expression changed: the md5 is production's, 2026-12-25.
  SELECT md5(string_agg(tablename || policyname || cmd || roles::text
             || replace(coalesce(qual, '') || '|' || coalesce(with_check, ''), '( SELECT is_admin() AS is_admin)', 'is_admin()'),
             ';' ORDER BY tablename COLLATE "C", policyname COLLATE "C"))
    INTO v_line FROM pg_policies WHERE schemaname = 'public' AND tablename = ANY (c_tables);
  IF v_line <> '34341305ba129a69d93f5914293d2d28' THEN INSERT INTO rehearsal._t_fail VALUES ('S4 only the call to is_admin() changed', v_line); END IF;

  -- W1: no policy of these tables calls a role helper once per row.
  FOR r IN SELECT tablename, policyname FROM pg_policies
            WHERE schemaname = 'public' AND tablename = ANY (c_tables)
              AND regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''), 'SELECT is_(admin|marketing|operator|ops_staff)\(\)', '', 'g')
                  ~ '\mis_(admin|marketing|operator|ops_staff)\(\)' LOOP
    INSERT INTO rehearsal._t_fail VALUES ('W1 ' || r.tablename || '.' || r.policyname || ' calls the helper once per row', NULL);
  END LOOP;
END
$t$;

-- P1: is_admin() runs as many times to read a table as to read it with twenty more rows. Before the
-- migration it ran for every row. (Some reads need a few runs: a policy that asks about rides also
-- goes through the policies of rides.)
SET track_functions = 'all';
CREATE TEMP TABLE calls (caller text, tbl text, few bigint, many bigint);
CREATE FUNCTION pg_temp.count_calls(p_caller text, p_tbl text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  c probe.callers := (SELECT x FROM probe.callers x WHERE x.caller = p_caller);
  v_before bigint := coalesce(pg_stat_get_xact_function_calls('public.is_admin()'::regprocedure), 0);
BEGIN
  PERFORM probe.try(c.db_role, c.uid, format('SELECT count(id)::text FROM public.%I', p_tbl), p_tbl, true);
  RETURN coalesce(pg_stat_get_xact_function_calls('public.is_admin()'::regprocedure), 0) - v_before;
END
$$;
INSERT INTO calls SELECT c, tbl, pg_temp.count_calls(c, tbl) FROM probe.tables, unnest(ARRAY['admin', 'passenger 1', 'driver 3', 'operator']) c;
SELECT probe.fill();
UPDATE calls SET many = pg_temp.count_calls(caller, tbl);
INSERT INTO rehearsal._t_fail
SELECT 'P1 ' || caller || ' reads ' || tbl || ' without asking the role for every row', few || ' calls, and ' || many || ' with twenty rows more'
  FROM calls WHERE many > few;
-- And the count does see the calls.
INSERT INTO rehearsal._t_fail SELECT 'P1 the count sees a call when the admin reads ' || tbl, few::text FROM calls WHERE caller = 'admin' AND few = 0;

-- I1, I2: the three indexes exist, and the panel's first page uses each one, with 20,000 rows.
INSERT INTO public.users (id, created_at) SELECT gen_random_uuid(), now() - n * interval '1 minute' FROM generate_series(1, 20000) n;
ANALYZE public.users;
INSERT INTO public.driver_profiles (id, user_id, created_at) SELECT gen_random_uuid(), id, created_at FROM public.users u WHERE NOT EXISTS (SELECT 1 FROM public.driver_profiles d WHERE d.user_id = u.id);
ANALYZE public.driver_profiles;
INSERT INTO public.rides (id, customer_id, status, created_at) SELECT gen_random_uuid(), id, 'completed', created_at FROM public.users;
ANALYZE public.users, public.driver_profiles, public.rides;
DO $t$
DECLARE
  v_t text;
  v_line text;
  v_plan text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', (SELECT uid FROM probe.callers WHERE caller = 'admin'), true);
  FOREACH v_t IN ARRAY ARRAY['users', 'driver_profiles', 'rides'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = to_regclass('public.idx_' || v_t || '_created_at') AND i.indisvalid) THEN
      INSERT INTO rehearsal._t_fail VALUES ('I1 idx_' || v_t || '_created_at exists', NULL);
    END IF;
    v_plan := '';
    SET LOCAL ROLE authenticated;
    FOR v_line IN EXECUTE format('EXPLAIN SELECT * FROM public.%I ORDER BY created_at DESC LIMIT 20', v_t) LOOP v_plan := v_plan || v_line || E'\n'; END LOOP;
    RESET ROLE;
    IF position('idx_' || v_t || '_created_at' IN v_plan) = 0 THEN
      INSERT INTO rehearsal._t_fail VALUES ('I2 the newest ' || v_t || ' come from the index', split_part(v_plan, E'\n', 2));
    END IF;
  END LOOP;
END
$t$;
