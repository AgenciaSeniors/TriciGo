-- What the checks of recharges/ do, over ../scaffold.sql.
SET client_min_messages = warning;
SET ROLE postgres;
CREATE FUNCTION stub.wallet(p_user text, p_balance integer DEFAULT 0, p_unbacked integer DEFAULT 0, p_type text DEFAULT 'customer_cash') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.wallet_accounts (user_id, account_type, balance, unbacked_cup, anchor_usd_cents)
  VALUES (stub.id(p_user), p_type::public.wallet_account_type, p_balance, p_unbacked, (p_balance - p_unbacked) / 1000.0 * 100) $$;
-- A recharge that waits for its paid notice. p_usd at 1000 CUP.
CREATE FUNCTION stub.recharge(p_name text, p_user text, p_usd integer, p_type text DEFAULT 'customer') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.payment_intents (id, user_id, amount_usd, amount_cup, exchange_rate, status, payment_provider, intent_type, recharge_type, stripe_payment_intent_id, created_at)
  VALUES (stub.id(p_name), stub.id(p_user), p_usd, p_usd * 1000, 1000, 'pending', 'netopia', 'recharge', p_type, p_name, clock_timestamp()) $$;
CREATE FUNCTION stub.paid(p_name text) RETURNS uuid LANGUAGE sql AS $$ SELECT public.process_recharge_payment(stub.id(p_name), '{"amount": null}') $$;
CREATE FUNCTION stub.returned(p_name text) RETURNS uuid LANGUAGE sql AS $$ SELECT public.process_recharge_refund(stub.id(p_name), '{}') $$;
-- A ride paid from the balance: the trigger takes it from the promotions first, and the rest at the rate of now.
CREATE FUNCTION stub.spend(p_user text, p_cup integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_txn uuid; v_wallet record;
BEGIN
  SELECT id, balance INTO STRICT v_wallet FROM public.wallet_accounts WHERE user_id = stub.id(p_user);
  INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (gen_random_uuid()::text, 'ride_payment', 'posted') RETURNING id INTO v_txn;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES (v_txn, v_wallet.id, -p_cup, v_wallet.balance - p_cup);
  UPDATE public.wallet_accounts SET balance = balance - p_cup WHERE id = v_wallet.id;
END $$;
CREATE FUNCTION stub.balance(p_user text) RETURNS integer LANGUAGE sql AS $$ SELECT balance FROM public.wallet_accounts WHERE user_id = stub.id(p_user) AND account_type = 'customer_cash' $$;
-- A person who recharged, spent all but p_left, and had that recharge returned.
CREATE FUNCTION stub.owes(p_user text, p_name text, p_usd integer, p_left integer DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.wallet_accounts WHERE user_id = stub.id(p_user)) THEN PERFORM stub.wallet(p_user); END IF;
  PERFORM stub.recharge(p_name, p_user, p_usd); PERFORM stub.paid(p_name);
  PERFORM stub.spend(p_user, stub.balance(p_user) - p_left); PERFORM stub.returned(p_name);
END $$;
RESET ROLE;
