-- Checks of the rehearsal of 00704. Each case moves a ride through the real triggers and reads the
-- SMS and emails they queued (net._calls, the stub of net.http_post). Each case has its own rider,
-- with one trusted contact by SMS and one by email, so every message can be told apart.
-- Without the migration the delivery (D) cases get the ride copy, the contacts hear about a
-- delivery the sender is not on, and run.sh none fails; with it they pass. The aboard (A) cases
-- show that a sender riding along still gets the safety messages, and the kept (K) cases that
-- passenger rides and the other delivery SMS keep their text.
CREATE TEMP TABLE _case (name text PRIMARY KEY, ride uuid NOT NULL);

-- p_accompanies: NULL makes a delivery without its delivery_details row.
CREATE OR REPLACE FUNCTION pg_temp.new_case(p_name text, p_mode text, p_status text, p_accompanies boolean,
  p_driver uuid DEFAULT NULL, p_ride uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE
  v_rider uuid := gen_random_uuid();
  v_ride uuid := COALESCE(p_ride, gen_random_uuid());
BEGIN
  INSERT INTO public.users (id, full_name, phone) VALUES (v_rider, 'María Pérez', '+5355550111');
  INSERT INTO public.trusted_contacts (user_id, name, phone, email) VALUES
    (v_rider, 'Ana Gómez', '55550122', NULL),
    (v_rider, 'Luis Díaz', '55550133', lower(p_name) || '@contact.test');
  INSERT INTO public.rides (id, customer_id, driver_id, status, ride_mode, share_token)
  VALUES (v_ride, v_rider, p_driver, p_status::public.ride_status, p_mode, 'tok-' || lower(p_name));
  IF p_mode = 'cargo' AND p_accompanies IS NOT NULL THEN
    INSERT INTO public.delivery_details (ride_id, client_accompanies) VALUES (v_ride, p_accompanies);
  END IF;
  INSERT INTO _case (name, ride) VALUES (p_name, v_ride);
  RETURN v_ride;
END
$f$;

-- The body of the last SMS of an event type for the case, and how many there were.
CREATE OR REPLACE FUNCTION pg_temp.sms(p_name text, p_event text) RETURNS text LANGUAGE sql AS $f$
  SELECT c.body->>'body' FROM net._calls c JOIN _case k ON c.body->>'ride_id' = k.ride::text
  WHERE k.name = p_name AND c.body->>'event_type' = p_event AND c.url LIKE '%/send-sms'
  ORDER BY c.id DESC LIMIT 1
$f$;
CREATE OR REPLACE FUNCTION pg_temp.sms_count(p_name text, p_event text) RETURNS text LANGUAGE sql AS $f$
  SELECT count(*)::text FROM net._calls c JOIN _case k ON c.body->>'ride_id' = k.ride::text
  WHERE k.name = p_name AND c.body->>'event_type' = p_event AND c.url LIKE '%/send-sms'
$f$;

-- The emails to the case's contact, as 'template | rider_name' (one per line).
CREATE OR REPLACE FUNCTION pg_temp.emails(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT COALESCE(string_agg((c.body->>'template') || ' | ' || (c.body->'data'->>'rider_name'), E'\n' ORDER BY c.id), '')
  FROM net._calls c WHERE c.url LIKE '%/send-email' AND c.body->>'recipient_email' = lower(p_name) || '@contact.test'
$f$;

CREATE OR REPLACE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END
$f$;

-- 1) The cases, in one transaction.
DO $cases$
DECLARE
  v_ride uuid;
  c_driver constant uuid := '00000000-0000-0000-0000-0000000000d1';
BEGIN
  -- The driver's user (get_driver_user_id returns a1 for any driver), for K4.
  INSERT INTO public.users (id, full_name, phone) VALUES ('00000000-0000-0000-0000-0000000000a1', 'Carlos Hernández', '+5355550101');

  -- D1: a delivery the sender is not on completes.
  v_ride := pg_temp.new_case('D1', 'cargo', 'arrived_at_destination', false, c_driver);
  UPDATE public.rides SET status = 'completed' WHERE id = v_ride;
  -- D2: a driver accepts a delivery the sender is not on.
  v_ride := pg_temp.new_case('D2', 'cargo', 'searching', false);
  UPDATE public.rides SET status = 'accepted', driver_id = c_driver WHERE id = v_ride;
  -- D3, D4: a delivery without its delivery_details row completes, and is accepted.
  v_ride := pg_temp.new_case('D3', 'cargo', 'arrived_at_destination', NULL, c_driver);
  UPDATE public.rides SET status = 'completed' WHERE id = v_ride;
  v_ride := pg_temp.new_case('D4', 'cargo', 'searching', NULL);
  UPDATE public.rides SET status = 'accepted', driver_id = c_driver WHERE id = v_ride;

  -- A1, A2: a delivery the sender rides along with is accepted, and completes.
  v_ride := pg_temp.new_case('A1', 'cargo', 'searching', true);
  UPDATE public.rides SET status = 'accepted', driver_id = c_driver WHERE id = v_ride;
  v_ride := pg_temp.new_case('A2', 'cargo', 'arrived_at_destination', true, c_driver);
  UPDATE public.rides SET status = 'completed' WHERE id = v_ride;

  -- K1, K2: a passenger ride completes, and is accepted.
  v_ride := pg_temp.new_case('K1', 'passenger', 'arrived_at_destination', NULL, c_driver);
  UPDATE public.rides SET status = 'completed' WHERE id = v_ride;
  v_ride := pg_temp.new_case('K2', 'passenger', 'searching', NULL);
  UPDATE public.rides SET status = 'accepted', driver_id = c_driver WHERE id = v_ride;
  -- K3: the driver cancels a delivery. K4: the sender cancels it. K5: the driver reaches the pickup.
  v_ride := pg_temp.new_case('K3', 'cargo', 'accepted', false, c_driver);
  UPDATE public.rides SET status = 'canceled', canceled_by = c_driver WHERE id = v_ride;
  v_ride := pg_temp.new_case('K4', 'cargo', 'accepted', false, c_driver);
  UPDATE public.rides SET status = 'canceled', canceled_by = customer_id WHERE id = v_ride;
  v_ride := pg_temp.new_case('K5', 'cargo', 'driver_en_route', false, c_driver);
  UPDATE public.rides SET status = 'arrived_at_pickup' WHERE id = v_ride;
  -- K6: a step driver_finish_ride walks through sends no SMS (00694), also on a delivery.
  v_ride := pg_temp.new_case('K6', 'cargo', 'driver_en_route', false, c_driver);
  PERFORM set_config('app.ride_finish_walk', '1', true);
  UPDATE public.rides SET status = 'arrived_at_pickup' WHERE id = v_ride;
  PERFORM set_config('app.ride_finish_walk', '', true);

  -- G1: a ride a client completes (below, as authenticated), so the triggers run without
  -- EXECUTE on their functions.
  PERFORM pg_temp.new_case('G1', 'passenger', 'arrived_at_destination', NULL, c_driver,
    '00000000-0000-0000-0000-00000000e701');
END
$cases$;

SET ROLE authenticated;
UPDATE public.rides SET status = 'completed' WHERE id = '00000000-0000-0000-0000-00000000e701';
RESET ROLE;

-- 2) The checks.
DO $checks$
DECLARE
  c_done constant text := '✅ María P. llegó a su destino de forma segura. — TriciGo';
