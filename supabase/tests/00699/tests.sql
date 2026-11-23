-- Checks of the rehearsal of 00699. Each case moves a ride through the real trigger and reads the
-- push it queued (net._calls, the stub of net.http_post). Without the migration the "amount" (A)
-- cases get 'Pago: $2.974 CUP. ...' and run.sh none fails; with it they pass, and the "kept" (K)
-- cases show that nothing else changed.
CREATE OR REPLACE FUNCTION pg_temp.complete(p_fare integer, p_method text, p_driver uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_ride uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method)
  VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', p_driver, 'in_progress', p_method::public.payment_method);
  UPDATE public.rides SET status = 'completed', final_fare_cup = p_fare WHERE id = v_ride;
  RETURN v_ride;
END
$f$;

CREATE OR REPLACE FUNCTION pg_temp.rider_body(p_ride uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT body->>'body' FROM net._calls
  WHERE body->>'user_id' = '00000000-0000-0000-0000-0000000000c1' AND body->'data'->>'ride_id' = p_ride::text
  ORDER BY id DESC LIMIT 1
$f$;

CREATE OR REPLACE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END
$f$;

DO $t$
DECLARE
  c_thanks constant text := '. ¡Gracias por viajar con TriciGo!';
  v_ride uuid;
  v_data jsonb;
  v_calls int;
BEGIN
  -- A1: a ride paid with TriciCoin says TRC, with a comma for thousands and no dollar sign.
  v_ride := pg_temp.complete(2974, 'tricicoin');
  PERFORM pg_temp.expect('A1 TriciCoin ride', pg_temp.rider_body(v_ride), 'Pago: 2,974 TRC' || c_thanks);

  -- A2: a cash ride says CUP.
  v_ride := pg_temp.complete(2974, 'cash');
  PERFORM pg_temp.expect('A2 cash ride', pg_temp.rider_body(v_ride), 'Pago: 2,974 CUP' || c_thanks);

  -- A3: a ride completed as mixed says CUP, with every separator.
  v_ride := pg_temp.complete(1234567, 'mixed');
  PERFORM pg_temp.expect('A3 mixed ride, millions', pg_temp.rider_body(v_ride), 'Pago: 1,234,567 CUP' || c_thanks);

  -- A4: under a thousand there is no separator.
  v_ride := pg_temp.complete(500, 'tricicoin');
  PERFORM pg_temp.expect('A4 under a thousand', pg_temp.rider_body(v_ride), 'Pago: 500 TRC' || c_thanks);

  -- A5: a ride without a payment method reads as cash, as the data payload does.
  v_ride := pg_temp.complete(1000, NULL);
  PERFORM pg_temp.expect('A5 no payment method', pg_temp.rider_body(v_ride), 'Pago: 1,000 CUP' || c_thanks);

  -- K1: a ride with no fare keeps its text.
  v_ride := pg_temp.complete(0, 'cash');
  PERFORM pg_temp.expect('K1 no fare', pg_temp.rider_body(v_ride), 'Tu viaje ha terminado. ¡Gracias!');

  -- K2: the data payload keeps the fare and the method.
  v_ride := pg_temp.complete(2974, 'tricicoin');
  SELECT body->'data' INTO v_data FROM net._calls
  WHERE body->>'user_id' = '00000000-0000-0000-0000-0000000000c1' AND body->'data'->>'ride_id' = v_ride::text;
  PERFORM pg_temp.expect('K2 data payload', v_data::text,
    jsonb_build_object('type', 'ride', 'ride_id', v_ride::text, 'status', 'completed',
                       'final_fare_cup', 2974, 'payment_method', 'tricicoin')::text);

  -- K3: the driver still gets his own push.
  v_ride := pg_temp.complete(2974, 'cash', '00000000-0000-0000-0000-0000000000d1');
  SELECT count(*) INTO v_calls FROM net._calls WHERE body->'data'->>'ride_id' = v_ride::text;
  PERFORM pg_temp.expect('K3 rider and driver pushes', v_calls::text, '2');
  PERFORM pg_temp.expect('K3 driver push text',
    (SELECT body->>'body' FROM net._calls WHERE body->'data'->>'ride_id' = v_ride::text
       AND body->>'user_id' = '00000000-0000-0000-0000-0000000000a1'),
    'Viaje completado. ¡Revisa tus ganancias!');

  -- K4: the other statuses keep their text.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, status, payment_method) VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', 'searching', 'cash');
  UPDATE public.rides SET status = 'accepted' WHERE id = v_ride;
  PERFORM pg_temp.expect('K4 accepted', pg_temp.rider_body(v_ride), 'Un conductor aceptó tu viaje');

  -- K6: the known gap of the header. A TriciCoin ride the wallet does not cover is completed as
  -- tricicoin and turned mixed afterwards (complete_ride_and_pay, 00637): one push, sent at the
  -- completion, with TRC.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, status, payment_method) VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', 'in_progress', 'tricicoin');
  UPDATE public.rides SET status = 'completed', final_fare_cup = 2974 WHERE id = v_ride;
  UPDATE public.rides SET payment_method = 'mixed' WHERE id = v_ride;
  SELECT count(*) INTO v_calls FROM net._calls WHERE body->'data'->>'ride_id' = v_ride::text;
  PERFORM pg_temp.expect('K6 one push for a shortfall ride', v_calls::text, '1');
  PERFORM pg_temp.expect('K6 shortfall ride keeps TRC', pg_temp.rider_body(v_ride), 'Pago: 2,974 TRC' || c_thanks);

  -- K5: a step that driver_finish_ride walks through sends nothing (00694).
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, status, payment_method) VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', 'accepted', 'cash');
  PERFORM set_config('app.ride_finish_walk', '1', true);
  UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;
  PERFORM set_config('app.ride_finish_walk', '', true);
  SELECT count(*) INTO v_calls FROM net._calls WHERE body->'data'->>'ride_id' = v_ride::text;
  PERFORM pg_temp.expect('K5 walked step', v_calls::text, '0');
END
$t$;
