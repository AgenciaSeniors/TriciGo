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

-- What happens to a ride of moto_standard, turned off or not once every ride exists. Each step closes its
-- ride, whatever the answer, so that a step that fails does not decide the next one.
CREATE FUNCTION rehearsal.life(p_label text, p_off boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  c_rider  CONSTANT uuid := 'a0000000-0000-4000-8000-000000000002';
  c_driver CONSTANT uuid := 'a0000000-0000-4000-8000-000000000001';
  c_dp     CONSTANT uuid := 'd0000000-0000-4000-8000-000000000001';
  c_other  CONSTANT uuid := 'd0000000-0000-4000-8000-000000000002';
  c_staff  CONSTANT uuid := 'a0000000-0000-4000-8000-000000000009';
  v_cash uuid := gen_random_uuid(); v_wallet uuid := gen_random_uuid(); v_old uuid := gen_random_uuid();
  v_accept uuid := gen_random_uuid(); v_assign uuid := gen_random_uuid();
  v_id uuid; v_step text; j jsonb;
BEGIN
  UPDATE public.service_type_configs SET is_active = true;
  -- Three in progress, after 12 minutes of waiting: in cash, from a wallet that covers part of it, and one
  -- from before the estimate snapshots, charged with the prices of the service. Two still searching.
  INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method, estimated_fare_cup, estimated_fare_trc, estimated_distance_m,
                            estimated_duration_s, accepted_at, driver_arrived_at, pickup_at, surge_multiplier)
  SELECT r.id, c_rider, c_dp, 'in_progress', r.pay::public.payment_method, 2240, 2240, 3200, 900,
         now() - interval '40 minutes', now() - interval '27 minutes', now() - interval '15 minutes', 1
    FROM (VALUES (v_cash, 'cash'), (v_wallet, 'tricicoin'), (v_old, 'cash')) AS r(id, pay);
  INSERT INTO public.rides (id, customer_id, estimated_fare_cup, estimated_fare_trc, estimated_distance_m, estimated_duration_s, surge_multiplier)
  VALUES (v_accept, c_rider, 2240, 2240, 3200, 900, 1), (v_assign, c_rider, 2240, 2240, 3200, 900, 1);
  DELETE FROM public.ride_pricing_snapshots WHERE ride_id = v_old;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES (v_accept, c_dp);
  INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES (c_rider, 'customer_cash', 1000)
    ON CONFLICT (user_id, account_type) DO UPDATE SET balance = 1000;
  -- A stop agreed before the switch, 1 km out of the way.
  INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES (v_cash, 1, ST_SetSRID(ST_MakePoint(-82.3700, 23.1300), 4326)::geography);

  IF p_off THEN UPDATE public.service_type_configs SET is_active = false WHERE slug = 'moto_standard'; END IF;

  -- The driver marks that stop, and the rider adds another one.
  FOREACH v_step IN ARRAY ARRAY['a stop marked', 'a stop added'] LOOP
    IF v_step = 'a stop marked' THEN
      UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = v_cash;
    ELSE
      INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES (v_cash, 2, ST_SetSRID(ST_MakePoint(-82.3650, 23.1200), 4326)::geography);
    END IF;
    INSERT INTO rehearsal.seen SELECT p_label, v_step, jsonb_build_object('fare', r.estimated_fare_cup, 'contract', s.total)
      FROM public.rides r JOIN public.ride_pricing_snapshots s ON s.ride_id = r.id AND s.snapshot_type = 'estimate' WHERE r.id = v_cash;
  END LOOP;

  FOR v_id, v_step IN SELECT * FROM (VALUES (v_cash, 'charge in cash'), (v_wallet, 'charge from a short wallet'),
                                            (v_old, 'charge without an estimate')) AS c(id, step) LOOP
    j := rehearsal.as_user(c_driver, format('SELECT public.complete_ride_and_pay(%L, %L, 3200, 900)', v_id, c_dp));
    INSERT INTO rehearsal.seen SELECT p_label, v_step, jsonb_build_object('error', j -> 'raised', 'status', r.status, 'fare', r.final_fare_cup,
        'wait', r.wait_time_charge_cup, 'paid as', r.payment_method, 'cash', r.cash_amount_cup, 'wallet', r.wallet_amount_cup,
        'commission', (SELECT s.commission_amount FROM public.ride_pricing_snapshots s WHERE s.ride_id = v_id AND s.snapshot_type = 'final'),
        'ledger', (SELECT jsonb_agg(a.account_type || ' ' || e.amount ORDER BY a.account_type, e.amount)
                     FROM public.ledger_entries e JOIN public.ledger_transactions x ON x.id = e.transaction_id
                     JOIN public.wallet_accounts a ON a.id = e.account_id WHERE x.reference_id = v_id))
      FROM public.rides r WHERE r.id = v_id;
    UPDATE public.rides SET status = 'canceled' WHERE id = v_id AND status <> 'completed';
  END LOOP;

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
SELECT rehearsal.t('C1 on: charged with its stops and the wait, and the commission booked',
  result ->> 'status' = 'completed' AND (result ->> 'fare')::int > 2240 + 280 AND (result ->> 'wait')::int = 280
  AND (result ->> 'commission')::int > 0 AND jsonb_array_length(result -> 'ledger') > 0, result::text)
  FROM rehearsal.seen WHERE service = 'on' AND step = 'charge in cash';
