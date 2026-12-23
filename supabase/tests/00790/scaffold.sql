-- Scaffold of the rehearsal of migration 00790: the four tables it writes, with the live rows it
-- deletes and a sample of the rows it must keep, and the platform_config audit trigger (00606
-- DELETE branch) that records each delete.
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

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TABLE public.feature_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  value boolean NOT NULL DEFAULT false,
  description text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.feature_flags (key, value) VALUES
  ('sos_enabled', true), ('cash_payment_enabled', true), ('tricicoin_payment_enabled', true),
  ('driver_registration_open', true), ('promotions_enabled', true), ('surge_pricing_enabled', true),
  ('scheduled_rides_enabled', false), ('formal_disputes_enabled', false),
  ('lost_and_found_enabled', false), ('referral_program_enabled', true);

CREATE TABLE public.platform_config (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- The twelve rows Appendix C found in production, plus rows that must stay.
INSERT INTO public.platform_config (key, value) VALUES
  ('auto_approve_drivers_face_threshold', '0.85'), ('auto_approve_redemptions_enabled', 'false'),
  ('auto_approve_redemptions_max_trc', '5000'), ('cash_enabled', '"true"'),
  ('default_per_km_rate_cup', '150'), ('max_driver_rate_multiplier', '1.5'),
  ('netopia_fee_type', '"fixed"'), ('netopia_fee_usd', '0.5'),
  ('netopia_max_recharge_cup', '500000'), ('netopia_min_recharge_cup', '1000'),
  ('search_timeout_seconds', '120'), ('wallet_enabled', '"true"'),
  ('competitor_tracking_enabled', 'false'), ('tropipay_client_id', '""'),
  ('tropipay_client_secret', '""'), ('tropipay_server_mode', '"sandbox"'),
  ('stripe_enabled', 'false'), ('auto_approve_drivers_enabled', 'false'),
  ('commission_rate', '0.15'), ('team_digest_enabled', 'false');

CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The DELETE branch of tg_platform_config_audit (00606), without the secret redaction.
CREATE FUNCTION public.tg_platform_config_audit() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $f$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
    VALUES (COALESCE(auth.uid(), '00000000-0000-0000-0000-000000000001'::uuid),
            'delete_platform_config', 'platform_config', OLD.key, OLD.value, NULL);
    RETURN OLD;
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$f$;
CREATE TRIGGER trg_platform_config_audit AFTER INSERT OR UPDATE OR DELETE ON public.platform_config
  FOR EACH ROW EXECUTE FUNCTION public.tg_platform_config_audit();

CREATE TYPE public.zone_type AS ENUM ('operational', 'surge', 'restricted');
CREATE TABLE public.zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  type public.zone_type NOT NULL DEFAULT 'operational',
  is_active boolean NOT NULL DEFAULT true
);
-- Production on 2026-12-18: 3 operational, 1 surge.
INSERT INTO public.zones (name, type) VALUES
  ('Aeropuerto José Martí', 'operational'), ('Playas del Este', 'operational'),
  ('La Habana', 'operational'), ('Centro (viejo surge)', 'surge'), ('Restringida', 'restricted');

-- cms_content was created by hand in production; only the columns the rehearsal reads.
CREATE TABLE public.cms_content (
  slug text PRIMARY KEY,
  title_es text,
  body_es text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.cms_content (slug, title_es, body_es) VALUES
  ('faq', 'Preguntas', 'x'), ('terms', 'Términos', 'x'), ('privacy', 'Privacidad', 'x');

RESET ROLE;
