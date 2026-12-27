-- Scaffold of the rehearsal of 00801: the live objects the migration leans on, read from
-- production on 2026-12-23 (that of 00822 on 2026-12-25), with the tables reduced to the columns
-- that the bodies and tests.sql use. The last block checks the md5 of the live bodies, which were
-- the same in production on 2026-12-25. run.sh applies 00800 on top, because the
-- assistant reads its questions. A role named postgres that is not a superuser owns everything, and
-- new tables of public are born open to the API roles, as in production until 2026-10-30.
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS postgis;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
GRANT anon, authenticated, service_role TO postgres;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE SCHEMA IF NOT EXISTS net AUTHORIZATION postgres;
CREATE SCHEMA IF NOT EXISTS vault AUTHORIZATION postgres;
CREATE SCHEMA IF NOT EXISTS cron AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $function$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$function$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE TABLE net.sent (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
  headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $f$ INSERT INTO net.sent (url, headers, body) VALUES (url, headers, body) RETURNING id $f$;
CREATE TABLE vault.secrets (name text, decrypted_secret text);
INSERT INTO vault.secrets VALUES ('service_role_key', 'sb_secret_test');
CREATE VIEW vault.decrypted_secrets AS SELECT * FROM vault.secrets;
CREATE TABLE cron.job (jobname text PRIMARY KEY, schedule text, command text);
CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS $f$
  INSERT INTO cron.job VALUES (p_name, p_schedule, p_command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING 1::bigint
$f$;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.payment_method AS ENUM ('tricicoin', 'cash', 'mixed', 'stripe', 'tropipay', 'corporate');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TYPE public.document_type AS ENUM ('national_id', 'drivers_license', 'vehicle_registration', 'selfie',
  'vehicle_photo', 'operating_license');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue',
  'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');
CREATE TYPE public.ledger_entry_type AS ENUM ('recharge', 'ride_payment', 'ride_hold', 'ride_hold_release', 'commission',
  'transfer_in', 'transfer_out', 'promo_credit', 'redemption', 'adjustment', 'insurance_premium', 'refund',
  'quota_deduction', 'quota_recharge', 'fx_revaluation');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending', 'posted', 'archived', 'reversed');
CREATE TYPE public.pricing_snapshot_type AS ENUM ('estimate', 'final');

CREATE TABLE public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), role public.user_role NOT NULL DEFAULT 'customer', full_name text,
  phone text, is_active boolean NOT NULL DEFAULT true, is_test boolean NOT NULL DEFAULT false);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  status public.driver_status NOT NULL DEFAULT 'pending_verification', is_online boolean NOT NULL DEFAULT false,
  current_location geography, rating_avg numeric NOT NULL DEFAULT 5.00, suspended_reason text, acceptance_rate numeric DEFAULT 100.0,
  total_rides_offered integer DEFAULT 0, is_on_break boolean NOT NULL DEFAULT false, last_heartbeat_at timestamptz DEFAULT now(),
  terms_accepted_at timestamptz, signup_vehicle_type public.vehicle_type, preferences jsonb NOT NULL DEFAULT '{}',
  is_financially_eligible boolean NOT NULL DEFAULT true, match_score numeric DEFAULT 50, cargo_only boolean NOT NULL DEFAULT false, city_id uuid);
CREATE TABLE public.cities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  type public.vehicle_type NOT NULL, is_active boolean NOT NULL DEFAULT true, review_status text NOT NULL DEFAULT 'pending',
  removed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), accepts_cargo boolean DEFAULT false, capacity integer NOT NULL DEFAULT 2,
  accepted_cargo_categories text[] DEFAULT '{}', max_cargo_weight_kg numeric(8,2), max_cargo_length_cm integer, max_cargo_width_cm integer,
  max_cargo_height_cm integer);
CREATE TABLE public.vehicle_review_notes (vehicle_id uuid PRIMARY KEY, driver_id uuid NOT NULL, review_reason text NOT NULL);
CREATE TABLE public.driver_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  document_type public.document_type NOT NULL, uploaded_at timestamptz NOT NULL DEFAULT now(), is_verified boolean NOT NULL DEFAULT false,
  rejection_reason text, vehicle_id uuid);
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL, action text NOT NULL, target_type text NOT NULL,
  target_id text NOT NULL, old_values jsonb, new_values jsonb, reason text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0, is_frozen boolean NOT NULL DEFAULT false, UNIQUE (user_id, account_type));
CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type public.ledger_entry_type NOT NULL, description text NOT NULL DEFAULT '',
  status public.ledger_transaction_status NOT NULL DEFAULT 'posted', idempotency_key text NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,
  reference_type text, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id uuid NOT NULL, account_id uuid NOT NULL, amount integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, min_fare_cup integer NOT NULL, is_active boolean NOT NULL);
INSERT INTO public.service_type_configs VALUES ('auto_confort', 2533, true), ('auto_standard', 1953, true),
  ('bicicleta_envio', 625, true), ('mensajeria', 2568, true), ('moto_deportiva', 569, true), ('moto_standard', 781, true),
  ('triciclo_basico', 1684, true), ('triciclo_premium', 6030, false);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL, driver_id uuid, service_type text NOT NULL,
  status public.ride_status NOT NULL DEFAULT 'searching', payment_method public.payment_method NOT NULL DEFAULT 'cash',
  pickup_location geography NOT NULL, pickup_address text NOT NULL, final_fare_cup integer, accepted_at timestamptz,
  completed_at timestamptz, canceled_at timestamptz, canceled_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  ride_mode text NOT NULL DEFAULT 'passenger', tip_amount integer DEFAULT 0, passenger_count integer NOT NULL DEFAULT 1,
  shared_ride boolean NOT NULL DEFAULT false, shared_ride_seats_occupied integer);
CREATE TABLE public.delivery_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, package_category text, estimated_weight_kg numeric(6,2),
  package_length_cm integer, package_width_cm integer, package_height_cm integer);
CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, snapshot_type public.pricing_snapshot_type NOT NULL,
  commission_amount integer, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL, status text NOT NULL DEFAULT 'pending',
  distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now() + interval '1 minute',
  withdrawn_at timestamptz);
CREATE TABLE public.driver_heartbeat_log (driver_profile_id uuid NOT NULL, beat_at timestamptz NOT NULL, is_online boolean);
CREATE TABLE public.driver_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_profile_id uuid NOT NULL, counted boolean NOT NULL DEFAULT false,
  pause_until timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reviewee_id uuid NOT NULL, rating smallint NOT NULL, is_visible boolean NOT NULL DEFAULT true);
CREATE TABLE public.push_registration_status (user_id uuid, app text, outcome text, PRIMARY KEY (user_id, app));
CREATE TABLE public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, ride_id uuid, category text NOT NULL, subject text NOT NULL, description text,
  status text NOT NULL DEFAULT 'open', priority text DEFAULT 'normal', assigned_to uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz, resolved_at timestamptz);
