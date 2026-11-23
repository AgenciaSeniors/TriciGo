-- Checks of the rehearsal of 00699. Each case moves a ride through the real triggers and reads the
-- pushes they queued (net._calls, the stub of net.http_post). The "completed" pushes go out when
-- the transaction commits, so the cases run in one statement (one transaction) and are checked
-- in the next. Without the migration the "amount" (A) cases get 'Pago: $2.974 CUP. ...' and
-- run.sh none fails; with it they pass, and the "kept" (K) cases show that nothing else changed.
CREATE TEMP TABLE _case (name text PRIMARY KEY, ride uuid NOT NULL, pending int);

CREATE OR REPLACE FUNCTION pg_temp.complete(p_name text, p_fare integer, p_method text, p_driver uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_ride uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method)
  VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', p_driver, 'in_progress', p_method::public.payment_method);
  UPDATE public.rides SET status = 'completed', final_fare_cup = p_fare WHERE id = v_ride;
  INSERT INTO _case (name, ride) VALUES (p_name, v_ride);
  RETURN v_ride;
END
$f$;

CREATE OR REPLACE FUNCTION pg_temp.pushes(p_ride uuid) RETURNS int LANGUAGE sql AS $f$
  SELECT count(*)::int FROM net._calls WHERE body->'data'->>'ride_id' = p_ride::text
$f$;

CREATE OR REPLACE FUNCTION pg_temp.rider_body(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT c.body->>'body' FROM net._calls c JOIN _case k ON c.body->'data'->>'ride_id' = k.ride::text
  WHERE k.name = p_name AND c.body->>'user_id' = '00000000-0000-0000-0000-0000000000c1'
  ORDER BY c.id DESC LIMIT 1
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
BEGIN
  PERFORM pg_temp.complete('A1', 2974, 'tricicoin');
  PERFORM pg_temp.complete('A2', 2974, 'cash');
  PERFORM pg_temp.complete('A3', 1234567, 'mixed');
  PERFORM pg_temp.complete('A4', 500, 'tricicoin');
  PERFORM pg_temp.complete('A5', 1000, NULL);
  PERFORM pg_temp.complete('K1', 0, 'cash');
  PERFORM pg_temp.complete('K2', 2974, 'tricicoin');
  PERFORM pg_temp.complete('K3', 2974, 'cash', '00000000-0000-0000-0000-0000000000d1');

  -- A6: a TriciCoin ride the wallet does not cover is completed as tricicoin and turned mixed by a
  -- later UPDATE of the same transaction (complete_ride_and_pay, 00637). Its pushes read the
  -- method at the commit. K7: nothing is queued at the completion itself.
  v_ride := pg_temp.complete('A6', 2974, 'tricicoin', '00000000-0000-0000-0000-0000000000d1');
  UPDATE _case SET pending = pg_temp.pushes(v_ride) WHERE name = 'A6';
  UPDATE public.rides SET payment_method = 'mixed' WHERE id = v_ride;

  -- K4: the other statuses keep their text and go out at once.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, status, payment_method)
  VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', 'searching', 'cash');
  UPDATE public.rides SET status = 'accepted' WHERE id = v_ride;
  INSERT INTO _case (name, ride, pending) VALUES ('K4', v_ride, pg_temp.pushes(v_ride));

  -- K5: a step that driver_finish_ride walks through sends nothing (00694).
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, status, payment_method)
  VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', 'accepted', 'cash');
  PERFORM set_config('app.ride_finish_walk', '1', true);
  UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;
  PERFORM set_config('app.ride_finish_walk', '', true);
  INSERT INTO _case (name, ride) VALUES ('K5', v_ride);

  -- K6: a ride walked to 'completed' by driver_finish_ride still gets its push, once.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method)
  VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000d1', 'accepted', 'cash');
  PERFORM set_config('app.ride_finish_walk', '1', true);
  UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;
  UPDATE public.rides SET status = 'completed', final_fare_cup = 2974 WHERE id = v_ride;
  PERFORM set_config('app.ride_finish_walk', '', true);
  INSERT INTO _case (name, ride) VALUES ('K6', v_ride);

  -- K8: a ride that is no longer completed at the commit gets no "completed" push.
  v_ride := pg_temp.complete('K8', 2974, 'cash', '00000000-0000-0000-0000-0000000000d1');
  UPDATE public.rides SET status = 'disputed' WHERE id = v_ride;
END
$cases$;

-- K9: a ride completed in a transaction that rolls back sends nothing.
BEGIN;
SELECT pg_temp.complete('K9', 2974, 'cash', '00000000-0000-0000-0000-0000000000d1');
ROLLBACK;

-- 2) The checks, after the commit.
DO $checks$
DECLARE
  c_thanks constant text := '. ¡Gracias por viajar con TriciGo!';
  v_ride uuid;
  v_data jsonb;
