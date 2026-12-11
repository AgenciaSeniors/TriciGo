-- Scaffold of the rehearsal of migration 00724: send_driver_status_email and
-- tg_driver_profiles_first_approval as they are in production (read on 2026-12-05; the first is
-- checked by its md5 at the end), their triggers on driver_profiles, the columns the e-mail
-- triggers read, and stubs: net.http_post records each request in net._calls instead of sending
-- it (and raises when rehearsal.http_fail is '1'), _user_mailable_email returns users.email when
-- users.mailable is true, get_service_role_key returns a fixed text.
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

CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  full_name text,
  email text,
  mailable boolean NOT NULL DEFAULT true  -- rehearsal only: what _user_mailable_email answers
);

CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users (id),
  status public.driver_status NOT NULL DEFAULT 'pending_verification',
  approved_at timestamptz,
  suspended_reason text
);

CREATE TABLE public.driver_first_approvals (
  driver_profile_id uuid PRIMARY KEY,
  first_approved_at timestamptz NOT NULL
);

-- As in production: RLS on, no policies, every role with the table privileges.
CREATE TABLE public.email_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  template text,
  sent_at timestamptz DEFAULT now()
);
CREATE INDEX idx_email_sends_user_template ON public.email_sends (user_id, template);
ALTER TABLE public.email_sends ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.email_sends TO anon, authenticated, service_role;

CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text UNIQUE,
  reference_type text,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.ledger_transactions (id),
  account_id uuid,
  amount integer NOT NULL
);

CREATE TABLE net._calls (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint
LANGUAGE plpgsql AS $f$
DECLARE v_id bigint;
BEGIN
  IF COALESCE(current_setting('rehearsal.http_fail', true), '') = '1' THEN
    RAISE EXCEPTION 'rehearsal: pg_net is down';
  END IF;
  INSERT INTO net._calls (url, headers, body) VALUES (url, headers, body) RETURNING id INTO v_id;
  RETURN v_id;
END
$f$;

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'rehearsal-key'::text $f$;

CREATE FUNCTION public._user_mailable_email(p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $f$ SELECT u.email FROM public.users u WHERE u.id = p_user_id AND u.mailable $f$;
REVOKE ALL ON FUNCTION public._user_mailable_email(uuid) FROM PUBLIC;

-- Production body (md5 101caf1b160ae897f689b9a4695cc5ba).
CREATE OR REPLACE FUNCTION public.send_driver_status_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_email TEXT; v_full_name TEXT; v_template TEXT; v_subject TEXT;
  v_payload JSONB; v_service_key TEXT; v_headers JSONB; v_reason TEXT;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  SELECT public._user_mailable_email(u.id), u.full_name INTO v_email, v_full_name FROM users u WHERE u.id = NEW.user_id LIMIT 1;
  IF v_email IS NULL OR v_email = '' THEN RETURN NEW; END IF;
  IF NEW.status::text = 'approved' THEN
    v_template := 'driver_approved'; v_subject := '¡Tu cuenta TriciGo Conductor fue aprobada!';
  ELSIF NEW.status::text = 'rejected' THEN
    v_template := 'driver_rejected'; v_subject := 'Tu solicitud TriciGo Conductor — actualización';
    v_reason := '';
  ELSIF NEW.status::text = 'suspended' THEN
    v_template := 'driver_suspended'; v_subject := 'Tu cuenta TriciGo Conductor fue suspendida';
    v_reason := COALESCE(NEW.suspended_reason, '');
  ELSE
    RETURN NEW;
  END IF;
  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;
  v_payload := jsonb_build_object(
    'template', v_template, 'recipient_email', v_email, 'subject', v_subject,
    'data', jsonb_build_object('full_name', COALESCE(v_full_name, ''), 'reason', COALESCE(v_reason, ''))
  );
  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || v_service_key, 'apikey', v_service_key
  );
  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
    headers := v_headers, body := v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.send_driver_status_email() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_driver_status_email() TO service_role;

-- Production body (00666).
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_first_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- The first approval only: a later one finds the row and leaves it. Recording it never blocks
  -- the approval; with no row, the bonus falls back to approved_at.
  BEGIN
    INSERT INTO public.driver_first_approvals (driver_profile_id, first_approved_at)
    VALUES (NEW.id, COALESCE(NEW.approved_at, now()))
    ON CONFLICT (driver_profile_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'first approval of driver profile % not recorded: % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_driver_profiles_first_approval() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tg_driver_profiles_first_approval() TO service_role;

CREATE TRIGGER trg_driver_profiles_first_approval AFTER INSERT OR UPDATE OF status ON public.driver_profiles
  FOR EACH ROW WHEN ((new.status = 'approved'::driver_status)) EXECUTE FUNCTION tg_driver_profiles_first_approval();
CREATE TRIGGER trg_send_driver_status_email AFTER UPDATE OF status ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION send_driver_status_email();

RESET ROLE;

DO $md5$
DECLARE v text;
BEGIN
  SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = 'public.send_driver_status_email()'::regprocedure;
  IF v IS DISTINCT FROM '101caf1b160ae897f689b9a4695cc5ba' THEN
    RAISE EXCEPTION 'scaffold: send_driver_status_email is not the production body (md5 %)', v;
  END IF;
END
$md5$;
