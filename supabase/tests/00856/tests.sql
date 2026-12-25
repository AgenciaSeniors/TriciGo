-- Checks of 00856. A check that does not hold is a row of rehearsal._t_fail. Clients act as PostgREST
-- does: the authenticated role and a JWT subject.
SET client_min_messages = error;

CREATE FUNCTION rehearsal.expect(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail (name, detail) SELECT p_name, p_detail WHERE p_ok IS NOT TRUE;
$$;
-- People: 1 and 2 passengers, 3 and 4 drivers, 5 a test passenger, 6 a test driver, 7 operator, 8 admin,
-- 9 super admin, a marketing, b a blocked operator, c a passenger without a name.
CREATE FUNCTION rehearsal.u(n text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('a8560000-0000-4000-8000-00000000000' || n)::uuid $$;
INSERT INTO public.users (id, role, is_active, is_test, full_name) VALUES
  (rehearsal.u('1'), 'customer', true, false, 'María Pérez <a href=x>'), (rehearsal.u('2'), 'customer', true, false, 'Juan Gómez'),
  (rehearsal.u('3'), 'driver', true, false, 'Carlos Hernández Ruiz'), (rehearsal.u('4'), 'driver', true, false, 'Yoel Vega'),
  (rehearsal.u('5'), 'customer', true, true, 'QA Pasajero'), (rehearsal.u('6'), 'driver', true, true, 'QA Moto'),
  (rehearsal.u('7'), 'operator', true, false, 'Ana Operadora'), (rehearsal.u('8'), 'admin', true, false, 'Admin Uno'),
  (rehearsal.u('9'), 'super_admin', true, false, 'Super Admin'), (rehearsal.u('a'), 'marketing', true, false, 'Mar Keting'),
  (rehearsal.u('b'), 'operator', false, false, 'Operador Bloqueado'), (rehearsal.u('c'), 'customer', true, false, NULL);
INSERT INTO public.driver_profiles (id, user_id) SELECT ('d856000' || n || '-0000-4000-8000-000000000001')::uuid, rehearsal.u(n) FROM unnest(ARRAY['3', '4', '6', '8']) n;

-- Open a dispute as somebody, over a new ride of p_rider with p_driver; what happened, and the pushes it queued.
CREATE TABLE rehearsal.got (what text, dispute uuid, label text, body jsonb);
CREATE FUNCTION rehearsal.open(p_what text, p_opener text, p_rider text, p_driver text, p_reason text DEFAULT 'wrong_fare') RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_ride uuid := gen_random_uuid();
  v_id uuid := gen_random_uuid();
  v_from bigint := (SELECT coalesce(max(id), 0) FROM public.rehearsal_http);
BEGIN
  INSERT INTO public.rides (id, customer_id, driver_id) VALUES (v_ride, rehearsal.u(p_rider), ('d856000' || p_driver || '-0000-4000-8000-000000000001')::uuid);
  PERFORM set_config('request.jwt.claim.sub', rehearsal.u(p_opener)::text, true);
  SET LOCAL ROLE authenticated;
  -- The client also says somebody else is the respondent: the guard of 00607 ignores it.
  INSERT INTO public.ride_disputes (id, ride_id, opened_by, reason, description, respondent_id)
  VALUES (v_id, v_ride, rehearsal.u(p_opener), p_reason, 'TEXTO DEL RECLAMO', rehearsal.u('2'));
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO rehearsal.got SELECT p_what, v_id, h.label, h.body FROM public.rehearsal_http h WHERE h.id > v_from;
  INSERT INTO rehearsal.got SELECT p_what, v_id, 'created', NULL FROM public.ride_disputes WHERE id = v_id;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  INSERT INTO rehearsal.got VALUES (p_what, v_id, 'error ' || SQLSTATE || ' ' || SQLERRM, NULL);
END
$$;
CREATE FUNCTION rehearsal.push(p_what text, p_label text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(body))[1] END FROM rehearsal.got WHERE what = p_what AND label = p_label $$;
CREATE FUNCTION rehearsal.all_labels(p_what text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(label, ', ' ORDER BY label COLLATE "C") FROM rehearsal.got WHERE what = p_what $$;
CREATE FUNCTION rehearsal.to_whom(p_body jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(right(x, 1), '' ORDER BY x COLLATE "C") FROM jsonb_array_elements_text(p_body -> 'user_ids') x $$;

-- 1. A passenger opens one: the driver and the team.
SELECT rehearsal.open('rider', '1', '1', '3');
SELECT rehearsal.expect('1a one push to the driver and one to the team',
  rehearsal.all_labels('rider') = 'created, ride-dispute-respondent-notice, ride-dispute-staff-alert', rehearsal.all_labels('rider'));
SELECT rehearsal.expect('1b the driver, with the reason and what to do',
  rehearsal.to_whom(b) = '3' AND b ->> 'category' = 'dispute_update' AND b ->> 'title' = 'Abrieron una disputa por tu viaje'
  AND b ->> 'body' = 'Motivo: Tarifa incorrecta. Da tu versión en la app del conductor.', b::text)
FROM rehearsal.push('rider', 'ride-dispute-respondent-notice') b;
SELECT rehearsal.expect('1c the data that opens the screen to answer',
  b -> 'data' = jsonb_build_object('event', 'dispute_opened', 'dispute_id', d.id, 'ride_id', d.ride_id, 'respondent', 'driver'), b::text)
FROM rehearsal.push('rider', 'ride-dispute-respondent-notice') b, public.ride_disputes d WHERE d.id = (SELECT dispute FROM rehearsal.got WHERE what = 'rider' LIMIT 1);
SELECT rehearsal.expect('1d the active operators, admins and super admins',
  rehearsal.to_whom(b) = '789' AND b ->> 'category' = 'system' AND b ->> 'title' = 'Disputa nueva · Tarifa incorrecta'
  AND b ->> 'body' = 'La abrió el pasajero María P. · contra Carlos H.', b::text)
FROM rehearsal.push('rider', 'ride-dispute-staff-alert') b;
SELECT rehearsal.expect('1e the link opens this dispute in the panel',
  b -> 'data' = jsonb_build_object('event', 'support_dispute_staff', 'dispute_id', g.dispute, 'url', 'https://admin.tricigo.com/disputes?dispute=' || g.dispute), b::text)
FROM rehearsal.push('rider', 'ride-dispute-staff-alert') b, (SELECT DISTINCT dispute FROM rehearsal.got WHERE what = 'rider') g;

-- 2. A driver opens one: the passenger, as a passenger.
SELECT rehearsal.open('driver', '4', '2', '4', 'safety_issue');
SELECT rehearsal.expect('2a the passenger hears it and is not told to answer in the driver app',
  rehearsal.to_whom(b) = '2' AND b -> 'data' ->> 'respondent' = 'rider' AND b ->> 'body' = 'Motivo: Problema de seguridad. Nuestro equipo la va a revisar.', b::text)
FROM rehearsal.push('driver', 'ride-dispute-respondent-notice') b;
SELECT rehearsal.expect('2b the team reads who opened it', b ->> 'body' = 'La abrió el conductor Yoel V. · contra Juan G.', b::text)
FROM rehearsal.push('driver', 'ride-dispute-staff-alert') b;

-- 3. Nothing the opener wrote goes out: not the description, nor a reason that is not of the list.
SELECT rehearsal.open('typed', 'c', 'c', '3', 'Llama al 5555 https://evil.example');
SELECT rehearsal.expect('3a the reason typed by hand is Otro',
  rehearsal.push('typed', 'ride-dispute-respondent-notice') ->> 'body' = 'Motivo: Otro. Da tu versión en la app del conductor.', rehearsal.all_labels('typed'));
SELECT rehearsal.expect('3b no push carries what was typed', count(*) = 0, count(*)::text) FROM public.rehearsal_http
 WHERE body::text ~* 'TEXTO DEL RECLAMO|evil|5555|href';
SELECT rehearsal.expect('3c somebody without a name', rehearsal.push('typed', 'ride-dispute-staff-alert') ->> 'body' = 'La abrió el pasajero (sin nombre) · contra Carlos H.',
  rehearsal.push('typed', 'ride-dispute-staff-alert')::text);

-- Every reason of the app (DisputeReason in @tricigo/types) has its words.
DO $t$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('wrong_fare', 'Tarifa incorrecta'), ('wrong_route', 'Ruta incorrecta'), ('driver_behavior', 'Comportamiento del conductor'),
    ('vehicle_condition', 'Condición del vehículo'), ('safety_issue', 'Problema de seguridad'), ('unauthorized_charge', 'Cobro no autorizado'),
    ('service_not_rendered', 'Servicio no prestado'), ('excessive_wait', 'Espera excesiva'), ('lost_item', 'Objeto perdido'), ('other', 'Otro')) v(code, words)
  LOOP
    DELETE FROM public.rate_limits;
    PERFORM rehearsal.open('reason ' || r.code, '1', '1', '3', r.code);
    PERFORM rehearsal.expect('3d the words of ' || r.code, rehearsal.push('reason ' || r.code, 'ride-dispute-staff-alert') ->> 'title' = 'Disputa nueva · ' || r.words
      AND rehearsal.push('reason ' || r.code, 'ride-dispute-respondent-notice') ->> 'body' LIKE 'Motivo: ' || r.words || '. %', rehearsal.push('reason ' || r.code, 'ride-dispute-staff-alert')::text);
  END LOOP;
  DELETE FROM public.rate_limits;
END
$t$;

-- 4. Test accounts.
SELECT rehearsal.open('test', '5', '5', '6');
SELECT rehearsal.expect('4a between two test accounts the other party hears it, and the team sees [Prueba]',
  rehearsal.to_whom(rehearsal.push('test', 'ride-dispute-respondent-notice')) = '6' AND rehearsal.push('test', 'ride-dispute-staff-alert') ->> 'title' = '[Prueba] Disputa nueva · Tarifa incorrecta',
  rehearsal.push('test', 'ride-dispute-staff-alert')::text);
DELETE FROM public.rate_limits;
SELECT rehearsal.open('test to real', '5', '5', '3');
SELECT rehearsal.expect('4b a test account does not reach a real one; the team does hear it, marked',
  rehearsal.all_labels('test to real') = 'created, ride-dispute-staff-alert' AND rehearsal.push('test to real', 'ride-dispute-staff-alert') ->> 'title' LIKE '[Prueba] %', rehearsal.all_labels('test to real'));
DELETE FROM public.rate_limits;
SELECT rehearsal.open('real to test', '1', '1', '6');
SELECT rehearsal.expect('4c nor a real one a test one', rehearsal.all_labels('real to test') = 'created, ride-dispute-staff-alert', rehearsal.all_labels('real to test'));

-- 5. Staff who is a party of the ride is not told as staff.
DELETE FROM public.rate_limits;
SELECT rehearsal.open('admin drives', '2', '2', '8');
SELECT rehearsal.expect('5a the admin who drove hears it as the driver only',
  rehearsal.to_whom(rehearsal.push('admin drives', 'ride-dispute-respondent-notice')) = '8' AND rehearsal.to_whom(rehearsal.push('admin drives', 'ride-dispute-staff-alert')) = '79',
  rehearsal.push('admin drives', 'ride-dispute-staff-alert')::text);

DELETE FROM public.rate_limits;
SELECT rehearsal.open('admin rides', '8', '8', '3');
-- The guard of 00607 skips an admin: the other party is the one he named.
SELECT rehearsal.expect('5b nor the admin who opened it',
  rehearsal.to_whom(rehearsal.push('admin rides', 'ride-dispute-respondent-notice')) = '2' AND rehearsal.to_whom(rehearsal.push('admin rides', 'ride-dispute-staff-alert')) = '79',
  rehearsal.push('admin rides', 'ride-dispute-staff-alert')::text);
DELETE FROM public.rate_limits;
SELECT rehearsal.open('own ride', '3', '3', '3');
SELECT rehearsal.expect('5c nobody hears about his own dispute', rehearsal.all_labels('own ride') = 'created, ride-dispute-staff-alert', rehearsal.all_labels('own ride'));

-- 6. Limits: one a minute to the team and ten an hour to the other parties, per opener.
DELETE FROM public.rate_limits;
SELECT rehearsal.open('many ' || n, '1', '1', '4') FROM generate_series(1, 11) n;
SELECT rehearsal.expect('6a every dispute is created', count(*) = 11, count(*)::text) FROM rehearsal.got WHERE what LIKE 'many %' AND label = 'created';
-- The minute or the hour can turn while this runs: one push more, at most.
SELECT rehearsal.expect('6b the team hears one a minute',
  count(*) = (SELECT count(DISTINCT window_start) FROM public.rate_limits WHERE key LIKE 'ride-dispute-staff:%'), count(*)::text) FROM rehearsal.got WHERE what LIKE 'many %' AND label = 'ride-dispute-staff-alert';
SELECT rehearsal.expect('6b2 and each one held back is in the log', count(*) + (SELECT count(*) FROM rehearsal.got WHERE what LIKE 'many %' AND label = 'ride-dispute-staff-alert') = 11, count(*)::text)
FROM public.rpc_attempt_log WHERE rpc_name = '_ride_dispute_opened' AND outcome = 'rate_limited' AND metadata ->> 'notice' = 'staff';
SELECT rehearsal.expect('6c the driver, ten an hour, and the eleventh is in the log',
  count(*) = 10 AND (SELECT count(*) FROM public.rpc_attempt_log WHERE rpc_name = '_ride_dispute_opened' AND outcome = 'rate_limited' AND metadata ->> 'notice' = 'respondent') = 1
  OR (count(*) = 11 AND (SELECT count(DISTINCT window_start) FROM public.rate_limits WHERE key LIKE 'ride-dispute-respondent:%') = 2), count(*)::text)
FROM rehearsal.got WHERE what LIKE 'many %' AND label = 'ride-dispute-respondent-notice';

SELECT rehearsal.expect('6d the limit of the other party is by the hour', bool_and(window_start = date_trunc('hour', window_start)), string_agg(window_start::text, ','))
FROM public.rate_limits WHERE key LIKE 'ride-dispute-respondent:%';

-- 7. A failure never stops the dispute, and it is in the log.
DELETE FROM public.rate_limits;
SELECT set_config('rehearsal.http_fail', '1', false);
SELECT rehearsal.open('http down', '2', '2', '3');
SELECT set_config('rehearsal.http_fail', '', false);
SELECT rehearsal.expect('7a with send-push unreachable the dispute exists', rehearsal.all_labels('http down') = 'created', rehearsal.all_labels('http down'));
SELECT rehearsal.expect('7b both failures are in the log', count(*) = 2, count(*)::text) FROM public.rpc_attempt_log
 WHERE outcome = 'push_failed' AND target_id = (SELECT DISTINCT dispute FROM rehearsal.got WHERE what = 'http down');
SELECT set_config('rehearsal.service_key', '', false);
DELETE FROM public.rate_limits;
SELECT rehearsal.open('no key', '2', '2', '3');
SELECT set_config('rehearsal.service_key', 'svc-key', false);
SELECT rehearsal.expect('7c without a service key too', rehearsal.all_labels('no key') = 'created', rehearsal.all_labels('no key'));
ALTER TABLE public.rate_limits RENAME TO rate_limits_gone;
SELECT rehearsal.open('no limiter', '2', '2', '3');
ALTER TABLE public.rate_limits_gone RENAME TO rate_limits;
SELECT rehearsal.expect('7d with the limiter broken the dispute exists, and both notices are in the log',
  rehearsal.all_labels('no limiter') = 'created' AND (SELECT string_agg(metadata ->> 'notice', ',' ORDER BY id) FROM public.rpc_attempt_log
    WHERE outcome = 'alert_failed' AND target_id = (SELECT DISTINCT dispute FROM rehearsal.got WHERE what = 'no limiter')) = 'respondent,staff', rehearsal.all_labels('no limiter'));

ALTER FUNCTION public._third_party_person_name(text) RENAME TO _third_party_person_name_gone;
SELECT rehearsal.open('no names', '2', '2', '3');
ALTER FUNCTION public._third_party_person_name_gone(text) RENAME TO _third_party_person_name;
SELECT rehearsal.expect('7e when the parties cannot be read the dispute exists, and the log says so',
  rehearsal.all_labels('no names') = 'created' AND (SELECT string_agg(metadata ->> 'notice', ',') FROM public.rpc_attempt_log
    WHERE outcome = 'alert_failed' AND target_id = (SELECT DISTINCT dispute FROM rehearsal.got WHERE what = 'no names')) = 'parties', rehearsal.all_labels('no names'));

-- 8. Only a new open dispute tells anybody: not an answer, nor one that starts closed.
DELETE FROM public.rate_limits;
DO $t$
DECLARE
  v_from bigint := (SELECT max(id) FROM public.rehearsal_http);
  v_ride uuid := gen_random_uuid();
BEGIN
  UPDATE public.ride_disputes SET status = 'under_review', respondent_message = 'x';
  UPDATE public.ride_disputes SET status = 'open';
  INSERT INTO public.rides (id, customer_id) VALUES (v_ride, rehearsal.u('1'));
  INSERT INTO public.ride_disputes (ride_id, opened_by, reason, description, status) VALUES (v_ride, rehearsal.u('1'), 'other', 'x', 'closed');
  PERFORM rehearsal.expect('8a an update or a dispute that starts closed is silent', (SELECT max(id) FROM public.rehearsal_http) IS NOT DISTINCT FROM v_from);
  -- Without another party, only the team.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id) VALUES (v_ride, rehearsal.u('1'));
  INSERT INTO public.ride_disputes (ride_id, opened_by, reason, description) VALUES (v_ride, rehearsal.u('1'), 'other', 'x');
  PERFORM rehearsal.expect('8b without another party only the team hears it',
    (SELECT string_agg(label || ' ' || (body ->> 'body'), ';') FROM public.rehearsal_http WHERE id > v_from) = 'ride-dispute-staff-alert La abrió el pasajero María P.',
    (SELECT string_agg(label || ' ' || (body ->> 'body'), ';') FROM public.rehearsal_http WHERE id > v_from));
END
$t$;
