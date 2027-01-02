-- ============================================================
-- 00780 — bicycle deliveries: the service, its price and who can order it (TG-4)
--
-- Plan: docs/superpowers/plans/2026-12-10-delivery-only-bicycle-tg4.md
-- Needs 00779 (enum value) and 00733 (create_ride_with_delivery).
--
-- A. Service bicicleta_envio. max_passengers = 0: support cannot change a passenger ride into it
--    (_ride_service_change_error, 00628). Nobody can order it yet: see D.
-- B. Its price is the moto's minus platform_config.bicicleta_discount_pct (20 %), always.
--    _sync_bicycle_prices() derives both the USD and the CUP columns, for the service and for each
--    time band, and runs after any write to the two price tables or to the percentage. A copy made
--    once would stop being 20 % cheaper on the next moto change.
--    Every price write takes the same advisory lock BEFORE it locks a row: an exchange-rate change
--    updates every row, and a panel edit the moto's and then the bicycle's; without the lock the
--    two can deadlock.
-- C. Overlapping bands. The readers took "the first row", in no fixed order, so the moto and the
--    bicycle could use different bands at the same hour. _write_ride_estimate_snapshot and
--    _wait_charge_for (md5-guarded) now use the order of orderPricingRules (@tricigo/utils):
--    bands for certain days, bands with a window, the rest; ties by COALESCE(derived_from, id).
-- D. Guards for every caller: the slug is only for deliveries; while
--    platform_config.bicicleta_public is not true only test accounts can order it; a bicycle ride
--    cannot be committed without its package row, nor with more than 15 kg.
--
-- Rehearsal: supabase/tests/00780/run.sh
-- ============================================================

-- Under deadlock_timeout (1 s): on a lock cycle with the apps this migration is the one undone.
SET lock_timeout = '500ms';

