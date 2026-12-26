-- 00860: what a returned recharge left unpaid comes out of the person's next recharge (TG-493)
--
-- Decision of Eduardo, 2026-12-25. Plan: docs/superpowers/plans/2026-12-25-tg493-recharge-shortfall.md
--
-- When NETOPIA returns a recharge whose balance was already spent, 00639 takes what is left in the rider's
-- wallet and writes the rest in the ledger and in an e-mail. Nothing ever took it back. From here on:
--   * payment_intents.shortfall_cup keeps it, in TriciCoin and fixed: what the person was told never grows
--     with the exchange rate;
--   * their next recharge says so before paying. create-netopia-payment-intent does not open the payment
--     until the app sends back the amount it showed, and keeps it in recovers_cup. No recharge gives up a
--     TriciCoin that was not said before paying;
--   * process_recharge_payment credits the whole recharge and then takes that part, as a movement of its
--     own in the history. Never more than the recharge: a gift, or any balance that was there, is not touched;
--   * what is owed is what the person spent, counted in the dollars behind the wallet, so it does not depend on
--     how the exchange rate moved nor on whether the balance was already revalued that night;
--   * a recharge paid by somebody else (tricigo.com/recargar) carries no recovers_cup, so it arrives whole.
--
-- Only riders pay it with their next recharge. The wallets of drivers and companies go below zero (00639). Their refunds
-- are counted here in the same dollars, so one that nobody spent leaves what there was before it. That the night does not
-- forgive what they do owe is 00862 (TG-498).
--
-- If taking the part fails, the recharge is credited all the same: the card was already charged. It stays in
-- rpc_attempt_log and is owed for the next one.
--
-- Rehearsal: supabase/tests/00860/run.sh

-- Under deadlock_timeout (1 s): on a lock cycle with a payment, this migration is the one undone.
SET lock_timeout = '500ms';

CREATE OR REPLACE FUNCTION pg_temp.m00860_patch(p_fn text, p_base text, p_new text, p_pairs text[])
 RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_oid regprocedure := p_fn::regprocedure;
  v_md5 text;
  v_def text;
  v_old text;
BEGIN
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO v_md5, v_def FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new THEN RETURN; END IF;
  IF v_md5 IS DISTINCT FROM p_base THEN
    RAISE EXCEPTION '00860: unexpected body of % (md5 %): re-read it from production and redo the patch', p_fn, v_md5;
  END IF;
  FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
    v_old := replace(p_pairs[2 * i - 1], chr(13), '');
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00860: % does not have exactly once: %', p_fn, v_old;
    END IF;
    v_def := replace(v_def, v_old, replace(p_pairs[2 * i], chr(13), ''));
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM p_new THEN
    RAISE EXCEPTION '00860: % patched to md5 %, expected %', p_fn, v_md5, p_new;
  END IF;
END
$fn$;

-- ── A. What is owed, on the recharge that was returned ───────
ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS shortfall_cup integer,
  ADD COLUMN IF NOT EXISTS shortfall_recovered_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recovers_cup integer;
COMMENT ON COLUMN public.payment_intents.shortfall_cup IS
  '00860: this recharge was returned and the wallet could not give back this much (TriciCoin). NULL: nothing.';
COMMENT ON COLUMN public.payment_intents.shortfall_recovered_cup IS
  '00860: how much of shortfall_cup later recharges have covered.';
COMMENT ON COLUMN public.payment_intents.recovers_cup IS
  '00860: how much of this recharge covers an earlier shortfall. Until it is paid, what the person agreed to; after that, what was taken. NULL: nothing.';

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.payment_intents'::regclass AND conname = 'payment_intents_shortfall_check') THEN
    ALTER TABLE public.payment_intents ADD CONSTRAINT payment_intents_shortfall_check
      CHECK ((shortfall_cup IS NULL OR shortfall_cup > 0)
         AND shortfall_recovered_cup BETWEEN 0 AND COALESCE(shortfall_cup, 0));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.payment_intents'::regclass AND conname = 'payment_intents_recovers_check') THEN
    ALTER TABLE public.payment_intents ADD CONSTRAINT payment_intents_recovers_check
      CHECK (recovers_cup IS NULL OR recovers_cup BETWEEN 0 AND amount_cup);
  END IF;
