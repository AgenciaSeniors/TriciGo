-- 00801: the driver assistant in the database: who, how much, once, and with what data.
-- Nothing here is rolled back: a failure recorded inside a transaction that ends in ROLLBACK is lost.
-- What a call changed is read in the next statement: a subquery beside the call sees the state before it.
\set ON_ERROR_STOP on
CREATE FUNCTION rehearsal.act(p_role text, p_user uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('role', p_role, true), set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
END $f$;
CREATE FUNCTION rehearsal.fail(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE
$f$;
CREATE FUNCTION rehearsal.id(p_n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$ SELECT ('00000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $f$;
SELECT rehearsal.fail('E0 the assistant exists', to_regprocedure('public.assistant_begin_turn(uuid,uuid,text,text,text,uuid,bigint)') IS NOT NULL);
SELECT to_regprocedure('public.assistant_begin_turn(uuid,uuid,text,text,text,uuid,bigint)') IS NOT NULL AS ready \gset
\if :ready

-- people: 1 admin, 4 marketing, 5 operator; drivers 1xx with profile 2xx; passengers 11x
INSERT INTO public.users (id, role, full_name, phone, is_active, is_test) VALUES
  (rehearsal.id(1), 'admin', 'Ana Admin', NULL, true, false), (rehearsal.id(4), 'marketing', 'Marta Marketing', NULL, true, false),
  (rehearsal.id(5), 'operator', 'Oscar Operador', NULL, true, false),
  (rehearsal.id(101), 'driver', '  Dario Chofer', '+5350000101', true, false), (rehearsal.id(102), 'driver', 'Berta Moto', NULL, true, false),
  (rehearsal.id(103), 'customer', 'Eva Espera', NULL, true, false), (rehearsal.id(104), 'customer', 'Raul Rechazado', NULL, true, false),
  (rehearsal.id(105), 'driver', 'Sara Suspendida', NULL, true, false), (rehearsal.id(106), 'customer', 'Nico Nuevo', NULL, true, false),
  (rehearsal.id(107), 'driver', 'Teo Prueba', NULL, true, true), (rehearsal.id(108), 'customer', 'Sin Perfil', NULL, true, false),
  (rehearsal.id(109), 'driver', 'Blas Bloqueado', NULL, false, false),
  (rehearsal.id(111), 'customer', 'Paula Pasajera', '+5351234567', true, false), (rehearsal.id(112), 'customer', 'Pasajero Prueba', NULL, true, true);
INSERT INTO public.driver_profiles (id, user_id, status, is_online, current_location, suspended_reason, signup_vehicle_type, terms_accepted_at) VALUES
  (rehearsal.id(201), rehearsal.id(101), 'approved', true, ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, NULL, NULL, NULL),
  (rehearsal.id(202), rehearsal.id(102), 'approved', false, NULL, NULL, NULL, NULL),
  (rehearsal.id(203), rehearsal.id(103), 'under_review', false, NULL, NULL, 'moto', now() - interval '3 days'),
  (rehearsal.id(204), rehearsal.id(104), 'rejected', false, NULL, NULL, 'moto', NULL),
  (rehearsal.id(205), rehearsal.id(105), 'suspended', false, NULL, 'Quejas repetidas', NULL, NULL),
  (rehearsal.id(206), rehearsal.id(106), 'pending_verification', false, NULL, NULL, 'bicicleta', NULL),
  (rehearsal.id(207), rehearsal.id(107), 'approved', false, NULL, NULL, NULL, NULL),
  (rehearsal.id(209), rehearsal.id(109), 'approved', false, NULL, NULL, NULL, NULL);
INSERT INTO public.vehicles (id, driver_id, type, is_active, review_status) VALUES
  (rehearsal.id(301), rehearsal.id(201), 'triciclo', true, 'approved'), (rehearsal.id(302), rehearsal.id(202), 'moto', true, 'approved'),
  (rehearsal.id(303), rehearsal.id(203), 'moto', true, 'pending'), (rehearsal.id(307), rehearsal.id(207), 'confort', true, 'approved');

CREATE FUNCTION rehearsal.start(p_user integer, p_msg text, p_question text DEFAULT 'hola', p_conv uuid DEFAULT NULL,
  p_char text DEFAULT 'pancho', p_reserve bigint DEFAULT 1000) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public.assistant_begin_turn(rehearsal.id(p_user), md5(p_msg)::uuid, p_char, 'es', p_question, p_conv, p_reserve)
$f$;
CREATE FUNCTION rehearsal.done(p_begin jsonb, p_text text DEFAULT 'bien', p_cost bigint DEFAULT 200) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public.assistant_finish_turn((p_begin ->> 'turnId')::uuid, 'ok', jsonb_build_object('text', p_text, 'mood', 'normal',
    'facts', '[{"id": "saldo", "label": "Tu saldo", "value": "8 TriciCoin"}]'::jsonb, 'source', NULL, 'action', NULL), '{mi_saldo}', 'm', 10, 5, p_cost)
$f$;
CREATE FUNCTION rehearsal.mode(p_mode jsonb) RETURNS void LANGUAGE sql AS $f$ UPDATE public.platform_config SET value = p_mode WHERE key = 'driver_assistant_mode' $f$;
CREATE FUNCTION rehearsal.clean() RETURNS void LANGUAGE sql AS $f$
  DELETE FROM public.assistant_conversations; DELETE FROM public.assistant_spend; DELETE FROM net.sent; DELETE FROM public.rpc_attempt_log $f$;
CREATE FUNCTION rehearsal.spent() RETURNS bigint LANGUAGE sql AS $f$ SELECT COALESCE(sum(micro_usd), 0)::bigint FROM public.assistant_spend $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

-- 1. The switch ----------------------------------------------------------------------------------
SELECT public.assistant_set_provider(NULL, 1000);
SELECT rehearsal.fail('A1 it is born off', rehearsal.start(101, 'a1') = '{"status": "off"}' AND rehearsal.start(107, 'a1') = '{"status": "off"}');
SELECT rehearsal.mode('"test"');
SELECT rehearsal.fail('A2 test is for test accounts', rehearsal.start(101, 'a2') ->> 'status' = 'off' AND rehearsal.start(107, 'a2') ->> 'status' = 'ok');
SELECT rehearsal.mode('" ON "');
SELECT rehearsal.fail('A3 on is for everybody', rehearsal.start(101, 'a3') ->> 'status' = 'ok');
SELECT rehearsal.mode('"yes"');
SELECT rehearsal.fail('A4 a value nobody knows is off', rehearsal.start(102, 'a4') ->> 'status' = 'off');
SELECT rehearsal.mode('"on"');
SELECT rehearsal.fail('A5 ' || c.what, r ->> 'status' = c.expected, r::text) FROM (VALUES
    ('a passenger', 108, 'not_driver'), ('a blocked account', 109, 'not_driver'), ('nobody', 999, 'not_driver'),
    ('a suspended driver can ask', 105, 'ok'), ('a rejected one too', 104, 'ok'), ('and one who is registering', 106, 'ok')) c(what, who, expected),
  LATERAL rehearsal.start(c.who, 'a5') r;
SELECT rehearsal.clean();

-- 1b. Nobody is offered an assistant that cannot answer --------------------------------------------
CREATE FUNCTION rehearsal.why(p_user integer) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM rehearsal.act('authenticated', rehearsal.id(p_user));
  r := public.get_my_assistant();
  PERFORM set_config('role', 'none', true);
  RETURN CASE WHEN (r ->> 'available')::boolean THEN 'open' ELSE r ->> 'reason' END;
END $f$;
DELETE FROM public.assistant_provider;
SELECT rehearsal.fail('P1 on, and nobody has said that the provider answers', rehearsal.why(101) = 'provider', rehearsal.why(101));
SELECT rehearsal.mode('"test"');
SELECT rehearsal.fail('P1 nor for a test account', rehearsal.why(107) = 'provider' AND rehearsal.why(101) = 'off', rehearsal.why(107));
SELECT rehearsal.mode('"on"');
SELECT public.assistant_set_provider(NULL, 1000);
SELECT rehearsal.fail('P2 it answers: it is offered', rehearsal.why(101) = 'open', rehearsal.why(101));
UPDATE public.assistant_provider SET ready_at = now() - interval '29 minutes';
SELECT rehearsal.fail('P3 and still is, half an hour later', rehearsal.why(101) = 'open', rehearsal.why(101));
UPDATE public.assistant_provider SET ready_at = now() - interval '31 minutes';
SELECT rehearsal.fail('P3 but no longer than that', rehearsal.why(101) = 'provider', rehearsal.why(101));
SELECT public.assistant_set_provider(NULL, 1000);
SELECT public.assistant_set_provider('bad_key');
SELECT rehearsal.fail('P4 a key that stops working closes it at once', rehearsal.why(101) = 'provider', rehearsal.why(101));
SELECT rehearsal.fail('P4 and says why, in one row', count(*) = 1 AND bool_and(problem = 'bad_key' AND ready_at IS NULL)) FROM public.assistant_provider;
DO $t$ BEGIN
  PERFORM public.assistant_set_provider(NULL);
  PERFORM rehearsal.fail('P4 ready without saying what a question can cost is a mistake', false);
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $t$;
SELECT rehearsal.mode('"off"');
SELECT public.check_assistant_provider();
SELECT rehearsal.fail('P5 switched off, nothing is asked', count(*) = 0) FROM net.sent;
SELECT rehearsal.mode('"on"');
SELECT public.check_assistant_provider();
SELECT rehearsal.fail('P6 on and closed, the function looks at its key and asks for one word: no question, no cost here', count(*) = 1 AND bool_and(url LIKE '%/functions/v1/driver-assistant'
    AND headers ->> 'Authorization' = 'Bearer sb_secret_test' AND body = '{"model": "mistral-small-3.2-24b-instruct-2506", "ask": true, "refusals": 0}') AND rehearsal.spent() = 0, max(body::text)) FROM net.sent;
SELECT rehearsal.fail('P6 and a bad answer reaches the team', count(*) = 1) FROM public.cron_http_calls WHERE jobname = 'assistant-provider';
DELETE FROM net.sent;
SELECT public.assistant_set_provider(NULL, 1000);
SELECT public.check_assistant_provider();
SELECT rehearsal.fail('P6 with the doors open it asks nothing: it costs nothing', count(*) = 1 AND bool_and(body = '{"model": "mistral-small-3.2-24b-instruct-2506", "ask": false, "refusals": 0}'), max(body::text)) FROM net.sent;
SELECT rehearsal.fail('P7 every ten minutes', count(*) = 1 AND bool_and(schedule = '4-59/10 * * * *' AND command LIKE '%check_assistant_provider()%')) FROM cron.job WHERE jobname = 'check-assistant-provider';
DO $t$
BEGIN
  DELETE FROM vault.secrets;
  PERFORM public.check_assistant_provider();
  RAISE EXCEPTION 'nobody noticed' USING ERRCODE = 'P0098';
EXCEPTION WHEN SQLSTATE 'P0098' THEN PERFORM rehearsal.fail('P8 without the key of the service the run fails', false);
  WHEN OTHERS THEN PERFORM rehearsal.fail('P8 and says it', SQLERRM LIKE '%no service role key%', SQLERRM);
END $t$;
-- A question that was refused closes the door, and only an answer opens it: the list of models answers
-- for an account that cannot ask anything. A check says how many refusals there were when it began.
SELECT public.assistant_set_provider(NULL, 1000);
CREATE FUNCTION rehearsal.door(p_what text, p_wrote boolean, p_want boolean, p_why text) RETURNS void LANGUAGE sql AS $f$
  SELECT rehearsal.fail(p_what, p_wrote IS NOT DISTINCT FROM p_want AND rehearsal.why(101) = p_why, concat_ws(' ', p_wrote, rehearsal.why(101), (SELECT problem FROM public.assistant_provider)))
$f$;
CREATE TABLE rehearsal.w (n integer, wrote boolean);
INSERT INTO rehearsal.w SELECT 1, public.assistant_set_provider('refused');
SELECT rehearsal.door('P9 a refused question closes it', (SELECT wrote FROM rehearsal.w WHERE n = 1), true, 'provider');
SELECT rehearsal.fail('P9 also for who had it open', rehearsal.start(101, 'p9') = '{"status": "provider"}');
SELECT rehearsal.fail('P9 and it costs nothing', rehearsal.spent() = 0 AND NOT EXISTS (SELECT 1 FROM public.assistant_turns WHERE client_message_id = md5('p9')::uuid));
INSERT INTO rehearsal.w SELECT 2, public.assistant_set_provider(NULL, 1000, 0);
SELECT rehearsal.door('P10 a check that began before does not open it', (SELECT wrote FROM rehearsal.w WHERE n = 2), false, 'provider');
INSERT INTO rehearsal.w SELECT 3, public.assistant_set_provider(NULL, 1000, 1);
SELECT rehearsal.door('P11 nor one that only looked at the list', (SELECT wrote FROM rehearsal.w WHERE n = 3), false, 'provider');
INSERT INTO rehearsal.w SELECT 4, public.assistant_set_provider('bad_key', NULL, 1);
SELECT rehearsal.door('P12 another problem does not take its place', (SELECT wrote FROM rehearsal.w WHERE n = 4), false, 'provider');
INSERT INTO rehearsal.w SELECT 5, public.assistant_set_provider(NULL, 1000, 0, true);
SELECT rehearsal.door('P13 nor an answer from before the refusal', (SELECT wrote FROM rehearsal.w WHERE n = 5), false, 'provider');
SELECT rehearsal.fail('P13 it is still a refusal', count(*) = 1 AND bool_and(problem = 'refused' AND refusals = 1)) FROM public.assistant_provider;
-- Two checks that began at the same time: the one that was refused is news for the other.
INSERT INTO rehearsal.w SELECT 7, public.assistant_set_provider('refused', 1000, 1);
SELECT rehearsal.door('P13 a check that is refused is one more refusal', (SELECT wrote FROM rehearsal.w WHERE n = 7), true, 'provider');
INSERT INTO rehearsal.w SELECT 8, public.assistant_set_provider(NULL, 1000, 1, true);
SELECT rehearsal.door('P13 and the answer of the other one is old', (SELECT wrote FROM rehearsal.w WHERE n = 8), false, 'provider');
DELETE FROM net.sent;
SELECT public.check_assistant_provider();
SELECT rehearsal.fail('P14 the check asks, and is told which refusal it looks at', bool_and(body @> '{"ask": true, "refusals": 2}'), max(body::text)) FROM net.sent;
INSERT INTO rehearsal.w SELECT 6, public.assistant_set_provider(NULL, 1000, 2, true);
SELECT rehearsal.door('P15 an answer opens it', (SELECT wrote FROM rehearsal.w WHERE n = 6), true, 'open');
SELECT rehearsal.clean();

-- 2. Who can call and read -----------------------------------------------------------------------
DO $t$
DECLARE v_who record; v_sql text;
BEGIN
  FOR v_who IN SELECT * FROM (VALUES ('anon', NULL::uuid), ('authenticated', rehearsal.id(101)), ('authenticated', rehearsal.id(1))) x(role, uid) LOOP
    FOREACH v_sql IN ARRAY ARRAY['SELECT count(*) FROM public.assistant_turns', 'SELECT count(*) FROM public.assistant_conversations',
        'SELECT count(*) FROM public.assistant_spend', 'SELECT count(*) FROM public.assistant_review_requests',
        'SELECT count(*) FROM public.assistant_provider', 'SELECT public.assistant_set_provider(NULL, 1000)', 'SELECT public.check_assistant_provider()',
        'UPDATE public.assistant_spend SET micro_usd = 0', 'DELETE FROM public.assistant_turns', 'TRUNCATE public.assistant_spend',
        'SELECT rehearsal.start(101, ''x'')', 'SELECT public.assistant_finish_turn(NULL, NULL, NULL, NULL, NULL, 0, 0, 0)',
        'SELECT public.prune_assistant_conversations()', 'SELECT public._assistant_balance(rehearsal.id(102))',
        'SELECT public._assistant_trips(rehearsal.id(102))', 'SELECT public._assistant_cap_mail(current_date)'] LOOP
      BEGIN
        PERFORM rehearsal.act(v_who.role, v_who.uid);
        EXECUTE v_sql;
        RAISE EXCEPTION 'allowed' USING ERRCODE = 'P0099';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
        WHEN OTHERS THEN
          PERFORM set_config('role', 'none', true);
          PERFORM rehearsal.fail('G1 ' || v_who.role || ': ' || left(v_sql, 60), false, SQLERRM);
      END;
      PERFORM set_config('role', 'none', true);
    END LOOP;
  END LOOP;
  FOREACH v_sql IN ARRAY ARRAY['get_my_assistant(true)', 'assistant_my_approval()', 'assistant_my_balance()', 'assistant_my_trips()',
      'assistant_my_reputation()', 'request_driver_review()', 'admin_assistant_stats(30)'] LOOP
    BEGIN
      PERFORM rehearsal.act('anon');
      EXECUTE 'SELECT public.' || v_sql;
      RAISE EXCEPTION 'allowed' USING ERRCODE = 'P0099';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
      WHEN OTHERS THEN
        PERFORM set_config('role', 'none', true);
        PERFORM rehearsal.fail('G2 anon: ' || v_sql, false, SQLERRM);
    END;
    PERFORM set_config('role', 'none', true);
  END LOOP;
END $t$;
BEGIN;
SELECT rehearsal.act('service_role');
SELECT rehearsal.fail('G3 the Edge Function can', rehearsal.done(rehearsal.start(101, 'g3')) = '{"status": "ok", "closed": false}');
COMMIT;
SELECT rehearsal.clean();

-- 3. One answer per question ---------------------------------------------------------------------
CREATE TABLE rehearsal.b AS SELECT 'one'::text AS k, rehearsal.start(101, 'one', '¿Cuánto saldo tengo?') AS v;
SELECT rehearsal.fail('O1 the same question while it is open is busy', rehearsal.start(101, 'one') = '{"status": "busy"}');
SELECT rehearsal.fail('O2 another question meanwhile is busy', rehearsal.start(101, 'two') = '{"status": "busy"}');
SELECT rehearsal.fail('O3 another driver is not', rehearsal.start(102, 'one') ->> 'status' = 'ok');
SELECT rehearsal.done(v, 'Mira tu saldo') FROM rehearsal.b;
SELECT rehearsal.fail('O4 the same question again is the stored answer',
    r ->> 'status' = 'replay' AND r -> 'answer' ->> 'text' = 'Mira tu saldo' AND r ->> 'turnId' = b.v ->> 'turnId' AND r ->> 'closed' = 'false', r::text)
  FROM rehearsal.b b, LATERAL rehearsal.start(101, 'one', 'otra cosa') r;
CREATE TABLE rehearsal.provider AS SELECT * FROM public.assistant_provider;
SELECT public.assistant_set_provider('refused');
SELECT rehearsal.fail('O4 and it says when it is the last one', r ->> 'status' = 'replay' AND r ->> 'closed' = 'true', r::text) FROM rehearsal.start(101, 'one') r;
DELETE FROM public.assistant_provider;
INSERT INTO public.assistant_provider SELECT * FROM rehearsal.provider;
SELECT rehearsal.fail('O5 closing it twice changes nothing',
    rehearsal.done(v, 'Pisar', 900) = '{"status": "late", "closed": false}' AND rehearsal.spent() = 1200, rehearsal.spent()::text) FROM rehearsal.b;
SELECT rehearsal.fail('O5 nor its words', answer ->> 'text' = 'Mira tu saldo') FROM public.assistant_turns WHERE user_id = rehearsal.id(101);
SELECT rehearsal.fail('O5 the same answer again was stored: the first reply was lost', rehearsal.done(v, 'Mira tu saldo') = '{"status": "ok", "closed": false}') FROM rehearsal.b;
SELECT rehearsal.fail('O5 and is not paid twice', rehearsal.spent() = 1200, rehearsal.spent()::text);
SELECT rehearsal.fail('O6 a failed one stays closed', public.assistant_finish_turn((r ->> 'turnId')::uuid, 'provider_down', NULL, NULL, NULL, NULL, NULL, NULL) = '{"status": "ok", "closed": false}')
  FROM rehearsal.start(101, 'falla') r;
SELECT rehearsal.fail('O7 and is not asked again', rehearsal.start(101, 'falla') = '{"status": "closed", "closed": false}' AND rehearsal.start(101, 'falla') = '{"status": "closed", "closed": false}');
SELECT rehearsal.clean();

-- 4. An abandoned turn: the function died after begin ---------------------------------------------
TRUNCATE rehearsal.b;
INSERT INTO rehearsal.b SELECT 'dead', rehearsal.start(101, 'dead');
UPDATE public.assistant_turns SET started_at = now() - interval '59 seconds';
SELECT rehearsal.fail('L1 inside the lease it is still busy', rehearsal.start(101, 'next') = '{"status": "busy"}');
UPDATE public.assistant_turns SET started_at = now() - interval '61 seconds';
SELECT rehearsal.fail('L2 past the lease the same question is closed, always',
    rehearsal.start(101, 'dead') = '{"status": "closed", "closed": false}' AND rehearsal.start(101, 'dead') = '{"status": "closed", "closed": false}');
SELECT rehearsal.fail('L3 the state is abandoned and the reservation stays', state = 'abandoned' AND closed_at IS NOT NULL AND cost_micro_usd = 1000 AND rehearsal.spent() = 1000, state)
  FROM public.assistant_turns;
INSERT INTO rehearsal.b SELECT 'next', rehearsal.start(101, 'next');
SELECT rehearsal.fail('L4 a new question is admitted', v ->> 'status' = 'ok', v::text) FROM rehearsal.b WHERE k = 'next';
SELECT rehearsal.fail('L5 the late finish changes nothing', rehearsal.done(v, 'tarde') = '{"status": "late", "closed": false}' AND rehearsal.spent() = 2000, rehearsal.spent()::text) FROM rehearsal.b WHERE k = 'dead';
SELECT rehearsal.fail('L5 nor writes', count(*) = 0) FROM public.assistant_turns WHERE answer ->> 'text' = 'tarde';
SELECT rehearsal.fail('L6 and the new one still ends well', rehearsal.done(v) = '{"status": "ok", "closed": false}' AND rehearsal.spent() = 1200, rehearsal.spent()::text) FROM rehearsal.b WHERE k = 'next';
SELECT rehearsal.clean();

-- 5. The day, in Havana --------------------------------------------------------------------------
INSERT INTO public.assistant_conversations (id, user_id, character, locale) VALUES (rehearsal.id(401), rehearsal.id(101), 'pancho', 'es');
CREATE FUNCTION rehearsal.old(p_n integer, p_at timestamptz, p_state text DEFAULT 'answered', p_user integer DEFAULT 101, p_conv integer DEFAULT 401) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.assistant_turns (conversation_id, user_id, client_message_id, question, state, started_at, closed_at, answer, outcome, reserved_micro_usd)
  SELECT rehearsal.id(p_conv), rehearsal.id(p_user), gen_random_uuid(), 'pregunta ' || g, p_state, p_at, p_at,
         CASE WHEN p_state = 'answered' THEN jsonb_build_object('text', 'respuesta ' || g, 'facts', '[{"id": "saldo", "label": "Tu saldo", "value": "8"}]'::jsonb) END, 'ok', 1
    FROM generate_series(1, p_n) g
$f$;
SELECT rehearsal.old(19, public._assistant_day_start(now()));
SELECT rehearsal.old(30, public._assistant_day_start(now()) - interval '1 second');
SELECT rehearsal.fail('D1 question 20 passes, and yesterday''s do not count', r ->> 'status' = 'ok' AND r ->> 'remaining' = '0', r::text)
  FROM (SELECT rehearsal.start(101, 'd1') AS r) q;
SELECT rehearsal.done(jsonb_build_object('turnId', id)) FROM public.assistant_turns WHERE state = 'open';
SELECT rehearsal.fail('D2 question 21 does not', r = '{"status": "daily_limit", "limit": 20}' AND rehearsal.spent() = 200, r::text) FROM (SELECT rehearsal.start(101, 'd2') AS r) q;
SELECT rehearsal.fail('D3 the day starts at midnight in Havana', public._assistant_day_start('2026-12-23 04:30+00') = '2026-12-23 04:00+00'
    AND public._assistant_day_start('2026-12-23 03:59+00') = '2026-12-22 04:00+00' AND public._assistant_day_start('2027-12-23 04:30+00') = '2027-12-22 05:00+00');
UPDATE public.platform_config SET value = '"25"' WHERE key = 'driver_assistant_daily_limit';
SELECT rehearsal.fail('D4 the panel can change it, also as text', rehearsal.start(101, 'd4') ->> 'status' = 'ok');
UPDATE public.platform_config SET value = '20' WHERE key = 'driver_assistant_daily_limit';
DELETE FROM public.assistant_turns;
SELECT rehearsal.old(59, now(), 'failed');
SELECT rehearsal.fail('D5 failures do not use up the day', rehearsal.start(101, 'd5') ->> 'status' = 'ok');
UPDATE public.assistant_turns SET state = 'failed', closed_at = now() WHERE state = 'open';
SELECT rehearsal.fail('D6 but there are 60 attempts', rehearsal.start(101, 'd6') ->> 'status' = 'daily_limit');
SELECT rehearsal.clean();
-- What the app shows is what the next question will find.
CREATE FUNCTION rehearsal.left_today(p_user integer) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', rehearsal.id(p_user)::text, true);
  r := public.get_my_assistant();
  PERFORM set_config('role', 'none', true);
  RETURN r ->> 'remaining';
END $f$;
UPDATE public.platform_config SET value = '1' WHERE key = 'driver_assistant_daily_limit';
INSERT INTO public.assistant_conversations (id, user_id, character, locale) VALUES (rehearsal.id(401), rehearsal.id(101), 'pancho', 'es');
CREATE FUNCTION rehearsal.opened(p_ago interval) RETURNS void LANGUAGE sql AS $f$
  DELETE FROM public.assistant_turns;
  INSERT INTO public.assistant_turns (conversation_id, user_id, client_message_id, question, state, started_at, reserved_micro_usd)
  VALUES (rehearsal.id(401), rehearsal.id(101), gen_random_uuid(), 'x', 'open', now() - p_ago, 1)
$f$;
SELECT rehearsal.opened('59 seconds');
SELECT rehearsal.fail('D7 one on its way is the question of today', rehearsal.left_today(101) = '0', rehearsal.left_today(101));
SELECT rehearsal.opened('61 seconds');
SELECT rehearsal.fail('D8 one whose function died is not', rehearsal.left_today(101) = '1', rehearsal.left_today(101));
SELECT rehearsal.fail('D8 and another one is admitted', r ->> 'status' = 'ok' AND r ->> 'remaining' = '0', r::text) FROM (SELECT rehearsal.start(101, 'd8') AS r) q;
DELETE FROM public.assistant_turns;
SELECT rehearsal.old(3, now(), 'failed');
SELECT rehearsal.fail('D9 with every attempt failed there are none left', rehearsal.left_today(101) = '0', rehearsal.left_today(101));
SELECT rehearsal.fail('D9 and the next one is refused', rehearsal.start(101, 'd9') ->> 'status' = 'daily_limit');
UPDATE public.platform_config SET value = '20' WHERE key = 'driver_assistant_daily_limit';
SELECT rehearsal.clean();

-- 6. The month cap -------------------------------------------------------------------------------
-- Nobody is offered a question that would be refused, not even before the first refusal of the month.
CREATE FUNCTION rehearsal.cap(p_usd text, p_spent bigint) RETURNS void LANGUAGE sql AS $f$
  SELECT rehearsal.clean();
  UPDATE public.platform_config SET value = to_jsonb(p_usd::numeric) WHERE key = 'driver_assistant_monthly_usd';
  INSERT INTO public.assistant_spend (month, micro_usd) SELECT public._assistant_month(now()), p_spent WHERE p_spent IS NOT NULL
$f$;
SELECT rehearsal.cap('0', NULL);
SELECT rehearsal.fail('M0 a cap of zero, and nobody has asked this month', rehearsal.why(101) = 'month_cap', rehearsal.why(101));
SELECT rehearsal.fail('M0 the check that costs money is not paid either', public.assistant_reserve(5) IS FALSE AND rehearsal.spent() = 0);
SELECT rehearsal.cap('0.002', 1000);
SELECT rehearsal.fail('M0 room for exactly one', rehearsal.why(101) = 'open', rehearsal.why(101));
SELECT rehearsal.cap('0.002', 1001);
SELECT rehearsal.fail('M0 one micro less', rehearsal.why(101) = 'month_cap' AND rehearsal.start(101, 'm0') = '{"status": "month_cap"}', rehearsal.why(101));
SELECT rehearsal.fail('M0 the check is paid while it fits', public.assistant_reserve(999));
SELECT rehearsal.fail('M0 and is spent', rehearsal.spent() = 2000 AND public.assistant_reserve(1) IS FALSE, rehearsal.spent()::text);
SELECT rehearsal.cap('0.0015', 1000);
SELECT rehearsal.fail('M0 a cap that was lowered', rehearsal.why(101) = 'month_cap', rehearsal.why(101));
-- Since the app hides it, nobody asks the question that would tell the team: the check does.
SELECT public.check_assistant_provider(), public.check_assistant_provider();
SELECT rehearsal.fail('M0 the check tells the team, once', count(*) = 2) FROM net.sent WHERE url LIKE '%/send-email';
SELECT rehearsal.cap('0', NULL);
SELECT public.check_assistant_provider();
SELECT rehearsal.fail('M0 a cap of zero that nobody has touched is not news', count(*) = 0) FROM net.sent WHERE url LIKE '%/send-email';
SELECT rehearsal.clean();
UPDATE public.platform_config SET value = '0.002' WHERE key = 'driver_assistant_monthly_usd';
INSERT INTO public.assistant_spend (month, micro_usd) VALUES (public._assistant_month(now()) - interval '1 month', 5000000);
TRUNCATE rehearsal.b;
INSERT INTO rehearsal.b SELECT 'm1', rehearsal.start(101, 'm1') UNION ALL SELECT 'm2', rehearsal.start(102, 'm2');
SELECT rehearsal.fail('M1 up to the cap, and last month does not count', bool_and(v ->> 'status' = 'ok')) FROM rehearsal.b;
SELECT rehearsal.fail('M2 one more is refused', rehearsal.start(105, 'm3') = '{"status": "month_cap"}');
SELECT rehearsal.fail('M2 and leaves nothing', count(*) = 0) FROM public.assistant_conversations WHERE user_id = rehearsal.id(105);
SELECT rehearsal.start(105, 'm4');
SELECT rehearsal.fail('M3 the team is told once, each of them', count(*) = 2 AND count(DISTINCT body ->> 'recipient_email') = 2
    AND bool_and(url LIKE '%/send-email' AND headers ->> 'Authorization' = 'Bearer sb_secret_test'), count(*)::text) FROM net.sent;
BEGIN;
SELECT rehearsal.act('authenticated', rehearsal.id(105));
SELECT rehearsal.fail('M4 the app hides it', public.get_my_assistant() = '{"available": false, "reason": "month_cap"}', public.get_my_assistant()::text);
COMMIT;
-- The answer after which no other question fits says so, and the field goes away with it (also when the answer is asked for again).
SELECT rehearsal.fail('M7 the last one that fits is the last one', rehearsal.done(v, 'ok', 1000) = '{"status": "ok", "closed": true}') FROM rehearsal.b WHERE k = 'm1';
SELECT rehearsal.fail('M7 also said twice', rehearsal.done(v, 'ok', 1000) = '{"status": "ok", "closed": true}') FROM rehearsal.b WHERE k = 'm1';
SELECT rehearsal.fail('M7 also read again', rehearsal.start(101, 'm1') @> '{"status": "replay", "closed": true}', rehearsal.start(101, 'm1')::text);
-- One that failed after it was paid says it too, however many times it is asked: its first answer can be lost.
UPDATE public.assistant_turns SET state = 'failed', answer = NULL WHERE client_message_id = md5('m1')::uuid;
SELECT rehearsal.fail('M7 also of one that failed', public.assistant_finish_turn((v ->> 'turnId')::uuid, 'provider_http', NULL, NULL, NULL, NULL, NULL, 1000) = '{"status": "late", "closed": true}') FROM rehearsal.b WHERE k = 'm1';
SELECT rehearsal.fail('M7 and when it is asked again', rehearsal.start(101, 'm1') = '{"status": "closed", "closed": true}', rehearsal.start(101, 'm1')::text);
SELECT rehearsal.fail('M7 and is paid once', rehearsal.spent() = 5002000, rehearsal.spent()::text);
UPDATE public.assistant_turns SET state = 'open', closed_at = NULL, answer = NULL WHERE client_message_id = md5('m1')::uuid;
SELECT rehearsal.done(v, 'ok', 100) FROM rehearsal.b WHERE k = 'm1';
SELECT rehearsal.fail('M8 what comes back opens it for the next one', rehearsal.done(v, 'ok', 100) = '{"status": "ok", "closed": false}') FROM rehearsal.b WHERE k = 'm2';
SELECT rehearsal.fail('M8 also read again', rehearsal.start(101, 'm1') @> '{"status": "replay", "closed": false}', rehearsal.start(101, 'm1')::text);
BEGIN;
SELECT rehearsal.act('authenticated', rehearsal.id(105));
SELECT rehearsal.fail('M5 and shows it when there is room again', public.get_my_assistant() ->> 'available' = 'true', public.get_my_assistant()::text);
COMMIT;
SELECT rehearsal.fail('M6 the real cost replaces the reservation', rehearsal.spent() = 5000200, rehearsal.spent()::text);
SELECT rehearsal.clean();
DELETE FROM vault.secrets;
UPDATE public.platform_config SET value = '0' WHERE key = 'driver_assistant_monthly_usd';
SELECT rehearsal.fail('M7 without the key the question is refused just the same', rehearsal.start(101, 'm7') = '{"status": "month_cap"}');
SELECT rehearsal.fail('M8 and the mail is tried again later', (SELECT cap_mailed_at IS NULL FROM public.assistant_spend)
    AND EXISTS (SELECT 1 FROM public.rpc_attempt_log WHERE outcome = 'cap_mail_failed'));
INSERT INTO vault.secrets VALUES ('service_role_key', 'sb_secret_test');
SELECT rehearsal.start(101, 'm9');
SELECT rehearsal.fail('M9 as it does', count(*) = 2) FROM net.sent;
UPDATE public.platform_config SET value = '30' WHERE key = 'driver_assistant_monthly_usd';
DO $t$ BEGIN
  PERFORM rehearsal.start(101, 'm10', 'hola', NULL, 'pancho', 1000001);
  PERFORM rehearsal.fail('M10 a reservation of more than a dollar is a mistake', false);
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $t$;
SELECT rehearsal.clean();

-- 7. Conversations and memory --------------------------------------------------------------------
TRUNCATE rehearsal.b;
INSERT INTO rehearsal.b SELECT 'c1', rehearsal.start(101, 'c1', '¿Cuánto tengo?');
SELECT rehearsal.done(v, 'Mira') FROM rehearsal.b WHERE k = 'c1';
INSERT INTO rehearsal.b SELECT 'c2', rehearsal.start(101, 'c2', '¿Y eso?');
SELECT rehearsal.done(v) FROM rehearsal.b WHERE k = 'c2';
INSERT INTO rehearsal.b SELECT 'c3', rehearsal.start(101, 'c3', 'hola', NULL, 'yani');
SELECT rehearsal.done(v) FROM rehearsal.b WHERE k = 'c3';
INSERT INTO rehearsal.b SELECT 'c4', rehearsal.start(102, 'c4', 'hola', (SELECT (v ->> 'conversationId')::uuid FROM rehearsal.b WHERE k = 'c1'));
SELECT rehearsal.fail('C1 the conversation goes on', a.v ->> 'conversationId' = b.v ->> 'conversationId') FROM rehearsal.b a, rehearsal.b b WHERE a.k = 'c1' AND b.k = 'c2';
SELECT rehearsal.fail('C2 another character is another conversation', a.v ->> 'conversationId' <> b.v ->> 'conversationId') FROM rehearsal.b a, rehearsal.b b WHERE a.k = 'c1' AND b.k = 'c3';
SELECT rehearsal.fail('C3 somebody else''s conversation is a new one, and nothing of it is read',
    a.v ->> 'conversationId' <> b.v ->> 'conversationId' AND b.v -> 'history' = '[]', b.v ->> 'history') FROM rehearsal.b a, rehearsal.b b WHERE a.k = 'c1' AND b.k = 'c4';
SELECT rehearsal.fail('C4 the history has the words and which facts were shown, never their figures',
    v -> 'history' = '[{"text": "Mira", "facts": ["saldo"], "question": "¿Cuánto tengo?", "sameConversation": true}]' AND (v -> 'history')::text !~ 'TriciCoin', v ->> 'history')
  FROM rehearsal.b WHERE k = 'c2';
SELECT rehearsal.fail('C5 the other character remembers, as another conversation',
    jsonb_array_length(v -> 'history') = 2 AND NOT (v -> 'history') @> '[{"sameConversation": true}]', v ->> 'history') FROM rehearsal.b WHERE k = 'c3';
SELECT rehearsal.fail('C10 the function knows who can open the whole app', v ->> 'approved' = 'true', v ->> 'approved') FROM rehearsal.b WHERE k = 'c1';
DO $t$
DECLARE v jsonb; v_topics text;
BEGIN
  BEGIN
    UPDATE public.driver_profiles SET status = 'suspended' WHERE user_id = rehearsal.id(105);
    v := rehearsal.start(105, 'c7');
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0098';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN NULL;
  END;
  PERFORM rehearsal.fail('C10 and who cannot', v ->> 'approved' = 'false', v ->> 'approved');
  SELECT string_agg(f ->> 'topic', ',' ORDER BY n) INTO v_topics FROM jsonb_array_elements(v -> 'faqs') WITH ORDINALITY AS a(f, n);
  PERFORM rehearsal.fail('C11 and gets the questions that the team marked for them, and no other',
    v_topics = 'approval,documents,notifications,topup,payment,pricing,vehicles,coverage', v_topics);
END $t$;
SELECT rehearsal.fail('C6 the published questions travel in the driver''s language', jsonb_array_length(v -> 'faqs') = 12
    AND v -> 'faqs' -> 0 ->> 'topic' = 'approval' AND v -> 'faqs' -> 0 -> 'alternates' = '["Sigo esperando la aprobación"]' AND v ->> 'model' = 'mistral-small-3.2-24b-instruct-2506', v ->> 'faqs') FROM rehearsal.b WHERE k = 'c1';
UPDATE public.support_faqs SET is_active = false WHERE topic = 'approval';
SELECT rehearsal.fail('C7 a withdrawn one does not', jsonb_array_length(r -> 'faqs') = 7 AND r -> 'faqs' -> 0 ->> 'question' = 'What if a document is rejected?', r -> 'faqs' ->> 0)
  FROM public.assistant_begin_turn(rehearsal.id(105), gen_random_uuid(), 'rafa', 'en', 'hi', NULL, 1) r;
UPDATE public.support_faqs SET is_active = true WHERE topic = 'approval';
SELECT rehearsal.clean();
INSERT INTO public.assistant_conversations (id, user_id, character, locale, last_turn_at) VALUES
  (rehearsal.id(401), rehearsal.id(101), 'pancho', 'es', now() - interval '13 hours'), (rehearsal.id(402), rehearsal.id(101), 'pancho', 'es', now() - interval '1 hour');
SELECT rehearsal.old(9, now() - interval '30 hours');
SELECT rehearsal.old(12, now() - interval '1 hour', 'answered', 101, 402);
SELECT rehearsal.old(3, now() - interval '1 hour', 'failed', 101, 402);
SELECT rehearsal.fail('C8 ten of this conversation and six of earlier ones, answered',
    r ->> 'conversationId' = rehearsal.id(402)::text AND jsonb_array_length(r -> 'history') = 16
    AND (SELECT count(*) FROM jsonb_array_elements(r -> 'history') h WHERE (h ->> 'sameConversation')::boolean) = 10, r ->> 'history')
  FROM (SELECT rehearsal.start(101, 'c8') AS r) q;
BEGIN;
SELECT rehearsal.act('authenticated', rehearsal.id(101));
SELECT rehearsal.fail('C9 the app opens the last conversation of 12 hours, 20 turns at most and only answered ones',
    r -> 'conversation' ->> 'id' = rehearsal.id(402)::text AND jsonb_array_length(r -> 'conversation' -> 'turns') = 12, r ->> 'conversation')
  FROM public.get_my_assistant(true) r;
SELECT rehearsal.act('authenticated', rehearsal.id(102));
SELECT rehearsal.fail('C10 and nobody sees somebody else''s', r -> 'conversation' = 'null' AND r ->> 'firstName' = 'Berta', r ->> 'conversation') FROM public.get_my_assistant(true) r;
COMMIT;
SELECT rehearsal.clean();

-- 8. The application -----------------------------------------------------------------------------
CREATE FUNCTION rehearsal.approval(p_user integer) RETURNS jsonb LANGUAGE sql AS $f$ SELECT public._assistant_approval(rehearsal.id(p_user)) $f$;
SELECT rehearsal.fail('P1 a bicycle that never sent it', rehearsal.approval(106) @> '{"status": "pending_verification", "vehicle": null, "canRequestReview": false}'
    AND rehearsal.approval(106) -> 'missing' = '["national_id", "vehicle_photo", "selfie"]', rehearsal.approval(106)::text);
INSERT INTO public.driver_documents (driver_id, document_type, uploaded_at, is_verified, rejection_reason, vehicle_id) VALUES
  (rehearsal.id(203), 'national_id', now() - interval '2 days', false, 'Foto vieja', NULL), (rehearsal.id(203), 'national_id', now() - interval '1 day', true, NULL, NULL),
  (rehearsal.id(203), 'drivers_license', now(), false, NULL, NULL), (rehearsal.id(203), 'selfie', now(), false, NULL, NULL),
  (rehearsal.id(203), 'vehicle_photo', now(), false, '  Foto borrosa ', NULL), (rehearsal.id(203), 'vehicle_registration', now(), false, NULL, rehearsal.id(999));
SELECT rehearsal.fail('P2 the newest file counts, and another vehicle''s does not', a -> 'missing' = '["vehicle_registration"]' AND a -> 'inReview' = '["drivers_license", "selfie"]'
    AND a -> 'rejected' = '{"vehicle_photo": "Foto borrosa"}' AND a ->> 'canRequestReview' = 'false', a::text) FROM rehearsal.approval(103) a;
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, created_at) VALUES
  (rehearsal.id(1), 'reject_driver', 'driver_profile', rehearsal.id(204)::text, 'Antigua', now() - interval '1 day'), (rehearsal.id(1), 'reject_driver', 'driver_profile', rehearsal.id(204)::text, 'Falta la licencia', now()),
  (rehearsal.id(1), 'suspend_driver', 'driver_profile', rehearsal.id(204)::text, 'Otra cosa', now());
BEGIN;
SELECT rehearsal.act('authenticated', rehearsal.id(104));
SELECT rehearsal.fail('P3 a rejected driver reads why, in the words of the waiting screen', a @> '{"status": "rejected", "reason": "Falta la licencia"}'
    AND a ->> 'reason' = public.get_my_driver_rejection_reason(), a::text) FROM public.assistant_my_approval() a;
SELECT rehearsal.act('authenticated', rehearsal.id(105));
SELECT rehearsal.fail('P4 a suspended one too', a @> '{"status": "suspended", "reason": "Quejas repetidas"}', a::text) FROM public.assistant_my_approval() a;
SELECT rehearsal.act('authenticated', rehearsal.id(108));
SELECT rehearsal.fail('P5 without a driver profile there is nothing', public.assistant_my_approval() IS NULL AND public.assistant_my_balance() IS NULL
    AND public.assistant_my_trips() IS NULL AND public.assistant_my_reputation() IS NULL);
COMMIT;
SELECT rehearsal.fail('P8 an approved driver is not told that a document is missing', rehearsal.approval(101) -> 'missing' = '[]', rehearsal.approval(101)::text);
INSERT INTO public.vehicles (id, driver_id, type, is_active, review_status) VALUES (rehearsal.id(308), rehearsal.id(202), 'auto', false, 'rejected');
INSERT INTO public.vehicle_review_notes VALUES (rehearsal.id(308), rehearsal.id(202), 'No se ve la chapa');
SELECT rehearsal.fail('P6 the vehicle is the one they work with', rehearsal.approval(102) -> 'vehicle' = '{"type": "moto", "reason": null, "review": "approved"}', rehearsal.approval(102)::text);
UPDATE public.vehicles SET is_active = false, removed_at = now() WHERE id = rehearsal.id(302);
SELECT rehearsal.fail('P7 or the last one, with the note', rehearsal.approval(102) -> 'vehicle' = '{"type": "auto", "reason": "No se ve la chapa", "review": "rejected"}', rehearsal.approval(102)::text);
UPDATE public.vehicles SET is_active = true, removed_at = NULL WHERE id = rehearsal.id(302);

-- 9. Asking for a review ---------------------------------------------------------------------------
CREATE FUNCTION rehearsal.review(p_user integer) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', rehearsal.id(p_user)::text, true);
  v := public.request_driver_review();
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $f$;
SELECT rehearsal.fail('V1 not with something to fix', rehearsal.review(103) = '{"error": "documents_pending"}', rehearsal.review(103)::text);
SELECT rehearsal.fail('V2 not outside the review', rehearsal.review(101) = '{"error": "not_under_review"}' AND rehearsal.review(108) = '{"error": "not_driver"}' AND rehearsal.review(109) = '{"error": "not_driver"}');
INSERT INTO public.driver_documents (driver_id, document_type) VALUES (rehearsal.id(203), 'vehicle_photo'), (rehearsal.id(203), 'vehicle_registration');
SELECT rehearsal.fail('V3 with everything sent, it can', rehearsal.approval(103) ->> 'canRequestReview' = 'true' AND rehearsal.review(103) ->> 'success' = 'true');
SELECT rehearsal.fail('V4 one ticket, open, of theirs', count(*) = 1 AND bool_and(user_id = rehearsal.id(103) AND status = 'open' AND category = 'account_issue'), count(*)::text) FROM public.support_tickets;
-- The answer to the first tap can be lost: the second one is told the same, and nothing is written again.
SELECT rehearsal.fail('V4 a second tap is the same request', rehearsal.review(103) = (SELECT jsonb_build_object('success', true, 'ticketId', t.id) FROM public.support_tickets t), rehearsal.review(103)::text);
SELECT rehearsal.fail('V4 written once', (SELECT count(*) FROM public.support_tickets) = 1 AND NOT EXISTS (SELECT 1 FROM public.ticket_messages));
UPDATE public.assistant_review_requests SET requested_at = now() - interval '10 minutes 1 second';
SELECT rehearsal.fail('V4 later it says that it was asked', rehearsal.review(103) = '{"error": "too_soon"}');
UPDATE public.assistant_review_requests SET requested_at = now() - interval '23 hours 59 minutes';
SELECT rehearsal.fail('V5 not twice in 24 hours', rehearsal.review(103) = '{"error": "too_soon"}' AND rehearsal.approval(103) @> '{"lastRequestHoursAgo": 23, "canRequestReview": false}', rehearsal.approval(103)::text);
UPDATE public.assistant_review_requests SET requested_at = now() - interval '24 hours';
SELECT rehearsal.fail('V6 a day later it can', rehearsal.approval(103) ->> 'canRequestReview' = 'true' AND rehearsal.review(103) ->> 'success' = 'true');
SELECT rehearsal.fail('V6 in the same ticket', (SELECT count(*) FROM public.support_tickets) = 1 AND (SELECT count(*) FROM public.ticket_messages WHERE NOT is_admin AND sender_id = rehearsal.id(103)) = 1);
UPDATE public.assistant_review_requests SET requested_at = now() - interval '2 days';
UPDATE public.support_tickets SET status = 'closed';
SELECT rehearsal.fail('V7 with that one closed, it can', rehearsal.review(103) ->> 'success' = 'true');
SELECT rehearsal.fail('V7 in a new ticket', count(*) = 2) FROM public.support_tickets;

-- 9b. What the driver sends from a card -------------------------------------------------------------
-- The phone does not remember what it sent, and its clock is not asked: the server knows whether it is the same one.
DELETE FROM public.support_tickets;
CREATE FUNCTION rehearsal.ticket(p_user integer, p_id text, p_text text, p_category text DEFAULT 'payment_issue') RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v uuid;
BEGIN
  PERFORM rehearsal.act('authenticated', rehearsal.id(p_user));
  v := public.send_assistant_ticket(md5(p_id)::uuid, p_category, 'Un cobro o mi saldo', p_text);
  PERFORM set_config('role', 'none', true), set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $f$;
CREATE FUNCTION rehearsal.report(p_user integer, p_id text, p_ride integer, p_text text DEFAULT 'Se fue sin pagar', p_type text DEFAULT 'payment_dispute') RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v uuid;
BEGIN
  PERFORM rehearsal.act('authenticated', rehearsal.id(p_user));
  v := public.send_assistant_report(md5(p_id)::uuid, rehearsal.id(p_ride), p_type, p_text);
  PERFORM set_config('role', 'none', true), set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $f$;
CREATE FUNCTION rehearsal.older(p_age interval) RETURNS void LANGUAGE sql AS $f$
  UPDATE public.support_tickets SET created_at = created_at - p_age; UPDATE public.incident_reports SET created_at = created_at - p_age $f$;
SELECT rehearsal.fail('S1 a ticket goes as it was written, with the id of the card', rehearsal.ticket(101, 's1', '  Me quitaron 450  ') = md5('s1')::uuid);
SELECT rehearsal.fail('S1 of theirs, open, with nothing else', count(*) = 1 AND bool_and(user_id = rehearsal.id(101) AND category = 'payment_issue' AND subject = 'Un cobro o mi saldo'
    AND description = 'Me quitaron 450' AND status = 'open' AND priority = 'normal' AND ride_id IS NULL), max(t::text)) FROM public.support_tickets t;
SELECT rehearsal.older('9 minutes 50 seconds');
SELECT rehearsal.fail('S2 the same words from another card are the same ticket', rehearsal.ticket(101, 's2', 'Me quitaron 450', 'other') = md5('s1')::uuid);
SELECT rehearsal.older('3 hours');
SELECT rehearsal.fail('S3 a card that stayed open for hours still knows its own', rehearsal.ticket(101, 's1', 'Me quitaron 450') = md5('s1')::uuid);
SELECT rehearsal.fail('S3 nothing was written twice', count(*) = 1, count(*)::text) FROM public.support_tickets;
SELECT rehearsal.fail('S4 later, or with other words, or of another driver, it is another one', rehearsal.ticket(101, 's4', 'Me quitaron 450') = md5('s4')::uuid
    AND rehearsal.ticket(101, 's5', 'Me quitaron 450.') = md5('s5')::uuid AND rehearsal.ticket(102, 's6', 'Me quitaron 450') = md5('s6')::uuid);
SELECT rehearsal.fail('S4 four', count(*) = 4, count(*)::text) FROM public.support_tickets;
-- However many times they have written it: one that arrived is never written again.
DO $t$
BEGIN
  FOR n IN 1..45 LOOP
    PERFORM rehearsal.older('11 minutes');
    PERFORM rehearsal.fail('S5 the same words, time ' || n, rehearsal.ticket(101, 'n' || n, 'Me quitaron 450') = md5('n' || n)::uuid AND rehearsal.ticket(101, 'again' || n, 'Me quitaron 450') = md5('n' || n)::uuid);
  END LOOP;
END $t$;
SELECT rehearsal.fail('S5 one each time', count(*) = 49, count(*)::text) FROM public.support_tickets;
INSERT INTO public.rides (id, customer_id, driver_id, service_type, status, pickup_location, pickup_address, created_at) VALUES
  (rehearsal.id(711), rehearsal.id(111), rehearsal.id(202), 'moto_standard', 'completed', ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, 'x', now() - interval '60 days'),
  (rehearsal.id(712), rehearsal.id(111), rehearsal.id(202), 'moto_standard', 'completed', ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, 'x', now() - interval '60 days');
SELECT rehearsal.fail('S6 a report too', rehearsal.report(102, 'i1', 711) = md5('i1')::uuid AND rehearsal.report(102, 'i2', 711) = md5('i1')::uuid);
SELECT rehearsal.fail('S6 as the app writes it', count(*) = 1 AND bool_and(reported_by = rehearsal.id(102) AND ride_id = rehearsal.id(711) AND type = 'payment_dispute' AND severity = 'medium'
    AND status = 'open' AND description = 'Se fue sin pagar' AND against_user_id IS NULL), max(i::text)) FROM public.incident_reports i;
SELECT rehearsal.fail('S7 the same words about another trip or another matter are another report', rehearsal.report(102, 'i3', 712) = md5('i3')::uuid
    AND rehearsal.report(102, 'i4', 711, 'Se fue sin pagar', 'safety_concern') = md5('i4')::uuid);
SELECT rehearsal.older('3 hours');
SELECT rehearsal.fail('S7 and the card that stayed open knows its own', rehearsal.report(102, 'i1', 711) = md5('i1')::uuid);
SELECT rehearsal.fail('S7 three', count(*) = 3, count(*)::text) FROM public.incident_reports;
-- The answer to the second card is lost too, and it tries again when the ten minutes of the first are over.
DELETE FROM public.incident_reports; DELETE FROM public.support_tickets;
SELECT rehearsal.ticket(101, 'a', 'No me llega nada'), rehearsal.report(102, 'a', 711);
SELECT rehearsal.older('590 seconds');
SELECT rehearsal.fail('S9 the second card finds the first one', rehearsal.ticket(101, 'b', 'No me llega nada') = md5('a')::uuid AND rehearsal.report(102, 'b', 711) = md5('a')::uuid);
SELECT rehearsal.older('11 seconds');
SELECT rehearsal.fail('S9 and still knows it when its time is over', rehearsal.ticket(101, 'b', 'No me llega nada') = md5('a')::uuid AND rehearsal.report(102, 'b', 711) = md5('a')::uuid);
SELECT rehearsal.fail('S9 one of each', (SELECT count(*) FROM public.support_tickets) = 1 AND (SELECT count(*) FROM public.incident_reports) = 1);
SELECT rehearsal.fail('S9 and a card that is new then is another one', rehearsal.ticket(101, 'c', 'No me llega nada') = md5('c')::uuid AND rehearsal.report(102, 'c', 711) = md5('c')::uuid);
SELECT rehearsal.fail('S9 what a card sent is of its driver', rehearsal.ticket(104, 'b', 'Otra cosa') = md5('b')::uuid);
CREATE FUNCTION rehearsal.no(p_role text, p_user integer, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text; v_detail text;
BEGIN
  BEGIN
    PERFORM rehearsal.act(p_role, rehearsal.id(p_user));
    EXECUTE 'SELECT public.' || p_sql;
    RAISE EXCEPTION 'allowed' USING ERRCODE = 'P0099';
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL;
  END;
  RETURN concat_ws(' ', v, NULLIF(v_detail, ''));
END $f$;
SELECT rehearsal.fail('S8 not ' || c.name, rehearsal.no(c.role, c.who, c.sql) = c.want, rehearsal.no(c.role, c.who, c.sql)) FROM (VALUES
  ('without a session', 'anon', NULL, format('send_assistant_ticket(%L, ''other'', ''x'', ''hola'')', gen_random_uuid()), '42501'),
  ('a report without a session', 'anon', NULL, format('send_assistant_report(%L, %L, ''payment_dispute'', ''hola'')', gen_random_uuid(), rehearsal.id(711)), '42501'),
  ('without who it is', 'authenticated', NULL, format('send_assistant_ticket(%L, ''other'', ''x'', ''hola'')', gen_random_uuid()), '42501'),
  ('without an id', 'authenticated', 101, 'send_assistant_ticket(NULL, ''other'', ''x'', ''hola'')', '22023'),
  ('without words', 'authenticated', 101, format('send_assistant_ticket(%L, ''other'', ''x'', '' '')', gen_random_uuid()), '22023'),
  ('with too many', 'authenticated', 101, format('send_assistant_ticket(%L, ''other'', ''x'', repeat(''a'', 2001))', gen_random_uuid()), '22023'),
  ('with a subject of nobody', 'authenticated', 101, format('send_assistant_ticket(%L, ''raro'', ''x'', ''hola'')', gen_random_uuid()), '22023'),
  ('a report without words', 'authenticated', 102, format('send_assistant_report(%L, %L, ''payment_dispute'', NULL)', gen_random_uuid(), rehearsal.id(711)), '22023'),
  ('a report without a trip', 'authenticated', 102, format('send_assistant_report(%L, NULL, ''payment_dispute'', ''hola'')', gen_random_uuid()), '22023'),
  -- An SOS texts the contacts of whoever sends it: it is not a card.
  ('an SOS', 'authenticated', 102, format('send_assistant_report(%L, %L, ''sos'', ''hola'')', gen_random_uuid(), rehearsal.id(711)), '22023'),
  -- The functions run as who calls them, so the guards of the tables still look at the driver.
  ('the trip of somebody else', 'authenticated', 101, format('send_assistant_report(%L, %L, ''payment_dispute'', ''hola'')', gen_random_uuid(), rehearsal.id(711)), 'P0001 incident_not_your_ride')) c(name, role, who, sql, want);
CREATE FUNCTION rehearsal.cards(p_role text, p_user integer, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  BEGIN
    PERFORM rehearsal.act(p_role, rehearsal.id(p_user));
    EXECUTE p_sql INTO v;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0098';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN RETURN v;
    WHEN OTHERS THEN RETURN SQLSTATE;
  END;
END $f$;
SELECT rehearsal.fail('S10 what each card sent: ' || c.name, rehearsal.cards(c.role, c.who, c.sql) = c.want, rehearsal.cards(c.role, c.who, c.sql)) FROM (VALUES
  ('is read by its driver', 'authenticated', 101, 'SELECT (count(*) > 40 AND bool_and(user_id = rehearsal.id(101)))::text FROM public.assistant_sent_cards', 'true'),
  ('and by nobody else', 'authenticated', 105, 'SELECT count(*) FROM public.assistant_sent_cards', '0'),
  ('nor without a session', 'anon', NULL, 'SELECT count(*) FROM public.assistant_sent_cards', '42501'),
  ('is not written for somebody else', 'authenticated', 104, 'INSERT INTO public.assistant_sent_cards (user_id, card_id, row_id) VALUES (rehearsal.id(101), gen_random_uuid(), gen_random_uuid()) RETURNING 1', '42501'),
  ('is not changed', 'authenticated', 101, 'UPDATE public.assistant_sent_cards SET row_id = card_id RETURNING 1', '42501'),
  ('nor taken away', 'authenticated', 101, 'DELETE FROM public.assistant_sent_cards RETURNING 1', '42501')) c(name, role, who, sql, want);
DELETE FROM public.incident_reports; DELETE FROM public.support_tickets;
DELETE FROM public.rides WHERE id IN (rehearsal.id(711), rehearsal.id(712));

-- 10. The balance ----------------------------------------------------------------------------------
CREATE FUNCTION rehearsal.balance(p_user integer) RETURNS jsonb LANGUAGE sql AS $f$ SELECT public._assistant_balance(rehearsal.id(p_user)) $f$;
SELECT rehearsal.fail('B1 no wallet is zero', rehearsal.balance(101) @> '{"balanceTriciCoin": 0, "commissionTriciCoin": 253, "commissionPercent": 15, "sufficient": false, "frozen": false, "movements": []}', rehearsal.balance(101)::text);
SELECT rehearsal.fail('B2 the commission of the cheapest trip of each vehicle', rehearsal.balance(102) ->> 'commissionTriciCoin' = '118' AND rehearsal.balance(107) ->> 'commissionTriciCoin' = '293',
    rehearsal.balance(102)::text || rehearsal.balance(107)::text);
INSERT INTO public.wallet_accounts (id, user_id, account_type, balance) VALUES (rehearsal.id(501), rehearsal.id(101), 'tricicoin', 253),
  (rehearsal.id(502), rehearsal.id(101), 'customer_cash', 9999), (rehearsal.id(503), rehearsal.id(102), 'tricicoin', 117);
INSERT INTO public.ledger_transactions (id, type, description, reference_type, metadata, created_at)
  SELECT rehearsal.id(600 + g), CASE WHEN g % 2 = 0 THEN 'commission' ELSE 'transfer_out' END::public.ledger_entry_type, 'Regalo de Paula Pasajera', CASE WHEN g % 2 = 1 THEN 'wallet_transfer' END,
         CASE WHEN g % 2 = 1 THEN '{"kind": "gift", "note": "de Paula"}'::jsonb ELSE '{}' END, now() - make_interval(hours => g) FROM generate_series(1, 12) g;
INSERT INTO public.ledger_entries (transaction_id, account_id, amount) SELECT rehearsal.id(600 + g), rehearsal.id(501), g FROM generate_series(1, 12) g;
-- 781 x 15 % is 117.15, and accepting asks for 118 (driver_can_afford_commission rounds up).
SELECT rehearsal.fail('B3 exactly enough is enough, and a fraction less is not', b @> '{"balanceTriciCoin": 253, "sufficient": true}' AND rehearsal.balance(102) ->> 'sufficient' = 'false', b::text) FROM rehearsal.balance(101) b;
SELECT rehearsal.fail('B4 the last ten movements, newest first, without who sent them', jsonb_array_length(b -> 'movements') = 10 AND b -> 'movements' -> 0 @> '{"kind": "gift", "amountTriciCoin": 1}'
    AND b -> 'movements' -> 1 ->> 'kind' = 'commission' AND (b -> 'movements' -> 0 ->> 'at')::timestamptz > (b -> 'movements' -> 9 ->> 'at')::timestamptz AND b::text !~ 'Paula', b ->> 'movements') FROM rehearsal.balance(101) b;
-- A gift that arrives is a transfer_out in the ledger, and a tip or a penalty is an adjustment: what they are is said as in the
-- history of the wallet (00778), and one that adds up to nothing is not a movement.
INSERT INTO public.ledger_transactions (id, type, reference_type, metadata, created_at) VALUES
  (rehearsal.id(620), 'transfer_out', 'wallet_transfer', '{"kind": "gift"}', now()), (rehearsal.id(621), 'adjustment', 'tip', '{}', now() - interval '1 second'),
  (rehearsal.id(622), 'adjustment', 'wallet_transfer', '{"kind": "gift_reversal"}', now() - interval '2 seconds'), (rehearsal.id(623), 'adjustment', 'cancellation_penalty', '{}', now() - interval '3 seconds'),
  (rehearsal.id(624), 'ride_payment', 'ride', '{}', now() - interval '4 seconds'), (rehearsal.id(625), 'ride_hold', 'ride', '{}', now() - interval '5 seconds');
INSERT INTO public.ledger_entries (transaction_id, account_id, amount) VALUES (rehearsal.id(620), rehearsal.id(599), -200), (rehearsal.id(620), rehearsal.id(501), 200),
  (rehearsal.id(621), rehearsal.id(501), 150), (rehearsal.id(622), rehearsal.id(501), -200), (rehearsal.id(623), rehearsal.id(501), -90),
  (rehearsal.id(624), rehearsal.id(501), 1000), (rehearsal.id(624), rehearsal.id(501), -150), (rehearsal.id(625), rehearsal.id(501), 70), (rehearsal.id(625), rehearsal.id(501), -70);
SELECT rehearsal.fail('B5 what each one is, and its net', string_agg((m ->> 'kind') || ' ' || (m ->> 'amountTriciCoin'), ', ' ORDER BY n) = 'gift 200, tip 150, gift_reversal -200, penalty -90, ride 850, gift 1', string_agg(m::text, ', ' ORDER BY n))
  FROM jsonb_array_elements(rehearsal.balance(101) -> 'movements') WITH ORDINALITY x(m, n) WHERE n <= 6;
DELETE FROM public.ledger_entries WHERE transaction_id IN (SELECT t.id FROM public.ledger_transactions t WHERE t.id BETWEEN rehearsal.id(620) AND rehearsal.id(625));

-- 11. Trips and offers -----------------------------------------------------------------------------
INSERT INTO public.rides (id, customer_id, driver_id, service_type, status, payment_method, pickup_location, pickup_address, final_fare_cup, completed_at, canceled_at, canceled_by, created_at) VALUES
  (rehearsal.id(701), rehearsal.id(111), rehearsal.id(201), 'triciclo_basico', 'completed', 'cash', ST_SetSRID(ST_MakePoint(-82.3612345, 23.1312345), 4326)::geography, 'Calle Secreta 123', 2463, now() - interval '3 hours', NULL, NULL, now() - interval '4 hours'),
  (rehearsal.id(702), rehearsal.id(111), rehearsal.id(201), 'triciclo_basico', 'canceled', 'cash', ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, 'Calle Secreta 123', NULL, NULL, now() - interval '2 days', rehearsal.id(101), now() - interval '2 days'),
  (rehearsal.id(703), rehearsal.id(111), rehearsal.id(201), 'triciclo_basico', 'canceled', 'cash', ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, 'Calle Secreta 123', NULL, NULL, now() - interval '3 days', rehearsal.id(111), now() - interval '3 days'),
  (rehearsal.id(704), rehearsal.id(111), NULL, 'moto_standard', 'searching', 'cash', ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, 'x', NULL, NULL, NULL, NULL, now()),
  (rehearsal.id(705), rehearsal.id(112), NULL, 'triciclo_basico', 'searching', 'cash', ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, 'x', NULL, NULL, NULL, NULL, now()),
  (rehearsal.id(706), rehearsal.id(111), NULL, 'triciclo_basico', 'canceled', 'cash', ST_SetSRID(ST_MakePoint(-81.5712345, 23.0412345), 4326)::geography, 'Matanzas 45', NULL, NULL, now(), NULL, now() - interval '30 minutes');
INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, commission_amount) VALUES (rehearsal.id(701), 'estimate', 1), (rehearsal.id(701), 'final', 369);
INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, distance_m, offered_at) VALUES
  (rehearsal.id(701), rehearsal.id(201), 'accepted', 789, public._assistant_day_start(now())), (rehearsal.id(702), rehearsal.id(201), 'expired', 4300, public._assistant_day_start(now()) - interval '1 second'),
  (rehearsal.id(703), rehearsal.id(201), 'expired', NULL, now() - interval '6 days'), (rehearsal.id(704), rehearsal.id(201), 'expired', 1, now() - interval '8 days'), (rehearsal.id(701), rehearsal.id(202), 'expired', 1, now());
-- Turning on "Solo mensajería" takes back the offer of a passenger that was there (00781): it is not one they had.
INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, distance_m, offered_at, withdrawn_at) VALUES (rehearsal.id(705), rehearsal.id(201), 'expired', 50, now(), now());
-- Yesterday: one hour with a beat a minute, a hole of 40 minutes, another beat; and one while offline.
INSERT INTO public.driver_heartbeat_log SELECT rehearsal.id(201), public._assistant_day_start(now()) - interval '10 hours' + make_interval(mins => g), true FROM generate_series(0, 60) g;
INSERT INTO public.driver_heartbeat_log VALUES (rehearsal.id(201), public._assistant_day_start(now()) - interval '8 hours 20 minutes', true), (rehearsal.id(201), public._assistant_day_start(now()) - interval '5 hours', false),
  (rehearsal.id(202), public._assistant_day_start(now()) - interval '3 hours', true);
CREATE FUNCTION rehearsal.trips(p_user integer) RETURNS jsonb LANGUAGE sql AS $f$ SELECT public._assistant_trips(rehearsal.id(p_user)) $f$;
CREATE FUNCTION rehearsal.near(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    v := rehearsal.trips(101) -> 'lastRequest' ->> 'outsideRadius';
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0098';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN RETURN v;
  END;
END $f$;
SELECT rehearsal.fail('T1 minutes with signal: a hole counts as three', t -> 'yesterday' = '{"offers": 1, "onlineMinutes": 66}', t ->> 'yesterday') FROM rehearsal.trips(101) t;
SELECT rehearsal.fail('T2 offers of today, and of seven days', t -> 'today' ->> 'offers' = '1' AND t ->> 'offersLastSevenDays' = '3', t::text) FROM rehearsal.trips(101) t;
SELECT rehearsal.fail('T2 nor is one that was taken back in the list', t -> 'offers' -> 0 ->> 'status' = 'accepted' AND jsonb_array_length(t -> 'offers') = 4, t ->> 'offers') FROM rehearsal.trips(101) t;
CREATE FUNCTION rehearsal.waiting(p_left interval) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  BEGIN
    UPDATE public.ride_offers SET status = 'pending', expires_at = now() + p_left WHERE ride_id = rehearsal.id(701) AND driver_profile_id = rehearsal.id(201);
    v := rehearsal.trips(101) -> 'offers' -> 0 ->> 'status';
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0098';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN RETURN v;
  END;
END $f$;
SELECT rehearsal.fail('T2 one whose time is over is not waiting, before the cron says so', rehearsal.waiting('30 seconds') = 'pending' AND rehearsal.waiting('0') = 'expired', rehearsal.waiting('0'));
SELECT rehearsal.fail('T3 requests for this vehicle and of real people', t ->> 'requestsLast24h' = '2', t ->> 'requestsLast24h') FROM rehearsal.trips(101) t;
SELECT rehearsal.fail('T4 how far the last one was', (t -> 'lastRequest' ->> 'distanceKm')::integer BETWEEN 78 AND 86 AND t -> 'lastRequest' ->> 'outsideRadius' = 'true' AND t -> 'lastRequest' ->> 'minutesAgo' = '30', t ->> 'lastRequest') FROM rehearsal.trips(101) t;
SELECT rehearsal.fail('T5 the last trips, and who canceled', t -> 'rides' -> 0 @> '{"status": "completed", "fareTriciCoin": 2463, "commissionTriciCoin": 369, "netTriciCoin": 2094, "payment": "cash", "canceledBy": null}'
    AND t -> 'rides' -> 1 ->> 'canceledBy' = 'driver' AND t -> 'rides' -> 2 ->> 'canceledBy' = 'passenger' AND t -> 'lastRide' = '{"own": true, "status": "completed"}', t ->> 'rides') FROM rehearsal.trips(101) t;
SELECT rehearsal.fail('T6 nothing of the passenger', t::text !~* 'paula|51234567|secreta|matanzas|82\.36|23\.13|81\.57|23\.04' AND t::text !~ rehearsal.id(111)::text AND t::text !~ rehearsal.id(706)::text, t::text)
  FROM (SELECT rehearsal.trips(101) || jsonb_build_object('b', rehearsal.balance(101), 'r', public._assistant_reputation(rehearsal.id(101)), 'a', rehearsal.approval(101)) AS t) q;
-- The same grid corner gives the same distance: moving around does not find the pickup.
DO $t$
DECLARE v_a jsonb; v_b jsonb;
BEGIN
  v_a := rehearsal.trips(101) -> 'lastRequest' -> 'distanceKm';
  UPDATE public.rides SET pickup_location = ST_SetSRID(ST_MakePoint(-81.5487654, 23.0287654), 4326)::geography WHERE id = rehearsal.id(706);
  v_b := rehearsal.trips(101) -> 'lastRequest' -> 'distanceKm';
  PERFORM rehearsal.fail('T7 two pickups of the same corner look the same', v_a = v_b, v_a::text || ' ' || v_b::text);
END $t$;
-- What the driver kept, with the rule of Ganancias (tripNetEarnings): the tip and what TriciGo paid for the discount too.
CREATE FUNCTION rehearsal.net(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    v := COALESCE(rehearsal.trips(101) -> 'rides' -> 0 ->> 'netTriciCoin', 'null');
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0098';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN RETURN v;
  END;
END $f$;
SELECT rehearsal.fail('T5 net: ' || c.name, rehearsal.net(c.sql) = c.want, rehearsal.net(c.sql)) FROM (VALUES
  ('with a tip', 'UPDATE public.rides SET tip_amount = 150 WHERE id = rehearsal.id(701)', '2244'),
  ('with a promotion', 'WITH t AS (INSERT INTO public.ledger_transactions (type, status, idempotency_key) VALUES (''promo_credit'', ''posted'', ''promo_subsidy:'' || rehearsal.id(701)) RETURNING id)
     INSERT INTO public.ledger_entries (transaction_id, account_id, amount) SELECT t.id, rehearsal.id(599), x FROM t, unnest(ARRAY[-200, 200]) x', '2294'),
  ('with one that was never paid', 'WITH t AS (INSERT INTO public.ledger_transactions (type, status, idempotency_key) VALUES (''promo_credit'', ''pending'', ''promo_subsidy:'' || rehearsal.id(701)) RETURNING id)
     INSERT INTO public.ledger_entries (transaction_id, account_id, amount) SELECT t.id, rehearsal.id(599), x FROM t, unnest(ARRAY[-200, 200]) x', '2094'),
  ('without its commission nobody knows', 'DELETE FROM public.ride_pricing_snapshots WHERE snapshot_type = ''final''', 'null')) c(name, sql, want);
-- The distance that is shown is to a corner of the grid. Nobody is told "too far" for what that rounds.
SELECT rehearsal.fail('T4 near the edge: ' || c.name, rehearsal.near(c.sql) = c.want, rehearsal.near(c.sql)) FROM (VALUES
  ('48.8 km that look like 51', 'UPDATE public.driver_profiles SET current_location = ST_SetSRID(ST_MakePoint(-82.36, 23.414), 4326)::geography WHERE id = rehearsal.id(201);
     UPDATE public.rides SET pickup_location = ST_SetSRID(ST_MakePoint(-82.36, 22.974), 4326)::geography WHERE id = rehearsal.id(706)', 'false'),
  ('72 km', 'UPDATE public.driver_profiles SET current_location = ST_SetSRID(ST_MakePoint(-82.36, 23.65), 4326)::geography WHERE id = rehearsal.id(201);
     UPDATE public.rides SET pickup_location = ST_SetSRID(ST_MakePoint(-82.36, 23.0), 4326)::geography WHERE id = rehearsal.id(706)', 'true')) c(name, sql, want);
SELECT rehearsal.fail('T8 a driver ready to work has nothing in the way', t -> 'blockers' = '[]' AND t -> 'warnings' = '[]'
    AND t -> 'limits' = '{"cargoOnly": false, "maxDistanceKm": null, "noLongTrips": false}', t::text) FROM rehearsal.trips(101) t;
CREATE FUNCTION rehearsal.blocks(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    -- What stops the offers | what lets them come and gets in the way | what the driver chose not to get.
    SELECT concat_ws(' ', t ->> 'blockers', t ->> 'warnings', NULLIF(t -> 'limits', '{"cargoOnly": false, "maxDistanceKm": null, "noLongTrips": false}')::text)
      INTO v FROM rehearsal.trips(101) t;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0098';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN RETURN v;
  END;
END $f$;
SELECT rehearsal.fail('T9 ' || c.want, rehearsal.blocks(c.sql) = c.want, rehearsal.blocks(c.sql)) FROM (VALUES
  ('UPDATE public.driver_profiles SET is_online = false WHERE id = rehearsal.id(201)', '["offline"] []'),
  ('UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval ''4 minutes'' WHERE id = rehearsal.id(201)', '[] ["no_signal"]'),
  ('UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval ''4 minutes'', is_online = false WHERE id = rehearsal.id(201)', '["offline"] []'),
  ('UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval ''4 minutes'' WHERE id = rehearsal.id(201); INSERT INTO public.platform_config VALUES (''dispatch_heartbeat_window_s'', ''180'')', '["no_signal"] []'),
  ('UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval ''4 minutes'' WHERE id = rehearsal.id(201); INSERT INTO public.platform_config VALUES (''dispatch_heartbeat_window_s'', ''600'')', '[] ["no_signal"]'),
  -- As find_best_drivers looks at it: who never sent one passes, and at the exact second it is already late.
  ('UPDATE public.driver_profiles SET last_heartbeat_at = NULL WHERE id = rehearsal.id(201); INSERT INTO public.platform_config VALUES (''dispatch_heartbeat_window_s'', ''180'')', '[] ["no_signal"]'),
  ('UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval ''600 seconds'' WHERE id = rehearsal.id(201); INSERT INTO public.platform_config VALUES (''dispatch_heartbeat_window_s'', ''600'')', '["no_signal"] []'),
  ('UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval ''599 seconds'' WHERE id = rehearsal.id(201); INSERT INTO public.platform_config VALUES (''dispatch_heartbeat_window_s'', ''600'')', '[] ["no_signal"]'),
  ('UPDATE public.driver_profiles SET is_on_break = true WHERE id = rehearsal.id(201)', '["break"] []'),
  ('UPDATE public.driver_profiles SET current_location = NULL WHERE id = rehearsal.id(201)', '["location"] []'),
  ('UPDATE public.driver_profiles SET current_location = ST_SetSRID(ST_MakePoint(-54.59, -25.46), 4326)::geography WHERE id = rehearsal.id(201)', '["abroad"] []'),
  ('INSERT INTO public.driver_cancellations (driver_profile_id, counted, pause_until) VALUES (rehearsal.id(201), true, now() + interval ''5 minutes'')', '["paused"] []'),
  ('UPDATE public.wallet_accounts SET balance = 252 WHERE id = rehearsal.id(501)', '[] ["balance"]'),
  ('UPDATE public.rides SET status = ''in_progress'' WHERE id = rehearsal.id(701)', '["on_trip"] []'),
  ('INSERT INTO public.push_registration_status VALUES (rehearsal.id(101), ''driver'', ''denied'')', '[] ["alerts"]'),
  ('INSERT INTO public.push_registration_status VALUES (rehearsal.id(101), ''client'', ''denied'')', '[] []'),
  ('UPDATE public.vehicles SET review_status = ''pending'' WHERE id = rehearsal.id(301)', '["vehicle"] []'),
  ('UPDATE public.driver_profiles SET status = ''suspended'' WHERE id = rehearsal.id(201)', '["not_approved"] []'),
  ('UPDATE public.driver_profiles SET is_financially_eligible = false WHERE id = rehearsal.id(201)', '["team"] []'),
  ('UPDATE public.driver_profiles SET match_score = 10 WHERE id = rehearsal.id(201)', '["team"] []'),
  ('WITH c AS (INSERT INTO public.cities (is_active) VALUES (false) RETURNING id) UPDATE public.driver_profiles SET city_id = (SELECT id FROM c) WHERE id = rehearsal.id(201)', '["team"] []'),
  ('UPDATE public.driver_profiles SET cargo_only = true WHERE id = rehearsal.id(201)', '[] [] {"cargoOnly": true, "noLongTrips": false, "maxDistanceKm": null}'),
  ('UPDATE public.driver_profiles SET preferences = ''{"max_distance_km": 3, "accepts_long_trips": false}'' WHERE id = rehearsal.id(201)', '[] [] {"cargoOnly": false, "noLongTrips": true, "maxDistanceKm": 3}'),
  ('UPDATE public.driver_profiles SET preferences = ''{"max_distance_km": null, "accepts_long_trips": true}'' WHERE id = rehearsal.id(201)', '[] []')) c(sql, want);
-- Which requests are for this driver: the same rule as the dispatch (find_best_drivers and dispatch_ride).
CREATE FUNCTION rehearsal.requests(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    v := COALESCE(rehearsal.trips(101) ->> 'requestsLast24h', 'null');
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0098';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN RETURN v;
  END;
END $f$;
SELECT rehearsal.fail('T10 ' || c.name, rehearsal.requests(c.sql) = c.want, rehearsal.requests(c.sql)) FROM (VALUES
  ('a delivery is not for who does not carry', 'UPDATE public.rides SET ride_mode = ''cargo'' WHERE id = rehearsal.id(706)', '1'),
  ('it is for who carries', 'UPDATE public.rides SET ride_mode = ''cargo'' WHERE id = rehearsal.id(706); UPDATE public.vehicles SET accepts_cargo = true WHERE id = rehearsal.id(301)', '2'),
  ('with only deliveries on, the passengers do not count', 'UPDATE public.rides SET ride_mode = ''cargo'' WHERE id = rehearsal.id(706);
     UPDATE public.vehicles SET accepts_cargo = true WHERE id = rehearsal.id(301); UPDATE public.driver_profiles SET cargo_only = true WHERE id = rehearsal.id(201)', '1'),
  ('a group needs seats for everyone', 'UPDATE public.rides SET passenger_count = 5 WHERE id = rehearsal.id(706); UPDATE public.vehicles SET capacity = 4 WHERE id = rehearsal.id(301)', '1'),
  ('with the seats it is for this vehicle', 'UPDATE public.rides SET passenger_count = 5 WHERE id = rehearsal.id(706); UPDATE public.vehicles SET capacity = 5 WHERE id = rehearsal.id(301)', '2'),
  ('a vehicle nobody works with yet takes none away', 'UPDATE public.rides SET passenger_count = 5 WHERE id = rehearsal.id(706); UPDATE public.vehicles SET capacity = 4, is_active = false WHERE id = rehearsal.id(301)', '2'),
  ('a parcel that is too heavy is not for this vehicle', 'UPDATE public.rides SET ride_mode = ''cargo'' WHERE id = rehearsal.id(706); INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (rehearsal.id(706), 30);
     UPDATE public.vehicles SET accepts_cargo = true, max_cargo_weight_kg = 20 WHERE id = rehearsal.id(301)', '1'),
  ('one that it can carry is', 'UPDATE public.rides SET ride_mode = ''cargo'' WHERE id = rehearsal.id(706); INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (rehearsal.id(706), 30);
     UPDATE public.vehicles SET accepts_cargo = true, max_cargo_weight_kg = 30 WHERE id = rehearsal.id(301)', '2'),
  ('the sports motorcycle is of its pilots', 'UPDATE public.vehicles SET type = ''moto'' WHERE id = rehearsal.id(301); UPDATE public.rides SET service_type = ''moto_deportiva'' WHERE id = rehearsal.id(704)', '0'),
  ('registering without a vehicle yet: those of the type they said', 'DELETE FROM public.vehicles WHERE driver_id = rehearsal.id(201); UPDATE public.driver_profiles SET signup_vehicle_type = ''triciclo'' WHERE id = rehearsal.id(201)', '2'),
  ('nobody knows yet for which vehicle: no number, not zero', 'DELETE FROM public.vehicles WHERE driver_id = rehearsal.id(201)', 'null')) c(name, sql, want);
DO $t$
DECLARE v text;
BEGIN
  UPDATE public.rides SET canceled_by = NULL WHERE id = rehearsal.id(702);
  v := rehearsal.trips(101) -> 'rides' -> 1 ->> 'canceledBy';
  PERFORM rehearsal.fail('T11 nobody is blamed for a trip that the system canceled', v IS NULL, v);
  UPDATE public.rides SET canceled_by = rehearsal.id(103) WHERE id = rehearsal.id(702);
  v := rehearsal.trips(101) -> 'rides' -> 1 ->> 'canceledBy';
  PERFORM rehearsal.fail('T11 and the team is named when it was the team', v = 'team', v);
  UPDATE public.rides SET canceled_by = rehearsal.id(101) WHERE id = rehearsal.id(702);
END $t$;

-- 12. Reputation -----------------------------------------------------------------------------------
CREATE FUNCTION rehearsal.rep(p_user integer) RETURNS jsonb LANGUAGE sql AS $f$ SELECT public._assistant_reputation(rehearsal.id(p_user)) $f$;
SELECT rehearsal.fail('R1 without reviews there are no stars, not five', rehearsal.rep(101) @> '{"stars": null, "reviews": 0, "acceptancePercent": null, "pauseMinutesLeft": 0, "reason": null}', rehearsal.rep(101)::text);
INSERT INTO public.reviews (reviewee_id, rating, is_visible) VALUES (rehearsal.id(101), 5, true), (rehearsal.id(101), 1, false);
UPDATE public.driver_profiles SET rating_avg = 4.66, total_rides_offered = 9, acceptance_rate = 33.3 WHERE id = rehearsal.id(201);
INSERT INTO public.driver_cancellations (driver_profile_id, counted, pause_until, created_at) VALUES (rehearsal.id(201), true, now() + interval '14 minutes 30 seconds', now()),
  (rehearsal.id(201), true, now() - interval '1 day', now() - interval '6 days'), (rehearsal.id(201), true, NULL, now() - interval '8 days'), (rehearsal.id(201), false, NULL, now());
SELECT rehearsal.fail('R2 what counts', rehearsal.rep(101) @> '{"stars": 4.7, "reviews": 1, "acceptancePercent": 33, "countedCancellations": 2, "windowDays": 7, "pauseMinutesLeft": 15, "reason": "cancellations"}', rehearsal.rep(101)::text);
INSERT INTO public.platform_config VALUES ('driver_cancel_pause_enabled', 'false');
SELECT rehearsal.fail('R3 with the pauses off there is no pause', rehearsal.rep(101) @> '{"pauseMinutesLeft": 0, "reason": null}', rehearsal.rep(101)::text);

-- 13. The driver's opinion -------------------------------------------------------------------------
TRUNCATE rehearsal.b;
INSERT INTO rehearsal.b SELECT 'r', rehearsal.start(101, 'r');
CREATE FUNCTION rehearsal.rate(p_user integer, p_helped boolean, p_outcome text) RETURNS boolean LANGUAGE plpgsql AS $f$
DECLARE v boolean;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', rehearsal.id(p_user)::text, true);
  SELECT public.rate_assistant_turn((b.v ->> 'turnId')::uuid, p_helped, p_outcome) INTO v FROM rehearsal.b b WHERE b.k = 'r';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $f$;
SELECT rehearsal.fail('N1 an open turn has nothing to rate', NOT rehearsal.rate(101, true, NULL));
SELECT rehearsal.done(v) FROM rehearsal.b;
SELECT rehearsal.fail('N2 one''s own, and only that', rehearsal.rate(101, false, NULL) AND rehearsal.rate(101, NULL, 'confirmed') AND NOT rehearsal.rate(102, true, 'cancelled') AND NOT rehearsal.rate(101, true, 'hecho'));
SELECT rehearsal.fail('N3 each answer keeps the other', helped = false AND proposal_outcome = 'confirmed', helped::text) FROM public.assistant_turns;

-- 14. The panel ------------------------------------------------------------------------------------
SELECT rehearsal.done(rehearsal.start(107, 'p1', 'Gané el 100% ayer', NULL, 'mariela'), 'No te entiendo');
UPDATE public.assistant_turns SET outcome = 'fallback', answer = answer || '{"action": {"type": "ticket"}}' WHERE user_id = rehearsal.id(107);
DO $t$
DECLARE v_who integer; v_n integer;
BEGIN
  FOREACH v_who IN ARRAY ARRAY[1, 4, 5] LOOP
    PERFORM set_config('request.jwt.claim.sub', rehearsal.id(v_who)::text, true);
    SELECT count(*) INTO v_n FROM public.admin_assistant_conversations();
    PERFORM rehearsal.fail('X1 admin, marketing and operator see them: ' || v_who, v_n = 2 AND public.admin_assistant_stats(30) @> '{"questions": 2, "drivers": 2, "answered": 2, "fallbacks": 1, "notHelped": 1, "confirmed": 1, "proposals": 1, "mode": "on", "providerReady": true, "dailyLimit": 20, "capMicroUsd": 30000000}', public.admin_assistant_stats(30)::text);
  END LOOP;
  PERFORM rehearsal.fail('X2 search and filters', (SELECT array_agg(driver_name || ':' || total_count) FROM public.admin_assistant_conversations('all', '100%')) = '{"Teo Prueba:1"}'
    AND (SELECT count(*) FROM public.admin_assistant_conversations('all', '_')) = 0 AND (SELECT count(*) FROM public.admin_assistant_conversations('not_helped')) = 1
    AND (SELECT count(*) FROM public.admin_assistant_conversations('fallback', 'teo')) = 1 AND (SELECT count(*) FROM public.admin_assistant_conversations('proposal')) = 1
    AND (SELECT count(*) FROM public.admin_assistant_conversations('failed')) = 0 AND (SELECT count(*) FROM public.admin_assistant_conversations('otra')) = 0);
  PERFORM rehearsal.fail('X3 pages', (SELECT array_agg(total_count) FROM public.admin_assistant_conversations('all', NULL, 1, 1)) = '{2}');
  PERFORM rehearsal.fail('X4 the conversation as the driver saw it', (SELECT t.question = 'Gané el 100% ayer' AND t.answer ->> 'text' = 'No te entiendo' AND t.used_tools = '{mi_saldo}' AND t.cost_micro_usd = 200
    FROM public.admin_assistant_conversations('fallback') c, public.admin_assistant_turns(c.conversation_id) t));
  PERFORM set_config('request.jwt.claim.sub', rehearsal.id(101)::text, true);
  FOREACH v_who IN ARRAY ARRAY[1, 2, 3] LOOP
    BEGIN
      IF v_who = 1 THEN PERFORM count(*) FROM public.admin_assistant_conversations();
      ELSIF v_who = 2 THEN PERFORM count(*) FROM public.admin_assistant_turns(rehearsal.id(401));
      ELSE PERFORM public.admin_assistant_stats(30); END IF;
      PERFORM rehearsal.fail('X5 a driver does not: ' || v_who, false);
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $t$;

-- 15. 90 days, and a deleted account ----------------------------------------------------------------
SELECT rehearsal.clean();
INSERT INTO public.assistant_conversations (id, user_id, character, locale, last_turn_at) VALUES (rehearsal.id(401), rehearsal.id(101), 'pancho', 'es', now()),
  (rehearsal.id(402), rehearsal.id(101), 'yani', 'es', now() - interval '91 days'), (rehearsal.id(403), rehearsal.id(102), 'rafa', 'es', now());
INSERT INTO public.assistant_spend VALUES (public._assistant_month(now()), 777);
SELECT rehearsal.old(2, now() - interval '89 days');
SELECT rehearsal.old(3, now() - interval '91 days');
SELECT rehearsal.old(1, now() - interval '91 days', 'answered', 101, 402);
UPDATE public.assistant_sent_cards SET created_at = now() - interval '91 days' WHERE user_id = rehearsal.id(102) AND card_id = md5('b')::uuid;
SELECT rehearsal.fail('Z1 what is older than 90 days goes', public.prune_assistant_conversations() = 4);
SELECT rehearsal.fail('Z1 and nothing else', (SELECT count(*) FROM public.assistant_turns) = 2 AND (SELECT count(*) FROM public.assistant_conversations) = 2 AND rehearsal.spent() = 777);
SELECT rehearsal.fail('Z1 also what an old card sent, and only that', NOT EXISTS (SELECT 1 FROM public.assistant_sent_cards WHERE user_id = rehearsal.id(102) AND card_id = md5('b')::uuid) AND (SELECT count(*) FROM public.assistant_sent_cards) > 40);
SELECT rehearsal.fail('Z2 every day', count(*) = 1 AND bool_and(command LIKE '%prune_assistant_conversations()%')) FROM cron.job WHERE jobname = 'prune-assistant-conversations';
TRUNCATE rehearsal.b;
INSERT INTO rehearsal.b SELECT 'z', rehearsal.start(101, 'z');
DELETE FROM public.users WHERE id = rehearsal.id(101);
SELECT rehearsal.fail('Z3 deleting the account deletes what it said, not what was spent', NOT EXISTS (SELECT 1 FROM public.assistant_turns WHERE user_id = rehearsal.id(101)) AND NOT EXISTS (SELECT 1 FROM public.assistant_sent_cards WHERE user_id = rehearsal.id(101))
    AND NOT EXISTS (SELECT 1 FROM public.assistant_conversations WHERE user_id = rehearsal.id(101)) AND rehearsal.spent() = 1777, rehearsal.spent()::text);
SELECT rehearsal.fail('Z4 and the answer that was coming goes nowhere', rehearsal.done(v) = '{"status": "late"}') FROM rehearsal.b;
\endif
