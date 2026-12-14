-- 00723: afternoon (12-18) per-km rate for triciclo and moto (TG-36, option a)
--
-- Approved by the owner 2026-12-05 (TG-36, "Tarifa de la tarde: opción a").
--
-- WHY
--   The afternoon band is the cheapest per km of the day, and it is the band with
--   the most requests (90 days to 2026-12-05: 66 triciclo and 37 moto requests
--   between 12 and 18). In the offers drivers saw, the afternoon paid a median of
--   204 CUP per km driven in triciclo and 148 in moto, and offers paying under
--   200 CUP per km were accepted 1 time in 10. Drivers say it "pays little".
--   Today, at 980 CUP per dollar:
--                  06-12   12-18                       18-24   00-06
--     triciclo/km   578    162 (base 1456, 0 per min)   744     941
--     moto/km       343    237 (base  436, 0 per min)   431     500
--
-- WHAT CHANGES
--   Only per_km_rate_usd of the 12-18 band, toward the morning rate. Base fare,
--   per-minute rate and minimum fare are not touched, nor any other band:
--     triciclo_basico  162 -> 295 CUP/km   (0.1654 -> 0.30102 USD/km)
--     moto_standard    237 -> 275 CUP/km   (0.2421 -> 0.28061 USD/km)
--     moto_deportiva   237 -> 275 CUP/km   (its rules mirror the moto's; the app
--                                           prices it as the moto fare -200 CUP)
--   The CUP values follow the exchange rate: the USD columns are the source of
--   truth and recompute_cup_from_usd_prices() derives the CUP ones, as the FX cron
--   does on every rate change.
--
-- EXPECTED IMPACT (measured 2026-12-05, read-only, real afternoon requests of the
-- last 90 days re-priced with the same distance)
--   triciclo: 5 km  2,266 -> 2,931 CUP; average afternoon fare +36.7 %
--             (61 requests, median 5.1 km). The morning still charges about 3,400 to
--             3,600 for the same 5 km (it adds a per-minute rate), so the drop at
--             12:00 is smaller but still there.
--   moto:     5 km  1,621 -> 1,811 CUP; average afternoon fare +12.2 %
--             (37 requests, median 6.1 km).
--   Drivers keep 85 %, so they gain in the same proportion.
--
-- WHAT DOES NOT MOVE
--   - The fare floor (tg_rides_validate_estimated_fare: service_type_configs
--     .min_fare_cup): no minimum fare changes.
--   - The fare ceiling (00631): it takes the most expensive band of each
--     component, and the new afternoon per-km rate stays under the service's
--     highest one (triciclo 941, moto 500). The highest afternoon fare of the last
--     90 days, re-priced, lands at 9.6 % of its ceiling.
--   - Installed apps: they read pricing_rules on every quote, so they quote the
--     new rate without an update. A ride already requested keeps its own estimate
--     snapshot (strict parity), so nobody is charged more than they saw.
--
-- IDEMPOTENT: re-running writes the same values.
--
-- ROLLBACK (exact per_km_rate_usd before this migration; run recompute afterwards)
--   UPDATE public.pricing_rules SET per_km_rate_usd = 0.1654 WHERE service_type = 'triciclo_basico' AND time_window_start = '12:00:00' AND is_active;
--   UPDATE public.pricing_rules SET per_km_rate_usd = 0.2421 WHERE service_type IN ('moto_standard', 'moto_deportiva') AND time_window_start = '12:00:00' AND is_active;
--   SELECT public.recompute_cup_from_usd_prices();

DO $set$
DECLARE
  v_rows int;
  v_bad  text;
BEGIN
  -- Each targeted band exists exactly once (no day-of-week split, no zone row).
  SELECT string_agg(v.slug || ' x' || coalesce(n.cnt, 0), ', ') INTO v_bad
  FROM (VALUES ('triciclo_basico'), ('moto_standard'), ('moto_deportiva')) AS v(slug)
  LEFT JOIN (
    SELECT service_type, count(*) AS cnt
    FROM public.pricing_rules
    WHERE time_window_start = '12:00:00' AND is_active
    GROUP BY service_type
  ) n ON n.service_type = v.slug
  WHERE coalesce(n.cnt, 0) <> 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00723: expected one active 12:00 band per service, found %', v_bad;
  END IF;

  UPDATE public.pricing_rules pr SET
    per_km_rate_usd = v.per_km / 980.0,
    updated_at      = now()
  FROM (VALUES
    ('triciclo_basico', 295),
    ('moto_standard',   275),
    ('moto_deportiva',  275)
  ) AS v(slug, per_km)
  WHERE pr.service_type = v.slug
    AND pr.time_window_start = '12:00:00'
    AND pr.is_active;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 3 THEN
    RAISE EXCEPTION '00723: expected 3 updated bands, updated %', v_rows;
  END IF;
END
$set$;

-- Derive every CUP column from the current rate (same path as the FX cron).
SELECT public.recompute_cup_from_usd_prices();

-- Assertions: abort the whole migration if anything did not land.
DO $check$
DECLARE
  v_rate numeric;
  v_bad  text;
BEGIN
  -- The new USD rates are in place.
  SELECT string_agg(pr.service_type, ', ') INTO v_bad
  FROM public.pricing_rules pr
  JOIN (VALUES ('triciclo_basico', 295), ('moto_standard', 275), ('moto_deportiva', 275)) AS e(slug, per_km)
    ON pr.service_type = e.slug
  WHERE pr.time_window_start = '12:00:00' AND pr.is_active
    AND round(pr.per_km_rate_usd * 980) <> e.per_km;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00723: afternoon per-km rate not set for %', v_bad;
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
      RAISE EXCEPTION '00723: CUP not recomputed for %', v_bad;
    END IF;
  END IF;

  -- The ceiling (00631) does not move: the afternoon per-km rate stays at or
  -- under the highest one of its service.
  SELECT string_agg(pr.service_type, ', ') INTO v_bad
  FROM public.pricing_rules pr
  WHERE pr.time_window_start = '12:00:00' AND pr.is_active
    AND pr.service_type IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
    AND pr.per_km_rate_usd > (SELECT max(o.per_km_rate_usd) FROM public.pricing_rules o
                              WHERE o.service_type = pr.service_type AND o.is_active
                                AND o.time_window_start <> '12:00:00');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00723: afternoon per-km rate above every other band for %', v_bad;
  END IF;

  -- Floor invariant (00593): no band's minimum may sit below the trigger's floor.
  SELECT string_agg(sc.slug, ', ') INTO v_bad
  FROM public.service_type_configs sc
  WHERE sc.slug IN ('triciclo_basico', 'moto_standard', 'moto_deportiva')
    AND sc.min_fare_cup > (SELECT min(pr.min_fare_cup) FROM public.pricing_rules pr
                           WHERE pr.service_type = sc.slug AND pr.is_active);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00723: fare floor above a band minimum for %', v_bad;
  END IF;
END
$check$;
