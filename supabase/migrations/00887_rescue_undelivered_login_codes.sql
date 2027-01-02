-- 00887: a login code that one provider could not deliver goes out again through the other one (TG-152)
--
-- WHY. Digits accepts a code and says some 20 seconds later that it could not deliver it (00869). On
-- 2027-01-02 that happened to every code of the morning: whoever asked again got it through D7 and came
-- in, and the others did not. The webhook of the receipts now sends that same code through the other
-- provider by itself. It works the same with D7 first and Digits behind it.
--
-- WHAT
--   A. sms_deliveries.code_ref: which code the SMS carried and the expiry its send gave it, never the code
--      itself. Null: not a login code. It has its own column because a receipt of D7 replaces raw_dlr.
--      otp_codes.failed_through: the last provider that said it could not deliver this code.
--   B. claim_login_code_rescue(request id): gives the code to whoever calls first. Its SMS has to have
--      failed (only a receipt writes that), and the code has to be alive, with no later code of the number,
--      not used and with attempts left. Every send moves the expiry of the code before it goes out, so one
--      that is not that of the SMS means that a later SMS has started and no other is needed. With less than
--      five minutes left it is too late. Only the first failure of a code gives it: after the second one
--      there is no provider left that has not failed it. Either way the code says who failed last, and the
--      next SMS that the person asks for tries that one at the end.
--   C. record_login_code_rescue(request id, outcome, provider): what happened, in code_ref.rescue of the
--      SMS that failed (the row of otp_codes goes away in two hours), and in sent_through.
--
-- The limits of money (the day of the number, the pause switch, the credit of D7) are in
-- _shared/login-code-rescue.ts.
--
-- ORDER, not optional: this first, then send-sms-otp, process-digits-dlr and process-sms-dlr. The new
-- send-sms-otp names code_ref when it writes the SMS: without the column the SMS still goes out, but its
-- row, and with it its receipt, is lost. An SMS sent before that deploy is not rescued.
-- TO GO BACK: deploy the functions of before. Nothing here has to be undone.
--
-- Needs 00810 (the scale of the statuses), 00869 and 00881. Rehearsal: supabase/tests/00887/run.sh

-- ── A. What the SMS carried, and who could not deliver it ─────────────────────────────
-- Nullable and with no default: neither rewrites its table. If a login has one for more than two seconds
-- the migration stops, and can be run again.
SET lock_timeout = '2s';
ALTER TABLE public.sms_deliveries ADD COLUMN IF NOT EXISTS code_ref jsonb;
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS failed_through text;
RESET lock_timeout;
COMMENT ON COLUMN public.sms_deliveries.code_ref IS
  '00887: the login code that this SMS carried, {id, expires_at}: its otp_codes row and the expiry that this send gave it, never the code. rescue: what happened when it was sent again through another provider. Null: not a login code, or sent before 00887.';
COMMENT ON COLUMN public.otp_codes.failed_through IS
  '00887: the last provider that said it could not deliver this code. The next SMS with it tries that provider at the end. Null: none has said so.';

-- ── B. Whose turn it is ───────────────────────────────────────────────────────────────
-- SECURITY INVOKER on purpose, as apply_digits_sms_receipt: only the service role calls it.
CREATE OR REPLACE FUNCTION public.claim_login_code_rescue(p_request_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_sms  record;
  v_code record;
BEGIN
  SELECT d.recipient, d.provider, (d.code_ref ->> 'id')::uuid AS code_id, (d.code_ref ->> 'expires_at')::timestamptz AS expires_at
    INTO v_sms
    FROM public.sms_deliveries d
   WHERE d.request_id = p_request_id AND d.code_ref IS NOT NULL
     AND public._d7_receipt_rank(d.status) = public._d7_receipt_rank('failed');
  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_a_failed_code');
  END IF;

  -- Two receipts at once, or a receipt and a resend: the second waits for the row and sees what it says then.
  SELECT c.* INTO v_code
    FROM public.otp_codes c
   WHERE c.id = v_sms.code_id AND c.phone = v_sms.recipient
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'no_code');
  END IF;
  UPDATE public.otp_codes c SET failed_through = v_sms.provider WHERE c.id = v_code.id;

  IF v_code.failed_through IS NOT NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_the_first_failure');
  END IF;
  IF v_code.expires_at IS DISTINCT FROM v_sms.expires_at THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'sent_again');
  END IF;
  IF v_code.verified_at IS NOT NULL OR v_code.attempts >= 5 OR v_code.expires_at <= now() + interval '5 minutes'
     OR EXISTS (SELECT 1 FROM public.otp_codes n WHERE n.phone = v_code.phone AND n.created_at > v_code.created_at) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_needed');
  END IF;

  UPDATE public.sms_deliveries d
     SET code_ref = d.code_ref || jsonb_build_object('rescue', jsonb_build_object('outcome', 'claimed', 'at', now()))
   WHERE d.request_id = p_request_id;
  RETURN jsonb_build_object('claimed', true, 'provider', v_sms.provider, 'id', v_code.id, 'phone', v_code.phone,
                            'code', v_code.code, 'expires_at', v_code.expires_at);