BEGIN
  PERFORM pg_temp.expect('D1 delivery completed, sender SMS', pg_temp.sms('D1', 'completed'), 'TriciGo: Tu paquete fue entregado. Gracias!');
  PERFORM pg_temp.expect('D1 delivery completed, no contact SMS', pg_temp.sms_count('D1', 'trip_completed_safe'), '0');
  PERFORM pg_temp.expect('D1 delivery completed, no contact email', pg_temp.emails('D1'), '');
  PERFORM pg_temp.expect('D2 delivery accepted, no contact SMS', pg_temp.sms_count('D2', 'trusted_contact_share'), '0');
  PERFORM pg_temp.expect('D2 delivery accepted, no contact email', pg_temp.emails('D2'), '');
  PERFORM pg_temp.expect('D3 delivery without details completed, sender SMS', pg_temp.sms('D3', 'completed'), 'TriciGo: Tu paquete fue entregado. Gracias!');
  PERFORM pg_temp.expect('D3 delivery without details completed, no contact SMS', pg_temp.sms_count('D3', 'trip_completed_safe'), '0');
  PERFORM pg_temp.expect('D3 delivery without details completed, no contact email', pg_temp.emails('D3'), '');
  PERFORM pg_temp.expect('D4 delivery without details accepted, no contact SMS', pg_temp.sms_count('D4', 'trusted_contact_share'), '0');
  PERFORM pg_temp.expect('D4 delivery without details accepted, no contact email', pg_temp.emails('D4'), '');

  PERFORM pg_temp.expect('A1 sender aboard, accepted, contact SMS', pg_temp.sms('A1', 'trusted_contact_share'),
    'María P. ha iniciado un viaje con TriciGo. Sigue en tiempo real: https://tricigo.com/track/share/tok-a1');
  PERFORM pg_temp.expect('A1 sender aboard, accepted, contact email', pg_temp.emails('A1'), 'trusted_contact_ride_started | María P.');
  PERFORM pg_temp.expect('A2 sender aboard, completed, contact SMS', pg_temp.sms('A2', 'trip_completed_safe'), c_done);
  PERFORM pg_temp.expect('A2 sender aboard, completed, contact email', pg_temp.emails('A2'), 'trusted_contact_ride_completed | María P.');
  PERFORM pg_temp.expect('A2 sender aboard, completed, sender SMS', pg_temp.sms('A2', 'completed'), 'TriciGo: Tu paquete fue entregado. Gracias!');

  PERFORM pg_temp.expect('K1 ride completed, rider SMS', pg_temp.sms('K1', 'completed'), 'TriciGo: Viaje completado. Gracias!');
  PERFORM pg_temp.expect('K1 ride completed, contact SMS', pg_temp.sms('K1', 'trip_completed_safe'), c_done);
  PERFORM pg_temp.expect('K1 ride completed, contact email', pg_temp.emails('K1'), 'trusted_contact_ride_completed | María P.');
  PERFORM pg_temp.expect('K2 ride accepted, rider SMS', pg_temp.sms('K2', 'accepted'), 'TriciGo: Un conductor acepto tu viaje.');
  PERFORM pg_temp.expect('K2 ride accepted, contact SMS', pg_temp.sms('K2', 'trusted_contact_share'),
    'María P. ha iniciado un viaje con TriciGo. Sigue en tiempo real: https://tricigo.com/track/share/tok-k2');
  PERFORM pg_temp.expect('K2 ride accepted, contact email', pg_temp.emails('K2'), 'trusted_contact_ride_started | María P.');
  PERFORM pg_temp.expect('K2b delivery accepted, sender SMS keeps its text', pg_temp.sms('D2', 'accepted'), 'TriciGo: Un conductor acepto tu viaje.');
  PERFORM pg_temp.expect('K3 delivery canceled by the driver', pg_temp.sms('K3', 'canceled_by_driver'), 'TriciGo: Tu viaje fue cancelado.');
  PERFORM pg_temp.expect('K4 delivery canceled by the sender, driver SMS', pg_temp.sms('K4', 'canceled_by_rider'), 'TriciGo: El pasajero cancelo el viaje.');
  PERFORM pg_temp.expect('K5 delivery at the pickup', pg_temp.sms('K5', 'arrived_at_pickup'), 'TriciGo: Tu conductor llego al punto de recogida.');
  PERFORM pg_temp.expect('K6 a walked step sends no SMS', pg_temp.sms_count('K6', 'arrived_at_pickup'), '0');
  -- One SMS to the sender per event: the delivery copy adds none.
  PERFORM pg_temp.expect('K7 one sender SMS for a completed delivery', pg_temp.sms_count('D1', 'completed'), '1');

  PERFORM pg_temp.expect('G1 a client completion still sends the rider SMS', pg_temp.sms('G1', 'completed'), 'TriciGo: Viaje completado. Gracias!');
  PERFORM pg_temp.expect('G1 a client completion still sends the contact SMS', pg_temp.sms('G1', 'trip_completed_safe'), c_done);
  PERFORM pg_temp.expect('G2 no client may execute the completion contacts function',
    (has_function_privilege('anon', 'public.notify_trusted_contacts_on_complete()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_trusted_contacts_on_complete()', 'EXECUTE'))::text, 'false');
END
$checks$;
