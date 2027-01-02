-- Checks of the 00872 rehearsal (../00845/helper.sql has rehearsal.t()). Company A has 100,000 CUP: Ana and Beto manage it,
-- Cora and Gil may ask for shipments there. B is Dani's, and Gil works there too. Fede is the driver. A person is told
-- apart by the last digit of their id: Ana 1, Beto 2, Cora 3, Dani 4, Eva 5 (TriciGo), Fede 6, Gil 7.
CREATE FUNCTION rehearsal.book(p_quote integer) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.book_business_delivery(%L, %L, ''a1000000-0000-4000-8000-000000000001'', ''Calle 10'', ''Rosa'', ''55550000'', ''Caja'')',
    '77777777-0000-4000-8000-00000000000' || p_quote, '66666666-0000-4000-8000-00000000000' || p_quote) $$;
-- rehearsal.t() reads a value from every statement; this is for the ones that return none.
CREATE FUNCTION rehearsal.run(p_sql text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN EXECUTE p_sql; RETURN 'done'; END $$;
CREATE FUNCTION rehearsal.error(p_sql text) RETURNS text LANGUAGE plpgsql AS $$ BEGIN EXECUTE p_sql; RETURN 'no error'; EXCEPTION WHEN raise_exception THEN RETURN SQLERRM; END $$;
-- What went out since the last rehearsal.quiet(): who got it and what it says. The first number is the person.
CREATE FUNCTION rehearsal.quiet() RETURNS text LANGUAGE sql AS $$ DELETE FROM public.http_calls; SELECT 'quiet'::text $$;
CREATE FUNCTION rehearsal.sent() RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(CASE WHEN body ? 'title' THEN 'push ' ELSE 'sms ' END || right(body->>'user_id', 1) || ' ' || (body->>'body'), ' | ' ORDER BY n), 'nothing')
  FROM public.http_calls WHERE body ? 'user_id' $$;
-- A ride of their own, without a company.
CREATE FUNCTION rehearsal.own(p_who text, p_status public.ride_status) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.rides (customer_id, status, payment_method, service_type, pickup_location, dropoff_location, searching_seen_at)
  VALUES (p_who::uuid, p_status, 'cash', 'moto_standard', ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), now() - interval '1 hour');
  SET LOCAL session_replication_role = origin;
  RETURN 'own'; END $$;
-- The history: 1 and 2 are Cora's, 3 and 5 Gil's, all of A; 4 is Gil's, of B. 1 was asked for at 23:30 of December 29 in Cuba,
-- which is the 30th in UTC. 2 and 3 at the same instant. 5 is on its way from the other place.
CREATE FUNCTION rehearsal.history() RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; v_ride uuid;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR r IN SELECT * FROM (VALUES
    (1, 3, 'a', 1, 'completed', '2026-12-30 03:30+00'), (2, 3, 'a', 1, 'canceled', '2026-12-30 14:00+00'), (3, 7, 'a', 1, 'completed', '2026-12-30 14:00+00'),
    (4, 7, 'b', 1, 'completed', '2026-12-30 15:00+00'), (5, 7, 'a', 2, 'in_progress', '2026-12-31 14:00+00')) AS v(n, who, biz, place, status, at)
  LOOP
    v_ride := ('99999999-0000-4000-8000-00000000000' || r.n)::uuid;
    INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, ride_mode, status, service_type, pickup_location, dropoff_location, estimated_fare_cup, completed_at, driver_id)
    SELECT v_ride, u.id, c.id, 'corporate', 'cargo', r.status::public.ride_status, 'moto_standard', ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), 1185,
           CASE WHEN r.status = 'completed' THEN r.at::timestamptz + interval '1 hour' END, 'f1000000-0000-4000-8000-000000000006'
    FROM public.users u, public.corporate_accounts c WHERE right(u.id::text, 12) = '00000000000' || r.who AND left(u.id::text, 1) <> 'f' AND c.id::text LIKE '%' || r.biz;
    INSERT INTO public.business_holds (ride_id, corporate_account_id, amount_cup, anchor_usd_cents, unbacked_cup, status, captured_cup, opened_at, closed_at)
    SELECT v_ride, c.corporate_account_id, 1185, 118, 0, CASE r.status WHEN 'completed' THEN 'captured' WHEN 'canceled' THEN 'released' ELSE 'active' END,
           CASE WHEN r.status = 'completed' THEN 1185 END, r.at::timestamptz, CASE WHEN r.status <> 'in_progress' THEN r.at::timestamptz END
    FROM public.rides c WHERE c.id = v_ride;
    INSERT INTO public.business_quotes (corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, distance_m, duration_s, route_source, surge_multiplier, fare_cup, ride_id, request_key, request_hash, pickup_id)
    SELECT c.corporate_account_id, c.customer_id, 'moto_standard', 23.13, -82.38, 23.14, -82.36, 6400, 700, 'osrm', 1, 1185, c.id, c.id, 'x',
           (r.biz || '1000000-0000-4000-8000-00000000000' || r.place)::uuid FROM public.rides c WHERE c.id = v_ride;
  END LOOP;
  INSERT INTO public.business_extras (ride_id, corporate_account_id, amount_cup) VALUES ('99999999-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000a', 50);
  SET LOCAL session_replication_role = origin;
  RETURN 'history';
END $$;

-- 1 and 2: Cora, for A. 3: Gil, for A.
INSERT INTO public.business_quotes (id, corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
  distance_m, duration_s, route_source, surge_multiplier, fare_cup)
SELECT ('66666666-0000-4000-8000-00000000000' || n)::uuid, 'aaaaaaaa-0000-4000-8000-00000000000a',
  CASE n WHEN 3 THEN '10000000-0000-4000-8000-000000000007' ELSE 'c0000000-0000-4000-8000-000000000003' END::uuid, 'moto_standard', 23.13, -82.38, 23.14, -82.36, 6400, 700, 'osrm', 1, 1185
