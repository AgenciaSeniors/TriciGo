-- Behavioral assertions. These call the actual guarded RPCs; no source-text assertions.
SET ROLE postgres;
CREATE TABLE rehearsal._t_result(name text,ok boolean,detail text);
CREATE OR REPLACE FUNCTION rehearsal.check(p_name text,p_ok boolean,p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$
 INSERT INTO rehearsal._t_result VALUES(p_name,p_ok IS TRUE,p_detail);
 INSERT INTO rehearsal._t_fail SELECT p_name,p_detail WHERE p_ok IS NOT TRUE;
$$;
SELECT rehearsal.check('S00 private exclusions exist',to_regclass('public.ride_driver_exclusions') IS NOT NULL);
SELECT rehearsal.check('S00 versioned overload exists',to_regprocedure('public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)') IS NOT NULL);

-- One isolated passenger and four drivers per ride, so strikes and busy checks cannot leak.
CREATE FUNCTION rehearsal.seed(p_status public.ride_status DEFAULT 'accepted') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r uuid := gen_random_uuid(); p uuid := gen_random_uuid(); u uuid; d uuid; i int;
BEGIN
 PERFORM set_config('request.jwt.claim.sub','',true);
 INSERT INTO users(id,phone,sms_notifications_enabled) VALUES(p,'+5350000000',true); INSERT INTO customer_profiles(user_id) VALUES(p);
 INSERT INTO rides(id,customer_id,status,pickup_location,dropoff_location,accepted_at,driver_arrived_at,
   driver_gps_status,gps_override_requested_at,gps_override_confirmed_at,gps_check_distance_m,
   proximity_pickup_notified_at,driver_custom_rate_cup,finish_requested_at)
 VALUES(r,p,'searching',ST_SetSRID(ST_MakePoint(-82.36,23.13),4326)::geography,
   ST_SetSRID(ST_MakePoint(-82.38,23.14),4326)::geography,now()-interval '180 seconds',
   now()-interval '300 seconds','unavailable',now(),now(),100,now(),123,now());
 FOR i IN 1..4 LOOP
  u:=gen_random_uuid();d:=gen_random_uuid();
  INSERT INTO users(id,role,full_name) VALUES(u,'driver','Synthetic driver');
  INSERT INTO driver_profiles(id,user_id,is_online,current_location,last_heartbeat_at)
   VALUES(d,u,false,ST_SetSRID(ST_MakePoint(-82.36,23.13),4326)::geography,now());
  INSERT INTO vehicles(driver_id,type) VALUES(d,'moto');
  INSERT INTO ride_offers(ride_id,driver_profile_id,status,expires_at) VALUES(r,d,
   CASE i WHEN 1 THEN 'accepted' WHEN 2 THEN 'superseded' WHEN 3 THEN 'expired' ELSE 'rejected' END,now()-interval '5 minutes');
  IF i=1 THEN UPDATE rides SET driver_id=d,status=p_status WHERE id=r; END IF;
 END LOOP;
 UPDATE rides SET finish_requested_at=now(),finish_confirmed_at=now(),finish_rejected_at=now(),wait_time_minutes=5,wait_time_charge_cup=100 WHERE id=r;
 INSERT INTO ride_pricing_snapshots VALUES(r,'estimate','{"subtotal":1500,"total":1500,"distance_m":4200,"duration_s":900}');
 -- Discard setup notifications; each case measures only the operation that follows.
 DELETE FROM rehearsal.push WHERE body->'data'->>'ride_id'=r::text OR body->>'ride_id'=r::text;
 RETURN r;
END $$;
CREATE FUNCTION rehearsal.cancel_driver(r uuid,reason text,wrapped boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid; v jsonb;
BEGIN
 SELECT dp.user_id INTO u FROM rides JOIN driver_profiles dp ON dp.id=rides.driver_id WHERE rides.id=r;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 SET LOCAL ROLE authenticated;
 IF wrapped THEN v:=public.driver_cancel_ride(r,reason,CASE WHEN reason='other' THEN 'Synthetic note' END);
 ELSE v:=public.cancel_ride(r,reason); END IF;
 RESET ROLE; PERFORM set_config('request.jwt.claim.sub','',true); RETURN v;
END $$;

-- Execute a statement with the actual API role; errors are data for negative assertions.
CREATE FUNCTION rehearsal.as_user(p_uid uuid,p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb; state text; detail text;
BEGIN
 PERFORM set_config('request.jwt.claim.sub',coalesce(p_uid::text,''),true);
 IF p_uid IS NULL THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
 EXECUTE p_sql INTO v;
 RESET ROLE; PERFORM set_config('request.jwt.claim.sub','',true); RETURN v;
EXCEPTION WHEN OTHERS THEN
 GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,detail=PG_EXCEPTION_DETAIL;
 RESET ROLE; PERFORM set_config('request.jwt.claim.sub','',true);
 RETURN jsonb_build_object('sqlstate',state,'detail',detail);
END $$;

DO $cases$
DECLARE r uuid; d uuid; p uuid; v jsonb; before_price jsonb; after_price jsonb; s public.ride_status; wrapped boolean; reason text; notice timestamptz;
BEGIN
 FOREACH s IN ARRAY ARRAY['accepted','driver_en_route','arrived_at_pickup']::public.ride_status[] LOOP
  FOREACH wrapped IN ARRAY ARRAY[false,true] LOOP
   r:=rehearsal.seed(s);SELECT driver_id,customer_id INTO d,p FROM rides WHERE id=r;
   SELECT to_jsonb(x)-ARRAY['status','driver_id','accepted_at','driver_arrived_at','pickup_at','wait_time_minutes','wait_time_charge_cup','updated_at','searching_seen_at','last_dispatched_at','dispatch_round','driver_redispatch_at','vehicle_id','driver_gps_status','driver_gps_unavailable_at','gps_override_requested_at','gps_override_confirmed_at','gps_check_distance_m','driver_custom_rate_cup','proximity_pickup_notified_at','finish_requested_at','finish_confirmed_at','finish_rejected_at','canceled_at','canceled_by','cancellation_reason','cancellation_reason_code'] INTO before_price FROM rides x WHERE id=r;
   v:=rehearsal.cancel_driver(r,'too_far',wrapped);
   PERFORM rehearsal.check('S01 result '||s||' wrapper='||wrapped,v->>'redispatched'='true' AND v->>'status'='searching',v::text);
   PERFORM rehearsal.check('S01 state and cleanup '||s||' wrapper='||wrapped,EXISTS(SELECT 1 FROM rides WHERE id=r AND status='searching' AND driver_id IS NULL AND accepted_at IS NULL AND driver_arrived_at IS NULL AND pickup_at IS NULL AND wait_time_minutes=0 AND wait_time_charge_cup=0 AND vehicle_id IS NULL AND driver_gps_status='healthy' AND gps_override_requested_at IS NULL AND gps_override_confirmed_at IS NULL AND gps_check_distance_m IS NULL AND driver_custom_rate_cup IS NULL AND proximity_pickup_notified_at IS NULL AND finish_requested_at IS NULL AND finish_confirmed_at IS NULL AND finish_rejected_at IS NULL AND canceled_at IS NULL AND canceled_by IS NULL AND cancellation_reason IS NULL AND cancellation_reason_code IS NULL));
   SELECT to_jsonb(x)-ARRAY['status','driver_id','accepted_at','driver_arrived_at','pickup_at','wait_time_minutes','wait_time_charge_cup','updated_at','searching_seen_at','last_dispatched_at','dispatch_round','driver_redispatch_at','vehicle_id','driver_gps_status','driver_gps_unavailable_at','gps_override_requested_at','gps_override_confirmed_at','gps_check_distance_m','driver_custom_rate_cup','proximity_pickup_notified_at','finish_requested_at','finish_confirmed_at','finish_rejected_at','canceled_at','canceled_by','cancellation_reason','cancellation_reason_code'] INTO after_price FROM rides x WHERE id=r;
   PERFORM rehearsal.check('S01 unrelated fields and snapshot unchanged',before_price=after_price AND (SELECT snapshot FROM ride_pricing_snapshots WHERE ride_id=r)='{"subtotal":1500,"total":1500,"distance_m":4200,"duration_s":900}'::jsonb);
   PERFORM rehearsal.check('S01 one TG65 passenger push',(SELECT count(*) FROM rehearsal.push WHERE body->'data'->>'ride_id'=r::text AND body->'data'->>'reason'='driver_canceled_redispatch' AND body->>'body'='Tu conductor canceló. Buscamos otro.')=1);
   PERFORM rehearsal.check('S01 no terminal notification',NOT EXISTS(SELECT 1 FROM rehearsal.push WHERE (body->'data'->>'ride_id'=r::text OR body->>'ride_id'=r::text) AND (body->>'title'='Viaje cancelado' OR body->>'event_type' LIKE 'canceled%')));
   PERFORM rehearsal.check('S01 original TG64 record',EXISTS(SELECT 1 FROM driver_cancellations WHERE ride_id=r AND driver_profile_id=d AND from_status=s::text AND pause_minutes=15));
   PERFORM rehearsal.check('S01 kept accepted history and rejected offer',EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND driver_profile_id=d AND status='accepted') AND (SELECT count(*) FROM ride_offers WHERE ride_id=r AND status='rejected')=1);
   IF to_regclass('public.ride_driver_exclusions') IS NOT NULL THEN
    PERFORM rehearsal.check('S01 durable exclusion',EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r AND driver_profile_id=d));
    SELECT driver_redispatch_at INTO notice FROM rides WHERE id=r;
    PERFORM rehearsal.check('S01 notice and one push',notice IS NOT NULL AND (SELECT count(*) FROM rehearsal.push WHERE body->'data'->>'ride_id'=r::text AND body->'data'->>'reason'='driver_canceled_redispatch' AND body->>'body'='Tu conductor canceló. Buscamos otro.')=1);
    -- A stale pending offer, even after the global pause is lifted, cannot be accepted.
    UPDATE ride_offers SET status='pending',expires_at=now()+interval '1 minute' WHERE ride_id=r AND driver_profile_id=d;
    PERFORM set_config('request.jwt.claim.sub',(SELECT user_id::text FROM driver_profiles WHERE id=d),true);
    v:=accept_ride_v2(r,d);
    PERFORM rehearsal.check('S07 excluded stale acceptance',v->>'error'='offer_not_found_or_expired',v::text);
    PERFORM set_config('request.jwt.claim.sub',p::text,true);
    v:=cancel_ride(r,'changed_plans',s,d,NULL);
    PERFORM rehearsal.check('S23 stale passenger tuple',v->>'error'='ride_cancel_version_changed',v::text);
    v:=cancel_ride(r,'changed_plans','searching',NULL,notice);
    PERFORM rehearsal.check('S12 fresh search cancellation free',v->>'success'='true' AND v->>'fee_cup'='0' AND v->>'rating_penalized'='false',v::text);
    PERFORM rehearsal.check('S12 no passenger rating event',NOT EXISTS(SELECT 1 FROM cancellation_rating_events WHERE ride_id=r AND user_id=p));
   END IF;
  END LOOP;
 END LOOP;
 -- All terminal codes, including the legacy alias, keep the existing outcome.
 FOREACH s IN ARRAY ARRAY['accepted','driver_en_route','arrived_at_pickup']::public.ride_status[] LOOP
  FOREACH reason IN ARRAY ARRAY['no_show','passenger_gone','passenger_no_show','rider_asked',NULL,'','unknown','legacy human text'] LOOP
   r:=rehearsal.seed(s);v:=rehearsal.cancel_driver(r,reason);
   PERFORM rehearsal.check('S21/S22 terminal '||s||'/'||coalesce(reason,'NULL'),EXISTS(SELECT 1 FROM rides WHERE id=r AND status='canceled') AND coalesce(v->>'redispatched','false')='false',v::text);
   IF to_regclass('public.ride_driver_exclusions') IS NOT NULL THEN
    PERFORM rehearsal.check('S21 no exclusion/notice/push',NOT EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r) AND (SELECT driver_redispatch_at IS NULL FROM rides WHERE id=r) AND NOT EXISTS(SELECT 1 FROM rehearsal.push WHERE body->'data'->>'ride_id'=r::text AND body->'data'->>'reason'='driver_canceled_redispatch'));
   END IF;
  END LOOP;
 END LOOP;
