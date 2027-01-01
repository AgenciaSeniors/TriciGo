-- Live bodies read from production on 2027-01-01 (pg_get_functiondef, read only), as they are. scaffold.sql compares
-- their md5. The ten that 00873 changes are here, except _business_hold_open() and admin_set_business_pilot(), which come
-- from their migrations; and what its own functions call.
CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM users
    WHERE id = auth.uid()
      AND role = 'super_admin'
  );
$function$
;

CREATE OR REPLACE FUNCTION public.is_ops_staff()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- Admins, super admins and operators (00668). No JWT subject: false, with the early return of
  -- is_admin() (00592).
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin', 'operator');
END;
$function$
;

CREATE OR REPLACE FUNCTION public._ops_allow(p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_cur text := COALESCE(pg_catalog.current_setting('app.ops_targets', true), '');
BEGIN
  PERFORM pg_catalog.set_config('app.ops_targets',
    pg_catalog.concat_ws(',', NULLIF(v_cur, ''), pg_catalog.array_to_string(p_ids, ',')), true);
END
$function$
;

CREATE OR REPLACE FUNCTION public._support_ride_push(p_rpc text, p_ride_id uuid, p_user_id uuid, p_title text, p_body text, p_category text, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;
  BEGIN
    v_key := public.get_service_role_key();
    IF v_key IS NULL OR v_key = '' THEN
      RAISE WARNING '%: no service role key, no push for ride %', p_rpc, p_ride_id;
      PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_ride_id, 'push_failed',
        jsonb_build_object('user_id', p_user_id, 'error', 'no service role key'));
    ELSE
      PERFORM public.cron_http_post('support-ride-resolved',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object('user_id', p_user_id::text, 'title', p_title, 'body', p_body,
                                      'category', p_category,
                                      'data', COALESCE(p_data, '{}'::jsonb) || jsonb_build_object('ride_id', p_ride_id::text)));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '%: the push for ride % failed: % %', p_rpc, p_ride_id, SQLSTATE, SQLERRM;
    PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_ride_id, 'push_failed',
      jsonb_build_object('user_id', p_user_id, 'error', SQLERRM));
  END;
END;
$function$
;

