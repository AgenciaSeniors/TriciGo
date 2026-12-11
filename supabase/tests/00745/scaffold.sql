-- Scaffold of the rehearsal of migration 00745: the objects the migration touches, with prod's
-- bodies as git has them (tables reduced to the columns the migration, the bodies and tests.sql
-- use). Generated on 2026-12-09 from:
--   tg_driver_profiles_protect_admin_fields, tg_vehicles_client_guard, tg_driver_documents_protect_review:
--     supabase/tests/00650/scaffold.sql (prod, 2026-10-10) + 00650 + the 00672 patches; the last
--     block checks their md5 against the values 00650 and 00672 recorded in prod;
--   _ops_target_refusal, _ops_user_push (00672); is_ops_staff (00668); _ops_acting_on (00671);
--   log_rpc_attempt (00123); check_rate_limit (00105); _third_party_person_name (00635);
--   _vehicle_types_for_service (00669); the 00713 helpers and triggers; dead_driver_releases and
--   _reclaim_released_ride (00686); the other driver_profiles triggers (00434, 00540, 00629);
--   moto_deportiva_pilots (00679).
-- net.http_post records what it would send. A non-superuser role named postgres owns everything,
-- as in prod; run.sh applies the migration as that role.
SET client_min_messages = warning;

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
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE OR REPLACE FUNCTION auth.uid()
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  select
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$function$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE TABLE net.sent (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
  headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $f$
  INSERT INTO net.sent (url, headers, body) VALUES (url, headers, body) RETURNING id
$f$;
CREATE VIEW vault.decrypted_secrets AS SELECT 'service_role_key'::text AS name, 'sb_secret_test'::text AS decrypted_secret;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort');
CREATE TYPE public.document_type AS ENUM ('national_id', 'drivers_license', 'vehicle_registration', 'selfie',
  'vehicle_photo', 'operating_license');

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  role public.user_role NOT NULL DEFAULT 'customer',
  full_name text,
  phone text,
  is_active boolean NOT NULL DEFAULT true
);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.users TO anon, authenticated;
GRANT ALL ON public.users TO service_role;

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.cron_http_calls (
  request_id bigint PRIMARY KEY, jobname text NOT NULL, url text, called_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.notification_preferences (user_id uuid PRIMARY KEY, driver_approval boolean);
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid, action text NOT NULL, target_type text,
  target_id text, old_values jsonb, new_values jsonb, reason text, created_at timestamptz NOT NULL DEFAULT now());
-- rpc_attempt_log and log_rpc_attempt (00123)
CREATE TABLE IF NOT EXISTS public.rpc_attempt_log (
  id         bigserial PRIMARY KEY,
  rpc_name   text        NOT NULL,
  caller_uid uuid,
  target_id  uuid,
  outcome    text        NOT NULL,
  metadata   jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.rpc_attempt_log ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.log_rpc_attempt(
  p_rpc_name   text,
  p_caller_uid uuid,
  p_target_id  uuid,
  p_outcome    text,
  p_metadata   jsonb DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  -- Fire-and-forget: logging must never break the caller.
  NULL;
END;
$$;

-- rate_limits and check_rate_limit (00105)
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key TEXT,
  p_max_requests INTEGER,
  p_window_seconds INTEGER
) RETURNS TABLE(allowed BOOLEAN, current_count INTEGER, reset_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  v_window_start TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  -- Compute the start of the current time window
  v_window_start := to_timestamp(
    floor(EXTRACT(EPOCH FROM NOW()) / p_window_seconds) * p_window_seconds
  );

  -- Atomic upsert: insert new entry or increment existing
  INSERT INTO rate_limits (key, window_start, count)
  VALUES (p_key, v_window_start, 1)
  ON CONFLICT (key, window_start)
  DO UPDATE SET count = rate_limits.count + 1
  RETURNING rate_limits.count INTO v_count;

  RETURN QUERY SELECT
    v_count <= p_max_requests,
    v_count,
    v_window_start + (p_window_seconds * INTERVAL '1 second');
END;
$$;
REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;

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
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$function$;
-- is_ops_staff (00668)
CREATE OR REPLACE FUNCTION public.is_ops_staff()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_catalog
AS $fn$
BEGIN
  -- Admins, super admins and operators (00668). No JWT subject: false, with the early return of
  -- is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin', 'operator');
END;
$fn$;

-- _ops_acting_on (00671)
CREATE OR REPLACE FUNCTION public._ops_acting_on(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_targets text := COALESCE(pg_catalog.current_setting('app.ops_targets', true), '');
BEGIN
  -- The setting first: without it nobody acts on anything, and is_ops_staff() is not asked.
  IF p_id IS NULL OR v_targets = '' THEN
    RETURN false;
  END IF;
  RETURN p_id::text = ANY (pg_catalog.string_to_array(v_targets, ',')) AND public.is_ops_staff();
END
$function$;
;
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
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;
  RETURN COALESCE(v_out, p_fallback);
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
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1;
  RETURN v_key;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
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

CREATE POLICY users_select_own ON public.users FOR SELECT USING ((id = ( SELECT auth.uid() AS uid)) OR is_admin());

-- driver_profiles: prod's columns (00650 scaffold; current_location as text, the bodies here do not read it).
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  status public.driver_status NOT NULL DEFAULT 'pending_verification',
  is_online boolean NOT NULL DEFAULT false,
  current_location text,
  rating_avg numeric DEFAULT 5.00,
  total_rides integer DEFAULT 0,
  total_rides_completed integer DEFAULT 0,
  approved_at timestamptz,
  suspended_at timestamptz,
  suspended_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  is_financially_eligible boolean NOT NULL DEFAULT true,
  negative_balance_since timestamptz,
  match_score numeric DEFAULT 50.0,
  acceptance_rate numeric DEFAULT 100.0,
  total_rides_offered integer DEFAULT 0,
  custom_per_km_rate_cup integer,
  last_heartbeat_at timestamptz,
  identity_number text,
  has_criminal_record boolean,
  criminal_record_details text,
  grace_trips_remaining integer,
  quota_blocked boolean DEFAULT false,
  auto_offline_at timestamptz
);
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY dp_admin_select ON public.driver_profiles FOR SELECT USING (is_admin());
CREATE POLICY dp_insert ON public.driver_profiles FOR INSERT WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY dp_select_own ON public.driver_profiles FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR is_admin()));
CREATE POLICY dp_update_own ON public.driver_profiles FOR UPDATE USING (((user_id = ( SELECT auth.uid() AS uid)) OR is_admin()));
GRANT ALL ON public.driver_profiles TO anon, authenticated, service_role;

CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  type public.vehicle_type NOT NULL,
  make text NOT NULL DEFAULT 'X',
  model text NOT NULL DEFAULT 'Y',
  year integer NOT NULL DEFAULT 2015,
  color text NOT NULL DEFAULT 'rojo',
  plate_number text NOT NULL,
  capacity integer NOT NULL DEFAULT 2,
  is_active boolean NOT NULL DEFAULT true,
  photo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  max_cargo_length_cm integer,
  max_cargo_width_cm integer,
  max_cargo_height_cm integer,
  accepted_cargo_categories text[] DEFAULT '{}'::text[],
  accepts_cargo boolean DEFAULT false,
  max_cargo_weight_kg numeric
);
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.driver_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  document_type public.document_type NOT NULL,
  storage_path text NOT NULL,
  file_name text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  is_verified boolean NOT NULL DEFAULT false,
  verified_by uuid,
  verified_at timestamptz,
  rejection_reason text,
  verification_notes text,
  face_match_score real,
  liveness_passed boolean,
  mime_type text
);
ALTER TABLE public.driver_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY dd_admin_insert ON public.driver_documents FOR INSERT WITH CHECK (is_admin());
CREATE POLICY dd_admin_select ON public.driver_documents FOR SELECT USING (is_admin());
CREATE POLICY dd_insert ON public.driver_documents FOR INSERT WITH CHECK ((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))));
CREATE POLICY dd_select ON public.driver_documents FOR SELECT USING (((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))) OR is_admin()));
CREATE POLICY dd_update ON public.driver_documents FOR UPDATE USING (is_admin());
GRANT ALL ON public.driver_documents TO anon, authenticated, service_role;

CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id) ON DELETE SET NULL,
  status public.ride_status NOT NULL DEFAULT 'searching',
  service_type text NOT NULL,
  accepted_at timestamptz,
  driver_custom_rate_cup integer,
  proximity_pickup_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select ON public.rides FOR SELECT USING ((customer_id = ( SELECT auth.uid() AS uid)) OR is_admin());
GRANT ALL ON public.rides TO anon, authenticated, service_role;

CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '60 seconds',
  responded_at timestamptz,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  UNIQUE (ride_id, driver_profile_id));
ALTER TABLE public.ride_offers ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.ride_offers TO authenticated;
GRANT ALL ON public.ride_offers TO service_role;

-- vehicles policies after 00644, 00668 and 00713 (v_select reads rides).
CREATE POLICY v_insert ON public.vehicles FOR INSERT WITH CHECK ((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))));
CREATE POLICY v_update ON public.vehicles FOR UPDATE USING (((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))) OR is_admin()));
CREATE POLICY v_select ON public.vehicles FOR SELECT USING (
  (driver_id IN (SELECT driver_profiles.id FROM public.driver_profiles
                 WHERE driver_profiles.user_id = (SELECT auth.uid())))
  OR (id IN (SELECT r.vehicle_id FROM public.rides r
             WHERE r.customer_id = (SELECT auth.uid()) AND r.vehicle_id IS NOT NULL))
  OR (SELECT public.is_admin()));
