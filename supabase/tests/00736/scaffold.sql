-- Scaffold of the rehearsal of 00736: payment_intents with the columns the checks use, its status
-- CHECK (00163) and its read policy (00020, pi_own_select). Written from the migrations in git, not
-- from a production dump. Owned by postgres, which is not a superuser, as in production.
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
CREATE TABLE public.payment_intents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL,
  amount_usd    numeric,
  status        text NOT NULL DEFAULT 'created',
  intent_type   text,
  error_message text,
  metadata      jsonb,
  created_at    timestamptz DEFAULT now(),
  updated_at    timestamptz DEFAULT now(),
  CONSTRAINT payment_intents_status_check CHECK (status IN
    ('created', 'pending', 'processing', 'completed', 'failed', 'expired', 'refunded'))
);
ALTER TABLE public.payment_intents ENABLE ROW LEVEL SECURITY;
CREATE POLICY pi_own_select ON public.payment_intents FOR SELECT USING (user_id = auth.uid());
GRANT SELECT ON public.payment_intents TO anon, authenticated;
GRANT ALL ON public.payment_intents TO service_role;
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
RESET ROLE;