CREATE TYPE public.incident_type AS ENUM ('sos', 'safety_concern', 'payment_dispute', 'vehicle_issue', 'driver_behavior', 'passenger_behavior', 'review_abuse');
CREATE TYPE public.incident_severity AS ENUM ('low', 'medium', 'high', 'critical');
CREATE TYPE public.incident_status AS ENUM ('open', 'investigating', 'resolved', 'dismissed');
CREATE TABLE public.incident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid REFERENCES public.rides (id), reported_by uuid NOT NULL, against_user_id uuid, type public.incident_type NOT NULL,
  severity public.incident_severity NOT NULL DEFAULT 'medium', description text NOT NULL, evidence_urls text[] NOT NULL DEFAULT '{}',
  status public.incident_status NOT NULL DEFAULT 'open', resolved_by uuid, resolved_at timestamptz, resolution_notes text, review_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE, sender_id uuid NOT NULL, message text NOT NULL,
  is_admin boolean DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.cron_http_calls (
  request_id bigint PRIMARY KEY, jobname text NOT NULL, url text NOT NULL, called_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rpc_attempt_log (
  id bigserial PRIMARY KEY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid, outcome text NOT NULL, metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now());

-- Live bodies ----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._driver_cancel_pause_enabled()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT lower(btrim(value #>> '{}', ' "')) <> 'false'
                     FROM public.platform_config WHERE key = 'driver_cancel_pause_enabled'), true)
$function$;

CREATE OR REPLACE FUNCTION public._driver_offers_paused(p_driver_profile_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT public._driver_cancel_pause_enabled() AND EXISTS (
    SELECT 1 FROM public.driver_cancellations dc
     WHERE dc.driver_profile_id = p_driver_profile_id AND dc.pause_until > now())
$function$;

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

-- Which rides the vehicle they work with takes (00781, 00861).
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

CREATE OR REPLACE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 30000)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net', 'pg_catalog'
AS $function$
DECLARE
  v_url     text := url;
  v_headers jsonb := headers;
  v_body    jsonb := body;
  v_timeout integer := timeout_milliseconds;
  v_id      bigint;
BEGIN
  v_id := net.http_post(url := v_url, headers := v_headers, body := v_body,
                        timeout_milliseconds := v_timeout);
  BEGIN
    INSERT INTO public.cron_http_calls (request_id, jobname, url)
    VALUES (v_id, p_jobname, v_url)
    ON CONFLICT (request_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'cron_http_post: bookkeeping failed for % (request %): % %',
      p_jobname, v_id, SQLSTATE, SQLERRM;
  END;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cuba_tz(p_at timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$ SELECT CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END $function$;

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
REVOKE EXECUTE ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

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

CREATE OR REPLACE FUNCTION public.get_platform_config_text(p_key text, p_fallback text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;
  RETURN COALESCE(v_raw #>> '{}', p_fallback);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_service_role_key()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key text;
BEGIN
  SELECT decrypted_secret INTO v_key
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key'
  LIMIT 1;
  RETURN v_key;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron, triggers without a user. None of
  -- them is an admin, and anon may not even call current_user_role().
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_marketing()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron. None of them is marketing, and anon may not
  -- call current_user_role() (00517). Same early return as is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() = 'marketing';
END;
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

CREATE OR REPLACE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_driver_rejection_reason()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT a.reason
    FROM public.driver_profiles dp
    JOIN public.admin_actions a
      ON a.target_id = dp.id::text AND a.target_type = 'driver_profile' AND a.action = 'reject_driver'
   WHERE dp.user_id = auth.uid() AND dp.status = 'rejected'
   ORDER BY a.created_at DESC
   LIMIT 1
$f$;
REVOKE ALL ON FUNCTION public.get_my_driver_rejection_reason() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_driver_rejection_reason() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._wallet_movement_kind(p_type text, p_reference_type text, p_meta_kind text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE
    WHEN p_meta_kind = 'gift_reversal' THEN 'gift_reversal'
    WHEN p_meta_kind = 'gift' THEN 'gift'
    WHEN p_reference_type = 'tip' THEN 'tip'
    WHEN p_reference_type = 'cancellation_penalty' THEN 'penalty'
    WHEN p_type IN ('recharge', 'quota_recharge') THEN 'recharge'
    WHEN p_type IN ('ride_payment', 'ride_hold', 'ride_hold_release', 'redemption') THEN 'ride'
    WHEN p_type = 'commission' THEN 'commission'
    WHEN p_type = 'promo_credit' OR p_reference_type = 'referral' THEN 'bonus'
    WHEN p_type = 'insurance_premium' THEN 'insurance'
    WHEN p_type = 'refund' THEN 'refund'
    WHEN p_type = 'fx_revaluation' THEN 'fx'
    WHEN p_type IN ('adjustment', 'quota_purchase', 'quota_deduction') THEN 'adjustment'
    WHEN p_type IN ('transfer_in', 'transfer_out') THEN 'transfer'
    ELSE 'other'
  END
$function$;

-- What stands between the app and the two tables of the cards: their policies and guards (00001, 00014, 00653).
CREATE OR REPLACE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
RETURNS TABLE (caller_role text, ride_status public.ride_status, other_user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT CASE WHEN r.customer_id = auth.uid() THEN 'customer' ELSE 'driver' END,
         r.status,
         CASE WHEN r.customer_id = auth.uid() THEN dp.user_id ELSE r.customer_id END
  FROM public.rides r
  LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.tg_support_tickets_client_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.ride_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public._ride_context_for_caller(NEW.ride_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese viaje no es tuyo.',
      DETAIL = 'ticket_ride_not_yours';
  END IF;

  NEW.status := 'open';
  NEW.priority := 'normal';
  NEW.assigned_to := NULL;
  NEW.resolved_at := NULL;
  NEW.created_at := now();
  NEW.updated_at := NULL;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER trg_support_tickets_client_guard
  BEFORE INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.tg_support_tickets_client_guard();

CREATE OR REPLACE FUNCTION public.tg_incident_reports_client_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_other uuid;
  v_sos boolean := NEW.type::text = 'sos';
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.ride_id IS NOT NULL THEN
    SELECT c.other_user_id INTO v_other FROM public._ride_context_for_caller(NEW.ride_id) c;
    IF NOT FOUND THEN
      IF NOT v_sos THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001',
          MESSAGE = 'Solo puedes reportar viajes en los que participaste.',
          DETAIL = 'incident_not_your_ride';
      END IF;
      -- An SOS always goes through, without someone else's ride: its share
      -- link would be texted to the reporter's own contacts.
      NEW.ride_id := NULL;
    END IF;
  END IF;

  IF NEW.against_user_id IS NOT NULL
     AND (NEW.ride_id IS NULL OR NEW.against_user_id IS DISTINCT FROM v_other) THEN
    IF NOT v_sos THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Solo puedes reportar a la otra persona del viaje.',
        DETAIL = 'incident_wrong_party';
    END IF;
    NEW.against_user_id := NULL;
  END IF;

  NEW.status := 'open';
  NEW.severity := CASE WHEN v_sos THEN 'critical' ELSE 'medium' END;
  NEW.resolved_by := NULL;
  NEW.resolved_at := NULL;
  NEW.resolution_notes := NULL;
  NEW.review_id := NULL;
  NEW.created_at := now();
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER trg_incident_reports_client_guard
  BEFORE INSERT ON public.incident_reports
  FOR EACH ROW EXECUTE FUNCTION public.tg_incident_reports_client_guard();

-- And the same row again from the same person is the one that is there (00863).
CREATE OR REPLACE FUNCTION public.tg_same_row_again()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '2s'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_ignore text[] := ARRAY['id', 'created_at', 'updated_at'] || TG_ARGV[2:];
  v_first  record;
  v_ref    record;
  v_used   boolean;
BEGIN
  IF v_uid IS NULL OR (to_jsonb(NEW) ->> TG_ARGV[0]) IS DISTINCT FROM v_uid::text THEN
    RETURN NEW;
  END IF;

  BEGIN
    -- One at a time per person and table: a repeat that arrives while the first is still being written
    -- waits for it, and then sees it.
    PERFORM pg_advisory_xact_lock(hashtextextended('same_row_again:' || TG_TABLE_NAME || ':' || v_uid, 0));
    -- FOR UPDATE: whoever is answering the first one right now ends before it is compared, and then it is
    -- not the same row any more.
    EXECUTE format('SELECT t.* FROM public.%I t
                     WHERE t.%I = $1 AND t.id <> $2 AND t.created_at > now() - $3 AND to_jsonb(t) - $4 = $5
                     ORDER BY t.created_at DESC LIMIT 1 FOR UPDATE', TG_TABLE_NAME, TG_ARGV[0])
      INTO v_first
      USING v_uid, NEW.id, TG_ARGV[1]::interval, v_ignore, to_jsonb(NEW) - v_ignore;
    IF v_first.id IS NULL THEN
      RETURN NEW;
    END IF;
    -- A word said again after somebody else's is an answer ("Sí").
    IF TG_TABLE_NAME = 'ticket_messages' THEN
      IF EXISTS (SELECT 1 FROM public.ticket_messages m WHERE m.ticket_id = v_first.ticket_id AND m.id <> v_first.id AND m.created_at >= v_first.created_at) THEN
        RETURN NEW;
      END IF;
    END IF;

    FOR v_ref IN
      SELECT c.conrelid::regclass AS tab, a.attname AS col
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid = TG_RELID
    LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', v_ref.tab, v_ref.col) INTO v_used USING v_first.id;
      IF v_used THEN
        RETURN NEW;
      END IF;
    END LOOP;

    EXECUTE format('DELETE FROM public.%I WHERE id = $1', TG_TABLE_NAME) USING v_first.id;
    PERFORM public.log_rpc_attempt('same_row_again', v_uid, v_first.id, 'joined', jsonb_build_object('table', TG_TABLE_NAME));
    NEW := v_first;
  EXCEPTION WHEN OTHERS THEN
    -- What the person wrote matters more than writing it once.
    PERFORM public.log_rpc_attempt('same_row_again', v_uid, NEW.id, 'failed',
      jsonb_build_object('table', TG_TABLE_NAME, 'sqlstate', SQLSTATE, 'error', SQLERRM));
  END;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('user_id', '10 minutes');
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('sender_id', '1 minute');
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.incident_reports
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('reported_by', '1 minute');

REVOKE ALL ON FUNCTION public._ride_context_for_caller(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._ride_context_for_caller(uuid) TO authenticated, service_role;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own tickets" ON public.support_tickets FOR SELECT USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Users create own tickets" ON public.support_tickets FOR INSERT WITH CHECK (user_id = auth.uid());
ALTER TABLE public.incident_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY ir_select ON public.incident_reports FOR SELECT USING (reported_by = auth.uid() OR against_user_id = auth.uid() OR public.is_admin());
CREATE POLICY ir_insert ON public.incident_reports FOR INSERT WITH CHECK (reported_by = auth.uid());

DO $md5$
DECLARE v_bad text;
BEGIN
  -- The hash goes first: after a name with "key" in it, the secret scanner takes it for one.
  SELECT string_agg(e.name, ', ') INTO v_bad FROM (VALUES
      ('af7ab7580a8cc52302412f3dd97e60ff', '_driver_cancel_pause_enabled'), ('d7de7f38ee164f4835d5463d64b3724e', '_driver_offers_paused'),
      ('ad83eb63bb375786412e724ce12dc4a8', '_vehicle_types_for_service'), ('15d9ded451c60f92a0fd0a3c4e1ee0ab', 'cron_http_post'),
      ('473c67ed19be15450f4bba4b42745ec5', 'cuba_tz'), ('cb4a7c12d4e21fe2997135833f141e25', 'current_user_role'),
      ('13d2587037eca74854cf2394ba42a90c', 'get_platform_config_numeric'), ('407a7b835c527164a4aa8b3aa8525ba5', 'get_platform_config_text'),
      ('a0b1b63fcf1499ffb407a5718826b02c', 'get_service_role_key'), ('22cb75e91980d512498034cd33e1eda2', 'is_admin'),
      ('1903156b6a1218a543888ae2ebfb3656', 'is_marketing'), ('d6774e4677be1072e66b247492e9cb9a', 'is_ops_staff'),
      ('0a902c34a1148dac5686403a7c941bc0', 'log_rpc_attempt'),
      -- As 00653, 00778, 00861 and 00863 left them.
      ('8fa8ed54ef2bb0bdd1e8ac1c5b172fd1', '_ride_people'), ('3d2a408396d2ee894281a12a009a6464', '_chosen_vehicle_carries'),
      ('803ed84a69868e90f1fd5775feec20c6', 'tg_same_row_again'),
      ('826331ee1be732c71ef99af7a5c1208e', '_ride_context_for_caller'), ('99cf335e6aa61ba42baf90194f69552f', 'tg_support_tickets_client_guard'),
      ('cc462cb6328ac48cc1bbc0012038bce3', 'tg_incident_reports_client_guard'), ('fde67ea42fda08b51276f085a39e3f65', '_wallet_movement_kind'),
      ('ff82c9fa07aeda280d6bc21f21b1663a', 'get_my_driver_rejection_reason')) AS e(md5, name)
    LEFT JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = e.name
   WHERE md5(p.prosrc) IS DISTINCT FROM e.md5;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'not the production body: %', v_bad;
  END IF;
END
$md5$;

INSERT INTO public.platform_config (key, value) VALUES ('commission_rate', '0.15'), ('dispatch_max_radius_m', '50000'),
  ('driver_cancel_window_days', '7'), ('business_notification_email', '"uno@example.invalid, dos@example.invalid"');
RESET ROLE;
