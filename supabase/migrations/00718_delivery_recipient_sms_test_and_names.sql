-- 00718 (TG-9 point 13, and the TG-51 class): the SMS a delivery's recipient
-- gets when a driver accepts.
--
-- notify_delivery_recipient_on_accept texts the recipient the tracking link and
-- the delivery code. Two problems:
--
-- 1. A delivery from a test account (users.is_test) texted its recipient too.
--    The number is typed by the tester and can be anyone's, and the QA rounds
--    run in prod with test accounts (TG-11). Now a delivery whose sender is a
--    test account sends no SMS and leaves a row in rpc_attempt_log
--    (rpc_name = 'notify_delivery_recipient_on_accept', outcome =
--    'skipped_test_sender'). The sender sees the code in the app.
--
-- 2. The SMS put the first word of the recipient's and the sender's names in the
--    text as typed. The recipient's name is typed by the sender, so a sender
--    could put a link there and have it texted, signed TriciGo, to any number
--    (the TG-51 problem, here on a delivery). Now both names go through
--    _third_party_person_name (00635: letters only, at most 20 per word), and
--    the SMS keeps the first word, as before.
--
-- The rest of the function, its trigger and the text are unchanged. The patch is
-- applied in place on the live body (md5-guarded); a later redefinition of this
-- function has to keep the "-- 00718" lines.
-- Rehearsal: supabase/tests/00718/run.sh.

SET lock_timeout = '5s';

DO $patch$
DECLARE
  c_live CONSTANT text := '27ad1ad563f821a01cf7802a52912d0e';  -- prod on 2026-12-04
  c_new  CONSTANT text := '7f3f313226cfa3f5a07fa28155b3225f';
  v_md5  text;
  v_def  text;
  v_out  text;
  a_old text := $a$  SELECT dd.recipient_phone,
         split_part(COALESCE(dd.recipient_name, ''), ' ', 1),
         split_part(COALESCE(u.full_name, ''), ' ', 1),
         dd.delivery_otp$a$;
  a_new text := $a$  -- 00718: the names reach a third party. First word only, letters only
  -- (_third_party_person_name, 00635): the recipient's is typed by the sender.
  SELECT dd.recipient_phone,
         split_part(COALESCE(public._third_party_person_name(dd.recipient_name), ''), ' ', 1),
         split_part(COALESCE(public._third_party_person_name(u.full_name), ''), ' ', 1),
         dd.delivery_otp$a$;
  b_old text := $b$  IF v_recipient_phone IS NULL OR v_recipient_phone = '' THEN
    RETURN NEW;
  END IF;
$b$;
  b_new text := $b$  IF v_recipient_phone IS NULL OR v_recipient_phone = '' THEN
    RETURN NEW;
  END IF;

  -- 00718 (TG-9 point 13): a delivery from a test account never texts its
  -- recipient: the tester types the number, and it can be anyone's.
  IF EXISTS (SELECT 1 FROM public.users tu WHERE tu.id = NEW.customer_id AND tu.is_test) THEN
    PERFORM public.log_rpc_attempt('notify_delivery_recipient_on_accept', NEW.customer_id, NEW.id, 'skipped_test_sender', NULL);
    RETURN NEW;
  END IF;
$b$;
  pair text[];
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.notify_delivery_recipient_on_accept()'::regprocedure;

  IF v_md5 = c_new THEN
    RAISE NOTICE '00718: notify_delivery_recipient_on_accept already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef('public.notify_delivery_recipient_on_accept()'::regprocedure);
    v_out := v_def;
    FOREACH pair SLICE 1 IN ARRAY ARRAY[[a_old, a_new], [b_old, b_new]] LOOP
      -- A copy pasted from Windows carries CRLF: the live body has none.
      pair[1] := replace(pair[1], chr(13), '');
      pair[2] := replace(pair[2], chr(13), '');
      IF (length(v_out) - length(replace(v_out, pair[1], ''))) / length(pair[1]) <> 1 THEN
        RAISE EXCEPTION '00718: a patched segment is not exactly once in the live body';
      END IF;
      v_out := replace(v_out, pair[1], pair[2]);
    END LOOP;
    EXECUTE v_out;
  ELSE
    RAISE EXCEPTION '00718: notify_delivery_recipient_on_accept has an unknown body (md5 %): re-read it from prod and redo the patch', v_md5;
  END IF;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.notify_delivery_recipient_on_accept()'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00718: the patched body has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- Self-check.
DO $check$
BEGIN
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = 'public.notify_delivery_recipient_on_accept()'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '00718: notify_delivery_recipient_on_accept is no longer SECURITY DEFINER';
  END IF;
END
$check$;

RESET lock_timeout;
