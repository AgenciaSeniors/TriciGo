-- 00715: the SOS SMS sent from the database names the reporter by first name and initial, letters
-- only, as every other SMS to a third party (Jira TG-51).
--
-- notify_trusted_contacts_on_sos() (trigger incident_reports_notify_sos, AFTER INSERT on
-- incident_reports) put users.full_name as it was into "ALERTA SOS · TriciGo: <name> activó el
-- botón de emergencia…". full_name has no length limit or check and its owner edits it, a rider
-- picks up to 5 trusted contacts with any phone number, and the only brake is one SOS a minute. So
-- an account could send SMS with its own text (a link, a payment request) signed TriciGo, about
-- 5 a minute, to numbers it chose, and we paid for them. The other SMS to third parties already
-- name people with public._third_party_person_name() (00635: first word, initial of the second,
-- letters only), and the app's SOS (broadcast-emergency) with smsPersonName(); this one was left.
--
-- The function is patched in place, from the live body, and only when it is the one this
-- migration knows (md5). The replacement is one line plus a comment line (newlines are chr(10)),
-- so a copy of this file with Windows line ends patches the same text. A name with no letters
-- gets NULL from the helper, so the SMS says "Un contacto tuyo", its existing fallback. Nothing
-- else changes: the text, the recipients, the rate limit and the grants stay.
--
-- The helper must exist and be callable by the function's owner: without it the patched function
-- would fail on every SOS, and its EXCEPTION handler would swallow that, so no SMS would go out.
--
-- Rehearsal: supabase/tests/00715/run.sh.

CREATE OR REPLACE FUNCTION pg_temp.replace_once(p_src text, p_old text, p_new text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_count int := (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old);
BEGIN
  IF v_count <> 1 THEN
    RAISE EXCEPTION '00715: expected one % in the body, found %', p_old, v_count;
  END IF;
  RETURN replace(p_src, p_old, p_new);
END
$f$;

DO $mig$
DECLARE
  c_sos_old    constant text := 'b7cfe2656fe4503faee0987d65f089f3';
  c_sos_new    constant text := '4fd3e19c7488b558db5c8b8a3bd12fdb';
  c_helper_md5 constant text := '5cf3955820fc9db845f8831fb791fc22';
  v_md5 text;
  v_def text;
  v_owner name;
BEGIN
  -- The helper, as 00635 left it.
  SELECT md5(prosrc), pg_get_userbyid(proowner) INTO v_md5, v_owner
  FROM pg_proc WHERE oid = to_regprocedure('public._third_party_person_name(text)');
  IF v_md5 IS DISTINCT FROM c_helper_md5 THEN
    RAISE EXCEPTION '00715: public._third_party_person_name(text) is missing or has an unknown body (md5 %), expected %', v_md5, c_helper_md5;
  END IF;

  SELECT md5(prosrc), pg_get_userbyid(proowner) INTO v_md5, v_owner
  FROM pg_proc WHERE oid = to_regprocedure('public.notify_trusted_contacts_on_sos()');
  IF v_md5 = c_sos_new THEN
    RAISE NOTICE '00715: notify_trusted_contacts_on_sos already patched';
  ELSIF v_md5 IS DISTINCT FROM c_sos_old THEN
    RAISE EXCEPTION '00715: notify_trusted_contacts_on_sos has an unknown body (md5 %), expected %', v_md5, c_sos_old;
  ELSE
    v_def := pg_get_functiondef('public.notify_trusted_contacts_on_sos()'::regprocedure);
    v_def := pg_temp.replace_once(v_def,
      '  SELECT full_name INTO v_reporter_name FROM users WHERE id = NEW.reported_by;',
      '  -- 00715: first name and initial, letters only, as every other SMS to a third party (TG-51).' || chr(10) ||
      '  SELECT public._third_party_person_name(full_name) INTO v_reporter_name FROM users WHERE id = NEW.reported_by;');
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_sos()'::regprocedure;
    IF v_md5 IS DISTINCT FROM c_sos_new THEN
      RAISE EXCEPTION '00715: notify_trusted_contacts_on_sos ended with md5 %, expected %', v_md5, c_sos_new;
    END IF;
  END IF;

  -- The function runs as its owner (SECURITY DEFINER), who must be able to call the helper.
  SELECT pg_get_userbyid(proowner) INTO v_owner FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_sos()'::regprocedure;
  IF NOT has_function_privilege(v_owner, 'public._third_party_person_name(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00715: % cannot execute public._third_party_person_name(text)', v_owner;
  END IF;
  -- No client may run the trigger function itself (it stays as it was).
  IF has_function_privilege('anon', 'public.notify_trusted_contacts_on_sos()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_trusted_contacts_on_sos()', 'EXECUTE') THEN
    RAISE EXCEPTION '00715: a client can execute notify_trusted_contacts_on_sos()';
  END IF;
END
$mig$;