END;
$function$;

COMMENT ON FUNCTION public.claim_login_code_rescue(text) IS
  '00887: the login code that this failed SMS carried, to send it again through another provider. Only for the first failure of the code, and if it is the last one of its number, alive, not used and with no later SMS. Answers {claimed, provider, id, phone, code, expires_at} or {claimed: false, reason}. Called by process-digits-dlr and process-sms-dlr with the service role.';

-- ── C. What happened ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.record_login_code_rescue(p_request_id text, p_outcome text, p_provider text DEFAULT NULL)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- Not if the person asked again meanwhile: that send writes who took it.
  UPDATE public.otp_codes c
     SET sent_through = p_provider
    FROM public.sms_deliveries d
   WHERE p_outcome = 'sent' AND d.request_id = p_request_id
     AND c.id = (d.code_ref ->> 'id')::uuid AND c.expires_at = (d.code_ref ->> 'expires_at')::timestamptz;
  UPDATE public.sms_deliveries d
     SET code_ref = d.code_ref || jsonb_build_object('rescue', jsonb_build_object('outcome', p_outcome, 'provider', p_provider, 'at', now()))
   WHERE d.request_id = p_request_id AND d.code_ref ? 'rescue';
$function$;

COMMENT ON FUNCTION public.record_login_code_rescue(text, text, text) IS
  '00887: what happened with a code that claim_login_code_rescue gave: code_ref.rescue of the SMS that failed and, when it was sent, sent_through of the code. Called by process-digits-dlr and process-sms-dlr with the service role.';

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

  -- Creating a plpgsql function does not run its body: run both on the real tables, as the webhooks do.
  BEGIN
    PERFORM set_config('role', 'service_role', true);
    INSERT INTO public.otp_codes (id, phone, code, expires_at)
    VALUES ('00000000-0000-4000-8000-000000000887', '00887-selftest', '000000', '2100-01-01T00:00:00Z');
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, code_ref)
    VALUES ('00887-selftest', '00887-selftest', 'd7', 'un_delivered',
            '{"id": "00000000-0000-4000-8000-000000000887", "expires_at": "2100-01-01T00:00:00.000Z"}');
    v_got := ARRAY[public.claim_login_code_rescue('00887-selftest') ->> 'code', public.claim_login_code_rescue('00887-selftest') ->> 'reason'];
    PERFORM public.record_login_code_rescue('00887-selftest', 'sent', 'digits');
    SELECT v_got || c.failed_through || c.sent_through || (d.code_ref #>> '{rescue,outcome}') INTO v_got
      FROM public.otp_codes c, public.sms_deliveries d WHERE c.phone = '00887-selftest' AND d.request_id = '00887-selftest';
    RAISE EXCEPTION USING ERRCODE = 'P0887', MESSAGE = '00887: self-test done';
  EXCEPTION WHEN SQLSTATE 'P0887' THEN
    IF v_got IS DISTINCT FROM ARRAY['000000', 'not_the_first_failure', 'd7', 'digits', 'sent'] THEN
      RAISE EXCEPTION '00887: the rescue answered %', v_got;
    END IF;
  END;
END
$assert$;
