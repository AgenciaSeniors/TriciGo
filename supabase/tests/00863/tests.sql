-- Checks of the rehearsal of 00863 (TG-499). Each check that does not hold inserts a row into
-- rehearsal._t_fail. Every request is its own transaction, as it is in production. Without the
-- migration the repeats fail (L1 to L3, L7, T1, T3, T4, S1 to S3, D1, D4, B1, B4, B8, W1 to W4, C1, O2);
-- the rest is what must not change, and holds with and without it.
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

-- ── L: a lost item ──
\set lost 'INSERT INTO public.lost_items (ride_id, reporter_id, description, category) VALUES (rehearsal.ride(1), rehearsal.person(\'ana\'), \'Mochila azul\', \'bag\')'
SELECT rehearsal.sent('l1', 'ana', :'lost');
SELECT rehearsal.sent('l2', 'ana', :'lost');
SELECT rehearsal.sent('l3', 'ana', :'lost');
SELECT rehearsal.is_so('L1 the report that arrives again answers with the same id and time',
  rehearsal.id('l1') = rehearsal.id('l2') AND rehearsal.id('l2') = rehearsal.id('l3')
  AND rehearsal.a('l1') -> 0 -> 'created_at' = rehearsal.a('l3') -> 0 -> 'created_at', rehearsal.a('l3')::text);
SELECT rehearsal.is_so('L2 there is one report', count(*) = 1, count(*)::text) FROM public.lost_items WHERE ride_id = rehearsal.ride(1);
SELECT rehearsal.is_so('L3 the driver is told once', count(*) = 1, count(*)::text) FROM public.outbox WHERE kind = 'lost_item_push' AND detail = 'Mochila azul';
SELECT rehearsal.sent('l4', 'ana', replace(:'lost', 'Mochila azul', 'Paraguas'));
SELECT rehearsal.is_so('L4 another thing of the same ride is another report, and the driver is told', rehearsal.id('l4') <> rehearsal.id('l1')
  AND (SELECT count(*) = 1 FROM public.outbox WHERE kind = 'lost_item_push' AND detail = 'Paraguas'), rehearsal.a('l4')::text);
UPDATE public.lost_items SET driver_response = 'Lo tengo', driver_found = true, status = 'found' WHERE id = rehearsal.id('l4');
SELECT rehearsal.sent('l5', 'ana', replace(:'lost', 'Mochila azul', 'Paraguas'));
SELECT rehearsal.is_so('L5 a report somebody already answered stays, with its answer', count(*) = 2 AND bool_or(driver_response = 'Lo tengo'), count(*)::text)
  FROM public.lost_items WHERE description = 'Paraguas';
SELECT rehearsal.is_so('L6 a change of the report is still told to who wrote it', count(*) = 1, count(*)::text) FROM public.outbox WHERE kind = 'lost_item_status_push';
SELECT rehearsal.age('lost_items', rehearsal.id('l1'), '11 minutes');
SELECT rehearsal.sent('l6', 'ana', :'lost');
SELECT rehearsal.is_so('L7 the same report much later is a new one', rehearsal.id('l6') <> rehearsal.id('l1'), rehearsal.a('l6')::text);

