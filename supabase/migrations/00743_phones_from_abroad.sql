-- 00743: people sign in with numbers from other countries, and the ride SMS that go outside Cuba get a
-- cap (TG-130, decisions of Eduardo of 2026-12-10).
--
-- 1. users.phone keeps the "+" of a number from abroad. GoTrue stores E.164 without it, and
--    handle_new_user copied that as it came. tg_users_normalize_phone puts the "+" back on Cuban
--    numbers only, so an account from abroad had '12025550140': the driver's call button dialled
--    tel:12025550140 from Cuba, and the panel did not find it by +1202... The 7 accounts like that
--    in production (read on 2026-12-10, all of them test accounts) get their "+" here, and so does
--    any account created before this migration is applied.
--
-- 2. Ride SMS to a number outside Cuba: at most 20 a UTC day for everybody, the same figure
--    send-sms-otp has for login codes abroad. Two counters, so one kind cannot use up the other:
--      - trusted_contact: "ha iniciado un viaje" and "llegó a su destino" to a trusted contact
--        (notify_trusted_contacts_on_accept and _on_complete);
--      - ride_status: the status SMS of notify_ride_status_sms, to the rider and, when the rider
--        cancels, to the driver (Eduardo, 2026-12-10 21:50).
--    The SOS messages (notify_trusted_contacts_on_sos and the Edge Function broadcast-emergency) and
--    the code for who receives a package do not call the check: they never count and are never held
--    back. Neither do e-mails nor Cuban numbers.
--
--    Each counter is one row of rate_limits for everybody, taken inside the ride's transaction, so
--    the check waits for it at most 500 ms (half of deadlock_timeout: it always gives way first) and
--    never raises: notify_ride_status_sms swallows any error, and its SMS would go without a trace.
--    A message held back, by the cap or by an error, leaves a row in rpc_attempt_log (rpc_name
--    trusted_contact_sms or ride_status_sms, outcome held_back) without the number.
--
-- The four functions are patched in place, from the live body, and only when it is the one this
-- migration knows (md5). Each replacement is built with chr(10), so a copy of this file with Windows
-- line ends patches the same text.
--
-- Rehearsal: supabase/tests/00743/run.sh.

