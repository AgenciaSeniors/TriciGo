-- Scaffold of the rehearsal of 00860, for recharges/ and debt/: the wallets, the ledger and the recharges with the columns,
-- CHECKs and grants production had on 2026-12-25, and the live bodies (live-bodies.sql, checked by md5). The exchange rate
-- goes through the functions of production too. cron_http_post writes its calls in a table.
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
CREATE TABLE public.wallet_transfers (id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, from_user_id uuid, to_user_id uuid, amount integer NOT NULL CHECK (amount > 0), note text,
  transaction_id uuid, kind text, reversal_of uuid, reversed_at timestamptz, reversed_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rpc_attempt_log (id bigint GENERATED ALWAYS AS IDENTITY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT SELECT ON public.payment_intents TO anon, authenticated;
ALTER TABLE public.payment_intents ENABLE ROW LEVEL SECURITY;
CREATE POLICY pi_own_select ON public.payment_intents FOR SELECT USING (user_id = auth.uid());
-- As in production until 2026-10-30: a new function can be executed by every role of the API.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

-- Every rate there was. Production keeps all of them (15,091 rows since 2026-03-11, read on 2026-12-26).
CREATE TABLE public.exchange_rates (id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, source text, usd_cup_rate numeric,
  fetched_at timestamptz, is_current boolean DEFAULT false, created_at timestamptz DEFAULT now());
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT COALESCE((SELECT role IN ('admin', 'super_admin') FROM public.users WHERE id = auth.uid()), false) $$;
CREATE FUNCTION public.check_rate_limit(p_key text, p_max integer, p_window integer) RETURNS TABLE (allowed boolean) LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'not-a-key'::text $$;
CREATE TABLE stub.http_calls (jobname text, body jsonb);
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS
$$ BEGIN INSERT INTO stub.http_calls VALUES (p_jobname, body); RETURN 1; END $$;

\ir live-bodies.sql
REVOKE ALL ON FUNCTION public.process_recharge_payment(uuid, jsonb), public.process_recharge_refund(uuid, jsonb),
  public._alert_recharge_refund_shortfall(uuid, uuid, integer, integer), public.revalue_anchored_wallets() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ledger_maintain_usd_anchor AFTER INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.tg_ledger_maintain_usd_anchor();
INSERT INTO public.platform_config VALUES ('business_notification_email', to_jsonb('ops@example.test'::text));
INSERT INTO public.wallet_accounts (user_id, account_type) VALUES ('00000000-0000-0000-0000-000000000001', 'platform_fx_reserve');
INSERT INTO public.users (id, role) VALUES (md5('admin')::uuid, 'admin');

CREATE FUNCTION stub.id(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(p)::uuid $$;
-- The exchange rate from now on, read p_hours ago. As upsert_exchange_rate leaves it, without its limit to how much it can jump.
-- The trigger keeps the rate it read for a wallet until the transaction ends, and the cases change it many times in one: this begins another one.
CREATE FUNCTION stub.rate(p numeric, p_hours integer DEFAULT 0) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('app.wallet_rates', '', true);
  UPDATE public.exchange_rates SET is_current = false WHERE is_current;
  INSERT INTO public.exchange_rates (source, usd_cup_rate, fetched_at, is_current, created_at)
  VALUES ('rehearsal', p, now() - make_interval(hours => p_hours), true, clock_timestamp()) $$;
-- What happened until now was this much earlier.
CREATE FUNCTION stub.earlier(p interval DEFAULT '1 hour') RETURNS void LANGUAGE sql AS $$
  UPDATE public.exchange_rates SET created_at = created_at - p; UPDATE public.ledger_transactions SET created_at = created_at - p;
  UPDATE public.ledger_entries SET created_at = created_at - p $$;
-- What somebody writes by hand in the list of 00860 for the recharges credited before it, after looking at each wallet: the dollars
-- that each one put in. run.sh writes them there (listed).
CREATE TABLE stub.looked (txn_id uuid PRIMARY KEY, cup integer NOT NULL, usd_cents numeric NOT NULL);
CREATE FUNCTION stub.looked_at() RETURNS void LANGUAGE sql AS $$
  INSERT INTO stub.looked SELECT t.id, pi.amount_cup, pi.amount_cup / (SELECT r.usd_cup_rate FROM public.exchange_rates r WHERE r.created_at < t.created_at ORDER BY r.created_at DESC LIMIT 1) * 100
    FROM public.payment_intents pi JOIN public.ledger_transactions t ON pi.transaction_id = t.id AND t.type = 'recharge' $$;
SELECT stub.rate(1000), stub.earlier();
RESET ROLE;

DO $live$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('process_recharge_payment', 'c90291275944a2e4305c8742b66a511a'), ('process_recharge_refund', 'f9a2baa4b88dd0d68c955725996c6f31'),
    ('tg_ledger_maintain_usd_anchor', '8456580fb85a99fbe8c523ed396ab37d'), ('_alert_recharge_refund_shortfall', '03ef5e2fe4d8d2d563ef762d86dfdaa2'),
    ('revalue_anchored_wallets', 'f93f5b317b3ed8de5a1d5cd0e6e9e38c'), ('admin_adjust_wallet', '7cb352514d16b3c341197f5c1f165f19'),
    ('log_rpc_attempt', '0a902c34a1148dac5686403a7c941bc0'), ('_wallet_movement_kind', 'fde67ea42fda08b51276f085a39e3f65'), ('_wallet_movement_group', '8f8e89492b08ce0087080b8267e7360e'),
    ('_gift_wallet_type', 'fc1d4ab1b1ad238af448e32c4064c22d'), ('send_gift', '48ee28b29ab142c705e61e30d6c4575c'), ('admin_reverse_gift', '87c784a97d0f98d6f08844fba76cb323'), ('_business_hold_move', '8ba2aab66409a2cfca45a47f3c676c43'),
    ('ensure_wallet_account', '6f01c44a2ecd5afe0b625347b43c203f'), ('get_current_exchange_rate', '7377e83a3477419ad6c3897dca8a2835'), ('get_fresh_exchange_rate', 'd693ecd2ee205bb782a486e2e8e8b9c7'), ('upsert_exchange_rate', 'b3439bec317d45dd7e95f5b454fe9df3')) v(fn, md5)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = r.fn) IS DISTINCT FROM r.md5 THEN RAISE EXCEPTION '% is not the production body', r.fn; END IF;
  END LOOP;
END
$live$;
