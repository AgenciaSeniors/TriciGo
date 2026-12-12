-- Scaffold of the rehearsal of migration 00743. The functions are the production bodies, read on
-- 2026-12-10 (the last block checks every md5): the two ride notices to trusted contacts, the SOS
-- one, the status SMS of notify_ride_status_sms, handle_new_user, the phone trigger of users, check_rate_limit, log_rpc_attempt and the two
-- helpers. The tables have only the columns those functions use. net.http_post records each SMS or
-- e-mail in net._calls instead of sending it.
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
CREATE SCHEMA net AUTHORIZATION postgres;
CREATE SCHEMA auth AUTHORIZATION postgres;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM (
  'searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  phone text UNIQUE,
  phone_confirmed_at timestamptz,
  email text,
  raw_user_meta_data jsonb
);
CREATE TABLE public.users (
  id uuid PRIMARY KEY, phone text, full_name text, email text, role text,
  sms_notifications_enabled boolean DEFAULT true
);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid,
  driver_id uuid,
  canceled_by uuid,
  status public.ride_status NOT NULL DEFAULT 'searching',
  ride_mode text NOT NULL DEFAULT 'passenger',
  share_token text DEFAULT 'tok'
);
CREATE TABLE public.delivery_details (ride_id uuid PRIMARY KEY, client_accompanies boolean DEFAULT false);
CREATE TABLE public.trusted_contacts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  auto_share boolean DEFAULT true,
  is_emergency boolean DEFAULT false
);
CREATE TABLE public.incident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text NOT NULL, reported_by uuid, ride_id uuid);
CREATE TABLE public.rate_limits (
  key text NOT NULL, window_start timestamptz NOT NULL, count integer NOT NULL DEFAULT 1, PRIMARY KEY (key, window_start));
CREATE TABLE public.rpc_attempt_log (
  id bigserial PRIMARY KEY, rpc_name text, caller_uid uuid, target_id uuid, outcome text, metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now());
-- A client may update its rides here, so a case can fire the triggers as authenticated.
GRANT SELECT, UPDATE ON public.rides TO authenticated;

CREATE TABLE net._calls (id bigserial PRIMARY KEY, url text, body jsonb);
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint
LANGUAGE sql AS $f$ INSERT INTO net._calls (url, body) VALUES (url, body) RETURNING id $f$;

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'rehearsal-key'::text $f$;
CREATE FUNCTION public._trusted_contact_email_allowed(p_rider_id uuid, p_email text) RETURNS boolean
LANGUAGE sql AS $f$ SELECT true $f$;
-- The driver of every ride here is the account ...a1.
CREATE FUNCTION public.get_driver_user_id(p_driver_id uuid) RETURNS uuid
LANGUAGE sql AS $f$ SELECT '00000000-0000-0000-0000-0000000000a1'::uuid $f$;
CREATE FUNCTION public.can_send_sms(p_user_id uuid, p_max_per_hour integer DEFAULT 5) RETURNS boolean
LANGUAGE sql AS $f$ SELECT true $f$;

