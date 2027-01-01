-- TG-33: behavioral checks using the real TG-90 reprice/snapshot/completion paths.
CREATE FUNCTION rehearsal.t(name text,ok boolean,detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
 $$ INSERT INTO rehearsal._t_fail SELECT name,detail WHERE ok IS NOT TRUE $$;
CREATE FUNCTION rehearsal.config(k text,v jsonb) RETURNS void LANGUAGE sql AS
 $$ INSERT INTO public.platform_config(key,value) VALUES(k,v) ON CONFLICT(key) DO UPDATE SET value=excluded.value $$;
CREATE FUNCTION rehearsal.book(pickup geography,fare integer DEFAULT 2000,declared numeric DEFAULT 1) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE id uuid;
BEGIN
 INSERT INTO public.rides(customer_id,service_type,pickup_location,dropoff_location,estimated_distance_m,estimated_duration_s,
  estimated_fare_cup,estimated_fare_trc,surge_multiplier,is_scheduled,scheduled_at,exchange_rate_usd_cup)
 VALUES('a0000000-0000-4000-8000-000000000002','moto_standard',pickup,ST_Project(pickup,3000,0),3200,700,
  fare,fare,declared,true,now()+interval '10 minutes',1000) RETURNING rides.id INTO id;
 RETURN id;
END $$;
-- A page or an app from before 00870 asks for the forecast without a place, and that is Havana's.
DO $before$
DECLARE v_ride_id uuid; mtz geography:='POINT(-81.40 23.07)'; j jsonb; p record;
BEGIN
 IF to_regprocedure('public.get_weather_surge_at(double precision,double precision)') IS NULL THEN RETURN; END IF;
 -- Quoted before the migration: 2,000 and the rain of Havana. It rains in Matanzas at its hour.
 UPDATE public.service_area_weather SET multiplier=1.7 WHERE area='matanzas';
 v_ride_id:=rehearsal.book(mtz,3400,1.7); PERFORM public._reprice_scheduled_ride(v_ride_id);
 UPDATE public.rides SET driver_id='d0000000-0000-4000-8000-000000000001',status='in_progress',pickup_at=now()-interval '10 minutes' WHERE id=v_ride_id;
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
 j:=public.complete_ride_and_pay(v_ride_id,'d0000000-0000-4000-8000-000000000001',3200,600);
 PERFORM set_config('request.jwt.claim.sub','',true);
 PERFORM rehearsal.t('L1 a quote from before the migration is charged the rain once, with its commission',
  (SELECT final_fare_cup=3400 FROM public.rides WHERE id=v_ride_id)
  AND EXISTS(SELECT 1 FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id=e.transaction_id WHERE t.reference_id=v_ride_id AND e.amount=510),
  (SELECT final_fare_cup::text FROM public.rides WHERE id=v_ride_id));
 -- The second application of the migration does not give it another hour: the rows are of the first one.
 PERFORM rehearsal.t('L2 what Havana served is put away once',
  (SELECT count(*)=2 AND bool_and(h.xmin=(SELECT a.xmin FROM public.service_areas a WHERE a.slug='habana'))
   FROM public.weather_area_forecast_history h));
 -- Outside every area there is no surcharge at the hour of the ride, so the rain of the quote comes out.
 FOR p IN SELECT * FROM (VALUES('Santiago','POINT(-75.82 20.02)'::geography),('just outside Matanzas','POINT(-81.40 22.781)'::geography)) v(name,pickup) LOOP
  v_ride_id:=rehearsal.book(p.pickup,3400,1.7); PERFORM public._reprice_scheduled_ride(v_ride_id);
  UPDATE public.rides SET driver_id='d0000000-0000-4000-8000-000000000001',status='in_progress',pickup_at=now()-interval '10 minutes' WHERE id=v_ride_id;
  PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
  j:=public.complete_ride_and_pay(v_ride_id,'d0000000-0000-4000-8000-000000000001',3200,600);
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM rehearsal.t('L6 a quote from before the migration in '||p.name||' ends at its price without rain',
   (SELECT final_fare_cup=2000 FROM public.rides WHERE id=v_ride_id)
   AND EXISTS(SELECT 1 FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id=e.transaction_id WHERE t.reference_id=v_ride_id AND e.amount=300),
   (SELECT final_fare_cup::text FROM public.rides WHERE id=v_ride_id));
 END LOOP;
 -- From the migration on, that reader is closed to clients: they quote without the forecast, never with Havana's.
 PERFORM rehearsal.t('L3 clients read the forecast only with the pickup',
  NOT has_function_privilege('anon','public.get_weather_forecast_surge(timestamptz)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.get_weather_forecast_surge(timestamptz)','EXECUTE')
  AND has_function_privilege('anon','public.get_weather_forecast_surge(timestamptz,double precision,double precision)','EXECUTE')
  AND has_function_privilege('authenticated','public.get_weather_forecast_surge(timestamptz,double precision,double precision)','EXECUTE'));
 v_ride_id:=rehearsal.book(mtz,2000,1); PERFORM public._reprice_scheduled_ride(v_ride_id);
 PERFORM rehearsal.t('L4 and that quote is charged the rain once',(SELECT estimated_fare_cup=3400 FROM public.rides WHERE id=v_ride_id),
  (SELECT estimated_fare_cup::text FROM public.rides WHERE id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 UPDATE public.weather_area_forecast_history SET served_until=now()-interval '60 minutes 1 second' WHERE true;
 FOR p IN SELECT * FROM (VALUES('Matanzas',mtz),('Santiago','POINT(-75.82 20.02)'::geography)) v(name,pickup) LOOP
  v_ride_id:=rehearsal.book(p.pickup,3400,1.7);
  PERFORM rehearsal.t('L5 an hour later what Havana served says nothing of '||p.name,
   (SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
  UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 END LOOP;
 -- An app from before 00867 quotes with the weather of that moment, and that is Havana's in the whole country.
 UPDATE public.weather_forecast_slots SET multiplier=1,pop=0; DELETE FROM public.weather_forecast_history;
 PERFORM rehearsal.config('weather_surge_multiplier','1.7');
 FOR p IN SELECT * FROM (VALUES('Matanzas, where it rains',mtz,3400),('Santiago','POINT(-75.82 20.02)'::geography,2000)) v(name,pickup,price) LOOP
  v_ride_id:=rehearsal.book(p.pickup,3400,1.7); PERFORM public._reprice_scheduled_ride(v_ride_id);
  PERFORM rehearsal.t('L7 the rain of the moment in the quote of an installed app, '||p.name,
   (SELECT estimated_fare_cup=p.price FROM public.rides WHERE id=v_ride_id),(SELECT estimated_fare_cup::text FROM public.rides WHERE id=v_ride_id));
  UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 END LOOP;
 PERFORM rehearsal.config('weather_surge_multiplier','1'); DELETE FROM public.weather_surge_history;
 UPDATE public.service_area_weather SET multiplier=1 WHERE area='matanzas';
 DELETE FROM public.weather_forecast_slots; DELETE FROM public.weather_forecast_history; DELETE FROM public.weather_area_forecast_history;
END $before$;

DO $tests$
DECLARE p record; n integer; expected integer; v_ride_id uuid; j jsonb; h jsonb; m jsonb; slot timestamptz;
 edge geography; other_id uuid; failed boolean; fn record;
BEGIN
 IF to_regprocedure('public.get_weather_surge_at(double precision,double precision)') IS NULL THEN
  PERFORM rehearsal.t('A0 migration is present',false); RETURN;
 END IF;
 FOR p IN SELECT * FROM (VALUES(23.05,-81.58),(23.04,-81.20),(23.15,-81.25)) v(lat,lng) LOOP
  PERFORM rehearsal.t('A1 Matanzas covers '||p.lat||','||p.lng,public._service_area_at(p.lat,p.lng)='matanzas');
 END LOOP;
 PERFORM rehearsal.t('A2 Havana center',public._service_area_at(23.10,-82.38)='habana');
 PERFORM rehearsal.t('A3 outside all areas',public._service_area_at(20.02,-75.82) IS NULL AND public.get_weather_surge_at(20.02,-75.82)=1);
 PERFORM rehearsal.t('A4 invalid/missing points are flat',public.get_weather_surge_at(NULL,NULL)=1 AND public.get_weather_surge_at(91,181)=1);
 PERFORM rehearsal.t('A5 exact boundary cache regression points',public._service_area_at(22.784,-81.40)='matanzas' AND public._service_area_at(22.781,-81.40) IS NULL);
 -- Overlap selects the nearest center, and inactive areas cannot win.
 INSERT INTO public.service_areas VALUES('overlap','Overlap','POINT(-81.4 23.07)',1000,true,2,'[]');
 PERFORM rehearsal.t('A6 deterministic overlap',public._service_area_at(23.07,-81.40)='matanzas');
 UPDATE public.service_areas SET center='POINT(-81.401 23.071)' WHERE slug='overlap';
 PERFORM rehearsal.t('A7 nearest center wins',public._service_area_at(23.071,-81.401)='overlap');
 UPDATE public.service_areas SET active=false WHERE slug='overlap';
 PERFORM rehearsal.t('A8 inactive area ignored',public._service_area_at(23.071,-81.401)='matanzas');
 DELETE FROM public.service_areas WHERE slug='overlap';

 PERFORM rehearsal.config('weather_surge_multiplier','1.7');
 PERFORM rehearsal.t('W1 Havana rain does not reach Matanzas',public.get_weather_surge_at(23.10,-82.38)=1.7 AND public.get_weather_surge_at(23.07,-81.40)=1);
 PERFORM rehearsal.config('weather_surge_multiplier','1');
 UPDATE public.service_area_weather SET multiplier=2 WHERE area='matanzas';
 PERFORM rehearsal.t('W2 Matanzas rain does not reach Havana',public.get_weather_surge_at(23.10,-82.38)=1 AND public.get_weather_surge_at(23.07,-81.40)=2 AND public.get_weather_surge()=1);
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000009',true);
 j:=public.set_manual_rain_surge(2,'matanzas');
 UPDATE public.service_area_weather SET multiplier=1 WHERE area='matanzas';
 PERFORM rehearsal.t('W3 manual rain stays in Matanzas',public.get_weather_surge_at(23.07,-81.40)=1.7 AND public.get_weather_surge()=1);
 PERFORM rehearsal.t('W4 manual action is audited',EXISTS(SELECT 1 FROM public.admin_actions WHERE action='set_manual_rain_surge' AND target_id='matanzas'));
 PERFORM rehearsal.config('weather_manual_surge_multiplier','9');
 PERFORM rehearsal.t('W5 manual cap is three',public.get_weather_surge_at(23.07,-81.40)=3);
 PERFORM rehearsal.config('weather_surge_enabled','false');
 PERFORM rehearsal.t('W6 switch overrides manual and automatic',public.get_weather_surge_at(23.07,-81.40)=1 AND public.get_weather_surge()=1);
 PERFORM rehearsal.config('weather_surge_enabled','true'); PERFORM rehearsal.config('weather_manual_surge_multiplier','1.7');
 UPDATE public.service_area_weather SET manual_until=now()-interval '1 second' WHERE area='matanzas';
 PERFORM rehearsal.t('W7 expired manual rain is off',public.get_weather_surge_at(23.07,-81.40)=1);
 j:=public.set_manual_rain_surge(2);
 PERFORM rehearsal.t('W8 installed manual button still means Havana',public.get_weather_surge()=1.7 AND public.get_weather_surge_at(23.07,-81.40)=1);
 j:=public.set_manual_rain_surge(0);
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
 failed:=false;
 BEGIN PERFORM public.set_manual_rain_surge(2,'matanzas'); EXCEPTION WHEN insufficient_privilege THEN failed:=true; END;
 PERFORM rehearsal.t('W9 rider cannot declare rain',failed);

 slot:=date_bin(interval '3 hours',now()+interval '10 minutes','2000-01-01'::timestamptz);
 -- The published writer still inserts/upserts its old shape, even after 00870.
 INSERT INTO public.weather_forecast_slots VALUES(slot,1.7,0.8,'rain','centro','[]',now()) ON CONFLICT(slot_start) DO UPDATE SET multiplier=excluded.multiplier;
 INSERT INTO public.weather_area_forecast_slots VALUES('matanzas',slot,1,0.8,'clear','cardenas','[]',now());
 PERFORM rehearsal.t('F1 Havana forecast remains compatible',public.get_weather_forecast_surge(now()+interval '10 minutes')=public.get_weather_forecast_surge(now()+interval '10 minutes',23.10,-82.38));
 PERFORM rehearsal.t('F2 Havana forecast rain stays in Havana',(public.get_weather_forecast_surge(now()+interval '10 minutes',23.07,-81.40)->>'multiplier')::numeric=1);
 UPDATE public.weather_forecast_slots SET multiplier=1 WHERE slot_start=slot;
 UPDATE public.weather_area_forecast_slots SET multiplier=2 WHERE area='matanzas';
 PERFORM rehearsal.t('F3 Matanzas forecast rain stays in Matanzas',(public.get_weather_forecast_surge(now()+interval '10 minutes',23.07,-81.40)->>'multiplier')::numeric=2 AND (public.get_weather_forecast_surge(now()+interval '10 minutes')->>'multiplier')::numeric=1);
 PERFORM rehearsal.t('F4 outside forecast is flat',(public.get_weather_forecast_surge(now()+interval '10 minutes',20.02,-75.82)->>'multiplier')::numeric=1);
 UPDATE public.weather_area_forecast_slots SET pop=0.49 WHERE area='matanzas';
 PERFORM rehearsal.t('F5 possible rain is advisory only',(public.get_weather_forecast_surge(now()+interval '10 minutes',23.07,-81.40)->>'multiplier')::numeric=1);
 UPDATE public.weather_area_forecast_slots SET pop=0.5,fetched_at=now()-interval '13 hours' WHERE area='matanzas';
 PERFORM rehearsal.t('F6 stale forecast is flat',public.get_weather_forecast_surge(now()+interval '10 minutes',23.07,-81.40)->>'source'='stale');
 UPDATE public.weather_area_forecast_slots SET multiplier=1,pop=0.8,fetched_at=now() WHERE area='matanzas';

 -- Real issuer -> real SQL fare: only the pickup differs.
 UPDATE public.service_area_weather SET multiplier=1.7 WHERE area='matanzas';
 h:=public.issue_business_quote('a0000000-0000-4000-8000-000000000002',gen_random_uuid(),'moto_standard',23.10,-82.38,23.11,-82.38,3200,700,'osrm');
 m:=public.issue_business_quote('a0000000-0000-4000-8000-000000000002',gen_random_uuid(),'moto_standard',23.07,-81.40,23.08,-81.40,3200,700,'osrm');
 PERFORM rehearsal.t('B1 business quote receives the pickup',(h->>'surge_multiplier')::numeric=1 AND (m->>'surge_multiplier')::numeric=1.7 AND (m->>'fare_cup')::int=round((h->>'fare_cup')::numeric*1.7));
 PERFORM rehearsal.t('B2 old internal signature removed',to_regprocedure('public._business_quote_fare(text,integer,integer,timestamptz)') IS NULL);

 -- A Matanzas scheduled ride books a clear forecast, reprices to its rain, then pays its snapshot.
 v_ride_id:=rehearsal.book('POINT(-81.40 23.07)');
 PERFORM rehearsal.t('S1 scheduled quote uses Matanzas forecast',(SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 PERFORM public._reprice_scheduled_ride(v_ride_id);
 PERFORM rehearsal.t('S2 scheduled repricing uses Matanzas current rain',(SELECT estimated_fare_cup=3400 AND surge_multiplier=1.7 FROM public.rides WHERE rides.id=v_ride_id));
 PERFORM public._reprice_scheduled_ride(v_ride_id);
 PERFORM rehearsal.t('S3 repricing remains once only',(SELECT estimated_fare_cup=3400 FROM public.rides WHERE rides.id=v_ride_id));
 UPDATE public.rides SET driver_id='d0000000-0000-4000-8000-000000000001',status='in_progress',pickup_at=now()-interval '10 minutes' WHERE rides.id=v_ride_id;
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
 j:=public.complete_ride_and_pay(v_ride_id,'d0000000-0000-4000-8000-000000000001',3200,600);
 PERFORM rehearsal.t('S4 charged price equals the Matanzas quote',(SELECT final_fare_cup=3400 FROM public.rides WHERE rides.id=v_ride_id),j::text);

 -- Driver bands: a rider cannot see the underlying exact count.
 UPDATE public.driver_profiles SET is_online=false WHERE true;
 INSERT INTO public.users(id) SELECT ('b0000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid FROM generate_series(1,29) g(i);
 INSERT INTO public.driver_profiles(id,user_id,current_location,is_online,last_heartbeat_at)
 SELECT ('c0000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,('b0000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'POINT(-81.40 23.07)',false,now() FROM generate_series(1,29) g(i);
 PERFORM set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
 FOREACH n IN ARRAY ARRAY[4,5,9,10,25] LOOP
  UPDATE public.driver_profiles SET is_online=id IN(SELECT id FROM public.driver_profiles WHERE id::text LIKE 'c0000000-%' ORDER BY id LIMIT n) WHERE id::text LIKE 'c0000000-%';
  expected:=CASE WHEN n<5 THEN NULL WHEN n<10 THEN 5 WHEN n<25 THEN 10 ELSE 25 END;
  PERFORM rehearsal.t('D1 band with '||n||' drivers',public.get_area_driver_band(23.07,-81.40) IS NOT DISTINCT FROM expected);
 END LOOP;
 PERFORM rehearsal.t('D2 no band outside',public.get_area_driver_band(20.02,-75.82) IS NULL);
 UPDATE public.driver_profiles SET is_online=false WHERE true;
 UPDATE public.driver_profiles SET is_online=true WHERE id IN(SELECT id FROM public.driver_profiles WHERE id::text LIKE 'c0000000-%' ORDER BY id LIMIT 5);
 UPDATE public.users SET is_test=true WHERE id='b0000000-0000-4000-8000-000000000005';
 PERFORM rehearsal.t('D3 test driver hidden from real rider',public.get_area_driver_band(23.07,-81.40) IS NULL);
 UPDATE public.users SET is_test=true WHERE id='a0000000-0000-4000-8000-000000000002';
 PERFORM rehearsal.t('D4 test rider counts test driver',public.get_area_driver_band(23.07,-81.40)=5);
 UPDATE public.users SET is_test=false WHERE is_test;
 -- One driver exactly at five minutes counts; one a second older does not.
 UPDATE public.driver_profiles SET last_heartbeat_at=now()-interval '5 minutes' WHERE id='c0000000-0000-4000-8000-000000000005';
 PERFORM rehearsal.t('D5 heartbeat boundary inclusive',public.get_area_driver_band(23.07,-81.40)=5);
 UPDATE public.driver_profiles SET last_heartbeat_at=now()-interval '5 minutes 1 second' WHERE id='c0000000-0000-4000-8000-000000000005';
 PERFORM rehearsal.t('D6 old heartbeat excluded',public.get_area_driver_band(23.07,-81.40) IS NULL);
 UPDATE public.driver_profiles SET last_heartbeat_at=now(),status='pending' WHERE id='c0000000-0000-4000-8000-000000000005';
 PERFORM rehearsal.t('D7 unapproved excluded',public.get_area_driver_band(23.07,-81.40) IS NULL);
 -- A point a millimetre inside the geodesic border counts; one a metre outside does not.
 SELECT ST_Project(center,radius_m-0.001,0) INTO edge FROM public.service_areas WHERE slug='matanzas';
 UPDATE public.driver_profiles SET status='approved',current_location=edge WHERE id='c0000000-0000-4000-8000-000000000005';
 PERFORM rehearsal.t('D8 edge driver included',public.get_area_driver_band(23.07,-81.40)=5);
 UPDATE public.driver_profiles SET current_location=ST_Project(edge,1.001,0) WHERE id='c0000000-0000-4000-8000-000000000005';
 PERFORM rehearsal.t('D9 outside edge excluded',public.get_area_driver_band(23.07,-81.40) IS NULL);
 UPDATE public.driver_profiles SET current_location='POINT(-82.38 23.10)' WHERE id='c0000000-0000-4000-8000-000000000005';
 PERFORM rehearsal.t('D10 Havana driver excluded from Matanzas',public.get_area_driver_band(23.07,-81.40) IS NULL);
 PERFORM rehearsal.config('area_driver_bands','[5,8,20]');
 UPDATE public.driver_profiles SET is_online=true,current_location='POINT(-81.40 23.07)' WHERE id::text LIKE 'c0000000-%';
 PERFORM rehearsal.t('D11 bands come from config',public.get_area_driver_band(23.07,-81.40)=20);
 PERFORM rehearsal.config('area_driver_bands','[1,"bad",null,5]');
 PERFORM rehearsal.t('D12 invalid low thresholds cannot expose small counts',public.get_area_driver_band(23.07,-81.40)=5);

 FOR fn IN SELECT * FROM tg33_fixture.unchanged LOOP
  PERFORM rehearsal.t('U1 unchanged '||fn.fn,(SELECT md5(prosrc)=fn.hash FROM pg_proc WHERE oid=fn.fn::regprocedure));
 END LOOP;
 PERFORM rehearsal.t('U2 no CRLF in new bodies',NOT EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('_service_area_at','get_weather_surge_at','get_area_driver_band','tg_weather_area_forecast_history','_weather_forecast_served_at') AND position(chr(13) IN prosrc)>0));
END $tests$;

-- TG-90's rule, per area: a forecast that changes between the quote and the booking never
-- charges the rain twice, and only what the pickup's own area served counts.
DO $history$
DECLARE slot timestamptz; mtz geography:='POINT(-81.40 23.07)'; hav geography:='POINT(-82.38 23.10)'; v_ride_id uuid; prune text;
BEGIN
 IF to_regprocedure('public.get_weather_surge_at(double precision,double precision)') IS NULL THEN RETURN; END IF;
 PERFORM rehearsal.config('weather_surge_enabled','true'); PERFORM rehearsal.config('weather_surge_multiplier','1');
 DELETE FROM public.weather_surge_history;  -- only the forecast is under test: L7 covers the rain of the moment
 UPDATE public.service_area_weather SET multiplier=1,manual_until=NULL WHERE area='matanzas';
 DELETE FROM public.weather_forecast_slots WHERE true; DELETE FROM public.weather_forecast_history WHERE true;
 DELETE FROM public.weather_area_forecast_slots WHERE true;
 IF to_regclass('public.weather_area_forecast_history') IS NOT NULL THEN DELETE FROM public.weather_area_forecast_history WHERE true; END IF;
 slot:=date_bin(interval '3 hours',now()+interval '10 minutes','2000-01-01'::timestamptz);
 INSERT INTO public.weather_forecast_slots VALUES(slot,1,0,'clear','centro','[]',now());
 INSERT INTO public.weather_area_forecast_slots VALUES('matanzas',slot,1.7,0.5,'rain','cardenas','[]',now());
 -- The writer's own upsert, after the rider read 1.7.
 INSERT INTO public.weather_area_forecast_slots VALUES('matanzas',slot,1,0,'clear','cardenas','[]',now())
  ON CONFLICT(area,slot_start) DO UPDATE SET multiplier=excluded.multiplier,pop=excluded.pop,condition=excluded.condition,fetched_at=excluded.fetched_at;
 UPDATE public.service_area_weather SET multiplier=1.7 WHERE area='matanzas';
 v_ride_id:=rehearsal.book(mtz,3400,1.7);
 PERFORM rehearsal.t('H1 a Matanzas quote keeps the rain it was served',
  (SELECT server_forecast_surge=1.7 AND forecast_slot=slot FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 PERFORM public._reprice_scheduled_ride(v_ride_id);
 PERFORM rehearsal.t('H2 rain in Matanzas is charged once',(SELECT estimated_fare_cup=3400 FROM public.rides WHERE id=v_ride_id),
  (SELECT estimated_fare_cup::text FROM public.rides WHERE id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 -- What Matanzas served says nothing about Havana.
 v_ride_id:=rehearsal.book(hav,3400,1.7);
 PERFORM rehearsal.t('H3 the rain of Matanzas is not a credential in Havana',
  (SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 -- And the other way round, with Havana's own rule still working through the patched trigger.
 UPDATE public.weather_forecast_slots SET multiplier=2,pop=0.8 WHERE slot_start=slot;
 UPDATE public.weather_forecast_slots SET multiplier=1,pop=0 WHERE slot_start=slot;
 v_ride_id:=rehearsal.book(hav,4000,2);
 PERFORM rehearsal.t('H4 Havana keeps its own served rain',
  (SELECT server_forecast_surge=2 AND forecast_slot=slot FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 v_ride_id:=rehearsal.book(mtz,4000,2);
 PERFORM rehearsal.t('H5 the rain of Havana is not a credential in Matanzas',
  (SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 -- A pickup outside every area has neither forecast nor history.
 v_ride_id:=rehearsal.book('POINT(-75.82 20.02)',3400,1.7);
 PERFORM rehearsal.t('H6 outside the areas an invented multiplier stays out',
  (SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 IF to_regclass('public.weather_area_forecast_history') IS NULL THEN
  PERFORM rehearsal.t('H7 served rain is kept per area',false); RETURN;
 END IF;
 PERFORM rehearsal.t('H7 served rain is kept per area',(SELECT count(*)=1 AND min(area)='matanzas' AND min(multiplier)=1.7 FROM public.weather_area_forecast_history));
 -- An hour later it no longer counts, and the job removes it.
 UPDATE public.weather_area_forecast_history SET served_until=now()-interval '60 minutes 1 second' WHERE true;
 v_ride_id:=rehearsal.book(mtz,3400,1.7);
 PERFORM rehearsal.t('H8 rain served more than an hour ago keeps the fallback',
  (SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 SELECT command INTO prune FROM cron.job WHERE jobname='prune-weather-area-forecast-history';
 EXECUTE COALESCE(prune,'SELECT 1');
 PERFORM rehearsal.t('H9 the job prunes the area history',NOT EXISTS(SELECT 1 FROM public.weather_area_forecast_history));
 -- Unlikely rain was never charged; stale rain stopped being served at its deadline.
 UPDATE public.weather_area_forecast_slots SET multiplier=1.7,pop=0.49 WHERE area='matanzas';
 UPDATE public.weather_area_forecast_slots SET multiplier=1.7,pop=0.8,fetched_at=now()-interval '13 hours 1 second' WHERE area='matanzas';
 UPDATE public.weather_area_forecast_slots SET multiplier=1,pop=0,fetched_at=now() WHERE area='matanzas';
 PERFORM rehearsal.t('H10 only rain that was served enters the history',NOT EXISTS(SELECT 1 FROM public.weather_area_forecast_history));
 -- The switch: what was served until now counts; what is written while it is off does not.
 UPDATE public.weather_area_forecast_slots SET multiplier=1.7,pop=0.8 WHERE area='matanzas';
 PERFORM rehearsal.config('weather_surge_enabled','false');
 PERFORM rehearsal.t('H11 turning the surcharge off keeps what was just served',
  (SELECT count(*)=1 AND min(multiplier)=1.7 FROM public.weather_area_forecast_history));
 UPDATE public.weather_area_forecast_slots SET multiplier=2.2 WHERE area='matanzas';
 UPDATE public.weather_area_forecast_slots SET multiplier=1 WHERE area='matanzas';
 PERFORM rehearsal.config('weather_surge_enabled','true');
 PERFORM rehearsal.t('H12 a value written while it was off never counts',NOT EXISTS(SELECT 1 FROM public.weather_area_forecast_history WHERE multiplier=2.2));
 -- A forecast that runs out of its 12 hours alone is put away by nobody, and it was served until then.
 DELETE FROM public.weather_area_forecast_slots WHERE area='matanzas'; DELETE FROM public.weather_area_forecast_history;
 INSERT INTO public.weather_area_forecast_slots(area,slot_start,multiplier,pop,condition,point,codes,fetched_at)
  VALUES('matanzas',slot,1.7,0.8,'rain','centro','[501]',now()-interval '12 hours 1 minute');
 v_ride_id:=rehearsal.book(mtz,3400,1.7);
 PERFORM rehearsal.t('H14 a Matanzas forecast that ran out a minute ago still counts',
  (SELECT server_forecast_surge=1.7 AND forecast_slot=slot FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 v_ride_id:=rehearsal.book(hav,3400,1.7);
 PERFORM rehearsal.t('H15 and not in Havana',
  (SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 DELETE FROM public.weather_area_forecast_slots WHERE area='matanzas'; DELETE FROM public.weather_area_forecast_history;
 INSERT INTO public.weather_area_forecast_slots(area,slot_start,multiplier,pop,condition,point,codes,fetched_at)
  VALUES('matanzas',slot,1.7,0.8,'rain','centro','[501]',now()-interval '13 hours 1 second');
 v_ride_id:=rehearsal.book(mtz,3400,1.7);
 PERFORM rehearsal.t('H16 one that ran out more than an hour ago does not',
  (SELECT server_forecast_surge=1 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 -- Havana's own, through the patched trigger.
 DELETE FROM public.weather_forecast_slots WHERE slot_start=slot; DELETE FROM public.weather_forecast_history;
 INSERT INTO public.weather_forecast_slots VALUES(slot,1.7,0.8,'rain','centro','[501]',now()-interval '12 hours 1 minute');
 v_ride_id:=rehearsal.book(hav,3400,1.7);
 PERFORM rehearsal.t('H17 a Havana forecast that ran out a minute ago still counts',
  (SELECT server_forecast_surge=1.7 FROM public.scheduled_ride_quotes WHERE ride_id=v_ride_id));
 UPDATE public.rides SET status='canceled' WHERE id=v_ride_id;
 PERFORM rehearsal.t('H13 clients cannot read, forge or run it',
  NOT has_table_privilege('anon','public.weather_area_forecast_history','SELECT')
  AND NOT has_table_privilege('authenticated','public.weather_area_forecast_history','INSERT')
  AND has_table_privilege('service_role','public.weather_area_forecast_history','INSERT')
  AND NOT has_function_privilege('authenticated','public._weather_forecast_served_at(double precision,double precision)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.tg_weather_area_forecast_history()','EXECUTE'));
END $history$;

SET ROLE authenticated;
DO $access$
DECLARE t text; ok boolean;
BEGIN
 IF to_regclass('public.service_areas') IS NULL THEN RETURN; END IF;
 FOREACH t IN ARRAY ARRAY['service_areas','service_area_weather','weather_area_forecast_slots','weather_area_forecast_history'] LOOP
  IF to_regclass('public.'||t) IS NULL THEN PERFORM rehearsal.t('P1 '||t||' exists',false); CONTINUE; END IF;
  ok:=false;
  BEGIN EXECUTE 'SELECT count(*) FROM public.'||quote_ident(t); EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
  PERFORM rehearsal.t('P1 client cannot read '||t,ok);
 END LOOP;
 ok:=false;
 BEGIN UPDATE public.service_areas SET radius_m=1 WHERE slug='matanzas'; EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
 PERFORM rehearsal.t('P2 client cannot change zones',ok);
 PERFORM rehearsal.t('P3 exact driver rows hidden',(SELECT count(*)=0 FROM public.driver_profiles));
 ok:=false;
 BEGIN PERFORM public.get_area_weather_status(); EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
 PERFORM rehearsal.t('P4 panel weather requires staff',ok);
END $access$;
RESET ROLE;