-- Exact patch calls from 00739 / 00753 and the admin-offer row/loop of 00861.
CREATE OR REPLACE FUNCTION pg_temp.m00739_patch(p_fn text, p_old_md5 text, p_new_md5 text,
                                               p_times integer[], p_olds text[], p_news text[],
                                               p_alt_bases text[] DEFAULT '{}', p_alt_results text[] DEFAULT '{}')
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_oid oid := to_regprocedure(p_fn);
  v_md5 text;
  v_def text;
  v_old text;
  v_want text;
  i     integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00739: % is missing', p_fn;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new_md5 OR v_md5 = ANY (p_alt_results) THEN
    RETURN;  -- already patched
  END IF;
  IF v_md5 = p_old_md5 THEN
    v_want := p_new_md5;
  ELSIF array_position(p_alt_bases, v_md5) IS NOT NULL THEN
    v_want := p_alt_results[array_position(p_alt_bases, v_md5)];
  ELSE
    RAISE EXCEPTION '00739: % has a body this migration does not know (md5 %, expected %)', p_fn, v_md5, p_old_md5;
  END IF;
  v_def := pg_get_functiondef(v_oid);
  FOR i IN 1 .. array_length(p_olds, 1) LOOP
    v_old := p_olds[i];
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> p_times[i] THEN
      RAISE EXCEPTION '00739: % does not have text % exactly % time(s)', p_fn, i, p_times[i];
    END IF;
    v_def := replace(v_def, v_old, p_news[i]);
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM v_want THEN
    RAISE EXCEPTION '00739: % was patched to md5 %, expected %', p_fn, v_md5, v_want;
  END IF;
END
$function$;
SELECT pg_temp.m00739_patch('public.activate_scheduled_rides()',
  '4ccac5902f86f94f4b4b4d3d2a7743e1', '0ff79fd76f372e4e333cf8e3e665368d', ARRAY[1, 1, 1],
  ARRAY[E'  v_activated INTEGER := 0;\n',
        'NOW() + interval ''10 minutes''',
        'UPDATE rides SET scheduled_notified = true WHERE id = v_ride.id;'],
  ARRAY[E'  v_activated INTEGER := 0;\n'
        || E'  -- 00739: how long before its time a ride starts looking for a driver.\n'
        || E'  v_lead INTERVAL := make_interval(mins => LEAST(120, GREATEST(0,\n'
        || E'    public.get_platform_config_numeric(''scheduled_search_lead_min'', 0)))::int);\n',
        'NOW() + v_lead',
        'UPDATE rides SET scheduled_notified = true, search_started_at = now() WHERE id = v_ride.id;  -- 00739']);
CREATE OR REPLACE FUNCTION pg_temp.tg65_patch(p_fn regprocedure,p_old text,p_new text,p_from text[],p_to text[])
RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE v_src text; v_def text; i integer;
BEGIN
 SELECT replace(prosrc,chr(13),'') INTO v_src FROM pg_proc WHERE oid=p_fn;
 IF md5(v_src)=p_new THEN RETURN; END IF;
 IF md5(v_src) IS DISTINCT FROM p_old THEN
  RAISE EXCEPTION '00753: % has unknown md5 %; requires the repository dependency chain including 00726',p_fn,md5(v_src);
 END IF;
 v_def:=replace(pg_get_functiondef(p_fn),chr(13),'');
 FOR i IN 1..cardinality(p_from) LOOP
  IF (length(v_src)-length(replace(v_src,replace(p_from[i],chr(13),''),'')))/length(replace(p_from[i],chr(13),'')) <> 1 THEN
   RAISE EXCEPTION '00753: % anchor % must occur exactly once',p_fn,i;
  END IF;
  v_def:=replace(v_def,replace(p_from[i],chr(13),''),replace(p_to[i],chr(13),''));
 END LOOP;
 EXECUTE v_def;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=p_fn) IS DISTINCT FROM p_new THEN
  RAISE EXCEPTION '00753: % final body differs from expected md5 %',p_fn,p_new;
 END IF;