DO $need$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = 'public.vehicle_type'::regtype AND enumlabel = 'bicicleta') THEN
    RAISE EXCEPTION '00780: apply 00779 first';
  END IF;
  IF to_regprocedure('public.create_ride_with_delivery(jsonb,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION '00780: apply 00733 first: a bicycle delivery needs the ride and its package in one transaction';
  END IF;
END
$need$;

-- ── A. Settings and service ──────────────────────────────────
INSERT INTO public.platform_config (key, value) VALUES
  ('bicicleta_discount_pct', '20'::jsonb),
  ('bicicleta_public', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.service_type_configs
  (slug, name_es, name_en, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup,
   max_passengers, icon_name, is_active, per_wait_minute_rate_cup, free_wait_minutes)
SELECT 'bicicleta_envio', 'Bicicleta', 'Bicycle',
       s.base_fare_cup, s.per_km_rate_cup, s.per_minute_rate_cup, s.min_fare_cup,
       0, 'bicycle', true, s.per_wait_minute_rate_cup, s.free_wait_minutes
  FROM public.service_type_configs s
 WHERE s.slug = 'moto_standard'
ON CONFLICT (slug) DO NOTHING;

-- rides before pricing_rules: a ride being created holds rides and then reads the price bands.
LOCK TABLE public.rides IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.pricing_rules
  ADD COLUMN IF NOT EXISTS derived_from uuid UNIQUE REFERENCES public.pricing_rules(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.pricing_rules.derived_from IS
  '00780: the moto band this bicycle band is copied from. Written by _sync_bicycle_prices.';

-- ── B. The price follows the moto ────────────────────────────
CREATE OR REPLACE FUNCTION public._lock_bicycle_prices()
 RETURNS void LANGUAGE sql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT pg_advisory_xact_lock(hashtextextended('bicycle_prices', 0))
$function$;

-- 1 - discount. A value that is not a number from 0 to 90 counts as 20.
CREATE OR REPLACE FUNCTION public._bicycle_price_factor()
 RETURNS numeric LANGUAGE plpgsql STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_text text;
  v_pct  numeric := 20;
BEGIN
  SELECT btrim(value #>> '{}') INTO v_text FROM public.platform_config WHERE key = 'bicicleta_discount_pct';
  IF v_text ~ '^[0-9]{1,2}([.][0-9]{1,4})?$' AND v_text::numeric <= 90 THEN
    v_pct := v_text::numeric;
  END IF;
  RETURN 1 - v_pct / 100;
END
$function$;

CREATE OR REPLACE FUNCTION public._sync_bicycle_prices()
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  f numeric;
BEGIN
  PERFORM public._lock_bicycle_prices();
  f := public._bicycle_price_factor();
  -- Its own writes must not start it again.
  PERFORM set_config('app.bicycle_price_sync', '1', true);

  UPDATE public.service_type_configs b SET
    base_fare_cup            = ROUND(m.base_fare_cup * f),
    per_km_rate_cup          = ROUND(m.per_km_rate_cup * f),
    per_minute_rate_cup      = ROUND(m.per_minute_rate_cup * f),
    min_fare_cup             = ROUND(m.min_fare_cup * f),
    per_wait_minute_rate_cup = ROUND(m.per_wait_minute_rate_cup * f),
    base_fare_usd            = m.base_fare_usd * f,
    per_km_rate_usd          = m.per_km_rate_usd * f,
    per_minute_rate_usd      = m.per_minute_rate_usd * f,
    min_fare_usd             = m.min_fare_usd * f,
    per_wait_minute_rate_usd = m.per_wait_minute_rate_usd * f,
    free_wait_minutes        = m.free_wait_minutes,
    updated_at               = now()
  FROM public.service_type_configs m
  WHERE b.slug = 'bicicleta_envio' AND m.slug = 'moto_standard';

  -- A band without its moto band stays for the snapshots that reference it, switched off.
  UPDATE public.pricing_rules b SET is_active = false
  WHERE b.service_type = 'bicicleta_envio' AND b.is_active
    AND NOT EXISTS (SELECT 1 FROM public.pricing_rules m
                     WHERE m.id = b.derived_from AND m.service_type = 'moto_standard');

  INSERT INTO public.pricing_rules AS b
    (derived_from, service_type, zone_id, city_id, time_window_start, time_window_end, day_of_week, is_active,
     base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, per_wait_minute_rate_cup,
     base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd, per_wait_minute_rate_usd)
  SELECT m.id, 'bicicleta_envio', m.zone_id, m.city_id, m.time_window_start, m.time_window_end, m.day_of_week, m.is_active,
         ROUND(m.base_fare_cup * f), ROUND(m.per_km_rate_cup * f), ROUND(m.per_minute_rate_cup * f),
         ROUND(m.min_fare_cup * f), ROUND(m.per_wait_minute_rate_cup * f),
         m.base_fare_usd * f, m.per_km_rate_usd * f, m.per_minute_rate_usd * f, m.min_fare_usd * f,
         m.per_wait_minute_rate_usd * f
    FROM public.pricing_rules m
   WHERE m.service_type = 'moto_standard'
  ON CONFLICT (derived_from) DO UPDATE SET
    service_type = EXCLUDED.service_type, zone_id = EXCLUDED.zone_id, city_id = EXCLUDED.city_id,
    time_window_start = EXCLUDED.time_window_start, time_window_end = EXCLUDED.time_window_end,
    day_of_week = EXCLUDED.day_of_week, is_active = EXCLUDED.is_active,
    base_fare_cup = EXCLUDED.base_fare_cup, per_km_rate_cup = EXCLUDED.per_km_rate_cup,
    per_minute_rate_cup = EXCLUDED.per_minute_rate_cup, min_fare_cup = EXCLUDED.min_fare_cup,
    per_wait_minute_rate_cup = EXCLUDED.per_wait_minute_rate_cup,
    base_fare_usd = EXCLUDED.base_fare_usd, per_km_rate_usd = EXCLUDED.per_km_rate_usd,
    per_minute_rate_usd = EXCLUDED.per_minute_rate_usd, min_fare_usd = EXCLUDED.min_fare_usd,
    per_wait_minute_rate_usd = EXCLUDED.per_wait_minute_rate_usd;

  PERFORM set_config('app.bicycle_price_sync', '', true);
END
$function$;

CREATE OR REPLACE FUNCTION public.tg_bicycle_prices_lock()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  PERFORM public._lock_bicycle_prices();
  RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION public.tg_bicycle_prices_sync()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF COALESCE(current_setting('app.bicycle_price_sync', true), '') <> '1' THEN
    PERFORM public._sync_bicycle_prices();
  END IF;
  RETURN NULL;
END
$function$;

REVOKE ALL ON FUNCTION public._lock_bicycle_prices(), public._bicycle_price_factor(), public._sync_bicycle_prices(),
  public.tg_bicycle_prices_lock(), public.tg_bicycle_prices_sync() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER bicycle_prices_lock BEFORE INSERT OR UPDATE OR DELETE ON public.service_type_configs
  FOR EACH STATEMENT EXECUTE FUNCTION public.tg_bicycle_prices_lock();
CREATE OR REPLACE TRIGGER bicycle_prices_lock BEFORE INSERT OR UPDATE OR DELETE ON public.pricing_rules
  FOR EACH STATEMENT EXECUTE FUNCTION public.tg_bicycle_prices_lock();
CREATE OR REPLACE TRIGGER bicycle_prices_sync AFTER INSERT OR UPDATE OR DELETE ON public.service_type_configs
  FOR EACH STATEMENT EXECUTE FUNCTION public.tg_bicycle_prices_sync();
CREATE OR REPLACE TRIGGER bicycle_prices_sync AFTER INSERT OR UPDATE OR DELETE ON public.pricing_rules
  FOR EACH STATEMENT EXECUTE FUNCTION public.tg_bicycle_prices_sync();
CREATE OR REPLACE TRIGGER bicycle_discount_changed AFTER INSERT OR UPDATE OF value ON public.platform_config
  FOR EACH ROW WHEN (NEW.key = 'bicicleta_discount_pct') EXECUTE FUNCTION public.tg_bicycle_prices_sync();
CREATE OR REPLACE TRIGGER bicycle_discount_removed AFTER DELETE ON public.platform_config
  FOR EACH ROW WHEN (OLD.key = 'bicicleta_discount_pct') EXECUTE FUNCTION public.tg_bicycle_prices_sync();

SELECT public._sync_bicycle_prices();

-- ── C. One order for overlapping bands ───────────────────────
DO $patch$
DECLARE
  r     record;
  v_md5 text;
  v_def text;
  -- chr(13): a copy pasted with Windows line ends must install the same body.
  c_old text := replace($o$    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
$o$, chr(13), '');
  c_new text := replace($n$    ORDER BY (CASE WHEN COALESCE(array_length(pr.day_of_week, 1), 0) > 0 THEN 0 ELSE 2 END)
           + (CASE WHEN pr.time_window_start IS NOT NULL AND pr.time_window_end IS NOT NULL THEN 0 ELSE 1 END),
             COALESCE(pr.derived_from, pr.id)  -- 00780
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
$n$, chr(13), '');
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public._write_ride_estimate_snapshot(public.rides,boolean)', '73b01d2c08c3df99ce319a203d380b55', '905f31df5ec0eaab9024d9dda088d407'),
    ('public._wait_charge_for(text,timestamp with time zone,timestamp with time zone)', 'cd7a8577019dd8945d6e5575639e63ea', '92a37a823809263cd70bdb7781a1296c')
  ) AS t(sig, base_md5, new_md5)
  LOOP
    SELECT md5(prosrc), pg_get_functiondef(oid) INTO v_md5, v_def FROM pg_proc WHERE oid = r.sig::regprocedure;
    CONTINUE WHEN v_md5 = r.new_md5;
    IF v_md5 IS DISTINCT FROM r.base_md5 THEN
      RAISE EXCEPTION '00780: % has an unknown body (md5 %): re-read it from production and redo the patch', r.sig, v_md5;
    END IF;
    IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
      RAISE EXCEPTION '00780: % does not pick its band exactly once', r.sig;
    END IF;
    EXECUTE replace(v_def, c_old, c_new);
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.sig::regprocedure;
    IF v_md5 <> r.new_md5 THEN
      RAISE EXCEPTION '00780: % patched to md5 %, expected %', r.sig, v_md5, r.new_md5;
    END IF;
  END LOOP;
END
$patch$;

-- ── D. Who can order it, and what it can carry ───────────────
CREATE OR REPLACE FUNCTION public.tg_rides_bicycle_guard()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF COALESCE(NEW.ride_mode::text, '') <> 'cargo' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La bicicleta solo hace envíos. Elige otro vehículo para tu viaje.',
      DETAIL = 'bicycle_delivery_only';
  END IF;
  IF TG_OP = 'INSERT'
     AND NOT EXISTS (SELECT 1 FROM public.platform_config
                      WHERE key = 'bicicleta_public' AND lower(btrim(value #>> '{}')) = 'true')
     AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.customer_id AND u.is_test) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Los envíos en bicicleta todavía no están disponibles. Elige otro vehículo.',
      DETAIL = 'bicycle_not_available';
  END IF;
  RETURN NEW;
END
$function$;

-- The name sorts after rides_client_write_guard, which has to be the first BEFORE UPDATE trigger (00634).
CREATE OR REPLACE TRIGGER rides_delivery_bicycle_guard
  BEFORE INSERT OR UPDATE OF service_type, ride_mode ON public.rides
  FOR EACH ROW WHEN (NEW.service_type = 'bicicleta_envio') EXECUTE FUNCTION public.tg_rides_bicycle_guard();

-- At commit: the ride and its package travel together (00733), so support never sees one without
-- the other. Reads the rows as they are at the end of the transaction.
CREATE OR REPLACE FUNCTION public.tg_rides_bicycle_package()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.rides r WHERE r.id = NEW.id AND r.service_type = 'bicicleta_envio')
     AND NOT EXISTS (SELECT 1 FROM public.delivery_details d WHERE d.ride_id = NEW.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No pudimos guardar los datos del paquete. Inténtalo de nuevo.',
      DETAIL = 'bicycle_needs_package';
  END IF;
  RETURN NULL;
END
$function$;

DO $ct$
BEGIN
  -- CREATE OR REPLACE does not exist for constraint triggers.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND tgname = 'rides_bicycle_package') THEN
    CREATE CONSTRAINT TRIGGER rides_bicycle_package
      AFTER INSERT OR UPDATE OF service_type ON public.rides
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (NEW.service_type = 'bicicleta_envio') EXECUTE FUNCTION public.tg_rides_bicycle_package();
  END IF;
END
$ct$;

CREATE OR REPLACE FUNCTION public.tg_delivery_details_bicycle_weight()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.rides r WHERE r.id = NEW.ride_id AND r.service_type = 'bicicleta_envio') THEN
    RETURN NEW;
  END IF;
  -- Without a weight the 15 kg limit would mean nothing. Nor with 0: the column keeps 2 decimals,
  -- so 0.001 is stored as 0 (Codex review of #1551).
  IF NEW.estimated_weight_kg IS NULL OR NEW.estimated_weight_kg <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Para enviar en bicicleta, indica el peso del paquete.',
      DETAIL = 'bicycle_weight_required';
  END IF;
  IF NEW.estimated_weight_kg > 15 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Una bicicleta lleva hasta 15 kg. Elige otro vehículo para este paquete.',
      DETAIL = 'bicycle_weight_limit';
  END IF;
  -- A bicycle has no seat: the sender cannot ride along (client_accompanies, 00721).
  IF NEW.client_accompanies IS TRUE THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'En un envío en bicicleta no puedes ir con el paquete.',
      DETAIL = 'bicycle_no_rider';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE TRIGGER delivery_details_bicycle_weight
  BEFORE INSERT OR UPDATE OF ride_id, estimated_weight_kg, client_accompanies ON public.delivery_details
  FOR EACH ROW WHEN (NEW.estimated_weight_kg IS NULL OR NEW.estimated_weight_kg <= 0 OR NEW.estimated_weight_kg > 15
                     OR NEW.client_accompanies IS TRUE)
  EXECUTE FUNCTION public.tg_delivery_details_bicycle_weight();

REVOKE ALL ON FUNCTION public.tg_rides_bicycle_guard(), public.tg_rides_bicycle_package(),
  public.tg_delivery_details_bicycle_weight() FROM PUBLIC, anon, authenticated;

-- ── Pasted from Windows (CRLF) ───────────────────────────────
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public._lock_bicycle_prices()', 'public._bicycle_price_factor()', 'public._sync_bicycle_prices()',
    'public.tg_bicycle_prices_lock()', 'public.tg_bicycle_prices_sync()', 'public.tg_rides_bicycle_guard()',
    'public.tg_rides_bicycle_package()', 'public.tg_delivery_details_bicycle_weight()']::regprocedure[]
  LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN EXECUTE replace(v_def, chr(13), ''); END IF;
  END LOOP;
END
$crlf$;

-- ── Checks ───────────────────────────────────────────────────
DO $check$
DECLARE
  f numeric := public._bicycle_price_factor();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.service_type_configs b, public.service_type_configs m
     WHERE b.slug = 'bicicleta_envio' AND m.slug = 'moto_standard' AND b.max_passengers = 0
       AND b.min_fare_cup = ROUND(m.min_fare_cup * f) AND b.per_km_rate_cup = ROUND(m.per_km_rate_cup * f)) THEN
    RAISE EXCEPTION '00780 check: the bicycle service does not follow the moto';
  END IF;
  IF (SELECT count(*) FROM public.pricing_rules WHERE service_type = 'moto_standard' AND is_active)
     <> (SELECT count(*) FROM public.pricing_rules WHERE service_type = 'bicicleta_envio' AND is_active) THEN
    RAISE EXCEPTION '00780 check: the bicycle does not have the active bands of the moto';
  END IF;
END
$check$;

RESET lock_timeout;
