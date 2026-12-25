-- Checks of 00818. A check that does not hold leaves a row in rehearsal._t_fail.
\set QUIET on
CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail); END IF; END $$;

CREATE FUNCTION rehearsal.person(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT (repeat(CASE p WHEN 'ana' THEN 'a' WHEN 'luis' THEN 'd' WHEN 'eva' THEN 'e' ELSE 'c' END, 8) || '-0000-4000-8000-000000000001')::uuid $$;
CREATE FUNCTION rehearsal.ride(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-00000000000' || n)::uuid $$;

-- One tip as PostgREST sends it: the role and the claims of who calls. Answers the id of the tip, or
-- SQLSTATE/DETAIL/HINT/MESSAGE when it is refused.
CREATE FUNCTION rehearsal.tip(p_who text, p_from text, p_ride integer, p_amount integer) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v text; v_detail text; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(rehearsal.person(nullif(p_who, 'nobody'))::text, ''), true);
  EXECUTE format('SET LOCAL ROLE %I', CASE p_who WHEN 'nobody' THEN 'anon' ELSE 'authenticated' END);
  EXECUTE 'SELECT public.add_tip($1, $2, $3)::text' INTO v USING rehearsal.ride(p_ride), rehearsal.person(p_from), p_amount;
  RESET ROLE;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
  RETURN concat_ws('/', SQLSTATE, nullif(v_detail, ''), nullif(v_hint, ''), SQLERRM);
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

-- Everything a tip can move, in one line.
CREATE FUNCTION rehearsal.money() RETURNS text LANGUAGE sql AS $$
  SELECT format('ana %s, eva %s, luis %s, tips %s, ledger %s/%s, on rides %s',
    (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash'),
    (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('eva') AND account_type = 'customer_cash'),
    (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('luis') AND account_type = 'tricicoin'),
    (SELECT count(*) FROM public.tips), (SELECT count(*) FROM public.ledger_transactions),
    (SELECT coalesce(sum(amount), 0) FROM public.ledger_entries), (SELECT coalesce(sum(tip_amount), 0) FROM public.rides)) $$;
CREATE FUNCTION rehearsal.money_is(p_name text, p_expected text) RETURNS void LANGUAGE sql AS $$
  SELECT rehearsal.t(p_name, rehearsal.money() = p_expected, rehearsal.money()) $$;

DO $$
DECLARE
  v_first text; v text;
  c_one constant text := 'ana 900, eva 1000, luis 100, tips 1, ledger 1/0, on rides 100';
  c_said constant text := 'P0001/tip_already_sent/100/Este viaje ya tiene tu propina de 100 TriciCoin. No te cobramos otra.';
BEGIN
  -- 1. The first call charges, whole.
  v_first := rehearsal.tip('ana', 'ana', 1, 100);
  PERFORM rehearsal.t('1 the first call answers with the tip', EXISTS (SELECT 1 FROM public.tips WHERE id::text = v_first), v_first);
  PERFORM rehearsal.money_is('1 it charges the rider and pays the driver', c_one);
  SELECT string_agg(concat_ws(' ', a.account_type, e.amount, e.balance_after), ', ' ORDER BY e.amount) || format(' by %s for %s %s', min(l.created_by::text), min(l.type::text), min(l.reference_type))
    INTO v FROM public.ledger_transactions l JOIN public.ledger_entries e ON e.transaction_id = l.id JOIN public.wallet_accounts a ON a.id = e.account_id
   WHERE l.idempotency_key = 'tip:' || v_first AND l.reference_id::text = v_first;
  PERFORM rehearsal.t('1 the ledger says who paid whom, and what each one had after', v = 'customer_cash -100 900, tricicoin 100 100 by ' || rehearsal.person('ana') || ' for adjustment tip', v);

  -- 2. Again, as after a lost answer: what an installed app, a second tab or the web would send.
  v := rehearsal.tip('ana', 'ana', 1, 100);
  PERFORM rehearsal.t('2 a repeat answers with the same tip', v = v_first, v);
  PERFORM rehearsal.money_is('2 a repeat charges nothing', c_one);

  -- 3. With another amount: the first one went through, and the answer says how much it was.
  v := rehearsal.tip('ana', 'ana', 1, 250);
  PERFORM rehearsal.t('3 another amount says what was charged', v = c_said, v);
  PERFORM rehearsal.money_is('3 another amount charges nothing', c_one);

  -- 4. A ride in dispute takes no tips, and one that it already has is still answered.
  UPDATE public.rides SET status = 'disputed' WHERE id = rehearsal.ride(1);
  v := rehearsal.tip('ana', 'ana', 1, 100);
  PERFORM rehearsal.t('4 a repeat after a dispute answers with the same tip', v = v_first, v);
  v := rehearsal.tip('ana', 'ana', 1, 50);
  PERFORM rehearsal.t('4 and another amount says what was charged', v = c_said, v);
  UPDATE public.rides SET status = 'completed' WHERE id = rehearsal.ride(1);

  -- 5. The rule is per ride.
  v := rehearsal.tip('ana', 'ana', 2, 100);
  PERFORM rehearsal.t('5 another ride takes its own tip', v <> v_first AND length(v) = 36, v);
  PERFORM rehearsal.money_is('5 and it is charged', 'ana 800, eva 1000, luis 200, tips 2, ledger 2/0, on rides 200');
END $$;

DO $$
DECLARE
  v text;
  c_after constant text := 'ana 700, eva 1000, luis 300, tips 3, ledger 3/0, on rides 300';
BEGIN
  -- 6. A refusal leaves no trace, so the tip goes once there is balance.
  v := rehearsal.tip('ana', 'ana', 3, 5000);
  PERFORM rehearsal.t('6 without balance it is refused', v = 'P0001/Insufficient balance for tip', v);
  v := rehearsal.tip('ana', 'ana', 3, -100);
  PERFORM rehearsal.t('6 a negative tip is refused', v LIKE '23514/%', v);
  v := rehearsal.tip('ana', 'ana', 3, NULL);
  PERFORM rehearsal.t('6 a tip without amount is refused', v LIKE '23502/%', v);
  PERFORM rehearsal.money_is('6 the refusals move nothing', 'ana 800, eva 1000, luis 200, tips 2, ledger 2/0, on rides 200');
  v := rehearsal.tip('ana', 'ana', 3, 100);
  PERFORM rehearsal.t('6 the tip goes after a refusal', length(v) = 36, v);
  PERFORM rehearsal.money_is('6 once', c_after);

  -- 7. Nobody tips with a wallet that is not theirs, nor on a ride that is not theirs.
  v := rehearsal.tip('eva', 'ana', 4, 100);
  PERFORM rehearsal.t('7 another person''s wallet', v = 'P0001/Forbidden: can only tip from your own wallet', v);
  v := rehearsal.tip('luis', 'ana', 1, 250);
  PERFORM rehearsal.t('7 the driver learns nothing of the tip', v = 'P0001/Forbidden: can only tip from your own wallet', v);
  v := rehearsal.tip('eva', 'eva', 1, 250);
  PERFORM rehearsal.t('7 nor another rider', v = 'P0001/Forbidden: only the rider can tip on this ride', v);
  v := rehearsal.tip('nobody', 'ana', 4, 100);
  PERFORM rehearsal.t('7 without a session', v LIKE '42501/%', v);
  -- The grant is the first door; the function does not trust it.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    PERFORM public.add_tip(rehearsal.ride(4), rehearsal.person('ana'), 100);
    RAISE EXCEPTION 'it was charged';
  EXCEPTION WHEN OTHERS THEN
    PERFORM rehearsal.t('7 without a session, past the grant', SQLERRM = 'Forbidden: can only tip from your own wallet', SQLERRM);
  END;

  -- 8. Nor an admin, who could charge a rider's wallet and leave no trace of who did it.
  v := rehearsal.tip('cora', 'ana', 4, 100);
  PERFORM rehearsal.t('8 an admin with the wallet of a rider', v = 'P0001/Forbidden: can only tip from your own wallet', v);
  PERFORM rehearsal.money_is('7 and 8 move nothing', c_after);
END $$;

-- 8b. Only a finished ride takes a tip. And the case this is for, with a wallet that the first one emptied:
-- the repeat is the same tip, not a tip without balance.
DO $$
DECLARE v_first text; v text; v_had integer;
BEGIN
  FOREACH v IN ARRAY ARRAY['in_progress', 'disputed', 'canceled'] LOOP
    UPDATE public.rides SET status = v WHERE id = rehearsal.ride(9);
    PERFORM rehearsal.t('8b a first tip on a ride ' || v, rehearsal.tip('ana', 'ana', 9, 100) = 'P0001/Ride not found or not completed');
  END LOOP;
  UPDATE public.rides SET status = 'completed' WHERE id = rehearsal.ride(9);
  SELECT balance INTO v_had FROM public.wallet_accounts WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash';
  UPDATE public.wallet_accounts SET balance = 150 WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash';
  v_first := rehearsal.tip('ana', 'ana', 9, 100);
  v := rehearsal.tip('ana', 'ana', 9, 100);
  PERFORM rehearsal.t('8b the repeat with 50 left', v = v_first AND length(v) = 36, v);
  PERFORM rehearsal.t('8b charges nothing', (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash') = 50);
  UPDATE public.wallet_accounts SET balance = v_had WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash';
END $$;

-- 9. A row that a rider writes by hand (00295) is not a tip that was charged.
DO $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', rehearsal.person('eva')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.tips (ride_id, from_user_id, to_driver_id, amount) VALUES (rehearsal.ride(6), rehearsal.person('eva'), rehearsal.person('luis'), 100);
  RESET ROLE;
  v := rehearsal.tip('eva', 'eva', 6, 100);
  PERFORM rehearsal.t('9 a row written by hand is not an answer', EXISTS (SELECT 1 FROM public.ledger_transactions WHERE idempotency_key = 'tip:' || v), v);
  PERFORM rehearsal.t('9 and the tip is charged once', (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('eva')) = 900);
  PERFORM rehearsal.tip('eva', 'eva', 6, 100);
  PERFORM rehearsal.t('9 also when it is sent again', (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('eva')) = 900);
END $$;

-- 10. A driver without a live wallet gets one, as in 00386.
DO $$
DECLARE v text;
BEGIN
  v := rehearsal.tip('ana', 'ana', 7, 100);
  PERFORM rehearsal.t('10 the driver of ride 7 is paid', (SELECT balance = 100 FROM public.wallet_accounts WHERE user_id = rehearsal.person('cora') AND account_type = 'tricicoin'), v);
END $$;

-- 11. What the apps ask before they send again a tip whose answer was lost.
DO $$
DECLARE v_says boolean; v_old text;
BEGIN
  SET LOCAL ROLE authenticated;
  EXECUTE 'SELECT public.one_tip_per_ride()' INTO v_says;
  RESET ROLE;
  PERFORM rehearsal.t('11 it says that a ride takes one tip', v_says, v_says::text);
  BEGIN
    SET LOCAL ROLE anon;
    EXECUTE 'SELECT public.one_tip_per_ride()' INTO v_says;
    PERFORM rehearsal.t('11 nobody without a session asks', false);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- An add_tip that keeps every text of the rule and not the rule. Undone right after.
  BEGIN
    SELECT replace(pg_get_functiondef('public.add_tip(uuid,uuid,integer)'::regprocedure), 'IF FOUND THEN', 'IF false THEN') INTO v_old;
    EXECUTE v_old;
    v_says := public.one_tip_per_ride();
    RAISE EXCEPTION 'undo';
  EXCEPTION WHEN raise_exception THEN
    PERFORM rehearsal.t('11 with an add_tip without the rule it says no', v_says = false, v_says::text);
  END;
EXCEPTION WHEN undefined_function THEN
  PERFORM rehearsal.t('11 the apps can ask whether a ride takes one tip', false, SQLERRM);
END $$;