END
$patch$;
SELECT pg_temp.tg65_patch('public.cancel_ride(uuid,text)'::regprocedure,
 'e76dcf712e7a037d39ac3cc806af8b57','8556a6474d9be344070b1ef4df06022d',
 ARRAY[$old$  v_expect          jsonb := NULL;  -- 00726$old$,
$old$  UPDATE rides SET
    status = 'canceled',
    canceled_at = now(),
    canceled_by = v_canceled_by,
    cancellation_reason = COALESCE(p_reason, cancellation_reason), cancellation_reason_code = CASE WHEN p_reason = ANY(ARRAY['changed_plans','driver_delay','wrong_price','other','no_show','passenger_gone','breakdown','safety','emergency','too_far','accepted_by_mistake','rider_asked','cant_find_rider']) THEN p_reason ELSE cancellation_reason_code END
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

$old$,
$old$  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',$old$,
$old$    'driver_cancellation', v_dc  -- 00726
  );$old$],
 ARRAY[$new$  v_expect          jsonb := NULL;  -- 00726
  v_redispatch      boolean := false; -- 00753
  v_previous_context text;$new$,
$new$  -- 00753: classify the supplied code under the ride lock, after the verdict comparison.
  v_redispatch := v_is_driver AND NOT v_is_customer
    AND v_ride.status IN ('accepted','driver_en_route','arrived_at_pickup')
    AND COALESCE(p_reason = ANY(ARRAY['too_far','accepted_by_mistake','cant_find_rider',
      'breakdown','safety','emergency','changed_plans','driver_delay','wrong_price','other']), false);
  IF v_redispatch THEN
    -- Required, not best effort: failure rolls back the release, independently of TG-64 logging.
    INSERT INTO public.ride_driver_exclusions(ride_id,driver_profile_id)
    VALUES(p_ride_id,v_ride.driver_id) ON CONFLICT DO NOTHING;
    v_previous_context := current_setting('app.driver_cancel_redispatch_ride',true);
    PERFORM set_config('app.driver_cancel_redispatch_ride',p_ride_id::text,true);
    BEGIN
      UPDATE public.rides SET
        status='searching', driver_id=NULL, accepted_at=NULL, driver_arrived_at=NULL,
        pickup_at=NULL, wait_time_minutes=0, wait_time_charge_cup=0,
        searching_seen_at=now(), last_dispatched_at=NULL, driver_redispatch_at=clock_timestamp(),
        canceled_at=NULL, canceled_by=NULL, cancellation_reason=NULL, cancellation_reason_code=NULL,
        driver_gps_status='healthy', driver_gps_unavailable_at=NULL,
        gps_override_requested_at=NULL, gps_override_confirmed_at=NULL, gps_check_distance_m=NULL,
        driver_custom_rate_cup=NULL, proximity_pickup_notified_at=NULL,
        scheduled_notified=CASE WHEN COALESCE(v_ride.is_scheduled,false)
          AND (v_ride.scheduled_at IS NULL OR v_ride.scheduled_at > now() + interval '10 minutes')
          THEN false ELSE scheduled_notified END
      WHERE id=p_ride_id;
      PERFORM set_config('app.driver_cancel_redispatch_ride',COALESCE(v_previous_context,''),true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.driver_cancel_redispatch_ride',COALESCE(v_previous_context,''),true);
      RAISE;
    END;
    -- Keep the accepted row for acceptance-rate history. A stale pending row cannot ring again.
    UPDATE public.ride_offers SET status='superseded',responded_at=now()
      WHERE ride_id=p_ride_id AND driver_profile_id=v_ride.driver_id AND status='pending';
    PERFORM public._reopen_ride_offers(p_ride_id,v_ride.driver_id);
    UPDATE public.dead_driver_releases SET reclaimed_at=now()
      WHERE ride_id=p_ride_id AND driver_profile_id=v_ride.driver_id AND reclaimed_at IS NULL;
  ELSE
  UPDATE rides SET
    status = 'canceled',
    canceled_at = now(),
    canceled_by = v_canceled_by,
    cancellation_reason = COALESCE(p_reason, cancellation_reason), cancellation_reason_code = CASE WHEN p_reason = ANY(ARRAY['changed_plans','driver_delay','wrong_price','other','no_show','passenger_gone','breakdown','safety','emergency','too_far','accepted_by_mistake','rider_asked','cant_find_rider']) THEN p_reason ELSE cancellation_reason_code END
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

  END IF;

$new$,
$new$  -- 00753: the original locked row still drives the rating and record above.
  IF v_redispatch THEN
    PERFORM public._support_ride_push('cancel_ride',p_ride_id,v_ride.customer_id,
      'Buscando otro conductor','Tu conductor canceló. Buscamos otro.','ride',
      jsonb_build_object('reason','driver_canceled_redispatch'));
    IF NOT COALESCE(v_ride.is_scheduled,false) OR v_ride.scheduled_at <= now() + interval '10 minutes' THEN
      BEGIN
        PERFORM public.dispatch_ride(p_ride_id);
      EXCEPTION WHEN OTHERS THEN
        PERFORM public.log_rpc_attempt('cancel_ride',v_caller_uid,p_ride_id,'dispatch_failed',
          jsonb_build_object('sqlstate',SQLSTATE,'error',SQLERRM));
      END;
    END IF;
  END IF;

  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',$new$,
$new$    'driver_cancellation', v_dc  -- 00726
  ) || CASE WHEN v_redispatch THEN jsonb_build_object('status','searching','redispatched',true)
            ELSE '{}'::jsonb END;$new$]);


DO $patch$
DECLARE
  r     record;
  v_def text;
  v_md5 text;
  i     integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.admin_offer_ride_to_driver(uuid,uuid)', 'bb359cab986b094fbc92888df330af6a', 'b4bbf3542f67842243038b95672f381f',
     ARRAY[$t$ AND withdrawn_at IS NOT NULL) THEN
    RETURN jsonb_build_object('error', 'driver_cargo_only');
$t$],
     ARRAY[$t$ AND withdrawn_at IS NOT NULL) THEN
    RETURN jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)  -- 00861
                                            THEN 'driver_cargo_only' ELSE 'vehicle_cannot_carry' END);
$t$])
  ) AS t(fn, before_md5, after_md5, old_text, new_text)
  LOOP
    IF to_regprocedure(r.fn) IS NULL THEN
      RAISE EXCEPTION '00861: % is missing', r.fn;
    END IF;
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    CONTINUE WHEN v_md5 <> r.before_md5;
    -- Without the carriage returns a copy pasted from Windows brings.
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    FOR i IN 1 .. array_length(r.old_text, 1) LOOP
      v_def := replace(v_def, replace(r.old_text[i], chr(13), ''), replace(r.new_text[i], chr(13), ''));
    END LOOP;
    EXECUTE v_def;
  END LOOP;
END $patch$;