END $cases$;

-- These contract assertions also run with 00726 alone; baseline failure is behavioral,
-- rather than only noticing that a new table or signature is absent.
DO $baseline_contracts$
DECLARE r uuid; p uuid; d uuid; v jsonb; adm uuid; expected_count int; second_driver uuid;
BEGIN
 r:=rehearsal.seed();SELECT customer_id,driver_id INTO p,d FROM rides WHERE id=r;
 v:=rehearsal.as_user(p,format('SELECT public.cancel_ride(%L,''other'',''searching''::public.ride_status,NULL::uuid,NULL::timestamptz)',r));
 PERFORM rehearsal.check('S23 versioned stale confirmation contract',v->>'error'='ride_cancel_version_changed',v::text);
 r:=rehearsal.seed();v:=rehearsal.cancel_driver(r,'too_far');
 SELECT driver_profile_id INTO second_driver FROM ride_offers WHERE ride_id=r AND status='rejected';
 INSERT INTO driver_cancellations(ride_id,driver_profile_id,kind,counted,reason_code)
  VALUES(r,second_driver,'counted',true,'too_far');
 -- A completed/reassigned ride with two recorded cancellations is still one affected ride.
 UPDATE rides SET status='completed',driver_id=second_driver,created_at=now()-interval '100 days' WHERE id=r;
 adm:=gen_random_uuid();INSERT INTO users(id,role) VALUES(adm,'admin');
 PERFORM set_config('request.jwt.claim.sub',adm::text,true);
 SELECT count(DISTINCT dc.ride_id) INTO expected_count FROM driver_cancellations dc
  JOIN rides x ON x.id=dc.ride_id JOIN users cu ON cu.id=x.customer_id
  JOIN driver_profiles dp ON dp.id=dc.driver_profile_id JOIN users du ON du.id=dp.user_id
  WHERE dc.created_at>now()-interval '30 days' AND NOT cu.is_test AND NOT du.is_test;
 v:=admin_driver_cancellation_summary(30);
 PERFORM rehearsal.check('S17 completed/reassigned rides use cancellation events',(v->'rides'->>'canceled_by_driver')::int=expected_count,v::text);
 PERFORM set_config('request.jwt.claim.sub','',true);
