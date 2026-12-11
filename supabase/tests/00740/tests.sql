-- Checks of 00740. Each failed one leaves a row in rehearsal._t_fail. The people come from the 00739
-- rehearsal (triggers.sql): rider Ana, driver Chofer, an admin.
-- Each case runs in a subtransaction that is always undone. A case that raises has failed.
CREATE PROCEDURE rehearsal.t(p_name text, p_body text) LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE 'DO ' || quote_literal('DECLARE r record; v uuid; j jsonb; BEGIN ' || p_body || ' END');
    RAISE EXCEPTION 'undo_case';
  EXCEPTION WHEN OTHERS OR ASSERT_FAILURE THEN
    IF SQLERRM <> 'undo_case' THEN
      INSERT INTO rehearsal._t_fail VALUES (p_name, SQLSTATE || ' ' || SQLERRM);
    END IF;
  END;
END $$;

-- A ride at the pickup. p_hour NULL: asked for now. Times are absolute, or relative to now() when given
-- as intervals by the caller.
CREATE FUNCTION rehearsal.ride(p_hour timestamptz, p_arrived timestamptz, p_pickup timestamptz DEFAULT NULL,
                               p_scheduled boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.rides (customer_id, driver_id, service_type, status, pickup_location, pickup_address,
                            dropoff_location, dropoff_address, estimated_fare_cup)
  VALUES ('a7390000-0000-4000-8000-000000000001', 'd7390000-0000-4000-8000-000000000001', 'moto_standard',
          'arrived_at_pickup', 'POINT(-82.36 23.13)', 'El Capitolio', 'POINT(-82.38 23.14)', 'Hotel Nacional', 3000)
  RETURNING id INTO v;
  UPDATE public.rides SET scheduled_at = p_hour, is_scheduled = (p_hour IS NOT NULL AND p_scheduled),
                          scheduled_notified = (p_hour IS NOT NULL), accepted_at = p_arrived - interval '10 minutes',
                          driver_arrived_at = p_arrived, pickup_at = p_pickup
   WHERE id = v;
  RETURN v;
END $$;
CREATE FUNCTION rehearsal.charge(p_ride uuid) RETURNS text LANGUAGE sql AS $$
  SELECT w.wait_minutes || '/' || w.billable_minutes || '/' || w.charge
    FROM public.calculate_wait_charge(p_ride) AS w(wait_minutes integer, billable_minutes integer, charge integer) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

-- ── The lead ────────────────────────────────────────────────────────────────
CALL rehearsal.t('L1 the search opens 20 minutes before the hour', $c$
  ASSERT (SELECT value FROM public.platform_config WHERE key = 'scheduled_search_lead_min') = '20'::jsonb, 'another lead';
$c$);

-- ── The waiting charge (minutes waited / billable / CUP; 5 free, 100 CUP a minute) ──
CALL rehearsal.t('W1 a driver 20 minutes early and the trip starting at the hour: nothing to pay', $c$
  v := rehearsal.ride(now(), now() - interval '20 minutes', now());
  ASSERT rehearsal.charge(v) = '0/0/0', rehearsal.charge(v);
$c$);
CALL rehearsal.t('W2 20 minutes early and the trip 10 minutes after the hour: 10 minutes from the hour', $c$
  v := rehearsal.ride(now() - interval '10 minutes', now() - interval '30 minutes', now());
  ASSERT rehearsal.charge(v) = '10/5/500', rehearsal.charge(v);
  ASSERT (SELECT wait_time_minutes || '/' || wait_time_charge_cup FROM public.rides WHERE id = v) = '10/500', 'not stored on the ride';
$c$);
CALL rehearsal.t('W3 a driver who arrives after the hour: from the arrival, as before', $c$
  v := rehearsal.ride(now() - interval '15 minutes', now() - interval '10 minutes', now());
  ASSERT rehearsal.charge(v) = '10/5/500', rehearsal.charge(v);
$c$);
CALL rehearsal.t('W4 a ride asked for now: from the arrival, as before', $c$
  v := rehearsal.ride(NULL, now() - interval '12 minutes', now());
  ASSERT rehearsal.charge(v) = '12/7/700', rehearsal.charge(v);
$c$);
CALL rehearsal.t('W5 without an arrival nothing is charged', $c$
  v := rehearsal.ride(now() - interval '10 minutes', now(), now());
  UPDATE public.rides SET driver_arrived_at = NULL WHERE id = v;
  ASSERT rehearsal.charge(v) = '0/0/0', rehearsal.charge(v);
$c$);
CALL rehearsal.t('W6 the minute costs what it costs at the agreed hour, not at the arrival', $c$
  INSERT INTO public.pricing_rules (service_type, per_wait_minute_rate_cup, time_window_start, time_window_end)
  VALUES ('moto_standard', 79, '08:00', '12:00'), ('moto_standard', 200, '00:00', '08:00');
  -- 08:00 in Cuba; the driver at 07:40, the trip at 08:10.
  v := rehearsal.ride('2026-12-12 12:00:00+00', '2026-12-12 11:40:00+00', '2026-12-12 12:10:00+00');
  ASSERT rehearsal.charge(v) = '10/5/395', rehearsal.charge(v);
$c$);
CALL rehearsal.t('W7 a ride asked with a past hour (not scheduled): from the arrival', $c$
  v := rehearsal.ride(now() - interval '10 minutes', now() - interval '30 minutes', now(), false);
  ASSERT rehearsal.charge(v) = '30/20/2000', rehearsal.charge(v);
$c$);

-- ── Support ─────────────────────────────────────────────────────────────────
CALL rehearsal.t('P1 what support sees before acting counts from the hour', $c$
  v := rehearsal.ride(now() - interval '10 minutes', now() - interval '30 minutes');
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, total) VALUES (v, 'estimate', 3000);
  j := public._active_ride_charge_preview((SELECT r2 FROM public.rides r2 WHERE r2.id = v), now());
  ASSERT (j ->> 'wait_cup') = '500' AND (j ->> 'total_cup') = '3500', j::text;
$c$);
CALL rehearsal.t('P2 support marks the trip started: the wait it records counts from the hour', $c$
  v := rehearsal.ride(now() - interval '10 minutes', now() - interval '30 minutes', now());
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_advance_active_ride(v, 'arrived_at_pickup', 'd7390000-0000-4000-8000-000000000001', 'el chofer no tiene red');
  ASSERT (j ->> 'status') = 'in_progress' AND (j ->> 'wait_cup') = '500', j::text;
$c$);

