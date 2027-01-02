-- Checks of the 00791 rehearsal (submit_corporate_client_request). A check that
-- does not hold inserts a row into rehearsal._t_fail; run.sh prints it as FAIL.
-- Without the migration every check that calls the function fails.
SET client_min_messages = warning;

-- Helpers, in the rehearsal schema so they never count as migration objects.
CREATE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

-- Acts as p_uid (role authenticated, its JWT sub) until rehearsal.reset().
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

-- The standard request, with p_expected_user_id as given.
CREATE FUNCTION rehearsal.submit(p_expected uuid, p_request jsonb DEFAULT rehearsal.req()) RETURNS jsonb
LANGUAGE plpgsql AS $$
BEGIN
  RETURN public.submit_corporate_client_request(p_expected, 'Acme', '+5351111111', NULL, NULL, '08:00', '18:00', p_request);
END $$;

-- Runs p_sql and checks that it raised an error whose message or detail has p_expect.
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

-- Runs p_sql and checks that it raised no error.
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

CREATE FUNCTION rehearsal.fn() RETURNS regprocedure LANGUAGE sql AS $$
  SELECT to_regprocedure('public.submit_corporate_client_request(uuid,text,text,text,text,time without time zone,time without time zone,jsonb)')
$$;

-- Alice aaaa (customer), Bob bbbb (customer), Carol cccc (admin), Dave dddd (driver).

-- P. privileges
SELECT rehearsal.check('P1 the function exists, SECURITY DEFINER, empty search_path',
  coalesce((SELECT prosecdef AND 'search_path=""' = ANY (proconfig) FROM pg_proc WHERE oid = rehearsal.fn()), false));
SELECT rehearsal.check('P2 anon cannot execute it',
  rehearsal.fn() IS NOT NULL AND NOT has_function_privilege('anon', rehearsal.fn(), 'EXECUTE'));
SELECT rehearsal.check('P3 authenticated can execute it',
  rehearsal.fn() IS NOT NULL AND has_function_privilege('authenticated', rehearsal.fn(), 'EXECUTE'));
SELECT rehearsal.expect_error('P4 anon calling it is denied',
  $$ SET LOCAL ROLE anon; SELECT rehearsal.submit(NULL) $$, 'permission denied');
SELECT rehearsal.expect_error('P5 no JWT (service or cron context) is refused',
  $$ SELECT rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') $$, 'session_mismatch');
SELECT rehearsal.check('P6 nothing exists after the refused calls', NOT EXISTS (SELECT 1 FROM corporate_accounts));

-- S. the draft belongs to the user who started it (TG-234 review, B3)
SELECT rehearsal.expect_error('S1 Alice signed in, a draft of Bob: refused',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT rehearsal.submit('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') $$,
  'corporate_request_session_changed');
SELECT rehearsal.expect_error('S2 no expected user: refused',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT rehearsal.submit(NULL) $$,
  'corporate_request_session_changed');
SELECT rehearsal.check('S3 the refused drafts wrote nothing (account, admin row, wallet)',
  NOT EXISTS (SELECT 1 FROM corporate_accounts) AND NOT EXISTS (SELECT 1 FROM corporate_employees)
  AND NOT EXISTS (SELECT 1 FROM wallet_accounts WHERE account_type = 'corporate_cash'));
SELECT rehearsal.check('S4 the expected user is a check, not an author: no creator, account, status or id argument',
  rehearsal.fn() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM unnest((SELECT proargnames FROM pg_proc WHERE oid = rehearsal.fn())) a
     WHERE a IN ('p_created_by', 'p_account_id', 'p_status', 'p_id')));

-- R. a customer submits a request
SELECT rehearsal.expect_ok('R1 Alice submits with herself as the expected user',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     DO $r$ DECLARE r jsonb := rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
     BEGIN
       IF NOT (r->>'created_by' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND r->>'allowed_hours_start' = '08:00:00'
               AND r->>'allowed_hours_end' = '18:00:00' AND r->>'status' = 'pending') THEN
         RAISE EXCEPTION 'unexpected row %', r;
       END IF;
     END $r$ $$);
