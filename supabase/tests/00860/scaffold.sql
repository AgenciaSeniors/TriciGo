-- Scaffold of the rehearsal of 00860: payment_intents, the wallet and the ledger with the columns, CHECKs and
-- grants production had on 2026-12-25, and the live bodies (live-bodies.sql, checked by md5).
-- get_current_exchange_rate() reads app.test_rate (default 1000), and cron_http_post writes its calls in a table.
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
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash','driver_cash','driver_hold','platform_revenue','platform_promotions','corporate_cash','driver_quota','tricicoin','platform_fx_reserve');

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
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  anchor_usd_cents numeric,
  unbacked_cup integer NOT NULL DEFAULT 0,
  UNIQUE (user_id, account_type),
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
  transaction_id uuid NOT NULL,
  account_id uuid NOT NULL,
  amount integer NOT NULL,
  balance_after integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE public.payment_intents (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL,
  tropipay_id text,
  payment_url text,
  short_url text,
  amount_cup integer NOT NULL,
  amount_usd numeric,
  exchange_rate numeric,
  status text NOT NULL DEFAULT 'created'::text,
  recharge_request_id uuid,
  transaction_id uuid,
  tropipay_reference text,
  tropipay_response jsonb,
  webhook_payload jsonb,
  error_message text,
  paid_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  corporate_account_id uuid,
  stripe_payment_intent_id text,
  payment_provider text DEFAULT 'stripe'::text,
  fee_usd numeric DEFAULT 0,
  intent_type text,
  ride_id uuid,
  card_brand text,
  card_last4 text,
  recharge_type text NOT NULL DEFAULT 'customer'::text,
  provider_error_code text,
  client_ip text,
  user_agent text,
  device_fingerprint text,
  metadata jsonb,
  provider_closed_at timestamp with time zone,
  provider_closed_status smallint,
  CONSTRAINT payment_intents_amount_cup_nonneg CHECK ((amount_cup >= 0)),
  CONSTRAINT payment_intents_amount_usd_nonneg CHECK (((amount_usd IS NULL) OR (amount_usd >= (0)::numeric))),
  CONSTRAINT payment_intents_fee_usd_nonneg CHECK (((fee_usd IS NULL) OR (fee_usd >= (0)::numeric))),
  CONSTRAINT payment_intents_recharge_type_chk CHECK ((recharge_type = ANY (ARRAY['customer'::text, 'driver_quota'::text, 'tricicoin'::text]))),
  CONSTRAINT payment_intents_status_check CHECK ((status = ANY (ARRAY['created'::text, 'pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'expired'::text, 'refunded'::text]))),
  CONSTRAINT payment_intents_tropipay_reference_key UNIQUE (tropipay_reference)
);
CREATE UNIQUE INDEX payment_intents_provider_txn_key ON public.payment_intents (stripe_payment_intent_id) WHERE stripe_payment_intent_id IS NOT NULL;
CREATE TABLE public.rpc_attempt_log (id bigint GENERATED ALWAYS AS IDENTITY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT SELECT ON public.payment_intents TO anon, authenticated;
ALTER TABLE public.payment_intents ENABLE ROW LEVEL SECURITY;
CREATE POLICY pi_own_select ON public.payment_intents FOR SELECT USING (user_id = auth.uid());
-- As in production until 2026-10-30: a new function can be executed by every role of the API.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE FUNCTION public.get_current_exchange_rate() RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT COALESCE(nullif(current_setting('app.test_rate', true), '')::numeric, 1000) $$;
-- The history of the rate. Production keeps all of it (15,091 rows since 2026-03-11, read on 2026-12-26).
CREATE TABLE public.exchange_rates (id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, source text, usd_cup_rate numeric,
  fetched_at timestamptz, is_current boolean DEFAULT false, created_at timestamptz DEFAULT now());
CREATE FUNCTION public.get_fresh_exchange_rate() RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT public.get_current_exchange_rate() $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'not-a-key'::text $$;
CREATE TABLE stub.http_calls (jobname text, body jsonb);
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS
$$ BEGIN INSERT INTO stub.http_calls VALUES (p_jobname, body); RETURN 1; END $$;

\ir live-bodies.sql
REVOKE ALL ON FUNCTION public.process_recharge_payment(uuid, jsonb), public.process_recharge_refund(uuid, jsonb),
  public._alert_recharge_refund_shortfall(uuid, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ledger_maintain_usd_anchor AFTER INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.tg_ledger_maintain_usd_anchor();
INSERT INTO public.platform_config VALUES ('business_notification_email', to_jsonb('ops@example.test'::text));
INSERT INTO public.wallet_accounts (user_id, account_type) VALUES ('00000000-0000-0000-0000-000000000001', 'platform_fx_reserve');

-- ── What the tests do ────────────────────────────────────────
CREATE FUNCTION stub.id(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(p)::uuid $$;
CREATE FUNCTION stub.wallet(p_user text, p_balance integer DEFAULT 0, p_unbacked integer DEFAULT 0, p_type text DEFAULT 'customer_cash') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.wallet_accounts (user_id, account_type, balance, unbacked_cup, anchor_usd_cents)
  VALUES (stub.id(p_user), p_type::public.wallet_account_type, p_balance, p_unbacked, (p_balance - p_unbacked) / 1000.0 * 100) $$;
-- A recharge that waits for its paid notice. p_usd at 1000 CUP.
CREATE FUNCTION stub.recharge(p_name text, p_user text, p_usd integer, p_type text DEFAULT 'customer') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.payment_intents (id, user_id, amount_usd, amount_cup, exchange_rate, status, payment_provider, intent_type, recharge_type, stripe_payment_intent_id, created_at)
  VALUES (stub.id(p_name), stub.id(p_user), p_usd, p_usd * 1000, 1000, 'pending', 'netopia', 'recharge', p_type, p_name, clock_timestamp()) $$;
CREATE FUNCTION stub.paid(p_name text) RETURNS uuid LANGUAGE sql AS $$ SELECT public.process_recharge_payment(stub.id(p_name), '{"amount": null}') $$;
CREATE FUNCTION stub.returned(p_name text) RETURNS uuid LANGUAGE sql AS $$ SELECT public.process_recharge_refund(stub.id(p_name), '{}') $$;
-- A ride paid from the balance: the trigger takes it from the promotions first, and the rest at the rate of now.
CREATE FUNCTION stub.spend(p_user text, p_cup integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_txn uuid; v_wallet record;
BEGIN
  SELECT id, balance INTO STRICT v_wallet FROM public.wallet_accounts WHERE user_id = stub.id(p_user) AND account_type = 'customer_cash';
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (gen_random_uuid()::text, 'ride_payment', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_wallet.id, -p_cup, v_wallet.balance - p_cup);
  UPDATE public.wallet_accounts SET balance = balance - p_cup WHERE id = v_wallet.id;
END $$;
CREATE FUNCTION stub.balance(p_user text) RETURNS integer LANGUAGE sql AS $$ SELECT balance FROM public.wallet_accounts WHERE user_id = stub.id(p_user) AND account_type = 'customer_cash' $$;
-- A person who recharged, spent all but p_left, and had that recharge returned.
CREATE FUNCTION stub.owes(p_user text, p_name text, p_usd integer, p_left integer DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.wallet_accounts WHERE user_id = stub.id(p_user)) THEN PERFORM stub.wallet(p_user); END IF;
  PERFORM stub.recharge(p_name, p_user, p_usd); PERFORM stub.paid(p_name);
  PERFORM stub.spend(p_user, stub.balance(p_user) - p_left); PERFORM stub.returned(p_name);
END $$;
RESET ROLE;

DO $live$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('process_recharge_payment', 'c90291275944a2e4305c8742b66a511a'), ('process_recharge_refund', 'f9a2baa4b88dd0d68c955725996c6f31'),
    ('tg_ledger_maintain_usd_anchor', '8456580fb85a99fbe8c523ed396ab37d'), ('_alert_recharge_refund_shortfall', '03ef5e2fe4d8d2d563ef762d86dfdaa2'),
    ('_wallet_movement_kind', 'fde67ea42fda08b51276f085a39e3f65'), ('_wallet_movement_group', '8f8e89492b08ce0087080b8267e7360e'),
    ('log_rpc_attempt', '0a902c34a1148dac5686403a7c941bc0'), ('revalue_anchored_wallets', 'f93f5b317b3ed8de5a1d5cd0e6e9e38c')) t(fn, md5) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = r.fn) IS DISTINCT FROM r.md5 THEN RAISE EXCEPTION '% is not the production body', r.fn; END IF;
  END LOOP;
END
$live$;
