-- 00704: a delivery's SMS talk about the package, and the sender's trusted contacts only hear
-- about a delivery the sender rides along with (QA R9-05).
--
-- 00702 gave a delivery (rides.ride_mode = 'cargo') package copy in its pushes. Two server
-- messages were left: the SMS the sender gets when the ride completes ("TriciGo: Viaje completado.
-- Gracias!") and the trusted contacts' messages, which never read ride_mode. On a delivery the
-- sender is usually not in the car (2 of the 17 deliveries in production carried them), so
-- "<name> ha iniciado un viaje ... Sigue en tiempo real" and "<name> llegó a su destino de forma
-- segura" told the contacts something false about the sender's safety. Decision of Eduardo
-- (2026-11-23): on a delivery the contacts get the ride messages, by SMS and by email, only when
-- delivery_details.client_accompanies is true; otherwise nothing, on accept and on completion. A
-- delivery without its delivery_details row counts as not accompanied: a missing message is
-- better than a false one. dispatch_ride does not offer a delivery until that row exists (00512),
-- so only a manual offer or assignment by support can be accepted before it; then the contacts of
-- an accompanied sender miss the accept message and still get the completion one.
--
-- The three functions are patched in place, from the live body, and only when it is the one this
-- migration knows (md5). Each replacement is one line (newlines are chr(10)), so a copy of this
-- file with Windows line ends patches the same text. Passenger rides keep every text. On a
-- delivery, the other SMS ("acepto tu viaje", "llego al punto de recogida", the cancellations)
-- keep their text, as the pushes and the app do. The SMS stay without accents, as the others.
--
-- notify_trusted_contacts_on_complete was executable by PUBLIC since 00473; it is a trigger
-- function, so no client could run it, but the grant goes, as on the other two. A trigger runs
-- its function without checking EXECUTE (the rehearsal completes a ride as authenticated).
--
-- Rehearsal: supabase/tests/00704/run.sh.

CREATE OR REPLACE FUNCTION pg_temp.replace_once(p_src text, p_old text, p_new text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_count int := (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old);
BEGIN
  IF v_count <> 1 THEN
    RAISE EXCEPTION '00704: expected one % in the body, found %', p_old, v_count;
  END IF;
  RETURN replace(p_src, p_old, p_new);
END
$f$;

DO $mig$
DECLARE
  c_sms_old      constant text := '0e6bcd37e0800aebe598eb47cefbf3c3';
  c_sms_new      constant text := '4e293aec7d8247a2eff0ff1b2e0d9344';
  c_accept_old   constant text := '25e9d20bc3d387f4a403756bdbefda49';
  c_accept_new   constant text := '0b637c1b98647db4fa5282bdfc23bf0a';
  c_complete_old constant text := '8f3e55e478e994190ead756ceca49ff4';
  c_complete_new constant text := '57f54421394181c9cc17bb90c02cb75d';
  -- The guard both trusted-contact functions get, right after their own early returns.
  c_guard constant text :=
    '  -- 00704: on a delivery the contacts hear only when the sender rides along (QA R9-05).' || chr(10) ||
    '  IF NEW.ride_mode = ''cargo'' AND NOT EXISTS (' || chr(10) ||
    '    SELECT 1 FROM public.delivery_details dd WHERE dd.ride_id = NEW.id AND dd.client_accompanies' || chr(10) ||
    '  ) THEN' || chr(10) ||
    '    RETURN NEW;' || chr(10) ||
    '  END IF;';
  v_md5 text;
  v_def text;
BEGIN
  -- notify_ride_status_sms: the SMS to the rider on each status change.
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_ride_status_sms()'::regprocedure;
  IF v_md5 = c_sms_new THEN
    RAISE NOTICE '00704: notify_ride_status_sms already patched';
  ELSIF v_md5 IS DISTINCT FROM c_sms_old THEN
    RAISE EXCEPTION '00704: notify_ride_status_sms has an unknown body (md5 %), expected %', v_md5, c_sms_old;
  ELSE
    v_def := pg_get_functiondef('public.notify_ride_status_sms()'::regprocedure);
    v_def := pg_temp.replace_once(v_def,
      '    WHEN ''completed'' THEN v_recipient_id := NEW.customer_id; v_body := ''TriciGo: Viaje completado. Gracias!'';',
      '    -- 00704: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).' || chr(10) ||
      '    WHEN ''completed'' THEN v_recipient_id := NEW.customer_id; v_body := CASE WHEN COALESCE(NEW.ride_mode, '''') = ''cargo'' THEN ''TriciGo: Tu paquete fue entregado. Gracias!'' ELSE ''TriciGo: Viaje completado. Gracias!'' END;');
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_ride_status_sms()'::regprocedure;
    IF v_md5 IS DISTINCT FROM c_sms_new THEN
      RAISE EXCEPTION '00704: notify_ride_status_sms ended with md5 %, expected %', v_md5, c_sms_new;
    END IF;
  END IF;

  -- notify_trusted_contacts_on_accept: "<name> ha iniciado un viaje ... Sigue en tiempo real".
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_accept()'::regprocedure;
  IF v_md5 = c_accept_new THEN
    RAISE NOTICE '00704: notify_trusted_contacts_on_accept already patched';
  ELSIF v_md5 IS DISTINCT FROM c_accept_old THEN
    RAISE EXCEPTION '00704: notify_trusted_contacts_on_accept has an unknown body (md5 %), expected %', v_md5, c_accept_old;
  ELSE
    v_def := pg_get_functiondef('public.notify_trusted_contacts_on_accept()'::regprocedure);
    v_def := pg_temp.replace_once(v_def,
      '  IF NEW.share_token IS NULL THEN RETURN NEW; END IF;',
      '  IF NEW.share_token IS NULL THEN RETURN NEW; END IF;' || chr(10) || c_guard);
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_accept()'::regprocedure;
    IF v_md5 IS DISTINCT FROM c_accept_new THEN
      RAISE EXCEPTION '00704: notify_trusted_contacts_on_accept ended with md5 %, expected %', v_md5, c_accept_new;
    END IF;
  END IF;

  -- notify_trusted_contacts_on_complete: "<name> llegó a su destino de forma segura".
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_complete()'::regprocedure;
  IF v_md5 = c_complete_new THEN
    RAISE NOTICE '00704: notify_trusted_contacts_on_complete already patched';
  ELSIF v_md5 IS DISTINCT FROM c_complete_old THEN
    RAISE EXCEPTION '00704: notify_trusted_contacts_on_complete has an unknown body (md5 %), expected %', v_md5, c_complete_old;
  ELSE
    v_def := pg_get_functiondef('public.notify_trusted_contacts_on_complete()'::regprocedure);
    v_def := pg_temp.replace_once(v_def,
      '  IF NEW.status <> ''completed'' OR OLD.status = ''completed'' THEN RETURN NEW; END IF;',
      '  IF NEW.status <> ''completed'' OR OLD.status = ''completed'' THEN RETURN NEW; END IF;' || chr(10) || c_guard);
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_complete()'::regprocedure;
    IF v_md5 IS DISTINCT FROM c_complete_new THEN
      RAISE EXCEPTION '00704: notify_trusted_contacts_on_complete ended with md5 %, expected %', v_md5, c_complete_new;
    END IF;
  END IF;

  -- Trigger functions: no client runs them. CREATE OR REPLACE keeps the grants, so the PUBLIC
  -- grant of the completion function goes here; postgres and service_role keep theirs.
  REVOKE EXECUTE ON FUNCTION public.notify_trusted_contacts_on_complete() FROM PUBLIC, anon, authenticated;
  IF has_function_privilege('anon', 'public.notify_ride_status_sms()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_ride_status_sms()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.notify_trusted_contacts_on_accept()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_trusted_contacts_on_accept()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.notify_trusted_contacts_on_complete()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_trusted_contacts_on_complete()', 'EXECUTE') THEN
    RAISE EXCEPTION '00704: a client can execute one of the SMS trigger functions';
  END IF;
END
$mig$;