END
$constraints$;

-- The refund_shortfall_cup that 00639 left in the ledger is NOT turned into a debt: it counts the change of the
-- exchange rate as if the person had spent it. There were none on 2026-12-26. If there is one when this is applied,
-- the team got its e-mail, and what is really owed is written by hand (docs/superpowers/plans/2026-12-25-tg493-*.md).

-- ── B. How much a person owes ────────────────────────────────
CREATE OR REPLACE FUNCTION public._recharge_shortfall(p_user_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(sum(shortfall_cup - shortfall_recovered_cup), 0)::integer
    FROM public.payment_intents
   WHERE user_id = p_user_id AND shortfall_cup > shortfall_recovered_cup
$function$;
REVOKE ALL ON FUNCTION public._recharge_shortfall(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._recharge_shortfall(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_my_recharge_shortfall()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT public._recharge_shortfall(auth.uid())
$function$;
REVOKE ALL ON FUNCTION public.get_my_recharge_shortfall() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_recharge_shortfall() TO authenticated, service_role;
COMMENT ON FUNCTION public.get_my_recharge_shortfall() IS
  '00860: TriciCoin that will come out of the caller''s next recharge. The recharge screens show it before paying.';

-- ── C. Taking it from a recharge that was just credited ──────
CREATE OR REPLACE FUNCTION public._recover_recharge_shortfall(p_payment_intent_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
 SET lock_timeout TO '2s'
AS $function$
-- 00860: only process_recharge_payment calls it, in the transaction that credits the recharge. It waits 2 s for a
-- lock and no more: the credit cannot be held by it.
DECLARE
  v_intent  record;
  v_wallet  record;
  v_owed    record;
  v_left    integer;
  v_part    integer;
  v_taken   integer := 0;
  v_covered jsonb := '[]'::jsonb;
  v_txn_id  uuid;
BEGIN
  SELECT pi.id, pi.user_id, pi.amount_cup, pi.recovers_cup,
         (credit.metadata #>> '{anchor_directives,0,anchor_usd_cents_delta}')::numeric AS usd_cents
    INTO STRICT v_intent
    FROM payment_intents pi LEFT JOIN ledger_transactions credit ON credit.id = pi.transaction_id
   WHERE pi.id = p_payment_intent_id;
  -- Two recharges of one person are credited one after the other: the second one reads what the first covered.
  -- process_recharge_payment has just written this wallet, so its row is already locked; this does not rely on it.
  SELECT id, balance INTO STRICT v_wallet
    FROM wallet_accounts WHERE user_id = v_intent.user_id AND account_type = 'customer_cash' FOR UPDATE;

  v_left := LEAST(COALESCE(v_intent.recovers_cup, 0), v_intent.amount_cup, v_wallet.balance);
  FOR v_owed IN
    SELECT id, shortfall_cup - shortfall_recovered_cup AS cup FROM payment_intents
     WHERE user_id = v_intent.user_id AND shortfall_cup > shortfall_recovered_cup
     ORDER BY created_at, id FOR UPDATE
  LOOP
    EXIT WHEN v_left <= 0;
    v_part := LEAST(v_owed.cup, v_left);
    UPDATE payment_intents SET shortfall_recovered_cup = shortfall_recovered_cup + v_part, updated_at = now()
     WHERE id = v_owed.id;
    v_covered := v_covered || jsonb_build_object('payment_intent_id', v_owed.id, 'cup', v_part);
    v_taken := v_taken + v_part;
    v_left := v_left - v_part;
  END LOOP;

  UPDATE payment_intents SET recovers_cup = v_taken WHERE id = p_payment_intent_id;
  IF v_taken = 0 THEN RETURN 0; END IF;

  INSERT INTO ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by, created_at)
  VALUES ('recharge_shortfall_' || p_payment_intent_id, 'refund', 'posted', 'recharge_shortfall', p_payment_intent_id,
    'Descuento por una recarga devuelta: -' || v_taken || ' CUP',
    -- The dollars that this part of the recharge put in, read from its credit: the rate can change in between, and at
    -- another one some dollars stayed behind a balance of 0. Never the unbacked part of the balance (gifts and
    -- promotions), which a plain debit spends first.
    jsonb_build_object('covers', v_covered, 'anchor_directives', jsonb_build_array(jsonb_build_object(
      'account_id', v_wallet.id,
      'anchor_usd_cents_delta', COALESCE(-v_taken * v_intent.usd_cents / v_intent.amount_cup, 0)))),
    v_intent.user_id, clock_timestamp())  -- after the recharge in the history: now() is the same for both
  RETURNING id INTO v_txn_id;
  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_txn_id, v_wallet.id, -v_taken, v_wallet.balance - v_taken);
  UPDATE wallet_accounts SET balance = balance - v_taken, updated_at = now() WHERE id = v_wallet.id;
  RETURN v_taken;
END;
$function$;
REVOKE ALL ON FUNCTION public._recover_recharge_shortfall(uuid) FROM PUBLIC, anon, authenticated, service_role;

SELECT pg_temp.m00860_patch('public.process_recharge_payment(uuid,jsonb)', 'c90291275944a2e4305c8742b66a511a', 'ed16a0053b01e6419627e2aba90954a2', ARRAY[
$p$  v_amount_delta NUMERIC;
BEGIN
$p$,
$p$  v_amount_delta NUMERIC;
  v_rate NUMERIC;  -- 00860
BEGIN
$p$,
-- The wallet is locked before its balance is read: with two recharges at once, the second one wrote a
-- balance_after that did not count the first.
$p$WHERE user_id = v_account_user AND account_type = v_account_type::wallet_account_type;
  IF v_account_id IS NULL THEN$p$,
$p$WHERE user_id = v_account_user AND account_type = v_account_type::wallet_account_type FOR UPDATE;
  IF v_account_id IS NULL THEN$p$,
$p$  INSERT INTO ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)$p$,
$p$  -- 00860: a recharge says how many dollars it puts behind the wallet, and the trigger takes them from here. They are
  -- the ones the trigger already added, at the rate of now, which may not be the one of the intent. If the recharge is
  -- returned, its refund takes back these, not the ones of the card.
  v_rate := public.get_current_exchange_rate();

  INSERT INTO ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)$p$,
$p$'webhook_currency', NULLIF(v_webhook_currency, '')),
    v_intent.user_id$p$,
$p$'webhook_currency', NULLIF(v_webhook_currency, ''))
      || CASE WHEN v_rate > 0 THEN jsonb_build_object('anchor_directives', jsonb_build_array(jsonb_build_object(
           'account_id', v_account_id, 'anchor_usd_cents_delta', v_intent.amount_cup / v_rate * 100))) ELSE '{}'::jsonb END,  -- 00860
    v_intent.user_id$p$,
$p$paid_at = NOW(), updated_at = NOW() WHERE id = p_payment_intent_id;

  RETURN v_txn_id;
$p$,
$p$paid_at = NOW(), updated_at = NOW() WHERE id = p_payment_intent_id;

  -- 00860: part of this recharge covers an earlier one that was returned after its balance was spent.
  IF v_account_type = 'customer_cash' AND v_intent.recovers_cup > 0 THEN
    BEGIN
      PERFORM public._recover_recharge_shortfall(p_payment_intent_id);
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      -- The card was charged: the recharge stays credited, whole, and it is still owed for the next one.
      -- query_canceled is the statement_timeout of the call, which OTHERS leaves out: without it, running out
      -- of time here undid the credit.
      PERFORM public.log_rpc_attempt('_recover_recharge_shortfall', v_intent.user_id, p_payment_intent_id, 'failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
      UPDATE payment_intents SET recovers_cup = 0 WHERE id = p_payment_intent_id;
    END;
  END IF;

  RETURN v_txn_id;
$p$]);

