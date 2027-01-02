-- Scaffold of the rehearsal of 00781 ("Solo mensajería", and bicycles in dispatch, TG-4): the columns
-- the migration and the functions it patches read, and those functions as the migrations before it
-- leave them (live-bodies.sql, checked by md5 at the end). PostGIS, as in production.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE SCHEMA IF NOT EXISTS net AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE auth.users (id uuid PRIMARY KEY, last_sign_in_at timestamptz);

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.document_type AS ENUM ('national_id', 'drivers_license', 'vehicle_registration', 'selfie', 'vehicle_photo', 'operating_license');

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE public.users (
  id uuid PRIMARY KEY, full_name text NOT NULL DEFAULT 'Persona', phone text, email text, role text NOT NULL DEFAULT 'customer',
  is_active boolean NOT NULL DEFAULT true, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.cities (id uuid PRIMARY KEY, is_active boolean);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES public.users(id), status public.driver_status NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT true, current_location geography, current_heading numeric, rating_avg numeric NOT NULL DEFAULT 5,
  total_rides_completed integer NOT NULL DEFAULT 0, total_rides_offered integer DEFAULT 0,
  city_id uuid, is_financially_eligible boolean NOT NULL DEFAULT true,
  match_score numeric NOT NULL DEFAULT 50, acceptance_rate numeric DEFAULT 100, is_on_break boolean NOT NULL DEFAULT false,
  last_heartbeat_at timestamptz DEFAULT now(), preferences jsonb NOT NULL DEFAULT '{}', custom_per_km_rate_cup integer,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  type public.vehicle_type NOT NULL, make text NOT NULL DEFAULT '', model text NOT NULL DEFAULT '', year integer NOT NULL DEFAULT 0,
  color text NOT NULL DEFAULT '', plate_number text NOT NULL DEFAULT '', capacity integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true, accepts_cargo boolean NOT NULL DEFAULT false,
  accepted_cargo_categories text[], max_cargo_weight_kg numeric, max_cargo_length_cm integer,
  max_cargo_width_cm integer, max_cargo_height_cm integer, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.driver_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL, document_type public.document_type NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(), is_verified boolean NOT NULL DEFAULT false, verified_at timestamptz, rejection_reason text);
CREATE TABLE public.driver_outreach_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_profile_id uuid, admin_id uuid, channel text, note text, created_at timestamptz DEFAULT now());
CREATE TABLE public.user_devices (user_id uuid);
CREATE TABLE public.user_blocks (blocker_id uuid, blocked_id uuid);
CREATE TABLE public.moto_deportiva_pilots (driver_profile_id uuid PRIMARY KEY);
CREATE TABLE public.nearby_vehicle_salt (id integer PRIMARY KEY, salt text);
INSERT INTO public.nearby_vehicle_salt VALUES (1, 'salt');
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.service_type_configs (slug) VALUES ('moto_standard'), ('moto_deportiva'), ('triciclo_basico'), ('bicicleta_envio'), ('mensajeria');
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, is_fleet_owner boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid NOT NULL);
CREATE TABLE public.fleet_members (id uuid PRIMARY KEY, fleet_id uuid NOT NULL, driver_id uuid, status text NOT NULL);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES public.users(id), driver_id uuid,
  service_type text NOT NULL DEFAULT 'moto_standard', ride_mode text NOT NULL DEFAULT 'passenger',
  status public.ride_status NOT NULL DEFAULT 'searching', payment_method text NOT NULL DEFAULT 'cash',
  pickup_location geography, pickup_address text, estimated_fare_cup integer DEFAULT 1000, corporate_account_id uuid,
  is_scheduled boolean, scheduled_at timestamptz, accepted_at timestamptz, driver_custom_rate_cup integer,
  proximity_pickup_notified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now() - interval '5 minutes',
  estimated_distance_m integer);
CREATE TABLE public.delivery_details (
  ride_id uuid PRIMARY KEY REFERENCES public.rides(id), package_category text, estimated_weight_kg numeric,
  package_length_cm integer, package_width_cm integer, package_height_cm integer);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id), status text NOT NULL DEFAULT 'pending',
  composite_score numeric, distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '60 seconds', responded_at timestamptz, UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);
CREATE TABLE public.dead_driver_releases (
  ride_id uuid PRIMARY KEY, driver_profile_id uuid NOT NULL, released_at timestamptz NOT NULL DEFAULT now(), reclaimed_at timestamptz,
  accepted_at timestamptz, driver_custom_rate_cup integer, proximity_pickup_notified_at timestamptz);
CREATE TABLE public.driver_reactivation_pushes (
  driver_profile_id uuid PRIMARY KEY, last_pushed_at timestamptz NOT NULL DEFAULT now(), push_day date,
  pushes_today integer NOT NULL DEFAULT 0, ignored_streak integer NOT NULL DEFAULT 0);
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid, action text NOT NULL, target_type text,
  target_id text, old_values jsonb, new_values jsonb, reason text);
CREATE TABLE public.test_http_calls (id bigserial PRIMARY KEY, label text, body jsonb);

