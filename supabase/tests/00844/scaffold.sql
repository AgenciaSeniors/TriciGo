-- Scaffold of the 00844 rehearsal: the one of 00675 (users and the corporate tables with every live policy,
-- grant and helper) with 00675 and 00722 applied, plus what the message to the recipient, the public page
-- and the link of a ride read. The nine functions below are production's bodies of 2026-12-25 (run.sh
-- compares their md5). Copied from two migrations of the pilot that are in other PRs: business_pilot_accounts
-- (00840), which 00844 needs, and business_holds (00847), the table that makes a ride a shipment of the
-- pilot. net.http_post writes each SMS in public.sms instead of sending it. accept(), driver_leaves(), complete() and anonymize() are what accept_ride_v2, 00753,
-- complete_ride_and_pay and anonymize_old_rides write in the columns of the link, as their owner.
\ir ../00675/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
ALTER TABLE public.corporate_accounts ADD COLUMN allowed_service_types text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.rides ADD COLUMN service_type text NOT NULL DEFAULT 'moto_standard',
  ADD COLUMN ride_mode text NOT NULL DEFAULT 'passenger';
GRANT UPDATE ON public.rides TO authenticated;
GRANT ALL ON public.rides TO service_role;
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL REFERENCES public.users(id),
  action text NOT NULL, target_type text NOT NULL, target_id text NOT NULL,
  old_values jsonb, new_values jsonb, reason text, created_at timestamptz NOT NULL DEFAULT now());
\ir ../../migrations/00675_corporate_employee_write_policies.sql
\ir ../../migrations/00722_corporate_allowed_ride_kinds.sql
-- As the project has been since before 2026-10-30: a new table is born open to every client role, so
-- the REVOKE of the migration is what closes it.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
RESET SESSION AUTHORIZATION;

CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO PUBLIC;
CREATE SCHEMA net AUTHORIZATION tricigo_owner;

SET SESSION AUTHORIZATION tricigo_owner;
CREATE TABLE public.business_pilot_accounts (
  corporate_account_id uuid PRIMARY KEY REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  enrolled   boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.business_pilot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_pilot_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_pilot_accounts TO service_role;

ALTER TABLE public.users ADD COLUMN is_test boolean NOT NULL DEFAULT false, ADD COLUMN avatar_url text;
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), rating_avg numeric);
CREATE TABLE public.vehicles (id uuid PRIMARY KEY, driver_id uuid, make text, model text, color text, plate_number text, type text);
CREATE TABLE public.ride_disputes (ride_id uuid, opened_by uuid, status text);
ALTER TABLE public.rides
  ADD COLUMN driver_id uuid REFERENCES public.driver_profiles(id), ADD COLUMN vehicle_id uuid,
  ADD COLUMN share_token text, ADD COLUMN share_token_expires_at timestamptz, ADD COLUMN delivery_recipient_notified_at timestamptz,
  ADD COLUMN estimated_duration_s integer NOT NULL DEFAULT 600,
  ADD COLUMN pickup_lat double precision, ADD COLUMN pickup_lng double precision, ADD COLUMN pickup_address text,
  ADD COLUMN dropoff_lat double precision, ADD COLUMN dropoff_lng double precision, ADD COLUMN dropoff_address text,
  ADD COLUMN accepted_at timestamptz, ADD COLUMN pickup_at timestamptz, ADD COLUMN arrived_at_destination_at timestamptz,
  ADD COLUMN completed_at timestamptz, ADD COLUMN canceled_at timestamptz;
CREATE UNIQUE INDEX idx_rides_share_token ON public.rides (share_token) WHERE share_token IS NOT NULL;
-- Production's policies for a rider and a driver (00001).
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.driver_profiles TO authenticated;
CREATE POLICY r_select ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()) OR is_admin()
  OR driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())));
CREATE POLICY r_update ON public.rides FOR UPDATE USING (customer_id = (SELECT auth.uid()) OR is_admin()
  OR driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())));
CREATE TABLE public.delivery_details (ride_id uuid NOT NULL REFERENCES public.rides(id), recipient_name text, recipient_phone text,
  delivery_otp text, package_description text, package_category text, pickup_photo_url text, delivery_photo_url text);
