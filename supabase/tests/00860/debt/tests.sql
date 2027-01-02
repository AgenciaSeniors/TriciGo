-- What a wallet owes. Every case has its own wallet; the nights at the end of each block revalue all of them.
-- Amounts in CUP; the rate is 1000 unless a case says otherwise. Failed checks go to rehearsal._t_fail.
SET client_min_messages = warning;
CREATE FUNCTION pg_temp.is(p_name text, p_got anyelement, p_want anyelement) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', COALESCE(p_got::text, 'NULL'), p_want) WHERE p_got IS DISTINCT FROM p_want $$;
-- What the night left, read from the balance, so the same checks run without the migration.
CREATE FUNCTION pg_temp.has(p_name text, p_who text, p_want integer) RETURNS void LANGUAGE sql AS $$ SELECT pg_temp.is(p_name, stub.balance(p_who), p_want) $$;

SELECT stub.rate(1000);

-- D: the recharge of a driver, or of a company, comes back from the bank after it was spent.
SELECT stub.open(w) FROM unnest(ARRAY['D1','D2','D3','D5','D6','D7','D8']) w;
SELECT stub.open('D4', 'corporate_cash');
SELECT stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['D1','D2','D3','D4','D5','D6','D7','D8']) w;
SELECT stub.move(w, -50000) FROM unnest(ARRAY['D1','D2','D3','D4','D5','D8']) w;
SELECT stub.move('D6', -20000);
-- Bonus money that arrives after the spending, and that no dollar backs.
SELECT stub.move(w, 5000, 'promo_credit') FROM unnest(ARRAY['D5','D6','D7']) w;
SELECT stub.move('D8', 60000, 'promo_credit');
SELECT stub.returned(w || ' r') FROM unnest(ARRAY['D1','D2','D3','D4','D5','D6','D7','D8']) w;
SELECT pg_temp.has('D0 the refund itself', 'D1', -50000);
SELECT stub.night();
SELECT pg_temp.has('D1 a driver still owes the next morning', 'D1', -50000);
SELECT pg_temp.has('D4 a company still owes the next morning', 'D4', -50000);
SELECT pg_temp.has('D5 bonus money does not erase the debt', 'D5', -45000);
SELECT pg_temp.has('D6 part spent, plus bonus money', 'D6', -15000);
SELECT pg_temp.has('D7 nothing spent: the bonus money is still there', 'D7', 5000);
SELECT pg_temp.has('D8 bonus money covers all of it: only the rest is left', 'D8', 10000);
SELECT pg_temp.is('D9 the night charged none of them to the platform', (SELECT count(*) FROM public.ledger_entries e
  JOIN public.ledger_transactions t ON t.id = e.transaction_id JOIN public.wallet_accounts w ON w.id = e.account_id
  WHERE t.type = 'fx_revaluation' AND w.user_id IN (SELECT stub.id('D' || g) FROM generate_series(1, 8) g)), 0::bigint);
SELECT stub.rate(1100); SELECT stub.night();
SELECT pg_temp.has('D10 a debt does not change with the dollar', 'D1', -50000);
SELECT stub.rate(1000); SELECT stub.night();

-- P: what comes in afterwards pays the debt first, and only the rest is backed.
SELECT stub.recharge('D2', 'D2 r2', 60); SELECT stub.recharge('D3', 'D3 r2', 20);
SELECT pg_temp.has('P0 the recharge itself', 'D2', 10000);
SELECT stub.night();
SELECT pg_temp.has('P1 a recharge above the debt leaves only the rest', 'D2', 10000);
SELECT pg_temp.has('P2 a recharge below the debt leaves the rest of the debt', 'D3', -30000);
SELECT stub.rate(1100); SELECT stub.night();
SELECT pg_temp.has('P3 the rest is worth the same dollars', 'D2', 11000);
SELECT pg_temp.has('P4 what is left of the debt does not change', 'D3', -30000);
SELECT stub.rate(1000); SELECT stub.night();

SELECT stub.open(w) FROM unnest(ARRAY['P5','P6','P7','P8','P9','P10']) w;
SELECT stub.move(w, -10000) FROM unnest(ARRAY['P5','P6','P7','P8','P9','P10']) w;
SELECT stub.move('P5', 4000, 'promo_credit');
SELECT stub.move('P6', 16000, 'promo_credit');
SELECT stub.move('P7', 20000, 'transfer_out', 1200, 8000);  -- a gift: 12,000 in dollars and 8,000 that nothing backs
SELECT stub.adjust('P8', 10000);
SELECT stub.adjust('P9', 13000);
-- A ride paid from the rider's wallet: what the driver earns and the commission, in one transaction.
DO $ride$
DECLARE v_txn uuid; v_id uuid := (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('P10'));
BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES ('ride P10', 'ride_payment', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, 12000, 2000), (v_txn, v_id, -1800, 200);
  UPDATE public.wallet_accounts SET balance = 200 WHERE id = v_id;
END
$ride$;
SELECT stub.night();
SELECT pg_temp.has('P5 a bonus below the debt', 'P5', -6000);
SELECT pg_temp.has('P6 a bonus above the debt', 'P6', 6000);
SELECT pg_temp.has('P7 a gift above the debt', 'P7', 10000);
SELECT pg_temp.has('P8 an administrator forgives the debt', 'P8', 0);
SELECT pg_temp.has('P9 an administrator gives more than the debt', 'P9', 3000);
SELECT pg_temp.has('P10 the earnings of a ride, and its commission', 'P10', 200);
SELECT stub.rate(1100); SELECT stub.night();
SELECT pg_temp.has('P6 the rest of a bonus stays in pesos', 'P6', 6000);
SELECT pg_temp.has('P7 the pesos of a gift pay first, and what is left are dollars', 'P7', 11000);
SELECT pg_temp.has('P9 the rest of an adjustment stays in pesos', 'P9', 3000);
SELECT stub.rate(1000); SELECT stub.night();

-- O: the other ways below zero.
SELECT stub.open('O1', 'corporate_cash'); SELECT stub.open('O2'); SELECT stub.open('O3');
SELECT stub.recharge('O1', 'O1 r', 5); SELECT stub.move('O1', -7000, 'ride_payment');
SELECT stub.recharge('O2', 'O2 r', 5); SELECT stub.adjust('O2', -8000);
SELECT stub.move('O3', 5000, 'promo_credit'); SELECT stub.recharge('O3', 'O3 r', 3); SELECT stub.move('O3', -9000);
SELECT stub.night();
SELECT pg_temp.has('O1 a company ride above its balance', 'O1', -2000);
SELECT pg_temp.has('O2 an administrator takes more than there is', 'O2', -3000);
SELECT pg_temp.has('O3 a commission above both kinds of money', 'O3', -1000);

-- F: the dollar moves between two nights, so the balance and what backs it differ for some hours.
SELECT stub.open(w) FROM unnest(ARRAY['F1','F2','F3','F4']) w;
SELECT stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['F1','F2','F3','F4']) w;
SELECT stub.rate(1010);
SELECT stub.returned('F1 r');
SELECT pg_temp.has('F0 a whole recharge returned leaves the balance of before it at once', 'F1', 0);
SELECT stub.move('F2', -60000);
SELECT stub.night();
SELECT pg_temp.has('F1 a whole recharge returned the day the dollar rose is not a debt', 'F1', 0);
SELECT pg_temp.has('F2 the debt is what the wallet did not have, at the rate of the day', 'F2', -9500);
SELECT stub.rate(1000); SELECT stub.night(); SELECT stub.rate(990);
SELECT stub.move('F3', -50000); SELECT stub.move('F4', -60000);
SELECT stub.night();
SELECT pg_temp.has('F3 who spends the balance they see owes nothing', 'F3', 0);
SELECT pg_temp.has('F4 a debt is never above what the wallet shows', 'F4', -10000);
SELECT stub.rate(1000); SELECT stub.night();

-- The dollar rose between opening the payment and its confirmation. Nothing was spent, so nothing is owed.
SELECT stub.open(w) FROM unnest(ARRAY['F5','F6']) w; SELECT stub.open('F7', 'corporate_cash'); SELECT stub.open('F8', 'customer_cash');
SELECT stub.rate(1010);
SELECT stub.recharge(w, w || ' r', 500, 1000) FROM unnest(ARRAY['F5','F6','F7','F8']) w;
SELECT stub.move('F6', 5000, 'promo_credit');
SELECT pg_temp.has('F5 what arrives is what the payment said', 'F5', 500000);
SELECT stub.night();
SELECT stub.returned(w || ' r') FROM unnest(ARRAY['F5','F6','F7','F8']) w;
SELECT stub.night();
SELECT pg_temp.has('F5 a driver who spent nothing owes nothing', 'F5', 0);
SELECT pg_temp.has('F6 and keeps the bonus', 'F6', 5000);
SELECT pg_temp.has('F7 nor does a company', 'F7', 0);
SELECT pg_temp.has('F8 nor a rider', 'F8', 0);
SELECT stub.rate(1000); SELECT stub.night();

