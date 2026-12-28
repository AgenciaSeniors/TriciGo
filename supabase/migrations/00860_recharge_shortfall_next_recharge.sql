-- 00860: what a returned recharge left unpaid is not lost (TG-493, TG-498)
--
-- Decision of Eduardo, 2026-12-25. Plans: docs/superpowers/plans/2026-12-25-tg493-recharge-shortfall.md and
-- 2026-12-25-tg498-wallet-debt.md
--
-- When NETOPIA returns a recharge whose balance was already spent, 00639 takes what is left in the wallet and the rest
-- was lost: for a rider it only stayed in the ledger and in an e-mail; the wallet of a driver or a company goes below
-- zero, and that same night revalue_anchored_wallets() put back "what backs it", which was 0, and the platform paid.
--
-- A rider's next recharge covers it:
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
-- If taking the part fails, the recharge is credited all the same: the card was already charged. It stays in
-- rpc_attempt_log and is owed for the next one.
--
-- A driver or a company keeps owing it in wallet_accounts.debt_cup, whatever it comes from (a returned recharge, a company
-- ride above its balance, an adjustment):
--   * debt_cup is what the wallet owes, in pesos. It does not change with the dollar.
--   * A movement that takes more than there is writes the rest there, but not what the dollar fell since the last night:
--     who spends the balance they see owes nothing for it. A movement never lowers what was owed before.
--   * Whatever comes in pays the debt first, with the pesos of a promotion and then with dollars. Only the rest is backed.
--   * A movement that takes dollars the wallet does not have takes the rest from its pesos.
--   * A bonus taken back above what is left of it stays forgiven, as decided in 00446.
--   * A gift moves the same dollars out of one wallet and into the other, with their decimals. They were rounded to a
--     whole cent, and the night paid the difference: a gift of 1,005 out of 1,009 left 1,014 in the two wallets.
--   * A gift is never more than what the wallet is worth at that moment. The balance shows the rate of the last night, so
--     when the dollar fell since then, a gift of all of it made money. Now it is refused, as one above the balance is.
--   * Taking a gift back gives back the same dollars and the same pesos that it took, at the rate of that moment, with the
--     two wallets up to date first. What each person did in between is not worked out again. So if it paid a debt, or if
--     one of the two wallets owes something by then, it is not taken back: an administrator adjusts the two by hand.
--   * A recharge that is returned leaves the wallet as if it had not come: the dollars that it left there go, and what it
--     paid of a debt, or covered of an earlier one, is owed again in the same pesos. A promotion of the balance pays it first.
--   * Nobody owes and has something at the same time: with both, the dollar moved what they owed. So the dollars that are left
--     pay at once the debt that came back, and the refund writes which recharges brought them (debt_paid_with): when one of those
--     is returned too, what it paid is owed again in the same pesos.
--   * The night leaves: dollars at the rate of the day + pesos - debt.
-- The account of a business of the pilot (00845) stops at zero, so it never owes.
--
-- Every function starts from the body production had on 2026-12-26; any other body stops this file.
--
-- Rehearsal: supabase/tests/00860/run.sh

-- Under deadlock_timeout (1 s): on a lock cycle with a payment, this migration is the one undone.
SET lock_timeout = '500ms';

DO $guard$
DECLARE
  r record; v_md5 text;
  v_old integer := 0;    -- functions as they were
  v_new integer := 0;    -- and as this file leaves them
  v_there text[];        -- everything else that it makes, each piece as it is
  c_whole constant text[] := ARRAY[
    '_lock_two_wallets(p_first uuid, p_second uuid) 71cac62ac62bc705249a60d82f8ff7d1',
    '_recharge_shortfall(p_user_id uuid) 1e3ec0ef86e27ceabc7bf359b8843ba8',
    '_recover_recharge_shortfall(p_payment_intent_id uuid) 5a04ab0abe936f26194f8122b0007d0c',
    '_revalue_wallet(p_account_id uuid, p_rate numeric, p_key text, p_at timestamp with time zone, p_deadband integer) 7400cbe8eaa9f16b530a4d27501377b9',
    'get_my_recharge_shortfall() 3963022b3031529a0c9191156214ef72',
    'gift_debt_payments gift_debt_payments_debt_paid_cup_check CHECK ((debt_paid_cup > 0))',
    'gift_debt_payments gift_debt_payments_pkey PRIMARY KEY (transaction_id)',
    'gift_debt_payments gift_debt_payments_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id)',
    'gift_debt_payments.debt_paid_cup integer NOT NULL',
    'gift_debt_payments.transaction_id uuid NOT NULL',
    'payment_intents payment_intents_recovers_check CHECK (((recovers_cup IS NULL) OR ((recovers_cup >= 0) AND (recovers_cup <= amount_cup))))',
    'payment_intents payment_intents_shortfall_check CHECK ((((shortfall_cup IS NULL) OR (shortfall_cup > 0)) AND ((shortfall_recovered_cup >= 0) AND (shortfall_recovered_cup <= COALESCE(shortfall_cup, 0)))))',
    'payment_intents.recovers_cup integer',
    'payment_intents.shortfall_cup integer',
    'payment_intents.shortfall_recovered_cup integer NOT NULL DEFAULT 0',
    'tg_ledger_says_its_rate() 6749dfccac675429e5b2c8a134d3eb74',
    'trg_ledger_says_its_rate tg_ledger_says_its_rate 7 O WHEN',
    'wallet_accounts chk_debt_cup_nonneg CHECK ((debt_cup >= 0))',
    'wallet_accounts.debt_cup integer NOT NULL DEFAULT 0'
  ];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.wallet_accounts'::regclass AND attname = 'corporate_account_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION '00860: 00845 goes first';
  END IF;
  -- The four that this file writes whole, and the five that it patches.
  FOR r IN SELECT * FROM (VALUES
    ('public.tg_ledger_maintain_usd_anchor()',                             '8456580fb85a99fbe8c523ed396ab37d', '20df91c6d50958a785301f9f6ddb3af3'),
    ('public.revalue_anchored_wallets()',                                  'f93f5b317b3ed8de5a1d5cd0e6e9e38c', 'f40ce8130511745f2a22f14f124f5df9'),
    ('public.admin_reverse_gift(uuid,uuid)',                               '87c784a97d0f98d6f08844fba76cb323', 'd65a4c6e2a55c660bf1c19f88f889295'),
    ('public.process_recharge_refund(uuid,jsonb)',                         'f9a2baa4b88dd0d68c955725996c6f31', '69e9c73702b1988a98f7819939ed0515'),
    ('public.process_recharge_payment(uuid,jsonb)',                        'c90291275944a2e4305c8742b66a511a', 'bc3818310f611dead10e7f2952e78996'),
    ('public.send_gift(uuid,uuid,integer,text,wallet_account_type,text)',  '48ee28b29ab142c705e61e30d6c4575c', '4921e9d23903ef491799936b671d78a7'),
    ('public._alert_recharge_refund_shortfall(uuid,uuid,integer,integer)', '03ef5e2fe4d8d2d563ef762d86dfdaa2', '1ebbf6e6a47622a412d87e8f59fc953f'),
    ('public._wallet_movement_kind(text,text,text)',                       'fde67ea42fda08b51276f085a39e3f65', '8ba2d7f9e9b38aee68bdb62d3346a3fd'),
    ('public._wallet_movement_group(text)',                                '8f8e89492b08ce0087080b8267e7360e', '3a2dd0a39573a5241872f63626dc6a3b')) v(fn, before, after)
  LOOP
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = to_regprocedure(r.fn);
    IF v_md5 IS NULL OR v_md5 NOT IN (r.before, r.after) THEN
      RAISE EXCEPTION '00860: unexpected body of % (md5 %): re-read it from production', r.fn, COALESCE(v_md5, 'missing');
    END IF;
    IF v_md5 = r.after THEN v_new := v_new + 1; ELSE v_old := v_old + 1; END IF;
  END LOOP;
  -- All of it or nothing. The wallets and the recharges of before are looked at once (B and C), and the second time it is taken
  -- as done. With a part of it, made by hand or by a run that was cut, nobody knows if they were, nor what was written since:
  -- the night would forgive what a wallet owes.
  SELECT array_agg(x ORDER BY x COLLATE "C") INTO v_there FROM (
    SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END || COALESCE(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '')
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE NOT a.attisdropped AND a.attnum > 0 AND (c.oid = to_regclass('public.gift_debt_payments')
        OR c.oid = 'public.wallet_accounts'::regclass AND a.attname = 'debt_cup'
        OR c.oid = 'public.payment_intents'::regclass AND a.attname IN ('shortfall_cup', 'shortfall_recovered_cup', 'recovers_cup'))
    UNION ALL SELECT c.relname || ' ' || k.conname || ' ' || replace(pg_get_constraintdef(k.oid), 'public.', '') || CASE WHEN k.convalidated THEN '' ELSE ' NOT VALID' END
      FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
     WHERE k.contype <> 'n' AND k.conrelid = to_regclass('public.gift_debt_payments')
        OR k.conrelid IN ('public.wallet_accounts'::regclass, 'public.payment_intents'::regclass) AND k.conname IN ('chk_debt_cup_nonneg', 'payment_intents_shortfall_check', 'payment_intents_recovers_check')
    UNION ALL SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || md5(replace(p.prosrc, chr(13), '')) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_recharge_shortfall', 'get_my_recharge_shortfall', '_recover_recharge_shortfall', 'tg_ledger_says_its_rate', '_revalue_wallet', '_lock_two_wallets')
    UNION ALL SELECT t.tgname || ' ' || t.tgfoid::regproc::text || ' ' || t.tgtype || ' ' || t.tgenabled::text || CASE WHEN t.tgqual IS NULL THEN '' ELSE ' WHEN' END || CASE WHEN t.tgattr::text = '' THEN '' ELSE ' OF ' || t.tgattr::text END
      FROM pg_trigger t WHERE t.tgrelid = 'public.ledger_transactions'::regclass AND t.tgname = 'trg_ledger_says_its_rate'
    ) made(x);
  IF NOT (v_new = 0 AND v_there IS NULL) AND NOT (v_old = 0 AND v_there IS NOT DISTINCT FROM c_whole) THEN
    RAISE EXCEPTION '00860: a part of this file is already there and the rest is not: % of its 9 functions; it finds %; it misses %', v_new,
      COALESCE((SELECT string_agg(x, ', ') FROM unnest(v_there) x WHERE x <> ALL (c_whole)), 'nothing that is not of this file'),
      COALESCE((SELECT string_agg(x, ', ') FROM unnest(c_whole) x WHERE v_there IS NULL OR x <> ALL (v_there)), 'nothing')
      USING HINT = 'It is applied in one transaction. Look at who made or changed that part and at what was written since, and undo it before applying this file.';
  END IF;
