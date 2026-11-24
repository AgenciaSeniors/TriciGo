-- Checks of the rehearsal of 00702. Each case moves a ride through the real triggers and reads the
-- pushes they queued (net._calls, the stub of net.http_post). The "completed" pushes go out when
-- the transaction commits (00699), so the cases run in one statement and are checked in the next.
-- Without the migration the delivery (D) cases get the ride copy and run.sh none fails; with it
-- they pass, and the kept (K) cases show that passenger rides and the driver's pushes do not change.
CREATE TEMP TABLE _case (name text PRIMARY KEY, ride uuid NOT NULL);

-- The rider is c1; get_driver_user_id returns a1 for any driver.
CREATE OR REPLACE FUNCTION pg_temp.new_ride(p_name text, p_mode text, p_status text, p_driver uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_ride uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method, ride_mode, pickup_location, dropoff_location)
  VALUES (v_ride, '00000000-0000-0000-0000-0000000000c1', p_driver, p_status::public.ride_status, 'cash', p_mode,
          ST_SetSRID(ST_MakePoint(-82.3596, 23.1350), 4326)::geography,
          ST_SetSRID(ST_MakePoint(-82.3808, 23.1435), 4326)::geography);
  INSERT INTO _case (name, ride) VALUES (p_name, v_ride);
  RETURN v_ride;
END
$f$;

-- The last push to p_user for the case, as 'title | body'.
CREATE OR REPLACE FUNCTION pg_temp.push(p_name text, p_user text) RETURNS text LANGUAGE sql AS $f$
  SELECT (c.body->>'title') || ' | ' || (c.body->>'body') FROM net._calls c JOIN _case k ON c.body->'data'->>'ride_id' = k.ride::text
  WHERE k.name = p_name AND c.body->>'user_id' = p_user
  ORDER BY c.id DESC LIMIT 1
$f$;

CREATE OR REPLACE FUNCTION pg_temp.pushes(p_name text, p_user text) RETURNS int LANGUAGE sql AS $f$
  SELECT count(*)::int FROM net._calls c JOIN _case k ON c.body->'data'->>'ride_id' = k.ride::text
  WHERE k.name = p_name AND c.body->>'user_id' = p_user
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
  -- D1, K1: the trip starts.
  v_ride := pg_temp.new_ride('D1', 'cargo', 'arrived_at_pickup', c_driver);
  UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;
  v_ride := pg_temp.new_ride('K1', 'passenger', 'arrived_at_pickup', c_driver);
  UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;

  -- D2, K2: the driver reaches the destination.
  v_ride := pg_temp.new_ride('D2', 'cargo', 'in_progress', c_driver);
  UPDATE public.rides SET status = 'arrived_at_destination' WHERE id = v_ride;
  v_ride := pg_temp.new_ride('K2', 'passenger', 'in_progress', c_driver);
  UPDATE public.rides SET status = 'arrived_at_destination' WHERE id = v_ride;

  -- D3, D4, K3: completed with a fare, without one, and a passenger ride. D3 has a driver, for K7.
  v_ride := pg_temp.new_ride('D3', 'cargo', 'arrived_at_destination', c_driver);
  UPDATE public.rides SET status = 'completed', final_fare_cup = 4568 WHERE id = v_ride;
  v_ride := pg_temp.new_ride('D4', 'cargo', 'arrived_at_destination');
  UPDATE public.rides SET status = 'completed', final_fare_cup = 0 WHERE id = v_ride;
  v_ride := pg_temp.new_ride('K3', 'passenger', 'arrived_at_destination');
  UPDATE public.rides SET status = 'completed', final_fare_cup = 2974, payment_method = 'tricicoin' WHERE id = v_ride;

  -- D5, K4: about 2 minutes from the destination (a point ~200 m from it).
  v_ride := pg_temp.new_ride('D5', 'cargo', 'in_progress', c_driver);
  INSERT INTO public.ride_location_events (ride_id, driver_id, location)
  VALUES (v_ride, c_driver, ST_SetSRID(ST_MakePoint(-82.3790, 23.1428), 4326)::geography);
  v_ride := pg_temp.new_ride('K4', 'passenger', 'in_progress', c_driver);
  INSERT INTO public.ride_location_events (ride_id, driver_id, location)
  VALUES (v_ride, c_driver, ST_SetSRID(ST_MakePoint(-82.3790, 23.1428), 4326)::geography);

  -- K5: a delivery's "accepted" keeps its text (the app keeps "Conductor asignado" too).
  v_ride := pg_temp.new_ride('K5', 'cargo', 'searching');
  UPDATE public.rides SET status = 'accepted', driver_id = c_driver WHERE id = v_ride;

  -- K6: a delivery's pickup proximity keeps its texts, for the rider and the driver.
  v_ride := pg_temp.new_ride('K6', 'cargo', 'driver_en_route', c_driver);
  INSERT INTO public.ride_location_events (ride_id, driver_id, location)
  VALUES (v_ride, c_driver, ST_SetSRID(ST_MakePoint(-82.3600, 23.1352), 4326)::geography);

  -- K8: a step that driver_finish_ride walks through sends nothing (00694), also on a delivery.
  v_ride := pg_temp.new_ride('K8', 'cargo', 'accepted', c_driver);
  PERFORM set_config('app.ride_finish_walk', '1', true);
  UPDATE public.rides SET status = 'in_progress' WHERE id = v_ride;
  PERFORM set_config('app.ride_finish_walk', '', true);
