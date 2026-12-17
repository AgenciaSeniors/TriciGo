-- Scaffold of the rehearsal of migration 00775 (TG-168): production as of 2026-12-17.
--   - The tariff tables: every pricing_rules and service_type_configs row (USD and CUP columns) at
--     the current rate, 970 CUP per dollar, and the live recompute_cup_from_usd_prices()
--     (md5 efe8f2d7403b9637be4caff2250b841e, 1300 characters).
--   - platform_config with its RLS policies and its audit trigger (tg_platform_config_audit and
--     its two helpers), admin_actions, and the weather keys sync-weather writes.
--   - The role functions (auth.uid() stub, current_user_role, is_ops_staff, is_super_admin), the
--     config reader get_platform_config_numeric and the live get_weather_surge()
--     (md5 3234b5f63ed59dc6b6771f0c39b52cbd, 377 characters). Both md5 are checked below.
--   - Supabase's default EXECUTE on new functions for anon, authenticated and service_role, so the
--     migration's REVOKE is what keeps anon out.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
-- As in Supabase: postgres may act as the API roles (the migration probes as anon).
GRANT anon, authenticated, service_role TO postgres;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO PUBLIC;
-- auth.uid() reads the JWT subject the tests set with request.jwt.claim.sub.
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

SET ROLE postgres;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated, service_role;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'operator', 'marketing');
CREATE TABLE public.users (
  id   uuid PRIMARY KEY,
  role public.user_role NOT NULL DEFAULT 'customer'
);
INSERT INTO public.users (id, role) VALUES
  ('00000000-0000-4000-8000-000000000001', 'customer'),
  ('00000000-0000-4000-8000-000000000002', 'driver'),
  ('00000000-0000-4000-8000-000000000003', 'admin'),
  ('00000000-0000-4000-8000-000000000004', 'super_admin'),
  ('00000000-0000-4000-8000-000000000005', 'operator'),
  ('00000000-0000-4000-8000-000000000006', 'marketing');

CREATE TABLE public.exchange_rates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usd_cup_rate numeric NOT NULL,
  is_current   boolean NOT NULL DEFAULT false
);
INSERT INTO public.exchange_rates (usd_cup_rate, is_current) VALUES (970, true);