END $baseline_contracts$;

-- Scheduled activation and cancellation use the same ten-minute dispatch window.
-- These run on the baseline too, so none retains behavioral failures.
DO $scheduled$
DECLARE r uuid; d uuid; b uuid; v jsonb;
BEGIN
 UPDATE driver_profiles SET is_online=false;
 r:=rehearsal.seed('searching');
 UPDATE rides SET driver_id=NULL,is_scheduled=true,scheduled_at=now()+interval '5 minutes' WHERE id=r;
 SELECT driver_profile_id INTO b FROM ride_offers WHERE ride_id=r AND status='expired';
 UPDATE driver_profiles SET is_online=true WHERE id=b;
 PERFORM activate_scheduled_rides();
 PERFORM rehearsal.check('S11 scheduled activation at five minutes creates offers',
   (SELECT status='searching' AND scheduled_notified AND dispatch_round=1 AND last_dispatched_at IS NOT NULL FROM rides WHERE id=r)
   AND EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND driver_profile_id=b AND status='pending'));

 UPDATE driver_profiles SET is_online=false;
 r:=rehearsal.seed('searching');
 UPDATE rides SET driver_id=NULL,is_scheduled=true,scheduled_at=now()+interval '2 hours' WHERE id=r;
 SELECT driver_profile_id INTO b FROM ride_offers WHERE ride_id=r AND status='expired';
 UPDATE driver_profiles SET is_online=true WHERE id=b;
 v:=dispatch_ride(r);
 PERFORM rehearsal.check('S11 scheduled dispatch at two hours defers',
   v->>'success'='true' AND v->>'deferred'='scheduled' AND (v->>'offers_created')::int=0
   AND (SELECT dispatch_round=0 AND last_dispatched_at IS NULL FROM rides WHERE id=r)
   AND NOT EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND status='pending'),v::text);

 UPDATE driver_profiles SET is_online=false;
 r:=rehearsal.seed();
 UPDATE rides SET is_scheduled=true,scheduled_notified=true,scheduled_at=now()+interval '5 minutes' WHERE id=r;
 SELECT driver_id INTO d FROM rides WHERE id=r;
 SELECT driver_profile_id INTO b FROM ride_offers WHERE ride_id=r AND status='superseded';
 UPDATE driver_profiles SET is_online=true WHERE id IN(d,b);
 v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM rehearsal.check('S11 scheduled cancellation at five minutes redispatches',
   v->>'redispatched'='true'
   AND (SELECT status='searching' AND driver_id IS NULL AND scheduled_notified AND dispatch_round=1 AND last_dispatched_at IS NOT NULL FROM rides WHERE id=r)
   AND EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND driver_profile_id=b AND status='pending')
   AND NOT EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND driver_profile_id=d AND status='pending'),v::text);

 UPDATE driver_profiles SET is_online=false;
 -- Seed an accepted assignment directly: normal acceptance rejects a future scheduled ride.
 r:=rehearsal.seed();
 UPDATE rides SET is_scheduled=true,scheduled_notified=true,scheduled_at=now()+interval '2 hours' WHERE id=r;
 SELECT driver_profile_id INTO b FROM ride_offers WHERE ride_id=r AND status='superseded';
 UPDATE driver_profiles SET is_online=true WHERE id=b;
 v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM activate_scheduled_rides();
 PERFORM rehearsal.check('S11 scheduled cancellation at two hours rearms activation without dispatch',
   v->>'redispatched'='true'
   AND (SELECT status='searching' AND driver_id IS NULL AND scheduled_notified=false AND dispatch_round=0 AND last_dispatched_at IS NULL FROM rides WHERE id=r)
   AND NOT EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND status='pending'),v::text);
 UPDATE rides SET scheduled_at=now()+interval '5 minutes' WHERE id=r;
 PERFORM activate_scheduled_rides();
 PERFORM rehearsal.check('S11 deferred cancellation activates when the window opens',
   (SELECT status='searching' AND scheduled_notified AND dispatch_round=1 AND last_dispatched_at IS NOT NULL FROM rides WHERE id=r)
   AND EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND driver_profile_id=b AND status='pending'));
 UPDATE driver_profiles SET is_online=false;
