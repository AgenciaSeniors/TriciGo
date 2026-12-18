-- Checks of the rehearsal of migration 00775 (TG-168). A check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration, the rate checks (T1, T2, T5, T7), the manual rain
-- checks (T10) and the button checks (T11 to T13) fail.

-- Helpers. Each one works inside a subtransaction it always rolls back, so a check never leaves
-- state (rows, a role, a JWT subject) behind for the next one.

-- get_weather_surge() with the four weather keys set as given (SQL NULL: the row is absent), run as
-- p_role when given (with no JWT subject). Returns the multiplier as text, or ERR and the error.
CREATE FUNCTION rehearsal.surge_with(p_enabled jsonb, p_auto jsonb, p_until jsonb, p_manual jsonb,
                                     p_role text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_out text;
  r     record;
BEGIN
  BEGIN
    FOR r IN
      SELECT * FROM (VALUES ('weather_surge_enabled', p_enabled), ('weather_surge_multiplier', p_auto),
                            ('weather_manual_surge_until', p_until),
                            ('weather_manual_surge_multiplier', p_manual)) AS v(k, val)
    LOOP
      DELETE FROM public.platform_config WHERE key = r.k;
      IF r.val IS NOT NULL THEN
        INSERT INTO public.platform_config (key, value) VALUES (r.k, r.val);
      END IF;
    END LOOP;
    IF p_role IS NOT NULL THEN
      PERFORM set_config('request.jwt.claim.sub', '', true);
      EXECUTE format('SET LOCAL ROLE %I', p_role);
    END IF;
    v_out := public.get_weather_surge()::text;
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'rehearsal_rollback';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'rehearsal_rollback' THEN v_out := 'ERR ' || SQLSTATE || ' ' || SQLERRM; END IF;
    WHEN OTHERS THEN
      v_out := 'ERR ' || SQLSTATE || ' ' || SQLERRM;
  END;
  RETURN v_out;
END
$f$;

-- set_manual_rain_surge(p_hours) as the user p_user (NULL: no JWT subject) under p_role, after
-- setting weather_manual_surge_until to p_preset when given. Returns
--   {state: 'ok' or the SQLSTATE, until_ok, res_ok, audited}
-- until_ok: the stored end is now() + p_hours ('null' for 0); res_ok: the result names that end and
-- the 1.7 multiplier; audited: admin_actions rows for the key written under p_user.
CREATE FUNCTION rehearsal.rain_as(p_user uuid, p_role text, p_hours int, p_preset jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_out   jsonb;
  v_res   jsonb;
  v_val   jsonb;
  v_until timestamptz;
  v_n     int;
BEGIN
  IF to_regprocedure('public.set_manual_rain_surge(integer)') IS NULL THEN
    RETURN jsonb_build_object('state', 'missing');
  END IF;
  BEGIN
    IF p_preset IS NOT NULL THEN
      UPDATE public.platform_config SET value = p_preset WHERE key = 'weather_manual_surge_until';
    END IF;
    PERFORM set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    v_res := public.set_manual_rain_surge(p_hours);
    EXECUTE 'RESET ROLE';
    SELECT value INTO v_val FROM public.platform_config WHERE key = 'weather_manual_surge_until';
    v_until := CASE WHEN p_hours > 0 THEN now() + make_interval(hours => p_hours) END;
    SELECT count(*) INTO v_n FROM public.admin_actions
    WHERE target_id = 'weather_manual_surge_until' AND admin_id = p_user;
    v_out := jsonb_build_object(
      'state', 'ok',
      'until_ok', CASE WHEN v_until IS NULL THEN v_val = 'null'::jsonb
                       ELSE (v_val #>> '{}')::timestamptz = v_until END,
      'res_ok', (v_res->>'until')::timestamptz IS NOT DISTINCT FROM v_until
                AND (v_res->>'multiplier')::numeric = 1.7,
      'audited', v_n);
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'rehearsal_rollback';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'rehearsal_rollback' THEN v_out := jsonb_build_object('state', SQLSTATE, 'error', SQLERRM); END IF;
    WHEN OTHERS THEN
      v_out := jsonb_build_object('state', SQLSTATE, 'error', SQLERRM);
  END;
  RETURN v_out;
END
$f$;

-- Rows a direct UPDATE of weather_manual_surge_until changes as p_user (the table's RLS).
CREATE FUNCTION rehearsal.direct_update_as(p_user uuid) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_n   int;
  v_out text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
    SET LOCAL ROLE authenticated;
    UPDATE public.platform_config SET value = '"2030-01-01T00:00:00Z"'
    WHERE key IN ('weather_manual_surge_until', 'weather_surge_multiplier');
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_out := v_n::text;
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'rehearsal_rollback';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'rehearsal_rollback' THEN v_out := 'ERR ' || SQLSTATE; END IF;
    WHEN OTHERS THEN
      v_out := 'ERR ' || SQLSTATE;
  END;
  RETURN v_out;
END
$f$;

-- 1. Afternoon rates --------------------------------------------------------------------------
DO $t$
DECLARE
  r     record;
  v_bad text;
BEGIN
  -- T1: the afternoon per-km rate in CUP, at 970 CUP per dollar.
  FOR r IN
    SELECT e.slug, e.per_km, pr.per_km_rate_cup
    FROM (VALUES ('triciclo_basico', 430), ('moto_standard', 340), ('moto_deportiva', 340)) AS e(slug, per_km)
    LEFT JOIN public.pricing_rules pr
      ON pr.service_type = e.slug AND pr.time_window_start = '12:00:00' AND pr.is_active
  LOOP
    IF r.per_km_rate_cup IS DISTINCT FROM r.per_km THEN
      INSERT INTO rehearsal._t_fail VALUES ('T1 ' || r.slug || ' 12-18 per km = ' || r.per_km || ' CUP',
        'got ' || coalesce(r.per_km_rate_cup::text, 'NULL'));
    END IF;
  END LOOP;

  -- T2: the USD column, the source of truth, carries the new rate; the motos the morning's.
  SELECT string_agg(pr.service_type || '=' || coalesce(pr.per_km_rate_usd::text, 'NULL'), ', ') INTO v_bad
  FROM public.pricing_rules pr
  JOIN (VALUES ('triciclo_basico', 430 / 970.0), ('moto_standard', 0.35), ('moto_deportiva', 0.35)) AS e(slug, usd)
    ON pr.service_type = e.slug
  WHERE pr.time_window_start = '12:00:00' AND pr.is_active
    AND pr.per_km_rate_usd IS DISTINCT FROM e.usd;
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 per_km_rate_usd of the afternoon band', v_bad);
  END IF;

  -- T3: in the three afternoon bands only the per-km rate moved.
  SELECT string_agg(n.service_type, ', ') INTO v_bad
  FROM public.pricing_rules n JOIN snap.pricing_rules o USING (id)
  WHERE n.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
    AND n.time_window_start = '12:00:00'
    AND (to_jsonb(n) - 'updated_at' - 'per_km_rate_usd' - 'per_km_rate_cup')
        IS DISTINCT FROM (to_jsonb(o) - 'updated_at' - 'per_km_rate_usd' - 'per_km_rate_cup');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 only the per-km rate of the afternoon band moves', v_bad);
  END IF;

  -- T4: every other band, and every service default, is untouched (all columns but updated_at).
  SELECT string_agg(n.service_type || ' ' || n.time_window_start, ', ') INTO v_bad
  FROM public.pricing_rules n JOIN snap.pricing_rules o USING (id)
  WHERE NOT (n.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
             AND n.time_window_start = '12:00:00')
    AND (to_jsonb(n) - 'updated_at') IS DISTINCT FROM (to_jsonb(o) - 'updated_at');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 other bands untouched', v_bad);
  END IF;
  IF (SELECT count(*) FROM public.pricing_rules) <> (SELECT count(*) FROM snap.pricing_rules) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 no band added or removed', NULL);
  END IF;
  SELECT string_agg(n.slug, ', ') INTO v_bad
  FROM public.service_type_configs n JOIN snap.service_type_configs o USING (id)
  WHERE (to_jsonb(n) - 'updated_at') IS DISTINCT FROM (to_jsonb(o) - 'updated_at');
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 service defaults and fare floor untouched', v_bad);
  END IF;

  -- T5: a 5 km afternoon trip (per minute is 0 in this band), as the app computes it:
  -- max(base + km x per_km + min x per_min, minimum).
  FOR r IN
    SELECT e.slug, e.fare,
           greatest(pr.base_fare_cup + 5 * pr.per_km_rate_cup, pr.min_fare_cup) AS got
    FROM (VALUES ('triciclo_basico', 3592), ('moto_standard', 2131), ('moto_deportiva', 2131)) AS e(slug, fare)
    JOIN public.pricing_rules pr ON pr.service_type = e.slug AND pr.time_window_start = '12:00:00' AND pr.is_active
  LOOP
    IF r.got IS DISTINCT FROM r.fare THEN
      INSERT INTO rehearsal._t_fail VALUES ('T5 ' || r.slug || ' 5 km at 14:00 = ' || r.fare, 'got ' || r.got);
    END IF;
  END LOOP;

  -- T6: the ceiling of 00631 takes each component's highest value across the service's bands and
  -- default; none of them moves.
  SELECT string_agg(service_type, ', ') INTO v_bad FROM (
    SELECT service_type, max(base_fare_cup) b, max(per_km_rate_cup) k, max(per_minute_rate_cup) m, max(min_fare_cup) f
    FROM (SELECT service_type, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM public.pricing_rules WHERE is_active
          UNION ALL SELECT slug, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM public.service_type_configs) u
    GROUP BY 1
    EXCEPT
    SELECT service_type, max(base_fare_cup), max(per_km_rate_cup), max(per_minute_rate_cup), max(min_fare_cup)
    FROM (SELECT service_type, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM snap.pricing_rules WHERE is_active
          UNION ALL SELECT slug, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM snap.service_type_configs) u
    GROUP BY 1
  ) d;
  IF v_bad IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 the ceiling components do not move', v_bad);
  END IF;

  -- T7: the moto afternoon equals its morning per km; the triciclo one stays under its morning.
  FOR r IN
    SELECT a.service_type, a.per_km_rate_cup AS pm, m.per_km_rate_cup AS am
    FROM public.pricing_rules a JOIN public.pricing_rules m
      ON m.service_type = a.service_type AND m.time_window_start = '06:00:00' AND m.is_active
    WHERE a.time_window_start = '12:00:00' AND a.is_active
      AND a.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
  LOOP
    IF (r.service_type = 'triciclo_basico' AND r.pm >= r.am)
       OR (r.service_type <> 'triciclo_basico' AND r.pm <> r.am) THEN
      INSERT INTO rehearsal._t_fail VALUES ('T7 ' || r.service_type || ' afternoon against morning per km',
        r.pm || ' vs ' || r.am);
    END IF;
  END LOOP;
END
$t$;

-- T8: the next FX run (recompute at the same rate) changes nothing: the CUP values are its own.
DO $t$
DECLARE
  v_before jsonb;
  v_after  jsonb;
BEGIN
  SELECT jsonb_agg(to_jsonb(p) - 'updated_at' ORDER BY id) INTO v_before FROM public.pricing_rules p;
  PERFORM public.recompute_cup_from_usd_prices();
  SELECT jsonb_agg(to_jsonb(p) - 'updated_at' ORDER BY id) INTO v_after FROM public.pricing_rules p;
  IF v_before IS DISTINCT FROM v_after THEN
    INSERT INTO rehearsal._t_fail VALUES ('T8 a recompute at the same rate changes nothing', NULL);
  END IF;
END
$t$;

-- 2. Manual rain ------------------------------------------------------------------------------
DO $t$
DECLARE
  r record;
BEGIN
  -- T9: the two keys, off and at 1.7.
  IF (SELECT value FROM public.platform_config WHERE key = 'weather_manual_surge_until') IS DISTINCT FROM 'null'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('T9 weather_manual_surge_until starts off (null)', NULL);
  END IF;
  IF (SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = 'weather_manual_surge_multiplier')
     IS DISTINCT FROM 1.7 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T9 weather_manual_surge_multiplier = 1.7', NULL);
  END IF;

  -- T10: get_weather_surge() with the manual rain. Columns: name, switch, automatic multiplier,
  -- manual end, manual multiplier, role, expected.
  FOR r IN
    SELECT * FROM (VALUES
      ('off: the automatic value',                 'true'::jsonb,  '"1"'::jsonb,   'null'::jsonb,                            '1.7'::jsonb, NULL::text, 1.0),
      ('on: 1.7 over a clear sky',                 'true'::jsonb,  '"1"'::jsonb,   to_jsonb(now() + interval '1 hour'),      '1.7'::jsonb, NULL::text, 1.7),
      ('on: a higher automatic value wins',        'true'::jsonb,  '"2"'::jsonb,   to_jsonb(now() + interval '1 hour'),      '1.7'::jsonb, NULL::text, 2.0),
      ('on: the manual one wins over drizzle',     'true'::jsonb,  '"1.3"'::jsonb, to_jsonb(now() + interval '1 hour'),      '"1.7"'::jsonb, NULL::text, 1.7),
      ('expired: the automatic value',             'true'::jsonb,  '"1.3"'::jsonb, to_jsonb(now() - interval '1 minute'),    '1.7'::jsonb, NULL::text, 1.3),
      ('the kill switch turns the manual off',     'false'::jsonb, '"1"'::jsonb,   to_jsonb(now() + interval '1 hour'),      '1.7'::jsonb, NULL::text, 1.0),
      ('a value that is not a time counts as off', 'true'::jsonb,  '"1"'::jsonb,   '"mañana"'::jsonb,                        '1.7'::jsonb, NULL::text, 1.0),
      ('a manual multiplier is capped at 3',       'true'::jsonb,  '"1"'::jsonb,   to_jsonb(now() + interval '1 hour'),      '5'::jsonb,   NULL::text, 3.0),
      ('a missing manual multiplier means 1.7',    'true'::jsonb,  '"1"'::jsonb,   to_jsonb(now() + interval '1 hour'),      NULL::jsonb,  NULL::text, 1.7),
      ('the web without a session reads it (anon)', 'true'::jsonb, '"1"'::jsonb,   to_jsonb(now() + interval '1 hour'),      '1.7'::jsonb, 'anon',     1.7),
      ('a signed-in rider reads it',               'true'::jsonb,  '"1"'::jsonb,   to_jsonb(now() + interval '1 hour'),      '1.7'::jsonb, 'authenticated', 1.7)
    ) AS v(name, enabled, auto, until_v, manual, role, want)
  LOOP
    DECLARE
      v_got text := rehearsal.surge_with(r.enabled, r.auto, r.until_v, r.manual, r.role);
    BEGIN
      IF v_got LIKE 'ERR%' OR v_got::numeric IS DISTINCT FROM r.want THEN
        INSERT INTO rehearsal._t_fail VALUES ('T10 ' || r.name || ' = ' || r.want, 'got ' || v_got);
      END IF;
    END;
  END LOOP;
END
$t$;

-- 3. The button: set_manual_rain_surge() ------------------------------------------------------
DO $t$
DECLARE
  r     record;
  v_res jsonb;
  v_got text;
  v_oid regprocedure := to_regprocedure('public.set_manual_rain_surge(integer)');
BEGIN
  -- T11: who may press it, and what it writes. Columns: name, user, role, hours, preset, state.
  FOR r IN
    SELECT * FROM (VALUES
      ('a passenger is refused',          '00000000-0000-4000-8000-000000000001'::uuid, 'authenticated', 2, NULL::jsonb, '42501'),
      ('a driver is refused',             '00000000-0000-4000-8000-000000000002'::uuid, 'authenticated', 2, NULL::jsonb, '42501'),
      ('marketing is refused',            '00000000-0000-4000-8000-000000000006'::uuid, 'authenticated', 2, NULL::jsonb, '42501'),
      ('no session is refused',           NULL::uuid,                                   'authenticated', 2, NULL::jsonb, '42501'),
      ('anon has no EXECUTE',             NULL::uuid,                                   'anon',          2, NULL::jsonb, '42501'),
      ('the service key is not a person', NULL::uuid,                                   'service_role',  2, NULL::jsonb, '42501'),
      ('an operator turns it on',         '00000000-0000-4000-8000-000000000005'::uuid, 'authenticated', 2, NULL::jsonb, 'ok'),
      ('an admin turns it on',            '00000000-0000-4000-8000-000000000003'::uuid, 'authenticated', 2, NULL::jsonb, 'ok'),
      ('a super admin turns it on',       '00000000-0000-4000-8000-000000000004'::uuid, 'authenticated', 2, NULL::jsonb, 'ok'),
      ('6 hours is the most',             '00000000-0000-4000-8000-000000000005'::uuid, 'authenticated', 6, NULL::jsonb, 'ok'),
      ('0 turns it off',                  '00000000-0000-4000-8000-000000000005'::uuid, 'authenticated', 0, to_jsonb(now() + interval '1 hour'), 'ok'),
      ('7 hours is refused',              '00000000-0000-4000-8000-000000000005'::uuid, 'authenticated', 7, NULL::jsonb, '22023'),
      ('a negative hour is refused',      '00000000-0000-4000-8000-000000000005'::uuid, 'authenticated', -1, NULL::jsonb, '22023'),
      ('no hours is refused',             '00000000-0000-4000-8000-000000000005'::uuid, 'authenticated', NULL::int, NULL::jsonb, '22023')
    ) AS v(name, uid, role, hours, preset, state)
  LOOP
    v_res := rehearsal.rain_as(r.uid, r.role, r.hours, r.preset);
    IF v_res->>'state' IS DISTINCT FROM r.state THEN
      INSERT INTO rehearsal._t_fail VALUES ('T11 ' || r.name, 'expected ' || r.state || ', got ' || v_res::text);
    ELSIF r.state = 'ok' AND NOT ((v_res->>'until_ok')::boolean AND (v_res->>'res_ok')::boolean) THEN
      INSERT INTO rehearsal._t_fail VALUES ('T11 ' || r.name || ': stored end and result', v_res::text);
    ELSIF r.state = 'ok' AND (v_res->>'audited')::int <> 1 THEN
      INSERT INTO rehearsal._t_fail VALUES ('T11 ' || r.name || ': admin_actions names the person', v_res::text);
    END IF;
  END LOOP;

  -- T12: the operator cannot write platform_config directly (super admins only): the button is
  -- its only way. A super admin still can.
  v_got := rehearsal.direct_update_as('00000000-0000-4000-8000-000000000005');
  IF v_got IS DISTINCT FROM '0' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T12 an operator writes no platform_config row directly', 'got ' || v_got);
  END IF;
  v_got := rehearsal.direct_update_as('00000000-0000-4000-8000-000000000004');
  IF v_got IS DISTINCT FROM '2' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T12 a super admin still writes platform_config', 'got ' || v_got);
  END IF;

  -- T13: the function's shape and grants; get_weather_surge keeps its own.
  IF v_oid IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T13 set_manual_rain_surge(integer) exists', NULL);
  ELSE
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
       OR NOT (SELECT 'search_path=public, pg_catalog' = ANY (proconfig) FROM pg_proc WHERE oid = v_oid) THEN
      INSERT INTO rehearsal._t_fail VALUES ('T13 set_manual_rain_surge is SECURITY DEFINER with a fixed search_path',
        (SELECT array_to_string(proconfig, ';') FROM pg_proc WHERE oid = v_oid));
    END IF;
    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = v_oid AND a.grantee = 0) THEN
      INSERT INTO rehearsal._t_fail VALUES ('T13 neither anon nor PUBLIC may execute set_manual_rain_surge', NULL);
    END IF;
    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
      INSERT INTO rehearsal._t_fail VALUES ('T13 authenticated may execute set_manual_rain_surge', NULL);
    END IF;
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_weather_surge()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_weather_surge()', 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
                WHERE p.oid = 'public.get_weather_surge()'::regprocedure AND a.grantee = 0) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T13 get_weather_surge keeps its grants (anon and authenticated, not PUBLIC)', NULL);
  END IF;
END
$t$;
