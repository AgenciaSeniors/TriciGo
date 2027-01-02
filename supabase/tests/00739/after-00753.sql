-- What 00753 (TG-65, on master before this migration) leaves in the three bodies 00739 patches, and
-- the table they read. Generated from this rehearsal's base by running 00753's own tg65_patch calls
-- for dispatch_ride, admin_assign_ride_to_driver and admin_offer_ride_to_driver; the md5 of each
-- body is the one 00753 declares (00739 checks them again).
SET check_function_bodies = off;

CREATE TABLE IF NOT EXISTS public.ride_driver_exclusions(
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(ride_id, driver_profile_id)
);

-- dispatch_ride: md5 6ac19b4d0e78d2d52ea6dce74d4665f9, length 6371
CREATE OR REPLACE FUNCTION public.dispatch_ride(p_ride_id uuid, p_radius_m integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride         rides%ROWTYPE;
  v_pickup_lat   double precision;
  v_pickup_lng   double precision;
  v_is_delivery  boolean;
  v_count        int := 0;
  v_round        int;
  v_offer_ttl_s  int;
  v_rider_rating numeric;
  v_threshold    numeric;
  v_limit        int;
  v_eff_radius   int;
  v_gated        boolean := false;
  v_reoffer_cooldown_s int;
BEGIN
  -- Who may call this is decided by EXECUTE, not here: only the owner and
  -- service_role hold it (00630). Triggers, cron jobs and other SECURITY
  -- DEFINER functions call it as the owner. A current_user test cannot tell
  -- callers apart: inside SECURITY DEFINER it is always the owner.

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','ride_not_found'); END IF;
  IF v_ride.status <> 'searching' THEN
    RETURN jsonb_build_object('error','ride_not_searching','status',v_ride.status);
  END IF;

  -- 00753: all entry points share activate_scheduled_rides' ten-minute window.
  IF COALESCE(v_ride.is_scheduled,false) AND (v_ride.scheduled_at IS NULL OR v_ride.scheduled_at > now() + interval '10 minutes') THEN
    RETURN jsonb_build_object('success',true,'offers_created',0,'deferred','scheduled',
                              'dispatch_round',v_ride.dispatch_round);
  END IF;

  v_pickup_lat := ST_Y(v_ride.pickup_location::geometry);
  v_pickup_lng := ST_X(v_ride.pickup_location::geometry);
  v_is_delivery := (v_ride.ride_mode = 'cargo' OR v_ride.service_type = 'mensajeria');

  -- 00512: a cargo ride is INSERTed before its delivery_details row exists, and
  -- this runs inside the ride's own INSERT trigger. Dispatching now would mean
  -- dispatching without the package specs. Defer; trg_dispatch_on_delivery_details
  -- re-dispatches as soon as the specs land.
  IF v_is_delivery AND NOT EXISTS (
    SELECT 1 FROM delivery_details dd WHERE dd.ride_id = p_ride_id
  ) THEN
    RETURN jsonb_build_object('success', true, 'offers_created', 0,
                              'dispatch_round', v_ride.dispatch_round,
                              'deferred', 'awaiting_delivery_details');
  END IF;
  v_round := v_ride.dispatch_round + 1;

  -- 00524: radius and candidate limit come from config, not from the caller.
  -- 0 = unlimited/all (the low-supply default). The p_radius_m parameter is
  -- retained only so existing callers (insert trigger, retry cron, driver-online
  -- dispatcher) keep compiling.
  v_eff_radius := CASE WHEN get_platform_config_numeric('dispatch_stage1_seconds', 45) > 0  AND get_platform_config_numeric('dispatch_stage1_radius_m', 8000) > 0  AND v_ride.created_at > now() - make_interval(secs => get_platform_config_numeric('dispatch_stage1_seconds', 45)) THEN GREATEST(0, get_platform_config_numeric('dispatch_stage1_radius_m', 8000))::int ELSE GREATEST(0, get_platform_config_numeric('dispatch_max_radius_m', 0))::int END;
  v_limit      := GREATEST(0, get_platform_config_numeric('dispatch_offer_limit', 0))::int;
  v_reoffer_cooldown_s := GREATEST(0, get_platform_config_numeric('reoffer_cooldown_s', 120))::int;

  SELECT COALESCE((value)::int, 30) INTO v_offer_ttl_s
  FROM platform_config WHERE key = 'offer_ttl_seconds';
  IF v_offer_ttl_s IS NULL OR v_offer_ttl_s < 5 THEN v_offer_ttl_s := 30; END IF;

  -- Soft low-rating rider gate (first round only)
  v_threshold := get_platform_config_numeric('low_rating_rider_threshold', 3.0);
  IF v_round = 1 AND v_threshold > 0 THEN
    SELECT cp.rating_avg INTO v_rider_rating
      FROM customer_profiles cp WHERE cp.user_id = v_ride.customer_id;
    IF v_rider_rating IS NOT NULL AND v_rider_rating < v_threshold THEN
      v_gated := true;
      v_limit := GREATEST(1, get_platform_config_numeric('low_rating_rider_dispatch_limit', 5)::int);
      v_eff_radius := GREATEST(500, get_platform_config_numeric('low_rating_rider_radius_m', 3000)::int);
    END IF;
  END IF;

  -- 00524: EXPIRED offers past the cooldown re-arm (status back to 'pending',
  -- fresh TTL) so a distracted driver rings again while the ride keeps
  -- searching. Rejected/accepted/superseded offers are never touched.
  -- trg_notify_driver_reoffer (below) re-fires the push for re-arms.
  INSERT INTO ride_offers (ride_id, driver_profile_id, composite_score, distance_m, expires_at)
  SELECT p_ride_id, fbd.id, fbd.composite, fbd.distance_m,
         now() + (v_offer_ttl_s || ' seconds')::interval
  FROM find_best_drivers(
    v_pickup_lat,
    v_pickup_lng,
    v_ride.service_type,
    v_limit,
    v_eff_radius,
    v_is_delivery,
    v_ride.estimated_distance_m,
    (SELECT dd.package_category  FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.estimated_weight_kg FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.package_length_cm FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.package_width_cm  FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.package_height_cm FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    v_ride.corporate_account_id
  ) fbd
  WHERE NOT EXISTS (
    SELECT 1 FROM public.user_blocks ub
    WHERE (ub.blocker_id = v_ride.customer_id AND ub.blocked_id = fbd.user_id)
       OR (ub.blocker_id = fbd.user_id AND ub.blocked_id = v_ride.customer_id)
  )
  -- 00685: a test account's ride goes only to test drivers, a real ride only to real ones.
  AND public._dispatch_same_test_world(v_ride.customer_id, fbd.user_id)
  AND NOT EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
                  WHERE x.ride_id=p_ride_id AND x.driver_profile_id=fbd.id) -- 00753
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE
    SET status          = 'pending',
        expires_at      = EXCLUDED.expires_at,
        composite_score = EXCLUDED.composite_score,
        distance_m      = EXCLUDED.distance_m,
        responded_at    = NULL
    WHERE ride_offers.status = 'expired'
      AND ride_offers.expires_at < now() - make_interval(secs => v_reoffer_cooldown_s);

  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE rides SET dispatch_round = v_round, last_dispatched_at = now() WHERE id = p_ride_id;

  RETURN jsonb_build_object('success', true, 'offers_created', v_count,
                            'dispatch_round', v_round, 'ttl_seconds', v_offer_ttl_s,
                            'low_rating_gated', v_gated);
END;
$function$

;

-- admin_assign_ride_to_driver: md5 f5e0a0a60d22890ed01e7559e8d51da0, length 8488
CREATE OR REPLACE FUNCTION public.admin_assign_ride_to_driver(p_ride_id uuid, p_driver_profile_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_own text;  -- 00683: the ownership guard
  v_admin           uuid := auth.uid();
  v_reason          text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_ride            public.rides%ROWTYPE;
  v_dp              public.driver_profiles%ROWTYPE;
  v_active_id       uuid;
  v_afford          jsonb;
  v_fleet_required  boolean := false;
  v_driver_in_fleet boolean := false;
  v_key             text;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF v_reason IS NULL THEN
    RETURN jsonb_build_object('error', 'reason_required');
  END IF;

  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'ride_not_found');
  END IF;
  IF v_ride.status <> 'searching' THEN
    RETURN jsonb_build_object('error', 'ride_not_searching', 'status', v_ride.status);
  END IF;
  -- As for an offer: stale_pre_pickup (00282) would cancel a ride accepted hours early.
  IF COALESCE(v_ride.is_scheduled, false) AND v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now() THEN
    RETURN jsonb_build_object('error', 'scheduled_not_due', 'scheduled_at', v_ride.scheduled_at);
  END IF;

  SELECT * INTO v_dp FROM public.driver_profiles WHERE id = p_driver_profile_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'driver_not_found');
  END IF;
  -- 00671: nobody assists a ride they ride in, or assigns a ride to themselves.
  IF v_admin = v_ride.customer_id OR v_admin = v_dp.user_id THEN
    RETURN jsonb_build_object('error', 'self_ride');
  END IF;
  -- 00683: one owner per ride. With no owner the caller becomes it; another owner refuses.
  v_own := public._assist_claim_or_refuse(p_ride_id);
  IF v_own IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_own);
  END IF;
  PERFORM public._ops_allow(ARRAY[p_ride_id]);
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
  IF NOT v_dp.is_online THEN
    RETURN jsonb_build_object('error', 'not_online');
  END IF;
  IF v_dp.last_heartbeat_at IS NOT NULL AND v_dp.last_heartbeat_at < now() - interval '3 minutes' THEN
    RETURN jsonb_build_object('error', 'stale_heartbeat', 'last_heartbeat_at', v_dp.last_heartbeat_at);
  END IF;
  IF NOT public._driver_can_serve_ride(v_dp.id, v_ride.service_type,
                                        v_ride.ride_mode = 'cargo' OR v_ride.service_type = 'mensajeria') THEN
    RETURN jsonb_build_object('error', 'wrong_vehicle_type');
  END IF;
  IF public._users_blocked(v_ride.customer_id, v_dp.user_id) THEN
    RETURN jsonb_build_object('error', 'blocked');
  END IF;

  -- Fleet gate, as accept_ride_v2 (00337).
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

  SELECT a.id INTO v_active_id FROM public.rides a
   WHERE a.driver_id = v_dp.id
     AND a.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
     AND a.id <> p_ride_id
   LIMIT 1;
  IF v_active_id IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'busy', 'active_ride_id', v_active_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type AND is_active) THEN
    RETURN jsonb_build_object('error', 'service_config_missing');
  END IF;

  -- 00677: the company pays the commission on a company ride, not the driver.
  IF v_ride.payment_method::text = 'corporate' AND v_ride.corporate_account_id IS NOT NULL THEN
    v_afford := NULL;
  ELSE
    v_afford := public.driver_can_afford_commission(v_dp.id, v_ride.estimated_fare_cup);
  END IF;
  IF NOT COALESCE((v_afford->>'ok')::boolean, true) THEN
    RETURN jsonb_build_object('error', 'insufficient_balance',
      'balance_trc', (v_afford->>'balance_trc')::int, 'required_trc', (v_afford->>'required_trc')::int);
  END IF;

  BEGIN
    UPDATE public.rides
       SET driver_id              = v_dp.id,
           status                 = 'accepted',
           accepted_at            = now(),
           driver_custom_rate_cup = v_dp.custom_per_km_rate_cup
     WHERE id = p_ride_id AND status = 'searching';
  EXCEPTION WHEN unique_violation THEN
    -- rides_one_active_per_driver: the driver took another ride a moment ago.
    RETURN jsonb_build_object('error', 'busy', 'race', true);
  END;

  UPDATE public.ride_offers SET status = 'accepted', responded_at = now()
   WHERE ride_id = p_ride_id AND driver_profile_id = v_dp.id AND status = 'pending';
  UPDATE public.ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND driver_profile_id <> v_dp.id AND status = 'pending';
  UPDATE public.ride_service_proposals SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  VALUES (v_admin, 'support_assign_ride', 'ride', p_ride_id::text,
          jsonb_build_object('status', 'searching'),
          jsonb_build_object('status', 'accepted', 'driver_profile_id', v_dp.id),
          v_reason);

  -- The driver's push. Category system is always delivered; send-push overwrites data.type with
  -- the category, so the event travels in data.event. Driver apps from 1.7.4 load the trip when
  -- it arrives; older ones load it when the app comes back to the foreground. In a block of its
  -- own, like notify_driver_new_offer: a failing push must not take back the assignment.
  BEGIN
    v_key := public.get_service_role_key();
    IF v_key IS NULL OR v_key = '' THEN
      RAISE WARNING 'admin_assign_ride_to_driver: no service role key, no push for ride %', p_ride_id;
      PERFORM public.log_rpc_attempt('admin_assign_ride_to_driver', v_admin, p_ride_id, 'push_failed',
        jsonb_build_object('driver_profile_id', v_dp.id, 'error', 'no service role key'));
    ELSE
      PERFORM public.cron_http_post('support-assign-push',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object(
          'user_id', v_dp.user_id::text,
          'title', 'Soporte te asignó un viaje',
          'body', 'Recogida: ' || left(COALESCE(v_ride.pickup_address, '—'), 60)
                  || ' · ' || COALESCE(v_ride.estimated_fare_cup, 0) || ' CUP. Abre la app.',
          'category', 'system',
          'data', jsonb_build_object('event', 'ride_assigned', 'ride_id', p_ride_id::text)));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'admin_assign_ride_to_driver: the push for ride % failed: % %', p_ride_id, SQLSTATE, SQLERRM;
    PERFORM public.log_rpc_attempt('admin_assign_ride_to_driver', v_admin, p_ride_id, 'push_failed',
      jsonb_build_object('driver_profile_id', v_dp.id, 'error', SQLERRM));
  END;

  RETURN jsonb_build_object('success', true, 'ride_id', p_ride_id, 'driver_profile_id', v_dp.id);
END;
$function$

;

-- admin_offer_ride_to_driver: md5 1ad34cdaf337de25bcaab755cf3b1b7d, length 5977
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
  IF COALESCE(v_ride.is_scheduled, false) AND v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now() THEN
    RETURN jsonb_build_object('error', 'scheduled_not_due', 'scheduled_at', v_ride.scheduled_at);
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
    RETURN jsonb_build_object('error', 'wrong_vehicle_type');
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

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
  VALUES (v_admin, 'support_offer_ride', 'ride', p_ride_id::text,
          CASE WHEN v_offer.id IS NULL THEN NULL ELSE jsonb_build_object('offer_status', v_offer.status) END,
          jsonb_build_object('driver_profile_id', p_driver_profile_id, 'mode', v_mode, 'expires_at', v_expires));

  RETURN jsonb_build_object('success', true, 'mode', v_mode, 'expires_at', v_expires);
END;
$function$

;
