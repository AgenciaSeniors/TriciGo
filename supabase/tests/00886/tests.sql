-- 00886: the assistant of the passengers. It runs after the checks of 00801, in the same database: their
-- helpers (rehearsal.id, .act, .fail, .start, .done, .clean, .spent, .mode) and their people are there.
\set ON_ERROR_STOP on
SELECT rehearsal.fail('E0 the assistant of the passengers exists', to_regprocedure('public.assistant_begin_turn(uuid,uuid,text,text,text,uuid,bigint,text)') IS NOT NULL);
SELECT to_regprocedure('public.assistant_begin_turn(uuid,uuid,text,text,text,uuid,bigint,text)') IS NOT NULL AS ready \gset
\if :ready
SELECT rehearsal.clean();
UPDATE public.platform_config SET value = '30' WHERE key = 'driver_assistant_monthly_usd';
UPDATE public.platform_config SET value = '20' WHERE key = 'driver_assistant_daily_limit';
SELECT rehearsal.mode('"off"');
INSERT INTO vault.secrets SELECT 'service_role_key', 'sb_secret_test' WHERE NOT EXISTS (SELECT 1 FROM vault.secrets);

-- 121 and 122 passengers, 123 a test one, 124 blocked, 125 a driver who also travels, 126 with nothing
INSERT INTO public.users (id, role, full_name, is_active, is_test) VALUES
  (rehearsal.id(121), 'customer', ' Paula Pasajera', true, false), (rehearsal.id(122), 'customer', 'Quique Otro', true, false),
  (rehearsal.id(123), 'customer', 'Tina Prueba', true, true), (rehearsal.id(124), 'customer', 'Blas Bloqueado', false, false),
  (rehearsal.id(125), 'driver', 'Dora Chofera', true, false), (rehearsal.id(126), 'customer', 'Nadia Nueva', true, false);
INSERT INTO public.driver_profiles (id, user_id, status) VALUES (rehearsal.id(225), rehearsal.id(125), 'approved');