SELECT rehearsal.check('R2 exactly one pending account for Alice, its hours stored',
  (SELECT count(*) = 1 AND bool_and(status = 'pending' AND allowed_hours_start = '08:00' AND allowed_hours_end = '18:00' AND NOT is_fleet_owner)
     FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
SELECT rehearsal.check('R3 the request data is not stored for a non-admin (protect trigger, as before 00791)',
  (SELECT bool_and(suspended_reason IS NULL) FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
SELECT rehearsal.check('R4 one admin row and one corporate_cash wallet for Alice',
  (SELECT count(*) FROM corporate_employees WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND role = 'admin') = 1
  AND (SELECT count(*) FROM wallet_accounts WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' AND account_type = 'corporate_cash') = 1);
SELECT rehearsal.expect_error('R5 a request that is not a JSON object is refused',
  $$ SELECT rehearsal.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); SELECT rehearsal.submit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '[1]'::jsonb) $$,
  'corporate_request_invalid');
SELECT rehearsal.check('R6 ...and created nothing',
  (SELECT count(*) = 1 FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
SELECT rehearsal.expect_ok('R7 an admin submitting keeps the request data in the client''s shape',
  $$ SELECT rehearsal.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
     DO $r$ DECLARE r jsonb := rehearsal.submit('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
     BEGIN
       IF (r->>'suspended_reason')::jsonb IS DISTINCT FROM jsonb_build_object('request', rehearsal.req()) THEN
         RAISE EXCEPTION 'unexpected suspended_reason %', r->>'suspended_reason';
       END IF;
     END $r$ $$);

-- A. atomicity: the details step fails, nothing of the call may remain
-- A CHECK that rejects hours on Bob's accounts only: the INSERT (no hours) passes, the UPDATE fails.
SELECT rehearsal.expect_error('A1 a failing details step fails the whole call',
  $$ ALTER TABLE public.corporate_accounts ADD CONSTRAINT zz_no_hours_for_bob
       CHECK (created_by IS DISTINCT FROM 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' OR allowed_hours_start IS NULL) NOT VALID;
     SELECT rehearsal.as_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
     SELECT rehearsal.submit('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') $$,
  'zz_no_hours_for_bob');
SELECT rehearsal.check('A2 ...and left no account, admin row or wallet for Bob, the constraint rolled back with it',
  NOT EXISTS (SELECT 1 FROM corporate_accounts WHERE created_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  AND NOT EXISTS (SELECT 1 FROM corporate_employees WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  AND NOT EXISTS (SELECT 1 FROM wallet_accounts WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zz_no_hours_for_bob'));
-- Zero rows updated: a BEFORE UPDATE trigger that skips Bob's row.
SELECT rehearsal.expect_error('A3 an UPDATE that touches no row fails the whole call',
  $$ CREATE FUNCTION public.zz_skip_bob() RETURNS trigger LANGUAGE plpgsql AS $f$
       BEGIN IF NEW.created_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' THEN RETURN NULL; END IF; RETURN NEW; END $f$;
     CREATE TRIGGER zz_skip_bob BEFORE UPDATE ON public.corporate_accounts FOR EACH ROW EXECUTE FUNCTION public.zz_skip_bob();
     SELECT rehearsal.as_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
     SELECT rehearsal.submit('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') $$,
  'corporate_request_details_not_saved');
SELECT rehearsal.check('A4 ...and left nothing for Bob, the sabotage rolled back with it',
  NOT EXISTS (SELECT 1 FROM corporate_accounts WHERE created_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  AND NOT EXISTS (SELECT 1 FROM wallet_accounts WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
  AND to_regproc('public.zz_skip_bob') IS NULL);
SELECT rehearsal.expect_ok('A5 Bob retries after the failure and gets one account',
  $$ SELECT rehearsal.as_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'); SELECT rehearsal.submit('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') $$);
SELECT rehearsal.check('A6 Bob has exactly one account, one admin row, one wallet',
  (SELECT count(*) FROM corporate_accounts WHERE created_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = 1
  AND (SELECT count(*) FROM corporate_employees WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = 1
  AND (SELECT count(*) FROM wallet_accounts WHERE user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' AND account_type = 'corporate_cash') = 1);

-- X. one user cannot write another user's account
SELECT rehearsal.check('X1 Bob''s calls left Alice''s account untouched',
  (SELECT count(*) = 1 AND bool_and(name = 'Acme' AND allowed_hours_start = '08:00')
     FROM corporate_accounts WHERE created_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));

-- L. the comment limit of the forms (1000, CORPORATE_REQUEST_COMMENT_MAX) always fits the 8000 cap
SELECT rehearsal.expect_ok('L1 the largest request a form can send fits (1000 control characters, the largest ride count)',
  format($$ SELECT rehearsal.as_user('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
            SELECT rehearsal.submit('dddddddd-dddd-4ddd-8ddd-dddddddddddd', %L::jsonb) $$,
         jsonb_build_object('sector', 'gastronomy', 'employees_count_range', '51-200',
           'estimated_rides_per_month', 1.7976931348623157e308::numeric, 'preferred_payment', 'tricicoin',
           'requires_invoice', true, 'comments', repeat(chr(1), 1000))::text));
SELECT rehearsal.expect_error('L2 a request over 8000 characters is refused',
  format($$ SELECT rehearsal.as_user('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
            SELECT rehearsal.submit('dddddddd-dddd-4ddd-8ddd-dddddddddddd', %L::jsonb) $$,
         jsonb_build_object('comments', repeat('a', 8000))::text),
  'corporate_request_invalid');
