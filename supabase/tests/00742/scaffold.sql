-- Scaffold of the rehearsal of migration 00742: customer_profiles and trusted_contacts with their
-- policies and grants as in production (read on 2026-12-10), the three triggers of trusted_contacts
-- (customer_profiles has one more, trg_customer_profiles_protect_rating, which only keeps
-- rating_avg and is left out), the function that texts the
-- contacts in an SOS (md5 b7cfe265..., live that day; 00715 changes only the reporter's name in it),
-- and people who saved an emergency contact before the migration. net.http_post records each SMS in
-- net._calls instead of sending it.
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
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.incident_type AS ENUM (
  'sos', 'safety_concern', 'payment_dispute', 'vehicle_issue', 'driver_behavior', 'passenger_behavior', 'review_abuse');

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text);
CREATE TABLE public.rides (id uuid PRIMARY KEY, share_token text);
CREATE TABLE public.incident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type public.incident_type NOT NULL,
  reported_by uuid,
  ride_id uuid
);
GRANT INSERT ON public.incident_reports TO authenticated;

CREATE TABLE public.customer_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  saved_locations jsonb NOT NULL DEFAULT '[]'::jsonb,
  emergency_contact jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ride_preferences jsonb DEFAULT '{}'::jsonb,
  rating_avg numeric NOT NULL DEFAULT 5.00
);
CREATE TABLE public.trusted_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text NOT NULL,
  relationship text NOT NULL DEFAULT '',
  auto_share boolean NOT NULL DEFAULT true,
  is_emergency boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  email text,
  UNIQUE (user_id, phone)
);
GRANT ALL ON public.customer_profiles, public.trusted_contacts TO anon, authenticated, service_role;

ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY cp_insert ON public.customer_profiles FOR INSERT WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY cp_select ON public.customer_profiles FOR SELECT USING (user_id = (SELECT auth.uid()));
CREATE POLICY cp_update ON public.customer_profiles FOR UPDATE
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER TABLE public.trusted_contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can delete own contacts" ON public.trusted_contacts FOR DELETE USING (user_id = auth.uid());
CREATE POLICY "Users can insert own contacts" ON public.trusted_contacts FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users can update own contacts" ON public.trusted_contacts FOR UPDATE
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users can view own contacts" ON public.trusted_contacts FOR SELECT USING (user_id = auth.uid());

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

CREATE OR REPLACE FUNCTION public.tg_trusted_contacts_normalize_phone()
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

CREATE OR REPLACE FUNCTION public.enforce_max_trusted_contacts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('trusted_contacts:'||NEW.user_id::text));

  IF (SELECT count(*) FROM trusted_contacts WHERE user_id = NEW.user_id) >= 5 THEN
    RAISE EXCEPTION 'Maximum trusted contacts reached (5)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.enforce_max_trusted_contacts() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$function$;

CREATE TRIGGER trg_max_trusted_contacts BEFORE INSERT ON public.trusted_contacts
FOR EACH ROW EXECUTE FUNCTION public.enforce_max_trusted_contacts();
CREATE TRIGGER trg_trusted_contacts_normalize_phone BEFORE INSERT OR UPDATE OF phone ON public.trusted_contacts
FOR EACH ROW EXECUTE FUNCTION public.tg_trusted_contacts_normalize_phone();
CREATE TRIGGER trg_trusted_contacts_updated BEFORE UPDATE ON public.trusted_contacts
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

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

-- People from before the migration. The last digit of the id is the case in tests.sql.
INSERT INTO public.users (id, full_name)
SELECT ('00000000-0000-4000-8000-00000000000' || n)::uuid, 'Persona ' || n FROM generate_series(1, 9) n;
INSERT INTO public.customer_profiles (user_id, emergency_contact)
SELECT ('00000000-0000-4000-8000-00000000000' || v.n)::uuid, v.contact::jsonb
FROM (VALUES
  (1, '{"name": "Rosa", "phone": "+5355550101", "relationship": "Madre"}'),
  (2, '{"name": "Luis", "phone": "5 555-0102", "relationship": ""}'),
  (3, '{"name": "Eva", "phone": "+5355550103", "relationship": "Hermana"}'),
  (4, '{"name": "Sexta", "phone": "+5355550104", "relationship": "Tía"}'),
  (5, '{"name": "Otra", "phone": "+5355550105", "relationship": "Amiga"}'),
  (6, '{"name": "Fijo", "phone": "7 832 0000", "relationship": "Vecino"}'),
  (7, '{"name": " ", "phone": "+34 612 345 678"}'),
  (8, NULL),
  (9, 'null')
) v(n, contact);
INSERT INTO public.trusted_contacts (user_id, name, phone, auto_share, is_emergency, updated_at)
SELECT ('00000000-0000-4000-8000-00000000000' || v.n)::uuid, v.name, v.phone, v.auto_share, v.is_emergency, '2026-01-01'
FROM (VALUES
  (2, 'Luisito', '+5355550102', true, false),
  (3, 'Eva', '+5355550103', false, true),
  (4, 'C1', '+5355550141', true, false), (4, 'C2', '+5355550142', true, false), (4, 'C3', '+5355550143', true, false),
  (4, 'C4', '+5355550144', true, false), (4, 'C5', '+5355550145', true, false),
  (5, 'Primera', '+5355550151', true, true),
  (8, 'Solo viajes', '+5355550181', true, false)
) v(n, name, phone, auto_share, is_emergency);

RESET ROLE;

-- The copies above are the production bodies, byte for byte.
DO $check$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT v.fn, v.want, (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(v.fn)) AS got
    FROM (VALUES
      ('public.notify_trusted_contacts_on_sos()', 'b7cfe2656fe4503faee0987d65f089f3'),
      ('public._normalize_cuban_phone(text)', '9f5227a3c108fa42f6aacdf01fb0ad86'),
      ('public.enforce_max_trusted_contacts()', '91d09c458f20c3169e79a5d7f4ade9ff'),
      ('public.tg_trusted_contacts_normalize_phone()', 'c0491b42cf36767c3911fb8a3fda9f04'),
      ('public.update_updated_at_column()', 'e7a0919a4073eaabf72630cc53a76237')
    ) v(fn, want)
  LOOP
    IF r.got IS DISTINCT FROM r.want THEN
      RAISE EXCEPTION 'scaffold: % is not the production body (md5 %)', r.fn, r.got;
    END IF;
  END LOOP;
END
$check$;