FROM generate_series(1, 3) n;

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002'; cora text := 'c0000000-0000-4000-8000-000000000003';
  dani text := 'd0000000-0000-4000-8000-000000000004'; eva  text := 'e0000000-0000-4000-8000-000000000005'; fede text := 'f0000000-0000-4000-8000-000000000006';
  gil  text := '10000000-0000-4000-8000-000000000007'; car  text := 'f1000000-0000-4000-8000-000000000006';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  s text := ' ;; ';
  app text := 'SELECT set_config(''role'', ''authenticated'', true)' || s;                      -- from here on, as the app calls it
  db  text := 'SELECT set_config(''role'', ''none'', true)' || s || 'AS ' || s;                 -- and back to the database, as nobody
  ride text := 'current_setting(''rehearsal.ride'')::uuid';
  asked text := 'AS ' || cora || s || rehearsal.book(1) || s || 'SELECT set_config(''rehearsal.ride'', id::text, true) FROM public.rides' || s || 'AS ' || s;
  taken text := asked || format('UPDATE public.rides SET status = ''accepted'', accepted_at = now(), driver_id = %L, vehicle_id = ''f3000000-0000-4000-8000-000000000006'' RETURNING 1', car) || s;
  picked text := 'UPDATE public.rides SET status = ''in_progress'', pickup_at = now() RETURNING 1' || s;
  ended text := 'UPDATE public.rides SET status = ''completed'', completed_at = now(), final_fare_cup = 1185, final_fare_trc = 1185 RETURNING 1' || s;
  left_ text := format('UPDATE public.corporate_employees SET is_active = false WHERE user_id = %L AND corporate_account_id = %L RETURNING 1', cora, a) || s;
  quiet text := 'SELECT rehearsal.quiet()' || s;
  sent  text := 'SELECT rehearsal.sent()';
  who   text := 'SELECT right(public._ride_contact(id, customer_id)::text, 1) FROM public.rides';
  one   text := format('SELECT public.get_business_shipment(%s) ->> ''state''', ride);
  cancel text := format('SELECT public.cancel_business_shipment(%s, ', ride);
  link  text := format('SELECT public.manage_business_link(%s, ', ride);
  hand  text := format('SELECT right(public.hand_over_business_shipment(%s, %%L) ->> ''followed_by'', 1)', ride);
  list  text := 'SELECT COALESCE(string_agg(right(n.ride_id::text, 1), '' '' ORDER BY n.ordinality), ''none'') FROM public.get_business_shipments(%L %s) WITH ORDINALITY AS n';
  money text := format('SELECT string_agg(w.balance::text, ''/'' ORDER BY w.account_type::text DESC) FROM public.wallet_accounts w WHERE w.corporate_account_id = %L', a);
  state text := 'SELECT concat_ws(''/'', r.status, r.cancellation_reason, right(r.canceled_by::text, 1), h.status) FROM public.rides r JOIN public.business_holds h ON h.ride_id = r.id';
  old   text := 'UPDATE public.rides SET created_at = now() - interval ''%s minutes'' RETURNING 1' || s;
  expire text := 'SELECT public.expire_business_searches()';
  lost  text := 'P0001:business_shipment_not_found';
  settle text := format('SELECT x ->> ''result'' || COALESCE(''/'' || (x ->> ''status'') || ''/'' || (x ->> ''fare_cup'') || ''/'' || (SELECT (x ->> ''ride_id'')::uuid = q.ride_id FROM public.business_quotes q WHERE q.ride_id IS NOT NULL), '''') FROM public.settle_business_request(%L, ''77777777-0000-4000-8000-000000000001'') AS x', a);
  as_cora text := 'AS ' || cora || s;
  closed text := as_cora || settle || s;
  -- Of people who are not active any more: two rows of a month and some days, and two that are newer.
  olds  text := format('INSERT INTO public.business_closed_requests (user_id, corporate_account_id, request_key, closed_at) SELECT u::uuid, %L, gen_random_uuid(), now() - make_interval(days => d) FROM (VALUES (%L, 31), (%L, 40), (%L, 29), (%L, 0)) AS v(u, d) RETURNING 1', a, cora, dani, eva, gil) || s ||
    'UPDATE public.users SET is_active = false WHERE id IN (SELECT user_id FROM public.business_closed_requests) RETURNING 1' || s;
BEGIN
  -- ── Who answers for a shipment ──
  PERFORM rehearsal.t('G0 who asked for it, while in the business', NULL, NULL, taken || who, '3');
  PERFORM rehearsal.t('G1 when they leave, who created the company', NULL, NULL, taken || left_ || who, '1');
  PERFORM rehearsal.t('G2 when that one is blocked, another admin', NULL, NULL, taken || left_ || format('UPDATE public.users SET is_active = false WHERE id = %L RETURNING 1', ana) || s || who, '2');
  PERFORM rehearsal.t('G3 a blocked account does not work there', NULL, NULL, taken || format('UPDATE public.users SET is_active = false WHERE id = %L RETURNING 1', cora) || s || who, '1');
  PERFORM rehearsal.t('G4 nor does one that was deleted, though its row is still active', NULL, NULL, taken ||
    format('INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES (%L, ''00000000-0000-0000-0000-000000000099'', ''employee'', %L) RETURNING 1', a, ana) || s ||
    'UPDATE public.rides SET customer_id = ''00000000-0000-0000-0000-000000000099'' RETURNING 1' || s || who, '1');
  PERFORM rehearsal.t('G5 of a ride without a company, its customer', NULL, NULL, format('SELECT right(public._ride_contact(gen_random_uuid(), %L)::text, 1)', cora), '3');
  PERFORM rehearsal.t('G6 in the business they read the ride and its messages', NULL, NULL, taken || format('INSERT INTO public.ride_messages (ride_id, sender_id, body) SELECT id, %L, ''Hola'' FROM public.rides RETURNING 1', fede) || s ||
    'AS ' || cora || s || app || 'SELECT (SELECT count(*) FROM public.rides) || ''/'' || (SELECT count(*) FROM public.ride_messages)', '1/1');
  PERFORM rehearsal.t('G6b and once they leave, nothing, but their own rides', NULL, NULL, taken || format('INSERT INTO public.ride_messages (ride_id, sender_id, body) SELECT id, %L, ''Hola'' FROM public.rides RETURNING 1', fede) || s ||
    left_ || format('SELECT rehearsal.own(%L, ''completed'')', cora) || s || 'AS ' || cora || s || app || 'SELECT (SELECT string_agg(payment_method::text, '' '') FROM public.rides) || ''/'' || (SELECT count(*) FROM public.ride_messages)', 'cash/0');
  PERFORM rehearsal.t('G6c the driver still reads it', NULL, NULL, taken || left_ || 'AS ' || fede || s || app || 'SELECT count(*) FROM public.rides', '1');
  PERFORM rehearsal.t('G7 who left cannot cancel it', NULL, NULL, taken || left_ || 'AS ' || cora || s || format('SELECT public.cancel_ride(%s, ''other'')', ride), 'P0001:business_requester_left');
  PERFORM rehearsal.t('G8 the functions of the app answer to who asked', NULL, NULL, taken || format('INSERT INTO public.ride_messages (ride_id, sender_id, body) SELECT id, %L, ''Hola'' FROM public.rides RETURNING 1', fede) || s || 'AS ' || cora || s ||
    format('SELECT concat_ws(''/'', (SELECT count(*) FROM public.get_delivery_details_for_ride(%1$s)), public.is_ride_party(%1$s), (SELECT count(*) FROM public._ride_context_for_caller(%1$s)), public.mark_ride_messages_read(%1$s), (SELECT driver_phone FROM public.get_ride_contact_info(%1$s)), (SELECT count(*) FROM public.get_driver_position(%2$L)), (SELECT count(*) FROM public.get_driver_position_v2(%2$L)))', ride, car),
    '1/t/1/1/+5350000006/0/0');
  PERFORM rehearsal.t('G8b and not to who left', NULL, NULL, taken || format('INSERT INTO public.ride_messages (ride_id, sender_id, body) SELECT id, %L, ''Hola'' FROM public.rides RETURNING 1', fede) || s || left_ || 'AS ' || cora || s ||
    format('SELECT concat_ws(''/'', (SELECT count(*) FROM public.get_delivery_details_for_ride(%1$s)), public.is_ride_party(%1$s), (SELECT count(*) FROM public._ride_context_for_caller(%1$s)), public.mark_ride_messages_read(%1$s))', ride), '0/f/0/0');
  PERFORM rehearsal.t('G8c nor the phone of the driver', NULL, NULL, taken || left_ || 'AS ' || cora || s || format('SELECT driver_phone FROM public.get_ride_contact_info(%s)', ride), 'P0001:not_authorized_for_ride');
  PERFORM rehearsal.t('G8d nor where the driver is', NULL, NULL, taken || left_ || 'AS ' || cora || s || format('SELECT count(*) FROM public.get_driver_position(%L)', car), '42501:forbidden');
  PERFORM rehearsal.t('G8e nor with the other function', NULL, NULL, taken || left_ || 'AS ' || cora || s || format('SELECT count(*) FROM public.get_driver_position_v2(%L)', car), '42501:forbidden');
  PERFORM rehearsal.t('G9 the driver calls who follows it now, and is called by them', NULL, NULL, taken || left_ || 'AS ' || fede || s || format('SELECT set_config(''rehearsal.a'', rider_phone, true) FROM public.get_ride_contact_info(%s)', ride) || s ||
    'AS ' || ana || s || format('SELECT current_setting(''rehearsal.a'') || ''/'' || driver_phone FROM public.get_ride_contact_info(%s)', ride), '+5350000001/+5350000006');
  PERFORM rehearsal.t('G9b and sees their name', NULL, NULL, taken || left_ || 'AS ' || fede || s || format('SELECT rider_name FROM public.get_ride_party_profiles(%s)', ride), 'Ana');

  -- ── Who is told ──
  PERFORM rehearsal.t('N1 they leave before there is a driver: the shipment is canceled, and the admin knows why', NULL, NULL, asked || quiet || left_ || sent,
    'push 1 Se canceló un envío sin conductor: quien lo pidió ya no está en el negocio. Puedes pedirlo de nuevo. | sms 1 TriciGo: Se canceló un envío sin conductor: quien lo pidió ya no está en el negocio. Puedes pedirlo de nuevo.');
  PERFORM rehearsal.t('N2 the business is suspended: who asked knows, and is not told to pay', NULL, NULL, asked || quiet || format('UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L RETURNING 1', a) || s || sent,
    'push 3 El negocio no está activo y el envío, que no tenía conductor, se canceló. | sms 3 TriciGo: El negocio no está activo y el envío, que no tenía conductor, se canceló.');
  PERFORM rehearsal.t('N3 the steps go to who asked', NULL, NULL, taken || quiet || 'UPDATE public.rides SET status = ''arrived_at_pickup'' RETURNING 1' || s || sent,
    'push 3 Tu conductor está en el punto de recogida | sms 3 TriciGo: Tu conductor llegó al punto de recogida.');
  PERFORM rehearsal.t('N3b and to who follows it when they left', NULL, NULL, taken || left_ || quiet || 'UPDATE public.rides SET status = ''arrived_at_pickup'' RETURNING 1' || s || sent,
    'push 1 Tu conductor está en el punto de recogida | sms 1 TriciGo: Tu conductor llegó al punto de recogida.');
  PERFORM rehearsal.t('N4 so do what the driver writes and that they are near', NULL, NULL, taken || left_ || quiet || format('INSERT INTO public.ride_messages (ride_id, sender_id, body) SELECT id, %L, ''Hola'' FROM public.rides RETURNING 1', fede) || s ||
    format('INSERT INTO public.ride_location_events (ride_id, driver_id, location) SELECT id, %L, pickup_location FROM public.rides RETURNING 1', car) || s || sent,
    'push 1 Hola | push 1 Tu conductor está a ~2 minutos del punto de recogida | push 6 Estás a ~2 minutos del punto de recogida');
  PERFORM rehearsal.t('N5 the question only who asked can answer goes to nobody else', NULL, NULL, taken || quiet || 'UPDATE public.rides SET gps_override_requested_at = now() RETURNING 1' || s || 'SELECT set_config(''rehearsal.a'', rehearsal.sent(), true)' || s ||
    left_ || quiet || 'UPDATE public.rides SET gps_override_requested_at = now() + interval ''1 second'' RETURNING 1' || s || 'SELECT left(current_setting(''rehearsal.a''), 20) || '' | '' || rehearsal.sent()', 'push 3 Tu conductor  | nothing');
  PERFORM rehearsal.t('N6 and the receipt and the end go to who follows it', NULL, NULL, taken || left_ || picked || quiet || ended || 'SELECT rehearsal.run(''SET CONSTRAINTS ALL IMMEDIATE'')' || s ||
    'SELECT string_agg(COALESCE(body->>''recipient_email'', right(body->>''user_id'', 1)), '' '' ORDER BY n) FROM public.http_calls WHERE body ? ''recipient_email'' OR body ? ''user_id''', 'ana@example.invalid 1 1 6');
  PERFORM rehearsal.t('N6b and to who asked when they are there', NULL, NULL, taken || picked || quiet || ended || 'SELECT rehearsal.run(''SET CONSTRAINTS ALL IMMEDIATE'')' || s || sent,
    'sms 3 TriciGo: Tu paquete fue entregado. ¡Gracias! | push 3 Pago: 1,185 CUP. ¡Gracias por enviar con TriciGo! | push 6 Viaje completado. ¡Revisa tus ganancias!');
  PERFORM rehearsal.t('N7 a ride without a company says what it said', NULL, NULL, format('SELECT rehearsal.own(%L, ''searching'')', dani) || s || quiet || 'SELECT public.cleanup_orphan_searching_rides()' || s || sent,
    'push 4 Tu viaje fue cancelado | sms 4 TriciGo: Tu viaje fue cancelado.');

  -- ── What the shop reads ──
  PERFORM rehearsal.t('R1 an admin reads all of the business, newest first', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app || format(list, a, ''), '5 3 2 1');
  PERFORM rehearsal.t('R2 who works in two businesses reads theirs in the first', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || gil || s || app || format(list, a, ''), '5 3');
  PERFORM rehearsal.t('R2b and in the second', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || gil || s || app || format(list, b, ''), '4');
  PERFORM rehearsal.t('R3 an employee reads only theirs', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || cora || s || app || format(list, a, ''), '2 1');
  PERFORM rehearsal.t('R4 what was charged, for an admin', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app ||
    format('SELECT concat_ws(''/'', fare_cup, charged_cup, extra_cup) FROM public.get_business_shipments(%L, p_state => ''completed'', p_employee_id => %L)', a, cora), '1185/1185/50');
  PERFORM rehearsal.t('R4 and not for an employee', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || cora || s || app ||
    format('SELECT concat_ws(''/'', fare_cup, COALESCE(charged_cup::text, ''-''), COALESCE(extra_cup::text, ''-'')) FROM public.get_business_shipments(%L, p_state => ''completed'')', a), '1185/-/-');
  PERFORM rehearsal.t('R4c nor in the detail', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || cora || s || app ||
    'SELECT concat_ws(''/'', x->>''fare_cup'', COALESCE(x->>''charged_cup'', ''-''), COALESCE(x->>''extra_cup'', ''-'')) FROM public.get_business_shipment(''99999999-0000-4000-8000-000000000001'') x', '1185/-/-');
  PERFORM rehearsal.t('R5 a stranger reads nothing', dani, 'authenticated', format(list, a, ''), 'P0001:not_business_member');
  PERFORM rehearsal.t('R5b nor TriciGo through here', eva, 'authenticated', format(list, a, ''), 'P0001:not_business_member');
  PERFORM rehearsal.t('R5c nor who left', NULL, NULL, 'SELECT rehearsal.history()' || s || left_ || 'AS ' || cora || s || app || format(list, a, ''), 'P0001:not_business_member');
  PERFORM rehearsal.t('R5d nor somebody without a session', NULL, 'anon', format(list, a, ''), '42501:permission denied for function get_business_shipments');
  PERFORM rehearsal.t('R6 by person', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app || format(list, a, format(', p_employee_id => %L', gil)), '5 3');
  PERFORM rehearsal.t('R6b by state', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app || format(list, a, ', p_state => ''completed'''), '3 1');
  PERFORM rehearsal.t('R6c by the one on its way', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app || format(list, a, ', p_state => ''active'''), '5');
  PERFORM rehearsal.t('R6d by place', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app || format(list, a, ', p_pickup_id => ''a1000000-0000-4000-8000-000000000002'''), '5');
  PERFORM rehearsal.t('R6e a state that does not exist', ana, 'authenticated', format(list, a, ', p_state => ''searching'''), 'P0001:invalid_state');
  PERFORM rehearsal.t('R7 by the day of Cuba, and not the one of UTC', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app || format(list, a, ', p_from => ''2026-12-30'', p_to => ''2026-12-30'''), '3 2');
  PERFORM rehearsal.t('R7b the day before', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app || format(list, a, ', p_to => ''2026-12-29'''), '1');
  PERFORM rehearsal.t('R8 the page is as long as asked, within reason', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app ||
    format('SELECT (SELECT count(*) FROM public.get_business_shipments(%1$L, p_limit => 2)) || ''/'' || (SELECT count(*) FROM public.get_business_shipments(%1$L, p_limit => 0))', a), '2/1');
  PERFORM rehearsal.t('R10 the next page starts where this one ended, with two of the same instant', NULL, NULL, 'SELECT rehearsal.history()' || s || 'AS ' || ana || s || app ||
    format('SELECT string_agg(right(n.ride_id::text, 1), '' '' ORDER BY n.ordinality) FROM (SELECT * FROM public.get_business_shipments(%1$L, p_limit => 2) OFFSET 1) l, LATERAL public.get_business_shipments(%1$L, p_before => l.requested_at, p_before_ride => l.ride_id) WITH ORDINALITY AS n', a), '2 1');
  PERFORM rehearsal.t('R11 a shipment whole, for who asked', NULL, NULL, taken || 'AS ' || cora || s || app ||
    format('SELECT concat_ws(''|'', x->>''state'', x->>''status'', x->>''requested_by_name'', x->>''requester_left'', x->>''pickup_name'', x->>''dropoff_address'', x->>''dropoff_lat'', x->>''dropoff_lng'', x->>''recipient_name'', x->>''recipient_phone'', x->>''description'', x->''driver''->>''name'', x->''driver''->>''phone'', x->''driver''->>''vehicle_plate'', x->>''delivery_code'' ~ ''^[0-9]{4}$'', length(x->>''share_token''), x->>''can_cancel'', x->>''can_hand_over'') FROM public.get_business_shipment(%s) x', ride),
    'active|accepted|Cora|false|Tienda|Calle 10|23.14|-82.36|Rosa|+5355550000|Caja|Fede|+5350000006|B123456|t|24|true|false');
  PERFORM rehearsal.t('R11b for the admin when who asked left', NULL, NULL, taken || left_ || 'AS ' || ana || s || app ||
    format('SELECT concat_ws(''|'', x->>''requested_by_name'', x->>''requester_left'', x->>''followed_by_name'', x->>''can_cancel'', x->>''can_hand_over'') FROM public.get_business_shipment(%s) x', ride), 'Cora|true|Ana|true|true');
  PERFORM rehearsal.t('R12 after the end, neither the code nor the phone of the driver', NULL, NULL, taken || picked || ended || 'AS ' || cora || s || app ||
    format('SELECT concat_ws(''|'', x->>''state'', x->''driver''->>''name'', COALESCE(x->''driver''->>''phone'', ''-''), COALESCE(x->>''delivery_code'', ''-''), x->>''can_cancel'') FROM public.get_business_shipment(%s) x', ride), 'completed|Fede|-|-|false');
  PERFORM rehearsal.t('R12b nor the code for a driver who works in the shop', NULL, NULL, taken || format('UPDATE public.corporate_employees SET is_active = true, role = ''admin'' WHERE user_id = %L RETURNING 1', fede) || s || 'AS ' || fede || s || app ||
    format('SELECT concat_ws(''|'', x->>''state'', COALESCE(x->>''delivery_code'', ''-'')) FROM public.get_business_shipment(%s) x', ride), 'active|-');
  PERFORM rehearsal.t('R13 not for another employee', NULL, NULL, taken || 'AS ' || gil || s || app || one, lost);
  PERFORM rehearsal.t('R13b nor for who left', NULL, NULL, taken || left_ || 'AS ' || cora || s || app || one, lost);
  PERFORM rehearsal.t('R13c nor for the admin of another business', NULL, NULL, taken || 'AS ' || dani || s || app || one, lost);
  PERFORM rehearsal.t('R13d and one that does not exist answers the same', ana, 'authenticated', 'SELECT public.get_business_shipment(gen_random_uuid())', lost);
  PERFORM rehearsal.t('R13e nor a ride of the same person that is not a shipment', NULL, NULL, format('SELECT rehearsal.own(%L, ''completed'')', cora) || s || 'SELECT set_config(''rehearsal.ride'', id::text, true) FROM public.rides' || s || 'AS ' || cora || s || app || one, lost);
  PERFORM rehearsal.t('R14 how long the search lasts', NULL, NULL, asked || 'AS ' || cora || s || app || format('SELECT (public.get_business_shipment(%s) ->> ''search_ends_at'')::timestamptz - now()', ride), '01:00:00');

  -- ── Somebody else follows it ──
  PERFORM rehearsal.t('H1 an admin hands it over and that person reads it, in the list too', NULL, NULL, taken || left_ || 'AS ' || ana || s || app || format(hand, gil) || s ||
    'AS ' || gil || s || format('SELECT (public.get_business_shipment(%s) ->> ''followed_by_name'') || ''/'' || (SELECT count(*) FROM public.get_business_shipments(%L))', ride, a), 'Gil/1');
  PERFORM rehearsal.t('H1b gets the notices', NULL, NULL, taken || left_ || 'AS ' || ana || s || format(hand, gil) || s || 'AS ' || s || quiet || 'UPDATE public.rides SET status = ''driver_en_route'' RETURNING 1' || s || sent, 'push 7 Tu conductor va en camino');
  PERFORM rehearsal.t('H1c and the admin still reads it', NULL, NULL, taken || left_ || 'AS ' || ana || s || app || format(hand, gil) || s || one, 'active');
  PERFORM rehearsal.t('H2 not while who asked is there', NULL, NULL, taken || 'AS ' || ana || s || app || format(hand, gil), 'P0001:business_requester_still_here');
  PERFORM rehearsal.t('H3 only an admin', NULL, NULL, taken || 'AS ' || cora || s || app || format(hand, gil), 'P0001:business_not_admin');
  PERFORM rehearsal.t('H3b of that business', NULL, NULL, taken || left_ || 'AS ' || dani || s || app || format(hand, gil), lost);
  PERFORM rehearsal.t('H4 to somebody who may ask for shipments', NULL, NULL, taken || left_ || format('UPDATE public.corporate_employees SET can_book = false WHERE user_id = %L RETURNING 1', gil) || s || 'AS ' || ana || s || app || format(hand, gil), 'P0001:business_booking_not_allowed');
  PERFORM rehearsal.t('H4b or another admin, and never a stranger', NULL, NULL, taken || left_ || 'AS ' || ana || s || app || format(hand, beto) || s || format(hand, dani), 'P0001:business_booking_not_allowed');
  PERFORM rehearsal.t('H5 not when it ended', NULL, NULL, taken || left_ || picked || ended || 'AS ' || ana || s || app || format(hand, gil), 'P0001:business_shipment_closed');
  PERFORM rehearsal.t('H6 if that person loses the permission, it goes back to an admin', NULL, NULL, taken || left_ || 'AS ' || ana || s || format(hand, gil) || s || 'AS ' || s || format('UPDATE public.corporate_employees SET can_book = false WHERE user_id = %L RETURNING 1', gil) || s || who, '1');
  PERFORM rehearsal.t('H7 and if who asked comes back, to them', NULL, NULL, taken || left_ || 'AS ' || ana || s || format(hand, gil) || s || 'AS ' || s || format('UPDATE public.corporate_employees SET is_active = true WHERE user_id = %L RETURNING 1', cora) || s || who, '3');
  PERFORM rehearsal.t('H8 one without a quote, as the return of a parcel, is read and handed over too', NULL, NULL, taken || left_ || 'DELETE FROM public.business_quotes WHERE ride_id IS NOT NULL RETURNING 1' || s || 'AS ' || ana || s || app || format(hand, gil) || s ||
    'AS ' || gil || s || format('SELECT (public.get_business_shipment(%s) ->> ''followed_by_name'') || ''/'' || (SELECT count(*) FROM public.get_business_shipments(%L))', ride, a), 'Gil/1');

  -- ── The link of the recipient ──
  PERFORM rehearsal.t('L1 who asked revokes it, and it opens nothing', NULL, NULL, taken || 'SELECT set_config(''rehearsal.a'', share_token, true) FROM public.rides' || s || 'AS ' || cora || s || app || link || '''revoke'')' || s ||
    'SELECT count(*) FROM public.get_public_delivery_by_token(current_setting(''rehearsal.a''))', '0');
  PERFORM rehearsal.t('L2 then makes another, different', NULL, NULL, taken || 'SELECT set_config(''rehearsal.a'', share_token, true) FROM public.rides' || s || 'AS ' || cora || s || app || link || '''revoke'')' || s ||
    format('SELECT concat_ws(''/'', x->>''result'', length(x->>''share_token''), x->>''share_token'' <> current_setting(''rehearsal.a'')) FROM public.manage_business_link(%s, ''renew'') x', ride), 'renewed/24/t');
  PERFORM rehearsal.t('L3 and sends it, three times a day', NULL, NULL, taken || quiet || 'AS ' || ana || s || app || link || '''send'')' || s || link || '''send'')' || s || link || '''send'')' || s || 'SELECT set_config(''rehearsal.a'', public.manage_business_link(' || ride || ', ''send'') ->> ''result'', true)' || s || db ||
    'SELECT current_setting(''rehearsal.a'') || ''/'' || count(*) FROM public.http_calls WHERE body->>''body'' LIKE ''%/track/share/%''', 'too_many/3');
  PERFORM rehearsal.t('L4 not another employee', NULL, NULL, taken || 'AS ' || gil || s || app || link || '''revoke'')', lost);
  PERFORM rehearsal.t('L4b nor who left', NULL, NULL, taken || left_ || 'AS ' || cora || s || app || link || '''send'')', lost);
  PERFORM rehearsal.t('L5 nothing else', NULL, NULL, taken || 'AS ' || cora || s || app || link || '''delete'')', 'P0001:invalid_action');
  PERFORM rehearsal.t('L6 a new one ten times a day', NULL, NULL, taken || 'AS ' || cora || s ||
    format('SELECT rehearsal.run(''DO $l$ BEGIN FOR i IN 1..10 LOOP PERFORM public.manage_business_link(%1$s, ''''revoke''''), public.manage_business_link(%1$s, ''''renew''''); END LOOP; END $l$'')', replace(ride, '''', '''''')) || s ||
    link || '''revoke'')' || s || format('SELECT public.manage_business_link(%s, ''renew'') ->> ''result''', ride), 'too_many');

  -- ── Canceling ──
  PERFORM rehearsal.t('C1 who asked cancels, and the money comes back', NULL, NULL, asked || 'AS ' || cora || s || app || cancel || '''searching'', ''changed_plans'')' || s || db || state || s || 'SELECT set_config(''rehearsal.a'', (' || state || '), true)' || s ||
    'SELECT current_setting(''rehearsal.a'') || '' '' || (' || money || ')', 'canceled/changed_plans/3/released 100000/0');
  PERFORM rehearsal.t('C1b once: the second time nothing moves', NULL, NULL, asked || 'AS ' || cora || s || cancel || '''searching'')' || s || 'SELECT set_config(''rehearsal.a'', public.cancel_business_shipment(' || ride || ', ''searching'')::text, true)' || s ||
    'SELECT current_setting(''rehearsal.a'') || '' '' || (' || money || ')', '{"status": "canceled", "changed": false} 100000/0');
  PERFORM rehearsal.t('C2 an admin cancels one of an employee, with any kind of account', NULL, NULL, format('UPDATE public.users SET role = ''driver'' WHERE id = %L RETURNING 1', beto) || s || asked || quiet || 'AS ' || beto || s || app || cancel || '''searching'')' || s || db ||
    'SELECT set_config(''rehearsal.a'', (' || state || '), true)' || s || 'SELECT current_setting(''rehearsal.a'') || '' '' || (' || money || ') || '' '' || rehearsal.sent()',
    'canceled/business_canceled/2/released 100000/0 push 3 El negocio canceló el envío. | sms 3 TriciGo: El negocio canceló el envío.');
  PERFORM rehearsal.t('C3 with a driver on the way: the driver knows, the offers end, and nobody loses stars', NULL, NULL, taken || 'UPDATE public.rides SET accepted_at = now() - interval ''10 minutes'' RETURNING 1' || s ||
    format('INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at) SELECT id, %L, now() + interval ''1 minute'' FROM public.rides RETURNING 1', car) || s || left_ || quiet || 'AS ' || ana || s || app || cancel || '''accepted'')' || s || db ||
    'SELECT rehearsal.sent() || '' '' || (SELECT string_agg(status, '' '') FROM public.ride_offers) || '' '' || (SELECT count(*) FROM public.cancellation_rating_events)', 'push 6 El negocio canceló el envío. superseded 0');
  PERFORM rehearsal.t('C3b a late one of who asked counts, once, as in any ride', NULL, NULL, taken || 'UPDATE public.rides SET accepted_at = now() - interval ''10 minutes'' RETURNING 1' || s || 'AS ' || cora || s || cancel || '''accepted'')' || s || cancel || '''accepted'')' || s ||
    'SELECT string_agg(right(user_id::text, 1), '' '') FROM public.cancellation_rating_events', '3');
  PERFORM rehearsal.t('C4 a driver took it while they looked: it asks again', NULL, NULL, taken || 'AS ' || ana || s || app || cancel || '''searching'')', 'P0001:business_shipment_changed');
  PERFORM rehearsal.t('C5 once picked up, no more, whatever the state says', NULL, NULL, taken || picked || 'UPDATE public.rides SET status = ''accepted'', pickup_at = NULL RETURNING 1' || s || 'AS ' || ana || s || app || cancel || '''accepted'')', 'P0001:business_picked_up');
  PERFORM rehearsal.t('C6 on the way', NULL, NULL, taken || picked || 'AS ' || cora || s || app || cancel || '''in_progress'')', 'P0001:business_picked_up');
  PERFORM rehearsal.t('C6b or ended', NULL, NULL, taken || picked || ended || 'AS ' || cora || s || app || cancel || '''completed'')', 'P0001:business_shipment_closed');
  PERFORM rehearsal.t('C7 not another employee', NULL, NULL, asked || 'AS ' || gil || s || app || cancel || '''searching'')', lost);
  PERFORM rehearsal.t('C7b nor who left', NULL, NULL, taken || left_ || 'AS ' || cora || s || app || cancel || '''accepted'')', lost);
  PERFORM rehearsal.t('C7c but yes who follows it', NULL, NULL, taken || left_ || 'AS ' || ana || s || format(hand, gil) || s || 'AS ' || gil || s || app || cancel || '''accepted'')' || s || db || state, 'canceled/business_canceled/7/released');
  PERFORM rehearsal.t('C8 and the session is still theirs afterwards', NULL, NULL, asked || 'AS ' || ana || s || cancel || '''searching'')' || s || 'SELECT right(auth.uid()::text, 1)', '1');
  PERFORM rehearsal.t('C9 what they write is one line, and short', NULL, NULL, asked || 'AS ' || ana || s || cancel || '''searching'', E'' Se\nequivocó '' || repeat(''x'', 300))' || s || 'SELECT left(cancellation_reason, 11) || length(cancellation_reason) FROM public.rides', 'Se equivocó199');

  -- ── A request without an answer ──
  PERFORM rehearsal.t('Q1 it was booked: its shipment', NULL, NULL, asked || as_cora || settle, 'booked/searching/1185/true');
  PERFORM rehearsal.t('Q2 also when it is over', NULL, NULL, taken || picked || ended || as_cora || settle, 'booked/completed/1185/true');
  PERFORM rehearsal.t('Q2b or canceled', NULL, NULL, asked || as_cora || cancel || '''searching'')' || s || settle, 'booked/canceled/1185/true');
  PERFORM rehearsal.t('Q2c and to who left the business, as a retry of the request does', NULL, NULL, taken || left_ || as_cora || settle, 'booked/accepted/1185/true');
  PERFORM rehearsal.t('Q3 it was not: it says so', NULL, NULL, as_cora || settle, 'closed');
  PERFORM rehearsal.t('Q4 and its key books nothing any more', NULL, NULL, closed || rehearsal.book(1), 'P0001:business_request_closed');
  PERFORM rehearsal.t('Q4b nor with another price', NULL, NULL, closed || replace(rehearsal.book(1), '66666666-0000-4000-8000-000000000001', '66666666-0000-4000-8000-000000000002'), 'P0001:business_request_closed');
  PERFORM rehearsal.t('Q5 asked again, the same, and it is written once', NULL, NULL, closed || closed || 'AS ' || s || 'SELECT count(*) FROM public.business_closed_requests', '1');
  PERFORM rehearsal.t('Q6 another request is another one', NULL, NULL, closed || rehearsal.book(2) || s || 'SELECT status::text FROM public.rides', 'searching');
  PERFORM rehearsal.t('Q7 of the key of another person it says what it says of none', NULL, NULL, asked || 'AS ' || gil || s || settle, 'closed');
  PERFORM rehearsal.t('Q7b and it is not closed for that person', NULL, NULL, 'AS ' || gil || s || settle || s || as_cora || rehearsal.book(1) || s || settle, 'booked/searching/1185/true');
  PERFORM rehearsal.t('Q8 a stranger reads nothing and writes nothing', NULL, NULL, asked || 'AS ' || dani || s || settle || s || 'AS ' || s || 'SELECT count(*) FROM public.business_closed_requests', '0');
  PERFORM rehearsal.t('Q9 after 30 days they go, also of people who never come back, and only those', NULL, NULL, olds || 'SELECT public.prune_business_closed_requests()' || s ||
    'SELECT string_agg(right(user_id::text, 1), '' '' ORDER BY user_id) FROM public.business_closed_requests', '7 5');
  PERFORM rehearsal.t('Q9b a few at a time, oldest first', NULL, NULL, olds || 'SELECT public.prune_business_closed_requests(1)' || s ||
    'SELECT string_agg(right(user_id::text, 1), '' '' ORDER BY user_id) FROM public.business_closed_requests', '7 3 5');
  PERFORM rehearsal.t('Q9c the job runs every hour, once', NULL, NULL, 'SELECT string_agg(schedule || '' '' || command, ''|'') FROM cron.job WHERE jobname = ''prune-business-closed-requests''', '47 * * * * SELECT public.prune_business_closed_requests();');
  PERFORM rehearsal.t('Q9d and when it cannot, it fails', NULL, NULL, olds ||
    'SELECT rehearsal.run(''CREATE FUNCTION pg_temp.no() RETURNS trigger LANGUAGE plpgsql AS $n$ BEGIN RAISE EXCEPTION ''''no''''; END $n$; CREATE TRIGGER a_no BEFORE DELETE ON public.business_closed_requests FOR EACH ROW EXECUTE FUNCTION pg_temp.no()'')' || s ||
    'SELECT rehearsal.error(''SELECT public.prune_business_closed_requests()'')', 'no');
  PERFORM rehearsal.t('Q10 the app may call it', cora, 'authenticated', format('SELECT public.settle_business_request(%L, gen_random_uuid()) ->> ''result''', a), 'closed');
  PERFORM rehearsal.t('Q10b not without a session', NULL, 'anon', format('SELECT public.settle_business_request(%L, gen_random_uuid())', a), '42501:permission denied for function settle_business_request');
  PERFORM rehearsal.t('Q10c nor read the table', cora, 'authenticated', 'SELECT count(*) FROM public.business_closed_requests', '42501:permission denied for table business_closed_requests');
  PERFORM rehearsal.t('Q11 nor without a key', cora, 'authenticated', format('SELECT public.settle_business_request(%L, NULL)', a), 'P0001:request_key_required');

  -- ── The search ──
  PERFORM rehearsal.t('S1 with the page closed it goes on, and the one of a passenger does not', NULL, NULL, asked || 'UPDATE public.rides SET searching_seen_at = now() - interval ''1 hour'' RETURNING 1' || s || format('SELECT rehearsal.own(%L, ''searching'')', dani) || s ||
    'SELECT public.cleanup_orphan_searching_rides()' || s || 'SELECT string_agg(right(customer_id::text, 1) || '' '' || status, '' '' ORDER BY customer_id) FROM public.rides', '3 searching 4 canceled');
  PERFORM rehearsal.t('S2 before its time it goes on', NULL, NULL, asked || format(old, 59) || expire, '0');
  PERFORM rehearsal.t('S3 then it ends, the money comes back and the shop knows why', NULL, NULL, asked || format(old, 61) || quiet || expire || s || 'SELECT set_config(''rehearsal.a'', (' || state || '), true)' || s || 'SELECT current_setting(''rehearsal.a'') || '' '' || (' || money || ') || '' '' || rehearsal.sent()',
    'canceled/business_search_expired/released 100000/0 push 3 Ningún conductor tomó el envío y dejamos de buscar. Lo reservado volvió al negocio. | sms 3 TriciGo: Ningún conductor tomó el envío y dejamos de buscar. Lo reservado volvió al negocio.');
  PERFORM rehearsal.t('S4 not while support helps', NULL, NULL, asked || format(old, 61) || 'INSERT INTO public.ride_assist (ride_id, help_requested_at) SELECT id, now() FROM public.rides RETURNING 1' || s || expire, '0');
  PERFORM rehearsal.t('S5 nor with an offer on a screen', NULL, NULL, asked || format(old, 61) || format('INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at) SELECT id, %L, now() + interval ''1 minute'' FROM public.rides RETURNING 1', car) || s || expire, '0');
  PERFORM rehearsal.t('S6 the time starts again when a driver leaves it', NULL, NULL, taken || format(old, 120) || 'UPDATE public.rides SET status = ''searching'', driver_id = NULL RETURNING 1' || s || expire, '0');
  PERFORM rehearsal.t('S7 the time is a setting', NULL, NULL, asked || format(old, 31) || 'UPDATE public.platform_config SET value = ''30'' WHERE key = ''business_search_minutes'' RETURNING 1' || s || expire, '1');
  PERFORM rehearsal.t('S7b and never less than ten minutes', NULL, NULL, asked || format(old, 9) || 'UPDATE public.platform_config SET value = ''0'' WHERE key = ''business_search_minutes'' RETURNING 1' || s || expire, '0');
  PERFORM rehearsal.t('S8 when none can be ended, the job fails and somebody knows', NULL, NULL, asked || format(old, 61) ||
    'SELECT rehearsal.run(''CREATE FUNCTION pg_temp.no() RETURNS trigger LANGUAGE plpgsql AS $n$ BEGIN RAISE EXCEPTION ''''no''''; END $n$; CREATE TRIGGER a_no BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION pg_temp.no()'')' || s ||
    'SELECT left(rehearsal.error(''SELECT public.expire_business_searches()''), 51)', 'expire_business_searches: none of 1 could be ended;');
  PERFORM rehearsal.t('S9 the job runs every minute, once', NULL, NULL, 'SELECT string_agg(schedule || '' '' || command, ''|'') FROM cron.job WHERE jobname = ''expire-business-searches''', '* * * * * SELECT public.expire_business_searches();');
END
$tests$;