END $scheduled$;

SELECT to_regclass('public.ride_driver_exclusions') IS NOT NULL AS installed \gset
\if :installed
DO $more$
DECLARE r uuid; d uuid; p uuid; u uuid; v jsonb; n timestamptz;
BEGIN
 -- Due-time gate belongs to dispatch itself, not just the cancellation caller.
 r:=rehearsal.seed();UPDATE rides SET is_scheduled=true,scheduled_at=now()+interval '30 minutes' WHERE id=r;
 v:=rehearsal.cancel_driver(r,'breakdown',true);
 UPDATE driver_profiles SET is_online=true WHERE id IN(SELECT driver_profile_id FROM ride_offers WHERE ride_id=r);
 v:=dispatch_ride(r);
 PERFORM rehearsal.check('S11 no early dispatch',NOT EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND status='pending') AND (SELECT last_dispatched_at IS NULL AND dispatch_round=0 AND scheduled_at=now()+interval '30 minutes' FROM rides WHERE id=r));
 -- The reclaim check must run under its ride lock, regardless of the release cleanup.
 r:=rehearsal.seed();SELECT driver_id INTO d FROM rides WHERE id=r;SELECT user_id INTO u FROM driver_profiles WHERE id=d;
 v:=rehearsal.cancel_driver(r,'too_far');
 INSERT INTO dead_driver_releases(ride_id,driver_profile_id) VALUES(r,d);
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 PERFORM rehearsal.check('S06 reclaim cannot restore canceler',_reclaim_released_ride(d) IS NULL);
 PERFORM set_config('request.jwt.claim.sub','',true);
 -- Transport failure does not roll back the release or mandatory exclusion.
 r:=rehearsal.seed();PERFORM set_config('rehearsal.push_fail','1',true);v:=rehearsal.cancel_driver(r,'too_far');PERFORM set_config('rehearsal.push_fail','',true);
 PERFORM rehearsal.check('S19 failed push leaves release',v->>'redispatched'='true' AND EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r));
 -- NULL expectations compare exactly; heartbeat-only changes do not invalidate a tuple.
 r:=rehearsal.seed();SELECT customer_id,driver_id INTO p,d FROM rides WHERE id=r;
 PERFORM set_config('request.jwt.claim.sub',p::text,true);
 v:=cancel_ride(r,'other',NULL,d,NULL);PERFORM rehearsal.check('S23 invalid status',v->>'error'='invalid_cancel_expectation');
 v:=cancel_ride(r,'other','accepted',NULL,NULL);PERFORM rehearsal.check('S23 null driver is exact',v->>'error'='ride_cancel_version_changed');
 PERFORM set_config('request.jwt.claim.sub','',true);UPDATE rides SET updated_at=now()+interval '1 second' WHERE id=r;
 PERFORM set_config('request.jwt.claim.sub',p::text,true);v:=cancel_ride(r,'other','accepted',d,NULL);PERFORM rehearsal.check('S23 heartbeat does not change tuple',v->>'success'='true');
 PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);v:=cancel_ride(r,'other','accepted',d,NULL);PERFORM rehearsal.check('S25 ownership before state',v='{"error":"unauthorized"}'::jsonb);
 PERFORM set_config('request.jwt.claim.sub','',true);v:=cancel_ride(r,'other','accepted',d,NULL);PERFORM rehearsal.check('S25 no service-role subject',v->>'error'='unauthenticated');
