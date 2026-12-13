-- Checks of the 00751 rehearsal. A check that does not hold inserts a row into rehearsal._t_fail.

-- S0: the scaffold's trigger is the production body (00635 + 00678 patches).
DO $t$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.send_ride_receipt_email()'::regprocedure)
       <> '41ecd20713dc554384c356291012c478' THEN
    INSERT INTO rehearsal._t_fail VALUES ('S0 scaffold trigger body is the production one', NULL);
  END IF;
END
$t$;

-- Seed: a rider, a driver, three rides.
INSERT INTO public.users (id, email, full_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'rider@x.test', 'Ana Rider'),
  ('a0000000-0000-4000-8000-000000000002', 'driver@x.test', 'Beto Driver');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002');
INSERT INTO public.rides (id, customer_id, driver_id, status, service_type, payment_method,
                          pickup_address, dropoff_address, estimated_distance_m, estimated_duration_s,
                          actual_distance_m, actual_duration_s, estimated_fare_cup, final_fare_cup, created_at)
VALUES
  -- estimate and final snapshots, actuals, a final fare
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000001', 'in_progress', 'moto_standard', 'cash',
   'Calle 23 e/ L y M', 'Hotel Nacional', 4800, 900, 5123, 1111, 2500, 2400, now() - interval '30 minutes'),
  -- no driver, no snapshot, no distances, no final fare
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
   NULL, 'in_progress', 'triciclo_basico', 'tricicoin',
   'Capitolio', 'Malecon', NULL, NULL, NULL, NULL, 1505, NULL, now() - interval '20 minutes'),
  -- only an estimate snapshot, no final fare: the fare falls back to the snapshot total
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000001', 'in_progress', 'auto_standard', 'mixed',
   'Plaza', 'Vedado', 3000, 600, NULL, 640, 3100, NULL, now() - interval '10 minutes');
INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
                                           distance_m, duration_s, surge_multiplier, subtotal, total, created_at)
VALUES
  ('b0000000-0000-4000-8000-000000000001', 'estimate', 300, 237, 12, 4800, 900, 1.2, 2400, 2500, now() - interval '30 minutes'),
  ('b0000000-0000-4000-8000-000000000001', 'final', 999, 999, 999, 5123, 1111, 3, 9999, 9999, now()),
  ('b0000000-0000-4000-8000-000000000003', 'estimate', 400, 300, 15, 3000, 600, 1, 3050, 3050, now() - interval '10 minutes');

-- Complete the three rides: the trigger queues one receipt each.
UPDATE public.rides SET status = 'completed', completed_at = now() - interval '1 minute'
WHERE id IN ('b0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002',
             'b0000000-0000-4000-8000-000000000003');

DO $t$
DECLARE
  v_ride uuid;
  v_queued jsonb;
  v_built jsonb;
BEGIN
  IF (SELECT count(*) FROM net.http_request_queue WHERE body->>'template' = 'ride_receipt') <> 3 THEN
    INSERT INTO rehearsal._t_fail VALUES ('S1 the trigger queued three receipts',
      (SELECT count(*)::text FROM net.http_request_queue));
  END IF;

  IF to_regprocedure('public._ride_receipt_email_data(uuid)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the migration creates public._ride_receipt_email_data(uuid)', NULL);
    RETURN;
  END IF;

  -- T2: for each completed ride, the function returns the data the trigger sent.
  FOREACH v_ride IN ARRAY ARRAY['b0000000-0000-4000-8000-000000000001',
                                'b0000000-0000-4000-8000-000000000002',
                                'b0000000-0000-4000-8000-000000000003']::uuid[] LOOP
    SELECT q.body->'data' INTO v_queued
    FROM net.http_request_queue q JOIN public.rides r ON r.pickup_address = q.body->'data'->>'pickup_address'
    WHERE r.id = v_ride;
    EXECUTE 'SELECT public._ride_receipt_email_data($1)' INTO v_built USING v_ride;
    IF v_queued IS NULL OR v_built IS DISTINCT FROM v_queued THEN
      INSERT INTO rehearsal._t_fail VALUES ('T2 data of ride ' || v_ride || ' matches the trigger',
        'trigger ' || coalesce(v_queued::text, 'none') || ' / function ' || coalesce(v_built::text, 'none'));
    END IF;
  END LOOP;

  -- T3: the breakdown skips the final snapshot, as the trigger does (00678).
  EXECUTE 'SELECT public._ride_receipt_email_data($1)' INTO v_built
    USING 'b0000000-0000-4000-8000-000000000001'::uuid;
  IF (v_built->>'base_fare')::numeric <> 300 OR (v_built->>'final_fare')::numeric <> 2400
     OR v_built->>'driver_name' <> 'Beto Driver' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 ride 1 breakdown from the estimate, final fare, driver name', v_built::text);
  END IF;

  -- T4: an unknown ride gives NULL.
  EXECUTE 'SELECT public._ride_receipt_email_data($1)' INTO v_built
    USING 'b0000000-0000-4000-8000-0000000000ff'::uuid;
  IF v_built IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 an unknown ride gives NULL', v_built::text);
  END IF;

  -- T5: only the service runs it.
  IF has_function_privilege('anon', 'public._ride_receipt_email_data(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._ride_receipt_email_data(uuid)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 clients cannot run _ride_receipt_email_data', NULL);
  END IF;
  IF NOT has_function_privilege('service_role', 'public._ride_receipt_email_data(uuid)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 service_role can run _ride_receipt_email_data', NULL);
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public._ride_receipt_email_data(uuid)'::regprocedure) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T7 _ride_receipt_email_data is SECURITY DEFINER', NULL);
  END IF;
