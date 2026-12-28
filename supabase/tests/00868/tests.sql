-- TG-90: every scenario uses the real price, waypoint, discount and completion bodies.
CREATE FUNCTION rehearsal.t(name text,ok boolean,detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
 $$ INSERT INTO rehearsal._t_fail SELECT name,detail WHERE ok IS NOT TRUE $$;
CREATE FUNCTION rehearsal.book(fare integer DEFAULT 2000,declared numeric DEFAULT 1,at_time timestamptz DEFAULT now()+interval '10 minutes',
 p_promo uuid DEFAULT NULL,p_customer uuid DEFAULT 'a0000000-0000-4000-8000-000000000002')
 RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE id uuid; BEGIN
 INSERT INTO public.rides(customer_id,service_type,pickup_location,dropoff_location,estimated_distance_m,estimated_duration_s,
  estimated_fare_cup,estimated_fare_trc,surge_multiplier,is_scheduled,scheduled_at,exchange_rate_usd_cup,promo_code_id)
 VALUES(p_customer,'moto_standard','POINT(-82.3597 23.1352)','POINT(-82.3830 23.1415)',3200,700,
  fare,fare,declared,true,at_time,1000,p_promo) RETURNING rides.id INTO id; RETURN id; END $$;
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

-- Review regressions: preserve the accepted use, not the promotion's later eligibility.
DO $fn$
#variable_conflict use_variable
DECLARE id uuid; other uuid; promo uuid; rider uuid; kind text; invalidation text; source text; weather numeric;
 expected_discount integer; answer jsonb; label text; outside_dropped boolean;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('test_fx','1000'); PERFORM rehearsal.config('weather_surge_enabled','true');
 DELETE FROM public.platform_config WHERE key='weather_manual_surge_until';
 FOREACH kind IN ARRAY ARRAY['percentage_discount','fixed_discount'] LOOP
  FOREACH invalidation IN ARRAY ARRAY['expired','disabled','first_ride'] LOOP
   FOREACH source IN ARRAY ARRAY['typed','apology','signup'] LOOP
    IF source='apology' AND invalidation='first_ride' THEN CONTINUE; END IF;  -- 00674: apology coupons are for any ride.
    FOREACH weather IN ARRAY ARRAY[1,1.7]::numeric[] LOOP
     label:='P1 '||kind||' / '||invalidation||' / '||source||' / weather '||weather;
     rider:=gen_random_uuid(); promo:=gen_random_uuid();
     INSERT INTO public.users(id) VALUES(rider); INSERT INTO public.customer_profiles(user_id) VALUES(rider);
     INSERT INTO public.promotions(id,type,discount_percent,discount_fixed_cup,first_ride_only,grant_only)
      VALUES(promo,kind,50,1000,invalidation='first_ride',source='apology');
     IF source='apology' THEN
      INSERT INTO public.promotion_grants VALUES(promo,rider,'missed_ride');
      PERFORM rehearsal.config('test_granted_promotion',to_jsonb(promo::text));
     ELSIF source='signup' THEN
      PERFORM rehearsal.config('test_signup_promotion',to_jsonb(promo::text));
     END IF;
     PERFORM rehearsal.config('weather_surge_multiplier','1');
     PERFORM set_config('request.jwt.claim.sub',rider::text,true);
     PERFORM set_config('role','authenticated',true);
     id:=rehearsal.book(2000,1,now()+interval '10 minutes',CASE WHEN source='typed' THEN promo ELSE NULL END,rider);
     PERFORM set_config('role','none',true); PERFORM set_config('request.jwt.claim.sub','',true);
     DELETE FROM public.platform_config WHERE key IN ('test_granted_promotion','test_signup_promotion');
     PERFORM rehearsal.t(label||' is accepted at booking',
      (SELECT promo_code_id=promo AND discount_amount_cup=1000 FROM public.rides WHERE rides.id=id)
      AND (SELECT count(*)=1 FROM public.promotion_uses WHERE ride_id=id));
     IF invalidation='expired' THEN UPDATE public.promotions SET valid_until=now()-interval '1 second' WHERE promotions.id=promo;
     ELSIF invalidation='disabled' THEN UPDATE public.promotions SET is_active=false WHERE promotions.id=promo;
     ELSE
      other:=rehearsal.book(2000,1,now()+interval '1 hour',NULL,rider);
      UPDATE public.rides SET status='completed' WHERE rides.id=other;
     END IF;
     PERFORM rehearsal.config('weather_surge_multiplier',to_jsonb(weather));
     PERFORM public._reprice_scheduled_ride(id);
     expected_discount:=CASE WHEN kind='percentage_discount' THEN round(2000*weather*0.5)::integer ELSE 1000 END;
     PERFORM rehearsal.t(label||' keeps the accepted coupon and reprices only its amount',
      (SELECT promo_code_id=promo AND estimated_fare_cup=round(2000*weather) AND discount_amount_cup=expected_discount FROM public.rides WHERE rides.id=id));
     PERFORM rehearsal.t(label||' consumes no extra use or phone claim',
      (SELECT current_uses=1 FROM public.promotions WHERE promotions.id=promo)
      AND (SELECT count(*)=1 FROM public.promotion_uses WHERE ride_id=id)
      AND (SELECT count(*)=1 FROM public.test_reward_claim_calls WHERE ride_id=id)
      AND (SELECT count(*)=1 FROM public.reward_claims WHERE ride_id=id AND released_at IS NULL));
     IF weather=1 THEN
      PERFORM public._notify_scheduled_price_changes();
      PERFORM rehearsal.t(label||' keeps the payable price without a false notice',
       (SELECT scheduled_quoted_fare_cup=1000 AND scheduled_repriced_fare_cup=1000 FROM public.rides WHERE rides.id=id)
       AND (SELECT NOT notice_required AND NOT free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id)
       AND NOT EXISTS(SELECT 1 FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed'));
     END IF;
     PERFORM set_config('request.jwt.claim.sub',rider::text,true);
     answer:=public.cancel_ride(id,'changed_plans');
     PERFORM set_config('request.jwt.claim.sub','',true);
     PERFORM rehearsal.t(label||' returns the use and phone claim on cancellation',
      (answer->>'success')::boolean AND NOT EXISTS(SELECT 1 FROM public.promotion_uses WHERE ride_id=id)
      AND (SELECT current_uses=0 FROM public.promotions WHERE promotions.id=promo)
      AND (SELECT released_at IS NOT NULL FROM public.reward_claims WHERE ride_id=id),answer::text);
    END LOOP;
   END LOOP;
  END LOOP;
 END LOOP;
 -- A fixed discount must never exceed the smaller repriced fare.
 PERFORM rehearsal.config('weather_surge_multiplier','1'); PERFORM rehearsal.config('test_fx','1000');
 promo:=gen_random_uuid(); INSERT INTO public.promotions(id,type,discount_fixed_cup) VALUES(promo,'fixed_discount',1000);
 id:=rehearsal.book(2000,1,now()+interval '10 minutes',promo);
 UPDATE public.promotions SET is_active=false WHERE promotions.id=promo;
 PERFORM rehearsal.config('test_fx','250'); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('P1 fixed coupon is capped at the new fare',
  (SELECT promo_code_id=promo AND estimated_fare_cup=580 AND discount_amount_cup=580 FROM public.rides WHERE rides.id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- An unaccepted coupon, even with the matching transaction flag, gets no exemption.
 PERFORM rehearsal.config('test_fx','1000'); promo:=gen_random_uuid();
 INSERT INTO public.promotions(id,type,discount_percent,is_active) VALUES(promo,'percentage_discount',50,false);
 id:=rehearsal.book(2000,1,now()+interval '10 minutes',promo);
 -- As the reprice does, the base is stored before the flag lets the discounts be recomputed.
 UPDATE public.ride_pricing_snapshots SET pre_waypoints_total=2000 WHERE ride_id=id AND snapshot_type='estimate';
 PERFORM set_config('app.scheduled_reprice',id::text,true); PERFORM set_config('app.force_discount_recompute','1',true);
 UPDATE public.rides SET promo_code_id=promo,discount_amount_cup=1000 WHERE rides.id=id;
 PERFORM set_config('app.scheduled_reprice','',true); PERFORM set_config('app.force_discount_recompute','',true);
 PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('P1 no accepted use means no coupon preservation',
  (SELECT promo_code_id IS NULL AND discount_amount_cup=0 FROM public.rides WHERE rides.id=id)
  AND NOT EXISTS(SELECT 1 FROM public.promotion_uses WHERE ride_id=id)
  AND NOT EXISTS(SELECT 1 FROM public.test_reward_claim_calls WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- A flag for a different ride must retain the original validator's behavior.
 promo:=gen_random_uuid(); INSERT INTO public.promotions(id,type,discount_percent) VALUES(promo,'percentage_discount',50);
 id:=rehearsal.book(2000,1,now()+interval '10 minutes',promo);
 UPDATE public.promotions SET is_active=false WHERE promotions.id=promo;
 BEGIN
  PERFORM set_config('app.scheduled_reprice',gen_random_uuid()::text,true);
  PERFORM set_config('app.force_discount_recompute','1',true);
  UPDATE public.rides SET discount_amount_cup=discount_amount_cup WHERE rides.id=id;
  SELECT promo_code_id IS NULL INTO outside_dropped FROM public.rides WHERE rides.id=id;
  RAISE SQLSTATE 'P0869';
 EXCEPTION WHEN SQLSTATE 'P0869' THEN NULL;
 END;
 PERFORM rehearsal.t('P1 another ride flag does not bypass eligibility',outside_dropped);
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- The booked partner discount also survives its offer being disabled or expiring.
 FOREACH weather IN ARRAY ARRAY[1,1.7]::numeric[] LOOP
  promo:=gen_random_uuid();
  INSERT INTO public.partner_places VALUES(promo,10,true,NULL,'POINT(-82.3830 23.1415)',100);
  PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book();
  UPDATE public.partner_places SET is_active=false,valid_until=now()-interval '1 second' WHERE partner_places.id=promo;
  PERFORM rehearsal.config('weather_surge_multiplier',to_jsonb(weather)); PERFORM public._reprice_scheduled_ride(id);
  PERFORM rehearsal.t('P1 booked partner survives offer expiry / weather '||weather,
   (SELECT partner_place_id=promo AND partner_discount_cup=round(2000*weather*0.1)
    AND discount_amount_cup=round(2000*weather*0.1) FROM public.rides WHERE rides.id=id));
  IF weather=1 THEN PERFORM rehearsal.t('P1 unchanged partner price has no notice',
   (SELECT NOT notice_required FROM public.scheduled_ride_quotes WHERE ride_id=id)); END IF;
  UPDATE public.rides SET status='canceled' WHERE rides.id=id; DELETE FROM public.partner_places WHERE partner_places.id=promo;
 END LOOP;
END $fn$;

DO $fn$
#variable_conflict use_variable
DECLARE id uuid; price integer; r public.rides; answer jsonb; saved_balance integer; fault text; ceiling numeric;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('weather_surge_multiplier','1'); PERFORM rehearsal.config('test_fx','1000');
 -- A 500 m ride with a stop about 11 km away: the server prices the detour separately.
 id:=rehearsal.book(800);
 UPDATE public.rides SET pickup_location='POINT(-82.36 23.1352)',dropoff_location='POINT(-82.355 23.1352)',estimated_distance_m=500 WHERE rides.id=id;
 UPDATE public.ride_pricing_snapshots SET booked_distance_m=500,pre_waypoints_distance_m=500 WHERE ride_id=id;
 INSERT INTO public.ride_waypoints(ride_id,sort_order,location) VALUES(id,0,'POINT(-82.47 23.1352)');
 PERFORM rehearsal.config('weather_surge_multiplier','2');
 BEGIN
  PERFORM public._reprice_scheduled_ride(id);
 EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('P2-01 long stop reprice succeeds',false,SQLERRM);
 END;
 SELECT estimated_fare_cup INTO price FROM public.rides WHERE rides.id=id;
 PERFORM rehearsal.t('P2-01 base x2 plus the server stop surcharge',
  price=1600+(SELECT surcharge_cup FROM public._waypoint_pricing(id))
  AND (SELECT pre_waypoints_total=1600 AND total=price FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate')
  AND (SELECT repriced_at IS NOT NULL AND reason='weather_and_exchange_rate' FROM public.scheduled_ride_quotes WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- Same two banks as the real 00813 rehearsal: about 600 m apart, 20.256 km of road.
 INSERT INTO public.feature_flags VALUES('vehicle_routes_enabled',true);
 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(2994);
 UPDATE public.rides SET pickup_location='POINT(-82.35868 23.14555)',dropoff_location='POINT(-82.35621 23.15072)',
  estimated_distance_m=20256,estimated_duration_s=1577 WHERE rides.id=id;
 PERFORM rehearsal.t('P2-02 the real bay helper expands this ceiling',
  (SELECT 2*public._vehicle_bay_detour_km(service_type,pickup_location,dropoff_location)>ST_Distance(pickup_location,dropoff_location)/1000*4+5 FROM public.rides WHERE rides.id=id));
 PERFORM rehearsal.config('weather_surge_multiplier','2');
 BEGIN
  PERFORM public._reprice_scheduled_ride(id);
 EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('P2-02 bay reprice succeeds',false,SQLERRM);
 END;
 PERFORM rehearsal.t('P2-02 honest bay fare reprices at x2',
  (SELECT estimated_fare_cup=5988 FROM public.rides WHERE rides.id=id)
  AND (SELECT repriced_at IS NOT NULL FROM public.scheduled_ride_quotes WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- The bay allowance does not remove the ceiling.
 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book();
 UPDATE public.rides SET pickup_location='POINT(-82.35868 23.14555)',dropoff_location='POINT(-82.35621 23.15072)',estimated_fare_cup=100000,estimated_fare_trc=100000 WHERE rides.id=id;
 BEGIN
  PERFORM public._reprice_scheduled_ride(id);
  PERFORM rehearsal.t('P2-02 above-ceiling bay fare is refused',false);
 EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.t('P2-02 above-ceiling bay fare is refused',SQLERRM='scheduled_fare_above_ceiling',SQLERRM);
 END;
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 DELETE FROM public.feature_flags WHERE key='vehicle_routes_enabled';
 -- Late support refusals must roll back the price, snapshot, projections and once-only marker.
 SELECT balance INTO saved_balance FROM public.wallet_accounts WHERE user_id='a0000000-0000-4000-8000-000000000001' AND account_type='tricicoin';
 FOREACH fault IN ARRAY ARRAY['balance','race','suppressed'] LOOP
  PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(2000,1,now()+interval '1 hour');
  PERFORM rehearsal.config('weather_surge_multiplier','1.7');
  UPDATE public.wallet_accounts SET balance=CASE WHEN fault='balance' THEN 0 ELSE 10000 END WHERE user_id='a0000000-0000-4000-8000-000000000001' AND account_type='tricicoin';
  PERFORM set_config('rehearsal.assignment_guard',fault,true);
  PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000009',true);
  answer:=public.admin_assign_ride_to_driver(id,'d0000000-0000-4000-8000-000000000001','review regression');
  PERFORM set_config('request.jwt.claim.sub','',true); PERFORM set_config('rehearsal.assignment_guard','',true);
  PERFORM rehearsal.t('P2-03 refused assignment keeps the reprice available / '||fault,
   answer->>'error'=CASE fault WHEN 'balance' THEN 'insufficient_balance' WHEN 'race' THEN 'busy' ELSE 'ride_not_searching' END
   AND (SELECT estimated_fare_cup=2000 AND scheduled_repriced_fare_cup IS NULL AND NOT scheduled_notified FROM public.rides WHERE rides.id=id)
   AND (SELECT repriced_at IS NULL AND NOT notice_required FROM public.scheduled_ride_quotes WHERE ride_id=id)
   AND (SELECT total=2000 FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'),answer::text);
  PERFORM rehearsal.config('weather_surge_multiplier','1'); UPDATE public.rides SET scheduled_at=now()+interval '10 minutes' WHERE rides.id=id;
  PERFORM public.activate_scheduled_rides(); PERFORM public._notify_scheduled_price_changes();
  PERFORM rehearsal.t('P2-03 opening later uses clear weather and has no notice / '||fault,
   (SELECT estimated_fare_cup=2000 AND scheduled_notified FROM public.rides WHERE rides.id=id)
   AND (SELECT repriced_fare_cup=2000 AND NOT notice_required FROM public.scheduled_ride_quotes WHERE ride_id=id)
   AND NOT EXISTS(SELECT 1 FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed'));
  UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 END LOOP;
 UPDATE public.wallet_accounts SET balance=saved_balance WHERE user_id='a0000000-0000-4000-8000-000000000001' AND account_type='tricicoin';
 FOREACH fault IN ARRAY ARRAY['withdrawn','suppressed'] LOOP
  PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(2000,1,now()+interval '1 hour');
  PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM set_config('rehearsal.offer_guard',fault,true);
  PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000009',true);
  answer:=public.admin_offer_ride_to_driver(id,'d0000000-0000-4000-8000-000000000001');
  PERFORM set_config('request.jwt.claim.sub','',true); PERFORM set_config('rehearsal.offer_guard','',true);
  PERFORM rehearsal.t('P2-03 no usable support offer means no consumed reprice / '||fault,
   answer ? 'error' AND (SELECT estimated_fare_cup=2000 AND scheduled_repriced_fare_cup IS NULL FROM public.rides WHERE rides.id=id)
   AND (SELECT repriced_at IS NULL AND NOT notice_required FROM public.scheduled_ride_quotes WHERE ride_id=id)
   AND NOT EXISTS(SELECT 1 FROM public.ride_offers WHERE ride_id=id)
   AND NOT EXISTS(SELECT 1 FROM public.test_http_calls WHERE body->'data'->>'ride_id'=id::text),answer::text);
  PERFORM rehearsal.config('weather_surge_multiplier','1'); UPDATE public.rides SET scheduled_at=now()+interval '10 minutes' WHERE rides.id=id;
  PERFORM public.activate_scheduled_rides();
  PERFORM rehearsal.t('P2-03 search after a refused offer reprices at clear weather / '||fault,
   (SELECT repriced_fare_cup=2000 AND NOT notice_required FROM public.scheduled_ride_quotes WHERE ride_id=id));
  UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 END LOOP;
END $fn$;

-- P1-01: every discount uses the direct-fare base, excluding stops and the rider's raise.
DO $fn$
#variable_conflict use_variable
DECLARE c record; id uuid; rider uuid; promo uuid; partner uuid; answer jsonb;
 old_fare integer; old_discount integer; old_pay integer; stop_charge integer;
 new_base integer; expected_discount integer; expected_fare integer;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('test_fx','1000'); PERFORM rehearsal.config('weather_surge_enabled','true');
 PERFORM rehearsal.config('commission_rate','0.15');
 PERFORM rehearsal.config('shared_ride_seats','4'); PERFORM rehearsal.config('shared_ride_discount_per_seat_pct','7');
 DELETE FROM public.platform_config WHERE key='weather_manual_surge_until';
 -- The same tariff isolates the shared discount from service pricing differences.
 INSERT INTO public.service_type_configs(slug,is_active,base_fare_cup,per_km_rate_cup,per_minute_rate_cup,min_fare_cup,max_passengers)
  VALUES('triciclo_basico',true,300,120,10,580,4);
 FOR c IN SELECT * FROM (VALUES
  ('percentage near stop','percentage_discount','POINT(-82.40 23.16)',1::numeric,0),
  ('partner near stop','partner','POINT(-82.40 23.16)',1::numeric,0),
  ('shared near stop','shared','POINT(-82.40 23.16)',1::numeric,0),
  ('percentage far stop','percentage_discount','POINT(-82.60 23.30)',1::numeric,0),
  ('percentage rain stop','percentage_discount','POINT(-82.40 23.16)',1.7::numeric,0),
  ('fixed capped stop','fixed_discount','POINT(-82.40 23.16)',1::numeric,0),
  ('percentage raise stop','percentage_discount','POINT(-82.40 23.16)',1::numeric,400)
 ) AS cases(label,kind,stop,weather,raise_cup) LOOP
  rider:=gen_random_uuid(); promo:=NULL; partner:=NULL;
  INSERT INTO public.users(id) VALUES(rider); INSERT INTO public.customer_profiles(user_id) VALUES(rider);
  PERFORM rehearsal.config('weather_surge_multiplier','1');
  IF c.kind IN ('percentage_discount','fixed_discount') THEN
   promo:=gen_random_uuid();
   INSERT INTO public.promotions(id,type,discount_percent,discount_fixed_cup) VALUES(promo,c.kind,50,3000);
  ELSIF c.kind='partner' THEN
   partner:=gen_random_uuid();
   INSERT INTO public.partner_places VALUES(partner,15,true,NULL,'POINT(-82.3830 23.1415)',100);
  END IF;
  IF c.kind='shared' THEN
   INSERT INTO public.rides(customer_id,service_type,pickup_location,dropoff_location,estimated_distance_m,estimated_duration_s,
    estimated_fare_cup,estimated_fare_trc,surge_multiplier,is_scheduled,scheduled_at,exchange_rate_usd_cup,
    shared_ride,shared_ride_seats_occupied)
   VALUES(rider,'triciclo_basico','POINT(-82.3597 23.1352)','POINT(-82.3830 23.1415)',3200,700,
    2000,2000,1,true,now()+interval '10 minutes',1000,true,1) RETURNING rides.id INTO id;
  ELSE
   id:=rehearsal.book(2000,1,now()+interval '10 minutes',promo,rider);
  END IF;
  INSERT INTO public.ride_waypoints(ride_id,sort_order,location) VALUES(id,0,c.stop::geography);
  IF c.raise_cup>0 THEN
   -- The fare writes of 00708: the snapshot and fare grow; the stored base and discounts do not.
   UPDATE public.ride_pricing_snapshots SET total=total+c.raise_cup,subtotal=subtotal+c.raise_cup
    WHERE ride_id=id AND snapshot_type='estimate';
   UPDATE public.rides SET estimated_fare_cup=estimated_fare_cup+c.raise_cup,
    estimated_fare_trc=estimated_fare_trc+c.raise_cup,fare_raise_cup=c.raise_cup WHERE rides.id=id;
  END IF;
  SELECT estimated_fare_cup,discount_amount_cup INTO old_fare,old_discount FROM public.rides WHERE rides.id=id;
  old_pay:=old_fare-old_discount;
  expected_discount:=CASE c.kind WHEN 'partner' THEN 300 WHEN 'shared' THEN 420
   WHEN 'fixed_discount' THEN 2000 ELSE 1000 END;
  PERFORM rehearsal.t('P1-01 '||c.label||' booked discount excludes stops and raises',old_discount=expected_discount
   AND (SELECT quoted_fare_cup=old_fare AND quoted_discount_cup=old_discount FROM public.scheduled_ride_quotes WHERE ride_id=id));
  IF c.label='percentage far stop' THEN
   PERFORM rehearsal.t('P1-01 the far stop costs more than the direct fare',old_fare>4000);
  END IF;
  PERFORM rehearsal.config('weather_surge_multiplier',to_jsonb(c.weather));
  PERFORM public.activate_scheduled_rides();
  new_base:=round(2000*c.weather)::integer;
  SELECT surcharge_cup INTO stop_charge FROM public._waypoint_pricing(id);
  expected_fare:=new_base+stop_charge+c.raise_cup;
  expected_discount:=CASE c.kind WHEN 'partner' THEN round(new_base*0.15)::integer
   WHEN 'shared' THEN floor(new_base*0.21)::integer WHEN 'fixed_discount' THEN LEAST(3000,new_base)
   ELSE round(new_base*0.5)::integer END;
  PERFORM rehearsal.t('P1-01 '||c.label||' discounts only the new direct-fare base',
   (SELECT estimated_fare_cup=expected_fare AND discount_amount_cup=expected_discount AND scheduled_notified
    AND fare_raise_cup=c.raise_cup AND promo_code_id IS NOT DISTINCT FROM promo FROM public.rides WHERE rides.id=id)
   AND (SELECT pre_waypoints_total=new_base AND total=expected_fare FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate')
   AND (SELECT repriced_at IS NOT NULL AND repriced_discount_cup=expected_discount AND reason='weather_and_exchange_rate'
    FROM public.scheduled_ride_quotes WHERE ride_id=id));
  IF c.kind='partner' THEN
   PERFORM rehearsal.t('P1-01 partner discount remains 300 with stops',
    (SELECT partner_place_id=partner AND partner_discount_cup=300 FROM public.rides WHERE rides.id=id));
  ELSIF c.kind='shared' THEN
   PERFORM rehearsal.t('P1-01 shared discount remains 420 with stops',
    (SELECT shared_ride AND shared_ride_discount_cup=420 FROM public.rides WHERE rides.id=id));
  END IF;
  IF c.weather=1 THEN
   PERFORM public._notify_scheduled_price_changes();
   PERFORM rehearsal.t('P1-01 '||c.label||' keeps both amounts and sends no false notice',
    (SELECT estimated_fare_cup=old_fare AND discount_amount_cup=old_discount
     AND scheduled_quoted_fare_cup=old_pay AND scheduled_repriced_fare_cup=old_pay FROM public.rides WHERE rides.id=id)
    AND (SELECT NOT notice_required AND NOT free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id)
    AND NOT EXISTS(SELECT 1 FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed'));
  END IF;
  answer:=rehearsal.finish(id);
  PERFORM rehearsal.t('P1-01 '||c.label||' real completion charges that payable quote',
   (SELECT status='completed' AND final_fare_cup=expected_fare-expected_discount FROM public.rides WHERE rides.id=id)
   AND (c.weather<>1 OR (SELECT final_fare_cup=old_pay FROM public.rides WHERE rides.id=id)),answer::text);
  IF partner IS NOT NULL THEN DELETE FROM public.partner_places WHERE partner_places.id=partner; END IF;
 END LOOP;
END $fn$;

-- A temporary reprice base must not become a persistent stop base on a ride without stops.
DO $fn$
#variable_conflict use_variable
DECLARE id uuid; seeded boolean; c record; rider uuid; promo uuid; price integer; stop_charge integer;
 discount_before_stop integer; answer jsonb;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('test_fx','1000'); PERFORM rehearsal.config('weather_surge_enabled','true');
 DELETE FROM public.platform_config WHERE key='weather_manual_surge_until';
 FOREACH seeded IN ARRAY ARRAY[false,true] LOOP
  PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(2000,1,now()-interval '1 minute');
  IF seeded THEN UPDATE public.ride_pricing_snapshots SET pre_waypoints_total=2000 WHERE ride_id=id AND snapshot_type='estimate'; END IF;
  PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public.activate_scheduled_rides();
  PERFORM rehearsal.t('NBASE1 no-stop reprice preserves the original NULL marker / seeded '||seeded,
   (SELECT pre_waypoints_total IS NOT DISTINCT FROM (CASE WHEN seeded THEN 3400 ELSE NULL END) AND total=3400
    FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate')
   AND (SELECT repriced_fare_cup=3400 AND reason='weather_and_exchange_rate' FROM public.scheduled_ride_quotes WHERE ride_id=id));
  UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 END LOOP;
 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(2000,1,now()-interval '1 minute');
 INSERT INTO public.ride_waypoints(ride_id,sort_order,location) VALUES(id,0,'POINT(-82.40 23.16)');
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('NBASE2 a ride with stops keeps its repriced base',
  (SELECT pre_waypoints_total=3400 FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 -- The actual 00861 service-change validator and writer, in both fare directions, with/without a coupon.
 FOR c IN SELECT * FROM (VALUES
  ('down','auto_standard',4000,'moto_standard',2000,false),
  ('up','moto_standard',2000,'auto_standard',4000,false),
  ('down coupon','auto_standard',4000,'moto_standard',2000,true),
  ('up coupon','moto_standard',2000,'auto_standard',4000,true)
 ) cases(label,old_service,old_fare,new_service,new_fare,coupon) LOOP
  rider:=gen_random_uuid(); promo:=NULL;
  INSERT INTO public.users(id) VALUES(rider); INSERT INTO public.customer_profiles(user_id) VALUES(rider);
  IF c.coupon THEN
   promo:=gen_random_uuid(); INSERT INTO public.promotions(id,type,discount_percent) VALUES(promo,'percentage_discount',50);
  END IF;
  PERFORM rehearsal.config('weather_surge_multiplier','1');
  -- Its scheduled hour has arrived: the real service-change gate permits the searching ride.
  INSERT INTO public.rides(customer_id,service_type,pickup_location,dropoff_location,estimated_distance_m,estimated_duration_s,
   estimated_fare_cup,estimated_fare_trc,surge_multiplier,is_scheduled,scheduled_at,exchange_rate_usd_cup,promo_code_id)
  VALUES(rider,c.old_service,'POINT(-82.3597 23.1352)','POINT(-82.3830 23.1415)',3200,700,
   c.old_fare,c.old_fare,1,true,now()-interval '1 minute',1000,promo) RETURNING rides.id INTO id;
  PERFORM public.activate_scheduled_rides();
  PERFORM rehearsal.t('NBASE3 service change starts without a stale stop base / '||c.label,
   (SELECT pre_waypoints_total IS NULL FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'));
  PERFORM public._apply_ride_service_change(id,c.new_service,c.new_fare);
  SELECT discount_amount_cup INTO discount_before_stop FROM public.rides WHERE rides.id=id;
  PERFORM rehearsal.t('NBASE4 real service change sets the new fare / '||c.label,
   (SELECT service_type=c.new_service AND estimated_fare_cup=c.new_fare
    AND discount_amount_cup=CASE WHEN c.coupon THEN c.new_fare/2 ELSE 0 END FROM public.rides WHERE rides.id=id));
  INSERT INTO public.ride_waypoints(ride_id,sort_order,location) VALUES(id,0,'POINT(-82.40 23.16)');
  SELECT surcharge_cup INTO stop_charge FROM public._waypoint_pricing(id);
  price:=c.new_fare+stop_charge;
  PERFORM rehearsal.t('NBASE5 the first stop uses the new vehicle fare / '||c.label,
   (SELECT estimated_fare_cup=price AND discount_amount_cup=discount_before_stop FROM public.rides WHERE rides.id=id)
   AND (SELECT pre_waypoints_total=c.new_fare AND total=price FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'));
  answer:=rehearsal.finish(id);
  PERFORM rehearsal.t('NBASE6 real completion charges the new vehicle fare plus its stop / '||c.label,
   (SELECT status='completed' AND final_fare_cup=price-discount_before_stop FROM public.rides WHERE rides.id=id),answer::text);
 END LOOP;
END $fn$;

-- Separate transactions are essential: 00795 treats snapshot.created_at=now() as booking-time stops.
CREATE TEMP TABLE scheduled_first_stop_cases(ride_id uuid PRIMARY KEY,coupon boolean,booked_m integer,discount_cup integer);
DO $fn$
#variable_conflict use_variable
DECLARE id uuid; rider uuid; promo uuid; coupon boolean;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('weather_surge_multiplier','1'); PERFORM rehearsal.config('test_fx','1000');
 FOREACH coupon IN ARRAY ARRAY[false,true] LOOP
  rider:=gen_random_uuid(); promo:=NULL;
  INSERT INTO public.users(id) VALUES(rider); INSERT INTO public.customer_profiles(user_id) VALUES(rider);
  IF coupon THEN promo:=gen_random_uuid(); INSERT INTO public.promotions(id,type,discount_percent) VALUES(promo,'percentage_discount',50); END IF;
  id:=rehearsal.book(2000,1,now()-interval '1 minute',promo,rider);
  UPDATE public.rides SET estimated_distance_m=12000,estimated_duration_s=900 WHERE rides.id=id;
  PERFORM public.activate_scheduled_rides();
  INSERT INTO scheduled_first_stop_cases SELECT id,coupon,12000,discount_amount_cup FROM public.rides WHERE rides.id=id;
  PERFORM rehearsal.t('NBASE7 in-trip stop starts from an unseeded snapshot / coupon '||coupon,
   (SELECT pre_waypoints_total IS NULL AND pre_waypoints_distance_m IS NULL
    FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'));
 END LOOP;
END $fn$;
DO $fn$
#variable_conflict use_variable
DECLARE c record; extra_m integer; stop_charge integer; expected_m integer; answer jsonb;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 FOR c IN SELECT * FROM scheduled_first_stop_cases LOOP
  PERFORM rehearsal.t('NBASE8 the first stop arrives in a later transaction / coupon '||c.coupon,
   (SELECT created_at<now() FROM public.ride_pricing_snapshots WHERE ride_id=c.ride_id AND snapshot_type='estimate'));
  UPDATE public.rides SET driver_id='d0000000-0000-4000-8000-000000000001',status='in_progress',pickup_at=now()-interval '10 minutes'
   WHERE rides.id=c.ride_id;
  INSERT INTO public.ride_waypoints(ride_id,sort_order,location) VALUES(c.ride_id,0,'POINT(-82.40 23.16)');
  SELECT extra_road_m,surcharge_cup INTO extra_m,stop_charge FROM public._waypoint_pricing(c.ride_id);
  expected_m:=c.booked_m+extra_m;
  PERFORM rehearsal.t('NBASE9 00795 adds the first detour to the booked distance / coupon '||c.coupon,
   (SELECT estimated_distance_m=expected_m AND estimated_duration_s=public._vehicle_trip_duration_s(expected_m,service_type)
    AND estimated_fare_cup=2000+stop_charge AND discount_amount_cup=c.discount_cup FROM public.rides WHERE rides.id=c.ride_id)
   AND (SELECT pre_waypoints_total=2000 AND pre_waypoints_distance_m=c.booked_m AND distance_m=expected_m
    FROM public.ride_pricing_snapshots WHERE ride_id=c.ride_id AND snapshot_type='estimate'));
  answer:=rehearsal.finish(c.ride_id);
  PERFORM rehearsal.t('NBASE10 real completion keeps the coupon off the new stop / coupon '||c.coupon,
   (SELECT final_fare_cup=2000+stop_charge-c.discount_cup FROM public.rides WHERE rides.id=c.ride_id),answer::text);
 END LOOP;
END $fn$;

-- Forecast rollover: trust only values the server could serve in this slot, for one hour.
DO $fn$
#variable_conflict use_variable
DECLARE id uuid; live_id uuid; slot timestamptz; at_time timestamptz:=now()-interval '1 minute';
 answer jsonb; live_price integer; recent_price integer; floor integer; prune text; c record;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('weather_surge_enabled','true'); PERFORM rehearsal.config('test_fx','1000');
 DELETE FROM public.platform_config WHERE key IN ('weather_manual_surge_until','test_zone_min');
 DELETE FROM public.pricing_rules;
 DELETE FROM public.weather_forecast_slots; DELETE FROM public.weather_forecast_history;
 slot:=date_bin(interval '3 hours',at_time,'2000-01-01'::timestamptz);
 INSERT INTO public.weather_forecast_slots VALUES(slot,1.7,0.5,'rain','centro','[501]',now());
 PERFORM rehearsal.t('FH1 the server served 1.7 for the quoted hour',
  (public.get_weather_forecast_surge(at_time)->>'multiplier')::numeric=1.7);
 -- The real writer upsert takes this same UPDATE trigger path; no client writes history.
 INSERT INTO public.weather_forecast_slots VALUES(slot,1,0,'clear','centro','[800]',now())
  ON CONFLICT(slot_start) DO UPDATE SET multiplier=excluded.multiplier,pop=excluded.pop,condition=excluded.condition,
   codes=excluded.codes,fetched_at=excluded.fetched_at;
 id:=rehearsal.book(3400,1.7,at_time);
 PERFORM rehearsal.t('FH2 rollover booking retains its verified surcharge and original snapshot',
  (SELECT server_forecast_surge=1.7 AND quoted_fare_cup=3400 AND forecast_slot=slot FROM public.scheduled_ride_quotes WHERE ride_id=id)
  AND (SELECT total=3400 FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate'));
 PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public.activate_scheduled_rides();
 PERFORM rehearsal.t('FH3 rain is charged once after rollover, including the offer and snapshot',
  (SELECT estimated_fare_cup=3400 AND scheduled_notified FROM public.rides WHERE rides.id=id)
  AND (SELECT total=3400 FROM public.ride_pricing_snapshots WHERE ride_id=id AND snapshot_type='estimate')
  AND (SELECT NOT notice_required FROM public.scheduled_ride_quotes WHERE ride_id=id)
  AND EXISTS(SELECT 1 FROM public.test_dispatch WHERE ride_id=id AND fare=3400));
 answer:=rehearsal.finish(id);
 PERFORM rehearsal.t('FH4 real completion charges 3400 and its real commission is 510',
  (SELECT final_fare_cup=3400 FROM public.rides WHERE rides.id=id)
  AND EXISTS(SELECT 1 FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id=e.transaction_id
             WHERE t.reference_id=id AND e.amount=510),answer::text);

 PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(3400,3,at_time);
 PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('FH5 an invented multiplier still cannot shrink the fare',
  (SELECT server_forecast_surge=1 AND repriced_fare_cup=3400 FROM public.scheduled_ride_quotes WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 UPDATE public.weather_forecast_history SET served_until=now()-interval '60 minutes 1 second';
 DELETE FROM public.weather_surge_history;  -- here and below, only the forecast is under test: CW covers the rain of the moment
 id:=rehearsal.book(3400,1.7,at_time); PERFORM rehearsal.config('weather_surge_multiplier','1.7');
 PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('FH6 a multiplier last served more than an hour ago keeps the conservative fallback',
  (SELECT server_forecast_surge=1 AND repriced_fare_cup=5780 FROM public.scheduled_ride_quotes WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 SELECT command INTO prune FROM cron.job WHERE jobname='prune-weather-forecast-history';
 EXECUTE prune;
 PERFORM rehearsal.t('FH7 automatic pruning removes expired rows',NOT EXISTS(SELECT 1 FROM public.weather_forecast_history));

 -- A multiplier does not prove that the amount includes it. For both current and recent
 -- values, the server still clamps the normalized fare to the scheduled-band and route-zone
 -- floors. The same forged amount must have the same bounded outcome in either path.
 INSERT INTO public.pricing_rules(id,service_type,is_active,min_fare_cup)
  VALUES(gen_random_uuid(),'moto_standard',true,2000);
 FOREACH floor IN ARRAY ARRAY[2000,3000] LOOP
  IF floor=3000 THEN PERFORM rehearsal.config('test_zone_min','3000'); END IF;
  UPDATE public.weather_forecast_slots SET multiplier=1.7,pop=0.5,condition='rain',fetched_at=now();
  PERFORM rehearsal.config('weather_surge_multiplier','1'); live_id:=rehearsal.book(2000,1.7,at_time);
  PERFORM public._reprice_scheduled_ride(live_id);
  SELECT estimated_fare_cup INTO live_price FROM public.rides WHERE rides.id=live_id;
  UPDATE public.rides SET status='canceled' WHERE rides.id=live_id;
  UPDATE public.weather_forecast_slots SET multiplier=1,pop=0,condition='clear',fetched_at=now();
  id:=rehearsal.book(2000,1.7,at_time); PERFORM public._reprice_scheduled_ride(id);
  SELECT estimated_fare_cup INTO recent_price FROM public.rides WHERE rides.id=id;
  PERFORM rehearsal.t('FH8 a served multiplier without its surcharge cannot undercut the server floor / '||floor,
   live_price=floor AND recent_price=live_price
   AND (SELECT server_forecast_surge=1.7 FROM public.scheduled_ride_quotes WHERE ride_id=id));
  UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 END LOOP;
 DELETE FROM public.platform_config WHERE key='test_zone_min'; DELETE FROM public.pricing_rules;
 PERFORM rehearsal.t('FH9 clients cannot read or forge served multipliers',
  NOT has_table_privilege('anon','public.weather_forecast_history','SELECT')
  AND NOT has_table_privilege('authenticated','public.weather_forecast_history','INSERT')
  AND NOT has_function_privilege('authenticated','public.tg_weather_forecast_history()','EXECUTE')
  AND NOT has_function_privilege('anon','public._weather_forecast_served()','EXECUTE')
  AND NOT has_function_privilege('authenticated','public._weather_forecast_served()','EXECUTE'));
 -- History for another forecast hour is not a credential for this one.
 DELETE FROM public.weather_forecast_history; DELETE FROM public.weather_surge_history;
 INSERT INTO public.weather_forecast_history VALUES(slot+interval '3 hours',1.7,now());
 id:=rehearsal.book(2000,1.7,at_time); PERFORM public._reprice_scheduled_ride(id);
 PERFORM rehearsal.t('FH10 the served multiplier is bound to its hour',
  (SELECT server_forecast_surge=1 AND repriced_fare_cup=2000 FROM public.scheduled_ride_quotes WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;

 -- A forecast that runs out of its 12 hours with no writer: nobody touches the slot, so no trigger puts it away.
 FOR c IN SELECT * FROM (VALUES
   ('FH11 a forecast that ran out a minute ago charges the rain once',interval '12 hours 1 minute',0.5,true,1.7,3400),
   ('FH12 one that ran out more than an hour ago keeps the conservative fallback',interval '13 hours 1 second',0.5,true,1,5780),
   ('FH13 one that never reached the surcharge proves nothing',interval '12 hours 1 minute',0.4,true,1,5780),
   ('FH14 nor does one of a forecast that is switched off',interval '12 hours 1 minute',0.5,false,1,5780)) v(name,age,pop,enabled,surge,price) LOOP
  DELETE FROM public.weather_forecast_slots;
  PERFORM rehearsal.config('weather_surge_enabled',to_jsonb(c.enabled)); DELETE FROM public.weather_forecast_history;
  INSERT INTO public.weather_forecast_slots VALUES(slot,1.7,c.pop,'rain','centro','[501]',now()-c.age);
  PERFORM rehearsal.config('weather_surge_multiplier','1'); DELETE FROM public.weather_surge_history; id:=rehearsal.book(3400,1.7,at_time);
  -- The rain of the hour of the ride, whatever the switch said at booking.
  PERFORM rehearsal.config('weather_surge_enabled','true'); PERFORM rehearsal.config('weather_surge_multiplier','1.7');
  PERFORM public._reprice_scheduled_ride(id);
  PERFORM rehearsal.t(c.name,
   (SELECT server_forecast_surge=c.surge AND repriced_fare_cup=c.price FROM public.scheduled_ride_quotes WHERE ride_id=id),
   (SELECT server_forecast_surge||' / '||repriced_fare_cup FROM public.scheduled_ride_quotes WHERE ride_id=id));
  UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 END LOOP;
 DELETE FROM public.weather_forecast_slots; DELETE FROM public.weather_forecast_history;
END $fn$;

-- An app installed before 00867 quotes a scheduled ride with the weather of that moment, not with the forecast.
-- That rain is in its price too, so it comes out before the rain of the hour of the ride goes in.
DO $fn$
#variable_conflict use_variable
DECLARE id uuid; answer jsonb; at_time timestamptz:=now()-interval '1 minute'; c record; kept boolean;
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('test_fx','1000'); PERFORM rehearsal.config('weather_surge_enabled','true');
 PERFORM rehearsal.config('weather_surge_multiplier','1.7');
 PERFORM public._reprice_scheduled_ride('e0000000-0000-4000-8000-000000000868');
 PERFORM rehearsal.t('CW0 a ride booked before the migration is charged the rain once',
  (SELECT estimated_fare_cup=3400 FROM public.rides WHERE rides.id='e0000000-0000-4000-8000-000000000868'),
  (SELECT estimated_fare_cup::text FROM public.rides WHERE rides.id='e0000000-0000-4000-8000-000000000868'));
 UPDATE public.rides SET status='canceled' WHERE rides.id='e0000000-0000-4000-8000-000000000868';

 id:=rehearsal.book(3400,1.7,at_time); PERFORM public.activate_scheduled_rides(); answer:=rehearsal.finish(id);
 PERFORM rehearsal.t('CW1 the rain of the moment of the quote is charged once, with its commission',
  (SELECT final_fare_cup=3400 FROM public.rides WHERE rides.id=id)
  AND EXISTS(SELECT 1 FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id=e.transaction_id
             WHERE t.reference_id=id AND e.amount=510),
  (SELECT final_fare_cup::text FROM public.rides WHERE rides.id=id));

 -- before: what happens between the quote and the booking. later: the rain at the hour of the ride.
 FOR c IN SELECT * FROM (VALUES
   ('CW2 it stopped raining between the quote and the booking','stopped',1.7,1.7,1.7,3400),
   ('CW3 and at the hour of the ride it does not rain','stopped',1.7,1,1.7,2000),
   ('CW4 it stopped more than an hour ago','old',1.7,1.7,1,5780),
   ('CW5 rain declared by hand that ran out a minute ago','manual',1.7,1.7,1.7,3400),
   ('CW6 rain declared by hand that ran out more than an hour ago','manual old',1.7,1.7,1,5780),
   ('CW7 rain that a switched off surcharge never served','off',1.7,1.7,1,5780),
   ('CW8 a multiplier that nobody served','raining',3,1.7,1,5780)) v(name,before,declared,later,surge,price) LOOP
  DELETE FROM public.platform_config WHERE key='weather_manual_surge_until';
  PERFORM rehearsal.config('weather_surge_enabled','true'); PERFORM rehearsal.config('weather_surge_multiplier','1');
  IF to_regclass('public.weather_surge_history') IS NOT NULL THEN DELETE FROM public.weather_surge_history; END IF;
  IF c.before='off' THEN PERFORM rehearsal.config('weather_surge_enabled','false'); END IF;
  IF c.before IN ('stopped','old','off','raining') THEN PERFORM rehearsal.config('weather_surge_multiplier','1.7'); END IF;
  IF c.before IN ('stopped','old') THEN PERFORM rehearsal.config('weather_surge_multiplier','1'); END IF;
  IF c.before='old' AND to_regclass('public.weather_surge_history') IS NOT NULL THEN
   UPDATE public.weather_surge_history SET served_until=now()-interval '60 minutes 1 second';
  END IF;
  IF c.before='manual' THEN PERFORM rehearsal.config('weather_manual_surge_until',to_jsonb(now()-interval '1 minute')); END IF;
  IF c.before='manual old' THEN PERFORM rehearsal.config('weather_manual_surge_until',to_jsonb(now()-interval '61 minutes')); END IF;
  id:=rehearsal.book(3400,c.declared,at_time);
  PERFORM rehearsal.config('weather_surge_enabled','true'); PERFORM rehearsal.config('weather_surge_multiplier',to_jsonb(c.later));
  PERFORM public._reprice_scheduled_ride(id);
  PERFORM rehearsal.t(c.name,
   (SELECT server_forecast_surge=c.surge AND repriced_fare_cup=c.price FROM public.scheduled_ride_quotes WHERE ride_id=id),
   (SELECT server_forecast_surge||' / '||repriced_fare_cup FROM public.scheduled_ride_quotes WHERE ride_id=id));
  UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 END LOOP;
 DELETE FROM public.platform_config WHERE key='weather_manual_surge_until';
 PERFORM rehearsal.config('weather_surge_multiplier','1'); DELETE FROM public.weather_surge_history;
 PERFORM rehearsal.t('CW9 clients cannot read or forge what the weather served',
  NOT has_table_privilege('anon','public.weather_surge_history','SELECT')
  AND NOT has_table_privilege('authenticated','public.weather_surge_history','INSERT')
  AND NOT has_function_privilege('authenticated','public._weather_surge_served()','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.tg_weather_surge_history()','EXECUTE'));
END $fn$;

-- A price notice describes the current payable fare, not the reprice audit or its original direction.
DO $fn$
#variable_conflict use_variable
DECLARE id uuid; c record; answer jsonb; at_time timestamptz:=now()-interval '1 minute';
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('weather_surge_enabled','true'); PERFORM rehearsal.config('test_fx','1000');
 DELETE FROM public.platform_config WHERE key IN ('weather_manual_surge_until','test_zone_min');
 DELETE FROM public.weather_forecast_slots; DELETE FROM public.weather_forecast_history;
 FOR c IN SELECT * FROM (VALUES (2000,false),(2000,true),(4000,false),(4000,true),(4396,false)) v(fare,queued) LOOP
  PERFORM rehearsal.config('weather_surge_multiplier','1'); id:=rehearsal.book(4000,1,at_time);
  PERFORM rehearsal.config('weather_surge_multiplier','1.7'); PERFORM public.activate_scheduled_rides();
  PERFORM rehearsal.t('NM1 reprice grants the right before support changes it / '||c.fare||' / '||c.queued,
   (SELECT repriced_fare_cup=6800 AND notice_required AND free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id));
  IF c.queued THEN PERFORM public._notify_scheduled_price_changes(); END IF;
  PERFORM public._apply_ride_service_change(id,'auto_standard',c.fare);
  PERFORM public.notify_scheduled_ride_riders();
  IF c.fare=2000 THEN
   PERFORM rehearsal.t('NM2 both inbox and actual push announce the current lower vehicle price / '||c.queued,
    (SELECT count(*)=1 AND bool_and(title LIKE '%bajó a 2,000 CUP') FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed')
    AND (SELECT count(*)=1 AND bool_and(title LIKE '%bajó a 2,000 CUP') FROM public.notifications WHERE data->>'ride_id'=id::text AND data->>'event'='scheduled_price_changed')
    AND EXISTS(SELECT 1 FROM public.test_http_calls WHERE body->'data'->>'ride_id'=id::text
       AND body->'data'->>'event'='scheduled_price_changed' AND body->>'title' LIKE '%bajó a 2,000 CUP%'));
  ELSE
   PERFORM rehearsal.t('NM3 no pending notice or push for an equal or subthreshold payable price / '||c.fare||' / '||c.queued,
    (SELECT NOT notice_required FROM public.scheduled_ride_quotes WHERE ride_id=id)
    AND NOT EXISTS(SELECT 1 FROM public.notifications WHERE data->>'ride_id'=id::text AND data->>'event'='scheduled_price_changed')
    AND NOT EXISTS(SELECT 1 FROM public.test_http_calls WHERE body->'data'->>'ride_id'=id::text AND body->'data'->>'event'='scheduled_price_changed')
    AND NOT EXISTS(SELECT 1 FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed' AND settled_at IS NULL));
  END IF;
  PERFORM rehearsal.t('NM4 a drop or suppressed notice keeps the granted cancellation right / '||c.fare||' / '||c.queued,
   (SELECT scheduled_price_rose AND public._scheduled_price_cancel_free(r) FROM public.rides r WHERE r.id=id)
   AND (SELECT free_cancel AND repriced_fare_cup=6800 FROM public.scheduled_ride_quotes WHERE ride_id=id));
  UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 END LOOP;
END $fn$;

DO $fn$
#variable_conflict use_variable
DECLARE id uuid; at_time timestamptz:=now()-interval '1 minute';
BEGIN
 IF to_regprocedure('public._reprice_scheduled_ride(uuid)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('weather_surge_multiplier','1'); PERFORM rehearsal.config('test_fx','900');
 id:=rehearsal.book(4000,1,at_time); PERFORM public.activate_scheduled_rides();
 PERFORM public._apply_ride_service_change(id,'auto_standard',6000);
 PERFORM public.notify_scheduled_ride_riders();
 PERFORM rehearsal.t('NM5 direction follows the live fare without inventing a cancellation right',
  (SELECT title LIKE '%cuesta 6,000 CUP' AND body NOT LIKE '%cancélalo gratis%' FROM public.scheduled_ride_notices WHERE ride_id=id AND kind='price_changed')
  AND (SELECT NOT scheduled_price_rose AND NOT public._scheduled_price_cancel_free(r) FROM public.rides r WHERE r.id=id)
  AND (SELECT repriced_fare_cup=3600 AND NOT free_cancel FROM public.scheduled_ride_quotes WHERE ride_id=id));
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;

 PERFORM rehearsal.config('test_fx','1000');
 id:=rehearsal.book(4000,1,at_time); PERFORM rehearsal.config('weather_surge_multiplier','1.7');
 PERFORM public.activate_scheduled_rides(); PERFORM public._notify_scheduled_price_changes();
 -- Simulate a previously queued notice, whose refresh now fails before its HTTP retry.
 UPDATE public.scheduled_ride_quotes SET notice_sent_at=now()-interval '1 minute' WHERE ride_id=id;
 PERFORM public._apply_ride_service_change(id,'auto_standard',2000);
 PERFORM set_config('rehearsal.inbox_down','1',true);
 BEGIN
  PERFORM public.notify_scheduled_ride_riders();
  PERFORM rehearsal.t('NM6 failed refresh is visible and cannot send the previous price',false);
 EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.t('NM6 failed refresh is visible and cannot send the previous price',
   SQLERRM LIKE 'notify_scheduled_ride_riders:%'
   AND NOT EXISTS(SELECT 1 FROM public.test_http_calls WHERE body->'data'->>'ride_id'=id::text AND body->'data'->>'event'='scheduled_price_changed'),SQLERRM);
 END;
 PERFORM set_config('rehearsal.inbox_down','',true);
 UPDATE public.rides SET status='canceled' WHERE rides.id=id;
 PERFORM rehearsal.config('weather_surge_multiplier','1');
END $fn$;