END $more$;
SELECT rehearsal.check('S25 private table RLS',(SELECT relrowsecurity FROM pg_class WHERE oid='ride_driver_exclusions'::regclass));
SELECT rehearsal.check('S25 no client table privilege',NOT has_table_privilege('authenticated','ride_driver_exclusions','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('anon','ride_driver_exclusions','SELECT,INSERT,UPDATE,DELETE'));
SELECT rehearsal.check('S25 exact overload ACL',NOT has_function_privilege('anon','cancel_ride(uuid,text,ride_status,uuid,timestamptz)','EXECUTE') AND has_function_privilege('authenticated','cancel_ride(uuid,text,ride_status,uuid,timestamptz)','EXECUTE') AND (SELECT pronargdefaults=0 AND prosecdef FROM pg_proc WHERE oid='cancel_ride(uuid,text,ride_status,uuid,timestamptz)'::regprocedure));
-- Further functional and compatibility fixtures, isolated by a fresh ride/user per case.
DO $coverage$
DECLARE r uuid; d uuid; b uuid; c uuid; u uuid; p uuid; adm uuid; v jsonb; before_count int; reason text;
 old_def text; fn regprocedure; n int; snapshot jsonb; wrapped boolean;
BEGIN
 FOREACH reason IN ARRAY ARRAY['too_far','accepted_by_mistake','cant_find_rider','breakdown','safety','emergency','changed_plans','driver_delay','wrong_price','other'] LOOP
  FOREACH wrapped IN ARRAY ARRAY[false,true] LOOP
   r:=rehearsal.seed();v:=rehearsal.cancel_driver(r,reason,wrapped);
   IF wrapped AND reason IN ('driver_delay','wrong_price') THEN
    -- 00726 deliberately accepts fewer codes through the driver wrapper than the legacy RPC.
    PERFORM rehearsal.check('S22 wrapper rejects legacy code '||reason,
     v->>'error'='invalid_reason' AND (SELECT status='accepted' FROM rides WHERE id=r)
     AND NOT EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r)
     AND NOT EXISTS(SELECT 1 FROM driver_cancellations WHERE ride_id=r)
     AND NOT EXISTS(SELECT 1 FROM cancellation_rating_events WHERE ride_id=r)
     AND NOT EXISTS(SELECT 1 FROM rehearsal.push WHERE body->'data'->>'ride_id'=r::text),v::text);
   ELSE
    PERFORM rehearsal.check('S22 eligible reason '||reason||' wrapper='||wrapped,v->>'redispatched'='true',v::text);
   END IF;
  END LOOP;
 END LOOP;
 FOREACH reason IN ARRAY ARRAY['no_show','passenger_gone','passenger_no_show','rider_asked'] LOOP
  r:=rehearsal.seed('arrived_at_pickup');v:=rehearsal.cancel_driver(r,reason,true);
  IF reason IN ('passenger_gone','passenger_no_show') THEN
   PERFORM rehearsal.check('S21 wrapper rejects legacy alias '||reason,
    v->>'error'='invalid_reason' AND (SELECT status='arrived_at_pickup' FROM rides WHERE id=r)
    AND NOT EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r)
    AND NOT EXISTS(SELECT 1 FROM driver_cancellations WHERE ride_id=r)
    AND NOT EXISTS(SELECT 1 FROM cancellation_rating_events WHERE ride_id=r)
    AND NOT EXISTS(SELECT 1 FROM rehearsal.push WHERE body->'data'->>'ride_id'=r::text),v::text);
  ELSE
   PERFORM rehearsal.check('S21 wrapper terminal '||reason,v->>'success'='true' AND NOT EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r),v::text);
  END IF;
 END LOOP;
 -- All rating and pause decisions still come from the original row and TG-64 helpers.
 FOR n IN 1..3 LOOP
  r:=rehearsal.seed();SELECT driver_id INTO d FROM rides WHERE id=r;
  FOR before_count IN 1..n-1 LOOP
   INSERT INTO driver_cancellations(ride_id,driver_profile_id,kind,counted) VALUES(rehearsal.seed(),d,'counted',true);
  END LOOP;
  v:=rehearsal.cancel_driver(r,'too_far');
  PERFORM rehearsal.check('S08 strike '||n,(v->'driver_cancellation'->>'pause_minutes')::int=CASE n WHEN 1 THEN 15 WHEN 2 THEN 60 ELSE 1440 END AND (v->'driver_cancellation'->>'needs_review')::boolean=(n=3),v::text);
 END LOOP;
 r:=rehearsal.seed();UPDATE rides SET accepted_at=now()-interval '60 seconds' WHERE id=r;
 v:=rehearsal.cancel_driver(r,'too_far');PERFORM rehearsal.check('S09 grace',v->'driver_cancellation'->>'kind'='grace');
 FOR n IN 299..300 LOOP
  r:=rehearsal.seed('arrived_at_pickup');UPDATE rides SET accepted_at=now()-interval '600 seconds',driver_arrived_at=now()-make_interval(secs=>n) WHERE id=r;
  v:=rehearsal.cancel_driver(r,'no_show');
  PERFORM rehearsal.check('S09 no show boundary '||n,v->'driver_cancellation'->>'kind'=CASE n WHEN 299 THEN 'counted' ELSE 'no_show_verified' END AND (SELECT status='canceled' FROM rides WHERE id=r),v::text);
 END LOOP;
 -- Assessment and record failures remain nonblocking, but never skip the durable exclusion.
 FOREACH reason IN ARRAY ARRAY['_driver_cancellation_assess','_driver_cancellation_record'] LOOP
  fn:=to_regprocedure('public.'||reason||CASE WHEN reason='_driver_cancellation_assess' THEN '(public.rides,text)' ELSE '(public.rides,text,jsonb)' END);
  SELECT pg_get_functiondef(fn) INTO old_def;
  EXECUTE replace(old_def,(SELECT prosrc FROM pg_proc WHERE oid=fn),E'\nBEGIN RAISE EXCEPTION ''synthetic TG64 failure''; END;\n');
  r:=rehearsal.seed();v:=rehearsal.cancel_driver(r,'too_far');
  PERFORM rehearsal.check('S10 failure '||reason,v->>'redispatched'='true' AND EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r),v::text);
  EXECUTE old_def;
 END LOOP;
 r:=rehearsal.seed();SELECT dp.user_id INTO u FROM rides x JOIN driver_profiles dp ON dp.id=x.driver_id WHERE x.id=r;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 v:=driver_cancel_ride(r,'too_far',NULL,'grace',0);
 PERFORM rehearsal.check('S10 changed verdict has zero effects',v->>'error'='verdict_changed' AND NOT EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r) AND NOT EXISTS(SELECT 1 FROM driver_cancellations WHERE ride_id=r));
 PERFORM set_config('request.jwt.claim.sub','',true);
 -- B/C can be offered, A remains excluded even without its accepted history row or global pause.
 r:=rehearsal.seed();SELECT driver_id,customer_id INTO d,p FROM rides WHERE id=r;
 SELECT driver_profile_id INTO b FROM ride_offers WHERE ride_id=r AND status='superseded';
 SELECT driver_profile_id INTO c FROM ride_offers WHERE ride_id=r AND status='expired';
 v:=rehearsal.cancel_driver(r,'too_far');
 DELETE FROM ride_offers WHERE ride_id=r AND driver_profile_id=d;
 UPDATE driver_cancellations SET pause_until=now()-interval '1 second' WHERE ride_id=r;
 UPDATE driver_profiles SET is_online=true WHERE id IN(d,b,c);
 v:=dispatch_ride(r);
 PERFORM rehearsal.check('S02/S04 only eligible offers rearmed',NOT EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND driver_profile_id=d) AND (SELECT count(*) FROM ride_offers WHERE ride_id=r AND driver_profile_id IN(b,c) AND status='pending')=2,v::text);
 PERFORM rehearsal.check('S02 no canceler offer push',NOT EXISTS(SELECT 1 FROM rehearsal.push WHERE body->'data'->>'ride_id'=r::text AND body->>'category'='ride_offer' AND body->>'user_id'=(SELECT user_id::text FROM driver_profiles WHERE id=d)));
 PERFORM set_config('request.jwt.claim.sub',(SELECT user_id::text FROM driver_profiles WHERE id=b),true);
 v:=accept_ride_v2(r,b);PERFORM rehearsal.check('S05 B accepts',v->>'success'='true',v::text);
 PERFORM rehearsal.check('S05 assignment clears notice',(SELECT driver_redispatch_at IS NULL FROM rides WHERE id=r));
 v:=cancel_ride(r,'breakdown');
 PERFORM rehearsal.check('S05 two exclusions',(SELECT count(*) FROM ride_driver_exclusions WHERE ride_id=r)=2);
 PERFORM set_config('request.jwt.claim.sub','',true);
 -- A support candidate, manual offer and direct assignment all respect the same exclusion.
 adm:=gen_random_uuid();INSERT INTO users(id,role) VALUES(adm,'admin');
 PERFORM set_config('request.jwt.claim.sub',adm::text,true);
 v:=admin_offer_ride_to_driver(r,d);PERFORM rehearsal.check('S07 support offer refused',v->>'error'='offer_not_found_or_expired',v::text);
 v:=admin_assign_ride_to_driver(r,d,'Synthetic assignment');PERFORM rehearsal.check('S07 support assignment refused',v->>'error'='offer_not_found_or_expired',v::text);
 PERFORM rehearsal.check('S07 excluded candidate hidden',NOT EXISTS(SELECT 1 FROM admin_ride_assist_candidates(r) a WHERE a.driver_profile_id IN(d,b)));
 -- The count is cancellation-time based, independent of the ride's current status and age.
 PERFORM set_config('request.jwt.claim.sub','',true);
 UPDATE rides SET status='completed',created_at=now()-interval '100 days' WHERE id=r;
 PERFORM set_config('request.jwt.claim.sub',adm::text,true);
 SELECT count(DISTINCT dc.ride_id) INTO before_count FROM driver_cancellations dc JOIN rides x ON x.id=dc.ride_id JOIN users cu ON cu.id=x.customer_id JOIN driver_profiles dp ON dp.id=dc.driver_profile_id JOIN users du ON du.id=dp.user_id WHERE dc.created_at>now()-interval '30 days' AND NOT cu.is_test AND NOT du.is_test;
 v:=admin_driver_cancellation_summary(30);
 PERFORM rehearsal.check('S17 affected rides count records, including an old completed ride',(v->'rides'->>'canceled_by_driver')::int=before_count,v::text);
 PERFORM rehearsal.check('S17 both cancellations remain listed',(SELECT count(*) FROM admin_driver_cancellations(p_days=>30,p_limit=>500) z WHERE z.ride_id=r)=2);
 PERFORM set_config('request.jwt.claim.sub','',true);
 -- Future activation and orphan cleanup preserve the returned search and do not create offers.
 r:=rehearsal.seed();UPDATE rides SET is_scheduled=true,scheduled_at=now()+interval '2 hours' WHERE id=r;
 v:=rehearsal.cancel_driver(r,'too_far');PERFORM activate_scheduled_rides();PERFORM cleanup_orphan_searching_rides();
 PERFORM rehearsal.check('S11 activation and reaper preserve future ride',(SELECT status='searching' AND last_dispatched_at IS NULL AND dispatch_round=0 FROM rides WHERE id=r));
 -- Legacy calls deliberately retain the previous race semantics after a driver's release.
 r:=rehearsal.seed();SELECT customer_id INTO p FROM rides WHERE id=r;v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM set_config('request.jwt.claim.sub',p::text,true);v:=cancel_ride(r,'changed_plans');
 PERFORM rehearsal.check('S24 legacy passenger can still cancel the released search',v->>'success'='true');
 PERFORM set_config('request.jwt.claim.sub','',true);
