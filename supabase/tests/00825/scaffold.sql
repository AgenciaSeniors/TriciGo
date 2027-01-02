-- Scaffold of the rehearsal of migration 00825: the three price tables with the columns that the price
-- functions touch, and those functions byte for byte as production had them on 2026-12-24 (their md5 is
-- asserted in tests.sql). Postgres here has no safeupdate, which the connections of the API load in
-- production: tg_like_safeupdate stands in for it and refuses the same statements with the same error.
SET client_min_messages = error;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
CREATE SCHEMA cron AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

SET ROLE postgres;
-- pg_cron: the same name again replaces the job.
CREATE TABLE cron.job (jobname text PRIMARY KEY, schedule text, command text);
CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS $f$
  INSERT INTO cron.job VALUES (p_name, p_schedule, p_command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING 1::bigint $f$;

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source text NOT NULL, usd_cup_rate numeric NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(), is_current boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.service_type_configs (
  slug text PRIMARY KEY, base_fare_cup integer NOT NULL DEFAULT 0, per_km_rate_cup integer NOT NULL DEFAULT 0,
  per_minute_rate_cup integer NOT NULL DEFAULT 0, min_fare_cup integer NOT NULL DEFAULT 0, per_wait_minute_rate_cup integer NOT NULL DEFAULT 0,
  base_fare_usd numeric, per_km_rate_usd numeric, per_minute_rate_usd numeric, min_fare_usd numeric, per_wait_minute_rate_usd numeric,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), service_type text NOT NULL, time_window_start time, is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL DEFAULT 0, per_km_rate_cup integer NOT NULL DEFAULT 0, per_minute_rate_cup integer NOT NULL DEFAULT 0,
  min_fare_cup integer NOT NULL DEFAULT 0, per_wait_minute_rate_cup integer,
  base_fare_usd numeric, per_km_rate_usd numeric, per_minute_rate_usd numeric, min_fare_usd numeric, per_wait_minute_rate_usd numeric,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.zone_fare_minimums (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), service_type text NOT NULL, min_fare_usd numeric NOT NULL,
  min_fare_cup integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE FUNCTION public.recompute_cup_from_usd_prices()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rate numeric;
BEGIN
  SELECT usd_cup_rate INTO v_rate FROM public.exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL OR v_rate <= 0 THEN
    SELECT (value #>> '{}')::numeric INTO v_rate FROM public.platform_config WHERE key = 'exchange_rate_fallback_cup';
  END IF;
  v_rate := COALESCE(v_rate, 520);

  UPDATE public.service_type_configs SET
    base_fare_cup            = ROUND(base_fare_usd            * v_rate),
    per_km_rate_cup          = ROUND(per_km_rate_usd          * v_rate),
    per_minute_rate_cup      = ROUND(per_minute_rate_usd      * v_rate),
    min_fare_cup             = ROUND(min_fare_usd             * v_rate),
    per_wait_minute_rate_cup = ROUND(per_wait_minute_rate_usd * v_rate),
    updated_at = now()
  WHERE base_fare_usd IS NOT NULL;

  UPDATE public.pricing_rules SET
    base_fare_cup       = ROUND(base_fare_usd       * v_rate),
    per_km_rate_cup     = ROUND(per_km_rate_usd     * v_rate),
    per_minute_rate_cup = ROUND(per_minute_rate_usd * v_rate),
    min_fare_cup        = ROUND(min_fare_usd        * v_rate),
    -- 00502: NULL stays NULL (band has no rate of its own -> vehicle fallback).
    per_wait_minute_rate_cup = ROUND(per_wait_minute_rate_usd * v_rate),
    updated_at = now()
  WHERE base_fare_usd IS NOT NULL;

  -- 00725: the zone minimums follow the dollar too.
  UPDATE public.zone_fare_minimums SET
    min_fare_cup = ROUND(min_fare_usd * v_rate),
    updated_at = now();
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_exchange_rate_recompute_prices()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.is_current = true THEN
    BEGIN
      PERFORM public.recompute_cup_from_usd_prices();
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'recompute_cup_from_usd_prices failed: % %', SQLSTATE, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_exchange_rate_recompute_prices AFTER INSERT OR UPDATE OF is_current ON public.exchange_rates
  FOR EACH ROW WHEN (NEW.is_current = true) EXECUTE FUNCTION public.tg_exchange_rate_recompute_prices();
REVOKE ALL ON FUNCTION public.recompute_cup_from_usd_prices() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recompute_cup_from_usd_prices() TO service_role;

-- What sync-exchange-rate calls (the part that writes: the checks on who and how much are left out).
CREATE FUNCTION public.upsert_exchange_rate(p_source text, p_usd_cup_rate numeric, p_fetched_at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $f$
BEGIN
  UPDATE exchange_rates SET is_current = false WHERE is_current = true;
  INSERT INTO exchange_rates (source, usd_cup_rate, fetched_at, is_current) VALUES (p_source, p_usd_cup_rate, p_fetched_at, true);
END $f$;
GRANT EXECUTE ON FUNCTION public.upsert_exchange_rate(text, numeric, timestamptz) TO service_role;

-- A rate of 970 and prices that follow it.
INSERT INTO public.exchange_rates (source, usd_cup_rate) VALUES ('start', 970);
INSERT INTO public.service_type_configs (slug, base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd, per_wait_minute_rate_usd) VALUES
  ('auto_standard', 0.45, 1.1938144, 0.05, 2.0134021, 0.08), ('moto_standard', 0.2, 0.4154639, 0.0505155, 0.8051546, 0.05),
  ('sin_dolares', NULL, NULL, NULL, NULL, NULL);
INSERT INTO public.pricing_rules (service_type, time_window_start, base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd) VALUES
  ('auto_standard', '18:00', 0.45, 1.2, 0.05, 3.45), ('moto_standard', '06:00', 0.2, 0.35, 0.05, 0.5918367);
INSERT INTO public.zone_fare_minimums (service_type, min_fare_usd) VALUES ('auto_standard', 25), ('auto_confort', 30);
SELECT public.recompute_cup_from_usd_prices();

-- The stand-in of safeupdate, from here on: the text of the statement that fired it is in the context.
CREATE FUNCTION public.tg_like_safeupdate() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE v_ctx text; v_stmt text;
BEGIN
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  v_stmt := substring(v_ctx FROM 'SQL statement "([^"]*)"');
  IF v_stmt IS NULL OR v_stmt !~* '\mwhere\M' THEN
    RAISE EXCEPTION USING ERRCODE = '21000', MESSAGE = 'UPDATE requires a WHERE clause';
  END IF;
  RETURN NULL;
END $f$;
CREATE TRIGGER safeupdate BEFORE UPDATE ON public.service_type_configs FOR EACH STATEMENT EXECUTE FUNCTION public.tg_like_safeupdate();
CREATE TRIGGER safeupdate BEFORE UPDATE ON public.pricing_rules FOR EACH STATEMENT EXECUTE FUNCTION public.tg_like_safeupdate();
CREATE TRIGGER safeupdate BEFORE UPDATE ON public.zone_fare_minimums FOR EACH STATEMENT EXECUTE FUNCTION public.tg_like_safeupdate();
CREATE TRIGGER safeupdate BEFORE UPDATE ON public.exchange_rates FOR EACH STATEMENT EXECUTE FUNCTION public.tg_like_safeupdate();
RESET ROLE;
