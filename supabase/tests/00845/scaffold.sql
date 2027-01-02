-- Scaffold of the 00845 rehearsal: the one of 00840 with that migration applied, plus the ledger with
-- the columns and CHECKs of production, the exchange rate, the nightly revaluation and the live
-- functions 00845 patches (live-bodies.sql). Company A (Ana's, with Beto as its second admin and Cora
-- as its employee) is enrolled; B is Dani's and is not. Eva is a platform admin.
\ir ../00840/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00840_business_pilot_switch.sql

CREATE TYPE public.ledger_entry_type AS ENUM ('recharge','ride_payment','ride_hold','ride_hold_release','commission','transfer_in','transfer_out','promo_credit','redemption','adjustment','insurance_premium','refund','quota_deduction','quota_recharge','fx_revaluation');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending','posted','archived','reversed');
ALTER TABLE public.wallet_accounts
  ADD COLUMN currency text NOT NULL DEFAULT 'TRC', ADD COLUMN is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN anchor_usd_cents numeric, ADD COLUMN unbacked_cup integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT chk_anchor_usd_cents_nonneg CHECK (anchor_usd_cents IS NULL OR anchor_usd_cents >= 0),
  ADD CONSTRAINT chk_unbacked_cup_nonneg CHECK (unbacked_cup >= 0),
  ADD CONSTRAINT wallet_accounts_customer_balance_non_negative CHECK (account_type <> 'customer_cash' OR balance >= 0);
ALTER TABLE public.wallet_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY wa_select ON public.wallet_accounts FOR SELECT USING (user_id = (SELECT auth.uid()) OR is_admin());
GRANT SELECT ON public.wallet_accounts TO anon, authenticated;
GRANT ALL ON public.wallet_accounts TO service_role;
CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), idempotency_key text NOT NULL UNIQUE,
  type public.ledger_entry_type NOT NULL, status public.ledger_transaction_status NOT NULL DEFAULT 'pending',
  reference_type text, reference_id uuid, description text NOT NULL DEFAULT '', metadata jsonb DEFAULT '{}',
  created_by uuid REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id uuid NOT NULL REFERENCES public.ledger_transactions(id),
  account_id uuid NOT NULL REFERENCES public.wallet_accounts(id), amount integer NOT NULL, balance_after integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX idx_ledger_entries_account ON public.ledger_entries (account_id, created_at DESC);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.exchange_rates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), usd_cup_rate numeric NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(), is_current boolean NOT NULL DEFAULT true);
CREATE TABLE public.payment_intents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
  amount_cup integer NOT NULL, status text NOT NULL DEFAULT 'created', corporate_account_id uuid,
  created_at timestamptz NOT NULL DEFAULT now());
GRANT ALL ON public.payment_intents TO service_role;

-- What prepare_account_deletion reads. The two functions it calls at the end answer that all went well.
ALTER TABLE public.rides ADD COLUMN driver_id uuid;
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE public.ride_splits (ride_id uuid, user_id uuid, accepted_at timestamptz);
CREATE TABLE public.incident_reports (against_user_id uuid, status text);
CREATE TABLE public.ride_disputes (opened_by uuid, respondent_id uuid, resolved_at timestamptz, status text);
CREATE FUNCTION public.settle_and_scrub_for_deletion(p_user_id uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION public.anonymize_user_references(p_user_id uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;

\ir live-bodies.sql
REVOKE ALL ON FUNCTION public.get_corporate_balance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_corporate_balance(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.prepare_account_deletion(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(uuid) TO service_role;
CREATE TRIGGER trg_ledger_maintain_usd_anchor AFTER INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.tg_ledger_maintain_usd_anchor();
RESET SESSION AUTHORIZATION;

INSERT INTO public.users (id, role, full_name) VALUES ('00000000-0000-0000-0000-000000000001', 'super_admin', 'TriciGo');
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES ('00000000-0000-0000-0000-000000000001', 'platform_fx_reserve', 0);
INSERT INTO public.exchange_rates (usd_cup_rate) VALUES (1000);
-- The wallet of the person who created A: what every company of theirs spends today.
UPDATE public.wallet_accounts SET balance = 5000, anchor_usd_cents = 500
  WHERE user_id = 'a0000000-0000-4000-8000-000000000001' AND account_type = 'corporate_cash';
SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000005', false);
SELECT public.admin_set_business_pilot('aaaaaaaa-0000-4000-8000-00000000000a', true, 'Piloto de prueba');
SELECT set_config('request.jwt.claim.sub', '', false);