-- V: a recharge that comes back when the rate has moved, twice: before it was paid and before it was returned. Asked at
-- 1000, 40,000 CUP. The balance goes back at once to what it was, with or without a night in between, and what was spent
-- is owed at the rate of the refund. In a wallet with a promotion the spending takes it first.
CREATE FUNCTION pg_temp.back(p_type text, p_paid numeric, p_returned numeric, p_promo integer, p_spent integer, p_night boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.open('V0', p_type), stub.rate(1000);
  IF p_promo > 0 THEN PERFORM stub.move('V0', p_promo, 'promo_credit'); END IF;
  PERFORM stub.rate(p_paid); PERFORM stub.recharge('V0', 'V0 r', 40, 1000);
  IF p_spent > 0 THEN PERFORM stub.move('V0', -p_spent); END IF;
  PERFORM stub.rate(p_returned);
  IF p_night THEN PERFORM stub.night(); END IF;
  PERFORM stub.returned('V0 r');
  SELECT w.balance || ' ' || (to_jsonb(w) ->> 'debt_cup') INTO v FROM stub.wallet('V0') w;
  PERFORM stub.night();
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = concat(v, ' then ', stub.balance('V0'));
EXCEPTION WHEN SQLSTATE 'P0099' THEN PERFORM stub.rate(1000); RETURN SQLERRM; END $$;
SELECT pg_temp.is(format('V1 %s, paid at %s and returned at %s with a promotion of %s, night in between: %s', k, p, r, m, n), pg_temp.back(k, p, r, m, 0, n), format('%s 0 then %s', m, m))
  FROM unnest(ARRAY['tricicoin', 'corporate_cash']) k, unnest(ARRAY[1010, 990, 1000]) p, unnest(ARRAY[1000, 1010, 970]) r, unnest(ARRAY[0, 7000]) m, unnest(ARRAY[false, true]) n;
SELECT pg_temp.is(format('V2 paid at %s and returned at %s with 10000 spent, night in between: %s', p, r, n), pg_temp.back('tricicoin', p, r, 0, 10000, n), format('-%s %s then -%s', w, w, w))
  FROM (VALUES (1000, 1010, 10100), (1000, 970, 9700), (1010, 1000, 9901), (990, 1000, 10101)) v(p, r, w), unnest(ARRAY[false, true]) n;
SELECT pg_temp.is('V3 a promotion gives what was spent before there is a debt', pg_temp.back('tricicoin', 1000, 1010, 15000, 10000, false), '5000 0 then 5000');

-- Two recharges, one returned on a day the rate moved: the other one stays, at the rate of now.
SELECT stub.open('V4'); SELECT stub.recharge('V4', 'V4 r', 40); SELECT stub.recharge('V4', 'V4 r2', 40);
SELECT stub.rate(1010); SELECT stub.returned('V4 r');
SELECT pg_temp.is('V4 one of two is returned', (SELECT w.balance || ' ' || round(w.anchor_usd_cents, 2) FROM stub.wallet('V4') w), '40400 4000.00');
-- 500,000 spent when the dollar was at 1050: the balance is 0 and 23.81 dollars are still behind it. The 20 of the first
-- recharge go back to the card, and only the rest stays.
SELECT stub.rate(1000); SELECT stub.open('V5'); SELECT stub.recharge('V5', 'V5 r', 20); SELECT stub.recharge('V5', 'V5 r2', 480);
SELECT stub.rate(1050); SELECT stub.move('V5', -500000); SELECT stub.returned('V5 r');
SELECT pg_temp.has('V5 a refund with a balance of 0 takes it from what is behind it', 'V5', 4000);
SELECT stub.night();
SELECT pg_temp.has('V5 and the night moves nothing', 'V5', 4000);
-- A recharge that paid a debt, and is returned at another rate. Paying a debt is spending: the bank takes 60 dollars, 10 or 6 of them are there, and
-- the rest is owed at the rate of the refund, whatever it went to.
SELECT stub.rate(1000); SELECT stub.open(w) FROM unnest(ARRAY['V6','V7']) w; SELECT stub.move(w, -50000) FROM unnest(ARRAY['V6','V7']) w;
SELECT stub.recharge(w, w || ' r', 60) FROM unnest(ARRAY['V6','V7']) w; SELECT stub.move('V7', -4000);
SELECT stub.rate(1050); SELECT stub.returned(w || ' r') FROM unnest(ARRAY['V6','V7']) w;
SELECT pg_temp.has('V6 the 50 dollars that paid the debt', 'V6', -52500);
SELECT pg_temp.has('V7 and the 4 that were spent', 'V7', -56700);
SELECT stub.night();
SELECT pg_temp.has('V6 and the night does not move it', 'V6', -52500);
SELECT pg_temp.has('V7 nor this one', 'V7', -56700);
SELECT stub.rate(1000); SELECT stub.night();
-- The same with a debt of one peso, which is not a rounding: returned at the rate it was paid (V8, V9) or another one.
SELECT stub.open(w, k) FROM (VALUES ('V8', 'tricicoin'), ('V9', 'corporate_cash'), ('V10', 'tricicoin'), ('V11', 'corporate_cash')) v(w, k);
SELECT stub.move(w, -1), stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['V8','V9','V10','V11']) w;
SELECT stub.returned(w || ' r') FROM unnest(ARRAY['V8','V9']) w; SELECT stub.rate(1037); SELECT stub.returned(w || ' r') FROM unnest(ARRAY['V10','V11']) w;
SELECT pg_temp.is(w || ' a debt of one peso', (SELECT x.balance || ' ' || (to_jsonb(x) ->> 'debt_cup') FROM stub.wallet(w) x), '-1 1') FROM unnest(ARRAY['V8','V9','V10','V11']) w;
SELECT stub.night();
SELECT pg_temp.has(w || ' and the night does not forgive it', w, -1) FROM unnest(ARRAY['V8','V9','V10','V11']) w;
SELECT stub.rate(1000); SELECT stub.night();

-- The dollar changes in the middle of a refund: what is owed is what the refund worked out, at its own rate.
CREATE FUNCTION pg_temp.rate_moves() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM stub.rate(1100); RETURN NEW; END $$;
SELECT stub.open('V12'), stub.open('V13', 'corporate_cash'); SELECT stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['V12','V13']) w; SELECT stub.move(w, -10000) FROM unnest(ARRAY['V12','V13']) w;
CREATE TRIGGER rate_moves BEFORE INSERT ON public.ledger_transactions FOR EACH ROW WHEN (NEW.idempotency_key LIKE 'recharge_refund_%') EXECUTE FUNCTION pg_temp.rate_moves();
SELECT stub.returned('V12 r'); SELECT stub.rate(1000); SELECT stub.returned('V13 r');
DROP TRIGGER rate_moves ON public.ledger_transactions;
SELECT pg_temp.is(w || ' the dollar changes during a refund', (SELECT x.balance || ' ' || (to_jsonb(x) ->> 'debt_cup') FROM stub.wallet(w) x), '-10000 10000') FROM unnest(ARRAY['V12','V13']) w;
SELECT stub.night();
SELECT pg_temp.has(w || ' and the night forgives nothing', w, -10000) FROM unnest(ARRAY['V12','V13']) w;
SELECT stub.rate(1000); SELECT stub.night();

-- 41,000 spent out of 40 dollars when the dollar is at 1050: the balance is below zero and 95 cents are still behind it. The
-- recharge is returned: they owe the 41,000 they spent, whether the balance was revalued before spending them or not.
CREATE FUNCTION pg_temp.crosses_zero(p_type text, p_night boolean, p_hours integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.open('V14', p_type), stub.recharge('V14', 'V14 r', 40), stub.rate(1050);
  IF p_night THEN PERFORM stub.night(); END IF;
  PERFORM stub.rate(1050, p_hours), stub.move('V14', -41000), stub.returned('V14 r');
  SELECT concat(w.balance, ' ', to_jsonb(w) ->> 'debt_cup') INTO v FROM stub.wallet('V14') w;
  PERFORM stub.rate(1050), stub.night();
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v || ' then ' || stub.balance('V14');
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.is(format('V14 %s, night before spending: %s, the rate read %s hours ago', k, n, h), pg_temp.crosses_zero(k, n, h), '-41000 41000 then -41000')
  FROM unnest(ARRAY['tricicoin', 'corporate_cash']) k, unnest(ARRAY[false, true]) n, unnest(ARRAY[0, 48]) h;

-- A peso of rounding between the balance and the debt is not left there: below zero without owing, nobody could delete their
-- account, and at zero with a debt of one peso, nobody would see it.
SELECT stub.rate(1000); SELECT stub.open('V15'); SELECT stub.recharge('V15', 'V15 r', 1); SELECT stub.rate(1001); SELECT stub.move('V15', -21001);
SELECT stub.rate(1000); SELECT stub.recharge('V15', 'V15 r2', 20); SELECT stub.night();
SELECT pg_temp.is('V15 a debt that was paid leaves zero', (SELECT w.balance || ' ' || (to_jsonb(w) ->> 'debt_cup') FROM stub.wallet('V15') w), '0 0');
CREATE FUNCTION pg_temp.one_peso(p_owes integer, p_shows integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM stub.open('V16'), stub.move('V16', -p_owes); UPDATE public.wallet_accounts SET balance = p_shows WHERE user_id = stub.id('V16'); PERFORM stub.night();
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = stub.balance('V16');
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM; END $$;
SELECT pg_temp.is(format('V16 owes %s and shows %s', o, s), pg_temp.one_peso(o, s), (-o)::text) FROM (VALUES (1, 0), (20000, -19999), (20000, -20001)) v(o, s);

-- S: an entry whose balance_after is older than the debt. complete_ride_and_pay reads the driver's balance without a
-- lock and then waits for the wallets of the riders; a refund can land in between.
SELECT stub.open('S1'); SELECT stub.move('S1', -50000);
DO $stale$
DECLARE v_txn uuid; v_id uuid := (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('S1'));
BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES ('stale S1', 'ride_payment', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, -1500, -1500);
  UPDATE public.wallet_accounts SET balance = balance - 1500 WHERE id = v_id;
END
$stale$;
-- The same, and the balance that was read was still above zero: 10,000, before a refund of 50,000.
SELECT stub.open('S2'); SELECT stub.recharge('S2', 'S2 r', 50); SELECT stub.move('S2', -40000); SELECT stub.returned('S2 r');
DO $stale$
DECLARE v_txn uuid; v_id uuid := (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('S2'));
BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES ('stale S2', 'ride_payment', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, -1500, 8500);
  UPDATE public.wallet_accounts SET balance = balance - 1500 WHERE id = v_id;
END
$stale$;
-- The same, and the balance that was read, plus the ride, is by chance the one that the wallet shows now: it read 1,500,
-- a gift took them, and the ride writes 8,500 and -10,000.
SELECT stub.open('S3'); SELECT stub.move('S3', 1500, 'recharge'); SELECT stub.move('S3', -1500, 'transfer_out');
DO $stale$
DECLARE v_txn uuid; v_id uuid := (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('S3'));
BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type) VALUES ('stale S3', 'ride_payment', 'posted', 'ride') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, 8500, 10000);
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, -10000, 0);
  UPDATE public.wallet_accounts SET balance = balance - 1500 WHERE id = v_id;
END
$stale$;
SELECT pg_temp.is('S3 a balance that matches by chance does not hide the debt', (SELECT w.balance || ' ' || (to_jsonb(w) ->> 'debt_cup') FROM stub.wallet('S3') w), '-1500 1500');
SELECT pg_temp.is('S2 all of it is owed at once', to_jsonb(stub.wallet('S2')) ->> 'debt_cup', '41500');
SELECT stub.night();
SELECT pg_temp.has('S1 an old balance does not erase the debt', 'S1', -51500);
SELECT pg_temp.has('S2 nor one that was above zero', 'S2', -41500);
SELECT pg_temp.has('S3 nor one that matches', 'S3', -1500);