SELECT rehearsal.t('C2 on: the wallet pays what it has and the rest is cash', result ->> 'status' = 'completed' AND result ->> 'paid as' = 'mixed'
  AND (result ->> 'wallet')::int = 1000 AND (result ->> 'cash')::int = 2240 + 280 - 1000, result::text)
  FROM rehearsal.seen WHERE service = 'on' AND step = 'charge from a short wallet';
SELECT rehearsal.t('C3 on: charged without an estimate', result ->> 'status' = 'completed' AND (result ->> 'fare')::int > 280, result::text)
  FROM rehearsal.seen WHERE service = 'on' AND step = 'charge without an estimate';
SELECT rehearsal.t('C4 on: accepted', result ->> 'status' = 'accepted' AND result ->> 'offer' = 'accepted', result::text)
  FROM rehearsal.seen WHERE service = 'on' AND step = 'accept';
SELECT rehearsal.t('C5 on: assigned', result ->> 'status' = 'accepted', result::text) FROM rehearsal.seen WHERE service = 'on' AND step = 'assign';
SELECT rehearsal.t('C6 on: each stop is paid', a.fare > 2240 AND b.fare > a.fare, format('%s, then %s', a.fare, b.fare))
FROM (SELECT (result ->> 'fare')::int AS fare FROM rehearsal.seen WHERE service = 'on' AND step = 'a stop marked') a,
     (SELECT (result ->> 'fare')::int AS fare FROM rehearsal.seen WHERE service = 'on' AND step = 'a stop added') b;
SELECT rehearsal.t('C7 every step was seen in both rounds', count(*) = 14, count(*)::text) FROM rehearsal.seen;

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

-- The switch lands while the ride is being created, after the guard looked (the other triggers of rides
-- take locks). The price it was requested at still has to be written, or it is charged by its trail.
CREATE FUNCTION rehearsal.turn_off() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN UPDATE public.service_type_configs SET is_active = false WHERE slug = NEW.service_type; RETURN NEW; END $$;
CREATE TRIGGER zz_turn_off BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION rehearsal.turn_off();
INSERT INTO public.rides (id, customer_id, estimated_fare_cup) VALUES ('c0000000-0000-4000-8000-000000000099', 'a0000000-0000-4000-8000-000000000008', 2240);
DROP TRIGGER zz_turn_off ON public.rides;
SELECT rehearsal.t('K the price it was requested at is written',
  (SELECT s.total FROM public.ride_pricing_snapshots s WHERE s.ride_id = 'c0000000-0000-4000-8000-000000000099' AND s.snapshot_type = 'estimate') IS NOT DISTINCT FROM 2240);

-- ── What 00814 leaves ───────────────────────────────────────
SELECT rehearsal.t('B ' || b.fn || ' ends on the body the migration names', md5(p.prosrc) = b.md5 AND position(chr(13) IN p.prosrc) = 0, md5(p.prosrc))
FROM (VALUES
  ('public.accept_ride_v2(uuid,uuid)', '9c51ae321847c4eb88b1dd6489219e7e'),
  ('public.admin_assign_ride_to_driver(uuid,uuid,text)', '59389904f63385d1bbf486bb1533d5b2'),
  ('public.complete_ride_and_pay(uuid,uuid,integer,integer)', '9243318f24140f453a20d10d58231ba0'),
  ('public._waypoint_pricing(uuid,double precision,double precision)', '5300ca28f07507f6f0f6a5b25a7f64b9'),
  ('public._write_ride_estimate_snapshot(public.rides,boolean)', '904b3b10a4ca9ef41a57296f7f1d74dd')) AS b(fn, md5)
JOIN pg_proc p ON p.oid = b.fn::regprocedure;
SELECT rehearsal.t('G the grants stay as production has them',
  has_function_privilege('authenticated', 'public.accept_ride_v2(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public._waypoint_pricing(uuid,double precision,double precision)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public._write_ride_estimate_snapshot(public.rides,boolean)', 'EXECUTE'));
