-- 00742: one list of contacts (TG-93, point 3). The passenger's "Contacto de emergencia" screen is
-- gone; whoever was saved there is an emergency contact in trusted_contacts.
--
-- That screen wrote customer_profiles.emergency_contact (jsonb: name, phone, relationship) and then,
-- in another request, the same person in trusted_contacts. Nothing on the server ever read the
-- jsonb: the SOS (notify_trusted_contacts_on_sos and the Edge Function broadcast-emergency) and the
-- SMS of each ride (notify_trusted_contacts_on_accept / _on_complete) read trusted_contacts. So a
-- contact was only lost when the second request did not do its part:
--   - it never arrived, the list was full, or the relationship was left empty (the app sends null and
--     the column is NOT NULL): the app still showed the contact as saved, from the jsonb;
--   - the phone was already in the list: the app said "guardado", but the one in the list could be
--     neither an emergency contact nor have auto_share on, and then the SOS did not reach them.
--
-- 1. A trigger does that part in the same transaction as the jsonb, for the apps that still have the
--    screen (1.8.1 and older). The app's second request then finds it done: its insert gets 23505,
--    which it ignores.
--    Except with 4 contacts or more. That request (trustedContactService.addContact) counts the
--    person's contacts before its insert and stops at 5 with "Maximum contacts reached", which the
--    screen shows as a failure: a contact added here as the fifth was saved, and the app said it was
--    not. With 4 the trigger leaves the contact to that insert, as before 00742 (so it gets the
--    auto_share on that the app sends); with 5 there is room for nobody.
-- 2. A contact saved without a relationship gets an empty one. The installed apps send null when it
--    is left empty and the column is NOT NULL: the insert failed (23502), so this screen said the
--    save failed and the list of contacts never added the contact.
-- 3. The contacts already saved go through the trigger of point 1 once. Read in production on
--    2026-12-10: 1 of 1100 profiles has one, and it is already an emergency contact in
--    trusted_contacts, so this changes no row there.
--
-- A contact added here has is_emergency on and auto_share off: the SOS reaches them, and the SMS of
-- each ride do not, because nobody asked for those on that screen. A contact that was already in the
-- list keeps its auto_share.
--
-- Deploy broadcast-emergency before this: until then it texts only auto_share contacts, and the app
-- would say "No pudimos avisar a tus contactos" although the trigger of the SOS did text them.
--
-- The column stays, with what it has: the installed apps read and write it.
-- Rehearsal: supabase/tests/00742/run.sh.

-- SECURITY INVOKER on purpose: the person writes their own contacts, under the policies of
-- trusted_contacts.
CREATE OR REPLACE FUNCTION public.tg_customer_profiles_emergency_contact()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
-- A wait on a lock ends as an error that the handler below catches; a statement_timeout would not
-- be caught, and would fail the profile write.
SET lock_timeout = '2s'
AS $function$
DECLARE
  v_phone text := public._normalize_cuban_phone(btrim(NEW.emergency_contact->>'phone'));
  -- Set only by the migration: a contact saved before it is added next to any other emergency
  -- contact, because no app is about to edit that one.
  v_moving boolean := coalesce(current_setting('app.move_emergency_contacts', true), '') = '1';
BEGIN
  IF v_phone LIKE '+%' THEN
    v_phone := '+' || regexp_replace(v_phone, '[^0-9]', '', 'g');
  END IF;
  -- No contact, or a phone that cannot get an SMS.
  IF v_phone IS NULL OR v_phone !~ '^[+][1-9][0-9]{7,14}$' THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM trusted_contacts WHERE user_id = NEW.user_id AND phone = v_phone) THEN
    UPDATE trusted_contacts SET is_emergency = true
    WHERE user_id = NEW.user_id AND phone = v_phone AND NOT is_emergency;
    RETURN NEW;
  END IF;

  -- With another emergency contact in the list, the app is changing that one's phone: its next
  -- request does it, and a row added here would make it fail.
  IF NOT v_moving AND EXISTS (SELECT 1 FROM trusted_contacts WHERE user_id = NEW.user_id AND is_emergency) THEN
    RETURN NEW;
  END IF;

  -- The app's next request counts the person's contacts before its insert and stops at 5 (point 1
  -- above): with 4, a row added here would make it say the save failed, so that insert adds it.
  IF NOT v_moving AND (SELECT count(*) FROM trusted_contacts WHERE user_id = NEW.user_id) >= 4 THEN
    RETURN NEW;
  END IF;

  INSERT INTO trusted_contacts (user_id, name, phone, relationship, auto_share, is_emergency)
  VALUES (
    NEW.user_id,
    coalesce(nullif(left(btrim(NEW.emergency_contact->>'name'), 200), ''), 'Contacto de emergencia'),
    v_phone,
    coalesce(left(btrim(NEW.emergency_contact->>'relationship'), 100), ''),
    false,
    true
  );
  RETURN NEW;
