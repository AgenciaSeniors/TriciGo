-- 00775: afternoon per-km rate for moto and triciclo, and rain declared by hand (TG-168)
--
-- Approved by the owner 2026-12-17 (TG-168: "1A 2A 3 moto A y triciclo medio B").
--
-- WHY
--   Drivers say the km "sale a 212 pesos", the lowest of the agencies, and that the
--   fare does not go up when it rains while the competition pays 400 to 600 per km
--   in the rain. Measured in production on 2026-12-17:
--   - The 212 is a 16/12 16:21 moto ride in the afternoon band (base 431 + 272/km):
--     2,316 CUP, 1,969 net for the driver, spread over 2.3 km of pickup and 6.9 km of
--     trip. Five drivers rejected it or let it expire. The afternoon is still the
--     cheapest band per km after 00723.
--   - The weather surge went on for 4 rides in 3 weeks. sync-weather reads one point
--     of Havana, and on 16/12 07:32 it saw no rain while it rained in the city.
--     Nobody can turn it on by hand: the cron overwrites weather_surge_multiplier
--     every 15 minutes.
--
-- WHAT CHANGES
--   1. Only per_km_rate_usd of the 12-18 band (at 970 CUP per dollar today):
--        moto_standard    272 -> 340 CUP/km   (0.28061 -> 0.35 USD/km, the morning rate)
--        moto_deportiva   272 -> 340 CUP/km   (same, its rules mirror the moto's)
--        triciclo_basico  292 -> 430 CUP/km   (0.30102 -> 430/970 USD/km, between
--                                              the old afternoon and the morning 572)
--      Base fare, per-minute rate and minimum fare do not move, nor any other band.
--      The USD columns are the source of truth; recompute_cup_from_usd_prices()
--      derives the CUP ones, as the FX cron does on every rate change.
--   2. Rain declared by hand. Two platform_config keys:
--        weather_manual_surge_until       the time the manual surge ends ('null': off)
--        weather_manual_surge_multiplier  how much it raises fares (1.7, the rain one)
--      get_weather_surge() returns the higher of the automatic multiplier and the
--      manual one while the manual one lasts. The kill switch (weather_surge_enabled
--      = false) still turns both off.
--   3. set_manual_rain_surge(p_hours): turns the manual surge on for 1 to 6 hours, or
--      off with 0. Admins, super admins and operators only (is_ops_staff()). The
--      platform_config_audit trigger records who did it in admin_actions.
--   The new multipliers of the automatic surge (drizzle 1.3, rain 1.7, heavy rain 2.0,
--   storm and extreme 2.2) and its several points of Havana are in sync-weather.
--
-- EXPECTED IMPACT
--   moto     6.9 km at 16:00: 2,307 -> 2,777 CUP (+20 %)
--   triciclo 3.9 km at 16:00: 2,581 -> 3,119 CUP (+21 %)
--   With the rain surge (x1.7) the same moto ride is 4,721 CUP.
--   Drivers keep 85 %.
--
-- WHAT DOES NOT MOVE
--   - The fare floor (service_type_configs.min_fare_cup) and the ceiling (00631): the
--     new afternoon rates stay at or under the highest per-km rate of each service
--     (moto 495, triciclo 932). The ceiling multiplies by the ride's own surge.
--   - Installed apps: they read pricing_rules and get_weather_surge() on every quote,
--     so they quote the new rates without an update. A ride already requested keeps
--     its estimate snapshot (strict parity), so nobody pays more than they saw.
--   - Far pickups: covered by "Sube tu oferta" with 2.0.0 (TG-36, 2026-12-05).
--
-- IDEMPOTENT: re-running writes the same values; the config keys are inserted only
-- when missing.
--
-- ROLLBACK
--   UPDATE public.pricing_rules SET per_km_rate_usd = 0.30102040816326530612 WHERE service_type = 'triciclo_basico' AND time_window_start = '12:00:00' AND is_active;
--   UPDATE public.pricing_rules SET per_km_rate_usd = 0.28061224489795918367 WHERE service_type IN ('moto_standard', 'moto_deportiva') AND time_window_start = '12:00:00' AND is_active;
--   SELECT public.recompute_cup_from_usd_prices();
--   UPDATE public.platform_config SET value = 'null' WHERE key = 'weather_manual_surge_until';
--   With the manual surge off, get_weather_surge() answers exactly as before (its old
--   body is this one without the 00775 block; md5 3234b5f63ed59dc6b6771f0c39b52cbd).

SET lock_timeout = '5s';

-- 1. Afternoon per-km rates --------------------------------------------------
DO $set$
DECLARE
  v_rows int;
  v_bad  text;
BEGIN
  -- Each targeted band, and the moto morning band it copies, exists exactly once.
  SELECT string_agg(v.slug || ' ' || v.band || ' x' || coalesce(n.cnt, 0), ', ') INTO v_bad
  FROM (VALUES ('triciclo_basico', '12:00:00'::time), ('moto_standard', '12:00:00'), ('moto_deportiva', '12:00:00'),
               ('moto_standard', '06:00:00'), ('moto_deportiva', '06:00:00')) AS v(slug, band)
  LEFT JOIN (
    SELECT service_type, time_window_start, count(*) AS cnt
    FROM public.pricing_rules
    WHERE is_active
    GROUP BY 1, 2
  ) n ON n.service_type = v.slug AND n.time_window_start = v.band
  WHERE coalesce(n.cnt, 0) <> 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00775: expected one active band each, found %', v_bad;
  END IF;

  UPDATE public.pricing_rules pr SET
    per_km_rate_usd = v.per_km_usd,
    updated_at      = now()
  FROM (VALUES
    ('triciclo_basico', 430 / 970.0),
    ('moto_standard',   0.35),
    ('moto_deportiva',  0.35)
  ) AS v(slug, per_km_usd)
  WHERE pr.service_type = v.slug
    AND pr.time_window_start = '12:00:00'
    AND pr.is_active;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 3 THEN
    RAISE EXCEPTION '00775: expected 3 updated bands, updated %', v_rows;
  END IF;
END
$set$;

-- Derive every CUP column from the current rate (same path as the FX cron).
SELECT public.recompute_cup_from_usd_prices();

-- 2. Manual rain: its two keys -------------------------------------------------
INSERT INTO public.platform_config (key, value) VALUES
  ('weather_manual_surge_until', 'null'::jsonb),
  ('weather_manual_surge_multiplier', '1.7'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 3. get_weather_surge(): the higher of the automatic and the manual multiplier --
DO $guard$
DECLARE
  v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.get_weather_surge()'::regprocedure;
  -- Production's body before this migration, or this migration's own (second run).
  IF md5(v_src) || '/' || length(v_src) <> '3234b5f63ed59dc6b6771f0c39b52cbd/377'
     AND position('00775' IN v_src) = 0 THEN
    RAISE EXCEPTION '00775: get_weather_surge() is not the body this migration replaces (%/%)', md5(v_src), length(v_src);
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_weather_surge()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_enabled TEXT;
  v_mult NUMERIC;
  v_until TIMESTAMPTZ;
BEGIN
  SELECT (value #>> '{}') INTO v_enabled FROM platform_config WHERE key = 'weather_surge_enabled';
  IF v_enabled IS NOT NULL AND lower(v_enabled) = 'false' THEN
    RETURN 1.0;
  END IF;
  v_mult := get_platform_config_numeric('weather_surge_multiplier', 1.0);
  -- 00775 (TG-168): rain declared by hand in the panel, until the time it was given. The higher
  -- multiplier wins. A value that is not a time counts as off.
  BEGIN
    SELECT (value #>> '{}')::timestamptz INTO v_until FROM platform_config WHERE key = 'weather_manual_surge_until';
  EXCEPTION WHEN OTHERS THEN
    v_until := NULL;
  END;
  IF v_until IS NOT NULL AND v_until > now() THEN
    v_mult := GREATEST(COALESCE(v_mult, 1.0),
                       COALESCE(get_platform_config_numeric('weather_manual_surge_multiplier', 1.7), 1.0));
  END IF;
  RETURN LEAST(GREATEST(COALESCE(v_mult, 1.0), 1.0), 3.0);
END;
$function$;

-- 4. set_manual_rain_surge(): the panel's "Está lloviendo" button -----------------
CREATE OR REPLACE FUNCTION public.set_manual_rain_surge(p_hours integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_until timestamptz;
BEGIN
  -- 00775 (TG-168). COALESCE: a gate that comes back NULL must refuse.
  IF NOT COALESCE(public.is_ops_staff(), false) THEN
    RAISE EXCEPTION 'set_manual_rain_surge: only admins and operators may declare rain'
      USING ERRCODE = '42501';
  END IF;
  IF p_hours IS NULL OR p_hours < 0 OR p_hours > 6 THEN
    RAISE EXCEPTION 'set_manual_rain_surge: hours must be 0 (off) to 6, got %', p_hours
      USING ERRCODE = '22023';
  END IF;
  IF p_hours > 0 THEN
    v_until := now() + make_interval(hours => p_hours);
  END IF;
  -- platform_config_audit records the caller (auth.uid()) in admin_actions.
  INSERT INTO public.platform_config (key, value, updated_at)
  VALUES ('weather_manual_surge_until', COALESCE(to_jsonb(v_until), 'null'::jsonb), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
  RETURN jsonb_build_object(
    'until', v_until,
    'multiplier', public.get_platform_config_numeric('weather_manual_surge_multiplier', 1.7));
END;
$function$;

REVOKE ALL ON FUNCTION public.set_manual_rain_surge(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_manual_rain_surge(integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.set_manual_rain_surge(integer) IS
  'TG-168 (00775): declares rain by hand for p_hours (1 to 6) or turns it off (0). Admins, super admins and operators only. get_weather_surge() applies weather_manual_surge_multiplier until then.';

-- Assertions: abort the whole migration if anything did not land. ----------------
DO $check$
DECLARE
  v_rate  numeric;
  v_bad   text;
  v_surge numeric;
BEGIN
  -- The new USD rates are in place; the motos match their morning band.
  SELECT string_agg(pr.service_type, ', ') INTO v_bad
  FROM public.pricing_rules pr
  JOIN (VALUES ('triciclo_basico', 430 / 970.0), ('moto_standard', 0.35), ('moto_deportiva', 0.35)) AS e(slug, usd)
    ON pr.service_type = e.slug
  WHERE pr.time_window_start = '12:00:00' AND pr.is_active
    AND pr.per_km_rate_usd IS DISTINCT FROM e.usd;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00775: afternoon per-km rate not set for %', v_bad;
  END IF;
  SELECT string_agg(a.service_type, ', ') INTO v_bad
  FROM public.pricing_rules a JOIN public.pricing_rules m
    ON m.service_type = a.service_type AND m.time_window_start = '06:00:00' AND m.is_active
  WHERE a.time_window_start = '12:00:00' AND a.is_active
    AND a.service_type IN ('moto_standard', 'moto_deportiva')
    AND a.per_km_rate_usd IS DISTINCT FROM m.per_km_rate_usd;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00775: afternoon moto per-km rate differs from the morning one for %', v_bad;
  END IF;

  -- The CUP columns of every band of these services follow the current rate.
  SELECT usd_cup_rate INTO v_rate FROM public.exchange_rates WHERE is_current LIMIT 1;
  IF v_rate IS NOT NULL AND v_rate > 0 THEN
    SELECT string_agg(service_type || ' ' || time_window_start, ', ') INTO v_bad
    FROM public.pricing_rules
    WHERE is_active
      AND service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
      AND (per_km_rate_cup     <> round(per_km_rate_usd     * v_rate)
        OR base_fare_cup       <> round(base_fare_usd       * v_rate)
        OR per_minute_rate_cup <> round(per_minute_rate_usd * v_rate)
        OR min_fare_cup        <> round(min_fare_usd        * v_rate));
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION '00775: CUP not recomputed for %', v_bad;
    END IF;
  END IF;

  -- The ceiling (00631) does not move: the afternoon per-km rate stays at or under the
  -- highest one of its service.
  SELECT string_agg(pr.service_type, ', ') INTO v_bad
  FROM public.pricing_rules pr
  WHERE pr.time_window_start = '12:00:00' AND pr.is_active
    AND pr.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
    AND pr.per_km_rate_usd > (SELECT max(o.per_km_rate_usd) FROM public.pricing_rules o
                              WHERE o.service_type = pr.service_type AND o.is_active
                                AND o.time_window_start <> '12:00:00');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00775: afternoon per-km rate above every other band for %', v_bad;
  END IF;

  -- Floor invariant (00593): no band's minimum may sit below the trigger's floor.
  SELECT string_agg(sc.slug, ', ') INTO v_bad
  FROM public.service_type_configs sc
  WHERE sc.slug IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
    AND sc.min_fare_cup > (SELECT min(pr.min_fare_cup) FROM public.pricing_rules pr
                           WHERE pr.service_type = sc.slug AND pr.is_active);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00775: fare floor above a band minimum for %', v_bad;
  END IF;

  -- The manual keys exist.
  IF (SELECT count(*) FROM public.platform_config
      WHERE key IN ('weather_manual_surge_until', 'weather_manual_surge_multiplier')) <> 2 THEN
    RAISE EXCEPTION '00775: manual rain keys missing';
  END IF;

  -- Who may call the button: never anon or PUBLIC.
  IF has_function_privilege('anon', 'public.set_manual_rain_surge(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00775: anon can execute set_manual_rain_surge';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.set_manual_rain_surge(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00775: authenticated cannot execute set_manual_rain_surge';
  END IF;

  -- The fare estimate still reads the surge as anon (the web books without a session,
  -- 00608's probe). The block always raises, so the role change is rolled back; any other
  -- error (permission denied) is reported as a failed probe.
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE anon;
    v_surge := public.get_weather_surge();
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '00775_probe_ok:' || coalesce(v_surge::text, 'null');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '00775_probe_ok:%' OR SQLERRM = '00775_probe_ok:null' THEN
      RAISE EXCEPTION '00775: get_weather_surge as anon failed (%)', SQLERRM;
    END IF;
  END;
END
$check$;

RESET lock_timeout;
