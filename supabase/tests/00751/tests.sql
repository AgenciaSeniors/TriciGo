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
