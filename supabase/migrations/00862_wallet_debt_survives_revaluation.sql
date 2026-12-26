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
--   * A gift moves the same dollars out of one wallet and into the other, with their decimals. They were rounded to a
--     whole cent, and the night paid the difference: a gift of 1,005 out of 1,009 left 1,014 in the two wallets.
--   * The night leaves: dollars at the rate of the day + pesos - debt.
-- A rider's wallet stops at zero (CHECK wallet_accounts_customer_balance_non_negative), so it never owes here: what
-- a refund could not take from it is recorded in payment_intents (00639).
--
-- Goes after 00860 (TG-493): its recharges write down how many dollars they put in, and here a returned one takes those
-- from any wallet. Without that, one that was paid at another rate than the one it was asked at, and that nobody spent,
-- would leave a debt.
--
-- Every function starts from the body production had on 2026-12-26; any other body stops this file.
--
-- Rehearsal: supabase/tests/00862/run.sh

SET lock_timeout = '500ms';

DO $guard$
DECLARE r record; v_md5 text;
BEGIN
  IF to_regprocedure('public._recover_recharge_shortfall(uuid)') IS NULL THEN RAISE EXCEPTION '00862: 00860 goes first'; END IF;
  FOR r IN SELECT * FROM (VALUES
    ('public.tg_ledger_maintain_usd_anchor()', '8456580fb85a99fbe8c523ed396ab37d', '8eedd8464c13892f770f04c2fe2a575d'),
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
DECLARE
  -- What each of these wallets really has, said by whoever applies this: {"<wallet id>": pesos}. Below zero, it owes them.
  v_said   jsonb := COALESCE(NULLIF(current_setting('app.m00862_worth', true), ''), '{}')::jsonb;
  v_rate   numeric := public.get_current_exchange_rate();
  r        record;
  v_worth  integer;
  v_behind integer;
  v_anchor numeric;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.wallet_accounts'::regclass AND attname = 'debt_cup' AND NOT attisdropped) THEN RETURN; END IF;
  ALTER TABLE public.wallet_accounts ADD COLUMN debt_cup integer NOT NULL DEFAULT 0
    CONSTRAINT chk_debt_cup_nonneg CHECK (debt_cup >= 0);
  -- A wallet of a driver or a company that is below zero, or that had a recharge returned: there was none of either on
  -- 2026-12-26. One below zero can owe that money, or show only what the dollar rose since the last night. And until now
  -- a refund left behind the wallet the bonus that had paid for it. Nothing in it tells these apart: somebody looks at
  -- its movements and says it. Asking first is safe: if this waits for the night, the debt is gone, as today.
  FOR r IN SELECT w.id, w.balance, COALESCE(w.anchor_usd_cents, 0) AS anchor, w.unbacked_cup FROM public.wallet_accounts w
            WHERE w.account_type IN ('corporate_cash', 'tricicoin')
              AND (w.balance < 0 OR EXISTS (SELECT 1 FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id
                                             WHERE e.account_id = w.id AND t.idempotency_key LIKE 'recharge\_refund\_%'))
            ORDER BY w.id FOR UPDATE OF w LOOP
    v_worth := (v_said ->> r.id::text)::integer;
    v_behind := ROUND(r.anchor / 100 * v_rate)::integer + r.unbacked_cup;
    IF v_worth IS NULL OR v_worth NOT BETWEEN LEAST(r.balance, 0) AND v_behind THEN
      RAISE EXCEPTION '00862: wallet % shows % with % behind it, and nothing says what it really has', r.id, r.balance, v_behind
        USING HINT = format('Look at its movements and, in the same session, SET app.m00862_worth = ''{"%s": <pesos it has, or what it owes as a negative number>}''', r.id);
    END IF;
    -- Its dollars stay as far as they fit in what it has; the rest of it is pesos.
    v_anchor := LEAST(r.anchor, GREATEST(v_worth, 0) / v_rate * 100);
    IF v_worth = v_behind THEN v_anchor := r.anchor; END IF;
    UPDATE public.wallet_accounts
       SET debt_cup = GREATEST(-v_worth, 0), anchor_usd_cents = v_anchor,
           unbacked_cup = GREATEST(v_worth - ROUND(v_anchor / 100 * v_rate)::integer, 0), updated_at = now()
     WHERE id = r.id;
  END LOOP;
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
  v_balance  integer;
  v_ref      text;
BEGIN
  SELECT account_type INTO v_type FROM public.wallet_accounts WHERE id = NEW.account_id;
  IF v_type IS NULL OR v_type NOT IN ('customer_cash', 'corporate_cash', 'tricicoin') THEN
    RETURN NEW;
  END IF;

  SELECT type, metadata, reference_type INTO v_txn_type, v_meta, v_ref FROM public.ledger_transactions WHERE id = NEW.transaction_id;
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
  SELECT COALESCE(anchor_usd_cents, 0), unbacked_cup, debt_cup, balance INTO v_anchor, v_unbacked, v_debt, v_balance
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
    IF v_type <> 'customer_cash' AND v_left < 0 THEN
      -- The balance that this leaves. Whoever takes money writes the entry first and then the wallet; only
      -- admin_adjust_wallet ('admin_action') does it the other way round. It is not worked out from balance_after:
      -- complete_ride_and_pay reads the one it adds to without a lock, and another movement can land in between, even one
      -- that makes the two numbers match by chance.
      IF v_ref IS DISTINCT FROM 'admin_action' THEN
        v_balance := v_balance + (SELECT sum(amount) FROM public.ledger_entries WHERE transaction_id = NEW.transaction_id AND account_id = NEW.account_id);
      END IF;
      v_debt := GREATEST(v_debt, LEAST(-ROUND(v_left), -v_balance));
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

-- ── The functions that move the dollars of a wallet ──────────
-- * A gift, and an administrator who takes it back: the dollars with their decimals.
-- * A recharge writes down how much of it paid a debt.
-- * A recharge that comes back does with a driver or a company what 00860 does with a rider: the wallet is brought up to
--   date, and then the dollars that the recharge put in leave at that rate. What is not behind the wallet any more is
--   owed; and what had paid a debt is that debt again, in the same pesos. So one that nobody spent leaves nothing.
--   With the dollars of the card and a balance of the last night, it could leave it below zero, or with pesos to give away.
DO $patches$
DECLARE r record; v_md5 text; v_def text; v_old text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.send_gift(uuid,uuid,integer,text,wallet_account_type,text)', '48ee28b29ab142c705e61e30d6c4575c', '6506c1fadff13fa1229c7d113f0d6830',
      ARRAY['ROUND(v_backed_used / v_rate * 100)', 'v_backed_used / v_rate * 100']),
    ('public.admin_reverse_gift(uuid,uuid)', '87c784a97d0f98d6f08844fba76cb323', '8ee5044db0bcd72b2904377c07750175',
      ARRAY['ROUND(v_backed_used / v_rate * 100)', 'v_backed_used / v_rate * 100']),
    ('public.process_recharge_payment(uuid,jsonb)', 'ed16a0053b01e6419627e2aba90954a2', 'c040841863497e8aa95d0deedd190f6e', ARRAY[
$p$ ELSE '{}'::jsonb END,  -- 00860
$p$,
$p$ ELSE '{}'::jsonb END  -- 00860
      || COALESCE((SELECT jsonb_build_object('debt_paid_cup', LEAST(debt_cup, v_intent.amount_cup)) FROM wallet_accounts
                    WHERE id = v_account_id AND debt_cup > 0), '{}'::jsonb),  -- 00862
$p$]),
    ('public.process_recharge_refund(uuid,jsonb)', '7e4d5b020fb87292f993e96659c03d7d', '30e5b71920fc06413969de48cf3f9509', ARRAY[
$p$  v_by_dollars := v_account_type = 'customer_cash';  -- 00860: only riders. 00862 does it for drivers and companies too.
$p$,
$p$  v_by_dollars := true;  -- 00862: every wallet
$p$,
$p$  v_by_dollars boolean;  -- 00860
$p$,
$p$  v_by_dollars boolean;  -- 00860
  v_debt integer;        -- 00862
$p$,
$p$  SELECT balance, COALESCE(anchor_usd_cents, 0), unbacked_cup INTO v_bal_before, v_anchor, v_unbacked
$p$,
$p$  SELECT balance, COALESCE(anchor_usd_cents, 0), unbacked_cup, debt_cup INTO v_bal_before, v_anchor, v_unbacked, v_debt
$p$,
$p$    v_worth := ROUND(v_anchor / 100.0 * v_rate_today)::int + v_unbacked;
$p$,
$p$    v_worth := ROUND(v_anchor / 100.0 * v_rate_today)::int + v_unbacked - v_debt;
$p$,
$p$    v_covered := COALESCE(v_intent.recovers_cup, 0);
$p$,
$p$    v_covered := COALESCE(v_intent.recovers_cup, 0);
    IF v_account_type <> 'customer_cash' THEN  -- 00862: what this recharge paid of a debt
      v_covered := COALESCE((SELECT (metadata ->> 'debt_paid_cup')::integer FROM ledger_transactions WHERE id = v_intent.transaction_id), 0);
    END IF;
$p$,
$p$    IF v_shortfall = 1 THEN v_shortfall := 0; END IF;  -- a rounding
$p$,
$p$    IF v_shortfall = 1 THEN v_shortfall := 0; END IF;  -- a rounding
    IF v_account_type <> 'customer_cash' THEN  -- 00862: their wallet goes below zero and keeps it
      v_debt := v_debt + v_shortfall;
      v_shortfall := 0;
    END IF;
$p$,
$p$    v_debit_cup := GREATEST(v_bal_before - ROUND(v_anchor / 100.0 * v_rate_today)::int - v_unbacked, 0);
$p$,
$p$    v_debit_cup := GREATEST(v_bal_before - ROUND(v_anchor / 100.0 * v_rate_today)::int - v_unbacked + v_debt, 0);
$p$,
$p$    UPDATE wallet_accounts SET anchor_usd_cents = v_anchor, unbacked_cup = v_unbacked WHERE id = v_account_id;
$p$,
$p$    UPDATE wallet_accounts SET anchor_usd_cents = v_anchor, unbacked_cup = v_unbacked, debt_cup = v_debt WHERE id = v_account_id;
$p$])) v(fn, before, after, pairs)
  LOOP
    SELECT md5(prosrc), pg_get_functiondef(oid) INTO v_md5, v_def FROM pg_proc WHERE oid = to_regprocedure(r.fn);
    CONTINUE WHEN v_md5 = r.after;
    IF v_md5 IS DISTINCT FROM r.before THEN RAISE EXCEPTION '00862: unexpected body of %: %', r.fn, COALESCE(v_md5, 'missing'); END IF;
    FOR i IN 1 .. array_length(r.pairs, 1) / 2 LOOP
      v_old := replace(r.pairs[2 * i - 1], chr(13), '');
      IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
        RAISE EXCEPTION '00862: % does not have exactly once: %', r.fn, v_old;
      END IF;
      v_def := replace(v_def, v_old, replace(r.pairs[2 * i], chr(13), ''));
    END LOOP;
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 IS DISTINCT FROM r.after THEN RAISE EXCEPTION '00862: % patched to md5 %, expected %', r.fn, v_md5, r.after; END IF;
  END LOOP;
END
$patches$;

RESET lock_timeout;

DO $check$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('public.tg_ledger_maintain_usd_anchor()', '8eedd8464c13892f770f04c2fe2a575d'), ('public.revalue_anchored_wallets()', '3e64936230d1929f6af1fb54e3485c52')) v(fn, want)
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
