-- 00825 (TG-473): the prices in CUP follow the dollar again, and somebody notices when they do not.
--
-- The prices are set in USD, and recompute_cup_from_usd_prices() writes them in CUP each time a new rate
-- arrives (every ~15 minutes, sync-exchange-rate). 00725 added the zone minimums to it with an UPDATE
-- without WHERE. The connections of the API load safeupdate (session_preload_libraries of authenticator),
-- which refuses that statement; the rehearsals and the SQL editor do not, so nothing failed there. The
-- error undoes the whole function, and tg_exchange_rate_recompute_prices() turns it into a WARNING: since
-- 2026-12-18 19:36 UTC no price has followed the rate. Read in production on 2026-12-24: 64 warnings in 24
-- hours, and every price still right, because the rate has been 970 since then.
--
--   recompute_cup_from_usd_prices   patched in place, from the live body (md5): the UPDATE has a WHERE. It
--                                   was the only function that the API reaches with one that has not (the
--                                   other one in public, refresh_cuba_landmask, runs only from the server).
--   check_prices_follow_rate        new, every 15 minutes: fails while a price in CUP is not its USD price at the
--                                   current rate, so check_cron_sql_failures tells the team, like every other
--                                   job. It asks about the prices, not about this error: any other reason to
--                                   stay behind shows up too, also a price written by hand only in CUP. At a
--                                   rate of 970, one step of 5 CUP is enough; smaller steps show up when they
--                                   add up to more than 0.3 %. The rounding of a price never does.
--
-- The migration changes no price: the next rate that arrives does it, if it has moved.
--
-- Rehearsal: supabase/tests/00825/run.sh.

DO $mig$
DECLARE
  -- Each line break of the text is chr(10), so a copy of this file with Windows line ends patches the same.
  c_old constant text := '    min_fare_cup = ROUND(min_fare_usd * v_rate),' || chr(10) || '    updated_at = now();' || chr(10) || 'END;';
  c_new constant text := '    min_fare_cup = ROUND(min_fare_usd * v_rate),' || chr(10) || '    updated_at = now()' || chr(10)
    || '  -- 00825: the API refuses an UPDATE without WHERE (safeupdate), and that undid the whole function.' || chr(10)
    || '  WHERE min_fare_usd IS NOT NULL;' || chr(10) || 'END;';
  v_md5 text := (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.recompute_cup_from_usd_prices()'::regprocedure);
  v_def text := pg_get_functiondef('public.recompute_cup_from_usd_prices()'::regprocedure);
BEGIN
  IF v_md5 = 'eb5304aa586a2032c45d9783256d5e41' THEN
    RETURN;  -- already applied
  END IF;
  IF v_md5 IS DISTINCT FROM '4109692d7eb7f65f82729fdf6f05d571' THEN
    RAISE EXCEPTION '00825: recompute_cup_from_usd_prices has a body this migration does not know (%)', v_md5;
  END IF;
  IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
    RAISE EXCEPTION '00825: the UPDATE of zone_fare_minimums is not where it was';
  END IF;
  EXECUTE replace(v_def, c_old, c_new);
  v_md5 := (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.recompute_cup_from_usd_prices()'::regprocedure);
  IF v_md5 <> 'eb5304aa586a2032c45d9783256d5e41' THEN
    RAISE EXCEPTION '00825: unexpected body after the patch (%)', v_md5;
  END IF;
END
$mig$;

CREATE OR REPLACE FUNCTION public.check_prices_follow_rate()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $f$
DECLARE
  v_rate   numeric := (SELECT e.usd_cup_rate FROM public.exchange_rates e WHERE e.is_current LIMIT 1);
  v_behind text;
  v_count  integer;
BEGIN
  IF v_rate IS NULL OR v_rate <= 0 THEN
    RETURN 'no current rate';  -- check_exchange_rate_freshness says so
  END IF;
  WITH prices AS (
    SELECT 'servicio ' || s.slug AS what, p.*
      FROM public.service_type_configs s
     CROSS JOIN LATERAL (VALUES ('base', s.base_fare_cup, s.base_fare_usd), ('km', s.per_km_rate_cup, s.per_km_rate_usd),
       ('minuto', s.per_minute_rate_cup, s.per_minute_rate_usd), ('mínimo', s.min_fare_cup, s.min_fare_usd),
       ('espera', s.per_wait_minute_rate_cup, s.per_wait_minute_rate_usd)) AS p(part, cup, usd)
     WHERE s.base_fare_usd IS NOT NULL
    UNION ALL
    SELECT 'franja ' || r.service_type || COALESCE(' ' || to_char(r.time_window_start, 'HH24:MI'), ''), p.*
      FROM public.pricing_rules r
     CROSS JOIN LATERAL (VALUES ('base', r.base_fare_cup, r.base_fare_usd), ('km', r.per_km_rate_cup, r.per_km_rate_usd),
       ('minuto', r.per_minute_rate_cup, r.per_minute_rate_usd), ('mínimo', r.min_fare_cup, r.min_fare_usd),
       ('espera', r.per_wait_minute_rate_cup, r.per_wait_minute_rate_usd)) AS p(part, cup, usd)
     WHERE r.base_fare_usd IS NOT NULL
    UNION ALL
    SELECT 'zona ' || z.service_type, 'mínimo', z.min_fare_cup, z.min_fare_usd
      FROM public.zone_fare_minimums z
  ), behind AS (
    SELECT what, part, cup, round(usd * v_rate) AS expected
      FROM prices WHERE abs(cup - usd * v_rate) > 2 + 0.003 * usd * v_rate
  )
  SELECT count(*), string_agg(format('%s (%s): %s CUP y deberían ser %s', what, part, cup, expected), '; '
                              ORDER BY abs(cup - expected) DESC) FILTER (WHERE n <= 5)
    INTO v_count, v_behind
    FROM (SELECT b.*, row_number() OVER (ORDER BY abs(b.cup - b.expected) DESC) AS n FROM behind b) AS top;
  IF v_count > 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = format('Hay %s precio(s) en CUP que no siguen la tasa de %s: %s', v_count, trim_scale(v_rate), v_behind),
      DETAIL = 'prices_do_not_follow_rate';
  END IF;
  RETURN 'ok';
END
$f$;

COMMENT ON FUNCTION public.check_prices_follow_rate() IS
  '00825: fails while a price in CUP is not its USD price at the current rate. Its job is watched by check_cron_sql_failures.';

-- Pasted from Windows, the SQL Editor puts carriage returns inside the new body: write it again without them.
DO $crlf$
DECLARE
  v_def text := pg_get_functiondef('public.check_prices_follow_rate()'::regprocedure);
BEGIN
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

REVOKE ALL ON FUNCTION public.check_prices_follow_rate() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('check-prices-follow-rate', '11-56/15 * * * *', 'SELECT public.check_prices_follow_rate()');

DO $check$
BEGIN
  IF has_function_privilege('anon', 'public.check_prices_follow_rate()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_prices_follow_rate()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.recompute_cup_from_usd_prices()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.recompute_cup_from_usd_prices()', 'EXECUTE') THEN
    RAISE EXCEPTION '00825: a client can run a price function';
  END IF;
END
$check$;
