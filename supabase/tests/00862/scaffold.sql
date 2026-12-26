-- Scaffold of the rehearsal of 00862: the wallets, the ledger and the recharges with the columns and CHECKs
-- production had on 2026-12-25, and the live bodies (live-bodies.sql, checked by md5).
-- Both exchange rate functions read app.test_rate (default 1000).
SET client_min_messages = warning;

DO $roles$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA auth AUTHORIZATION postgres;
CREATE SCHEMA stub AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth, stub TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TYPE public.ledger_entry_type AS ENUM ('recharge','ride_payment','ride_hold','ride_hold_release','commission','transfer_in','transfer_out','promo_credit','redemption','adjustment','insurance_premium','refund','quota_deduction','quota_recharge','fx_revaluation');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending','posted','archived','reversed');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash','driver_cash','driver_hold','platform_revenue','platform_promotions','corporate_cash','driver_quota','tricicoin','platform_fx_reserve','business_hold');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer', full_name text, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.admin_actions (id bigint GENERATED ALWAYS AS IDENTITY, admin_id uuid, action text, target_type text, target_id text, reason text);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, created_by uuid);

CREATE TABLE public.wallet_accounts (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid,
  account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0,
  held_balance integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'TRC'::text,
  is_active boolean NOT NULL DEFAULT true,
  is_frozen boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  anchor_usd_cents numeric,
  unbacked_cup integer NOT NULL DEFAULT 0,
  corporate_account_id uuid,
  UNIQUE (user_id, account_type),
  CONSTRAINT wallet_accounts_business_not_negative CHECK (corporate_account_id IS NULL OR balance >= 0),
  CONSTRAINT chk_anchor_usd_cents_nonneg CHECK (((anchor_usd_cents IS NULL) OR (anchor_usd_cents >= (0)::numeric))),
  CONSTRAINT chk_unbacked_cup_nonneg CHECK ((unbacked_cup >= 0)),
  CONSTRAINT wallet_accounts_customer_balance_non_negative CHECK (((account_type <> 'customer_cash'::wallet_account_type) OR (balance >= 0)))
);
CREATE TABLE public.ledger_transactions (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  idempotency_key text NOT NULL UNIQUE,
  type public.ledger_entry_type NOT NULL,
  status public.ledger_transaction_status NOT NULL DEFAULT 'pending'::ledger_transaction_status,
  reference_type text,
  reference_id uuid,
  description text NOT NULL DEFAULT ''::text,
  metadata jsonb,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE public.ledger_entries (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES public.ledger_transactions (id),
  account_id uuid NOT NULL REFERENCES public.wallet_accounts (id),
  amount integer NOT NULL,
  balance_after integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE TABLE public.payment_intents (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL,
  amount_cup integer NOT NULL,
  amount_usd numeric,
  exchange_rate numeric,
  status text NOT NULL DEFAULT 'created'::text,
  transaction_id uuid,
  webhook_payload jsonb,
  error_message text,
  paid_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  corporate_account_id uuid,
  stripe_payment_intent_id text,
  payment_provider text DEFAULT 'stripe'::text,
  fee_usd numeric DEFAULT 0,
  recharge_type text NOT NULL DEFAULT 'customer'::text
);

CREATE TABLE public.wallet_transfers (id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, from_user_id uuid, to_user_id uuid, amount integer, note text,
  transaction_id uuid, kind text, reversal_of uuid, reversed_at timestamptz, reversed_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rpc_attempt_log (id bigint GENERATED ALWAYS AS IDENTITY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid, outcome text, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
-- Every rate there was. Production keeps all of them.
CREATE TABLE public.exchange_rates (id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, source text, usd_cup_rate numeric, fetched_at timestamptz, is_current boolean DEFAULT false, created_at timestamptz DEFAULT now());
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT COALESCE((SELECT role IN ('admin', 'super_admin') FROM public.users WHERE id = auth.uid()), false) $$;
CREATE FUNCTION public.check_rate_limit(p_key text, p_max integer, p_window integer) RETURNS TABLE (allowed boolean) LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type public.wallet_account_type) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.wallet_accounts (user_id, account_type) VALUES (p_user_id, p_type) ON CONFLICT (user_id, account_type) DO UPDATE SET updated_at = now() RETURNING id $$;

CREATE FUNCTION public.get_current_exchange_rate() RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT COALESCE(nullif(current_setting('app.test_rate', true), '')::numeric, 1000) $$;
CREATE FUNCTION public.get_fresh_exchange_rate() RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT public.get_current_exchange_rate() $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'not-a-key'::text $$;
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;

\ir live-bodies.sql
REVOKE ALL ON FUNCTION public.revalue_anchored_wallets() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_recharge_payment(uuid, jsonb), public.process_recharge_refund(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revalue_anchored_wallets() TO service_role;
CREATE TRIGGER trg_ledger_maintain_usd_anchor AFTER INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.tg_ledger_maintain_usd_anchor();

INSERT INTO public.wallet_accounts (user_id, account_type) VALUES ('00000000-0000-0000-0000-000000000001', 'platform_fx_reserve');
INSERT INTO public.users (id, role) VALUES (md5('admin')::uuid, 'admin');

-- ── What the tests do ────────────────────────────────────────
CREATE FUNCTION stub.id(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(p)::uuid $$;
CREATE FUNCTION stub.rate(p numeric) RETURNS void LANGUAGE sql AS $$ SELECT set_config('app.test_rate', p::text, false) $$;
-- An empty wallet. 'corp' is the wallet of the person who created that company.
CREATE FUNCTION stub.open(p_who text, p_type text DEFAULT 'tricicoin') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.wallet_accounts (user_id, account_type, anchor_usd_cents) VALUES (stub.id(p_who), p_type::public.wallet_account_type, 0);
  INSERT INTO public.users (id, role) VALUES (stub.id(p_who), CASE p_type WHEN 'tricicoin' THEN 'driver' ELSE 'customer' END) ON CONFLICT DO NOTHING;
  IF p_type = 'corporate_cash' THEN INSERT INTO public.corporate_accounts VALUES (stub.id(p_who || ' company'), stub.id(p_who)); END IF;
END $$;
CREATE FUNCTION stub.wallet(p_who text) RETURNS public.wallet_accounts LANGUAGE sql AS $$ SELECT * FROM public.wallet_accounts WHERE user_id = stub.id(p_who) $$;
CREATE FUNCTION stub.balance(p_who text) RETURNS integer LANGUAGE sql AS $$ SELECT balance FROM public.wallet_accounts WHERE user_id = stub.id(p_who) $$;
-- A business of the pilot: one wallet for what it has and one for what is reserved, with no user (00845). Its credit, and a
-- reserve through the real function with the dollars _business_hold_open and _business_hold_release (00847) give it.
CREATE FUNCTION stub.business(p_who text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.wallet_accounts (id, corporate_account_id, account_type, anchor_usd_cents)
  VALUES (stub.id(p_who || ' has'), stub.id(p_who), 'corporate_cash', 0), (stub.id(p_who || ' reserved'), stub.id(p_who), 'business_hold', NULL) $$;
CREATE FUNCTION stub.business_credit(p_who text, p_amount integer) RETURNS void LANGUAGE sql AS $$
  UPDATE public.wallet_accounts SET balance = balance + p_amount WHERE id = stub.id(p_who || ' has');
  WITH t AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type, metadata)
    VALUES (gen_random_uuid()::text, 'recharge', 'posted', 'business_credit', jsonb_build_object('anchor_directives', jsonb_build_array(
      jsonb_build_object('account_id', stub.id(p_who || ' has'), 'anchor_usd_cents_delta', p_amount / public.get_current_exchange_rate() * 100)))) RETURNING id)
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    SELECT t.id, w.id, p_amount, w.balance + p_amount FROM t, public.wallet_accounts w WHERE w.id = stub.id(p_who || ' has') $$;
CREATE FUNCTION stub.reserve(p_who text, p_amount integer) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE w public.wallet_accounts; v_unbacked integer; v_anchor numeric;
BEGIN
  SELECT * INTO w FROM public.wallet_accounts WHERE id = stub.id(p_who || ' has');
  v_unbacked := LEAST(w.unbacked_cup, p_amount); v_anchor := LEAST(w.anchor_usd_cents, (p_amount - v_unbacked) / public.get_current_exchange_rate() * 100);
  PERFORM public._business_hold_move('transfer_out', 'business_hold', gen_random_uuid(), 'Reserva', w.id, stub.id(p_who || ' reserved'), p_amount, -v_anchor, -v_unbacked);
  RETURN v_anchor;
END $$;
CREATE FUNCTION stub.release(p_who text, p_amount integer, p_anchor numeric) RETURNS void LANGUAGE sql AS $$
  SELECT public._business_hold_move('transfer_in', 'business_hold_release', gen_random_uuid(), 'Devolución', stub.id(p_who || ' has'), stub.id(p_who || ' reserved'), -p_amount, p_anchor, 0) $$;
CREATE FUNCTION stub.business_has(p_who text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', w.balance, to_jsonb(w) ->> 'debt_cup', round(w.anchor_usd_cents)) FROM public.wallet_accounts w WHERE id = stub.id(p_who || ' has') $$;
-- One movement: the wallet is locked and the entry carries the balance it leaves, as in most functions of production.
CREATE FUNCTION stub.move(p_who text, p_amount integer, p_type text DEFAULT 'commission', p_usd_cents numeric DEFAULT NULL, p_unbacked integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_balance integer; v_txn uuid;
BEGIN
  SELECT id, balance INTO v_id, v_balance FROM public.wallet_accounts WHERE user_id = stub.id(p_who) FOR UPDATE;
  INSERT INTO public.ledger_transactions (idempotency_key, type, status, metadata)
  VALUES (gen_random_uuid()::text, p_type::public.ledger_entry_type, 'posted', CASE WHEN p_usd_cents IS NOT NULL OR p_unbacked IS NOT NULL
    THEN jsonb_build_object('anchor_directives', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('account_id', v_id, 'anchor_usd_cents_delta', p_usd_cents, 'unbacked_cup_delta', p_unbacked)))) END)
  RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, p_amount, v_balance + p_amount);
  UPDATE public.wallet_accounts SET balance = balance + p_amount WHERE id = v_id;
END $$;
-- A recharge paid now through the real function. Its pesos are the ones of the rate when it was opened: the one of now, unless p_opened says so.
CREATE FUNCTION stub.recharge(p_who text, p_name text, p_usd integer, p_opened numeric DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_type text := (SELECT account_type::text FROM public.wallet_accounts WHERE user_id = stub.id(p_who)); v_rate numeric := COALESCE(p_opened, public.get_current_exchange_rate());
BEGIN
  INSERT INTO public.payment_intents (id, user_id, amount_usd, amount_cup, exchange_rate, status, payment_provider, recharge_type, corporate_account_id, stripe_payment_intent_id)
  VALUES (stub.id(p_name), stub.id(p_who), p_usd, p_usd * v_rate, v_rate, 'pending', 'netopia', CASE v_type WHEN 'tricicoin' THEN 'tricicoin' ELSE 'customer' END,
    CASE v_type WHEN 'corporate_cash' THEN stub.id(p_who || ' company') END, p_name);
  PERFORM public.process_recharge_payment(stub.id(p_name), '{"amount": null}');
END $$;
CREATE FUNCTION stub.returned(p_name text) RETURNS void LANGUAGE sql AS $$ SELECT public.process_recharge_refund(stub.id(p_name), '{}') $$;
CREATE FUNCTION stub.adjust(p_who text, p_amount integer) RETURNS void LANGUAGE sql AS $$
  SELECT public.admin_adjust_wallet(stub.id(p_who), (SELECT account_type FROM public.wallet_accounts WHERE user_id = stub.id(p_who)), p_amount, 'rehearsal', stub.id('admin')) $$;
-- A gift through the real function, and an administrator who takes it back. Both tell the wallets how many dollars move.
CREATE FUNCTION stub.gift(p_from text, p_to text, p_amount integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', stub.id(p_from)::text, true); v := public.send_gift(stub.id(p_from), stub.id(p_to), p_amount);
  PERFORM set_config('request.jwt.claim.sub', '', true); RETURN v;
END $$;
CREATE FUNCTION stub.ungift(p_gift uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', stub.id('admin')::text, true); PERFORM public.admin_reverse_gift(p_gift, stub.id('admin'));
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;
-- A number below p_n that depends only on the movement, so two databases make the same choices.
CREATE FUNCTION stub.pick(p_i integer, p_what text, p_n integer) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT (('x' || substr(md5(p_i || p_what), 1, 7))::bit(28)::integer) % p_n $$;
-- The task of the night. A wallet is revalued once a day, so its key is renamed to let the next night run.
CREATE FUNCTION stub.night() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v integer;
BEGIN
  v := public.revalue_anchored_wallets();
  UPDATE public.ledger_transactions SET idempotency_key = gen_random_uuid()::text WHERE idempotency_key LIKE 'fx_reval:%';
  RETURN v;
END $$;
RESET ROLE;

DO $live$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('process_recharge_payment', 'c90291275944a2e4305c8742b66a511a'), ('process_recharge_refund', 'f9a2baa4b88dd0d68c955725996c6f31'),
    ('tg_ledger_maintain_usd_anchor', '8456580fb85a99fbe8c523ed396ab37d'), ('_alert_recharge_refund_shortfall', '03ef5e2fe4d8d2d563ef762d86dfdaa2'),
    ('revalue_anchored_wallets', 'f93f5b317b3ed8de5a1d5cd0e6e9e38c'), ('admin_adjust_wallet', '7cb352514d16b3c341197f5c1f165f19'),
    ('log_rpc_attempt', '0a902c34a1148dac5686403a7c941bc0'), ('_wallet_movement_kind', 'fde67ea42fda08b51276f085a39e3f65'), ('_wallet_movement_group', '8f8e89492b08ce0087080b8267e7360e'),
    ('_gift_wallet_type', 'fc1d4ab1b1ad238af448e32c4064c22d'), ('send_gift', '48ee28b29ab142c705e61e30d6c4575c'), ('admin_reverse_gift', '87c784a97d0f98d6f08844fba76cb323'), ('_business_hold_move', '8ba2aab66409a2cfca45a47f3c676c43')) v(fn, md5)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = r.fn) IS DISTINCT FROM r.md5 THEN RAISE EXCEPTION '% is not the production body', r.fn; END IF;
  END LOOP;
END
$live$;
