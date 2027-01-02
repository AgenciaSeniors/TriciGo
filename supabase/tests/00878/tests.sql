-- Rehearsal checks of 00878. Each writes what does not hold in rehearsal._t_fail.
CREATE FUNCTION rehearsal.chk(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $f$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $f$;

-- What PostgREST does with a request: the claims of the token, its role, the statement. Returns what it
-- answered ('' for nothing) or the error, as the person would get it.
CREATE FUNCTION rehearsal.ask(p_who text, p_sql text, p_role text DEFAULT 'authenticated') RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v_out text; v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_who = '' THEN '' ELSE jsonb_build_object(
    'sub', '00000000-0000-0000-0000-0000000000' || left(p_who, 1) || '1',
    'session_id', '10000000-0000-0000-0000-0000000000' || p_who)::text END, true);
  PERFORM set_config('role', p_role, true);
  BEGIN
    EXECUTE p_sql INTO v_out;
    v_out := COALESCE(v_out, '');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    v_out := SQLSTATE || ' ' || SQLERRM || ' ' || v_detail;
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_out;
END
$f$;

CREATE FUNCTION rehearsal.address(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT CASE WHEN p_name LIKE 'https:%' THEN p_name ELSE 'https://fcm.googleapis.com/fcm/send/' || p_name END $f$;
-- p_who: 'a1' is Ana on her first browser, 'a2' on her second one, 'b1' Beto.
CREATE FUNCTION rehearsal.turn_on(p_who text, p_browser text, p_point text DEFAULT 'B' || repeat('x', 86), p_sixteen text DEFAULT repeat('y', 22), p_role text DEFAULT 'authenticated')
RETURNS text LANGUAGE sql AS $f$
  SELECT rehearsal.ask(p_who, format('SELECT '''' FROM public.register_web_push(%L, %L, %L)', rehearsal.address(p_browser), p_point, p_sixteen), p_role) $f$;
CREATE FUNCTION rehearsal.turn_off(p_who text, p_browser text, p_role text DEFAULT 'authenticated') RETURNS text LANGUAGE sql AS $f$
  SELECT rehearsal.ask(p_who, format('SELECT '''' FROM public.unregister_web_push(%L)', rehearsal.address(p_browser)), p_role) $f$;
CREATE FUNCTION rehearsal.is_on(p_who text, p_browser text, p_role text DEFAULT 'authenticated') RETURNS text LANGUAGE sql AS $f$
  SELECT rehearsal.ask(p_who, format('SELECT public.is_web_push_on(%L)::text', rehearsal.address(p_browser)), p_role) $f$;
-- What the worker asks, with no session: p_id is what a notice carries.
CREATE FUNCTION rehearsal.is_current(p_id uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT rehearsal.ask('', format('SELECT public.is_web_push_current(%L)::text', p_id), 'anon') $f$;
CREATE FUNCTION rehearsal.id_of(p_browser text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_id uuid;
BEGIN
  EXECUTE 'SELECT id FROM public.web_push_subscriptions WHERE endpoint = $1' INTO v_id USING rehearsal.address(p_browser);
  RETURN v_id;
EXCEPTION WHEN undefined_table THEN RETURN NULL;
END
$f$;
-- Who gets notices and where: 'Ana:one Beto:two'.
CREATE FUNCTION rehearsal.browsers() RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_out text;
BEGIN
  EXECUTE $q$ SELECT COALESCE(string_agg(u.full_name || ':' || regexp_replace(w.endpoint, '^.*/', ''), ' '
                               ORDER BY u.full_name COLLATE "C", w.endpoint COLLATE "C"), 'none')
                FROM public.web_push_subscriptions w JOIN public.users u ON u.id = w.user_id $q$ INTO v_out;
  RETURN v_out;
EXCEPTION WHEN undefined_table THEN RETURN 'no table';
END
$f$;
-- (Each step goes in a statement of its own: a query does not see what a function it calls writes. Where
-- the answer is also the detail, the request arrives twice, as one that a phone repeats: TG-499.)

SELECT rehearsal.chk('T1 Ana turns them on', rehearsal.turn_on('a1', 'one') = '', rehearsal.turn_on('a1', 'one'));
SELECT rehearsal.chk('T2 once, although it arrived twice', rehearsal.browsers() = 'Ana:one', rehearsal.browsers());
SELECT rehearsal.chk('T3 her browser says on', rehearsal.is_on('a1', 'one') = 'true', rehearsal.is_on('a1', 'one'));
SELECT rehearsal.chk('T4 another address, her other browser and another person do not',
  rehearsal.is_on('a1', 'other') = 'false' AND rehearsal.is_on('a2', 'one') = 'false' AND rehearsal.is_on('b1', 'one') = 'false');
SELECT rehearsal.chk('T5 the browser got a new address', rehearsal.turn_on('a1', 'one-again') = '');
SELECT rehearsal.chk('T6 the old one is not kept', rehearsal.browsers() = 'Ana:one-again', rehearsal.browsers());

-- Two people on one browser.
SELECT rehearsal.chk('T7 Beto turns them on where Ana had them', rehearsal.turn_on('b1', 'one-again') = '');
SELECT rehearsal.chk('T8 that browser is only his', rehearsal.browsers() = 'Beto:one-again', rehearsal.browsers());
SELECT rehearsal.chk('T9 Ana on two browsers', rehearsal.turn_on('a1', 'desk') = '' AND rehearsal.turn_on('a2', 'phone') = '');
SELECT rehearsal.chk('T29 a request to turn off an address that was left behind, or of somebody else',
  rehearsal.turn_off('a1', 'one') = '' AND rehearsal.turn_off('a1', 'phone') = '' AND rehearsal.turn_off('a1', 'one-again') = '');
SELECT rehearsal.chk('T30 turns nothing off', rehearsal.browsers() = 'Ana:desk Ana:phone Beto:one-again', rehearsal.browsers());
SELECT rehearsal.chk('T10 turning them off on one', rehearsal.turn_off('a1', 'desk') = '', rehearsal.turn_off('a1', 'desk'));
SELECT rehearsal.chk('T11 leaves the other one and the other person', rehearsal.browsers() = 'Ana:phone Beto:one-again', rehearsal.browsers());

-- Signing out, as GoTrue does it: it deletes the session and knows nothing of this table.
SELECT rehearsal.chk('T12 Ana has both again', rehearsal.turn_on('a1', 'desk') = '');
CREATE TABLE rehearsal.sent AS SELECT rehearsal.id_of('desk') AS desk, rehearsal.id_of('phone') AS phone;
SELECT rehearsal.chk('T31 a notice on its way to either may be shown', rehearsal.is_current(desk) = 'true' AND rehearsal.is_current(phone) = 'true', rehearsal.is_current(desk)) FROM rehearsal.sent;
SET ROLE supabase_auth_admin;
DELETE FROM auth.sessions WHERE id = '10000000-0000-0000-0000-0000000000a1';
RESET ROLE;
SELECT rehearsal.chk('T13 signing out takes the browser with it, and only that one', rehearsal.browsers() = 'Ana:phone Beto:one-again', rehearsal.browsers());
SELECT rehearsal.chk('T32 the one to the browser she signed out of may not any more, and the other one may',
  rehearsal.is_current(desk) = 'false' AND rehearsal.is_current(phone) = 'true', rehearsal.is_current(desk)) FROM rehearsal.sent;
SELECT rehearsal.chk('T33 turning them on again on that browser', rehearsal.turn_on('a2', 'phone') = '');
SELECT rehearsal.chk('T34 does not bring back what was sent before', rehearsal.is_current(phone) = 'false' AND rehearsal.is_current(rehearsal.id_of('phone')) = 'true') FROM rehearsal.sent;
SELECT rehearsal.chk('T14 a token that outlived its session turns nothing on', rehearsal.turn_on('a1', 'late') LIKE 'P0001 %web_push_no_session', rehearsal.turn_on('a1', 'late'));
SELECT rehearsal.chk('T15 and changes nothing', rehearsal.browsers() = 'Ana:phone Beto:one-again', rehearsal.browsers());
SELECT rehearsal.chk('T16 not even the browser of somebody else', rehearsal.turn_on('a1', 'one-again') LIKE 'P0001 %web_push_no_session');
SELECT rehearsal.chk('T17 which is still his', rehearsal.browsers() = 'Ana:phone Beto:one-again', rehearsal.browsers());

-- Only the address of a push service: our server writes to it.
-- rehearsal.cases is endpoints.psv, which run.sh loads.
SELECT rehearsal.chk('T18 the cases arrived', (SELECT count(*) > 10 FROM rehearsal.cases));
CREATE TABLE rehearsal.answers AS
  SELECT taken, endpoint, rehearsal.ask('c1', format('SELECT '''' FROM public.register_web_push(%L, %L, %L)', endpoint, 'B' || repeat('x', 86), repeat('y', 22))) AS answer
    FROM rehearsal.cases;
SELECT rehearsal.chk('T19 address ' || endpoint, CASE taken WHEN 'yes' THEN answer = '' ELSE answer LIKE 'P0001 %web_push_not_supported' END, answer)
  FROM rehearsal.answers;
SELECT rehearsal.chk('T20 no error has the address', NOT bool_or(position(endpoint IN answer) > 0)) FROM rehearsal.answers;
SELECT rehearsal.chk('T21 nor any other kind of key', rehearsal.turn_on('c1', 'x', 'short') LIKE 'P0001 %web_push_not_supported'
  AND rehearsal.turn_on('c1', 'x', p_sixteen => 'short') LIKE 'P0001 %web_push_not_supported'
  AND rehearsal.turn_on('c1', 'x', NULL) LIKE 'P0001 %web_push_not_supported'
  AND rehearsal.turn_on('c1', repeat('x', 2000)) LIKE 'P0001 %web_push_not_supported');

-- Who may do what.
SELECT rehearsal.chk('T22 without signing in there is nothing to call', rehearsal.turn_on('', 'x', p_role => 'anon') LIKE '42501 %'
  AND rehearsal.turn_off('', 'x', 'anon') LIKE '42501 %' AND rehearsal.is_on('', 'x', 'anon') LIKE '42501 %');
SELECT rehearsal.chk('T23 a person does not touch the table', bool_and(rehearsal.ask('b1', q, r) LIKE '42501 %'), string_agg(r || ' ' || rehearsal.ask('b1', q, r), ' | '))
  FROM unnest(ARRAY['anon', 'authenticated']) AS r, unnest(ARRAY[
    'SELECT endpoint FROM public.web_push_subscriptions LIMIT 1',
    'DELETE FROM public.web_push_subscriptions WHERE true RETURNING id::text',
    'UPDATE public.web_push_subscriptions SET user_id = user_id WHERE true RETURNING id::text',
    $q$INSERT INTO public.web_push_subscriptions (user_id, session_id, endpoint, p256dh, auth) VALUES (gen_random_uuid(), gen_random_uuid(), 'x', 'x', 'x') RETURNING id::text$q$]) AS q;
SELECT rehearsal.chk('T24 send-push reads them', rehearsal.ask('', 'SELECT count(*)::text FROM public.web_push_subscriptions', 'service_role') = '3',
  rehearsal.ask('', 'SELECT count(*)::text FROM public.web_push_subscriptions', 'service_role'));
SELECT rehearsal.chk('T25 and forgets one that is gone', rehearsal.ask('',
  $q$DELETE FROM public.web_push_subscriptions WHERE endpoint LIKE '%/phone' RETURNING 'gone'$q$, 'service_role') = 'gone');
SELECT rehearsal.chk('T26 nobody writes another address, however', rehearsal.ask('',
  $q$UPDATE public.web_push_subscriptions SET endpoint = 'https://evil.example/' || id WHERE true RETURNING 'changed'$q$, 'service_role') LIKE '23514 %');

-- The account goes, and its address with it.
SELECT rehearsal.chk('T27 before', rehearsal.browsers() LIKE 'Beto:one-again Caro:%', rehearsal.browsers());
SET ROLE supabase_auth_admin;
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000b1';
RESET ROLE;
SELECT rehearsal.chk('T28 deleting the account deletes it', rehearsal.browsers() LIKE 'Caro:%' AND rehearsal.browsers() NOT LIKE '%Beto%', rehearsal.browsers());
