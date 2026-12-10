-- 00743: people sign in with numbers from other countries, and the SMS to trusted contacts outside
-- Cuba get a cap (TG-130, decisions of Eduardo of 2026-12-10).
--
-- 1. users.phone keeps the "+" of a number from abroad. GoTrue stores E.164 without it, and
--    handle_new_user copied that as it came. tg_users_normalize_phone puts the "+" back on Cuban
--    numbers only, so an account from abroad had '12025550140': the driver's call button dialled
--    tel:12025550140 from Cuba, and the panel did not find it by +1202... The 7 accounts like that
--    in production (read on 2026-12-10, all of them test accounts) get their "+" here, and so does
--    any account created before this migration is applied.
--
-- 2. Ride notices by SMS to a trusted contact outside Cuba: at most 20 a day for everybody, the same
--    figure send-sms-otp has for login codes abroad. Only "ha iniciado un viaje" and "llegó a su
--    destino". The SOS messages (notify_trusted_contacts_on_sos and the Edge Function
--    broadcast-emergency), the code for who receives a package and the rider's own SMS do not call
--    the check: they never count and are never held back. A contact with an e-mail gets an e-mail
--    and does not count either.
--
--    The counter is one row of rate_limits for all riders, taken inside the ride's transaction, so
--    the check waits for it at most 500 ms (half of deadlock_timeout: it always gives way first) and
--    never raises. A notice held back, by the cap or by an error, leaves a row in rpc_attempt_log
--    (rpc_name trusted_contact_sms, outcome held_back) without the number.
--
-- The three functions are patched in place, from the live body, and only when it is the one this
-- migration knows (md5). Each replacement is built with chr(10), so a copy of this file with Windows
-- line ends patches the same text.
--
-- Rehearsal: supabase/tests/00743/run.sh.

-- 1. The check ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._trusted_contact_sms_allowed(
  p_phone text, p_rider_id uuid, p_ride_id uuid, p_event text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET lock_timeout = '500ms'
AS $fn$
DECLARE
  v_number  text := regexp_replace(COALESCE(p_phone, ''), '[^0-9+]', '', 'g');
  v_allowed boolean;
  v_reason  jsonb := jsonb_build_object('reason', 'abroad_daily_cap');
BEGIN
  -- A Cuban number, mobile or landline, with or without its country code (the rule of send-sms).
  IF v_number ~ '^[+]53' OR v_number ~ '^(53)?[2-7][0-9]{7}$' THEN
    RETURN true;
  END IF;

  BEGIN
    SELECT r.allowed INTO v_allowed
    FROM public.check_rate_limit('trusted-contact-sms:abroad', 20, 86400) r;
  EXCEPTION WHEN OTHERS THEN
    v_allowed := false;
    v_reason := jsonb_build_object('reason', 'limiter_error', 'sqlstate', SQLSTATE);
  END;
  IF v_allowed THEN
    RETURN true;
  END IF;

  PERFORM public.log_rpc_attempt('trusted_contact_sms', p_rider_id, p_ride_id, 'held_back',
    v_reason || jsonb_build_object('event', p_event));
  RETURN false;
END;
$fn$;

COMMENT ON FUNCTION public._trusted_contact_sms_allowed(text, uuid, uuid, text) IS
  '00743: whether a ride notice may go by SMS to this trusted contact. A number outside Cuba takes one of 20 a day, shared by all riders; past that it is held back and logged in rpc_attempt_log with the rider as caller_uid and the ride as target_id. Never for SOS. No grants.';

REVOKE ALL ON FUNCTION public._trusted_contact_sms_allowed(text, uuid, uuid, text)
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
  c_accept_new   constant text := 'f4477c9ebec347a1fe77db573ce2d67d';
  c_complete_new constant text := 'b3b5afc0cf15b41d2f9abb0a17afcd78';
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
       '      CONTINUE WHEN NOT public._trusted_contact_sms_allowed(v_contact.contact_phone, NEW.customer_id, NEW.id, ''trusted_contact_share'');' || chr(10) ||
       '      v_sms_body := COALESCE(v_rider_name, ''Alguien'')'),
      ('notify_trusted_contacts_on_complete', '57f54421394181c9cc17bb90c02cb75d', c_complete_new,
       '      v_sms_body := ''✅ ''',
       c_note ||
       '      CONTINUE WHEN NOT public._trusted_contact_sms_allowed(v_contact.contact_phone, NEW.customer_id, NEW.id, ''trip_completed_safe'');' || chr(10) ||
       '      v_sms_body := ''✅ ''')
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

  -- Only the two ride notices may call the check: an SOS that did would be held back some day.
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_def
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.prosrc LIKE '%_trusted_contact_sms_allowed(%'
    AND p.proname NOT IN ('notify_trusted_contacts_on_accept', 'notify_trusted_contacts_on_complete');
  IF v_def IS NOT NULL THEN
    RAISE EXCEPTION '00743: only the ride notices may use the cap, and these use it too: %', v_def;
  END IF;

  IF has_function_privilege('anon', 'public._trusted_contact_sms_allowed(text, uuid, uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._trusted_contact_sms_allowed(text, uuid, uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00743: a client can execute _trusted_contact_sms_allowed';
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
