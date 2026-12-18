-- Checks of 00744 (TG-82). Each failed one leaves a row in rehearsal._t_fail.
CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

-- ── Rides completed now ─────────────────────────────────────
-- Each case makes a ride in progress with an estimate snapshot of 2240 CUP and an estimated
-- duration of 1920 s, and the driver completes it passing what its caller passes today.
CREATE TABLE rehearsal.cases (k text PRIMARY KEY, result jsonb, err text);

CREATE FUNCTION rehearsal.run_case(p_k text, p_ride uuid, p_status text, p_pickup_ago interval,
                                   p_arrival_ago interval, p_passed integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  c_driver CONSTANT uuid := 'a0000000-0000-4000-8000-000000000001';
  c_profile CONSTANT uuid := 'd0000000-0000-4000-8000-000000000001';
  j jsonb; e text;
BEGIN
  INSERT INTO public.rides (id, customer_id, driver_id, status, estimated_fare_cup, estimated_distance_m,
                            estimated_duration_s, accepted_at, pickup_at)
  VALUES (p_ride, 'a0000000-0000-4000-8000-000000000002', c_profile, p_status::public.ride_status, 2240, 3200,
          1920, now() - interval '10 hours', now() - p_pickup_ago);
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
                                             distance_m, duration_s, subtotal, total, min_fare)
  VALUES (p_ride, 'estimate', 300, 120, 10, 3200, 1920, 2240, 2240, 580);
  IF p_arrival_ago IS NOT NULL THEN
    INSERT INTO public.ride_transitions (ride_id, from_status, to_status, created_at)
    VALUES (p_ride, 'in_progress', 'arrived_at_destination', now() - p_arrival_ago);
  END IF;
  PERFORM set_config('request.jwt.claim.sub', c_driver::text, true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    j := public.complete_ride_and_pay(p_ride, c_profile, 3200, p_passed);
  EXCEPTION WHEN OTHERS THEN e := SQLERRM;
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO rehearsal.cases VALUES (p_k, j, e);
END $$;

-- A "Ya terminé el viaje" (driver_finish_ride passes the estimate): picked up 15 min ago.
SELECT rehearsal.run_case('A', 'b0000000-0000-4000-8000-00000000000a', 'in_progress', interval '15 minutes', NULL, 1920);
-- B the app, on a phone an hour ahead: picked up 13 min ago, it sends 13 min + 1 h.
SELECT rehearsal.run_case('B', 'b0000000-0000-4000-8000-00000000000b', 'in_progress', interval '13 minutes', NULL, 4380);
-- C the driver marked the arrival 13 min after the pickup and charged 57 min later.
SELECT rehearsal.run_case('C', 'b0000000-0000-4000-8000-00000000000c', 'arrived_at_destination', interval '70 minutes',
                          interval '57 minutes', 4200);
-- D picked up 9 h ago (a ride left open): the app sends 9 h.
SELECT rehearsal.run_case('D', 'b0000000-0000-4000-8000-00000000000d', 'in_progress', interval '9 hours', NULL, 32400);
-- E no pickup time (moved to in progress by hand): the caller passes the estimate.
SELECT rehearsal.run_case('E', 'b0000000-0000-4000-8000-00000000000e', 'in_progress', NULL, NULL, 1920);
-- F a pickup time 200 years off (bad data): more seconds than an integer holds.
SELECT rehearsal.run_case('F', 'b0000000-0000-4000-8000-00000000000f', 'in_progress', interval '200 years', NULL, 1920);

SELECT rehearsal.t('C' || c.k || ' the completion goes through', c.err IS NULL, c.err) FROM rehearsal.cases c;

SELECT rehearsal.t('C' || e.k || ' ' || e.what, r.actual_duration_s IS NOT DISTINCT FROM e.want,
                   coalesce(r.actual_duration_s::text, 'NULL'))
FROM (VALUES
  ('A', 'stores the time from the pickup (900 s), not the estimate it was passed', 900),
  ('B', 'stores the server''s time (780 s), not the phone''s', 780),
  ('C', 'ends at the arrival at the destination (780 s), not at the charge', 780),
  ('D', 'stores nothing for more than 8 hours', NULL),
  ('E', 'stores nothing without a pickup time, never the estimate', NULL),
  ('F', 'stores nothing for a pickup time years off, and does not fail', NULL)) AS e(k, what, want)
JOIN public.rides r ON r.id = ('b0000000-0000-4000-8000-00000000000' || lower(e.k))::uuid;

-- The final snapshot carries the same measure (0 when unknown: the column is NOT NULL).
SELECT rehearsal.t('S' || e.k || ' the final snapshot has duration ' || e.want, s.duration_s IS NOT DISTINCT FROM e.want,
                   coalesce(s.duration_s::text, 'no final snapshot'))
FROM (VALUES ('A', 900), ('B', 780), ('C', 780), ('D', 0), ('E', 0), ('F', 0)) AS e(k, want)
LEFT JOIN public.ride_pricing_snapshots s
  ON s.ride_id = ('b0000000-0000-4000-8000-00000000000' || lower(e.k))::uuid AND s.snapshot_type = 'final';

-- The answer to the driver's app carries it too.
SELECT rehearsal.t('R' || c.k || ' complete_ride_and_pay returns actual_duration_s',
                   c.result ? 'actual_duration_s'
                   AND (c.result -> 'actual_duration_s') = coalesce(to_jsonb(r.actual_duration_s), 'null'::jsonb),
                   coalesce(c.result ->> 'actual_duration_s', 'missing'))
FROM rehearsal.cases c
JOIN public.rides r ON r.id = ('b0000000-0000-4000-8000-00000000000' || lower(c.k))::uuid;

-- Money does not change: the fare is the estimate snapshot's, the commission 15 % of it, in every case.
SELECT rehearsal.t('M' || c.k || ' the fare and the commission are the estimate''s',
                   r.status::text = 'completed' AND r.final_fare_cup = 2240
                   AND (SELECT sum(le.amount) FROM public.ledger_entries le
                        JOIN public.ledger_transactions lt ON lt.id = le.transaction_id
                        WHERE lt.reference_id = r.id AND le.amount > 0) = 336,
                   r.status::text || ' ' || coalesce(r.final_fare_cup::text, 'no fare'))
FROM rehearsal.cases c
JOIN public.rides r ON r.id = ('b0000000-0000-4000-8000-00000000000' || lower(c.k))::uuid
WHERE c.err IS NULL;

-- ── Rides completed before 00744 (the data fix) ─────────────
SELECT rehearsal.t('H' || right(e.id::text, 1) || ' ' || e.what, r.actual_duration_s IS NOT DISTINCT FROM e.want,
                   coalesce(r.actual_duration_s::text, 'NULL'))
FROM (VALUES
  ('c0000000-0000-4000-8000-000000000001'::uuid, '"Ya terminé el viaje" gets 889 s instead of the estimate', 889),
  ('c0000000-0000-4000-8000-000000000002'::uuid, 'the phone an hour ahead gets 1093 s, to the arrival', 1093),
  ('c0000000-0000-4000-8000-000000000003'::uuid, 'a disputed ride is measured too', 600),
  ('c0000000-0000-4000-8000-000000000004'::uuid, 'a ride with insurance is left as it is', 1920),
  ('c0000000-0000-4000-8000-000000000005'::uuid, 'a canceled ride is left as it is', NULL),
  ('c0000000-0000-4000-8000-000000000006'::uuid, 'no pickup time: the estimate is not kept as real', NULL),
  ('c0000000-0000-4000-8000-000000000007'::uuid, 'an arrival before the pickup does not count', 700)) AS e(id, what, want)
JOIN public.rides r ON r.id = e.id;

-- ── The measure is not for clients ──────────────────────────
SELECT rehearsal.t('G1 the measure exists', to_regprocedure('public._ride_real_duration_s(uuid,timestamptz,timestamptz)') IS NOT NULL);
SELECT rehearsal.t('G2 anon and authenticated cannot call the measure',
                   NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
                   AND has_function_privilege('service_role', p.oid, 'EXECUTE'))
FROM pg_proc p WHERE p.oid = to_regprocedure('public._ride_real_duration_s(uuid,timestamptz,timestamptz)');
SELECT rehearsal.t('G3 drivers still complete rides, anon does not',
                   has_function_privilege('authenticated', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
                   AND NOT has_function_privilege('anon', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE'));
