-- Scaffold of the rehearsal of migration 00854: the one of 00723, with the tariff tables as
-- production had them on 2026-12-05 at 980 CUP per dollar. The bands 00854 changes, and the
-- auto's it compares with, had the same USD values in production on 2026-12-25 (the afternoon
-- per-km rates of 00723 are not here, and 00854 does not look at them). The recompute function is
-- the body of that day (md5 efe8f2d7403b9637be4caff2250b841e); 00725 added zones to it, not bands.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TABLE public.exchange_rates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usd_cup_rate numeric NOT NULL,
  is_current   boolean NOT NULL DEFAULT false
);
INSERT INTO public.exchange_rates (usd_cup_rate, is_current) VALUES (980, true);

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
INSERT INTO public.platform_config VALUES ('exchange_rate_fallback_cup', '520');

CREATE TABLE public.service_type_configs (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                     text NOT NULL UNIQUE,
  name_es                  text NOT NULL,
  is_active                boolean NOT NULL DEFAULT true,
  base_fare_cup            integer NOT NULL,
  per_km_rate_cup          integer NOT NULL,
  per_minute_rate_cup      integer NOT NULL,
  min_fare_cup             integer NOT NULL,
  per_wait_minute_rate_cup integer NOT NULL DEFAULT 0,
  base_fare_usd            numeric,
  per_km_rate_usd          numeric,
  per_minute_rate_usd      numeric,
  min_fare_usd             numeric,
  per_wait_minute_rate_usd numeric,
  free_wait_minutes        integer NOT NULL DEFAULT 5,
  updated_at               timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.service_type_configs (slug, name_es, is_active, base_fare_cup, per_km_rate_cup,
  per_minute_rate_cup, min_fare_cup, per_wait_minute_rate_cup, base_fare_usd, per_km_rate_usd,
  per_minute_rate_usd, min_fare_usd, per_wait_minute_rate_usd, free_wait_minutes) VALUES
  ('auto_confort', 'Confort', 't', 1908, 1618, 0, 2559, 117, 1.9470, 1.6515, 0, 2.6111111111111111, 0.11969696969696969697, 5),
  ('auto_standard', 'Auto', 't', 293, 1170, 0, 1974, 117, 0.298507, 1.194030, 0, 2.0138888888888889, 0.11969696969696969697, 5),
  ('mensajeria', 'Mensajería', 't', 576, 504, 43, 2594, 0, 0.58823529411764705882, 0.51470588235294117647, 0.04411764705882352941, 2.6470588235294118, 0.00000000000000000000, 5),
  ('moto_deportiva', 'Moto Deportiva', 't', 0, 407, 0, 575, 117, 0.0000, 0.4152, 0, 0.58695160560832202624, 0.11969696969696969697, 5),
  ('moto_standard', 'Moto', 't', 0, 407, 0, 789, 117, 0.0000, 0.4152, 0, 0.80555555555555555556, 0.11969696969696969697, 5),
  ('triciclo_basico', 'Triciclo', 't', 1030, 506, 0, 1701, 117, 1.0515, 0.5167, 0, 1.7361111111111111, 0.11969696969696969697, 5),
  ('triciclo_premium', 'Triciclo Premium', 'f', 2036, 608, 23, 6092, 43, 2.0779411764705882, 0.62058823529411764706, 0.02352941176470588235, 6.2161764705882353, 0.04411764705882352941, 5);

CREATE TABLE public.pricing_rules (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id                  uuid,
  service_type             text NOT NULL,
  base_fare_cup            integer NOT NULL,
  per_km_rate_cup          integer NOT NULL,
  per_minute_rate_cup      integer NOT NULL,
  min_fare_cup             integer NOT NULL,
  time_window_start        time,
  time_window_end          time,
  day_of_week              integer[],
  is_active                boolean NOT NULL DEFAULT true,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  city_id                  uuid,
  base_fare_usd            numeric,
  per_km_rate_usd          numeric,
  per_minute_rate_usd      numeric,
  min_fare_usd             numeric,
  per_wait_minute_rate_cup integer,
  per_wait_minute_rate_usd numeric,
  CONSTRAINT pricing_rules_fares_nonnegative_chk CHECK (((base_fare_cup >= 0) AND (per_km_rate_cup >= 0)
    AND (per_minute_rate_cup >= 0) AND (min_fare_cup >= 0)
    AND ((base_fare_usd IS NULL) OR (base_fare_usd >= (0)::numeric))
    AND ((per_km_rate_usd IS NULL) OR (per_km_rate_usd >= (0)::numeric))
    AND ((per_minute_rate_usd IS NULL) OR (per_minute_rate_usd >= (0)::numeric))
    AND ((min_fare_usd IS NULL) OR (min_fare_usd >= (0)::numeric))))
);
INSERT INTO public.pricing_rules (id, service_type, time_window_start, time_window_end, base_fare_cup,
  per_km_rate_cup, per_minute_rate_cup, min_fare_cup, base_fare_usd, per_km_rate_usd,
  per_minute_rate_usd, min_fare_usd, per_wait_minute_rate_cup, per_wait_minute_rate_usd) VALUES
  ('fd73f9ff-4e20-4bf7-9700-6f719a43fe40', 'auto_confort', '00:00:00', '06:00:00', 858, 1565, 123, 4614, 0.87500000000000000000, 1.5972222222222222, 0.12500000000000000000, 4.7083333333333333, 392, 0.40),
  ('c9b9040d-79af-4547-82d7-63f31d4c941c', 'auto_confort', '06:00:00', '12:00:00', 299, 1361, 54, 2559, 0.30555555555555555556, 1.3888888888888889, 0.05555555555555555556, 2.6111111111111111, 98, 0.10000000000000000000),
  ('fdae8155-874a-406a-99c7-aa36ca3f7027', 'auto_confort', '12:00:00', '18:00:00', 994, 1048, 0, 2559, 1.0138888888888889, 1.0694444444444444, 0.00000000000000000000, 2.6111111111111111, NULL, NULL),
  ('ab6a27c2-8727-44a8-8827-be3b8834034b', 'auto_confort', '18:00:00', '00:00:00', 572, 1402, 82, 3593, 0.58333333333333333333, 1.4305555555555556, 0.08333333333333333333, 3.6666666666666667, 118, 0.12),
  ('ad00b1a3-f2fe-4128-8609-a2ccff2bd128', 'auto_standard', '00:00:00', '06:00:00', 656, 1206, 98, 4184, 0.66969696969696969697, 1.2303030303030303, 0.10000000000000000000, 4.2696969696969697, 392, 0.40),
  ('024ab0f3-a320-478d-8029-914097c6c4c8', 'auto_standard', '06:00:00', '12:00:00', 235, 1048, 39, 1974, 0.23939393939393939394, 1.0696969696969697, 0.03939393939393939394, 2.0138888888888889, 98, 0.10000000000000000000),
  ('f12dc81a-f151-4954-b7ef-2e4239b5bfda', 'auto_standard', '12:00:00', '18:00:00', 762, 809, 0, 1974, 0.77777777777777777778, 0.8256, 0, 2.0138888888888889, NULL, NULL),
  ('9dae828e-d70d-4e94-8e48-7e4da70172a1', 'auto_standard', '18:00:00', '00:00:00', 441, 1078, 59, 3381, 0.45000000000000000000, 1.1000000000000000, 0.06060606060606060606, 3.4500000000000000, 118, 0.12),
  ('14322f0b-939e-466f-9e6d-37de1619766e', 'moto_deportiva', '00:00:00', '06:00:00', 245, 500, 49, 2255, 0.25000000000000000000, 0.51060606060606060606, 0.05000000000000000000, 2.3011629740597650, 392, 0.40),
  ('13646ee2-7c86-4328-9855-92648c386668', 'moto_deportiva', '06:00:00', '12:00:00', 0, 343, 19, 575, 0.00000000000000000000, 0.35000000000000000000, 0.01969696969696969697, 0.58695160560832202624, 98, 0.10000000000000000000),
  ('18a6ad77-e88b-48d5-a965-35e59f89d611', 'moto_deportiva', '12:00:00', '18:00:00', 436, 237, 0, 575, 0.44444444444444444444, 0.2421, 0, 0.58695160560832202624, NULL, NULL),
  ('93c5ea1a-48aa-4021-9267-cb5ffe312efc', 'moto_deportiva', '18:00:00', '00:00:00', 226, 431, 30, 1354, 0.23030303030303030303, 0.43939393939393939394, 0.03030303030303030303, 1.3814207650273224, 118, 0.12),
  ('fa15cebc-c44a-4a86-ad99-5e3cca71dbe1', 'moto_standard', '00:00:00', '06:00:00', 245, 500, 49, 2469, 0.25000000000000000000, 0.51060606060606060606, 0.05000000000000000000, 2.5196969696969697, 392, 0.40),
  ('81d4875e-5521-4865-be0d-56d62b969e86', 'moto_standard', '06:00:00', '12:00:00', 0, 343, 19, 789, 0.00000000000000000000, 0.35000000000000000000, 0.01969696969696969697, 0.80555555555555555556, 98, 0.10000000000000000000),
  ('9a3e2ada-a1d0-46cc-b6c8-e37f750eb2e3', 'moto_standard', '12:00:00', '18:00:00', 436, 237, 0, 789, 0.44444444444444444444, 0.2421, 0, 0.80555555555555555556, NULL, NULL),
  ('d07fc456-fa16-4021-a539-f39fc96f8163', 'moto_standard', '18:00:00', '00:00:00', 226, 431, 30, 1568, 0.23030303030303030303, 0.43939393939393939394, 0.03030303030303030303, 1.6000000000000000, 118, 0.12),
  ('0bd8a1f3-3c5f-4c1f-9583-c94c24275509', 'triciclo_basico', '00:00:00', '06:00:00', 833, 941, 79, 5332, 0.85000000000000000000, 0.96060606060606060606, 0.08030303030303030303, 5.4409090909090909, 392, 0.40),
  ('984489dd-5bae-41eb-aca6-de83b3ec68e1', 'triciclo_basico', '06:00:00', '12:00:00', 254, 578, 30, 1701, 0.25909090909090909091, 0.58939393939393939394, 0.03030303030303030303, 1.7361111111111111, 98, 0.10000000000000000000),
  ('13f15b04-8e70-44ce-89b3-3247320b8ea8', 'triciclo_basico', '12:00:00', '18:00:00', 1456, 162, 0, 1701, 1.4861111111111111, 0.1654, 0, 1.7361111111111111, NULL, NULL),
  ('6bab436e-068a-48da-b509-4800d1f9abcb', 'triciclo_basico', '18:00:00', '00:00:00', 362, 744, 49, 3469, 0.36969696969696969697, 0.75909090909090909091, 0.05000000000000000000, 3.5393939393939394, 118, 0.12);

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
END;
$function$;

RESET ROLE;

-- The scaffold must hold production's function byte for byte.
DO $md5$
DECLARE v text;
BEGIN
  SELECT md5(prosrc) || '/' || length(prosrc) INTO v FROM pg_proc
  WHERE oid = 'public.recompute_cup_from_usd_prices()'::regprocedure;
  IF v <> 'efe8f2d7403b9637be4caff2250b841e/1300' THEN
    RAISE EXCEPTION 'scaffold: recompute_cup_from_usd_prices is not the production body (%)', v;
  END IF;
END
$md5$;

-- A copy of the tables before the migration, for tests.sql to compare against.
CREATE SCHEMA snap;
CREATE TABLE snap.pricing_rules AS SELECT * FROM public.pricing_rules;
CREATE TABLE snap.service_type_configs AS SELECT * FROM public.service_type_configs;
GRANT USAGE ON SCHEMA snap TO PUBLIC;
GRANT SELECT ON ALL TABLES IN SCHEMA snap TO PUBLIC;