CREATE OR REPLACE FUNCTION public._normalize_cuban_phone(p_phone text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_digits text;
BEGIN
  IF p_phone IS NULL THEN
    RETURN NULL;
  END IF;
  v_digits := regexp_replace(p_phone, '\D', '', 'g');
  -- Bare local mobile: 8 digits starting with 5 (legacy) or 6 (new 63/64)
  IF v_digits ~ '^[56]\d{7}$' THEN
    RETURN '+53' || v_digits;
  -- With country code, no +: 53 followed by the 8-digit subscriber number
  ELSIF v_digits ~ '^53\d{8}$' THEN
    RETURN '+' || v_digits;
  END IF;
  RETURN p_phone;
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

CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $f$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$f$;

CREATE OR REPLACE FUNCTION public.tg_users_normalize_phone()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.phone IS NOT NULL AND NEW.phone <> '' THEN
    NEW.phone := public._normalize_cuban_phone(NEW.phone);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO public.users (id, phone, full_name, email, role)
  VALUES (
    NEW.id,
    NULLIF(NEW.phone, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    CASE WHEN NEW.email ~* '^phone_\d+@tricigo\.app$' THEN NULL ELSE NEW.email END,
    'customer'
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_trusted_contacts_on_accept()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_contact RECORD; v_rider_name TEXT; v_share_url TEXT; v_sms_body TEXT; v_payload JSONB;
  v_service_key TEXT; v_headers JSONB;
BEGIN
  IF NEW.status <> 'accepted' OR OLD.status <> 'searching' THEN RETURN NEW; END IF;
  IF NEW.share_token IS NULL THEN RETURN NEW; END IF;
  -- 00704: on a delivery the contacts hear only when the sender rides along (QA R9-05).
  IF NEW.ride_mode = 'cargo' AND NOT EXISTS (
    SELECT 1 FROM public.delivery_details dd WHERE dd.ride_id = NEW.id AND dd.client_accompanies
  ) THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;

  SELECT public._third_party_person_name(full_name) INTO v_rider_name FROM users WHERE id = NEW.customer_id;
  v_share_url := 'https://tricigo.com/track/share/' || NEW.share_token;
  v_headers := jsonb_build_object('Content-Type','application/json','apikey',v_service_key,'Authorization','Bearer '||v_service_key);

  FOR v_contact IN
    SELECT tc.name AS contact_name,
           tc.email AS contact_email,
           public._normalize_cuban_phone(tc.phone) AS contact_phone
    FROM trusted_contacts tc
    WHERE tc.user_id = NEW.customer_id AND tc.auto_share = true
  LOOP
    IF v_contact.contact_email IS NOT NULL AND v_contact.contact_email <> '' THEN
      -- 00635: the rider types this address and nobody can prove it; cap what this
      -- rider's notices send to one inbox in a day.
      CONTINUE WHEN NOT public._trusted_contact_email_allowed(NEW.customer_id, v_contact.contact_email);
      v_payload := jsonb_build_object(
        'template', 'trusted_contact_ride_started',
        'recipient_email', v_contact.contact_email,
        'data', jsonb_build_object(
          'contact_name', COALESCE(public._third_party_person_name(v_contact.contact_name), ''),
          'rider_name', COALESCE(v_rider_name, 'Alguien'),
          'share_url', v_share_url
        )
      );
      PERFORM net.http_post(
        url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
        headers := v_headers,
        body := v_payload
      );
    ELSE
      v_sms_body := COALESCE(v_rider_name, 'Alguien') || ' ha iniciado un viaje con TriciGo. Sigue en tiempo real: ' || v_share_url;
      v_payload := jsonb_build_object(
        'user_id', NEW.customer_id::text,
        'phone', v_contact.contact_phone,
        'body', v_sms_body,
        'ride_id', NEW.id::text,
        'event_type', 'trusted_contact_share'
      );
      PERFORM net.http_post(
        url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
        headers := v_headers,
        body := v_payload
      );
    END IF;
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_trusted_contacts_on_accept] dispatch FAILED for ride % (customer %): % %',
    NEW.id, NEW.customer_id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_trusted_contacts_on_complete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_contact RECORD; v_rider_name TEXT; v_sms_body TEXT; v_payload JSONB;
  v_service_key TEXT; v_headers JSONB;
BEGIN
  IF NEW.status <> 'completed' OR OLD.status = 'completed' THEN RETURN NEW; END IF;
  -- 00704: on a delivery the contacts hear only when the sender rides along (QA R9-05).
  IF NEW.ride_mode = 'cargo' AND NOT EXISTS (
    SELECT 1 FROM public.delivery_details dd WHERE dd.ride_id = NEW.id AND dd.client_accompanies
  ) THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;

  SELECT public._third_party_person_name(full_name) INTO v_rider_name FROM users WHERE id = NEW.customer_id;
  v_headers := jsonb_build_object('Content-Type','application/json','apikey',v_service_key,'Authorization','Bearer '||v_service_key);

  FOR v_contact IN
    SELECT tc.name AS contact_name,
           tc.email AS contact_email,
           public._normalize_cuban_phone(tc.phone) AS contact_phone
    FROM trusted_contacts tc
    WHERE tc.user_id = NEW.customer_id AND tc.auto_share = true
  LOOP
    IF v_contact.contact_email IS NOT NULL AND v_contact.contact_email <> '' THEN
      -- 00635: the rider types this address and nobody can prove it; cap what this
      -- rider's notices send to one inbox in a day.
      CONTINUE WHEN NOT public._trusted_contact_email_allowed(NEW.customer_id, v_contact.contact_email);
      v_payload := jsonb_build_object(
        'template', 'trusted_contact_ride_completed',
        'recipient_email', v_contact.contact_email,
        'data', jsonb_build_object(
          'contact_name', COALESCE(public._third_party_person_name(v_contact.contact_name), ''),
          'rider_name', COALESCE(v_rider_name, 'Tu contacto')
        )
      );
      PERFORM net.http_post(
        url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
        headers := v_headers,
        body := v_payload
      );
    ELSE
      v_sms_body := '✅ ' || COALESCE(v_rider_name, 'Tu contacto') || ' llegó a su destino de forma segura. — TriciGo';
      v_payload := jsonb_build_object(
        'user_id', NEW.customer_id::text,
        'phone', v_contact.contact_phone,
        'body', v_sms_body,
        'ride_id', NEW.id::text,
        'event_type', 'trip_completed_safe'
      );
      PERFORM net.http_post(
        url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
        headers := v_headers,
        body := v_payload
      );
    END IF;
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_trusted_contacts_on_complete] dispatch FAILED for ride % (customer %): % %',
    NEW.id, NEW.customer_id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_trusted_contacts_on_sos()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_contact RECORD;
  v_reporter_name TEXT;
  v_share_url TEXT;
  v_sms_body TEXT;
  v_payload JSONB;
  v_service_key TEXT;
  v_share_token TEXT;
  v_allowed BOOLEAN;
BEGIN
  IF NEW.type <> 'sos' THEN
    RETURN NEW;
  END IF;

  SELECT allowed INTO v_allowed FROM check_rate_limit('sos:' || NEW.reported_by::text, 1, 60);
  IF NOT COALESCE(v_allowed, true) THEN
    RAISE WARNING '[notify_trusted_contacts_on_sos] throttled SOS fan-out for user % (incident %)', NEW.reported_by, NEW.id;
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  SELECT full_name INTO v_reporter_name FROM users WHERE id = NEW.reported_by;

  IF NEW.ride_id IS NOT NULL THEN
    SELECT share_token INTO v_share_token FROM rides WHERE id = NEW.ride_id;
  END IF;

  IF v_share_token IS NOT NULL THEN
    v_share_url := 'https://tricigo.com/track/share/' || v_share_token;
  ELSE
    v_share_url := '';
  END IF;

  FOR v_contact IN
    SELECT DISTINCT tc.name AS contact_name,
           public._normalize_cuban_phone(tc.phone) AS contact_phone
    FROM trusted_contacts tc
    WHERE tc.user_id = NEW.reported_by
      AND (tc.auto_share = true OR tc.is_emergency = true)
  LOOP
    -- No leading emoji: carriers filter emoji-led alert SMS (verified via DLR-vs-handset A/B).
    v_sms_body := 'ALERTA SOS · TriciGo: ' ||
                  COALESCE(v_reporter_name, 'Un contacto tuyo') ||
                  ' activó el botón de emergencia.' ||
                  CASE WHEN v_share_url <> '' THEN ' Síguelo en: ' || v_share_url ELSE '' END ||
                  ' Llama al 106 si es urgente.';

    v_payload := jsonb_build_object(
      'user_id', NEW.reported_by::text,
      'phone', v_contact.contact_phone,
      'body', v_sms_body,
      'ride_id', NEW.ride_id,
      'incident_id', NEW.id::text,
      'event_type', 'sos_alert'
    );

    PERFORM net.http_post(
      url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', v_service_key,
        'Authorization', 'Bearer ' || v_service_key
      ),
      body := v_payload
    );
  END LOOP;

  RETURN NEW;

EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_trusted_contacts_on_sos] SOS dispatch FAILED for incident % (user %): % %',
    NEW.id, NEW.reported_by, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;


CREATE OR REPLACE FUNCTION public.notify_ride_status_sms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_recipient_id UUID; v_phone TEXT; v_sms_enabled BOOLEAN;
  v_body TEXT; v_event_type TEXT; v_payload JSONB;
  v_service_key TEXT; v_headers JSONB;
BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  CASE NEW.status
    WHEN 'accepted' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Un conductor acepto tu viaje.'; v_event_type := 'accepted';
    WHEN 'arrived_at_pickup' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu conductor llego al punto de recogida.'; v_event_type := 'arrived_at_pickup';
    -- 00704: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
    WHEN 'completed' THEN v_recipient_id := NEW.customer_id; v_body := CASE WHEN COALESCE(NEW.ride_mode, '') = 'cargo' THEN 'TriciGo: Tu paquete fue entregado. Gracias!' ELSE 'TriciGo: Viaje completado. Gracias!' END; v_event_type := 'completed';
    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id); v_body := 'TriciGo: El pasajero cancelo el viaje.'; v_event_type := 'canceled_by_rider';
        ELSE RETURN NEW; END IF;
      ELSE
        v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu viaje fue cancelado.'; v_event_type := 'canceled_by_driver';
      END IF;
    ELSE RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
  SELECT phone, sms_notifications_enabled INTO v_phone, v_sms_enabled FROM users WHERE id = v_recipient_id;
  IF v_phone IS NULL OR NOT v_sms_enabled THEN RETURN NEW; END IF;
  IF NOT can_send_sms(v_recipient_id) THEN RETURN NEW; END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;

  v_headers := jsonb_build_object('Content-Type','application/json','apikey',v_service_key,'Authorization','Bearer '||v_service_key);
  v_payload := jsonb_build_object('user_id',v_recipient_id::text,'phone',v_phone,'body',v_body,'ride_id',NEW.id::text,'event_type',v_event_type);

  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
    headers := v_headers, body := v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END; $function$;

