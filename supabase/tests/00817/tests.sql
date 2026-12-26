-- Rides completed the way complete_ride_and_pay does it: the final snapshot, the UPDATE that marks the
-- ride completed and, after it in the same transaction, the UPDATE that writes the payment.
-- payloads.json holds the exact `data` each one has to queue.
SET timezone = 'UTC';

INSERT INTO public.users (id, email, full_name, preferred_language) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'es@x.test', 'Ana Prueba', 'es'),
  ('a0000000-0000-4000-8000-000000000002', 'en@x.test', 'Ben Test', 'en'),
  ('a0000000-0000-4000-8000-000000000003', 'pt@x.test', 'Bia Teste', 'pt'),
  ('a0000000-0000-4000-8000-000000000004', 'blank@x.test', 'Sin Idioma', ' '),
  ('a0000000-0000-4000-8000-000000000005', NULL, 'Sin Correo', 'es'),
  ('a0000000-0000-4000-8000-000000000009', 'driver@x.test', 'Dario Prueba', 'es');
INSERT INTO public.driver_profiles VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000009');
INSERT INTO public.zones VALUES ('e0000000-0000-4000-8000-000000000001', 'Aeropuerto José Martí');
INSERT INTO public.pricing_rules VALUES ('f0000000-0000-4000-8000-000000000001', '06:00', '12:00');

-- 11:00 in Cuba (UTC-4 that winter), inside the 06:00 to 12:00 band.
INSERT INTO public.rides (id, customer_id, driver_id, status, ride_mode, service_type, payment_method,
    pickup_address, dropoff_address, estimated_distance_m, estimated_duration_s, estimated_fare_cup,
    discount_amount_cup, shared_ride_discount_cup, fare_raise_cup, fare_raise_pct,
    wait_time_charge_cup, wait_time_minutes, surge_multiplier, created_at)
