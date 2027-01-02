-- Input bodies before the relevant 00739, 00753 and 00861 patches.
-- The scaffold executes those original patches below, then the real 00821 on the assignment.
SET check_function_bodies=off;
CREATE OR REPLACE FUNCTION public.activate_scheduled_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride RECORD;
  v_activated INTEGER := 0;
BEGIN
  FOR v_ride IN
    SELECT r.id
    FROM rides r
    WHERE r.is_scheduled = true
      AND r.scheduled_notified = false
      AND r.status = 'searching'
      AND r.scheduled_at IS NOT NULL
      AND r.scheduled_at <= NOW() + interval '10 minutes'
      AND r.scheduled_at >  NOW() - interval '15 minutes'
  LOOP
    BEGIN
      UPDATE rides SET scheduled_notified = true WHERE id = v_ride.id;
      PERFORM dispatch_ride(v_ride.id);
      v_activated := v_activated + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'activate_scheduled_rides: ride % no activado (%) — queda pending, reintenta', v_ride.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_activated;
END;
$function$;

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

  UPDATE rides SET
    status = 'canceled',
    canceled_at = now(),
    canceled_by = v_canceled_by,
    cancellation_reason = COALESCE(p_reason, cancellation_reason), cancellation_reason_code = CASE WHEN p_reason = ANY(ARRAY['changed_plans','driver_delay','wrong_price','other','no_show','passenger_gone','breakdown','safety','emergency','too_far','accepted_by_mistake','rider_asked','cant_find_rider']) THEN p_reason ELSE cancellation_reason_code END
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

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
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_offer_ride_to_driver(p_ride_id uuid, p_driver_profile_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_own text;  -- 00683: the ownership guard
  v_admin           uuid := auth.uid();
  v_ride            public.rides%ROWTYPE;
  v_dp              public.driver_profiles%ROWTYPE;
  v_offer           public.ride_offers%ROWTYPE;
  v_expires         timestamptz;
  v_dist            double precision;
  v_mode            text;
  v_fleet_required  boolean := false;
  v_driver_in_fleet boolean := false;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ride_not_found');
  END IF;
  IF v_ride.status <> 'searching' THEN
    RETURN jsonb_build_object('error', 'ride_not_searching', 'status', v_ride.status);
  END IF;
  -- Not before its time: a driver who accepts a ride hours early is cancelled by
  -- stale_pre_pickup (00282). The predicate of on_ride_insert_dispatch.
  IF COALESCE(v_ride.is_scheduled, false) AND v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now()
     AND NOT public._ride_search_open(v_ride)
     AND (now() < public._ride_support_from(v_ride)  -- 00739: with no margin, only once the search opened
          OR public.get_platform_config_numeric('scheduled_support_early_min', 120) <= 0) THEN
    RETURN jsonb_build_object('error', 'scheduled_not_due', 'scheduled_at', v_ride.scheduled_at,
                              'support_from', public._ride_support_from(v_ride));  -- 00739
  END IF;
  -- 00739: taken before its search opens, the ride holds the rider's slot; not while they are on another ride.
  IF NOT public._ride_search_open(v_ride) AND public._rider_has_other_active_ride(v_ride) THEN
    RETURN jsonb_build_object('error', 'rider_busy');
  END IF;

  SELECT * INTO v_dp FROM public.driver_profiles WHERE id = p_driver_profile_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'driver_not_found');
  END IF;
  -- 00671: nobody assists a ride they ride in, or offers a ride to themselves.
  IF v_admin = v_ride.customer_id OR v_admin = v_dp.user_id THEN
    RETURN jsonb_build_object('error', 'self_ride');
  END IF;
  -- 00683: one owner per ride. With no owner the caller becomes it; another owner refuses.
  v_own := public._assist_claim_or_refuse(p_ride_id);
  IF v_own IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_own);
  END IF;
  -- 00753: support cannot revive a driver who canceled this same ride.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=p_ride_id AND x.driver_profile_id=v_dp.id) THEN
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;
  IF v_dp.status <> 'approved' THEN
    RETURN jsonb_build_object('error', 'driver_not_approved', 'driver_status', v_dp.status);
  END IF;
  IF NOT COALESCE((SELECT u.is_active FROM public.users u WHERE u.id = v_dp.user_id), false) THEN
    RETURN jsonb_build_object('error', 'driver_inactive');
  END IF;
  IF NOT public._driver_can_serve_ride(v_dp.id, v_ride.service_type,
                                        v_ride.ride_mode = 'cargo' OR v_ride.service_type = 'mensajeria') THEN
    -- 00781: say when the reason is "Solo mensajería".
    RETURN jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)
                                            THEN 'driver_cargo_only' ELSE 'wrong_vehicle_type' END);
  END IF;
  -- 00781: the vehicle he works with now carries this package, as dispatch checks an offer.
  IF NOT public._chosen_vehicle_carries(v_ride, v_dp.id) THEN
    RETURN jsonb_build_object('error', 'vehicle_cannot_carry');
  END IF;
  IF public._users_blocked(v_ride.customer_id, v_dp.user_id) THEN
    RETURN jsonb_build_object('error', 'blocked');
  END IF;

  -- Fleet gate, as accept_ride_v2 (00337): the driver could not accept it anyway.
  IF v_ride.corporate_account_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.corporate_accounts ca
      WHERE ca.id = v_ride.corporate_account_id
        AND ca.is_fleet_owner = true
        AND EXISTS (
          SELECT 1 FROM public.fleet_members fm
          JOIN public.driver_fleets df ON df.id = fm.fleet_id
          WHERE df.corporate_account_id = ca.id
            AND fm.status = 'active'
            AND fm.driver_id IS NOT NULL)
    ) INTO v_fleet_required;
    IF v_fleet_required THEN
      SELECT EXISTS (
        SELECT 1 FROM public.fleet_members fm
        JOIN public.driver_fleets df ON df.id = fm.fleet_id
        WHERE df.corporate_account_id = v_ride.corporate_account_id
          AND fm.driver_id = v_dp.user_id
          AND fm.status = 'active'
      ) INTO v_driver_in_fleet;
      IF NOT v_driver_in_fleet THEN
        RETURN jsonb_build_object('error', 'not_in_fleet');
      END IF;
    END IF;
  END IF;

  v_expires := now() + make_interval(secs => GREATEST(30, public.get_platform_config_numeric('support_offer_ttl_s', 120)::int));
  v_dist := ST_Distance(v_dp.current_location, v_ride.pickup_location);

  SELECT * INTO v_offer FROM public.ride_offers
   WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_profile_id
   FOR UPDATE;

  -- The driver already accepted this ride once (it went back to searching, 00542). Moving that
  -- row off 'accepted' would lower their acceptance_rate for good (00555); "Asignar directo"
  -- gives them the ride instead.
  IF FOUND AND v_offer.status = 'accepted' THEN
    RETURN jsonb_build_object('error', 'offer_already_accepted');
  END IF;

  IF v_offer.id IS NULL THEN
    -- trg_notify_driver_new_offer pushes it like any dispatched offer.
    INSERT INTO public.ride_offers (ride_id, driver_profile_id, distance_m, expires_at)
    VALUES (p_ride_id, p_driver_profile_id, v_dist, v_expires);
    v_mode := 'created';
  ELSIF v_offer.status = 'pending' AND v_offer.expires_at > now() THEN
    -- Already on the driver's screen: give it the support TTL, without a second push.
    UPDATE public.ride_offers SET expires_at = GREATEST(expires_at, v_expires) WHERE id = v_offer.id;
    v_mode := 'extended';
  ELSE
    -- Re-armed through 'expired', so trg_notify_driver_reoffer (expired -> pending) pushes it.
    IF v_offer.status <> 'expired' THEN
      UPDATE public.ride_offers SET status = 'expired' WHERE id = v_offer.id;
    END IF;
    UPDATE public.ride_offers
       SET status = 'pending', expires_at = v_expires, distance_m = v_dist, responded_at = NULL
     WHERE id = v_offer.id;
    v_mode := 'rearmed';
  END IF;

  -- 00781: the driver turned on "Solo mensajería" meanwhile and the offer was taken back.
  IF EXISTS (SELECT 1 FROM public.ride_offers
              WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_profile_id AND withdrawn_at IS NOT NULL) THEN
    RETURN jsonb_build_object('error', 'driver_cargo_only');
  END IF;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
  VALUES (v_admin, 'support_offer_ride', 'ride', p_ride_id::text,
          CASE WHEN v_offer.id IS NULL THEN NULL ELSE jsonb_build_object('offer_status', v_offer.status) END,
          jsonb_build_object('driver_profile_id', p_driver_profile_id, 'mode', v_mode, 'expires_at', v_expires));

  RETURN jsonb_build_object('success', true, 'mode', v_mode, 'expires_at', v_expires);
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_scheduled_ride_riders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  c_max_attempts CONSTANT smallint := 3;
  v_key     text;
  v_rec     record;
  v_at      timestamp;
  v_hour    text;
  v_title   text;
  v_body    text;
  v_request bigint;
  v_written integer := 0;
  v_sent    integer := 0;
  v_failed  integer := 0;
  v_error   text;
