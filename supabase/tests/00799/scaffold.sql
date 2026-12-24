-- Scaffold of the rehearsal of 00799: the tables admin_referral_review and admin_reward_referral read or
-- write, reduced to the columns they use, with production's keys, types and row security (read on
-- 2026-12-23). The functions marked LIVE are production's, byte for byte (their md5 is checked by
-- tests.sql, G3). ensure_wallet_account is simplified: it finds or creates the row.
SET client_min_messages = warning;
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
ALTER ROLE service_role BYPASSRLS;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA zz AUTHORIZATION postgres;

SET ROLE postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE auth.users (id uuid PRIMARY KEY, phone text UNIQUE, phone_confirmed_at timestamptz);

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.referral_status AS ENUM ('pending', 'rewarded', 'invalidated');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue',
  'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');

CREATE TABLE public.users (id uuid PRIMARY KEY REFERENCES auth.users(id), full_name text, role public.user_role NOT NULL DEFAULT 'customer');
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES public.users(id),
  status public.driver_status NOT NULL DEFAULT 'pending_verification');
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id), status public.ride_status NOT NULL DEFAULT 'searching');
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.exchange_rates (usd_cup_rate numeric, is_current boolean, fetched_at timestamptz);
CREATE TABLE public.reward_identity_salt (id integer PRIMARY KEY, salt text);
CREATE TABLE public.reward_claims (
  identity_hash text NOT NULL, claim text NOT NULL, user_id uuid NOT NULL, ride_id uuid, referral_id uuid,
  claimed_at timestamptz NOT NULL DEFAULT now(), released_at timestamptz, PRIMARY KEY (identity_hash, claim));

CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0, UNIQUE (user_id, account_type));
CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), idempotency_key text UNIQUE, type text, status text,
  reference_type text, reference_id uuid, description text, created_by uuid);
CREATE TABLE public.ledger_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, transaction_id uuid REFERENCES public.ledger_transactions(id),
  account_id uuid REFERENCES public.wallet_accounts(id), amount integer, balance_after integer);

CREATE TABLE public.referrals (
  id uuid NOT NULL DEFAULT gen_random_uuid(), referrer_id uuid NOT NULL, referee_id uuid NOT NULL, code text NOT NULL,
  status public.referral_status NOT NULL DEFAULT 'pending', bonus_amount integer NOT NULL DEFAULT 500,
  transaction_id uuid, created_at timestamptz NOT NULL DEFAULT now(), rewarded_at timestamptz,
  CONSTRAINT referrals_pkey PRIMARY KEY (id),
  CONSTRAINT referrals_bonus_positive CHECK (bonus_amount > 0),
  CONSTRAINT referrals_bonus_sane CHECK (bonus_amount <= 100000),
  CONSTRAINT referrals_no_self_referral CHECK (referrer_id <> referee_id),
  CONSTRAINT referrals_referee_id_fkey FOREIGN KEY (referee_id) REFERENCES public.users(id),
  CONSTRAINT referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES public.users(id),
  CONSTRAINT referrals_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.ledger_transactions(id));
CREATE UNIQUE INDEX referrals_referee_id_key ON public.referrals (referee_id) WHERE (referee_id <> '00000000-0000-0000-0000-000000000099'::uuid);

-- Created by hand in production: columns, checks, keys, policies and grants as they are there.
CREATE TABLE public.driver_quests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title_es text NOT NULL, title_en text NOT NULL,
  description_es text NOT NULL, description_en text NOT NULL, quest_type text NOT NULL, target_value numeric NOT NULL,
  reward_cup integer NOT NULL, start_date date NOT NULL, end_date date NOT NULL, is_active boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT driver_quests_quest_type_check CHECK (quest_type = ANY (ARRAY['trip_count', 'earnings', 'rating', 'hours_online', 'peak_hours'])));
CREATE TABLE public.driver_quest_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), quest_id uuid REFERENCES public.driver_quests(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES public.driver_profiles(id) ON DELETE CASCADE, current_value numeric DEFAULT 0, UNIQUE (quest_id, driver_id));
ALTER TABLE public.driver_quests ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.driver_quests, public.driver_quest_progress TO anon, authenticated, service_role;
GRANT SELECT ON public.users TO authenticated;
CREATE POLICY "Admins can manage quests" ON public.driver_quests USING (EXISTS (SELECT 1 FROM public.users
  WHERE users.id = auth.uid() AND users.role = ANY (ARRAY['admin'::public.user_role, 'super_admin'::public.user_role])));