END
$cases$;

-- 2) The checks, after the commit that sent the "completed" pushes.
DO $checks$
DECLARE
  c_rider constant text := '00000000-0000-0000-0000-0000000000c1';
  c_driver_user constant text := '00000000-0000-0000-0000-0000000000a1';
BEGIN
  PERFORM pg_temp.expect('D1 delivery started', pg_temp.push('D1', c_rider),
    'Tu paquete va en camino | El conductor recogió tu paquete y va al destino');
  PERFORM pg_temp.expect('D2 delivery at the destination', pg_temp.push('D2', c_rider),
    'Tu paquete llegó al destino | El conductor está entregando tu paquete');
  PERFORM pg_temp.expect('D3 delivery completed with a fare', pg_temp.push('D3', c_rider),
    'Paquete entregado | Pago: 4,568 CUP. ¡Gracias por enviar con TriciGo!');
  PERFORM pg_temp.expect('D4 delivery completed without a fare', pg_temp.push('D4', c_rider),
    'Paquete entregado | Tu paquete fue entregado. ¡Gracias!');
  PERFORM pg_temp.expect('D5 delivery near the destination', pg_temp.push('D5', c_rider),
    'Tu paquete está por llegar | Llega al destino en unos 2 minutos');

  PERFORM pg_temp.expect('K1 ride started', pg_temp.push('K1', c_rider), 'Viaje iniciado | Tu viaje ha comenzado');
  PERFORM pg_temp.expect('K2 ride at the destination', pg_temp.push('K2', c_rider),
    'Llegaste a tu destino | Tu conductor ha llegado al punto de destino');
  PERFORM pg_temp.expect('K3 ride completed', pg_temp.push('K3', c_rider),
    'Viaje completado | Pago: 2,974 TRC. ¡Gracias por viajar con TriciGo!');
  PERFORM pg_temp.expect('K4 ride near the destination', pg_temp.push('K4', c_rider),
    'Llegando a destino | Estás a ~2 minutos de tu destino');
  PERFORM pg_temp.expect('K5 delivery accepted', pg_temp.push('K5', c_rider), 'Conductor asignado | Un conductor aceptó tu viaje');
  PERFORM pg_temp.expect('K6 delivery pickup proximity, rider', pg_temp.push('K6', c_rider),
    'Conductor cerca | Tu conductor está a ~2 minutos del punto de recogida');
  PERFORM pg_temp.expect('K6 delivery pickup proximity, driver', pg_temp.push('K6', c_driver_user),
    'Llegando al punto de recogida | Estás a ~2 minutos del punto de recogida');
  PERFORM pg_temp.expect('K7 delivery completed, driver', pg_temp.push('D3', c_driver_user),
    'Viaje completado | Viaje completado. ¡Revisa tus ganancias!');
  PERFORM pg_temp.expect('K8 a walked step sends nothing', pg_temp.pushes('K8', c_rider)::text, '0');
  -- One push per event: the delivery copy adds none.
  PERFORM pg_temp.expect('K9 one rider push for a completed delivery', pg_temp.pushes('D4', c_rider)::text, '1');
END
$checks$;