END
$guard$;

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

-- The movements of one moment, as from -> to, follow one another from what there was to what was left: each one starts where
-- another one ends, and all of them can be reached from what there was.
CREATE OR REPLACE FUNCTION pg_temp.m00860_follow(p_found bigint, p_left bigint, p_from bigint[], p_to bigint[])
 RETURNS boolean
 LANGUAGE plpgsql
AS $fn$
DECLARE
  v_reached bigint[];
  v_more    bigint[] := ARRAY[p_found];
BEGIN
  IF (SELECT array_agg(x ORDER BY x) FROM unnest(p_from || p_left) x) IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_to || p_found) x) THEN
    RETURN false;
  END IF;
  WHILE v_more IS DISTINCT FROM v_reached LOOP
    v_reached := v_more;
    SELECT array_agg(DISTINCT x ORDER BY x) INTO v_more
      FROM (SELECT unnest(v_reached) UNION SELECT m.b FROM unnest(p_from, p_to) AS m(a, b) WHERE m.a = ANY (v_reached)) r(x);
  END LOOP;
  RETURN p_from <@ v_reached;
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

-- ── B. What a driver or a company owes ───────────────────────
-- What somebody looks at in a wallet: its movements up to a moment, and what they left.
CREATE OR REPLACE FUNCTION pg_temp.m00860_looked(p_wallet uuid, p_until timestamptz)
 RETURNS text
 LANGUAGE sql
AS $fn$
  SELECT md5(string_agg(e.amount || ' ' || e.balance_after, ',' ORDER BY e.created_at, e.amount, e.balance_after) FILTER (WHERE e.created_at <= p_until))
         || ' ' || (w.balance - COALESCE(sum(e.amount) FILTER (WHERE e.created_at > p_until), 0))
    FROM public.wallet_accounts w JOIN public.ledger_entries e ON e.account_id = w.id WHERE w.id = p_wallet GROUP BY w.id
$fn$;
DO $column$
DECLARE
  v_wallet uuid;
  -- The wallets of before that somebody looked at, each one up to the last movement that was looked at, with exactly those
  -- movements and what they left (m00860_looked): what came after, and any other history, is checked as in any other wallet.
  -- For another one that stops this file, write it here and, after the ALTER TABLE, what it needs: how much backs it, or how
  -- much it owes, never both (balance = dollars at the rate of the last night + unbacked_cup - debt_cup)
  -- and, in each recharge that paid part of a debt, how much (debt_paid_cup in the metadata of its transaction): a refund
  -- takes that part in pesos. The rehearsal does it with one (H1).
  c_settled constant jsonb := jsonb_build_object(
    -- The driver of the store screenshots (users.is_test): 8 movements written by hand on 2026-06-29, all with the same
    -- balance_after. Since then it was never below 10,000, and its dollars are worth its balance.
    '33aadd2c-1cef-4f31-9296-85bc84bb1068', jsonb_build_object('until', '2026-06-29 06:07:50.819479+00', 'looked', '0a8f8a5456973424192b1caca213c2fa 325722'));
BEGIN
  -- The second time: whole, or the first block would have stopped.
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.wallet_accounts'::regclass AND attname = 'debt_cup' AND NOT attisdropped) THEN RETURN; END IF;
  ALTER TABLE public.wallet_accounts ADD COLUMN debt_cup integer NOT NULL DEFAULT 0
    CONSTRAINT chk_debt_cup_nonneg CHECK (debt_cup >= 0);
  -- settled: nothing
  -- Nobody owes when this arrives: no driver or company was ever below zero, and no recharge was ever returned (731 wallets
  -- on 2026-12-26). If there is one by then, nothing in the wallet says what of it is a debt, what is only the dollar, and
  -- what another recharge or the night already paid. That is a decision about somebody's money, so this file stops. Two
  -- transactions at once can write an old balance_after, so the balance is counted back from the one of today, and the
  -- movements of a moment have to follow one another from what there was to what was left. When they do not, what happened
  -- there is not known either.
  SELECT m.id INTO v_wallet FROM (
    SELECT h.id, h.created_at, LEAST(h.found_it, h.left_it, min(h.balance_after)) AS lowest, bool_or(h.idempotency_key LIKE 'recharge\_refund\_%') AS returned,
           pg_temp.m00860_follow(h.found_it, h.left_it, array_agg(h.balance_after::bigint - h.amount), array_agg(h.balance_after::bigint)) AS adds_up
      FROM (
        SELECT b.*, b.left_it - SUM(b.amount) OVER (PARTITION BY b.id, b.created_at) AS found_it
          FROM (
            SELECT w.id, e.created_at, e.amount, e.balance_after, t.idempotency_key,
                   w.balance - (SUM(e.amount) OVER (PARTITION BY w.id ORDER BY e.created_at DESC) - SUM(e.amount) OVER (PARTITION BY w.id, e.created_at)) AS left_it
              FROM public.wallet_accounts w
              JOIN public.ledger_entries e ON e.account_id = w.id
              JOIN public.ledger_transactions t ON t.id = e.transaction_id
             WHERE w.account_type IN ('corporate_cash', 'tricicoin')) b) h
     GROUP BY h.id, h.created_at, h.left_it, h.found_it
    UNION ALL
    -- One with no movements.
    SELECT w.id, NULL, w.balance, false, true FROM public.wallet_accounts w
     WHERE w.account_type IN ('corporate_cash', 'tricicoin') AND NOT EXISTS (SELECT 1 FROM public.ledger_entries e WHERE e.account_id = w.id)) m
   WHERE (m.lowest < 0 OR NOT m.adds_up OR m.returned) AND NOT COALESCE(m.created_at <= (c_settled -> m.id::text ->> 'until')::timestamptz
         AND c_settled -> m.id::text ->> 'looked' = pg_temp.m00860_looked(m.id, (c_settled -> m.id::text ->> 'until')::timestamptz), false)
   ORDER BY m.id LIMIT 1;
  IF v_wallet IS NOT NULL THEN
    RAISE EXCEPTION '00860: wallet % was below zero, had a recharge returned or has a movement that does not add up, before 00860', v_wallet
      USING HINT = 'Look at its movements, decide what it owes, and write it in this file (c_settled) before applying it.';
  END IF;