-- ── The verified no-show (00726): 5 minutes of waiting ───────────────────────
CALL rehearsal.t('N1 15 minutes at the pickup, 5 before the hour: not a no-show yet, and it says when', $c$
  v := rehearsal.ride(now() + interval '5 minutes', now() - interval '15 minutes');
  j := public._driver_cancellation_assess((SELECT r2 FROM public.rides r2 WHERE r2.id = v), 'no_show');
  ASSERT (j ->> 'no_show_verified') = 'false', j::text;
  ASSERT (j ->> 'changes_at')::timestamptz = now() + interval '10 minutes', 'changes at ' || (j ->> 'changes_at');
$c$);
CALL rehearsal.t('N2 6 minutes after the hour: a verified no-show', $c$
  v := rehearsal.ride(now() - interval '6 minutes', now() - interval '26 minutes');
  j := public._driver_cancellation_assess((SELECT r2 FROM public.rides r2 WHERE r2.id = v), 'no_show');
  ASSERT (j ->> 'no_show_verified') = 'true' AND (j ->> 'kind') = 'no_show_verified', j::text;
$c$);
CALL rehearsal.t('N3 a ride asked for now: 5 minutes from the arrival, as before', $c$
  v := rehearsal.ride(NULL, now() - interval '6 minutes');
  j := public._driver_cancellation_assess((SELECT r2 FROM public.rides r2 WHERE r2.id = v), 'no_show');
  ASSERT (j ->> 'no_show_verified') = 'true', 'six minutes: ' || j::text;
  UPDATE public.rides SET driver_arrived_at = now() - interval '4 minutes' WHERE id = v;
  j := public._driver_cancellation_assess((SELECT r2 FROM public.rides r2 WHERE r2.id = v), 'no_show');
  ASSERT (j ->> 'no_show_verified') = 'false' AND (j ->> 'changes_at')::timestamptz = now() + interval '1 minute', 'four minutes: ' || j::text;
$c$);

-- ── Who may run it, and nothing left behind ─────────────────────────────────
CALL rehearsal.t('G1 only the server runs _ride_wait_starts_at', $c$
  ASSERT to_regprocedure('public._ride_wait_starts_at(public.rides)') IS NOT NULL, 'missing';
  ASSERT NOT has_function_privilege('anon', 'public._ride_wait_starts_at(public.rides)', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public._ride_wait_starts_at(public.rides)', 'EXECUTE'), 'a client can run it';
$c$);
CALL rehearsal.t('G2 no function charges the wait from the arrival any more', $c$
  ASSERT NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                      AND p.prosrc ~ '_wait_charge_for\(\s*[a-z_]+\.service_type,\s*[a-z_]+\.driver_arrived_at'), 'one still does';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = 'public._driver_cancellation_assess(public.rides,text)'::regprocedure
                      AND p.prosrc ~ 'p_ride\.driver_arrived_at [<>]= now\(\)|p_ride\.driver_arrived_at > now\(\)'), 'the no-show still counts from the arrival';
$c$);
