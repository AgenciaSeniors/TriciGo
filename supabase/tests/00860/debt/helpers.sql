-- What the checks of debt/ do, over ../scaffold.sql.
SET client_min_messages = warning;
SET ROLE postgres;
-- An empty wallet. 'corp' is the wallet of the person who created that company.
CREATE FUNCTION stub.open(p_who text, p_type text DEFAULT 'tricicoin') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.wallet_accounts (user_id, account_type, anchor_usd_cents) VALUES (stub.id(p_who), p_type::public.wallet_account_type, 0);
  INSERT INTO public.users (id, role) VALUES (stub.id(p_who), CASE p_type WHEN 'tricicoin' THEN 'driver' ELSE 'customer' END) ON CONFLICT DO NOTHING;
  IF p_type = 'corporate_cash' THEN INSERT INTO public.corporate_accounts VALUES (stub.id(p_who || ' company'), stub.id(p_who)); END IF;
END $$;
CREATE FUNCTION stub.wallet(p_who text) RETURNS public.wallet_accounts LANGUAGE sql AS $$ SELECT * FROM public.wallet_accounts WHERE user_id = stub.id(p_who) $$;
CREATE FUNCTION stub.balance(p_who text) RETURNS integer LANGUAGE sql AS $$ SELECT balance FROM public.wallet_accounts WHERE user_id = stub.id(p_who) $$;
-- A business of the pilot: one wallet for what it has and one for what is reserved, with no user (00845). Its credit, and a
-- reserve through the real function with the dollars _business_hold_open and _business_hold_release (00847) give it.
CREATE FUNCTION stub.business(p_who text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.wallet_accounts (id, corporate_account_id, account_type, anchor_usd_cents)
  VALUES (stub.id(p_who || ' has'), stub.id(p_who), 'corporate_cash', 0), (stub.id(p_who || ' reserved'), stub.id(p_who), 'business_hold', NULL) $$;
CREATE FUNCTION stub.business_credit(p_who text, p_amount integer) RETURNS void LANGUAGE sql AS $$
  UPDATE public.wallet_accounts SET balance = balance + p_amount WHERE id = stub.id(p_who || ' has');
  WITH t AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type, metadata)
    VALUES (gen_random_uuid()::text, 'recharge', 'posted', 'business_credit', jsonb_build_object('anchor_directives', jsonb_build_array(
      jsonb_build_object('account_id', stub.id(p_who || ' has'), 'anchor_usd_cents_delta', p_amount / public.get_current_exchange_rate() * 100)))) RETURNING id)
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    SELECT t.id, w.id, p_amount, w.balance + p_amount FROM t, public.wallet_accounts w WHERE w.id = stub.id(p_who || ' has') $$;
CREATE FUNCTION stub.reserve(p_who text, p_amount integer) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE w public.wallet_accounts; v_unbacked integer; v_anchor numeric;
BEGIN
  SELECT * INTO w FROM public.wallet_accounts WHERE id = stub.id(p_who || ' has');
  v_unbacked := LEAST(w.unbacked_cup, p_amount); v_anchor := LEAST(w.anchor_usd_cents, (p_amount - v_unbacked) / public.get_current_exchange_rate() * 100);
  PERFORM public._business_hold_move('transfer_out', 'business_hold', gen_random_uuid(), 'Reserva', w.id, stub.id(p_who || ' reserved'), p_amount, -v_anchor, -v_unbacked);
  RETURN v_anchor;
END $$;
CREATE FUNCTION stub.release(p_who text, p_amount integer, p_anchor numeric) RETURNS void LANGUAGE sql AS $$
  SELECT public._business_hold_move('transfer_in', 'business_hold_release', gen_random_uuid(), 'Devolución', stub.id(p_who || ' has'), stub.id(p_who || ' reserved'), -p_amount, p_anchor, 0) $$;
