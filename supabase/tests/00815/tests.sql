-- Checks of the rehearsal of 00815. Each case moves a ride through the real triggers and reads the
-- pushes they queued (net._calls, the stub of net.http_post). The "completed" pushes go out when
-- the transaction commits (00699), so the cases run in one statement and are checked in the next.
-- Without the migration the amount (A) cases say TRC and run.sh none fails; with it they pass, and
-- the kept (K) cases show that the other amounts, texts, recipients and moments do not change.
CREATE TEMP TABLE _case (name text PRIMARY KEY, ride uuid NOT NULL, pending int);

-- A ride of the rider c1. get_driver_user_id returns a1 for any driver.
CREATE OR REPLACE FUNCTION pg_temp.new_ride(p_name text, p_status text, p_method text DEFAULT 'cash',
                                            p_mode text DEFAULT 'passenger', p_driver uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_ride uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method, ride_mode)
  VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', p_driver, p_status::public.ride_status,
          p_method::public.payment_method, p_mode);
  INSERT INTO _case (name, ride) VALUES (p_name, v_ride);
  RETURN v_ride;
END
$f$;

CREATE OR REPLACE FUNCTION pg_temp.complete(p_name text, p_fare integer, p_method text,
                                            p_mode text DEFAULT 'passenger', p_driver uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_ride uuid := pg_temp.new_ride(p_name, 'arrived_at_destination', p_method, p_mode, p_driver);
BEGIN
  UPDATE public.rides SET status = 'completed', final_fare_cup = p_fare WHERE id = v_ride;
  RETURN v_ride;
END
$f$;

-- Every push of the case, in order, as 'recipient: title | body', separated by ' + '.
CREATE OR REPLACE FUNCTION pg_temp.pushes(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT coalesce(string_agg(right(c.body->>'user_id', 2) || ': ' || (c.body->>'title') || ' | ' || (c.body->>'body'),
                             ' + ' ORDER BY c.id), 'none')
  FROM net._calls c JOIN _case k ON c.body->'data'->>'ride_id' = k.ride::text WHERE k.name = p_name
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
  c_driver constant uuid := '00000000-0000-0000-0000-0000000000d1';
  v_mode text;
  v_step text;
  v_ride uuid;
BEGIN
  PERFORM pg_temp.complete('A1', 2974, 'tricicoin', 'passenger', c_driver);
  PERFORM pg_temp.complete('A2', 500, 'tricicoin');
  PERFORM pg_temp.complete('A3', 1234567, 'tricicoin');
  PERFORM pg_temp.complete('A4', 4568, 'tricicoin', 'cargo');

  PERFORM pg_temp.complete('K1 cash', 2974, 'cash');
  PERFORM pg_temp.complete('K1 mixed', 1234567, 'mixed');
  PERFORM pg_temp.complete('K1 corporate', 2974, 'corporate');
  PERFORM pg_temp.complete('K1 stripe', 2974, 'stripe');
  PERFORM pg_temp.complete('K1 tropipay', 2974, 'tropipay');
  PERFORM pg_temp.complete('K1 none', 1000, NULL);
  PERFORM pg_temp.complete('K1 delivery', 4568, 'cash', 'cargo');
  PERFORM pg_temp.complete('K2 zero', 0, 'tricicoin');
  PERFORM pg_temp.complete('K2 null', NULL, 'tricicoin', 'cargo');

  -- K3: a TriciCoin ride the wallet does not cover is turned mixed later in the same transaction
  -- (complete_ride_and_pay, 00637): nothing goes out before the commit, and then it says CUP.
  v_ride := pg_temp.complete('K3', 2974, 'tricicoin', 'passenger', c_driver);
  UPDATE _case SET pending = (SELECT count(*) FROM net._calls WHERE body->'data'->>'ride_id' = v_ride::text) WHERE name = 'K3';
  UPDATE public.rides SET payment_method = 'mixed' WHERE id = v_ride;

  -- K4: a ride that is no longer completed at the commit sends nothing.
  v_ride := pg_temp.complete('K4', 2974, 'tricicoin', 'passenger', c_driver);
  UPDATE public.rides SET status = 'disputed' WHERE id = v_ride;

  -- K5: every other step, on a ride and on a delivery.
  FOREACH v_mode IN ARRAY ARRAY['passenger', 'cargo'] LOOP
    v_ride := pg_temp.new_ride('K5 ' || v_mode, 'searching', 'tricicoin', v_mode);
    UPDATE public.rides SET driver_id = c_driver WHERE id = v_ride;
    FOREACH v_step IN ARRAY ARRAY['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'] LOOP
      UPDATE public.rides SET status = v_step::public.ride_status WHERE id = v_ride;
    END LOOP;
  END LOOP;

  -- K6: cancellations.
  v_ride := pg_temp.new_ride('K6 rider, with a driver', 'accepted', 'cash', 'passenger', c_driver);
  UPDATE public.rides SET status = 'canceled', canceled_by = customer_id WHERE id = v_ride;
  v_ride := pg_temp.new_ride('K6 rider, no driver', 'searching');
  UPDATE public.rides SET status = 'canceled', canceled_by = customer_id WHERE id = v_ride;
  v_ride := pg_temp.new_ride('K6 server', 'searching');
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned' WHERE id = v_ride;
  v_ride := pg_temp.new_ride('K6 scheduled', 'searching');
  UPDATE public.rides SET is_scheduled = true WHERE id = v_ride;
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned' WHERE id = v_ride;

  -- K7: driver_finish_ride walks the missing steps: only 'completed' is news (00694).
  v_ride := pg_temp.new_ride('K7', 'accepted', 'cash', 'passenger', c_driver);
  PERFORM set_config('app.ride_finish_walk', '1', true);
  UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;
  UPDATE public.rides SET status = 'completed', final_fare_cup = 2974 WHERE id = v_ride;
  PERFORM set_config('app.ride_finish_walk', '', true);
END
$cases$;

-- K10: a push that cannot be queued never stops the ride, at a step nor at the commit.
CREATE FUNCTION pg_temp.no_queue() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'the queue is down'; END $f$;
SET client_min_messages = error; -- the function warns about each push it could not queue
DO $queue_down$
DECLARE
  v_ride uuid := pg_temp.new_ride('K10', 'arrived_at_pickup', 'tricicoin');
BEGIN
  CREATE TRIGGER no_queue BEFORE INSERT ON net._calls FOR EACH ROW EXECUTE FUNCTION pg_temp.no_queue();
  BEGIN
    UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;
    UPDATE public.rides SET status = 'completed', final_fare_cup = 2974 WHERE id = v_ride;
    SET CONSTRAINTS public.trg_push_ride_completed IMMEDIATE; -- what the commit would do
  EXCEPTION WHEN raise_exception THEN
    NULL; -- the ride goes back to arrived_at_pickup, and the check below sees it
  END;
  DROP TRIGGER no_queue ON net._calls;
  PERFORM pg_temp.expect('K10 the ride completes with the queue down',
    (SELECT status::text FROM public.rides WHERE id = v_ride), 'completed');
END
$queue_down$;
RESET client_min_messages;

-- 2) The checks, after the commit that sent the "completed" pushes.
DO $checks$
DECLARE
  c_ride_end constant text := '. ¡Gracias por viajar con TriciGo!';
  c_delivery_end constant text := '. ¡Gracias por enviar con TriciGo!';
  c_driver_push constant text := 'a1: Viaje completado | Viaje completado. ¡Revisa tus ganancias!';
  v_fn pg_proc%ROWTYPE;
BEGIN
  -- A: the amount of a ride paid with the wallet, in TriciCoin.
  PERFORM pg_temp.expect('A1 TriciCoin ride', pg_temp.pushes('A1'),
    'c1: Viaje completado | Pago: 2,974 TriciCoin' || c_ride_end || ' + ' || c_driver_push);
  PERFORM pg_temp.expect('A2 under a thousand', pg_temp.pushes('A2'), 'c1: Viaje completado | Pago: 500 TriciCoin' || c_ride_end);
  PERFORM pg_temp.expect('A3 millions', pg_temp.pushes('A3'), 'c1: Viaje completado | Pago: 1,234,567 TriciCoin' || c_ride_end);
  PERFORM pg_temp.expect('A4 TriciCoin delivery', pg_temp.pushes('A4'), 'c1: Paquete entregado | Pago: 4,568 TriciCoin' || c_delivery_end);
  PERFORM pg_temp.expect('A5 no push says TRC',
    (SELECT count(*) FROM net._calls WHERE body->>'body' ~ '\mTRC\M' OR body->>'title' ~ '\mTRC\M')::text, '0');

  -- K1: any other payment method says CUP.
  PERFORM pg_temp.expect('K1 cash', pg_temp.pushes('K1 cash'), 'c1: Viaje completado | Pago: 2,974 CUP' || c_ride_end);
  PERFORM pg_temp.expect('K1 mixed', pg_temp.pushes('K1 mixed'), 'c1: Viaje completado | Pago: 1,234,567 CUP' || c_ride_end);
  PERFORM pg_temp.expect('K1 corporate', pg_temp.pushes('K1 corporate'), 'c1: Viaje completado | Pago: 2,974 CUP' || c_ride_end);
  PERFORM pg_temp.expect('K1 stripe', pg_temp.pushes('K1 stripe'), 'c1: Viaje completado | Pago: 2,974 CUP' || c_ride_end);
  PERFORM pg_temp.expect('K1 tropipay', pg_temp.pushes('K1 tropipay'), 'c1: Viaje completado | Pago: 2,974 CUP' || c_ride_end);
  PERFORM pg_temp.expect('K1 no payment method', pg_temp.pushes('K1 none'), 'c1: Viaje completado | Pago: 1,000 CUP' || c_ride_end);
  PERFORM pg_temp.expect('K1 delivery in cash', pg_temp.pushes('K1 delivery'), 'c1: Paquete entregado | Pago: 4,568 CUP' || c_delivery_end);
  -- K2: without a fare there is no amount.
  PERFORM pg_temp.expect('K2 fare of 0', pg_temp.pushes('K2 zero'), 'c1: Viaje completado | Tu viaje ha terminado. ¡Gracias!');
  PERFORM pg_temp.expect('K2 no fare', pg_temp.pushes('K2 null'), 'c1: Paquete entregado | Tu paquete fue entregado. ¡Gracias!');

  -- K3, K4: the pushes wait for the commit and read the ride again.
  PERFORM pg_temp.expect('K3 nothing before the commit', (SELECT pending FROM _case WHERE name = 'K3')::text, '0');
  PERFORM pg_temp.expect('K3 a shortfall ride says CUP', pg_temp.pushes('K3'),
    'c1: Viaje completado | Pago: 2,974 CUP' || c_ride_end || ' + ' || c_driver_push);
  PERFORM pg_temp.expect('K4 no longer completed', pg_temp.pushes('K4'), 'none');

  -- K5: the other steps keep their texts.
  PERFORM pg_temp.expect('K5 steps of a ride', pg_temp.pushes('K5 passenger'), concat_ws(' + ',
    'c1: Conductor asignado | Un conductor aceptó tu viaje',
    'c1: Conductor en camino | Tu conductor va en camino',
    'c1: Conductor llegó | Tu conductor está en el punto de recogida',
    'c1: Viaje iniciado | Tu viaje ha comenzado',
    'c1: Llegaste a tu destino | Tu conductor ha llegado al punto de destino'));
  PERFORM pg_temp.expect('K5 steps of a delivery', pg_temp.pushes('K5 cargo'), concat_ws(' + ',
    'c1: Conductor asignado | Un conductor aceptó tu viaje',
    'c1: Conductor en camino | Tu conductor va en camino',
    'c1: Conductor llegó | Tu conductor está en el punto de recogida',
    'c1: Tu paquete va en camino | El conductor recogió tu paquete y va al destino',
    'c1: Tu paquete llegó al destino | El conductor está entregando tu paquete'));

  -- K6: cancellations, the scheduled one of 00739 included.
  PERFORM pg_temp.expect('K6 canceled by the rider, with a driver', pg_temp.pushes('K6 rider, with a driver'),
    'a1: Viaje cancelado | El pasajero canceló el viaje');
  PERFORM pg_temp.expect('K6 canceled by the rider, no driver', pg_temp.pushes('K6 rider, no driver'), 'none');
  PERFORM pg_temp.expect('K6 canceled by the server', pg_temp.pushes('K6 server'), 'c1: Viaje cancelado | Tu viaje fue cancelado');
  PERFORM pg_temp.expect('K6 a scheduled ride nobody took (00739)', pg_temp.pushes('K6 scheduled'), 'none');

  -- K7: the walk of driver_finish_ride.
  PERFORM pg_temp.expect('K7 only completed is news', pg_temp.pushes('K7'),
    'c1: Viaje completado | Pago: 2,974 CUP' || c_ride_end || ' + ' || c_driver_push);

  -- K8: the rest of the request: address, key, category and data. One request, no more.
  PERFORM pg_temp.expect('K8 the whole request of a TriciCoin ride',
    (SELECT jsonb_agg(jsonb_build_object('url', c.url, 'headers', c.headers, 'body', c.body - 'title' - 'body') ORDER BY c.id)::text
     FROM net._calls c JOIN _case k ON c.body->'data'->>'ride_id' = k.ride::text WHERE k.name = 'A2'),
    (SELECT jsonb_build_array(jsonb_build_object(
       'url', 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
       'headers', jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer rehearsal-key', 'apikey', 'rehearsal-key'),
       'body', jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000c1', 'category', 'ride',
         'data', jsonb_build_object('type', 'ride', 'ride_id', ride::text, 'status', 'completed',
                                    'final_fare_cup', 500, 'payment_method', 'tricicoin'))))::text
     FROM _case WHERE name = 'A2'));

  -- K9: the function keeps its owner, SECURITY DEFINER, search_path and grants, and the marks of the
  -- migrations a later one must keep.
  SELECT * INTO v_fn FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure;
  PERFORM pg_temp.expect('K9 owner', pg_get_userbyid(v_fn.proowner)::text, 'postgres');
  PERFORM pg_temp.expect('K9 security definer', v_fn.prosecdef::text, 'true');
  PERFORM pg_temp.expect('K9 search_path', v_fn.proconfig::text, '{"search_path=public, pg_catalog"}');
  PERFORM pg_temp.expect('K9 grants', v_fn.proacl::text, '{postgres=X/postgres,service_role=X/postgres}');
  PERFORM pg_temp.expect('K9 marks of 00694, 00699, 00702 and 00739', concat_ws(' ',
    position('-- 00694' IN v_fn.prosrc) > 0, position('-- 00699' IN v_fn.prosrc) > 0,
    position('-- 00702' IN v_fn.prosrc) > 0, position('-- 00739' IN v_fn.prosrc) > 0), 't t t t');
  PERFORM pg_temp.expect('A6 mark of 00815', (position('-- 00815' IN v_fn.prosrc) > 0)::text, 'true');
  PERFORM pg_temp.expect('K9 no carriage return in the body', (position(chr(13) IN v_fn.prosrc) > 0)::text, 'false');
END
$checks$;
