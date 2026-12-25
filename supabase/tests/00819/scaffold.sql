-- Scaffold of the rehearsal of migration 00819. The bodies are the production ones, read on
-- 2026-12-23 (the last block checks every md5): the status SMS, the SMS to who receives a package,
-- the ones to trusted contacts when a ride is accepted and completed, the SOS one, and the helpers
-- they call. The tables have only the columns those functions use. net.http_post records each SMS
-- or e-mail in net._calls instead of sending it.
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

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM (
  'searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (
  id uuid PRIMARY KEY, phone text, full_name text,
  sms_notifications_enabled boolean DEFAULT true, is_test boolean NOT NULL DEFAULT false
);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid,
  driver_id uuid,
  canceled_by uuid,
  status public.ride_status NOT NULL DEFAULT 'searching',
  ride_mode text NOT NULL DEFAULT 'passenger',
  requester_rides_along boolean NOT NULL DEFAULT true,
  estimated_duration_s integer DEFAULT 1500,
  delivery_recipient_notified_at timestamptz,
  -- As long as a real one (24 hex characters): the length of the SMS depends on it.
  share_token text DEFAULT repeat('ab', 12)
);
CREATE TABLE public.delivery_details (
  ride_id uuid PRIMARY KEY, client_accompanies boolean DEFAULT false,
  recipient_phone text, recipient_name text, delivery_otp text);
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

CREATE FUNCTION public._sms_abroad_allowed(p_kind text, p_phone text, p_user_id uuid, p_ride_id uuid, p_event text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  v_number  text := regexp_replace(COALESCE(p_phone, ''), '[^0-9+]', '', 'g');
  v_key     text;
  v_allowed boolean;
  v_reason  jsonb := jsonb_build_object('reason', 'abroad_daily_cap');
BEGIN
  -- A Cuban number, mobile or landline, with or without its country code (the rule of send-sms).
  IF v_number ~ '^[+]53' OR v_number ~ '^(53)?[2-7][0-9]{7}$' THEN
    RETURN true;
  END IF;

  v_key := CASE p_kind
    WHEN 'trusted_contact' THEN 'trusted-contact-sms:abroad'
    WHEN 'ride_status' THEN 'ride-status-sms:abroad'
  END;
  IF v_key IS NULL THEN
    v_allowed := false;
    v_reason := jsonb_build_object('reason', 'unknown_kind');
  ELSE
    BEGIN
      SELECT r.allowed INTO v_allowed FROM public.check_rate_limit(v_key, 20, 86400) r;
    EXCEPTION WHEN OTHERS THEN
      v_allowed := false;
      v_reason := jsonb_build_object('reason', 'limiter_error', 'sqlstate', SQLSTATE);
    END;
  END IF;
  IF v_allowed THEN
    RETURN true;
  END IF;

  PERFORM public.log_rpc_attempt(COALESCE(p_kind, 'unknown') || '_sms', p_user_id, p_ride_id, 'held_back',
    v_reason || jsonb_build_object('event', p_event));
  RETURN false;
END;
$function$;

CREATE FUNCTION public.notify_ride_status_sms()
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
  -- 00743: at most 20 of these SMS a day go outside Cuba, all accounts together (TG-130).
  IF NOT public._sms_abroad_allowed('ride_status', v_phone, v_recipient_id, NEW.id, v_event_type) THEN RETURN NEW; END IF;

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

CREATE FUNCTION public.notify_trusted_contacts_on_accept()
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
  IF NOT NEW.requester_rides_along THEN RETURN NEW; END IF;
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
      -- 00743: at most 20 of these SMS a day go outside Cuba, all riders together (TG-130). SOS has no cap.
      CONTINUE WHEN NOT public._sms_abroad_allowed('trusted_contact', v_contact.contact_phone, NEW.customer_id, NEW.id, 'trusted_contact_share');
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

CREATE FUNCTION public.notify_trusted_contacts_on_complete()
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
  IF NOT NEW.requester_rides_along THEN RETURN NEW; END IF;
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
      -- 00743: at most 20 of these SMS a day go outside Cuba, all riders together (TG-130). SOS has no cap.
      CONTINUE WHEN NOT public._sms_abroad_allowed('trusted_contact', v_contact.contact_phone, NEW.customer_id, NEW.id, 'trip_completed_safe');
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

CREATE FUNCTION public.notify_trusted_contacts_on_sos()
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

  IF NEW.ride_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.rides r WHERE r.id = NEW.ride_id
      AND r.customer_id = NEW.reported_by AND NOT r.requester_rides_along
  ) THEN RETURN NEW; END IF;

  SELECT allowed INTO v_allowed FROM check_rate_limit('sos:' || NEW.reported_by::text, 1, 60);
  IF NOT COALESCE(v_allowed, true) THEN
    RAISE WARNING '[notify_trusted_contacts_on_sos] throttled SOS fan-out for user % (incident %)', NEW.reported_by, NEW.id;
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  -- 00715: first name and initial, letters only, as every other SMS to a third party (TG-51).
  SELECT public._third_party_person_name(full_name) INTO v_reporter_name FROM users WHERE id = NEW.reported_by;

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

