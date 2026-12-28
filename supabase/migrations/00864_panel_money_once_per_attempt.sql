-- 00864: an adjustment, a gift or a refund of the panel sent twice moves the money once (TG-500).
--
-- Why. A browser sends a POST again by itself when an open connection breaks, and a person who gets no
-- answer presses the button again. admin_adjust_wallet, admin_send_gift and admin_refund_ride_commission
-- take every call as a new one, so the money moves twice, with two rows in the ledger, the USD anchor moved
-- twice and two rows in admin_actions. The panel cannot take back a gift of the platform.
--
-- What. The same three operations with an id per attempt, which the panel makes when the window opens:
--   admin_adjust_wallet_keyed, admin_send_gift_keyed and admin_refund_ride_commission_keyed.
--   - The first call with an id does the operation, with the function of today, and keeps its answer in
--     admin_money_receipts, all in one transaction. If the operation fails, nothing is kept: the same id
--     can be used again, with the data corrected.
--   - Any other call with that id moves nothing. If it asks for the same thing and comes from the same
--     admin, it gets the answer of the first one, marked as repeated. If not (another amount, person, wallet, reason or ride,
--     another operation or another admin), P0001 with DETAIL money_key_reused, and the message says what
--     was done.
--   - Two calls at once: the second waits on the primary key until the first one ends, and then gets its
--     answer, or does the operation if the first one failed.
--   - Who asks is the admin of the session. A client does not say it.
--
-- The three functions of today are not touched: a panel that was open from before, and SQL, keep working as
-- until now, without this protection. The migration stops if one of the three is not the one this was
-- rehearsed with: the live bodies of 2026-10-26 for the first two (the first also as 00468 has it, which
-- differs only in comments) and 00211 with the patch of 00421 for the third.
--
-- Not changed: two refunds of the same ride with different ids are still two refunds.
--
-- The operators' family (00668, 00671, 00672, 00673) checks by name that no money function is open to them.
-- Its next migration has to add these four names to that list.
--
-- Order: before the panel that sends the id. A panel that arrives first uses the functions of today.
-- No data changes, and it can be applied again. Rehearsal: supabase/tests/00864/run.sh.
-- Rollback: drop the three _keyed functions and _admin_money_claim. Keep the table: it is the only record of
-- which ids already moved money.

DO $guard$
DECLARE
  v record;
  v_body text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.admin_adjust_wallet(uuid,public.wallet_account_type,integer,text,uuid)',
      ARRAY['7cb352514d16b3c341197f5c1f165f19', '578b78a7f13bbc5e4997a9cca41e681a']),
    ('public.admin_send_gift(uuid,integer,text,uuid)', ARRAY['8aac30f1c704121c8f7152b2f310f7ec']),
    ('public.admin_refund_ride_commission(uuid,uuid,text)', ARRAY['b5a14f017d8122646ef159b9a3470199'])
  ) AS f(signature, known) LOOP
    SELECT replace(prosrc, chr(13), '') INTO v_body FROM pg_proc WHERE oid = to_regprocedure(v.signature);
    IF v_body IS NULL THEN
      RAISE EXCEPTION '00864: % does not exist', v.signature;
    END IF;
    IF md5(v_body) <> ALL (v.known) THEN
      RAISE EXCEPTION '00864: the live % is not the one this was rehearsed with (md5 %, % characters). Read what changed first.',
        v.signature, md5(v_body), length(v_body);
    END IF;
  END LOOP;
END
$guard$;

