-- Scaffold of the rehearsal of 00821 (the offer push says the discounted fare, TG-102): the columns
-- the two patched functions read, stubs of what they call, and the two functions as 00739 leaves them
-- (live-bodies.sql, checked by md5 at the end). No PostGIS: the patched code never reads a location.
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
CREATE SCHEMA IF NOT EXISTS net AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.payment_method AS ENUM ('cash', 'tricicoin', 'mixed', 'corporate', 'tropipay', 'stripe');

CREATE TABLE public.users (
  id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer', is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES public.users(id), status text NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT true, last_heartbeat_at timestamptz DEFAULT now(), custom_per_km_rate_cup integer);
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.service_type_configs (slug) VALUES ('moto_standard'), ('triciclo_basico');
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, is_fleet_owner boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid NOT NULL);
CREATE TABLE public.fleet_members (id uuid PRIMARY KEY, fleet_id uuid NOT NULL, driver_id uuid, status text NOT NULL);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES public.users(id), driver_id uuid,
  service_type text NOT NULL DEFAULT 'moto_standard', ride_mode text NOT NULL DEFAULT 'passenger',
  status public.ride_status NOT NULL DEFAULT 'searching', payment_method public.payment_method NOT NULL DEFAULT 'cash',
  is_split boolean NOT NULL DEFAULT false, pickup_address text, estimated_fare_cup integer DEFAULT 2500,
  estimated_distance_m integer DEFAULT 3200, discount_amount_cup integer NOT NULL DEFAULT 0,
  shared_ride_discount_cup integer NOT NULL DEFAULT 0, partner_discount_cup integer NOT NULL DEFAULT 0,
  promo_code_id uuid, corporate_account_id uuid, is_scheduled boolean, scheduled_at timestamptz,
  scheduled_notified boolean,
  accepted_at timestamptz, driver_custom_rate_cup integer);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id), status text NOT NULL DEFAULT 'pending',
  withdrawn_at timestamptz, expires_at timestamptz NOT NULL DEFAULT now() + interval '60 seconds', responded_at timestamptz,
  UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid, action text NOT NULL, target_type text,
  target_id text, old_values jsonb, new_values jsonb, reason text);
CREATE TABLE public.test_http_calls (id bigserial PRIMARY KEY, label text, body jsonb);

-- What the two functions call. Only their answers matter here.
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'test-service-key'::text $$;
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
 RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.test_http_calls (label, body) VALUES ('net', body) RETURNING id $$;
CREATE FUNCTION public.cron_http_post(label text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 30000)
 RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.test_http_calls (label, body) VALUES (label, body) RETURNING id $$;
CREATE FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT role FROM public.users WHERE id = auth.uid()) IN ('admin', 'operator'), false) $$;
CREATE FUNCTION public._users_blocked(uuid, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._assist_claim_or_refuse(uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ops_allow(uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION public.driver_can_afford_commission(uuid, integer) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok": true}'::jsonb $$;
CREATE FUNCTION public._driver_can_serve_ride(uuid, text, boolean) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._ride_refused_by_mode(public.rides, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._chosen_vehicle_carries(public.rides, uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

-- What 00739 added to the assignment: a ride for later, assigned before its hour.
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT p_fallback $$;
CREATE FUNCTION public._ride_search_open(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT NOT COALESCE(p_ride.is_scheduled, false) OR COALESCE(p_ride.scheduled_notified, false) $$;
CREATE FUNCTION public._ride_support_from(p_ride public.rides) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT p_ride.scheduled_at - interval '2 hours' $$;
CREATE FUNCTION public._rider_has_other_active_ride(public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'America/Santo_Domingo'::text $$;

\ir live-bodies.sql
REVOKE ALL ON FUNCTION public.notify_driver_new_offer() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_assign_ride_to_driver(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_assign_ride_to_driver(uuid, uuid, text) TO authenticated, service_role;
CREATE TRIGGER trg_notify_driver_new_offer AFTER INSERT ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION public.notify_driver_new_offer();
-- 00524: an offer that expired rings again when it is re-armed, with the same function.
CREATE TRIGGER trg_notify_driver_reoffer AFTER UPDATE OF status ON public.ride_offers FOR EACH ROW
  WHEN (OLD.status = 'expired' AND NEW.status = 'pending') EXECUTE FUNCTION public.notify_driver_new_offer();

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- People: a rider, a driver, an operator.
INSERT INTO public.users (id, role) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'customer'),
  ('00000000-0000-0000-0000-00000000000b', 'driver'),
  ('00000000-0000-0000-0000-00000000000c', 'operator');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000b');

DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_driver_new_offer()'::regprocedure) <> '568cb4184bc590ad7be287fcf4372b69'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure) <> '71499ed45801a9d1fa7f3140ef9b4691' THEN
    RAISE EXCEPTION 'scaffold: a body is not the one 00821 starts from';
  END IF;
END
$md5$;
RESET ROLE;