CREATE TABLE public.admin_actions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id    uuid NOT NULL,
  action      text NOT NULL,
  target_type text NOT NULL,
  target_id   text NOT NULL,
  old_values  jsonb,
  new_values  jsonb,
  reason      text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.platform_config (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- The weather keys as sync-weather writes them (a JSON string), the switch as the panel saved it.
INSERT INTO public.platform_config (key, value) VALUES
  ('exchange_rate_fallback_cup', '520'),
  ('weather_surge_enabled', 'true'),
  ('weather_surge_multiplier', '"1"'),
  ('weather_last_check', '"{\"condition\":\"clear\",\"multiplier\":1}"'),
  ('weather_cold_threshold_c', '12'),
  ('weather_cold_multiplier', '1.3'),
  ('openweather_api_key', '"rehearsal-not-a-key"');

CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(
    (SELECT role FROM users WHERE id = auth.uid()),
    'customer'::user_role
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_ops_staff()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- Admins, super admins and operators (00668). No JWT subject: false, with the early return of
  -- is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin', 'operator');
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM users
    WHERE id = auth.uid()
      AND role = 'super_admin'
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;

  -- `#>> '{}'` unwraps the JSONB scalar safely whether it was written
  -- as a string ('"0.15"') or as a JSON number (0.15). Cast to NUMERIC
  -- after.
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;

  RETURN COALESCE(v_out, p_fallback);
END;
$function$;
-- 00608: server-side only.
REVOKE EXECUTE ON FUNCTION public.get_platform_config_numeric(text, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_weather_surge()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_enabled TEXT;
  v_mult NUMERIC;
BEGIN
  SELECT (value #>> '{}') INTO v_enabled FROM platform_config WHERE key = 'weather_surge_enabled';
  IF v_enabled IS NOT NULL AND lower(v_enabled) = 'false' THEN
    RETURN 1.0;
  END IF;
  v_mult := get_platform_config_numeric('weather_surge_multiplier', 1.0);
  RETURN LEAST(GREATEST(COALESCE(v_mult, 1.0), 1.0), 3.0);
END;
$function$;
-- Production: postgres, service_role, anon and authenticated; not PUBLIC.
REVOKE EXECUTE ON FUNCTION public.get_weather_surge() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.platform_config_is_secret(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p_key NOT ILIKE '%publishable%'
     AND (
       p_key ~ '(_token|_secret|_signature|_hash|_api_key|_password)$'
       OR p_key IN (
         'eltoque_api_token',
         'infobip_api_key',
         'openweather_api_key',
         'smspm_token',
         'smspm_hash',
         'netopia_live_signature',
         'netopia_sandbox_signature'
       )
     );
$function$;

-- pc_select's second half: the secret keys stay hidden in the rehearsal (only the shape matters).
CREATE OR REPLACE FUNCTION public.platform_config_can_read_secrets()
 RETURNS boolean LANGUAGE sql STABLE AS $function$ SELECT false $function$;

ALTER TABLE public.platform_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY pc_select ON public.platform_config FOR SELECT
  USING ((NOT platform_config_is_secret(key)) OR platform_config_can_read_secrets());
CREATE POLICY pc_super_admin_delete ON public.platform_config FOR DELETE USING (is_super_admin());
CREATE POLICY pc_super_admin_insert ON public.platform_config FOR INSERT WITH CHECK (is_super_admin());
CREATE POLICY pc_super_admin_update ON public.platform_config FOR UPDATE
  USING (is_super_admin()) WITH CHECK (is_super_admin());

CREATE OR REPLACE FUNCTION public._platform_config_audit_value(p_value jsonb, p_is_secret boolean)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_value IS NULL THEN NULL
    WHEN p_is_secret THEN jsonb_build_object(
      'redacted', true,
      'sha256_12', left(encode(sha256(convert_to(p_value::text, 'UTF8')), 'hex'), 12))
    ELSE jsonb_build_object('value', p_value)
  END;
$function$;

CREATE OR REPLACE FUNCTION public._platform_config_is_telemetry(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p_key ~ '_(at|detail)$' OR p_key IN ('weather_last_check', 'sms_balance_usd', 'sms_balance_error',
                                               'sms_digits_balance_usd', 'sms_digits_balance_error');
$function$;

CREATE OR REPLACE FUNCTION public.tg_platform_config_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_admin UUID := COALESCE(auth.uid(), '00000000-0000-0000-0000-000000000001'::uuid);
  v_secret boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_secret := public.platform_config_is_secret(NEW.key);
    INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
    VALUES (v_admin, 'insert_platform_config', 'platform_config', NEW.key, NULL,
            public._platform_config_audit_value(NEW.value, v_secret));
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Skip if nothing meaningful changed.
    IF OLD.value IS DISTINCT FROM NEW.value THEN
      -- 00606: watchdog heartbeat. An automated write (no JWT subject) to a
      -- telemetry key is not an administrative action; a person's write is
      -- always audited.
      IF auth.uid() IS NULL AND public._platform_config_is_telemetry(NEW.key) THEN
        RETURN NEW;
      END IF;
      v_secret := public.platform_config_is_secret(OLD.key) OR public.platform_config_is_secret(NEW.key);
      INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
      VALUES (v_admin, 'update_platform_config', 'platform_config', NEW.key,
              public._platform_config_audit_value(OLD.value, v_secret),
              public._platform_config_audit_value(NEW.value, v_secret));
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    v_secret := public.platform_config_is_secret(OLD.key);
    INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
    VALUES (v_admin, 'delete_platform_config', 'platform_config', OLD.key,
            public._platform_config_audit_value(OLD.value, v_secret), NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$function$;
CREATE TRIGGER platform_config_audit AFTER INSERT OR DELETE OR UPDATE ON public.platform_config
  FOR EACH ROW EXECUTE FUNCTION tg_platform_config_audit();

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
  ('auto_confort', 'Confort', 't', 1889, 1602, 0, 2533, 116, 1.9470, 1.6515, 0, 2.6111111111111111, 0.11969696969696969697, 5),
  ('auto_standard', 'Auto', 't', 290, 1158, 0, 1953, 116, 0.298507, 1.194030, 0, 2.0138888888888889, 0.11969696969696969697, 5),
  ('mensajeria', 'Mensajería', 't', 571, 499, 43, 2568, 0, 0.58823529411764705882, 0.51470588235294117647, 0.04411764705882352941, 2.6470588235294118, 0.00000000000000000000, 5),
  ('moto_deportiva', 'Moto Deportiva', 't', 0, 403, 0, 569, 116, 0.0000, 0.4152, 0, 0.58695160560832202624, 0.11969696969696969697, 5),
  ('moto_standard', 'Moto', 't', 0, 403, 0, 781, 116, 0.0000, 0.4152, 0, 0.80555555555555555556, 0.11969696969696969697, 5),
  ('triciclo_basico', 'Triciclo', 't', 1020, 501, 0, 1684, 116, 1.0515, 0.5167, 0, 1.7361111111111111, 0.11969696969696969697, 5),
  ('triciclo_premium', 'Triciclo Premium', 'f', 2016, 602, 23, 6030, 43, 2.0779411764705882, 0.62058823529411764706, 0.02352941176470588235, 6.2161764705882353, 0.04411764705882352941, 5);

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
  ('fd73f9ff-4e20-4bf7-9700-6f719a43fe40', 'auto_confort', '00:00:00', '06:00:00', 849, 1549, 121, 4567, 0.87500000000000000000, 1.5972222222222222, 0.12500000000000000000, 4.7083333333333333, 388, 0.40),
  ('c9b9040d-79af-4547-82d7-63f31d4c941c', 'auto_confort', '06:00:00', '12:00:00', 296, 1347, 54, 2533, 0.30555555555555555556, 1.3888888888888889, 0.05555555555555555556, 2.6111111111111111, 97, 0.10000000000000000000),
  ('fdae8155-874a-406a-99c7-aa36ca3f7027', 'auto_confort', '12:00:00', '18:00:00', 983, 1037, 0, 2533, 1.0138888888888889, 1.0694444444444444, 0.00000000000000000000, 2.6111111111111111, NULL, NULL),
  ('ab6a27c2-8727-44a8-8827-be3b8834034b', 'auto_confort', '18:00:00', '00:00:00', 566, 1388, 81, 3557, 0.58333333333333333333, 1.4305555555555556, 0.08333333333333333333, 3.6666666666666667, 116, 0.12),
  ('ad00b1a3-f2fe-4128-8609-a2ccff2bd128', 'auto_standard', '00:00:00', '06:00:00', 650, 1193, 97, 4142, 0.66969696969696969697, 1.2303030303030303, 0.10000000000000000000, 4.2696969696969697, 388, 0.40),
  ('024ab0f3-a320-478d-8029-914097c6c4c8', 'auto_standard', '06:00:00', '12:00:00', 232, 1038, 38, 1953, 0.23939393939393939394, 1.0696969696969697, 0.03939393939393939394, 2.0138888888888889, 97, 0.10000000000000000000),
  ('f12dc81a-f151-4954-b7ef-2e4239b5bfda', 'auto_standard', '12:00:00', '18:00:00', 754, 801, 0, 1953, 0.77777777777777777778, 0.8256, 0, 2.0138888888888889, NULL, NULL),
  ('9dae828e-d70d-4e94-8e48-7e4da70172a1', 'auto_standard', '18:00:00', '00:00:00', 437, 1067, 59, 3347, 0.45000000000000000000, 1.1000000000000000, 0.06060606060606060606, 3.4500000000000000, 116, 0.12),
  ('14322f0b-939e-466f-9e6d-37de1619766e', 'moto_deportiva', '00:00:00', '06:00:00', 243, 495, 49, 2232, 0.25000000000000000000, 0.51060606060606060606, 0.05000000000000000000, 2.3011629740597650, 388, 0.40),
  ('13646ee2-7c86-4328-9855-92648c386668', 'moto_deportiva', '06:00:00', '12:00:00', 0, 340, 19, 569, 0.00000000000000000000, 0.35000000000000000000, 0.01969696969696969697, 0.58695160560832202624, 97, 0.10000000000000000000),
  ('18a6ad77-e88b-48d5-a965-35e59f89d611', 'moto_deportiva', '12:00:00', '18:00:00', 431, 272, 0, 569, 0.44444444444444444444, 0.28061224489795918367, 0, 0.58695160560832202624, NULL, NULL),
  ('93c5ea1a-48aa-4021-9267-cb5ffe312efc', 'moto_deportiva', '18:00:00', '00:00:00', 223, 426, 29, 1340, 0.23030303030303030303, 0.43939393939393939394, 0.03030303030303030303, 1.3814207650273224, 116, 0.12),
  ('fa15cebc-c44a-4a86-ad99-5e3cca71dbe1', 'moto_standard', '00:00:00', '06:00:00', 243, 495, 49, 2444, 0.25000000000000000000, 0.51060606060606060606, 0.05000000000000000000, 2.5196969696969697, 388, 0.40),
  ('81d4875e-5521-4865-be0d-56d62b969e86', 'moto_standard', '06:00:00', '12:00:00', 0, 340, 19, 781, 0.00000000000000000000, 0.35000000000000000000, 0.01969696969696969697, 0.80555555555555555556, 97, 0.10000000000000000000),
  ('9a3e2ada-a1d0-46cc-b6c8-e37f750eb2e3', 'moto_standard', '12:00:00', '18:00:00', 431, 272, 0, 781, 0.44444444444444444444, 0.28061224489795918367, 0, 0.80555555555555555556, NULL, NULL),
  ('d07fc456-fa16-4021-a539-f39fc96f8163', 'moto_standard', '18:00:00', '00:00:00', 223, 426, 29, 1552, 0.23030303030303030303, 0.43939393939393939394, 0.03030303030303030303, 1.6000000000000000, 116, 0.12),
  ('0bd8a1f3-3c5f-4c1f-9583-c94c24275509', 'triciclo_basico', '00:00:00', '06:00:00', 825, 932, 78, 5278, 0.85000000000000000000, 0.96060606060606060606, 0.08030303030303030303, 5.4409090909090909, 388, 0.40),
  ('984489dd-5bae-41eb-aca6-de83b3ec68e1', 'triciclo_basico', '06:00:00', '12:00:00', 251, 572, 29, 1684, 0.25909090909090909091, 0.58939393939393939394, 0.03030303030303030303, 1.7361111111111111, 97, 0.10000000000000000000),
  ('13f15b04-8e70-44ce-89b3-3247320b8ea8', 'triciclo_basico', '12:00:00', '18:00:00', 1442, 292, 0, 1684, 1.4861111111111111, 0.30102040816326530612, 0, 1.7361111111111111, NULL, NULL),
  ('6bab436e-068a-48da-b509-4800d1f9abcb', 'triciclo_basico', '18:00:00', '00:00:00', 359, 736, 49, 3433, 0.36969696969696969697, 0.75909090909090909091, 0.05000000000000000000, 3.5393939393939394, 116, 0.12);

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

-- The scaffold must hold production's functions byte for byte.
DO $md5$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT e.sig, e.want, md5(p.prosrc) || '/' || length(p.prosrc) AS got
    FROM (VALUES ('public.recompute_cup_from_usd_prices()', 'efe8f2d7403b9637be4caff2250b841e/1300'),
                 ('public.get_weather_surge()', '3234b5f63ed59dc6b6771f0c39b52cbd/377'),
                 ('public.is_ops_staff()', 'd6774e4677be1072e66b247492e9cb9a/268'),
                 ('public.current_user_role()', 'cb4a7c12d4e21fe2997135833f141e25/103'),
                 ('public.get_platform_config_numeric(text,numeric)', '13d2587037eca74854cf2394ba42a90c/479'),
                 ('public.is_super_admin()', '5655a4615e92e8b1e323d06c7566b058/105'),
                 ('public.platform_config_is_secret(text)', '7302ae9b8e160f90a253d5f5ace0f0b5/371'),
                 ('public._platform_config_audit_value(jsonb,boolean)', 'e221259c6ce8fa9322380013075413dd/260'),
                 ('public._platform_config_is_telemetry(text)', 'ee12c9257e751a36deba8f27e93d1a36/211'),
                 ('public.tg_platform_config_audit()', '23121ec16ff092678dae2aca522220ff/1728')) AS e(sig, want)
    JOIN pg_proc p ON p.oid = e.sig::regprocedure
  LOOP
    IF r.got <> r.want THEN
      RAISE EXCEPTION 'scaffold: % is not the production body (%)', r.sig, r.got;
    END IF;
  END LOOP;
END
$md5$;

-- A copy of the tables before the migration, for tests.sql to compare against.
CREATE SCHEMA snap;
CREATE TABLE snap.pricing_rules AS SELECT * FROM public.pricing_rules;
CREATE TABLE snap.service_type_configs AS SELECT * FROM public.service_type_configs;
GRANT USAGE ON SCHEMA snap TO PUBLIC;
GRANT SELECT ON ALL TABLES IN SCHEMA snap TO PUBLIC;
