-- Checks of the rehearsal of 00792 (TG-128): after the cron runs, no ride older than 2 years and
-- closed is linked to a person's account; nothing else changes.
DO $t$
DECLARE
  c_anon CONSTANT uuid := '00000000-0000-0000-0000-000000000099';
  v_res  jsonb;
  v_res2 jsonb;
  r      record;
  v_fn   record;
BEGIN
  SET LOCAL ROLE service_role;   -- the cron's caller; SECURITY DEFINER runs it as postgres
  v_res := public.anonymize_old_rides();
  v_res2 := public.anonymize_old_rides();
  RESET ROLE;

  -- T1: the old ride the passenger canceled.
  SELECT * INTO r FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  IF r.customer_id <> c_anon OR r.driver_id IS NOT NULL OR r.vehicle_id IS NOT NULL
     OR r.pickup_address <> 'ANONYMIZED' OR r.dropoff_address <> 'ANONYMIZED'
     OR r.cancellation_reason IS NOT NULL OR r.share_token IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 old canceled ride: the 00427 columns are scrubbed', NULL);
  END IF;
  IF r.canceled_by IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 old canceled ride: canceled_by is cleared', r.canceled_by::text);
  END IF;
  IF r.pickup_notes IS NOT NULL OR r.dropoff_notes IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 old canceled ride: the notes are cleared', r.pickup_notes);
  END IF;
  IF r.status <> 'canceled' OR r.canceled_at IS NULL OR r.cancellation_reason_code <> 'changed_plans'
     OR r.pickup_location IS NULL OR r.estimated_fare_cup <> 2000 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 old canceled ride: status, times, code, coordinates and fare stay', NULL);
  END IF;

  -- T5: a ride the 00427 body already anonymized still had canceled_by: the next run clears it.
  SELECT * INTO r FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000002';
  IF r.canceled_by IS NOT NULL OR r.cancellation_reason_code <> 'too_far' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 already anonymized ride: canceled_by is cleared', r.canceled_by::text);
  END IF;

  -- T6: old completed ride: unlinked, fare and coordinates kept.
  SELECT * INTO r FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000003';
  IF r.customer_id <> c_anon OR r.driver_id IS NOT NULL OR r.vehicle_id IS NOT NULL
     OR r.dropoff_notes IS NOT NULL OR r.final_fare_cup <> 2500 OR r.dropoff_location IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T6 old completed ride: unlinked, fare and coordinates kept', NULL);
  END IF;

  -- T7: a recent ride and an old one still in progress are not touched.
  IF NOT EXISTS (SELECT 1 FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000004'
                 AND customer_id = 'a0000000-0000-0000-0000-00000000000a'
                 AND canceled_by = 'a0000000-0000-0000-0000-00000000000a'
                 AND vehicle_id IS NOT NULL AND pickup_notes = 'nota' AND share_token = 'tok4')
     OR NOT EXISTS (SELECT 1 FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000005'
                 AND customer_id = 'a0000000-0000-0000-0000-00000000000a'
                 AND driver_id IS NOT NULL AND vehicle_id IS NOT NULL AND pickup_notes = 'nota') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T7 recent and open rides are not touched', NULL);
  END IF;

  -- T8: the old guest ride loses the guest contact (00769 guard, same UPDATE).
  IF NOT EXISTS (SELECT 1 FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000006'
                 AND customer_id = c_anon AND passenger_name IS NULL AND passenger_phone IS NULL
                 AND NOT requester_rides_along) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T8 old guest ride: contact cleared, slot kept', NULL);
  END IF;

  -- T9: nothing closed and older than 730 days is linked to an account after one run.
  IF EXISTS (SELECT 1 FROM public.rides
             WHERE created_at < now() - interval '730 days' AND status IN ('completed', 'canceled', 'disputed')
               AND (customer_id <> c_anon OR driver_id IS NOT NULL OR vehicle_id IS NOT NULL
                    OR canceled_by IS NOT NULL OR pickup_notes IS NOT NULL OR dropoff_notes IS NOT NULL
                    OR passenger_name IS NOT NULL OR passenger_phone IS NOT NULL)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T9 no old closed ride is linked to an account', NULL);
  END IF;

  -- T10: same return shape; the second run finds nothing.
  IF NOT (v_res ? 'anonymized_rows' AND v_res ? 'threshold_date' AND v_res ? 'ran_at')
     OR (v_res2 ->> 'anonymized_rows')::int <> 0 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T10 return shape kept, second run anonymizes 0', v_res::text || ' / ' || v_res2::text);
  END IF;

  -- T13: the stops of old closed rides lose their address; coordinates, order and fare stay.
  IF EXISTS (SELECT 1 FROM public.ride_waypoints
              WHERE ride_id IN ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000003',
                                '10000000-0000-0000-0000-000000000007')
                AND address <> 'ANONYMIZED') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T13 old closed rides: stop addresses cleared',
      (SELECT string_agg(address, ' | ') FROM public.ride_waypoints
        WHERE address <> 'ANONYMIZED'
          AND ride_id IN ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000003',
                          '10000000-0000-0000-0000-000000000007')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ride_waypoints WHERE ride_id = '10000000-0000-0000-0000-000000000001'
                  AND latitude = 23.1401 AND longitude = -82.3601 AND sort_order = 1)
     OR (SELECT estimated_fare_cup FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001') <> 2000 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T14 old closed rides: stop coordinates, order and fare kept', NULL);
  END IF;

  -- T15: the package details of old closed rides lose the free text and the recipient.
  IF EXISTS (SELECT 1 FROM public.delivery_details
              WHERE ride_id IN ('10000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000007')
                AND (pickup_description IS NOT NULL OR dropoff_description IS NOT NULL OR notes IS NOT NULL
                     OR special_instructions IS NOT NULL OR package_description IS NOT NULL
                     OR recipient_name IS NOT NULL OR recipient_phone IS NOT NULL OR delivery_otp IS NOT NULL)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15 old closed rides: delivery text and recipient cleared',
      (SELECT string_agg(coalesce(notes, '-') || '/' || coalesce(recipient_name, '-'), ' | ')
         FROM public.delivery_details
        WHERE ride_id IN ('10000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000007')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delivery_details WHERE ride_id = '10000000-0000-0000-0000-000000000003'
                  AND package_type = 'box' AND package_category = 'parcel' AND estimated_weight = '2kg'
                  AND estimated_weight_kg = 2.0 AND delivery_vehicle_type = 'moto'
                  AND delivery_photo_url = 'https://x/d3.jpg' AND pickup_photo_url = 'https://x/p3.jpg') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T16 old closed rides: package type, category, weight, vehicle and photo URLs kept', NULL);
  END IF;

  -- T17: a recent ride and an old one still in progress keep their stops and package details.
  IF (SELECT count(*) FROM public.ride_waypoints
       WHERE (ride_id = '10000000-0000-0000-0000-000000000004' AND address = 'Parada reciente')
          OR (ride_id = '10000000-0000-0000-0000-000000000005' AND address = 'Parada abierta')) <> 2
     OR (SELECT count(*) FROM public.delivery_details
          WHERE ride_id IN ('10000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000005')
            AND notes IS NOT NULL AND recipient_name IS NOT NULL AND recipient_phone IS NOT NULL
            AND delivery_otp IS NOT NULL AND pickup_description IS NOT NULL
            AND special_instructions IS NOT NULL AND package_description IS NOT NULL) <> 2
     -- 2000 + 500 from inserting its stop in the scaffold (recalc stand-in); the run adds nothing.
     OR (SELECT estimated_fare_cup FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000005') <> 2500 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T17 recent and open rides keep their stops and package details', NULL);
  END IF;

  -- T18: the second run clears nothing anywhere.
  IF coalesce((v_res2 ->> 'waypoints_cleared')::int, -1) <> 0
     OR coalesce((v_res2 ->> 'deliveries_cleared')::int, -1) <> 0
     OR coalesce((v_res ->> 'waypoints_cleared')::int, -1) <> 3
     OR coalesce((v_res ->> 'deliveries_cleared')::int, -1) <> 2 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T18 first run clears 3 stops and 2 deliveries, second run 0', v_res::text || ' / ' || v_res2::text);
  END IF;

  -- T19: money rows are not touched.
  IF NOT EXISTS (SELECT 1 FROM public.wallet_accounts WHERE id = 'f0000000-0000-0000-0000-00000000000a'
                  AND user_id = 'a0000000-0000-0000-0000-00000000000a' AND balance = 4000)
     OR NOT EXISTS (SELECT 1 FROM public.ledger_transactions WHERE id = 'f1000000-0000-0000-0000-000000000003'
                  AND reference_id = '10000000-0000-0000-0000-000000000003'
                  AND user_id = 'a0000000-0000-0000-0000-00000000000a' AND description = 'Viaje de Ana') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T19 wallet and ledger rows untouched', NULL);
  END IF;

  -- T11: SECURITY DEFINER, search_path, owner and grants as in 00342.
  SELECT p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) AS owner, md5(replace(p.prosrc, chr(13), '')) AS md5
    INTO v_fn FROM pg_proc p WHERE p.oid = 'public.anonymize_old_rides()'::regprocedure;
  IF NOT v_fn.prosecdef OR v_fn.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog']
     OR v_fn.owner <> 'postgres'
     OR has_function_privilege('anon', 'public.anonymize_old_rides()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.anonymize_old_rides()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.anonymize_old_rides()', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T11 security definer, search_path, owner and grants unchanged', NULL);
  END IF;
  IF v_fn.md5 <> 'b0d5de5907e56c09c6543e67067db421' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T12 the body is the 00792 one', v_fn.md5);
  END IF;
END
$t$;
