-- Checks of the rehearsal of 00742. M: the contacts saved before the migration. A: the apps that still
-- have the screen (1.8.1 and older), played request by request as the person: first the jsonb in the
-- profile, then the same contact in trusted_contacts. S: who the SOS texts. G: grants and the limit.
CREATE OR REPLACE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END
$f$;
CREATE OR REPLACE FUNCTION pg_temp.person(p_n text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$f$ SELECT ('00000000-0000-4000-8000-' || lpad(p_n, 12, '0'))::uuid $f$;
-- "name phone share emergency" of each contact of a person, by phone.
CREATE OR REPLACE FUNCTION pg_temp.contacts(p_n text) RETURNS text LANGUAGE sql AS $f$
  SELECT string_agg(concat_ws(' ', name, phone, CASE WHEN auto_share THEN 'share' END, CASE WHEN is_emergency THEN 'emergency' END), ', ' ORDER BY phone)
  FROM public.trusted_contacts WHERE user_id = pg_temp.person(p_n)
$f$;

-- ── M: what was saved before ──
SELECT pg_temp.expect('M1 a contact only in the profile is added: SOS yes, ride SMS no', pg_temp.contacts('1'), 'Rosa +5355550101 emergency');
SELECT pg_temp.expect('M1 with its relationship', (SELECT relationship FROM public.trusted_contacts WHERE user_id = pg_temp.person('1')), 'Madre');
SELECT pg_temp.expect('M2 one already in the list, written another way, is marked and keeps the rest', pg_temp.contacts('2'), 'Luisito +5355550102 share emergency');
SELECT pg_temp.expect('M3 one already marked is not touched',
  pg_temp.contacts('3') || ' ' || (SELECT updated_at::date::text FROM public.trusted_contacts WHERE user_id = pg_temp.person('3')), 'Eva +5355550103 emergency 2026-01-01');
SELECT pg_temp.expect('M4 with a full list nobody is lost', (SELECT count(*)::text FROM public.trusted_contacts WHERE user_id = pg_temp.person('4')), '6');
SELECT pg_temp.expect('M4 and the sixth is the emergency contact',
  (SELECT string_agg(name, ',') FROM public.trusted_contacts WHERE user_id = pg_temp.person('4') AND is_emergency), 'Sexta');
SELECT pg_temp.expect('M5 next to another emergency contact', pg_temp.contacts('5'), 'Otra +5355550105 emergency, Primera +5355550151 share emergency');
SELECT pg_temp.expect('M6 a phone that gets no SMS is not added', pg_temp.contacts('6'), NULL);
SELECT pg_temp.expect('M7 a number from abroad, without a name', pg_temp.contacts('7'), 'Contacto de emergencia +34612345678 emergency');
SELECT pg_temp.expect('M8 nobody else changes', pg_temp.contacts('8'), 'Solo viajes +5355550181 share');
SELECT pg_temp.expect('M9 a json null adds nobody', pg_temp.contacts('9'), NULL);
SELECT pg_temp.expect('M10 the profiles keep what they had', (SELECT count(*)::text FROM public.customer_profiles WHERE emergency_contact->>'phone' IS NOT NULL), '7');

-- ── A: an app that still has the screen ──
INSERT INTO public.users (id) SELECT pg_temp.person(n::text) FROM generate_series(21, 29) n;

-- First request of the app: the profile. As the person.
CREATE OR REPLACE FUNCTION pg_temp.save_profile(p_n text, p_contact jsonb) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', pg_temp.person(p_n)::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.customer_profiles SET emergency_contact = p_contact WHERE user_id = pg_temp.person(p_n);
  IF NOT FOUND THEN
    INSERT INTO public.customer_profiles (user_id, emergency_contact) VALUES (pg_temp.person(p_n), p_contact);
  END IF;
  RESET ROLE;
  RETURN 'saved';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLSTATE;
END
$f$;
-- Second request, with no emergency contact loaded: an insert. 23505 is the one the app ignores.
CREATE OR REPLACE FUNCTION pg_temp.add_contact(p_n text, p_name text, p_phone text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', pg_temp.person(p_n)::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.trusted_contacts (user_id, name, phone, auto_share, is_emergency)
  VALUES (pg_temp.person(p_n), p_name, p_phone, true, true);
  RESET ROLE;
  RETURN 'saved';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLSTATE;
END
$f$;
-- The same without a relationship: the installed apps send null, and the column is NOT NULL (00742
-- stores an empty one).
CREATE OR REPLACE FUNCTION pg_temp.add_without_relationship(p_n text, p_name text, p_phone text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', pg_temp.person(p_n)::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.trusted_contacts (user_id, name, phone, relationship, auto_share, is_emergency)
  VALUES (pg_temp.person(p_n), p_name, p_phone, NULL, true, true);
  RESET ROLE;
  RETURN 'saved';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLSTATE;
END
$f$;
-- Second request, with one loaded: an update of it.
CREATE OR REPLACE FUNCTION pg_temp.edit_contact(p_n text, p_old text, p_name text, p_phone text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', pg_temp.person(p_n)::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.trusted_contacts SET name = p_name, phone = p_phone, is_emergency = true
  WHERE user_id = pg_temp.person(p_n) AND phone = p_old;
  RESET ROLE;
  RETURN 'saved';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLSTATE;
END
$f$;

SELECT pg_temp.expect('A1 the first request saves', pg_temp.save_profile('21', '{"name": "Ana", "phone": "+5355550211", "relationship": "Tía"}'), 'saved');
SELECT pg_temp.expect('A1 and the SOS already has the contact, without the ride SMS', pg_temp.contacts('21'), 'Ana +5355550211 emergency');
SELECT pg_temp.expect('A1 the second request gets the error the app ignores', pg_temp.add_contact('21', 'Ana', '+5355550211'), '23505');
SELECT pg_temp.expect('A1 one contact, not two', pg_temp.contacts('21'), 'Ana +5355550211 emergency');

INSERT INTO public.trusted_contacts (user_id, name, phone, auto_share, is_emergency) VALUES (pg_temp.person('22'), 'Beto', '+5355550221', false, false);
SELECT pg_temp.expect('A2 the app says saved for one who got nothing', pg_temp.save_profile('22', '{"name": "Beto", "phone": "+5355550221"}'), 'saved');
SELECT pg_temp.expect('A2 and now the SOS reaches them', pg_temp.contacts('22'), 'Beto +5355550221 emergency');

INSERT INTO public.trusted_contacts (user_id, name, phone, auto_share, is_emergency) VALUES (pg_temp.person('23'), 'Caro', '+5355550231', true, true);
SELECT pg_temp.expect('A3 changing the phone of the emergency contact', pg_temp.save_profile('23', '{"name": "Caro", "phone": "+5355550232"}'), 'saved');
SELECT pg_temp.expect('A3 leaves the change to the second request', pg_temp.contacts('23'), 'Caro +5355550231 share emergency');
SELECT pg_temp.expect('A3 which works', pg_temp.edit_contact('23', '+5355550231', 'Caro', '+5355550232'), 'saved');
SELECT pg_temp.expect('A3 with one contact at the end', pg_temp.contacts('23'), 'Caro +5355550232 share emergency');

INSERT INTO public.trusted_contacts (user_id, name, phone, auto_share) SELECT pg_temp.person('24'), 'D' || n, '+535555024' || n, false FROM generate_series(1, 5) n;
SELECT pg_temp.expect('A4 with a full list the profile still saves', pg_temp.save_profile('24', '{"name": "Sexto", "phone": "+5355550249"}'), 'saved');
SELECT pg_temp.expect('A4 and an app cannot pass the limit', (SELECT count(*)::text FROM public.trusted_contacts WHERE user_id = pg_temp.person('24')), '5');

SELECT pg_temp.save_profile('25', '{"name": "Dani", "phone": "+5355550251"}');
DELETE FROM public.trusted_contacts WHERE user_id = pg_temp.person('25');
UPDATE public.customer_profiles SET ride_preferences = '{"quiet_mode": true}' WHERE user_id = pg_temp.person('25');
SELECT pg_temp.expect('A5 a contact the person deleted does not come back with other changes', pg_temp.contacts('25'), NULL);

SELECT pg_temp.expect('A6 a phone that gets no SMS saves as before', pg_temp.save_profile('26', '{"name": "Fijo", "phone": "78320000"}'), 'saved');
SELECT pg_temp.expect('A6 and adds nobody', pg_temp.contacts('26'), NULL);
SELECT pg_temp.expect('A7 a profile without a contact', pg_temp.save_profile('27', NULL), 'saved');
REVOKE INSERT ON public.trusted_contacts FROM authenticated;
SELECT pg_temp.expect('A10 any other failure of the copy does not break the profile', pg_temp.save_profile('29', '{"name": "Hugo", "phone": "+5355550291"}'), 'saved');
GRANT INSERT ON public.trusted_contacts TO authenticated;
SELECT pg_temp.expect('A10 and the profile has it', (SELECT emergency_contact->>'name' FROM public.customer_profiles WHERE user_id = pg_temp.person('29')), 'Hugo');
SELECT pg_temp.expect('A8 an app cannot skip the rule of the one being edited', (
  SELECT pg_temp.save_profile('23', '{"name": "Nueva", "phone": "+5355550239"}') || ' ' || pg_temp.contacts('23')), 'saved Caro +5355550232 share emergency');

SELECT pg_temp.expect('A9 without a relationship the first request saves', pg_temp.save_profile('28', '{"name": "Gil", "phone": "+5355550281", "relationship": ""}'), 'saved');
SELECT pg_temp.expect('A9 the second one, with its null relationship, gets the error the app ignores', pg_temp.add_without_relationship('28', 'Gil', '+5355550281'), '23505');
SELECT pg_temp.expect('A9 and the contact is there for the SOS', pg_temp.contacts('28'), 'Gil +5355550281 emergency');

-- ── B: the whole save of that screen, as the installed app makes it (1.8.1:
-- apps/client/app/profile/emergency-contact.tsx and trustedContactService.addContact): first the
-- profile; then, when the screen opened with no emergency contact in the list, addContact, which
-- counts the person's contacts and stops at 5 before its insert (MAX_CONTACTS, "Maximum contacts
-- reached") and sends a null relationship when it was left empty. The screen ignores only the
-- duplicate error (23505). screen_save returns what the person reads: 'saved' or 'failed <why>'.
INSERT INTO public.users (id) SELECT pg_temp.person(n::text) FROM generate_series(30, 39) n;

CREATE OR REPLACE FUNCTION pg_temp.app_add(p_n text, p_name text, p_phone text, p_relationship text, p_emergency boolean)
RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  v_count bigint;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', pg_temp.person(p_n)::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_count FROM public.trusted_contacts WHERE user_id = pg_temp.person(p_n);
  IF v_count >= 5 THEN
    RESET ROLE;
    RETURN 'MAX_CONTACTS';
  END IF;
  INSERT INTO public.trusted_contacts (user_id, name, phone, relationship, auto_share, is_emergency)
  VALUES (pg_temp.person(p_n), p_name, p_phone, nullif(p_relationship, ''), true, p_emergency);
  RESET ROLE;
  RETURN 'saved';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RETURN SQLSTATE;
END
$f$;
-- p_loaded: the phone of the emergency contact the screen loaded when it opened (null: none). A
-- retry is the same screen, so it keeps what it loaded before the first try.
CREATE OR REPLACE FUNCTION pg_temp.screen_save(p_n text, p_loaded text, p_contact jsonb) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  v_result text := pg_temp.save_profile(p_n, p_contact);
BEGIN
  IF v_result = 'saved' THEN
    IF p_loaded IS NOT NULL THEN
      v_result := pg_temp.edit_contact(p_n, p_loaded, p_contact->>'name', p_contact->>'phone');
    ELSE
      v_result := pg_temp.app_add(p_n, p_contact->>'name', p_contact->>'phone', coalesce(p_contact->>'relationship', ''), true);
      IF v_result = '23505' THEN
        v_result := 'saved';
      END IF;
    END IF;
  END IF;
  RETURN CASE WHEN v_result = 'saved' THEN 'saved' ELSE 'failed ' || v_result END;
END
$f$;
-- p_count contacts that are neither emergency contacts nor get the ride SMS; the first one has the
-- phone p_first when it is given.
CREATE OR REPLACE FUNCTION pg_temp.seed(p_n text, p_count int, p_first text DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.trusted_contacts (user_id, name, phone, auto_share, is_emergency)
  SELECT pg_temp.person(p_n), 'K' || i, CASE WHEN i = 1 AND p_first IS NOT NULL THEN p_first ELSE '+53555' || p_n || lpad(i::text, 3, '0') END, false, false
  FROM generate_series(1, p_count) i
$f$;
CREATE OR REPLACE FUNCTION pg_temp.how_many(p_n text, p_phone text DEFAULT NULL) RETURNS text LANGUAGE sql AS $f$
  SELECT count(*)::text FROM public.trusted_contacts WHERE user_id = pg_temp.person(p_n) AND (p_phone IS NULL OR phone = p_phone)
$f$;
CREATE OR REPLACE FUNCTION pg_temp.contact(p_n text, p_phone text) RETURNS text LANGUAGE sql AS $f$
  SELECT concat_ws(' ', name, phone, quote_literal(relationship), CASE WHEN auto_share THEN 'share' END, CASE WHEN is_emergency THEN 'emergency' END)
  FROM public.trusted_contacts WHERE user_id = pg_temp.person(p_n) AND phone = p_phone
$f$;

-- The fifth contact (R1-01 of the review of #1442): with 4, a copy would be the fifth, and the app
-- would count 5 before its insert.
SELECT pg_temp.seed('30', 4);
SELECT pg_temp.expect('B1 with 4 contacts the save of the first emergency contact says saved',
  pg_temp.screen_save('30', NULL, '{"name": "Ana", "phone": "+5355550300", "relationship": "Tía"}'), 'saved');
SELECT pg_temp.expect('B1 and adds one contact, by the app''s own insert', pg_temp.how_many('30') || ' ' || pg_temp.contact('30', '+5355550300'),
  '5 Ana +5355550300 ''Tía'' share emergency');

-- With 4, the first request reached the server and its answer was lost: the app said it failed,
-- and the person saves again from the same screen.
SELECT pg_temp.seed('31', 4);
SELECT pg_temp.expect('B2 the first try: the profile', pg_temp.save_profile('31', '{"name": "Bea", "phone": "+5355550310", "relationship": "Prima"}'), 'saved');
SELECT pg_temp.expect('B2 the retry says saved',
  pg_temp.screen_save('31', NULL, '{"name": "Bea", "phone": "+5355550310", "relationship": "Prima"}'), 'saved');
SELECT pg_temp.expect('B2 with one contact more, not two', pg_temp.how_many('31') || ' ' || pg_temp.how_many('31', '+5355550310'), '5 1');

SELECT pg_temp.seed('32', 3);
SELECT pg_temp.expect('B3 with 3 contacts it says saved',
  pg_temp.screen_save('32', NULL, '{"name": "Cira", "phone": "+5355550320", "relationship": "Abuela"}'), 'saved');
SELECT pg_temp.expect('B3 and the copy is the one contact added: SOS yes, ride SMS no', pg_temp.how_many('32') || ' ' || pg_temp.contact('32', '+5355550320'),
  '4 Cira +5355550320 ''Abuela'' emergency');

-- With 3, the profile reached the server and the second request was lost.
SELECT pg_temp.seed('33', 3);
SELECT pg_temp.expect('B4 the first try: the profile', pg_temp.save_profile('33', '{"name": "Dora", "phone": "+5355550330", "relationship": "Madre"}'), 'saved');
SELECT pg_temp.expect('B4 the retry says saved',
  pg_temp.screen_save('33', NULL, '{"name": "Dora", "phone": "+5355550330", "relationship": "Madre"}'), 'saved');
SELECT pg_temp.expect('B4 with one contact more, not two', pg_temp.how_many('33') || ' ' || pg_temp.how_many('33', '+5355550330'), '4 1');

SELECT pg_temp.seed('34', 4);
SELECT pg_temp.expect('B5 with 4 contacts and no relationship it says saved',
  pg_temp.screen_save('34', NULL, '{"name": "Elio", "phone": "+5355550340", "relationship": ""}'), 'saved');
SELECT pg_temp.expect('B5 with an empty relationship', pg_temp.how_many('34') || ' ' || pg_temp.contact('34', '+5355550340'),
  '5 Elio +5355550340 '''' share emergency');

SELECT pg_temp.expect('B6 with no contacts and no relationship it says saved',
  pg_temp.screen_save('35', NULL, '{"name": "Fela", "phone": "+5355550350", "relationship": ""}'), 'saved');
SELECT pg_temp.expect('B6 one contact', pg_temp.how_many('35') || ' ' || pg_temp.contact('35', '+5355550350'), '1 Fela +5355550350 '''' emergency');

-- The phone is already in the list.
SELECT pg_temp.seed('36', 4, '+5355550360');
SELECT pg_temp.expect('B7 with 4 contacts, one of them, it says saved',
  pg_temp.screen_save('36', NULL, '{"name": "Gema", "phone": "+5355550360", "relationship": "Amiga"}'), 'saved');
SELECT pg_temp.expect('B7 and marks that one', pg_temp.how_many('36') || ' ' || pg_temp.contact('36', '+5355550360'), '4 K1 +5355550360 '''' emergency');
SELECT pg_temp.seed('37', 5, '+5355550370');
SELECT pg_temp.expect('B8 with a full list, one of them: the app counts 5 before its insert and says it failed',
  pg_temp.screen_save('37', NULL, '{"name": "Hilda", "phone": "+5355550370", "relationship": "Amiga"}'), 'failed MAX_CONTACTS');
SELECT pg_temp.expect('B8 but the SOS reaches that one', pg_temp.how_many('37') || ' ' || pg_temp.contact('37', '+5355550370'), '5 K1 +5355550370 '''' emergency');
SELECT pg_temp.seed('38', 5);
SELECT pg_temp.expect('B9 with a full list and a new phone it says it failed',
  pg_temp.screen_save('38', NULL, '{"name": "Ines", "phone": "+5355550380", "relationship": "Tía"}'), 'failed MAX_CONTACTS');
SELECT pg_temp.expect('B9 and adds nobody', pg_temp.how_many('38') || ' ' || pg_temp.how_many('38', '+5355550380'), '5 0');

-- The list of contacts of the installed apps (AddContactSheet), with the relationship left empty.
SELECT pg_temp.expect('B10 a contact without a relationship is saved', pg_temp.app_add('39', 'Ivo', '+5355550390', '', false), 'saved');
SELECT pg_temp.expect('B10 with an empty one', pg_temp.contact('39', '+5355550390'), 'Ivo +5355550390 '''' share');

-- ── S: the SOS ──
INSERT INTO public.incident_reports (type, reported_by) VALUES ('sos', pg_temp.person('1')), ('sos', pg_temp.person('22'));
SELECT pg_temp.expect('S1 the SOS texts the contact that was only in the profile',
  (SELECT string_agg(body->>'phone', ',') FROM net._calls WHERE body->>'user_id' = pg_temp.person('1')::text), '+5355550101');
SELECT pg_temp.expect('S2 and the one the app called saved',
  (SELECT string_agg(body->>'phone', ',') FROM net._calls WHERE body->>'user_id' = pg_temp.person('22')::text), '+5355550221');

-- ── G ──
DO $t$
BEGIN
  IF to_regprocedure('public.tg_customer_profiles_emergency_contact()') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('G1 the trigger function exists', NULL);
  ELSIF has_function_privilege('anon', 'public.tg_customer_profiles_emergency_contact()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_customer_profiles_emergency_contact()', 'EXECUTE')
     OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.tg_customer_profiles_emergency_contact()'::regprocedure) THEN
    INSERT INTO rehearsal._t_fail VALUES ('G1 no client runs it, and it has no rights of its own', NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.tg_customer_profiles_emergency_contact()')
                 AND 'lock_timeout=2s' = ANY (proconfig)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('G3 a wait on a lock cannot outlast the handler', NULL);
  END IF;
  IF to_regprocedure('public.tg_trusted_contacts_relationship_default()') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('G4 the function of the empty relationship exists', NULL);
  ELSIF has_function_privilege('anon', 'public.tg_trusted_contacts_relationship_default()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_trusted_contacts_relationship_default()', 'EXECUTE')
     OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.tg_trusted_contacts_relationship_default()'::regprocedure) THEN
    INSERT INTO rehearsal._t_fail VALUES ('G4 no client runs it, and it has no rights of its own', NULL);
  END IF;
END
$t$;
SELECT pg_temp.expect('G2 the limit is on again', pg_temp.add_contact('4', 'Séptimo', '+5355550199'), '23514');
