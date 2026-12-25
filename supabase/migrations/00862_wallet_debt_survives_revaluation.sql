-- 00862: a wallet that owes money keeps owing it (TG-498).
--
-- The wallets of drivers (tricicoin) and companies (corporate_cash) can go below zero: a recharge that the bank
-- takes back after it was spent, a company ride above its balance, an adjustment. The balance is backed by
-- anchor_usd_cents (dollars) and unbacked_cup (pesos nobody backs), and neither can be negative, so nothing
-- recorded the debt. Every night revalue_anchored_wallets() put back "what backs the wallet", which was 0, and the
-- platform paid the debt. A recharge made before that night was backed whole, and erased it too. And when the
-- wallet had bonus money, the refund took its dollars, found none, left the bonus as it was, and the night gave
-- the refunded money back.
--
-- From here on:
--   * debt_cup is what the wallet owes, in pesos. It does not change with the dollar.
--   * A movement that takes more than there is writes the rest there, never above what the balance shows: who
--     spends the balance they see owes nothing, even if the dollar fell since the last night.
--   * Whatever comes in pays the debt first. Only the rest is backed, in the same proportion of dollars and pesos.
--   * A movement that takes dollars the wallet does not have takes the rest from its pesos.
--   * A bonus taken back above what is left of it stays forgiven, as decided in 00446.
--   * A recharge is backed by no fewer dollars than were paid. Its pesos are fixed when the payment opens; if the
--     dollar rose before the bank confirmed it, those pesos bought fewer dollars than the refund takes back, and a
--     recharge that nobody spent left a debt.
--   * The night leaves: dollars at the rate of the day + pesos - debt.
-- A rider's wallet stops at zero (CHECK wallet_accounts_customer_balance_non_negative), so it never owes here: what
-- a refund could not take from it is recorded in payment_intents (00639).
--
-- Both functions start from the bodies production had on 2026-12-25; any other body stops this file.

SET lock_timeout = '500ms';

DO $guard$
DECLARE r record; v_md5 text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.tg_ledger_maintain_usd_anchor()', '8456580fb85a99fbe8c523ed396ab37d', '9dd3caf47274e6bd0da1733493fcbaa3'),
    ('public.revalue_anchored_wallets()',      'f93f5b317b3ed8de5a1d5cd0e6e9e38c', '3e64936230d1929f6af1fb54e3485c52')) v(fn, before, after)
  LOOP
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = to_regprocedure(r.fn);
    IF v_md5 IS NULL OR v_md5 NOT IN (r.before, r.after) THEN
      RAISE EXCEPTION '00862: unexpected body of %: %', r.fn, COALESCE(v_md5, 'missing');
    END IF;
  END LOOP;
END
$guard$;

DO $column$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.wallet_accounts'::regclass AND attname = 'debt_cup' AND NOT attisdropped) THEN
    ALTER TABLE public.wallet_accounts ADD COLUMN debt_cup integer NOT NULL DEFAULT 0
      CONSTRAINT chk_debt_cup_nonneg CHECK (debt_cup >= 0);
    -- One that already is below zero (none on 2026-12-25) owes what it shows. With dollars left it does not owe: its
    -- balance is waiting for the next night.
    UPDATE public.wallet_accounts
       SET debt_cup = -balance, unbacked_cup = 0, anchor_usd_cents = CASE WHEN anchor_usd_cents IS NOT NULL THEN 0 END, updated_at = now()
     WHERE balance < 0 AND COALESCE(anchor_usd_cents, 0) = 0 AND account_type IN ('corporate_cash', 'tricicoin');
  END IF;
END
$column$;
COMMENT ON COLUMN public.wallet_accounts.debt_cup IS
  'Pesos this wallet owes (00862). balance = dollars at the rate of the last night + unbacked_cup - debt_cup. Kept by tg_ledger_maintain_usd_anchor.';

CREATE OR REPLACE FUNCTION public.tg_ledger_maintain_usd_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_type     public.wallet_account_type;
  v_txn_type public.ledger_entry_type;
  v_rate     numeric;
  v_meta     jsonb;
  v_dir      jsonb;
  -- 00862: what the wallet has, what this entry adds or takes, and what is left.
  v_anchor   numeric;
  v_unbacked integer;
  v_debt     integer;
  v_usd      numeric := 0;
  v_cup      integer := 0;
  v_paid     integer;
  v_left     numeric;
