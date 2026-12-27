-- Scaffold of the 00828 rehearsal: what send_gift and recharge_driver_quota read and write, with
-- production's columns, and the live bodies of send_gift, recharge_driver_quota, check_rate_limit and
-- _gift_wallet_type (md5 read from production on 2026-12-24 and checked at the end of this file).
-- Stubs: net.http_post and get_service_role_key (no push is sent), get_current_exchange_rate (500),
-- ensure_wallet_account (creates the account when missing), is_admin (users.role) and auth.uid()
-- (request.jwt.claim.sub). Not modelled: the triggers of the ledger and of wallet_transfers, and RLS
-- (both functions are SECURITY DEFINER).
SET client_min_messages = warning;

-- postgres owns the objects and applies the migration, without superuser (as in production). Roles
-- are shared by every database of the server, so create them only once.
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

CREATE SCHEMA auth AUTHORIZATION postgres;
CREATE SCHEMA net AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
  headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
  LANGUAGE sql AS $$ SELECT 1::bigint $$;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue',
  'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');
CREATE TYPE public.ledger_entry_type AS ENUM ('recharge', 'ride_payment', 'ride_hold', 'ride_hold_release',
  'commission', 'transfer_in', 'transfer_out', 'promo_credit', 'redemption', 'adjustment', 'insurance_premium',
  'refund', 'quota_deduction', 'quota_recharge', 'fx_revaluation');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending', 'posted', 'archived', 'reversed');

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  role public.user_role NOT NULL DEFAULT 'customer',
  full_name text,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  grace_trips_remaining integer NOT NULL DEFAULT 0,
  quota_blocked boolean NOT NULL DEFAULT false
);
CREATE TABLE public.rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id),
  account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0,
  held_balance integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'TRC',
  is_active boolean NOT NULL DEFAULT true,
  is_frozen boolean NOT NULL DEFAULT false,
  unbacked_cup integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, account_type),
  CHECK (account_type <> 'customer_cash' OR balance >= 0)
);
CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  type public.ledger_entry_type NOT NULL,
  status public.ledger_transaction_status NOT NULL DEFAULT 'pending',
  reference_type text,
  reference_id uuid,
  description text NOT NULL DEFAULT '',
  metadata jsonb,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.ledger_transactions(id),
  account_id uuid NOT NULL REFERENCES public.wallet_accounts(id),
  amount integer NOT NULL,
  balance_after integer NOT NULL
);
CREATE TABLE public.wallet_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id uuid REFERENCES public.users(id),
  to_user_id uuid NOT NULL REFERENCES public.users(id),
  amount integer NOT NULL CHECK (amount > 0),
  note text,
  transaction_id uuid REFERENCES public.ledger_transactions(id),
  kind text NOT NULL DEFAULT 'gift',
  reversal_of uuid REFERENCES public.wallet_transfers(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid, action text, target_type text, target_id text, reason text
);

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'svc-key'::text $$;
CREATE FUNCTION public.get_current_exchange_rate() RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT 500::numeric $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS
$$ SELECT EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin', 'super_admin')) $$;
CREATE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type public.wallet_account_type) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
  IF v_id IS NULL THEN
    INSERT INTO public.wallet_accounts (user_id, account_type) VALUES (p_user_id, p_type) RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

