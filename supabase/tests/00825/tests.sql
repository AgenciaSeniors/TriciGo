-- Rehearsal checks of 00825. Each writes what does not hold in rehearsal._t_fail.
CREATE FUNCTION rehearsal.chk(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $f$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $f$;
-- What the job answers: its result, or 'fails: <message>'.
CREATE FUNCTION rehearsal.job() RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_out text;
BEGIN
  EXECUTE 'SELECT public.check_prices_follow_rate()' INTO v_out;
  RETURN v_out;
EXCEPTION WHEN raise_exception THEN RETURN 'fails: ' || SQLERRM;
          WHEN undefined_function THEN RETURN 'no function';
END $f$;
CREATE FUNCTION rehearsal.prices() RETURNS text LANGUAGE sql AS $f$
  SELECT (SELECT string_agg(concat_ws('/', base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, per_wait_minute_rate_cup), ' ' ORDER BY slug COLLATE "C") FROM public.service_type_configs)
    || ' | ' || (SELECT string_agg(concat_ws('/', base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, coalesce(per_wait_minute_rate_cup::text, 'null')), ' ' ORDER BY service_type COLLATE "C") FROM public.pricing_rules)
    || ' | ' || (SELECT string_agg(min_fare_cup::text, ' ' ORDER BY service_type COLLATE "C") FROM public.zone_fare_minimums) $f$;

-- The stand-in refuses what safeupdate refuses, and nothing else.
DO $t$
BEGIN
  UPDATE public.zone_fare_minimums SET updated_at = now();
  PERFORM rehearsal.chk('S1 an UPDATE without WHERE is refused', false);
EXCEPTION WHEN cardinality_violation THEN NULL;
END $t$;
DO $t$ BEGIN UPDATE public.zone_fare_minimums SET updated_at = now() WHERE min_fare_usd IS NOT NULL; END $t$;

SELECT rehearsal.chk('T0 the migration changed no price', rehearsal.prices() =
  '437/1158/49/1953/78 194/403/49/781/49 0/0/0/0/0 | 437/1164/49/3347/null 194/340/49/574/null | 29100 24250', rehearsal.prices());
SELECT rehearsal.chk('T1 with every price at its rate the job is quiet', rehearsal.job() = 'ok', rehearsal.job());

-- A new rate arrives the way sync-exchange-rate sends it.
SET ROLE service_role;
SELECT public.upsert_exchange_rate('eltoque_api', 975, now());
RESET ROLE;
SELECT rehearsal.chk('T2 the rate is the new one', (SELECT usd_cup_rate = 975 FROM public.exchange_rates WHERE is_current));
SELECT rehearsal.chk('T3 every price follows it, the zones too', rehearsal.prices() =
  '439/1164/49/1963/78 195/405/49/785/49 0/0/0/0/0 | 439/1170/49/3364/null 195/341/49/577/null | 29250 24375', rehearsal.prices());
SELECT rehearsal.chk('T4 and the job stays quiet', rehearsal.job() = 'ok', rehearsal.job());

-- The job notices prices that stay behind, by one step of the rate and whatever the reason.
ALTER TABLE public.exchange_rates DISABLE TRIGGER trg_exchange_rate_recompute_prices;
SELECT public.upsert_exchange_rate('eltoque_api', 980, now());
SELECT rehearsal.chk('T5 a rate that does not reach the prices makes the job fail',
  rehearsal.job() LIKE 'fails: Hay % precio(s) en CUP que no siguen la tasa de 980: zona auto_confort (mínimo): 29250 CUP y deberían ser 29400; %', rehearsal.job());
SELECT rehearsal.chk('T6 it names five at most', array_length(string_to_array(rehearsal.job(), ' y deberían ser '), 1) - 1 BETWEEN 1 AND 5, rehearsal.job());
ALTER TABLE public.exchange_rates ENABLE TRIGGER trg_exchange_rate_recompute_prices;
SELECT public.upsert_exchange_rate('eltoque_api', 980, now());
SELECT rehearsal.chk('T7 the next rate puts them right', rehearsal.job() = 'ok', rehearsal.job());
DO $t$ BEGIN UPDATE public.pricing_rules SET per_km_rate_cup = 500 WHERE service_type = 'moto_standard'; END $t$;
SELECT rehearsal.chk('T8 so does a price written only in CUP',
  rehearsal.job() = 'fails: Hay 1 precio(s) en CUP que no siguen la tasa de 980: franja moto_standard 06:00 (km): 500 CUP y deberían ser 343', rehearsal.job());
DO $t$ BEGIN
  UPDATE public.pricing_rules SET per_km_rate_cup = 343 WHERE service_type = 'moto_standard';
  UPDATE public.service_type_configs SET per_wait_minute_rate_cup = 5000 WHERE slug = 'moto_standard';
END $t$;
SELECT rehearsal.chk('T13 and the rate of the wait, which the passenger pays too',
  rehearsal.job() = 'fails: Hay 1 precio(s) en CUP que no siguen la tasa de 980: servicio moto_standard (espera): 5000 CUP y deberían ser 49', rehearsal.job());
DO $t$ BEGIN UPDATE public.exchange_rates SET is_current = false WHERE is_current; END $t$;
SELECT rehearsal.chk('T9 without a rate it leaves the word to the watch of the rate', rehearsal.job() = 'no current rate', rehearsal.job());

SELECT rehearsal.chk('T10 one job, every 15 minutes', (SELECT count(*) = 1 AND bool_and(schedule = '11-56/15 * * * *'
  AND command = 'SELECT public.check_prices_follow_rate()') FROM cron.job));
SELECT rehearsal.chk('T11 no client runs the functions',
  (SELECT count(*) = 2 AND NOT bool_or(has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE'))
     FROM pg_proc WHERE proname IN ('check_prices_follow_rate', 'recompute_cup_from_usd_prices')));
SELECT rehearsal.chk('T12 the error of the trigger still does not stop the rate',
  (SELECT md5(prosrc) = '56ebf17625e27413841f870957aa5f37' FROM pg_proc WHERE proname = 'tg_exchange_rate_recompute_prices'));