-- ── T: a support ticket and its messages ──
\set ticket 'INSERT INTO public.support_tickets (user_id, category, subject, description, ride_id) VALUES (rehearsal.person(\'ana\'), \'payment\', \'Cobro\', \'Me cobraron de más\', rehearsal.ride(1))'
SELECT rehearsal.sent('t1', 'ana', :'ticket');
SELECT rehearsal.sent('t2', 'ana', :'ticket');
SELECT rehearsal.is_so('T1 one ticket, with its id', rehearsal.id('t1') = rehearsal.id('t2') AND (SELECT count(*) = 1 FROM public.support_tickets), rehearsal.a('t2')::text);
SELECT rehearsal.sent('t3', 'beto', replace(replace(:'ticket', '''ana''', '''beto'''), 'rehearsal.ride(1)', 'NULL'));
SELECT rehearsal.is_so('T2 the same words from another person are another ticket', rehearsal.id('t3') <> rehearsal.id('t1'), rehearsal.a('t3')::text);
SELECT rehearsal.sent('m1', 'ana', format('INSERT INTO public.ticket_messages (ticket_id, sender_id, message) VALUES (%L, rehearsal.person(''ana''), ''¿Hay novedades?'')', rehearsal.id('t1')));
SELECT rehearsal.sent('m2', 'ana', format('INSERT INTO public.ticket_messages (ticket_id, sender_id, message) VALUES (%L, rehearsal.person(''ana''), ''¿Hay novedades?'')', rehearsal.id('t1')));
SELECT rehearsal.is_so('T3 one message', rehearsal.id('m1') = rehearsal.id('m2') AND (SELECT count(*) = 1 FROM public.ticket_messages), rehearsal.a('m2')::text);
SELECT rehearsal.sent('t4', 'ana', :'ticket');
SELECT rehearsal.is_so('T4 a ticket that already has a message is never taken out', count(*) = 1, rehearsal.a('t4')::text) FROM public.ticket_messages m JOIN public.support_tickets t ON t.id = m.ticket_id WHERE t.id = rehearsal.id('t1');
SELECT rehearsal.age('ticket_messages', rehearsal.id('m1'), '2 minutes');
SELECT rehearsal.sent('m3', 'ana', format('INSERT INTO public.ticket_messages (ticket_id, sender_id, message) VALUES (%L, rehearsal.person(''ana''), ''¿Hay novedades?'')', rehearsal.id('t1')));
SELECT rehearsal.is_so('T5 the same question two minutes later is another message', rehearsal.id('m3') <> rehearsal.id('m1'), rehearsal.a('m3')::text);

-- ── S: an SOS and a safety report ──
\set sos 'INSERT INTO public.incident_reports (ride_id, reported_by, type, severity, description) VALUES (rehearsal.ride(2), rehearsal.person(\'ana\'), \'sos\', \'critical\', \'SOS\')'
SELECT rehearsal.sent('s1', 'ana', :'sos');
SELECT rehearsal.sent('s2', 'ana', :'sos');
SELECT rehearsal.is_so('S1 one SOS, never refused', rehearsal.id('s1') = rehearsal.id('s2') AND (SELECT count(*) = 1 FROM public.incident_reports WHERE type = 'sos'), rehearsal.a('s2')::text);
SELECT rehearsal.is_so('S2 every time it arrives, its alerts are asked for (they have their own limit)', count(*) = 2 AND count(DISTINCT detail) = 1, count(*)::text) FROM public.outbox WHERE kind = 'sos';
UPDATE public.incident_reports SET status = 'investigating' WHERE id = rehearsal.id('s1');
SELECT rehearsal.sent('s3', 'ana', :'sos');
SELECT rehearsal.is_so('S3 an SOS that somebody is looking at stays, and the new one is written', count(*) = 2 AND bool_or(status = 'investigating'), count(*)::text) FROM public.incident_reports WHERE type = 'sos';