EXCEPTION
  -- The list is full (enforce_max_trusted_contacts) or the app's own request got there first: the
  -- app says it when its request fails. Anything else is only logged. Either way the profile is
  -- saved, as before this trigger existed.
  WHEN OTHERS THEN
    IF v_moving THEN
      RAISE;
    END IF;
    IF SQLSTATE NOT IN ('23514', '23505') THEN
      RAISE WARNING '00742: emergency contact of % not copied: % %', NEW.user_id, SQLSTATE, SQLERRM;
    END IF;
    RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.tg_customer_profiles_emergency_contact() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tg_customer_profiles_emergency_contact() IS
  '00742: whoever an installed app (1.8.1 or older) saves in customer_profiles.emergency_contact is an emergency contact in trusted_contacts, which is what the SOS reads.';

CREATE OR REPLACE TRIGGER trg_customer_profiles_emergency_contact
AFTER INSERT OR UPDATE OF emergency_contact ON public.customer_profiles
FOR EACH ROW WHEN (NEW.emergency_contact IS NOT NULL)
EXECUTE FUNCTION public.tg_customer_profiles_emergency_contact();

-- Point 2. A BEFORE trigger runs before the NOT NULL check, so the null never reaches it.
CREATE OR REPLACE FUNCTION public.tg_trusted_contacts_relationship_default()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
BEGIN
  NEW.relationship := coalesce(NEW.relationship, '');
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.tg_trusted_contacts_relationship_default() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tg_trusted_contacts_relationship_default() IS
  '00742: the installed apps (1.8.1 or older) send a null relationship when it is left empty; it is saved empty instead of failing the insert (23502).';

CREATE OR REPLACE TRIGGER trg_trusted_contacts_relationship_default
BEFORE INSERT OR UPDATE OF relationship ON public.trusted_contacts
FOR EACH ROW EXECUTE FUNCTION public.tg_trusted_contacts_relationship_default();

-- The contacts already saved. The limit of 5 is off for these rows only: someone with 5 trusted
-- contacts and another emergency contact ends with 6, and loses nobody.
DO $move$
DECLARE
  v_before bigint;
  v_profiles bigint;
  v_left bigint;
BEGIN
  SET LOCAL lock_timeout = '5s';
  SELECT count(*) INTO v_before FROM public.trusted_contacts;
  ALTER TABLE public.trusted_contacts DISABLE TRIGGER trg_max_trusted_contacts;
  PERFORM set_config('app.move_emergency_contacts', '1', true);
  UPDATE public.customer_profiles SET emergency_contact = emergency_contact WHERE emergency_contact IS NOT NULL;
  GET DIAGNOSTICS v_profiles = ROW_COUNT;
  PERFORM set_config('app.move_emergency_contacts', '', true);
  ALTER TABLE public.trusted_contacts ENABLE TRIGGER trg_max_trusted_contacts;

  -- Everyone who can be texted is an emergency contact now.
  SELECT count(*) INTO v_left
  FROM public.customer_profiles cp
  CROSS JOIN LATERAL (
    SELECT regexp_replace(public._normalize_cuban_phone(btrim(cp.emergency_contact->>'phone')), '[^0-9]', '', 'g') AS digits,
           public._normalize_cuban_phone(btrim(cp.emergency_contact->>'phone')) LIKE '+%' AS has_country
  ) p
  WHERE p.has_country AND p.digits ~ '^[1-9][0-9]{7,14}$'
    AND NOT EXISTS (
      SELECT 1 FROM public.trusted_contacts tc
      WHERE tc.user_id = cp.user_id AND tc.phone = '+' || p.digits AND tc.is_emergency
    );
  IF v_left > 0 THEN
    RAISE EXCEPTION '00742: % emergency contacts are still not in trusted_contacts', v_left;
  END IF;
  IF (SELECT tgenabled FROM pg_trigger WHERE tgrelid = 'public.trusted_contacts'::regclass AND tgname = 'trg_max_trusted_contacts') IS DISTINCT FROM 'O' THEN
    RAISE EXCEPTION '00742: the limit of trusted contacts is off';
  END IF;
  RAISE NOTICE '00742: % profiles with an emergency contact, % contacts added', v_profiles,
    (SELECT count(*) FROM public.trusted_contacts) - v_before;
END
$move$;