-- ── D. The refund writes what is left owing ──────────────────
-- 00639 counted as missing whatever the balance did not have. Now somebody pays that number, and the balance says it
-- wrong: it is revalued once a night, and the refund takes dollars at the rate of now. So it is counted in the dollars
-- behind the wallet, which are always up to date:
--   * the refund takes the dollars that the recharge put in. Its own credit says how many; one credited before 00860,
--     its TriciCoin at the rate there was then (exchange_rates keeps all of them since March);
--   * the part of it that covered an earlier one counts as the same TriciCoin at any rate, because what was owed was
--     fixed in them;
--   * if they are not all there, the rest comes out of the promotions and gifts of the balance (unbacked_cup), and what
--     is still missing is owed: a rider's next recharge covers it, and the wallet of a driver or a company goes below
--     zero, as in 00639. The night still forgives that; 00862 (TG-498) is what keeps it;
--   * the balance shows the rate of the last night, so first it is brought up to date with the rate of now, as the night
--     does and against the same account (platform_fx_reserve), and then the dollars leave at that rate. What stays is, to
--     the peso, what is behind the wallet. Without that, a recharge returned untouched left some TriciCoin that nothing
--     backed, or took them from a promotion or from another recharge, until the night;
--   * the wallet keeps only what is left behind it, also when the refund takes 0 from the balance: the trigger does not
--     read a movement of 0, and the revaluation of the night gave that money back.
SELECT pg_temp.m00860_patch('public.process_recharge_refund(uuid,jsonb)', 'f9a2baa4b88dd0d68c955725996c6f31', '5d1f6d64edb56c3a560648cec6051e16', ARRAY[
$p$  v_shortfall integer := 0;
BEGIN
$p$,
$p$  v_shortfall integer := 0;
  v_anchor numeric;      -- 00860
  v_unbacked integer;    -- 00860
  v_missing_cup integer; -- 00860
  v_covered integer;     -- 00860
  v_worth integer;       -- 00860
  v_fx record;           -- 00860
  v_below integer := 0;  -- 00860: how far below zero a driver or a company is
BEGIN
$p$,
$p$  v_orig_usd_cents := COALESCE(v_intent.amount_usd * 100,$p$,
$p$  v_orig_usd_cents := COALESCE(
                               -- 00860: what this recharge put behind the wallet.
                               (SELECT COALESCE((lt.metadata #>> '{anchor_directives,0,anchor_usd_cents_delta}')::numeric,
                                                v_intent.amount_cup / NULLIF((SELECT er.usd_cup_rate FROM exchange_rates er
                                                  WHERE er.created_at <= lt.created_at ORDER BY er.created_at DESC LIMIT 1), 0) * 100)
                                  FROM ledger_transactions lt WHERE lt.id = v_intent.transaction_id),
                               v_intent.amount_usd * 100,$p$,
$p$  SELECT balance INTO v_bal_before FROM wallet_accounts WHERE id = v_account_id FOR UPDATE;
  IF v_account_type = 'customer_cash' AND v_debit_cup > GREATEST(v_bal_before, 0) THEN
    v_shortfall := v_debit_cup - GREATEST(v_bal_before, 0);
    v_debit_cup := GREATEST(v_bal_before, 0);
    v_metadata := v_metadata || jsonb_build_object(
      'refund_debited_cup', v_debit_cup,
      'refund_shortfall_cup', v_shortfall);
  END IF;
$p$,
$p$  -- 00860: the night locks the reserve of the exchange rate first, and then the wallets.
  SELECT id, balance INTO v_fx FROM wallet_accounts
   WHERE account_type = 'platform_fx_reserve' AND user_id = '00000000-0000-0000-0000-000000000001' FOR UPDATE;
  SELECT balance, COALESCE(anchor_usd_cents, 0), unbacked_cup INTO v_bal_before, v_anchor, v_unbacked
    FROM wallet_accounts WHERE id = v_account_id FOR UPDATE;
  -- 00860: what a driver or a company owes. What arrives afterwards is backed whole, so the dollars do not say it: it is
  -- as far below zero as the balance went since the last night, which forgives it. 00862 writes it down (debt_cup).
  IF v_account_type <> 'customer_cash' THEN
    SELECT GREATEST(-MIN(le.balance_after), 0) INTO v_below FROM ledger_entries le
     WHERE le.account_id = v_account_id AND le.created_at > COALESCE((
       SELECT MAX(n.created_at) FROM ledger_entries n JOIN ledger_transactions nt ON nt.id = n.transaction_id
        WHERE n.account_id = v_account_id AND nt.type = 'fx_revaluation' AND nt.idempotency_key NOT LIKE 'fx_reval_refund:%'), '-infinity');
    v_below := COALESCE(v_below, 0);
  END IF;
  v_rate_today := COALESCE(v_rate_today, public.get_current_exchange_rate());
  -- 00860: up to date with the rate of now, as revalue_anchored_wallets does at night.
  v_worth := ROUND(v_anchor / 100.0 * v_rate_today)::int + v_unbacked - v_below;
  IF v_worth <> v_bal_before AND v_fx.id IS NOT NULL THEN
    INSERT INTO ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by, created_at)
    VALUES ('fx_reval_refund:' || p_payment_intent_id, 'fx_revaluation', 'posted', 'wallet_account', v_account_id,
      'Ajuste por tipo de cambio (ancla USD)',
      jsonb_build_object('rate', v_rate_today, 'anchor_usd_cents', v_anchor, 'unbacked_cup', v_unbacked, 'delta_cup', v_worth - v_bal_before),
      '00000000-0000-0000-0000-000000000001', now() - interval '1 millisecond')  -- before the refund in the history
    RETURNING id INTO v_refund_txn_id;
    INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_refund_txn_id, v_account_id, v_worth - v_bal_before, v_worth),
           (v_refund_txn_id, v_fx.id, v_bal_before - v_worth, v_fx.balance + v_bal_before - v_worth);
    UPDATE wallet_accounts SET balance = v_worth, updated_at = now() WHERE id = v_account_id;
    UPDATE wallet_accounts SET balance = v_fx.balance + v_bal_before - v_worth, updated_at = now() WHERE id = v_fx.id;
    v_bal_before := v_worth;
  END IF;
  -- A recharge that kept no dollars counts as the ones its TriciCoin are worth now.
  v_orig_usd_cents := COALESCE(NULLIF(v_orig_usd_cents, 0), v_debit_cup / v_rate_today * 100);
  -- The part that covered an earlier one is the same TriciCoin at any rate; the other one, the dollars it left here.
  v_covered := COALESCE(v_intent.recovers_cup, 0);
  IF v_covered > 0 THEN
    v_orig_usd_cents := v_orig_usd_cents * (1 - v_covered / v_intent.amount_cup::numeric) + v_covered / v_rate_today * 100;
  END IF;
  -- What this recharge put in and is not behind the wallet any more.
  v_missing_cup := ROUND(GREATEST(v_orig_usd_cents - v_anchor, 0) / 100.0 * v_rate_today)::int;
  v_shortfall := GREATEST(v_missing_cup - v_unbacked, 0);
  IF v_account_type <> 'customer_cash' THEN
    v_below := v_below + v_shortfall;
    v_shortfall := 0;
  END IF;
  -- What stays behind it, and so in the balance.
  v_anchor := GREATEST(v_anchor - v_orig_usd_cents, 0);
  v_unbacked := GREATEST(v_unbacked - v_missing_cup, 0);
  v_debit_cup := GREATEST(v_bal_before - ROUND(v_anchor / 100.0 * v_rate_today)::int - v_unbacked + v_below, 0);
  v_metadata := v_metadata || jsonb_build_object('refund_debited_cup', v_debit_cup, 'anchor_directives', jsonb_build_array(
    jsonb_build_object('account_id', v_account_id, 'anchor_usd_cents_delta', -v_orig_usd_cents, 'unbacked_cup_delta', -v_missing_cup)));
  IF v_shortfall > 0 THEN v_metadata := v_metadata || jsonb_build_object('refund_shortfall_cup', v_shortfall); END IF;
$p$,
$p$  IF v_shortfall > 0 THEN
    -- The wallet is empty now: nothing may stay behind to back it, or the
    -- next FX revaluation would rebuild a balance from the leftover anchor.
    UPDATE wallet_accounts
       SET anchor_usd_cents = CASE WHEN anchor_usd_cents IS NULL THEN NULL ELSE 0 END,
           unbacked_cup = 0,
           updated_at = NOW()
     WHERE id = v_account_id;
    PERFORM$p$,
$p$  -- 00860: the same that anchor_directives says, also when the movement is of 0 and the trigger does not read it.
  UPDATE wallet_accounts SET anchor_usd_cents = v_anchor, unbacked_cup = v_unbacked WHERE id = v_account_id;
  IF v_shortfall > 0 THEN
    PERFORM$p$,
$p$      ELSE error_message END,
    updated_at = NOW() WHERE id = p_payment_intent_id;$p$,
$p$      ELSE error_message END,
    shortfall_cup = NULLIF(v_shortfall, 0),  -- 00860: their next recharge covers it
    updated_at = NOW() WHERE id = p_payment_intent_id;$p$]);

SELECT pg_temp.m00860_patch('public._alert_recharge_refund_shortfall(uuid,uuid,integer,integer)', '03ef5e2fe4d8d2d563ef762d86dfdaa2', '1ebbf6e6a47622a412d87e8f59fc953f', ARRAY[
$p$'Se descontó lo que había y el resto quedó sin recuperar.</p>'$p$,
$p$'Se descontó lo que había. Lo que falta se descuenta solo de su próxima recarga, y la app se lo dice antes de pagar.</p>'$p$,
$p$la recarga en el panel (Pagos) y si hace falta bloquear la cuenta.</p>'$p$,
$p$la recarga en el panel (Pagos). La cuenta no se bloquea: puede viajar y pagar en efectivo.</p>'$p$]);

-- ── E. Its own name in the history ───────────────────────────
SELECT pg_temp.m00860_patch('public._wallet_movement_kind(text,text,text)', 'fde67ea42fda08b51276f085a39e3f65', '8ba2d7f9e9b38aee68bdb62d3346a3fd', ARRAY[
$p$    WHEN p_reference_type = 'cancellation_penalty' THEN 'penalty'
$p$,
$p$    WHEN p_reference_type = 'cancellation_penalty' THEN 'penalty'
    WHEN p_reference_type = 'recharge_shortfall' THEN 'recharge_recovery'  -- 00860
$p$]);
SELECT pg_temp.m00860_patch('public._wallet_movement_group(text)', '8f8e89492b08ce0087080b8267e7360e', '3a2dd0a39573a5241872f63626dc6a3b', ARRAY[
$p$WHEN p_kind = 'recharge' THEN 'recharges'$p$,
$p$WHEN p_kind IN ('recharge', 'recharge_recovery') THEN 'recharges'$p$]);

-- ── Checks ───────────────────────────────────────────────────
DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  -- Pasted from Windows, the new bodies keep the carriage returns and their md5 is not the one of git.
  FOREACH v_fn IN ARRAY ARRAY['public._recharge_shortfall(uuid)', 'public.get_my_recharge_shortfall()',
                              'public._recover_recharge_shortfall(uuid)']::regprocedure[] LOOP
    IF position(chr(13) IN pg_get_functiondef(v_fn)) > 0 THEN
      EXECUTE replace(pg_get_functiondef(v_fn), chr(13), '');
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public._recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_my_recharge_shortfall()', 'EXECUTE')
     OR has_function_privilege('anon', 'public._recover_recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._recover_recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public._recover_recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.process_recharge_payment(uuid,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.process_recharge_refund(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '00860: a role that should not can execute a function of the recharges';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_my_recharge_shortfall()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public._recharge_shortfall(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00860: the app or create-netopia-payment-intent cannot read what is owed';
  END IF;
  IF has_table_privilege('authenticated', 'public.payment_intents', 'INSERT')
     OR has_table_privilege('authenticated', 'public.payment_intents', 'UPDATE')
     OR has_any_column_privilege('authenticated', 'public.payment_intents', 'UPDATE') THEN
    RAISE EXCEPTION '00860: a client can write payment_intents';
  END IF;
END
$check$;

RESET lock_timeout;