END
$column$;
COMMENT ON COLUMN public.wallet_accounts.debt_cup IS
  'Pesos this wallet owes (00860). balance = dollars at the rate of the last night + unbacked_cup - debt_cup. Kept by tg_ledger_maintain_usd_anchor.';

-- ── C. The recharges of before ───────────────────────────────
-- From here on a recharge writes how many dollars it puts behind the wallet, and its refund takes those. The ones credited
-- before did not: they put its TriciCoin at the rate that the credit read, and nothing says which one that was.
-- exchange_rates keeps all of them with the time when each change began, not when it could be seen. So each credit is
-- looked at and written here. One that is not here stops this file, also when its movement says some dollars: nobody looked at them.
DO $credits$
DECLARE v_pi record; v_dollars jsonb;
BEGIN
  -- The second time, the functions of this file credited what came after.
  IF to_regprocedure('public.tg_ledger_says_its_rate()') IS NOT NULL THEN RETURN; END IF;
  -- Every one that can be returned has to be in the list with its TriciCoin, and to point to its own credit, in the wallet that
  -- its refund will take from. Without that its refund takes the dollars of the card, or the ones of something else.
  FOR v_pi IN
    SELECT pi.id, lt.id AS txn_id, known.usd_cents, lt.metadata -> 'anchor_directives' AS written
      FROM public.payment_intents pi
      LEFT JOIN (VALUES
      -- The 5 there were on 2026-12-26: transaction, TriciCoin, cents of a dollar. In each one, the server had read that rate
      -- in another transaction when the payment opened, 22 to 119 seconds before; the change that brought it was the last one
      -- to begin before the payment, or the ones before it brought the same; and the next one began after the credit, by
      -- almost 3 minutes or more.
      ('499559fe-ae85-4145-b9dd-ecce31a78bc8', 13900, 2000),  -- at 695
      ('22e5fed4-9ad3-4006-b679-91e4c7f99cc3', 13840, 2000),  -- at 692
      ('9a18e600-b6bc-4506-b2dc-124e75000739', 13700, 2000),  -- at 685
      ('5e8f08b0-1ef5-484e-b244-c58bae7c7b1b', 13600, 2000),  -- at 680
      ('5206b178-7c01-400d-8ff6-1dc80dbc35c9', 64, 10)        -- at 640
      ) AS known(txn_id, cup, usd_cents) ON known.txn_id::uuid = pi.transaction_id AND known.cup = pi.amount_cup
      LEFT JOIN public.ledger_transactions lt ON lt.id = pi.transaction_id AND lt.type = 'recharge' AND lt.idempotency_key = 'stripe_recharge_' || pi.id
       AND EXISTS (SELECT 1 FROM public.ledger_entries e JOIN public.wallet_accounts w ON w.id = e.account_id
        WHERE e.transaction_id = lt.id AND e.amount = pi.amount_cup
          AND w.user_id = CASE WHEN pi.corporate_account_id IS NULL THEN pi.user_id
                               ELSE (SELECT ca.created_by FROM public.corporate_accounts ca WHERE ca.id = pi.corporate_account_id) END
          AND w.account_type = (CASE WHEN pi.corporate_account_id IS NOT NULL THEN 'corporate_cash'
                                     WHEN pi.recharge_type IN ('tricicoin', 'driver_quota') THEN 'tricicoin'
                                     ELSE 'customer_cash' END)::public.wallet_account_type)
     WHERE pi.status = 'completed' ORDER BY pi.created_at
  LOOP
    v_dollars := jsonb_build_array(jsonb_build_object('anchor_usd_cents_delta', v_pi.usd_cents));
    IF v_pi.txn_id IS NULL OR v_pi.usd_cents IS NULL OR v_pi.written <> v_dollars THEN
      RAISE EXCEPTION '00860: the dollars of the recharge % are not known, and it can still be returned', v_pi.id
        USING HINT = 'Look at the rate its credit read (the one of its payment, if no change of exchange_rates began near it, and what its wallet kept), and add it to the list above. If transaction_id is not its own credit, or its movement says other dollars, that goes first.';
    END IF;
    UPDATE public.ledger_transactions SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('anchor_directives', v_dollars) WHERE id = v_pi.txn_id;
  END LOOP;
END
$credits$;

