-- Scaffold of the rehearsal of 00856: the objects it touches. The functions it patches or replaces
-- are the live production bodies of 2026-12-25 (pg_get_functiondef); the rest are minimal stand-ins.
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
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS net AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA net TO PUBLIC;

CREATE EXTENSION IF NOT EXISTS postgis;
SET ROLE postgres;
CREATE TABLE net.http_calls (id bigserial PRIMARY KEY, url text, body jsonb);
GRANT ALL ON net.http_calls TO PUBLIC; GRANT ALL ON SEQUENCE net.http_calls_id_seq TO PUBLIC;
CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT NULL, body jsonb DEFAULT NULL,
                              timeout_milliseconds int DEFAULT NULL) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO net.http_calls (url, body) VALUES (url, body) RETURNING id $$;

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text, phone text, role text NOT NULL DEFAULT 'customer',
                           is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'approved', is_online boolean NOT NULL DEFAULT false,
  is_on_break boolean NOT NULL DEFAULT false, last_heartbeat_at timestamptz,
  is_financially_eligible boolean NOT NULL DEFAULT true, match_score numeric NOT NULL DEFAULT 50,
  cargo_only boolean NOT NULL DEFAULT false, total_rides_offered int NOT NULL DEFAULT 0);
CREATE TABLE public.vehicles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id), type public.vehicle_type NOT NULL,
  make text, model text, year int, color text, plate_number text, has_plate boolean NOT NULL DEFAULT true,
  capacity int, photo_url text, accepts_cargo boolean, is_active boolean NOT NULL DEFAULT false,
  review_status text NOT NULL DEFAULT 'pending', reviewed_at timestamptz, removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), plate_key text, accepted_cargo_categories text[], max_cargo_weight_kg numeric,
  max_cargo_length_cm int, max_cargo_width_cm int, max_cargo_height_cm int);
CREATE UNIQUE INDEX vehicles_one_chosen_per_driver ON public.vehicles (driver_id) WHERE is_active;  -- 00745
CREATE TABLE public.vehicle_review_notes (
  vehicle_id uuid PRIMARY KEY REFERENCES public.vehicles(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  review_reason text NOT NULL, reviewed_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.driver_documents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid,
  vehicle_id uuid, document_type text, storage_path text, mime_type text, uploaded_at timestamptz DEFAULT now(),
  is_verified boolean DEFAULT false, rejection_reason text);
CREATE TABLE public.rides (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid, driver_id uuid,
  status text NOT NULL DEFAULT 'searching', service_type text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), vehicle_id uuid, ride_mode text DEFAULT 'passenger',
  passenger_count int DEFAULT 1, shared_ride boolean, shared_ride_seats_occupied int, estimated_fare_cup int, surge_multiplier numeric,
  pickup_location geography, dropoff_location geography);
CREATE TABLE public.delivery_details (ride_id uuid PRIMARY KEY, package_category text, estimated_weight_kg numeric,
  package_length_cm int, package_width_cm int, package_height_cm int);
CREATE TABLE public.ride_offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id), status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes', withdrawn_at timestamptz, vehicle_id uuid,
  UNIQUE (ride_id, driver_profile_id));
-- 00713: taking a ride, or offering it, needs its vehicle to exist (FOR KEY SHARE on it).
ALTER TABLE public.rides ADD CONSTRAINT rides_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE SET NULL;
ALTER TABLE public.ride_offers ADD CONSTRAINT ride_offers_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON DELETE SET NULL;
CREATE TABLE public.pricing_experiments (service_type text, status text, variant_a_multiplier numeric, variant_b_multiplier numeric);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz, base_fare_cup int, per_km_rate_cup int, per_minute_rate_cup int, min_fare_cup int,
  per_wait_minute_rate_cup int, free_wait_minutes int, base_fare_usd numeric, per_km_rate_usd numeric,
  per_minute_rate_usd numeric, min_fare_usd numeric, per_wait_minute_rate_usd numeric);
CREATE TABLE public.pricing_rules (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), service_type text, zone_id uuid,
  city_id uuid, time_window_start time, time_window_end time, day_of_week int[], is_active boolean,
  base_fare_cup int, per_km_rate_cup int, per_minute_rate_cup int, min_fare_cup int, per_wait_minute_rate_cup int,
  base_fare_usd numeric, per_km_rate_usd numeric, per_minute_rate_usd numeric, min_fare_usd numeric,
  per_wait_minute_rate_usd numeric);
CREATE TABLE public.admin_actions (id bigserial PRIMARY KEY, admin_id uuid, action text, target_type text,
  target_id text, old_values jsonb, new_values jsonb, reason text);
CREATE TABLE public.moto_deportiva_pilots (driver_profile_id uuid PRIMARY KEY REFERENCES public.driver_profiles(id),
  added_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.moto_deportiva_waitlist (user_id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz);
CREATE TABLE public.moto_deportiva_notices (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sent_at timestamptz NOT NULL DEFAULT now(), recipients integer NOT NULL,
  source text NOT NULL CHECK (source IN ('pilot_online', 'admin_on')));
CREATE TABLE public.driver_heartbeat_log (driver_profile_id uuid, beat_at timestamptz, is_online boolean);
CREATE TABLE public.pushes (source text, target uuid, user_id uuid, title text, body text, data jsonb);
CREATE TABLE public.rpc_log (rpc text, outcome text, metadata jsonb);
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

CREATE FUNCTION public.current_role_of() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT role FROM public.users WHERE id = auth.uid() $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(public.current_role_of() IN ('admin', 'super_admin'), false) $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(public.current_role_of() = 'super_admin', false) $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(public.current_role_of() IN ('admin', 'super_admin', 'operator'), false) $$;
CREATE FUNCTION public._ops_target_refusal(p uuid) RETURNS text LANGUAGE sql STABLE AS
$$ SELECT CASE WHEN p = auth.uid() THEN 'self_action' END $$;
CREATE FUNCTION public._plate_key(p text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;
CREATE FUNCTION public._plate_is_placeholder(p text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT false $$;
CREATE FUNCTION public._driver_offers_paused(p uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.paused', true), '') = p::text $$;
CREATE FUNCTION public.get_platform_config_numeric(k text, d numeric) RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT coalesce((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = k), d) $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'service-key' $$;
CREATE FUNCTION public.log_rpc_attempt(r text, c uuid, t uuid, o text, m jsonb) RETURNS void LANGUAGE sql AS
$$ INSERT INTO public.rpc_log VALUES (r, o, m) $$;
CREATE FUNCTION public.cron_http_post(label text, url text, headers jsonb DEFAULT NULL, body jsonb DEFAULT NULL,
                                      timeout_milliseconds int DEFAULT NULL) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO net.http_calls (url, body) VALUES (label, body) RETURNING id $$;
CREATE FUNCTION public.recompute_cup_from_usd_prices() RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION public._ops_user_push(src text, target uuid, u uuid, t text, b text, d jsonb) RETURNS void LANGUAGE sql AS
$$ INSERT INTO public.pushes VALUES (src, target, u, t, b, d) $$;
CREATE FUNCTION public._user_id_by_verified_phone(p text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION public._dispatch_same_test_world(p_customer_id uuid, p_driver_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $fn$
  SELECT COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_customer_id), false)
       = COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_driver_user_id), false);
$fn$;
CREATE FUNCTION public.get_driver_user_id(p uuid) RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT user_id FROM public.driver_profiles WHERE id = p $$;

-- Live bodies (production, 2026-12-25).
CREATE OR REPLACE FUNCTION public._moto_deportiva_is_on()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT is_active FROM public.service_type_configs WHERE slug = 'moto_deportiva'), false)
$function$
;

