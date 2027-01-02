-- Checks of the rehearsal of 00784. Each failed check inserts a row into rehearsal._t_fail.
-- Fixture marks: ride ...0a has the test driver d1 (driver_is_test), ride ...0c has the test
-- customer c4 (customer_is_test). 17 panel rides in all.

CREATE FUNCTION rehearsal.q(p_role text, p_sub text, p_sql text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub, ''), true);
  PERFORM set_config('role', p_role, true);
  EXECUTE p_sql INTO n;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN n;
EXCEPTION WHEN undefined_column OR insufficient_privilege THEN
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN -1;
END $$;

CREATE FUNCTION rehearsal.check(p_name text, p_got bigint, p_want bigint) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %s, want %s', p_got, p_want));
  END IF;
END $$;

DO $t$
DECLARE
  admin text := 'a0000000-0000-4000-8000-0000000000a1';
  cols text[];
BEGIN
  -- T1: the two marks are the last columns, after 00776's 52.
  SELECT array_agg(a.attname::text ORDER BY a.attnum) INTO cols
  FROM pg_attribute a WHERE a.attrelid = 'public.panel_ride_search'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  PERFORM rehearsal.check('T1 column count', cardinality(cols), 54);
  IF cols[53:54] IS DISTINCT FROM ARRAY['customer_is_test', 'driver_is_test'] THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the marks are the last two columns', cols::text);
  END IF;
  IF cols[49:52] IS DISTINCT FROM ARRAY['passenger_name', 'passenger_phone', 'driver_name', 'driver_phone'] THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the 00776 search columns stay', cols::text);
  END IF;

  -- T2: the marks match panel_rides, row by row, for a panel role.
  PERFORM rehearsal.check('T2 customer_is_test rows', rehearsal.q('authenticated', admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE customer_is_test'), 1);
  PERFORM rehearsal.check('T2 driver_is_test rows', rehearsal.q('authenticated', admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE driver_is_test'), 1);
  PERFORM rehearsal.check('T2 the test customer ride', rehearsal.q('authenticated', admin,
    $$SELECT count(*) FROM public.panel_ride_search WHERE customer_is_test AND id = '10000000-0000-4000-8000-00000000000c'$$), 1);
  PERFORM rehearsal.check('T2 the test driver ride', rehearsal.q('authenticated', admin,
    $$SELECT count(*) FROM public.panel_ride_search WHERE driver_is_test AND id = '10000000-0000-4000-8000-00000000000a'$$), 1);
  PERFORM rehearsal.check('T2 marks equal panel_rides', rehearsal.q('authenticated', admin,
    'SELECT count(*) FROM public.panel_ride_search s JOIN public.panel_rides r USING (id)
     WHERE s.customer_is_test IS DISTINCT FROM r.customer_is_test OR s.driver_is_test IS DISTINCT FROM r.driver_is_test'), 0);

  -- T3: the panel filter tests=hide (customer_is_test = false) with a search keeps the rest.
  PERFORM rehearsal.check('T3 search "Luz" without test accounts', rehearsal.q('authenticated', admin,
    $$SELECT count(*) FROM public.panel_ride_search WHERE customer_is_test = false
      AND (passenger_name ILIKE '%Luz%' OR driver_name ILIKE '%Luz%')$$), 1);
  PERFORM rehearsal.check('T3 search "Luz" with test accounts', rehearsal.q('authenticated', admin,
    $$SELECT count(*) FROM public.panel_ride_search WHERE passenger_name ILIKE '%Luz%' OR driver_name ILIKE '%Luz%'$$), 2);
  PERFORM rehearsal.check('T3 every row once', rehearsal.q('authenticated', admin,
    'SELECT count(*) FROM public.panel_ride_search'), 17);

  -- T4: the gate is unchanged: other panel roles read all, a customer none, anon no grant.
  PERFORM rehearsal.check('T4 marketing', rehearsal.q('authenticated', 'a0000000-0000-4000-8000-0000000000a3',
    'SELECT count(*) FROM public.panel_ride_search'), 17);
  PERFORM rehearsal.check('T4 operator', rehearsal.q('authenticated', 'a0000000-0000-4000-8000-0000000000a4',
    'SELECT count(*) FROM public.panel_ride_search'), 17);
  PERFORM rehearsal.check('T4 customer', rehearsal.q('authenticated', 'c0000000-0000-4000-8000-0000000000c1',
    'SELECT count(*) FROM public.panel_ride_search'), 0);
  PERFORM rehearsal.check('T4 anon', rehearsal.q('anon', NULL, 'SELECT count(*) FROM public.panel_ride_search'), -1);

  -- T5: options and grants.
  IF NOT ((SELECT reloptions FROM pg_class WHERE oid = 'public.panel_ride_search'::regclass)
          @> ARRAY['security_invoker=true', 'security_barrier=true']) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 options', NULL);
  END IF;
  IF has_table_privilege('anon', 'public.panel_ride_search', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.panel_ride_search', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.panel_ride_search', 'SELECT')
     OR has_table_privilege('authenticated', 'public.panel_ride_search', 'INSERT')
     OR has_table_privilege('authenticated', 'public.panel_ride_search', 'UPDATE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 grants', NULL);
  END IF;

  -- T6: the two views 00784 reads from are not changed.
  PERFORM rehearsal.check('T6 panel_rides and panel_driver_profiles unchanged', (
    SELECT count(*) FROM scaffold.viewdefs v JOIN pg_class c ON c.relname = v.name AND c.relnamespace = 'public'::regnamespace
    WHERE md5(pg_get_viewdef(c.oid)) = v.def_md5 AND c.reloptions::text IS NOT DISTINCT FROM v.options), 2);
END
$t$;
