-- TG-90: every scenario uses the real price, waypoint, discount and completion bodies.
CREATE FUNCTION rehearsal.t(name text,ok boolean,detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
 $$ INSERT INTO rehearsal._t_fail SELECT name,detail WHERE ok IS NOT TRUE $$;
CREATE FUNCTION rehearsal.book(fare integer DEFAULT 2000,declared numeric DEFAULT 1,at_time timestamptz DEFAULT now()+interval '10 minutes')
 RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE id uuid; BEGIN
 INSERT INTO public.rides(customer_id,service_type,pickup_location,dropoff_location,estimated_distance_m,estimated_duration_s,
  estimated_fare_cup,estimated_fare_trc,surge_multiplier,is_scheduled,scheduled_at,exchange_rate_usd_cup)
 VALUES('a0000000-0000-4000-8000-000000000002','moto_standard','POINT(-82.3597 23.1352)','POINT(-82.3830 23.1415)',3200,700,
  fare,fare,declared,true,at_time,1000) RETURNING rides.id INTO id; RETURN id; END $$;
CREATE FUNCTION rehearsal.config(k text,v jsonb) RETURNS void LANGUAGE sql AS
 $$ INSERT INTO public.platform_config VALUES(k,v) ON CONFLICT(key) DO UPDATE SET value=excluded.value $$;
CREATE FUNCTION rehearsal.finish(id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$ DECLARE j jsonb; BEGIN
 UPDATE public.rides SET driver_id='d0000000-0000-4000-8000-000000000001',status='in_progress',pickup_at=now()-interval '10 minutes' WHERE rides.id=finish.id;
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
 j:=public.complete_ride_and_pay(id,'d0000000-0000-4000-8000-000000000001',3200,600);
 PERFORM set_config('request.jwt.claim.sub','',true); RETURN j; END $$;
DO $tests$
#variable_conflict use_variable
DECLARE id uuid; other uuid; answer jsonb; price integer; old_price integer; stop_charge integer; old_count integer; held integer; chosen text;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN
  PERFORM rehearsal.t('R0 migration is present',false); RETURN;
 END IF;
 INSERT INTO public.weather_forecast_slots VALUES(date_bin(interval '3 hours',now()+interval '10 minutes','2000-01-01'::timestamptz),1.7,0.49,'rain','centro','[501]',now());
 id:=rehearsal.book();
 PERFORM rehearsal.t('R1 booking stores the server forecast, without charging possible rain',
  (SELECT server_forecast_surge=1 AND quoted_fare_cup=2000 FROM public.scheduled_ride_quotes WHERE ride_id=id));
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM rehearsal.config('test_fx','1050');
 PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('R2 clear to rain plus five percent FX is 3570 before the offer',
  (SELECT estimated_fare_cup=3570 AND scheduled_notified AND search_started_at IS NOT NULL FROM public.rides WHERE rides.id=id));
 PERFORM rehearsal.t('R3 dispatch sees the new price', (SELECT fare=3570 FROM public.test_dispatch WHERE ride_id=id));
 PERFORM rehearsal.t('R4 the driver push carries the new price',EXISTS(SELECT 1 FROM public.test_http_calls WHERE body->'data'->>'ride_id'=id::text AND body->>'body' LIKE '%3,570 CUP%'));
 PERFORM rehearsal.t('R5 the estimate snapshot is rewritten in place once',
  (SELECT count(*)=1 AND min(total)=3570 FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'));
 answer:=rehearsal.finish(id);
 PERFORM rehearsal.t('R6 completion charges the new price',(SELECT final_fare_cup=3570 FROM public.rides WHERE rides.id=id),answer::text);
 PERFORM rehearsal.t('R7 commission uses the new price',EXISTS(SELECT 1 FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id=e.transaction_id WHERE t.reference_id=id AND e.amount=536));
 -- Stops: a larger known detour, then a fixed expected weather factor on its real surcharge.
 PERFORM rehearsal.config('weather_surge_multiplier','1'); PERFORM rehearsal.config('test_fx','1000');
 id:=rehearsal.book();
 INSERT INTO public.ride_waypoints(ride_id,sort_order,location) VALUES(id,0,'POINT(-82.40 23.16)');
 SELECT surcharge_cup INTO stop_charge FROM public._waypoint_pricing(id);
 SELECT estimated_fare_cup INTO old_price FROM public.rides WHERE rides.id=id;
 PERFORM rehearsal.t('S1 booking audit includes the stops',(SELECT quoted_fare_cup=old_price FROM public.scheduled_ride_quotes WHERE ride_id=id));
 PERFORM rehearsal.config('weather_surge_multiplier','1.7');
 PERFORM rehearsal.config('test_fx','1050');
 UPDATE public.service_type_configs SET per_km_rate_cup=126 WHERE slug='moto_standard';
 PERFORM public.activate_scheduled_rides();
 SELECT estimated_fare_cup INTO price FROM public.rides WHERE rides.id=id;
 PERFORM rehearsal.t('S2 stops retain the repriced base',(SELECT pre_waypoints_total=3570 AND total=price FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'));
 PERFORM rehearsal.t('S3 stops are added exactly once',price=3570+(SELECT surcharge_cup FROM public._waypoint_pricing(id)) AND price>3570);
 answer:=rehearsal.finish(id);
 PERFORM rehearsal.t('S4 completion with stops charges that same total',(SELECT final_fare_cup=price FROM public.rides WHERE rides.id=id),answer::text);
 -- A partner discount: it is recomputed on the new fare and carried into the payable projections.
 PERFORM rehearsal.config('weather_surge_multiplier','1');
 PERFORM rehearsal.config('test_fx','1000');
 INSERT INTO public.partner_places VALUES('e0000000-0000-4000-8000-000000000001',10,true,NULL,'POINT(-82.3830 23.1415)',100);
 id:=rehearsal.book();
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('D1 the new 3400 fare has a new 340 discount',(SELECT estimated_fare_cup=3400 AND discount_amount_cup=340 AND scheduled_quoted_fare_cup=1800 AND scheduled_repriced_fare_cup=3060 FROM public.rides WHERE rides.id=id));
 answer:=rehearsal.finish(id);
 PERFORM rehearsal.t('D2 completion charges the discounted new total',(SELECT final_fare_cup=3060 FROM public.rides WHERE rides.id=id),answer::text);
 DELETE FROM public.partner_places;
 UPDATE public.service_type_configs SET per_km_rate_cup=120 WHERE slug='moto_standard';
 -- A declared multiplier of three cannot divide the booked base by three.
 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(2000,3);
 PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('A1 LEAST closes a declared high-forecast discount',(SELECT estimated_fare_cup=2000 FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- A missing audit row takes the same conservative denominator; a missing fresh FX uses ratio one.
 id:=rehearsal.book(2000,3); DELETE FROM public.scheduled_ride_quotes WHERE ride_id=id;
 PERFORM set_config('rehearsal.fx_missing','1',true); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('A2 missing audit and FX stay at 2000',(SELECT repriced_fare_cup=2000 AND fx_ratio=1 FROM public.scheduled_ride_quotes WHERE ride_id=id));
 PERFORM set_config('rehearsal.fx_missing','',true); UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- Above the server ceiling: everything rolls back, but the search and its offer still open.
 id:=rehearsal.book(); PERFORM rehearsal.config('test_fx','1000000'); PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('F1 ceiling failure keeps the reservation and opens search',(SELECT estimated_fare_cup=2000 AND scheduled_notified FROM public.rides WHERE rides.id=id));
 PERFORM rehearsal.t('F2 failed reprice is recorded',EXISTS(SELECT 1 FROM public.rpc_attempt_log WHERE target_id=id AND rpc_name='_reprice_scheduled_ride' AND outcome='reprice_failed'));
 PERFORM rehearsal.t('F3 failure is terminal, and leaves the old snapshot',(SELECT repriced_at IS NOT NULL AND reason='reprice_failed' FROM public.scheduled_ride_quotes WHERE ride_id=id) AND (SELECT total=2000 FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'),
  (SELECT row_to_json(q)::text FROM public.scheduled_ride_quotes q WHERE q.ride_id=id)||' snapshot '||(SELECT total::text FROM public.ride_pricing_snapshots s WHERE s.ride_id=id AND s.snapshot_type='estimate'));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id; PERFORM rehearsal.config('test_fx','1000');
 -- Company money: the real prepaid gate refuses a higher price that no longer fits.
 -- At 10 % the company pays the driver's part (85 %) plus its own commission: 2000 -> 1900, 3400 -> 3230.
 INSERT INTO public.corporate_accounts(id,created_by,commission_percent,allowed_service_types) VALUES('c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000009',10,ARRAY['moto_standard']);
 INSERT INTO public.corporate_employees VALUES('c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',true);
 INSERT INTO public.wallet_accounts(user_id,account_type,balance) VALUES('a0000000-0000-4000-8000-000000000009','corporate_cash',2100);
 id:=rehearsal.book(); UPDATE public.rides SET corporate_account_id='c0000000-0000-4000-8000-000000000001',payment_method='corporate' WHERE rides.id=id;
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('C1 corporate shortfall retains the old fare and still dispatches',(SELECT estimated_fare_cup=2000 AND scheduled_notified FROM public.rides WHERE rides.id=id));
 answer:=rehearsal.finish(id);
 PERFORM rehearsal.t('C2 the real company charge uses the retained fare',(SELECT final_fare_cup=1900 FROM public.rides WHERE rides.id=id) AND (SELECT balance=200 FROM public.wallet_accounts WHERE user_id='a0000000-0000-4000-8000-000000000009' AND account_type='corporate_cash'),answer::text);
 UPDATE public.wallet_accounts SET balance=10000 WHERE user_id='a0000000-0000-4000-8000-000000000009' AND account_type='corporate_cash';
 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book();
 UPDATE public.rides SET corporate_account_id='c0000000-0000-4000-8000-000000000001',payment_method='corporate' WHERE rides.id=id;
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public.activate_scheduled_rides();
 answer:=rehearsal.finish(id);
 PERFORM rehearsal.t('C3 a funded company pays the repriced 3400',(SELECT final_fare_cup=3230 FROM public.rides WHERE rides.id=id) AND (SELECT balance=6770 FROM public.wallet_accounts WHERE user_id='a0000000-0000-4000-8000-000000000009' AND account_type='corporate_cash'),answer::text);
 -- Support acts early; both offer and assignment paths re-read the same locked fare.
 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(2000,1,now()+interval '1 hour');
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000009',true);
 answer:=public.admin_offer_ride_to_driver(id,'d0000000-0000-4000-8000-000000000001');
 PERFORM rehearsal.t('E1 early support offer reprices first',(answer->>'success')::boolean AND (SELECT estimated_fare_cup=3400 AND NOT scheduled_notified FROM public.rides WHERE rides.id=id),answer::text);
 PERFORM rehearsal.config('weather_surge_multiplier','2');
 answer:=public.admin_assign_ride_to_driver(id,'d0000000-0000-4000-8000-000000000001','test');
 PERFORM rehearsal.t('E2 assigning after offering does not reprice twice',(answer->>'success')::boolean AND (SELECT estimated_fare_cup=3400 FROM public.rides WHERE rides.id=id),answer::text);
 PERFORM set_config('request.jwt.claim.sub','',true);
 UPDATE public.rides SET driver_id=NULL,status='searching',scheduled_at=now()+interval '10 minutes' WHERE rides.id=id;
 PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('E3 opening after early support keeps its final price',(SELECT estimated_fare_cup=3400 FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- A search already open at rollout can have old offers: support must not change their price.
 id:=rehearsal.book(); UPDATE public.rides SET scheduled_notified=true,search_started_at=now() WHERE rides.id=id;
 DELETE FROM public.scheduled_ride_quotes WHERE ride_id=id;
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000009',true);
 answer:=public.admin_offer_ride_to_driver(id,'d0000000-0000-4000-8000-000000000001');
 PERFORM rehearsal.t('E4 an already-open legacy offer keeps its price',(answer->>'success')::boolean AND (SELECT estimated_fare_cup=2000 FROM public.rides WHERE rides.id=id),answer::text);
 answer:=public.admin_assign_ride_to_driver(id,'d0000000-0000-4000-8000-000000000001','test');
 PERFORM rehearsal.t('E5 an already-open legacy assignment keeps its price',(answer->>'success')::boolean AND (SELECT estimated_fare_cup=2000 FROM public.rides WHERE rides.id=id),answer::text);
 PERFORM set_config('request.jwt.claim.sub','',true); UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- Exactly 10%, both directions, with exactly one inbox row and one notice per ride.
 PERFORM rehearsal.config('weather_surge_multiplier','1'); PERFORM rehearsal.config('test_fx','1099');
 id:=rehearsal.book(); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('N1 9.9 percent has no notice',(SELECT NOT notice_required AND NOT free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 PERFORM rehearsal.config('test_fx','1100'); id:=rehearsal.book(); PERFORM public._reprice_scheduled_ride(id);
 PERFORM set_config('rehearsal.inbox_down','1',true);
 BEGIN
  PERFORM public.notify_scheduled_ride_riders();
  PERFORM rehearsal.t('N0 an unavailable inbox fails the cron visibly',false);
 EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.t('N0 an unavailable inbox fails the cron visibly',SQLERRM LIKE 'notify_scheduled_ride_riders:%',SQLERRM);
 END;
 PERFORM rehearsal.t('N0b a failed notice leaves neither half behind',NOT EXISTS(SELECT 1 FROM public.scheduled_ride_notices WHERE ride_id=id) AND (SELECT notice_sent_at IS NULL FROM public.scheduled_ride_quotes WHERE ride_id=id));
 PERFORM set_config('rehearsal.inbox_down','',true);
 PERFORM public.notify_scheduled_ride_riders(); PERFORM public.notify_scheduled_ride_riders();
 PERFORM rehearsal.t('N2 exactly ten percent up has one price notice',(SELECT count(*)=1 FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed') AND (SELECT count(*)=1 FROM public.notifications WHERE data->>'ride_id'=id::text AND data->>'event'='scheduled_price_changed'));
 PERFORM rehearsal.t('N2b closed rides get no new price notice',NOT EXISTS(SELECT 1 FROM public.scheduled_ride_notices n JOIN public.rides r ON r.id=n.ride_id WHERE n.kind='price_changed' AND r.status IN ('completed','canceled')));
 other:=id;
 -- Cancel after the usual grace through the strict overload: no event for a real price rise.
 UPDATE public.rides SET driver_id='d0000000-0000-4000-8000-000000000001',status='accepted',accepted_at=now()-interval '10 minutes' WHERE rides.id=id;
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
 answer:=public.cancel_ride(id,'scheduled_price_rose','accepted','d0000000-0000-4000-8000-000000000001',NULL);
 PERFORM rehearsal.t('K1 strict cancellation stays compatible and free',(answer->>'success')::boolean AND NOT EXISTS(SELECT 1 FROM public.cancellation_rating_events WHERE ride_id=id),answer::text);
 PERFORM set_config('request.jwt.claim.sub','',true);
 PERFORM rehearsal.config('test_fx','900'); id:=rehearsal.book(); PERFORM public._reprice_scheduled_ride(id); PERFORM public.notify_scheduled_ride_riders();
 PERFORM rehearsal.t('N3 exactly ten percent down notifies but gives no rise exemption',(SELECT notice_required AND NOT free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id) AND EXISTS(SELECT 1 FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed' AND title LIKE '%bajó%'));
 PERFORM rehearsal.t('N3b cancellation settles a queued price push',(SELECT settled_at IS NOT NULL FROM public.scheduled_ride_notices WHERE ride_id=other AND kind='price_changed'));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- A supplied reason on an ordinary ride cannot manufacture the exemption.
 PERFORM rehearsal.config('test_fx','1000'); id:=rehearsal.book();
 UPDATE public.rides SET status='accepted',driver_id='d0000000-0000-4000-8000-000000000001',accepted_at=now()-interval '10 minutes' WHERE rides.id=id;
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
 answer:=public.cancel_ride(id,'scheduled_price_rose');
 PERFORM rehearsal.t('K2 forged price-rise reason still records a cancellation',EXISTS(SELECT 1 FROM public.cancellation_rating_events WHERE ride_id=id),answer::text);
 PERFORM set_config('request.jwt.claim.sub','',true);
 id:=rehearsal.book(); PERFORM rehearsal.config('test_fx','1100'); PERFORM public._reprice_scheduled_ride(id);
 UPDATE public.rides SET status='in_progress',driver_id='d0000000-0000-4000-8000-000000000001',accepted_at=now()-interval '10 minutes',pickup_at=now()-interval '1 minute' WHERE rides.id=id;
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
 answer:=public.cancel_ride(id,'scheduled_price_rose');
 PERFORM rehearsal.t('K3 the rise exemption ends at pickup',EXISTS(SELECT 1 FROM public.cancellation_rating_events WHERE ride_id=id),answer::text);
 PERFORM set_config('request.jwt.claim.sub','',true);

 -- Preserve the rider's chosen reason; only a missing reason gets the price-rise fallback.
 PERFORM rehearsal.config('weather_surge_multiplier','1');
 FOREACH chosen IN ARRAY ARRAY['driver_delay',NULL,'']::text[] LOOP
  PERFORM rehearsal.config('test_fx','1000'); id:=rehearsal.book();
  PERFORM rehearsal.config('test_fx','1100'); PERFORM public._reprice_scheduled_ride(id);
  UPDATE public.rides SET status='accepted',driver_id='d0000000-0000-4000-8000-000000000001',accepted_at=now()-interval '10 minutes' WHERE rides.id=id;
  PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
  answer:=public.cancel_ride(id,chosen);
  PERFORM rehearsal.t('K4 chosen cancellation reason survives a price-rise exemption: '||COALESCE(chosen,'NULL'),
   (answer->>'success')::boolean
   AND (SELECT cancellation_reason=COALESCE(NULLIF(btrim(chosen),''),'scheduled_price_rose') FROM public.rides WHERE rides.id=id)
   AND NOT EXISTS(SELECT 1 FROM public.cancellation_rating_events WHERE ride_id=id),answer::text);
  PERFORM set_config('request.jwt.claim.sub','',true);
 END LOOP;

 -- A fare raise is an unscaled addition, as in 00708, not part of the weather base.
 PERFORM rehearsal.config('test_fx','1000'); PERFORM rehearsal.config('weather_surge_multiplier','1');
 id:=rehearsal.book(); UPDATE public.rides SET fare_raise_cup=400,estimated_fare_cup=2400,estimated_fare_trc=2400 WHERE rides.id=id;
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('P1 the rider raise stays on top without weather multiplication',(SELECT estimated_fare_cup=3800 FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- The scheduled band floor, and the zone floor returned by the real zone lookup boundary.
 PERFORM rehearsal.config('weather_surge_multiplier','1');
 INSERT INTO public.pricing_rules(id,service_type,is_active,min_fare_cup) VALUES('f0000000-0000-4000-8000-000000000001','moto_standard',true,5000);
 id:=rehearsal.book(); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('P2 scheduled band minimum',(SELECT estimated_fare_cup=5000 FROM public.rides WHERE rides.id=id));
 DELETE FROM public.pricing_rules; UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 PERFORM rehearsal.config('test_zone_min','3000'); id:=rehearsal.book();
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('P3 zone minimum times actual weather',(SELECT estimated_fare_cup=5100 FROM public.rides WHERE rides.id=id));
 DELETE FROM public.platform_config WHERE key='test_zone_min'; UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- An existing fixed-CUP business hold cannot be silently underfunded by the re-quote.
 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book();
 INSERT INTO public.business_holds VALUES(id,2000,'active'); PERFORM rehearsal.config('weather_surge_multiplier','1.7');
 PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('C4 a fixed business hold preserves its booking price',(SELECT estimated_fare_cup=2000 AND scheduled_notified FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- The business pilot is an independent rollout: its absent table cannot stop a normal re-quote.
 DROP TABLE public.business_holds;
 id:=rehearsal.book(); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('C5 no dependency on an unapplied business pilot',(SELECT estimated_fare_cup=3400 FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- Manual rain belongs to NOW; the kill switch wins over it.
 PERFORM rehearsal.config('weather_surge_multiplier','1');
 PERFORM rehearsal.config('weather_manual_surge_until',to_jsonb((now()+interval '1 hour')::text));
 id:=rehearsal.book(); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('P4 actual manual rain is included',(SELECT estimated_fare_cup=3400 FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 PERFORM rehearsal.config('weather_surge_enabled','false'); id:=rehearsal.book(); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('P5 kill switch wins over manual rain',(SELECT estimated_fare_cup=2000 FROM public.rides WHERE rides.id=id));
 PERFORM rehearsal.config('weather_surge_enabled','true'); DELETE FROM public.platform_config WHERE key='weather_manual_surge_until';
 -- A client cannot forge either payable price or its free-cancel projection.
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
 BEGIN
  PERFORM set_config('role','authenticated',true);
  UPDATE public.rides SET scheduled_price_rose=true WHERE rides.id=id;
  PERFORM set_config('role','none',true);
  PERFORM rehearsal.t('A5 direct client projection write is denied',false);
 EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.t('A5 direct client projection write is denied',SQLERRM='scheduled_price_is_server_owned',SQLERRM);
 END;
 PERFORM set_config('request.jwt.claim.sub','',true);
 PERFORM rehearsal.t('A3 quote table is server only',NOT has_table_privilege('anon','public.scheduled_ride_quotes','SELECT') AND NOT has_table_privilege('authenticated','public.scheduled_ride_quotes','SELECT') AND has_table_privilege('service_role','public.scheduled_ride_quotes','INSERT'));
 PERFORM rehearsal.t('A4 the repricer is owner only',NOT has_function_privilege('authenticated','public._reprice_scheduled_ride(uuid)','EXECUTE') AND NOT has_function_privilege('service_role','public._reprice_scheduled_ride(uuid)','EXECUTE'));
END $tests$;

-- A fallback request adds stops after the booking transaction has committed.
CREATE TEMP TABLE scheduled_quote_later_requests(kind text PRIMARY KEY,ride_id uuid);
DO $book_later$
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('weather_surge_multiplier','1'); PERFORM rehearsal.config('test_fx','1000');
 INSERT INTO scheduled_quote_later_requests VALUES('stops',rehearsal.book()),('support',rehearsal.book());
END $book_later$;
DO $later_requests$
#variable_conflict use_variable
DECLARE id uuid; price integer; r public.rides;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 SELECT ride_id INTO id FROM scheduled_quote_later_requests WHERE kind='stops';
 PERFORM rehearsal.t('Q1 stop request is a later transaction',(SELECT created_at<now() FROM public.scheduled_ride_quotes WHERE ride_id=id));
 INSERT INTO public.ride_waypoints(ride_id,sort_order,location) VALUES(id,0,'POINT(-82.40 23.16)');
 SELECT estimated_fare_cup INTO price FROM public.rides WHERE rides.id=id;
 PERFORM rehearsal.t('Q2 later stops update the reserved fare',price>2000 AND
  (SELECT quoted_fare_cup=price AND quoted_discount_cup=0 FROM public.scheduled_ride_quotes WHERE ride_id=id));
 PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('Q3 unchanged weather with later stops has no false rise',
  (SELECT repriced_fare_cup=quoted_fare_cup AND NOT notice_required AND NOT free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id)
  AND (SELECT scheduled_quoted_fare_cup=price AND NOT scheduled_price_rose FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 SELECT ride_id INTO id FROM scheduled_quote_later_requests WHERE kind='support';
 UPDATE public.rides SET estimated_fare_cup=2600,estimated_fare_trc=2600,discount_amount_cup=discount_amount_cup WHERE rides.id=id RETURNING * INTO r;
 PERFORM public._write_ride_estimate_snapshot(r,true);
 PERFORM rehearsal.t('Q4 support fare edits update the reserved fare',
  (SELECT created_at<now() AND quoted_fare_cup=2600 AND quoted_discount_cup=COALESCE(r.discount_amount_cup,0) FROM public.scheduled_ride_quotes WHERE ride_id=id));
 PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('Q5 unchanged weather with a support fare edit has no false rise',
  (SELECT repriced_fare_cup=2600 AND NOT notice_required AND NOT free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id)
  AND (SELECT scheduled_quoted_fare_cup=2600 AND NOT scheduled_price_rose FROM public.rides WHERE rides.id=id));
 PERFORM public._notify_scheduled_price_changes();
 PERFORM rehearsal.t('Q6 neither later request creates a price notice',NOT EXISTS(
  SELECT 1 FROM public.scheduled_ride_notices n JOIN scheduled_quote_later_requests q ON q.ride_id=n.ride_id WHERE n.kind='price_changed'));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
END $later_requests$;
