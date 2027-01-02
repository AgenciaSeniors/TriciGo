-- 00887: a login code that Digits could not deliver goes out again through the other provider (TG-152)
--
-- WHY. Digits accepts a code and says some 20 seconds later that it could not deliver it (00869). On
-- 2027-01-02 that happened to the four codes of the morning: one person asked again, got it through D7
-- and came in; the others did not ask and did not come in. process-digits-dlr now sends that same code
-- through the other provider by itself.
--
-- WHAT
--   A. otp_codes.rescued_from: the provider that could not deliver the code. Null: nobody rescued it.
--   B. claim_login_code_rescue(message id): gives the code to whoever calls first, and only once for
--      each code. It has to be of an SMS of Digits that carried a login code and is un_delivered
--      (only a signed receipt writes that), and the code has to be alive, with no later code of the
--      number, not used and with attempts left. raw_dlr.code, which _shared/digits.ts writes, says
--      which code the SMS carried and the expiry its send gave it. Every send moves that expiry before
--      it goes out, so a different one means that a later SMS has started and no other is needed. With
--      less than five minutes left it is too late to send it.
--   C. record_login_code_rescue(message id, outcome, provider): what happened, in raw_dlr.rescue of the
--      SMS that failed (the row of otp_codes goes away in two hours), and in sent_through.
--
-- The limits of money (the day of the number, the pause switch, the credit of D7) are in
-- _shared/login-code-rescue.ts.
--
-- ORDER: any. Before this the receipt is stored as today and nothing is sent again; an SMS that
-- send-sms-otp sent before its deploy does not say its code, and is not rescued either.
-- TO GO BACK: deploy the process-digits-dlr of before.
--
-- Needs 00869 and 00881. Rehearsal: supabase/tests/00887/run.sh

-- ── A. Who could not deliver the code ─────────────────────────────────────────────────
-- Nullable and with no default: it does not rewrite the table. If a login has it for more than two
-- seconds the migration stops, and can be run again.
SET lock_timeout = '2s';
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS rescued_from text;
RESET lock_timeout;
COMMENT ON COLUMN public.otp_codes.rescued_from IS
  '00887: the provider that said it could not deliver this code, which was then given to another one. Once for each code. Null: not rescued.';

