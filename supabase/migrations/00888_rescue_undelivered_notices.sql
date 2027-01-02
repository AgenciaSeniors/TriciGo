-- 00888: an SOS, a notice to a trusted contact or one to the recipient of a parcel that one provider could not
-- deliver goes out again through the other one (TG-152)
--
-- WHY. 00887 does it with the login codes. These are lost the same way, and nobody asks for them again: the
-- person who pressed the SOS button, or who sent the parcel, does not know that the SMS did not arrive.
--
-- WHAT
--   A. sms_log.rescue: what happened with a notice that could not be delivered. Null: nobody has tried.
--   B. claim_notice_rescue(request id): gives the phone and the text to whoever calls first, once for each
--      message. Its SMS has to have failed (only a receipt writes that) and be one of these, by event_type:
--        sos_alert, emergency_broadcast                       the SOS, from the database and from the app
--        trusted_contact_share, trip_completed_safe           to the contacts of who travels
--        delivery_recipient_notify, business_recipient_*      to who receives a parcel
--      Within the hour: D7 gives a phone that is off for lost after two days (7 of its last 16 failures).
--      What is to follow a ride or to get a parcel needs the ride under way. And not if a later one of the
--      same, from the same person and ride, went out to that phone.
--      Not the steps of a ride (the passenger sees them in the app), not campaigns, not those of a guest's
--      ride (00770 never sends twice).
--   C. record_notice_rescue(request id, outcome, provider, new request id): what happened. The row of the
--      message moves to the SMS that went out, so that one failing finds a message that had its turn.
--   D. The e-mail of check_sms_delivery_rate() said that the SOS is not sent again.
--
-- The limits of money (ten a day for each phone, apart for an SOS; the credit of D7) are in
-- _shared/notice-rescue.ts.
--
-- ORDER: after 00887, and before process-digits-dlr and process-sms-dlr. With those before this, a notice that
-- fails writes an error in the log and nothing goes out, as today.
-- TO GO BACK: deploy the functions of before. Nothing here has to be undone.
--
-- Rehearsal: supabase/tests/00888/run.sh

DO $needs$
BEGIN
  IF to_regprocedure('public.claim_login_code_rescue(text)') IS NULL THEN
    RAISE EXCEPTION '00888: apply 00887 first';
  END IF;
END
$needs$;

-- ── A. What happened with it ──────────────────────────────────────────────────────────
-- Nullable and with no default: it does not rewrite the table.
SET lock_timeout = '2s';
ALTER TABLE public.sms_log ADD COLUMN IF NOT EXISTS rescue jsonb;
RESET lock_timeout;
COMMENT ON COLUMN public.sms_log.rescue IS
  '00888: this message could not be delivered and had its turn to go out again: {outcome, failed, provider, through, at}. failed: the request id of the SMS that failed, and provider who sent it; through: the other provider, whose request id is now in twilio_sid. Null: it has not had it.';

-- ── B. Whether it goes ────────────────────────────────────────────────────────────────
-- SECURITY INVOKER on purpose, as claim_login_code_rescue: only the service role calls it.
CREATE OR REPLACE FUNCTION public.claim_notice_rescue(p_request_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_provider text;
  v_sent_at  timestamptz;
  v_sms      record;
BEGIN
  SELECT d.provider, d.sent_at INTO v_provider, v_sent_at
    FROM public.sms_deliveries d
   WHERE d.request_id = p_request_id AND d.code_ref IS NULL
     AND public._d7_receipt_rank(d.status) = public._d7_receipt_rank('failed');
  IF FOUND THEN
    -- Two receipts at once: the second waits for the row and sees what it says then.
    SELECT l.* INTO v_sms
      FROM public.sms_log l
     WHERE l.twilio_sid = p_request_id
       AND l.event_type IN ('sos_alert', 'emergency_broadcast', 'trusted_contact_share', 'trip_completed_safe',
                            'delivery_recipient_notify', 'business_recipient_link', 'business_recipient_code')
       FOR UPDATE;
  END IF;
  IF NOT FOUND THEN
    -- send-sms writes the message after its SMS went out, and a failure can come in between: the webhook then
    -- looks again. A campaign never has its message there.
    RETURN jsonb_build_object('claimed', false, 'reason',
      CASE WHEN v_sent_at > now() - interval '10 seconds' AND NOT EXISTS (SELECT 1 FROM public.sms_log l WHERE l.twilio_sid = p_request_id)
           THEN 'not_written_yet' ELSE 'not_one_of_these' END);
  END IF;

  IF v_sms.rescue IS NOT NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'had_its_turn');
  END IF;
  IF v_sms.created_at <= now() - interval '1 hour' THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'too_late');
  END IF;
  IF EXISTS (SELECT 1 FROM public.sms_log n
              WHERE n.phone = v_sms.phone AND n.event_type = v_sms.event_type AND n.created_at > v_sms.created_at
                AND n.user_id IS NOT DISTINCT FROM v_sms.user_id AND n.ride_id IS NOT DISTINCT FROM v_sms.ride_id) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'sent_again');
  END IF;
  IF v_sms.event_type NOT IN ('sos_alert', 'emergency_broadcast', 'trip_completed_safe')
     AND NOT EXISTS (SELECT 1 FROM public.rides r WHERE r.id = v_sms.ride_id
                        AND r.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'ride_not_under_way');
  END IF;

  UPDATE public.sms_log l
     SET rescue = jsonb_build_object('outcome', 'claimed', 'failed', p_request_id, 'provider', v_provider, 'at', now())
   WHERE l.id = v_sms.id;
  RETURN jsonb_build_object('claimed', true, 'provider', v_provider, 'phone', v_sms.phone, 'body', v_sms.message_body,
                            'event_type', v_sms.event_type);
