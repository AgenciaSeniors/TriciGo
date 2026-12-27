-- Rehearsal checks of 00824. Each writes what does not hold in rehearsal._t_fail.
CREATE FUNCTION rehearsal.chk(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $f$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $f$;
GRANT EXECUTE ON FUNCTION rehearsal.chk(text, boolean, text) TO PUBLIC;

-- Who has a phone, by first name.
CREATE FUNCTION rehearsal.owners(p_token text) RETURNS text LANGUAGE sql AS $f$
  SELECT COALESCE(string_agg(u.full_name, ',' ORDER BY u.full_name COLLATE "C"), 'nobody')
    FROM public.user_devices d JOIN public.users u ON u.id = d.user_id WHERE d.push_token = p_token $f$;

-- What the apps send when they register a phone: the upsert of notificationService.registerPushToken,
-- as the signed-in person. Returns 'ok' or the SQLSTATE that refused it.
CREATE FUNCTION rehearsal.register(p_me uuid, p_for uuid, p_token text, p_role text DEFAULT 'authenticated') RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v_out text := 'ok';
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(p_me::text, ''), true);
  PERFORM set_config('role', p_role, true);
  BEGIN
    INSERT INTO public.user_devices (user_id, push_token, platform) VALUES (p_for, p_token, 'ios')
    ON CONFLICT (user_id, push_token) DO UPDATE
      SET user_id = EXCLUDED.user_id, push_token = EXCLUDED.push_token, platform = EXCLUDED.platform;
  EXCEPTION WHEN OTHERS THEN v_out := SQLSTATE;
  END;
  PERFORM set_config('role', 'none', true);
  RETURN v_out;
END
$f$;
\set ana '''00000000-0000-0000-0000-0000000000a1'''
\set beto '''00000000-0000-0000-0000-0000000000b1'''
\set caro '''00000000-0000-0000-0000-0000000000c1'''

SELECT rehearsal.chk('T0 the migration itself deletes nothing',
  rehearsal.owners('ExponentPushToken[old-shared]') = 'Ana,Beto', rehearsal.owners('ExponentPushToken[old-shared]'));

-- A phone that changes hands.
SELECT rehearsal.chk('T1 Ana registers two phones and Caro one', rehearsal.register(:ana, :ana, 'phone-1') = 'ok'
  AND rehearsal.register(:ana, :ana, 'phone-2') = 'ok' AND rehearsal.register(:caro, :caro, 'phone-3') = 'ok');
SELECT rehearsal.chk('T2 Beto signs in on phone-1', rehearsal.register(:beto, :beto, 'phone-1') = 'ok');
SELECT rehearsal.chk('T3 phone-1 is only his', rehearsal.owners('phone-1') = 'Beto', rehearsal.owners('phone-1'));
SELECT rehearsal.chk('T4 the other phones are as they were',
  rehearsal.owners('phone-2') = 'Ana' AND rehearsal.owners('phone-3') = 'Caro',
  rehearsal.owners('phone-2') || ' / ' || rehearsal.owners('phone-3'));
SELECT rehearsal.chk('T5 Ana signs in again: it is hers again', rehearsal.register(:ana, :ana, 'phone-1') = 'ok'
  AND rehearsal.owners('phone-1') = 'Ana', rehearsal.owners('phone-1'));

-- The apps register the same phone again and again: the row stays the same one.
-- (Each registration goes in a statement of its own: a query does not see what a function it calls writes.)
UPDATE public.user_devices SET platform = 'android' WHERE push_token = 'phone-2';
CREATE TEMP TABLE before AS SELECT id, created_at FROM public.user_devices WHERE push_token = 'phone-2';
SELECT rehearsal.chk('T6 the same account again', rehearsal.register(:ana, :ana, 'phone-2') = 'ok');
SELECT rehearsal.chk('T6b keeps its row',
  EXISTS (SELECT 1 FROM public.user_devices d JOIN before b USING (id, created_at) WHERE d.platform = 'ios')
  AND (SELECT count(*) FROM public.user_devices WHERE push_token = 'phone-2') = 1);

-- The rows of before the migration: whoever opens the app keeps the phone, also when the row exists.
SELECT rehearsal.chk('T7 a phone with two accounts heals when one of them opens the app',
  rehearsal.register(:ana, :ana, 'ExponentPushToken[old-shared]') = 'ok'
  AND rehearsal.owners('ExponentPushToken[old-shared]') = 'Ana',
  rehearsal.owners('ExponentPushToken[old-shared]'));

SELECT rehearsal.chk('T7b with the row it already had',
  EXISTS (SELECT 1 FROM public.user_devices WHERE id = '10000000-0000-0000-0000-000000000001'));

-- A registration that the policies refuse takes nobody's phone.
SELECT rehearsal.chk('T8 nobody registers a phone for somebody else', rehearsal.register(:beto, :caro, 'phone-2') = '42501'
  AND rehearsal.owners('phone-2') = 'Ana', rehearsal.owners('phone-2'));
SELECT rehearsal.chk('T9 nor without a session', rehearsal.register(NULL, :caro, 'phone-2', 'anon') = '42501'
  AND rehearsal.owners('phone-2') = 'Ana', rehearsal.owners('phone-2'));

-- A row without a token is not a phone.
SELECT rehearsal.register(:ana, :ana, NULL), rehearsal.register(:beto, :beto, NULL);
SELECT rehearsal.chk('T10 a row without a token leaves the others alone',
  (SELECT count(*) = 2 FROM public.user_devices WHERE push_token IS NULL)
  AND (SELECT count(*) = 0 FROM public.rpc_attempt_log));

-- The cleanup never costs the registration.
CREATE FUNCTION rehearsal.no_delete() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN RAISE EXCEPTION 'deleting is broken'; END $f$;
CREATE TRIGGER no_delete BEFORE DELETE ON public.user_devices FOR EACH ROW EXECUTE FUNCTION rehearsal.no_delete();
SELECT rehearsal.chk('T11 with the cleanup broken, the phone is registered', rehearsal.register(:caro, :caro, 'phone-2') = 'ok'
  AND rehearsal.owners('phone-2') = 'Ana,Caro', rehearsal.owners('phone-2'));
SELECT rehearsal.chk('T12 and it leaves a trace, without the token',
  (SELECT count(*) = 1 AND bool_and(target_id = :caro AND outcome = 'cleanup_failed' AND metadata::text NOT LIKE '%phone-2%'
     AND metadata->>'sqlstate' = 'P0001')
   FROM public.rpc_attempt_log WHERE rpc_name = 'user_devices_one_account'),
  (SELECT string_agg(outcome || ' ' || metadata::text, ' | ') FROM public.rpc_attempt_log));
DROP TRIGGER no_delete ON public.user_devices;

SELECT rehearsal.chk('T13 no client runs the function',
  (SELECT count(*) = 1 AND NOT bool_or(has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE'))
     FROM pg_proc WHERE proname = 'tg_user_devices_one_account'));
SELECT rehearsal.chk('T14 an index finds the token',
  EXISTS (SELECT 1 FROM pg_indexes WHERE tablename = 'user_devices' AND indexdef LIKE '%(push_token)'));

-- Many rows in one request: the locks it holds stay few.
DO $t$
BEGIN
  INSERT INTO public.user_devices (user_id, push_token)
  SELECT '00000000-0000-0000-0000-0000000000c1', 'bulk-' || i FROM generate_series(1, 3000) AS i;
  PERFORM rehearsal.chk('T15 3000 phones in one request hold 256 locks at most',
    (SELECT count(*) BETWEEN 1 AND 256 FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()),
    (SELECT count(*)::text FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()));
END $t$;