CREATE OR REPLACE FUNCTION public._moto_deportiva_card_visible()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v boolean;
BEGIN
  SELECT (value #>> '{}') NOT IN ('false', 'f') INTO v
    FROM public.platform_config WHERE key = 'moto_deportiva_card_visible';
  RETURN COALESCE(v, true);
END
$function$
;

CREATE OR REPLACE FUNCTION public._md_driver_allowed(p_driver_profile_id uuid, p_service_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_service_type = 'moto_deportiva' THEN
      EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
    -- 00781: a pilot in "Solo mensajería" gets deliveries. Every caller also refuses him passenger rides.
    ELSE NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
      OR EXISTS (SELECT 1 FROM public.driver_profiles WHERE id = p_driver_profile_id AND cargo_only)
  END
$function$
;

CREATE OR REPLACE FUNCTION public._moto_deportiva_raw_status()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT public._moto_deportiva_is_on() THEN
    RETURN 'off';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.moto_deportiva_pilots mp
    JOIN public.driver_profiles dp ON dp.id = mp.driver_profile_id
    WHERE dp.is_online AND dp.status = 'approved' AND NOT dp.is_on_break
      AND COALESCE(dp.last_heartbeat_at, now()) > now() - interval '3 minutes'
      AND dp.is_financially_eligible AND dp.match_score > 10
      AND NOT public._driver_offers_paused(dp.id)  -- 00726
      AND NOT dp.cargo_only  -- 00781
      AND NOT EXISTS (SELECT 1 FROM public.rides r WHERE r.driver_id = dp.id
                       AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination'))
  ) AND NOT EXISTS (
    -- Someone already asked for it in the last 150 s: the pilot is about to be busy.
    SELECT 1 FROM public.rides r WHERE r.service_type = 'moto_deportiva' AND r.status = 'searching'
      AND r.created_at > now() - interval '150 seconds'
  ) THEN
    RETURN 'available';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.moto_deportiva_pilots mp
    JOIN public.driver_profiles dp ON dp.id = mp.driver_profile_id
    WHERE dp.is_online AND dp.status = 'approved' AND NOT dp.cargo_only  -- 00781
      AND COALESCE(dp.last_heartbeat_at, now()) > now() - interval '3 minutes'
  ) THEN
    RETURN 'busy';
  END IF;
  RETURN 'offline';
END
$function$
;

CREATE OR REPLACE FUNCTION public.get_moto_deportiva_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_show boolean;
  v_status text;
  v_waiting boolean := false;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_waiting := EXISTS (SELECT 1 FROM public.moto_deportiva_waitlist WHERE user_id = auth.uid());
  END IF;
  -- 00680: the panel hid the card: hidden in every state (the insert guard rejects on it).
  IF NOT public._moto_deportiva_card_visible() THEN
    RETURN jsonb_build_object('status', 'hidden', 'waiting', v_waiting);
  END IF;
  v_status := public._moto_deportiva_raw_status();
  IF v_status <> 'available' THEN
    SELECT (value #>> '{}') NOT IN ('false', 'f') INTO v_show
      FROM public.platform_config WHERE key = 'moto_deportiva_show_when_unavailable';
    IF NOT COALESCE(v_show, true) THEN v_status := 'hidden'; END IF;
  END IF;
  RETURN jsonb_build_object('status', v_status, 'waiting', v_waiting);
END
$function$
;

CREATE OR REPLACE FUNCTION public._moto_deportiva_send_notice(p_source text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
 SET lock_timeout TO '2s'
AS $function$
DECLARE
  v_key text;
  v_ids uuid[];
  v_batch uuid[];
  v_cooldown_h int;
  i int;
BEGIN
  IF NOT public._moto_deportiva_is_on() THEN RETURN 0; END IF;
  IF NOT public._moto_deportiva_card_visible() THEN RETURN 0; END IF;  -- 00680
  -- Two pilots connecting at once, or a pilot and a super admin, must not both send.
  PERFORM pg_advisory_xact_lock(hashtext('moto_deportiva_waitlist_notice'));
  v_cooldown_h := GREATEST(0, public.get_platform_config_numeric('moto_deportiva_waitlist_cooldown_h', 3))::int;
  IF EXISTS (SELECT 1 FROM public.moto_deportiva_notices
              WHERE sent_at > now() - make_interval(hours => v_cooldown_h)) THEN
    RETURN 0;
  END IF;
  SELECT array_agg(user_id) INTO v_ids FROM public.moto_deportiva_waitlist;
  IF v_ids IS NULL THEN RETURN 0; END IF;
  v_key := public.get_service_role_key();
  IF COALESCE(v_key, '') = '' THEN RAISE EXCEPTION 'moto_deportiva_no_service_key'; END IF;
  FOR i IN 1 .. array_length(v_ids, 1) BY 300 LOOP
    v_batch := v_ids[i : i + 299];
    PERFORM public.cron_http_post('moto-deportiva-waitlist',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object('Content-Type', 'application/json',
                   'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
      body    := jsonb_build_object(
        'user_ids', to_jsonb(v_batch),
        'title',    '¡La Moto Deportiva está disponible!',
        'body',     'Pídela ahora en TriciGo.',
        'category', 'system',  -- opt-in (Avísame): not filtered by the promo preference
        'data',     jsonb_build_object('content_type', 'moto_deportiva')),
      timeout_milliseconds := 30000);
  END LOOP;
  UPDATE public.moto_deportiva_waitlist SET notified_at = now() WHERE user_id = ANY (v_ids);
  INSERT INTO public.moto_deportiva_notices (recipients, source) VALUES (array_length(v_ids, 1), p_source);
  RETURN array_length(v_ids, 1);
END
$function$
;

CREATE OR REPLACE FUNCTION public.tg_moto_deportiva_pilot_online()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT NEW.is_online OR COALESCE(OLD.is_online, false)
     OR NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = NEW.id) THEN
    RETURN NEW;
  END IF;
  BEGIN
    PERFORM public._moto_deportiva_send_notice('pilot_online');
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.log_rpc_attempt('moto_deportiva_waitlist_push', auth.uid(), NEW.id, 'push_failed',
      jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  END;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_moto_deportiva(p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_old boolean; v_sent integer := 0;
BEGIN
  IF NOT public.is_super_admin() THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  SELECT is_active INTO v_old FROM public.service_type_configs WHERE slug = 'moto_deportiva' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_installed'); END IF;
  IF v_old = p_active THEN RETURN jsonb_build_object('success', true, 'active', p_active); END IF;
  UPDATE public.service_type_configs SET is_active = p_active, updated_at = now() WHERE slug = 'moto_deportiva';
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
  VALUES (auth.uid(), 'moto_deportiva_switch', 'service_type', 'moto_deportiva',
          jsonb_build_object('is_active', v_old), jsonb_build_object('is_active', p_active));
  -- Activated while a pilot is already online: subscribers hear it now, not at his next connection.
  IF p_active AND EXISTS (
    SELECT 1 FROM public.moto_deportiva_pilots mp
    JOIN public.driver_profiles dp ON dp.id = mp.driver_profile_id
    WHERE dp.is_online AND dp.status = 'approved') THEN
    BEGIN
      v_sent := public._moto_deportiva_send_notice('admin_on');
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_rpc_attempt('moto_deportiva_waitlist_push', auth.uid(), NULL::uuid, 'push_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;
  RETURN jsonb_build_object('success', true, 'active', p_active, 'notified', v_sent);
END
$function$
;

CREATE OR REPLACE FUNCTION public.admin_moto_deportiva_metrics(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_days int := LEAST(GREATEST(COALESCE(p_days, 30), 1), 90);
  v_from timestamptz;
BEGIN
  IF NOT public.is_super_admin() THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  v_from := now() - make_interval(days => v_days);
  RETURN jsonb_build_object(
    'days', v_days,
    'subscribers_now', (SELECT count(*) FROM public.moto_deportiva_waitlist),
    'subscribers_new', (SELECT count(*) FROM public.moto_deportiva_waitlist WHERE created_at >= v_from),
    'notices_sent', (SELECT count(*) FROM public.moto_deportiva_notices WHERE sent_at >= v_from),
    'people_notified', (SELECT COALESCE(sum(recipients), 0) FROM public.moto_deportiva_notices WHERE sent_at >= v_from),
    'requests', (SELECT count(*) FROM public.rides WHERE service_type = 'moto_deportiva' AND created_at >= v_from),
    'completed', (SELECT count(*) FROM public.rides WHERE service_type = 'moto_deportiva' AND status = 'completed' AND created_at >= v_from),
    'canceled', (SELECT count(*) FROM public.rides WHERE service_type = 'moto_deportiva' AND status = 'canceled' AND created_at >= v_from),
    'switched_to_moto', (SELECT count(*) FROM public.rides WHERE service_type = 'moto_deportiva' AND status = 'canceled'
                          AND cancellation_reason = 'moto_deportiva_fallback' AND created_at >= v_from),
    'revenue_cup', (SELECT COALESCE(sum(final_fare_cup), 0) FROM public.rides
                     WHERE service_type = 'moto_deportiva' AND status = 'completed' AND created_at >= v_from),
    'first_ride_people', (
      SELECT count(*) FROM (
        SELECT DISTINCT ON (r.customer_id) r.customer_id, r.service_type, r.completed_at
          FROM public.rides r
         WHERE r.status = 'completed'
         ORDER BY r.customer_id, r.completed_at) f
       WHERE f.service_type = 'moto_deportiva' AND f.completed_at >= v_from),
    'pilot_hours_online', (
      SELECT round(count(DISTINCT (h.driver_profile_id, date_trunc('hour', h.beat_at)
                     + floor(extract(minute FROM h.beat_at) / 5) * interval '5 minutes')) * 5 / 60.0, 1)
        FROM public.driver_heartbeat_log h
        JOIN public.moto_deportiva_pilots mp ON mp.driver_profile_id = h.driver_profile_id
       WHERE h.is_online AND h.beat_at >= v_from));
END
$function$
;

CREATE OR REPLACE FUNCTION public.admin_moto_deportiva_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT public.is_super_admin() THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  RETURN jsonb_build_object(
    'active', public._moto_deportiva_is_on(),
    'visible', public._moto_deportiva_card_visible(),  -- 00680
    'status', public._moto_deportiva_raw_status(),
    'waitlist_count', (SELECT count(*) FROM public.moto_deportiva_waitlist),
    'last_notice_at', (SELECT max(sent_at) FROM public.moto_deportiva_notices),
    'pilots', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'driver_profile_id', dp.id, 'full_name', u.full_name,
               'is_online', dp.is_online, 'status', dp.status) ORDER BY u.full_name)
        FROM public.moto_deportiva_pilots mp
        JOIN public.driver_profiles dp ON dp.id = mp.driver_profile_id
        JOIN public.users u ON u.id = dp.user_id), '[]'::jsonb));
END
$function$
;

CREATE OR REPLACE FUNCTION public.admin_add_moto_deportiva_pilot(p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_user uuid; v_dp uuid;
BEGIN
  IF NOT public.is_super_admin() THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  v_user := public._user_id_by_verified_phone(p_phone);
  IF v_user IS NULL THEN RETURN jsonb_build_object('error', 'phone_not_found'); END IF;
  SELECT dp.id INTO v_dp FROM public.driver_profiles dp
   WHERE dp.user_id = v_user AND dp.status = 'approved'
     AND EXISTS (SELECT 1 FROM public.vehicles v WHERE v.driver_id = dp.id AND v.is_active AND v.type = 'moto');
  IF v_dp IS NULL THEN RETURN jsonb_build_object('error', 'not_an_approved_moto_driver'); END IF;
  INSERT INTO public.moto_deportiva_pilots (driver_profile_id, added_by) VALUES (v_dp, auth.uid())
  ON CONFLICT (driver_profile_id) DO NOTHING;
  IF FOUND THEN
    INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values)
    VALUES (auth.uid(), 'moto_deportiva_add_pilot', 'driver_profile', v_dp::text, jsonb_build_object('pilot', true));
  END IF;
  RETURN jsonb_build_object('success', true, 'driver_profile_id', v_dp);
END
$function$
;

CREATE OR REPLACE FUNCTION public.admin_remove_moto_deportiva_pilot(p_driver_profile_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT public.is_super_admin() THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  DELETE FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_a_pilot'); END IF;
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values)
  VALUES (auth.uid(), 'moto_deportiva_remove_pilot', 'driver_profile', p_driver_profile_id::text,
          jsonb_build_object('pilot', false));
  RETURN jsonb_build_object('success', true);
END
$function$
;

CREATE OR REPLACE FUNCTION public._vehicle_review_card(p_vehicle_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00745.
  SELECT jsonb_build_object(
           'id', v.id, 'driver_id', v.driver_id, 'type', v.type, 'make', v.make, 'model', v.model,
           'year', v.year, 'color', v.color, 'plate_number', v.plate_number, 'has_plate', v.has_plate,
           'capacity', v.capacity, 'photo_url', v.photo_url, 'accepts_cargo', v.accepts_cargo,
           'is_active', v.is_active, 'review_status', v.review_status,
           'review_reason', CASE WHEN v.review_status = 'rejected'
                                 THEN (SELECT n.review_reason FROM vehicle_review_notes n WHERE n.vehicle_id = v.id) END,
           'reviewed_at', v.reviewed_at, 'removed_at', v.removed_at, 'created_at', v.created_at,
           'plate_confirmed', v.plate_key IS NOT NULL,
           'plate_to_confirm', v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                               AND v.removed_at IS NULL
                               AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)),
           'driver', jsonb_build_object('id', dp.id, 'user_id', dp.user_id, 'full_name', u.full_name,
                                        'phone', u.phone, 'status', dp.status),
           'documents', coalesce((
             SELECT jsonb_agg(jsonb_build_object('id', d.id, 'document_type', d.document_type,
                                                 'storage_path', d.storage_path, 'mime_type', d.mime_type,
                                                 'uploaded_at', d.uploaded_at, 'is_verified', d.is_verified,
                                                 'rejection_reason', d.rejection_reason)
                              ORDER BY d.uploaded_at DESC, d.id DESC)
               FROM driver_documents d WHERE d.vehicle_id = v.id), '[]'::jsonb),
           'license', (
             SELECT jsonb_build_object('id', d.id, 'storage_path', d.storage_path, 'mime_type', d.mime_type,
                                       'uploaded_at', d.uploaded_at, 'is_verified', d.is_verified)
               FROM driver_documents d
              WHERE d.driver_id = v.driver_id AND d.document_type::text = 'drivers_license'
              ORDER BY d.uploaded_at DESC, d.id DESC LIMIT 1),
           'same_plate', coalesce((
             SELECT jsonb_agg(jsonb_build_object('driver_id', o.driver_id, 'vehicle_id', o.id,
                                                 'full_name', ou.full_name, 'review_status', o.review_status,
                                                 'is_active', o.is_active, 'plate_confirmed', o.plate_key IS NOT NULL)
                              ORDER BY o.created_at, o.id)
               FROM vehicles o
               JOIN driver_profiles od ON od.id = o.driver_id
               JOIN users ou ON ou.id = od.user_id
              WHERE v.has_plate AND o.has_plate AND o.removed_at IS NULL AND o.driver_id <> v.driver_id
                AND public._plate_key(o.plate_number) = public._plate_key(v.plate_number)), '[]'::jsonb))
    FROM vehicles v
    JOIN driver_profiles dp ON dp.id = v.driver_id
    JOIN users u ON u.id = dp.user_id
   WHERE v.id = p_vehicle_id
$function$
;

CREATE OR REPLACE FUNCTION public.ops_vehicles(p_driver_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00745: without a driver, the review queue: vehicles in review, and approved ones whose plate is
  -- not confirmed, of approved or suspended drivers, oldest first. With a driver: all his vehicles,
  -- removed ones included, the chosen one first. Each with its documents and the other accounts
  -- that have the same plate.
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('vehicles', coalesce((
    SELECT jsonb_agg(q.card ORDER BY q.k1, q.k2, q.k3)
      FROM (
        SELECT public._vehicle_review_card(v.id)
               || jsonb_build_object('review_token', public._vehicle_review_token(v.id)) AS card,
               CASE WHEN p_driver_id IS NULL THEN 0 WHEN v.is_active THEN 0 WHEN v.removed_at IS NULL THEN 1 ELSE 2 END AS k1,
               CASE WHEN p_driver_id IS NULL THEN v.created_at END AS k2,
               CASE WHEN p_driver_id IS NOT NULL THEN -extract(epoch FROM v.created_at) END AS k3
          FROM vehicles v
          JOIN driver_profiles dp ON dp.id = v.driver_id
         WHERE (p_driver_id IS NOT NULL AND v.driver_id = p_driver_id)
            OR (p_driver_id IS NULL AND v.removed_at IS NULL AND dp.status::text IN ('approved', 'suspended')
                AND (v.review_status = 'pending'
                     OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                         AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)))))
      ) q), '[]'::jsonb));
