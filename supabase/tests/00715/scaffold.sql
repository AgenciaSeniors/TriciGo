-- Scaffold of the rehearsal of migration 00715: notify_trusted_contacts_on_sos() as it is in
-- production (md5 b7cfe2656fe4503faee0987d65f089f3, read on 2026-12-04), its trigger and grants, the
-- two name and phone helpers as in production, the columns the function reads, and stubs of the
-- rest. net.http_post records each SMS in net._calls instead of sending it.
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

CREATE TYPE public.incident_type AS ENUM (
  'sos', 'safety_concern', 'payment_dispute', 'vehicle_issue', 'driver_behavior', 'passenger_behavior', 'review_abuse');

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text);
CREATE TABLE public.rides (id uuid PRIMARY KEY, share_token text);
CREATE TABLE public.trusted_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  auto_share boolean DEFAULT true,
  is_emergency boolean DEFAULT false
);
CREATE TABLE public.incident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type public.incident_type NOT NULL,
  reported_by uuid,
  ride_id uuid
);
-- A client reports an SOS itself, so a case can fire the trigger as authenticated.
GRANT INSERT ON public.incident_reports TO authenticated;

CREATE TABLE net._calls (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint
LANGUAGE sql AS $f$ INSERT INTO net._calls (url, headers, body) VALUES (url, headers, body) RETURNING id $f$;

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'rehearsal-key'::text $f$;

CREATE FUNCTION public.check_rate_limit(p_key text, p_max_requests integer, p_window_seconds integer)
RETURNS TABLE(allowed boolean, current_count integer, reset_at timestamp with time zone)
LANGUAGE sql AS $f$ SELECT true, 1, now() + make_interval(secs => p_window_seconds) $f$;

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
-- As in production: only its owner may execute it.
REVOKE ALL ON FUNCTION public._third_party_person_name(text) FROM PUBLIC;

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
-- As in production: its owner and service_role.
REVOKE ALL ON FUNCTION public.notify_trusted_contacts_on_sos() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_trusted_contacts_on_sos() TO service_role;

CREATE TRIGGER incident_reports_notify_sos AFTER INSERT ON public.incident_reports
FOR EACH ROW EXECUTE FUNCTION public.notify_trusted_contacts_on_sos();

RESET ROLE;

-- The copies above are the production bodies, byte for byte.
DO $check$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_sos()'::regprocedure;
  IF v_md5 IS DISTINCT FROM 'b7cfe2656fe4503faee0987d65f089f3' THEN
    RAISE EXCEPTION 'scaffold: notify_trusted_contacts_on_sos is not the production body (md5 %)', v_md5;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public._third_party_person_name(text)'::regprocedure;
  IF v_md5 IS DISTINCT FROM '5cf3955820fc9db845f8831fb791fc22' THEN
    RAISE EXCEPTION 'scaffold: _third_party_person_name is not the production body (md5 %)', v_md5;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public._normalize_cuban_phone(text)'::regprocedure;
  IF v_md5 IS DISTINCT FROM '9f5227a3c108fa42f6aacdf01fb0ad86' THEN
    RAISE EXCEPTION 'scaffold: _normalize_cuban_phone is not the production body (md5 %)', v_md5;
  END IF;
END
$check$;