-- ── D: a dispute ──
\set dispute 'INSERT INTO public.ride_disputes (ride_id, opened_by, reason, description, evidence_urls) VALUES (rehearsal.ride(3), rehearsal.person(\'ana\'), \'wrong_fare\', \'Me cobraron otra cosa\', \'{a.jpg}\')'
SELECT rehearsal.sent('d1', 'ana', :'dispute');
SELECT rehearsal.sent('d2', 'ana', :'dispute');
SELECT rehearsal.is_so('D1 the dispute that arrives again answers with the first one', rehearsal.id('d1') = rehearsal.id('d2') AND (SELECT count(*) = 1 FROM public.ride_disputes), rehearsal.a('d2')::text);
SELECT rehearsal.sent('d3', 'ana', replace(:'dispute', 'Me cobraron otra cosa', 'Otra queja'));
SELECT rehearsal.is_so('D2 another dispute of the same ride is refused, as before', rehearsal.a('d3') ->> 'code' = '23505' AND (SELECT description = 'Me cobraron otra cosa' FROM public.ride_disputes), rehearsal.a('d3')::text);
UPDATE public.ride_disputes SET assigned_to = rehearsal.person('admin'), status = 'under_review' WHERE id = rehearsal.id('d1');
SELECT rehearsal.sent('d4', 'ana', :'dispute');
SELECT rehearsal.is_so('D3 a dispute that the team already took is not touched', (SELECT status = 'under_review' FROM public.ride_disputes WHERE id = rehearsal.id('d1')) AND rehearsal.a('d4') ->> 'code' = '23505', rehearsal.a('d4')::text);
SELECT rehearsal.sent('d5', 'driver', replace(replace(:'dispute', '''ana''', '''driver'''), 'ride(3)', 'ride(4)'));
SELECT rehearsal.sent('d6', 'driver', replace(replace(:'dispute', '''ana''', '''driver'''), 'ride(3)', 'ride(4)'));
SELECT rehearsal.is_so('D4 the driver''s dispute too', rehearsal.id('d5') = rehearsal.id('d6'), rehearsal.a('d6')::text);

-- ── B: a booking ──
\set ride 'INSERT INTO public.rides (id, customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address, estimated_fare_cup, scheduled_at) VALUES (gen_random_uuid(), rehearsal.person(\'ana\'), \'moto_standard\', \'POINT(-82.36 23.13)\', \'Capitolio\', \'POINT(-82.39 23.14)\', \'Hotel Nacional\', 2000, NULL)'
SELECT rehearsal.sent('b1', 'ana', replace(:'ride', 'gen_random_uuid()', '''c0000000-0000-4000-8000-000000000001'''));
SELECT rehearsal.sent('b2', 'ana', replace(:'ride', 'gen_random_uuid()', '''c0000000-0000-4000-8000-000000000001'''));
SELECT rehearsal.is_so('B1 the id of a ride already booked is answered as such, before "you already have a ride"',
  rehearsal.a('b2') ->> 'code' = '23505' AND rehearsal.a('b2') ->> 'message' LIKE '%rides_pkey%' AND rehearsal.a('b2') ->> 'details' = 'ride_already_booked', rehearsal.a('b2')::text);
SELECT rehearsal.sent('b3', 'ana', :'ride');
SELECT rehearsal.is_so('B2 a second ride for now is refused as before', rehearsal.a('b3') ->> 'message' = 'customer_has_active_ride', rehearsal.a('b3')::text);
SELECT rehearsal.sent('b4', 'beto', replace(replace(:'ride', 'gen_random_uuid()', '''c0000000-0000-4000-8000-000000000001'''), '''ana''', '''beto'''));
SELECT rehearsal.is_so('B3 somebody else''s id says nothing about that ride', rehearsal.a('b4') ->> 'code' = '23505' AND rehearsal.a('b4') ->> 'details' IS DISTINCT FROM 'ride_already_booked', rehearsal.a('b4')::text);

SELECT date_trunc('hour', now() + interval '1 day') AS tomorrow \gset
SELECT replace(:'ride', '2000, NULL', format('2000, %L', :'tomorrow')) AS sched \gset
SELECT rehearsal.sent('p1', 'ana', :'sched');
SELECT rehearsal.sent('p2', 'ana', :'sched');
SELECT rehearsal.is_so('B4 the same scheduled ride again is not booked twice, and says where the first one is',
  rehearsal.a('p2') ->> 'code' = 'P0001' AND rehearsal.a('p2') ->> 'details' = 'scheduled_limit' AND rehearsal.a('p2') ->> 'hint' = 'scheduled_repeated'
  AND rehearsal.a('p2') ->> 'message' LIKE 'Ese viaje ya quedó programado%' AND (SELECT count(*) = 1 FROM public.rides WHERE scheduled_at = :'tomorrow'), rehearsal.a('p2')::text);