-- R: riders never owe here: their wallet stops at zero (00639).
SELECT stub.open(w, 'customer_cash') FROM unnest(ARRAY['R1','R2','R3']) w;
SELECT stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['R1','R2','R3']) w;
SELECT stub.move('R1', -45000, 'ride_payment'); SELECT stub.returned('R1 r');
SELECT stub.move('R2', -50000, 'ride_payment'); SELECT stub.move('R2', 60000, 'promo_credit'); SELECT stub.returned('R2 r');
SELECT stub.move('R3', -20000, 'ride_payment');
SELECT stub.night();
SELECT pg_temp.has('R1 a rider who had spent the recharge', 'R1', 0);
SELECT pg_temp.has('R2 bonus money pays a rider''s refund, and does not come back at night', 'R2', 10000);
SELECT pg_temp.has('R3 a rider who paid a ride', 'R3', 30000);
SELECT stub.recharge('R1', 'R1 r2', 10); SELECT stub.night();
SELECT pg_temp.has('R1 the next recharge arrives whole', 'R1', 10000);
-- Dollars and bonus money that together are exactly the refund, on a day the dollar rose.
SELECT stub.open('R5', 'customer_cash'); SELECT stub.recharge('R5', 'R5 r', 50); SELECT stub.move('R5', -10000, 'ride_payment'); SELECT stub.move('R5', 10100, 'promo_credit');
SELECT stub.rate(1010); SELECT stub.returned('R5 r');
SELECT pg_temp.is('R5 the refund takes both, and nothing is owed', (SELECT concat_ws(' ', w.balance, round(w.anchor_usd_cents, 2), w.unbacked_cup, (SELECT COALESCE(sum((to_jsonb(p) ->> 'shortfall_cup')::integer), 0) FROM public.payment_intents p WHERE p.user_id = w.user_id)) FROM stub.wallet('R5') w), '0 0.00 0 0');
SELECT stub.night();
SELECT pg_temp.has('R5 and the night does not bring the bonus back', 'R5', 0);
SELECT stub.rate(1000); SELECT stub.night();
-- One wrong balance_after in a rider's entry must not leave a debt there: their CHECK would stop the night for everybody.
SELECT stub.open('R4', 'customer_cash'); SELECT stub.recharge('R4', 'R4 r', 50); SELECT stub.rate(990);
DO $wrong$
DECLARE v_txn uuid; v_id uuid := (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('R4'));
BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES ('wrong R4', 'ride_payment', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, -50000, -100);
  UPDATE public.wallet_accounts SET balance = 0 WHERE id = v_id;
END
$wrong$;
SELECT stub.night();
SELECT pg_temp.has('R4 a wrong entry does not stop the night', 'R4', 0);
SELECT stub.rate(1000); SELECT stub.night();

-- N: a wallet that never had dollars has no anchor (407 drivers with only their bonus). It keeps none.
SELECT stub.open('N1'); UPDATE public.wallet_accounts SET anchor_usd_cents = NULL WHERE user_id = stub.id('N1');
SELECT stub.move('N1', 5000, 'promo_credit');
SELECT pg_temp.is('N1 a bonus gives no anchor', (stub.wallet('N1')).anchor_usd_cents IS NULL, true);
SELECT stub.move('N1', -6000); SELECT stub.night();
SELECT pg_temp.has('N2 and it can owe too', 'N1', -1000);

-- G: gifts of before were written in whole cents of a dollar, so one could take a cent more than there was. What the balance shows stays.
SELECT stub.open('G1', 'customer_cash'); SELECT stub.move('G1', 109, 'recharge'); SELECT stub.move('G1', -105, 'transfer_out', -11, 0);
SELECT stub.night();
SELECT pg_temp.has('G1 a gift of almost everything', 'G1', 4);

-- A gift is never more than what the wallet is worth now. Between two nights the balance shows the rate of the last one:
-- when the dollar fell since then, giving it all made money (what the other person got stayed, and the wallet it came
-- from was already empty). G6 needs no refund. G7 and G8 are two recharges, the second one returned.
CREATE FUNCTION pg_temp.tries(p_from text, p_to text, p_amount integer) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM stub.gift(p_from, p_to, p_amount); RETURN 'sent'; EXCEPTION WHEN raise_exception OR numeric_value_out_of_range THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.undoes(p_gift uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM stub.ungift(p_gift); RETURN 'undone'; EXCEPTION WHEN raise_exception OR check_violation THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.shows(p_who text) RETURNS text LANGUAGE sql AS $$ SELECT concat_ws(' ', w.balance, to_jsonb(w) ->> 'debt_cup') FROM stub.wallet(p_who) w $$;
CREATE FUNCTION pg_temp.behind(p_who text) RETURNS text LANGUAGE sql AS $$ SELECT concat_ws(' ', round(w.anchor_usd_cents, 6), w.unbacked_cup, to_jsonb(w) ->> 'debt_cup') FROM stub.wallet(p_who) w $$;
SELECT stub.open(w, 'customer_cash') FROM unnest(ARRAY['G6','G7','G6 friend','G7 friend','G8 friend','G9','G9 friend']) w; SELECT stub.open('G8');
SELECT stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['G6','G7','G8','G9']) w;
SELECT stub.rate(1010); SELECT stub.recharge(w, w || ' r2', 50) FROM unnest(ARRAY['G7','G8']) w; SELECT stub.returned(w || ' r2') FROM unnest(ARRAY['G7','G8']) w;
SELECT stub.night(); SELECT stub.rate(1000);
SELECT pg_temp.is(w || ' a gift of all that the balance shows, after the dollar fell', pg_temp.tries(w, w || ' friend', stub.balance(w)), 'Tu saldo vale hoy 50,000 TriciCoin. Escribe un monto menor.') FROM unnest(ARRAY['G6','G7','G8']) w;
SELECT pg_temp.is(w || ' and of all that it is worth', pg_temp.tries(w, w || ' friend', 50000), 'sent') FROM unnest(ARRAY['G6','G7','G8']) w; SELECT stub.gift('G9', 'G9 friend', 30000);
SELECT pg_temp.is(w || ' what the balance still shows is not worth anything', pg_temp.tries(w, w || ' friend', stub.balance(w)), 'Tu saldo vale hoy 0 TriciCoin. Escribe un monto menor.') FROM unnest(ARRAY['G6','G7','G8']) w;
SELECT stub.night();
SELECT pg_temp.is(w || ' a gift after the dollar fell makes no money', stub.balance(w) || ' ' || stub.balance(w || ' friend'), '0 50000') FROM unnest(ARRAY['G6','G7','G8']) w;
SELECT pg_temp.is('G9 nor one of a part', stub.balance('G9') || ' ' || stub.balance('G9 friend'), '20000 30000');
-- With an old rate, the one that every movement uses. The night left it one peso above: that one is not refused.
SELECT stub.open('G10', 'customer_cash'), stub.open('G10 friend'), stub.recharge('G10', 'G10 r', 50); SELECT stub.rate(900, 48);
SELECT pg_temp.is('G10 with an old rate', pg_temp.tries('G10', 'G10 friend', 50000), 'Tu saldo vale hoy 45,000 TriciCoin. Escribe un monto menor.');
SELECT stub.rate(1000); SELECT stub.open('G19', 'customer_cash'), stub.open('G19 friend'), stub.recharge('G19', 'G19 r', 33); SELECT stub.move('G19 friend', -33000); SELECT stub.rate(999.97);
SELECT pg_temp.is('G19 a peso of rounding', pg_temp.tries('G19', 'G19 friend', 33000) || ' ' || pg_temp.shows('G19 friend') || ' ' || pg_temp.behind('G19 friend'), 'sent 0 0 0.000000 0 0');

