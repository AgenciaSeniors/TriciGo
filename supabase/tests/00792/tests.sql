-- Checks of the rehearsal of 00792 (TG-128): after the cron runs, no ride older than 2 years and
-- closed is linked to a person's account; nothing else changes.
DO $t$
DECLARE
  c_anon CONSTANT uuid := '00000000-0000-0000-0000-000000000099';
  v_res  jsonb;
  v_res2 jsonb;
  r      record;
  v_fn   record;
  v_keep_before text;
  v_keep_after  text;
  v_money_before text;
  v_money_after  text;
  v_side int;
  v_rides_before text;
  v_rides_after  text;
  v_kept_before  text;
  v_kept_after   text;
BEGIN
  -- Rows that must not change: every open case (R7, 1000 days old), every case of the recent
  -- ride (R4), and the venue still pending on R3.
  SELECT md5(string_agg(x, '|' ORDER BY x)) INTO v_keep_before FROM (
    SELECT to_jsonb(d)::text x FROM public.ride_disputes d WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(l)::text FROM public.lost_items l WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(i)::text FROM public.incident_reports i WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(t)::text FROM public.support_tickets t WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(m)::text FROM public.ticket_messages m WHERE ticket_id IN ('60000000-0000-0000-0000-000000000007', '60000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(m)::text FROM public.ride_messages m WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(s)::text FROM public.sms_log s WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(g)::text FROM public.guest_ride_sms_claims g WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(c)::text FROM public.driver_cancellations c WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(rv)::text FROM public.reviews rv WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(e)::text FROM public.cancellation_rating_events e WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(q)::text FROM public.poi_import_queue q WHERE ride_id = '10000000-0000-0000-0000-000000000004' OR status = 'pending'
  ) k;
  -- Money, statuses, ids, people and times of the rows that are cleared.
  SELECT md5(string_agg(x, '|' ORDER BY x)) INTO v_money_before FROM (
    SELECT concat_ws(',', id, ride_id, opened_by, respondent_id, status, reason, resolution, refund_amount_trc, resolved_at, created_at) x FROM public.ride_disputes
    UNION ALL SELECT concat_ws(',', id, ride_id, reporter_id, driver_id, status, category, driver_found, return_fee_cup, resolved_at) FROM public.lost_items
    UNION ALL SELECT concat_ws(',', id, ride_id, reported_by, status, resolved_at) FROM public.incident_reports
    UNION ALL SELECT concat_ws(',', id, ride_id, user_id, status, category, resolved_at) FROM public.support_tickets
    UNION ALL SELECT concat_ws(',', id, ride_id, user_id, event_type, status, created_at) FROM public.sms_log
    UNION ALL SELECT concat_ws(',', ride_id, outcome, driver_id) FROM public.guest_ride_sms_claims
    UNION ALL SELECT concat_ws(',', id, ride_id, kind, counted, strike, pause_minutes, pause_until, needs_review, review_reason, reviewed_at, created_at) FROM public.driver_cancellations
    UNION ALL SELECT concat_ws(',', id, ride_id, reviewer_id, reviewee_id, rating) FROM public.reviews
    UNION ALL SELECT concat_ws(',', id, ride_id, user_id, rating_value, role_at_event) FROM public.cancellation_rating_events
    UNION ALL SELECT concat_ws(',', id, ride_id, status, lat, lng) FROM public.poi_import_queue
  ) k;
  -- Round 5: money, statuses, codes and times of every ride, and the rows that keep their text
  -- (the driver cancellation in review, the recent ride and its cancellation).
  SELECT md5(string_agg(concat_ws(',', id, status, final_fare_cup, estimated_fare_cup, canceled_at,
           cancellation_reason_code, created_at), '|' ORDER BY id)) INTO v_rides_before FROM public.rides;
  SELECT md5(string_agg(x, '|' ORDER BY x)) INTO v_kept_before FROM (
    SELECT to_jsonb(c)::text x FROM public.driver_cancellations c
     WHERE ride_id IN ('10000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000014')
    UNION ALL SELECT to_jsonb(rr)::text FROM public.rides rr WHERE id = '10000000-0000-0000-0000-000000000014'
  ) k;
  DELETE FROM public.side_effects;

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


  -- T20: the resolved dispute of the old ride loses its free text; reason code, status and refund stay.
  IF EXISTS (SELECT 1 FROM public.ride_disputes WHERE id = '20000000-0000-0000-0000-000000000003'
              AND (description <> 'ANONYMIZED' OR respondent_message IS NOT NULL
                   OR resolution_notes IS NOT NULL OR admin_notes IS NOT NULL)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T20 old resolved dispute: description, respondent message, resolution and admin notes cleared',
      (SELECT concat_ws(' / ', description, respondent_message, resolution_notes, admin_notes)
         FROM public.ride_disputes WHERE id = '20000000-0000-0000-0000-000000000003'));
  END IF;
  -- T21: the returned lost item of the old ride loses its free text, the place and the contacts.
  IF EXISTS (SELECT 1 FROM public.lost_items WHERE id = '30000000-0000-0000-0000-000000000003'
              AND (description <> 'ANONYMIZED' OR driver_response IS NOT NULL OR return_location IS NOT NULL
                   OR return_notes IS NOT NULL OR admin_notes IS NOT NULL)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T21 old returned lost item: description, response, return place, notes cleared',
      (SELECT concat_ws(' / ', description, driver_response, return_location, return_notes, admin_notes)
         FROM public.lost_items WHERE id = '30000000-0000-0000-0000-000000000003'));
  END IF;
  -- T22: the closed incident, the chat, the closed ticket and its messages, the SMS log, the guest
  -- SMS, the reviewed driver cancellation, the review, the cancellation rating event and the
  -- processed venue of the old rides.
  IF EXISTS (SELECT 1 FROM public.incident_reports WHERE id = '40000000-0000-0000-0000-000000000003'
              AND (description <> 'ANONYMIZED' OR resolution_notes IS NOT NULL)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22a old resolved incident cleared', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.ride_messages WHERE id = '50000000-0000-0000-0000-000000000003' AND body <> 'ANONYMIZED') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22b old ride chat cleared', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.support_tickets WHERE id = '60000000-0000-0000-0000-000000000003'
              AND (subject <> 'ANONYMIZED' OR description IS NOT NULL))
     OR EXISTS (SELECT 1 FROM public.ticket_messages WHERE id = '61000000-0000-0000-0000-000000000003' AND message <> 'ANONYMIZED') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22c old closed ticket and its messages cleared', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.sms_log WHERE id = '70000000-0000-0000-0000-000000000003'
              AND (phone <> 'ANONYMIZED' OR message_body <> 'ANONYMIZED')) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22d old ride SMS log cleared', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.guest_ride_sms_claims WHERE ride_id = '10000000-0000-0000-0000-000000000006' AND body IS NOT NULL) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22e old guest SMS body cleared', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.driver_cancellations WHERE id = '80000000-0000-0000-0000-000000000001'
              AND (note IS NOT NULL OR review_note IS NOT NULL)) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22f old reviewed driver cancellation notes cleared', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.reviews WHERE id = '90000000-0000-0000-0000-000000000003' AND comment IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE id = '91000000-0000-0000-0000-000000000001' AND reason IS NOT NULL) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22g old review comment and cancellation reason cleared', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.poi_import_queue WHERE ride_id = '10000000-0000-0000-0000-000000000003'
              AND status = 'done' AND name <> 'ANONYMIZED') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T22h old processed venue name cleared', NULL);
  END IF;

  -- T23: open cases of old rides, cases of a recent ride and the pending venue are untouched.
  SELECT md5(string_agg(x, '|' ORDER BY x)) INTO v_keep_after FROM (
    SELECT to_jsonb(d)::text x FROM public.ride_disputes d WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(l)::text FROM public.lost_items l WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(i)::text FROM public.incident_reports i WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(t)::text FROM public.support_tickets t WHERE ride_id IN ('10000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(m)::text FROM public.ticket_messages m WHERE ticket_id IN ('60000000-0000-0000-0000-000000000007', '60000000-0000-0000-0000-000000000004')
    UNION ALL SELECT to_jsonb(m)::text FROM public.ride_messages m WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(s)::text FROM public.sms_log s WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(g)::text FROM public.guest_ride_sms_claims g WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(c)::text FROM public.driver_cancellations c WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(rv)::text FROM public.reviews rv WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(e)::text FROM public.cancellation_rating_events e WHERE ride_id = '10000000-0000-0000-0000-000000000004'
    UNION ALL SELECT to_jsonb(q)::text FROM public.poi_import_queue q WHERE ride_id = '10000000-0000-0000-0000-000000000004' OR status = 'pending'
  ) k;
  IF v_keep_after IS DISTINCT FROM v_keep_before OR v_keep_before IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T23 open cases, recent ride cases and the pending venue untouched', NULL);
  END IF;

  -- T24: ids, people, statuses, codes, money and times of the cleared rows did not change.
  SELECT md5(string_agg(x, '|' ORDER BY x)) INTO v_money_after FROM (
    SELECT concat_ws(',', id, ride_id, opened_by, respondent_id, status, reason, resolution, refund_amount_trc, resolved_at, created_at) x FROM public.ride_disputes
    UNION ALL SELECT concat_ws(',', id, ride_id, reporter_id, driver_id, status, category, driver_found, return_fee_cup, resolved_at) FROM public.lost_items
    UNION ALL SELECT concat_ws(',', id, ride_id, reported_by, status, resolved_at) FROM public.incident_reports
    UNION ALL SELECT concat_ws(',', id, ride_id, user_id, status, category, resolved_at) FROM public.support_tickets
    UNION ALL SELECT concat_ws(',', id, ride_id, user_id, event_type, status, created_at) FROM public.sms_log
    UNION ALL SELECT concat_ws(',', ride_id, outcome, driver_id) FROM public.guest_ride_sms_claims
    UNION ALL SELECT concat_ws(',', id, ride_id, kind, counted, strike, pause_minutes, pause_until, needs_review, review_reason, reviewed_at, created_at) FROM public.driver_cancellations
    UNION ALL SELECT concat_ws(',', id, ride_id, reviewer_id, reviewee_id, rating) FROM public.reviews
    UNION ALL SELECT concat_ws(',', id, ride_id, user_id, rating_value, role_at_event) FROM public.cancellation_rating_events
    UNION ALL SELECT concat_ws(',', id, ride_id, status, lat, lng) FROM public.poi_import_queue
  ) k;
  IF v_money_after IS DISTINCT FROM v_money_before OR v_money_before IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T24 ids, people, statuses, codes, money and times unchanged', NULL);
  END IF;
  -- T25: no lost item push and no dispute status trigger fired.
  SELECT count(*) INTO v_side FROM public.side_effects WHERE what IN ('lost_item_push', 'dispute_status_trigger');
  IF v_side <> 0 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T25 no push or status trigger fired', v_side::text);
  END IF;

  -- T26: one counter per table; the first run clears each case once, the second run 0.
  DECLARE
    k text;
  BEGIN
    FOREACH k IN ARRAY ARRAY['disputes_cleared', 'lost_items_cleared', 'incidents_cleared', 'messages_cleared',
      'tickets_cleared', 'ticket_messages_cleared', 'sms_cleared', 'guest_sms_cleared',
      'driver_cancellations_cleared', 'reviews_cleared', 'cancellation_events_cleared', 'poi_queue_cleared'] LOOP
      IF coalesce((v_res ->> k)::int, -1) <> 1 OR coalesce((v_res2 ->> k)::int, -1) <> 0 THEN
        INSERT INTO rehearsal._t_fail VALUES ('T26 ' || k || ' is 1 on the first run and 0 on the second',
          coalesce(v_res ->> k, 'null') || ' / ' || coalesce(v_res2 ->> k, 'null'));
      END IF;
    END LOOP;
  END;

  -- T27 (round 5, B1): a typed excess-distance reason is cleared on old closed rides, also on a
  -- ride the earlier bodies already anonymized; a valid code stays; a recent ride is untouched.
  IF EXISTS (SELECT 1 FROM public.rides WHERE id IN ('10000000-0000-0000-0000-000000000008',
               '10000000-0000-0000-0000-000000000009') AND excess_distance_reason IS NOT NULL) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T27a old rides: typed excess reason cleared',
      (SELECT string_agg(excess_distance_reason, ' | ') FROM public.rides
        WHERE id IN ('10000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000009')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000003'
                  AND excess_distance_reason = 'street_blocked') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T27b old ride: valid excess code kept', NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000004'
                  AND excess_distance_reason = 'other: Calle cerrada en Reina 300, cliente Persona Prueba') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T27c recent ride: excess reason untouched', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM public.rides
              WHERE created_at < now() - interval '730 days' AND status IN ('completed', 'canceled', 'disputed')
                AND excess_distance_reason IS NOT NULL
                AND excess_distance_reason NOT IN ('extra_stop', 'street_blocked', 'destination_changed',
                                                   'traffic_long_detour', 'other')) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T27d no old closed ride keeps a typed excess reason', NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000008'
                  AND customer_id = c_anon AND pickup_address = 'ANONYMIZED') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T27e old ride with an excess reason is anonymized too', NULL);
  END IF;

  -- T28 (round 5, B2): a typed driver cancellation reason is cleared once the record is out of
  -- review; a valid code stays; a record in review and a recent one keep everything.
  IF EXISTS (SELECT 1 FROM public.driver_cancellations
              WHERE ride_id = '10000000-0000-0000-0000-000000000011' AND reason_code IS NOT NULL) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T28a old cancellation: typed reason_code cleared',
      (SELECT reason_code FROM public.driver_cancellations WHERE ride_id = '10000000-0000-0000-0000-000000000011'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.driver_cancellations
                  WHERE ride_id = '10000000-0000-0000-0000-000000000012' AND reason_code = 'too_far')
     OR NOT EXISTS (SELECT 1 FROM public.driver_cancellations
                  WHERE ride_id = '10000000-0000-0000-0000-000000000001' AND reason_code = 'rider_asked') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T28b old cancellations: valid reason codes kept', NULL);
  END IF;
  SELECT md5(string_agg(x, '|' ORDER BY x)) INTO v_kept_after FROM (
    SELECT to_jsonb(c)::text x FROM public.driver_cancellations c
     WHERE ride_id IN ('10000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000014')
    UNION ALL SELECT to_jsonb(rr)::text FROM public.rides rr WHERE id = '10000000-0000-0000-0000-000000000014'
  ) k;
  IF v_kept_after IS DISTINCT FROM v_kept_before OR v_kept_before IS NULL
     OR (SELECT count(*) FROM public.driver_cancellations
          WHERE ride_id IN ('10000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000014')
            AND reason_code LIKE 'Persona Prueba%') <> 2 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T28c cancellation in review and recent ride untouched', NULL);
  END IF;

  -- T29: one counter for each new cleanup; the second run clears 0.
  IF coalesce((v_res ->> 'excess_reasons_cleared')::int, -1) <> 2
     OR coalesce((v_res2 ->> 'excess_reasons_cleared')::int, -1) <> 0
     OR coalesce((v_res ->> 'driver_cancel_reasons_cleared')::int, -1) <> 1
     OR coalesce((v_res2 ->> 'driver_cancel_reasons_cleared')::int, -1) <> 0
     OR coalesce((v_res2 ->> 'anonymized_rows')::int, -1) <> 0 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T29 excess 2 and cancellation reasons 1 on the first run, 0 on the second',
      coalesce(v_res ->> 'excess_reasons_cleared', 'null') || '/' || coalesce(v_res ->> 'driver_cancel_reasons_cleared', 'null')
      || ' then ' || coalesce(v_res2 ->> 'excess_reasons_cleared', 'null') || '/'
      || coalesce(v_res2 ->> 'driver_cancel_reasons_cleared', 'null'));
  END IF;

  -- T30: money, statuses, codes and times of every ride did not change.
  SELECT md5(string_agg(concat_ws(',', id, status, final_fare_cup, estimated_fare_cup, canceled_at,
           cancellation_reason_code, created_at), '|' ORDER BY id)) INTO v_rides_after FROM public.rides;
  IF v_rides_after IS DISTINCT FROM v_rides_before OR v_rides_before IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T30 ride money, statuses, codes and times unchanged', NULL);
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
  IF v_fn.md5 <> 'aff120be6d5ad951077577052e985ac4' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T12 the body is the 00792 one', v_fn.md5);
  END IF;
END
$t$;
