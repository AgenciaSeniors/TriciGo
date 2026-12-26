-- Checks of the 00849 rehearsal (../00845/helper.sql has rehearsal.t()).
-- What everybody has: the business's available CUP / the dollar cents behind it / reserved, the driver's CUP /
-- cents, TriciGo's commission, and what was missing.
CREATE FUNCTION rehearsal.money() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_all text; v_extra text := '';
BEGIN
  SELECT format('%s/%s/%s %s/%s %s', a.balance, round(a.anchor_usd_cents, 2), COALESCE(h.balance, 0), COALESCE(d.balance, 0),
                round(COALESCE(d.anchor_usd_cents, 0), 2), COALESCE(p.balance, 0)) INTO v_all
  FROM public.wallet_accounts a
  LEFT JOIN public.wallet_accounts h ON h.corporate_account_id = a.corporate_account_id AND h.account_type = 'business_hold'
  LEFT JOIN public.wallet_accounts d ON d.user_id = 'f0000000-0000-4000-8000-000000000006' AND d.account_type = 'tricicoin'
  LEFT JOIN public.wallet_accounts p ON p.user_id = '00000000-0000-0000-0000-000000000001' AND p.account_type = 'platform_revenue'
  WHERE a.corporate_account_id = 'aaaaaaaa-0000-4000-8000-00000000000a' AND a.account_type = 'corporate_cash';
  IF to_regclass('public.business_extras') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE('' missing '' || sum(amount_cup), '''') FROM public.business_extras' INTO v_extra;
  END IF;
  RETURN v_all || v_extra;
END $$;

-- A shipment with the figures of the check, on its way with Fede: the business has p_has CUP (p_loose of them without
-- dollars), p_hold are reserved for it, and it will cost p_final. Ride n. The triggers of a booking are not in this.
CREATE FUNCTION rehearsal.parcel(p_has integer, p_hold integer, p_final integer, p_loose integer DEFAULT 0, n integer DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_ride uuid := ('99999999-0000-4000-8000-00000000000' || n)::uuid;
BEGIN
  UPDATE public.wallet_accounts SET balance = p_has, unbacked_cup = p_loose, anchor_usd_cents = (p_has - p_loose) / 1000.0 * 100
   WHERE corporate_account_id = 'aaaaaaaa-0000-4000-8000-00000000000a' AND account_type = 'corporate_cash';
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, service_type, ride_mode, pickup_location, dropoff_location, estimated_fare_cup)
  VALUES (v_ride, CASE n WHEN 1 THEN 'c0000000-0000-4000-8000-000000000003' ELSE '10000000-0000-4000-8000-000000000007' END::uuid, 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'moto_standard', 'cargo',
    ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), p_hold);
  SET LOCAL session_replication_role = origin;
  PERFORM public._business_hold_open(v_ride, p_hold);
  SET LOCAL session_replication_role = replica;
  UPDATE public.rides SET status = 'in_progress', pickup_at = now(), driver_id = 'f1000000-0000-4000-8000-000000000006', final_fare_cup = p_final, final_fare_trc = p_final WHERE id = v_ride;
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate, distance_m, duration_s, subtotal, total, commission_rate, commission_amount)
  VALUES (v_ride, 'final', 0, 0, 0, 0, 0, p_final, p_final, 0.15, round(p_final * 0.15));
  SET LOCAL session_replication_role = origin;
  RETURN 'on its way';
END $$;

INSERT INTO public.business_quotes (id, corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
  distance_m, duration_s, route_source, surge_multiplier, fare_cup)
VALUES ('66666666-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-000000000003', 'moto_standard', 23.13, -82.38, 23.14, -82.36, 6400, 700, 'osrm', 1, 1185);

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002'; cora text := 'c0000000-0000-4000-8000-000000000003';
  fede text := 'f0000000-0000-4000-8000-000000000006'; car text := 'f1000000-0000-4000-8000-000000000006';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; d text := 'dddddddd-0000-4000-8000-00000000000d';
  s text := ' ;; ';
  end_ text := 'UPDATE public.rides SET status = ''completed'', completed_at = now() WHERE status = ''in_progress'' RETURNING status';
  money text := 'SELECT rehearsal.money()';
  parcel text := 'SELECT rehearsal.parcel(%s, %s, %s, %s)';
  one text := 'SELECT rehearsal.parcel(100, 80, 80)';
  settle text := 'SELECT public._business_settle(''99999999-0000-4000-8000-000000000001'')';
  job text := 'SELECT public.settle_business_shipments()::text';
  down text := 'SELECT set_config(''rehearsal.ledger_down'', ''1'', true)'; up text := 'SELECT set_config(''rehearsal.ledger_down'', '''', true)';
  -- The whole way: Cora books, Fede takes it and delivers it with the function the app calls.
  way text := 'AS ' || cora || s || 'SELECT public.book_business_delivery(''77777777-0000-4000-8000-000000000001'', ''66666666-0000-4000-8000-000000000001'', ''a1000000-0000-4000-8000-000000000001'', ''Calle 10'', ''Rosa'', ''55550000'', ''Caja'')' || s || 'AS ' || s ||
    format('UPDATE public.rides SET status = ''accepted'', accepted_at = now(), driver_id = %L RETURNING 1', car) || s || 'UPDATE public.rides SET status = ''arrived_at_pickup'' RETURNING 1' || s ||
    'UPDATE public.rides SET status = ''in_progress'', pickup_at = now() RETURNING 1' || s || 'UPDATE public.delivery_details SET delivery_otp_validated_at = now(), delivery_photo_url = ''x'' RETURNING 1' || s;
  done text := 'UPDATE public.rides SET status = ''arrived_at_destination'' RETURNING 1' || s || 'AS ' || fede || s || format('SELECT public.complete_ride_and_pay(id, %L, 9000, 900)::text FROM public.rides', car) || s || 'AS ' || s;
  v record;
BEGIN
  -- ── The whole way ──
  PERFORM rehearsal.t('S1 delivered: the reserve pays the driver and the commission, and nobody else', NULL, NULL, way || done || money, '98815/9881.50/0 1007/100.70 178');
  PERFORM rehearsal.t('S2 the ride ends, with its reserve charged', NULL, NULL, way || done ||
    'SELECT r.status || ''/'' || h.status || ''/'' || h.captured_cup || ''/'' || (h.closed_at IS NOT NULL) FROM public.rides r JOIN public.business_holds h ON h.ride_id = r.id', 'completed/captured/1185/true');
  PERFORM rehearsal.t('S3 the wallet of who created the company is not touched', NULL, NULL, way || done ||
    format('SELECT balance::text FROM public.wallet_accounts WHERE user_id = %L AND account_type = ''corporate_cash''', ana), '5000');
  PERFORM rehearsal.t('S4 two movements, the reserve and the charge; no bonus of a delivery', NULL, NULL, way || done ||
    'SELECT string_agg(split_part(t.idempotency_key, '':'', 1), '' '' ORDER BY t.idempotency_key COLLATE "C") FROM public.ledger_transactions t WHERE t.reference_id = (SELECT id FROM public.rides) OR t.idempotency_key LIKE ''cargo%''', 'business_hold corporate_ride_payment');
  PERFORM rehearsal.t('S4b and every movement adds up to zero, also with money that goes back or is missing', NULL, NULL,
    'SELECT rehearsal.parcel(100, 80, 70)' || s || end_ || s || 'SELECT rehearsal.parcel(100, 80, 110, 0, 2)' || s || end_ || s ||
    'SELECT string_agg(x.total::text, '','') FROM (SELECT sum(e.amount) AS total FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.reference_type <> ''business_credit'' GROUP BY t.id) x', '0,0,0,0,0');
  PERFORM rehearsal.t('S5 the month of the business counts it once', NULL, NULL, way || done ||
    'SELECT string_agg(right(corporate_account_id::text, 1) || ''/'' || right(employee_user_id::text, 1) || ''/'' || fare_trc, '' '') FROM public.corporate_rides', 'a/3/1185');
  PERFORM rehearsal.t('S6 the driver waited at the shop: paid in full that day, and what is over the reserve waits for the business', NULL, NULL,
    way || 'UPDATE public.rides SET wait_time_charge_cup = 300 RETURNING 1' || s || done || money, '98815/9881.50/0 1262/126.20 -77 missing 300');
  PERFORM rehearsal.t('S7 what the business reads: the reserve and nothing more', ana, NULL, way || done || 'AS ' || ana || s ||
    format('SELECT available || ''/'' || held FROM public.get_corporate_balance(%L)', a), '98815/0');

  -- ── The approved cases: 100 available and 80 reserved ──
  FOR v IN SELECT * FROM (VALUES
    ('C1 it costs 80', 100, 80, 80, 0, '20/2.00/0 68/6.80 12'), ('C2 it costs 70: 10 go back', 100, 80, 70, 0, '30/3.00/0 59/5.90 11'),
    ('C3 it costs 110: 30 are missing and TriciGo puts them', 100, 80, 110, 0, '20/2.00/0 93/9.30 -13 missing 30'),
    ('C4 1,000 are 850 and 150', 1000, 1000, 1000, 0, '0/0.00/0 850/85.00 150'),
    ('C5 what is left over: the CUP without dollars were spent first', 100, 80, 70, 50, '30/3.00/0 59/5.90 11'),
    ('C6 and if they were not all spent, they go back as they came', 100, 80, 40, 50, '60/5.00/0 34/3.40 6'),
    ('C7 a reserve that never had dollars', 100, 80, 70, 100, '30/0.00/0 59/5.90 11')) x(name, has, hold, final, loose, want) LOOP
    PERFORM rehearsal.t(v.name, NULL, NULL, format(parcel, v.has, v.hold, v.final, v.loose) || s || end_ || s || money, v.want);
  END LOOP;
  PERFORM rehearsal.t('C8 the dollar moved while it was on its way: the reserve did not, and the rest goes back with its own dollars', NULL, NULL,
    format(parcel, 100, 80, 70, 0) || s || 'UPDATE public.exchange_rates SET usd_cup_rate = 1250 RETURNING 1' || s || end_ || s || money, '30/3.00/0 59/4.72 11');

  -- ── Once ──
  PERFORM rehearsal.t('R1 asked again, it was already settled', NULL, NULL, one || s || end_ || s || settle, 'already_settled');
  PERFORM rehearsal.t('R2 a dispute that opens and closes does not charge again', NULL, NULL, one || s || end_ || s || 'UPDATE public.rides SET status = ''disputed'' RETURNING 1' || s ||
    'UPDATE public.rides SET status = ''completed'' RETURNING 1' || s || money, '20/2.00/0 68/6.80 12');
  PERFORM rehearsal.t('R3 not before it ends', NULL, NULL, one || s || settle, 'not_completed');
  PERFORM rehearsal.t('R4 nor one that was given back', NULL, NULL, one || s || 'UPDATE public.rides SET pickup_at = NULL, status = ''canceled'' RETURNING 1' || s || 'UPDATE public.rides SET status = ''completed'', completed_at = now() RETURNING 1' || s || settle, 'already_released');
  PERFORM rehearsal.t('R4b and that is written down: a delivery nobody paid', NULL, NULL, one || s || 'UPDATE public.rides SET pickup_at = NULL, status = ''canceled'' RETURNING 1' || s || 'UPDATE public.rides SET status = ''completed'', completed_at = now() RETURNING 1' || s ||
    'SELECT string_agg(outcome || ''/'' || (metadata->>''error''), '' '') FROM public.rpc_attempt_log', 'failed/already_released');
  PERFORM rehearsal.t('R4c a dispute that opens and closes writes nothing', NULL, NULL, one || s || end_ || s || 'UPDATE public.rides SET status = ''disputed'' RETURNING 1' || s ||
    'UPDATE public.rides SET status = ''completed'' RETURNING 1' || s || 'SELECT count(*)::text FROM public.rpc_attempt_log', '0');
  PERFORM rehearsal.t('R5 nor a ride without a reserve', NULL, NULL, 'SELECT public._business_settle(gen_random_uuid())', 'no_hold');

  -- ── What does not change ── Beto's company is out of the pilot; Ana's wallet pays a ride of hers.
  PERFORM rehearsal.t('U1 the ride of another company is charged to its creator, as today', NULL, NULL, one || s || 'DELETE FROM public.business_holds RETURNING 1' || s ||
    format('UPDATE public.wallet_accounts SET balance = 500 WHERE user_id = %L AND account_type = ''corporate_cash'' RETURNING 1', ana) || s ||
    'UPDATE public.rides SET ride_mode = ''passenger'' RETURNING 1' || s || end_ || s ||
    format('SELECT (SELECT balance FROM public.wallet_accounts WHERE user_id = %L AND account_type = ''corporate_cash'') || ''/'' || (SELECT balance FROM public.wallet_accounts WHERE user_id = %L AND account_type = ''tricicoin'') || ''/'' || (SELECT count(*) FROM public.corporate_rides)', ana, fede), '420/68/1');
  PERFORM rehearsal.t('U2 a delivery that is not of the pilot keeps its bonus', NULL, NULL, one || s || 'DELETE FROM public.business_holds RETURNING 1' || s ||
    'INSERT INTO public.delivery_details (ride_id, delivery_otp_validated_at, delivery_photo_url) SELECT id, now(), ''x'' FROM public.rides RETURNING 1' || s || end_ || s ||
    'SELECT count(*)::text FROM public.ledger_transactions WHERE idempotency_key LIKE ''cargo_bonus%''', '1');

  -- ── When it fails ──
  PERFORM rehearsal.t('F1 the delivery stands', NULL, NULL, one || s || down || s || end_, 'completed');
  PERFORM rehearsal.t('F2 the reserve stays whole and nobody is paid halfway', NULL, NULL, one || s || down || s || end_ || s || money, '20/2.00/80 0/0.00 0');
  PERFORM rehearsal.t('F3 and it is written down', NULL, NULL, one || s || down || s || end_ || s ||
    'SELECT rpc_name || ''/'' || outcome || ''/'' || right(target_id::text, 1) || ''/'' || (metadata->>''error'') FROM public.rpc_attempt_log', 'business_settle/failed/1/the ledger is down');
  PERFORM rehearsal.t('F4 the job charges it later, once', NULL, NULL, one || s || down || s || end_ || s || up || s || job || s || job || s || money, '20/2.00/0 68/6.80 12');
  PERFORM rehearsal.t('F5 also with a dispute open meanwhile', NULL, NULL, one || s || down || s || end_ || s || up || s || 'UPDATE public.rides SET status = ''disputed'' RETURNING 1' || s || job, '1');
  PERFORM rehearsal.t('F6 while it can charge none, the job fails and says which', NULL, NULL, one || s || down || s || end_ || s || job,
    'P0001:settle_business_shipments: 1 shipment(s) could not be settled: ride 99999999-0000-4000-8000-000000000001: P0001 the ledger is down');
  PERFORM rehearsal.t('F6b with two, it says both', NULL, NULL, one || s || 'SELECT rehearsal.parcel(100, 50, 50, 0, 2)' || s || down || s || end_ || s || job,
    'P0001:settle_business_shipments: 2 shipment(s) could not be settled: ride 99999999-0000-4000-8000-000000000001: P0001 the ledger is down; ride 99999999-0000-4000-8000-000000000002: P0001 the ledger is down');
  PERFORM rehearsal.t('F7 one that cannot be charged does not stop the others', NULL, NULL, one || s || 'SELECT rehearsal.parcel(100, 50, 50, 0, 2)' || s || down || s || end_ || s || up || s ||
    'UPDATE public.rides SET driver_id = NULL WHERE id = ''99999999-0000-4000-8000-000000000001'' RETURNING 1' || s || job || s || 'SELECT string_agg(status, ''/'' ORDER BY ride_id) FROM public.business_holds', 'active/captured');
  PERFORM rehearsal.t('F8 without a final price there is nothing to charge yet', NULL, NULL, one || s || 'DELETE FROM public.ride_pricing_snapshots RETURNING 1' || s || end_ || s || settle, 'P0001:business_nothing_to_settle');
  PERFORM rehearsal.t('F8b a dispute from before the end, closed as completed: nobody priced it, and it is not forgotten', NULL, NULL, one || s || 'DELETE FROM public.ride_pricing_snapshots RETURNING 1' || s ||
    'UPDATE public.rides SET status = ''disputed'', final_fare_cup = NULL RETURNING 1' || s || 'UPDATE public.rides SET status = ''completed'' RETURNING 1' || s ||
    'SELECT string_agg(outcome || ''/'' || (metadata->>''error''), '' '') FROM public.rpc_attempt_log', 'failed/The shipment has no driver or no final price to settle (, commission ).');
  PERFORM rehearsal.t('F8c and the job says so', NULL, NULL, one || s || 'UPDATE public.rides SET status = ''disputed'', final_fare_cup = NULL RETURNING 1' || s || 'UPDATE public.rides SET status = ''completed'' RETURNING 1' || s || job,
    'P0001:settle_business_shipments: 1 shipment(s) could not be settled: ride 99999999-0000-4000-8000-000000000001: P0001 The shipment has no driver or no final price to settle (, commission ).');
  PERFORM rehearsal.t('F9 with nothing to do, it does nothing', NULL, NULL, one || s || job, '0');
  PERFORM rehearsal.t('F10 the job is scheduled', NULL, NULL, 'SELECT schedule || '' '' || command FROM cron.job WHERE jobname = ''settle-business-shipments''', '2-59/5 * * * * SELECT public.settle_business_shipments();');

  -- ── The driver leaves before being paid ──
  PERFORM rehearsal.t('D1 the driver cannot delete the account while a delivery has to be paid', NULL, NULL, one || s || down || s || end_ || s || format('SELECT public.prepare_account_deletion(%L)::text', fede), 'P0001:deletion_payment_pending');
  PERFORM rehearsal.t('D2 and once paid, they can', NULL, NULL, one || s || end_ || s || format('SELECT (public.prepare_account_deletion(%L) IS NOT NULL)::text', fede), 'true');

  -- ── Nobody but the server ──
  FOR v IN SELECT * FROM (VALUES ('A1 an admin of the business', ana, 'authenticated'), ('A2 the driver', fede, 'authenticated'), ('A3 the publishable key', NULL, 'anon')) x(who, uid, role) LOOP
    PERFORM rehearsal.t(v.who || ' cannot charge', v.uid, v.role, settle, '42501:permission denied for function _business_settle');
    PERFORM rehearsal.t(v.who || ' cannot run the job', v.uid, v.role, job, '42501:permission denied for function settle_business_shipments');
    PERFORM rehearsal.t(v.who || ' cannot read what is missing', v.uid, v.role, 'SELECT count(*)::text FROM public.business_extras', '42501:permission denied for table business_extras');
  END LOOP;
  PERFORM rehearsal.t('A4 the driver ends the ride without any of those permissions', NULL, NULL, one || s || 'AS ' || fede || s ||
    'SELECT set_config(''role'', ''authenticated'', true)' || s || end_ || s || 'SELECT set_config(''role'', ''none'', true)' || s || money, '20/2.00/0 68/6.80 12');
END
$tests$;
