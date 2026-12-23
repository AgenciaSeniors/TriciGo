-- Checks of 00814. Every case runs twice, with its service on (moto_standard, the control) and with the
-- same service turned off after the request: the answer and the money have to be the same.
SET search_path = public, extensions;
CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
CREATE TABLE rehearsal.seen (service text, step text, result jsonb, PRIMARY KEY (service, step));

-- Calls p_sql as that person and gives its answer, or its error with its detail.
CREATE FUNCTION rehearsal.as_user(p_user uuid, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j jsonb; v_detail text; v_state text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    EXECUTE p_sql INTO j;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_state = RETURNED_SQLSTATE;
    j := jsonb_build_object('raised', SQLERRM, 'detail', v_detail, 'state', v_state);
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN j;
END $$;

-- What happens to a ride of moto_standard, turned off or not once the four rides exist. Each step closes
-- its ride, whatever the answer, so that a step that fails does not decide the next one.
CREATE FUNCTION rehearsal.life(p_label text, p_off boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  c_rider  CONSTANT uuid := 'a0000000-0000-4000-8000-000000000002';
  c_driver CONSTANT uuid := 'a0000000-0000-4000-8000-000000000001';
  c_dp     CONSTANT uuid := 'd0000000-0000-4000-8000-000000000001';
  c_other  CONSTANT uuid := 'd0000000-0000-4000-8000-000000000002';
  c_staff  CONSTANT uuid := 'a0000000-0000-4000-8000-000000000009';
  v_run uuid := gen_random_uuid(); v_accept uuid := gen_random_uuid(); v_assign uuid := gen_random_uuid(); v_old uuid := gen_random_uuid();
  j jsonb;
BEGIN
  UPDATE public.service_type_configs SET is_active = true;
  -- One in progress, one searching with an offer, one searching for support, and one from before the
  -- estimate snapshots, charged with the prices of the service.
  INSERT INTO public.rides (id, customer_id, driver_id, status, estimated_fare_cup, estimated_fare_trc, estimated_distance_m,
                            estimated_duration_s, accepted_at, pickup_at, surge_multiplier) VALUES
    (v_run, c_rider, c_dp, 'in_progress', 2240, 2240, 3200, 900, now() - interval '20 minutes', now() - interval '15 minutes', 1),
    (v_old, c_rider, c_dp, 'in_progress', 2240, 2240, 3200, 900, now() - interval '20 minutes', now() - interval '15 minutes', 1),
    (v_accept, c_rider, NULL, 'searching', 2240, 2240, 3200, 900, NULL, NULL, 1),
    (v_assign, c_rider, NULL, 'searching', 2240, 2240, 3200, 900, NULL, NULL, 1);
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate, distance_m, duration_s, subtotal, total, min_fare)
  VALUES (v_run, 'estimate', 300, 120, 10, 3200, 900, 2240, 2240, 580);
  INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES (v_accept, c_dp);

  IF p_off THEN UPDATE public.service_type_configs SET is_active = false WHERE slug = 'moto_standard'; END IF;

  -- A stop 1 km out of the way, during the ride.
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES (v_run, 1, ST_SetSRID(ST_MakePoint(-82.3700, 23.1300), 4326)::geography);
  INSERT INTO rehearsal.seen SELECT p_label, 'stop', jsonb_build_object('fare', r.estimated_fare_cup, 'contract', s.total)
    FROM public.rides r JOIN public.ride_pricing_snapshots s ON s.ride_id = r.id AND s.snapshot_type = 'estimate' WHERE r.id = v_run;

  j := rehearsal.as_user(c_driver, format('SELECT public.complete_ride_and_pay(%L, %L, 3200, 900)', v_run, c_dp));
  INSERT INTO rehearsal.seen SELECT p_label, 'charge', jsonb_build_object('error', j -> 'raised', 'status', r.status, 'fare', r.final_fare_cup,
      'commission', (SELECT sum(e.amount) FROM public.ledger_entries e JOIN public.ledger_transactions x ON x.id = e.transaction_id
                      WHERE x.reference_id = v_run AND e.amount > 0),
      'movements', (SELECT count(*) FROM public.ledger_transactions x WHERE x.reference_id = v_run))
    FROM public.rides r WHERE r.id = v_run;
  UPDATE public.rides SET status = 'canceled' WHERE id = v_run AND status <> 'completed';

  j := rehearsal.as_user(c_driver, format('SELECT public.complete_ride_and_pay(%L, %L, 3200, 900)', v_old, c_dp));
  INSERT INTO rehearsal.seen SELECT p_label, 'charge without an estimate', jsonb_build_object('error', j -> 'raised', 'status', r.status, 'fare', r.final_fare_cup)
    FROM public.rides r WHERE r.id = v_old;
  UPDATE public.rides SET status = 'canceled' WHERE id = v_old AND status <> 'completed';

  j := rehearsal.as_user(c_driver, format('SELECT public.accept_ride_v2(%L, %L)', v_accept, c_dp));
  INSERT INTO rehearsal.seen SELECT p_label, 'accept', jsonb_build_object('error', coalesce(j -> 'error', j -> 'raised'), 'status', r.status,
      'fare', r.estimated_fare_cup, 'offer', (SELECT o.status FROM public.ride_offers o WHERE o.ride_id = v_accept))
    FROM public.rides r WHERE r.id = v_accept;

  j := rehearsal.as_user(c_staff, format('SELECT public.admin_assign_ride_to_driver(%L, %L, %L)', v_assign, c_other, 'prueba'));
  INSERT INTO rehearsal.seen SELECT p_label, 'assign', jsonb_build_object('error', coalesce(j -> 'error', j -> 'raised'), 'status', r.status, 'fare', r.estimated_fare_cup)
    FROM public.rides r WHERE r.id = v_assign;

  UPDATE public.rides SET status = 'canceled' WHERE id IN (v_accept, v_assign);
END $$;

SELECT rehearsal.life('on', false);
SELECT rehearsal.life('off', true);

-- The control really did something: a check that compares two empty answers proves nothing.
SELECT rehearsal.t('C1 on: the ride is charged with its stop, and the commission booked',
  result ->> 'status' = 'completed' AND (result ->> 'fare')::int > 2240 AND (result ->> 'commission')::int > 0, result::text)
  FROM rehearsal.seen WHERE service = 'on' AND step = 'charge';
SELECT rehearsal.t('C2 on: accepted', result ->> 'status' = 'accepted' AND result ->> 'offer' = 'accepted', result::text)
  FROM rehearsal.seen WHERE service = 'on' AND step = 'accept';
SELECT rehearsal.t('C3 on: assigned', result ->> 'status' = 'accepted', result::text) FROM rehearsal.seen WHERE service = 'on' AND step = 'assign';
SELECT rehearsal.t('C4 on: charged without an estimate', result ->> 'status' = 'completed' AND (result ->> 'fare')::int > 0, result::text)
  FROM rehearsal.seen WHERE service = 'on' AND step = 'charge without an estimate';
SELECT rehearsal.t('C5 every step was seen in both rounds', count(*) = 10, count(*)::text) FROM rehearsal.seen;

SELECT rehearsal.t('R ' || a.step || ': the same with the service off', a.result = b.result, format('on %s, off %s', a.result, b.result))
FROM rehearsal.seen a JOIN rehearsal.seen b ON b.step = a.step AND b.service = 'off' WHERE a.service = 'on';

-- ── A new request ───────────────────────────────────────────
CREATE FUNCTION rehearsal.request(p_as uuid, p_service text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user(p_as, format(
    'INSERT INTO public.rides (id, customer_id, service_type, estimated_fare_cup) VALUES (gen_random_uuid(), %L, %L, 2240) RETURNING to_jsonb(status)', p_as, p_service)) $$;
UPDATE public.service_type_configs SET is_active = (slug <> 'moto_standard');
SELECT rehearsal.t('N1 a rider cannot request a service that is off', j ->> 'detail' = 'service_unavailable' AND j ->> 'state' = 'P0001', j::text)
  FROM rehearsal.request('a0000000-0000-4000-8000-000000000005', 'moto_standard') j;
SELECT rehearsal.t('N2 the message is a sentence in Spanish for the rider', j ->> 'raised' LIKE 'Este servicio no está disponible%', j::text)
  FROM rehearsal.request('a0000000-0000-4000-8000-000000000005', 'moto_standard') j;
SELECT rehearsal.t('N3 nothing was created', NOT EXISTS (SELECT 1 FROM public.rides WHERE customer_id = 'a0000000-0000-4000-8000-000000000005'));
SELECT rehearsal.t('N4 another service still can be requested', j = '"searching"'::jsonb, j::text)
  FROM rehearsal.request('a0000000-0000-4000-8000-000000000006', 'auto_standard') j;
DO $service$
BEGIN
  INSERT INTO public.rides (id, customer_id, service_type) VALUES (gen_random_uuid(), 'a0000000-0000-4000-8000-000000000007', 'moto_standard');
  PERFORM rehearsal.t('N5 nor does the server create one (a recurring ride)', false, 'it was created');
EXCEPTION WHEN raise_exception THEN
  NULL;
END $service$;
UPDATE public.service_type_configs SET is_active = true;
SELECT rehearsal.t('N6 on again, it can be requested', j = '"searching"'::jsonb, j::text)
  FROM rehearsal.request('a0000000-0000-4000-8000-000000000005', 'moto_standard') j;

-- ── What 00814 leaves ───────────────────────────────────────
SELECT rehearsal.t('B ' || b.fn || ' ends on the body the migration names', md5(p.prosrc) = b.md5 AND position(chr(13) IN p.prosrc) = 0, md5(p.prosrc))
FROM (VALUES
  ('public.accept_ride_v2(uuid,uuid)', '9c51ae321847c4eb88b1dd6489219e7e'),
  ('public.admin_assign_ride_to_driver(uuid,uuid,text)', '59389904f63385d1bbf486bb1533d5b2'),
  ('public.complete_ride_and_pay(uuid,uuid,integer,integer)', '9243318f24140f453a20d10d58231ba0'),
  ('public._waypoint_pricing(uuid,double precision,double precision)', '5300ca28f07507f6f0f6a5b25a7f64b9')) AS b(fn, md5)
JOIN pg_proc p ON p.oid = b.fn::regprocedure;
SELECT rehearsal.t('G the grants stay as production has them',
  has_function_privilege('authenticated', 'public.accept_ride_v2(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public._waypoint_pricing(uuid,double precision,double precision)', 'EXECUTE'));