-- ── B. Whose turn it is ───────────────────────────────────────────────────────────────
-- SECURITY INVOKER on purpose, as apply_digits_sms_receipt: only the service role calls it.
CREATE OR REPLACE FUNCTION public.claim_login_code_rescue(p_message_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_sms  record;
  v_code record;
BEGIN
  SELECT d.recipient, (d.raw_dlr #>> '{code,id}')::uuid AS code_id, (d.raw_dlr #>> '{code,expires_at}')::timestamptz AS expires_at
    INTO v_sms
    FROM public.sms_deliveries d
   WHERE d.request_id = p_message_id AND d.provider = 'digits' AND d.status = 'un_delivered'
     AND d.raw_dlr ->> 'event_type' = 'otp';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_a_failed_code');
  END IF;

  -- Two receipts at once, or a receipt and a resend: the second waits for the row and looks at it again.
  UPDATE public.otp_codes c
     SET rescued_from = 'digits'
   WHERE c.id = v_sms.code_id AND c.phone = v_sms.recipient AND c.expires_at = v_sms.expires_at
     AND c.rescued_from IS NULL AND c.verified_at IS NULL AND c.attempts < 5
     AND c.expires_at > now() + interval '5 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.otp_codes n WHERE n.phone = c.phone AND n.created_at > c.created_at)
  RETURNING c.phone, c.code, c.expires_at INTO v_code;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_this_code');
  END IF;

  UPDATE public.sms_deliveries d
     SET raw_dlr = d.raw_dlr || jsonb_build_object('rescue', jsonb_build_object('outcome', 'claimed', 'at', now()))
   WHERE d.request_id = p_message_id;
  RETURN jsonb_build_object('claimed', true, 'phone', v_code.phone, 'code', v_code.code, 'expires_at', v_code.expires_at);
END;
$function$;

COMMENT ON FUNCTION public.claim_login_code_rescue(text) IS
  '00887: the login code that this failed SMS of Digits carried, to send it again through another provider. Once for each code, and only if it is the last one of its number, alive, not used and with no later SMS. Answers {claimed, phone, code, expires_at} or {claimed: false, reason}. Called by process-digits-dlr with the service role.';

-- ── C. What happened ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.record_login_code_rescue(p_message_id text, p_outcome text, p_provider text DEFAULT NULL)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- Not if the person asked again meanwhile: that send writes who took it.
  UPDATE public.otp_codes c
     SET sent_through = p_provider
    FROM public.sms_deliveries d
   WHERE p_outcome = 'sent' AND d.request_id = p_message_id
     AND c.id = (d.raw_dlr #>> '{code,id}')::uuid AND c.expires_at = (d.raw_dlr #>> '{code,expires_at}')::timestamptz;
  UPDATE public.sms_deliveries d
     SET raw_dlr = d.raw_dlr || jsonb_build_object('rescue', jsonb_build_object('outcome', p_outcome, 'provider', p_provider, 'at', now()))
   WHERE d.request_id = p_message_id AND d.raw_dlr ? 'rescue';
$function$;

COMMENT ON FUNCTION public.record_login_code_rescue(text, text, text) IS
  '00887: what happened with a code that claim_login_code_rescue gave: raw_dlr.rescue of the SMS that failed and, when it was sent, sent_through of the code. Called by process-digits-dlr with the service role.';

REVOKE ALL ON FUNCTION public.claim_login_code_rescue(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_login_code_rescue(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_login_code_rescue(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_login_code_rescue(text, text, text) TO service_role;

-- ── Checks: the migration fails if something is not as it says ────────────────────────
DO $assert$
DECLARE
  v_fn   text;
  v_got  text[];
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.claim_login_code_rescue(text)', 'public.record_login_code_rescue(text,text,text)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00887: a client can execute %', v_fn;
    END IF;
    IF NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00887: service_role cannot execute %', v_fn;
    END IF;
    IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00887: % must not be SECURITY DEFINER', v_fn;
    END IF;
  END LOOP;

  -- Creating a plpgsql function does not run its body: run both on the real tables, as the webhook does.
  BEGIN
    PERFORM set_config('role', 'service_role', true);
    INSERT INTO public.otp_codes (id, phone, code, expires_at)
    VALUES ('00000000-0000-4000-8000-000000000887', '00887-selftest', '000000', '2100-01-01T00:00:00Z');
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, raw_dlr)
    VALUES ('00887-selftest', '00887-selftest', 'digits', 'un_delivered',
            '{"event_type": "otp", "code": {"id": "00000000-0000-4000-8000-000000000887", "expires_at": "2100-01-01T00:00:00.000Z"}}');
    v_got := ARRAY[public.claim_login_code_rescue('00887-selftest') ->> 'code', public.claim_login_code_rescue('00887-selftest') ->> 'reason'];
    PERFORM public.record_login_code_rescue('00887-selftest', 'sent', 'd7');
    SELECT v_got || c.sent_through || (d.raw_dlr #>> '{rescue,outcome}') INTO v_got
      FROM public.otp_codes c, public.sms_deliveries d WHERE c.phone = '00887-selftest' AND d.request_id = '00887-selftest';
    RAISE EXCEPTION USING ERRCODE = 'P0887', MESSAGE = '00887: self-test done';
  EXCEPTION WHEN SQLSTATE 'P0887' THEN
    IF v_got IS DISTINCT FROM ARRAY['000000', 'not_this_code', 'd7', 'sent'] THEN
      RAISE EXCEPTION '00887: the rescue answered %', v_got;
    END IF;
  END;
END
$assert$;