CREATE POLICY v_admin_select ON public.vehicles FOR SELECT USING ((SELECT public.is_ops_staff()));
GRANT ALL ON public.vehicles TO anon, authenticated, service_role;
-- 00650's grants.
REVOKE TRUNCATE, TRIGGER ON public.vehicles, public.driver_profiles, public.driver_documents FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.vehicles, public.driver_profiles, public.driver_documents FROM anon;
REVOKE DELETE ON public.vehicles, public.driver_profiles, public.driver_documents FROM authenticated;
-- dead_driver_releases (00686)
CREATE TABLE IF NOT EXISTS public.dead_driver_releases (
  ride_id                      uuid PRIMARY KEY REFERENCES public.rides (id) ON DELETE CASCADE,
  driver_profile_id            uuid NOT NULL REFERENCES public.driver_profiles (id) ON DELETE CASCADE,
  accepted_at                  timestamptz,
  driver_custom_rate_cup       integer,
  proximity_pickup_notified_at timestamptz,
  released_at                  timestamptz NOT NULL DEFAULT now(),
  reclaimed_at                 timestamptz
);
CREATE INDEX IF NOT EXISTS dead_driver_releases_open_by_driver
  ON public.dead_driver_releases (driver_profile_id, released_at DESC)
  WHERE reclaimed_at IS NULL;
ALTER TABLE public.dead_driver_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dead_driver_releases FROM PUBLIC, anon, authenticated;

-- moto_deportiva_pilots (00679): set_current_vehicle and ops_review_vehicle read it.
CREATE TABLE IF NOT EXISTS public.moto_deportiva_pilots (
  driver_profile_id uuid PRIMARY KEY REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  added_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.moto_deportiva_pilots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.moto_deportiva_pilots FROM anon, authenticated;

-- _ops_user_push and _ops_target_refusal (00672)
CREATE OR REPLACE FUNCTION public._ops_user_push(p_rpc text, p_target uuid, p_user_id uuid,
                                                 p_title text, p_body text, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.notification_preferences np
             WHERE np.user_id = p_user_id AND np.driver_approval IS FALSE) THEN
    RETURN;
  END IF;
  BEGIN
    v_key := public.get_service_role_key();
    IF v_key IS NULL OR v_key = '' THEN
      PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_target, 'push_failed',
        jsonb_build_object('user_id', p_user_id, 'error', 'no service role key'));
    ELSE
      PERFORM public.cron_http_post('ops-driver-review',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object('user_ids', jsonb_build_array(p_user_id::text), 'title', p_title,
                                      'body', p_body, 'data', COALESCE(p_data, '{}'::jsonb)));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_target, 'push_failed',
      jsonb_build_object('user_id', p_user_id, 'error', SQLERRM));
  END;
END
$function$;