END
$function$
;

CREATE OR REPLACE FUNCTION public.ops_vehicles_to_review()
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00745: keep this filter the one of ops_vehicles(NULL); the rehearsal compares them.
  IF NOT public.is_ops_staff() THEN
    RETURN NULL;
  END IF;
  RETURN (SELECT count(*)
            FROM vehicles v
            JOIN driver_profiles dp ON dp.id = v.driver_id
           WHERE v.removed_at IS NULL AND dp.status::text IN ('approved', 'suspended')
             AND (v.review_status = 'pending'
                  OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                      AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)))));
END
$function$
;

CREATE OR REPLACE FUNCTION public.notify_ride_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_recipient_id UUID;
  v_title TEXT;
  v_body TEXT;
  v_payload JSONB;
  v_service_key TEXT;
  v_headers JSONB;
  v_data JSONB;
  v_is_delivery BOOLEAN;
BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  -- 00699: the "completed" pushes go out when the transaction commits, from the deferred
  -- trigger trg_push_ride_completed (the one that passes an argument), with the ride as it ends
  -- the transaction: complete_ride_and_pay turns a TriciCoin ride the wallet does not cover into
  -- mixed after it completes it (00637), and the push names the payment method.
  IF NEW.status = 'completed' THEN
    IF TG_NARGS = 0 THEN
      RETURN NEW;
    END IF;
    SELECT * INTO NEW FROM public.rides WHERE id = NEW.id;
    IF NOT FOUND OR NEW.status IS DISTINCT FROM 'completed' THEN
      RETURN NEW;
    END IF;
  END IF;
  -- 00702: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
  v_is_delivery := COALESCE(NEW.ride_mode, '') = 'cargo';
  v_data := jsonb_build_object(
    'type', 'ride',
    'ride_id', NEW.id::text,
    'status', NEW.status::text
  );

  CASE NEW.status
    WHEN 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor asignado';
      v_body := 'Un conductor aceptó tu viaje';

    WHEN 'driver_en_route' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor en camino';
      v_body := 'Tu conductor va en camino';

    WHEN 'arrived_at_pickup' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor llegó';
      v_body := 'Tu conductor está en el punto de recogida';

    WHEN 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete va en camino' ELSE 'Viaje iniciado' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor recogió tu paquete y va al destino' ELSE 'Tu viaje ha comenzado' END;

    WHEN 'arrived_at_destination' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete llegó al destino' ELSE 'Llegaste a tu destino' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor está entregando tu paquete' ELSE 'Tu conductor ha llegado al punto de destino' END;

    WHEN 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Paquete entregado' ELSE 'Viaje completado' END;
      IF NEW.final_fare_cup IS NOT NULL AND NEW.final_fare_cup > 0 THEN
        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TriciCoin"):
        -- comma thousands, no dollar sign.
        -- 00815: on a ride paid with the wallet the unit is called TriciCoin, never TRC (TG-469).
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TriciCoin' ELSE ' CUP' END
          || CASE WHEN v_is_delivery THEN '. ¡Gracias por enviar con TriciGo!' ELSE '. ¡Gracias por viajar con TriciGo!' END;
        v_data := v_data || jsonb_build_object(
          'final_fare_cup', NEW.final_fare_cup,
          'payment_method', COALESCE(NEW.payment_method, 'cash')
        );
      ELSE
        v_body := CASE WHEN v_is_delivery THEN 'Tu paquete fue entregado. ¡Gracias!' ELSE 'Tu viaje ha terminado. ¡Gracias!' END;
      END IF;

    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id);
          v_title := 'Viaje cancelado';
          v_body := 'El pasajero canceló el viaje';
        ELSE
          RETURN NEW;
        END IF;
      ELSE
        -- 00739: notify_scheduled_ride_riders tells this one, with the reason.
        IF NEW.is_scheduled AND NEW.driver_id IS NULL AND NEW.cancellation_reason = 'searching_abandoned' THEN
          RETURN NEW;
        END IF;
        v_recipient_id := NEW.customer_id;
        v_title := 'Viaje cancelado';
        v_body := 'Tu viaje fue cancelado';
      END IF;

    ELSE
      RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  v_payload := jsonb_build_object(
    'user_id',  v_recipient_id::text,
    'title',    v_title,
    'body',     v_body,
    'category', 'ride',
    'data',     v_data
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := v_payload
  );

  IF NEW.status = 'completed' AND NEW.driver_id IS NOT NULL THEN
    PERFORM net.http_post(
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := v_headers,
      body    := jsonb_build_object(
        'user_id',  get_driver_user_id(NEW.driver_id)::text,
        'title',    'Viaje completado',
        'body',     'Viaje completado. ¡Revisa tus ganancias!',
        'category', 'ride',
        'data', jsonb_build_object(
          'type',    'ride',
          'ride_id', NEW.id::text,
          'status', 'completed'
        )
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_ride_status_change] exception for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public._vehicle_review_token(p_vehicle_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $fn$
  -- 00745.
  SELECT md5(jsonb_build_object(
           'card', public._vehicle_review_card(v.id),
           'vehicle', to_jsonb(v) - 'updated_at',
           'documents', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id)
                                    FROM driver_documents d WHERE d.vehicle_id = v.id), '[]'::jsonb),
           'license', (SELECT to_jsonb(d) FROM driver_documents d
                        WHERE d.driver_id = v.driver_id AND d.document_type::text = 'drivers_license'
                        ORDER BY d.uploaded_at DESC, d.id DESC LIMIT 1))::text)
    FROM vehicles v WHERE v.id = p_vehicle_id
