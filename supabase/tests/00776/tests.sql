-- Checks of the rehearsal of 00776. Each failed check inserts a row into rehearsal._t_fail.
-- The searches below are the SQL the panel's OR asks PostgREST for (panelRideSearch in
-- packages/api/src/services/_search.ts): both addresses and both names by the text, both phones
-- by the digits of a phone-like text, and a bare 8-hex prefix as one more arm on the id.

-- Runs a count as one caller: a role (authenticated or anon) and a subject (or none).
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
END $$;

CREATE FUNCTION rehearsal.check(p_name text, p_got bigint, p_want bigint) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %s, want %s', p_got, p_want));
  END IF;
END $$;

-- A search in SQL: the six arms, the phone arms by digits when the text is phone-like.
CREATE FUNCTION rehearsal.search(p_text text, p_extra text DEFAULT 'true') RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  t text := btrim(p_text);
  digits text := regexp_replace(btrim(p_text), '\D', '', 'g');
  like_t text;
  like_p text;
  code text;
BEGIN
  like_t := quote_literal('%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%');
  like_p := CASE WHEN t ~ '^[0-9[:space:]+().-]+$' AND length(digits) >= 3 THEN quote_literal('%' || digits || '%') ELSE like_t END;
  code := CASE WHEN t ~* '^[0-9a-f]{8}$' THEN lower(t) END;
  RETURN format('SELECT count(*) FROM public.panel_ride_search WHERE (%s) AND (pickup_address ILIKE %s OR dropoff_address ILIKE %s '
    || 'OR passenger_name ILIKE %s OR driver_name ILIKE %s OR passenger_phone ILIKE %s OR driver_phone ILIKE %s%s)',
    p_extra, like_t, like_t, like_t, like_t, like_p, like_p,
    CASE WHEN code IS NULL THEN '' ELSE format(' OR (id >= %L AND id <= %L)', code || '-0000-0000-0000-000000000000', code || '-ffff-ffff-ffff-ffffffffffff') END);
END $$;

-- 0. The view exists; everything else needs it.
DO $t$
BEGIN
  IF to_regclass('public.panel_ride_search') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('00 the migration creates public.panel_ride_search', NULL);
  END IF;
END
$t$;

DO $t$
DECLARE
  c_admin constant text := 'a0000000-0000-4000-8000-0000000000a1';
  c_super constant text := 'a0000000-0000-4000-8000-0000000000a2';
  c_mkt   constant text := 'a0000000-0000-4000-8000-0000000000a3';
  c_ops   constant text := 'a0000000-0000-4000-8000-0000000000a4';
  c_cust  constant text := 'c0000000-0000-4000-8000-0000000000c1';
  c_other constant text := 'c0000000-0000-4000-8000-0000000000c3';
  c_all   constant text := 'SELECT count(*) FROM public.panel_ride_search';
  v_total bigint;
  v_caller text;
  v_cols text[];
  v_denied boolean;