SELECT rehearsal.sent('p3', 'ana', replace(:'sched', 'moto_standard', 'auto_standard'));
SELECT rehearsal.sent('p4', 'ana', replace(:'sched', 'POINT(-82.39 23.14)', 'POINT(-82.40 23.14)'));
SELECT rehearsal.is_so('B5 another vehicle or another place at the same time is another ride', rehearsal.id('p3') IS NOT NULL AND rehearsal.id('p4') IS NOT NULL, rehearsal.a('p3')::text || rehearsal.a('p4')::text);
SELECT rehearsal.age('rides', rehearsal.id('p1'), '3 minutes');
SELECT rehearsal.sent('p5', 'ana', :'sched');
SELECT rehearsal.is_so('B6 three minutes later it is a second vehicle', rehearsal.id('p5') IS NOT NULL, rehearsal.a('p5')::text);
UPDATE public.rides SET status = 'canceled' WHERE id = rehearsal.id('p5');
SELECT rehearsal.sent('p6', 'ana', :'sched');
SELECT rehearsal.is_so('B7 booked again after canceling it', rehearsal.id('p6') IS NOT NULL, rehearsal.a('p6')::text);
SELECT rehearsal.sent('p7', 'ana', replace(:'sched', 'gen_random_uuid()', quote_literal(rehearsal.id('p6'))));
SELECT rehearsal.is_so('B8 the id goes first for a scheduled ride too', rehearsal.a('p7') ->> 'details' = 'ride_already_booked', rehearsal.a('p7')::text);