-- ── D. How much a rider owes ─────────────────────────────────
CREATE OR REPLACE FUNCTION public._recharge_shortfall(p_user_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- No more than an integer holds: with an error there, the functions that open a payment read that nothing is owed.
  SELECT LEAST(COALESCE(sum(shortfall_cup - shortfall_recovered_cup), 0), 2147483647)::integer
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

-- ── E. Taking it from a recharge that was just credited ──────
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
         (credit.metadata #>> '{anchor_directives,0,anchor_usd_cents_delta}')::numeric AS usd_cents,
         (credit.metadata ->> 'usd_cup_rate')::numeric AS usd_cup_rate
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
    jsonb_build_object('covers', v_covered, 'usd_cup_rate', v_intent.usd_cup_rate, 'anchor_directives', jsonb_build_array(jsonb_build_object(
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

SELECT pg_temp.m00860_patch('public.process_recharge_payment(uuid,jsonb)', 'c90291275944a2e4305c8742b66a511a', 'bc3818310f611dead10e7f2952e78996', ARRAY[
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
           'account_id', v_account_id, 'anchor_usd_cents_delta', v_intent.amount_cup / v_rate * 100))) ELSE '{}'::jsonb END
      || jsonb_build_object('usd_cup_rate', v_rate)
      || COALESCE((SELECT jsonb_build_object('debt_paid_cup', LEAST(debt_cup, v_intent.amount_cup)) FROM wallet_accounts
                    WHERE id = v_account_id AND debt_cup > 0), '{}'::jsonb),  -- 00860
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

-- A payment, a refund, a gift or the night that began before this file ends waits for it, and goes on with the function of before in
-- its hands: the recharge would not say its dollars, what the refund could not take would be lost, the gift could give away what
-- nobody has, and the night would forgive who began to owe meanwhile. It is undone here, because the functions of before do not
-- say the rate they used. The provider gets an error and sends its notice again, and the person presses again; those find the functions of
-- this file. The night runs again the day after, or by hand: SELECT public.revalue_anchored_wallets().
CREATE OR REPLACE FUNCTION public.tg_ledger_says_its_rate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'No se pudo completar. Vuelve a intentarlo.', DETAIL = 'began_before_00860';
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_ledger_says_its_rate() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER trg_ledger_says_its_rate BEFORE INSERT ON public.ledger_transactions
  FOR EACH ROW WHEN (NEW.idempotency_key ~ '^(stripe_recharge_|recharge_refund_|gift:|gift_reversal:|fx_reval)' AND NOT COALESCE(NEW.metadata, '{}'::jsonb) ? 'usd_cup_rate')
  EXECUTE FUNCTION public.tg_ledger_says_its_rate();

-- ── F. The wallet that owes, movement by movement ───────────
CREATE OR REPLACE FUNCTION public.tg_ledger_maintain_usd_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_type     public.wallet_account_type;
  v_business boolean;
  v_txn_type public.ledger_entry_type;
  v_rate     numeric;
  v_meta     jsonb;
  v_dir      jsonb;
  -- 00860: what the wallet has, what this entry adds or takes, and what is left.
  v_anchor   numeric;
  v_unbacked integer;
  v_debt     integer;
  v_usd      numeric := 0;
  v_cup      integer := 0;
  v_paid     integer;
  v_left     numeric;
  v_balance  integer;
  v_ref      text;
  v_rates    jsonb;
BEGIN
  SELECT account_type, corporate_account_id IS NOT NULL INTO v_type, v_business FROM public.wallet_accounts WHERE id = NEW.account_id;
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

  -- The same lock the UPDATE below takes: a movement of another session is read whole, or waits. The rate is read after
  -- it: while this waits, the dollar can change and somebody can use the new one. A gift brings the one that said how many
  -- dollars it is: at another one, its fall would be forgiven, or owed.
  SELECT COALESCE(anchor_usd_cents, 0), unbacked_cup, debt_cup, balance INTO v_anchor, v_unbacked, v_debt, v_balance
    FROM public.wallet_accounts WHERE id = NEW.account_id FOR NO KEY UPDATE;
  -- And it is the same one until the transaction ends: a ride writes what the driver gets and the commission one after the
  -- other, and with the dollar changing in between, dollars or debt came and went.
  v_rates := COALESCE(NULLIF(current_setting('app.wallet_rates', true), ''), '{}')::jsonb;
  v_rate := COALESCE((v_meta->>'usd_cup_rate')::numeric, (v_rates->>NEW.account_id::text)::numeric, public.get_current_exchange_rate());
  IF v_rate <= 0 THEN v_rate := NULL; END IF;
  PERFORM set_config('app.wallet_rates', (v_rates || jsonb_build_object(NEW.account_id::text, v_rate))::text, true);
  IF v_rate IS NULL AND v_dir IS NULL AND v_txn_type <> 'promo_credit' THEN
    RETURN NEW;
  END IF;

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
    IF v_debt > 0 THEN
      v_paid := LEAST(v_debt, NEW.amount);
      v_debt := v_debt - v_paid;
      -- With the pesos of a promotion first, and with the dollars the rest.
      v_left := LEAST(v_cup, v_paid);
      v_usd := v_usd * (1 - (v_paid - v_left) / GREATEST(NEW.amount - v_cup, 1)::numeric);
      v_cup := v_cup - v_left;
    END IF;
  ELSIF v_rate IS NOT NULL AND (v_dir IS NOT NULL OR v_txn_type <> 'promo_credit') THEN
    -- What is left behind the wallet after this, at the rate of now. A wallet that owes has nothing behind it.
    v_left := v_anchor / 100 * v_rate + v_unbacked + NEW.amount;
    -- A business of the pilot never owes: its balance stops at zero (00845).
    IF v_type <> 'customer_cash' AND NOT v_business AND v_left < 0 THEN
      -- The balance that this leaves. Whoever takes money writes the entry first and then the wallet; only
      -- admin_adjust_wallet ('admin_action'), and the reserves of a business, do it the other way round. It is not worked out from balance_after:
      -- complete_ride_and_pay reads the one it adds to without a lock, and another movement can land in between, even one
      -- that makes the two numbers match by chance.
      IF v_ref IS DISTINCT FROM 'admin_action' THEN
        v_balance := v_balance + (SELECT sum(amount) FROM public.ledger_entries WHERE transaction_id = NEW.transaction_id AND account_id = NEW.account_id);
      END IF;
      -- Who spends the balance they see owes nothing for what the dollar fell since the last night: no more than what the
      -- balance shows below zero.
      v_left := GREATEST(v_left, LEAST(v_balance, 0));
      v_debt := v_debt - ROUND(v_left);
    END IF;
    IF v_anchor + v_usd < 0 THEN
      -- The wallet did not have all the dollars that this takes: its pesos are what is left of it.
      v_cup := ROUND(v_left) - v_unbacked;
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

-- ── G. One wallet at the rate of now ─────────────────────────
-- What the night did in its loop, for one wallet: a refund and a gift taken back need it too. Returns how much the balance moved.
-- The reserve of the exchange rate is locked first and then the wallet, everywhere.
CREATE OR REPLACE FUNCTION public._revalue_wallet(p_account_id uuid, p_rate numeric, p_key text, p_at timestamptz DEFAULT now(), p_deadband integer DEFAULT 0)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_fx     record;
  v_wallet record;
  v_target numeric;
  v_delta  numeric;
  v_txn_id uuid;
BEGIN
  -- NULL: it could not be brought up to date. 0: it already was.
  SELECT id, balance INTO v_fx FROM wallet_accounts
   WHERE account_type = 'platform_fx_reserve' AND user_id = '00000000-0000-0000-0000-000000000001' FOR UPDATE;
  SELECT balance, GREATEST(0, COALESCE(anchor_usd_cents, 0)) AS anchor, unbacked_cup AS unbacked, debt_cup AS debt INTO v_wallet
    FROM wallet_accounts WHERE id = p_account_id FOR UPDATE;
  IF v_fx.id IS NULL OR v_wallet.balance IS NULL THEN RETURN NULL; END IF;
  -- The night brings no rate, and it is read here, with this wallet locked: while the night waited for it, somebody could
  -- use a new one, and the old one would undo what they left until the next night.
  p_rate := COALESCE(p_rate, NULLIF(public.get_fresh_exchange_rate(), 0));
  IF p_rate IS NULL THEN RETURN NULL; END IF;

  -- A wallet that owes stays below zero.
  v_target := ROUND(v_wallet.anchor / 100.0 * p_rate) + v_wallet.unbacked - v_wallet.debt;
  v_delta  := v_target - v_wallet.balance;
  -- A peso of rounding stays, unless it is the one that makes a wallet owe or not.
  IF v_delta = 0 OR (abs(v_delta) <= p_deadband AND v_wallet.balance >= 0 AND v_target >= 0) THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = p_key) THEN RETURN 0; END IF;
  -- A balance is a whole number of up to 2,147,483,647. A wallet worth more than that stays as it is: an error here undid the
  -- night of everybody.
  IF GREATEST(abs(v_target), abs(v_delta), abs(v_fx.balance - v_delta)) > 2147483647 THEN
    PERFORM public.log_rpc_attempt('_revalue_wallet', NULL, p_account_id, 'out_of_range', jsonb_build_object('target_cup', v_target, 'rate', p_rate));
    RETURN NULL;
  END IF;

  INSERT INTO ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by, created_at)
  VALUES (p_key, 'fx_revaluation', 'posted', 'wallet_account', p_account_id, 'Ajuste por tipo de cambio (ancla USD)',
    jsonb_build_object('rate', p_rate, 'usd_cup_rate', p_rate, 'anchor_usd_cents', v_wallet.anchor, 'unbacked_cup', v_wallet.unbacked, 'debt_cup', v_wallet.debt, 'delta_cup', v_delta),
    '00000000-0000-0000-0000-000000000001', p_at)
  RETURNING id INTO v_txn_id;
  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_txn_id, p_account_id, v_delta, v_target), (v_txn_id, v_fx.id, -v_delta, v_fx.balance - v_delta);
  UPDATE wallet_accounts SET balance = v_target, updated_at = now() WHERE id = p_account_id;
  UPDATE wallet_accounts SET balance = v_fx.balance - v_delta, updated_at = now() WHERE id = v_fx.id;
  RETURN v_delta;
END;
$function$;
REVOKE ALL ON FUNCTION public._revalue_wallet(uuid, numeric, text, timestamptz, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.revalue_anchored_wallets()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rate  numeric;
  r       record;
  v_count integer := 0;
BEGIN
  PERFORM 1 FROM public.wallet_accounts
   WHERE account_type = 'platform_fx_reserve' AND user_id = '00000000-0000-0000-0000-000000000001' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE WARNING 'revalue_anchored_wallets: platform_fx_reserve missing; skipping';
    RETURN 0;
  END IF;
  -- Only to know if there is one: _revalue_wallet reads the one of each wallet.
  v_rate := public.get_fresh_exchange_rate();
  IF v_rate IS NULL OR v_rate <= 0 THEN
    RAISE WARNING 'revalue_anchored_wallets: no exchange rate; skipping';
    RETURN 0;
  END IF;

  FOR r IN
    SELECT id FROM public.wallet_accounts
     WHERE account_type IN ('customer_cash', 'corporate_cash', 'tricicoin')
       AND anchor_usd_cents IS NOT NULL
     ORDER BY id
  LOOP
    IF public._revalue_wallet(r.id, NULL, 'fx_reval:' || r.id::text || ':' || to_char((now() AT TIME ZONE 'UTC'), 'YYYYMMDD'), now(), 1) <> 0 THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- ── H. A gift, and an administrator who takes it back ─────────
-- The dollars with their decimals, and no more than there are. Between two nights the balance shows the rate of the last
-- one: when the dollar fell since then, it says more than what is behind it, and a gift of all of it gave away something that
-- nobody had. So a gift stops at what the wallet is worth now, and what arrives is always worth what it says. One peso
-- more is allowed: the night leaves that rounding in the balance. Not with nothing behind it: that peso paid a debt.
--
-- The two wallets are locked without ever having one of them while waiting for the other. A tip and the payment of a ride
-- begin with the rider, and the night with the lower id: with any fixed order, a gift and one of them could each have what
-- the other one needed, and PostgreSQL undid one of the two.
CREATE OR REPLACE FUNCTION public._lock_two_wallets(p_first uuid, p_second uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  FOR i IN 1 .. 50 LOOP
    BEGIN
      PERFORM 1 FROM wallet_accounts WHERE id = p_first FOR UPDATE;
      PERFORM 1 FROM wallet_accounts WHERE id = p_second FOR UPDATE NOWAIT;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN  -- this lets go of the first one
      IF i = 50 THEN RAISE; END IF;
      SELECT p_second, p_first INTO p_first, p_second;  -- and now it waits for the one that was taken
    END;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public._lock_two_wallets(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- How much of a debt a gift paid. Only the server reads it: neither who sent the gift nor who got it can see what the other owes.
CREATE TABLE IF NOT EXISTS public.gift_debt_payments (
  transaction_id uuid PRIMARY KEY REFERENCES public.ledger_transactions (id),
  debt_paid_cup  integer NOT NULL CHECK (debt_paid_cup > 0)
);
ALTER TABLE public.gift_debt_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gift_debt_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.gift_debt_payments TO service_role;
COMMENT ON TABLE public.gift_debt_payments IS
  '00860: the gifts that paid a debt of who got them, and how much. admin_reverse_gift does not take those back.';

SELECT pg_temp.m00860_patch('public.send_gift(uuid,uuid,integer,text,wallet_account_type,text)', '48ee28b29ab142c705e61e30d6c4575c', '4921e9d23903ef491799936b671d78a7', ARRAY[
$p$  v_metadata jsonb;
BEGIN
$p$,
$p$  v_metadata jsonb;
  v_worth numeric;  -- 00860
BEGIN
$p$,
$p$  PERFORM ensure_wallet_account(p_from_user_id, v_from_type);
  PERFORM ensure_wallet_account(p_to_user_id, v_to_type);
$p$,
$p$  PERFORM public._lock_two_wallets(ensure_wallet_account(p_from_user_id, v_from_type), ensure_wallet_account(p_to_user_id, v_to_type));  -- 00860
$p$,
$p$    RAISE EXCEPTION 'Insufficient balance. Available: %, Required: %', v_from_balance, p_amount;
  END IF;
$p$,
$p$    RAISE EXCEPTION 'Insufficient balance. Available: %, Required: %', v_from_balance, p_amount;
  END IF;
  -- 00860: nor more than what is behind it at the rate of now.
  v_rate := public.get_current_exchange_rate();
  SELECT ROUND(COALESCE(anchor_usd_cents, 0) / 100 * v_rate) + v_from_unbacked INTO v_worth FROM wallet_accounts WHERE id = v_from_account_id;
  IF v_worth < 1 OR p_amount > v_worth + 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'Insufficient balance',
      MESSAGE = format('Tu saldo vale hoy %s TriciCoin. Escribe un monto menor.', to_char(GREATEST(v_worth, 0), 'FM9,999,999,990'));
  END IF;
$p$,
$p$  v_rate := public.get_current_exchange_rate();
  v_unbacked_used := $p$,
$p$  v_unbacked_used := $p$,
$p$ROUND(v_backed_used / v_rate * 100)$p$,
$p$LEAST(v_backed_used / v_rate * 100, (SELECT COALESCE(anchor_usd_cents, 0) FROM wallet_accounts WHERE id = v_from_account_id))$p$,
$p$'unbacked_cup_delta',  v_unbacked_used, 'anchor_usd_cents_delta',  v_backed_usd_cents)
  ));
$p$,
$p$'unbacked_cup_delta',  v_unbacked_used, 'anchor_usd_cents_delta',  v_backed_usd_cents)
  ), 'usd_cup_rate', v_rate);  -- 00860