END $coverage$;

CREATE FUNCTION rehearsal.fail_dispatch_round() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('rehearsal.dispatch_fail',true)='1' AND NEW.dispatch_round IS DISTINCT FROM OLD.dispatch_round THEN
  RAISE EXCEPTION 'synthetic dispatch failure';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_rehearsal_dispatch_failure BEFORE UPDATE ON public.rides
 FOR EACH ROW EXECUTE FUNCTION rehearsal.fail_dispatch_round();

DO $dispatch_failure$
DECLARE r uuid; v jsonb;
BEGIN
 r:=rehearsal.seed();
 UPDATE driver_profiles SET is_online=true WHERE id IN(SELECT driver_profile_id FROM ride_offers WHERE ride_id=r AND status='superseded');
 PERFORM set_config('rehearsal.dispatch_fail','1',true);v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM set_config('rehearsal.dispatch_fail','',true);
 PERFORM rehearsal.check('S03 dispatch failure does not undo required work',v->>'redispatched'='true'
  AND EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r)
  AND (SELECT status='searching' AND last_dispatched_at IS NULL FROM rides WHERE id=r)
  AND NOT EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND status='pending')
  AND EXISTS(SELECT 1 FROM rpc_attempt_log WHERE target_id=r AND outcome='dispatch_failed'),v::text);
 v:=dispatch_ride(r);
 PERFORM rehearsal.check('S03 retry after failed dispatch can offer B',EXISTS(SELECT 1 FROM ride_offers WHERE ride_id=r AND status='pending'),v::text);