-- ── W: stops ──
\set stop 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES (\'c0000000-0000-4000-8000-000000000001\', 0, \'POINT(-82.37 23.136)\', \'Parque Central\')'
SELECT rehearsal.sent('w1', 'ana', :'stop');
SELECT estimated_fare_cup AS fare FROM public.rides WHERE id = 'c0000000-0000-4000-8000-000000000001' \gset
SELECT rehearsal.sent('w2', 'ana', :'stop');
-- The 1.8.1 numbers the stop it adds with how many there are.
SELECT rehearsal.sent('w3', 'ana', replace(:'stop', ', 0, ''POINT', ', 1, ''POINT'));
SELECT rehearsal.is_so('W1 a stop that arrives again is one stop, and the fare stays', (SELECT count(*) = 1 FROM public.ride_waypoints)
  AND (SELECT estimated_fare_cup = :fare FROM public.rides WHERE id = 'c0000000-0000-4000-8000-000000000001'), rehearsal.a('w2')::text || rehearsal.a('w3')::text);
SELECT rehearsal.is_so('W2 it is answered with the stop, in its place', rehearsal.id('w1') = rehearsal.id('w2') AND rehearsal.id('w1') = rehearsal.id('w3')
  AND rehearsal.a('w3') -> 0 ->> 'sort_order' = '0', rehearsal.a('w2')::text || rehearsal.a('w3')::text);
SELECT rehearsal.sent('w4', 'ana', 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  (''c0000000-0000-4000-8000-000000000001'', 1, ''POINT(-82.38 23.136)'', ''Coppelia''), (''c0000000-0000-4000-8000-000000000001'', 2, ''POINT(-82.37 23.136)'', ''Parque Central'')');
SELECT rehearsal.is_so('W3 going back to a place later in the trip is a stop', rehearsal.rows('w4') = 2 AND (SELECT count(*) = 3 FROM public.ride_waypoints), rehearsal.a('w4')::text);
SELECT rehearsal.sent('w5', 'ana', replace(:'stop', ', 0, ''POINT', ', 2, ''POINT'));
SELECT rehearsal.is_so('W4 the last stop again with the ride full: one stop, no "too many stops"', rehearsal.id('w5') = (rehearsal.a('w4') -> 1 ->> 'id')::uuid AND (SELECT count(*) = 3 FROM public.ride_waypoints), rehearsal.a('w5')::text);
SELECT rehearsal.sent('w6', 'ana', replace(replace(:'stop', ', 0, ''POINT', ', 3, ''POINT'), 'Parque Central', 'Malecón'));
SELECT rehearsal.is_so('W5 a fourth stop is still refused', rehearsal.a('w6') ->> 'details' = 'waypoint_limit', rehearsal.a('w6')::text);
-- Two equal stops of the same booking are what the rider asked for.
SELECT rehearsal.sent('w7', 'beto', replace(replace(:'ride', 'gen_random_uuid()', '''c0000000-0000-4000-8000-000000000002'''), '''ana''', '''beto'''));
SELECT rehearsal.sent('w8', 'beto', 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  (''c0000000-0000-4000-8000-000000000002'', 0, ''POINT(-82.38 23.136)'', ''Coppelia''), (''c0000000-0000-4000-8000-000000000002'', 1, ''POINT(-82.38 23.136)'', ''Coppelia'')');
SELECT rehearsal.sent('w9', 'beto', 'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES
  (''c0000000-0000-4000-8000-000000000002'', 0, ''POINT(-82.38 23.136)'', ''Coppelia''), (''c0000000-0000-4000-8000-000000000002'', 1, ''POINT(-82.38 23.136)'', ''Coppelia'')');
SELECT rehearsal.is_so('W6 the stops of a booking that arrive again are not added again', rehearsal.rows('w8') = 2
  AND (SELECT count(*) = 2 FROM public.ride_waypoints WHERE ride_id = 'c0000000-0000-4000-8000-000000000002'), rehearsal.a('w9')::text);
SELECT rehearsal.is_so('W8 each one keeps its id and its position', (SELECT jsonb_agg(x -> 'id' ORDER BY x -> 'sort_order') FROM jsonb_array_elements(rehearsal.a('w8')) x)
  = (SELECT jsonb_agg(w.id ORDER BY w.sort_order) FROM public.ride_waypoints w WHERE w.ride_id = 'c0000000-0000-4000-8000-000000000002'), rehearsal.a('w9')::text);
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
RESET ROLE;
SELECT rehearsal.is_so('C1 the company that arrives again is the one that is waiting', :'c1' = :'c2'
  AND (SELECT count(*) = 1 FROM public.corporate_employees WHERE corporate_account_id = :'c1'), :'c1' || ' ' || :'c2');
SELECT rehearsal.is_so('C2 another name is another company', :'c3' <> :'c1');
SELECT rehearsal.is_so('C3 the keyed request keeps its own rule', :'c4' <> :'c5');
UPDATE public.corporate_accounts SET status = 'approved' WHERE id = :'c1';
SET ROLE authenticated;
SELECT public.register_corporate_account('a0000000-0000-4000-8000-0000000000a1', 'Flota Ana', '+5355550001', 'ana@example.invalid', NULL) ->> 'id' AS c6 \gset
RESET ROLE;
SELECT rehearsal.is_so('C4 an account that was already decided is not handed out again', :'c6' <> :'c1');
SELECT set_config('request.jwt.claim.sub', '', false) \g /dev/null

-- ── O: who else writes, and what is left written ──
INSERT INTO public.lost_items (ride_id, reporter_id, description) VALUES (rehearsal.ride(5), rehearsal.person('ana'), 'De soporte');
INSERT INTO public.lost_items (ride_id, reporter_id, description) VALUES (rehearsal.ride(5), rehearsal.person('ana'), 'De soporte');
SELECT rehearsal.is_so('O1 a write of the server keeps its two rows', count(*) = 2, count(*)::text) FROM public.lost_items WHERE description = 'De soporte';
SELECT rehearsal.is_so('O2 every row that was joined left a line, and nothing failed',
  count(*) FILTER (WHERE outcome = 'joined') = 12 AND count(*) FILTER (WHERE outcome <> 'joined') = 0,
  string_agg(outcome || ' ' || (metadata ->> 'table') || coalesce(' ' || (metadata ->> 'error'), ''), ', ')) FROM public.rpc_attempt_log WHERE rpc_name = 'same_row_again';