$p$,
$p$  RETURNING id INTO v_txn_id;
$p$,
$p$  RETURNING id INTO v_txn_id;
  -- 00860: a gift that pays a debt is not taken back. Not in its metadata: who sent it reads them.
  INSERT INTO gift_debt_payments (transaction_id, debt_paid_cup)
    SELECT v_txn_id, LEAST(debt_cup, p_amount) FROM wallet_accounts WHERE id = v_to_account_id AND debt_cup > 0;
$p$]);

-- Taking it back gave the pesos of that day at another rate: with the dollar lower, the other person paid the difference
-- with dollars of their own, and then owed when their untouched recharge was returned; with the dollar higher, they kept it.
-- Now the same dollars and the same pesos go back. With a debt in between there is no such answer: a debt is in pesos since
-- its day, and what paid it was at another rate. So it stops and says so.
CREATE OR REPLACE FUNCTION public.admin_reverse_gift(p_transfer_id uuid, p_admin_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_is_admin BOOLEAN;
  v_orig RECORD;
  v_type wallet_account_type;
  v_recip_account_id UUID;
  v_sender_account_id UUID;
  v_recip_balance INTEGER;
  v_sender_balance INTEGER;
  v_recip_unbacked INTEGER;
  v_txn_id UUID;
  v_new_transfer_id UUID;
  v_rate numeric;
  v_metadata jsonb;
  -- 00860
  v_recip_anchor numeric;
  v_gift jsonb;          -- what the gift wrote when it was sent
  v_usd numeric;         -- the cents of a dollar that it moved
  v_cup integer;         -- and the pesos of promotions
  v_takes_usd numeric;   -- the ones that leave the other wallet now
  v_takes_cup integer;
  v_amount integer;      -- all of it, at the rate of now
BEGIN
  IF auth.uid() <> p_admin_user_id THEN
    RAISE EXCEPTION 'Forbidden: p_admin_user_id must match caller';
  END IF;
  SELECT (role IN ('admin', 'super_admin')) INTO v_is_admin FROM users WHERE id = p_admin_user_id;
  IF NOT COALESCE(v_is_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  SELECT * INTO v_orig FROM wallet_transfers WHERE id = p_transfer_id FOR UPDATE;  -- 00860: two at once, the second one reads that it is done
  IF v_orig.id IS NULL THEN
    RAISE EXCEPTION 'Gift not found';
  END IF;
  IF v_orig.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Gift already reversed';
  END IF;
  IF v_orig.from_user_id IS NULL THEN
    RAISE EXCEPTION 'Cannot reverse a platform-originated gift; use admin_adjust_wallet instead';
  END IF;

  -- 00860: the reserve of the exchange rate is locked first and then the wallets, as the night and a refund do.
  PERFORM 1 FROM wallet_accounts
   WHERE account_type = 'platform_fx_reserve' AND user_id = '00000000-0000-0000-0000-000000000001' FOR UPDATE;

  -- The two wallets of the gift, from its movements: a driver can send from the one of rider, and a person can have become
  -- a driver since. Only a gift without its movements goes by what each of them is today.
  SELECT e.account_id INTO v_recip_account_id FROM ledger_entries e JOIN wallet_accounts w ON w.id = e.account_id
   WHERE e.transaction_id = v_orig.transaction_id AND e.amount > 0 AND w.user_id = v_orig.to_user_id;
  SELECT e.account_id INTO v_sender_account_id FROM ledger_entries e JOIN wallet_accounts w ON w.id = e.account_id
   WHERE e.transaction_id = v_orig.transaction_id AND e.amount < 0 AND w.user_id = v_orig.from_user_id;
  IF v_recip_account_id IS NULL THEN
    v_type := _gift_wallet_type(v_orig.to_user_id);
    PERFORM ensure_wallet_account(v_orig.to_user_id, v_type);
    SELECT id INTO v_recip_account_id FROM wallet_accounts WHERE user_id = v_orig.to_user_id AND account_type = v_type;
  END IF;
  IF v_sender_account_id IS NULL THEN
    v_type := _gift_wallet_type(v_orig.from_user_id);
    PERFORM ensure_wallet_account(v_orig.from_user_id, v_type);
    SELECT id INTO v_sender_account_id FROM wallet_accounts WHERE user_id = v_orig.from_user_id AND account_type = v_type;
  END IF;
  PERFORM public._lock_two_wallets(v_recip_account_id, v_sender_account_id);
  -- With all of them locked: while this waited, the dollar can have changed and either of the two spent something.
  v_rate := NULLIF(public.get_fresh_exchange_rate(), 0);
  IF v_rate IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'no_exchange_rate',
      MESSAGE = 'No hay una tasa de cambio de hoy. Intenta de nuevo cuando se actualice.';
  END IF;

  SELECT metadata INTO v_gift FROM ledger_transactions WHERE id = v_orig.transaction_id;
  IF EXISTS (SELECT 1 FROM gift_debt_payments WHERE transaction_id = v_orig.transaction_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_paid_debt',
      MESSAGE = 'Ese regalo pagó una deuda y no se puede revertir. Ajusta las dos billeteras a mano.';
  END IF;
  IF EXISTS (SELECT 1 FROM wallet_accounts w WHERE w.id IN (v_recip_account_id, v_sender_account_id)
              AND (w.debt_cup > 0 OR w.account_type = 'customer_cash' AND public._recharge_shortfall(w.user_id) > 0)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_wallet_owes',
      MESSAGE = 'Una de las dos personas debe dinero y el regalo no se puede revertir. Ajusta las dos billeteras a mano.';
  END IF;

  -- The dollars and the pesos that it moved. A gift of before the dollars were written is worth its number.
  SELECT (d ->> 'anchor_usd_cents_delta')::numeric, (d ->> 'unbacked_cup_delta')::integer INTO v_usd, v_cup
    FROM jsonb_array_elements(v_gift -> 'anchor_directives') d WHERE (d ->> 'account_id')::uuid = v_recip_account_id;
  v_usd := COALESCE(v_usd, v_orig.amount / v_rate * 100);
  v_cup := COALESCE(v_cup, 0);
  v_amount := ROUND(v_usd / 100 * v_rate) + v_cup;
  IF v_amount < 1 THEN
    -- Up to 5 pesos, which the gifts of before rounded to no dollars at all. Only the number moved, and it moves back.
    v_amount := v_orig.amount;
  ELSE
    -- Before it in the history.
    IF public._revalue_wallet(v_recip_account_id, v_rate, 'fx_reval_gift:' || p_transfer_id, now() - interval '1 millisecond') IS NULL
       OR public._revalue_wallet(v_sender_account_id, v_rate, 'fx_reval_gift_from:' || p_transfer_id, now() - interval '1 millisecond') IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_wallet_out_of_range',
        MESSAGE = 'La billetera de una de las dos personas no se puede poner al día con el dólar de hoy. Ajusta las dos a mano.';
    END IF;
  END IF;

  SELECT balance, COALESCE(unbacked_cup, 0), COALESCE(anchor_usd_cents, 0) INTO v_recip_balance, v_recip_unbacked, v_recip_anchor
    FROM wallet_accounts WHERE id = v_recip_account_id;
  IF v_recip_balance < v_amount THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_spent',
      MESSAGE = format('La otra persona ya gastó el regalo: tiene %s TriciCoin y hacen falta %s.',
        to_char(v_recip_balance, 'FM9,999,999,999'), to_char(v_amount, 'FM9,999,999,999'));
  END IF;
  SELECT balance INTO v_sender_balance FROM wallet_accounts WHERE id = v_sender_account_id;

  -- Dollars for dollars and pesos for pesos; if the other person has already spent some of one of the two, the rest comes out
  -- of the other. Who sent it gets the ones of the gift all the same.
  IF v_usd > v_recip_anchor THEN
    -- All the dollars there are, to the last fraction, and in pesos what they fall short of the gift.
    v_takes_usd := v_recip_anchor;
    v_takes_cup := LEAST(v_recip_unbacked, v_cup + ROUND(v_usd / 100 * v_rate) - ROUND(v_recip_anchor / 100 * v_rate));
  ELSE
    v_takes_cup := LEAST(v_recip_unbacked, v_cup);
    v_takes_usd := LEAST(v_recip_anchor, v_usd + (v_cup - v_takes_cup) / v_rate * 100);
  END IF;
  v_metadata := jsonb_build_object('kind', 'gift_reversal', 'reversal_of', p_transfer_id, 'usd_cup_rate', v_rate, 'anchor_directives', jsonb_build_array(
    jsonb_build_object('account_id', v_recip_account_id,  'unbacked_cup_delta', -v_takes_cup, 'anchor_usd_cents_delta', -v_takes_usd),
    jsonb_build_object('account_id', v_sender_account_id, 'unbacked_cup_delta',  v_cup, 'anchor_usd_cents_delta',  v_usd)
  ));

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by
  )
  VALUES (
    'gift_reversal:' || p_transfer_id::TEXT, 'adjustment', 'posted', 'wallet_transfer',
    p_transfer_id, 'Reversión de regalo',
    v_metadata, p_admin_user_id
  )
  RETURNING id INTO v_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_recip_account_id, -v_amount, v_recip_balance - v_amount);
  UPDATE wallet_accounts SET balance = v_recip_balance - v_amount, updated_at = NOW()
    WHERE id = v_recip_account_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_sender_account_id, v_amount, v_sender_balance + v_amount);
  UPDATE wallet_accounts SET balance = v_sender_balance + v_amount, updated_at = NOW()
    WHERE id = v_sender_account_id;

  INSERT INTO wallet_transfers (from_user_id, to_user_id, amount, note, transaction_id, kind, reversal_of)
    VALUES (v_orig.to_user_id, v_orig.from_user_id, v_amount,
            'Reversión de regalo', v_txn_id, 'gift_reversal', p_transfer_id)
  RETURNING id INTO v_new_transfer_id;

  UPDATE wallet_transfers SET reversed_at = NOW(), reversed_by = p_admin_user_id
    WHERE id = p_transfer_id;

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, reason)
    VALUES (p_admin_user_id, 'reverse_gift', 'wallet_transfer', p_transfer_id::TEXT, 'Reversión de regalo');

  RETURN v_new_transfer_id;
