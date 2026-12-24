-- What tests.sql and the two-session checks of run.sh share: the people, and a call made as each of them.
CREATE FUNCTION rehearsal.ok(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, p_got));
  END IF;
END $f$;

-- Runs p_sql as p_uid and returns its value, or 'ERR <message>'.
CREATE FUNCTION rehearsal.as_user(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  SET LOCAL ROLE authenticated;
  EXECUTE p_sql INTO v;
  RESET ROLE;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERR ' || SQLERRM;
END $f$;

CREATE FUNCTION rehearsal.uid(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$
  SELECT ('a0000000-0000-4000-8000-00000000000' || CASE p WHEN 'ana' THEN '1' WHEN 'beto' THEN '2'
    WHEN 'carla' THEN '3' WHEN 'dani' THEN 'd' WHEN 'eva' THEN 'e' WHEN 'admin' THEN 'a' END)::uuid;
$f$;

-- p_from sends p_amount to p_to with p_key (NULL: without a key). p_as: who calls (the sender).
CREATE FUNCTION rehearsal.gift(p_from text, p_to text, p_amount int, p_key text, p_as text DEFAULT NULL)
RETURNS text LANGUAGE sql AS $f$
  SELECT rehearsal.as_user(rehearsal.uid(coalesce(p_as, p_from)),
    format('SELECT public.send_gift(%L, %L, %s, NULL, NULL, %L)', rehearsal.uid(p_from), rehearsal.uid(p_to), p_amount, p_key));
$f$;
CREATE FUNCTION rehearsal.balance(p text, p_type public.wallet_account_type DEFAULT 'customer_cash') RETURNS text
LANGUAGE sql AS $f$
  SELECT coalesce((SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.uid(p) AND account_type = p_type), 0)::text;
$f$;
CREATE FUNCTION rehearsal.key_of(p_transfer text) RETURNS text LANGUAGE sql AS $f$
  SELECT lt.idempotency_key FROM public.wallet_transfers wt JOIN public.ledger_transactions lt ON lt.id = wt.transaction_id
  WHERE wt.id::text = p_transfer;
$f$;
CREATE FUNCTION rehearsal.sender_of(p_transfer text) RETURNS uuid LANGUAGE sql AS $f$
  SELECT from_user_id FROM public.wallet_transfers WHERE id::text = p_transfer;
$f$;
-- Everything so far was made an hour ago, out of the 10-second rule.
CREATE FUNCTION rehearsal.an_hour_later() RETURNS void LANGUAGE sql AS $f$
  UPDATE public.wallet_transfers SET created_at = created_at - interval '1 hour';
$f$;
-- A gift as the body before 00828 stored it: the bare key.
CREATE FUNCTION rehearsal.old_gift(p_from text, p_to text, p_amount int, p_key text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_txn uuid; v_id uuid;
BEGIN
  INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type, description, metadata, created_by)
  VALUES (p_key, 'transfer_out', 'posted', 'wallet_transfer', 'Regalo', '{"kind": "gift"}', rehearsal.uid(p_from)) RETURNING id INTO v_txn;
  UPDATE public.wallet_accounts SET balance = balance - p_amount WHERE user_id = rehearsal.uid(p_from) AND account_type = 'customer_cash';
  UPDATE public.wallet_accounts SET balance = balance + p_amount WHERE user_id = rehearsal.uid(p_to) AND account_type = 'customer_cash';
  INSERT INTO public.wallet_transfers (from_user_id, to_user_id, amount, transaction_id, kind, created_at)
  VALUES (rehearsal.uid(p_from), rehearsal.uid(p_to), p_amount, v_txn, 'gift', now() - interval '1 minute') RETURNING id INTO v_id;
  RETURN v_id::text;
END $f$;
CREATE FUNCTION rehearsal.fresh() RETURNS void LANGUAGE sql AS $f$
  TRUNCATE public.ledger_entries, public.wallet_transfers, public.ledger_transactions, public.wallet_accounts,
    public.driver_profiles, public.rate_limits, public.admin_actions, public.users;
  INSERT INTO public.users (id, role, full_name) VALUES (rehearsal.uid('ana'), 'customer', 'Ana'), (rehearsal.uid('beto'), 'customer', 'Beto'),
    (rehearsal.uid('carla'), 'customer', 'Carla'), (rehearsal.uid('dani'), 'driver', 'Dani'), (rehearsal.uid('eva'), 'driver', 'Eva'),
    (rehearsal.uid('admin'), 'admin', 'Admin');
  INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES (rehearsal.uid('ana'), 'customer_cash', 10000),
    (rehearsal.uid('beto'), 'customer_cash', 10000), (rehearsal.uid('carla'), 'customer_cash', 0);
  INSERT INTO public.driver_profiles (user_id, grace_trips_remaining, quota_blocked) VALUES (rehearsal.uid('dani'), 2, true), (rehearsal.uid('eva'), 2, true);
$f$;
