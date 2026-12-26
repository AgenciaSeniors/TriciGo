-- 00818: a ride takes one tip from its rider, and sending it again charges nothing (TG-18).
--
-- Why. add_tip charged every call. On a weak connection the answer of a tip that was charged can get
-- lost: the app says that it failed, the person taps again, and the wallet pays twice.
--
-- What. add_tip looks, with the wallet locked, for a tip that this rider already gave on this ride:
--   - with the same amount, it answers with that tip and charges nothing;
--   - with another amount, P0001 with DETAIL tip_already_sent and HINT the amount that was charged.
--     The message says it too: the installed apps show it as it comes. A page of the web that was open
--     from before says that the tip could not be sent, and trying again there charges nothing.
-- The screens offer one tip per ride. The rule lives here, and not in an id that each app would have to
-- send, so it also covers the installed apps, an app that was closed in between, two tabs, and the app
-- and the web at once.
--   - Two calls at once: the second one waits on the wallet row, the first row the function locks (as
--     before), and then reads the tip that the first one committed. If the first one failed, it charges.
--   - Only a tip that is in the ledger counts: riders have an INSERT policy on tips (00295), and a row
--     written that way never charged anything.
--   - A repeat is answered also when the ride went to a dispute in between.
--   - Only the rider, with their own wallet. Before, an admin, or the service key without a session, could
--     charge a rider's wallet with it, and no audit row said so. Nothing calls it that way: the app and
--     the web send the rider's own session.
--
-- The rest of the body is the one of 00386 with the wallet lock of 00421. The migration stops if the live
-- one is any other: nobody has read it for this change, and a CREATE OR REPLACE would drop what it has.
--
-- one_tip_per_ride() tells the app and the web that the rule is here. Without it they do not send again a
-- tip whose answer was lost: it could be charged twice. With it they can, so a lost answer does not leave
-- the rider without a tip. It says yes only to the add_tip of this file: the old body back, or a new one that
-- nobody checked, turn it off. A migration that changes add_tip and keeps the rule writes the new md5 here too.
--
-- Order: before or after the apps and the web that come with it. Before is better: until then a rider whose
-- answer was lost can only check.
-- No table or data changes, no grant of add_tip changes, and it can be applied again.
-- Rehearsal: supabase/tests/00818/run.sh. Rollback: the body of 00386 with the FOR UPDATE of 00421;
-- one_tip_per_ride() then answers false by itself.

DO $guard$
DECLARE
  v_body text;
