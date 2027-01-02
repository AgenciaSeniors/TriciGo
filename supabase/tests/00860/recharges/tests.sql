-- Checks of 00860. Each case has its own people. The exchange rate is 1000, so a dollar is 1,000 TriciCoin.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

CREATE FUNCTION pg_temp.eq(p_name text, p_got anyelement, p_want anyelement) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', coalesce(p_got::text, 'NULL'), coalesce(p_want::text, 'NULL'))
   WHERE p_got IS DISTINCT FROM p_want $$;
-- What a statement answers, or the class of its error.
CREATE FUNCTION pg_temp.try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; BEGIN EXECUTE p_sql INTO v; RETURN v; EXCEPTION WHEN query_canceled OR OTHERS THEN RETURN SQLSTATE; END $$;
-- What a person owes; the class of the error without the migration.
CREATE FUNCTION pg_temp.owed(p_user text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.try(format('SELECT public._recharge_shortfall(%L)', stub.id(p_user))) $$;
-- What create-netopia-payment-intent keeps when the person agreed.
CREATE FUNCTION pg_temp.agree(p_name text, p_cup integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN UPDATE public.payment_intents SET recovers_cup = p_cup WHERE id = stub.id(p_name); EXCEPTION WHEN undefined_column THEN NULL; END $$;
-- A column of a recharge. NULL too when it does not exist, without the migration.
CREATE FUNCTION pg_temp.col(p_name text, p_column text) RETURNS integer LANGUAGE sql AS $$ SELECT (to_jsonb(pi) ->> p_column)::integer FROM public.payment_intents pi WHERE id = stub.id(p_name) $$;
CREATE FUNCTION pg_temp.movements(p_user text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(public._wallet_movement_kind(t.type::text, t.reference_type, t.metadata ->> 'kind') || ' ' || e.amount || ' = ' || e.balance_after, ', ' ORDER BY t.created_at, t.id)
    FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id JOIN public.wallet_accounts w ON w.id = e.account_id
   WHERE w.user_id = stub.id(p_user) AND t.reference_id <> stub.id('old ' || p_user) $$;

-- ── Returned after it was spent ──────────────────────────────
SELECT stub.owes('ana', 'old ana', 50, 20000);
SELECT pg_temp.eq('R1 it is owed what the wallet could not give back', pg_temp.owed('ana'), '30000');
SELECT pg_temp.eq('R2 the wallet gave what it had', stub.balance('ana'), 0);
SELECT pg_temp.eq('R3 the notice of its return comes again: nothing changes', (SELECT stub.returned('old ana') IS NOT NULL AND pg_temp.owed('ana') = '30000'), true);
SELECT pg_temp.eq('R4 the e-mail says it will be covered, and not to block the account',
  (SELECT body ->> 'template' LIKE '%se descuenta solo de su próxima recarga%' AND body ->> 'template' LIKE '%La cuenta no se bloquea%' AND body ->> 'template' NOT LIKE '%hace falta bloquear%' FROM stub.http_calls), true);

SELECT stub.wallet('bruno'), stub.recharge('old bruno', 'bruno', 50), stub.paid('old bruno'), stub.returned('old bruno');
SELECT pg_temp.eq('R5 returned with the balance whole: nothing is owed', pg_temp.owed('bruno'), '0');
-- The balance is revalued at night and the rate changes all day: that difference is not something they spent.
SELECT stub.wallet('rita'), stub.recharge('old rita', 'rita', 40), stub.paid('old rita');
SELECT stub.wallet('sara'), stub.recharge('old sara', 'sara', 40), stub.paid('old sara'), stub.spend('sara', 10000);
SELECT stub.wallet('uma', 7000, 7000), stub.recharge('old uma', 'uma', 40), stub.paid('old uma');  -- with a promotion
DELETE FROM stub.http_calls;
SELECT stub.rate(1010);
SELECT stub.returned('old rita');
SELECT pg_temp.eq('R7 returned untouched on a day the dollar went up: nothing is owed, and nobody is told so',
  (SELECT stub.balance('rita') || ' ' || pg_temp.owed('rita') || ' ' || (SELECT count(*) FROM stub.http_calls) || ' ' || COALESCE(error_message, '-') FROM public.payment_intents WHERE id = stub.id('old rita')), '0 0 0 -');
SELECT stub.returned('old sara');
SELECT pg_temp.eq('R8 10 dollars were spent: that is what is owed, at the rate of the refund', stub.balance('sara') || ' ' || pg_temp.owed('sara'), '0 10100');
SELECT stub.returned('old uma');
SELECT pg_temp.eq('R9 and the promotion they had is still all theirs', (SELECT balance || ' ' || unbacked_cup || ' ' || anchor_usd_cents::numeric(12,2) || ' ' || pg_temp.owed('uma') FROM public.wallet_accounts WHERE user_id = stub.id('uma')), '7000 7000 0.00 0');
SELECT stub.rate(1000);
SELECT stub.rate(990);
SELECT stub.wallet('vera'), stub.recharge('old vera', 'vera', 40), stub.paid('old vera');
SELECT stub.rate(663.7);
SELECT stub.returned('old vera');
SELECT pg_temp.eq('R10 on a day it went down nothing is owed either, and nothing stays that no dollar backs', stub.balance('vera') || ' ' || pg_temp.owed('vera'), '0 0');
SELECT stub.rate(1000);

-- With a promotion in the balance, and 10 dollars of the recharge spent.
SELECT stub.wallet('wilma', 30000, 30000), stub.recharge('old wilma', 'wilma', 40), stub.paid('old wilma'), stub.spend('wilma', 10000), stub.returned('old wilma');
SELECT pg_temp.eq('R11 the balance gives them, and what is behind it goes down by the same',
  (SELECT balance || ' ' || unbacked_cup || ' ' || pg_temp.owed('wilma') FROM public.wallet_accounts WHERE user_id = stub.id('wilma')), '20000 20000 0');
SELECT stub.wallet('xenia', 5000, 5000), stub.recharge('old xenia', 'xenia', 40), stub.paid('old xenia'), stub.spend('xenia', 10000), stub.returned('old xenia');
SELECT pg_temp.eq('R12 it gives what it has, and only the rest is owed', stub.balance('xenia') || ' ' || pg_temp.owed('xenia'), '0 5000');

-- A recharge that kept no dollars nor rate.
SELECT stub.wallet('nadia'), stub.recharge('old nadia', 'nadia', 40), stub.paid('old nadia'), stub.spend('nadia', 10000);
UPDATE public.payment_intents SET amount_usd = NULL, exchange_rate = NULL WHERE id = stub.id('old nadia');
UPDATE public.ledger_transactions SET metadata = metadata - 'anchor_directives' WHERE reference_id = stub.id('old nadia');
SELECT stub.returned('old nadia');
SELECT pg_temp.eq('R13 without its dollars it is returned too', stub.balance('nadia') || ' ' || pg_temp.owed('nadia'), '0 10000');

SELECT stub.wallet('diego', 0, 0, 'tricicoin'), stub.recharge('old diego', 'diego', 50, 'tricicoin'), stub.paid('old diego');
SELECT stub.spend('diego', 50000);
SELECT stub.returned('old diego');
SELECT pg_temp.eq('R6 a driver''s wallet goes below zero, as before, and owes nothing here',
  (SELECT balance || ' ' || pg_temp.owed('diego') FROM public.wallet_accounts WHERE user_id = stub.id('diego')), '-50000 0');

-- ── The next recharge ────────────────────────────────────────
SELECT stub.recharge('new ana', 'ana', 40), pg_temp.agree('new ana', 30000), stub.paid('new ana');
SELECT pg_temp.eq('N1 it comes in whole, and then what was owed goes out, in that order', pg_temp.movements('ana'), 'recharge 40000 = 40000, recharge_recovery -30000 = 10000');
SELECT pg_temp.eq('N1 and its hour is later: with the same one the history would order them by chance',
  (SELECT r.created_at > c.created_at FROM public.payment_intents pi JOIN public.ledger_transactions c ON c.id = pi.transaction_id
    LEFT JOIN public.ledger_transactions r ON r.idempotency_key = 'recharge_shortfall_' || pi.id WHERE pi.id = stub.id('new ana')), true);
SELECT pg_temp.eq('N2 the balance is the rest', stub.balance('ana'), 10000);
SELECT pg_temp.eq('N3 nothing is owed any more', pg_temp.owed('ana'), '0');
SELECT pg_temp.eq('N4 the dollars behind the balance are the ones of the rest', (SELECT anchor_usd_cents FROM public.wallet_accounts WHERE user_id = stub.id('ana'))::numeric(12,2), 1000.00);
SELECT pg_temp.eq('N5 the paid notice comes again: it is not taken twice', (SELECT stub.paid('new ana') IS NOT NULL AND stub.balance('ana') = 10000), true);
SELECT pg_temp.eq('N6 the recharge keeps what was taken', pg_temp.col('new ana', 'recovers_cup'), 30000);
SELECT pg_temp.eq('N7 it shows with the recharges', public._wallet_movement_group('recharge_recovery'), 'recharges');

SELECT stub.owes('carla', 'old carla', 50), stub.recharge('new carla', 'carla', 20), stub.paid('new carla');
SELECT pg_temp.eq('N8 paid without having been told (somebody else paid it): it comes in whole and is still owed', stub.balance('carla') || ' ' || pg_temp.owed('carla'), '20000 50000');

SELECT stub.owes('dora', 'old dora', 50), stub.recharge('new dora', 'dora', 20), pg_temp.agree('new dora', 20000), stub.paid('new dora');
SELECT pg_temp.eq('N9 more is owed than what is recharged: all of it goes, and the rest waits', stub.balance('dora') || ' ' || pg_temp.owed('dora'), '0 30000');
SELECT stub.recharge('next dora', 'dora', 50), pg_temp.agree('next dora', 30000), stub.paid('next dora');
SELECT pg_temp.eq('N10 the one after covers it', stub.balance('dora') || ' ' || pg_temp.owed('dora'), '20000 0');

-- ── What is not touched ──────────────────────────────────────
SELECT stub.owes('elsa', 'old elsa', 50);
UPDATE public.wallet_accounts SET balance = 7000, unbacked_cup = 7000 WHERE user_id = stub.id('elsa');  -- a gift
SELECT stub.recharge('new elsa', 'elsa', 20), pg_temp.agree('new elsa', 20000), stub.paid('new elsa');
SELECT pg_temp.eq('G1 a gift stays whole, and so does what is behind it',
  (SELECT balance || ' ' || unbacked_cup || ' ' || anchor_usd_cents::numeric(12,2) FROM public.wallet_accounts WHERE user_id = stub.id('elsa')), '7000 7000 0.00');

SELECT stub.owes('flor', 'old flor', 50), stub.recharge('one flor', 'flor', 60), stub.recharge('two flor', 'flor', 60), pg_temp.agree('one flor', 50000), pg_temp.agree('two flor', 50000);
SELECT stub.paid('one flor'); SELECT stub.paid('two flor');
SELECT pg_temp.eq('G2 two payments opened at once, both told: it is taken from one only', stub.balance('flor') || ' ' || pg_temp.owed('flor'), '70000 0');
SELECT pg_temp.eq('G3 and the other says that nothing was taken', pg_temp.col('two flor', 'recovers_cup'), 0);

SELECT stub.owes('gina', 'old gina', 20), stub.recharge('new gina', 'gina', 90), pg_temp.agree('new gina', 20000);
SELECT stub.owes('gina', 'late gina', 30);
SELECT stub.paid('new gina');
SELECT pg_temp.eq('G4 another one is returned before this one is paid: only what was told is taken', stub.balance('gina') || ' ' || pg_temp.owed('gina'), '70000 30000');
SELECT pg_temp.eq('G5 the oldest is covered first', pg_temp.col('old gina', 'shortfall_recovered_cup'), 20000);

SELECT stub.owes('hugo', 'old hugo', 50);
SELECT stub.rate(1500);
SELECT pg_temp.eq('G6 it does not grow with the exchange rate', pg_temp.owed('hugo'), '50000');
SELECT stub.rate(1000);

SELECT stub.recharge('new hugo', 'hugo', 60), pg_temp.agree('new hugo', 50000), stub.paid('new hugo'), stub.returned('new hugo');
SELECT pg_temp.eq('G7 the recharge that covered it is returned too: the same is owed, not twice', stub.balance('hugo') || ' ' || pg_temp.owed('hugo'), '0 50000');

-- What it covered was fixed in TriciCoin, so it is owed again as it was; only what it left in the wallet is dollars.
CREATE FUNCTION pg_temp.covered_and_returned(p_rate text, p_spent integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.owes('hana', 'old hana', 50), stub.recharge('new hana', 'hana', 60), pg_temp.agree('new hana', 50000), stub.paid('new hana');
  IF p_spent > 0 THEN PERFORM stub.spend('hana', p_spent); END IF;
  PERFORM stub.rate(p_rate::numeric); PERFORM stub.returned('new hana');
  v := stub.balance('hana') || ' ' || pg_temp.owed('hana');
  PERFORM public.revalue_anchored_wallets();
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v || ' then ' || stub.balance('hana');
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq(format('G10 returned at %s with %s spent: what it covered is owed as it was', r, s), pg_temp.covered_and_returned(r, s), w)
  FROM (VALUES ('1050', 0, '0 50000 then 0'), ('950', 0, '0 50000 then 0'), ('1050', 4000, '0 54200 then 0'), ('950', 4000, '0 53800 then 0')) v(r, s, w);

-- The dollars of another recharge stay: what it covered is owed again, as before it came. Changed for those pesos, they were missing at another
-- rate when that other one was returned too, and the same debt grew or shrank with the dollar (G14).
SELECT stub.owes('hebe', 'old hebe', 20), stub.recharge('new hebe', 'hebe', 20), pg_temp.agree('new hebe', 20000), stub.paid('new hebe'), stub.recharge('other hebe', 'hebe', 50), stub.paid('other hebe'), stub.returned('new hebe');
SELECT pg_temp.eq('G12 with 50 dollars of another recharge in the wallet, they stay and what it covered is owed again',
  (SELECT balance || ' ' || anchor_usd_cents::numeric(12,2) || ' ' || pg_temp.owed('hebe') FROM public.wallet_accounts WHERE user_id = stub.id('hebe')), '50000 5000.00 20000');
CREATE FUNCTION pg_temp.both_returned(p_rate text, p_first text, p_second text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.owes('hera', 'old hera', 30), stub.recharge('new hera', 'hera', 50), pg_temp.agree('new hera', 30000), stub.paid('new hera'), stub.recharge('other hera', 'hera', 20), stub.paid('other hera');
  PERFORM stub.returned(p_first || ' hera'); PERFORM stub.rate(p_rate::numeric); PERFORM public.revalue_anchored_wallets(); PERFORM stub.returned(p_second || ' hera');
  v := stub.balance('hera') || ' ' || pg_temp.owed('hera'); RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v;
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq(format('G14 both of them returned untouched, the %s one first and the other at %s: the debt of before', w[1], r), pg_temp.both_returned(r, w[1], w[2]), '0 30000')
  FROM unnest(ARRAY['1000', '900', '1100']) r, (VALUES (ARRAY['new', 'other']), (ARRAY['other', 'new'])) v(w);

SELECT stub.owes('tina', 'old tina', 20);
UPDATE public.wallet_accounts SET balance = 25000, unbacked_cup = 25000 WHERE user_id = stub.id('tina');  -- a promotion
SELECT stub.recharge('new tina', 'tina', 20), pg_temp.agree('new tina', 20000), stub.paid('new tina'), stub.returned('new tina');
SELECT pg_temp.eq('G9 the recharge that covered it is returned and a promotion pays for it: the night does not give it back',
  (SELECT balance || ' ' || (anchor_usd_cents / 100 * 1000 + unbacked_cup)::integer || ' ' || pg_temp.owed('tina') FROM public.wallet_accounts WHERE user_id = stub.id('tina')), '5000 5000 0');

CREATE FUNCTION pg_temp.promotion_covers_it(p_rate text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.owes('tilda', 'old tilda', 20);
  UPDATE public.wallet_accounts SET balance = 25000, unbacked_cup = 25000 WHERE user_id = stub.id('tilda');
  PERFORM stub.recharge('new tilda', 'tilda', 20), pg_temp.agree('new tilda', 20000), stub.paid('new tilda');
  PERFORM stub.rate(p_rate::numeric); PERFORM stub.returned('new tilda');
  SELECT balance || ' ' || unbacked_cup || ' ' || pg_temp.owed('tilda') INTO v FROM public.wallet_accounts WHERE user_id = stub.id('tilda');
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v;
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq('G11 and the promotion gives that much whatever the rate: ' || r, pg_temp.promotion_covers_it(r), '5000 5000 0') FROM unnest(ARRAY['1050', '950']) r;

SELECT stub.recharge('new diego', 'diego', 60, 'tricicoin'), pg_temp.agree('new diego', 10), stub.paid('new diego');
SELECT pg_temp.eq('G8 nothing is taken from a driver''s recharge', (SELECT balance FROM public.wallet_accounts WHERE user_id = stub.id('diego')), 10000);

-- ── The rate changes ─────────────────────────────────────────
-- 40 dollars asked at 1000 and paid when the dollar was already at 1010: 40,000 TriciCoin came in, which are
-- 39.60 dollars. That difference is not something the person spent.
SELECT stub.wallet('zoe'), stub.recharge('old zoe', 'zoe', 40), stub.wallet('zara', 7000, 7000), stub.recharge('old zara', 'zara', 40),
  stub.owes('zulema', 'first zulema', 20), stub.recharge('old zulema', 'zulema', 40), pg_temp.agree('old zulema', 20000);
SELECT stub.rate(1010);
SELECT stub.paid('old zoe'), stub.paid('old zara'), stub.paid('old zulema');
SELECT stub.returned('old zoe'), stub.returned('old zara'), stub.returned('old zulema');
SELECT pg_temp.eq('T1 paid at another rate and returned untouched: nothing is owed', stub.balance('zoe') || ' ' || pg_temp.owed('zoe'), '0 0');
SELECT pg_temp.eq('T2 and the promotion they had stays whole',
  (SELECT balance || ' ' || unbacked_cup || ' ' || anchor_usd_cents::numeric(12,2) || ' ' || pg_temp.owed('zara') FROM public.wallet_accounts WHERE user_id = stub.id('zara')), '7000 7000 0.00 0');
SELECT pg_temp.eq('T3 the same with one that covered another: they owe what they owed', stub.balance('zulema') || ' ' || pg_temp.owed('zulema'), '0 20000');
SELECT stub.rate(1000);

-- The rate moves twice: between the request and the payment, and before the refund. Nothing was spent, so the balance
-- is at once the one from before the recharge, and the night does not change it.
CREATE FUNCTION pg_temp.untouched(p_paid text, p_returned text, p_promo integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.wallet('still', p_promo, p_promo), stub.recharge('old still', 'still', 40);
  PERFORM stub.rate(p_paid::numeric); PERFORM stub.paid('old still');
  PERFORM stub.rate(p_returned::numeric); PERFORM stub.returned('old still');
  v := stub.balance('still') || ' ' || pg_temp.owed('still');
  PERFORM public.revalue_anchored_wallets();
  v := v || ' then ' || stub.balance('still');
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v;
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq(format('T8 asked at 1000, paid at %s, returned at %s with a promotion of %s', p, r, m), pg_temp.untouched(p, r, m), format('%s 0 then %s', m, m))
  FROM unnest(ARRAY['1010', '990', '1000']) p, unnest(ARRAY['1000', '1010', '970']) r, unnest(ARRAY[0, 7000]) m;

-- The rate moves between the credit and what is taken from it, in the same call. It is the one of the credit for both.
CREATE FUNCTION stub.rate_moves() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM stub.rate(current_setting('app.next_rate')::numeric); RETURN NULL; END $$;
CREATE FUNCTION pg_temp.moves_in_between(p_next text, p_usd integer, p_promo integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.owes('olga', 'old olga', 40);
  UPDATE public.wallet_accounts SET balance = p_promo, unbacked_cup = p_promo WHERE user_id = stub.id('olga');
  PERFORM stub.recharge('new olga', 'olga', p_usd), pg_temp.agree('new olga', LEAST(40000, p_usd * 1000)), set_config('app.next_rate', p_next, false);
  CREATE TRIGGER rate_moves AFTER INSERT ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION stub.rate_moves();
  PERFORM stub.paid('new olga');
  SELECT balance || ' ' || anchor_usd_cents::numeric(12,2) || ' ' || unbacked_cup || ' ' || pg_temp.owed('olga') INTO v FROM public.wallet_accounts WHERE user_id = stub.id('olga');
  PERFORM stub.rate(1000), public.revalue_anchored_wallets();
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v || ' then ' || stub.balance('olga');
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq(format('T11 the rate goes to %s while a recharge of %s covers 40000, with a promotion of %s', n, u, m), pg_temp.moves_in_between(n, u, m), w)
  FROM unnest(ARRAY['1010', '990']) n, (VALUES (40, 0, '0 0.00 0 0 then 0'), (40, 7000, '7000 0.00 7000 0 then 7000'), (60, 0, '20000 2000.00 0 0 then 20000'), (30, 0, '0 0.00 0 10000 then 0')) v(u, m, w);

-- Two recharges, one returned on a day the rate moved: the other one stays, at the rate of now, and the difference comes
-- from the reserve of the exchange rate, as at night.
SELECT stub.wallet('tamara'), stub.recharge('old tamara', 'tamara', 40), stub.paid('old tamara'), stub.recharge('other tamara', 'tamara', 40), stub.paid('other tamara');
SELECT stub.rate(1010);
SELECT stub.returned('old tamara');
SELECT pg_temp.eq('T9 one of two is returned', (SELECT balance || ' ' || anchor_usd_cents::numeric(12,2) || ' ' || pg_temp.owed('tamara') FROM public.wallet_accounts WHERE user_id = stub.id('tamara')), '40400 4000.00 0');
SELECT pg_temp.eq('T9 in the history, the exchange rate goes before the refund', (SELECT string_agg(t.type || ' ' || e.amount || ' = ' || e.balance_after, ', ' ORDER BY t.created_at)
  FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id JOIN public.wallet_accounts w ON w.id = e.account_id
 WHERE w.user_id = stub.id('tamara') AND t.type <> 'recharge'), 'fx_revaluation 800 = 80800, refund -40400 = 40400');
SELECT pg_temp.eq('T9 and the reserve gives it, to the peso', (SELECT sum(e.amount) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.type = 'fx_revaluation'), 0::bigint);
SELECT stub.rate(1000);
SELECT public.revalue_anchored_wallets();

-- Two recharges at different rates, and either comes back. The wallet is left as another one that did the same, never had
-- that recharge and is brought up to date at that moment: the balance, the dollars, the promotion, and the night after.
CREATE FUNCTION pg_temp.against_control(p_which integer, p_second text, p_returned text, p_night boolean, p_promo integer, p_spent integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; v_same boolean; w text;
BEGIN
  FOREACH w IN ARRAY ARRAY['real', 'control'] LOOP
    PERFORM stub.wallet(w, p_promo, p_promo);
    FOR i IN 1..2 LOOP
      PERFORM stub.rate((CASE i WHEN 1 THEN '1000' ELSE p_second END)::numeric);
      IF w = 'real' OR i <> p_which THEN PERFORM stub.recharge(w || i, w, 50), stub.paid(w || i); END IF;
    END LOOP;
    IF p_spent > 0 THEN PERFORM stub.spend(w, p_spent); END IF;
  END LOOP;
  IF p_night THEN PERFORM stub.rate(1030), public.revalue_anchored_wallets(); END IF;
  PERFORM stub.rate(p_returned::numeric), stub.returned('real' || p_which);
  -- The refund left what is behind the wallet at the rate of now. The control still shows the rate of its last night, so
  -- the two are compared by what is behind them, and by their balances after each of the next nights.
  SELECT string_agg(concat_ws(' ', round(anchor_usd_cents, 1), unbacked_cup, pg_temp.owed(CASE user_id WHEN stub.id('real') THEN 'real' ELSE 'control' END)), ' | ' ORDER BY user_id = stub.id('real')) INTO v
    FROM public.wallet_accounts WHERE user_id IN (stub.id('real'), stub.id('control'));
  v_same := split_part(v, ' | ', 1) = split_part(v, ' | ', 2)
    AND (SELECT balance = ROUND(anchor_usd_cents / 100 * p_returned::numeric)::int + unbacked_cup FROM public.wallet_accounts WHERE user_id = stub.id('real'));
  v := v || ' ' || stub.balance('real');
  FOREACH w IN ARRAY ARRAY[p_returned, '1000', '950'] LOOP
    -- Another day: the night before already used the key of its own.
    UPDATE public.ledger_transactions SET idempotency_key = gen_random_uuid()::text WHERE idempotency_key LIKE 'fx_reval:%';
    PERFORM stub.rate(w::numeric), public.revalue_anchored_wallets();
    v := v || format(' then %s | %s', stub.balance('control'), stub.balance('real'));
    v_same := v_same AND abs(stub.balance('control') - stub.balance('real')) <= 1;
  END LOOP;
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_same THEN 'the same' ELSE v END;
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq(format('T12 recharges at 1000 and %s, the number %s returned at %s, night in between: %s, promotion %s, spent %s', s, k, r, n, m, c),
    pg_temp.against_control(k, s, r, n, m, c), 'the same')
  FROM generate_series(1, 2) k, unnest(ARRAY['1010', '960']) s, unnest(ARRAY['1000', '1010', '975']) r, unnest(ARRAY[false, true]) n, (VALUES (0, 0), (7000, 0), (7000, 20000)) v(m, c);

-- A driver and a company with a recharge returned after spending 35,000 of it, and then another one, smaller, equal or
-- bigger than that debt, that comes back untouched: they owe the same 35,000, and the exchange rate pays none of it.
CREATE FUNCTION pg_temp.bonus(p_user text, p_cup integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_txn uuid; v_wallet record;
BEGIN
  SELECT id, balance INTO STRICT v_wallet FROM public.wallet_accounts WHERE user_id = stub.id(p_user);
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (gen_random_uuid()::text, 'promo_credit', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_wallet.id, p_cup, v_wallet.balance + p_cup);
  UPDATE public.wallet_accounts SET balance = balance + p_cup WHERE id = v_wallet.id;
END $$;
CREATE FUNCTION pg_temp.second_return(p_usd integer, p_promo integer, p_rate text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE w record; v text;
BEGIN
  INSERT INTO public.corporate_accounts VALUES (stub.id('company 2'), stub.id('camila'));
  FOR w IN SELECT * FROM (VALUES ('delfina', 'tricicoin'), ('camila', 'corporate_cash')) v(who, kind) LOOP
    PERFORM stub.wallet(w.who, 0, 0, w.kind), stub.recharge('first ' || w.who, w.who, 40, CASE w.who WHEN 'delfina' THEN 'tricicoin' ELSE 'customer' END),
            stub.recharge('second ' || w.who, w.who, p_usd, CASE w.who WHEN 'delfina' THEN 'tricicoin' ELSE 'customer' END);
    UPDATE public.payment_intents SET corporate_account_id = stub.id('company 2') WHERE user_id = stub.id('camila');
    PERFORM stub.rate(1000), stub.paid('first ' || w.who), stub.spend(w.who, 35000), stub.returned('first ' || w.who);
    IF p_promo > 0 THEN PERFORM pg_temp.bonus(w.who, p_promo); END IF;
    PERFORM stub.paid('second ' || w.who), stub.rate(p_rate::numeric), stub.returned('second ' || w.who);
  END LOOP;
  SELECT string_agg(b.balance::text, ' ') || ' ' || (SELECT count(*) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id
      WHERE t.type = 'fx_revaluation' AND e.account_id = ANY (array_agg(b.id)) AND p_rate = '1000') INTO v
    FROM public.wallet_accounts b WHERE b.user_id IN (stub.id('delfina'), stub.id('camila'));
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v;
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq(format('T14 a debt of 35,000, then %s dollars that come back at %s, promotion %s', u, r, m), pg_temp.second_return(u, m, r),
  -- The dollars that paid the debt are missing, and are owed at the rate of that day. The rest of the debt is as it was.
  format('%1$s %1$s 0', m - 35000 + (1000 - r::integer) * LEAST(u, GREATEST(35000 - m, 0) / 1000)))
  FROM unnest(ARRAY[20, 35, 60]) u, unnest(ARRAY['1000', '1010', '960']) r, unnest(ARRAY[0, 5000, 50000]) m;

-- One peso that was owed, covered and owed again: it is not a rounding.
SELECT stub.owes('one', 'old one', 40, 39999), stub.recharge('new one', 'one', 40), pg_temp.agree('new one', 1);
SELECT pg_temp.eq('G13 one peso of a returned recharge was spent', stub.balance('one') || ' ' || pg_temp.owed('one'), '0 1');
SELECT stub.paid('new one'); SELECT pg_temp.eq('G13 one peso is covered', stub.balance('one') || ' ' || pg_temp.owed('one'), '39999 0');
SELECT stub.returned('new one'); SELECT pg_temp.eq('G13 and owed again', stub.balance('one') || ' ' || pg_temp.owed('one'), '0 1');

-- A driver and a company, with the rate moving between asking, paying and returning, and with a night in between or not:
-- a recharge that nobody touched leaves the balance and the dollars that were there before it, at once and after the
-- night. With 7,000 of a promotion, those stay. What they already spent of it leaves the balance below zero, as 00639
-- says, and the night does not forgive it (debt/).
CREATE FUNCTION pg_temp.not_a_rider(p_paid text, p_returned text, p_night boolean, p_promo int, p_spent int, OUT at_once text, OUT next_day text) LANGUAGE plpgsql AS $$
DECLARE w record;
BEGIN
  FOR w IN SELECT * FROM (VALUES ('dante', 'tricicoin'), ('cora', 'corporate_cash')) v(who, kind) LOOP
    PERFORM stub.wallet(w.who, p_promo, p_promo, w.kind), stub.recharge('old ' || w.who, w.who, 40, CASE w.who WHEN 'dante' THEN 'tricicoin' ELSE 'customer' END);
  END LOOP;
  INSERT INTO public.corporate_accounts VALUES (stub.id('company'), stub.id('cora'));
  UPDATE public.payment_intents SET corporate_account_id = stub.id('company') WHERE id = stub.id('old cora');
  PERFORM stub.rate(p_paid::numeric); PERFORM stub.paid('old dante'), stub.paid('old cora');
  IF p_spent > 0 THEN PERFORM stub.spend('dante', p_spent), stub.spend('cora', p_spent); END IF;
  PERFORM stub.rate(p_returned::numeric);
  IF p_night THEN PERFORM public.revalue_anchored_wallets(); END IF;
  PERFORM stub.returned('old dante'), stub.returned('old cora');
  SELECT string_agg(balance || ' ' || round(anchor_usd_cents, 2) || ' ' || unbacked_cup, ', ') INTO at_once FROM public.wallet_accounts WHERE user_id IN (stub.id('dante'), stub.id('cora'));
  UPDATE public.ledger_transactions SET idempotency_key = gen_random_uuid()::text WHERE type = 'fx_revaluation';  -- it is another day
  PERFORM public.revalue_anchored_wallets();
  SELECT string_agg(balance || ' ' || round(anchor_usd_cents, 2) || ' ' || unbacked_cup, ', ') INTO next_day FROM public.wallet_accounts WHERE user_id IN (stub.id('dante'), stub.id('cora'));
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = at_once || '|' || next_day;
EXCEPTION WHEN SQLSTATE 'P0099' THEN at_once := split_part(SQLERRM, '|', 1); next_day := split_part(SQLERRM, '|', 2); END $$;
SELECT pg_temp.eq(format('T10 a driver and a company, asked at 1000, paid at %s, returned at %s, night in between %s, promotion %s', p, r, n, promo), x.at_once || '|' || x.next_day,
                  format('%1$s 0.00 %1$s, %1$s 0.00 %1$s|%1$s 0.00 %1$s, %1$s 0.00 %1$s', promo))
  FROM unnest(ARRAY['990', '1000', '1010']) p, unnest(ARRAY['990', '1000', '1010']) r, unnest(ARRAY[false, true]) n, unnest(ARRAY[0, 7000]) promo, pg_temp.not_a_rider(p, r, n, promo, 0) x;
SELECT pg_temp.eq('T13 what a driver or a company spent of it leaves the balance below zero', (pg_temp.not_a_rider('1000', '1000', false, 0, 35000)).at_once, '-35000 0.00 0, -35000 0.00 0');
SELECT pg_temp.eq('T13 a promotion pays first', (pg_temp.not_a_rider('1000', '1000', false, 7000, 47000)).at_once, '-40000 0.00 0, -40000 0.00 0');
SELECT pg_temp.eq('T13 one that was already below zero owes both', (pg_temp.not_a_rider('1000', '1000', false, 0, 45000)).at_once, '-45000 0.00 0, -45000 0.00 0');

-- The balance is revalued once a night. What is owed cannot depend on whether it already was, up or down.
CREATE FUNCTION pg_temp.returned_before_and_after(p_rate text, OUT before text, OUT after text) LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM stub.wallet('night'), stub.recharge('old night', 'night', 40), stub.paid('old night'), stub.spend('night', 10000);
    PERFORM stub.rate(p_rate::numeric);
    BEGIN
      PERFORM stub.returned('old night');
      before := stub.balance('night') || ' ' || pg_temp.owed('night');
      RAISE EXCEPTION USING ERRCODE = 'P0099';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
    PERFORM public.revalue_anchored_wallets(), stub.returned('old night');
    after := stub.balance('night') || ' ' || pg_temp.owed('night');
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
END $$;
SELECT pg_temp.eq('T4 10 dollars spent and the dollar goes down: owed the same before and after the night', before || ' | ' || after, '0 9900 | 0 9900') FROM pg_temp.returned_before_and_after('990');
SELECT pg_temp.eq('T5 and when it goes up', before || ' | ' || after, '0 10100 | 0 10100') FROM pg_temp.returned_before_and_after('1010');
SELECT pg_temp.eq('T7 and when it goes down so much that the balance says more than the refund: nothing stays in it', before || ' | ' || after, '0 7000 | 0 7000') FROM pg_temp.returned_before_and_after('700');

-- 500 dollars in, 500,000 spent when the dollar was at 1050: the balance is 0 and 23.81 dollars are still behind it.
-- The 20 of the first recharge go back to the card, and only the rest stays.
CREATE FUNCTION pg_temp.night_after_an_empty_refund() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.wallet('yola'), stub.recharge('old yola', 'yola', 20), stub.paid('old yola'), stub.recharge('big yola', 'yola', 480), stub.paid('big yola');
  PERFORM stub.rate(1050);
  PERFORM stub.spend('yola', 500000), stub.returned('old yola');
  v := stub.balance('yola') || ' ' || pg_temp.owed('yola');
  PERFORM public.revalue_anchored_wallets();
  v := v || ' then ' || stub.balance('yola');
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v;
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq('T6 a refund with a balance of 0 takes it from what is behind it', pg_temp.night_after_an_empty_refund(), '4000 0 then 4000');

-- The night does not revalue with an old exchange rate, nor without one (00466), and a refund does not either: two recharges of
-- 40,000, and one is returned. What stays of the other one shows the rate of its last night until there is a fresh one. What
-- was spent is counted at the rate that every movement of that day uses, which is the old one.
CREATE FUNCTION pg_temp.with_an_old_rate(p_rate numeric, p_hours integer, p_spent integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; v_moved text := 'SELECT count(*) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id JOIN public.wallet_accounts w ON w.id = e.account_id WHERE t.type = ''fx_revaluation'' AND w.user_id = stub.id(''olga'')';
BEGIN
  PERFORM stub.wallet('olga'), stub.recharge('old olga', 'olga', 40), stub.paid('old olga'), stub.recharge('other olga', 'olga', 40), stub.paid('other olga');
  IF p_rate IS NULL THEN DELETE FROM public.exchange_rates; ELSE PERFORM stub.rate(p_rate, p_hours); END IF;
  IF p_spent > 0 THEN PERFORM stub.spend('olga', p_spent); END IF;
  PERFORM stub.returned('old olga');
  v := concat_ws(' ', stub.balance('olga'), pg_temp.owed('olga'), pg_temp.try(v_moved));
  PERFORM stub.rate(900), public.revalue_anchored_wallets();
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v || ' then ' || stub.balance('olga') || ' ' || pg_temp.owed('olga');
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.eq('T15 a rate of 900 read two days ago: the other recharge stays as it was, and is revalued with a fresh one', pg_temp.with_an_old_rate(900, 48, 0), '40000 0 0 then 36000 0');
SELECT pg_temp.eq('T16 without any rate', pg_temp.with_an_old_rate(NULL, 0, 0), '40000 0 0 then 36000 0');
SELECT pg_temp.eq('T17 with a fresh one it is revalued at once, and it ends the same', pg_temp.with_an_old_rate(900, 0, 0), '36000 0 1 then 36000 0');
SELECT pg_temp.eq(format('T18 with 50,000 spent, the rate read %s hours ago', h), pg_temp.with_an_old_rate(900, h, 50000), format('0 14000 %s then 0 14000', m)) FROM (VALUES (0, 1), (48, 0)) v(h, m);
SELECT pg_temp.eq('T19 with 10,000 spent at the old rate, only what is left of the other one stays', pg_temp.with_an_old_rate(900, 48, 10000), '29355 0 0 then 26000 0');

-- ── If taking it fails ───────────────────────────────────────
CREATE FUNCTION stub.boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the ledger is out'; END $$;
CREATE TRIGGER boom BEFORE INSERT ON public.ledger_transactions FOR EACH ROW WHEN (NEW.reference_type = 'recharge_shortfall') EXECUTE FUNCTION stub.boom();
SELECT stub.owes('iris', 'old iris', 50), stub.recharge('new iris', 'iris', 60), pg_temp.agree('new iris', 50000), stub.paid('new iris');
SELECT pg_temp.eq('F1 the recharge is credited whole, and it is still owed', stub.balance('iris') || ' ' || pg_temp.owed('iris'), '60000 50000');
SELECT pg_temp.eq('F2 it does not say that something was taken', (SELECT status || ' ' || COALESCE(pg_temp.col('new iris', 'recovers_cup')::text, 'NULL') FROM public.payment_intents WHERE id = stub.id('new iris')), 'completed 0');
SELECT pg_temp.eq('F3 and it is written down', (SELECT outcome || ' ' || (metadata ->> 'error') FROM public.rpc_attempt_log WHERE target_id = stub.id('new iris')), 'failed the ledger is out');
DROP TRIGGER boom ON public.ledger_transactions;
-- The time of the whole call ends while it is being taken. WHEN OTHERS does not catch that one.
CREATE FUNCTION stub.slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(5); RETURN NEW; END $$;
CREATE TRIGGER slow BEFORE INSERT ON public.ledger_transactions FOR EACH ROW WHEN (NEW.reference_type = 'recharge_shortfall') EXECUTE FUNCTION stub.slow();
SELECT stub.owes('irma', 'old irma', 20), stub.recharge('new irma', 'irma', 30), pg_temp.agree('new irma', 20000);
SET statement_timeout = '500ms';
SELECT pg_temp.try($$ SELECT stub.paid('new irma') $$);
RESET statement_timeout;
SELECT pg_temp.eq('F4 the time runs out while it is taken: the recharge is credited whole, and it is still owed',
  (SELECT status || ' ' || stub.balance('irma') || ' ' || pg_temp.owed('irma') || ' ' || COALESCE(pg_temp.col('new irma', 'recovers_cup')::text, 'NULL') FROM public.payment_intents WHERE id = stub.id('new irma')), 'completed 30000 20000 0');
SELECT pg_temp.eq('F5 and it is written down', (SELECT outcome || ' ' || (metadata ->> 'sqlstate') FROM public.rpc_attempt_log WHERE target_id = stub.id('new irma')), 'failed 57014');
DROP TRIGGER slow ON public.ledger_transactions;

-- ── Every wallet adds up ─────────────────────────────────────
SELECT pg_temp.eq('L1 the movements of a recharge add up to its balance: the credit, minus what covered another',
  (SELECT count(*) FROM public.payment_intents pi JOIN public.ledger_transactions c ON c.id = pi.transaction_id JOIN public.ledger_entries ce ON ce.transaction_id = c.id
    LEFT JOIN public.ledger_transactions r ON r.idempotency_key = 'recharge_shortfall_' || pi.id LEFT JOIN public.ledger_entries re ON re.transaction_id = r.id
   WHERE ce.amount <> pi.amount_cup OR COALESCE(-re.amount, 0) <> COALESCE((to_jsonb(pi) ->> 'recovers_cup')::integer, 0)
     AND pi.recharge_type = 'customer'), 0::bigint);
SELECT pg_temp.eq('L2 what was covered is what was taken', (SELECT sum((to_jsonb(pi) ->> 'shortfall_recovered_cup')::integer) FROM public.payment_intents pi)::bigint,
  (SELECT -sum(e.amount) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.reference_type = 'recharge_shortfall')::bigint);

SELECT pg_temp.eq('L3 the balance of every rider is what is behind it: the night changes nothing', (SELECT string_agg(w.user_id::text, ' ') FROM public.wallet_accounts w
   WHERE w.account_type = 'customer_cash' AND abs(w.balance - (w.anchor_usd_cents / 100 * 1000 + w.unbacked_cup)) > 1), NULL);

-- ── Who can do what ──────────────────────────────────────────
CREATE TEMP TABLE seen (k text, v text); GRANT ALL ON seen TO PUBLIC;
SELECT set_config('request.jwt.claim.sub', stub.id('carla')::text, false);
SET ROLE authenticated;
INSERT INTO seen VALUES ('own', pg_temp.try('SELECT public.get_my_recharge_shortfall()')), ('other', pg_temp.try(format('SELECT public._recharge_shortfall(%L)', stub.id('hugo')))),
  ('take', pg_temp.try(format('SELECT public._recover_recharge_shortfall(%L)', stub.id('new hugo')))),
  ('write', pg_temp.try(format('UPDATE public.payment_intents SET shortfall_recovered_cup = shortfall_cup WHERE id = %L RETURNING 1', stub.id('old carla'))));
RESET ROLE; SET ROLE anon;
INSERT INTO seen VALUES ('anon', pg_temp.try('SELECT public.get_my_recharge_shortfall()'));
RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', false);
SELECT pg_temp.eq('P1 a person reads what they owe', (SELECT v FROM seen WHERE k = 'own'), '50000');
SELECT pg_temp.eq('P2 and not what somebody else does', (SELECT v FROM seen WHERE k = 'other'), '42501');
SELECT pg_temp.eq('P3 nobody takes it by hand', (SELECT v FROM seen WHERE k = 'take'), '42501');
SELECT pg_temp.eq('P4 nor writes it off', (SELECT v FROM seen WHERE k = 'write'), '42501');
SELECT pg_temp.eq('P5 without a session there is nothing to read', (SELECT v FROM seen WHERE k = 'anon'), '42501');
SELECT pg_temp.eq('P6 more cannot be covered than what is owed', pg_temp.try(format('UPDATE public.payment_intents SET shortfall_recovered_cup = shortfall_cup + 1 WHERE id = %L', stub.id('old carla'))), '23514');
SELECT pg_temp.eq('P7 nor taken from a recharge more than it brings', pg_temp.try(format('UPDATE public.payment_intents SET recovers_cup = amount_cup + 1 WHERE id = %L', stub.id('new carla'))), '23514');
-- Two that come to more than an integer holds. Read with an error, the functions that open a payment would take it as nothing owed.
SELECT stub.owes('max', 'old max', 50, 20000); SELECT stub.recharge('old max 2', 'max', 50), stub.paid('old max 2'), stub.spend('max', 50000), stub.returned('old max 2');
SELECT pg_temp.try('UPDATE public.payment_intents SET shortfall_cup = 2000000000 WHERE user_id = stub.id(''max'') RETURNING 1');
SELECT pg_temp.eq('P8 more than an integer holds is still owed', pg_temp.owed('max'), '2147483647');
SELECT stub.recharge('new max', 'max', 10), pg_temp.agree('new max', 10000), stub.paid('new max');
SELECT pg_temp.eq('P8 and the next recharge covers a part of it', concat_ws(' ', stub.balance('max'), pg_temp.col('new max', 'recovers_cup'), pg_temp.col('old max', 'shortfall_recovered_cup'), pg_temp.owed('max')), '0 10000 10000 2147483647');