END
$t$;

-- Driver receipt: values match getReceiptData(ride, 'driver'), independently of rider data.
UPDATE public.rides SET tip_amount = 100 WHERE id = 'b0000000-0000-4000-8000-000000000001';
UPDATE public.ride_pricing_snapshots SET commission_rate = 0.15, commission_amount = 360
WHERE snapshot_type = 'final';
-- An estimate must never supply a driver commission.
UPDATE public.ride_pricing_snapshots SET commission_rate = 0.9, commission_amount = 999
WHERE snapshot_type = 'estimate';
INSERT INTO public.ride_waypoints (ride_id, address, sort_order) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'Second stop', 2),
  ('b0000000-0000-4000-8000-000000000001', 'First stop', 1),
  ('b0000000-0000-4000-8000-000000000001', '   ', 3),
  ('b0000000-0000-4000-8000-000000000001', NULL, 4);

DO $t$
DECLARE
  v_built jsonb;
BEGIN
  IF to_regprocedure('public._ride_driver_receipt_email_data(uuid)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('D1 migration creates driver receipt function', NULL);
    RETURN;
  END IF;
  v_built := public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-000000000001');
  IF v_built IS NULL OR NOT v_built @> '{"gross_fare":2400,"commission_rate":0.15,"commission_amount":360,"tip_amount":100,"net_earnings":2140,
                      "stops":["First stop","Second stop"],"distance_km":5.123,"duration_minutes":18.5166666666666667,
                      "pickup_address":"Calle 23 e/ L y M","dropoff_address":"Hotel Nacional",
                      "service_type":"moto_standard","payment_method":"cash"}'::jsonb
     OR v_built->'stops' <> '["First stop","Second stop"]'::jsonb
     OR v_built ? 'passenger_name' OR v_built ? 'customer_name'
     OR v_built->'completed_at' IS DISTINCT FROM
        (SELECT to_jsonb(completed_at) FROM public.rides WHERE id = 'b0000000-0000-4000-8000-000000000001')
     OR v_built->'created_at' IS DISTINCT FROM
        (SELECT to_jsonb(created_at) FROM public.rides WHERE id = 'b0000000-0000-4000-8000-000000000001') THEN
    INSERT INTO rehearsal._t_fail VALUES ('D2 final snapshot and ordered route match driver PDF', v_built::text);
  END IF;
  -- No final snapshot: zero commission even if an estimate has a commission.
  UPDATE public.rides SET final_fare_cup = 2400, tip_amount = 100 WHERE id = 'b0000000-0000-4000-8000-000000000003';
  v_built := public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-000000000003');
  IF v_built IS NULL OR NOT v_built @> '{"gross_fare":2400,"commission_rate":0,"commission_amount":0,"tip_amount":100,"net_earnings":2500,
                      "stops":[],"distance_km":3}'::jsonb
     OR (v_built->>'duration_minutes')::numeric IS DISTINCT FROM 640 / 60.0 THEN
    INSERT INTO rehearsal._t_fail VALUES ('D3 no final snapshot, estimate distance and actual duration', v_built::text);
  END IF;
  UPDATE public.rides SET final_fare_cup = 2405 WHERE id = 'b0000000-0000-4000-8000-000000000001';
  UPDATE public.ride_pricing_snapshots SET commission_rate = 0.1, commission_amount = NULL WHERE snapshot_type = 'final';
  v_built := public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-000000000001');
  IF v_built IS NULL OR NOT v_built @> '{"gross_fare":2405,"commission_amount":241,"net_earnings":2264}'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('D4 null commission rounds halves up like Math.round', v_built::text);
  END IF;
  -- R1-01: this measurement fixture is charged, even though its rider receipt tested a legacy fallback.
  UPDATE public.rides SET final_fare_cup = 1505 WHERE id = 'b0000000-0000-4000-8000-000000000002';
  v_built := public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-000000000002');
  IF v_built IS NULL OR NOT v_built @> '{"distance_km":0,"duration_minutes":0,"tip_amount":0,"stops":[]}'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('D5 missing measurements and tip default to zero', v_built::text);
  END IF;
  IF public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-0000000000ff') IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('D6 unknown ride returns NULL', NULL);
  END IF;
  IF has_function_privilege('anon', 'public._ride_driver_receipt_email_data(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._ride_driver_receipt_email_data(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public._ride_driver_receipt_email_data(uuid)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('D7 only service_role can execute driver receipt', NULL);
  END IF;
  IF (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_catalog']
      FROM pg_proc WHERE oid = 'public._ride_driver_receipt_email_data(uuid)'::regprocedure) IS DISTINCT FROM true THEN
    INSERT INTO rehearsal._t_fail VALUES ('D8 driver receipt is SECURITY DEFINER with fixed search_path', NULL);
  END IF;
END
$t$;

SET ROLE anon;
DO $t$
BEGIN
  IF to_regprocedure('public._ride_driver_receipt_email_data(uuid)') IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-000000000001');
    INSERT INTO rehearsal._t_fail VALUES ('D9 anon execution must be denied', NULL);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$t$;
RESET ROLE;
SET ROLE authenticated;
DO $t$
BEGIN
  IF to_regprocedure('public._ride_driver_receipt_email_data(uuid)') IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-000000000001');
    INSERT INTO rehearsal._t_fail VALUES ('D10 authenticated execution must be denied', NULL);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$t$;
RESET ROLE;
SET ROLE service_role;
DO $t$
BEGIN
  IF to_regprocedure('public._ride_driver_receipt_email_data(uuid)') IS NULL THEN RETURN; END IF;
  IF public._ride_driver_receipt_email_data('b0000000-0000-4000-8000-000000000001')->>'commission_amount' IS DISTINCT FROM '241' THEN
    INSERT INTO rehearsal._t_fail VALUES ('D11 service_role can read the driver receipt', NULL);
  END IF;
END
$t$;
RESET ROLE;

-- R1-01: a dispute opened before completion can be resolved to completed without a charge.
-- Neither status alone authorizes an income statement; each charge field is required.
DO $t$
DECLARE
  v_ride constant uuid := 'b0000000-0000-4000-8000-000000000004';
  v_status public.ride_status;
  v_completed_at timestamptz;
  v_fare integer;
  v_built jsonb;
BEGIN
  IF to_regprocedure('public._ride_driver_receipt_email_data(uuid)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('R1-01 driver receipt function exists', NULL);
    RETURN;
  END IF;
  INSERT INTO public.rides (id, customer_id, driver_id, status, service_type, payment_method,
                            pickup_address, dropoff_address)
  VALUES (v_ride, 'a0000000-0000-4000-8000-000000000001',
          'd0000000-0000-4000-8000-000000000001', 'disputed', 'moto_standard', 'cash',
          'Uncharged pickup', 'Uncharged destination');
  FOREACH v_status IN ARRAY ARRAY['disputed', 'completed']::public.ride_status[] LOOP
    FOR v_completed_at, v_fare IN
      SELECT * FROM (VALUES (NULL::timestamptz, NULL::integer),
                            (NULL::timestamptz, 2400),
                            ('2026-12-12T15:00:00Z'::timestamptz, NULL::integer)) AS missing(completed_at, fare)
    LOOP
      UPDATE public.rides SET status = v_status, completed_at = v_completed_at, final_fare_cup = v_fare
      WHERE id = v_ride;
      v_built := public._ride_driver_receipt_email_data(v_ride);
      IF v_built IS NOT NULL THEN
        INSERT INTO rehearsal._t_fail VALUES ('R1-01 uncharged ' || v_status || ' has no driver receipt',
          'completed_at=' || coalesce(v_completed_at::text, 'NULL') || ', fare=' || coalesce(v_fare::text, 'NULL') || ', receipt=' || v_built::text);
      END IF;
    END LOOP;
    FOREACH v_fare IN ARRAY ARRAY[2400, 0] LOOP
      UPDATE public.rides SET status = v_status, completed_at = '2026-12-12T15:00:00Z', final_fare_cup = v_fare
      WHERE id = v_ride;
      v_built := public._ride_driver_receipt_email_data(v_ride);
      IF v_built IS NULL OR (v_built->>'gross_fare')::integer IS DISTINCT FROM v_fare THEN
        INSERT INTO rehearsal._t_fail VALUES ('R1-01 charged ' || v_status || ' keeps its driver receipt', coalesce(v_built::text, 'NULL'));
      END IF;
    END LOOP;
  END LOOP;
END
$t$;
