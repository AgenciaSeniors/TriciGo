-- Scaffold for the 00706 rehearsal (driver account recovery).
-- Prod's objects as of 2026-11-23, reduced to the columns 00706 reads. Every object belongs to a
-- NON-superuser role named postgres, as in prod. auth.uid() reads request.jwt.claim.sub like
-- PostgREST. driver_profiles has RLS with an own-row policy, as in prod, so the rehearsal shows
-- that the carnet trigger needs SECURITY DEFINER to see other drivers' rows.
-- Live bodies, byte for byte from prod (pg_get_functiondef), md5(prosrc) checked by run.sh S0:
--   _normalize_cuban_phone      9f5227a3c108fa42f6aacdf01fb0ad86
--   _user_id_by_verified_phone  c9799dafa968fe353f595a3eed778541
--   mailable_user_emails        58def9245ceb43b710a57ef01c450572
--   _user_mailable_email        99a0551a2ad5dd6fbf65619c81842e83
--   check_rate_limit            5a2e61635bf60849be2e5ca41cbd9889
-- The other BEFORE triggers of driver_profiles are no-op stubs with prod's names, so the
-- trigger-order self-check sees the same names it sees in prod.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  -- If another scaffold created service_role first (CI's template does), it has no BYPASSRLS:
  -- no test may read a table through it.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
END $$;
GRANT anon, authenticated, service_role, postgres TO pgtest;

CREATE SCHEMA auth AUTHORIZATION postgres;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA public, auth, extensions TO anon, authenticated, service_role, postgres;
GRANT CREATE ON SCHEMA public TO postgres;

SET ROLE postgres;
-- Until 2026-10-30 Supabase granted every new function and table of public to the API roles.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION auth.uid()
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  select
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$function$
;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE TABLE auth.users (
  id                 uuid PRIMARY KEY,
  phone              text UNIQUE,
  phone_confirmed_at timestamptz,
  email              text,
  banned_until       timestamptz
);
-- The two tables _revoke_user_sessions empties (prod: GoTrue's, user_id uuid / text).
CREATE TABLE auth.sessions (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL
);
CREATE TABLE auth.refresh_tokens (
  id      bigserial PRIMARY KEY,
  user_id text NOT NULL
);
CREATE TABLE auth.identities (
  user_id       uuid NOT NULL,
  provider      text NOT NULL,
  identity_data jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');

CREATE TABLE public.users (
  id                uuid PRIMARY KEY,
  email             text,
  full_name         text NOT NULL DEFAULT '',
  role              public.user_role NOT NULL DEFAULT 'customer',
  is_active         boolean NOT NULL DEFAULT true,
  phone             text,
  email_verified_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.driver_profiles (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL UNIQUE REFERENCES public.users (id),
  status          public.driver_status NOT NULL DEFAULT 'pending_verification',
  identity_number text,
  is_online       boolean NOT NULL DEFAULT false,
  auto_offline_at timestamptz,
  acceptance_rate numeric NOT NULL DEFAULT 100,
  created_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY dp_own ON public.driver_profiles FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Push devices (00006) and the gift rows send_gift writes (00009 + 00343), reduced.
CREATE TABLE public.user_devices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  push_token text,
  platform   text NOT NULL DEFAULT 'android',
  UNIQUE (user_id, push_token)
);
-- rides, reduced to what _revoke_user_sessions reads (prod's status is the ride_status enum).
CREATE TABLE public.rides (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid REFERENCES public.driver_profiles (id),
  status    text NOT NULL
);
-- ride_offers (00120) and the trigger that keeps acceptance_rate (00155), reduced. When an
-- offer changes status the trigger writes the driver row, so accept_ride_v2 locks the ride,
-- then the offer, then the driver row: R0c and R0d need that order.
CREATE TABLE public.ride_offers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id           uuid NOT NULL REFERENCES public.rides (id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL,
  status            text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'accepted', 'rejected', 'expired', 'superseded')),
  expires_at        timestamptz NOT NULL DEFAULT now() + interval '1 minute'
);
CREATE FUNCTION public.tg_ride_offer_refresh_acceptance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  UPDATE public.driver_profiles SET acceptance_rate = acceptance_rate WHERE id = NEW.driver_profile_id;
  RETURN NEW;
END $$;
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();
CREATE TABLE public.wallet_transfers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id uuid NOT NULL,
  to_user_id   uuid NOT NULL,
  amount       integer NOT NULL CHECK (amount > 0),
  kind         text NOT NULL DEFAULT 'gift',
  reversal_of  uuid REFERENCES public.wallet_transfers (id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.rate_limits (
  key          text NOT NULL,
  window_start timestamptz NOT NULL DEFAULT now(),
  count        integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);

-- No-op stubs with prod's names (BEFORE INSERT and BEFORE UPDATE triggers of driver_profiles).
CREATE FUNCTION public.tg_stub_noop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER trg_driver_profiles_inactive_stays_offline BEFORE UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_stub_noop();
CREATE TRIGGER trg_driver_profiles_protect_admin_fields BEFORE UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_stub_noop();
CREATE TRIGGER trg_driver_profiles_protect_insert BEFORE INSERT ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_stub_noop();
CREATE TRIGGER trg_driver_profiles_shift_intent BEFORE UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_stub_noop();

-- Live bodies ------------------------------------------------------------------------------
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
$function$
;

CREATE OR REPLACE FUNCTION public._user_id_by_verified_phone(p_phone text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_norm text := public._normalize_cuban_phone(p_phone);
  v_id   uuid;
BEGIN
  IF v_norm IS NULL OR v_norm !~ '^\+[0-9]{8,15}$' THEN
    RETURN NULL;
  END IF;

  -- GoTrue stores E.164 without '+'; both spellings use users_phone_key.
  -- Anything but exactly one match returns NULL: never guess.
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(u.id))[1] END
    INTO v_id
  FROM auth.users au
  JOIN public.users u ON u.id = au.id
  WHERE au.phone IN (v_norm, substr(v_norm, 2))
    AND au.phone_confirmed_at IS NOT NULL
    AND u.is_active;

  RETURN v_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.mailable_user_emails(p_user_ids uuid[])
 RETURNS TABLE(user_id uuid, email text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT u.id, btrim(u.email)
  FROM public.users u
  WHERE u.id = ANY (p_user_ids)
    AND btrim(coalesce(u.email, '')) <> ''
    AND (
      u.email_verified_at IS NOT NULL
      OR EXISTS (
        SELECT 1
        FROM auth.identities i
        WHERE i.user_id = u.id
          AND i.provider IN ('google', 'apple')
          AND lower(i.identity_data->>'email_verified') = 'true'
          AND lower(btrim(i.identity_data->>'email')) = lower(btrim(u.email))
      )
    );
$function$
;

CREATE OR REPLACE FUNCTION public._user_mailable_email(p_user_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT m.email FROM public.mailable_user_emails(ARRAY[p_user_id]) m;
$function$
;

CREATE OR REPLACE FUNCTION public.check_rate_limit(p_key text, p_max_requests integer, p_window_seconds integer)
 RETURNS TABLE(allowed boolean, current_count integer, reset_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
$function$
;

RESET ROLE;
