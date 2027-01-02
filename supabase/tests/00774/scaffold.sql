-- TG-167: reuse the verified ride, delivery and stop bodies and RLS from 00773.
-- This includes labelled stand-ins for dispatch and stop pricing; it does not call services.
\ir ../00773/scaffold.sql
SET ROLE postgres;
ALTER TABLE public.rides ADD COLUMN exchange_rate_usd_cup numeric;
CREATE TABLE public.exchange_rates (usd_cup_rate numeric, fetched_at timestamptz, is_current boolean);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
ALTER TABLE public.exchange_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY er_select ON public.exchange_rates FOR SELECT USING (true);
-- The rehearsal has only the non-secret age key. Production pc_select also hides secret keys.
CREATE POLICY pc_select ON public.platform_config FOR SELECT USING (key = 'exchange_rate_max_age_hours');
GRANT SELECT ON public.exchange_rates, public.platform_config TO anon, authenticated, service_role;
-- Live production body (pg_get_functiondef, read 2026-12-15; md5(prosrc) d693ecd2...).
CREATE OR REPLACE FUNCTION public.get_fresh_exchange_rate()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_rate    NUMERIC;
  v_fetched TIMESTAMPTZ;
  v_max_age NUMERIC;
BEGIN
  SELECT usd_cup_rate, fetched_at INTO v_rate, v_fetched FROM exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL OR v_fetched IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT (value #>> '{}')::NUMERIC INTO v_max_age FROM platform_config WHERE key = 'exchange_rate_max_age_hours';
  v_max_age := COALESCE(v_max_age, 24);
  IF v_max_age > 0 AND v_fetched < (now() - make_interval(hours => v_max_age::int)) THEN
    RAISE WARNING 'get_fresh_exchange_rate: is_current rate stale (fetched_at=%, max_age hours=%) -> NULL', v_fetched, v_max_age;
    RETURN NULL;
  END IF;
  RETURN v_rate;
END;
$function$;
GRANT EXECUTE ON FUNCTION public.get_fresh_exchange_rate() TO anon, authenticated, service_role;
-- The body above is the live one: keep its fingerprint as a guard against a stale copy.
DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_fresh_exchange_rate()'::regprocedure)
     <> 'd693ecd2ee205bb782a486e2e8e8b9c7' THEN
    RAISE EXCEPTION 'scaffold: fresh reader differs from the verified live body';
  END IF;
END $check$;

-- Extra columns and minimal price tables read by the actual estimate writer (00725).
ALTER TABLE public.rides ADD COLUMN driver_custom_rate_cup integer,
  ADD COLUMN corporate_account_id uuid, ADD COLUMN estimated_distance_m integer DEFAULT 1000,
  ADD COLUMN estimated_duration_s integer DEFAULT 120, ADD COLUMN surge_multiplier numeric DEFAULT 1;
CREATE TABLE public.service_type_configs (slug text, is_active boolean, base_fare_cup integer,
  per_km_rate_cup integer, per_minute_rate_cup integer, min_fare_cup integer);
INSERT INTO public.service_type_configs VALUES ('moto_standard', true, 1000, 200, 10, 2000);
CREATE TABLE public.pricing_rules (id uuid, service_type text, is_active boolean,
  time_window_start time, time_window_end time, day_of_week integer[]);
CREATE TABLE public.corporate_accounts (id uuid, commission_percent numeric);
CREATE TABLE public.ride_pricing_snapshots (ride_id uuid, snapshot_type text, base_fare integer,
  per_km_rate integer, per_minute_rate integer, distance_m integer, duration_s integer,
  surge_multiplier numeric, subtotal integer, commission_rate numeric, commission_amount integer,
  total integer, pricing_rule_id uuid, exchange_rate_usd_cup numeric, total_trc integer,
  min_fare integer, corporate_commission_rate numeric, default_commission_rate_snapshot numeric,
  zone_min_fare integer, pricing_zone_id uuid);
-- Only FX and insertion are under test, so the zone reader returns no zone.
CREATE FUNCTION public._zone_fare_minimum(text, text, geography, geography)
RETURNS TABLE(min_fare_cup integer, zone_id uuid) LANGUAGE sql AS
$$ SELECT NULL::integer, NULL::uuid WHERE false $$;
CREATE FUNCTION public.cuba_tz() RETURNS text LANGUAGE sql AS $$ SELECT 'America/Havana'::text $$;
\ir snapshot-bodies.sql
CREATE TRIGGER rides_create_estimate_snapshot AFTER INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_create_estimate_snapshot();

-- zz_rides_version stand-in observes the final NEW row; snapshot writes above use the real body.
CREATE TABLE public.fx_observations (ride_id uuid, kind text, rate numeric);
CREATE FUNCTION public.tg_fx_observe() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
BEGIN
  INSERT INTO public.fx_observations VALUES (NEW.id, TG_WHEN, NEW.exchange_rate_usd_cup);
  RETURN NEW;
END $$;
CREATE TRIGGER zz_rides_version BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_fx_observe();
-- Keep the stop pricing stand-in's 500 CUP contract, including the estimate replacement that
-- the real stop recalculation performs. The snapshot writer itself remains unmodified.
CREATE OR REPLACE FUNCTION public.tg_recalc_fare_on_waypoint_change() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public, extensions, pg_catalog AS $$
DECLARE r public.rides;
BEGIN
  UPDATE public.rides SET estimated_fare_cup = estimated_fare_cup + 500 WHERE id = NEW.ride_id RETURNING * INTO r;
  PERFORM public._write_ride_estimate_snapshot(r, true);
  RETURN NEW;
END $$;
-- A fare guard stand-in ensures lookup exception handling cannot swallow another trigger's rejection.
ALTER TABLE public.rides ADD CONSTRAINT rehearsal_fare CHECK (estimated_fare_cup >= 0);
RESET ROLE;
-- Run the existing invoker RPCs, without modifying their bodies.
\ir ../../migrations/00733_create_ride_with_delivery.sql
\ir ../../migrations/00773_create_ride_with_stops.sql