END $dispatch_failure$;
DROP TRIGGER zz_rehearsal_dispatch_failure ON public.rides;

DO $access_and_failures$
DECLARE r uuid; d uuid; u uuid; p uuid; v jsonb; reason text; n int; rel uuid;
BEGIN
 r:=rehearsal.seed();SELECT x.driver_id,dp.user_id,x.customer_id INTO d,u,p FROM rides x JOIN driver_profiles dp ON dp.id=x.driver_id WHERE x.id=r;
 v:=rehearsal.as_user(p,format('INSERT INTO public.rides(id,customer_id,status,pickup_location,dropoff_location,driver_redispatch_at) VALUES(%L,%L,''searching'',ST_SetSRID(ST_MakePoint(-82.36,23.13),4326)::geography,ST_SetSRID(ST_MakePoint(-82.38,23.14),4326)::geography,now()) RETURNING jsonb_build_object(''notice'',driver_redispatch_at)',gen_random_uuid(),p));
 PERFORM rehearsal.check('S18 fresh booking cannot forge a redispatch notice',v='{"notice":null}'::jsonb,v::text);
 v:=rehearsal.as_user(u,format('SELECT public.update_ride_status_v2(%L,''searching'')',r));
 PERFORM rehearsal.check('S18 generic status RPC cannot bypass cancellation',v->>'sqlstate'='P0001' AND (SELECT status='accepted' AND driver_id=d FROM rides WHERE id=r),v::text);
 PERFORM set_config('app.driver_cancel_redispatch_ride',r::text,true);
 v:=rehearsal.as_user(u,format('UPDATE public.rides SET status=''searching'',driver_id=NULL WHERE id=%L RETURNING to_jsonb(rides)',r));
 PERFORM rehearsal.check('S18 spoofed RPC context cannot bypass raw state guard',v->>'detail'='ride_status_via_rpc',v::text);
 v:=rehearsal.as_user(u,format('UPDATE public.rides SET driver_redispatch_at=now() WHERE id=%L RETURNING to_jsonb(rides)',r));
 PERFORM rehearsal.check('S18 metadata is server owned',v->>'detail'='ride_column_via_rpc',v::text);
 v:=rehearsal.as_user(u,format('UPDATE public.rides SET estimated_fare_cup=1 WHERE id=%L RETURNING to_jsonb(rides)',r));
 PERFORM rehearsal.check('S18 money guards still hold',v->>'detail'='ride_column_via_rpc',v::text);
 PERFORM set_config('app.driver_cancel_redispatch_ride','',true);
 v:=rehearsal.as_user(u,format('SELECT public.cancel_ride(%L,''other'',''accepted'',%L::uuid,NULL::timestamptz)',r,d));
 PERFORM rehearsal.check('S25 driver cannot use passenger overload',v='{"error":"unauthorized"}'::jsonb,v::text);
 v:=rehearsal.as_user(NULL,format('SELECT public.cancel_ride(%L,''other'',''accepted'',%L::uuid,NULL::timestamptz)',r,d));
 PERFORM rehearsal.check('S25 anon cannot execute overload',v->>'sqlstate'='42501',v::text);
 v:=rehearsal.as_user(p,format('SELECT public.cancel_ride(%L,''other'',''driver_en_route'',%L::uuid,NULL::timestamptz)',r,d));
 PERFORM rehearsal.check('S23 status-only mismatch',v->>'error'='ride_cancel_version_changed');
 v:=rehearsal.as_user(p,format('SELECT public.cancel_ride(%L,''other'',''accepted'',%L::uuid,now())',r,d));
 PERFORM rehearsal.check('S23 notice-only mismatch',v->>'error'='ride_cancel_version_changed');
 -- The legacy one-key named call must remain unambiguous and retain its default reason.
 v:=rehearsal.as_user(p,format('SELECT public.cancel_ride(p_ride_id=>%L)',r));
 PERFORM rehearsal.check('S25 legacy named argument/default preserved',v->>'success'='true',v::text);
 -- Normal dead-driver recovery still assigns a driver who never canceled this ride.
 r:=rehearsal.seed();SELECT x.driver_id,dp.user_id INTO d,u FROM rides x JOIN driver_profiles dp ON dp.id=x.driver_id WHERE x.id=r;
 UPDATE rides SET status='searching',driver_id=NULL WHERE id=r;
 INSERT INTO dead_driver_releases(ride_id,driver_profile_id,accepted_at) VALUES(r,d,now()-interval '180 seconds');
 PERFORM set_config('request.jwt.claim.sub',u::text,true);rel:=_reclaim_released_ride(d);
 PERFORM rehearsal.check('S06 ordinary reclaim survives',rel=r AND (SELECT driver_id=d AND status='accepted' FROM rides WHERE id=r));
 PERFORM set_config('request.jwt.claim.sub','',true);
 -- Legacy role=customer with an approved driver profile still passes the real FSM and column guard.
 r:=rehearsal.seed();SELECT dp.user_id INTO u FROM rides x JOIN driver_profiles dp ON dp.id=x.driver_id WHERE x.id=r;
 UPDATE users SET role='customer' WHERE id=u;v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM rehearsal.check('S18 legacy driver role can release',v->>'redispatched'='true',v::text);
 -- A missing mandatory exclusion must roll back the entire cancellation.
 r:=rehearsal.seed();SELECT dp.user_id INTO u FROM rides x JOIN driver_profiles dp ON dp.id=x.driver_id WHERE x.id=r;
 EXECUTE 'CREATE OR REPLACE FUNCTION rehearsal.fail_exclusion() RETURNS trigger LANGUAGE plpgsql AS $fault$ BEGIN RAISE EXCEPTION ''synthetic required-write failure''; END $fault$';
 EXECUTE format('CREATE TRIGGER tg65_required_write_failure BEFORE INSERT ON public.ride_driver_exclusions FOR EACH ROW WHEN (NEW.ride_id=%L::uuid) EXECUTE FUNCTION rehearsal.fail_exclusion()',r);
 v:=rehearsal.as_user(u,format('SELECT public.cancel_ride(%L,''too_far'')',r));
 PERFORM rehearsal.check('S10 mandatory exclusion failure rolls back',v->>'sqlstate'='P0001' AND (SELECT status='accepted' FROM rides WHERE id=r) AND NOT EXISTS(SELECT 1 FROM driver_cancellations WHERE ride_id=r));
 DROP TRIGGER tg65_required_write_failure ON public.ride_driver_exclusions;
 -- Quick repeats, trail proof, pause-off, and no-show GPS boundaries keep TG-64 decisions.
 r:=rehearsal.seed();SELECT driver_id INTO d FROM rides WHERE id=r;
 INSERT INTO driver_cancellations(ride_id,driver_profile_id,kind,counted) VALUES(rehearsal.seed(),d,'grace',false);
 UPDATE rides SET accepted_at=now()-interval '60 seconds' WHERE id=r;v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM rehearsal.check('S09 quick repeat verdict',v->'driver_cancellation'->>'kind'='quick_repeat' AND v->'driver_cancellation'->>'pause_minutes'='15',v::text);
 r:=rehearsal.seed();SELECT driver_id INTO d FROM rides WHERE id=r;
 INSERT INTO ride_location_events(ride_id,driver_id,location,recorded_at,received_at)
  SELECT r,d,pickup_location,now()-interval '100 seconds',now()-interval '100 seconds' FROM rides WHERE id=r
  UNION ALL SELECT r,d,dropoff_location,now()-interval '50 seconds',now()-interval '50 seconds' FROM rides WHERE id=r;
 v:=rehearsal.cancel_driver(r,'too_far');PERFORM rehearsal.check('S09 trip done proof preserved',v->'driver_cancellation'->>'kind'='trip_done' AND v->'driver_cancellation'->>'needs_review'='true',v::text);
 FOR n IN 150..151 LOOP
  r:=rehearsal.seed('arrived_at_pickup');SELECT driver_id INTO d FROM rides WHERE id=r;
  UPDATE driver_profiles SET current_location=ST_Project((SELECT pickup_location FROM rides WHERE id=r),n,0) WHERE id=d;
  v:=rehearsal.cancel_driver(r,'no_show');
  PERFORM rehearsal.check('S09 distance boundary '||n,v->'driver_cancellation'->>'kind'=CASE n WHEN 150 THEN 'no_show_verified' ELSE 'counted' END,v::text);
 END LOOP;
 UPDATE platform_config SET value='false'::jsonb WHERE key='driver_cancel_pause_enabled';
 r:=rehearsal.seed();v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM rehearsal.check('S09 pause disabled still excludes',v->'driver_cancellation'->>'pause_minutes'='0' AND EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r),v::text);
 UPDATE platform_config SET value='true'::jsonb WHERE key='driver_cancel_pause_enabled';
 -- The ordinary in-progress driver path remains terminal; it never creates a TG-65 notice.
 r:=rehearsal.seed('in_progress');v:=rehearsal.cancel_driver(r,'too_far');
 PERFORM rehearsal.check('S18 after pickup remains terminal',(SELECT status='canceled' AND driver_redispatch_at IS NULL FROM rides WHERE id=r) AND NOT EXISTS(SELECT 1 FROM ride_driver_exclusions WHERE ride_id=r),v::text);