CREATE TABLE public.rpc_attempt_log (id bigserial PRIMARY KEY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rate_limits (key text, window_start timestamptz, count integer, PRIMARY KEY (key, window_start));
CREATE TABLE public.cron_http_calls (request_id bigint PRIMARY KEY, jobname text NOT NULL, url text NOT NULL, called_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.business_holds (
  ride_id              uuid PRIMARY KEY REFERENCES public.rides(id),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  amount_cup           integer NOT NULL CHECK (amount_cup > 0),
  anchor_usd_cents     numeric NOT NULL CHECK (anchor_usd_cents >= 0),
  unbacked_cup         integer NOT NULL CHECK (unbacked_cup >= 0),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  CHECK ((status = 'active') = (closed_at IS NULL))
);

CREATE TABLE public.sms (id bigserial PRIMARY KEY, phone text, text text, event text, job text);
-- rehearsal.no_key: the vault has no service key. rehearsal.http_down: the queue fails for one of the texts.
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS
  $f$ SELECT CASE WHEN current_setting('rehearsal.no_key', true) = '1' THEN NULL ELSE 'test-service-key' END $f$;
CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
  RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE v_id bigint;
BEGIN
  IF body->>'event_type' = current_setting('rehearsal.http_down', true) THEN RAISE EXCEPTION 'the queue is down'; END IF;
  IF url NOT LIKE '%/functions/v1/send-sms' OR headers->>'apikey' <> 'test-service-key' THEN RAISE EXCEPTION 'not a call to send-sms'; END IF;
  INSERT INTO public.sms (phone, text, event) VALUES (body->>'phone', body->>'body', body->>'event_type') RETURNING id INTO v_id;
  RETURN v_id;
END $f$;

CREATE OR REPLACE FUNCTION public.get_public_delivery_by_token(p_token text)
 RETURNS TABLE(ride_id uuid, status text, pickup_lat double precision, pickup_lng double precision, pickup_address text, dropoff_lat double precision, dropoff_lng double precision, dropoff_address text, accepted_at timestamp with time zone, pickup_at timestamp with time zone, arrived_at_destination_at timestamp with time zone, completed_at timestamp with time zone, canceled_at timestamp with time zone, estimated_duration_s integer, customer_first_name text, recipient_first_name text, driver_first_name text, driver_avatar_url text, driver_rating numeric, vehicle_make text, vehicle_model text, vehicle_color text, vehicle_plate text, vehicle_type text, package_description text, package_category text, pickup_photo_url text, delivery_photo_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT r.id, r.status::text, r.pickup_lat, r.pickup_lng, r.pickup_address,
    r.dropoff_lat, r.dropoff_lng, r.dropoff_address,
    r.accepted_at, r.pickup_at, r.arrived_at_destination_at,
    r.completed_at, r.canceled_at, r.estimated_duration_s,
    split_part(COALESCE(uc.full_name, ''), ' ', 1),
    split_part(COALESCE(dd.recipient_name, ''), ' ', 1),
    split_part(COALESCE(ud.full_name, ''), ' ', 1),
    ud.avatar_url, dp.rating_avg,
    v.make, v.model, v.color, v.plate_number, v.type::text,
    dd.package_description, dd.package_category::text,
    dd.pickup_photo_url, dd.delivery_photo_url
  FROM rides r
  LEFT JOIN users uc ON uc.id = r.customer_id
  LEFT JOIN delivery_details dd ON dd.ride_id = r.id
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  LEFT JOIN users ud ON ud.id = dp.user_id
  LEFT JOIN vehicles v ON v.id = r.vehicle_id
  WHERE r.share_token = p_token AND r.ride_mode = 'cargo'
    AND (r.share_token_expires_at IS NULL OR r.share_token_expires_at > NOW())
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.check_rate_limit(p_key text, p_max_requests integer, p_window_seconds integer)
RETURNS TABLE(allowed boolean, current_count integer, reset_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $function$
DECLARE
  v_window_start TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  v_window_start := to_timestamp(
    floor(EXTRACT(EPOCH FROM NOW()) / p_window_seconds) * p_window_seconds
  );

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
$function$;

CREATE OR REPLACE FUNCTION public._third_party_person_name(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
$function$;

CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $f$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$f$;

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

CREATE OR REPLACE FUNCTION public.generate_share_token_on_accept()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.status = 'accepted' AND OLD.status = 'searching' AND NEW.share_token IS NULL THEN
    NEW.share_token := encode(extensions.gen_random_bytes(12), 'hex');
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_share_token_expiry()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.status IN ('completed', 'canceled', 'disputed')
     AND (OLD.status IS NULL OR OLD.status NOT IN ('completed', 'canceled', 'disputed'))
     AND NEW.share_token IS NOT NULL
     AND NEW.share_token_expires_at IS NULL
  THEN
    NEW.share_token_expires_at := NOW() + INTERVAL '48 hours';
  END IF;
  RETURN NEW;
END;
$$;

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

CREATE FUNCTION public.notify_delivery_recipient_on_accept()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_service_key TEXT;
  v_headers JSONB;
  v_body TEXT;
  v_share_token TEXT;
  v_recipient_phone TEXT;
  v_recipient_first TEXT;
  v_customer_first TEXT;
  v_eta_s INTEGER;
  v_eta_label TEXT;
  v_claimed_rows INTEGER;
  v_otp TEXT;
BEGIN
  IF NEW.ride_mode <> 'cargo' OR NEW.status <> 'accepted' OR OLD.status = 'accepted' THEN
    RETURN NEW;
  END IF;

  UPDATE rides
  SET delivery_recipient_notified_at = NOW()
  WHERE id = NEW.id
    AND delivery_recipient_notified_at IS NULL
  RETURNING share_token, estimated_duration_s
  INTO v_share_token, v_eta_s;

  GET DIAGNOSTICS v_claimed_rows = ROW_COUNT;
  IF v_claimed_rows = 0 OR v_share_token IS NULL THEN
    RETURN NEW;
  END IF;

  -- 00718: the names reach a third party. First word only, letters only
  -- (_third_party_person_name, 00635): the recipient's is typed by the sender.
  SELECT dd.recipient_phone,
         split_part(COALESCE(public._third_party_person_name(dd.recipient_name), ''), ' ', 1),
         split_part(COALESCE(public._third_party_person_name(u.full_name), ''), ' ', 1),
         dd.delivery_otp
  INTO v_recipient_phone, v_recipient_first, v_customer_first, v_otp
  FROM delivery_details dd
  LEFT JOIN users u ON u.id = NEW.customer_id
  WHERE dd.ride_id = NEW.id
  LIMIT 1;

  IF v_recipient_phone IS NULL OR v_recipient_phone = '' THEN
    RETURN NEW;
  END IF;

  -- 00718 (TG-9 point 13): a delivery from a test account never texts its
  -- recipient: the tester types the number, and it can be anyone's.
  IF EXISTS (SELECT 1 FROM public.users tu WHERE tu.id = NEW.customer_id AND tu.is_test) THEN
    PERFORM public.log_rpc_attempt('notify_delivery_recipient_on_accept', NEW.customer_id, NEW.id, 'skipped_test_sender', NULL);
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RAISE WARNING '[notify_recipient] service_role_key missing — skipping send-sms for ride %', NEW.id;
    RETURN NEW;
  END IF;

  v_eta_label := CASE
    WHEN v_eta_s IS NOT NULL AND v_eta_s > 0 THEN '~' || CEIL(v_eta_s / 60.0)::text || ' min'
    ELSE NULL
  END;

  v_body := COALESCE(NULLIF(v_recipient_first, ''), 'Hola') || ', ' ||
            COALESCE(NULLIF(v_customer_first, ''), 'un contacto') ||
            ' te envia un paquete via TriciGo.' ||
            CASE WHEN v_eta_label IS NOT NULL THEN ' ETA ' || v_eta_label || '.' ELSE '' END ||
            ' Sigue tu envio: https://tricigo.com/track/share/' || v_share_token ||
            CASE WHEN v_otp IS NOT NULL AND v_otp <> '' THEN ' Codigo para recibir: ' || v_otp ELSE '' END;

  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey', v_service_key
  );

  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
    headers := v_headers,
    body := jsonb_build_object(
      'phone', v_recipient_phone,
      'body', v_body,
      'ride_id', NEW.id::text,
      'event_type', 'delivery_recipient_notify'
    )
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_recipient] exception for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

-- Their search_path in production.
ALTER FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) SET search_path TO 'public', 'pg_catalog';
ALTER FUNCTION public.generate_share_token_on_accept() SET search_path TO 'public', 'extensions', 'pg_catalog';
GRANT EXECUTE ON FUNCTION public.get_public_delivery_by_token(text) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer), public.log_rpc_attempt(text, uuid, uuid, text, jsonb),
  public.cron_http_post(text, text, jsonb, jsonb, integer), public._third_party_person_name(text) FROM PUBLIC, anon, authenticated;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
CREATE TRIGGER trg_set_share_token_expiry BEFORE UPDATE OF status ON public.rides FOR EACH ROW EXECUTE FUNCTION public.set_share_token_expiry();
CREATE TRIGGER trg_share_token_on_accept BEFORE UPDATE ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'accepted' AND OLD.status = 'searching') EXECUTE FUNCTION public.generate_share_token_on_accept();
CREATE TRIGGER trg_notify_delivery_recipient AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'accepted' AND OLD.status = 'searching' AND NEW.ride_mode = 'cargo') EXECUTE FUNCTION public.notify_delivery_recipient_on_accept();