$fn$;

CREATE TRIGGER trg_push_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.notify_ride_status_change();
CREATE TRIGGER driver_profiles_moto_deportiva_online AFTER UPDATE OF is_online ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_moto_deportiva_pilot_online();
REVOKE ALL ON FUNCTION public._md_driver_allowed(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._moto_deportiva_raw_status() FROM PUBLIC, anon, authenticated;

-- What 00861 and 00781 leave in production (2026-12-26): the offers of a driver whose vehicle changes, and the ride
-- given to a driver. And the fare a ride is refused under (00813), with stand-ins for its zones and for the bay.
CREATE FUNCTION public._zone_fare_minimum(text, text, geography, geography) RETURNS TABLE (min_fare_cup int) LANGUAGE sql STABLE AS $$ SELECT NULL::int WHERE false $$;
CREATE FUNCTION public._zone_fare_floor_enforced() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._vehicle_bay_detour_km(text, geography, geography) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT NULL::numeric $$;

CREATE OR REPLACE FUNCTION public._ride_refused_by_mode(p_ride public.rides, p_driver_id uuid)
 RETURNS boolean LANGUAGE sql STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT (NOT (COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria')
          AND EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = p_driver_id AND dp.cargo_only))
      OR (p_ride.service_type IS DISTINCT FROM 'bicicleta_envio'
          AND EXISTS (SELECT 1 FROM public.vehicles v
                       WHERE v.driver_id = p_driver_id AND v.is_active AND v.type = 'bicicleta'))
$function$;

CREATE OR REPLACE FUNCTION public._ride_people(p_ride public.rides)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT GREATEST(1, p_ride.passenger_count,
                  CASE WHEN p_ride.shared_ride THEN p_ride.shared_ride_seats_occupied END)
$function$;

CREATE OR REPLACE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_driver_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria' THEN
      EXISTS (
        SELECT 1 FROM public.vehicles v
         LEFT JOIN public.delivery_details dd ON dd.ride_id = p_ride.id
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.accepts_cargo IS TRUE
           AND (dd.package_category IS NULL OR (
                 v.accepted_cargo_categories IS NOT NULL
                 AND array_length(v.accepted_cargo_categories, 1) > 0
                 AND dd.package_category = ANY(v.accepted_cargo_categories::text[])))
           AND (dd.estimated_weight_kg IS NULL
                OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= dd.estimated_weight_kg))
           AND (dd.package_length_cm IS NULL
                OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= dd.package_length_cm))
           AND (dd.package_width_cm IS NULL
                OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= dd.package_width_cm))
           AND (dd.package_height_cm IS NULL
                OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm)))
    ELSE  -- 00861: seats for everyone. One person fits in any vehicle.
      public._ride_people(p_ride) = 1 OR EXISTS (
        SELECT 1 FROM public.vehicles v
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.capacity >= public._ride_people(p_ride))
    END
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_offers_clear_withdrawn()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  NEW.withdrawn_at := NULL;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_offers_withdraw_check()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride    public.rides%ROWTYPE;
  v_trusted text;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.withdrawn_at IS NULL) <> (NEW.withdrawn_at IS NULL) THEN
    v_trusted := current_setting('app.trusted_driver_update', true);
    PERFORM set_config('app.trusted_driver_update', '1', true);
    UPDATE public.driver_profiles
       SET total_rides_offered = GREATEST(0, COALESCE(total_rides_offered, 0) + CASE WHEN NEW.withdrawn_at IS NULL THEN 1 ELSE -1 END)
     WHERE id = NEW.driver_profile_id;
    PERFORM set_config('app.trusted_driver_update', COALESCE(v_trusted, ''), true);
  END IF;
  IF NEW.status = 'pending' THEN
    SELECT * INTO v_ride FROM public.rides WHERE id = NEW.ride_id;
    IF public._ride_refused_by_mode(v_ride, NEW.driver_profile_id)
       OR NOT public._chosen_vehicle_carries(v_ride, NEW.driver_profile_id) THEN  -- 00861
      UPDATE public.ride_offers
         SET status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())
       WHERE id = NEW.id AND status = 'pending';
    END IF;
  END IF;
  RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_driver_mode_check()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- Waits for a change of mode, or of his vehicle, in progress; the next statement reads its result.
  PERFORM 1 FROM public.driver_profiles WHERE id = NEW.driver_id FOR NO KEY UPDATE;
  IF public._ride_refused_by_mode(NEW, NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este conductor solo hace envíos y no puede tomar este viaje.',
      DETAIL = 'driver_cargo_only';
  END IF;
  -- 00861: he may have changed his vehicle since the offer was made.
  IF NOT public._chosen_vehicle_carries(NEW, NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'En el vehículo elegido no caben las personas o el paquete de este viaje.',
      DETAIL = 'vehicle_cannot_carry';
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION public.tg_vehicles_withdraw_offers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_offers uuid[];
BEGIN
  -- 00861. The guard of vehicles (00745) has it already for almost every writer.
  PERFORM 1 FROM public.driver_profiles WHERE id = NEW.driver_id FOR NO KEY UPDATE;
  SELECT array_agg(x.id) INTO v_offers FROM (
    SELECT o.id FROM public.ride_offers o
      JOIN public.rides r ON r.id = o.ride_id
     WHERE o.driver_profile_id = NEW.driver_id AND o.status = 'pending' AND o.expires_at > clock_timestamp()
       AND NOT public._chosen_vehicle_carries(r, NEW.driver_id)
       FOR UPDATE OF o SKIP LOCKED) x;
  -- As "Solo mensajería" takes one back (00781): it does not count in his acceptance.
  UPDATE public.ride_offers
     SET status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())
   WHERE id = ANY (v_offers) AND status = 'pending';
  RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_estimated_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_min integer;
  v_client boolean := auth.uid() IS NOT NULL AND NOT is_admin();
  v_base numeric;
  v_per_km numeric;
  v_per_min numeric;
  v_min_fare numeric;
  v_route_km numeric;
  v_ceiling numeric;
  v_zone_min integer;
  v_zone_mult numeric := 1;
  v_around_km numeric;
BEGIN
  -- 00631: the only surge left is the weather one, which get_weather_surge()
  -- keeps in [1, 3]. A client may not declare more (the snapshot keeps it and
  -- the waypoint surcharge multiplies by it).
  IF v_client THEN
    NEW.surge_multiplier := LEAST(GREATEST(COALESCE(NEW.surge_multiplier, 1), 1), 3);
  END IF;

  IF NEW.estimated_fare_cup IS NULL OR NEW.estimated_fare_cup <= 0 THEN
    -- 00655: without a price there is no floor, no ceiling and no estimate
    -- snapshot, and complete_ride_and_pay charges the uncapped GPS trail.
    IF v_client THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos calcular el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_required';
    END IF;
    RETURN NEW;
  END IF;

  -- 00725: the zone minimum (the airport): a passenger ride that enters or
  -- leaves an active zone with a minimum for its service. The ceiling always
  -- counts it; the floor only with zone_fare_floor_enforced on, because the
  -- installed apps that predate the zone quote less. A failed lookup never
  -- blocks a ride.
  BEGIN
    SELECT zm.min_fare_cup INTO v_zone_min
    FROM public._zone_fare_minimum(NEW.service_type, NEW.ride_mode,
                                   NEW.pickup_location, NEW.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
    RAISE WARNING 'tg_rides_validate_estimated_fare: zone lookup failed: % %', SQLSTATE, SQLERRM;
  END;

  SELECT min_fare_cup INTO v_min
  FROM service_type_configs
  WHERE slug = NEW.service_type AND is_active = true
  LIMIT 1;

  IF v_min IS NULL THEN
    SELECT MIN(min_fare_cup) INTO v_min
    FROM pricing_rules
    WHERE service_type = NEW.service_type AND is_active = true;
  END IF;

  IF v_min IS NOT NULL AND v_min > 0 AND NEW.estimated_fare_cup < v_min THEN
    RAISE EXCEPTION 'estimated_fare_cup % is below the minimum fare % for service % (server-side fare floor / tamper guard)',
      NEW.estimated_fare_cup, v_min, NEW.service_type;
  END IF;

  IF v_client AND v_zone_min IS NOT NULL AND NEW.estimated_fare_cup < v_zone_min
     AND public._zone_fare_floor_enforced() THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'El precio de este viaje cambió. Vuelve a calcularlo; si sigue igual, actualiza la app.',
      DETAIL = 'zone_fare_minimum',
      HINT = format('estimated_fare_cup %s is below the zone minimum %s for %s',
                    NEW.estimated_fare_cup, v_zone_min, NEW.service_type);
  END IF;

  -- 00631: the ceiling. The snapshot taken after this insert is what
  -- complete_ride_and_pay charges, and a promo above the commission pays the
  -- driver a share of it, so the fare a client declares must be one the
  -- tariff could produce: the most expensive band of the service, a route of
  -- 4 x the straight distance + 5 km driven at 10 km/h (6 min per km), the
  -- surge, and 50 % on top. 00725: and the zone minimum, below.
  IF v_client THEN
    SELECT max(t.base_fare_cup), max(t.per_km_rate_cup), max(t.per_minute_rate_cup), max(t.min_fare_cup)
      INTO v_base, v_per_km, v_per_min, v_min_fare
    FROM (
      SELECT s.base_fare_cup, s.per_km_rate_cup, s.per_minute_rate_cup, s.min_fare_cup
      FROM service_type_configs s WHERE s.slug = NEW.service_type
      UNION ALL
      SELECT p.base_fare_cup, p.per_km_rate_cup, p.per_minute_rate_cup, p.min_fare_cup
      FROM pricing_rules p WHERE p.service_type = NEW.service_type AND p.is_active
    ) t;

    v_route_km := ST_Distance(NEW.pickup_location, NEW.dropoff_location) / 1000.0 * 4 + 5;
    -- 00813: from La Punta to El Morro there are 600 m in a straight line and 20 km
    -- for a vehicle that may not use the bay tunnel. For it, the route counts as at
    -- least twice the shortest way round. A failed lookup leaves the ceiling as it was.
    BEGIN
      v_around_km := public._vehicle_bay_detour_km(NEW.service_type, NEW.pickup_location, NEW.dropoff_location);
    EXCEPTION WHEN OTHERS THEN
      v_around_km := NULL;
      RAISE WARNING 'tg_rides_validate_estimated_fare: bay lookup failed: % %', SQLSTATE, SQLERRM;
    END;
    v_route_km := GREATEST(v_route_km, 2 * v_around_km);
    v_ceiling := ceil(
      GREATEST(COALESCE(v_min_fare, 0),
               COALESCE(v_base, 0) + COALESCE(v_per_km, 0) * v_route_km
                 + COALESCE(v_per_min, 0) * v_route_km * 6)
      * NEW.surge_multiplier * 1.5);

    -- 00725: the zone minimum times the surge and the highest active pricing
    -- experiment of the service. No 50 % on top: that margin is for the route,
    -- and the minimum does not depend on it (a promo above the commission pays
    -- the driver a share of whatever fits under the ceiling).
    IF v_zone_min IS NOT NULL THEN
      BEGIN
        SELECT GREATEST(1, COALESCE(max(GREATEST(e.variant_a_multiplier, e.variant_b_multiplier)), 1))
          INTO v_zone_mult
        FROM public.pricing_experiments e
        WHERE e.status = 'active' AND e.service_type = NEW.service_type;
      EXCEPTION WHEN OTHERS THEN
        v_zone_mult := 1.5;
      END;
      v_ceiling := GREATEST(v_ceiling, ceil(v_zone_min * NEW.surge_multiplier * v_zone_mult));
    END IF;

    IF v_ceiling > 0 AND NEW.estimated_fare_cup > v_ceiling THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos confirmar el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_above_ceiling',
        HINT = format('estimated_fare_cup %s is above the ceiling %s for %s', NEW.estimated_fare_cup, v_ceiling, NEW.service_type);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER vehicles_withdraw_offers
  AFTER UPDATE ON public.vehicles
  FOR EACH ROW WHEN (NEW.is_active AND
    (OLD.is_active, OLD.capacity, OLD.accepts_cargo, OLD.accepted_cargo_categories, OLD.max_cargo_weight_kg,
     OLD.max_cargo_length_cm, OLD.max_cargo_width_cm, OLD.max_cargo_height_cm) IS DISTINCT FROM
    (NEW.is_active, NEW.capacity, NEW.accepts_cargo, NEW.accepted_cargo_categories, NEW.max_cargo_weight_kg,
     NEW.max_cargo_length_cm, NEW.max_cargo_width_cm, NEW.max_cargo_height_cm))
  EXECUTE FUNCTION public.tg_vehicles_withdraw_offers();
-- What gives a ride its vehicle (00713) and what a client may write on a ride (00634): the live bodies of 2026-12-27.
CREATE OR REPLACE FUNCTION public._vehicle_types_for_service(p_service_type text)
 RETURNS vehicle_type[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_service_type LIKE 'triciclo%' THEN ARRAY['triciclo'::public.vehicle_type]
    WHEN p_service_type LIKE 'moto%'     THEN ARRAY['moto'::public.vehicle_type]
    -- Confort only to Confort, as find_best_drivers does since 00650.
    WHEN p_service_type = 'auto_confort' THEN ARRAY['confort'::public.vehicle_type]
    WHEN p_service_type LIKE 'auto%'     THEN ARRAY['auto'::public.vehicle_type, 'confort'::public.vehicle_type]
    WHEN p_service_type = 'bicicleta_envio' THEN ARRAY['bicicleta'::public.vehicle_type]  -- 00781
    WHEN p_service_type = 'mensajeria'   THEN NULL
    ELSE ARRAY['triciclo'::public.vehicle_type]
  END
$function$;
CREATE OR REPLACE FUNCTION public._driver_vehicle_for_service(p_driver_id uuid, p_service_type text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00713: the vehicle a driver uses for a service. Exact type first (the order of
  -- _vehicle_types_for_service), then any other active vehicle, newest first, so a ride always
  -- shows the vehicle the driver has. Delivery 2 of the multi-vehicle design replaces "active"
  -- with "in service".
  SELECT v.id
  FROM public.vehicles v
  WHERE v.driver_id = p_driver_id AND v.is_active
  ORDER BY coalesce(array_position(public._vehicle_types_for_service(p_service_type), v.type), 2147483647),
           v.created_at DESC, v.id
  LIMIT 1
$fn$;
CREATE OR REPLACE FUNCTION public._vehicle_serves_ride(p_vehicle_id uuid, p_driver_id uuid, p_service_type text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00713: an active vehicle of this driver whose type serves the service
  -- (_vehicle_types_for_service; NULL, as for mensajeria, means any type).
  SELECT EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.id = p_vehicle_id AND v.driver_id = p_driver_id AND v.is_active
      AND (public._vehicle_types_for_service(p_service_type) IS NULL
           OR v.type = ANY (public._vehicle_types_for_service(p_service_type))))
$fn$;
CREATE OR REPLACE FUNCTION public.tg_rides_set_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_offer_vehicle uuid;
BEGIN
  -- 00713: a ride records the vehicle of its driver. Fires on INSERT and when driver_id or
  -- vehicle_id is written, so accept_ride_v2, support assignments, the 00686 reclaim and the
  -- releases are all covered. Named rides_set_vehicle so it sorts after rides_client_write_guard,
  -- which must stay the first BEFORE UPDATE trigger (00634) and does not let clients write
  -- vehicle_id.
  IF NEW.driver_id IS NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  -- A ride created with a user's JWT (an app, or an RPC on its behalf) starts without a vehicle,
  -- whatever the INSERT says: v_select lets a passenger read the vehicle of their own rides, so
  -- this column must never come from a client. rides_normalize_scheduling also clears driver_id
  -- for those callers; this does not depend on the two triggers' order.
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN
    -- Same driver: this branch never picks a vehicle. What the ride recorded stays, also once
    -- that vehicle is no longer active (history), and none once it is deleted (ON DELETE SET NULL
    -- lands here). A vehicle of this driver written explicitly (the backfill, an admin) is kept.
    -- Picking one here let a passenger's no-op UPDATE (SET vehicle_id = NULL, or
    -- SET driver_id = driver_id, which the 00634 guard lets through because nothing changes)
    -- tie an old ride to a vehicle it never used, whose plate v_select would then show them.
    IF EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id) THEN
      RETURN NEW;
    END IF;
    NEW.vehicle_id := CASE WHEN EXISTS (SELECT 1 FROM public.vehicles v
                                        WHERE v.id = OLD.vehicle_id AND v.driver_id = NEW.driver_id)
                           THEN OLD.vehicle_id END;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' AND public._vehicle_serves_ride(NEW.vehicle_id, NEW.driver_id, NEW.service_type) THEN
    -- A new driver with a vehicle of his that serves the ride, written explicitly (an admin).
    RETURN NEW;
  END IF;
  -- A new driver (or an INSERT without a JWT): the vehicle of his offer while it still serves the
  -- ride, else the helper. A stale offer never puts a replaced vehicle on the ride.
  SELECT o.vehicle_id INTO v_offer_vehicle
  FROM public.ride_offers o
  WHERE o.ride_id = NEW.id AND o.driver_profile_id = NEW.driver_id
    AND public._vehicle_serves_ride(o.vehicle_id, NEW.driver_id, NEW.service_type);
  NEW.vehicle_id := coalesce(v_offer_vehicle,
                             public._driver_vehicle_for_service(NEW.driver_id, NEW.service_type));
  RETURN NEW;
END
$fn$;
CREATE OR REPLACE FUNCTION public.tg_rides_client_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- The only columns the apps write on a ride directly: the share link, chained
  -- rides and the fare split. Everything else belongs to the ride RPCs.
  c_client_columns CONSTANT text[] := ARRAY[
    'share_token', 'share_token_expires_at', 'next_ride_id', 'is_chained',
    'is_split', 'status', 'updated_at'];
BEGIN
  -- Inside a SECURITY DEFINER RPC current_user is the function's owner, and the
  -- service role, cron and SQL sessions are other roles: only a raw PostgREST
  -- write from an app arrives here as anon or authenticated.
  IF current_user NOT IN ('anon', 'authenticated') OR is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'completed' AND NEW.status = 'disputed'
              AND EXISTS (SELECT 1 FROM ride_disputes d
                          WHERE d.ride_id = NEW.id
                            AND d.opened_by = auth.uid()
                            AND d.status IN ('open', 'under_review', 'escalated'))) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'El estado del viaje solo cambia desde la app: aceptar, llegar, iniciar, terminar o cancelar.',
      DETAIL  = 'ride_status_via_rpc';
  END IF;

  IF (to_jsonb(NEW) - c_client_columns) IS DISTINCT FROM (to_jsonb(OLD) - c_client_columns) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'Ese dato del viaje no se puede cambiar desde la app.',
      DETAIL  = 'ride_column_via_rpc';
  END IF;

  RETURN NEW;
END;
$function$;
CREATE TRIGGER rides_set_vehicle BEFORE INSERT OR UPDATE OF driver_id, vehicle_id ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_set_vehicle();
CREATE TABLE public.ride_disputes (ride_id uuid, opened_by uuid, status text);
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
DO $live$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('public._vehicle_types_for_service(text)', 'ad83eb63bb375786412e724ce12dc4a8'),
      ('public._driver_vehicle_for_service(uuid,text)', '252a04d0859a7ea6098da33dd88411b0'), ('public._vehicle_serves_ride(uuid,uuid,text)', 'fd1d451a191f074d12a0d0de0bc81f6c'),
      ('public.tg_rides_set_vehicle()', '944ab8e747d2bd483559a3480428d791'), ('public.tg_rides_client_write_guard()', 'dadf42ea83ba7ee425208128543162b0')) AS t(fn, m) LOOP
    IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = r.fn::regprocedure) IS DISTINCT FROM r.m THEN
      RAISE EXCEPTION '% is not the production body', r.fn;
    END IF;
  END LOOP;