CREATE FUNCTION stub.business_has(p_who text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', w.balance, to_jsonb(w) ->> 'debt_cup', round(w.anchor_usd_cents)) FROM public.wallet_accounts w WHERE id = stub.id(p_who || ' has') $$;
-- One movement: the wallet is locked and the entry carries the balance it leaves, as in most functions of production.
CREATE FUNCTION stub.move(p_who text, p_amount integer, p_type text DEFAULT 'commission', p_usd_cents numeric DEFAULT NULL, p_unbacked integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_balance integer; v_txn uuid;
BEGIN
  SELECT id, balance INTO v_id, v_balance FROM public.wallet_accounts WHERE user_id = stub.id(p_who) FOR UPDATE;
  INSERT INTO public.ledger_transactions (idempotency_key, type, status, metadata)
  VALUES (gen_random_uuid()::text, p_type::public.ledger_entry_type, 'posted', CASE WHEN p_usd_cents IS NOT NULL OR p_unbacked IS NOT NULL
    THEN jsonb_build_object('anchor_directives', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('account_id', v_id, 'anchor_usd_cents_delta', p_usd_cents, 'unbacked_cup_delta', p_unbacked)))) END)
  RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, p_amount, v_balance + p_amount);
  UPDATE public.wallet_accounts SET balance = balance + p_amount WHERE id = v_id;
END $$;
-- The same without a lock of its own: the entry first and then the wallet, as complete_ride_and_pay.
CREATE FUNCTION stub.unlocked(p_who text, p_amount integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id uuid := (stub.wallet(p_who)).id; v_txn uuid;
BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (gen_random_uuid()::text, 'commission', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_id, p_amount, stub.balance(p_who) + p_amount);
  UPDATE public.wallet_accounts SET balance = balance + p_amount WHERE id = v_id;
END $$;
-- A recharge paid now through the real function. Its pesos are the ones of the rate when it was opened: the one of now, unless p_opened says so.
CREATE FUNCTION stub.recharge(p_who text, p_name text, p_usd integer, p_opened numeric DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_type text := (SELECT account_type::text FROM public.wallet_accounts WHERE user_id = stub.id(p_who)); v_rate numeric := COALESCE(p_opened, public.get_current_exchange_rate());
BEGIN
  INSERT INTO public.payment_intents (id, user_id, amount_usd, amount_cup, exchange_rate, status, payment_provider, recharge_type, corporate_account_id, stripe_payment_intent_id)
  VALUES (stub.id(p_name), stub.id(p_who), p_usd, p_usd * v_rate, v_rate, 'pending', 'netopia', CASE v_type WHEN 'tricicoin' THEN 'tricicoin' ELSE 'customer' END,
    CASE v_type WHEN 'corporate_cash' THEN stub.id(p_who || ' company') END, p_name);
  PERFORM public.process_recharge_payment(stub.id(p_name), '{"amount": null}');
END $$;
CREATE FUNCTION stub.returned(p_name text) RETURNS void LANGUAGE sql AS $$ SELECT public.process_recharge_refund(stub.id(p_name), '{}') $$;
CREATE FUNCTION stub.adjust(p_who text, p_amount integer) RETURNS void LANGUAGE sql AS $$
  SELECT public.admin_adjust_wallet(stub.id(p_who), (SELECT account_type FROM public.wallet_accounts WHERE user_id = stub.id(p_who)), p_amount, 'rehearsal', stub.id('admin')) $$;
-- A gift through the real function, and an administrator who takes it back. Both tell the wallets how many dollars move.
CREATE FUNCTION stub.gift(p_from text, p_to text, p_amount integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', stub.id(p_from)::text, true); v := public.send_gift(stub.id(p_from), stub.id(p_to), p_amount);
  PERFORM set_config('request.jwt.claim.sub', '', true); RETURN v;
END $$;
CREATE FUNCTION stub.ungift(p_gift uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', stub.id('admin')::text, true); PERFORM public.admin_reverse_gift(p_gift, stub.id('admin'));
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;
-- A number below p_n that depends only on the movement, so two databases make the same choices.
CREATE FUNCTION stub.pick(p_i integer, p_what text, p_n integer) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT (('x' || substr(md5(p_i || p_what), 1, 7))::bit(28)::integer) % p_n $$;
-- The task of the night. A wallet is revalued once a day, so its key is renamed to let the next night run.
CREATE FUNCTION stub.night() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v integer;
BEGIN
  v := public.revalue_anchored_wallets();
  UPDATE public.ledger_transactions SET idempotency_key = gen_random_uuid()::text WHERE idempotency_key LIKE 'fx_reval:%';
  RETURN v;
END $$;
RESET ROLE;
