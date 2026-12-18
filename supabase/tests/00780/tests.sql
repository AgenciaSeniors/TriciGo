-- Every check that does not hold adds a row to rehearsal._t_fail.
CREATE FUNCTION pg_temp.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
-- The DETAIL a statement fails with, 'ok' when it works. Deferred checks run inside.
CREATE FUNCTION pg_temp.outcome(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN v := 'ok';
            WHEN OTHERS THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; v := COALESCE(NULLIF(v, ''), SQLERRM);
  END;
  SET CONSTRAINTS ALL DEFERRED;
  RETURN v;
END $$;
-- Every price of the bicycle is ROUND(moto * f), in the service and in each band.
CREATE FUNCTION pg_temp.follows(f numeric) RETURNS boolean LANGUAGE sql AS $$
  SELECT (SELECT (b.base_fare_cup, b.per_km_rate_cup, b.per_minute_rate_cup, b.min_fare_cup, b.per_wait_minute_rate_cup)
               = (ROUND(m.base_fare_cup*f), ROUND(m.per_km_rate_cup*f), ROUND(m.per_minute_rate_cup*f), ROUND(m.min_fare_cup*f), ROUND(m.per_wait_minute_rate_cup*f))
            FROM public.service_type_configs b, public.service_type_configs m WHERE b.slug = 'bicicleta_envio' AND m.slug = 'moto_standard')
     AND NOT EXISTS (
       SELECT 1 FROM public.pricing_rules m
       LEFT JOIN public.pricing_rules b ON to_jsonb(b)->>'derived_from' = m.id::text
       WHERE m.service_type = 'moto_standard'
         AND (b.id IS NULL OR b.service_type <> 'bicicleta_envio' OR b.is_active <> m.is_active
              OR b.time_window_start IS DISTINCT FROM m.time_window_start OR b.day_of_week IS DISTINCT FROM m.day_of_week
              OR b.base_fare_cup <> ROUND(m.base_fare_cup*f) OR b.min_fare_cup <> ROUND(m.min_fare_cup*f)
              OR b.per_wait_minute_rate_cup IS DISTINCT FROM ROUND(m.per_wait_minute_rate_cup*f)::int
              OR b.base_fare_usd IS DISTINCT FROM m.base_fare_usd*f)) $$;

SELECT pg_temp.t('T1 the service exists and carries no passengers',
  (SELECT max_passengers = 0 FROM public.service_type_configs WHERE slug = 'bicicleta_envio'));
SELECT pg_temp.t('T2 20 % less than the moto, bands included', pg_temp.follows(0.8));

-- A panel edit, read before any rate change. The panel may compute the anchor with an old rate.
UPDATE public.service_type_configs SET base_fare_cup = 1200, base_fare_usd = 2 WHERE slug = 'moto_standard';
SELECT pg_temp.t('T3 a moto edit reaches the bicycle at once',
  (SELECT base_fare_cup = 960 FROM public.service_type_configs WHERE slug = 'bicicleta_envio') AND pg_temp.follows(0.8));
UPDATE public.pricing_rules SET min_fare_cup = 1250, min_fare_usd = 2.5, day_of_week = '{0}' WHERE id::text LIKE 'cccc%';
SELECT pg_temp.t('T4 a band edit reaches its copy', pg_temp.follows(0.8));
UPDATE public.exchange_rates SET usd_cup_rate = 700;
SELECT public.recompute_cup_from_usd_prices();
SELECT pg_temp.t('T5 still 20 % less after a rate change', pg_temp.follows(0.8));
UPDATE public.service_type_configs SET base_fare_cup = 1 WHERE slug = 'bicicleta_envio';
SELECT pg_temp.t('T6 a direct edit of the bicycle does not stay', pg_temp.follows(0.8));
SELECT pg_temp.t('T7 the triciclo is not touched',
  (SELECT base_fare_cup = 1400 FROM public.service_type_configs WHERE slug = 'triciclo_basico'));

UPDATE public.platform_config SET value = '"30"' WHERE key = 'bicicleta_discount_pct';
SELECT pg_temp.t('T8 the percentage, saved as text by the panel', pg_temp.follows(0.7));
UPDATE public.platform_config SET value = '"mucho"' WHERE key = 'bicicleta_discount_pct';
SELECT pg_temp.t('T9 a value that is not a number counts as 20', pg_temp.follows(0.8));
UPDATE public.platform_config SET value = '95' WHERE key = 'bicicleta_discount_pct';
SELECT pg_temp.t('T10 more than 90 counts as 20', pg_temp.follows(0.8));
DELETE FROM public.platform_config WHERE key = 'bicicleta_discount_pct';
SELECT pg_temp.t('T11 without the setting, 20', pg_temp.follows(0.8));

-- Overlapping bands: a and b cover 08:30; b was inserted first. Wait of 10 min, 5 of them free.
CREATE FUNCTION pg_temp.wait(p_service text) RETURNS integer LANGUAGE sql AS $$
  SELECT charge FROM public._wait_charge_for(p_service, '2026-12-09 12:30+00', '2026-12-09 12:40+00') $$;
SELECT pg_temp.t('T12 the moto uses band a, whatever the order of the rows',
  pg_temp.wait('moto_standard') = 5 * (SELECT per_wait_minute_rate_cup FROM public.pricing_rules WHERE id::text LIKE 'aaaa%'));
UPDATE public.pricing_rules SET is_active = is_active WHERE id::text LIKE 'aaaa%';  -- moves the row to the end
SELECT pg_temp.t('T13 the bicycle uses the copy of that band',
  pg_temp.wait('bicicleta_envio') = 5 * ROUND(0.8 * (SELECT per_wait_minute_rate_cup FROM public.pricing_rules WHERE id::text LIKE 'aaaa%')));
INSERT INTO public.pricing_rules (id, service_type, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, per_wait_minute_rate_cup)
VALUES ('00000000-0000-4000-8000-00000000000a', 'moto_standard', 1, 1, 1, 1, 7);
SELECT pg_temp.t('T14 a band for every hour does not win over a window, whatever its id',
  pg_temp.wait('moto_standard') = 5 * (SELECT per_wait_minute_rate_cup FROM public.pricing_rules WHERE id::text LIKE 'aaaa%'));
SELECT pg_temp.t('T15 a new band gets its copy', pg_temp.follows(0.8));

-- A deleted moto band: its copy stays for the snapshots, switched off.
INSERT INTO public.ride_pricing_snapshots (pricing_rule_id)
SELECT b.id FROM public.pricing_rules b WHERE to_jsonb(b)->>'derived_from' LIKE 'bbbb%';
DELETE FROM public.pricing_rules WHERE id::text LIKE 'bbbb%';
SELECT pg_temp.t('T16 the copy of a deleted band is kept, inactive',
  (SELECT count(*) = 1 AND bool_and(NOT b.is_active) FROM public.ride_pricing_snapshots s JOIN public.pricing_rules b ON b.id = s.pricing_rule_id));

-- Who can order it and with what. ...01 is a real account, ...02 a test one.
CREATE FUNCTION pg_temp.ride(p_customer int, p_mode text, p_weight text) RETURNS text LANGUAGE sql AS $$
  SELECT format($q$INSERT INTO public.rides (id, customer_id, service_type, ride_mode)
    VALUES ('00000000-0000-4000-8000-0000000000ff', '00000000-0000-4000-8000-%s', 'bicicleta_envio', %L)$q$, lpad(p_customer::text, 12, '0'), p_mode)
    || CASE WHEN p_weight IS NULL THEN '' ELSE format($q$; INSERT INTO public.delivery_details VALUES ('00000000-0000-4000-8000-0000000000ff', %s)$q$, p_weight) END $$;
CREATE FUNCTION pg_temp.is(p_name text, p_sql text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := pg_temp.outcome(p_sql);
BEGIN PERFORM pg_temp.t(p_name, v = p_want, v); END $$;
SELECT pg_temp.is('T17 a passenger ride by bicycle is refused', pg_temp.ride(2, 'passenger', '5'), 'bicycle_delivery_only');
SELECT pg_temp.is('T18 closed: a real account is refused', pg_temp.ride(1, 'cargo', '5'), 'bicycle_not_available');
SELECT pg_temp.is('T19 closed: a test account can order', pg_temp.ride(2, 'cargo', '5'), 'ok');
SELECT pg_temp.is('T20 15 kg', pg_temp.ride(2, 'cargo', '15'), 'ok');
SELECT pg_temp.is('T21 15.1 kg is refused', pg_temp.ride(2, 'cargo', '15.1'), 'bicycle_weight_limit');
SELECT pg_temp.is('T22 a package without a weight is refused', pg_temp.ride(2, 'cargo', 'NULL'), 'bicycle_weight_required');
-- Codex review of #1551 (TG4-R05): a weight of 0, below 0, or one the column rounds to 0.
SELECT pg_temp.is('T22d 0 kg is refused', pg_temp.ride(2, 'cargo', '0'), 'bicycle_weight_required');
SELECT pg_temp.is('T22e a negative weight is refused', pg_temp.ride(2, 'cargo', '-1'), 'bicycle_weight_required');
SELECT pg_temp.is('T22f 0.001 kg (kept as 0) is refused', pg_temp.ride(2, 'cargo', '0.001'), 'bicycle_weight_required');
SELECT pg_temp.is('T22g 0.01 kg is fine', pg_temp.ride(2, 'cargo', '0.01'), 'ok');
SELECT pg_temp.is('T22h lowering it to 0 later is refused',
  pg_temp.ride(2, 'cargo', '5') || '; UPDATE public.delivery_details SET estimated_weight_kg = 0', 'bicycle_weight_required');
SELECT pg_temp.is('T22b the sender cannot ride along on a bicycle',
  pg_temp.ride(2, 'cargo', NULL) || $q$; INSERT INTO public.delivery_details VALUES ('00000000-0000-4000-8000-0000000000ff', 5, true)$q$, 'bicycle_no_rider');
SELECT pg_temp.is('T22c nor be marked as riding along later',
  pg_temp.ride(2, 'cargo', '5') || '; UPDATE public.delivery_details SET client_accompanies = true', 'bicycle_no_rider');
SELECT pg_temp.is('T23 a ride without its package is refused at commit', pg_temp.ride(2, 'cargo', NULL), 'bicycle_needs_package');
SELECT pg_temp.is('T24 raising the weight later is refused',
  pg_temp.ride(2, 'cargo', '5') || '; UPDATE public.delivery_details SET estimated_weight_kg = 16', 'bicycle_weight_limit');
SELECT pg_temp.is('T25 a delivery cannot become a passenger ride by bicycle',
  pg_temp.ride(2, 'cargo', '5') || $q$; UPDATE public.rides SET ride_mode = 'passenger'$q$, 'bicycle_delivery_only');
SELECT pg_temp.is('T26 a moto ride cannot become a bicycle one',
  $q$INSERT INTO public.rides (customer_id, service_type) VALUES ('00000000-0000-4000-8000-000000000002', 'moto_standard');
     UPDATE public.rides SET service_type = 'bicicleta_envio'$q$, 'bicycle_delivery_only');
SELECT pg_temp.is('T27 a moto delivery of 40 kg is not limited',
  $q$INSERT INTO public.rides (id, service_type, ride_mode) VALUES ('00000000-0000-4000-8000-0000000000fe', 'moto_standard', 'cargo');
     INSERT INTO public.delivery_details VALUES ('00000000-0000-4000-8000-0000000000fe', 40)$q$, 'ok');
INSERT INTO public.platform_config VALUES ('bicicleta_public', '"true"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
SELECT pg_temp.is('T28 open: a real account can order', pg_temp.ride(1, 'cargo', '5'), 'ok');

SELECT pg_temp.t('T29 clients cannot run the internal functions', NOT EXISTS (
  SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname ~ 'bicycle'
     AND (has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE')))
  AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = '_sync_bicycle_prices'));
SELECT pg_temp.t('T30 the guard sorts after rides_client_write_guard (00634)', NOT EXISTS (
  SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal
     AND (tgtype & 18) = 18 AND tgname::text COLLATE "C" < 'rides_client_write_guard'));