CREATE FUNCTION rehearsal.ask(p_user integer, p_msg text, p_conv uuid DEFAULT NULL, p_reserve bigint DEFAULT 1000, p_app text DEFAULT 'rider', p_char text DEFAULT 'tricigo')
RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public.assistant_begin_turn(rehearsal.id(p_user), md5(p_msg)::uuid, p_char, 'es', 'hola', p_conv, p_reserve, p_app) $f$;
CREATE FUNCTION rehearsal.rider_mode(p_mode jsonb) RETURNS void LANGUAGE sql AS $f$ UPDATE public.platform_config SET value = p_mode WHERE key = 'rider_assistant_mode' $f$;
-- As the app: with the session of somebody, or without one.
CREATE FUNCTION rehearsal.as_app(p_user integer, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE r jsonb;
BEGIN
  PERFORM rehearsal.act(CASE WHEN p_user IS NULL THEN 'anon' ELSE 'authenticated' END, CASE WHEN p_user IS NULL THEN NULL ELSE rehearsal.id(p_user) END);
  BEGIN
    EXECUTE 'SELECT to_jsonb(' || p_sql || ')' INTO r;
  EXCEPTION WHEN OTHERS THEN
    r := jsonb_build_object('sqlstate', SQLSTATE, 'message', SQLERRM);
  END;
  PERFORM set_config('role', 'none', true), set_config('request.jwt.claim.sub', '', true);
  RETURN r;
END $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

-- 1. The switch is its own ------------------------------------------------------------------------
SELECT public.assistant_set_provider(NULL, 1000);
SELECT rehearsal.fail('A1 it is born off', rehearsal.ask(121, 'a1') = '{"status": "off"}');
SELECT rehearsal.mode('"on"');
SELECT rehearsal.fail('A2 the one of the drivers does not open it', rehearsal.ask(121, 'a2') ->> 'status' = 'off');
SELECT rehearsal.mode('"off"');
SELECT rehearsal.rider_mode('"test"');
SELECT rehearsal.fail('A3 test is for test accounts', rehearsal.ask(121, 'a3') ->> 'status' = 'off' AND rehearsal.ask(123, 'a3') ->> 'status' = 'ok');
SELECT rehearsal.rider_mode('"on"');
SELECT rehearsal.fail('A4 ' || c.what, r ->> 'status' = c.expected, r::text) FROM (VALUES
    ('a passenger', 121, 'ok'), ('a blocked account', 124, 'not_rider'), ('nobody', 999, 'not_rider'), ('a driver who travels', 125, 'ok')) c(what, who, expected),
  LATERAL rehearsal.ask(c.who, 'a4') r;
SELECT rehearsal.fail('A5 and it does not open the one of the drivers', rehearsal.ask(102, 'a5', NULL, 1000, 'driver', 'pancho') ->> 'status' = 'off');
SELECT rehearsal.fail('A6 an app that nobody knows', rehearsal.as_app(121, 'public.get_my_rider_assistant(false)') @> '{"available": true, "limit": 20}'
  AND public._assistant_mode('web') = 'off' AND public._assistant_cap_micro_usd('web') = 0 AND public._assistant_daily_limit('web') = 0);
DO $t$ BEGIN
  PERFORM rehearsal.ask(121, 'a7', NULL, 1000, 'web');
  PERFORM rehearsal.fail('A7 nor can it be asked', false);
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $t$;
SELECT rehearsal.fail('A8 ' || c.what, r ->> 'reason' = c.why, r::text) FROM (VALUES ('blocked', 124, 'not_rider')) c(what, who, why),
  LATERAL rehearsal.as_app(c.who, 'public.get_my_rider_assistant(false)') r;
SELECT public.assistant_set_provider('bad_key');
SELECT rehearsal.fail('A9 the provider closes the two', rehearsal.as_app(121, 'public.get_my_rider_assistant(false)') ->> 'reason' = 'provider' AND rehearsal.ask(122, 'a9') ->> 'status' = 'provider');
SELECT public.assistant_set_provider(NULL, 1000);

-- 2. What each app spends, and how many questions, apart ------------------------------------------
SELECT rehearsal.clean();
SELECT rehearsal.mode('"on"');
CREATE TABLE rehearsal.r AS SELECT 'x'::text AS name, NULL::jsonb AS v WHERE false;
UPDATE public.platform_config SET value = '1' WHERE key = 'rider_assistant_daily_limit';
INSERT INTO rehearsal.r SELECT 'b1', rehearsal.ask(125, 'b1');
SELECT rehearsal.fail('B1 a driver asks as a passenger', v @> '{"status": "ok", "remaining": 0, "approved": true}', v::text) FROM rehearsal.r WHERE name = 'b1';
SELECT rehearsal.fail('B2 and meanwhile nothing in the other app: one question at a time', rehearsal.start(125, 'b2') = '{"status": "busy"}');
SELECT rehearsal.fail('B3 it is answered', rehearsal.done(v) ->> 'status' = 'ok') FROM rehearsal.r WHERE name = 'b1';
SELECT rehearsal.fail('B4 the money is of the passengers', (SELECT jsonb_object_agg(audience, micro_usd) FROM public.assistant_spend) = '{"rider": 200}', (SELECT jsonb_object_agg(audience, micro_usd)::text FROM public.assistant_spend));
SELECT rehearsal.fail('B5 no more as a passenger today', rehearsal.ask(125, 'b5') = '{"status": "daily_limit", "limit": 1}');
INSERT INTO rehearsal.r SELECT 'b6', rehearsal.start(125, 'b6');
SELECT rehearsal.fail('B6 and all of them as a driver', v @> '{"status": "ok", "remaining": 19}', v::text) FROM rehearsal.r WHERE name = 'b6';
SELECT rehearsal.fail('B6 who does not remember what was said in the other app', v -> 'history' = '[]' AND jsonb_path_exists(v, '$.faqs[*] ? (@.topic == "approval")') AND NOT jsonb_path_exists(v, '$.faqs[*] ? (@.topic == "request")')) FROM rehearsal.r WHERE name = 'b6';
SELECT rehearsal.fail('B7 answered', rehearsal.done(v) ->> 'status' = 'ok') FROM rehearsal.r WHERE name = 'b6';
SELECT rehearsal.fail('B7 each one paid its own', (SELECT jsonb_object_agg(audience, micro_usd) FROM public.assistant_spend) = '{"rider": 200, "driver": 200}');
UPDATE public.platform_config SET value = '20' WHERE key = 'rider_assistant_daily_limit';
UPDATE public.platform_config SET value = '0.001' WHERE key = 'rider_assistant_monthly_usd';
SELECT rehearsal.fail('B8 without money for a passenger', rehearsal.ask(121, 'b8') = '{"status": "month_cap"}' AND rehearsal.as_app(121, 'public.get_my_rider_assistant(false)') ->> 'reason' = 'month_cap');
SELECT rehearsal.fail('B8 the drivers go on', rehearsal.start(102, 'b8') ->> 'status' = 'ok');
SELECT rehearsal.fail('B8 and the team is told of whom, once', count(*) = 2 AND bool_and(body ->> 'subject' = '[TriciGo] El asistente de pasajeros llegó al tope del mes'
  AND body ->> 'template' LIKE '%rider_assistant_monthly_usd%'), max(body ->> 'subject')) FROM net.sent;
SELECT rehearsal.ask(121, 'b8b');
SELECT rehearsal.fail('B8 only once', count(*) = 2) FROM net.sent;
UPDATE public.platform_config SET value = '30' WHERE key = 'rider_assistant_monthly_usd';
UPDATE public.platform_config SET value = '0' WHERE key = 'driver_assistant_monthly_usd';
SELECT rehearsal.clean();
SELECT rehearsal.fail('B9 the word that opens the provider again is paid by who can', public.assistant_reserve(100));
SELECT rehearsal.fail('B9 which here are the passengers', (SELECT jsonb_object_agg(audience, micro_usd) FROM public.assistant_spend) = '{"driver": 0, "rider": 100}', (SELECT jsonb_object_agg(audience, micro_usd)::text FROM public.assistant_spend));
SELECT rehearsal.rider_mode('"off"');
SELECT rehearsal.fail('B9 and not when theirs is off', NOT public.assistant_reserve(100));
SELECT rehearsal.rider_mode('"on"');
UPDATE public.platform_config SET value = '30' WHERE key = 'driver_assistant_monthly_usd';

-- 3. The conversation of each app -----------------------------------------------------------------
SELECT rehearsal.clean();
DELETE FROM rehearsal.r;
INSERT INTO rehearsal.r SELECT 'c1', rehearsal.ask(125, 'c1');
SELECT rehearsal.done(v, 'como pasajera') FROM rehearsal.r WHERE name = 'c1';
INSERT INTO rehearsal.r SELECT 'c2', rehearsal.start(125, 'c2');
SELECT rehearsal.done(v, 'como chofera') FROM rehearsal.r WHERE name = 'c2';
SELECT rehearsal.fail('C1 the passenger app opens with its own', p #>> '{conversation,turns,0,answer,text}' = 'como pasajera' AND p #>> '{conversation,character}' = 'tricigo'
  AND jsonb_array_length(p #> '{conversation,turns}') = 1 AND p ->> 'firstName' = 'Dora' AND NOT p ?| ARRAY['balance', 'trips', 'approval', 'reputation'], p::text)
  FROM rehearsal.as_app(125, 'public.get_my_rider_assistant(true)') p;
-- The four of La Parada, and nobody else in either app.
CREATE FUNCTION rehearsal.voice(p_app text, p_character text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.assistant_conversations (user_id, character, locale, audience) VALUES (rehearsal.id(125), p_character, 'es', p_app);
  RAISE EXCEPTION USING ERRCODE = 'P0099';
EXCEPTION WHEN SQLSTATE 'P0099' THEN RETURN 'yes';
  WHEN check_violation THEN RETURN 'no';
END
$f$;
SELECT rehearsal.fail('C0 ' || v.app || ' ' || v.who, rehearsal.voice(v.app, v.who) = v.want) FROM (VALUES ('rider', 'nena', 'yes'), ('rider', 'yoel', 'yes'),
  ('rider', 'keyla', 'yes'), ('rider', 'chago', 'yes'), ('rider', 'tricigo', 'yes'), ('rider', 'pancho', 'no'), ('driver', 'pancho', 'yes'), ('driver', 'nena', 'no'), ('driver', 'tricigo', 'no')) v(app, who, want);
SELECT rehearsal.fail('C2 and the driver app with the other', p #>> '{conversation,turns,0,answer,text}' = 'como chofera' AND p #>> '{conversation,character}' = 'pancho', p ->> 'conversation')
  FROM rehearsal.as_app(125, 'public.get_my_assistant(true)') p;
SELECT rehearsal.fail('C3 the conversation of the other app is a new one here', q ->> 'conversationId' <> v ->> 'conversationId')
  FROM rehearsal.r, LATERAL rehearsal.ask(125, 'c3', (v ->> 'conversationId')::uuid) q WHERE name = 'c2';
SELECT rehearsal.fail('C4 the same message in the other app does not bring what was said here', rehearsal.start(125, 'c1') ->> 'status' = 'closed');
DO $t$ BEGIN
  PERFORM rehearsal.clean();
  PERFORM rehearsal.ask(121, 'c5', NULL, 1000, 'rider', 'pancho');
  PERFORM rehearsal.fail('C5 the characters are of the drivers', false);
EXCEPTION WHEN check_violation THEN NULL; END $t$;

-- 4. The questions ---------------------------------------------------------------------------------
SELECT rehearsal.clean();
SELECT rehearsal.fail('D1 the ten of the passengers, and in order', (SELECT string_agg(f ->> 'topic', ' ' ORDER BY n) FROM jsonb_array_elements(b -> 'faqs') WITH ORDINALITY x(f, n))
    = 'request pricing cancel payment late_driver lost_item support safety promo language', b -> 'faqs' ->> 0) FROM rehearsal.ask(121, 'd1') b;
SELECT rehearsal.fail('D2 in three languages, and nobody writes to them as vos', count(*) = 10 AND bool_and(is_active AND question_en <> question_es AND answer_pt <> answer_es)
  AND NOT bool_or(answer_es ~ '\m(podés|tenés|querés|abrí|tocá|elegí)\M')) FROM public.support_faqs WHERE audience = 'rider';
SELECT rehearsal.fail('D3 none sends to a screen that is not where they read it, or pays by card from Cuba', NOT bool_or(answer_es ~ 'esta pantalla|\{\{') AND bool_or(answer_es LIKE '%Desde Cuba no se puede%')) FROM public.support_faqs WHERE audience = 'rider';
SELECT rehearsal.fail('D4 the panel saves one of them', p = '{"success": true, "revision": 2}', p::text) FROM rehearsal.as_app(4, $q$public.admin_save_support_faq('rider', 'language', 1,
  '{"question_es": "a", "answer_es": "b", "question_en": "a", "answer_en": "b", "question_pt": "a", "answer_pt": "b", "alternates": [], "sort_order": 100, "is_active": true, "before_approval": false}')$q$) p;
SELECT rehearsal.fail('D5 and of no other app', rehearsal.as_app(4, $q$public.admin_save_support_faq('web', 'language', 1, '{}')$q$) = '{"error": "invalid_topic"}');
SELECT rehearsal.fail('D6 a passenger reads them', rehearsal.as_app(121, $q$(SELECT count(*) FROM public.support_faqs WHERE audience = 'rider')$q$) = '10');
-- A panel that is open from before this migration saves whatever it lists as a question of the drivers.
SELECT rehearsal.fail('D7 without an app the panel lists the ones of the drivers, all of them', l = to_jsonb(ARRAY(SELECT f.topic FROM public.support_faqs f WHERE f.audience = 'driver' ORDER BY f.sort_order, f.topic)), l::text)
  FROM rehearsal.as_app(4, $q$(SELECT jsonb_agg(o.topic ORDER BY o.ordinality) FROM public.admin_support_faqs() WITH ORDINALITY o)$q$) l;
SELECT rehearsal.fail('D8 with the app, its own, and who changed each one', l = '{"apps": "rider", "topics": "request pricing cancel payment late_driver lost_item support safety promo language", "changed": "language Marta Marketing"}', l::text)
  FROM rehearsal.as_app(5, $q$(SELECT jsonb_build_object('apps', string_agg(DISTINCT o.audience, ' '), 'topics', string_agg(o.topic, ' ' ORDER BY o.ordinality), 'changed', string_agg(o.topic || ' ' || o.editor, ' '))
    FROM public.admin_support_faqs_of('rider') WITH ORDINALITY o)$q$) l;
SELECT rehearsal.fail('D9 not for ' || c.who, r ->> 'sqlstate' = '42501', r::text) FROM (VALUES ('a passenger', 121), ('a driver', 102)) c(who, id), unnest(ARRAY['admin_support_faqs()', 'admin_support_faqs_of(''driver'')']) f(call),
  LATERAL rehearsal.as_app(c.id, format('(SELECT count(*) FROM public.%s)', f.call)) r;
SELECT rehearsal.fail('D9 an app that nobody knows has none', rehearsal.as_app(4, $q$(SELECT count(*) FROM public.admin_support_faqs_of('web'))$q$) = '0');

-- What Help reads: the published ones, in one language and in order; [] when the team withdrew them all, and NULL when there never were.
CREATE TABLE rehearsal.rider_faqs AS SELECT * FROM public.support_faqs WHERE audience = 'rider';
SELECT rehearsal.fail('D10 Help reads the ten, in order, and only what is shown', (SELECT string_agg(f ->> 'topic', ' ' ORDER BY n) FROM jsonb_array_elements(l) WITH ORDINALITY x(f, n))
    = 'request pricing cancel payment late_driver lost_item support safety promo language' AND (l -> 1) - 'topic' - 'question' - 'answer' = '{}', l::text)
  FROM rehearsal.as_app(121, $q$public.get_rider_support_faqs('es')$q$) l;
SELECT rehearsal.fail('D10 in ' || c.locale, l -> 1 ->> 'question' = c.question AND l -> 1 ->> 'answer' <> '', l ->> 1)
  FROM (VALUES ('es', '¿Cómo funciona el precio?'), ('en', 'How does pricing work?'), ('pt', 'Como funciona o preço?'), ('fr', '¿Cómo funciona el precio?')) c(locale, question),
  LATERAL rehearsal.as_app(121, format('public.get_rider_support_faqs(%L)', c.locale)) l;
SELECT rehearsal.fail('D10 not without a session', r ->> 'sqlstate' = '42501', r::text) FROM rehearsal.as_app(NULL, $q$public.get_rider_support_faqs('es')$q$) r;
UPDATE public.support_faqs SET is_active = false WHERE audience = 'rider' AND topic = 'request';
SELECT rehearsal.fail('D11 a withdrawn one is not there', jsonb_array_length(l) = 9 AND l::text !~ 'solicito un viaje', l::text) FROM rehearsal.as_app(121, $q$public.get_rider_support_faqs('es')$q$) l;
UPDATE public.support_faqs SET is_active = false WHERE audience = 'rider';
SELECT rehearsal.fail('D12 withdrawn all of them: an empty list, also for who can see them in the table', l = '[]', l::text)
  FROM (VALUES (121), (1)) c(who), LATERAL rehearsal.as_app(c.who, $q$COALESCE(public.get_rider_support_faqs('es'), '"never"')$q$) l;
SELECT rehearsal.fail('D12 and the drivers read theirs in the table, as before', l::integer = (SELECT count(*) FROM public.support_faqs WHERE audience = 'driver' AND is_active) AND l::integer > 0, l::text)
  FROM rehearsal.as_app(102, $q$(SELECT count(*) FROM public.support_faqs WHERE audience = 'driver' AND is_active)$q$) l;
DELETE FROM public.support_faqs WHERE audience = 'rider';
SELECT rehearsal.fail('D13 they were never there: that is not an empty list', l = '"never"', l::text) FROM rehearsal.as_app(121, $q$COALESCE(public.get_rider_support_faqs('es'), '"never"')$q$) l;
INSERT INTO public.support_faqs SELECT * FROM rehearsal.rider_faqs;

-- 5. The trips of who asks ---------------------------------------------------------------------------
CREATE FUNCTION rehearsal.trip(p_id integer, p_customer integer, p_ago interval, p_changes jsonb DEFAULT '{}') RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.rides SELECT (jsonb_populate_record(NULL::public.rides, jsonb_build_object('id', rehearsal.id(p_id), 'customer_id', rehearsal.id(p_customer), 'service_type', 'triciclo_basico',
    'status', 'completed', 'payment_method', 'cash', 'pickup_address', 'Calle Secreta 5', 'created_at', now() - p_ago, 'ride_mode', 'passenger',
    'tip_amount', 0, 'estimated_fare_cup', 2000, 'discount_amount_cup', 0, 'cancellation_fee_cup', 0, 'is_scheduled', false, 'scheduled_notified', false, 'requester_rides_along', true,
    'passenger_count', 1, 'shared_ride', false) || p_changes)).* $f$;
SELECT rehearsal.trip(801, 121, '10 days', '{"final_fare_cup": 1800, "tip_amount": 200, "discount_amount_cup": 200, "payment_method": "mixed"}');
SELECT rehearsal.trip(802, 121, '9 days', jsonb_build_object('status', 'canceled', 'canceled_by', rehearsal.id(121), 'cancellation_reason_code', 'changed_plans', 'cancellation_reason', 'Cancelado por el pasajero'));
SELECT rehearsal.trip(803, 121, '8 days', jsonb_build_object('status', 'canceled', 'driver_id', rehearsal.id(202), 'canceled_by', rehearsal.id(102), 'cancellation_reason_code', 'breakdown'));
SELECT rehearsal.trip(804, 121, '7 days', jsonb_build_object('status', 'canceled', 'canceled_by', rehearsal.id(5), 'cancellation_reason', 'Cliente conflictivo, vive en Calle 8'));
SELECT rehearsal.trip(805, 121, '6 days', '{"status": "canceled", "cancellation_reason": "searching_abandoned"}');
SELECT rehearsal.trip(806, 121, '5 days', '{"status": "canceled", "cancellation_fee_cup": 150, "cancellation_reason": "duplicado"}');
SELECT rehearsal.trip(807, 121, '1 hour', '{"status": "in_progress", "ride_mode": "cargo", "service_type": "moto_standard", "estimated_fare_cup": 900, "discount_amount_cup": 100, "payment_method": "tricicoin"}');
SELECT rehearsal.trip(808, 121, '30 minutes', '{"status": "searching", "requester_rides_along": false}');
SELECT rehearsal.trip(809, 121, '10 minutes', jsonb_build_object('status', 'searching', 'is_scheduled', true, 'scheduled_at', now() + interval '2 days'));
SELECT rehearsal.trip(810, 121, '3 days', jsonb_build_object('status', 'searching', 'is_scheduled', true, 'scheduled_at', now() + interval '1 day'));
SELECT rehearsal.trip(811, 121, '20 minutes', jsonb_build_object('status', 'searching', 'is_scheduled', true, 'scheduled_at', now() + interval '5 minutes', 'scheduled_notified', true));
SELECT rehearsal.trip(812, 122, '1 minute', '{"final_fare_cup": 7777}');
SELECT rehearsal.trip(813, 121, '20 days', '{"final_fare_cup": 5}');
CREATE TABLE rehearsal.rides AS SELECT rehearsal.as_app(121, 'public.assistant_my_rides()') AS v;
SELECT rehearsal.fail('F1 what is going on now, the newest first', (SELECT jsonb_agg(right(x ->> 'id', 3)) FROM jsonb_array_elements(v -> 'active') x) = '["811", "808", "807"]', v ->> 'active') FROM rehearsal.rides;
SELECT rehearsal.fail('F2 the scheduled ones, the next first', (SELECT jsonb_agg(right(x ->> 'id', 3)) FROM jsonb_array_elements(v -> 'scheduled') x) = '["810", "809"]', v ->> 'scheduled') FROM rehearsal.rides;
SELECT rehearsal.fail('F3 the last five that ended', (SELECT jsonb_agg(right(x ->> 'id', 3)) FROM jsonb_array_elements(v -> 'finished') x) = '["806", "805", "804", "803", "802"]', v ->> 'finished') FROM rehearsal.rides;
SELECT rehearsal.fail('F4 ' || c.what, r @> c.want, r::text) FROM (VALUES
    ('canceled by them', 802, '{"status": "canceled", "charge": "not_charged", "amount": 0, "canceledBy": "you", "reason": "changed_plans"}'::jsonb),
    ('by the driver', 803, '{"canceledBy": "driver", "reason": "breakdown"}'),
    ('by the team: what they typed stays here', 804, '{"canceledBy": "team", "reason": null}'),
    ('by nobody', 805, '{"canceledBy": null, "reason": "searching_abandoned"}'),
    ('with the fee that existed, and a word that somebody typed', 806, '{"charge": "cancellation_fee", "amount": 150, "reason": null}'),
    ('a delivery on its way: what it should cost', 807, '{"delivery": true, "vehicle": "moto_standard", "charge": "estimated", "amount": 800, "payment": "tricicoin", "status": "in_progress"}'),
    ('for somebody else', 808, '{"forOther": true, "delivery": false}'),
    ('a scheduled one, with its hour', 810, '{"scheduled": true, "status": "searching", "charge": "estimated"}')) c(what, id, want),
  rehearsal.rides, LATERAL (SELECT x FROM jsonb_path_query(v, '$.*[*]') x WHERE right(x ->> 'id', 3) = c.id::text) q(r);
SELECT rehearsal.fail('F5 charged is the final price and the tip', public._assistant_ride(r) @> '{"charge": "charged", "amount": 2000, "payment": "mixed"}', public._assistant_ride(r)::text) FROM public.rides r WHERE id = rehearsal.id(801);
SELECT rehearsal.fail('F5 split between several: the app says it in CUP', public._assistant_ride(jsonb_populate_record(r, '{"is_split": true}')) ->> 'split' = 'true' AND public._assistant_ride(jsonb_populate_record(r, '{"is_split": null}')) ->> 'split' = 'false') FROM public.rides r WHERE id = rehearsal.id(801);
SELECT rehearsal.fail('F5 completed and without a price is not zero: it is what it should cost', public._assistant_ride(jsonb_populate_record(r, '{"final_fare_cup": null}')) @> '{"charge": "estimated", "amount": 1800}') FROM public.rides r WHERE id = rehearsal.id(801);
SELECT rehearsal.fail('F6 no address, place or person leaves', v::text !~* 'secreta|conflictivo|duplicado|POINT|address|"amount": 7777' AND NOT v::text LIKE '%' || rehearsal.id(102) || '%' AND NOT v::text LIKE '%' || rehearsal.id(202) || '%', v::text) FROM rehearsal.rides;
SELECT rehearsal.fail('F7 who never traveled', rehearsal.as_app(126, 'public.assistant_my_rides()') = '{"active": [], "finished": [], "scheduled": []}');
SELECT rehearsal.fail('F8 without a session', rehearsal.as_app(NULL, 'public.assistant_my_rides()') ->> 'sqlstate' = '42501' AND public.assistant_my_rides() IS NULL AND public.assistant_my_wallet() IS NULL);

SELECT rehearsal.trip(814, 126, '1 hour', '{"final_fare_cup": 900}'), rehearsal.trip(815, 126, '2 hours', '{"final_fare_cup": 800}');
INSERT INTO public.business_holds (ride_id) VALUES (rehearsal.id(814));
SELECT rehearsal.fail('F9 a shipment of a business that they left is not theirs', (SELECT jsonb_agg(right(x ->> 'id', 3)) FROM jsonb_array_elements(p -> 'finished') x) = '["815"]', p::text) FROM rehearsal.as_app(126, 'public.assistant_my_rides()') p;
-- Somebody else of the business canceled it: it was not the team of TriciGo. 122 does not work there any more.
SELECT rehearsal.trip(t.id, 126, '3 hours', jsonb_build_object('status', 'canceled', 'canceled_by', rehearsal.id(t.who), 'cancellation_reason_code', 'changed_plans'))
  FROM (VALUES (816, 122), (817, 5), (818, 122), (819, 122), (820, 126)) t(id, who);
INSERT INTO public.corporate_employees (corporate_account_id, user_id, is_active) VALUES (rehearsal.id(951), rehearsal.id(122), false), (rehearsal.id(951), rehearsal.id(126), true);
INSERT INTO public.business_holds (ride_id, corporate_account_id) VALUES (rehearsal.id(816), rehearsal.id(951)), (rehearsal.id(817), rehearsal.id(951)), (rehearsal.id(818), rehearsal.id(952)), (rehearsal.id(820), rehearsal.id(951));
SELECT rehearsal.fail('F10 ' || c.what, public._assistant_ride(r) ->> 'canceledBy' = c.want, public._assistant_ride(r)::text) FROM (VALUES ('by the business that sent it', 816, 'business'), ('by the team', 817, 'team'),
  ('by somebody of another business', 818, 'team'), ('the same person, and a trip that no business sent', 819, 'team'), ('by them', 820, 'you')) c(what, id, want) JOIN public.rides r ON r.id = rehearsal.id(c.id);

-- 6. The balance of the passenger app ----------------------------------------------------------------
INSERT INTO public.wallet_accounts (id, user_id, account_type, balance, is_frozen) VALUES (rehearsal.id(901), rehearsal.id(125), 'customer_cash', 1500, true), (rehearsal.id(902), rehearsal.id(125), 'tricicoin', 99999, false);
INSERT INTO public.ledger_transactions (id, type, reference_type, created_at) VALUES (rehearsal.id(911), 'recharge', NULL, now() - interval '2 days'), (rehearsal.id(912), 'ride_payment', NULL, now() - interval '1 day'), (rehearsal.id(913), 'commission', NULL, now());
INSERT INTO public.ledger_entries (transaction_id, account_id, amount) VALUES (rehearsal.id(911), rehearsal.id(901), 2500), (rehearsal.id(912), rehearsal.id(901), -1000), (rehearsal.id(913), rehearsal.id(902), -300);
SELECT rehearsal.fail('G1 its own balance, and not the one of the driver', p @> '{"balanceTriciCoin": 1500, "frozen": true}' AND jsonb_array_length(p -> 'movements') = 2
  AND p #> '{movements,0}' @> '{"kind": "ride", "amountTriciCoin": -1000}' AND p #> '{movements,1}' @> '{"kind": "recharge", "amountTriciCoin": 2500}', p::text) FROM rehearsal.as_app(125, 'public.assistant_my_wallet()') p;
SELECT rehearsal.fail('G2 without a wallet it is zero, not a mistake', rehearsal.as_app(126, 'public.assistant_my_wallet()') = '{"balanceTriciCoin": 0, "frozen": false, "movements": []}');

-- 7. The ticket, with its trip ---------------------------------------------------------------------------
CREATE FUNCTION rehearsal.rider_ticket(p_user integer, p_card text, p_text text, p_ride integer DEFAULT NULL, p_category text DEFAULT 'ride_issue') RETURNS jsonb LANGUAGE sql AS $f$
  SELECT rehearsal.as_app(p_user, format('public.send_rider_assistant_ticket(%L, %L, %L, %L, %L)', md5(p_card)::uuid, p_category, 'Asunto', p_text, CASE WHEN p_ride IS NOT NULL THEN rehearsal.id(p_ride) END)) $f$;
SELECT rehearsal.fail('T1 with a trip of theirs', rehearsal.rider_ticket(121, 't1', 'me cobraron de más', 806) = to_jsonb(md5('t1')::uuid));
SELECT rehearsal.fail('T1 it is there', count(*) = 1 AND bool_and(ride_id = rehearsal.id(806) AND status = 'open' AND category = 'ride_issue' AND user_id = rehearsal.id(121))) FROM public.support_tickets WHERE id = md5('t1')::uuid;
SELECT rehearsal.fail('T2 the same words again are the same one', rehearsal.rider_ticket(121, 't2', ' me cobraron de más ', 806) = to_jsonb(md5('t1')::uuid) AND rehearsal.rider_ticket(121, 't2', 'otra cosa', 806) = to_jsonb(md5('t1')::uuid));
SELECT rehearsal.fail('T3 about another trip they are another', rehearsal.rider_ticket(121, 't3', 'me cobraron de más', 805) = to_jsonb(md5('t3')::uuid));
SELECT rehearsal.fail('T4 not with the trip of somebody else', r ->> 'message' = 'Ese viaje no es tuyo.', r::text) FROM rehearsal.rider_ticket(121, 't4', 'x', 812) r;
SELECT rehearsal.fail('T5 without a trip', rehearsal.rider_ticket(121, 't5', 'una duda', NULL, 'other') = to_jsonb(md5('t5')::uuid));
SELECT rehearsal.fail('T6 ' || c.what, r ->> 'sqlstate' = c.code, r::text) FROM (VALUES ('nobody', NULL, 'x', 'other', '42501'), ('without words', 121, '  ', 'other', '22023'), ('about something that does not exist', 121, 'x', 'sos', '22023')) c(what, who, words, category, code),
  LATERAL rehearsal.rider_ticket(c.who, 't6', c.words, NULL, c.category) r;

-- 8. The panel, by app -------------------------------------------------------------------------------------
SELECT rehearsal.clean();
DELETE FROM rehearsal.r;
INSERT INTO rehearsal.r SELECT 'p1', rehearsal.ask(125, 'p1');
SELECT rehearsal.done(v, 'como pasajera') FROM rehearsal.r WHERE name = 'p1';
INSERT INTO rehearsal.r SELECT 'p2', rehearsal.start(125, 'p2');
SELECT rehearsal.done(v, 'como chofera') FROM rehearsal.r WHERE name = 'p2';
SELECT rehearsal.fail('X1 ' || c.app, p = jsonb_build_array(c.character, rehearsal.id(125), 1), p::text) FROM (VALUES ('rider', 'tricigo'), ('driver', 'pancho')) c(app, character),
  LATERAL rehearsal.as_app(5, format($q$(SELECT jsonb_build_array(o."character", o.user_id, o.total_count) FROM public.admin_assistant_conversations_of(%L) o)$q$, c.app)) p;
SELECT rehearsal.fail('X2 and what was there is about the drivers', rehearsal.as_app(4, $q$(SELECT jsonb_agg(o."character") FROM public.admin_assistant_conversations() o)$q$) = '["pancho"]');
SELECT rehearsal.fail('X3 the figures', rehearsal.as_app(1, $q$public.admin_assistant_stats('rider', 30)$q$) @> '{"questions": 1, "drivers": 1, "mode": "on", "dailyLimit": 20, "spentMicroUsd": 200}'
  AND rehearsal.as_app(1, 'public.admin_assistant_stats(30)') @> '{"questions": 1, "spentMicroUsd": 200}');
SELECT rehearsal.fail('X4 not for a passenger', rehearsal.as_app(121, $q$public.admin_assistant_stats('rider', 30)$q$) ->> 'sqlstate' = '42501'
  AND rehearsal.as_app(121, $q$(SELECT count(*) FROM public.admin_assistant_conversations_of('rider'))$q$) ->> 'sqlstate' = '42501');
SELECT rehearsal.fail('X5 what a passenger said, the passenger rates', rehearsal.as_app(125, format('public.rate_assistant_turn(%L, true)', v ->> 'turnId')) = 'true' AND rehearsal.as_app(121, format('public.rate_assistant_turn(%L, true)', v ->> 'turnId')) = 'false') FROM rehearsal.r WHERE name = 'p1';

-- 9. The check of the provider ----------------------------------------------------------------------------
DELETE FROM net.sent;
SELECT rehearsal.mode('"off"');
SELECT public.check_assistant_provider();
SELECT rehearsal.fail('P1 with only the passengers on, it is checked', count(*) = 1 AND bool_and(url LIKE '%/functions/v1/driver-assistant')) FROM net.sent;
SELECT rehearsal.rider_mode('"off"');
DELETE FROM net.sent;
SELECT public.check_assistant_provider();
SELECT rehearsal.fail('P2 with none, it is not', count(*) = 0) FROM net.sent;
SELECT rehearsal.rider_mode('"on"');

-- 10. Who can call what: only what the app and the panel need -----------------------------------------------
SELECT rehearsal.fail('S1 ' || p.oid::regprocedure, false) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  AND (p.proname LIKE '\_assistant\_%' OR p.proname IN ('assistant_begin_turn', 'assistant_finish_turn', 'assistant_reserve', 'check_assistant_provider'))
  AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
SELECT rehearsal.fail('S2 ' || t.name, rehearsal.as_app(121, format('(SELECT count(*) FROM public.%I)', t.name)) ->> 'sqlstate' = '42501') FROM unnest(ARRAY['assistant_conversations', 'assistant_turns', 'assistant_spend']) t(name);
\endif
