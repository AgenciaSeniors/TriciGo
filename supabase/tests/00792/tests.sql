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
