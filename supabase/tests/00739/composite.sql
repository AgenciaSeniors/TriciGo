-- Cases of the composite rehearsal (composite.sh): 00739 and 00781 both applied. The rider keeps one
-- active ride (TG-90) and support still refuses a driver the ride does not fit (TG-4), in the bodies
-- both migrations patched. Each case runs in a subtransaction that is always undone.
CREATE PROCEDURE rehearsal.t(p_name text, p_body text) LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE 'DO ' || quote_literal('DECLARE r record; v uuid; w uuid; j jsonb; BEGIN ' || p_body || ' END');
    RAISE EXCEPTION 'undo_case';
  EXCEPTION WHEN OTHERS OR ASSERT_FAILURE THEN
    IF SQLERRM <> 'undo_case' THEN
      INSERT INTO rehearsal._t_fail VALUES (p_name, SQLSTATE || ' ' || SQLERRM);
    END IF;
  END;
END $$;

-- A ride asked by the client, as createRide inserts it (the 00739 tests' helper).
CREATE FUNCTION rehearsal.ask(p_at timestamptz, p_service text DEFAULT 'triciclo_basico', p_mode text DEFAULT 'passenger')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000001', true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.rides (customer_id, service_type, payment_method, pickup_location, pickup_address, dropoff_location,
                            dropoff_address, estimated_fare_cup, estimated_distance_m, estimated_duration_s, scheduled_at, ride_mode)
  VALUES ('a7390000-0000-4000-8000-000000000001', p_service, 'cash', 'POINT(-82.36 23.13)', 'El Capitolio',
          'POINT(-82.38 23.14)', 'Hotel Nacional', 2000, 3000, 900, p_at, p_mode) RETURNING id INTO v;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $$;
CREATE FUNCTION rehearsal.as_admin() RETURNS void LANGUAGE sql AS
$$ SELECT set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true) $$;
-- A second driver, with a tricycle.
CREATE FUNCTION rehearsal.second_driver() RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.users (id, role, full_name) VALUES ('a7390000-0000-4000-8000-0000000000d2', 'driver', 'Otro')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.driver_profiles (id, user_id, status, is_online, current_location)
  VALUES ('d7390000-0000-4000-8000-000000000002', 'a7390000-0000-4000-8000-0000000000d2', 'approved', true, 'POINT(-82.36 23.13)')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.vehicles (driver_id, type, make, model, color, plate_number)
  SELECT 'd7390000-0000-4000-8000-000000000002', 'triciclo', 'x', 'x', 'x', 'y'
  WHERE NOT EXISTS (SELECT 1 FROM public.vehicles WHERE driver_id = 'd7390000-0000-4000-8000-000000000002');
  SELECT 'd7390000-0000-4000-8000-000000000002'::uuid $$;
CREATE FUNCTION rehearsal.own_active() RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.rides WHERE customer_id = 'a7390000-0000-4000-8000-000000000001'
     AND requester_rides_along
     AND status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
     AND NOT (status = 'searching' AND COALESCE(is_scheduled, false) AND NOT COALESCE(scheduled_notified, false)) $$;
SELECT rehearsal.second_driver();
UPDATE public.driver_profiles SET is_online = true;
INSERT INTO public.platform_config (key, value) VALUES ('scheduled_search_lead_min', '20')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

