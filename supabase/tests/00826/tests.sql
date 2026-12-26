-- Rehearsal checks of 00826. Each writes what does not hold in rehearsal._t_fail.
CREATE FUNCTION rehearsal.chk(p_name text, p_got text, p_want text) RETURNS void
LANGUAGE sql AS $f$ INSERT INTO rehearsal._t_fail SELECT p_name, p_got WHERE p_got IS DISTINCT FROM p_want $f$;

-- Someone moves a ride: 'as <role written in ride_transitions>', or the error.
-- p_new_driver is what accept_ride_v2 writes in the same UPDATE.
CREATE FUNCTION rehearsal.move(p_who text, p_customer text, p_driver text, p_from public.ride_status, p_to public.ride_status, p_new_driver text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v_ride uuid; v_role text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO public.rides (customer_id, driver_id, status)
  VALUES (('00000000-0000-0000-0000-0000000000' || p_customer)::uuid, ('10000000-0000-0000-0000-0000000000' || p_driver)::uuid, p_from) RETURNING id INTO v_ride;
  PERFORM set_config('request.jwt.claim.sub', COALESCE('00000000-0000-0000-0000-0000000000' || p_who, ''), true);
  UPDATE public.rides SET status = p_to, driver_id = COALESCE(('10000000-0000-0000-0000-0000000000' || p_new_driver)::uuid, driver_id) WHERE id = v_ride;
  SELECT 'as ' || t.actor_role INTO v_role FROM public.ride_transitions t WHERE t.ride_id = v_ride;
  RETURN v_role;
EXCEPTION WHEN raise_exception THEN RETURN SQLERRM;
END $f$;

SELECT rehearsal.chk('T1 a driver cancels the search of the ride they asked for', rehearsal.move('d1', 'd1', NULL, 'searching', 'canceled'), 'as customer');
SELECT rehearsal.chk('T2 also a suspended one', rehearsal.move('d3', 'd3', NULL, 'searching', 'canceled'), 'as customer');
SELECT rehearsal.chk('T3 with a driver assigned, they cancel as the passenger they are', rehearsal.move('d1', 'd1', 'd2', 'accepted', 'canceled'), 'as customer');
SELECT rehearsal.chk('T4 and during the trip', rehearsal.move('d1', 'd1', 'd2', 'in_progress', 'canceled'), 'as customer');
SELECT rehearsal.chk('T5 and they can open a dispute', rehearsal.move('d1', 'd1', 'd2', 'completed', 'disputed'), 'as customer');

-- What must stay closed.
SELECT rehearsal.chk('T6 another driver cannot cancel that search', rehearsal.move('d2', 'd1', NULL, 'searching', 'canceled'),
  'Invalid ride transition from searching to canceled for role driver');
SELECT rehearsal.chk('T7 nor the search of a customer', rehearsal.move('d1', 'c1', NULL, 'searching', 'canceled'),
  'Invalid ride transition from searching to canceled for role driver');
SELECT rehearsal.chk('T8 the passenger does not drive the ride forward, being a driver', rehearsal.move('d1', 'd1', 'd2', 'accepted', 'driver_en_route'),
  'Invalid ride transition from accepted to driver_en_route for role customer');
SELECT rehearsal.chk('T9 nor finishes it', rehearsal.move('d1', 'd1', 'd2', 'in_progress', 'completed'),
  'Invalid ride transition from in_progress to completed for role customer');

-- What must stay as it was.
SELECT rehearsal.chk('T10 a driver accepts', rehearsal.move('d2', 'd1', NULL, 'searching', 'accepted', 'd2'), 'as driver');
SELECT rehearsal.chk('T11 a driver who takes their own ride drives it', rehearsal.move('d1', 'd1', NULL, 'searching', 'accepted', 'd1'), 'as driver');
SELECT rehearsal.chk('T12 and finishes it', rehearsal.move('d1', 'd1', 'd1', 'in_progress', 'completed'), 'as driver');
SELECT rehearsal.chk('T13 the driver of the ride cancels as the driver', rehearsal.move('d2', 'd1', 'd2', 'accepted', 'canceled'), 'as driver');
SELECT rehearsal.chk('T14 a customer cancels a search', rehearsal.move('c1', 'c1', NULL, 'searching', 'canceled'), 'as customer');
SELECT rehearsal.chk('T15 marketing too, as a passenger', rehearsal.move('b1', 'b1', NULL, 'searching', 'canceled'), 'as customer');
SELECT rehearsal.chk('T16 an admin cancels their own as an admin', rehearsal.move('a1', 'a1', NULL, 'searching', 'canceled'), 'as admin');
SELECT rehearsal.chk('T17 the server moves it without a person', rehearsal.move(NULL, 'd1', NULL, 'searching', 'canceled'), 'as admin');
SELECT rehearsal.chk('T18 suspended in the middle of their own ride, they still finish it', rehearsal.move('d3', 'd3', 'd3', 'in_progress', 'completed'), 'as driver');