END;
$function$;

-- ── I. The refund writes what is left owing ──────────────────
-- 00639 counted as missing whatever the balance did not have. Now somebody pays that number, and the balance says it
-- wrong: it is revalued once a night, and the refund takes dollars at the rate of now. So it is counted in the dollars
-- behind the wallet, which are always up to date:
--   * the refund takes the dollars that the recharge put in, which its own credit says (C);
--   * the part of it that covered an earlier one, or that paid a debt, is owed again in the same TriciCoin, because what
--     was owed was fixed in them. The dollars of another recharge are not touched for it: changed for pesos at the rate of
--     this day, they were missing at another rate when that other recharge was returned too;
--   * if they are not all there, the rest comes out of the promotions and gifts of the balance (unbacked_cup), and what
--     is still missing is owed: a rider's next recharge covers it, and a driver or a company has it in debt_cup;
--   * the balance shows the rate of the last night, so first it is brought up to date with the rate of now, and then the
--     dollars leave at that rate. What stays is, to the peso, what is behind the wallet. Without that, a recharge returned
--     untouched left some TriciCoin that nothing backed, or took them from a promotion or from another recharge;
--   * without a fresh rate the balance is not brought up to date: the night does not either (00466). The dollars that leave
--     take their share of what the balance shows for all of them, and the rest of it waits for that night. Only what is owed
--     does not wait: the dollars that are left pay it at the rate that every movement uses, read today or not;
--   * the wallet keeps only what is left behind it, also when the refund takes 0 from the balance: the trigger does not
--     read a movement of 0, and the revaluation of the night gave that money back.
CREATE OR REPLACE FUNCTION public.process_recharge_refund(p_payment_intent_id uuid, p_webhook_payload jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_intent RECORD;
  v_account_id UUID;
  v_account_user UUID;
  v_account_type TEXT;
  v_refund_txn_id UUID;
  v_idempotency_key TEXT;
  v_credit jsonb;       -- what the recharge wrote when it was paid
  v_fresh numeric;      -- the rate of now, if it is fresh
  v_rate numeric;       -- the one that every movement uses, fresh or not
  v_usd numeric;        -- cents of a dollar that leave with it
  v_covered integer;    -- the part of it that covered an earlier one, or paid a debt
  v_balance integer;    -- the wallet: what it shows, and what is behind it
  v_anchor numeric;
  v_unbacked integer;
  v_debt integer;
  v_backed numeric;     -- what the balance shows for its dollars
  v_missing integer;    -- what the recharge put in and is not behind the wallet any more, in pesos
  v_shortfall integer;
  v_debit_cup integer;
  v_worth numeric;      -- what the dollars that are left are worth now, the debt that they pay, and those dollars
  v_pay integer;
  v_used numeric;
  v_part integer;
  v_other record;
  v_paid_with jsonb := '[]'::jsonb;
  v_metadata jsonb;
BEGIN
  SELECT * INTO v_intent FROM payment_intents WHERE id = p_payment_intent_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent not found: %', p_payment_intent_id;
  END IF;
  IF v_intent.status = 'refunded' THEN
    SELECT id INTO v_refund_txn_id FROM ledger_transactions
    WHERE idempotency_key = 'recharge_refund_' || p_payment_intent_id::TEXT;
    RETURN v_refund_txn_id;
  END IF;
  IF v_intent.status <> 'completed' THEN
    RAISE EXCEPTION 'Cannot refund intent in status %; expected completed', v_intent.status;
  END IF;
  IF v_intent.corporate_account_id IS NOT NULL THEN
    SELECT created_by INTO v_account_user FROM corporate_accounts WHERE id = v_intent.corporate_account_id;
    IF v_account_user IS NULL THEN
      RAISE EXCEPTION 'Corporate account % not found', v_intent.corporate_account_id;
    END IF;
    v_account_type := 'corporate_cash';
  ELSE
    v_account_user := v_intent.user_id;
    IF v_intent.recharge_type IN ('tricicoin', 'driver_quota') THEN
      v_account_type := 'tricicoin';
    ELSE
      v_account_type := 'customer_cash';
    END IF;
  END IF;
  SELECT id INTO v_account_id FROM wallet_accounts
  WHERE user_id = v_account_user AND account_type = v_account_type::wallet_account_type;
  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Wallet account not found';
  END IF;

  v_idempotency_key := 'recharge_refund_' || p_payment_intent_id::TEXT;
  SELECT id INTO v_refund_txn_id FROM ledger_transactions WHERE idempotency_key = v_idempotency_key;
  IF v_refund_txn_id IS NOT NULL THEN
    UPDATE payment_intents SET status = 'refunded',
      webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
      updated_at = NOW() WHERE id = p_payment_intent_id;
    RETURN v_refund_txn_id;
  END IF;
  SELECT metadata INTO v_credit FROM ledger_transactions WHERE id = v_intent.transaction_id;

  -- The reserve of the exchange rate first, and then the wallet, as the night does. The rate is read with both of them
  -- locked: while this waits, the dollar can change, and the night or a ride use the new one.
  PERFORM 1 FROM wallet_accounts
   WHERE account_type = 'platform_fx_reserve' AND user_id = '00000000-0000-0000-0000-000000000001' FOR UPDATE;
  PERFORM 1 FROM wallet_accounts WHERE id = v_account_id FOR UPDATE;
  v_fresh := NULLIF(public.get_fresh_exchange_rate(), 0);
  v_rate := COALESCE(v_fresh, public.get_current_exchange_rate());
  IF v_fresh IS NOT NULL THEN
    -- Before the refund in the history. If the wallet cannot follow the dollar, it is as without a fresh rate.
    IF public._revalue_wallet(v_account_id, v_fresh, 'fx_reval_refund:' || p_payment_intent_id, now() - interval '1 millisecond') IS NULL THEN
      v_fresh := NULL;
    END IF;
  END IF;
  -- The lock keeps a ride payment from spending the balance between this read and the debit.
  SELECT balance, COALESCE(anchor_usd_cents, 0), unbacked_cup, debt_cup INTO v_balance, v_anchor, v_unbacked, v_debt
    FROM wallet_accounts WHERE id = v_account_id FOR UPDATE;
  v_backed := v_balance::numeric - v_unbacked + v_debt;

  v_usd := COALESCE(NULLIF((v_credit #>> '{anchor_directives,0,anchor_usd_cents_delta}')::numeric, 0),
                    v_intent.amount_usd * 100, v_intent.amount_cup / v_rate * 100);
  v_covered := COALESCE(CASE WHEN v_account_type = 'customer_cash' THEN v_intent.recovers_cup ELSE (v_credit ->> 'debt_paid_cup')::integer END, 0);
  IF v_covered > 0 THEN
    v_usd := v_usd * (1 - v_covered / v_intent.amount_cup::numeric);
  END IF;
  -- And what it paid of a debt that came back with another recharge: those pesos are owed again, and those dollars are not in it.
  SELECT v_covered + COALESCE(sum((x.paid ->> 'cup')::integer), 0), GREATEST(v_usd - COALESCE(sum((x.paid ->> 'usd_cents')::numeric), 0), 0)
    INTO v_covered, v_usd
    FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id AND t.type = 'refund'
   CROSS JOIN LATERAL jsonb_array_elements(t.metadata -> 'debt_paid_with') x(paid)
   WHERE e.account_id = v_account_id AND x.paid ->> 'payment_intent_id' = p_payment_intent_id::text;

  v_missing := v_covered + ROUND(GREATEST(v_usd - v_anchor, 0) / 100.0 * v_rate);
  v_shortfall := GREATEST(v_missing - v_unbacked, 0);
  v_backed := CASE WHEN v_usd >= v_anchor THEN 0
                   WHEN v_fresh IS NOT NULL THEN ROUND((v_anchor - v_usd) / 100.0 * v_fresh)
                   ELSE ROUND(v_backed * (1 - v_usd / v_anchor)) END;
  v_unbacked := GREATEST(v_unbacked - v_missing, 0);
  v_anchor := GREATEST(v_anchor - v_usd, 0);
  IF v_account_type <> 'customer_cash' THEN
    v_debt := v_debt + v_shortfall;
    v_shortfall := 0;
    -- Nobody owes and has dollars: with both, the dollar moved what they owed. The dollars that are left pay the debt now, at the
    -- rate that every movement uses, and each recharge that brought them keeps how much of it it paid. What was earned pays the
    -- rest. Not what the balance shows for them: without a fresh rate it is the one of an earlier night, and who had spent all
    -- that it showed after the dollar rose lost the dollars that were still there.
    v_worth := COALESCE(ROUND(v_anchor / 100.0 * v_rate), v_backed);
    v_pay := LEAST(v_debt, v_worth);
    IF v_pay > 0 THEN
      v_used := v_anchor * v_pay / v_worth;
      v_backed := ROUND(v_backed * (1 - v_pay / v_worth));
      v_anchor := v_anchor - v_used;
      v_debt := v_debt - v_pay;
      FOR v_other IN
        SELECT pi.id, (lt.metadata #>> '{anchor_directives,0,anchor_usd_cents_delta}')::numeric
                      * (1 - COALESCE((lt.metadata ->> 'debt_paid_cup')::integer, 0) / pi.amount_cup::numeric)
                      - COALESCE((SELECT sum((x.paid ->> 'usd_cents')::numeric)
                                    FROM ledger_entries e2 JOIN ledger_transactions t ON t.id = e2.transaction_id AND t.type = 'refund'
                                   CROSS JOIN LATERAL jsonb_array_elements(t.metadata -> 'debt_paid_with') x(paid)
                                   WHERE e2.account_id = v_account_id AND x.paid ->> 'payment_intent_id' = pi.id::text), 0) AS usd_cents
          FROM payment_intents pi JOIN ledger_transactions lt ON lt.id = pi.transaction_id JOIN ledger_entries e ON e.transaction_id = lt.id
         WHERE e.account_id = v_account_id AND pi.status = 'completed' AND pi.id <> p_payment_intent_id
         ORDER BY lt.created_at DESC, pi.id
      LOOP
        EXIT WHEN v_pay <= 0;
        CONTINUE WHEN COALESCE(v_other.usd_cents, 0) <= 0;
        v_part := CASE WHEN v_other.usd_cents >= v_used THEN v_pay ELSE ROUND(v_pay * v_other.usd_cents / v_used) END;
        v_other.usd_cents := LEAST(v_other.usd_cents, v_used);
        v_paid_with := v_paid_with || jsonb_build_object('payment_intent_id', v_other.id, 'cup', v_part, 'usd_cents', v_other.usd_cents);
        v_pay := v_pay - v_part;
        v_used := v_used - v_other.usd_cents;
      END LOOP;
    END IF;
    -- What is left is worth less than half a peso, so nothing is behind the wallet, whatever the balance still showed for it:
    -- without a fresh rate it could show some hundreds, and who owes could take rides with them until the next night.
    IF v_debt > 0 THEN v_anchor := 0; v_backed := 0; END IF;
  END IF;
  v_debit_cup := GREATEST(v_balance - v_backed - v_unbacked + v_debt, 0);

  v_metadata := jsonb_build_object(
    'payment_provider', v_intent.payment_provider,
    'provider_intent_id', v_intent.stripe_payment_intent_id,
    'refund_amount_cup', v_intent.amount_cup,
    'refund_amount_usd', v_intent.amount_usd,
    'corporate_account_id', v_intent.corporate_account_id,
    'webhook_payload', p_webhook_payload,
    'refund_debited_cup', v_debit_cup,
    'debt_paid_with', v_paid_with,
    'refund_original_usd_cents', v_usd,
    'refund_rate', v_rate,
    'usd_cup_rate', v_rate,
    'anchor_directives', jsonb_build_array(jsonb_build_object(
      'account_id', v_account_id, 'anchor_usd_cents_delta', -v_usd, 'unbacked_cup_delta', -v_missing)));
  IF v_shortfall > 0 THEN
    v_metadata := v_metadata || jsonb_build_object('refund_shortfall_cup', v_shortfall);
  END IF;

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, reference_id,
    description, metadata, created_by
  ) VALUES (
    v_idempotency_key, 'refund', 'posted', 'payment_intent', p_payment_intent_id,
    'Refund of wallet recharge: -' || v_debit_cup || ' CUP (~-$' || COALESCE(v_intent.amount_usd::TEXT, '?') || ' USD)',
    v_metadata,
    v_intent.user_id
  ) RETURNING id INTO v_refund_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_refund_txn_id, v_account_id, -v_debit_cup, v_balance - v_debit_cup);
  -- What is behind the wallet is written here, all at one rate: the trigger reads it again, and does not see a movement of 0.
  UPDATE wallet_accounts
     SET balance = balance - v_debit_cup, anchor_usd_cents = v_anchor, unbacked_cup = v_unbacked, debt_cup = v_debt, updated_at = NOW()
   WHERE id = v_account_id;
  IF v_shortfall > 0 THEN
    PERFORM public._alert_recharge_refund_shortfall(p_payment_intent_id, v_intent.user_id, v_shortfall, v_debit_cup);
  END IF;

  UPDATE payment_intents SET status = 'refunded',
    webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
    error_message = CASE WHEN v_shortfall > 0
      THEN format('refund_shortfall: %s CUP not recovered from the wallet', v_shortfall)
      ELSE error_message END,
    shortfall_cup = NULLIF(v_shortfall, 0),  -- their next recharge covers it
    updated_at = NOW() WHERE id = p_payment_intent_id;
  RETURN v_refund_txn_id;
END;
$function$;

SELECT pg_temp.m00860_patch('public._alert_recharge_refund_shortfall(uuid,uuid,integer,integer)', '03ef5e2fe4d8d2d563ef762d86dfdaa2', '1ebbf6e6a47622a412d87e8f59fc953f', ARRAY[
$p$'Se descontó lo que había y el resto quedó sin recuperar.</p>'$p$,
$p$'Se descontó lo que había. Lo que falta se descuenta solo de su próxima recarga, y la app se lo dice antes de pagar.</p>'$p$,
$p$la recarga en el panel (Pagos) y si hace falta bloquear la cuenta.</p>'$p$,
$p$la recarga en el panel (Pagos). La cuenta no se bloquea: puede viajar y pagar en efectivo.</p>'$p$]);

-- ── J. Its own name in the history ───────────────────────────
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
                              'public._recover_recharge_shortfall(uuid)', 'public.tg_ledger_maintain_usd_anchor()',
                              'public._revalue_wallet(uuid,numeric,text,timestamptz,integer)', 'public.revalue_anchored_wallets()',
                              'public._lock_two_wallets(uuid,uuid)', 'public.admin_reverse_gift(uuid,uuid)',
                              'public.process_recharge_refund(uuid,jsonb)', 'public.tg_ledger_says_its_rate()']::regprocedure[] LOOP
    IF position(chr(13) IN pg_get_functiondef(v_fn)) > 0 THEN
      EXECUTE replace(pg_get_functiondef(v_fn), chr(13), '');
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM unnest(ARRAY['public.tg_ledger_maintain_usd_anchor()', 'public.revalue_anchored_wallets()',
                                        'public.admin_reverse_gift(uuid,uuid)', 'public.process_recharge_refund(uuid,jsonb)']::regprocedure[]) f JOIN pg_proc p ON p.oid = f WHERE NOT p.prosecdef) THEN
    RAISE EXCEPTION '00860: a function that writes the wallets runs as who calls it';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.ledger_entries'::regclass
     AND tgfoid = 'public.tg_ledger_maintain_usd_anchor()'::regprocedure AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00860: the trigger that keeps the anchor is missing';
  END IF;
  IF has_function_privilege('anon', 'public._recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_my_recharge_shortfall()', 'EXECUTE')
     OR has_function_privilege('anon', 'public._recover_recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._recover_recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public._recover_recharge_shortfall(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._revalue_wallet(uuid,numeric,text,timestamptz,integer)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public._revalue_wallet(uuid,numeric,text,timestamptz,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._lock_two_wallets(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public._lock_two_wallets(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.revalue_anchored_wallets()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.revalue_anchored_wallets()', 'EXECUTE')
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
  IF has_any_column_privilege('anon', 'public.gift_debt_payments', 'SELECT') OR has_any_column_privilege('authenticated', 'public.gift_debt_payments', 'SELECT')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.gift_debt_payments'::regclass) THEN
    RAISE EXCEPTION '00860: a client can read what somebody owed when they got a gift';
  END IF;
END
$check$;

RESET lock_timeout;