CREATE OR REPLACE FUNCTION public._support_send(p_label text, p_user_ids uuid[], p_title text, p_body text, p_event text, p_ride_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key  text;
  v_data jsonb := jsonb_build_object('event', p_event);
BEGIN
  IF COALESCE(cardinality(p_user_ids), 0) = 0 THEN
    RETURN;
  END IF;
  IF p_ride_id IS NOT NULL THEN
    v_data := v_data || jsonb_build_object('ride_id', p_ride_id::text,
                                           'url', 'https://admin.tricigo.com/rides/' || p_ride_id::text || '/assist');
  END IF;

  v_key := public.get_service_role_key();
  IF v_key IS NULL OR v_key = '' THEN
    RAISE WARNING '_support_send: no service role key, the % push for ride % was not sent', p_label, p_ride_id;
    PERFORM public.log_rpc_attempt('_support_alert', auth.uid(), p_ride_id, 'alert_failed',
      jsonb_build_object('label', p_label, 'event', p_event, 'error', 'no service role key'));
    RETURN;
  END IF;

  PERFORM public.cron_http_post(
    p_label,
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
    body    := jsonb_build_object(
      'user_ids', to_jsonb(p_user_ids),
      'title', p_title, 'body', p_body, 'category', 'system',
      'data', v_data));
EXCEPTION WHEN OTHERS THEN
  -- A push never fails its caller (the rider's button, the cron, the switch).
  RAISE WARNING '_support_send failed for ride %: % %', p_ride_id, SQLSTATE, SQLERRM;
  PERFORM public.log_rpc_attempt('_support_alert', auth.uid(), p_ride_id, 'alert_failed',
    jsonb_build_object('label', p_label, 'event', p_event, 'error', SQLERRM));
END
$function$
;

CREATE OR REPLACE FUNCTION public._wait_charge_for(p_service_type text, p_arrived_at timestamp with time zone, p_pickup_at timestamp with time zone, OUT wait_minutes integer, OUT billable_minutes integer, OUT charge integer)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_svc public.service_type_configs%ROWTYPE;
  v_wait_seconds numeric;
  v_max_billable integer;
  v_band_rate integer;
  v_at_t time;
  v_at_dow int;
BEGIN
  IF p_arrived_at IS NULL OR p_pickup_at IS NULL THEN
    wait_minutes := 0; billable_minutes := 0; charge := 0;
    RETURN;
  END IF;
  SELECT * INTO v_svc FROM public.service_type_configs WHERE slug = p_service_type;
  v_wait_seconds := EXTRACT(EPOCH FROM (p_pickup_at - p_arrived_at));
  wait_minutes := GREATEST(0, FLOOR(v_wait_seconds / 60)::integer);
  billable_minutes := GREATEST(0, wait_minutes - COALESCE(v_svc.free_wait_minutes, 5));
  v_max_billable := GREATEST(0, public.get_platform_config_numeric('max_billable_wait_minutes', 20)::integer);
  billable_minutes := LEAST(billable_minutes, v_max_billable);

  -- 00502: the rate of the band the wait STARTED in (Havana time).
  BEGIN
    v_at_t   := (p_arrived_at AT TIME ZONE public.cuba_tz(p_arrived_at))::time;
    v_at_dow := EXTRACT(dow FROM (p_arrived_at AT TIME ZONE public.cuba_tz(p_arrived_at)))::int;
    SELECT pr.per_wait_minute_rate_cup INTO v_band_rate
    FROM public.pricing_rules pr
    WHERE pr.service_type = p_service_type
      AND pr.is_active = true
      AND pr.per_wait_minute_rate_cup IS NOT NULL
      AND (pr.time_window_start IS NULL OR pr.time_window_end IS NULL OR
           CASE WHEN pr.time_window_start <= pr.time_window_end
                THEN v_at_t >= pr.time_window_start AND v_at_t < pr.time_window_end
                ELSE v_at_t >= pr.time_window_start OR v_at_t < pr.time_window_end END)
      AND (pr.day_of_week IS NULL OR array_length(pr.day_of_week, 1) IS NULL
           OR v_at_dow = ANY(pr.day_of_week))
    ORDER BY (CASE WHEN COALESCE(array_length(pr.day_of_week, 1), 0) > 0 THEN 0 ELSE 2 END)
           + (CASE WHEN pr.time_window_start IS NOT NULL AND pr.time_window_end IS NOT NULL THEN 0 ELSE 1 END),
             COALESCE(pr.derived_from, pr.id)  -- 00780
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_band_rate := NULL;
  END;

  charge := billable_minutes * COALESCE(v_band_rate, v_svc.per_wait_minute_rate_cup, 0);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid      uuid;
  v_ride            rides%ROWTYPE;
  v_is_customer     boolean := false;
  v_is_driver       boolean := false;
  v_canceled_by     uuid;
  v_window_s        integer := 120;
  v_active          boolean := false;
  v_within_grace    boolean := false;
  v_eligible        boolean := false;
  v_count_24h       integer := 0;
  v_rating_value    numeric := NULL;
  v_is_grace        boolean := true;
  v_stars_before    numeric := NULL;
  v_stars_after     numeric := NULL;
  v_assess          jsonb := NULL;  -- 00726
  v_reason_exempt   boolean;        -- 00726
  v_dc              jsonb := NULL;  -- 00726
  v_expect          jsonb := NULL;  -- 00726
  v_redispatch      boolean := false; -- 00753
  v_previous_context text;
BEGIN
  -- 00726: the consequence the driver's sheet showed, set by driver_cancel_ride (a client cannot set
  -- app.* through PostgREST). Read once and cleared, so it never reaches another call.
  v_expect := NULLIF(current_setting('app.driver_cancel_expect', true), '')::jsonb;
  PERFORM set_config('app.driver_cancel_expect', '', true);

  v_caller_uid := auth.uid();
  IF v_caller_uid IS NULL THEN
    PERFORM log_rpc_attempt('cancel_ride', NULL, p_ride_id, 'unauthenticated', NULL);
    RETURN jsonb_build_object('error','unauthenticated');
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_not_found', NULL);
    RETURN jsonb_build_object('error','ride_not_found');
  END IF;

  IF v_ride.status IN ('completed','canceled') THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_already_closed', jsonb_build_object('status', v_ride.status));
    RETURN jsonb_build_object('error','ride_already_closed','status',v_ride.status);
  END IF;

  v_is_customer := (v_ride.customer_id = v_caller_uid);
  IF v_ride.driver_id IS NOT NULL THEN
    v_is_driver := EXISTS (
      SELECT 1 FROM driver_profiles WHERE id = v_ride.driver_id AND user_id = v_caller_uid
    );
  END IF;

  IF NOT v_is_customer AND NOT v_is_driver THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'unauthorized', NULL);
    RETURN jsonb_build_object('error','unauthorized');
  END IF;

  v_canceled_by := v_caller_uid;

  -- 00726: the driver's verdict is read before the UPDATE (the trail proof reads the live status).
  -- A failure here never stops the cancellation: it is logged and the ride cancels as before 00726.
  IF v_is_driver AND NOT v_is_customer THEN
    BEGIN
      v_assess := public._driver_cancellation_assess(v_ride, p_reason);
    EXCEPTION WHEN OTHERS THEN
      v_assess := NULL;
      PERFORM log_rpc_attempt('driver_cancellation', v_caller_uid, p_ride_id, 'assess_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  -- 00726: the driver confirmed the consequence the sheet showed. It must be the verdict applied now,
  -- by the server's clock and under the ride lock; when it changed (the grace ended, the no-show wait
  -- passed, another pause began) nothing is cancelled and the app asks again. Without a verdict
  -- (v_assess NULL: the assessment failed) there is nothing to compare: the ride cancels as before
  -- 00726, with no pause, never harsher than what was shown.
  IF v_expect IS NOT NULL AND v_assess IS NOT NULL
     AND ((v_expect->>'kind') IS DISTINCT FROM (v_assess->>'kind')
          OR COALESCE((v_expect->>'pause_minutes')::int, 0) <> COALESCE((v_assess->>'pause_minutes')::int, 0)) THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'verdict_changed',
      jsonb_build_object('expected', v_expect, 'kind', v_assess->>'kind',
                         'pause_minutes', COALESCE((v_assess->>'pause_minutes')::int, 0)));
    RETURN jsonb_build_object('error', 'verdict_changed', 'kind', v_assess->>'kind',
                              'pause_minutes', COALESCE((v_assess->>'pause_minutes')::int, 0));
  END IF;

  -- 00753: classify the supplied code under the ride lock, after the verdict comparison.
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

  SELECT COALESCE(free_cancel_window_s, 120) INTO v_window_s
    FROM cancellation_fee_configs
   WHERE service_type = v_ride.service_type AND is_active = true;
  IF v_window_s IS NULL THEN v_window_s := 120; END IF;

  v_active := v_ride.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress');
  v_within_grace := (v_ride.accepted_at IS NOT NULL
                     AND EXTRACT(EPOCH FROM (now() - v_ride.accepted_at)) <= v_window_s);
  -- A driver cancelling for passenger no-show is NOT penalized.
  -- 00726: for a driver the exemption is the server's verdict: a no-show counts as one only when the
  -- driver arrived, waited and was near the pickup.
  IF v_assess IS NOT NULL THEN
    v_reason_exempt := COALESCE((v_assess->>'reason_exempt')::boolean, false);
  ELSE
    v_reason_exempt := COALESCE(p_reason, '') = ANY(ARRAY['no_show','passenger_no_show','passenger_gone','breakdown','safety','emergency']);
  END IF;
  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt;

  IF v_is_driver THEN
    SELECT rating_avg INTO v_stars_before FROM driver_profiles WHERE user_id = v_canceled_by;
  ELSE
    SELECT rating_avg INTO v_stars_before FROM customer_profiles WHERE user_id = v_canceled_by;
  END IF;
  v_stars_after := v_stars_before;

  IF v_eligible THEN
    SELECT COUNT(*) INTO v_count_24h
      FROM cancellation_rating_events
     WHERE user_id = v_canceled_by
       AND created_at > now() - INTERVAL '24 hours';

    v_rating_value := CASE
      WHEN v_count_24h = 0 THEN NULL
      WHEN v_count_24h = 1 THEN get_platform_config_numeric('cancel_rating_value_second', 3.0)
      ELSE                        get_platform_config_numeric('cancel_rating_value_third', 2.0)
    END;
    v_is_grace := (v_rating_value IS NULL);

    INSERT INTO cancellation_rating_events (user_id, ride_id, rating_value, role_at_event, reason)
    VALUES (
      v_canceled_by, p_ride_id, v_rating_value,
      CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      COALESCE(p_reason, 'late_cancellation')
    )
    ON CONFLICT (user_id, ride_id) WHERE ride_id IS NOT NULL DO NOTHING;

    PERFORM set_config('app.trusted_cancel_update', '1', true);
    UPDATE users
       SET cancellation_count = COALESCE(cancellation_count, 0) + 1,
           last_cancellation_at = now()
     WHERE id = v_canceled_by;
    PERFORM set_config('app.trusted_cancel_update', 'off', true);

    IF v_is_driver THEN
      SELECT rating_avg INTO v_stars_after FROM driver_profiles WHERE user_id = v_canceled_by;
    ELSE
      SELECT rating_avg INTO v_stars_after FROM customer_profiles WHERE user_id = v_canceled_by;
    END IF;
  ELSE
    v_is_grace := true;
  END IF;

  -- 00726: the driver's cancellation, and the pause of offers when it counts.
  IF v_assess IS NOT NULL THEN
    BEGIN
      v_dc := public._driver_cancellation_record(v_ride, p_reason, v_assess);
    EXCEPTION WHEN OTHERS THEN
      v_dc := NULL;
      PERFORM log_rpc_attempt('driver_cancellation', v_caller_uid, p_ride_id, 'record_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  -- 00753: the original locked row still drives the rating and record above.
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

  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',
    jsonb_build_object(
      'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      'eligible', v_eligible,
      'is_grace', v_is_grace,
      'rating_value', v_rating_value,
      'cancel_count_24h', v_count_24h,
      'stars_before', v_stars_before,
      'stars_after', v_stars_after
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'canceled_by', v_canceled_by,
    'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
    'fee_cup', 0,
    'fee_trc', 0,
    'fee_reason', CASE WHEN v_eligible AND NOT v_is_grace THEN 'rating_penalty' ELSE 'free_cancel' END,
    'penalty_amount', 0,
    'is_blocked', false,
    'rating_penalized', (v_eligible AND v_rating_value IS NOT NULL),
    'is_grace', v_is_grace,
    'cancel_count_24h', v_count_24h,
    'rating_value', v_rating_value,
    'stars_before', v_stars_before,
    'stars_after', v_stars_after,
    'driver_cancellation', v_dc  -- 00726
  ) || CASE WHEN v_redispatch THEN jsonb_build_object('status','searching','redispatched',true)
            ELSE '{}'::jsonb END;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_own text;  -- 00683: the ownership guard
  v_admin uuid := auth.uid();
  v_ride  rides%ROWTYPE;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ride_not_found');
  END IF;

  IF v_ride.status IN ('completed', 'canceled') THEN
    RETURN jsonb_build_object('error', 'ride_already_closed', 'status', v_ride.status);
  END IF;

  -- 00671: nobody cancels, as support, a ride they ride in or drive.
  IF v_admin = v_ride.customer_id
     OR v_admin = (SELECT dp.user_id FROM driver_profiles dp WHERE dp.id = v_ride.driver_id) THEN
    RETURN jsonb_build_object('error', 'self_ride');
  END IF;
  -- 00683: one owner per ride. With no owner the caller becomes it; another owner refuses.
  v_own := public._assist_claim_or_refuse(p_ride_id);
  IF v_own IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_own);
  END IF;
  PERFORM public._ops_allow(ARRAY[p_ride_id]);

  UPDATE rides SET
    status              = 'canceled',
    canceled_at         = now(),
    canceled_by         = v_admin,
    cancellation_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'admin_cancel')
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
  WHERE ride_id = p_ride_id AND status = 'pending';

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  VALUES (
    v_admin, 'cancel_ride', 'ride', p_ride_id::text,
    jsonb_build_object('status', v_ride.status),
    jsonb_build_object('status', 'canceled'),
    p_reason
  );

  RETURN jsonb_build_object(
    'success',         true,
    'ride_id',         p_ride_id,
    'previous_status', v_ride.status
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.validate_delivery_otp(p_ride_id uuid, p_otp text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_stored_otp text; v_driver_user uuid; v_allowed boolean;
BEGIN
  SELECT dd.delivery_otp, dp.user_id INTO v_stored_otp, v_driver_user
  FROM rides r
  LEFT JOIN delivery_details dd ON dd.ride_id = r.id
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id AND r.ride_mode = 'cargo' LIMIT 1;

  IF v_driver_user IS NULL OR v_driver_user <> auth.uid() THEN
    IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.role IN ('admin','super_admin')) THEN
      RETURN jsonb_build_object('success', false, 'error', 'forbidden');
    END IF;
  END IF;

  SELECT allowed INTO v_allowed FROM check_rate_limit('delivery_otp:' || p_ride_id::text, 5, 600);
  IF NOT COALESCE(v_allowed, true) THEN
    RETURN jsonb_build_object('success', false, 'error', 'too_many_attempts');
  END IF;

  IF v_stored_otp IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'no_otp_set'); END IF;
  IF v_stored_otp <> p_otp THEN RETURN jsonb_build_object('success', false, 'error', 'invalid_otp'); END IF;

  PERFORM set_config('app.trusted_delivery_update', '1', true);
  UPDATE delivery_details SET delivery_otp_validated_at = NOW() WHERE ride_id = p_ride_id;
  RETURN jsonb_build_object('success', true);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.tg_rides_require_delivery_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF is_admin() THEN RETURN NEW; END IF;

  -- 00720 (TG-9 point 9): the driver starts a delivery only with the pickup
  -- photo. Support, cron and the service role are not the driver: unchanged.
  IF NEW.ride_mode = 'cargo'
     AND NEW.status::text = 'in_progress'
     AND OLD.status::text IS DISTINCT FROM 'in_progress'
     AND auth.uid() IS NOT NULL
     AND auth.uid() = (SELECT dp.user_id FROM driver_profiles dp WHERE dp.id = NEW.driver_id)
     AND NOT EXISTS (
       SELECT 1 FROM delivery_details dd
       WHERE dd.ride_id = NEW.id AND dd.pickup_photo_url IS NOT NULL
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Toma la foto del paquete antes de empezar el envío.',
      DETAIL = 'pickup_photo_required';
  END IF;
  IF NEW.ride_mode = 'cargo'
     AND NEW.status::text = 'completed'
     AND OLD.status::text IS DISTINCT FROM 'completed' THEN
    IF NOT EXISTS (
      SELECT 1 FROM delivery_details dd
      WHERE dd.ride_id = NEW.id
        AND dd.delivery_otp_validated_at IS NOT NULL
        AND dd.delivery_photo_url IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'cargo_delivery_proof_required: recipient OTP and delivery photo are required to complete a cargo ride';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.tg_rides_service_type_active()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  -- 00816: only the insert. A ride already requested goes on when its service is turned off.
  IF EXISTS (SELECT 1 FROM public.service_type_configs s
             WHERE s.slug = NEW.service_type AND NOT s.is_active) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Este servicio no está disponible en este momento. Elige otro.',
      DETAIL  = 'service_type_inactive';
  END IF;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.tg_redispatch_searching_on_ride_freed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  PERFORM dispatch_searching_rides_for_driver(NEW.driver_id);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.notify_ride_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_recipient_id UUID;
  v_title TEXT;
  v_body TEXT;
  v_payload JSONB;
  v_service_key TEXT;
  v_headers JSONB;
  v_data JSONB;
  v_is_delivery BOOLEAN;
BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  -- 00699: the "completed" pushes go out when the transaction commits, from the deferred
  -- trigger trg_push_ride_completed (the one that passes an argument), with the ride as it ends
  -- the transaction: complete_ride_and_pay turns a TriciCoin ride the wallet does not cover into
  -- mixed after it completes it (00637), and the push names the payment method.
  IF NEW.status = 'completed' THEN
    IF TG_NARGS = 0 THEN
      RETURN NEW;
    END IF;
    SELECT * INTO NEW FROM public.rides WHERE id = NEW.id;
    IF NOT FOUND OR NEW.status IS DISTINCT FROM 'completed' THEN
      RETURN NEW;
    END IF;
  END IF;
  -- 00702: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
  v_is_delivery := COALESCE(NEW.ride_mode, '') = 'cargo';
  v_data := jsonb_build_object(
    'type', 'ride',
    'ride_id', NEW.id::text,
    'status', NEW.status::text
  );

  CASE NEW.status
    WHEN 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor asignado';
      v_body := 'Un conductor aceptó tu viaje';

    WHEN 'driver_en_route' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor en camino';
      v_body := 'Tu conductor va en camino';

    WHEN 'arrived_at_pickup' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor llegó';
      v_body := 'Tu conductor está en el punto de recogida';

    WHEN 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete va en camino' ELSE 'Viaje iniciado' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor recogió tu paquete y va al destino' ELSE 'Tu viaje ha comenzado' END;

    WHEN 'arrived_at_destination' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete llegó al destino' ELSE 'Llegaste a tu destino' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor está entregando tu paquete' ELSE 'Tu conductor ha llegado al punto de destino' END;

    WHEN 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Paquete entregado' ELSE 'Viaje completado' END;
      IF NEW.final_fare_cup IS NOT NULL AND NEW.final_fare_cup > 0 THEN
        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TriciCoin"):
        -- comma thousands, no dollar sign.
        -- 00815: on a ride paid with the wallet the unit is called TriciCoin, never TRC (TG-469).
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TriciCoin' ELSE ' CUP' END
          || CASE WHEN v_is_delivery THEN '. ¡Gracias por enviar con TriciGo!' ELSE '. ¡Gracias por viajar con TriciGo!' END;
        v_data := v_data || jsonb_build_object(
          'final_fare_cup', NEW.final_fare_cup,
          'payment_method', COALESCE(NEW.payment_method, 'cash')
        );
      ELSE
        v_body := CASE WHEN v_is_delivery THEN 'Tu paquete fue entregado. ¡Gracias!' ELSE 'Tu viaje ha terminado. ¡Gracias!' END;
      END IF;

    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id);
          v_title := 'Viaje cancelado';
          v_body := 'El pasajero canceló el viaje';
        ELSE
          RETURN NEW;
        END IF;
      ELSE
        -- 00739: notify_scheduled_ride_riders tells this one, with the reason.
        IF NEW.is_scheduled AND NEW.driver_id IS NULL AND NEW.cancellation_reason = 'searching_abandoned' THEN
          RETURN NEW;
        END IF;
        v_recipient_id := NEW.customer_id;
        v_title := 'Viaje cancelado';
        v_body := 'Tu viaje fue cancelado';
        -- 00855: nobody canceled this one: the company stopped paying (TG-492).
        IF NEW.cancellation_reason = 'company_no_longer_pays' THEN
          v_title := CASE WHEN v_is_delivery THEN 'Envío cancelado' ELSE 'Viaje cancelado' END;
          v_body := public._company_stopped_paying_text(NEW);
        END IF;
      END IF;

    ELSE
      RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  v_payload := jsonb_build_object(
    'user_id',  v_recipient_id::text,
    'title',    v_title,
    'body',     v_body,
    'category', 'ride',
    'data',     v_data
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := v_payload
  );

  IF NEW.status = 'completed' AND NEW.driver_id IS NOT NULL THEN
    PERFORM net.http_post(
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := v_headers,
      body    := jsonb_build_object(
        'user_id',  get_driver_user_id(NEW.driver_id)::text,
        'title',    'Viaje completado',
        'body',     'Viaje completado. ¡Revisa tus ganancias!',
        'category', 'ride',
        'data', jsonb_build_object(
          'type',    'ride',
          'ride_id', NEW.id::text,
          'status', 'completed'
        )
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_ride_status_change] exception for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.notify_ride_status_sms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_recipient_id UUID; v_phone TEXT; v_sms_enabled BOOLEAN;
  v_body TEXT; v_event_type TEXT; v_payload JSONB;
  v_service_key TEXT; v_headers JSONB;
BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  -- 00819: with their accents; an SMS goes out in UCS-2 anyway (70 characters in one part), so they cost nothing.
  CASE NEW.status
    WHEN 'accepted' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Un conductor aceptó tu viaje.'; v_event_type := 'accepted';
    WHEN 'arrived_at_pickup' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu conductor llegó al punto de recogida.'; v_event_type := 'arrived_at_pickup';
    -- 00704: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
    WHEN 'completed' THEN v_recipient_id := NEW.customer_id; v_body := CASE WHEN COALESCE(NEW.ride_mode, '') = 'cargo' THEN 'TriciGo: Tu paquete fue entregado. ¡Gracias!' ELSE 'TriciGo: Viaje completado. ¡Gracias!' END; v_event_type := 'completed';
    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id); v_body := 'TriciGo: El pasajero canceló el viaje.'; v_event_type := 'canceled_by_rider';
        ELSE RETURN NEW; END IF;
      ELSE
        v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu viaje fue cancelado.'; v_event_type := 'canceled_by_driver';
        -- 00855: nobody canceled this one. Two parts at most, as the texts of 00819 (134 characters in UCS-2).
        IF NEW.cancellation_reason = 'company_no_longer_pays' THEN
          v_body := 'TriciGo: ' || public._company_stopped_paying_text(NEW);
          v_event_type := 'company_stopped_paying';
        END IF;
      END IF;
    ELSE RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
  SELECT phone, sms_notifications_enabled INTO v_phone, v_sms_enabled FROM users WHERE id = v_recipient_id;
  IF v_phone IS NULL OR NOT v_sms_enabled THEN RETURN NEW; END IF;
  IF NOT can_send_sms(v_recipient_id) THEN RETURN NEW; END IF;
  -- 00743: at most 20 of these SMS a day go outside Cuba, all accounts together (TG-130).
  IF NOT public._sms_abroad_allowed('ride_status', v_phone, v_recipient_id, NEW.id, v_event_type) THEN RETURN NEW; END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;

  v_headers := jsonb_build_object('Content-Type','application/json','apikey',v_service_key,'Authorization','Bearer '||v_service_key);
  v_payload := jsonb_build_object('user_id',v_recipient_id::text,'phone',v_phone,'body',v_body,'ride_id',NEW.id::text,'event_type',v_event_type);

  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
    headers := v_headers, body := v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.send_delivery_receipt_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_customer_email TEXT; v_customer_name TEXT; v_driver_name TEXT;
  v_dd RECORD; v_payload JSONB; v_service_key TEXT; v_headers JSONB;
BEGIN
  IF NEW.ride_mode <> 'cargo' OR NEW.status <> 'completed' OR OLD.status = 'completed' THEN RETURN NEW; END IF;
  SELECT public._user_mailable_email(u.id), u.full_name INTO v_customer_email, v_customer_name FROM users u WHERE u.id = NEW.customer_id LIMIT 1;
  IF v_customer_email IS NULL OR v_customer_email = '' THEN RETURN NEW; END IF;
  IF NEW.driver_id IS NOT NULL THEN
    SELECT u.full_name INTO v_driver_name
    FROM driver_profiles dp JOIN users u ON u.id = dp.user_id
    WHERE dp.id = NEW.driver_id LIMIT 1;
  END IF;
  SELECT recipient_name, package_category::text AS package_category,
    delivery_photo_url, delivery_otp_validated_at
  INTO v_dd FROM delivery_details WHERE ride_id = NEW.id LIMIT 1;
  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;
  v_payload := jsonb_build_object(
    'template', 'delivery_receipt_customer',
    'recipient_email', v_customer_email,
    'subject', 'Tu envío llegó — recibo TriciGo',
    'data', jsonb_build_object(
      'completed_at', NEW.completed_at,
      'pickup_address', NEW.pickup_address,
      'dropoff_address', NEW.dropoff_address,
      'driver_name', COALESCE(v_driver_name, ''),
      'recipient_name', COALESCE(v_dd.recipient_name, ''),
      'package_category', COALESCE(v_dd.package_category, ''),
      'delivery_photo_url', v_dd.delivery_photo_url,
      'delivery_otp_validated_at', v_dd.delivery_otp_validated_at,
      'final_fare', COALESCE(NEW.final_fare_cup, NEW.estimated_fare_cup, 0)
    )
  );
  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey', v_service_key
  );
  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
    headers := v_headers, body := v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END;
$function$
;
