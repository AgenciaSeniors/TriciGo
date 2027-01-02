-- Synthetic driver user ...1 owns profile ...2, booking customer ...3.
CREATE FUNCTION rehearsal.check_result(label text, ok boolean, detail text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES(label, detail); END IF;
END $$;
CREATE FUNCTION rehearsal.actor(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-' || lpad(n::text,12,'0'),false)
$$;
INSERT INTO driver_profiles VALUES ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001');
CREATE FUNCTION rehearsal.seed(leg text DEFAULT 'destination') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.rides (driver_id, customer_id, status, pickup_at, pickup_location, dropoff_location)
  VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
    (CASE WHEN leg='pickup' THEN 'driver_en_route' ELSE 'in_progress' END)::ride_status,
    CASE WHEN leg='destination' THEN now() - interval '10 min' END,
    'POINT(-82 23)'::geography, 'POINT(-82 23)'::geography) RETURNING id
$$;
CREATE FUNCTION rehearsal.lat(m double precision) RETURNS double precision LANGUAGE sql AS $$
  SELECT ST_Y(ST_Project('POINT(-82 23)'::geography,m,0::double precision)::geometry)
$$;
CREATE FUNCTION rehearsal.tap(r uuid, m double precision, far_pin boolean DEFAULT false, wrapped boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE dest text; reason text;
BEGIN
  SELECT CASE WHEN status='driver_en_route' THEN 'arrived_at_pickup' ELSE 'arrived_at_destination' END
    INTO dest FROM public.rides WHERE id=r;
  IF wrapped THEN
    RETURN public.update_ride_status_versioned(r,dest,rehearsal.lat(m),-82,false,far_pin);
  END IF;
  RETURN public.update_ride_status_v2(r,dest,rehearsal.lat(m),-82,false,far_pin);
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  GET STACKED DIAGNOSTICS reason = PG_EXCEPTION_DETAIL;
  IF reason NOT IN ('too_far_for_bypass','gps_required','rider_rejected') OR reason IS NULL THEN RAISE; END IF;
  RETURN jsonb_build_object('error',reason);
END $$;

-- Exercise the old behavior in RED too. No reference to an absent column or function here.
DO $red$
DECLARE r uuid; first_tap jsonb; again jsonb; leg text;
BEGIN
  PERFORM rehearsal.actor(1);
  FOREACH leg IN ARRAY ARRAY['pickup','destination'] LOOP
    r := rehearsal.seed(leg);
    first_tap := rehearsal.tap(r,260);
    again := rehearsal.tap(r,260,false,false);
    PERFORM rehearsal.check_result('B1 stable '||leg||' request',
      first_tap->>'request_id' IS NOT NULL AND first_tap->>'request_id'=again->>'request_id'
      AND first_tap->>'requested_at'=again->>'requested_at'
      AND (SELECT count(*)=1 FROM test_push WHERE ride_id=r));
  END LOOP;
  PERFORM rehearsal.check_result('R2 default disabled',
    (SELECT value='false'::jsonb FROM platform_config WHERE key='destination_manual_arrival_enabled'));
  PERFORM rehearsal.check_result('R3 request-specific replies',
    to_regprocedure('public.rider_respond_driver_arrival(uuid,uuid,boolean,uuid)') IS NOT NULL);
END $red$;

SELECT to_regprocedure('public.driver_manual_destination_arrival(uuid,uuid,double precision,double precision)') IS NOT NULL AS installed \gset
\if :installed
-- Age fixture rows on the test server. No RPC accepts elapsed time from a caller.
CREATE FUNCTION rehearsal.age_request(r uuid, seconds int) RETURNS void LANGUAGE sql AS $$
  UPDATE public.rides SET gps_override_requested_at=clock_timestamp()-make_interval(secs=>seconds) WHERE id=r
$$;
CREATE FUNCTION rehearsal.manual(r uuid, q uuid, m double precision DEFAULT 260)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.driver_manual_destination_arrival(r,q,rehearsal.lat(m),-82)
$$;
CREATE FUNCTION rehearsal.money(r uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(customer_id,driver_id,dispatch_round,estimated_fare_cup,final_fare_cup,
    currency,payment_method,payment_status,commission_amount,completed_at,finish_requested_at,
    finish_confirmed_at,finish_rejected_at,finished_via,(SELECT count(*) FROM ledger_entries),
    (SELECT sum(balance) FROM wallet_accounts)) FROM rides WHERE id=r
$$;
CREATE FUNCTION rehearsal.audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('rehearsal.fail_audit',true)='on' THEN RAISE EXCEPTION 'audit unavailable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fail_audit BEFORE INSERT ON validation_events FOR EACH ROW EXECUTE FUNCTION rehearsal.audit_failure();

DO $checks$
DECLARE r uuid; q uuid; refusal uuid; old_q uuid; result jsonb; original jsonb; before_money jsonb;
  leg text; setting jsonb; m double precision; fn regprocedure; snapshot jsonb; reply jsonb;
  legacy_detail text;
  legacy_msg constant text :=
    'Tu app no puede responder esta solicitud. Actualiza la app o recarga la página e inténtalo de nuevo.';
BEGIN
  PERFORM rehearsal.actor(1);
  r := rehearsal.seed();
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  PERFORM rehearsal.age_request(r,61);
  SELECT to_jsonb(t) INTO snapshot FROM rides t WHERE id=r;
  FOREACH setting IN ARRAY ARRAY['false'::jsonb, '"true"'::jsonb,'1'::jsonb,'null'::jsonb,'{}'::jsonb,NULL] LOOP
    IF setting IS NULL THEN DELETE FROM platform_config WHERE key='destination_manual_arrival_enabled';
    ELSE UPDATE platform_config SET value=setting WHERE key='destination_manual_arrival_enabled'; END IF;
    result := get_destination_arrival_eligibility(r);
    PERFORM rehearsal.check_result('R2 disabled '||coalesce(setting::text,'missing'),
      result->>'manual_enabled'='false' AND result->>'reason'='manual_arrival_disabled'
      AND rehearsal.manual(r,q)->>'error'='manual_arrival_disabled');
    PERFORM rehearsal.check_result('R2 no write', (SELECT to_jsonb(t)=snapshot FROM rides t WHERE id=r)
      AND NOT EXISTS (SELECT FROM validation_events WHERE ride_id=r));
  END LOOP;
  INSERT INTO platform_config VALUES ('destination_manual_arrival_enabled','true');
  result := get_destination_arrival_eligibility(r);
  PERFORM rehearsal.check_result('R2 enabled',result->>'eligible'='true' AND result->>'request_id'=q::text);
  UPDATE platform_config SET value='false' WHERE key='destination_manual_arrival_enabled';
  PERFORM rehearsal.check_result('R2 switch changed after read',rehearsal.manual(r,q)->>'error'='manual_arrival_disabled');
  UPDATE platform_config SET value='true' WHERE key='destination_manual_arrival_enabled';

  FOREACH leg IN ARRAY ARRAY['pickup','destination'] LOOP
    r := rehearsal.seed(leg);
    before_money := rehearsal.money(r);
    original := rehearsal.tap(r,260);
    q := (original->>'request_id')::uuid;
    PERFORM rehearsal.check_result('gate shape '||leg,original->>'target'=leg AND original->>'answer'='pending'
      AND (original ? 'deadline')=(leg='destination') AND (original ? 'remaining_s')=(leg='destination'));
    -- Retry at 10 and 20 seconds for pickup. Both retries must be read-only.
    FOR i IN 1..2 LOOP
      IF leg='pickup' THEN PERFORM pg_sleep(10); END IF;
      result := rehearsal.tap(r,260,true,i=2);
      PERFORM rehearsal.check_result('same request '||leg,result->>'request_id'=q::text
        AND result->>'requested_at'=original->>'requested_at'
        AND (SELECT version=(original->>'ride_version')::bigint FROM rides WHERE id=r)
        AND (SELECT count(*)=1 FROM test_push WHERE ride_id=r));
    END LOOP;
    PERFORM rehearsal.actor(3);
    reply := rider_respond_driver_arrival(r,q,true);
    PERFORM rehearsal.check_result('B1 first question valid',reply->>'answer'='confirmed');
    PERFORM rehearsal.actor(1);
    result := rehearsal.tap(r,260);
    PERFORM rehearsal.check_result('B1 next ordinary tap '||leg,result->>'rider_bypass_used'='true'
      AND (SELECT gps_override_request_id IS NULL AND gps_override_confirmed_at IS NULL
        AND CASE WHEN leg='pickup' THEN status='arrived_at_pickup' AND driver_arrived_at IS NOT NULL
                 ELSE status='arrived_at_destination' END FROM rides WHERE id=r)
      AND (SELECT count(*)=1 FROM test_push WHERE ride_id=r) AND rehearsal.money(r)=before_money);
    IF leg='pickup' THEN
      PERFORM update_ride_status_v2(r,'in_progress');
      result := rehearsal.tap(r,260);
      PERFORM rehearsal.check_result('pickup approval cannot authorize destination',
        result->>'gated'='true' AND result->>'request_id'<>q::text);
    END IF;

    -- A separate question for the 500 m boundary. Age only the fixture,
    -- leaving the first question and its single notification untouched.
    r := rehearsal.seed(leg);
    before_money := rehearsal.money(r);
    q := (rehearsal.tap(r,260)->>'request_id')::uuid;
    PERFORM rehearsal.age_request(r,301);
    IF leg='pickup' THEN
      PERFORM rehearsal.check_result('no pickup manual',rehearsal.manual(r,q)->>'error'='not_destination');
    END IF;
    PERFORM rehearsal.actor(3);
    reply := rider_respond_driver_arrival(r,q,true);
    ALTER TABLE rides DISABLE TRIGGER rides_destination_confirmation;
    UPDATE rides SET gps_override_confirmed_at=clock_timestamp()-interval '299 seconds' WHERE id=r;
    ALTER TABLE rides ENABLE TRIGGER rides_destination_confirmation;
    PERFORM rehearsal.actor(1);
    FOREACH m IN ARRAY ARRAY[2000,500.1] LOOP
      result := rehearsal.tap(r,m);
      PERFORM rehearsal.check_result('R4 too far '||leg||m,result->>'error'='too_far_for_bypass');
    END LOOP;
    result := rehearsal.tap(r,500);
    PERFORM rehearsal.check_result('R4 500 m '||leg,result->>'rider_bypass_used'='true'
      AND (SELECT gps_override_request_id IS NULL AND gps_override_confirmed_at IS NULL
        AND CASE WHEN leg='pickup' THEN status='arrived_at_pickup' AND driver_arrived_at IS NOT NULL
                 ELSE status='arrived_at_destination' END FROM rides WHERE id=r)
      AND rehearsal.money(r)=before_money);
  END LOOP;

  r := rehearsal.seed();
  UPDATE rides SET requester_rides_along=false WHERE id=r;
  q := (rehearsal.tap(r,100.1)->>'request_id')::uuid;
  PERFORM rehearsal.age_request(r,301);
  PERFORM rehearsal.actor(4);
  PERFORM rehearsal.check_result('wrong customer',rider_respond_driver_arrival(r,q,true)->>'error'='not_your_ride');
  PERFORM rehearsal.check_result('wrong driver',rehearsal.manual(r,q)->>'error'='not_your_ride'
    AND get_destination_arrival_eligibility(r)->>'error'='not_your_ride');
  PERFORM rehearsal.actor(3);
  PERFORM rehearsal.check_result('null response',rider_respond_driver_arrival(r,q,NULL)->>'error'='invalid_answer');
  reply := rider_respond_driver_arrival(r,q,false);
  refusal := (reply->>'rejection_id')::uuid;
  PERFORM rehearsal.check_result('R3 same no',refusal IS NOT NULL AND rider_respond_driver_arrival(r,q,false)=reply);
  PERFORM rehearsal.check_result('R3 missing reversal',rider_respond_driver_arrival(r,q,true)->>'error'='refusal_changed');
  PERFORM rehearsal.check_result('R3 wrong reversal',rider_respond_driver_arrival(r,q,true,gen_random_uuid())->>'error'='refusal_changed');
  PERFORM rehearsal.check_result('R3 stale request',rider_respond_driver_arrival(r,gen_random_uuid(),true,refusal)->>'error'='request_changed');
  PERFORM rehearsal.actor(1);
  BEGIN
    PERFORM update_ride_status_v2(r,'arrived_at_destination',rehearsal.lat(700),-82,false,true);
    PERFORM rehearsal.check_result('R3 rider_rejected raised',false);
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS legacy_detail = PG_EXCEPTION_DETAIL;
    PERFORM rehearsal.check_result('R3 rider_rejected message', legacy_detail='rider_rejected'
      AND SQLERRM='El pasajero respondió que todavía no llegaste. Acércate al destino para marcar la llegada.', SQLERRM);
  END;
  PERFORM rehearsal.check_result('R3 both overrides blocked',rehearsal.manual(r,q)->>'error'='rider_rejected'
    AND rehearsal.tap(r,700,true)->>'error'='rider_rejected'
    AND rehearsal.tap(r,260)->>'request_id'=q::text AND rehearsal.tap(r,260)->>'answer'='rejected');
  PERFORM rehearsal.actor(3);
  reply := rider_respond_driver_arrival(r,q,true,refusal);
  PERFORM rehearsal.check_result('R3 explicit reversal',reply->>'answer'='confirmed'
    AND rider_respond_driver_arrival(r,q,true,refusal)=reply);
  PERFORM rehearsal.check_result('R3 late no',rider_respond_driver_arrival(r,q,false)->>'error'='request_already_answered');
  PERFORM rehearsal.actor(1);
  PERFORM rehearsal.check_result('yes retires manual',rehearsal.manual(r,q)->>'error'='rider_confirmed');
  -- Only the fixture owner can move a saved answer into the past.
  ALTER TABLE rides DISABLE TRIGGER rides_destination_confirmation;
  UPDATE rides SET gps_override_confirmed_at=clock_timestamp()-interval '300 seconds' WHERE id=r;
  ALTER TABLE rides ENABLE TRIGGER rides_destination_confirmation;
  result := rehearsal.tap(r,260);
  PERFORM rehearsal.check_result('expired yes replaced',result->>'request_id'<>q::text AND result->>'answer'='pending');

  -- A refusal survives a retry but does not block an ordinary proximity arrival.
  r := rehearsal.seed();
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  PERFORM rehearsal.actor(3);
  PERFORM rider_respond_driver_arrival(r,q,false);
  PERFORM rehearsal.actor(1);
  result := rehearsal.tap(r,100);
  PERFORM rehearsal.check_result('normal arrival after no',result->>'ride_status'='arrived_at_destination'
    AND NOT EXISTS (SELECT FROM validation_events WHERE ride_id=r));

  -- The server computes the exact boundary using the same helper as both RPCs.
  PERFORM rehearsal.check_result('59.999 and 60 seconds',
    _arrival_remaining_seconds(now(),now()+interval '59.999 seconds')=1
    AND _arrival_remaining_seconds(now(),now()+interval '60 seconds')=0);
  r := rehearsal.seed();
  before_money := rehearsal.money(r);
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  result := rehearsal.manual(r,q);
  PERFORM rehearsal.check_result('too early',result->>'error'='too_soon' AND (result->>'remaining_s')::int BETWEEN 1 AND 60);
  PERFORM rehearsal.age_request(r,60);
  result := rehearsal.tap(r,260,true);
  PERFORM rehearsal.check_result('no implicit override after deadline',result->>'request_id'=q::text
    AND result->>'remaining_s'='0' AND result->>'gated'='true');
  PERFORM rehearsal.check_result('missing or invalid GPS',
    driver_manual_destination_arrival(r,q,NULL,-82)->>'error'='gps_required'
    AND driver_manual_destination_arrival(r,q,91,-82)->>'error'='gps_required'
    AND driver_manual_destination_arrival(r,q,0,0)->>'error'='gps_required');
  PERFORM rehearsal.check_result('distance band',rehearsal.manual(r,q,100)->>'error'='outside_manual_range'
    AND rehearsal.manual(r,q,500.1)->>'error'='outside_manual_range');
  PERFORM rehearsal.check_result('wrong request',rehearsal.manual(r,gen_random_uuid())->>'error'='request_changed');
  INSERT INTO ride_waypoints VALUES (r,NULL);
  PERFORM rehearsal.check_result('pending stop',rehearsal.manual(r,q)->>'error'='pending_stop');
  DELETE FROM ride_waypoints WHERE ride_id=r;
  UPDATE rides SET ride_mode='cargo' WHERE id=r;
  PERFORM rehearsal.check_result('no cargo',rehearsal.manual(r,q)->>'error'='cargo_not_supported');
  UPDATE rides SET ride_mode='passenger' WHERE id=r;
  SELECT to_jsonb(t) INTO snapshot FROM rides t WHERE id=r;
  BEGIN
    PERFORM set_config('rehearsal.fail_audit','on',true);
    PERFORM rehearsal.manual(r,q);
    RAISE EXCEPTION 'audit failure did not abort';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'audit unavailable' THEN RAISE; END IF;
  END;
  PERFORM rehearsal.check_result('audit rollback', (SELECT to_jsonb(t)=snapshot FROM rides t WHERE id=r)
    AND NOT EXISTS (SELECT FROM validation_events WHERE ride_id=r));
  result := rehearsal.manual(r,q);
  PERFORM rehearsal.check_result('manual only arrives',result->>'ride_status'='arrived_at_destination'
    AND (SELECT status='arrived_at_destination' AND completed_far_from_pin AND gps_check_distance_m=260
      AND abs(ST_Distance(dropoff_location,actual_dropoff_location)-260)<0.01
      AND version=(result->>'ride_version')::bigint AND gps_override_request_id IS NULL FROM rides WHERE id=r));
  PERFORM rehearsal.check_result('manual replay',rehearsal.manual(r,q)->>'ride_version'=result->>'ride_version');
  PERFORM rehearsal.actor(4);
  PERFORM rehearsal.check_result('another account cannot replay',rehearsal.manual(r,q)->>'error'='not_your_ride');
  PERFORM rehearsal.actor(1);
  PERFORM rehearsal.check_result('one audit, no charge',rehearsal.money(r)=before_money AND
    (SELECT count(*)=1 AND bool_and(event_type='arrived_far_from_pin'
      AND properties->>'reason'='rider_timeout' AND properties->>'request_id'=q::text
      AND (properties->>'elapsed_s')::numeric>=60 AND properties->>'distance_m'='260'
      AND (properties->>'arrived_at')::timestamptz=(SELECT arrived_at_destination_at FROM rides WHERE id=r)
      AND properties ?& ARRAY['driver_lat','driver_lng','requested_at','arrived_at'])
     FROM validation_events WHERE ride_id=r));

  -- The production legacy RPC (rider_confirm_driver_arrival, scaffold) still
  -- answers a pickup request and cannot answer a destination request.
  r := rehearsal.seed();
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  PERFORM rehearsal.actor(3);
  BEGIN
    PERFORM rider_confirm_driver_arrival(r);
    PERFORM rehearsal.check_result('L3 legacy destination answer refused',false);
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS legacy_detail = PG_EXCEPTION_DETAIL;
    PERFORM rehearsal.check_result('L3 legacy destination message',
      SQLERRM = legacy_msg AND legacy_detail = 'refresh_request', SQLERRM || ' / ' || coalesce(legacy_detail,'-'));
  END;
  PERFORM rehearsal.check_result('L3 refused answer left no trace',
    (SELECT gps_override_confirmed_at IS NULL AND gps_override_request_id=q FROM rides WHERE id=r));
  PERFORM rehearsal.actor(1);

  -- L1: pickup, legacy answer right after the request.
  r := rehearsal.seed('pickup');
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  PERFORM rehearsal.actor(3);
  reply := rider_confirm_driver_arrival(r);
  PERFORM rehearsal.check_result('L1 legacy pickup answer',reply->>'success'='true'
    AND (SELECT gps_override_confirmed_at IS NOT NULL FROM rides WHERE id=r));
  PERFORM rehearsal.actor(1);
  PERFORM rehearsal.check_result('L1 legacy pickup arrival',rehearsal.tap(r,260)->>'rider_bypass_used'='true');

  -- L2: pickup, legacy answer more than 2 minutes after the first request.
  -- The driver's retries in between keep the same request.
  r := rehearsal.seed('pickup');
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  PERFORM rehearsal.age_request(r,130);
  PERFORM rehearsal.check_result('L2 retry keeps request',rehearsal.tap(r,260)->>'request_id'=q::text);
  PERFORM rehearsal.actor(3);
  reply := rider_confirm_driver_arrival(r);
  PERFORM rehearsal.check_result('L2 late legacy pickup answer',reply->>'success'='true');
  PERFORM rehearsal.actor(1);
  result := rehearsal.tap(r,260);
  PERFORM rehearsal.check_result('L2 late legacy pickup arrival',result->>'rider_bypass_used'='true'
    AND (SELECT status='arrived_at_pickup' FROM rides WHERE id=r), result::text);

  -- 00753 clears the temporary redispatch notice on acceptance. The exclusion
  -- survives and prevents a delayed ride-only yes from reaching the next driver.
  r := rehearsal.seed('pickup');
  INSERT INTO ride_driver_exclusions VALUES (r,gen_random_uuid());
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  PERFORM rehearsal.actor(3);
  BEGIN
    PERFORM rider_confirm_driver_arrival(r);
    PERFORM rehearsal.check_result('legacy pickup after redispatch refused',false);
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS legacy_detail = PG_EXCEPTION_DETAIL;
    PERFORM rehearsal.check_result('legacy pickup after redispatch message',
      SQLERRM = legacy_msg AND legacy_detail = 'refresh_request', SQLERRM);
  END;
  PERFORM rehearsal.check_result('current pickup after redispatch',
    rider_respond_driver_arrival(r,q,true)->>'answer'='confirmed');
  PERFORM rehearsal.actor(1);

  -- A legacy request has no identity. Changing the assignment or pin invalidates every field.
  r := rehearsal.seed();
  UPDATE rides SET gps_override_requested_at=now()-interval '3 min' WHERE id=r;
  PERFORM rehearsal.check_result('old rows locked',rehearsal.manual(r,NULL)->>'error'='request_changed');
  original := rehearsal.tap(r,260);
  old_q := (original->>'request_id')::uuid;
  PERFORM rehearsal.check_result('legacy re-asked',old_q IS NOT NULL AND (original->>'remaining_s')::int>=59);
  UPDATE rides SET driver_id=NULL WHERE id=r;
  UPDATE rides SET driver_id='00000000-0000-4000-8000-000000000002' WHERE id=r;
  PERFORM rehearsal.check_result('assignment invalidates',rehearsal.manual(r,old_q)->>'error'='request_changed');
  q := (rehearsal.tap(r,260)->>'request_id')::uuid;
  PERFORM rehearsal.check_result('new assignment new id',q<>old_q);
  UPDATE rides SET dropoff_location='POINT(-81 23)' WHERE id=r;
  PERFORM rehearsal.check_result('pin invalidates',(SELECT gps_override_request_id IS NULL
    AND gps_override_requested_at IS NULL AND gps_override_target IS NULL FROM rides WHERE id=r));

  -- Compare the unrounded position at both gates, even if display meters round to 100.
  FOREACH m IN ARRAY ARRAY[100.1,101,499,500] LOOP
    r := rehearsal.seed();
    before_money := rehearsal.money(r);
    result := rehearsal.tap(r,m);
    q := (result->>'request_id')::uuid;
    PERFORM rehearsal.check_result('in band '||m, result->>'gated'='true'
      AND result->>'ride_status'='in_progress' AND q IS NOT NULL);
    PERFORM rehearsal.age_request(r,61);
    result := rehearsal.manual(r,q,m);
    PERFORM rehearsal.check_result('manual in band '||m, result->>'ride_status'='arrived_at_destination'
      AND rehearsal.money(r)=before_money AND (SELECT count(*)=1 FROM validation_events WHERE ride_id=r));
  END LOOP;

  -- R3: an old pickup tap on a ride already in progress reaches the driver in Spanish.
  r := rehearsal.seed();
  BEGIN
    PERFORM update_ride_status_v2(r,'arrived_at_pickup',rehearsal.lat(10),-82);
    PERFORM rehearsal.check_result('R3 ride_changed raised',false);
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS legacy_detail = PG_EXCEPTION_DETAIL;
    PERFORM rehearsal.check_result('R3 ride_changed message', legacy_detail='ride_changed'
      AND SQLERRM='El viaje cambió mientras enviabas la llegada. Revisa el estado del viaje e inténtalo de nuevo.', SQLERRM);
  END;

  -- Regression checks for the other branches of the original function.
  r := rehearsal.seed();
  PERFORM rehearsal.check_result('99 m normal',rehearsal.tap(r,99)->>'success'='true');
  r := rehearsal.seed();
  PERFORM rehearsal.check_result('100 m normal',rehearsal.tap(r,100)->>'success'='true');
  r := rehearsal.seed();
  PERFORM rehearsal.check_result('existing far path',rehearsal.tap(r,501,true)->>'far_from_pin_override'='true');
  r := rehearsal.seed();
  UPDATE rides SET driver_gps_status='rider_consented' WHERE id=r;
  PERFORM rehearsal.check_result('GPS consent',rehearsal.tap(r,NULL)->>'rider_consented_no_gps'='true');
  r := rehearsal.seed();
  INSERT INTO ride_location_events VALUES (r,gen_random_uuid(),'POINT(-82 23)',now(),now());
  PERFORM rehearsal.check_result('prior driver trail ignored',rehearsal.tap(r,NULL)->>'error'='gps_required');
  INSERT INTO ride_location_events SELECT r,driver_id,dropoff_location,now(),now() FROM rides WHERE id=r;
  PERFORM rehearsal.check_result('current trail preserved',rehearsal.tap(r,NULL)->>'offline_trail_used'='true');

  FOREACH fn IN ARRAY ARRAY[
    'rider_respond_driver_arrival(uuid,uuid,boolean,uuid)'::regprocedure,
    'driver_manual_destination_arrival(uuid,uuid,double precision,double precision)'::regprocedure,
    'get_destination_arrival_eligibility(uuid)'::regprocedure] LOOP
    PERFORM rehearsal.check_result('ACL '||fn::text,has_function_privilege('authenticated',fn,'EXECUTE')
      AND NOT has_function_privilege('anon',fn,'EXECUTE'));
  END LOOP;
END $checks$;

-- Try the direct writes as a client, not as the owner.
SET ROLE authenticated;
DO $raw$
DECLARE field text; detail text;
BEGIN
  FOREACH field IN ARRAY ARRAY['gps_override_requested_at=now()', 'gps_override_confirmed_at=now()',
    'gps_override_rejection_id=gen_random_uuid()', 'gps_override_request_id=gen_random_uuid()',
    'gps_override_rejected_at=now()', 'actual_dropoff_location=dropoff_location',
    'status=''arrived_at_destination'''] LOOP
    BEGIN
      EXECUTE 'UPDATE rides SET '||field||' WHERE status=''in_progress''';
      INSERT INTO rehearsal._t_fail VALUES ('raw write allowed',field);
    EXCEPTION WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
      IF detail IS NULL OR detail NOT IN ('ride_column_via_rpc','ride_status_via_rpc') THEN RAISE; END IF;
    END;
  END LOOP;
END $raw$;
RESET ROLE;
\else
INSERT INTO rehearsal._t_fail VALUES ('manual arrival RPC missing',NULL);
\endif