CREATE POLICY "Anyone can view active quests" ON public.driver_quests FOR SELECT USING (true);

-- LIVE functions.
CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(
    (SELECT role FROM users WHERE id = auth.uid()),
    'customer'::user_role
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron, triggers without a user. None of
  -- them is an admin, and anon may not even call current_user_role().
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_marketing()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron. None of them is marketing, and anon may not
  -- call current_user_role() (00517). Same early return as is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() = 'marketing';
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_operator()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron. None of them is an operator, and anon may not
  -- call current_user_role() (00517). Same early return as is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() = 'operator';
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;

  -- `#>> '{}'` unwraps the JSONB scalar safely whether it was written
  -- as a string ('"0.15"') or as a JSON number (0.15). Cast to NUMERIC
  -- after.
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;

  RETURN COALESCE(v_out, p_fallback);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_current_exchange_rate()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE v_rate NUMERIC;
BEGIN
  SELECT usd_cup_rate INTO v_rate FROM exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL THEN
    SELECT usd_cup_rate INTO v_rate FROM exchange_rates ORDER BY fetched_at DESC LIMIT 1;
  END IF;
  IF v_rate IS NULL THEN
    SELECT (value #>> '{}')::NUMERIC INTO v_rate FROM platform_config WHERE key = 'exchange_rate_fallback_cup';
    v_rate := COALESCE(v_rate, 640.0);
  END IF;
  RETURN v_rate;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cup_to_trc_centavos(p_cup_pesos numeric, p_exchange_rate numeric)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  -- Rebase 00094: 1 TRC = 1 CUP (sin centavos). Devolver el CUP tal cual.
  -- p_exchange_rate se ignora (se conserva por compatibilidad de firma).
  RETURN ROUND(p_cup_pesos);
END;
$function$;

CREATE OR REPLACE FUNCTION public._gift_wallet_type(p_user_id uuid)
 RETURNS wallet_account_type
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN u.role = 'driver' THEN 'tricicoin'::wallet_account_type
              ELSE 'customer_cash'::wallet_account_type END
  FROM users u WHERE u.id = p_user_id;
$function$;

CREATE OR REPLACE FUNCTION public._reward_identity_hash(p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_digits text;
  v_salt text;
BEGIN
  SELECT regexp_replace(u.phone, '\D', '', 'g') INTO v_digits
    FROM auth.users u
   WHERE u.id = p_user_id
     AND u.phone_confirmed_at IS NOT NULL;
  IF v_digits IS NULL OR v_digits = '' THEN
    RETURN NULL;
  END IF;

  SELECT s.salt INTO v_salt FROM public.reward_identity_salt s WHERE s.id = 1;
  IF v_salt IS NULL OR v_salt = '' THEN
    RETURN NULL;
  END IF;

  RETURN encode(sha256(convert_to(v_salt || ':' || v_digits, 'UTF8')), 'hex');
END;
$function$;

CREATE OR REPLACE FUNCTION public._reward_claim_status(p_user_id uuid, p_claim text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_hash text := public._reward_identity_hash(p_user_id);
BEGIN
  IF v_hash IS NULL THEN
    RETURN 'no_phone';
  END IF;
  IF EXISTS (SELECT 1 FROM public.reward_claims c
              WHERE c.identity_hash = v_hash AND c.claim = p_claim AND c.released_at IS NULL) THEN
    RETURN 'taken';
  END IF;
  RETURN 'free';
END;
$function$;

CREATE OR REPLACE FUNCTION public._claim_reward(p_user_id uuid, p_claim text, p_ride_id uuid DEFAULT NULL::uuid, p_referral_id uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_hash text := public._reward_identity_hash(p_user_id);
  v_ok boolean;
BEGIN
  IF v_hash IS NULL THEN
    RETURN 'no_phone';
  END IF;

  INSERT INTO public.reward_claims (identity_hash, claim, user_id, ride_id, referral_id)
  VALUES (v_hash, p_claim, p_user_id, p_ride_id, p_referral_id)
  ON CONFLICT (identity_hash, claim) DO UPDATE
     SET user_id = EXCLUDED.user_id,
         ride_id = EXCLUDED.ride_id,
         referral_id = EXCLUDED.referral_id,
         claimed_at = now(),
         released_at = NULL
   WHERE public.reward_claims.released_at IS NOT NULL
  RETURNING true INTO v_ok;

  RETURN CASE WHEN v_ok THEN 'claimed' ELSE 'taken' END;
END;
$function$;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_platform_config_numeric(text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._reward_identity_hash(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._reward_claim_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._claim_reward(uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Simplified (production also guards direct client calls, 00591).
CREATE OR REPLACE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type public.wallet_account_type) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $function$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
  IF v_id IS NULL THEN
    INSERT INTO wallet_accounts (user_id, account_type) VALUES (p_user_id, p_type) RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_reward_referral(p_referral_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ref RECORD;
  v_exchange_rate NUMERIC;
  v_bonus_trc INTEGER;
  v_referrer_account_id UUID;
  v_platform_account_id UUID;
  v_referrer_balance INTEGER;
  v_platform_balance INTEGER;
  v_txn_id UUID;
  v_platform_user_id UUID := '00000000-0000-0000-0000-000000000001';
  v_caller_is_admin BOOLEAN;
  -- 00477: welcome bonus for the referee
  v_welcome_trc INTEGER;
  v_referee_account_id UUID;
  v_referee_balance INTEGER;
  v_welcome_txn_id UUID;
  v_claim TEXT;
BEGIN
  SELECT (role IN ('admin','super_admin'))
    INTO v_caller_is_admin
  FROM users WHERE id = auth.uid();
  IF NOT COALESCE(v_caller_is_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: admin role required to reward referrals';
  END IF;

  SELECT * INTO v_ref
  FROM referrals WHERE id = p_referral_id AND status = 'pending'
  FOR UPDATE;

  IF v_ref IS NULL THEN
    RAISE EXCEPTION 'Referral not found or not pending: %', p_referral_id;
  END IF;

  -- 00658: one referral reward per confirmed phone. A referee without one
  -- can still be paid by an admin; a phone already paid for cannot.
  v_claim := public._claim_reward(v_ref.referee_id, 'referral_referee', NULL, v_ref.id);
  IF v_claim = 'taken' THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'El teléfono de esta persona ya cobró un bono por referido.',
      DETAIL = 'referral_phone_already_rewarded';
  END IF;

  v_exchange_rate := get_current_exchange_rate();
  v_bonus_trc := cup_to_trc_centavos(GREATEST((CASE WHEN get_platform_config_numeric('referral_bonus_driver_cup', 0) > 0 AND EXISTS (SELECT 1 FROM driver_profiles WHERE user_id = v_ref.referee_id AND status = 'approved') THEN get_platform_config_numeric('referral_bonus_driver_cup', 0) ELSE get_platform_config_numeric('referral_bonus_cup', 500) END), 0)::integer, v_exchange_rate);

  -- 00394: credit the referrer's spendable TriciCoin (driver->tricicoin,
  -- passenger->customer_cash) instead of a hardcoded 'customer_cash'.
  v_referrer_account_id := ensure_wallet_account(v_ref.referrer_id, _gift_wallet_type(v_ref.referrer_id));
  v_platform_account_id := ensure_wallet_account(v_platform_user_id, 'platform_promotions');

  SELECT balance INTO v_platform_balance
    FROM wallet_accounts WHERE id = v_platform_account_id FOR UPDATE;
  SELECT balance INTO v_referrer_balance
    FROM wallet_accounts WHERE id = v_referrer_account_id FOR UPDATE;

  BEGIN
    INSERT INTO ledger_transactions (
      id, idempotency_key, type, status,
      reference_type, reference_id, description, created_by
    ) VALUES (
      gen_random_uuid(),
      'referral_bonus_admin:' || v_ref.id::TEXT,
      'promo_credit', 'posted',
      'referral', v_ref.id,
      'Bono de referido (admin) - codigo ' || v_ref.code,
      (SELECT auth.uid())
    )
    RETURNING id INTO v_txn_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'Referral % already rewarded (idempotency_key collision)', p_referral_id;
    RETURN;
  END;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_txn_id, v_platform_account_id, -v_bonus_trc, v_platform_balance - v_bonus_trc);

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_txn_id, v_referrer_account_id, v_bonus_trc, v_referrer_balance + v_bonus_trc);

  UPDATE wallet_accounts SET balance = balance - v_bonus_trc WHERE id = v_platform_account_id;
  UPDATE wallet_accounts SET balance = balance + v_bonus_trc WHERE id = v_referrer_account_id;

  UPDATE referrals
  SET status = 'rewarded', bonus_amount = v_bonus_trc, rewarded_at = NOW(), transaction_id = v_txn_id
  WHERE id = p_referral_id;

  -- 00477: optional welcome bonus for the REFEREE. Same shared idempotency
  -- key as the trigger paths, so a referral rewarded by trigger then retried
  -- by an admin can never pay the welcome bonus twice.
  v_welcome_trc := cup_to_trc_centavos(GREATEST((CASE WHEN get_platform_config_numeric('referral_welcome_bonus_driver_cup', 0) > 0 AND EXISTS (SELECT 1 FROM driver_profiles WHERE user_id = v_ref.referee_id AND status = 'approved') THEN get_platform_config_numeric('referral_welcome_bonus_driver_cup', 0) ELSE get_platform_config_numeric('referral_welcome_bonus_cup', 0) END), 0)::integer, v_exchange_rate);
  IF v_welcome_trc > 0 THEN
    v_referee_account_id := ensure_wallet_account(v_ref.referee_id, _gift_wallet_type(v_ref.referee_id));
    SELECT balance INTO v_referee_balance
      FROM wallet_accounts WHERE id = v_referee_account_id FOR UPDATE;
    SELECT balance INTO v_platform_balance
      FROM wallet_accounts WHERE id = v_platform_account_id;

    BEGIN
      INSERT INTO ledger_transactions (
        id, idempotency_key, type, status,
        reference_type, reference_id, description, created_by
      ) VALUES (
        gen_random_uuid(),
        'referral_welcome:' || v_ref.id::TEXT,
        'promo_credit', 'posted',
        'referral', v_ref.id,
        'Bono de bienvenida por referido - codigo ' || v_ref.code,
        v_ref.referee_id
      )
      RETURNING id INTO v_welcome_txn_id;

      INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
      VALUES (v_welcome_txn_id, v_platform_account_id, -v_welcome_trc, v_platform_balance - v_welcome_trc);

      INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
      VALUES (v_welcome_txn_id, v_referee_account_id, v_welcome_trc, v_referee_balance + v_welcome_trc);

      UPDATE wallet_accounts SET balance = balance - v_welcome_trc WHERE id = v_platform_account_id;
      UPDATE wallet_accounts SET balance = balance + v_welcome_trc WHERE id = v_referee_account_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE 'Welcome bonus for referral % already paid (idempotency)', p_referral_id;
    END;
  END IF;
END;
$function$;

-- People. Each one has a confirmed phone unless it says otherwise.
CREATE FUNCTION zz.id(p_name text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS
$$ SELECT u.id FROM public.users u WHERE u.full_name = p_name $$;
CREATE FUNCTION zz.person(p_n int, p_name text, p_role public.user_role DEFAULT 'customer', p_profile public.driver_status DEFAULT NULL,
                          p_phone text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id uuid := ('70000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid;
BEGIN
  INSERT INTO auth.users (id, phone, phone_confirmed_at)
  VALUES (v_id, COALESCE(p_phone, '535550' || lpad(p_n::text, 4, '0')), CASE WHEN p_phone IS NULL THEN now() END);
  INSERT INTO public.users (id, full_name, role) VALUES (v_id, p_name, p_role);
  IF p_profile IS NOT NULL THEN
    INSERT INTO public.driver_profiles (id, user_id, status)
    VALUES (('d0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid, v_id, p_profile);
  END IF;
END
$$;
INSERT INTO auth.users (id) VALUES ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000099');
INSERT INTO public.users (id, full_name, role) VALUES
  ('00000000-0000-0000-0000-000000000001', 'PLATFORM', 'customer'), ('00000000-0000-0000-0000-000000000099', 'DELETED', 'customer');
SELECT zz.person(1, 'REF', 'driver', 'approved');        -- invites everybody, and drives
SELECT zz.person(2, 'RIDER');                             -- invited, travelled twice with somebody else
SELECT zz.person(3, 'DRIVER', 'driver', 'approved');      -- invited, drives
SELECT zz.person(4, 'APPLICANT', 'customer', 'under_review');
SELECT zz.person(5, 'PAID');                              -- its phone already earned a reward
SELECT zz.person(6, 'NOPHONE', p_phone => '5355500000');  -- its phone was never confirmed
SELECT zz.person(7, 'ANA');                               -- ANA and BETO invited each other
SELECT zz.person(8, 'BETO');
SELECT zz.person(9, 'STRANGER', 'driver', 'approved');
SELECT zz.person(10, 'EVA');                              -- invited by a deleted account, and invited another one
SELECT zz.person(11, 'REWARDED');
SELECT zz.person(12, 'LUIS');                             -- invited by RIDER: that is not a cross
SELECT zz.person(31, 'ADMIN', 'admin');
SELECT zz.person(32, 'MARKETING', 'marketing');
SELECT zz.person(33, 'OPERATOR', 'operator');

INSERT INTO public.reward_identity_salt VALUES (1, 'sal de ensayo');
INSERT INTO public.exchange_rates VALUES (980, true, now());
INSERT INTO public.reward_claims (identity_hash, claim, user_id)
VALUES (public._reward_identity_hash(zz.id('PAID')), 'referral_referee', '00000000-0000-0000-0000-000000000099');

-- Codes are the names the checks use. bonus_amount is what the app stored: 500 for everybody.
INSERT INTO public.referrals (code, referrer_id, referee_id, created_at) VALUES
  ('rider',     zz.id('REF'),  zz.id('RIDER'),     now() - interval '47 hours'),
  ('driver',    zz.id('REF'),  zz.id('DRIVER'),    now() - interval '10 days 3 hours'),
  ('applicant', zz.id('REF'),  zz.id('APPLICANT'), now() - interval '23 hours 50 minutes'),
  ('paid',      zz.id('REF'),  zz.id('PAID'),      now() - interval '3 days'),
  ('nophone',   zz.id('REF'),  zz.id('NOPHONE'),   now() - interval '3 days'),
  ('ana-beto',  zz.id('ANA'),  zz.id('BETO'),      now() - interval '5 days'),
  ('beto-ana',  zz.id('BETO'), zz.id('ANA'),       now() - interval '4 days'),
  ('gone-eva',  zz.id('DELETED'), zz.id('EVA'),    now() - interval '6 days'),
  ('eva-gone',  zz.id('EVA'),  zz.id('DELETED'),   now() - interval '6 days'),
  ('luis',      zz.id('RIDER'), zz.id('LUIS'),     now() - interval '1 day');
INSERT INTO public.ledger_transactions (id, idempotency_key, reference_type) VALUES ('e0000000-0000-4000-8000-000000000001', 'referral_bonus:old', 'referral');
INSERT INTO public.wallet_accounts (id, user_id, account_type) VALUES
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000001', 'platform_promotions'),
  ('a0000000-0000-4000-8000-000000000002', zz.id('REF'), 'tricicoin');
-- Paid 800 by the ride trigger, which leaves bonus_amount in the 500 the app stored.
INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', -800, -800),
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 800, 800);
INSERT INTO public.referrals (code, referrer_id, referee_id, status, transaction_id, created_at, rewarded_at) VALUES
  ('rewarded', zz.id('REF'), zz.id('REWARDED'), 'rewarded', 'e0000000-0000-4000-8000-000000000001', now() - interval '9 days', now() - interval '8 days');

INSERT INTO public.rides (customer_id, driver_id, status)
SELECT zz.id(c), (SELECT d.id FROM public.driver_profiles d WHERE d.user_id = zz.id(p)), s::public.ride_status
  FROM (VALUES ('RIDER', 'STRANGER', 'completed'),     -- counts for RIDER
               ('RIDER', 'DRIVER', 'completed'),       -- counts for RIDER and for DRIVER
               ('RIDER', 'REF', 'completed'),          -- no: driven by who invited them
               ('RIDER', 'STRANGER', 'canceled'), ('RIDER', NULL, 'searching'),
               ('STRANGER', 'DRIVER', 'completed'),    -- counts for DRIVER
               ('DRIVER', 'STRANGER', 'completed'),    -- counts for DRIVER, as passenger
               ('REF', 'DRIVER', 'completed'),         -- no: asked for by who invited them
               ('DRIVER', 'DRIVER', 'completed'),      -- no: their own
               ('STRANGER', 'DRIVER', 'in_progress')) v(c, p, s);

INSERT INTO public.driver_quests (id, title_es, title_en, description_es, description_en, quest_type, target_value, reward_cup, start_date, end_date, is_active) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'Activa', 'On', 'd', 'd', 'trip_count', 5, 100, '2026-12-01', '2026-12-31', true),
  ('b0000000-0000-4000-8000-000000000002', 'Apagada', 'Off', 'd', 'd', 'trip_count', 5, 100, '2026-12-01', '2026-12-31', false);
INSERT INTO public.driver_quest_progress (quest_id, driver_id, current_value)
SELECT 'b0000000-0000-4000-8000-000000000001', d.id, 3 FROM public.driver_profiles d WHERE d.user_id = zz.id('DRIVER');

GRANT USAGE ON SCHEMA zz TO PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA zz TO PUBLIC;
RESET ROLE;
