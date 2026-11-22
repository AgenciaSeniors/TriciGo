-- Checks of the rehearsal of 00698. Each case inserts one point through the real trigger and
-- checks whether it was stored. Without the migration the "dropped" (D) cases keep their point
-- and run.sh none fails; with it they pass, and the "kept" (K) cases show that nothing else
-- changed. The trigger sets received_at := now(), so a case moves the ride's end, not the point.
DO $t$
DECLARE
  c_driver   constant uuid := '00000000-0000-0000-0000-0000000000d1';
  c_other    constant uuid := '00000000-0000-0000-0000-0000000000d2';
  c_customer constant uuid := '00000000-0000-0000-0000-0000000000c1';
  v_ride uuid;
  v_kept boolean;
BEGIN
  -- K1: a ride in progress takes its driver's live point.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at)
  VALUES (v_ride, c_customer, c_driver, 'in_progress', now() - interval '20 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF NOT v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('K1 a ride in progress keeps its driver''s point', NULL);
  END IF;

  -- K2: a point the server receives before the ride's end time is kept (the line is the
  -- server's clock: an end still in the future has not happened yet).
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, completed_at)
  VALUES (v_ride, c_customer, c_driver, 'completed', now() - interval '40 minutes', now() + interval '1 minute');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF NOT v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('K2 a point received before the end is kept', NULL);
  END IF;

  -- K3: a ride released by silence, still searching, keeps the released driver's point (00686).
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at)
  VALUES (v_ride, c_customer, NULL, 'searching', NULL);
  INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id, released_at)
  VALUES (v_ride, c_driver, now() - interval '3 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF NOT v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('K3 a ride released by silence keeps the released driver''s point', NULL);
  END IF;

  -- K4: another driver's point on a ride in progress is still dropped (unchanged rule).
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at)
  VALUES (v_ride, c_customer, c_driver, 'in_progress', now() - interval '20 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_other, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('K4 another driver''s point is still dropped', NULL);
  END IF;

  -- D1: a completed ride drops its driver's live point.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, completed_at)
  VALUES (v_ride, c_customer, c_driver, 'completed', now() - interval '40 minutes', now() - interval '5 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('D1 a completed ride drops a point recorded after it ended', NULL);
  END IF;

  -- D2: a ride the rider cancelled, still with its driver, drops his live point.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, canceled_at)
  VALUES (v_ride, c_customer, c_driver, 'canceled', now() - interval '10 minutes', now() - interval '1 minute');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('D2 a cancelled ride drops its driver''s point recorded after it ended', NULL);
  END IF;

  -- D3: a ride released by silence and then cancelled, inside the reclaim window, drops the
  -- released driver's point (00686 took it before).
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, canceled_at)
  VALUES (v_ride, c_customer, NULL, 'canceled', NULL, now() - interval '1 minute');
  INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id, released_at)
  VALUES (v_ride, c_driver, now() - interval '3 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('D3 a released ride cancelled in the reclaim window drops the released driver''s point', NULL);
  END IF;

  -- D4: a phone whose clock runs an hour ahead cannot slip a live point past the end.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, completed_at)
  VALUES (v_ride, c_customer, c_driver, 'completed', now() - interval '40 minutes', now() - interval '5 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now() + interval '1 hour');
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('D4 a phone clock running ahead does not keep a point after the end', NULL);
  END IF;

  -- D6: a point recorded before the end and uploaded after it (the offline buffer) is dropped
  -- too: only the server's clock decides.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, completed_at)
  VALUES (v_ride, c_customer, c_driver, 'completed', now() - interval '40 minutes', now() - interval '5 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now() - interval '10 minutes');
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('D6 a late upload of a point recorded before the end is dropped', NULL);
  END IF;

  -- D7: a phone whose clock runs an hour behind cannot slip a live point past the end.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, canceled_at)
  VALUES (v_ride, c_customer, c_driver, 'canceled', now() - interval '10 minutes', now() - interval '1 minute');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now() - interval '1 hour');
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('D7 a phone clock running behind does not keep a point after the end', NULL);
  END IF;

  -- D5: a disputed ride (it ended when it was completed) drops a point recorded after that.
  v_ride := gen_random_uuid();
  INSERT INTO public.rides (id, customer_id, driver_id, status, accepted_at, completed_at)
  VALUES (v_ride, c_customer, c_driver, 'disputed', now() - interval '40 minutes', now() - interval '5 minutes');
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at)
  VALUES (v_ride, c_driver, 'p', now());
  SELECT EXISTS (SELECT 1 FROM public.ride_location_events WHERE ride_id = v_ride) INTO v_kept;
  IF v_kept THEN
    INSERT INTO rehearsal._t_fail VALUES ('D5 a disputed ride drops a point recorded after it ended', NULL);
  END IF;
END
$t$;

-- The function keeps its owner, SECURITY DEFINER and grants.
DO $g$
BEGIN
  IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'public.tg_ride_location_events_guard()'::regprocedure) <> 'postgres'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.tg_ride_location_events_guard()'::regprocedure) THEN
    INSERT INTO rehearsal._t_fail VALUES ('G1 the guard keeps its owner and SECURITY DEFINER', NULL);
  END IF;
  IF has_function_privilege('authenticated', 'public.tg_ride_location_events_guard()', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('G2 authenticated cannot execute the guard', NULL);
  END IF;
  IF position(chr(13) IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.tg_ride_location_events_guard()'::regprocedure)) > 0 THEN
    INSERT INTO rehearsal._t_fail VALUES ('G3 the guard body has no carriage return', NULL);
  END IF;
END
$g$;