BEGIN
  SELECT replace(prosrc, chr(13), '') INTO v_body
    FROM pg_proc WHERE oid = to_regprocedure('public.add_tip(uuid,uuid,integer)');
  IF v_body IS NULL THEN
    RAISE EXCEPTION '00818: public.add_tip(uuid,uuid,integer) does not exist';
  END IF;
  IF md5(v_body) NOT IN ('a333a27a81c5d1d898a0092b518d9112', '5db05ffeb1da08c7c0e5237b3d0e241a') THEN
    RAISE EXCEPTION '00818: the live add_tip is not the one this was written on (md5 %, % characters). Bring what it has into this file first.',
      md5(v_body), length(v_body);
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.add_tip(p_ride_id uuid, p_from_user_id uuid, p_amount integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride RECORD; v_driver_user_id UUID;
  v_from_account_id UUID; v_driver_account_id UUID;
  v_tip_id UUID; v_txn_id UUID;
  v_sent tips;
BEGIN
  -- 00818: nobody else, an admin included.
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_from_user_id THEN
    RAISE EXCEPTION 'Forbidden: can only tip from your own wallet';
  END IF;

  SELECT id INTO v_from_account_id FROM wallet_accounts
    WHERE user_id = p_from_user_id AND account_type = 'customer_cash'
    FOR UPDATE;
  IF v_from_account_id IS NULL THEN RAISE EXCEPTION 'Customer wallet not found'; END IF;

  -- 00818: one tip per ride. It is a statement of its own, after the lock: it sees the tip of the call
  -- that this one waited for.
  SELECT t.* INTO v_sent
    FROM tips t
    JOIN ledger_transactions l
      ON l.idempotency_key = 'tip:' || t.id AND l.reference_type = 'tip' AND l.reference_id = t.id
   WHERE t.ride_id = p_ride_id AND t.from_user_id = p_from_user_id
   ORDER BY t.created_at DESC
   LIMIT 1;
  IF FOUND THEN
    IF v_sent.amount IS DISTINCT FROM p_amount THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = format('Este viaje ya tiene tu propina de %s TriciCoin. No te cobramos otra.', v_sent.amount),
        DETAIL  = 'tip_already_sent',
        HINT    = v_sent.amount::text;
    END IF;
    RETURN v_sent.id;
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id AND status = 'completed';
  IF v_ride IS NULL THEN RAISE EXCEPTION 'Ride not found or not completed'; END IF;

  IF v_ride.customer_id IS DISTINCT FROM p_from_user_id THEN
    RAISE EXCEPTION 'Forbidden: only the rider can tip on this ride';
  END IF;

  SELECT user_id INTO v_driver_user_id FROM driver_profiles WHERE id = v_ride.driver_id;
  IF v_driver_user_id IS NULL THEN RAISE EXCEPTION 'Driver not found'; END IF;

  IF (SELECT balance FROM wallet_accounts WHERE id = v_from_account_id) < p_amount THEN
    RAISE EXCEPTION 'Insufficient balance for tip';
  END IF;

  -- 00386: credit the LIVE driver wallet (tricicoin), not the dead driver_cash.
  SELECT id INTO v_driver_account_id FROM wallet_accounts
    WHERE user_id = v_driver_user_id AND account_type = 'tricicoin';
  IF v_driver_account_id IS NULL THEN
    INSERT INTO wallet_accounts (user_id, account_type, balance, held_balance, currency, is_active)
    VALUES (v_driver_user_id, 'tricicoin', 0, 0, 'TRC', true)
    RETURNING id INTO v_driver_account_id;
  END IF;

  INSERT INTO tips (ride_id, from_user_id, to_driver_id, amount)
  VALUES (p_ride_id, p_from_user_id, v_driver_user_id, p_amount)
  RETURNING id INTO v_tip_id;

  UPDATE rides SET tip_amount = COALESCE(tip_amount, 0) + p_amount WHERE id = p_ride_id;

  INSERT INTO ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, created_by)
  VALUES ('tip:' || v_tip_id, 'adjustment', 'posted', 'tip', v_tip_id,
          'Propina viaje #' || LEFT(p_ride_id::TEXT, 8), p_from_user_id)
  RETURNING id INTO v_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_txn_id, v_from_account_id, -p_amount,
          (SELECT balance FROM wallet_accounts WHERE id = v_from_account_id) - p_amount);
  UPDATE wallet_accounts SET balance = balance - p_amount WHERE id = v_from_account_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_txn_id, v_driver_account_id, p_amount,
          (SELECT balance FROM wallet_accounts WHERE id = v_driver_account_id) + p_amount);
  UPDATE wallet_accounts SET balance = balance + p_amount WHERE id = v_driver_account_id;

  RETURN v_tip_id;
END;
$function$;

COMMENT ON FUNCTION public.add_tip(uuid, uuid, integer) IS
  '00818: one tip per ride and rider, 100% to the driver. Sent again it answers with the same tip and charges nothing; with another amount it raises tip_already_sent, and HINT carries what was charged.';

CREATE OR REPLACE FUNCTION public.one_tip_per_ride()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
     WHERE oid = pg_catalog.to_regprocedure('public.add_tip(uuid,uuid,integer)')
       AND pg_catalog.md5(pg_catalog.replace(prosrc, pg_catalog.chr(13), '')) = '5db05ffeb1da08c7c0e5237b3d0e241a');
$function$;

REVOKE ALL ON FUNCTION public.one_tip_per_ride() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.one_tip_per_ride() TO authenticated, service_role;

COMMENT ON FUNCTION public.one_tip_per_ride() IS
  '00818: whether add_tip takes one tip per ride, so that sending one again charges nothing. The apps and the web ask it after a lost answer. It knows add_tip by its md5: whoever changes one changes both.';

DO $check$
DECLARE
  v_fn regprocedure := 'public.add_tip(uuid,uuid,integer)'::regprocedure;
  v_says regprocedure := 'public.one_tip_per_ride()'::regprocedure;
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) IS DISTINCT FROM '5db05ffeb1da08c7c0e5237b3d0e241a' OR NOT prosecdef
             OR proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] FROM pg_proc WHERE oid = v_fn) THEN
    RAISE EXCEPTION '00818: add_tip did not end as this file writes it';
  END IF;
  -- Another add_tip would make the call of the apps ambiguous, or charge past this rule.
  IF (SELECT count(*) FROM pg_proc WHERE proname = 'add_tip' AND pronamespace = 'public'::regnamespace) <> 1 THEN
    RAISE EXCEPTION '00818: there is more than one public.add_tip';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00818: add_tip has the wrong grants';
  END IF;
  IF public.one_tip_per_ride() IS NOT TRUE OR (SELECT prosecdef FROM pg_proc WHERE oid = v_says)
     OR has_function_privilege('anon', v_says, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_says, 'EXECUTE') THEN
    RAISE EXCEPTION '00818: one_tip_per_ride does not say what it has to, or to whom';
  END IF;
END
$check$;