CALL rehearsal.t('P1 the three shared bodies keep the lines of both migrations', $c$
  ASSERT (SELECT bool_and(prosrc LIKE '%-- 00739%' AND prosrc LIKE '%-- 00781%') FROM pg_proc
          WHERE oid IN ('public.admin_offer_ride_to_driver(uuid,uuid)'::regprocedure,
                        'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure,
                        'public.notify_offline_drivers_for_searching_rides()'::regprocedure)), 'a marker is missing';
$c$);
CALL rehearsal.t('A1 support assigns a ride for later early', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, j::text;
  ASSERT (SELECT status FROM public.rides WHERE id = v) = 'accepted' AND rehearsal.own_active() = 1, 'not accepted';
$c$);
CALL rehearsal.t('A2 support offers it early and the driver accepts', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.as_admin();
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NULL AND (SELECT count(*) FROM public.ride_offers WHERE ride_id = v) = 1, 'offer: ' || j::text;
  -- What accept_ride_v2 writes.
  UPDATE public.rides SET driver_id = 'd7390000-0000-4000-8000-000000000001', status = 'accepted', accepted_at = now()
   WHERE id = v AND status = 'searching';
  ASSERT rehearsal.own_active() = 1, 'not holding the slot';
$c$);
CALL rehearsal.t('A3 a second booking of the same rider is refused, by assignment and by offer', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, 'first: ' || j::text;
  w := rehearsal.ask(now() + interval '90 minutes');
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(w, rehearsal.second_driver(), 'prueba');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'rider_busy', 'assign: ' || j::text;
  j := public.admin_offer_ride_to_driver(w, rehearsal.second_driver());
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'rider_busy', 'offer: ' || j::text;
  ASSERT rehearsal.own_active() = 1, 'two active';
$c$);
CALL rehearsal.t('A4 after an early assignment a ride for now is refused', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, j::text;
  BEGIN
    PERFORM rehearsal.ask(NULL);
    RAISE EXCEPTION 'created';
  EXCEPTION WHEN unique_violation THEN
    ASSERT SQLERRM LIKE '%rides_one_active_per_customer_slot%', SQLERRM;
  END;
$c$);
CALL rehearsal.t('A5 a ride booked for a guest keeps its own slot', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, j::text;
  -- Production keeps guest booking closed (00769's rides_guest_booking_rollout). As the 00769
  -- rehearsal does, open it in this disposable database to book the guest ride.
  ALTER TABLE public.rides DROP CONSTRAINT rides_guest_booking_rollout;
  INSERT INTO public.platform_config (key, value) VALUES ('guest_rides_enabled', 'true'::jsonb)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  INSERT INTO public.rides (customer_id, service_type, payment_method, pickup_location, pickup_address, dropoff_location,
                            dropoff_address, estimated_fare_cup, estimated_distance_m, estimated_duration_s, requester_rides_along,
                            passenger_name, passenger_phone)
  VALUES ('a7390000-0000-4000-8000-000000000001', 'triciclo_basico', 'cash', 'POINT(-82.36 23.13)', 'El Capitolio',
          'POINT(-82.38 23.14)', 'Hotel Nacional', 2000, 3000, 900, false, 'Mara Prueba', '+5350000100') RETURNING id INTO w;
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(w, rehearsal.second_driver(), 'prueba');
  ASSERT (j->>'error') IS NULL AND (SELECT status FROM public.rides WHERE id = w) = 'accepted', 'guest: ' || j::text;
$c$);
CALL rehearsal.t('M1 a driver in "Solo mensajería" is not given a passenger ride, by offer or by assignment', $c$
  UPDATE public.vehicles SET accepts_cargo = true WHERE driver_id = 'd7390000-0000-4000-8000-000000000001';
  UPDATE public.driver_profiles SET cargo_only = true WHERE id = 'd7390000-0000-4000-8000-000000000001';
  v := rehearsal.ask(NULL);
  PERFORM rehearsal.as_admin();
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'driver_cargo_only', 'offer: ' || j::text;
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'driver_cargo_only', 'assign: ' || j::text;
  ASSERT (SELECT driver_id FROM public.rides WHERE id = v) IS NULL, 'assigned';
$c$);
CALL rehearsal.t('M2 a ride for later is not assigned early to a driver in "Solo mensajería" either', $c$
  UPDATE public.vehicles SET accepts_cargo = true WHERE driver_id = 'd7390000-0000-4000-8000-000000000001';
  UPDATE public.driver_profiles SET cargo_only = true WHERE id = 'd7390000-0000-4000-8000-000000000001';
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'driver_cargo_only', 'assign: ' || j::text;
$c$);
CALL rehearsal.t('M3 a bicycle takes no passenger ride and no legacy mensajeria delivery', $c$
  UPDATE public.vehicles SET is_active = false WHERE driver_id = 'd7390000-0000-4000-8000-000000000001';
  INSERT INTO public.vehicles (driver_id, type, make, model, color, plate_number, accepts_cargo, max_cargo_weight_kg)
  VALUES ('d7390000-0000-4000-8000-000000000001', 'bicicleta', 'x', 'x', 'x', 'b', true, 15);
  v := rehearsal.ask(NULL);
  PERFORM rehearsal.as_admin();
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NOT NULL AND (SELECT driver_id FROM public.rides WHERE id = v) IS NULL, 'passenger: ' || j::text;
  ASSERT NOT public._driver_can_serve_ride('d7390000-0000-4000-8000-000000000001', 'mensajeria', true), 'mensajeria served';
  ASSERT public._driver_can_serve_ride('d7390000-0000-4000-8000-000000000001', 'bicicleta_envio', true), 'bicicleta_envio refused';
$c$);