CREATE OR REPLACE FUNCTION public._ops_target_refusal(p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF p_user_id IS NOT NULL AND p_user_id = auth.uid() THEN
    RETURN 'self_action';
  END IF;
  IF NOT public.is_admin()
     AND COALESCE((SELECT u.role::text FROM public.users u WHERE u.id = p_user_id), 'customer')
         NOT IN ('customer', 'driver') THEN
    RETURN 'target_is_staff';
  END IF;
  RETURN NULL;
END
$function$;
;
-- _third_party_person_name (00635)
CREATE OR REPLACE FUNCTION public._third_party_person_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $fn$
  WITH w AS (
    SELECT t.word, row_number() OVER (ORDER BY t.ord) AS n
    FROM (
      SELECT regexp_replace(s.word, '[^A-Za-zÀ-ÖØ-öø-ÿ''-]', '', 'g') AS word, s.ord
      FROM regexp_split_to_table(coalesce(p_name, ''), '\s+') WITH ORDINALITY AS s(word, ord)
    ) t
    WHERE t.word ~ '[A-Za-zÀ-ÖØ-öø-ÿ]'
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM w WHERE n = 2) THEN (SELECT left(word, 20) FROM w WHERE n = 1)
    ELSE (SELECT left(word, 20) FROM w WHERE n = 1) || ' ' || (SELECT upper(left(word, 1)) FROM w WHERE n = 2) || '.'
  END;
$fn$;
-- _vehicle_types_for_service (00669)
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
    WHEN p_service_type = 'mensajeria'   THEN NULL
    ELSE ARRAY['triciclo'::public.vehicle_type]
  END
$function$;
;
-- 00713: helpers and triggers
-- 2. The helper.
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
REVOKE ALL ON FUNCTION public._driver_vehicle_for_service(uuid, text) FROM PUBLIC, anon, authenticated;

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
REVOKE ALL ON FUNCTION public._vehicle_serves_ride(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- 3. The triggers.
CREATE OR REPLACE FUNCTION public.tg_ride_offers_set_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_service text;
BEGIN
  -- 00713: an offer records the vehicle it is for, when it is made and again when it is re-armed
  -- (status back to 'pending': dispatch's ON CONFLICT DO UPDATE does not write vehicle_id, and
  -- support re-arms with plain UPDATEs). The vehicle picked first may have been replaced since, or
  -- support may have changed the ride's service, so it stays only while it still serves the ride.
  IF TG_OP = 'UPDATE' AND NOT (NEW.status = 'pending' AND OLD.status IS DISTINCT FROM 'pending') THEN
    RETURN NEW;
  END IF;
  SELECT r.service_type INTO v_service FROM public.rides r WHERE r.id = NEW.ride_id;
  IF NOT public._vehicle_serves_ride(NEW.vehicle_id, NEW.driver_profile_id, v_service) THEN
    NEW.vehicle_id := public._driver_vehicle_for_service(NEW.driver_profile_id, v_service);
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_ride_offers_set_vehicle() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER ride_offers_set_vehicle
  BEFORE INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_set_vehicle();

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
REVOKE ALL ON FUNCTION public.tg_rides_set_vehicle() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER rides_set_vehicle
  BEFORE INSERT OR UPDATE OF driver_id, vehicle_id ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_set_vehicle();
-- _reclaim_released_ride (00686)
CREATE OR REPLACE FUNCTION public._reclaim_released_ride(p_driver_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_window  integer;
  v_user    uuid;
  v_status  text;
  v_rel     public.dead_driver_releases%ROWTYPE;
  v_ride    public.rides%ROWTYPE;
BEGIN
  v_window := COALESCE(public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15)::integer;
  IF v_window <= 0 THEN
    RETURN NULL;
  END IF;

  -- A sign of life from the driver himself. A heartbeat an admin sends for him
  -- says nothing about where he is.
  SELECT user_id, status INTO v_user, v_status
  FROM public.driver_profiles WHERE id = p_driver_id;
  IF v_user IS NULL OR auth.uid() IS DISTINCT FROM v_user OR v_status IS DISTINCT FROM 'approved' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_rel
  FROM public.dead_driver_releases d
  WHERE d.driver_profile_id = p_driver_id
    AND d.reclaimed_at IS NULL
    AND d.released_at > now() - make_interval(mins => v_window)
  ORDER BY d.released_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- He took another ride since: that one is his now.
  IF EXISTS (
    SELECT 1 FROM public.rides
    WHERE driver_id = p_driver_id
      AND status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
  ) THEN
    RETURN NULL;
  END IF;

  -- Same lock as accept_ride_v2 and cancel_ride: whoever gets the row first
  -- wins, and the other sees a ride that is no longer searching.
  SELECT * INTO v_ride FROM public.rides WHERE id = v_rel.ride_id FOR UPDATE;
  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- The columns accept_ride_v2 writes, with the values he had when he lost it.
  UPDATE public.rides
  SET status                       = 'accepted',
      driver_id                    = p_driver_id,
      accepted_at                  = COALESCE(v_rel.accepted_at, now()),
      driver_custom_rate_cup       = v_rel.driver_custom_rate_cup,
      proximity_pickup_notified_at = v_rel.proximity_pickup_notified_at
  WHERE id = v_ride.id AND status = 'searching' AND driver_id IS NULL;

  -- The offers sent while it was searching lose, as when a driver accepts.
  UPDATE public.ride_offers
  SET status = 'superseded', responded_at = now()
  WHERE ride_id = v_ride.id AND status = 'pending' AND driver_profile_id <> p_driver_id;

  UPDATE public.dead_driver_releases SET reclaimed_at = now() WHERE ride_id = v_ride.id;

  -- Proof of life. Without it the next pass of the release job (every 5 min)
  -- would see the old heartbeat and take the ride away again.
  UPDATE public.driver_profiles SET last_heartbeat_at = now() WHERE id = p_driver_id;

  PERFORM public.log_rpc_attempt('reclaim_released_ride', auth.uid(), v_ride.id, 'success',
    jsonb_build_object('driver_profile_id', p_driver_id, 'released_at', v_rel.released_at));
  RETURN v_ride.id;
END;
$fn$;

-- The other driver_profiles triggers (00434, 00540, 00629).
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_protect_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF is_admin() THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF current_setting('app.trusted_driver_update', true) = '1' THEN RETURN NEW; END IF;

  NEW.status                  := 'pending_verification';
  NEW.is_online               := false;
  NEW.approved_at             := NULL;
  NEW.suspended_at            := NULL;
  NEW.suspended_reason        := NULL;
  NEW.is_financially_eligible := true;
  NEW.match_score             := 50.0;
  NEW.acceptance_rate         := 100.0;
  NEW.rating_avg              := 5.00;
  NEW.total_rides             := 0;
  NEW.total_rides_completed   := 0;
  NEW.total_rides_offered     := 0;
  NEW.quota_blocked           := false;
  NEW.custom_per_km_rate_cup  := NULL;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_inactive_stays_offline()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.is_online AND NOT OLD.is_online
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND NOT u.is_active) THEN
    NEW.is_online := false;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_shift_intent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- auth.uid() presente = lo hizo una persona (el conductor o un admin), no el
  -- cron (service_role, auth.uid() NULL). Su intención manda: se borra la marca.
  IF NEW.is_online IS DISTINCT FROM OLD.is_online AND auth.uid() IS NOT NULL THEN
    NEW.auto_offline_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;


-- The three guards as prod runs them (00650 + 00672).
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_protect_admin_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00491 (approval gate): an active vehicle is REQUIRED before a driver can be
  -- marked 'approved'. Placed ABOVE the is_admin()/service-role bypasses on
  -- purpose — the admin approveDriver UPDATE and the auto-admin EF must both be
  -- gated. Fires only on the transition TO approved (re-saving an already
  -- approved profile is unaffected).
  IF NEW.status::text = 'approved'
     AND COALESCE(OLD.status::text, 'pending_verification') <> 'approved'
     AND NOT EXISTS (
       SELECT 1 FROM vehicles v WHERE v.driver_id = NEW.id AND v.is_active = true
     ) THEN
    RAISE EXCEPTION 'driver_has_no_active_vehicle: cannot approve driver % without a registered active vehicle', NEW.id;
  END IF;

  -- 00491 (online gate): going online also requires an active vehicle. Approval
  -- already requires one, but a vehicle could be deactivated afterwards — this
  -- keeps a vehicle-less driver from ever appearing online (and as a car).
  IF NEW.is_online IS DISTINCT FROM OLD.is_online
     AND NEW.is_online = true
     AND NOT EXISTS (
       SELECT 1 FROM vehicles v WHERE v.driver_id = NEW.id AND v.is_active = true
     ) THEN
    RAISE EXCEPTION 'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver %)', NEW.id;
  END IF;

  -- 00650: a vehicle change by an approved driver sends the profile back to
  -- review. tg_vehicles_client_guard sets this setting to the profile id around
  -- its own UPDATE (status -> under_review, is_online -> false); clients cannot
  -- set app.* settings.
  IF coalesce(current_setting('app.vehicle_rereview', true), '') = NEW.id::text THEN
    RETURN NEW;
  END IF;

  -- 00672: ops staff inside an ops function acting on this profile (ops_set_driver_status).
  IF is_admin() OR public._ops_acting_on(NEW.id) THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.is_online IS DISTINCT FROM OLD.is_online
     AND NEW.is_online = true
     AND COALESCE(OLD.status::text, 'pending_verification') <> 'approved' THEN
    RAISE EXCEPTION 'driver_not_approved_for_online: status=% — cannot go online until approved by admin',
      OLD.status;
  END IF;



  IF current_setting('app.trusted_driver_update', true) = '1' THEN
    NEW.status                  := OLD.status;
    NEW.approved_at             := OLD.approved_at;
    NEW.suspended_at            := OLD.suspended_at;
    NEW.suspended_reason        := OLD.suspended_reason;
    NEW.identity_number         := OLD.identity_number;
    NEW.has_criminal_record     := OLD.has_criminal_record;
    NEW.criminal_record_details := OLD.criminal_record_details;
    NEW.custom_per_km_rate_cup  := OLD.custom_per_km_rate_cup;
    NEW.user_id                 := OLD.user_id;
    NEW.id                      := OLD.id;
    NEW.created_at              := OLD.created_at;
    RETURN NEW;
  END IF;

  -- Owner during onboarding: allow them to fill their identity fields and
  -- submit for review. Only while NOT yet approved. Everything else stays
  -- protected, and once approved identity_number/status fall back to admin-only.
  IF auth.uid() = NEW.user_id
     AND OLD.status::text IN ('pending_verification', 'rejected', 'under_review') THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (OLD.status::text IN ('pending_verification', 'rejected')
                AND NEW.status::text = 'under_review') THEN
      NEW.status := OLD.status;
    END IF;
    -- 00650: a driver approved before (back in review after a vehicle change)
    -- keeps the identity the admin already checked.
    IF OLD.approved_at IS NOT NULL THEN
      NEW.identity_number         := OLD.identity_number;
      NEW.has_criminal_record     := OLD.has_criminal_record;
      NEW.criminal_record_details := OLD.criminal_record_details;
    END IF;
    NEW.is_financially_eligible := OLD.is_financially_eligible;
    NEW.negative_balance_since  := OLD.negative_balance_since;
    NEW.match_score             := OLD.match_score;
    NEW.acceptance_rate         := OLD.acceptance_rate;
    NEW.total_rides             := OLD.total_rides;
    NEW.total_rides_completed   := OLD.total_rides_completed;
    NEW.total_rides_offered     := OLD.total_rides_offered;
    NEW.rating_avg              := OLD.rating_avg;
    NEW.approved_at             := OLD.approved_at;
    NEW.suspended_at            := OLD.suspended_at;
    NEW.suspended_reason        := OLD.suspended_reason;
    NEW.grace_trips_remaining   := OLD.grace_trips_remaining;
    NEW.quota_blocked           := OLD.quota_blocked;
    NEW.custom_per_km_rate_cup  := OLD.custom_per_km_rate_cup;
    NEW.user_id                 := OLD.user_id;
    NEW.id                      := OLD.id;
    NEW.created_at              := OLD.created_at;
    RETURN NEW;
  END IF;

  NEW.status                  := OLD.status;
  NEW.is_financially_eligible := OLD.is_financially_eligible;
  NEW.negative_balance_since  := OLD.negative_balance_since;
  NEW.match_score             := OLD.match_score;
  NEW.acceptance_rate         := OLD.acceptance_rate;
  NEW.total_rides             := OLD.total_rides;
  NEW.total_rides_completed   := OLD.total_rides_completed;
  NEW.total_rides_offered     := OLD.total_rides_offered;
  NEW.rating_avg              := OLD.rating_avg;
  NEW.approved_at             := OLD.approved_at;
  NEW.suspended_at            := OLD.suspended_at;
  NEW.suspended_reason        := OLD.suspended_reason;
  NEW.grace_trips_remaining   := OLD.grace_trips_remaining;
  NEW.quota_blocked           := OLD.quota_blocked;
  NEW.identity_number         := OLD.identity_number;
  NEW.has_criminal_record     := OLD.has_criminal_record;
  NEW.criminal_record_details := OLD.criminal_record_details;
  NEW.user_id                 := OLD.user_id;
  NEW.id                      := OLD.id;
  NEW.created_at              := OLD.created_at;
  NEW.custom_per_km_rate_cup  := OLD.custom_per_km_rate_cup;

  RETURN NEW;
END;
$function$

;
CREATE OR REPLACE FUNCTION public.tg_vehicles_client_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status text;
BEGIN
  -- Admins, the service role, cron and SQL are not limited, nor is this
  -- function's own deactivation of older vehicles (below).
  IF auth.uid() IS NULL OR public.is_admin()
     OR coalesce(current_setting('app.vehicles_internal', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Un vehículo no se puede pasar a otra cuenta.',
        DETAIL = 'vehicle_owner_locked';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Para activar o desactivar un vehículo, escribe a soporte.',
        DETAIL = 'vehicle_active_locked';
    END IF;
  END IF;

  -- Locks the profile: the status read here holds until the end, and the
  -- change below serializes with any other write to it.
  SELECT dp.status::text INTO v_status
  FROM driver_profiles dp WHERE dp.id = NEW.driver_id
  FOR UPDATE;

  -- Not approved yet: the admin reviews the vehicle with the rest of the
  -- profile. A registration keeps a single active vehicle: a retried or redone
  -- onboarding replaces the vehicle it registered before.
  IF v_status IS NULL OR v_status IN ('pending_verification', 'under_review', 'rejected') THEN
    IF TG_OP = 'INSERT' AND NEW.is_active THEN
      PERFORM set_config('app.vehicles_internal', '1', true);
      UPDATE vehicles SET is_active = false
      WHERE driver_id = NEW.driver_id AND is_active AND id IS DISTINCT FROM NEW.id;
      PERFORM set_config('app.vehicles_internal', '', true);
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ya tienes un vehículo registrado. Para cambiarlo, edita el que tienes.',
      DETAIL = 'vehicle_add_after_approval';
  END IF;

  -- Only the type and the plate are reviewed; make, model, year, color,
  -- capacity, photo and cargo settings save as before. An inactive vehicle
  -- earns no rides (and a driver cannot activate one).
  IF NOT NEW.is_active
     OR (NEW.type IS NOT DISTINCT FROM OLD.type
         AND upper(regexp_replace(coalesce(NEW.plate_number, ''), '[^A-Za-z0-9]', '', 'g'))
           = upper(regexp_replace(coalesce(OLD.plate_number, ''), '[^A-Za-z0-9]', '', 'g'))) THEN
    RETURN NEW;
  END IF;

  IF v_status <> 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Tu cuenta está suspendida: para cambiar el tipo o la placa del vehículo, escribe a soporte.',
      DETAIL = 'vehicle_change_while_suspended';
  END IF;

  IF EXISTS (
    SELECT 1 FROM rides r
    WHERE r.driver_id = NEW.driver_id
      AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Termina el viaje en curso antes de cambiar el tipo o la placa del vehículo.',
      DETAIL = 'vehicle_change_during_ride';
  END IF;

  -- Back to review: tg_driver_profiles_protect_admin_fields lets this one
  -- UPDATE through (it reverts a driver's own status change otherwise).
  PERFORM set_config('app.vehicle_rereview', NEW.driver_id::text, true);
  UPDATE driver_profiles SET status = 'under_review', is_online = false
  WHERE id = NEW.driver_id;
  PERFORM set_config('app.vehicle_rereview', '', true);
  RETURN NEW;
END;
$function$

;
CREATE OR REPLACE FUNCTION public.tg_driver_documents_protect_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00672: ops staff inside ops_review_driver_document, on this document.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND NOT public._ops_acting_on(NEW.id) THEN
    IF TG_OP = 'INSERT' THEN
      -- 00650: the app uploads to driver-docs/<driver_id>/...; a row pointing
      -- anywhere else (another driver's license) would be reviewed as this
      -- driver's document.
      IF NEW.storage_path IS NULL
         OR left(NEW.storage_path, length('driver-docs/' || NEW.driver_id::text || '/'))
            <> 'driver-docs/' || NEW.driver_id::text || '/'
         OR position('..' IN NEW.storage_path) > 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001',
          MESSAGE = 'No se pudo guardar el documento. Vuelve a subirlo desde la app.',
          DETAIL = 'document_path_not_own';
      END IF;
      NEW.is_verified := false;
      NEW.verified_by := NULL;
      NEW.verified_at := NULL;
      NEW.rejection_reason := NULL;
      NEW.verification_notes := NULL;
      NEW.face_match_score := NULL;
      NEW.liveness_passed := NULL;
    ELSE
      NEW.is_verified := OLD.is_verified;
      NEW.verified_by := OLD.verified_by;
      NEW.verified_at := OLD.verified_at;
      NEW.rejection_reason := OLD.rejection_reason;
      NEW.verification_notes := OLD.verification_notes;
      NEW.face_match_score := OLD.face_match_score;
      NEW.liveness_passed := OLD.liveness_passed;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$

;
REVOKE ALL ON FUNCTION public.tg_vehicles_client_guard() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_driver_profiles_inactive_stays_offline BEFORE UPDATE OF is_online ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION tg_driver_profiles_inactive_stays_offline();
CREATE TRIGGER trg_driver_profiles_protect_admin_fields BEFORE UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION tg_driver_profiles_protect_admin_fields();
CREATE TRIGGER trg_driver_profiles_protect_insert BEFORE INSERT ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION tg_driver_profiles_protect_insert();
CREATE TRIGGER trg_driver_profiles_shift_intent BEFORE UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION tg_driver_profiles_shift_intent();
CREATE TRIGGER trg_driver_documents_protect_review BEFORE INSERT OR UPDATE ON public.driver_documents FOR EACH ROW EXECUTE FUNCTION tg_driver_documents_protect_review();
CREATE TRIGGER trg_vehicles_client_guard BEFORE INSERT OR UPDATE ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_client_guard();

-- The bodies are the ones prod runs (md5 recorded by 00650, 00672, 00686, 00669 and 00713).
DO $s0$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(f.fn || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('public.tg_driver_profiles_protect_admin_fields()', 'eb950c28105cc3066e433bebcca03322'),
    ('public.tg_vehicles_client_guard()', 'e73b942bf8f3cebb15de8cd8d2b46ae2'),
    ('public.tg_driver_documents_protect_review()', '3015acfbce7f98ede86d918fe0aa4a7e'),
    ('public._reclaim_released_ride(uuid)', '638c90286e1a40992a3e236014a0bf24'),
    ('public._vehicle_types_for_service(text)', '5299ab645064c495257109e7e53c6e4e')
  ) AS f(fn, want)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(f.fn)
  WHERE md5(p.prosrc) IS DISTINCT FROM f.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: a body is not prod''s: %', v_bad;
  END IF;
END
$s0$;

RESET ROLE;
-- Test data, loaded before the migration (the backfill reads it). Written as postgres without a JWT,
-- which every guard lets through, as in prod's migrations.
SET ROLE postgres;
INSERT INTO public.users (id, role, full_name, phone) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin', 'Ana Admin', '+5350000001'),
  ('a0000000-0000-4000-8000-000000000002', 'operator', 'Omar Operador', '+5350000002'),
  ('a0000000-0000-4000-8000-000000000003', 'customer', 'Pepa Pasajera', '+5350000003'),
  ('a0000000-0000-4000-8000-000000000004', 'marketing', 'Mara Marketing', '+5350000004'),
  ('a0000000-0000-4000-8000-000000000011', 'driver', 'Daniel Moto', '+5350000011'),
  ('a0000000-0000-4000-8000-000000000012', 'driver', 'Dora Triciclo', '+5350000012'),
  ('a0000000-0000-4000-8000-000000000013', 'customer', 'Dario Nuevo', '+5350000013'),
  ('a0000000-0000-4000-8000-000000000014', 'driver', 'Diego Auto', '+5350000014'),
  ('a0000000-0000-4000-8000-000000000015', 'driver', 'Delia Auto', '+5350000015'),
  ('a0000000-0000-4000-8000-000000000016', 'driver', 'Dino Confort', '+5350000016'),
  ('a0000000-0000-4000-8000-000000000017', 'driver', 'Dulce Suspendida', '+5350000017'),
  ('a0000000-0000-4000-8000-000000000018', 'driver', 'Duarte Relleno', '+5350000018'),
  ('a0000000-0000-4000-8000-000000000019', 'customer', 'Dana Sin Vehiculo', '+5350000019'),
  ('a0000000-0000-4000-8000-000000000020', 'driver', 'Doris Otra', '+5350000020'),
  ('a0000000-0000-4000-8000-000000000021', 'operator', 'Olga Operadora Conductora', '+5350000021'),
  ('a0000000-0000-4000-8000-000000000022', 'driver', 'Pía Piloto', '+5350000022');

INSERT INTO public.driver_profiles (id, user_id, status, approved_at) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000011', 'approved', now() - interval '60 days'),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000012', 'approved', now() - interval '50 days'),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000013', 'under_review', NULL),
  ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000014', 'approved', now() - interval '40 days'),
  ('b0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000015', 'approved', now() - interval '30 days'),
  ('b0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000016', 'approved', now() - interval '20 days'),
  ('b0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000017', 'suspended', now() - interval '90 days'),
  ('b0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000018', 'approved', now() - interval '10 days'),
  ('b0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000019', 'pending_verification', NULL),
  ('b0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000020', 'approved', now() - interval '5 days'),
  ('b0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000021', 'approved', now() - interval '5 days'),
  ('b0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000022', 'approved', now() - interval '5 days');

INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, created_at, updated_at) VALUES
  -- Daniel: his moto, and the moto of a redone onboarding (inactive).
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'moto', 'M481516', true, now() - interval '60 days', now() - interval '60 days'),
  ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'moto', 'M000001', false, now() - interval '61 days', now() - interval '60 days'),
  -- Dora: a triciclo with the form's example plate.
  ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', 'triciclo', 'X12345', true, now() - interval '50 days', now() - interval '50 days'),
  -- Dario, in review: a moto with the other example.
  ('c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000003', 'moto', 'P123456', true, now() - interval '2 days', now() - interval '2 days'),
  -- Diego and Delia: the same real plate in two accounts.
  ('c0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000004', 'auto', 'A372819', true, now() - interval '40 days', now() - interval '40 days'),
  ('c0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000005', 'auto', 'a-372 819', true, now() - interval '30 days', now() - interval '30 days'),
  -- Dino: a Confort.
  ('c0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000006', 'confort', 'C556071', true, now() - interval '20 days', now() - interval '20 days'),
  -- Dulce, suspended: a triciclo.
  ('c0000000-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000007', 'triciclo', 'T918273', true, now() - interval '90 days', now() - interval '90 days'),
  -- Duarte: an auto with a filler plate (an auto cannot be "Sin chapa").
  ('c0000000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000008', 'auto', 'P123456', true, now() - interval '10 days', now() - interval '10 days'),
  -- Doris: a moto.
  ('c0000000-0000-4000-8000-000000000010', 'b0000000-0000-4000-8000-000000000010', 'moto', 'B246813', true, now() - interval '5 days', now() - interval '5 days'),
  -- Olga (an operator who also drives): a moto.
  ('c0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000011', 'moto', 'O135792', true, now() - interval '5 days', now() - interval '5 days'),
  -- Pía, a Moto Deportiva pilot from before 00745: a Confort (00679 checked the moto only when she
  -- became a pilot). She is offline.
  ('c0000000-0000-4000-8000-000000000012', 'b0000000-0000-4000-8000-000000000012', 'confort', 'C778899', true, now() - interval '5 days', now() - interval '5 days');
INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('b0000000-0000-4000-8000-000000000012');

INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, mime_type) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'vehicle_photo', 'driver-docs/b0000000-0000-4000-8000-000000000001/vehicle_photo/1.jpg', 'image/jpeg'),
  ('e0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'national_id', 'driver-docs/b0000000-0000-4000-8000-000000000001/national_id/1.jpg', 'image/jpeg'),
  ('e0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000003', 'vehicle_registration', 'driver-docs/b0000000-0000-4000-8000-000000000003/vehicle_registration/1.jpg', 'image/jpeg'),
  ('e0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000001', 'drivers_license', 'driver-docs/b0000000-0000-4000-8000-000000000001/drivers_license/1.jpg', 'image/jpeg'),
  ('e0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000004', 'vehicle_photo', 'driver-docs/b0000000-0000-4000-8000-000000000004/vehicle_photo/1.jpg', 'image/jpeg'),
  ('e0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000004', 'vehicle_registration', 'driver-docs/b0000000-0000-4000-8000-000000000004/vehicle_registration/1.jpg', 'image/jpeg');

INSERT INTO public.platform_config (key, value) VALUES ('dead_driver_reclaim_window_min', '15');
RESET ROLE;
