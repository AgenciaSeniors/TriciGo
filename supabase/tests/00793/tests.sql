-- Checks of the 00793 rehearsal (submit_corporate_client_request_keyed). A check
-- that does not hold inserts a row into rehearsal._t_fail; run.sh prints it as
-- FAIL. Without the migration every check that calls the new functions fails.
-- The race on two connections (section C) is in run.sh.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

CREATE FUNCTION rehearsal.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
END $$;
CREATE FUNCTION rehearsal.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;

CREATE FUNCTION rehearsal.req() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"sector":"salud","comments":"hola"}'::jsonb $$;

-- The standard keyed request.
CREATE FUNCTION rehearsal.submit(p_expected uuid, p_key uuid, p_name text DEFAULT 'Acme', p_request jsonb DEFAULT rehearsal.req())
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  RETURN public.submit_corporate_client_request_keyed(p_expected, p_key, p_name, '+5351111111', NULL, NULL, '08:00', '18:00', p_request);
END $$;

-- Calls p_sql as p_uid and returns the account id it got ('' on no row).
CREATE TABLE rehearsal.got (name text PRIMARY KEY, account_id text);
GRANT INSERT, SELECT ON rehearsal.got TO PUBLIC;

CREATE FUNCTION rehearsal.expect_error(p_name text, p_sql text, p_expect text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_msg text; v_detail text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    PERFORM rehearsal.reset();
    IF position(p_expect IN coalesce(v_msg, '') || ' ' || coalesce(v_detail, '')) = 0 THEN
      PERFORM rehearsal.fail(p_name, 'wrong error: ' || coalesce(v_msg, '') || ' / ' || coalesce(v_detail, ''));
    END IF;
    RETURN;
  END;
  PERFORM rehearsal.reset();
  PERFORM rehearsal.fail(p_name, 'expected an error with ' || p_expect || ', it succeeded');
END $$;

CREATE FUNCTION rehearsal.expect_ok(p_name text, p_sql text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    PERFORM rehearsal.reset();
    PERFORM rehearsal.fail(p_name, SQLERRM);
    RETURN;
  END;
  PERFORM rehearsal.reset();
END $$;

CREATE FUNCTION rehearsal.check(p_name text, p_ok boolean) RETURNS void LANGUAGE sql AS $$
  SELECT rehearsal.fail(p_name, 'got ' || coalesce(p_ok::text, 'NULL')) WHERE p_ok IS NOT TRUE
$$;

-- Count of receipts matching p_where, or NULL when the table does not exist yet.
CREATE FUNCTION rehearsal.receipts(p_where text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  IF to_regclass('public.corporate_request_receipts') IS NULL THEN RETURN NULL; END IF;
  EXECUTE 'SELECT count(*) FROM public.corporate_request_receipts WHERE ' || p_where INTO n;
  RETURN n;
END $$;

CREATE FUNCTION rehearsal.fn() RETURNS regprocedure LANGUAGE sql AS $$
  SELECT to_regprocedure('public.submit_corporate_client_request_keyed(uuid,uuid,text,text,text,text,time without time zone,time without time zone,jsonb)')
$$;
CREATE FUNCTION rehearsal.lookup_fn() RETURNS regprocedure LANGUAGE sql AS $$
  SELECT to_regprocedure('public.get_corporate_client_request_receipt(uuid)')
$$;

-- Alice aaaa, Bob bbbb (customers), Carol cccc (admin), Dave dddd (driver).
-- Keys: k1 1111…, k2 2222…, k3 3333…

-- P. privileges
SELECT rehearsal.check('P1 the keyed function exists, SECURITY DEFINER, empty search_path',
  coalesce((SELECT prosecdef AND 'search_path=""' = ANY (proconfig) FROM pg_proc WHERE oid = rehearsal.fn()), false));
SELECT rehearsal.check('P2 only authenticated can execute the keyed function and the lookup',
  rehearsal.fn() IS NOT NULL AND rehearsal.lookup_fn() IS NOT NULL
  AND NOT has_function_privilege('anon', rehearsal.fn(), 'EXECUTE')
  AND NOT has_function_privilege('anon', rehearsal.lookup_fn(), 'EXECUTE')
  AND has_function_privilege('authenticated', rehearsal.fn(), 'EXECUTE')
  AND has_function_privilege('authenticated', rehearsal.lookup_fn(), 'EXECUTE'));
SELECT rehearsal.check('P3 the receipts table has RLS, no policies, and no grants to anon or authenticated',
  to_regclass('public.corporate_request_receipts') IS NOT NULL
  AND (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.corporate_request_receipts'))
  AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = to_regclass('public.corporate_request_receipts'))
  AND NOT has_table_privilege('anon', 'public.corporate_request_receipts', 'SELECT, INSERT, UPDATE, DELETE')
  AND NOT has_table_privilege('authenticated', 'public.corporate_request_receipts', 'SELECT, INSERT, UPDATE, DELETE')
  AND has_table_privilege('service_role', 'public.corporate_request_receipts', 'SELECT'));
SELECT rehearsal.expect_error('P4 anon calling the keyed function is denied',
  $$ SET LOCAL ROLE anon; SELECT rehearsal.submit(NULL, '11111111-1111-4111-8111-111111111111') $$, 'permission denied');
SELECT rehearsal.expect_error('P5 anon calling the lookup is denied',
  $$ SET LOCAL ROLE anon; SELECT public.get_corporate_client_request_receipt('11111111-1111-4111-8111-111111111111') $$, 'permission denied');
SELECT rehearsal.expect_error('P6 an authenticated client cannot read receipts directly',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT count(*) FROM public.corporate_request_receipts $$, 'permission denied');
SELECT rehearsal.expect_error('P7 no JWT is refused before anything is written',
  $$ SELECT rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111') $$, 'session_mismatch');
SELECT rehearsal.expect_error('P8 a draft of another user is refused',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT rehearsal.submit('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111') $$,
  'corporate_request_session_changed');
SELECT rehearsal.expect_error('P9 a missing request id is refused',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', NULL) $$,
  'corporate_request_key_missing');
SELECT rehearsal.check('P10 the refused calls wrote nothing',
  NOT EXISTS (SELECT 1 FROM corporate_accounts)
  AND coalesce(rehearsal.receipts('true'), 0) = 0);

-- R. replay of the same request id
SELECT rehearsal.expect_ok('R1 Alice submits with k1',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     INSERT INTO rehearsal.got SELECT 'R1', rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111')->>'id' $$);
SELECT rehearsal.expect_ok('R2 Alice replays k1 with the same fields (lost response)',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     INSERT INTO rehearsal.got SELECT 'R2', rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111')->>'id' $$);
SELECT rehearsal.check('R3 the replay returned the original account',
  (SELECT account_id FROM rehearsal.got WHERE name = 'R1') IS NOT NULL
  AND (SELECT account_id FROM rehearsal.got WHERE name = 'R1') = (SELECT account_id FROM rehearsal.got WHERE name = 'R2'));
SELECT rehearsal.check('R4 Alice has exactly one account, one admin membership and one corporate wallet',
  (SELECT count(*) FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 1
  AND (SELECT count(*) FROM corporate_employees WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND role = 'admin') = 1
  AND (SELECT count(*) FROM wallet_accounts WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND account_type = 'corporate_cash') = 1);
SELECT rehearsal.check('R5 the account keeps its hours and pending status, and the wallet balance is 0',
  (SELECT bool_and(status = 'pending' AND allowed_hours_start = '08:00' AND allowed_hours_end = '18:00' AND NOT is_fleet_owner)
     FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  AND (SELECT bool_and(balance = 0) FROM wallet_accounts WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
SELECT rehearsal.check('R6 one receipt points at the account',
  rehearsal.receipts(format('owner_id = %L AND account_id::text = %L',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (SELECT account_id FROM rehearsal.got WHERE name = 'R1'))) = 1);
SELECT rehearsal.expect_ok('R7 blank optional fields and an explicit empty request are the same request',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     INSERT INTO rehearsal.got SELECT 'R7a', public.submit_corporate_client_request_keyed('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '44444444-4444-4444-8444-444444444444', 'Beta', '+5351111111', NULL, NULL, NULL, NULL, NULL)->>'id';
     INSERT INTO rehearsal.got SELECT 'R7b', public.submit_corporate_client_request_keyed('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '44444444-4444-4444-8444-444444444444', ' Beta ', '+5351111111', '', '  ', NULL, NULL, '{}'::jsonb)->>'id' $$);
SELECT rehearsal.check('R8 ...and returned the same account',
  (SELECT account_id FROM rehearsal.got WHERE name = 'R7a') IS NOT NULL
  AND (SELECT account_id FROM rehearsal.got WHERE name = 'R7a') = (SELECT account_id FROM rehearsal.got WHERE name = 'R7b'));

-- D. same request id with different fields
SELECT rehearsal.expect_error('D1 Alice reuses k1 with another name: refused with the stable code',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'Otra') $$,
  'corporate_request_key_conflict');
SELECT rehearsal.expect_error('D2 Alice reuses k1 with other request details: refused',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'Acme', '{"sector":"tech"}'::jsonb) $$,
  'corporate_request_key_conflict');
SELECT rehearsal.check('D3 the conflicts created nothing',
  (SELECT count(*) FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 2);
SELECT rehearsal.expect_ok('D4 a new request id with the same company name is a new request',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     INSERT INTO rehearsal.got SELECT 'D4', rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '33333333-3333-4333-8333-333333333333')->>'id' $$);
SELECT rehearsal.check('D5 ...with its own account',
  (SELECT count(*) FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 3
  AND (SELECT account_id FROM rehearsal.got WHERE name = 'D4') IS DISTINCT FROM (SELECT account_id FROM rehearsal.got WHERE name = 'R1'));

-- X. another user with a known request id
SELECT rehearsal.expect_ok('X1 Bob sends Alice''s k1: his own new request, never her account',
  $$ SELECT rehearsal.as_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
     INSERT INTO rehearsal.got SELECT 'X1', rehearsal.submit('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111')->>'id' $$);
SELECT rehearsal.check('X2 Bob got an account of his own, not Alice''s',
  (SELECT account_id FROM rehearsal.got WHERE name = 'X1') IS NOT NULL
  AND (SELECT account_id FROM rehearsal.got WHERE name = 'X1') <> (SELECT account_id FROM rehearsal.got WHERE name = 'R1')
  AND (SELECT created_by FROM corporate_accounts WHERE id::text = (SELECT account_id FROM rehearsal.got WHERE name = 'X1')) = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
SELECT rehearsal.check('X3 Alice''s account is untouched',
  (SELECT count(*) FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 3);

-- L. the owner-only lookup
SELECT rehearsal.expect_ok('L1 Alice looks up k1 and gets her account and status',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     INSERT INTO rehearsal.got SELECT 'L1', (public.get_corporate_client_request_receipt('11111111-1111-4111-8111-111111111111'))::text $$);
SELECT rehearsal.check('L2 ...exactly {account_id, status, name}, as the server has them',
  (SELECT account_id FROM rehearsal.got WHERE name = 'L1')::jsonb
    = jsonb_build_object('account_id', (SELECT account_id FROM rehearsal.got WHERE name = 'R1'), 'status', 'pending', 'name', 'Acme'));
-- S. a decided request is answered with its real status on replay and on lookup (R1 of the review)
UPDATE public.corporate_accounts SET status = 'rejected'
 WHERE id::text = (SELECT account_id FROM rehearsal.got WHERE name = 'R1');
SELECT rehearsal.expect_ok('S1 Alice replays k1 after the request was rejected',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     INSERT INTO rehearsal.got SELECT 'S1', rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111')->>'status';
     INSERT INTO rehearsal.got SELECT 'S2', public.get_corporate_client_request_receipt('11111111-1111-4111-8111-111111111111')->>'status' $$);
SELECT rehearsal.check('S3 ...the replay and the lookup both answer rejected, and nothing new was registered',
  (SELECT account_id FROM rehearsal.got WHERE name = 'S1') = 'rejected'
  AND (SELECT account_id FROM rehearsal.got WHERE name = 'S2') = 'rejected'
  AND (SELECT count(*) FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 3);
UPDATE public.corporate_accounts SET status = 'pending'
 WHERE id::text = (SELECT account_id FROM rehearsal.got WHERE name = 'R1');
SELECT rehearsal.expect_ok('L3 Dave looks up Alice''s k3: nothing',
  $$ SELECT rehearsal.as_user('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
     INSERT INTO rehearsal.got SELECT 'L3', coalesce((public.get_corporate_client_request_receipt('33333333-3333-4333-8333-333333333333'))::text, 'null') $$);
SELECT rehearsal.check('L4 ...the lookup never answers another user''s receipt',
  (SELECT account_id FROM rehearsal.got WHERE name = 'L3') = 'null');
SELECT rehearsal.expect_ok('L5 without a JWT the lookup answers nothing',
  $$ INSERT INTO rehearsal.got SELECT 'L5', coalesce((public.get_corporate_client_request_receipt('11111111-1111-4111-8111-111111111111'))::text, 'null') $$);
SELECT rehearsal.check('L6 ...null', (SELECT account_id FROM rehearsal.got WHERE name = 'L5') = 'null');

-- A. atomicity: a failing registration leaves no claim, so a retry can register.
SELECT rehearsal.expect_error('A1 a failing details step fails the whole keyed call',
  $$ ALTER TABLE public.corporate_accounts ADD CONSTRAINT zz_no_hours_for_carol
       CHECK (created_by IS DISTINCT FROM 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' OR allowed_hours_start IS NULL) NOT VALID;
     SELECT rehearsal.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
     SELECT rehearsal.submit('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '55555555-5555-4555-8555-555555555555') $$,
  'zz_no_hours_for_carol');
SELECT rehearsal.check('A2 ...left no account and no receipt for Carol',
  NOT EXISTS (SELECT 1 FROM corporate_accounts WHERE created_by = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')
  AND coalesce(rehearsal.receipts($$owner_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'$$), 0) = 0);
SELECT rehearsal.expect_ok('A3 Carol retries the same request id and gets one account',
  $$ SELECT rehearsal.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
     SELECT rehearsal.submit('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '55555555-5555-4555-8555-555555555555') $$);
SELECT rehearsal.check('A4 Carol has one account',
  (SELECT count(*) FROM corporate_accounts WHERE created_by = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc') = 1);

-- M. a receipt whose account is gone never registers again
SELECT rehearsal.expect_error('M1 a replay whose original account was deleted is refused, not re-registered',
  $$ DELETE FROM public.wallet_accounts WHERE user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' AND account_type = 'corporate_cash';
     DELETE FROM public.corporate_employees WHERE user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
     DELETE FROM public.corporate_accounts WHERE created_by = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
     SELECT rehearsal.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
     SELECT rehearsal.submit('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '55555555-5555-4555-8555-555555555555') $$,
  'corporate_request_account_missing');

-- U. 00791 is still there, unchanged
SELECT rehearsal.check('U1 submit_corporate_client_request (00791) still exists',
  to_regprocedure('public.submit_corporate_client_request(uuid,text,text,text,text,time without time zone,time without time zone,jsonb)') IS NOT NULL);