END $access_and_failures$;

SELECT rehearsal.check('S25 legacy defaults/ACL unchanged',
 (SELECT pronargdefaults=1 FROM pg_proc WHERE oid='public.cancel_ride(uuid,text)'::regprocedure)
 AND has_function_privilege('authenticated','public.cancel_ride(uuid,text)','EXECUTE')
 AND has_function_privilege('service_role','public.cancel_ride(uuid,text)','EXECUTE'));
SELECT rehearsal.check('S25 dispatch and push helpers stay internal',
 NOT has_function_privilege('authenticated','public.dispatch_ride(uuid,integer)','EXECUTE')
 AND NOT has_function_privilege('anon','public._support_ride_push(text,uuid,uuid,text,text,text,jsonb)','EXECUTE'));

SELECT rehearsal.check('S25 existing owners/defaults/search paths/ACLs unchanged',NOT EXISTS(
 SELECT 1 FROM rehearsal.original_function_contract o LEFT JOIN pg_proc p ON p.oid=to_regprocedure(o.signature)
 WHERE p.oid IS NULL OR p.proowner IS DISTINCT FROM o.proowner OR p.proacl IS DISTINCT FROM o.proacl
  OR p.prosecdef IS DISTINCT FROM o.prosecdef OR p.proconfig IS DISTINCT FROM o.proconfig
  OR p.pronargdefaults IS DISTINCT FROM o.pronargdefaults));

DO $hashes$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM rehearsal.body_inventory LOOP
  PERFORM rehearsal.check('S20 final md5 '||r.signature,
   (SELECT md5(prosrc) FROM pg_proc WHERE oid=r.signature::regprocedure)=r.final_md5);
 END LOOP;
END $hashes$;
\endif
RESET ROLE;
