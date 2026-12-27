-- 00869: the delivery receipts of Digits Cloud (TG-152)
--
-- Digits has been the main SMS provider since 2026-12-25, and its rows of sms_deliveries stay 'sent'
-- for ever: whether a text arrived is only known when the person types the code. This stores the
-- status their webhook reports (Edge Function process-digits-dlr).
--
-- WHAT IT DOES
--   A. apply_digits_sms_receipt(message id, status, date, receipt): one transaction that locks the
--      row, decides and writes. Digits may send receipts twice or out of order, and says which one
--      counts: the one with the latest date. With the same date, or with none, the scale of 00810
--      decides, so a repeated receipt changes nothing. Their dates carry seven decimals and a
--      timestamptz keeps six, so the date is compared as text: UTC with nine decimals, always the
--      same length. The webhook writes it so; one in any other shape counts as no date.
--   B. check_sms_delivery_rate (00566) counts un_delivered in a row, whoever sent them. Its e-mail
--      said D7 in every case: now it names the provider of those failures.
--
-- HOW THEIR STATUS IS STORED
--   1 sent to a route -> sent (not every route confirms: it can end there)
--   2 delivered, 4 code verified on their platform -> delivered
--   3 refused by the carrier (charged), 6 returned (not charged) -> un_delivered. The same status, so
--     the watchdog sees a route that refuses everything; raw_dlr says which of the two.
--   0 pending and 5 expired are never reported. Any other number changes nothing ('ignored').
--
-- A message with no row is answered 'no_row' and nothing is created. The webhook knows by the reference
-- of the send whether its row is still to come, and then asks Digits for the receipt again; the
-- acceptance text of a guest ride never leaves a row (its phone is not kept).
--
-- ORDER: this first, then process-digits-dlr, then the address and the secret in their portal. In any
-- other order receipts are refused with a 5xx and nothing breaks.
-- TO GO BACK: remove the address in the portal of Digits. The rows go back to staying 'sent'.
--
-- Needs 00810 (_d7_receipt_rank). Rehearsal: supabase/tests/00869/run.sh

SET lock_timeout = '5s';

DO $guard$
BEGIN
  IF (SELECT md5(replace(p.prosrc, chr(13), '')) FROM pg_proc p WHERE p.oid = to_regprocedure('public.check_sms_delivery_rate()'))
     NOT IN ('b4a1e7798ef2ad6b78c2722591b2137a', '1bb588d9c53255fc52b9623f0ebaea5f') THEN
    RAISE EXCEPTION '00869: check_sms_delivery_rate is not the body this migration was written against';
  END IF;
END
$guard$;

-- ── A. One receipt ────────────────────────────────────────────────────────────────────
-- SECURITY INVOKER on purpose, as apply_d7_sms_receipt: only the service role calls it.
CREATE OR REPLACE FUNCTION public.apply_digits_sms_receipt(p_message_id text, p_status integer, p_date text, p_receipt jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_new      text := CASE p_status WHEN 1 THEN 'sent' WHEN 2 THEN 'delivered' WHEN 4 THEN 'delivered'
                                   WHEN 3 THEN 'un_delivered' WHEN 6 THEN 'un_delivered' END;
  v_status   text;
  v_provider text;
  v_date     text COLLATE "C" := substring(p_date FROM '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z$');
  v_last     text COLLATE "C";
  v_higher   boolean;
BEGIN
  IF v_new IS NULL THEN
    RETURN jsonb_build_object('outcome', 'ignored');
  END IF;

  -- From here to the commit no other receipt of this message can decide with what this one changes.
  SELECT d.status, d.provider, d.raw_dlr #>> '{receipt,date}' INTO v_status, v_provider, v_last
    FROM public.sms_deliveries d
   WHERE d.request_id = p_message_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'no_row');
  END IF;
  IF v_provider <> 'digits' THEN
    RETURN jsonb_build_object('outcome', 'other_provider', 'status', v_status);
  END IF;

  v_higher := public._d7_receipt_rank(v_new) > COALESCE(public._d7_receipt_rank(v_status), 0);
  IF v_date > v_last OR (v_last IS NULL AND (v_date IS NOT NULL OR v_higher))
     OR ((v_date IS NULL OR v_date = v_last) AND v_higher) THEN
    UPDATE public.sms_deliveries d
       SET status        = v_new,
           delivered_at  = CASE WHEN v_new = 'delivered' THEN COALESCE(d.delivered_at, now()) END,
           last_event_at = GREATEST(d.last_event_at, now()),
           -- What the send recorded stays, and the date of the receipt is the one it was compared with.
           raw_dlr       = COALESCE(d.raw_dlr, '{}'::jsonb)
                           || jsonb_build_object('receipt', p_receipt || jsonb_build_object('date', COALESCE(v_date, v_last)))
     WHERE d.request_id = p_message_id;
    RETURN jsonb_build_object('outcome', CASE WHEN v_new = v_status THEN 'kept' ELSE 'advanced' END, 'status', v_new);
  END IF;

  UPDATE public.sms_deliveries d SET last_event_at = GREATEST(d.last_event_at, now()) WHERE d.request_id = p_message_id;
  RETURN jsonb_build_object('outcome', 'kept', 'status', v_status);
END;
$function$;

COMMENT ON FUNCTION public.apply_digits_sms_receipt(text, integer, text, jsonb) IS
  '00869: stores one delivery receipt of Digits Cloud with the row locked. The latest date wins; with the same date, the scale of 00810. Answers {outcome, status}: advanced, kept, ignored (a status with no meaning here), no_row or other_provider. Called by process-digits-dlr with the service role.';

