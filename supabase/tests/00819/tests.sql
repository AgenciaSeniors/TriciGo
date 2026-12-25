-- Checks of the rehearsal of 00819. The rides move through the real triggers, and every SMS they
-- queue is a row of net._calls (the stub of net.http_post). A text goes out in UCS-2: 70 characters
-- in one part, 67 per part when it is split. Every character used here is one UCS-2 unit, so
-- length() counts them.
BEGIN;

CREATE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END
$f$;

-- A rider with one trusted contact, and a ride still searching.
CREATE FUNCTION pg_temp.new_ride(p_name text, p_mode text DEFAULT 'passenger', p_otp text DEFAULT '0420',
                                 p_contact text DEFAULT '+5355550101') RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE
  v_rider uuid := gen_random_uuid();
  v_ride uuid;
BEGIN
  INSERT INTO public.users (id, phone, full_name) VALUES (v_rider, '+5355550122', p_name);
  INSERT INTO public.trusted_contacts (user_id, name, phone) VALUES (v_rider, 'Ana Gómez', p_contact);
  INSERT INTO public.rides (customer_id, driver_id, ride_mode) VALUES (v_rider, gen_random_uuid(), p_mode) RETURNING id INTO v_ride;
  IF p_mode = 'cargo' THEN
    INSERT INTO public.delivery_details (ride_id, recipient_phone, recipient_name, delivery_otp)
    VALUES (v_ride, '+5355550133', 'https://evil.test Rosa', p_otp);
  END IF;
  RETURN v_ride;