BEGIN
  -- 1. The notice, in the rider's inbox.
  FOR v_rec IN
    SELECT r.id, r.customer_id, r.scheduled_at, COALESCE(r.scheduled_notified, false) AS searched, k.kind
      FROM rides r
      CROSS JOIN LATERAL (SELECT CASE WHEN r.status = 'searching' THEN 'late' ELSE 'canceled' END AS kind) k
     WHERE r.is_scheduled
       AND r.driver_id IS NULL
       AND r.customer_id IS NOT NULL
       AND r.scheduled_at <= now()
       AND r.scheduled_at > now() - interval '6 hours'
       -- "Still looking" only after looking for a while: the search may open at the hour itself.
       AND ((r.status = 'searching' AND public._ride_search_started_at(r) <= now() - interval '5 minutes')
            OR (r.status = 'canceled' AND r.cancellation_reason = 'searching_abandoned'
                AND r.canceled_at > now() - interval '1 hour'))
       AND NOT EXISTS (SELECT 1 FROM scheduled_ride_notices n WHERE n.ride_id = r.id AND n.kind = k.kind)
     ORDER BY r.scheduled_at, r.id
     LIMIT 50
  LOOP
    BEGIN
      v_at   := v_rec.scheduled_at AT TIME ZONE public.cuba_tz(v_rec.scheduled_at);
      v_hour := to_char(v_at, 'FMHH12:MI') || CASE WHEN extract(hour FROM v_at) < 12 THEN ' a. m.' ELSE ' p. m.' END;
      IF v_rec.kind = 'late' THEN
        v_title := 'Todavía buscamos conductor';
        v_body  := 'Tu viaje de las ' || v_hour || ' aún no tiene conductor. Seguimos buscando unos minutos más. '
                   || 'Puedes cancelarlo gratis.';
      ELSIF v_rec.searched THEN
        v_title := 'No encontramos conductor';
        v_body  := 'Cancelamos tu viaje de las ' || v_hour || ' porque ningún conductor lo tomó a tiempo. '
                   || 'Puedes pedirlo de nuevo.';
      ELSE
        -- The search never opened: the rider was on another ride the whole time.
        v_title := 'Cancelamos tu viaje programado';
        v_body  := 'A las ' || v_hour || ' tenías otro viaje en curso, así que no buscamos conductor. '
                   || 'Puedes pedirlo de nuevo.';
      END IF;

      INSERT INTO scheduled_ride_notices (ride_id, kind, user_id, title, body)
      VALUES (v_rec.id, v_rec.kind, v_rec.customer_id, v_title, v_body)
      ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;  -- another run wrote it
      INSERT INTO notifications (user_id, type, title, body, data)
      VALUES (v_rec.customer_id, 'ride', v_title, v_body,
              jsonb_build_object('type', 'ride', 'ride_id', v_rec.id::text, 'event', 'scheduled_' || v_rec.kind));
      v_written := v_written + 1;
    EXCEPTION WHEN OTHERS THEN
      -- This ride only: both rows are undone and the next run tries again.
      v_failed := v_failed + 1;
      v_error  := 'ride ' || v_rec.id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[scheduled_notice] not written, %', v_error;
    END;
  END LOOP;

  -- 2. The push. cron_http_post only queues a request, so a notice is settled by what it answered:
  -- a 2xx, unless every phone refused the push; too old or too many tries; or a ride that moved on.
  UPDATE scheduled_ride_notices n SET settled_at = now()
   WHERE n.settled_at IS NULL
     AND (n.created_at < now() - interval '15 minutes'
          OR (n.attempts >= c_max_attempts AND n.tried_at <= now() - interval '1 minute')
          OR EXISTS (SELECT 1 FROM net._http_response h
                      WHERE h.id = n.request_id AND h.status_code BETWEEN 200 AND 299
                        AND COALESCE(h.content, '') !~ '"sent":0,"failed":[1-9]')
          OR (n.kind = 'late' AND NOT EXISTS (SELECT 1 FROM rides r
                                               WHERE r.id = n.ride_id AND r.status = 'searching')));

  FOR v_rec IN
    SELECT n.ride_id, n.kind, n.user_id, n.title, n.body
      FROM scheduled_ride_notices n
     WHERE n.settled_at IS NULL
       AND n.attempts < c_max_attempts
       AND (n.request_id IS NULL
            OR n.tried_at <= now() - interval '1 minute'
            OR EXISTS (SELECT 1 FROM net._http_response h WHERE h.id = n.request_id))
     ORDER BY n.created_at, n.ride_id
     LIMIT 50
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      v_key := COALESCE(v_key, get_service_role_key());
      IF COALESCE(v_key, '') = '' THEN
        RAISE EXCEPTION 'no service role key in the vault';
      END IF;
      v_request := cron_http_post('scheduled-ride-notice',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object(
                     'user_id', v_rec.user_id::text,
                     'title', v_rec.title,
                     'body', v_rec.body,
                     'category', 'ride',
                     'push_only', true,
                     'data', jsonb_build_object('type', 'ride', 'ride_id', v_rec.ride_id::text,
                                                'event', 'scheduled_' || v_rec.kind)));
      UPDATE scheduled_ride_notices SET attempts = attempts + 1, request_id = v_request, tried_at = now()
       WHERE ride_id = v_rec.ride_id AND kind = v_rec.kind;
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_error  := 'ride ' || v_rec.ride_id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[scheduled_notice] push not queued, %', v_error;
    END;
  END LOOP;

  -- Nothing worked: fail the run, so check_cron_sql_failures reports it. Never in a run that wrote a
  -- notice, because failing would undo it; if the push keeps failing, the next run fails.
  IF v_failed > 0 AND v_sent = 0 AND v_written = 0 THEN
    RAISE EXCEPTION 'notify_scheduled_ride_riders: % failed and nothing went out, last error: %', v_failed, v_error;
  END IF;
  RETURN v_sent;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.cancel_scheduled_ride(p_ride_id uuid, p_reason text DEFAULT 'rider_canceled')
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_status text;
BEGIN
  SELECT r.status::text INTO v_status FROM rides r
   WHERE r.id = p_ride_id AND r.customer_id = auth.uid()
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ride_not_found');
  END IF;
  -- A closed ride goes on to cancel_ride, which answers ride_already_closed.
  IF v_status NOT IN ('searching', 'canceled', 'completed') THEN
    PERFORM log_rpc_attempt('cancel_scheduled_ride', auth.uid(), p_ride_id, 'ride_changed',
                            jsonb_build_object('status', v_status));
    RETURN jsonb_build_object('error', 'ride_changed', 'status', v_status);
  END IF;
  RETURN cancel_ride(p_ride_id, p_reason);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid,p_reason text,
  p_expected_status public.ride_status,p_expected_driver_id uuid,p_expected_driver_redispatch_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_catalog
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ride public.rides%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('error','unauthenticated'); END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id=p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','ride_not_found'); END IF;
  IF v_ride.customer_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('error','unauthorized');
  END IF;
  IF v_ride.status IN ('completed','canceled') THEN
    RETURN jsonb_build_object('error','ride_already_closed','status',v_ride.status);
  END IF;
  IF p_expected_status IS NULL THEN RETURN jsonb_build_object('error','invalid_cancel_expectation'); END IF;
  IF v_ride.status IS DISTINCT FROM p_expected_status
     OR v_ride.driver_id IS DISTINCT FROM p_expected_driver_id
     OR v_ride.driver_redispatch_at IS DISTINCT FROM p_expected_driver_redispatch_at THEN
    RETURN jsonb_build_object('error','ride_cancel_version_changed','status',v_ride.status,
      'driver_id',v_ride.driver_id,'driver_redispatch_at',v_ride.driver_redispatch_at,
      'redispatched',v_ride.status='searching' AND v_ride.driver_id IS NULL AND v_ride.driver_redispatch_at IS NOT NULL);
  END IF;
  -- The legacy RPC re-enters this same ride lock within this transaction.
  RETURN public.cancel_ride(p_ride_id,p_reason);
END;
$function$;
\ir prerequisite-patches.sql
SET check_function_bodies=on;