BEGIN
  SELECT account_type INTO v_type FROM public.wallet_accounts WHERE id = NEW.account_id;
  IF v_type IS NULL OR v_type NOT IN ('customer_cash', 'corporate_cash', 'tricicoin') THEN
    RETURN NEW;
  END IF;

  SELECT type, metadata INTO v_txn_type, v_meta FROM public.ledger_transactions WHERE id = NEW.transaction_id;
  IF v_txn_type IN ('fx_revaluation', 'ride_hold', 'ride_hold_release') THEN
    RETURN NEW;
  END IF;

  IF NEW.amount = 0 THEN RETURN NEW; END IF;

  IF v_meta ? 'anchor_directives' AND jsonb_typeof(v_meta->'anchor_directives') = 'array' THEN
    SELECT d INTO v_dir
    FROM jsonb_array_elements(v_meta->'anchor_directives') d
    WHERE (d->>'account_id')::uuid = NEW.account_id
    LIMIT 1;
  END IF;

  v_rate := public.get_current_exchange_rate();
  IF v_rate <= 0 THEN v_rate := NULL; END IF;
  IF v_rate IS NULL AND v_dir IS NULL AND v_txn_type <> 'promo_credit' THEN
    RETURN NEW;
  END IF;

  -- The same lock the UPDATE below takes: a movement of another session is read whole, or waits.
  SELECT COALESCE(anchor_usd_cents, 0), unbacked_cup, debt_cup INTO v_anchor, v_unbacked, v_debt
    FROM public.wallet_accounts WHERE id = NEW.account_id FOR NO KEY UPDATE;

  IF v_dir IS NOT NULL THEN
    v_usd := COALESCE((v_dir->>'anchor_usd_cents_delta')::numeric, 0);
    v_cup := COALESCE((v_dir->>'unbacked_cup_delta')::integer, 0);
  ELSIF v_txn_type = 'promo_credit' THEN
    IF v_unbacked + NEW.amount < 0 THEN
      RAISE NOTICE 'promo_credit clawback exceeds unbacked balance for wallet % (entry %)', NEW.account_id, NEW.id;
    END IF;
    v_cup := NEW.amount;
  ELSIF NEW.amount > 0 THEN
    v_usd := NEW.amount / v_rate * 100;
    IF v_txn_type = 'recharge' THEN
      v_usd := GREATEST(v_usd, (v_meta->>'amount_usd')::numeric * 100);
    END IF;
  ELSE
    v_cup := -LEAST(v_unbacked, -NEW.amount);
    v_usd := (NEW.amount - v_cup) / v_rate * 100;
  END IF;

  IF NEW.amount > 0 THEN
    -- What comes in pays the debt first; only the rest backs the wallet.
    v_paid := LEAST(v_debt, NEW.amount);
    IF v_paid > 0 THEN
      v_usd := v_usd * (NEW.amount - v_paid) / NEW.amount;
      v_cup := ROUND(v_cup::numeric * (NEW.amount - v_paid) / NEW.amount);
      v_debt := v_debt - v_paid;
    END IF;
  ELSIF v_rate IS NOT NULL AND (v_dir IS NOT NULL OR v_txn_type <> 'promo_credit') THEN
    -- What has to be left, at the rate of now. Below zero, that is a debt.
    v_left := v_anchor / 100 * v_rate + v_unbacked - v_debt + NEW.amount;
    IF v_anchor + v_usd < 0 THEN
      -- The wallet did not have all the dollars that this takes: its pesos are what is left of it.
      v_cup := ROUND(v_left) - v_unbacked;
    END IF;
    -- A debit only adds to the debt: balance_after can be older than the debt, when its caller read it without a lock.
    IF v_type <> 'customer_cash' THEN
      v_debt := v_debt + LEAST(GREATEST(0, -ROUND(v_left) - v_debt), GREATEST(0, -NEW.balance_after));
    END IF;
  END IF;

  UPDATE public.wallet_accounts
     -- A bonus gives no dollars, so a wallet that never had any keeps no anchor.
     SET anchor_usd_cents = CASE WHEN anchor_usd_cents IS NULL AND v_dir IS NULL AND v_txn_type = 'promo_credit' THEN NULL
                                 ELSE GREATEST(0, v_anchor + v_usd) END,
         unbacked_cup = GREATEST(0, v_unbacked + v_cup),
         debt_cup = v_debt,
         updated_at = now()
   WHERE id = NEW.account_id;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.revalue_anchored_wallets()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rate       numeric;
  v_fx_account uuid;
  v_fx_balance integer;
  r            RECORD;
  v_bal        integer;
  v_anchor     numeric;
  v_unbacked   integer;
  v_debt       integer;  -- 00862
  v_target     integer;
  v_delta      integer;
  v_txn_id     uuid;
  v_key        text;
  v_count      integer := 0;
  v_platform   uuid := '00000000-0000-0000-0000-000000000001';
  c_deadband   constant integer := 1;