REVOKE ALL ON FUNCTION public.apply_digits_sms_receipt(text, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_digits_sms_receipt(text, integer, text, jsonb) TO service_role;

-- ── B. The e-mail of a route that does not deliver names who sends ─────────────────────
DO $patch$
DECLARE
  -- Without the carriage returns of a file pasted from Windows, here and in the texts below.
  v_def  text := replace(pg_get_functiondef('public.check_sms_delivery_rate()'::regprocedure), chr(13), '');
  v_swap text[];
BEGIN
  IF position('00869' IN v_def) > 0 THEN RETURN; END IF;
  FOREACH v_swap SLICE 1 IN ARRAY ARRAY[
    [$a$  v_req_ids       text;$a$, $b$  v_req_ids       text;
  v_quien         text;  -- 00869: who sent the failures: D7, Digits Cloud or both$b$],
    [$a$    SELECT sd.status, sd.recipient, sd.sent_at, sd.request_id,$a$, $b$    SELECT sd.status, sd.recipient, sd.sent_at, sd.request_id, sd.provider,$b$],
    [$a$                   FILTER (WHERE f.rn <= 3)
    INTO v_racha, v_destinatarios, v_primer_fallo, v_req_ids$a$, $b$                   FILTER (WHERE f.rn <= 3),
         string_agg(DISTINCT CASE f.provider WHEN 'digits' THEN 'Digits Cloud' ELSE 'D7' END, ' y ')
    INTO v_racha, v_destinatarios, v_primer_fallo, v_req_ids, v_quien$b$],
    [$a$'<p>D7 está <b>aceptando</b> los mensajes (HTTP 200) pero el operador devuelve '$a$, $b$'<p>' || COALESCE(v_quien, 'El proveedor') || ' está <b>aceptando</b> los mensajes, pero vuelven como '$b$],
    [$a$'sale bien. Abrir ticket en <code>app.d7networks.com</code> pidiendo el motivo del '$a$, $b$'sale bien. Abrir ticket con ' || COALESCE(v_quien, 'el proveedor') || ' pidiendo el motivo del '$b$],
    [$a$'<p>Ojo: <b>cada intento se cobra igual</b> (~$0.07 a Cuba) aunque no se entregue.</p>'$a$, $b$'<p>Ojo: un intento que no llega <b>puede cobrarse igual</b>.</p>'$b$]
  ] LOOP
    v_swap := ARRAY[replace(v_swap[1], chr(13), ''), replace(v_swap[2], chr(13), '')];
    IF (length(v_def) - length(replace(v_def, v_swap[1], ''))) <> length(v_swap[1]) THEN
      RAISE EXCEPTION '00869: this text is not in check_sms_delivery_rate exactly once: %', v_swap[1];
    END IF;
    v_def := replace(v_def, v_swap[1], v_swap[2]);
  END LOOP;
  EXECUTE v_def;
END
$patch$;

-- ── Checks: the migration fails if something is not as it says ────────────────────────
DO $assert$
DECLARE
  c_fn      constant text := 'public.apply_digits_sms_receipt(text,integer,text,jsonb)';
  v_answers text[];
BEGIN
  IF has_function_privilege('anon', c_fn, 'EXECUTE') OR has_function_privilege('authenticated', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00869: a client can execute %', c_fn;
  END IF;
  IF NOT has_function_privilege('service_role', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00869: service_role cannot execute %', c_fn;
  END IF;
  IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = c_fn::regprocedure) THEN
    RAISE EXCEPTION '00869: % must not be SECURITY DEFINER', c_fn;
  END IF;
  IF (SELECT md5(replace(p.prosrc, chr(13), '')) FROM pg_proc p WHERE p.oid = 'public.check_sms_delivery_rate()'::regprocedure) <> '1bb588d9c53255fc52b9623f0ebaea5f' THEN
    RAISE EXCEPTION '00869: check_sms_delivery_rate did not end as expected: %',
      (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = 'public.check_sms_delivery_rate()'::regprocedure);
  END IF;
  IF has_function_privilege('anon', 'public.check_sms_delivery_rate()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_sms_delivery_rate()', 'EXECUTE') THEN
    RAISE EXCEPTION '00869: a client can execute check_sms_delivery_rate';
  END IF;

  -- Creating a plpgsql function does not run its body: run it on the real table, as the webhook does.
  BEGIN
    PERFORM set_config('role', 'service_role', true);
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status) VALUES ('00869-selftest', '', 'digits', 'sent');
    SELECT array_agg(public.apply_digits_sms_receipt(s.id, s.st, s.at, '{}') ->> 'outcome' ORDER BY s.n) INTO v_answers
      FROM (VALUES (1, '00869-selftest', 2, '2026-12-26T19:00:02.123456200Z'), (2, '00869-selftest', 1, '2026-12-26T19:00:02.123456100Z'),
                   (3, '00869-selftest', 5, '2026-12-26T19:00:03.000000000Z'), (4, '00869-nobody', 2, '2026-12-26T19:00:02.000000000Z')) AS s(n, id, st, at);
    RAISE EXCEPTION USING ERRCODE = 'P0869', MESSAGE = '00869: self-test done';
  EXCEPTION WHEN SQLSTATE 'P0869' THEN
    IF v_answers IS DISTINCT FROM ARRAY['advanced', 'kept', 'ignored', 'no_row'] THEN
      RAISE EXCEPTION '00869: apply_digits_sms_receipt answered %', v_answers;
    END IF;
  END;
END
$assert$;

RESET lock_timeout;