-- To somebody who owes: what a gift says is what it pays, at once. All of the debt and nothing over (G17), a part (G11), or all and the rest stays (G12).
SELECT stub.rate(1000); SELECT stub.open(w, 'customer_cash'), stub.open(w || ' friend'), stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['G11','G12','G17']) w;
SELECT stub.move('G11 friend', -50500); SELECT stub.move('G12 friend', -20000); SELECT stub.move('G17 friend', -50000);
SELECT stub.rate(1010); SELECT stub.night(); SELECT stub.rate(1000);
SELECT pg_temp.is(w || ' not what it is not worth', pg_temp.tries(w, w || ' friend', 50500), 'Tu saldo vale hoy 50,000 TriciCoin. Escribe un monto menor.') FROM unnest(ARRAY['G11','G12','G17']) w;
SELECT pg_temp.tries(w, w || ' friend', 50000) FROM unnest(ARRAY['G11','G12','G17']) w;
SELECT pg_temp.is('G11 a gift that pays a part of a debt', pg_temp.shows('G11 friend'), '-500 500');
-- Who sends a gift reads its transaction whole (lt_select, get_my_wallet_transactions): what the other one owed is not there.
CREATE FUNCTION pg_temp.debt_that_the_gift_paid(p_from text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN RETURN (SELECT string_agg(g.debt_paid_cup::text, ',') FROM public.gift_debt_payments g JOIN public.wallet_transfers t ON t.transaction_id = g.transaction_id WHERE t.from_user_id = stub.id(p_from));
EXCEPTION WHEN undefined_table THEN RETURN 'no table'; END $$;
SELECT pg_temp.is(w || ' who sent it cannot read that it paid a debt', (SELECT count(*) FROM public.ledger_transactions l JOIN public.wallet_transfers t ON t.transaction_id = l.id
  WHERE t.from_user_id = stub.id(w) AND (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(l.metadata) k) = 'anchor_directives,kind,usd_cup_rate'), 1::bigint) FROM unnest(ARRAY['G11','G12','G17']) w;
SELECT pg_temp.is(w || ' and the server knows how much', pg_temp.debt_that_the_gift_paid(w), paid) FROM (VALUES ('G11', '50000'), ('G12', '20000'), ('G17', '50000')) x(w, paid);
SELECT pg_temp.is('G11 ' || r || ' cannot read it', has_table_privilege(r, c.oid, 'SELECT'), false) FROM unnest(ARRAY['anon', 'authenticated']) r, pg_class c WHERE c.relname = 'gift_debt_payments';
SELECT pg_temp.is('G12 one that pays all of it', pg_temp.shows('G12 friend') || ' ' || pg_temp.behind('G12 friend'), '30000 0 3000.000000 0 0');
SELECT pg_temp.is('G17 and one that pays it exactly', pg_temp.shows('G17 friend') || ' ' || pg_temp.behind('G17 friend'), '0 0 0.000000 0 0');
SELECT pg_temp.is('G17 there is nothing over to give away', pg_temp.tries('G17 friend', 'G11', 500), 'Insufficient balance. Available: 0, Required: 500');
SELECT stub.night();
SELECT pg_temp.is('G11 the same after the night', stub.balance('G11') || ' ' || stub.balance('G11 friend'), '0 -500');
SELECT pg_temp.is('G12 the same after the night', stub.balance('G12') || ' ' || stub.balance('G12 friend'), '0 30000');

-- Taking a gift back takes the dollars and the pesos that it brought, at the rate of now. What the other person had of their
-- own is not touched: beside two wallets that had no gift, nothing changes, neither at once nor after the night, and their
-- recharge can be returned untouched without owing anything. The rate still, lower and higher; with a night before or not;
-- with pesos of a promotion in the gift or not; to a rider and to a driver.
CREATE TEMP TABLE undone (w text, k text, r numeric, slept boolean, pesos integer, gift uuid);
INSERT INTO undone SELECT format('U %s %s %s %s', k, r, slept, pesos), k, r, slept, pesos FROM unnest(ARRAY['customer_cash','tricicoin']) k, unnest(ARRAY[1000, 960.5, 1050]) r, unnest(ARRAY[false, true]) slept, unnest(ARRAY[0, 5000]) pesos;
CREATE TEMP TABLE undone_seen (w text, what text, got text, want text);
DO $undone$
DECLARE g record; u record; p text;
BEGIN
  PERFORM stub.rate(1000);
  FOR u IN SELECT * FROM undone LOOP
    FOREACH p IN ARRAY ARRAY['', ' alone'] LOOP
      PERFORM stub.open(u.w || p, 'customer_cash'), stub.open(u.w || ' friend' || p, u.k), stub.recharge(u.w || p, u.w || p || ' r', 50), stub.recharge(u.w || ' friend' || p, u.w || p || ' friend r', 20);
      IF u.pesos > 0 THEN PERFORM stub.move(u.w || p, u.pesos, 'promo_credit'), stub.move(u.w || ' friend' || p, 700, 'promo_credit'); END IF;
    END LOOP;
  END LOOP;
  FOR g IN SELECT DISTINCT r, slept FROM undone ORDER BY 1, 2 LOOP
    PERFORM stub.rate(1010); PERFORM stub.night(); PERFORM stub.rate(1000);
    UPDATE undone SET gift = stub.gift(w, w || ' friend', 40000) WHERE r = g.r AND slept = g.slept;
    PERFORM stub.rate(g.r); IF g.slept THEN PERFORM stub.night(); END IF;
    PERFORM pg_temp.undoes(gift) FROM undone WHERE r = g.r AND slept = g.slept;
    INSERT INTO pg_temp.undone_seen SELECT w, 'at once', pg_temp.behind(w || x) || ' ' || (abs(stub.balance(w || x) - (stub.wallet(w || x)).anchor_usd_cents / 100 * g.r - (stub.wallet(w || x)).unbacked_cup) <= 1)::text, pg_temp.behind(w || x || ' alone') || ' true'
      FROM undone, unnest(ARRAY['', ' friend']) x WHERE r = g.r AND slept = g.slept;
    PERFORM stub.night();
    INSERT INTO pg_temp.undone_seen SELECT w, 'after the night, but for the peso of rounding that it leaves', (stub.balance(w || x) - stub.balance(w || x || ' alone') BETWEEN -1 AND 1)::text, 'true' FROM undone, unnest(ARRAY['', ' friend']) x WHERE r = g.r AND slept = g.slept;
    PERFORM stub.returned(w || ' friend r'), stub.returned(w || ' alone friend r') FROM undone WHERE r = g.r AND slept = g.slept;
    INSERT INTO pg_temp.undone_seen SELECT w, 'their recharge returned untouched', concat_ws(' ', pg_temp.shows(w || ' friend'), i.status, to_jsonb(i) ->> 'shortfall_cup'), CASE WHEN pesos > 0 THEN 700 ELSE 0 END || ' 0 refunded'
      FROM undone JOIN public.payment_intents i ON i.id = stub.id(w || ' friend r') WHERE r = g.r AND slept = g.slept;
  END LOOP;
END
$undone$;
SELECT pg_temp.is('G20 a gift taken back, ' || w || ' ' || what, got, want) FROM undone_seen;
SELECT pg_temp.is('G20 all of them were looked at', (SELECT count(*) FROM undone_seen), 120::bigint);
-- They spent some of it and still have enough: the whole gift goes back, the same dollars and the same pesos. The pesos of the promotion were
-- spent first, so the other person gives dollars in their place.
SELECT stub.rate(1000); SELECT stub.open('G21', 'customer_cash'), stub.open('G21 friend'), stub.recharge('G21', 'G21 r', 50), stub.recharge('G21 friend', 'G21 friend r', 20); SELECT stub.move('G21', 5000, 'promo_credit');
CREATE TEMP TABLE gift_21 AS SELECT stub.gift('G21', 'G21 friend', 40000) AS id; SELECT stub.move('G21 friend', -5000); SELECT pg_temp.undoes(id) FROM gift_21;
SELECT pg_temp.is('G21 a gift taken back after a part of it was spent', pg_temp.behind('G21') || ' ' || pg_temp.behind('G21 friend'), '5000.000000 5000 0 1500.000000 0 0');
SELECT pg_temp.tries('G21', 'G21 friend', 41000); SELECT stub.move('G21 friend', -30000);
SELECT pg_temp.is('G21 and after more than what they had', (SELECT pg_temp.undoes(t.id) FROM public.wallet_transfers t WHERE t.from_user_id = stub.id('G21') AND t.amount = 41000), 'La otra persona ya gastó el regalo: tiene 26,000 TriciCoin y hacen falta 41,000.');
-- Without a rate of today there is no number to give back: it waits. And a gift of before the dollars were written is worth its number.
SELECT stub.move('G21 friend', 30000, 'recharge'); SELECT stub.rate(1000, 48);
SELECT pg_temp.is('G22 without a rate of today it is not taken back', (SELECT pg_temp.undoes(t.id) FROM public.wallet_transfers t WHERE t.from_user_id = stub.id('G21') AND t.amount = 41000), 'No hay una tasa de cambio de hoy. Intenta de nuevo cuando se actualice.');
SELECT stub.rate(1000); UPDATE public.ledger_transactions SET metadata = metadata - 'anchor_directives' WHERE id = (SELECT transaction_id FROM public.wallet_transfers WHERE from_user_id = stub.id('G21') AND amount = 41000);
SELECT pg_temp.is('G23 a gift of before', (SELECT pg_temp.undoes(t.id) FROM public.wallet_transfers t WHERE t.from_user_id = stub.id('G21') AND t.amount = 41000) || ' ' || stub.balance('G21') || ' ' || stub.balance('G21 friend'), 'undone 55000 15000');
-- G24: they spent it, and a promotion came in later. Who sent it gets their dollars, not those pesos, and their recharge comes back whole. The rate
-- still, lower and higher, with a night before and after it or not.
CREATE TEMP TABLE without_gift (name text, got text, want text);
CREATE FUNCTION pg_temp.returned_whole(p_who text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', pg_temp.shows(p_who), i.status, to_jsonb(i) ->> 'shortfall_cup') FROM public.payment_intents i WHERE i.id = stub.id(p_who || ' r') $$;
DO $without$
DECLARE c record; g uuid; w text; f text;
BEGIN
  FOR c IN SELECT * FROM unnest(ARRAY[1000, 900, 1100]) r, unnest(ARRAY[false, true]) n1, unnest(ARRAY[false, true]) n2 LOOP
    w := format('G24 %s %s %s', c.r, c.n1, c.n2); f := w || ' friend'; PERFORM stub.rate(1000);
    PERFORM stub.open(f, 'customer_cash'), stub.recharge(f, f || ' r', 50), stub.open(w); g := stub.gift(f, w, 30000);
    PERFORM stub.move(w, -30000); PERFORM stub.move(w, 30000, 'promo_credit'); PERFORM stub.rate(c.r); IF c.n1 THEN PERFORM stub.night(); END IF;
    -- 30,000 of a promotion are less than 30 dollars when the dollar went up: then it is not taken back.
    INSERT INTO without_gift VALUES (w || ' taken back', pg_temp.undoes(g), CASE WHEN c.r > 1000 THEN 'La otra persona ya gastó el regalo: tiene 30,000 TriciCoin y hacen falta 33,000.' ELSE 'undone' END);
    IF c.r > 1000 THEN CONTINUE; END IF;
    INSERT INTO without_gift VALUES (w || ' who sent it has their dollars', pg_temp.behind(f) || ' ' || stub.balance(f), '5000.000000 0 0 ' || 50 * c.r);
    IF c.n2 THEN PERFORM stub.night(); END IF;
    PERFORM stub.returned(f || ' r'); INSERT INTO without_gift VALUES (w || ' and their recharge comes back whole', pg_temp.returned_whole(f), '0 0 refunded');
    INSERT INTO without_gift VALUES (w || ' and they have what is left', stub.balance(w)::text, (30000 - 30 * c.r)::text);
  END LOOP;
END
$without$;
SELECT pg_temp.is(name, got, want) FROM without_gift; SELECT pg_temp.is('G24 all of them were looked at', (SELECT count(*) FROM without_gift), 36::bigint);

-- G25, G26: with a debt in between there is no right answer, so it is not taken back, it says why and nothing moves. A debt is in pesos since its day:
-- what paid it, or what comes back to pay one, is worth something else at another rate.
-- G25: the gift paid a debt, all of it, a part, or with something left; also with money of their own by then.
SELECT stub.rate(1000); CREATE TEMP TABLE refused (w text, id uuid, before text);
CREATE FUNCTION pg_temp.both(p_who text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN RETURN pg_temp.shows(p_who) || ' ' || pg_temp.behind(p_who) || ' ' || public._recharge_shortfall(stub.id(p_who)) || ' / '
  || pg_temp.shows(p_who || ' friend') || ' ' || pg_temp.behind(p_who || ' friend') || ' ' || public._recharge_shortfall(stub.id(p_who || ' friend')); EXCEPTION WHEN undefined_function THEN RETURN SQLERRM; END $$;
SELECT stub.open(w, 'customer_cash'), stub.open(w || ' friend'), stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['G25','G25b','G25c','G25d']) w;
SELECT stub.move(w || ' friend', -30000) FROM unnest(ARRAY['G25','G25b','G25c','G25d']) w;
INSERT INTO refused SELECT w, stub.gift(w, w || ' friend', a) FROM (VALUES ('G25', 30000), ('G25b', 20000), ('G25c', 40000), ('G25d', 30000)) v(w, a); SELECT stub.recharge('G25d friend', 'G25d friend r', 50);
UPDATE refused SET before = pg_temp.both(w); SELECT stub.rate(1010);
SELECT pg_temp.is(w || ' it paid a debt', pg_temp.undoes(id) || ' ' || pg_temp.both(w), 'Ese regalo pagó una deuda y no se puede revertir. Ajusta las dos billeteras a mano. ' || before) FROM refused; TRUNCATE refused;
-- G26: one of the two owes by then. A rider whose own recharge was returned, before they sent it (b) or after; a driver, after it (c); the other person (e, f);
-- and a rider with money who still owes from before (g). Not (d): a driver whose recharge was returned before it, and another one paid the debt that came back.
SELECT stub.rate(1000); SELECT stub.open(w, CASE WHEN w IN ('G26c','G26d') THEN 'tricicoin' ELSE 'customer_cash' END), stub.open(w || ' friend', CASE w WHEN 'G26f' THEN 'customer_cash' ELSE 'tricicoin' END) FROM unnest(ARRAY['G26','G26b','G26c','G26d','G26e','G26f','G26g']) w;
SELECT stub.recharge(w, w || ' r0', 30) FROM unnest(ARRAY['G26b','G26g']) w; SELECT stub.move(w, -30000, 'ride_payment') FROM unnest(ARRAY['G26b','G26d','G26g']) w; SELECT stub.recharge('G26d', 'G26d r0', 30); SELECT stub.returned(w || ' r0') FROM unnest(ARRAY['G26b','G26g']) w;
SELECT stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['G26','G26b','G26c','G26d','G26e','G26f','G26g']) w; SELECT stub.returned('G26d r0');
INSERT INTO refused SELECT w, stub.gift(w, w || ' friend', 20000) FROM unnest(ARRAY['G26','G26b','G26c','G26d','G26e','G26f','G26g']) w;
SELECT stub.returned(w || ' r') FROM unnest(ARRAY['G26','G26b','G26c']) w;
SELECT stub.move('G26e friend', -50000); SELECT stub.recharge('G26f friend', 'G26f friend r', 10); SELECT stub.move('G26f friend', -25000, 'ride_payment'); SELECT stub.returned('G26f friend r'); SELECT stub.move('G26f friend', 25000, 'recharge');
UPDATE refused SET before = pg_temp.both(w); SELECT stub.rate(990);
SELECT pg_temp.is(w || ' one of the two owes', pg_temp.undoes(id) || ' ' || pg_temp.both(w), 'Una de las dos personas debe dinero y el regalo no se puede revertir. Ajusta las dos billeteras a mano. ' || before) FROM refused WHERE w <> 'G26d';
SELECT pg_temp.is('G26d nobody owes', pg_temp.undoes(id) || ' ' || pg_temp.both(w), 'undone 19800 0 2000.000000 0 0 0 / 0 0 0.000000 0 0 0') FROM refused WHERE w = 'G26d';
SELECT stub.returned('G26d r'); SELECT pg_temp.is('G26d and with the other one returned they owe the 30 dollars that are missing', pg_temp.shows('G26d'), '-29700 29700');
SELECT pg_temp.is('G26 all of them were looked at', (SELECT count(*) FROM refused), 7::bigint);
-- Once nobody owes, it can. The dollars are the ones that it took.
SELECT stub.rate(1000); SELECT stub.recharge('G26c', 'G26c r2', 70); SELECT pg_temp.is('G26c the debt is paid', pg_temp.behind('G26c'), '5000.000000 0 0');
SELECT pg_temp.is('G26c and now it is taken back', (SELECT pg_temp.undoes(id) FROM refused WHERE w = 'G26c') || ' ' || pg_temp.behind('G26c') || ' ' || pg_temp.behind('G26c friend'), 'undone 7000.000000 0 0 0.000000 0 0');
SELECT stub.night();
SELECT stub.rate(1000);
-- A driver paid a debt with a recharge, recharged again, and the first one was returned: the debt is back, and the dollars of the second one pay it at
-- once. Nobody owes and has dollars. What is left is theirs, to give away too. G31 loses more dollars than there are: pesos are left in their place.
CREATE FUNCTION pg_temp.owes_beside(p_who text, p_usd integer) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM stub.open(p_who), stub.open(p_who || ' friend', 'customer_cash'); PERFORM stub.move(p_who, -30000); PERFORM stub.recharge(p_who, p_who || ' r', 30); PERFORM stub.recharge(p_who, p_who || ' r2', p_usd); PERFORM stub.returned(p_who || ' r'); END $$;
SELECT pg_temp.owes_beside(w, 50) FROM unnest(ARRAY['G27', 'G31']) w;
SELECT stub.move('G31', -10000, 'transfer_out', -6000, 0); SELECT pg_temp.is('G31 more dollars than there are', pg_temp.shows('G31') || ' ' || pg_temp.behind('G31'), '10000 0 0.000000 10000 0');
SELECT stub.rate(1010); SELECT stub.night(); SELECT stub.rate(1000);
SELECT pg_temp.is('G27 what is left after the debt', pg_temp.shows('G27') || ' ' || pg_temp.behind('G27') || ' ' || pg_temp.tries('G27', 'G27 friend', 20200), '20200 0 2000.000000 0 0 Tu saldo vale hoy 20,000 TriciCoin. Escribe un monto menor.');
SELECT pg_temp.is('G27 is theirs', pg_temp.tries('G27', 'G27 friend', 20000) || ' ' || pg_temp.behind('G27'), 'sent 0.000000 0 0'); SELECT stub.night();
SELECT pg_temp.is('G27 and nothing is left', pg_temp.shows('G27'), '0 0');
SELECT stub.move('G27', -40000); SELECT stub.night(); SELECT pg_temp.is('G27 spending more than the dollars that were left', pg_temp.shows('G27') || ' ' || pg_temp.behind('G27'), '-40000 40000 0.000000 0 40000');

-- G28: the same two wallets that it moved. A driver sent it from the one of rider, and the other person drives by the time it is taken back.
SELECT stub.open('G28', 'customer_cash'), stub.open('G28 friend', 'customer_cash'), stub.recharge('G28', 'G28 r', 50);
UPDATE public.users SET role = 'driver' WHERE id = stub.id('G28'); SELECT public.ensure_wallet_account(stub.id('G28'), 'tricicoin');
SELECT set_config('request.jwt.claim.sub', stub.id('G28')::text, false); CREATE TEMP TABLE gift_28 AS SELECT public.send_gift(stub.id('G28'), stub.id('G28 friend'), 30000, NULL, 'customer_cash') AS id; SELECT set_config('request.jwt.claim.sub', '', false);
UPDATE public.users SET role = 'driver' WHERE id = stub.id('G28 friend'); SELECT public.ensure_wallet_account(stub.id('G28 friend'), 'tricicoin');
CREATE FUNCTION pg_temp.all_of(p_who text) RETURNS text LANGUAGE sql AS $$ SELECT string_agg(account_type || ' ' || balance, ', ' ORDER BY account_type::text) FROM public.wallet_accounts WHERE user_id = stub.id(p_who) $$;
SELECT pg_temp.is('G28 sent from the wallet of rider', pg_temp.all_of('G28') || ' / ' || pg_temp.all_of('G28 friend'), 'customer_cash 20000, tricicoin 0 / customer_cash 30000, tricicoin 0');
SELECT pg_temp.is('G28 taken back', (SELECT pg_temp.undoes(id) FROM gift_28) || ', ' || pg_temp.all_of('G28') || ' / ' || pg_temp.all_of('G28 friend'), 'undone, customer_cash 50000, tricicoin 0 / customer_cash 0, tricicoin 0');
SELECT stub.returned('G28 r'); SELECT pg_temp.is('G28 and their recharge comes back whole', pg_temp.all_of('G28') || ' ' || (SELECT concat_ws(' ', status, to_jsonb(i) ->> 'shortfall_cup') FROM public.payment_intents i WHERE id = stub.id('G28 r')), 'customer_cash 0, tricicoin 0 refunded');

-- G29: a peso with nothing behind it does not pay a debt. A gift that one can pay says what it is worth, whatever happens to the rate.
SELECT stub.open('G29', 'customer_cash'), stub.open('G29 friend', 'customer_cash'), stub.open('G29 driver'), stub.recharge('G29', 'G29 r', 50); SELECT stub.move('G29 driver', -1);
SELECT stub.rate(1010); SELECT stub.night(); SELECT stub.rate(1000); SELECT stub.gift('G29', 'G29 friend', 50000);
SELECT pg_temp.is('G29 the smallest gift, with nothing behind it', stub.balance('G29') || ' ' || pg_temp.tries('G29', 'G29 driver', 1) || ' ' || pg_temp.shows('G29 driver'), '500 Tu saldo vale hoy 0 TriciCoin. Escribe un monto menor. -1 1');
CREATE TEMP TABLE gift_29 AS SELECT stub.gift('G29 friend', 'G29', 1) AS id; SELECT stub.rate(400);
SELECT pg_temp.is('G29 one that is worth less than a peso by now', (SELECT pg_temp.undoes(id) FROM gift_29) || ' ' || pg_temp.behind('G29 friend') || ' ' || pg_temp.behind('G29'), 'undone 5000.000000 0 0 0.000000 0 0');
SELECT stub.rate(1000); SELECT stub.night();
-- G32: a driver owes 30,000, recharges twice and spends nothing. Both are returned, at two rates: they owe the 50 dollars that are missing, each at the rate of the day it was. G33: when one recharge is returned and there are dollars of another one, who spends the balance they see owes nothing for what the dollar fell, as anybody.
CREATE TEMP TABLE beside (name text, got text, want text);
DO $beside$
DECLARE r integer; o text[]; w text; what text; owed integer;
BEGIN
  FOR r, o IN SELECT a, c.x FROM unnest(ARRAY[1000, 900, 1100]) a, (VALUES (ARRAY[' r1', ' r2']), (ARRAY[' r2', ' r1'])) c(x) LOOP
    w := format('G32 %s%s', r, o[1]); PERFORM stub.rate(1000), stub.open(w), stub.move(w, -30000);
    PERFORM stub.recharge(w, w || ' r1', 50); PERFORM stub.recharge(w, w || ' r2', 20);
    PERFORM stub.returned(w || o[1]); PERFORM stub.rate(r); PERFORM stub.night(); PERFORM stub.returned(w || o[2]);
    -- 40 dollars are left of the 70. With r1 first, 10 are missing that day and 20 the next one; with r2 first, 30 the next one.
    owed := CASE o[1] WHEN ' r1' THEN 10000 + 20 * r ELSE 30 * r END;
    INSERT INTO beside VALUES (w || ' first', pg_temp.shows(w) || ' ' || pg_temp.behind(w), format('-%s %1$s 0.000000 0 %1$s', owed));
  END LOOP;
  FOREACH what IN ARRAY ARRAY['commission', 'ride_payment', 'adjustment'] LOOP
    w := 'G33 ' || what; PERFORM stub.rate(1000), pg_temp.owes_beside(w, 50); PERFORM stub.rate(900);
    IF what = 'adjustment' THEN PERFORM stub.adjust(w, -20000); ELSE PERFORM stub.move(w, -20000, what); END IF; PERFORM stub.night();
    INSERT INTO beside VALUES (w, stub.balance(w)::text, '0');
  END LOOP;
END
$beside$;
-- But only that. Below zero they spend nothing that they see. And spending more than the little that is shown leaves owing the rest.
DO $beside$
DECLARE w text; n integer; x integer; ends text;
BEGIN
  FOR w, n, x, ends IN VALUES ('G33 below zero', 20, -5000, '-15000'), ('G33 a little above', 31, -1000, '0'), ('G33 past it', 31, -4000, '-3000') LOOP
    PERFORM stub.rate(1000), pg_temp.owes_beside(w, n); PERFORM stub.rate(900); PERFORM stub.move(w, x);
    PERFORM stub.night(); INSERT INTO beside VALUES (w, stub.balance(w)::text, ends);
  END LOOP;
END
$beside$;
-- G36: once the other recharge is returned too, they owe the dollars that are missing, at the rate of that day: 30, and one more if they spent it.
DO $beside$
DECLARE r integer; what text; w text; owed integer;
BEGIN
  FOR r, what IN SELECT a, b FROM unnest(ARRAY[810, 900, 1100]) a, unnest(ARRAY['waits', 'spends']) b LOOP
    w := format('G36 %s %s', what, r); PERFORM stub.rate(1000), pg_temp.owes_beside(w, 31); PERFORM stub.rate(900);
    IF what = 'spends' THEN PERFORM stub.move(w, -1000); END IF;
    PERFORM stub.night(); INSERT INTO beside VALUES (w || ' first', pg_temp.shows(w) || ' ' || pg_temp.behind(w), CASE what WHEN 'waits' THEN '900 0 100.000000 0 0' ELSE '0 0 0.000000 0 0' END);
    owed := r * CASE what WHEN 'waits' THEN 30 ELSE 31 END;
    PERFORM stub.rate(r); PERFORM stub.returned(w || ' r2'); PERFORM stub.night(); INSERT INTO beside VALUES (w, pg_temp.shows(w), format('-%s %1$s', owed));
  END LOOP;
END
$beside$;
-- And who spends a part of what they see, but more than it is worth, is left with nothing: not owing, and not with what the balance still showed.
SELECT stub.rate(1000), pg_temp.owes_beside('G36 part', 50), stub.open('G36 part alone'), stub.recharge('G36 part alone', 'G36 alone r', 50); SELECT stub.rate(900);
SELECT stub.move('G36 part', -19000), stub.move('G36 part alone', -47000); SELECT stub.night();
INSERT INTO beside VALUES ('G36 part', pg_temp.shows('G36 part'), '0 0'), ('G36 part alone', pg_temp.shows('G36 part alone'), '0 0');
SELECT pg_temp.is(name, got, want) FROM beside; SELECT pg_temp.is('G33 all of them were looked at', (SELECT count(*) FROM beside), 26::bigint);
-- G38: a ride that leaves nothing, in between, changes nothing: neither the balance, nor what is owed when the other recharge comes back, at any rate and
-- with a night or without it. Of 30 dollars and another recharge of 60, of 20, two of 20 and 40, and one of 20 with 45 that were earned.
CREATE TEMP TABLE rides (name text, got text, want text);
DO $rides$
DECLARE r integer; f integer; n boolean; w text; o text[]; kinds text[] := ARRAY[['enough', '60', '0'], ['short', '20', '0'], ['two', '20', '40'], ['earned', '20', '0']];
BEGIN
  FOR r, f, n IN SELECT a, b, c FROM unnest(ARRAY[900, 1100]) a, unnest(ARRAY[800, 1000, 1200]) b, unnest(ARRAY[true, false]) c LOOP
    FOREACH o SLICE 1 IN ARRAY kinds LOOP
      w := format('G38 %s %s %s %s', o[1], f, r, n); PERFORM stub.rate(1000), stub.open(w), stub.move(w, -30000), stub.recharge(w, w || ' r', 30), stub.recharge(w, w || ' r2', o[2]::integer);
      IF o[1] = 'two' THEN PERFORM stub.recharge(w, w || ' r3', o[3]::integer); ELSIF o[1] = 'earned' THEN PERFORM stub.move(w, 45000, 'ride_payment'); END IF;
      PERFORM stub.rate(f), stub.returned(w || ' r'); PERFORM stub.move(w, 10000, 'ride_payment'), stub.move(w, -10000);
    END LOOP;
    PERFORM stub.rate(r); IF n THEN PERFORM stub.night(); END IF;
    FOREACH o SLICE 1 IN ARRAY kinds LOOP
      w := format('G38 %s %s %s %s', o[1], f, r, n); PERFORM stub.returned(w || ' r2'); IF o[1] = 'two' THEN PERFORM stub.returned(w || ' r3'); END IF;
      -- 30 dollars are missing when the last one is returned; of the short one, 10 were missing the first day. And 15 are left of what was earned.
      INSERT INTO rides VALUES (w, stub.balance(w) || ' ' || pg_temp.behind(w), CASE o[1] WHEN 'earned' THEN format('%s 1500.000000 0 0', 15 * r)
        ELSE format('-%s 0.000000 0 %1$s', CASE o[1] WHEN 'short' THEN 10 * f + 20 * r ELSE 30 * r END) END);
    END LOOP;
  END LOOP;
END
$rides$;
SELECT pg_temp.is(name, got, want) FROM rides; SELECT pg_temp.is('G38 all of them were looked at', (SELECT count(*) FROM rides), 48::bigint);
-- G40: two returned recharges take their dollars, whatever paid what and whenever. A driver spends one of 50 dollars, owes 30,000 and pays them with another
-- one of 30. They earn 30,000 before or after the second one is returned, and the first one is returned at 900: they owe the 50.
SELECT stub.rate(1000); SELECT stub.open('G40' || w), stub.recharge('G40' || w, 'G40' || w || ' r2', 50), stub.move('G40' || w, -80000), stub.recharge('G40' || w, 'G40' || w || ' r1', 30) FROM unnest(ARRAY['a', 'b']) w;
SELECT stub.move('G40a', 30000, 'ride_payment'); SELECT stub.returned('G40a r1'), stub.returned('G40b r1'); SELECT stub.move('G40b', 30000, 'ride_payment');
-- They owe 30,000 and recharge 30, 20 and 50 dollars, the last two in either order. The first one and the one of 20 are returned, at two rates: 50 are left.
SELECT stub.open('G40' || w), stub.move('G40' || w, -30000), stub.recharge('G40' || w, 'G40' || w || ' r1', 30) FROM unnest(ARRAY['c', 'd']) w;
SELECT stub.recharge('G40c', 'G40c r2', 20); SELECT stub.recharge('G40c', 'G40c r3', 50); SELECT stub.recharge('G40d', 'G40d r3', 50); SELECT stub.recharge('G40d', 'G40d r2', 20); SELECT stub.returned('G40c r1'), stub.returned('G40d r1');
SELECT stub.rate(900); SELECT stub.returned('G40' || w || ' r2') FROM unnest(ARRAY['a', 'b', 'c', 'd']) w;
SELECT pg_temp.is('G40' || w, stub.balance('G40' || w) || ' ' || pg_temp.behind('G40' || w), want) FROM (VALUES ('a', '-45000 0.000000 0 45000'), ('b', '-45000 0.000000 0 45000'), ('c', '18000 2000.000000 0 0'), ('d', '18000 2000.000000 0 0')) v(w, want);
-- G41: without a rate of today a refund leaves the same behind the wallet as with it, whatever the balance shows. They owe 50,000, recharge 50 dollars twice and
-- spend 50,000 pesos the day the rate is another one; the two are returned that day, and the night of the next one finds the rate.
CREATE TEMP TABLE fresh (name text, got text, want text);
DO $fresh$
DECLARE r integer; h integer; w text;
BEGIN
  FOR r, h IN SELECT a, b FROM unnest(ARRAY[900, 1000, 1100]) a, unnest(ARRAY[0, 48]) b LOOP
    w := format('G41 %s %s', r, h); PERFORM stub.rate(1000), stub.open(w), stub.move(w, -50000), stub.recharge(w, w || ' r1', 50), stub.recharge(w, w || ' r2', 50);
    PERFORM stub.rate(r, h); PERFORM stub.move(w, -50000); PERFORM stub.returned(w || ' r1'); PERFORM stub.returned(w || ' r2'); PERFORM stub.rate(r); PERFORM stub.night();
    -- 50 dollars are left after the debt, and the 50,000 pesos were some of them: all of them if the dollar fell, and nothing is owed for what it fell.
    INSERT INTO fresh VALUES (w, stub.balance(w) || ' ' || pg_temp.behind(w), format('-%s 0.000000 0 %1$s', 100 * r - GREATEST(50 * r - 50000, 0)));
  END LOOP;
END
$fresh$;
SELECT pg_temp.is(name, got, want) FROM fresh; SELECT pg_temp.is('G41 all of them were looked at', (SELECT count(*) FROM fresh), 6::bigint);
-- G39: a gift in part of a promotion that pays a debt. What is left is the same peso by peso, and another recharge that comes and goes at the same rate leaves it.
SELECT stub.rate(1000); SELECT stub.open('G39', 'customer_cash'), stub.open('G39 driver'); SELECT stub.move('G39 driver', -9999), stub.move('G39', 10000, 'promo_credit'), stub.recharge('G39', 'G39 r', 10); SELECT stub.gift('G39', 'G39 driver', 20000);
SELECT stub.recharge('G39 driver', 'G39 r2', 20); SELECT stub.returned('G39 r2'); SELECT pg_temp.is('G39 a gift that pays a debt of half a peso less', pg_temp.shows('G39 driver'), '10001 0');

SELECT stub.rate(1000); SELECT stub.night();
-- G27b: the dollar falls in the middle of the gift of a driver who owes and has dollars. All of it is worked out at the rate that said how many dollars it is,
-- so the debt stays: the fall is not forgiven in a gift.
SELECT stub.rate(1000); SELECT pg_temp.owes_beside('G27b', 50);
CREATE FUNCTION stub.rate_moves() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM stub.rate(900); RETURN NULL; END $$;
CREATE TRIGGER rate_moves AFTER INSERT ON public.ledger_transactions FOR EACH ROW WHEN (NEW.type = 'transfer_out') EXECUTE FUNCTION stub.rate_moves();
SELECT pg_temp.is('G27b the gift goes', pg_temp.tries('G27b', 'G27b friend', 20000), 'sent'); DROP TRIGGER rate_moves ON public.ledger_transactions;
SELECT pg_temp.is('G27b and it is all of what was left', pg_temp.behind('G27b') || ', ' || pg_temp.behind('G27b friend'), '0.000000 0 0, 2000.000000 0 0');
SELECT stub.rate(1000); SELECT stub.returned('G27b r2'); SELECT pg_temp.is('G27b also once the other recharge is returned', pg_temp.shows('G27b'), '-50000 50000');
SELECT stub.rate(1000); SELECT stub.night();

-- G37: a ride paid in part from the balance writes the credit of the driver and the commission in one transaction, and the dollar changes between the
-- two, in another session. Both are of the same moment: what is left is what would be left without that change.
CREATE FUNCTION stub.mixed(p_who text, p_credit integer, p_commission integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v public.wallet_accounts := stub.wallet(p_who); v_txn uuid; BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (gen_random_uuid()::text, 'ride_payment', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v.id, p_credit, v.balance + p_credit);
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v.id, -p_commission, v.balance + p_credit - p_commission);
  UPDATE public.wallet_accounts SET balance = balance + p_credit - p_commission WHERE id = v.id; END $$;
CREATE FUNCTION stub.dollar_moves() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  UPDATE public.exchange_rates SET is_current = false WHERE is_current;
  INSERT INTO public.exchange_rates (source, usd_cup_rate, fetched_at, is_current, created_at) VALUES ('rehearsal', TG_ARGV[0]::numeric, now(), true, clock_timestamp()); RETURN NULL; END $$;
SELECT stub.rate(1000); SELECT stub.open(w || c) FROM unnest(ARRAY['G37 as it is ', 'G37 rises ', 'G37 falls ']) w, unnest(ARRAY[6000, 10000, 14000]) c;
SELECT stub.open('G37 dollars'), stub.recharge('G37 dollars', 'G37 r', 50); SELECT stub.move(w || c, -5000) FROM unnest(ARRAY['G37 as it is ', 'G37 rises ', 'G37 falls ']) w, unnest(ARRAY[6000, 10000, 14000]) c;
SELECT stub.mixed('G37 as it is ' || c, 10000, c) FROM unnest(ARRAY[6000, 10000, 14000]) c;
CREATE TRIGGER zz_dollar_moves AFTER INSERT ON public.ledger_entries FOR EACH ROW WHEN (NEW.amount = 10000) EXECUTE FUNCTION stub.dollar_moves(1100);
DO $$ DECLARE c integer; BEGIN FOREACH c IN ARRAY ARRAY[6000, 10000, 14000] LOOP PERFORM stub.rate(1000), stub.mixed('G37 rises ' || c, 10000, c); END LOOP; PERFORM stub.rate(1000), stub.mixed('G37 dollars', 10000, 10000); END $$;
DROP TRIGGER zz_dollar_moves ON public.ledger_entries;
CREATE TRIGGER zz_dollar_moves AFTER INSERT ON public.ledger_entries FOR EACH ROW WHEN (NEW.amount = 10000) EXECUTE FUNCTION stub.dollar_moves(900);
DO $$ DECLARE c integer; BEGIN FOREACH c IN ARRAY ARRAY[6000, 10000, 14000] LOOP PERFORM stub.rate(1000), stub.mixed('G37 falls ' || c, 10000, c); END LOOP; END $$;
DROP TRIGGER zz_dollar_moves ON public.ledger_entries; SELECT stub.rate(1000); SELECT stub.night();
SELECT pg_temp.is(w || c, pg_temp.shows(w || c) || ' ' || pg_temp.behind(w || c), format('%s %s 0.000000 0 %2$s', 5000 - c, c - 5000)) FROM unnest(ARRAY['G37 as it is ', 'G37 rises ', 'G37 falls ']) w, unnest(ARRAY[6000, 10000, 14000]) c;
SELECT pg_temp.is('G37 with dollars', pg_temp.shows('G37 dollars') || ' ' || pg_temp.behind('G37 dollars'), '50000 0 5000.000000 0 0');

-- G30: a large one, all of it from a promotion.
SELECT stub.open('G30', 'customer_cash'), stub.open('G30 friend', 'customer_cash'); SELECT stub.move('G30', 200000, 'promo_credit'); CREATE TEMP TABLE gift_30 AS SELECT stub.gift('G30', 'G30 friend', 150000) AS id;
SELECT pg_temp.is('G30 a large gift', (SELECT pg_temp.undoes(id) FROM gift_30) || ' ' || pg_temp.behind('G30') || ' ' || pg_temp.behind('G30 friend'), 'undone 0.000000 200000 0 0.000000 0 0');

-- At a rate that does not divide the amount, a gift that is backed whole brings all of it: 20 of them pay a debt to the peso.
SELECT stub.rate(950); SELECT stub.open('G14', 'customer_cash'), stub.open('G14 friend'), stub.recharge('G14', 'G14 r', 50);
SELECT stub.move('G14 friend', -(SELECT sum(1000 + i)::int FROM generate_series(1, 20) i));
SELECT stub.gift('G14', 'G14 friend', 1000 + i) FROM generate_series(1, 20) i;
SELECT pg_temp.is('G14 gifts that pay a debt exactly', (SELECT concat_ws(' ', x.balance, to_jsonb(x) ->> 'debt_cup', round(x.anchor_usd_cents, 6), x.unbacked_cup) FROM stub.wallet('G14 friend') x), '0 0 0.000000 0');
SELECT stub.rate(1050); SELECT stub.night();
SELECT pg_temp.is(w || ' and the night gives nothing', stub.balance(w), 0) FROM unnest(ARRAY['G14 friend']) w;
SELECT stub.rate(1000); SELECT stub.night();

-- The real gift, and an administrator who takes it back. The two wallets always add up to the same, and the night gives nothing.
CREATE FUNCTION pg_temp.two(p_a text, p_b text) RETURNS text LANGUAGE sql AS $$ SELECT stub.balance(p_a) || ' ' || stub.balance(p_b) || ' ' || (SELECT count(*) FROM public.ledger_entries e
  JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.type = 'fx_revaluation' AND e.account_id IN ((stub.wallet(p_a)).id, (stub.wallet(p_b)).id)) $$;
CREATE TEMP TABLE gift (k text, id uuid);
SELECT stub.open(w, 'customer_cash') FROM unnest(ARRAY['G2','G3','G4']) w; SELECT stub.open('G5');
SELECT stub.move('G2', 1009, 'recharge'); INSERT INTO gift VALUES ('a', stub.gift('G2', 'G3', 1005));
SELECT stub.night();
SELECT pg_temp.is('G2 a gift of almost everything makes no money', pg_temp.two('G2', 'G3'), '4 1005 0');
SELECT stub.ungift(id) FROM gift WHERE k = 'a'; SELECT stub.night();
SELECT pg_temp.is('G3 nor does taking it back', pg_temp.two('G2', 'G3'), '1009 0 0');
SELECT stub.rate(663.7);
SELECT stub.move('G4', 10007, 'recharge'); INSERT INTO gift VALUES ('b', stub.gift('G4', 'G5', 9999));
SELECT stub.night();
SELECT pg_temp.is('G4 to a driver, at a rate with decimals', pg_temp.two('G4', 'G5'), '8 9999 0');
SELECT stub.ungift(id) FROM gift WHERE k = 'b'; SELECT stub.night();
SELECT pg_temp.is('G5 and back', pg_temp.two('G4', 'G5'), '10007 0 0');
SELECT stub.rate(1000); SELECT stub.night();

-- G42, G43: one taken back when the other person has spent its dollars, or some of them, and has a promotion. All the dollars that are left go, to the last
-- fraction, and what they fall short of comes out of the promotion: nothing is left behind the balance that is not in it. At rates that do not divide the gift.
SELECT stub.rate(1000); SELECT stub.open(w, 'customer_cash') FROM unnest(ARRAY['G42','G42 friend','G43','G43 friend']) w;
SELECT stub.move('G42', 1050, 'recharge'), stub.move('G43', 2000, 'recharge'); INSERT INTO gift VALUES ('c', stub.gift('G42', 'G42 friend', 1050)), ('d', stub.gift('G43', 'G43 friend', 2000));
SELECT stub.move('G42 friend', -1050); SELECT stub.move('G43 friend', -1500); SELECT stub.move('G42 friend', 2000, 'promo_credit'), stub.move('G43 friend', 5000, 'promo_credit');
SELECT stub.rate(1010); SELECT stub.ungift(id) FROM gift WHERE k = 'c'; SELECT stub.rate(1003); SELECT stub.ungift(id) FROM gift WHERE k = 'd';
SELECT pg_temp.is('G42 paid only with the promotion', stub.balance('G42 friend') || ' ' || pg_temp.behind('G42 friend'), '939 0.000000 939 0');
SELECT pg_temp.is('G43 with the last half a dollar and the promotion', stub.balance('G43 friend') || ' ' || pg_temp.behind('G43 friend'), '3496 0.000000 3496 0');
SELECT stub.rate(1010); SELECT stub.recharge('G42 friend', 'G42 r', 20); SELECT stub.rate(1020); SELECT stub.returned('G42 r'); SELECT stub.night();
SELECT pg_temp.is('G42 and a recharge returned after it takes only what it brought', stub.balance('G42 friend') || ' ' || pg_temp.behind('G42 friend'), '939 0.000000 939 0');
SELECT pg_temp.is('G43 and the night moves nothing', stub.balance('G43 friend'), 3496);
SELECT stub.rate(1000); SELECT stub.night();

-- C: a bonus taken back. Above what is left of it, it is forgiven (00446), as today.
SELECT stub.open('C1'); SELECT stub.recharge('C1', 'C1 r', 10); SELECT stub.move('C1', 5000, 'promo_credit'); SELECT stub.move('C1', -3000);
SELECT stub.move('C1', -5000, 'promo_credit'); SELECT stub.night();
SELECT pg_temp.has('C1 a bonus taken back after part of it was spent', 'C1', 10000);
SELECT stub.open('C2'); SELECT stub.move('C2', 5000, 'promo_credit'); SELECT stub.move('C2', -5000); SELECT stub.move('C2', -5000, 'promo_credit'); SELECT stub.night();
SELECT pg_temp.has('C2 a bonus taken back after all of it was spent', 'C2', 0);

-- X: 3,000 movements over 45 wallets, chosen by a hash and not by random(), with the rate still. Then the balance is
-- already what the movements say, so the night has nothing to move, whatever happened and in whatever order.
DO $many$
DECLARE i integer; w text; k integer; v_type text; v public.wallet_accounts; n integer; u integer;
BEGIN
  FOR i IN 0..44 LOOP PERFORM stub.open('X' || i, (ARRAY['tricicoin', 'corporate_cash', 'customer_cash'])[i % 3 + 1]); END LOOP;
  FOR i IN 1..3000 LOOP
    w := 'X' || stub.pick(i, 'who', 45); n := 100 + stub.pick(i, 'amount', 30000); k := stub.pick(i, 'what', 10);
    v := stub.wallet(w); v_type := v.account_type::text;
    IF v_type = 'customer_cash' AND k >= 5 THEN n := LEAST(n, v.balance); END IF;  -- their wallet stops at zero
    IF n = 0 THEN CONTINUE; END IF;
    u := stub.pick(i, 'pesos', n + 1);
    CASE k
      WHEN 0, 1 THEN PERFORM stub.move(w, n, 'recharge');
      WHEN 2 THEN PERFORM stub.move(w, n, 'promo_credit');
      WHEN 3 THEN PERFORM stub.move(w, n, 'transfer_out', (n - u) / 10.0, u);
      WHEN 4 THEN PERFORM stub.adjust(w, n);
      WHEN 5, 6, 7 THEN PERFORM stub.move(w, -n);
      WHEN 8 THEN PERFORM stub.move(w, -n, 'refund', -n / 10.0);
      ELSE IF v.unbacked_cup > 0 THEN PERFORM stub.move(w, -LEAST(n, v.unbacked_cup), 'promo_credit'); END IF;
    END CASE;
  END LOOP;
END
$many$;
SELECT pg_temp.is('X0 many of them ended below zero', (SELECT count(*) >= 5 FROM public.wallet_accounts WHERE balance < 0 AND user_id IN (SELECT stub.id('X' || g) FROM generate_series(0, 44) g)), true);
SELECT pg_temp.is('X1 with the rate still, the night moves no wallet', stub.night(), 0);

-- N: a business of the pilot (00845) never owes: its balance has a CHECK. Its reserves (00847) write the wallet first and the
-- entry after, the other way round of the rest, so one of all it has, after the dollar fell, looked like a debt of the
-- difference; the night would then try to leave it below zero, and stop for everybody.
SELECT stub.rate(1000); SELECT stub.business('N1'); SELECT stub.business_credit('N1', 50000);
SELECT stub.rate(1010); SELECT stub.night(); SELECT pg_temp.is('N1 a business follows the dollar', stub.business_has('N1'), '50500 0 5000');
SELECT stub.rate(1000); CREATE TEMP TABLE reserve_n AS SELECT stub.reserve('N1', 50500) AS cents;
SELECT pg_temp.is('N1 a reserve of all it has leaves no debt', stub.business_has('N1'), '0 0 0');
DO $n$ BEGIN PERFORM stub.night(); EXCEPTION WHEN check_violation THEN PERFORM pg_temp.is('N2 the night stops for everybody', true, false); END $n$;
SELECT stub.release('N1', 50500, cents) FROM reserve_n; SELECT pg_temp.is('N3 given back whole', stub.business_has('N1'), '50500 0 5000');
SELECT stub.night(); SELECT pg_temp.is('N4 and the night leaves what its dollars are worth', stub.business_has('N1'), '50000 0 5000');

-- M: a wallet near the largest balance there can be (2,147,483,647). One that would go above it is left as it is and written down: it does not stop the
-- night of the others.
SELECT stub.rate(4900); SELECT stub.night(); SELECT stub.open('M1'), stub.open('M2'), stub.open('M3'), stub.open('M4', 'corporate_cash'), stub.open('M1 friend', 'customer_cash');
SELECT stub.move(w, -49000000), stub.recharge(w, w || ' covered', 10000) FROM unnest(ARRAY['M1', 'M4']) w;
SELECT count(stub.recharge(w, w || ' r' || n, 10000)) FROM unnest(ARRAY['M1', 'M2', 'M4']) w, generate_series(1, 43) n; SELECT stub.recharge('M3', 'M3 r', 10);
SELECT stub.returned('M1 covered'), stub.returned('M4 covered');
SELECT pg_temp.is('M0 what they show', pg_temp.shows('M1') || ', ' || pg_temp.shows('M2') || ', ' || pg_temp.shows('M4'), '2058000000 0, 2107000000 0, 2058000000 0');
SELECT stub.rate(5000); DELETE FROM public.rpc_attempt_log;
SELECT stub.open('M2 friend', 'customer_cash'); SELECT pg_temp.is('M2 worth more than that, and a gift from it', pg_temp.tries('M2', 'M2 friend', 100000) || ' ' || pg_temp.shows('M2 friend') || ' ' || round((stub.wallet('M2')).anchor_usd_cents), 'sent 100000 0 42998000'); SELECT stub.move('M2', 100000, 'transfer_in', 2000, 0);
CREATE FUNCTION pg_temp.night(p_name text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM stub.night(); EXCEPTION WHEN numeric_value_out_of_range THEN PERFORM pg_temp.is(p_name, 'the night stops for everybody'::text, ''::text); END $$;
SELECT pg_temp.night('M1');
SELECT pg_temp.is('M1 the night leaves what it is worth', pg_temp.shows('M1'), '2100000000 0'); SELECT pg_temp.is('M1 and does the others', stub.balance('M3'), 50000);
SELECT pg_temp.is('M2 above the largest there can be: as it was, and written down', stub.balance('M2') || ' ' || (SELECT count(*) FROM public.rpc_attempt_log WHERE rpc_name = '_revalue_wallet' AND outcome = 'out_of_range' AND target_id = (stub.wallet('M2')).id), '2107000000 1');
SELECT pg_temp.is('M3 a gift from it', pg_temp.tries('M1', 'M1 friend', 1000), 'sent'); SELECT pg_temp.is('M3 takes what it says', pg_temp.shows('M1'), '2099999000 0');
SELECT stub.rate(5200); DO $m$ BEGIN PERFORM stub.returned('M4 r1'); EXCEPTION WHEN numeric_value_out_of_range THEN PERFORM pg_temp.is('M4 a refund stops', true, false); END $m$; SELECT pg_temp.night('M4');
SELECT pg_temp.is('M4 a recharge returned', pg_temp.shows('M4'), '2132000000 0');
SELECT stub.rate(5000); SELECT pg_temp.night('M5');
-- When the wallet, or the reserve of the exchange rate, cannot hold the difference of the rate, a refund takes its share of what the balance shows,
-- as without a rate of today: a recharge returned untouched never stays in the wallet. And a gift is not taken back.
SELECT stub.rate(1000); SELECT pg_temp.night('M6'); SELECT stub.open(w, 'customer_cash') FROM unnest(ARRAY['M6', 'M7', 'M8', 'M8 friend']) w;
SELECT stub.recharge('M6', 'M6 r', 1960000), stub.recharge('M6', 'M6 r2', 20), stub.recharge('M7', 'M7 r', 20), stub.recharge('M7', 'M7 r2', 300), stub.recharge('M8', 'M8 r', 20);
CREATE TEMP TABLE gift_m AS SELECT stub.gift('M8', 'M8 friend', 20000) AS id;
SELECT stub.rate(1100); SELECT stub.returned('M6 r2');
SELECT pg_temp.is('M6 a recharge returned to a wallet that cannot follow the dollar', stub.balance('M6') || ' ' || pg_temp.behind('M6'), '1960000000 196000000.000000 0 0');
CREATE TEMP TABLE reserve_m AS SELECT id, balance FROM public.wallet_accounts WHERE account_type = 'platform_fx_reserve';
UPDATE public.wallet_accounts SET balance = -2147483640 WHERE account_type = 'platform_fx_reserve';
SELECT stub.returned('M7 r'); SELECT pg_temp.is('M7 a recharge returned when the reserve cannot', stub.balance('M7') || ' ' || pg_temp.behind('M7'), '300000 30000.000000 0 0');
SELECT pg_temp.is('M8 a gift taken back when the reserve cannot', pg_temp.undoes(id) || ' ' || stub.balance('M8') || ' ' || stub.balance('M8 friend'),
  'La billetera de una de las dos personas no se puede poner al día con el dólar de hoy. Ajusta las dos a mano. 0 20000') FROM gift_m;
UPDATE public.wallet_accounts w SET balance = r.balance FROM reserve_m r WHERE w.id = r.id; SELECT pg_temp.night('M7');
SELECT pg_temp.is('M7 and the night after puts it up to date, and not the one that cannot', stub.balance('M7') || ' ' || stub.balance('M6'), '330000 1960000000');
SELECT stub.rate(5000); SELECT pg_temp.night('M8');

-- Y: a recharge that paid a debt is returned, and the wallet still has dollars of another one: the bank takes those. What is missing is
-- owed at the rate that every movement uses, read today or not. The
-- same wallet twice, with a rate of now and with one of two days ago; what it spent in between; and then the other recharge too.
DO $y$
DECLARE c record; h integer; w text; v text[];
BEGIN
  FOR c IN SELECT * FROM (VALUES (1, 1100, 50000), (2, 1100, 49999), (3, 1100, 30000), (4, 900, 10000), (5, 900, 40000), (6, 1000, 45000)) x(n, rate, spent) LOOP
    v := '{}';
    FOREACH h IN ARRAY ARRAY[0, 48] LOOP
      w := 'Y' || c.n || ' ' || h;
      PERFORM stub.rate(1000), stub.open(w); PERFORM stub.move(w, -20000); PERFORM stub.recharge(w, w || ' r1', 20); PERFORM stub.recharge(w, w || ' r2', 50);
      PERFORM stub.rate(c.rate, h); PERFORM stub.move(w, -c.spent); PERFORM stub.returned(w || ' r1');
      -- Who owes has nothing to spend, before the night too.
      PERFORM pg_temp.is(w || ' the balance is what is owed', x.balance, -x.debt) FROM (SELECT q.balance, (to_jsonb(q) ->> 'debt_cup')::integer AS debt FROM stub.wallet(w) q) x WHERE x.debt > 0;
      PERFORM stub.rate(c.rate); PERFORM pg_temp.night(w); v := v || (pg_temp.shows(w) || ' | ' || pg_temp.behind(w));
      PERFORM stub.returned(w || ' r2'); PERFORM pg_temp.night(w); v := v || (pg_temp.shows(w) || ' | ' || pg_temp.behind(w));
    END LOOP;
    PERFORM pg_temp.is('Y' || c.n || ' the rate of two days ago leaves the same as the one of now', v[3], v[1]);
    PERFORM pg_temp.is('Y' || c.n || ' and the other recharge returned too', v[4], v[2]);
    IF c.n = 1 THEN PERFORM pg_temp.is('Y1 the 5,000 that were left are taken, and the rest of the 20 dollars is owed', v[3], '-17000 17000 | 0.000000 0 17000'); END IF;
    IF c.n = 3 THEN PERFORM pg_temp.is('Y3 the 20 dollars are there, and the rest stays', v[3], '3000 0 | 272.727273 0 0'); END IF;
  END LOOP;
END $y$;
-- And when what is left is worth less than half a peso: the balance still showed 499 for it, and who owed could take rides.
SELECT stub.rate(700), stub.open('Y7'); SELECT stub.move('Y7', -14000); SELECT stub.recharge('Y7', 'Y7 r1', 20); SELECT stub.recharge('Y7', 'Y7 r2', 50); SELECT stub.move('Y7', -100);
SELECT stub.rate(690, 48); SELECT stub.move('Y7', -34401); SELECT pg_temp.is('Y7 before', pg_temp.shows('Y7'), '499 0'); SELECT stub.returned('Y7 r1');
SELECT pg_temp.is('Y7 nothing is left to spend', pg_temp.shows('Y7') || ' | ' || pg_temp.behind('Y7'), '-13800 13800 | 0.000000 0 13800'); SELECT stub.recharge('Y7', 'Y7 r3', 10);
SELECT pg_temp.is('Y7 a recharge pays it, and the rest is owed', pg_temp.shows('Y7'), '-6900 6900');
SELECT stub.rate(690); SELECT pg_temp.night('Y7'); SELECT pg_temp.is('Y7 and the night leaves it so', pg_temp.shows('Y7'), '-6900 6900');
SELECT stub.rate(5000);

-- Z: nothing lost, nothing made up. Money only entered or left with a movement, and each night is a transfer.
SELECT pg_temp.is('Z1 every balance is the sum of its movements', (SELECT count(*) FROM public.wallet_accounts w
  WHERE balance <> COALESCE((SELECT sum(amount) FROM public.ledger_entries WHERE account_id = w.id), 0)), 0::bigint);
SELECT pg_temp.is('Z2 every night adds up to zero, and every gift and every one taken back', (SELECT count(*) FROM (SELECT e.transaction_id FROM public.ledger_entries e
  JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.type = 'fx_revaluation' OR t.reference_type = 'wallet_transfer' GROUP BY 1 HAVING sum(e.amount) <> 0) x), 0::bigint);
SELECT pg_temp.is('Z3 who owes shows it, and who does not owe is not below zero', (SELECT string_agg(x.balance || ' ' || (x.w ->> 'debt_cup'), ', ')
  FROM (SELECT balance, ROUND(anchor_usd_cents / 100 * public.get_current_exchange_rate()) + unbacked_cup AS behind, to_jsonb(w) AS w FROM public.wallet_accounts w WHERE account_type IN ('tricicoin', 'corporate_cash')) x
  WHERE CASE WHEN (x.w ->> 'debt_cup')::integer > 0 THEN x.balance > x.behind + 1 - (x.w ->> 'debt_cup')::integer ELSE x.balance < 0 END), NULL);
