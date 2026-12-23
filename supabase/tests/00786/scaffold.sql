-- Scaffold of the rehearsal of 00786 (TG-152 release A): the objects the migration reads or
-- changes, as in production: otp_codes (00063, the attempts CHECK of 00213), sms_deliveries
-- (00266, the status CHECK of 00710), platform_config, verify_cuba_otp (00213) and is_admin for
-- the admin read policy. Owned by postgres (not a superuser), with production's table privileges
-- (service_role reads and writes both tables; anon and authenticated hold the default grants and
-- RLS with no client policy keeps them out).
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT anon, authenticated, service_role TO postgres;

SET ROLE postgres;

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

CREATE TABLE public.platform_config (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.platform_config ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.platform_config TO service_role;

CREATE TABLE public.otp_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       text NOT NULL,
  code        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  verified_at timestamptz,
  attempts    integer NOT NULL DEFAULT 0
);
CREATE INDEX idx_otp_phone_expires ON public.otp_codes (phone, expires_at DESC);
ALTER TABLE public.otp_codes ADD CONSTRAINT otp_codes_attempts_check CHECK (attempts >= 0 AND attempts <= 10);
ALTER TABLE public.otp_codes ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.otp_codes TO anon, authenticated, service_role;

CREATE TABLE public.sms_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id text NOT NULL UNIQUE,
  msg_id text,
  recipient text NOT NULL,
  originator text,
  provider text NOT NULL DEFAULT 'd7',
  status text NOT NULL DEFAULT 'queued',
  tag text,
  raw_dlr jsonb,
  sent_at timestamptz,
  delivered_at timestamptz,
  last_event_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sms_deliveries ADD CONSTRAINT sms_deliveries_status_check CHECK (status IN (
  'queued', 'sent', 'scheduled', 'delivered', 'un_delivered', 'expired', 'failed', 'rejected',
  'unknown', 'insufficient_credit', 'not_reachable', 'spam_content'));
ALTER TABLE public.sms_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_deliveries_admin_select ON public.sms_deliveries FOR SELECT USING (is_admin());
GRANT ALL ON public.sms_deliveries TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.verify_cuba_otp(p_phone text, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_otp_id     UUID;
  v_attempts   INTEGER;
  v_stored_code TEXT;
  v_now        TIMESTAMPTZ := now();
BEGIN
  SELECT id, attempts, code INTO v_otp_id, v_attempts, v_stored_code
  FROM otp_codes
  WHERE phone = p_phone
    AND verified_at IS NULL
    AND expires_at > v_now
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF v_otp_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_active_code');
  END IF;
  IF v_attempts >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'too_many_attempts');
  END IF;
  UPDATE otp_codes SET attempts = v_attempts + 1 WHERE id = v_otp_id;
  IF v_stored_code IS DISTINCT FROM p_code THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_code', 'attempts_remaining', GREATEST(0, 5 - (v_attempts + 1)));
  END IF;
  UPDATE otp_codes SET verified_at = v_now WHERE id = v_otp_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.verify_cuba_otp(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_cuba_otp(text, text) TO service_role;

RESET ROLE;