END
$live$;
CREATE OR REPLACE TRIGGER rides_driver_mode_check
  BEFORE UPDATE OF driver_id ON public.rides
  FOR EACH ROW WHEN (NEW.driver_id IS NOT NULL AND NEW.driver_id IS DISTINCT FROM OLD.driver_id
                     AND NEW.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'))
  EXECUTE FUNCTION public.tg_rides_driver_mode_check();
CREATE OR REPLACE TRIGGER ride_offers_clear_withdrawn
  BEFORE UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (NEW.status = 'pending' AND OLD.status <> 'pending')
  EXECUTE FUNCTION public.tg_ride_offers_clear_withdrawn();
CREATE OR REPLACE TRIGGER ride_offers_withdraw_check
  AFTER INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_withdraw_check();
CREATE TRIGGER trg_rides_validate_estimated_fare BEFORE INSERT ON public.rides
  FOR EACH ROW WHEN (NEW.estimated_fare_cup IS NOT NULL) EXECUTE FUNCTION public.tg_rides_validate_estimated_fare();

-- A stand-in for the client guard: sends an approved vehicle back to review when its type or plate
-- changes (what 00745 does), so the trigger order of 00856 is exercised.
CREATE FUNCTION public.tg_vehicles_client_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND coalesce(current_setting('app.vehicles_internal', true), '') <> '1'
     AND (NEW.type IS DISTINCT FROM OLD.type OR NEW.plate_number IS DISTINCT FROM OLD.plate_number) THEN
    NEW.review_status := 'pending';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_vehicles_client_guard BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_client_guard();

-- What accept_ride_v2 reads, and its live body (production, 2026-12-27).
ALTER TABLE public.driver_profiles ADD COLUMN custom_per_km_rate_cup numeric;
ALTER TABLE public.rides ADD COLUMN estimated_fare_trc int, ADD COLUMN driver_custom_rate_cup numeric, ADD COLUMN accepted_at timestamptz,
  ADD COLUMN payment_method text DEFAULT 'cash', ADD COLUMN corporate_account_id uuid;
ALTER TABLE public.ride_offers ADD COLUMN responded_at timestamptz, ADD COLUMN not_taken_at timestamptz;
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, is_fleet_owner boolean);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid);
CREATE TABLE public.fleet_members (fleet_id uuid, driver_id uuid, status text);
CREATE FUNCTION public._refuse_unpaid_company_ride(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.driver_can_afford_commission(p_driver uuid, p_fare integer) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"ok": true}'::jsonb $$;
CREATE OR REPLACE FUNCTION public.accept_ride_v2(p_ride_id uuid, p_driver_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid             uuid;
  v_ride                   rides%ROWTYPE;
  v_driver                 driver_profiles%ROWTYPE;
  v_existing_active        rides%ROWTYPE;
  v_offer                  ride_offers%ROWTYPE;
  v_svc_config             record;
  v_custom_rate            numeric;
  v_log_meta               jsonb;
  v_fleet_required         boolean := false;
  v_driver_in_fleet        boolean := false;
  v_afford                 jsonb;   -- 00367: commission affordability result
BEGIN
  v_caller_uid := auth.uid();
  v_log_meta   := jsonb_build_object('driver_profile_id', p_driver_id);

  IF v_caller_uid IS NULL THEN
    PERFORM log_rpc_attempt('accept_ride_v2', NULL, p_ride_id, 'unauthenticated', v_log_meta);
    RETURN jsonb_build_object('error','unauthenticated');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM driver_profiles WHERE id = p_driver_id AND user_id = v_caller_uid
  ) THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'unauthorized', v_log_meta);
    RETURN jsonb_build_object('error','unauthorized');
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'ride_not_found', v_log_meta);
    RETURN jsonb_build_object('error','ride_not_found');
  END IF;

  IF v_ride.driver_id = p_driver_id AND v_ride.status IN
     ('accepted','driver_en_route','arrived_at_pickup','in_progress') THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'idempotent', v_log_meta);
    RETURN jsonb_build_object(
      'success', true,
      'ride_id', p_ride_id,
      'idempotent', true,
      'estimated_fare_cup', v_ride.estimated_fare_cup,
      'estimated_fare_trc', v_ride.estimated_fare_trc,
      'driver_custom_rate_cup', v_ride.driver_custom_rate_cup
    );
  END IF;

  IF v_ride.status <> 'searching' THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'ride_already_taken',
      v_log_meta || jsonb_build_object('current_status', v_ride.status));
    RETURN jsonb_build_object('error','ride_already_taken','status',v_ride.status);
  END IF;
  -- 00855: the company stopped paying it. For every app it is a ride that is gone (TG-492).
  IF public._refuse_unpaid_company_ride(v_ride) THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'company_no_longer_pays', v_log_meta);
    RETURN jsonb_build_object('error','ride_already_taken','status','canceled');
  END IF;

  -- 00753: stale/manual pending offers never override this ride's permanent exclusion.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=p_ride_id AND x.driver_profile_id=p_driver_id) THEN
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;

  SELECT * INTO v_offer FROM ride_offers
  WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_id
    AND status = 'pending' AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'offer_not_found_or_expired', v_log_meta);
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;

  SELECT * INTO v_driver FROM driver_profiles WHERE id = p_driver_id;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_found', v_log_meta);
    RETURN jsonb_build_object('error','driver_not_found');
  END IF;

  IF v_driver.status <> 'approved' THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_approved',
      v_log_meta || jsonb_build_object('driver_status', v_driver.status));
    RETURN jsonb_build_object('error','driver_not_approved','driver_status',v_driver.status);
  END IF;

  IF NOT v_driver.is_online THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_online', v_log_meta);
    RETURN jsonb_build_object('error','driver_not_online');
  END IF;

  IF v_driver.last_heartbeat_at IS NOT NULL
     AND v_driver.last_heartbeat_at < now() - interval '3 minutes' THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_stale_heartbeat', v_log_meta);
    RETURN jsonb_build_object('error','driver_stale_heartbeat');
  END IF;

  -- 00337 — Fleet membership gate.
  IF v_ride.corporate_account_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM corporate_accounts ca
      WHERE ca.id = v_ride.corporate_account_id
        AND ca.is_fleet_owner = true
        AND EXISTS (
          SELECT 1 FROM fleet_members fm
          JOIN driver_fleets df ON df.id = fm.fleet_id
          WHERE df.corporate_account_id = ca.id
            AND fm.status = 'active'
            AND fm.driver_id IS NOT NULL
        )
    ) INTO v_fleet_required;

    IF v_fleet_required THEN
      SELECT EXISTS (
        SELECT 1 FROM fleet_members fm
        JOIN driver_fleets df ON df.id = fm.fleet_id
        WHERE df.corporate_account_id = v_ride.corporate_account_id
          AND fm.driver_id = v_driver.user_id
          AND fm.status = 'active'
      ) INTO v_driver_in_fleet;

      IF NOT v_driver_in_fleet THEN
        PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'not_in_fleet',
          v_log_meta || jsonb_build_object(
            'corporate_account_id', v_ride.corporate_account_id,
            'driver_user_id', v_driver.user_id
          ));
        RETURN jsonb_build_object(
          'error', 'not_in_fleet',
          'corporate_account_id', v_ride.corporate_account_id
        );
      END IF;
    END IF;
  END IF;

  SELECT * INTO v_existing_active FROM rides
  WHERE driver_id = p_driver_id
    AND status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')
    AND id <> p_ride_id
  LIMIT 1;

  IF FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_has_active_ride',
      v_log_meta || jsonb_build_object('active_ride_id', v_existing_active.id));
    RETURN jsonb_build_object('error','driver_has_active_ride','active_ride_id',v_existing_active.id);
  END IF;

  -- Validate the service type is configured (defensive). We do NOT use these
  -- rates to recompute the fare anymore.
  SELECT base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup
    INTO v_svc_config
  FROM service_type_configs
  WHERE slug = v_ride.service_type;  -- 00816: off or not

  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'service_config_missing', v_log_meta);
    RETURN jsonb_build_object('error','service_config_missing');
  END IF;

  v_custom_rate := v_driver.custom_per_km_rate_cup;

  -- 00377: NO recalcular el estimado. estimated_fare_cup/trc son el CONTRATO
  -- (createRide TS + snapshot 00299). Restaura el diseño de 00299.

  -- 00367 — Commission affordability gate. Usa el BRUTO existente.
  -- 00677: the company pays the commission on a company ride, not the driver.
  IF v_ride.payment_method::text = 'corporate' AND v_ride.corporate_account_id IS NOT NULL THEN
    v_afford := NULL;
  ELSE
    v_afford := driver_can_afford_commission(p_driver_id, v_ride.estimated_fare_cup);
  END IF;
  IF NOT COALESCE((v_afford->>'ok')::boolean, true) THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'insufficient_balance',
      v_log_meta || v_afford);
    RETURN jsonb_build_object(
      'error',           'insufficient_balance',
      'balance_trc',     (v_afford->>'balance_trc')::int,
      'required_trc',    (v_afford->>'required_trc')::int,
      'commission_rate', (v_afford->>'commission_rate')::numeric
    );
  END IF;

  BEGIN
    UPDATE rides SET
      driver_id              = p_driver_id,
      status                 = 'accepted',
      accepted_at            = now(),
      driver_custom_rate_cup = v_custom_rate
      -- 00377: NO TOCAR estimated_fare_cup, estimated_fare_trc.
    WHERE id = p_ride_id AND status = 'searching';
  EXCEPTION
    WHEN unique_violation THEN
      SELECT * INTO v_existing_active FROM rides
      WHERE driver_id = p_driver_id
        AND status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination')
        AND id <> p_ride_id
      LIMIT 1;
      PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_has_active_ride_race',
        v_log_meta || jsonb_build_object('active_ride_id', v_existing_active.id));
      RETURN jsonb_build_object(
        'error','driver_has_active_ride',
        'active_ride_id', v_existing_active.id,
        'race', true
      );
  END;

  UPDATE ride_offers SET status = 'accepted',   responded_at = now() WHERE id = v_offer.id;
  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND id <> v_offer.id AND status = 'pending';

  PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'success',
    v_log_meta || jsonb_build_object(
      'estimated_fare_cup', v_ride.estimated_fare_cup,
      'estimated_fare_trc', v_ride.estimated_fare_trc
    ));

  RETURN jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'estimated_fare_cup', v_ride.estimated_fare_cup,
    'estimated_fare_trc', v_ride.estimated_fare_trc,
    'driver_custom_rate_cup', v_custom_rate
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.accept_ride_v2(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_ride_v2(uuid, uuid) TO authenticated, service_role;
-- 00853: an offer whose time ran out is one he missed (his acceptance).
CREATE FUNCTION public.tg_ride_offers_mark_not_taken() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_catalog' AS $function$
BEGIN
  IF NEW.status = 'rejected' AND OLD.status <> 'rejected' THEN
    NEW.not_taken_at := now();
  ELSIF OLD.status = 'pending' AND NEW.status IN ('expired', 'superseded') AND OLD.expires_at <= now() THEN
    NEW.not_taken_at := OLD.expires_at;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER ride_offers_mark_not_taken BEFORE UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (NEW.not_taken_at IS NULL) EXECUTE FUNCTION public.tg_ride_offers_mark_not_taken();

-- Fixtures (fixed ids). Ending in a1 operator, a2 super admin, b* drivers' users, c1 a rider.
INSERT INTO public.users (id, full_name, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'Olga Operadora', 'operator'),
  ('00000000-0000-0000-0000-0000000000a2', 'Sara Super', 'super_admin'),
  ('00000000-0000-0000-0000-0000000000b1', 'Ana Moto', 'driver'),
  ('00000000-0000-0000-0000-0000000000b2', 'Beto Moto', 'driver'),
  ('00000000-0000-0000-0000-0000000000b3', 'Pepe Piloto', 'driver'),
  ('00000000-0000-0000-0000-0000000000c1', 'Rita Pasajera', 'customer'),
  ('00000000-0000-0000-0000-0000000000c2', 'Prueba Pasajera', 'customer');
UPDATE public.users SET is_test = true WHERE id = '00000000-0000-0000-0000-0000000000c2';
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000b3');
INSERT INTO public.vehicles (id, driver_id, type, make, model, plate_number, is_active, review_status) VALUES
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1', 'moto', 'Yamaha', 'R6', 'M100', true, 'approved'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000d2', 'moto', 'Suzuki', 'AX', 'M200', true, 'approved'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000d3', 'moto', 'Honda', 'CBR', 'M300', true, 'approved'),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000d1', 'auto', 'Lada', '2107', 'A400', false, 'approved');
UPDATE public.vehicles SET plate_key = public._plate_key(plate_number), capacity = 1;
-- The pilot has another approved moto, newer, that he does not work with.
INSERT INTO public.vehicles (id, driver_id, type, make, model, plate_number, plate_key, capacity, is_active, review_status, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000d3', 'moto', 'Suzuki', 'GN 125', 'M500', 'M500', 1, false, 'approved', now() + interval '1 hour');
INSERT INTO public.driver_documents (driver_id, vehicle_id, document_type, storage_path)
SELECT driver_id, id, 'vehicle_photo', 'driver-docs/' || id || '/first.jpg' FROM public.vehicles WHERE type = 'moto';
INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('00000000-0000-0000-0000-0000000000d3');
INSERT INTO public.moto_deportiva_waitlist (user_id) VALUES ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2');
INSERT INTO public.platform_config (key, value) VALUES
  ('moto_deportiva_price_offset_cup', '-200'), ('moto_deportiva_card_visible', 'true'),
  ('moto_deportiva_show_when_unavailable', 'true'), ('moto_deportiva_waitlist_cooldown_h', '3');
INSERT INTO public.service_type_configs (slug, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup,
  per_wait_minute_rate_cup, free_wait_minutes, base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd, per_wait_minute_rate_usd) VALUES
  ('moto_standard', 0, 403, 0, 781, 116, 5, 0, 0.4152, 0, 0.8056, 0.1197),
  ('moto_deportiva', 0, 403, 0, 569, 116, 5, 0, 0.4152, 0, 0.5870, 0.1197);
INSERT INTO public.pricing_rules (service_type, time_window_start, time_window_end, is_active,
  base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup, base_fare_usd, per_km_rate_usd, per_minute_rate_usd, min_fare_usd)
SELECT s, w, e, true, 0, 340, 19, CASE s WHEN 'moto_standard' THEN 781 ELSE 569 END,
       0, 0.35, 0.0197, CASE s WHEN 'moto_standard' THEN 0.8056 ELSE 0.5870 END
  FROM unnest(ARRAY['moto_standard', 'moto_deportiva']) s,
       (VALUES ('00:00'::time, '06:00'::time), ('06:00', '12:00'), ('12:00', '18:00'), ('18:00', '00:00')) t(w, e);
RESET ROLE;