END
$f$;
CREATE FUNCTION pg_temp.move(p_ride uuid, p_status text, p_by uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$
  UPDATE public.rides SET status = p_status::public.ride_status, canceled_by = p_by WHERE id = p_ride
$f$;
CREATE FUNCTION pg_temp.sms(p_ride uuid, p_event text) RETURNS text LANGUAGE sql AS $f$
  SELECT string_agg(body->>'body', ' | ' ORDER BY id) FROM net._calls
  WHERE url LIKE '%/send-sms' AND body->>'ride_id' = p_ride::text AND body->>'event_type' = p_event
$f$;
CREATE FUNCTION pg_temp.sos(p_name text, p_linked boolean) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  v_ride uuid := pg_temp.new_ride(p_name);
  v_incident uuid;
BEGIN
  INSERT INTO public.incident_reports (type, reported_by, ride_id)
  SELECT 'sos', customer_id, CASE WHEN p_linked THEN id END FROM public.rides WHERE id = v_ride
  RETURNING id INTO v_incident;
  RETURN (SELECT string_agg(body->>'body', ' | ') FROM net._calls WHERE body->>'incident_id' = v_incident::text);
END
$f$;
CREATE FUNCTION pg_temp.parts(p_body text) RETURNS text LANGUAGE sql AS $f$
  SELECT CASE WHEN length(p_body) <= 70 THEN 1 ELSE ceil(length(p_body) / 67.0) END::int::text
$f$;

DO $cases$
DECLARE
  c_url constant text := 'https://tricigo.com/track/share/' || repeat('ab', 12);
  v_ride uuid;
  v_body text;
  v_name text;
  v_before bigint;
BEGIN
  -- S: the status SMS, one part each.
  v_ride := pg_temp.new_ride('María Pérez');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('S1 accepted', pg_temp.sms(v_ride, 'accepted'), 'TriciGo: Un conductor aceptó tu viaje.');
  PERFORM pg_temp.move(v_ride, 'arrived_at_pickup');
  PERFORM pg_temp.expect('S2 at the pickup', pg_temp.sms(v_ride, 'arrived_at_pickup'), 'TriciGo: Tu conductor llegó al punto de recogida.');
  PERFORM pg_temp.move(v_ride, 'completed');
  PERFORM pg_temp.expect('S3 completed', pg_temp.sms(v_ride, 'completed'), 'TriciGo: Viaje completado. ¡Gracias!');

  -- T: the trusted contact of that ride.
  PERFORM pg_temp.expect('T1 the contact hears that the ride is on', pg_temp.sms(v_ride, 'trusted_contact_share'),
    'María P. pidió un viaje con TriciGo. Síguelo en tiempo real: ' || c_url);
  PERFORM pg_temp.expect('T2 and that it ended, as before', pg_temp.sms(v_ride, 'trip_completed_safe'),
    '✅ María P. llegó a su destino de forma segura. — TriciGo');

  v_ride := pg_temp.new_ride('María Pérez');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.move(v_ride, 'canceled', (SELECT customer_id FROM public.rides WHERE id = v_ride));
  PERFORM pg_temp.expect('S4 the rider cancels: the driver hears', pg_temp.sms(v_ride, 'canceled_by_rider'), 'TriciGo: El pasajero canceló el viaje.');
  v_ride := pg_temp.new_ride('María Pérez');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.move(v_ride, 'canceled', '00000000-0000-0000-0000-0000000000a1');
  PERFORM pg_temp.expect('S5 somebody else cancels: the rider hears', pg_temp.sms(v_ride, 'canceled_by_driver'), 'TriciGo: Tu viaje fue cancelado.');

  -- R: who receives a package.
  v_ride := pg_temp.new_ride('Yusimí Pérez', 'cargo');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('R1 who sends it, the link and the code', pg_temp.sms(v_ride, 'delivery_recipient_notify'),
    'TriciGo: Yusimí te envía un paquete. Síguelo: ' || c_url || ' Código para recibirlo: 0420');
  PERFORM pg_temp.move(v_ride, 'completed');
  PERFORM pg_temp.expect('S6 a delivery completed', pg_temp.sms(v_ride, 'completed'), 'TriciGo: Tu paquete fue entregado. ¡Gracias!');
  UPDATE public.rides SET status = 'searching' WHERE id = v_ride;
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('R2 only once, also when the ride finds another driver',
    (SELECT count(*)::text FROM net._calls WHERE body->>'ride_id' = v_ride::text AND body->>'event_type' = 'delivery_recipient_notify'), '1');
  v_ride := pg_temp.new_ride(NULL, 'cargo', NULL);
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('R3 no name and no code', pg_temp.sms(v_ride, 'delivery_recipient_notify'),
    'TriciGo: Alguien te envía un paquete. Síguelo: ' || c_url);
  v_ride := pg_temp.new_ride('Rosa Díaz', 'cargo');
  UPDATE public.users SET is_test = true WHERE id = (SELECT customer_id FROM public.rides WHERE id = v_ride);
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('R4 a test account still texts no recipient', pg_temp.sms(v_ride, 'delivery_recipient_notify'), NULL);
  PERFORM pg_temp.expect('R5 and leaves its trace', (SELECT outcome FROM public.rpc_attempt_log WHERE target_id = v_ride), 'skipped_test_sender');

  -- E: the SOS.
  PERFORM pg_temp.expect('E1 an SOS on a ride', pg_temp.sos('María Pérez', true),
    'ALERTA SOS · TriciGo: María P. necesita ayuda. Su viaje: ' || c_url || ' Policía: 106');
  PERFORM pg_temp.expect('E2 an SOS without a ride', pg_temp.sos('María Pérez', false), 'ALERTA SOS · TriciGo: María P. necesita ayuda. Policía: 106');
  PERFORM pg_temp.expect('E3 without a name', pg_temp.sos(NULL, true),
    'ALERTA SOS · TriciGo: Un contacto tuyo necesita ayuda. Su viaje: ' || c_url || ' Policía: 106');

  -- P: how many parts each one takes, with names up to the longest that is common here.
  PERFORM pg_temp.expect('P1 every status SMS is one part: ' || (body->>'body'), pg_temp.parts(body->>'body'), '1')
  FROM net._calls WHERE body->>'event_type' IN ('accepted', 'arrived_at_pickup', 'completed', 'canceled_by_rider', 'canceled_by_driver');
  FOREACH v_name IN ARRAY ARRAY['Eva Ruiz', 'Yusimí Pérez', 'Concepción Alba', NULL] LOOP
    v_ride := pg_temp.new_ride(v_name, 'cargo');
    PERFORM pg_temp.move(v_ride, 'accepted');
    v_body := pg_temp.sms(v_ride, 'delivery_recipient_notify');
    PERFORM pg_temp.expect('P2 the package SMS is two parts: ' || v_body, pg_temp.parts(v_body), '2');
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['Eva Ruiz', 'Yusimí Pérez', 'Maximiliano Gil', NULL] LOOP
    v_body := pg_temp.sos(v_name, true);
    PERFORM pg_temp.expect('P3 the SOS is two parts: ' || v_body, pg_temp.parts(v_body), '2');
    v_body := pg_temp.sos(v_name, false);
    PERFORM pg_temp.expect('P4 without a ride it is one: ' || v_body, pg_temp.parts(v_body), '1');
  END LOOP;
  -- The longest name _third_party_person_name gives (20 letters and an initial).
  v_ride := pg_temp.new_ride(repeat('a', 30) || ' Pérez');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('P5 the contact SMS is two parts with any name', pg_temp.parts(pg_temp.sms(v_ride, 'trusted_contact_share')), '2');

  -- K: what the patch must not change.
  INSERT INTO public.rate_limits (key, window_start, count)
  VALUES ('trusted-contact-sms:abroad', to_timestamp(floor(extract(epoch FROM now()) / 86400) * 86400), 20);
  v_ride := pg_temp.new_ride('María Pérez', p_contact => '+34612345678');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('K1 the cap abroad still holds the contact SMS back', pg_temp.sms(v_ride, 'trusted_contact_share'), NULL);
  PERFORM pg_temp.expect('K2 no client executes the five functions, service_role does',
    (SELECT string_agg(DISTINCT p.proacl::text, ' ') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'notify\_%'),
    '{postgres=X/postgres,service_role=X/postgres}');

  -- F: with the SMS broken, the ride moves on and the SOS is stored.
  CREATE OR REPLACE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint LANGUAGE plpgsql AS $b$
  BEGIN RAISE EXCEPTION 'pg_net is down'; END $b$;
  v_ride := pg_temp.new_ride('María Pérez');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.move(v_ride, 'canceled', (SELECT customer_id FROM public.rides WHERE id = v_ride));
  PERFORM pg_temp.expect('F1 a ride is accepted and canceled', (SELECT status::text FROM public.rides WHERE id = v_ride), 'canceled');
  v_ride := pg_temp.new_ride('María Pérez', 'cargo');
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.move(v_ride, 'completed');
  PERFORM pg_temp.expect('F2 a delivery ends', (SELECT status::text FROM public.rides WHERE id = v_ride), 'completed');
  SELECT count(*) INTO v_before FROM public.incident_reports;
  PERFORM pg_temp.expect('F3 an SOS sends nothing', pg_temp.sos('María Pérez', true), NULL);
  PERFORM pg_temp.expect('F3 and is stored', ((SELECT count(*) FROM public.incident_reports) - v_before)::text, '1');
END
$cases$;
COMMIT;