-- ===================== live bodies (2026-12-24) =====================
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
CREATE OR REPLACE FUNCTION public.send_gift(p_from_user_id uuid, p_to_user_id uuid, p_amount integer, p_note text DEFAULT NULL::text, p_from_wallet wallet_account_type DEFAULT NULL::wallet_account_type, p_idempotency_key text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_from_type wallet_account_type;
  v_to_type   wallet_account_type;
  v_from_account_id UUID;
  v_to_account_id   UUID;
  v_from_balance INTEGER;
  v_to_balance   INTEGER;
  v_from_frozen  BOOLEAN;
  v_to_frozen    BOOLEAN;
  v_to_active    BOOLEAN;
  v_txn_id UUID;
  v_transfer_id UUID;
  v_dup UUID;
  v_from_unbacked INTEGER;
  v_rate numeric;
  v_unbacked_used INTEGER;
  v_backed_used INTEGER;
  v_backed_usd_cents numeric;
  v_metadata jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Forbidden: authentication required';
  END IF;
  IF NOT is_admin() AND auth.uid() <> p_from_user_id THEN
    RAISE EXCEPTION 'Forbidden: can only gift from your own wallet';
  END IF;

  IF auth.uid() <> p_from_user_id THEN
    INSERT INTO admin_actions (admin_id, action, target_type, target_id, reason)
    VALUES (auth.uid(), 'send_gift_on_behalf', 'user', p_from_user_id::TEXT, COALESCE(p_note, 'Regalo'));
  END IF;

  IF p_amount <= 0 THEN RAISE EXCEPTION 'Gift amount must be positive'; END IF;
  IF p_from_user_id = p_to_user_id THEN RAISE EXCEPTION 'Cannot gift to yourself'; END IF;

  IF p_from_wallet IS NOT NULL
     AND p_from_wallet NOT IN ('customer_cash'::wallet_account_type, 'tricicoin'::wallet_account_type) THEN
    RAISE EXCEPTION 'Invalid gift source wallet: %', p_from_wallet;
  END IF;

  SELECT is_active INTO v_to_active FROM users WHERE id = p_to_user_id;
  IF NOT COALESCE(v_to_active, false) THEN
    RAISE EXCEPTION 'Recipient not found or inactive';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT wt.id INTO v_dup
    FROM wallet_transfers wt
    JOIN ledger_transactions lt ON lt.id = wt.transaction_id
    WHERE lt.idempotency_key = p_idempotency_key
    LIMIT 1;
    IF v_dup IS NOT NULL THEN
      RETURN v_dup;
    END IF;
  END IF;

  SELECT id INTO v_dup
  FROM wallet_transfers
  WHERE from_user_id = p_from_user_id
    AND to_user_id = p_to_user_id
    AND amount = p_amount
    AND kind = 'gift'
    AND reversal_of IS NULL
    AND created_at > NOW() - INTERVAL '10 seconds'
  ORDER BY created_at DESC
  LIMIT 1;
  IF v_dup IS NOT NULL THEN
    RETURN v_dup;
  END IF;

  -- 00635: every gift e-mails and pushes the recipient with the sender's name and
  -- note, so the note keeps the apps' 500-character limit and a sender gets 20
  -- gifts a day. A refused or failed gift rolls back and does not count.
  IF length(p_note) > 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_note_too_long',
      MESSAGE = 'La nota del regalo no puede pasar de 500 caracteres.';
  END IF;
  IF NOT (SELECT r.allowed FROM public.check_rate_limit('send-gift:' || p_from_user_id::text, 20, 86400) r) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_rate_limited',
      MESSAGE = 'Enviaste demasiados regalos hoy. Intenta de nuevo más tarde.';
  END IF;

  v_from_type := COALESCE(p_from_wallet, _gift_wallet_type(p_from_user_id));
  v_to_type   := _gift_wallet_type(p_to_user_id);

  PERFORM ensure_wallet_account(p_from_user_id, v_from_type);
  PERFORM ensure_wallet_account(p_to_user_id, v_to_type);

  SELECT id, balance, is_frozen, COALESCE(unbacked_cup, 0)
    INTO v_from_account_id, v_from_balance, v_from_frozen, v_from_unbacked
    FROM wallet_accounts
    WHERE user_id = p_from_user_id AND account_type = v_from_type FOR UPDATE;
  IF COALESCE(v_from_frozen, false) THEN
    RAISE EXCEPTION 'Your wallet is frozen';
  END IF;
  IF v_from_balance < p_amount THEN
    RAISE EXCEPTION 'Insufficient balance. Available: %, Required: %', v_from_balance, p_amount;
  END IF;

  SELECT id, balance, is_frozen INTO v_to_account_id, v_to_balance, v_to_frozen
    FROM wallet_accounts
    WHERE user_id = p_to_user_id AND account_type = v_to_type FOR UPDATE;
  IF COALESCE(v_to_frozen, false) THEN
    RAISE EXCEPTION 'Recipient wallet is frozen';
  END IF;

  v_rate := public.get_current_exchange_rate();
  v_unbacked_used := LEAST(v_from_unbacked, p_amount);
  v_backed_used := p_amount - v_unbacked_used;
  v_backed_usd_cents := CASE WHEN v_rate > 0 THEN ROUND(v_backed_used / v_rate * 100) ELSE 0 END;
  v_metadata := jsonb_build_object('kind', 'gift', 'anchor_directives', jsonb_build_array(
    jsonb_build_object('account_id', v_from_account_id, 'unbacked_cup_delta', -v_unbacked_used, 'anchor_usd_cents_delta', -v_backed_usd_cents),
    jsonb_build_object('account_id', v_to_account_id,   'unbacked_cup_delta',  v_unbacked_used, 'anchor_usd_cents_delta',  v_backed_usd_cents)
  ));

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, description, metadata, created_by
  )
  VALUES (
    COALESCE(p_idempotency_key, 'gift:' || gen_random_uuid()::TEXT), 'transfer_out', 'posted', 'wallet_transfer',
    COALESCE(p_note, 'Regalo'), v_metadata, p_from_user_id
  )
  RETURNING id INTO v_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_from_account_id, -p_amount, v_from_balance - p_amount);
  UPDATE wallet_accounts SET balance = v_from_balance - p_amount, updated_at = NOW()
    WHERE id = v_from_account_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_to_account_id, p_amount, v_to_balance + p_amount);
  UPDATE wallet_accounts SET balance = v_to_balance + p_amount, updated_at = NOW()
    WHERE id = v_to_account_id;

  INSERT INTO wallet_transfers (from_user_id, to_user_id, amount, note, transaction_id, kind)
    VALUES (p_from_user_id, p_to_user_id, p_amount, p_note, v_txn_id, 'gift')
  RETURNING id INTO v_transfer_id;

  DECLARE
    v_service_key TEXT;
    v_from_name   TEXT;
  BEGIN
    v_service_key := get_service_role_key();
    IF v_service_key IS NOT NULL AND v_service_key <> '' THEN
      SELECT full_name INTO v_from_name FROM users WHERE id = p_from_user_id;
      PERFORM net.http_post(
        url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', v_service_key,
          'Authorization', 'Bearer ' || v_service_key
        ),
        body := jsonb_build_object(
          'user_id', p_to_user_id,
          'title', '🎁 Recibiste un regalo',
          'body', COALESCE(NULLIF(v_from_name, ''), 'Alguien')
                  || ' te regaló ' || p_amount::text || ' TriciCoin'
                  || CASE WHEN COALESCE(p_note, '') <> '' THEN ': ' || p_note ELSE '' END,
          'category', 'wallet_credit',
          'data', jsonb_build_object(
            'type', 'wallet_credit',
            'transfer_id', v_transfer_id::text,
            'amount', p_amount::text,
            'from_name', COALESCE(v_from_name, '')
          )
        )
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN v_transfer_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.recharge_driver_quota(
  p_driver_user_id uuid,
  p_amount integer,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $$
DECLARE
  v_account_id UUID;
  v_old_balance INTEGER;
  v_new_balance INTEGER;
  v_tx_id UUID;
  v_idem_key TEXT;
BEGIN
  -- BUG-157: gate. Only admin or trigger-context callers may credit
  -- driver_quota balances directly. Stripe payments go through
  -- process_stripe_driver_quota_recharge which has its own audit.
  IF pg_trigger_depth() = 0 AND NOT is_admin() THEN
    RAISE EXCEPTION 'Forbidden: recharge_driver_quota is admin/internal only';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Recharge amount must be positive';
  END IF;
  v_idem_key := COALESCE(p_idempotency_key, 'quota_recharge_' || gen_random_uuid()::TEXT);

  SELECT id INTO v_tx_id FROM ledger_transactions WHERE idempotency_key = v_idem_key;
  IF v_tx_id IS NOT NULL THEN
    SELECT balance INTO v_new_balance FROM wallet_accounts
    WHERE user_id = p_driver_user_id AND account_type = 'driver_quota';
    RETURN jsonb_build_object('balance', v_new_balance, 'already_processed', true);
  END IF;

  SELECT id, balance INTO v_account_id, v_old_balance
  FROM wallet_accounts
  WHERE user_id = p_driver_user_id AND account_type = 'driver_quota'
  FOR UPDATE;

  IF v_account_id IS NULL THEN
    INSERT INTO wallet_accounts (user_id, account_type, balance, held_balance, currency, is_active)
    VALUES (p_driver_user_id, 'driver_quota', 0, 0, 'TRC', true)
    RETURNING id, balance INTO v_account_id, v_old_balance;
  END IF;

  v_new_balance := v_old_balance + p_amount;
  v_tx_id := gen_random_uuid();
  INSERT INTO ledger_transactions (id, idempotency_key, type, status, reference_type, description, created_by)
  VALUES (v_tx_id, v_idem_key, 'quota_recharge', 'posted', 'quota', 'Quota recharge', p_driver_user_id);
  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_tx_id, v_account_id, p_amount, v_new_balance);
  UPDATE wallet_accounts SET balance = v_new_balance WHERE id = v_account_id;

  UPDATE driver_profiles
  SET grace_trips_remaining = 0, quota_blocked = false
  WHERE user_id = p_driver_user_id AND v_new_balance > 0;

  RETURN jsonb_build_object('balance', v_new_balance, 'already_processed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.recharge_driver_quota(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recharge_driver_quota(uuid, integer, text) TO authenticated, service_role;

DO $md5$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(e.fn || ' ' || md5(p.prosrc), ', ') INTO v_bad
  FROM (VALUES
    ('public.send_gift(uuid,uuid,integer,text,public.wallet_account_type,text)', '85c4972a325aabb56af981f5b82b5d5f'),
    ('public.recharge_driver_quota(uuid,integer,text)',                          '2b181f7278ffb260db46b5e53a32b1d1'),
    ('public.check_rate_limit(text,integer,integer)',                            '5a2e61635bf60849be2e5ca41cbd9889'),
    ('public._gift_wallet_type(uuid)',                                           'fc1d4ab1b1ad238af448e32c4064c22d')
  ) AS e(fn, want)
  JOIN pg_proc p ON p.oid = to_regprocedure(e.fn)
  WHERE md5(p.prosrc) <> e.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'the scaffold does not carry the production bodies: %', v_bad;
  END IF;
END
$md5$;
RESET ROLE;