BEGIN
  v_rate := public.get_fresh_exchange_rate();
  IF v_rate IS NULL OR v_rate <= 0 THEN
    RAISE WARNING 'revalue_anchored_wallets: no exchange rate; skipping';
    RETURN 0;
  END IF;

  SELECT id, balance INTO v_fx_account, v_fx_balance
    FROM public.wallet_accounts WHERE account_type = 'platform_fx_reserve' AND user_id = '00000000-0000-0000-0000-000000000001' LIMIT 1
    FOR UPDATE;
  IF v_fx_account IS NULL THEN
    RAISE WARNING 'revalue_anchored_wallets: platform_fx_reserve missing; skipping';
    RETURN 0;
  END IF;

  FOR r IN
    SELECT id FROM public.wallet_accounts
     WHERE account_type IN ('customer_cash', 'corporate_cash', 'tricicoin')
       AND anchor_usd_cents IS NOT NULL
     ORDER BY id
  LOOP
    SELECT balance, GREATEST(0, anchor_usd_cents), COALESCE(unbacked_cup, 0), debt_cup
      INTO v_bal, v_anchor, v_unbacked, v_debt
      FROM public.wallet_accounts WHERE id = r.id
      FOR UPDATE;

    -- 00862: a wallet that owes stays below zero.
    v_target := ROUND(v_anchor / 100.0 * v_rate)::int + v_unbacked - v_debt;
    v_delta  := v_target - v_bal;
    CONTINUE WHEN abs(v_delta) <= c_deadband;

    v_key := 'fx_reval:' || r.id::text || ':' || to_char((now() AT TIME ZONE 'UTC'), 'YYYYMMDD');
    IF EXISTS (SELECT 1 FROM public.ledger_transactions WHERE idempotency_key = v_key) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.ledger_transactions
      (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)
    VALUES
      (v_key, 'fx_revaluation', 'posted', 'wallet_account', r.id,
       'Ajuste por tipo de cambio (ancla USD)',
       jsonb_build_object('rate', v_rate, 'anchor_usd_cents', v_anchor, 'unbacked_cup', v_unbacked, 'debt_cup', v_debt, 'delta_cup', v_delta),
       v_platform)
    RETURNING id INTO v_txn_id;

    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, r.id, v_delta, v_target);
    UPDATE public.wallet_accounts SET balance = v_target, updated_at = now() WHERE id = r.id;

    v_fx_balance := v_fx_balance - v_delta;
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_fx_account, -v_delta, v_fx_balance);
    UPDATE public.wallet_accounts SET balance = v_fx_balance, updated_at = now() WHERE id = v_fx_account;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

RESET lock_timeout;

DO $check$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('public.tg_ledger_maintain_usd_anchor()', '9dd3caf47274e6bd0da1733493fcbaa3'), ('public.revalue_anchored_wallets()', '3e64936230d1929f6af1fb54e3485c52')) v(fn, want)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = r.fn::regprocedure AND prosecdef AND md5(replace(prosrc, chr(13), '')) = r.want) THEN
      RAISE EXCEPTION '00862: % is not the body of this file', r.fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.revalue_anchored_wallets()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.revalue_anchored_wallets()', 'EXECUTE') THEN
    RAISE EXCEPTION '00862: a client can run the revaluation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.ledger_entries'::regclass
     AND tgfoid = 'public.tg_ledger_maintain_usd_anchor()'::regprocedure AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00862: the trigger that keeps the anchor is missing';
  END IF;
END
$check$;