-- As in production: no client executes these.
REVOKE ALL ON FUNCTION public.notify_ride_status_sms(), public.notify_delivery_recipient_on_accept(),
  public.notify_trusted_contacts_on_accept(), public.notify_trusted_contacts_on_complete(),
  public.notify_trusted_contacts_on_sos() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_ride_status_sms(), public.notify_delivery_recipient_on_accept(),
  public.notify_trusted_contacts_on_accept(), public.notify_trusted_contacts_on_complete(),
  public.notify_trusted_contacts_on_sos() TO service_role;

CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.notify_ride_status_sms();
CREATE TRIGGER trg_notify_delivery_recipient AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (((new.status = 'accepted'::public.ride_status) AND (old.status = 'searching'::public.ride_status) AND (new.ride_mode = 'cargo'::text)))
  EXECUTE FUNCTION public.notify_delivery_recipient_on_accept();
CREATE TRIGGER trg_notify_trusted_contacts AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (((new.status = 'accepted'::public.ride_status) AND (old.status = 'searching'::public.ride_status)))
  EXECUTE FUNCTION public.notify_trusted_contacts_on_accept();
CREATE TRIGGER trg_notify_trusted_contacts_complete AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (((new.status = 'completed'::public.ride_status) AND (old.status <> 'completed'::public.ride_status)))
  EXECUTE FUNCTION public.notify_trusted_contacts_on_complete();
CREATE TRIGGER incident_reports_notify_sos AFTER INSERT ON public.incident_reports
  FOR EACH ROW EXECUTE FUNCTION public.notify_trusted_contacts_on_sos();

INSERT INTO public.users (id, phone, full_name) VALUES
  ('00000000-0000-0000-0000-0000000000a1', '+5355550140', 'Luis Díaz');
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
    ('_sms_abroad_allowed', '4e94085272fddc32833810420b55d009'),
    ('notify_ride_status_sms', '50830d9e7aeb8b728922086e28068bda'),
    ('notify_delivery_recipient_on_accept', '7f3f313226cfa3f5a07fa28155b3225f'),
    ('notify_trusted_contacts_on_accept', '551b3f811153770dc2d9e685b568784d'),
    ('notify_trusted_contacts_on_complete', 'f5ee77be3cdc57babc211430101bb0da'),
    ('notify_trusted_contacts_on_sos', '180cc8b0d72f98ce0b0d1c2d9fc0d412')
  ) AS w(name, md5)
  LEFT JOIN pg_proc p ON p.proname = w.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM w.md5;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: these are not the production bodies: %', v_bad;
  END IF;
END
$check$;