END;
$function$;

COMMENT ON FUNCTION public.claim_notice_rescue(text) IS
  '00888: the SOS, the notice to a trusted contact or the one to a recipient that this failed SMS carried, to send it again through another provider. Once for each message, within the hour and while it still serves. Answers {claimed, provider, phone, body, event_type} or {claimed: false, reason}. Called by process-digits-dlr and process-sms-dlr with the service role.';

-- ── C. What happened ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.record_notice_rescue(p_request_id text, p_outcome text, p_provider text DEFAULT NULL, p_new_request_id text DEFAULT NULL)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  UPDATE public.sms_log l
     SET rescue = l.rescue || jsonb_build_object('outcome', p_outcome, 'through', p_provider, 'at', now()),
         twilio_sid = COALESCE(p_new_request_id, l.twilio_sid)
   WHERE l.twilio_sid = p_request_id AND l.rescue ->> 'outcome' = 'claimed';
$function$;

COMMENT ON FUNCTION public.record_notice_rescue(text, text, text, text) IS
  '00888: what happened with a notice that claim_notice_rescue gave, in sms_log.rescue, and the request id of the SMS that went out, in twilio_sid. Called by process-digits-dlr and process-sms-dlr with the service role.';

REVOKE ALL ON FUNCTION public.claim_notice_rescue(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_notice_rescue(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notice_rescue(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_notice_rescue(text, text, text, text) TO service_role;

-- ── D. What the e-mail of the watch says about them ───────────────────────────────────
DO $mail$
DECLARE
  c_old constant text := $o$|| '<p>El <b>SOS</b> y los avisos a contactos de confianza que salgan por ' || r.name || ' tampoco llegan, y esos no se mandan otra vez.</p>'$o$;
  c_new constant text := $n$|| CASE WHEN r.covered /* 00888 */ THEN '<p>Lo mismo hace con el <b>SOS</b>, los avisos a contactos de confianza y los de quien recibe un envío.</p>' ELSE '<p>El <b>SOS</b> y los avisos a contactos de confianza que salgan por ' || r.name || ' tampoco llegan.</p>' END$n$;
  v_def text := pg_get_functiondef('public.check_sms_delivery_rate()'::regprocedure);
BEGIN
  IF position('00888' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF array_length(string_to_array(v_def, c_old), 1) <> 2 THEN
    RAISE EXCEPTION '00888: check_sms_delivery_rate is not the one of 00887: start again from the live one';
  END IF;
  EXECUTE replace(v_def, c_old, c_new);
END
$mail$;

-- ── Checks: the migration fails if something is not as it says ────────────────────────
DO $assert$
DECLARE
  v_fn  text;
  v_got text[];
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.claim_notice_rescue(text)', 'public.record_notice_rescue(text,text,text,text)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00888: a client can execute %', v_fn;
    END IF;
    IF NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00888: service_role cannot execute %', v_fn;
    END IF;
    IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00888: % must not be SECURITY DEFINER', v_fn;
    END IF;
  END LOOP;

  -- Creating a plpgsql function does not run its body: run the three on the real tables, as the cron and the
  -- webhooks do. Nothing of this stays, and the e-mail does not go out: pg_net sends what is committed.
  BEGIN
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at)
    SELECT '00888-selftest-' || g, '00888-' || g, '00888-selftest', 'un_delivered', now() - make_interval(secs => g) FROM generate_series(1, 60) g;
    PERFORM public.check_sms_delivery_rate();
    PERFORM set_config('role', 'service_role', true);
    INSERT INTO public.sms_log (phone, message_body, event_type, twilio_sid) VALUES ('00888-1', 'selftest', 'sos_alert', '00888-selftest-1');
    v_got := ARRAY[public.claim_notice_rescue('00888-selftest-1') ->> 'body', public.claim_notice_rescue('00888-selftest-1') ->> 'reason'];
    PERFORM public.record_notice_rescue('00888-selftest-1', 'sent', 'd7', '00888-selftest-2');
    SELECT v_got || l.twilio_sid || (l.rescue ->> 'outcome') || (public.claim_notice_rescue('00888-selftest-2') ->> 'reason') INTO v_got
      FROM public.sms_log l WHERE l.phone = '00888-1';
    RAISE EXCEPTION USING ERRCODE = 'P0888', MESSAGE = '00888: self-test done';
  EXCEPTION WHEN SQLSTATE 'P0888' THEN
    IF v_got IS DISTINCT FROM ARRAY['selftest', 'had_its_turn', '00888-selftest-2', 'sent', 'had_its_turn'] THEN
      RAISE EXCEPTION '00888: the rescue answered %', v_got;
    END IF;
  END;
END
$assert$;
