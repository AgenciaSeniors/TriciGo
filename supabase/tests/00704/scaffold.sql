-- Scaffold of the rehearsal of migration 00704: notify_ride_status_sms,
-- notify_trusted_contacts_on_accept and notify_trusted_contacts_on_complete as they are in
-- production (md5 0e6bcd37e0800aebe598eb47cefbf3c3, 25e9d20bc3d387f4a403756bdbefda49 and
-- 8f3e55e478e994190ead756ceca49ff4, read on 2026-11-23), their triggers and grants, the columns
-- they read, the two name and phone helpers as in production, and stubs of the rest.
-- net.http_post records each SMS or email in net._calls instead of sending it.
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
  id uuid PRIMARY KEY,
  full_name text,
  phone text,
  sms_notifications_enabled boolean DEFAULT true
);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid,
  driver_id uuid,
  canceled_by uuid,
  status public.ride_status NOT NULL,
  ride_mode text NOT NULL DEFAULT 'passenger',
  share_token text
);

CREATE TABLE public.delivery_details (
  ride_id uuid PRIMARY KEY,
  client_accompanies boolean DEFAULT false
);
-- As in production: RLS on, not forced; the trigger functions read it as its owner.
ALTER TABLE public.delivery_details ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.trusted_contacts (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  auto_share boolean DEFAULT true
);

-- A client may update its rides here, so a case can fire the triggers as authenticated.
GRANT SELECT, UPDATE ON public.rides TO authenticated;

CREATE TABLE net._calls (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);

CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint
LANGUAGE sql AS $f$ INSERT INTO net._calls (url, headers, body) VALUES (url, headers, body) RETURNING id $f$;

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'rehearsal-key'::text $f$;

CREATE FUNCTION public.get_driver_user_id(p_driver_id uuid) RETURNS uuid
LANGUAGE sql AS $f$ SELECT '00000000-0000-0000-0000-0000000000a1'::uuid $f$;

CREATE FUNCTION public.can_send_sms(p_user_id uuid, p_max_per_hour integer DEFAULT 5) RETURNS boolean
LANGUAGE sql AS $f$ SELECT true $f$;

CREATE FUNCTION public._trusted_contact_email_allowed(p_rider_id uuid, p_email text) RETURNS boolean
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
    WHEN 'completed' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Viaje completado. Gracias!'; v_event_type := 'completed';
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

-- The grants as in production: the SMS and accept functions only for their owner and
-- service_role; the completion one also for PUBLIC (00473 never revoked it).
REVOKE ALL ON FUNCTION public.notify_ride_status_sms() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_ride_status_sms() TO service_role;
REVOKE ALL ON FUNCTION public.notify_trusted_contacts_on_accept() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_trusted_contacts_on_accept() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_trusted_contacts_on_complete() TO service_role;

CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.notify_ride_status_sms();
CREATE TRIGGER trg_notify_trusted_contacts AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (((new.status = 'accepted'::public.ride_status) AND (old.status = 'searching'::public.ride_status)))
  EXECUTE FUNCTION public.notify_trusted_contacts_on_accept();
CREATE TRIGGER trg_notify_trusted_contacts_complete AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (((new.status = 'completed'::public.ride_status) AND (old.status <> 'completed'::public.ride_status)))
  EXECUTE FUNCTION public.notify_trusted_contacts_on_complete();
RESET ROLE;

-- The bodies must be the production ones byte for byte, or the rehearsal proves nothing.
DO $check$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(f.name || ' ' || md5(p.prosrc), ', ') INTO v_bad
  FROM (VALUES ('notify_ride_status_sms', '0e6bcd37e0800aebe598eb47cefbf3c3'),
               ('notify_trusted_contacts_on_accept', '25e9d20bc3d387f4a403756bdbefda49'),
               ('notify_trusted_contacts_on_complete', '8f3e55e478e994190ead756ceca49ff4'),
               ('_third_party_person_name', '5cf3955820fc9db845f8831fb791fc22'),
               ('_normalize_cuban_phone', '9f5227a3c108fa42f6aacdf01fb0ad86')) AS f(name, want)
  JOIN pg_proc p ON p.proname = f.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) <> f.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: a body is not the production one: %', v_bad;
  END IF;
END
$check$;
