-- 00854: the triciclo's minimum fare at night stays under the auto's (TG-2)
--
-- Approved by the owner 2026-12-25 (TG-2, fourth decision: "Sí, corrígelo").
--
-- WHY
--   On a short trip (under about 3 km) a triciclo cost more than an auto from 18:00 to 06:00,
--   because of the minimum fare. At 970 CUP per dollar (2026-12-25):
--                 day     18-24    00-06
--     triciclo   1,684    3,433    5,278
--     auto       1,953    3,347    4,142
--
-- WHAT CHANGES
--   Only min_fare_usd of two bands of triciclo_basico, to the share of the auto's minimum that
--   the day bands already have (0.86):
--     18-24   3,433 -> 2,900 CUP   (3.5394 -> 2.98969 USD)
--     00-06   5,278 -> 3,550 CUP   (5.4409 -> 3.65979 USD)
--   Base, per km, per minute and waiting rates do not move, nor any band of the auto or the moto.
--   Prices are not lowered across the night on purpose: in the 60 days to 2026-12-25 only 19 % of
--   the requests between 18 and 24 got a driver, against about 40 % by day.
--
-- WHAT DOES NOT MOVE
--   - The fare floor (tg_rides_validate_estimated_fare): service_type_configs.min_fare_cup is
--     1,684 and both new minimums are above it.
--   - The fare ceiling (00631) prices at least 5 km at the dearest band, which is above any
--     minimum fare.
--   - A ride already requested keeps its own estimate snapshot. Installed apps read pricing_rules
--     on every quote, so they need no update.
--
-- IDEMPOTENT: re-running writes the same values.
--
-- ROLLBACK (exact values before this migration; run recompute afterwards)
--   UPDATE public.pricing_rules SET min_fare_usd = 3.5393939393939394 WHERE service_type = 'triciclo_basico' AND time_window_start = '18:00:00' AND is_active;
--   UPDATE public.pricing_rules SET min_fare_usd = 5.4409090909090909 WHERE service_type = 'triciclo_basico' AND time_window_start = '00:00:00' AND is_active;
--   SELECT public.recompute_cup_from_usd_prices();

DO $set$
DECLARE
  v_rows int;
  v_bad  text;
BEGIN
  -- Each band exists exactly once for both services (no day-of-week split, no zone row).
  SELECT string_agg(v.slug || ' ' || v.start_at || ' x' || coalesce(n.cnt, 0), ', ') INTO v_bad
  FROM (VALUES ('triciclo_basico', time '18:00'), ('triciclo_basico', time '00:00'),
               ('auto_standard',   time '18:00'), ('auto_standard',   time '00:00')) AS v(slug, start_at)
  LEFT JOIN (
    SELECT service_type, time_window_start, count(*) AS cnt
    FROM public.pricing_rules
    WHERE is_active
    GROUP BY service_type, time_window_start
  ) n ON n.service_type = v.slug AND n.time_window_start = v.start_at
  WHERE coalesce(n.cnt, 0) <> 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00854: expected one active band per service and hour, found %', v_bad;
  END IF;

  UPDATE public.pricing_rules pr SET
    min_fare_usd = v.min_cup / 970.0,
    updated_at   = now()
  FROM (VALUES (time '18:00', 2900), (time '00:00', 3550)) AS v(start_at, min_cup)
  WHERE pr.service_type = 'triciclo_basico'
    AND pr.time_window_start = v.start_at
    AND pr.is_active;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 2 THEN
    RAISE EXCEPTION '00854: expected 2 updated bands, updated %', v_rows;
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
  -- The CUP minimums follow the current rate.
  SELECT usd_cup_rate INTO v_rate FROM public.exchange_rates WHERE is_current LIMIT 1;
  IF v_rate IS NOT NULL AND v_rate > 0 THEN
    SELECT string_agg(time_window_start::text, ', ') INTO v_bad
    FROM public.pricing_rules
    WHERE is_active AND service_type = 'triciclo_basico'
      AND min_fare_cup <> round(min_fare_usd * v_rate);
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION '00854: CUP not recomputed for the bands at %', v_bad;
    END IF;
  END IF;

  -- The point of the change: no band charges a triciclo a higher minimum than an auto.
  SELECT string_agg(t.time_window_start::text, ', ') INTO v_bad
  FROM public.pricing_rules t
  JOIN public.pricing_rules a
    ON a.service_type = 'auto_standard' AND a.is_active AND a.time_window_start = t.time_window_start
  WHERE t.service_type = 'triciclo_basico' AND t.is_active
    AND t.min_fare_cup >= a.min_fare_cup;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00854: the triciclo minimum is not under the auto one at %', v_bad;
  END IF;

  -- Floor invariant (00593): no band's minimum may sit below the trigger's floor.
  IF EXISTS (
    SELECT 1 FROM public.service_type_configs sc
    WHERE sc.slug = 'triciclo_basico'
      AND sc.min_fare_cup > (SELECT min(pr.min_fare_cup) FROM public.pricing_rules pr
                             WHERE pr.service_type = sc.slug AND pr.is_active)
  ) THEN
    RAISE EXCEPTION '00854: fare floor above a band minimum';
  END IF;
END
$check$;