BEGIN
  IF to_regclass('public.panel_ride_search') IS NULL THEN RETURN; END IF;
  SELECT count(*) INTO v_total FROM public.rides;

  -- Matrix: every panel role reads every ride once; parent cardinality equals panel_rides.
  FOREACH v_caller IN ARRAY ARRAY[c_admin, c_super, c_mkt, c_ops] LOOP
    PERFORM rehearsal.check('01 panel caller ' || v_caller || ' reads every ride', rehearsal.q('authenticated', v_caller, c_all), v_total);
    PERFORM rehearsal.check('02 panel caller ' || v_caller || ' same rows as panel_rides',
      rehearsal.q('authenticated', v_caller, c_all), rehearsal.q('authenticated', v_caller, 'SELECT count(*) FROM public.panel_rides'));
    PERFORM rehearsal.check('03 panel caller ' || v_caller || ' one row per id',
      rehearsal.q('authenticated', v_caller, 'SELECT count(DISTINCT id) FROM public.panel_ride_search'), v_total);
  END LOOP;
  -- A customer (even for their own phone), a second ordinary account and a subjectless caller read nothing.
  PERFORM rehearsal.check('04 customer reads no panel ride', rehearsal.q('authenticated', c_cust, c_all), 0);
  PERFORM rehearsal.check('05 customer finds no ride by own phone', rehearsal.q('authenticated', c_cust, rehearsal.search('+5355550100')), 0);
  PERFORM rehearsal.check('06 other account finds no other user ride', rehearsal.q('authenticated', c_other, rehearsal.search('Luz')), 0);
  PERFORM rehearsal.check('07 subjectless authenticated reads nothing', rehearsal.q('authenticated', NULL, c_all), 0);
  PERFORM rehearsal.check('08 service_role subjectless reads nothing', rehearsal.q('service_role', NULL, c_all), 0);
  BEGIN
    PERFORM rehearsal.q('anon', NULL, c_all);
    v_denied := false;
  EXCEPTION WHEN insufficient_privilege THEN v_denied := true;
  END;
  IF NOT v_denied THEN INSERT INTO rehearsal._t_fail VALUES ('09 anon SELECT is denied', NULL); END IF;

  -- No writes for authenticated.
  BEGIN
    PERFORM rehearsal.q('authenticated', c_admin,
      'WITH x AS (DELETE FROM public.panel_ride_search RETURNING 1) SELECT count(*) FROM x');
    INSERT INTO rehearsal._t_fail VALUES ('10 authenticated cannot delete through the view', NULL);
  EXCEPTION WHEN insufficient_privilege OR object_not_in_prerequisite_state OR feature_not_supported THEN NULL;
  END;
  IF has_table_privilege('authenticated', 'public.panel_ride_search', 'INSERT')
     OR has_table_privilege('authenticated', 'public.panel_ride_search', 'UPDATE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('11 authenticated has no write privilege', NULL);
  END IF;

  -- Exact projection: panel_rides' columns in order, then the four search columns. No email or plate.
  SELECT array_agg(a.attname::text ORDER BY a.attnum) INTO v_cols FROM pg_attribute a
  WHERE a.attrelid = 'public.panel_ride_search'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_cols IS DISTINCT FROM (SELECT array_agg(a.attname::text ORDER BY a.attnum) FROM pg_attribute a
      WHERE a.attrelid = 'public.panel_rides'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
      || ARRAY['passenger_name', 'passenger_phone', 'driver_name', 'driver_phone'] THEN
    INSERT INTO rehearsal._t_fail VALUES ('12 exact projection', array_to_string(v_cols, ','));
  END IF;
  IF NOT (SELECT reloptions @> ARRAY['security_invoker=true', 'security_barrier=true'] FROM pg_class
          WHERE oid = 'public.panel_ride_search'::regclass) THEN
    INSERT INTO rehearsal._t_fail VALUES ('13 invoker and barrier options', NULL);
  END IF;

  -- The original views are unchanged.
  IF EXISTS (SELECT 1 FROM scaffold.viewdefs v JOIN pg_class c ON c.relname = v.name AND c.relnamespace = 'public'::regnamespace
             WHERE md5(pg_get_viewdef(c.oid)) <> v.def_md5 OR c.reloptions::text IS DISTINCT FROM v.options) THEN
    INSERT INTO rehearsal._t_fail VALUES ('14 panel_rides and panel_driver_profiles unchanged', NULL);
  END IF;

  -- R1: both parties, once each; no driver needed for an address; no email arm.
  PERFORM rehearsal.check('R1 Luz finds A and C once each', rehearsal.q('authenticated', c_ops, rehearsal.search('Luz')), 2);
  PERFORM rehearsal.check('R1 Sol finds only A', rehearsal.q('authenticated', c_ops, rehearsal.search('Sol')), 1);
  PERFORM rehearsal.check('R1 driver phone written with signs', rehearsal.q('authenticated', c_ops, rehearsal.search('+53 5555-0200')), 1);
  PERFORM rehearsal.check('R1 comma address without driver', rehearsal.q('authenticated', c_ops, rehearsal.search('Hotel, Nacional')), 1);
  PERFORM rehearsal.check('R1 dropoff-only match', rehearsal.q('authenticated', c_ops, rehearsal.search('Plaza Vieja')), 1);
  PERFORM rehearsal.check('R1 driver email gives nothing', rehearsal.q('authenticated', c_ops, rehearsal.search('sol@example.invalid')), 0);
  PERFORM rehearsal.check('R1 same for marketing', rehearsal.q('authenticated', c_mkt, rehearsal.search('Luz')), 2);

  -- R2: a bare prefix searches the code and the phones, counting a ride once; #code is the range only.
  PERFORM rehearsal.check('R2 bare 55550100 finds the code and A', rehearsal.q('authenticated', c_admin, rehearsal.search('55550100')), 2);
  PERFORM rehearsal.check('R2 #55550100 finds only the code', rehearsal.q('authenticated', c_admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE id >= ''55550100-0000-0000-0000-000000000000'' AND id <= ''55550100-ffff-ffff-ffff-ffffffffffff'''), 1);
  PERFORM rehearsal.check('R2 #F1A2B3C4 keeps both inclusive bounds only', rehearsal.q('authenticated', c_admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE id >= ''f1a2b3c4-0000-0000-0000-000000000000'' AND id <= ''f1a2b3c4-ffff-ffff-ffff-ffffffffffff'''), 2);

  -- R3: the filters, ANDed with the search union.
  PERFORM rehearsal.check('R3 Mixto', rehearsal.q('authenticated', c_admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE payment_method = ''mixed'''), 2);
  PERFORM rehearsal.check('R3 Mensajeria', rehearsal.q('authenticated', c_admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE (ride_mode = ''cargo'' OR service_type = ''mensajeria'')'), 3);
  PERFORM rehearsal.check('R3 Mensajeria and Mixto', rehearsal.q('authenticated', c_admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE (ride_mode = ''cargo'' OR service_type = ''mensajeria'') AND payment_method = ''mixed'''), 1);
  PERFORM rehearsal.check('R3 Moto and cargo', rehearsal.q('authenticated', c_admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE service_type = ''moto_standard'' AND ride_mode = ''cargo'''), 1);
  PERFORM rehearsal.check('R3 combined with a party term on another row', rehearsal.q('authenticated', c_admin,
    rehearsal.search('Zeta Unica', '(ride_mode = ''cargo'' OR service_type = ''mensajeria'') AND payment_method = ''mixed''')), 0);
  PERFORM rehearsal.check('R3 Tarjeta groups both processors', rehearsal.q('authenticated', c_admin,
    'SELECT count(*) FROM public.panel_ride_search WHERE payment_method IN (''tropipay'', ''stripe'')'), 2);

  -- Invoker RLS on the passenger: the hidden customer's ride stays, with no readable name.
  PERFORM rehearsal.check('15 hidden passenger ride stays', rehearsal.q('authenticated', c_ops,
    'SELECT count(*) FROM public.panel_ride_search WHERE id = ''40000000-0000-4000-8000-000000000001'' AND passenger_name IS NULL'), 1);
  PERFORM rehearsal.check('16 hidden passenger is not searchable', rehearsal.q('authenticated', c_ops, rehearsal.search('Oculta Prueba')), 0);
  PERFORM rehearsal.check('17 hidden ride still found by address', rehearsal.q('authenticated', c_ops, rehearsal.search('Calle Oculta')), 1);
END
$t$;