-- 1. The check ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._sms_abroad_allowed(
  p_kind text, p_phone text, p_user_id uuid, p_ride_id uuid, p_event text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET lock_timeout = '500ms'
AS $fn$
DECLARE
  v_number  text := regexp_replace(COALESCE(p_phone, ''), '[^0-9+]', '', 'g');
  v_key     text;
  v_allowed boolean;
  v_reason  jsonb := jsonb_build_object('reason', 'abroad_daily_cap');
BEGIN
  -- A Cuban number, mobile or landline, with or without its country code (the rule of send-sms).
  IF v_number ~ '^[+]53' OR v_number ~ '^(53)?[2-7][0-9]{7}$' THEN
    RETURN true;
  END IF;

  v_key := CASE p_kind
    WHEN 'trusted_contact' THEN 'trusted-contact-sms:abroad'
    WHEN 'ride_status' THEN 'ride-status-sms:abroad'
  END;
  IF v_key IS NULL THEN
    v_allowed := false;
    v_reason := jsonb_build_object('reason', 'unknown_kind');
  ELSE
    BEGIN
      SELECT r.allowed INTO v_allowed FROM public.check_rate_limit(v_key, 20, 86400) r;
    EXCEPTION WHEN OTHERS THEN
      v_allowed := false;
      v_reason := jsonb_build_object('reason', 'limiter_error', 'sqlstate', SQLSTATE);
    END;
  END IF;
  IF v_allowed THEN
    RETURN true;
  END IF;

  PERFORM public.log_rpc_attempt(COALESCE(p_kind, 'unknown') || '_sms', p_user_id, p_ride_id, 'held_back',
    v_reason || jsonb_build_object('event', p_event));
  RETURN false;
END;
$fn$;

COMMENT ON FUNCTION public._sms_abroad_allowed(text, text, uuid, uuid, text) IS
  '00743: whether a ride SMS may go to this number. A number outside Cuba takes one of 20 a day of its kind (trusted_contact or ride_status), shared by everybody; past that it is held back and logged in rpc_attempt_log as <kind>_sms with the recipient (or the rider, for a contact) as caller_uid and the ride as target_id. Never for SOS. No grants.';

REVOKE ALL ON FUNCTION public._sms_abroad_allowed(text, text, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- 2. In-place patches of the live functions --------------------------------------------------

CREATE OR REPLACE FUNCTION pg_temp.replace_once(p_src text, p_old text, p_new text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_count int := (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old);
BEGIN
  IF v_count <> 1 THEN
    RAISE EXCEPTION '00743: expected one % in the body, found %', p_old, v_count;
  END IF;
  RETURN replace(p_src, p_old, p_new);
END
$f$;

DO $mig$
DECLARE
  c_new_user_new constant text := '4846e9d850bf1ee5fe3cd3ffefe92ee1';
  c_accept_new   constant text := 'c49b3ba5cd215e0fe7912e625d7d5533';
  c_complete_new constant text := '17e39349fdca192b4dfa38e34f6e25ef';
  c_status_new   constant text := '50830d9e7aeb8b728922086e28068bda';
  c_note constant text :=
    '      -- 00743: at most 20 of these SMS a day go outside Cuba, all riders together (TG-130). SOS has no cap.' || chr(10);
  r     record;
  v_md5 text;
  v_def text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('handle_new_user', 'c42fa89f6155a50a1cc4198255dd9d77', c_new_user_new,
       '    NULLIF(NEW.phone, ''''),',
       '    -- 00743: GoTrue keeps E.164 without the "+"; a number from abroad stayed without it.' || chr(10) ||
       '    ''+'' || NULLIF(ltrim(NEW.phone, ''+''), ''''),'),
      ('notify_trusted_contacts_on_accept', '0b637c1b98647db4fa5282bdfc23bf0a', c_accept_new,
       '      v_sms_body := COALESCE(v_rider_name, ''Alguien'')',
       c_note ||
       '      CONTINUE WHEN NOT public._sms_abroad_allowed(''trusted_contact'', v_contact.contact_phone, NEW.customer_id, NEW.id, ''trusted_contact_share'');' || chr(10) ||
       '      v_sms_body := COALESCE(v_rider_name, ''Alguien'')'),
      ('notify_trusted_contacts_on_complete', '57f54421394181c9cc17bb90c02cb75d', c_complete_new,
       '      v_sms_body := ''✅ ''',
       c_note ||
       '      CONTINUE WHEN NOT public._sms_abroad_allowed(''trusted_contact'', v_contact.contact_phone, NEW.customer_id, NEW.id, ''trip_completed_safe'');' || chr(10) ||
       '      v_sms_body := ''✅ '''),
      ('notify_ride_status_sms', '4e293aec7d8247a2eff0ff1b2e0d9344', c_status_new,
       '  IF NOT can_send_sms(v_recipient_id) THEN RETURN NEW; END IF;',
       '  IF NOT can_send_sms(v_recipient_id) THEN RETURN NEW; END IF;' || chr(10) ||
       '  -- 00743: at most 20 of these SMS a day go outside Cuba, all accounts together (TG-130).' || chr(10) ||
       '  IF NOT public._sms_abroad_allowed(''ride_status'', v_phone, v_recipient_id, NEW.id, v_event_type) THEN RETURN NEW; END IF;')
    ) AS f(name, old_md5, new_md5, old_text, new_text)
  LOOP
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = ('public.' || r.name || '()')::regprocedure;
    IF v_md5 = r.new_md5 THEN
      RAISE NOTICE '00743: % already patched', r.name;
      CONTINUE;
    ELSIF v_md5 IS DISTINCT FROM r.old_md5 THEN
      RAISE EXCEPTION '00743: % has an unknown body (md5 %), expected %', r.name, v_md5, r.old_md5;
    END IF;
    v_def := pg_temp.replace_once(pg_get_functiondef(('public.' || r.name || '()')::regprocedure), r.old_text, r.new_text);
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = ('public.' || r.name || '()')::regprocedure;
    IF v_md5 IS DISTINCT FROM r.new_md5 THEN
      RAISE EXCEPTION '00743: % ended with md5 %, expected %', r.name, v_md5, r.new_md5;
    END IF;
  END LOOP;

  -- Only these three may call the check: an SOS, or the code for who receives a package, that did
  -- would be held back some day.
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_def
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.prosrc LIKE '%_sms_abroad_allowed(%'
    AND p.proname NOT IN ('notify_trusted_contacts_on_accept', 'notify_trusted_contacts_on_complete', 'notify_ride_status_sms');
  IF v_def IS NOT NULL THEN
    RAISE EXCEPTION '00743: only the ride notices may use the cap, and these use it too: %', v_def;
  END IF;

  IF has_function_privilege('anon', 'public._sms_abroad_allowed(text, text, uuid, uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._sms_abroad_allowed(text, text, uuid, uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00743: a client can execute _sms_abroad_allowed';
  END IF;
END
$mig$;

-- 3. The accounts from abroad without the "+" --------------------------------------------------
-- Only when the account confirmed exactly those digits. Nine digits or more: eight that start with
-- 5 or 6 are read as a Cuban mobile everywhere else, and no account has them.

UPDATE public.users u
SET phone = '+' || u.phone
FROM auth.users au
WHERE au.id = u.id
  AND au.phone_confirmed_at IS NOT NULL
  AND au.phone = u.phone
  AND u.phone ~ '^[1-9][0-9]{8,14}$';