-- As in production: no client executes these.
REVOKE ALL ON FUNCTION public.handle_new_user(), public.notify_trusted_contacts_on_accept(),
  public.notify_trusted_contacts_on_complete(), public.notify_trusted_contacts_on_sos(), public.notify_ride_status_sms() FROM PUBLIC;

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
CREATE TRIGGER tg_users_normalize_phone BEFORE INSERT OR UPDATE OF phone ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.tg_users_normalize_phone();
CREATE TRIGGER trg_notify_trusted_contacts AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (((new.status = 'accepted'::public.ride_status) AND (old.status = 'searching'::public.ride_status)))
  EXECUTE FUNCTION public.notify_trusted_contacts_on_accept();
CREATE TRIGGER trg_notify_trusted_contacts_complete AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (((new.status = 'completed'::public.ride_status) AND (old.status <> 'completed'::public.ride_status)))
  EXECUTE FUNCTION public.notify_trusted_contacts_on_complete();
CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.notify_ride_status_sms();
CREATE TRIGGER incident_reports_notify_sos AFTER INSERT ON public.incident_reports
  FOR EACH ROW EXECUTE FUNCTION public.notify_trusted_contacts_on_sos();

-- Accounts that exist when the migration runs. Signing up leaves users.phone as GoTrue has it.
INSERT INTO auth.users (id, phone, phone_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000b1', '12025550140', now()),  -- from abroad: gets its "+"
  ('00000000-0000-0000-0000-0000000000b2', '12025550141', NULL),   -- never confirmed: stays
  ('00000000-0000-0000-0000-0000000000b3', '12025550142', now()),  -- users.phone has another number: stays
  ('00000000-0000-0000-0000-0000000000b4', '5355550111', now());   -- Cuban: it already had its "+"
UPDATE public.users SET phone = '12025550199' WHERE id = '00000000-0000-0000-0000-0000000000b3';
RESET ROLE;

-- The bodies must be the production ones byte for byte, or the rehearsal proves nothing.
DO $check$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(w.name || ' ' || COALESCE(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('_normalize_cuban_phone', '9f5227a3c108fa42f6aacdf01fb0ad86'),
    ('_third_party_person_name', '5cf3955820fc9db845f8831fb791fc22'),
    ('check_rate_limit', '5a2e61635bf60849be2e5ca41cbd9889'),
    ('log_rpc_attempt', '0a902c34a1148dac5686403a7c941bc0'),
    ('tg_users_normalize_phone', 'c0491b42cf36767c3911fb8a3fda9f04'),
    ('handle_new_user', 'c42fa89f6155a50a1cc4198255dd9d77'),
    ('notify_trusted_contacts_on_accept', '0b637c1b98647db4fa5282bdfc23bf0a'),
    ('notify_trusted_contacts_on_complete', '57f54421394181c9cc17bb90c02cb75d'),
    ('notify_trusted_contacts_on_sos', 'b7cfe2656fe4503faee0987d65f089f3'),
    ('notify_ride_status_sms', '4e293aec7d8247a2eff0ff1b2e0d9344')
  ) AS w(name, want)
  LEFT JOIN pg_proc p ON p.proname = w.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM w.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: not the production body: %', v_bad;
  END IF;
END
$check$;