CREATE TABLE IF NOT EXISTS public.admin_money_receipts (
  request_id uuid        PRIMARY KEY,
  admin_id   uuid        NOT NULL,
  operation  text        NOT NULL,
  asked      jsonb       NOT NULL,
  answer     jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.admin_money_receipts IS
  '00864: one row per money operation of the panel that was sent with an id: who asked, what for, and the answer. Only the _keyed functions write it. Never expires. No foreign keys: a receipt outlives its admin (TG-500).';

ALTER TABLE public.admin_money_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_money_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.admin_money_receipts TO service_role;

-- NULL: this call is the first with that id, and has to do the operation and save its answer.
-- Not NULL: the answer of the first one, with "repeated": true.
CREATE OR REPLACE FUNCTION public._admin_money_claim(p_request_id uuid, p_operation text, p_asked jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_admin uuid := auth.uid();
  v_first public.admin_money_receipts;
BEGIN
  IF v_admin IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador puede mover saldo.',
      DETAIL = 'not_admin';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Falta la clave de este movimiento. Recarga la página y vuelve a intentarlo.',
      DETAIL = 'money_key_missing';
  END IF;

  INSERT INTO public.admin_money_receipts (request_id, admin_id, operation, asked)
  VALUES (p_request_id, v_admin, p_operation, p_asked)
  ON CONFLICT (request_id) DO NOTHING;
  IF FOUND THEN
    RETURN NULL;
  END IF;

  -- A statement of its own: it sees what the call that this one waited for committed.
  SELECT * INTO v_first FROM public.admin_money_receipts WHERE request_id = p_request_id;
  IF v_first.answer IS NOT NULL
     AND (v_first.admin_id, v_first.operation, v_first.asked) = (v_admin, p_operation, p_asked) THEN
    RETURN v_first.answer || '{"repeated": true}';
  END IF;

  RAISE EXCEPTION USING ERRCODE = 'P0001',
    -- The name is written by its owner: only the first one and an initial, so it cannot say anything else.
    MESSAGE = concat_ws(' a ',
        'Este movimiento ya se hizo ('
          || to_char(COALESCE(v_first.answer ->> 'amount_cup', v_first.asked ->> 'amount_cup')::integer, 'FM999,999,999,990')
          || ' CUP',
        (SELECT public._third_party_person_name(u.full_name) FROM public.users u WHERE u.id = (v_first.asked ->> 'user_id')::uuid))
      || '). Cierra la ventana y revisa el saldo antes de hacer otro.',
    DETAIL = 'money_key_reused';
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_adjust_wallet_keyed(
  p_request_id uuid, p_target_user_id uuid, p_account_type public.wallet_account_type, p_amount_cup integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_answer jsonb := public._admin_money_claim(p_request_id, 'adjust_wallet', jsonb_build_object(
    'user_id', p_target_user_id, 'account_type', p_account_type, 'amount_cup', p_amount_cup, 'reason', p_reason));
BEGIN
  IF v_answer IS NULL THEN
    v_answer := public.admin_adjust_wallet(p_target_user_id, p_account_type, p_amount_cup, p_reason, auth.uid());
    UPDATE public.admin_money_receipts SET answer = v_answer WHERE request_id = p_request_id;
  END IF;
  RETURN v_answer;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_send_gift_keyed(
  p_request_id uuid, p_to_user_id uuid, p_amount integer, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_answer jsonb := public._admin_money_claim(p_request_id, 'send_gift', jsonb_build_object(
    'user_id', p_to_user_id, 'amount_cup', p_amount, 'note', p_note));
BEGIN
  IF v_answer IS NULL THEN
    v_answer := jsonb_build_object('transfer_id', public.admin_send_gift(p_to_user_id, p_amount, p_note, auth.uid()));
    UPDATE public.admin_money_receipts SET answer = v_answer WHERE request_id = p_request_id;
  END IF;
  RETURN v_answer;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_refund_ride_commission_keyed(
  p_request_id uuid, p_ride_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_answer jsonb := public._admin_money_claim(p_request_id, 'refund_ride_commission', jsonb_build_object(
    'ride_id', p_ride_id, 'reason', p_reason));
BEGIN
  IF v_answer IS NULL THEN
    v_answer := public.admin_refund_ride_commission(p_ride_id, auth.uid(), p_reason);
    UPDATE public.admin_money_receipts SET answer = v_answer WHERE request_id = p_request_id;
  END IF;
  RETURN v_answer;
END;
$function$;

COMMENT ON FUNCTION public.admin_adjust_wallet_keyed(uuid, uuid, public.wallet_account_type, integer, text) IS
  '00864: admin_adjust_wallet, once per request id. The same request again gets the answer of the first one (TG-500).';
COMMENT ON FUNCTION public.admin_send_gift_keyed(uuid, uuid, integer, text) IS
  '00864: admin_send_gift, once per request id. The same request again gets the answer of the first one (TG-500).';
COMMENT ON FUNCTION public.admin_refund_ride_commission_keyed(uuid, uuid, text) IS
  '00864: admin_refund_ride_commission, once per request id. The same request again gets the answer of the first one (TG-500).';

REVOKE ALL ON FUNCTION public._admin_money_claim(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_adjust_wallet_keyed(uuid, uuid, public.wallet_account_type, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_send_gift_keyed(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_refund_ride_commission_keyed(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_adjust_wallet_keyed(uuid, uuid, public.wallet_account_type, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_send_gift_keyed(uuid, uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_refund_ride_commission_keyed(uuid, uuid, text) TO authenticated;

DO $check$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public._admin_money_claim(uuid,text,jsonb)', false),
    ('public.admin_adjust_wallet_keyed(uuid,uuid,public.wallet_account_type,integer,text)', true),
    ('public.admin_send_gift_keyed(uuid,uuid,integer,text)', true),
    ('public.admin_refund_ride_commission_keyed(uuid,uuid,text)', true)
  ) AS f(signature, for_admins) LOOP
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v.signature::regprocedure) THEN
      RAISE EXCEPTION '00864: % is not SECURITY DEFINER', v.signature;
    END IF;
    IF has_function_privilege('anon', v.signature, 'EXECUTE')
       OR has_function_privilege('authenticated', v.signature, 'EXECUTE') <> v.for_admins THEN
      RAISE EXCEPTION '00864: % has the wrong grants', v.signature;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.admin_money_receipts'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.admin_money_receipts'::regclass)
     OR has_table_privilege('anon', 'public.admin_money_receipts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.admin_money_receipts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION '00864: admin_money_receipts has to stay closed to the clients';
  END IF;
END
$check$;