CREATE FUNCTION public.accept(p_ride uuid, p_driver uuid DEFAULT 'd1d1d1d1-0000-4000-8000-000000000001') RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET status = 'accepted', driver_id = p_driver, accepted_at = now() WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.driver_leaves(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET status = 'searching', driver_id = NULL, accepted_at = NULL WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.complete(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET status = 'completed', completed_at = now(), share_token = encode(extensions.gen_random_bytes(12), 'hex')
      WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.anonymize(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET share_token = NULL, pickup_address = 'ANONYMIZED' WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.texts() RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ SELECT string_agg(text, ' // ' ORDER BY id) FROM public.sms $f$;
CREATE FUNCTION public.token(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ SELECT share_token FROM public.rides WHERE id = p_ride $f$;

-- Company A (Ana's, with Beto and Cora) is in the pilot; B (Dani's) is an ordinary one.
INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled) VALUES ('aaaaaaaa-0000-4000-8000-00000000000a', true);
UPDATE public.users SET full_name = 'Cora Mesa', is_test = false WHERE id = 'c0000000-0000-4000-8000-000000000003';
UPDATE public.users SET is_test = true WHERE id = 'b0000000-0000-4000-8000-000000000002';
INSERT INTO public.users (id, full_name) VALUES ('11110000-0000-4000-8000-000000000001', 'Raúl Conductor'), ('11110000-0000-4000-8000-000000000002', 'Otro Conductor');
INSERT INTO public.driver_profiles (id, user_id, rating_avg) VALUES
  ('d1d1d1d1-0000-4000-8000-000000000001', '11110000-0000-4000-8000-000000000001', 4.8),
  ('d1d1d1d1-0000-4000-8000-000000000002', '11110000-0000-4000-8000-000000000002', 4.7);
-- 1: a shipment of the pilot, by Cora. 2: a delivery of the same company with no hold. 3: Cora's own delivery.
-- 4: a shipment by Beto, a test account. 5: Cora's own ride. The gate of a company's rides is off for these rows.
ALTER TABLE public.rides DISABLE TRIGGER trg_rides_validate_corporate;
INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, ride_mode, pickup_address, dropoff_address, estimated_fare_cup, estimated_fare_trc) VALUES
  ('99999999-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003', NULL, 'cash', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000003', NULL, 'cash', 'passenger', 'Obispo 55', 'Línea 12', 3000, 3000);
ALTER TABLE public.rides ENABLE TRIGGER trg_rides_validate_corporate;
INSERT INTO public.delivery_details (ride_id, recipient_name, recipient_phone, delivery_otp, package_description)
  SELECT id, 'Yanet Ruiz', '+5352223344', '4821', 'Una pizza' FROM public.rides WHERE ride_mode = 'cargo';
INSERT INTO public.business_holds (ride_id, corporate_account_id, amount_cup, anchor_usd_cents, unbacked_cup)
  SELECT id, corporate_account_id, 3000, 300, 0 FROM public.rides WHERE id IN ('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-000000000004');
RESET SESSION AUTHORIZATION;
