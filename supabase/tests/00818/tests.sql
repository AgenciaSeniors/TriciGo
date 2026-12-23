-- Checks of 00818. A check that does not hold leaves a row in rehearsal._t_fail.
\set QUIET on
CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail); END IF; END $$;

CREATE FUNCTION rehearsal.person(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT (repeat(CASE p WHEN 'ana' THEN 'a' WHEN 'luis' THEN 'd' WHEN 'eva' THEN 'e' ELSE 'c' END, 8) || '-0000-4000-8000-000000000001')::uuid $$;
CREATE FUNCTION rehearsal.ride(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION rehearsal.attempt(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('99999999-0000-4000-8000-00000000000' || n)::uuid $$;

-- One tip as PostgREST sends it: the role and the claims of who calls. Answers the id of the tip, or
-- SQLSTATE/DETAIL/HINT when it is refused.
CREATE FUNCTION rehearsal.tip(p_who text, p_from text, p_ride integer, p_amount integer, p_attempt integer) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v text; v_detail text; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(rehearsal.person(nullif(p_who, 'nobody'))::text, ''), true);
  EXECUTE format('SET LOCAL ROLE %I', CASE p_who WHEN 'nobody' THEN 'anon' ELSE 'authenticated' END);
  EXECUTE 'SELECT public.add_tip_once($1, $2, $3, $4)::text' INTO v
    USING rehearsal.ride(p_ride), rehearsal.person(p_from), p_amount, rehearsal.attempt(p_attempt);
  RESET ROLE;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
  RETURN concat_ws('/', SQLSTATE, nullif(v_detail, ''), nullif(v_hint, ''));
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
DECLARE v_first text; v text;
BEGIN
  -- 1. The first call charges, whole, and leaves its id on the tip.
  v_first := rehearsal.tip('ana', 'ana', 1, 100, 1);
  PERFORM rehearsal.t('1 the first call answers with the tip', EXISTS (SELECT 1 FROM public.tips WHERE id::text = v_first), v_first);
  PERFORM rehearsal.money_is('1 it charges the rider and pays the driver', 'ana 900, eva 1000, luis 100, tips 1, ledger 1/0, on rides 100');

  -- 2. The same attempt again, as after a lost answer.
  v := rehearsal.tip('ana', 'ana', 1, 100, 1);
  PERFORM rehearsal.t('2 a repeat answers with the same tip', v = v_first AND length(v) = 36, v);
  PERFORM rehearsal.money_is('2 a repeat charges nothing', 'ana 900, eva 1000, luis 100, tips 1, ledger 1/0, on rides 100');

  -- 3. The same attempt with another amount: the first one went through, and says how much.
  v := rehearsal.tip('ana', 'ana', 1, 250, 1);
  PERFORM rehearsal.t('3 another amount says what was charged', v = 'P0001/tip_attempt_conflict/100', v);
  PERFORM rehearsal.money_is('3 another amount charges nothing', 'ana 900, eva 1000, luis 100, tips 1, ledger 1/0, on rides 100');

  -- 4. A ride in dispute takes no tips; one it already has is still answered.
  UPDATE public.rides SET status = 'disputed' WHERE id = rehearsal.ride(1);
  v := rehearsal.tip('ana', 'ana', 1, 100, 1);
  PERFORM rehearsal.t('4 a repeat after a dispute answers with the same tip', v = v_first AND length(v) = 36, v);
  UPDATE public.rides SET status = 'completed' WHERE id = rehearsal.ride(1);

  -- 5. A second tip on purpose has its own id. The same id on another ride is another tip.
  v := rehearsal.tip('ana', 'ana', 1, 50, 2);
  PERFORM rehearsal.t('5 a new attempt is a new tip', v <> v_first AND length(v) = 36, v);
  v := rehearsal.tip('ana', 'ana', 2, 50, 1);
  PERFORM rehearsal.t('5 the same id on another ride is another tip', v <> v_first AND length(v) = 36, v);
  PERFORM rehearsal.money_is('5 both are charged', 'ana 800, eva 1000, luis 200, tips 3, ledger 3/0, on rides 200');
END $$;

DO $$
DECLARE v text;
BEGIN
  -- 6. A refusal leaves no trace, so the same attempt works once there is balance.
  v := rehearsal.tip('ana', 'ana', 3, 5000, 3);
  PERFORM rehearsal.t('6 without balance it is refused', v = 'P0001', v);
  PERFORM rehearsal.money_is('6 a refusal moves nothing', 'ana 800, eva 1000, luis 200, tips 3, ledger 3/0, on rides 200');
  v := rehearsal.tip('ana', 'ana', 3, 100, 3);
  PERFORM rehearsal.t('6 the same attempt is charged after a refusal', length(v) = 36, v);
  PERFORM rehearsal.money_is('6 once', 'ana 700, eva 1000, luis 300, tips 4, ledger 4/0, on rides 300');
  v := rehearsal.tip('ana', 'ana', 3, -100, 4);
  PERFORM rehearsal.t('6 a negative tip is refused', v LIKE '23514%', v);
  v := rehearsal.tip('ana', 'ana', 3, NULL, 4);
  PERFORM rehearsal.t('6 a tip without amount is refused', v LIKE '23502%', v);
  PERFORM set_config('request.jwt.claim.sub', rehearsal.person('ana')::text, true);
  BEGIN
    EXECUTE 'SELECT public.add_tip_once($1, $2, 100, NULL)' USING rehearsal.ride(3), rehearsal.person('ana');
    PERFORM rehearsal.t('6 a tip without attempt id is refused', false, 'it was charged');
  EXCEPTION WHEN OTHERS THEN
    PERFORM rehearsal.t('6 a tip without attempt id is refused', SQLSTATE = '22023', SQLSTATE);
  END;

  -- 7. Nobody tips with a wallet that is not theirs, nor on a ride that is not theirs.
  v := rehearsal.tip('eva', 'ana', 1, 100, 5);
  PERFORM rehearsal.t('7 another person''s wallet', v = '42501/tip_not_own_wallet', v);
  v := rehearsal.tip('luis', 'ana', 1, 100, 1);
  PERFORM rehearsal.t('7 the driver learns nothing from an attempt id', v = '42501/tip_not_own_wallet', v);
  v := rehearsal.tip('eva', 'eva', 1, 100, 1);
  PERFORM rehearsal.t('7 another person''s ride, with the id of its tip', v = 'P0001', v);
  v := rehearsal.tip('nobody', 'ana', 1, 100, 5);
  PERFORM rehearsal.t('7 without a session', v = '42501', v);
  -- The grant is the first door; the function does not trust it.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    EXECUTE 'SELECT public.add_tip_once($1, $2, 100, $3)' USING rehearsal.ride(1), rehearsal.person('ana'), rehearsal.attempt(5);
    PERFORM rehearsal.t('7 without a session, past the grant', false, 'it was charged');
  EXCEPTION WHEN OTHERS THEN
    PERFORM rehearsal.t('7 without a session, past the grant', SQLSTATE = '42501', SQLSTATE);
  END;
  PERFORM rehearsal.money_is('7 none of them moves anything', 'ana 700, eva 1000, luis 300, tips 4, ledger 4/0, on rides 300');

  -- 8. An admin tips for the rider, as with add_tip.
  v := rehearsal.tip('cora', 'ana', 4, 100, 6);
  PERFORM rehearsal.t('8 an admin can', length(v) = 36, v);
  PERFORM rehearsal.money_is('8 from the rider''s wallet', 'ana 600, eva 1000, luis 400, tips 5, ledger 5/0, on rides 400');
END $$;

-- 9. A row a client writes by hand never counts as a tip that was charged.
DO $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', rehearsal.person('eva')::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE 'INSERT INTO public.tips (ride_id, from_user_id, to_driver_id, amount, attempt_id) VALUES ($1, $2, $3, 100, $4)'
      USING rehearsal.ride(6), rehearsal.person('eva'), rehearsal.person('luis'), rehearsal.attempt(7);
    RESET ROLE;
  EXCEPTION WHEN undefined_column THEN PERFORM rehearsal.t('9 tips has attempt_id', false);
  END;
  v := rehearsal.tip('eva', 'eva', 6, 100, 7);
  PERFORM rehearsal.t('9 a row written by hand is not an answer', v LIKE '23505%', v);
  PERFORM rehearsal.t('9 and nothing is charged', (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('eva')) = 1000);
END $$;

-- 10. The apps already installed keep add_tip as it was.
DO $$
DECLARE v uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', rehearsal.person('eva')::text, true);
  SET LOCAL ROLE authenticated;
  v := public.add_tip(rehearsal.ride(6), rehearsal.person('eva'), 100);
  RESET ROLE;
  PERFORM rehearsal.t('10 add_tip still charges', (SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('eva')) = 900);
  PERFORM rehearsal.t('10 and leaves no attempt id', (SELECT to_jsonb(t) ->> 'attempt_id' IS NULL FROM public.tips t WHERE id = v));
END $$;