-- Helpers the patched functions call. Only their answers matter here.
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_default) $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'test-service-key'::text $$;
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
 RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.test_http_calls (label, body) VALUES ('net', body) RETURNING id $$;
CREATE FUNCTION public.cron_http_post(label text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 30000)
 RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.test_http_calls (label, body) VALUES (label, body) RETURNING id $$;
CREATE FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION public._role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT role FROM public.users WHERE id = auth.uid() $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT COALESCE(public._role() = 'admin', false) $$;
CREATE FUNCTION public.is_marketing() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT COALESCE(public._role() = 'marketing', false) $$;
CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT COALESCE(public._role() = 'operator', false) $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT COALESCE(public._role() IN ('admin', 'operator'), false) $$;
CREATE FUNCTION public._driver_offers_paused(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._dispatch_same_test_world(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._moto_deportiva_is_on() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._users_blocked(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._assist_claim_or_refuse(uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ops_allow(uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION public.driver_can_afford_commission(uuid, integer) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok": true}'::jsonb $$;
CREATE FUNCTION public.get_offer_package(p_ride_id uuid) RETURNS TABLE (estimated_weight_kg numeric) LANGUAGE sql AS $$ SELECT NULL::numeric WHERE false $$;

-- 00753: a driver who canceled a ride is never offered it again (read by the bodies below).
CREATE TABLE public.ride_driver_exclusions (
  ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, driver_profile_id));
\ir live-bodies.sql
-- 00713, as in production (md5 fd1d451a191f074d12a0d0de0bc81f6c): _reclaim_released_ride (00745) calls it.
CREATE OR REPLACE FUNCTION public._vehicle_serves_ride(p_vehicle_id uuid, p_driver_id uuid, p_service_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- 00713: an active vehicle of this driver whose type serves the service
  -- (_vehicle_types_for_service; NULL, as for mensajeria, means any type).
  SELECT EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.id = p_vehicle_id AND v.driver_id = p_driver_id AND v.is_active
      AND (public._vehicle_types_for_service(p_service_type) IS NULL
           OR v.type = ANY (public._vehicle_types_for_service(p_service_type))))
$function$;

CREATE TRIGGER trg_notify_driver_new_offer AFTER INSERT ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER trg_notify_driver_reoffer AFTER UPDATE OF status ON public.ride_offers FOR EACH ROW
  WHEN (OLD.status = 'expired' AND NEW.status = 'pending') EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER ride_offers_increment_offered AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_increment_offered();
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();

CREATE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS
SELECT dp.id, dp.user_id, dp.status, u.full_name, v.type AS vehicle_type, v.plate_number, v.make AS vehicle_make,
       v.model AS vehicle_model, v.color AS vehicle_color, v.year AS vehicle_year
FROM public.driver_profiles dp
JOIN public.users u ON u.id = dp.user_id
LEFT JOIN LATERAL (
  SELECT vh.type, vh.plate_number, vh.make, vh.model, vh.color, vh.year FROM public.vehicles vh
  WHERE vh.driver_id = dp.id AND vh.is_active ORDER BY vh.created_at DESC, vh.id DESC LIMIT 1) v ON true
WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());
GRANT SELECT ON public.panel_driver_profiles TO authenticated;

-- What a driver can write directly, as in production: his own profile and vehicle.
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY dp_own ON public.driver_profiles TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
CREATE POLICY v_own ON public.vehicles TO authenticated
  USING (driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = auth.uid()));
GRANT SELECT, INSERT, UPDATE ON public.driver_profiles, public.vehicles TO authenticated;

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('find_best_drivers', 'f64ea326afba4021f716970f2b3f92fc'), ('_vehicle_types_for_service', '5299ab645064c495257109e7e53c6e4e'),
    ('_driver_can_serve_ride', '770b020e687a712eb87d29237bcf0b4f'), ('_md_driver_allowed', 'f8e411514956d0ccaf0484363a4154f9'),
    ('_moto_deportiva_raw_status', '25ff0c6437d67c9e1a933859216a229b'), ('_reclaim_released_ride', '046c5e1c2aff7bdded4cf73b244ed575'),
    ('tg_ride_offer_refresh_acceptance', 'f9c2c0652ab23eb08f1b2b571a2d8ee6'), ('find_nearby_vehicles', '84b198263456992160212f951b8419d3'),
    ('admin_offer_ride_to_driver', '1ad34cdaf337de25bcaab755cf3b1b7d'), ('admin_assign_ride_to_driver', 'f5e0a0a60d22890ed01e7559e8d51da0'),
    ('admin_incomplete_driver_signups', '8b9c5c6014c48768b51735b199d34d81'),
    ('notify_offline_drivers_for_searching_rides', '169dbc8b959c8366565eca55a08ab6fc'),
    ('get_cargo_vehicle_caps', 'e745bfcc0a1b490f412f4f8c8c3c01b7'),
    ('notify_driver_new_offer', 'bd7465b648e1353d52dfb3fdd86cdd76'),
    ('admin_ride_assist_candidates', '354022e10fbd7fe8a3d2417c791e264b')) v(fn, want)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = r.fn AND pronamespace = 'public'::regnamespace) IS DISTINCT FROM r.want THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END $md5$;
RESET ROLE;
