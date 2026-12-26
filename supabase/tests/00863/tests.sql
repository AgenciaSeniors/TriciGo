-- Checks of the rehearsal of 00863 (TG-499). Each check that does not hold inserts a row into
-- rehearsal._t_fail. Every request is its own transaction, as it is in production. Without the
-- migration the repeats fail (T1, T3, T4, S1 to S3, D1, D4, D5, W1 to W4, W10, C1, O2); the rest is what
-- must not change, and holds with and without it.
SET client_min_messages = warning;

CREATE TABLE rehearsal.answers (label text PRIMARY KEY, a jsonb NOT NULL);
CREATE FUNCTION rehearsal.person(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p WHEN 'ana' THEN 'a0000000-0000-4000-8000-0000000000a1' WHEN 'beto' THEN 'b0000000-0000-4000-8000-0000000000b2'
                WHEN 'driver' THEN 'd0000000-0000-4000-8000-0000000000d4' WHEN 'admin' THEN 'a0000000-0000-4000-8000-0000000000ad' END::uuid $$;
CREATE FUNCTION rehearsal.ride(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('e0000000-0000-4000-8000-00000000000' || n)::uuid $$;
-- What an app gets: the rows it wrote, or the error as PostgREST gives it.
CREATE FUNCTION rehearsal.ask(p_who text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb; m text; d text; h text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', rehearsal.person(p_who)::text, true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    EXECUTE 'WITH x AS (' || p_sql || ' RETURNING *) SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]'') FROM x' INTO v;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT, d = PG_EXCEPTION_DETAIL, h = PG_EXCEPTION_HINT;
    v := jsonb_build_object('code', SQLSTATE, 'message', m, 'details', d, 'hint', h);
  END;
  PERFORM set_config('role', 'none', true);
  RETURN v;
END $$;
CREATE FUNCTION rehearsal.sent(p_label text, p_who text, p_sql text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal.answers VALUES (p_label, rehearsal.ask(p_who, p_sql)) $$;
CREATE FUNCTION rehearsal.a(p text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT a FROM rehearsal.answers WHERE label = p $$;
CREATE FUNCTION rehearsal.id(p text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (rehearsal.a(p) -> 0 ->> 'id')::uuid $$;
CREATE FUNCTION rehearsal.rows(p text) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN jsonb_typeof(rehearsal.a(p)) = 'array' THEN jsonb_array_length(rehearsal.a(p)) END $$;
CREATE FUNCTION rehearsal.is_so(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
CREATE FUNCTION rehearsal.age(p_table text, p_id uuid, p_by interval) RETURNS void LANGUAGE plpgsql AS $$
BEGIN EXECUTE format('UPDATE public.%I SET created_at = created_at - $1 WHERE id = $2', p_table) USING p_by, p_id; END $$;

-- The answer to the repeat is the answer to the first one, column by column. A stop's own guard dates it.
CREATE FUNCTION rehearsal.same(p text, q text, p_but text DEFAULT '') RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT rehearsal.rows(p) = 1 AND rehearsal.rows(q) = 1 AND (rehearsal.a(p) -> 0) - p_but = (rehearsal.a(q) -> 0) - p_but $$;

-- ── T: a support ticket and its messages ──
\set ticket 'INSERT INTO public.support_tickets (user_id, category, subject, description, ride_id) VALUES (rehearsal.person(\'ana\'), \'payment\', \'Cobro\', \'Me cobraron de más\', rehearsal.ride(1))'
SELECT rehearsal.sent('t1', 'ana', :'ticket');
SELECT rehearsal.sent('t2', 'ana', :'ticket');
SELECT rehearsal.is_so('T1 one ticket, and the same answer', rehearsal.same('t1', 't2') AND (SELECT count(*) = 1 FROM public.support_tickets), rehearsal.a('t2')::text);
SELECT rehearsal.sent('t3', 'beto', replace(replace(:'ticket', '''ana''', '''beto'''), 'rehearsal.ride(1)', 'NULL'));
SELECT rehearsal.is_so('T2 the same words from another person are another ticket', rehearsal.id('t3') <> rehearsal.id('t1'), rehearsal.a('t3')::text);
SELECT format('INSERT INTO public.ticket_messages (ticket_id, sender_id, message) VALUES (%L, rehearsal.person(''ana''), ''¿Hay novedades?'')', rehearsal.id('t1')) AS message \gset
SELECT rehearsal.sent('m1', 'ana', :'message');
SELECT rehearsal.sent('m2', 'ana', :'message');
SELECT rehearsal.is_so('T3 one message', rehearsal.same('m1', 'm2') AND (SELECT count(*) = 1 FROM public.ticket_messages), rehearsal.a('m2')::text);
SELECT rehearsal.sent('t4', 'ana', :'ticket');
SELECT rehearsal.is_so('T4 a ticket that already has a message is never taken out', count(*) = 1, rehearsal.a('t4')::text) FROM public.ticket_messages m JOIN public.support_tickets t ON t.id = m.ticket_id WHERE t.id = rehearsal.id('t1');
SELECT rehearsal.age('ticket_messages', rehearsal.id('m1'), '2 minutes');
SELECT rehearsal.sent('m3', 'ana', :'message');
SELECT rehearsal.is_so('T5 the same question two minutes later is another message', rehearsal.id('m3') <> rehearsal.id('m1'), rehearsal.a('m3')::text);
-- "Sí", the question of support, and "Sí" again: the second one is an answer.
SELECT rehearsal.sent('m4', 'ana', replace(:'message', '¿Hay novedades?', 'Sí'));
INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin) VALUES (rehearsal.id('t1'), rehearsal.person('admin'), '¿Lo cancelamos?', true);
SELECT rehearsal.sent('m5', 'ana', replace(:'message', '¿Hay novedades?', 'Sí'));
SELECT rehearsal.is_so('T6 the same word after somebody else wrote is another message', rehearsal.id('m5') <> rehearsal.id('m4'), rehearsal.a('m5')::text);
SELECT rehearsal.sent('t5', 'ana', replace(:'ticket', 'Cobro', 'Mochila'));
UPDATE public.support_tickets SET status = 'in_progress' WHERE id = rehearsal.id('t5');
SELECT rehearsal.sent('t6', 'ana', replace(:'ticket', 'Cobro', 'Mochila'));
SELECT rehearsal.is_so('T7 a ticket that somebody is working on stays as it is', count(*) = 2 AND bool_or(status = 'in_progress'), count(*)::text) FROM public.support_tickets WHERE subject = 'Mochila';
SELECT rehearsal.age('support_tickets', rehearsal.id('t6'), '11 minutes');
SELECT rehearsal.sent('t7', 'ana', replace(:'ticket', 'Cobro', 'Mochila'));
SELECT rehearsal.is_so('T8 the same ticket much later is a new one', rehearsal.id('t7') <> rehearsal.id('t6'), rehearsal.a('t7')::text);

-- ── S: an SOS and a safety report ──
\set sos 'INSERT INTO public.incident_reports (ride_id, reported_by, type, severity, description) VALUES (rehearsal.ride(2), rehearsal.person(\'ana\'), \'sos\', \'critical\', \'SOS\')'
SELECT rehearsal.sent('s1', 'ana', :'sos');
SELECT rehearsal.sent('s2', 'ana', :'sos');
SELECT rehearsal.is_so('S1 one SOS, never refused', rehearsal.same('s1', 's2') AND (SELECT count(*) = 1 FROM public.incident_reports WHERE type = 'sos'), rehearsal.a('s2')::text);
SELECT rehearsal.is_so('S2 every time it arrives, its alerts are asked for (they have their own limit)', count(*) = 2 AND count(DISTINCT detail) = 1, count(*)::text) FROM public.outbox WHERE kind = 'sos';
UPDATE public.incident_reports SET status = 'investigating' WHERE id = rehearsal.id('s1');
SELECT rehearsal.sent('s3', 'ana', :'sos');
SELECT rehearsal.is_so('S3 an SOS that somebody is looking at stays, and the new one is written', count(*) = 2 AND bool_or(status = 'investigating'), count(*)::text) FROM public.incident_reports WHERE type = 'sos';

-- ── D: a dispute ──
\set dispute 'INSERT INTO public.ride_disputes (ride_id, opened_by, reason, description, evidence_urls) VALUES (rehearsal.ride(3), rehearsal.person(\'ana\'), \'wrong_fare\', \'Me cobraron otra cosa\', \'{a.jpg}\')'
SELECT rehearsal.sent('d1', 'ana', :'dispute');
SELECT rehearsal.sent('d2', 'ana', :'dispute');
SELECT rehearsal.is_so('D1 the dispute that arrives again answers with the first one', rehearsal.same('d1', 'd2') AND (SELECT count(*) = 1 FROM public.ride_disputes), rehearsal.a('d2')::text);
SELECT rehearsal.sent('d3', 'ana', replace(:'dispute', 'Me cobraron otra cosa', 'Otra queja'));
SELECT rehearsal.is_so('D2 another dispute of the same ride is refused, as before', rehearsal.a('d3') ->> 'code' = '23505' AND (SELECT description = 'Me cobraron otra cosa' FROM public.ride_disputes), rehearsal.a('d3')::text);
UPDATE public.ride_disputes SET assigned_to = rehearsal.person('admin'), status = 'under_review' WHERE id = rehearsal.id('d1');
SELECT rehearsal.sent('d4', 'ana', :'dispute');
SELECT rehearsal.is_so('D3 a dispute that the team already took is not touched', (SELECT status = 'under_review' FROM public.ride_disputes WHERE id = rehearsal.id('d1')) AND rehearsal.a('d4') ->> 'code' = '23505', rehearsal.a('d4')::text);
SELECT rehearsal.sent('d5', 'driver', replace(replace(:'dispute', '''ana''', '''driver'''), 'ride(3)', 'ride(4)'));
SELECT rehearsal.sent('d6', 'driver', replace(replace(:'dispute', '''ana''', '''driver'''), 'ride(3)', 'ride(4)'));
SELECT rehearsal.is_so('D4 the driver''s dispute too', rehearsal.same('d5', 'd6'), rehearsal.a('d6')::text);
UPDATE public.ride_disputes SET created_at = created_at - interval '1 minute', sla_first_response_at = sla_first_response_at - interval '1 minute',
  sla_resolution_deadline = sla_resolution_deadline - interval '1 minute' WHERE id = rehearsal.id('d5') RETURNING sla_first_response_at AS sla1, sla_resolution_deadline AS sla2 \gset
SELECT rehearsal.sent('d7', 'driver', replace(replace(:'dispute', '''ana''', '''driver'''), 'ride(3)', 'ride(4)'));
SELECT rehearsal.is_so('D5 the repeat does not put off its deadlines', (rehearsal.a('d7') -> 0 ->> 'sla_first_response_at')::timestamptz = :'sla1'
  AND (rehearsal.a('d7') -> 0 ->> 'sla_resolution_deadline')::timestamptz = :'sla2', rehearsal.a('d7')::text);
SELECT rehearsal.age('ride_disputes', rehearsal.id('d5'), '2 minutes');
SELECT rehearsal.sent('d8', 'driver', replace(replace(:'dispute', '''ana''', '''driver'''), 'ride(3)', 'ride(4)'));
SELECT rehearsal.is_so('D6 minutes later it is refused, as before', rehearsal.a('d8') ->> 'code' = '23505', rehearsal.a('d8')::text);

-- ── W: stops ──
\set ride 'INSERT INTO public.rides (id, customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, estimated_fare_cup) VALUES (\'c0000000-0000-4000-8000-000000000001\', rehearsal.person(\'ana\'), \'moto_standard\', \'POINT(-82.36 23.13)\', \'Capitolio\', \'POINT(-82.39 23.14)\', \'Hotel Nacional\', 2000)'
SELECT rehearsal.sent('r1', 'ana', :'ride');
\set stop 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES (\'c0000000-0000-4000-8000-000000000001\', 0, \'POINT(-82.37 23.136)\', \'Parque Central\')'
SELECT rehearsal.sent('w1', 'ana', :'stop');
SELECT estimated_fare_cup AS fare FROM public.rides WHERE id = 'c0000000-0000-4000-8000-000000000001' \gset
-- A distance the server would not work out: if it stays, nothing was worked out again.
UPDATE public.rides SET estimated_distance_m = 12345 WHERE id = 'c0000000-0000-4000-8000-000000000001';
SELECT rehearsal.sent('w2', 'ana', :'stop');
-- The 1.8.1 numbers the stop it adds with how many there are.
SELECT rehearsal.sent('w3', 'ana', replace(:'stop', ', 0, ''POINT', ', 1, ''POINT'));
SELECT rehearsal.is_so('W1 a stop that arrives again is one stop, and the fare and the distance stay', (SELECT count(*) = 1 FROM public.ride_waypoints)
  AND (SELECT estimated_fare_cup = :fare AND estimated_distance_m = 12345 FROM public.rides WHERE id = 'c0000000-0000-4000-8000-000000000001'), rehearsal.a('w2')::text || rehearsal.a('w3')::text);
SELECT rehearsal.is_so('W2 it is answered with the stop, in its place', rehearsal.same('w1', 'w2', 'created_at') AND rehearsal.same('w1', 'w3', 'created_at'), rehearsal.a('w2')::text || rehearsal.a('w3')::text);
SELECT rehearsal.sent('w4', 'ana', 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  (''c0000000-0000-4000-8000-000000000001'', 1, ''POINT(-82.38 23.136)'', ''Coppelia''), (''c0000000-0000-4000-8000-000000000001'', 2, ''POINT(-82.37 23.136)'', ''Parque Central'')');
SELECT rehearsal.is_so('W3 going back to a place later in the trip is a stop', rehearsal.rows('w4') = 2 AND (SELECT count(*) = 3 FROM public.ride_waypoints), rehearsal.a('w4')::text);
SELECT rehearsal.sent('w5', 'ana', replace(:'stop', ', 0, ''POINT', ', 2, ''POINT'));
SELECT rehearsal.is_so('W4 the last stop again with the ride full: one stop, no "too many stops"', rehearsal.id('w5') = (rehearsal.a('w4') -> 1 ->> 'id')::uuid AND (SELECT count(*) = 3 FROM public.ride_waypoints), rehearsal.a('w5')::text);
SELECT rehearsal.sent('w6', 'ana', replace(replace(:'stop', ', 0, ''POINT', ', 3, ''POINT'), 'Parque Central', 'Malecón'));
SELECT rehearsal.is_so('W5 a fourth stop is still refused', rehearsal.a('w6') ->> 'details' = 'waypoint_limit', rehearsal.a('w6')::text);
-- Two equal stops of the same booking are what the rider asked for.
SELECT rehearsal.sent('w7', 'beto', replace(replace(:'ride', '000001', '000002'), '''ana''', '''beto'''));
SELECT rehearsal.sent('w8', 'beto', 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  (''c0000000-0000-4000-8000-000000000002'', 0, ''POINT(-82.38 23.136)'', ''Coppelia''), (''c0000000-0000-4000-8000-000000000002'', 1, ''POINT(-82.38 23.136)'', ''Coppelia'')');
SELECT rehearsal.sent('w9', 'beto', 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  (''c0000000-0000-4000-8000-000000000002'', 0, ''POINT(-82.38 23.136)'', ''Coppelia''), (''c0000000-0000-4000-8000-000000000002'', 1, ''POINT(-82.38 23.136)'', ''Coppelia'')');
-- 00852 asks every stop to go after the others: the copy of one that is not the last is refused, and all
-- of the request is undone. The 1.8.1 does not read that answer.
SELECT rehearsal.is_so('W6 the stops of a booking that arrive again are not added again', rehearsal.rows('w8') = 2 AND rehearsal.a('w9') ->> 'details' = 'waypoint_order'
  AND (SELECT count(*) = 2 FROM public.ride_waypoints WHERE ride_id = 'c0000000-0000-4000-8000-000000000002'), rehearsal.a('w9')::text);
SELECT rehearsal.is_so('W8 each one keeps its id and its position', (SELECT jsonb_agg(x -> 'id' ORDER BY x -> 'sort_order') FROM jsonb_array_elements(rehearsal.a('w8')) x)
  = (SELECT jsonb_agg(w.id ORDER BY w.sort_order) FROM public.ride_waypoints w WHERE w.ride_id = 'c0000000-0000-4000-8000-000000000002'), rehearsal.a('w9')::text);
SELECT estimated_fare_cup AS fare2 FROM public.rides WHERE id = 'c0000000-0000-4000-8000-000000000002' \gset
SELECT rehearsal.sent('w12', 'beto', 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  (''c0000000-0000-4000-8000-000000000002'', 1, ''POINT(-82.38 23.136)'', ''Coppelia''), (''c0000000-0000-4000-8000-000000000002'', 2, ''POINT(-82.41 23.12)'', ''Zoológico'')');
SELECT rehearsal.is_so('W10 a new stop that comes with a repeated one is charged', rehearsal.rows('w12') = 2 AND (SELECT count(*) = 3 FROM public.ride_waypoints WHERE ride_id = 'c0000000-0000-4000-8000-000000000002')
  AND (SELECT estimated_fare_cup > :fare2 FROM public.rides WHERE id = 'c0000000-0000-4000-8000-000000000002'), rehearsal.a('w12')::text);
DELETE FROM public.ride_waypoints WHERE address = 'Zoológico';
SELECT rehearsal.is_so('W11 taking it out gives its price back', estimated_fare_cup = :fare2, estimated_fare_cup::text) FROM public.rides WHERE id = 'c0000000-0000-4000-8000-000000000002';
UPDATE public.ride_waypoints SET arrived_at = now() WHERE id = (rehearsal.a('w8') -> 1 ->> 'id')::uuid;
SELECT rehearsal.sent('w11', 'beto', replace(replace(replace(:'stop', '000001', '000002'), ', 0, ''POINT(-82.37 23.136)''', ', 2, ''POINT(-82.38 23.136)'''), 'Parque Central', 'Coppelia'));
SELECT rehearsal.is_so('W9 a stop where the driver already was stays as it is', (SELECT arrived_at IS NOT NULL FROM public.ride_waypoints WHERE id = (rehearsal.a('w8') -> 1 ->> 'id')::uuid)
  AND rehearsal.id('w11') IS NOT NULL, rehearsal.a('w11')::text);
SELECT rehearsal.sent('w10', 'beto', :'stop');
SELECT rehearsal.is_so('W7 nobody adds a stop to another person''s ride', rehearsal.a('w10') ? 'code', rehearsal.a('w10')::text);

-- ── C: a company. Called by itself, as PostgREST does. ──
SELECT set_config('request.jwt.claim.sub', rehearsal.person('ana')::text, false) \g /dev/null
SET ROLE authenticated;
SELECT public.register_corporate_account('a0000000-0000-4000-8000-0000000000a1', 'Flota Ana', '+5355550001', 'ana@example.invalid', NULL) ->> 'id' AS c1 \gset
SELECT public.register_corporate_account('a0000000-0000-4000-8000-0000000000a1', 'Flota Ana', '+5355550001', 'ana@example.invalid', NULL) ->> 'id' AS c2 \gset
SELECT public.register_corporate_account('a0000000-0000-4000-8000-0000000000a1', 'Otra flota', '+5355550001', 'ana@example.invalid', NULL) ->> 'id' AS c3 \gset
SELECT public.company_request('Flota Ana') ->> 'id' AS c4 \gset
SELECT public.company_request('Flota Ana') ->> 'id' AS c5 \gset
SELECT public.register_corporate_account('a0000000-0000-4000-8000-0000000000a1', 'Flota Ana', '+5355550001', NULL, NULL) ->> 'id' AS c7 \gset
RESET ROLE;
SELECT rehearsal.is_so('C1 the company that arrives again is the one that is waiting', :'c1' = :'c2'
  AND (SELECT count(*) = 1 FROM public.corporate_employees WHERE corporate_account_id = :'c1'), :'c1' || ' ' || :'c2');
SELECT rehearsal.is_so('C2 another name is another company', :'c3' <> :'c1');
SELECT rehearsal.is_so('C3 the keyed request keeps its own rule', :'c4' <> :'c5');
SELECT rehearsal.is_so('C5 its account is not given to the fleet form', :'c7' <> :'c4' AND :'c7' <> :'c5');
UPDATE public.corporate_accounts SET status = 'approved' WHERE id = :'c1';
SET ROLE authenticated;
SELECT public.register_corporate_account('a0000000-0000-4000-8000-0000000000a1', 'Flota Ana', '+5355550001', 'ana@example.invalid', NULL) ->> 'id' AS c6 \gset
RESET ROLE;
SELECT rehearsal.is_so('C4 an account that was already decided is not handed out again', :'c6' <> :'c1');
SELECT set_config('request.jwt.claim.sub', '', false) \g /dev/null

-- ── O: who else writes, and what is left written ──
INSERT INTO public.support_tickets (user_id, category, subject, description) VALUES (rehearsal.person('ana'), 'other', 'De soporte', 'Uno');
INSERT INTO public.support_tickets (user_id, category, subject, description) VALUES (rehearsal.person('ana'), 'other', 'De soporte', 'Uno');
SELECT rehearsal.is_so('O1 a write of the server keeps its two rows', count(*) = 2, count(*)::text) FROM public.support_tickets WHERE subject = 'De soporte';
SELECT rehearsal.is_so('O2 every row that was joined left a line, and nothing failed',
  count(*) FILTER (WHERE outcome = 'joined') = 10 AND count(*) FILTER (WHERE outcome <> 'joined') = 0,
  string_agg(outcome || ' ' || (metadata ->> 'table') || coalesce(' ' || (metadata ->> 'error'), ''), ', ')) FROM public.rpc_attempt_log WHERE rpc_name = 'same_row_again';