BEGIN
  -- A1: a ride paid with TriciCoin says TRC, with a comma for thousands and no dollar sign.
  PERFORM pg_temp.expect('A1 TriciCoin ride', pg_temp.rider_body('A1'), 'Pago: 2,974 TRC' || c_thanks);
  -- A2: a cash ride says CUP.
  PERFORM pg_temp.expect('A2 cash ride', pg_temp.rider_body('A2'), 'Pago: 2,974 CUP' || c_thanks);
  -- A3: a ride completed as mixed says CUP, with every separator.
  PERFORM pg_temp.expect('A3 mixed ride, millions', pg_temp.rider_body('A3'), 'Pago: 1,234,567 CUP' || c_thanks);
  -- A4: under a thousand there is no separator.
  PERFORM pg_temp.expect('A4 under a thousand', pg_temp.rider_body('A4'), 'Pago: 500 TRC' || c_thanks);
  -- A5: a ride without a payment method reads as cash, as the data payload does.
  PERFORM pg_temp.expect('A5 no payment method', pg_temp.rider_body('A5'), 'Pago: 1,000 CUP' || c_thanks);

  -- A6: the ride turned mixed after its completion says CUP, in one rider push and one driver push,
  -- and its data payload has the final method.
  SELECT ride INTO v_ride FROM _case WHERE name = 'A6';
  PERFORM pg_temp.expect('A6 shortfall ride says CUP', pg_temp.rider_body('A6'), 'Pago: 2,974 CUP' || c_thanks);
  PERFORM pg_temp.expect('A6 rider and driver pushes', pg_temp.pushes(v_ride)::text, '2');
  PERFORM pg_temp.expect('A6 data payload has the final method',
    (SELECT body->'data'->>'payment_method' FROM net._calls
     WHERE body->'data'->>'ride_id' = v_ride::text AND body->>'user_id' = '00000000-0000-0000-0000-0000000000c1'),
    'mixed');
  -- K7: nothing was queued at the completion itself, before the commit.
  PERFORM pg_temp.expect('K7 the completed pushes wait for the commit',
    (SELECT pending FROM _case WHERE name = 'A6')::text, '0');

  -- K1: a ride with no fare keeps its text.
  PERFORM pg_temp.expect('K1 no fare', pg_temp.rider_body('K1'), 'Tu viaje ha terminado. ¡Gracias!');

  -- K2: the data payload keeps the fare and the method.
  SELECT ride INTO v_ride FROM _case WHERE name = 'K2';
  SELECT body->'data' INTO v_data FROM net._calls
  WHERE body->>'user_id' = '00000000-0000-0000-0000-0000000000c1' AND body->'data'->>'ride_id' = v_ride::text;
  PERFORM pg_temp.expect('K2 data payload', v_data::text,
    jsonb_build_object('type', 'ride', 'ride_id', v_ride::text, 'status', 'completed',
                       'final_fare_cup', 2974, 'payment_method', 'tricicoin')::text);

  -- K3: the driver still gets his own push, once.
  SELECT ride INTO v_ride FROM _case WHERE name = 'K3';
  PERFORM pg_temp.expect('K3 rider and driver pushes', pg_temp.pushes(v_ride)::text, '2');
  PERFORM pg_temp.expect('K3 driver push text',
    (SELECT body->>'body' FROM net._calls WHERE body->'data'->>'ride_id' = v_ride::text
       AND body->>'user_id' = '00000000-0000-0000-0000-0000000000a1'),
    'Viaje completado. ¡Revisa tus ganancias!');

  -- K4: the other statuses keep their text and go out at once.
  PERFORM pg_temp.expect('K4 accepted', pg_temp.rider_body('K4'), 'Un conductor aceptó tu viaje');
  PERFORM pg_temp.expect('K4 sent at once', (SELECT pending FROM _case WHERE name = 'K4')::text, '1');

  -- K5: a walked step sends nothing.
  SELECT ride INTO v_ride FROM _case WHERE name = 'K5';
  PERFORM pg_temp.expect('K5 walked step', pg_temp.pushes(v_ride)::text, '0');

  -- K6: the walk to 'completed' sends the rider and driver pushes, once each.
  SELECT ride INTO v_ride FROM _case WHERE name = 'K6';
  PERFORM pg_temp.expect('K6 walked to completed', pg_temp.pushes(v_ride)::text, '2');
  PERFORM pg_temp.expect('K6 walked to completed, text', pg_temp.rider_body('K6'), 'Pago: 2,974 CUP' || c_thanks);

  -- K8: no longer completed at the commit, no push.
  SELECT ride INTO v_ride FROM _case WHERE name = 'K8';
  PERFORM pg_temp.expect('K8 not completed at the commit', pg_temp.pushes(v_ride)::text, '0');

  -- K9: the rolled back ride left no push (and no row).
  PERFORM pg_temp.expect('K9 rolled back', (SELECT count(*) FROM net._calls c
    WHERE NOT EXISTS (SELECT 1 FROM public.rides r WHERE r.id::text = c.body->'data'->>'ride_id'))::text, '0');
END
$checks$;