VALUES
  -- 1: cash, the plain ride, in Spanish.
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'in_progress', 'passenger', 'moto_standard', 'cash', 'El Capitolio', 'Hotel Nacional', 4200, 900, 2400,
   0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  -- 2: everything at once, in English, paid with TriciCoin that the wallet does not cover.
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'arrived_at_destination', 'passenger', 'triciclo_basico', 'tricicoin', 'El Capitolio', 'Miramar', 9000, 2400, 10800,
   1200, 700, 900, 10, 237, 3, 1.3, '2026-12-20T15:00:00Z'),
  -- 3: the airport minimum, in Portuguese.
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001',
   'in_progress', 'passenger', 'auto_standard', 'cash', 'Terminal 3', 'Boyeros', 5000, 900, 24500,
   0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  -- 4: an old ride without the estimate snapshot; its rider has a blank language.
  ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000001',
   'in_progress', 'passenger', 'moto_standard', 'cash', 'Vedado', 'Cerro', 3000, 600, 1500,
   0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  -- 5: completed and canceled in the same transaction. 6: completed without ever being charged.
  ('b0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', NULL,
   'in_progress', 'passenger', 'moto_standard', 'cash', 'A5', 'B5', 1000, 100, 1000, 0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  ('b0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', NULL,
   'disputed', 'passenger', 'moto_standard', 'cash', 'A6', 'B6', 1000, 100, 1000, 0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  -- 7: a delivery (it has its own e-mail). 8: a rider without a proven address.
  ('b0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', NULL,
   'in_progress', 'cargo', 'moto_standard', 'cash', 'A7', 'B7', 1000, 100, 1000, 0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  ('b0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000005', NULL,
   'in_progress', 'passenger', 'moto_standard', 'cash', 'A8', 'B8', 1000, 100, 1000, 0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  -- 9: a ride whose breakdown cannot be read (below).
  ('b0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', NULL,
   'in_progress', 'passenger', 'moto_standard', 'cash', 'A9', 'B9', 1000, 100, 1000, 0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z'),
  -- 11 (run.sh uses 10): goes from in_progress to completed without a final fare. 6 stops at its old status (disputed), so
  -- only this one reaches the check of the fare.
  ('b0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000001', NULL,
   'in_progress', 'passenger', 'moto_standard', 'cash', 'A11', 'B11', 1000, 100, 1000, 0, 0, 0, 0, 0, 0, 1.0, '2026-12-20T15:00:00Z');

INSERT INTO public.ride_waypoints VALUES
  ('b0000000-0000-4000-8000-000000000002', 'Calle 23 y 12', 2),
  ('b0000000-0000-4000-8000-000000000002', 'Plaza de la Revolución', 1);

INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
    distance_m, duration_s, surge_multiplier, subtotal, total, pre_waypoints_total, zone_min_fare,
    pricing_zone_id, pricing_rule_id, default_commission_rate_snapshot, created_at)
SELECT r.id, 'estimate', 300, 200, 10, r.estimated_distance_m, r.estimated_duration_s, r.surge_multiplier,
       r.estimated_fare_cup, r.estimated_fare_cup,
       CASE WHEN r.id = 'b0000000-0000-4000-8000-000000000002' THEN 8400 END,
       CASE WHEN r.id = 'b0000000-0000-4000-8000-000000000003' THEN 24500 END,
       CASE WHEN r.id = 'b0000000-0000-4000-8000-000000000003' THEN 'e0000000-0000-4000-8000-000000000001'::uuid END,
       CASE WHEN r.id <> 'b0000000-0000-4000-8000-000000000003' THEN 'f0000000-0000-4000-8000-000000000001'::uuid END,
       0.15, r.created_at
FROM public.rides r WHERE r.id <> 'b0000000-0000-4000-8000-000000000004';

CREATE FUNCTION pg_temp.complete(p_ride uuid, p_fare integer) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
      distance_m, duration_s, subtotal, total, default_commission_rate_snapshot, created_at)
  VALUES (p_ride, 'final', 300, 200, 10, 4000, 960, p_fare, p_fare, 0.15, '2026-12-20T15:30:00Z');
  UPDATE public.rides SET status = 'completed', completed_at = '2026-12-20T15:30:00Z', final_fare_cup = p_fare,
      actual_distance_m = 4000, actual_duration_s = 960
  WHERE id = p_ride;
$$;

SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000001', 2400);

-- 00637: the completion first, the switch to mixed and its two amounts after it.
BEGIN;
SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000002', 9837);
UPDATE public.rides SET payment_method = 'mixed' WHERE id = 'b0000000-0000-4000-8000-000000000002';
UPDATE public.rides SET wallet_amount_cup = 4000, cash_amount_cup = 5837 WHERE id = 'b0000000-0000-4000-8000-000000000002';
INSERT INTO rehearsal._t_fail SELECT 'T1 nothing is queued before the commit', NULL
WHERE EXISTS (SELECT 1 FROM net.http_request_queue WHERE body->'data'->>'dropoff_address' = 'Miramar');
COMMIT;

SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000003', 24500);
SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000004', 1500);

BEGIN;
SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000005', 1000);
UPDATE public.rides SET status = 'canceled' WHERE id = 'b0000000-0000-4000-8000-000000000005';
COMMIT;
UPDATE public.rides SET status = 'completed' WHERE id = 'b0000000-0000-4000-8000-000000000006';
UPDATE public.rides SET status = 'completed', completed_at = '2026-12-20T15:30:00Z' WHERE id = 'b0000000-0000-4000-8000-000000000011';
SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000007', 1000);
SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000008', 1000);

-- 9: the zones cannot be read. The charge stands, and the receipt goes out without a breakdown.
ALTER TABLE public.zones RENAME TO zones_gone;
SELECT pg_temp.complete('b0000000-0000-4000-8000-000000000009', 1000);
ALTER TABLE public.zones_gone RENAME TO zones;

-- A dispute of a charged ride, resolved: no second receipt.
UPDATE public.rides SET status = 'disputed' WHERE id = 'b0000000-0000-4000-8000-000000000003';
UPDATE public.rides SET status = 'completed' WHERE id = 'b0000000-0000-4000-8000-000000000003';

-- A second write of an already completed ride sends nothing.
UPDATE public.rides SET status = 'completed', tip_amount = 100 WHERE id = 'b0000000-0000-4000-8000-000000000001';

CREATE TEMP TABLE expected AS
SELECT key AS name, value AS want FROM jsonb_each(:'payloads'::jsonb);

INSERT INTO rehearsal._t_fail
SELECT 'T2 ' || e.name || ': exactly one e-mail with the expected body',
       coalesce((SELECT string_agg(q.body::text, ' | ') FROM net.http_request_queue q
                 WHERE q.body->'data'->>'dropoff_address' = e.want->'data'->>'dropoff_address'), 'no e-mail')
FROM expected e
WHERE (SELECT count(*) FROM net.http_request_queue q
       WHERE q.body->'data'->>'dropoff_address' = e.want->'data'->>'dropoff_address') <> 1
   OR NOT EXISTS (
     SELECT 1 FROM net.http_request_queue q
     -- The keys the old template reads are still there (T3); payloads.json has the ones the new one reads.
     WHERE q.body - 'data' = e.want - 'data'
       AND (q.body->'data') - ARRAY['base_fare', 'distance_charge', 'time_charge', 'surge_multiplier',
                                    'discount_amount', 'estimated_fare'] = e.want->'data');

INSERT INTO rehearsal._t_fail
SELECT 'T3 the send-email of before still has what it read', q.body::text FROM net.http_request_queue q
WHERE NOT (q.body->'data' ?& ARRAY['base_fare', 'distance_charge', 'time_charge', 'surge_multiplier',
                                   'discount_amount', 'final_fare', 'tip_amount', 'estimated_fare']);

INSERT INTO rehearsal._t_fail
SELECT 'T4 only the charged passenger rides of a rider with an address get one', count(*)::text
FROM net.http_request_queue HAVING count(*) <> 5;

INSERT INTO rehearsal._t_fail
SELECT 'T5 a breakdown that cannot be read never undoes the ride, and the receipt goes without it',
       coalesce((SELECT body::text FROM net.http_request_queue WHERE body->'data'->>'dropoff_address' = 'B9'), 'no e-mail')
WHERE NOT EXISTS (SELECT 1 FROM net.http_request_queue
                  WHERE body->'data'->>'dropoff_address' = 'B9' AND NOT body->'data' ? 'charge'
                    AND body->'data'->>'final_fare' = '1000')
   OR (SELECT status FROM public.rides WHERE id = 'b0000000-0000-4000-8000-000000000009') <> 'completed';

INSERT INTO rehearsal._t_fail
SELECT 'T8 a ride completed without a final fare stays completed and gets no receipt',
       (SELECT body::text FROM net.http_request_queue WHERE body->'data'->>'dropoff_address' = 'B11')
WHERE EXISTS (SELECT 1 FROM net.http_request_queue WHERE body->'data'->>'dropoff_address' = 'B11')
   OR (SELECT status FROM public.rides WHERE id = 'b0000000-0000-4000-8000-000000000011') IS DISTINCT FROM 'completed';

INSERT INTO rehearsal._t_fail
SELECT 'T6 no client can run the function', NULL
WHERE has_function_privilege('anon', 'public.send_ride_receipt_email()', 'EXECUTE')
   OR has_function_privilege('authenticated', 'public.send_ride_receipt_email()', 'EXECUTE');
