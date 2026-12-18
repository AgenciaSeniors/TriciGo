-- Repository dependency bodies, checked before the TG-65 migration.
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
$function$;

CREATE OR REPLACE FUNCTION public._reopen_ride_offers(p_ride_id uuid, p_released_driver uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.ride_offers
     SET status = 'expired',
         expires_at = now() - make_interval(secs => GREATEST(0, public.get_platform_config_numeric('reoffer_cooldown_s', 120))::int + 1)
   WHERE ride_id = p_ride_id
     AND driver_profile_id IS DISTINCT FROM p_released_driver
     AND status IN ('superseded', 'expired');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

-- 00745 runs before 00784 and patches this body (as production holds it, md5 9d51a1b2).
CREATE OR REPLACE FUNCTION public._reclaim_released_ride(p_driver_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $live$
DECLARE
  v_window  integer;
  v_user    uuid;
  v_status  text;
  v_rel     public.dead_driver_releases%ROWTYPE;
  v_ride    public.rides%ROWTYPE;
BEGIN
  v_window := COALESCE(public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15)::integer;
  IF v_window <= 0 THEN
    RETURN NULL;
  END IF;

  -- A sign of life from the driver himself. A heartbeat an admin sends for him
  -- says nothing about where he is.
  SELECT user_id, status INTO v_user, v_status
  FROM public.driver_profiles WHERE id = p_driver_id;
  IF v_user IS NULL OR auth.uid() IS DISTINCT FROM v_user OR v_status IS DISTINCT FROM 'approved' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_rel
  FROM public.dead_driver_releases d
  WHERE d.driver_profile_id = p_driver_id
    AND d.reclaimed_at IS NULL
    AND d.released_at > now() - make_interval(mins => v_window)
  ORDER BY d.released_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- He took another ride since: that one is his now.
  IF EXISTS (
    SELECT 1 FROM public.rides
    WHERE driver_id = p_driver_id
      AND status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
  ) THEN
    RETURN NULL;
  END IF;

  -- Same lock as accept_ride_v2 and cancel_ride: whoever gets the row first
  -- wins, and the other sees a ride that is no longer searching.
  SELECT * INTO v_ride FROM public.rides WHERE id = v_rel.ride_id FOR UPDATE;
  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- 00745: only with a vehicle that serves this ride. While it was searching he could choose
  -- another vehicle (offline, no ride in progress).
  IF NOT EXISTS (SELECT 1 FROM public.vehicles v
                 WHERE v.driver_id = p_driver_id AND v.is_active
                   AND public._vehicle_serves_ride(v.id, p_driver_id, v_ride.service_type)) THEN
    RETURN NULL;
  END IF;

  -- The columns accept_ride_v2 writes, with the values he had when he lost it.
  UPDATE public.rides
  SET status                       = 'accepted',
      driver_id                    = p_driver_id,
      accepted_at                  = COALESCE(v_rel.accepted_at, now()),
      driver_custom_rate_cup       = v_rel.driver_custom_rate_cup,
      proximity_pickup_notified_at = v_rel.proximity_pickup_notified_at
  WHERE id = v_ride.id AND status = 'searching' AND driver_id IS NULL;

  -- The offers sent while it was searching lose, as when a driver accepts.
  UPDATE public.ride_offers
  SET status = 'superseded', responded_at = now()
  WHERE ride_id = v_ride.id AND status = 'pending' AND driver_profile_id <> p_driver_id;

  UPDATE public.dead_driver_releases SET reclaimed_at = now() WHERE ride_id = v_ride.id;

  -- Proof of life. Without it the next pass of the release job (every 5 min)
  -- would see the old heartbeat and take the ride away again.
  UPDATE public.driver_profiles SET last_heartbeat_at = now() WHERE id = p_driver_id;

  PERFORM public.log_rpc_attempt('reclaim_released_ride', auth.uid(), v_ride.id, 'success',
    jsonb_build_object('driver_profile_id', p_driver_id, 'released_at', v_rel.released_at));
  RETURN v_ride.id;
END;
$live$;

CREATE OR REPLACE FUNCTION public.accept_ride_v2(p_ride_id uuid, p_driver_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid             uuid;
  v_ride                   rides%ROWTYPE;
  v_driver                 driver_profiles%ROWTYPE;
  v_existing_active        rides%ROWTYPE;
  v_offer                  ride_offers%ROWTYPE;
  v_svc_config             record;
  v_custom_rate            numeric;
  v_log_meta               jsonb;
  v_fleet_required         boolean := false;
  v_driver_in_fleet        boolean := false;
  v_afford                 jsonb;   -- 00367: commission affordability result
BEGIN
  v_caller_uid := auth.uid();
  v_log_meta   := jsonb_build_object('driver_profile_id', p_driver_id);

  IF v_caller_uid IS NULL THEN
    PERFORM log_rpc_attempt('accept_ride_v2', NULL, p_ride_id, 'unauthenticated', v_log_meta);
    RETURN jsonb_build_object('error','unauthenticated');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM driver_profiles WHERE id = p_driver_id AND user_id = v_caller_uid
  ) THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'unauthorized', v_log_meta);
    RETURN jsonb_build_object('error','unauthorized');
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'ride_not_found', v_log_meta);
    RETURN jsonb_build_object('error','ride_not_found');
  END IF;

  IF v_ride.driver_id = p_driver_id AND v_ride.status IN
     ('accepted','driver_en_route','arrived_at_pickup','in_progress') THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'idempotent', v_log_meta);
    RETURN jsonb_build_object(
      'success', true,
      'ride_id', p_ride_id,
      'idempotent', true,
      'estimated_fare_cup', v_ride.estimated_fare_cup,
      'estimated_fare_trc', v_ride.estimated_fare_trc,
      'driver_custom_rate_cup', v_ride.driver_custom_rate_cup
    );
  END IF;

  IF v_ride.status <> 'searching' THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'ride_already_taken',
      v_log_meta || jsonb_build_object('current_status', v_ride.status));
    RETURN jsonb_build_object('error','ride_already_taken','status',v_ride.status);
  END IF;

  SELECT * INTO v_offer FROM ride_offers
  WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_id
    AND status = 'pending' AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'offer_not_found_or_expired', v_log_meta);
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;

  SELECT * INTO v_driver FROM driver_profiles WHERE id = p_driver_id;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_found', v_log_meta);
    RETURN jsonb_build_object('error','driver_not_found');
  END IF;

  IF v_driver.status <> 'approved' THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_approved',
      v_log_meta || jsonb_build_object('driver_status', v_driver.status));
    RETURN jsonb_build_object('error','driver_not_approved','driver_status',v_driver.status);
  END IF;

  IF NOT v_driver.is_online THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_online', v_log_meta);
    RETURN jsonb_build_object('error','driver_not_online');
  END IF;

  IF v_driver.last_heartbeat_at IS NOT NULL
     AND v_driver.last_heartbeat_at < now() - interval '3 minutes' THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_stale_heartbeat', v_log_meta);
    RETURN jsonb_build_object('error','driver_stale_heartbeat');
  END IF;

  -- 00337 — Fleet membership gate.
  IF v_ride.corporate_account_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM corporate_accounts ca
      WHERE ca.id = v_ride.corporate_account_id
        AND ca.is_fleet_owner = true
        AND EXISTS (
          SELECT 1 FROM fleet_members fm
          JOIN driver_fleets df ON df.id = fm.fleet_id
          WHERE df.corporate_account_id = ca.id
            AND fm.status = 'active'
            AND fm.driver_id IS NOT NULL
        )
    ) INTO v_fleet_required;

    IF v_fleet_required THEN
      SELECT EXISTS (
        SELECT 1 FROM fleet_members fm
        JOIN driver_fleets df ON df.id = fm.fleet_id
        WHERE df.corporate_account_id = v_ride.corporate_account_id
          AND fm.driver_id = v_driver.user_id
          AND fm.status = 'active'
      ) INTO v_driver_in_fleet;

      IF NOT v_driver_in_fleet THEN
        PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'not_in_fleet',
          v_log_meta || jsonb_build_object(
            'corporate_account_id', v_ride.corporate_account_id,
            'driver_user_id', v_driver.user_id
          ));
        RETURN jsonb_build_object(
          'error', 'not_in_fleet',
          'corporate_account_id', v_ride.corporate_account_id
        );
      END IF;
    END IF;
  END IF;

  SELECT * INTO v_existing_active FROM rides
  WHERE driver_id = p_driver_id
    AND status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')
    AND id <> p_ride_id
  LIMIT 1;

  IF FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_has_active_ride',
      v_log_meta || jsonb_build_object('active_ride_id', v_existing_active.id));
    RETURN jsonb_build_object('error','driver_has_active_ride','active_ride_id',v_existing_active.id);
  END IF;

  -- Validate the service type is configured (defensive). We do NOT use these
  -- rates to recompute the fare anymore.
  SELECT base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup
    INTO v_svc_config
  FROM service_type_configs
  WHERE slug = v_ride.service_type AND is_active = true;

  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'service_config_missing', v_log_meta);
    RETURN jsonb_build_object('error','service_config_missing');
  END IF;

  v_custom_rate := v_driver.custom_per_km_rate_cup;

  -- 00377: NO recalcular el estimado. estimated_fare_cup/trc son el CONTRATO
  -- (createRide TS + snapshot 00299). Restaura el diseño de 00299.

  -- 00367 — Commission affordability gate. Usa el BRUTO existente.
  -- 00677: the company pays the commission on a company ride, not the driver.
  IF v_ride.payment_method::text = 'corporate' AND v_ride.corporate_account_id IS NOT NULL THEN
    v_afford := NULL;
  ELSE
    v_afford := driver_can_afford_commission(p_driver_id, v_ride.estimated_fare_cup);
  END IF;
  IF NOT COALESCE((v_afford->>'ok')::boolean, true) THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'insufficient_balance',
      v_log_meta || v_afford);
    RETURN jsonb_build_object(
      'error',           'insufficient_balance',
      'balance_trc',     (v_afford->>'balance_trc')::int,
      'required_trc',    (v_afford->>'required_trc')::int,
      'commission_rate', (v_afford->>'commission_rate')::numeric
    );
  END IF;

  BEGIN
    UPDATE rides SET
      driver_id              = p_driver_id,
      status                 = 'accepted',
      accepted_at            = now(),
      driver_custom_rate_cup = v_custom_rate
      -- 00377: NO TOCAR estimated_fare_cup, estimated_fare_trc.
    WHERE id = p_ride_id AND status = 'searching';
  EXCEPTION
    WHEN unique_violation THEN
      SELECT * INTO v_existing_active FROM rides
      WHERE driver_id = p_driver_id
        AND status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination')
        AND id <> p_ride_id
      LIMIT 1;
      PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_has_active_ride_race',
        v_log_meta || jsonb_build_object('active_ride_id', v_existing_active.id));
      RETURN jsonb_build_object(
        'error','driver_has_active_ride',
        'active_ride_id', v_existing_active.id,
        'race', true
      );
  END;

  UPDATE ride_offers SET status = 'accepted',   responded_at = now() WHERE id = v_offer.id;
  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND id <> v_offer.id AND status = 'pending';

  PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'success',
    v_log_meta || jsonb_build_object(
      'estimated_fare_cup', v_ride.estimated_fare_cup,
      'estimated_fare_trc', v_ride.estimated_fare_trc
    ));

  RETURN jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'estimated_fare_cup', v_ride.estimated_fare_cup,
    'estimated_fare_trc', v_ride.estimated_fare_trc,
    'driver_custom_rate_cup', v_custom_rate
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ride_update_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid uuid;
  v_is_admin   boolean;
  v_is_customer boolean;
  v_is_driver  boolean;
BEGIN
  v_caller_uid := auth.uid();
  IF v_caller_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- 00671: ops staff inside an ops function acting on this ride.
  SELECT is_admin() OR public._ops_acting_on(NEW.id) INTO v_is_admin;
  IF v_is_admin THEN
    RETURN NEW;
  END IF;
  v_is_customer := (OLD.customer_id = v_caller_uid);
  v_is_driver := (OLD.driver_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM driver_profiles WHERE id = OLD.driver_id AND user_id = v_caller_uid
  ));
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'cannot modify customer_id';
  END IF;

  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
    IF OLD.driver_id IS NULL
       AND NEW.driver_id IS NOT NULL
       AND OLD.status = 'searching'
       AND NEW.status = 'accepted' THEN
      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify driver_id (use accept_ride RPC)';
    END IF;
  END IF;

  IF NEW.final_fare_cup IS DISTINCT FROM OLD.final_fare_cup
     OR NEW.final_fare_trc IS DISTINCT FROM OLD.final_fare_trc THEN
    IF OLD.final_fare_cup IS NULL
       AND NEW.final_fare_cup IS NOT NULL
       AND OLD.status IN ('in_progress','arrived_at_destination')
       AND NEW.status = 'completed' THEN
      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify final_fare (use complete_ride RPC)';
    END IF;
  END IF;

  IF NEW.payment_method IS DISTINCT FROM OLD.payment_method
     AND NOT (OLD.status = 'completed' AND OLD.payment_method = 'tricicoin'
              AND NEW.payment_method = 'mixed'
              AND COALESCE(current_setting('app.ride_payment_to_mixed', true), '') = '1')
     -- 00694: driver_finish_ride's cash fallback, while the ride is still active.
     AND NOT (OLD.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
              AND OLD.payment_method IN ('tricicoin', 'mixed') AND NEW.payment_method = 'cash'
              AND COALESCE(current_setting('app.ride_payment_to_cash', true), '') = '1') THEN
    RAISE EXCEPTION 'cannot modify payment_method on active ride';
  END IF;
  IF NEW.cancellation_fee_cup IS DISTINCT FROM OLD.cancellation_fee_cup
     OR NEW.cancellation_fee_trc IS DISTINCT FROM OLD.cancellation_fee_trc THEN
    RAISE EXCEPTION 'cannot modify cancellation_fee (use cancel_ride RPC)';
  END IF;
  IF v_is_driver AND NOT v_is_customer THEN
    IF NEW.estimated_fare_cup IS DISTINCT FROM OLD.estimated_fare_cup
       OR NEW.estimated_fare_trc IS DISTINCT FROM OLD.estimated_fare_trc
       OR NEW.estimated_distance_m IS DISTINCT FROM OLD.estimated_distance_m
       OR NEW.estimated_duration_s IS DISTINCT FROM OLD.estimated_duration_s THEN
      RAISE EXCEPTION 'driver cannot modify ride estimates';
    END IF;
    IF NEW.pickup_location::text IS DISTINCT FROM OLD.pickup_location::text
       OR NEW.dropoff_location::text IS DISTINCT FROM OLD.dropoff_location::text
       OR NEW.pickup_address IS DISTINCT FROM OLD.pickup_address
       OR NEW.dropoff_address IS DISTINCT FROM OLD.dropoff_address
       OR NEW.pickup_notes IS DISTINCT FROM OLD.pickup_notes
       OR NEW.dropoff_notes IS DISTINCT FROM OLD.dropoff_notes THEN
      RAISE EXCEPTION 'driver cannot modify pickup/dropoff';
    END IF;
  END IF;
  IF v_is_customer AND NOT v_is_driver THEN
    IF NEW.driver_arrived_at IS DISTINCT FROM OLD.driver_arrived_at
       OR NEW.pickup_at IS DISTINCT FROM OLD.pickup_at
       OR NEW.arrived_at_destination_at IS DISTINCT FROM OLD.arrived_at_destination_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
      RAISE EXCEPTION 'customer cannot modify driver timestamps';
    END IF;
    IF NEW.actual_distance_m IS DISTINCT FROM OLD.actual_distance_m
       OR NEW.actual_duration_s IS DISTINCT FROM OLD.actual_duration_s THEN
      RAISE EXCEPTION 'customer cannot modify actuals';
    END IF;
    -- CLI-001: pricing fields used as source of truth by complete_ride_and_pay
    IF NEW.surge_multiplier IS DISTINCT FROM OLD.surge_multiplier
       OR NEW.driver_custom_rate_cup IS DISTINCT FROM OLD.driver_custom_rate_cup
       OR NEW.wallet_ratio IS DISTINCT FROM OLD.wallet_ratio
       OR NEW.insurance_premium_cup IS DISTINCT FROM OLD.insurance_premium_cup
       OR NEW.wait_time_charge_cup IS DISTINCT FROM OLD.wait_time_charge_cup THEN
      RAISE EXCEPTION 'customer cannot modify pricing fields (surge_multiplier, driver_custom_rate_cup, wallet_ratio, insurance_premium_cup, wait_time_charge_cup)';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.admin_ride_assist_candidates(p_ride_id uuid, p_service_type text DEFAULT NULL::text)
 RETURNS TABLE(driver_profile_id uuid, full_name text, phone text, vehicle_type vehicle_type, vehicle_label text, is_online boolean, last_heartbeat_at timestamp with time zone, distance_m integer, busy_ride_id uuid, can_afford boolean, offer_status text, offer_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
DECLARE
  v_ride  public.rides%ROWTYPE;
  v_type  text;
  v_types public.vehicle_type[];
  v_cargo boolean;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_type  := COALESCE(p_service_type, v_ride.service_type);
  v_types := public._vehicle_types_for_service(v_type);
  v_cargo := (v_ride.ride_mode = 'cargo' OR v_type = 'mensajeria');

  RETURN QUERY
  SELECT dp.id,
         u.full_name,
         u.phone,
         v.type,
         -- A NULL or blank field drops out instead of blanking the whole label.
         concat_ws(' · ', NULLIF(concat_ws(' ', NULLIF(btrim(v.make), ''), NULLIF(btrim(v.model), '')), ''),
                   NULLIF(btrim(v.color), ''), NULLIF(btrim(v.plate_number), '')),
         dp.is_online,
         dp.last_heartbeat_at,
         ST_Distance(dp.current_location, v_ride.pickup_location)::int,
         (SELECT a.id FROM public.rides a
           WHERE a.driver_id = dp.id
             AND a.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
           LIMIT 1),
         -- 00677: on a company ride the company pays the commission, so no driver lacks the balance.
         (v_ride.payment_method::text = 'corporate' AND v_ride.corporate_account_id IS NOT NULL)
         OR COALESCE((public.driver_can_afford_commission(dp.id, v_ride.estimated_fare_cup)->>'ok')::boolean, false),
         o.status,
         o.expires_at
  FROM public.driver_profiles dp
  JOIN public.users u ON u.id = dp.user_id
  JOIN LATERAL (
    SELECT v2.* FROM public.vehicles v2
    WHERE v2.driver_id = dp.id
      AND v2.is_active
      AND (v_types IS NULL OR v2.type = ANY (v_types))
      AND (NOT v_cargo OR v2.accepts_cargo IS TRUE)
    ORDER BY v2.created_at DESC
    LIMIT 1
  ) v ON true
  LEFT JOIN public.ride_offers o ON o.ride_id = v_ride.id AND o.driver_profile_id = dp.id
  WHERE dp.status = 'approved'
    AND u.is_active
    AND (dp.is_online OR dp.last_heartbeat_at > now() - interval '7 days')
    AND NOT public._users_blocked(v_ride.customer_id, dp.user_id)
    AND public._md_driver_allowed(dp.id, v_type)  -- 00679
  ORDER BY dp.is_online DESC, ST_Distance(dp.current_location, v_ride.pickup_location) ASC NULLS LAST, u.full_name
  LIMIT 60;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_client_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- The only columns the apps write on a ride directly: the share link, chained
  -- rides and the fare split. Everything else belongs to the ride RPCs.
  c_client_columns CONSTANT text[] := ARRAY[
    'share_token', 'share_token_expires_at', 'next_ride_id', 'is_chained',
    'is_split', 'status', 'updated_at'];
BEGIN
  -- Inside a SECURITY DEFINER RPC current_user is the function's owner, and the
  -- service role, cron and SQL sessions are other roles: only a raw PostgREST
  -- write from an app arrives here as anon or authenticated.
  IF current_user NOT IN ('anon', 'authenticated') OR is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'completed' AND NEW.status = 'disputed'
              AND EXISTS (SELECT 1 FROM ride_disputes d
                          WHERE d.ride_id = NEW.id
                            AND d.opened_by = auth.uid()
                            AND d.status IN ('open', 'under_review', 'escalated'))) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'El estado del viaje solo cambia desde la app: aceptar, llegar, iniciar, terminar o cancelar.',
      DETAIL  = 'ride_status_via_rpc';
  END IF;

  IF (to_jsonb(NEW) - c_client_columns) IS DISTINCT FROM (to_jsonb(OLD) - c_client_columns) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'Ese dato del viaje no se puede cambiar desde la app.',
      DETAIL  = 'ride_column_via_rpc';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_finish_state_reset()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $f$
BEGIN
  NEW.finish_requested_at := NULL;
  NEW.finish_confirmed_at := NULL;
  NEW.finish_rejected_at := NULL;
  RETURN NEW;
END
$f$;

CREATE OR REPLACE FUNCTION public._driver_vehicle_for_service(p_driver_id uuid, p_service_type text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00713: the vehicle a driver uses for a service. Exact type first (the order of
  -- _vehicle_types_for_service), then any other active vehicle, newest first, so a ride always
  -- shows the vehicle the driver has. Delivery 2 of the multi-vehicle design replaces "active"
  -- with "in service".
  SELECT v.id
  FROM public.vehicles v
  WHERE v.driver_id = p_driver_id AND v.is_active
  ORDER BY coalesce(array_position(public._vehicle_types_for_service(p_service_type), v.type), 2147483647),
           v.created_at DESC, v.id
  LIMIT 1
$fn$;

CREATE OR REPLACE FUNCTION public._vehicle_serves_ride(p_vehicle_id uuid, p_driver_id uuid, p_service_type text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00713: an active vehicle of this driver whose type serves the service
  -- (_vehicle_types_for_service; NULL, as for mensajeria, means any type).
  SELECT EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.id = p_vehicle_id AND v.driver_id = p_driver_id AND v.is_active
      AND (public._vehicle_types_for_service(p_service_type) IS NULL
           OR v.type = ANY (public._vehicle_types_for_service(p_service_type))))
$fn$;

CREATE OR REPLACE FUNCTION public.tg_rides_set_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_offer_vehicle uuid;
BEGIN
  -- 00713: a ride records the vehicle of its driver. Fires on INSERT and when driver_id or
  -- vehicle_id is written, so accept_ride_v2, support assignments, the 00686 reclaim and the
  -- releases are all covered. Named rides_set_vehicle so it sorts after rides_client_write_guard,
  -- which must stay the first BEFORE UPDATE trigger (00634) and does not let clients write
  -- vehicle_id.
  IF NEW.driver_id IS NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  -- A ride created with a user's JWT (an app, or an RPC on its behalf) starts without a vehicle,
  -- whatever the INSERT says: v_select lets a passenger read the vehicle of their own rides, so
  -- this column must never come from a client. rides_normalize_scheduling also clears driver_id
  -- for those callers; this does not depend on the two triggers' order.
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN
    -- Same driver: this branch never picks a vehicle. What the ride recorded stays, also once
    -- that vehicle is no longer active (history), and none once it is deleted (ON DELETE SET NULL
    -- lands here). A vehicle of this driver written explicitly (the backfill, an admin) is kept.
    -- Picking one here let a passenger's no-op UPDATE (SET vehicle_id = NULL, or
    -- SET driver_id = driver_id, which the 00634 guard lets through because nothing changes)
    -- tie an old ride to a vehicle it never used, whose plate v_select would then show them.
    IF EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id) THEN
      RETURN NEW;
    END IF;
    NEW.vehicle_id := CASE WHEN EXISTS (SELECT 1 FROM public.vehicles v
                                        WHERE v.id = OLD.vehicle_id AND v.driver_id = NEW.driver_id)
                           THEN OLD.vehicle_id END;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' AND public._vehicle_serves_ride(NEW.vehicle_id, NEW.driver_id, NEW.service_type) THEN
    -- A new driver with a vehicle of his that serves the ride, written explicitly (an admin).
    RETURN NEW;
  END IF;
  -- A new driver (or an INSERT without a JWT): the vehicle of his offer while it still serves the
  -- ride, else the helper. A stale offer never puts a replaced vehicle on the ride.
  SELECT o.vehicle_id INTO v_offer_vehicle
  FROM public.ride_offers o
  WHERE o.ride_id = NEW.id AND o.driver_profile_id = NEW.driver_id
    AND public._vehicle_serves_ride(o.vehicle_id, NEW.driver_id, NEW.service_type);
  NEW.vehicle_id := coalesce(v_offer_vehicle,
                             public._driver_vehicle_for_service(NEW.driver_id, NEW.service_type));
  RETURN NEW;
END
$fn$;

CREATE OR REPLACE FUNCTION public._support_ride_push(p_rpc text, p_ride_id uuid, p_user_id uuid,
  p_title text, p_body text, p_category text, p_data jsonb)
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
$function$;

CREATE OR REPLACE FUNCTION public._dispatch_same_test_world(p_customer_id uuid, p_driver_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
  SELECT COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_customer_id), false)
       = COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_driver_user_id), false);
$fn$;

CREATE OR REPLACE FUNCTION public.tg_ride_offer_increment_offered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  PERFORM set_config('app.trusted_driver_update', '1', true);
  UPDATE driver_profiles
     SET total_rides_offered = COALESCE(total_rides_offered, 0) + 1
   WHERE id = NEW.driver_profile_id;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_offer_refresh_acceptance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_total    integer;
  v_accepted integer;
BEGIN
  -- Only act on terminal-state transitions
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM ride_offers
  WHERE driver_profile_id = NEW.driver_profile_id;

  SELECT COUNT(*) INTO v_accepted
  FROM ride_offers
  WHERE driver_profile_id = NEW.driver_profile_id
    AND status = 'accepted';

  PERFORM set_config('app.trusted_driver_update', '1', true);
  UPDATE driver_profiles
     SET acceptance_rate = CASE
       WHEN v_total = 0 THEN 100.0
       ELSE LEAST(100.0, ROUND(100.0 * v_accepted::numeric / v_total, 1))
     END
   WHERE id = NEW.driver_profile_id;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ride_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_user_role user_role;
  v_transition_valid BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    INSERT INTO ride_transitions (ride_id, from_status, to_status, actor_id, actor_role)
    VALUES (NEW.id, OLD.status, NEW.status, NULL, 'admin');
    RETURN NEW;
  END IF;

  SELECT role INTO v_user_role FROM users WHERE id = auth.uid();

  -- Marketing rides as a passenger: its rights over a ride are a customer's
  -- (or a driver's, below, when it owns the approved driver profile).
  -- 00671: inside an ops function acting on this ride (_ops_allow), the operator moves it as
  -- an admin.
  IF v_user_role = 'operator' AND public._ops_acting_on(NEW.id) THEN
    v_user_role := 'admin';
  ELSIF v_user_role IN ('marketing', 'operator') THEN
    v_user_role := 'customer';
  END IF;

  IF v_user_role NOT IN ('admin', 'super_admin')
     AND NEW.driver_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM driver_profiles dp
       WHERE dp.id = NEW.driver_id
         AND dp.user_id = auth.uid()
         AND dp.status = 'approved'
     ) THEN
    v_user_role := 'driver';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM valid_transitions
    WHERE from_status = OLD.status
      AND to_status = NEW.status
      AND v_user_role = ANY(allowed_roles)
  ) INTO v_transition_valid;

  IF NOT v_transition_valid THEN
    RAISE EXCEPTION 'Invalid ride transition from % to % for role %',
      OLD.status, NEW.status, v_user_role;
  END IF;

  INSERT INTO ride_transitions (ride_id, from_status, to_status, actor_id, actor_role)
  VALUES (NEW.id, OLD.status, NEW.status, auth.uid(), v_user_role);

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;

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
        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TRC"):
        -- comma thousands, no dollar sign, TRC on a ride paid with TriciCoin.
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TRC' ELSE ' CUP' END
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
        v_recipient_id := NEW.customer_id;
        v_title := 'Viaje cancelado';
        v_body := 'Tu viaje fue cancelado';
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
$function$;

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
  CASE NEW.status
    WHEN 'accepted' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Un conductor acepto tu viaje.'; v_event_type := 'accepted';
    WHEN 'arrived_at_pickup' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu conductor llego al punto de recogida.'; v_event_type := 'arrived_at_pickup';
    -- 00704: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
    WHEN 'completed' THEN v_recipient_id := NEW.customer_id; v_body := CASE WHEN COALESCE(NEW.ride_mode, '') = 'cargo' THEN 'TriciGo: Tu paquete fue entregado. Gracias!' ELSE 'TriciGo: Viaje completado. Gracias!' END; v_event_type := 'completed';
    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id); v_body := 'TriciGo: El pasajero cancelo el viaje.'; v_event_type := 'canceled_by_rider';
        ELSE RETURN NEW; END IF;
      ELSE
        v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu viaje fue cancelado.'; v_event_type := 'canceled_by_driver';
      END IF;
    ELSE RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
  SELECT phone, sms_notifications_enabled INTO v_phone, v_sms_enabled FROM users WHERE id = v_recipient_id;
  IF v_phone IS NULL OR NOT v_sms_enabled THEN RETURN NEW; END IF;
  IF NOT can_send_sms(v_recipient_id) THEN RETURN NEW; END IF;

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
END; $function$;

CREATE TABLE rehearsal.body_inventory(signature text PRIMARY KEY,starting_md5 text,final_md5 text NOT NULL);
INSERT INTO rehearsal.body_inventory VALUES
 ('public.cancel_ride(uuid,text)','e76dcf712e7a037d39ac3cc806af8b57','8556a6474d9be344070b1ef4df06022d'),
 ('public.dispatch_ride(uuid,integer)','36b69c9e4c3cb6235d780e41099ea150','6ac19b4d0e78d2d52ea6dce74d4665f9'),
 ('public._reopen_ride_offers(uuid,uuid)','8ea4fb2ce9464d47564ea834fabe06dc','b3c929242d1d033321c1f613748f52e6'),
 ('public._reclaim_released_ride(uuid)','9d51a1b2e70d44c87c19f21c3c3591c6','046c5e1c2aff7bdded4cf73b244ed575'),
 ('public.admin_driver_cancellation_summary(integer)','b66aa68ef18e5036ed87128358ed0423','12a3966912b546f3c73ea6fe10e95f9b'),
 ('public.accept_ride_v2(uuid,uuid)','bf48ed429bebee25eccf9390ac3b56c0','e40e452424b7a8d8118bda121256c169'),
 ('public.enforce_ride_update_columns()','2291e64eda11e941e0d2903af2c4b5d1','4b08ffa8e2df4e03e991cd0f888bb2d6'),
 ('public.admin_assign_ride_to_driver(uuid,uuid,text)','b74ff9ea6ab17c6aa64148297e64bcf3','f5e0a0a60d22890ed01e7559e8d51da0'),
 ('public.admin_offer_ride_to_driver(uuid,uuid)','acb8692ca5d6ea8cfe0211646996a9a7','1ad34cdaf337de25bcaab755cf3b1b7d'),
 ('public.admin_ride_assist_candidates(uuid,text)','a858e14c0195e64bceb8c77417c4e472','354022e10fbd7fe8a3d2417c791e264b'),
 ('public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)',NULL,'030ef9f5781c0c30399208c26f76f055'),
 ('public.tg_rides_redispatch_notice()',NULL,'ca311ce9ff05857889c7dc619b664bef');
DO $guard$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM rehearsal.body_inventory WHERE starting_md5 IS NOT NULL LOOP
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=r.signature::regprocedure) IS DISTINCT FROM r.starting_md5 THEN
   RAISE EXCEPTION '00784 scaffold: % does not match its repository body',r.signature;
  END IF;
 END LOOP;
END $guard$;

CREATE OR REPLACE FUNCTION public.notify_driver_new_offer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_driver_user_id UUID;
  v_ride           rides%ROWTYPE;
  v_service_key    TEXT;
  v_headers        JSONB;
  v_trip_km        NUMERIC;
  v_pickup_short   TEXT;
  v_title          TEXT;
  v_body           TEXT;
  v_fare_label     TEXT;
BEGIN
  SELECT user_id INTO v_driver_user_id
  FROM driver_profiles
  WHERE id = NEW.driver_profile_id;

  IF v_driver_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = NEW.ride_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- Trip distance (pickup -> dropoff), not driver->pickup. Always
  -- populated for a real ride; never the misleading "0.0 km".
  v_trip_km := ROUND(COALESCE(v_ride.estimated_distance_m, 0)::numeric / 1000.0, 1);

  v_pickup_short := LEFT(COALESCE(v_ride.pickup_address, ''), 50);
  IF LENGTH(COALESCE(v_ride.pickup_address, '')) > 50 THEN
    v_pickup_short := v_pickup_short || '…';
  END IF;

  v_fare_label := COALESCE(v_ride.estimated_fare_cup, 0)::TEXT || ' CUP';

  v_title := CASE WHEN COALESCE(current_setting('app.ride_fare_raise', true), '') = '1'
                  THEN 'El pasajero subió la oferta'  -- 00708: set by raise_ride_fare
                  ELSE 'Viaje disponible cerca' END;
  v_body  := 'Recogida: ' || v_pickup_short
    || CASE WHEN v_trip_km > 0 THEN ' · Viaje ' || v_trip_km || ' km' ELSE '' END
    || ' · ' || v_fare_label;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := jsonb_build_object(
      'user_id',  v_driver_user_id::text,
      'title',    v_title,
      'body',     v_body,
      'category', 'ride_offer',
      'data', jsonb_build_object(
        'type',       'ride_offer',
        'ride_id',    NEW.ride_id::text,
        'offer_id',   NEW.id::text,
        'expires_at', NEW.expires_at,
        'service_type', v_ride.service_type
      )
    )
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_driver_new_offer] exception for offer %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_dispatch_retry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_service_key TEXT;
  v_headers     JSONB;
  v_body        TEXT;
BEGIN
  IF NEW.status <> 'searching' THEN RETURN NEW; END IF;
  -- 00708: the round a raise starts; the rider just raised and needs no "Seguimos buscando".
  IF COALESCE(current_setting('app.ride_fare_raise', true), '') = '1' THEN RETURN NEW; END IF;
  IF NEW.dispatch_round IS NULL OR OLD.dispatch_round IS NULL THEN RETURN NEW; END IF;
  IF NEW.dispatch_round <= OLD.dispatch_round THEN RETURN NEW; END IF;
  IF NEW.dispatch_round NOT IN (2, 3) THEN RETURN NEW; END IF;
  IF NEW.customer_id IS NULL THEN RETURN NEW; END IF;

  v_body := CASE NEW.dispatch_round
    WHEN 2 THEN 'Seguimos buscando un conductor cercano. Gracias por tu paciencia.'
    WHEN 3 THEN 'Ampliamos la búsqueda a más conductores. Pronto te confirmamos.'
    ELSE 'Seguimos buscando conductor.'
  END;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := jsonb_build_object(
      'user_id', NEW.customer_id::text,
      'title',   'Buscando conductor',
      'body',    v_body,
      'category', 'ride_matching',
      'data', jsonb_build_object(
        'type',           'ride_matching',
        'ride_id',        NEW.id::text,
        'dispatch_round', NEW.dispatch_round
      )
    )
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cleanup_orphan_searching_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_count   INTEGER;
  v_abandon INTEGER;
BEGIN
  SELECT ((value #>> '{}')::INTEGER) INTO v_abandon
  FROM platform_config WHERE key = 'searching_abandon_seconds';
  v_abandon := COALESCE(v_abandon, 180);

  UPDATE rides
  SET status = 'canceled',
      cancellation_reason = 'searching_abandoned',
      canceled_at = now()
  WHERE status = 'searching'
    AND CASE
          WHEN is_scheduled = TRUE AND scheduled_at IS NOT NULL
            THEN scheduled_at     < now() - (v_abandon || ' seconds')::interval
          ELSE     searching_seen_at < now() - (v_abandon || ' seconds')::interval
        END;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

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
      -- p.ej. el cliente ya tiene otro ride activo → conflicto con el índice único. No abortar el
      -- batch: dejar este ride pending (se reintenta el próximo tick / cuando se libere el otro).
      RAISE WARNING 'activate_scheduled_rides: ride % no activado (%) — queda pending, reintenta', v_ride.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_activated;
END;
$function$;

-- Unmodified generic driver RPC: the new FSM must not bypass cancellation.
CREATE OR REPLACE FUNCTION public.update_ride_status_v2(p_ride_id uuid, p_new_status text, p_driver_lat double precision DEFAULT NULL::double precision, p_driver_lng double precision DEFAULT NULL::double precision, p_no_gps_mode boolean DEFAULT false, p_confirm_far boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ride          rides%ROWTYPE;
  v_driver_user_id UUID;
  v_driver_pos    GEOGRAPHY;
  v_distance_m    DOUBLE PRECISION;
  v_target        GEOGRAPHY;
  v_target_label  TEXT;
  v_target_es     TEXT;
  v_trail_since   TIMESTAMPTZ;
  v_trail_at      TIMESTAMPTZ;
  v_threshold_m   INTEGER := 100;
  v_bypass_max_m  INTEGER := 500;
BEGIN
  -- RLC-01 (audit round 6): reject terminal / payment-bearing transitions.
  -- complete_ride_and_pay is the ONLY path allowed to set 'completed' (it moves
  -- money + writes the final snapshot); cancel_ride owns 'canceled'/'disputed'.
  -- The FSM trigger allows in_progress->completed for role 'driver' and cannot
  -- distinguish complete_ride_and_pay's UPDATE from a raw one, so the guard must
  -- live in this RPC.
  IF p_new_status IN ('completed', 'canceled', 'disputed') THEN
    RAISE EXCEPTION 'use complete_ride_and_pay / cancel_ride for terminal transitions';
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF v_ride IS NULL THEN
    RAISE EXCEPTION 'Ride not found';
  END IF;

  SELECT user_id INTO v_driver_user_id FROM driver_profiles WHERE id = v_ride.driver_id;
  IF NOT is_admin() AND auth.uid() IS DISTINCT FROM v_driver_user_id THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF p_new_status = 'arrived_at_pickup' THEN
    v_target := v_ride.pickup_location::geography;
    v_target_label := 'pickup';
    v_target_es := 'punto de recogida';
    v_trail_since := COALESCE(v_ride.accepted_at, v_ride.created_at);
  ELSIF p_new_status = 'arrived_at_destination' THEN
    v_target := v_ride.dropoff_location::geography;
    v_target_label := 'destination';
    v_target_es := 'destino';
    -- Solo el tramo en curso: pasar cerca del destino camino a la recogida
    -- no debe habilitar la llegada.
    v_trail_since := COALESCE(v_ride.pickup_at, v_ride.accepted_at, v_ride.created_at);
  ELSE
    -- BUG-254: cast text -> ride_status. BUG-255: removed the
    -- "UPDATE rides SET driver_en_route_at = ..." line because that
    -- column does not exist; status='driver_en_route' + updated_at
    -- already track the transition.
    UPDATE rides SET status = p_new_status::ride_status, updated_at = now() WHERE id = p_ride_id;
    IF p_new_status = 'in_progress' THEN
      UPDATE rides SET pickup_at = COALESCE(pickup_at, now()) WHERE id = p_ride_id;
    END IF;
    RETURN jsonb_build_object('success', true, 'gated', false, 'new_status', p_new_status);
  END IF;

  -- BUG-246: rider consented to no-GPS mode -> skip proximity gate entirely
  IF v_ride.driver_gps_status = 'rider_consented' THEN
    UPDATE rides SET status = p_new_status::ride_status, updated_at = now() WHERE id = p_ride_id;
    IF p_new_status = 'arrived_at_pickup' THEN
      UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, now()) WHERE id = p_ride_id;
    END IF;
    RETURN jsonb_build_object(
      'success', true,
      'gated', false,
      'new_status', p_new_status,
      'rider_consented_no_gps', true
    );
  END IF;

  -- Path B: con coordenadas, la verja de proximidad en vivo (B.1 / B.2 / B.3 / B.4).
  -- Sin coordenadas se cae directo al rastro (Path C).
  IF p_driver_lat IS NOT NULL AND p_driver_lng IS NOT NULL THEN
    v_driver_pos := ST_SetSRID(ST_MakePoint(p_driver_lng, p_driver_lat), 4326)::geography;
    v_distance_m := ST_Distance(v_driver_pos, v_target);

    -- Path B.1: GPS within threshold -> auto-allow
    IF v_distance_m <= v_threshold_m THEN
      UPDATE rides SET
        status = p_new_status::ride_status,
        gps_check_distance_m = v_distance_m::integer,
        updated_at = now()
      WHERE id = p_ride_id;
      IF p_new_status = 'arrived_at_pickup' THEN
        UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, now()) WHERE id = p_ride_id;
      END IF;
      RETURN jsonb_build_object('success', true, 'gated', false, 'new_status', p_new_status, 'distance_m', v_distance_m::integer);
    END IF;

    -- Path B.2: rider already confirmed bypass (GPS jitter case)
    IF v_ride.gps_override_confirmed_at IS NOT NULL
       AND v_ride.gps_override_confirmed_at > now() - INTERVAL '5 minutes' THEN
      UPDATE rides SET status = p_new_status::ride_status, gps_check_distance_m = v_distance_m::integer, updated_at = now() WHERE id = p_ride_id;
      IF p_new_status = 'arrived_at_pickup' THEN
        UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, now()) WHERE id = p_ride_id;
      END IF;
      RETURN jsonb_build_object('success', true, 'gated', false, 'new_status', p_new_status, 'distance_m', v_distance_m::integer, 'rider_bypass_used', true);
    END IF;

    -- Path B.3: between threshold and bypass max -> request rider confirm
    IF v_distance_m <= v_bypass_max_m THEN
      UPDATE rides SET gps_override_requested_at = now(), gps_check_distance_m = v_distance_m::integer WHERE id = p_ride_id;
      RETURN jsonb_build_object('success', false, 'gated', true, 'reason', 'pending_rider_confirmation', 'distance_m', v_distance_m::integer, 'target', v_target_label, 'threshold_m', v_threshold_m);
    END IF;

    -- Path B.4 (fix viaje b428022b): pin de destino mal geocodificado. A más de
    -- v_bypass_max_m del pin, el conductor puede confirmar explícitamente que el
    -- pasajero ya llegó (p_confirm_far=true desde el modal de la app). Se guarda
    -- la posición real como actual_dropoff_location y se emite validation_event
    -- para revisión en admin y corrección del geocoder. Solo destino: en pickup
    -- el override del conductor permitiría inflar el cargo por espera.
    IF p_new_status = 'arrived_at_destination' AND p_confirm_far THEN
      UPDATE rides SET
        status = p_new_status::ride_status,
        gps_check_distance_m = v_distance_m::integer,
        completed_far_from_pin = true,
        actual_dropoff_location = v_driver_pos,
        updated_at = now()
      WHERE id = p_ride_id;
      INSERT INTO validation_events (driver_id, event_type, ride_id, properties)
      VALUES (
        v_driver_user_id,
        'arrived_far_from_pin',
        p_ride_id,
        jsonb_build_object(
          'distance_m', v_distance_m::integer,
          'driver_lat', p_driver_lat,
          'driver_lng', p_driver_lng,
          'bypass_max_m', v_bypass_max_m
        )
      );
      RETURN jsonb_build_object(
        'success', true,
        'gated', false,
        'new_status', p_new_status,
        'distance_m', v_distance_m::integer,
        'far_from_pin_override', true
      );
    END IF;
  END IF;

  -- Path C: sin coordenadas, o demasiado lejos. Último recurso antes de
  -- rechazar: ¿el rastro GPS del propio viaje ya prueba que estuvo ahí?
  -- Cubre el corte de red al llegar — los breadcrumbs se bufferean y se
  -- reinyectan al reconectar, el toque de estado no.
  -- Usa idx_ride_locations_ride (ride_id, recorded_at DESC).
  SELECT MIN(GREATEST(le.recorded_at, le.received_at)) INTO v_trail_at
  FROM ride_location_events le
  WHERE le.ride_id = p_ride_id
    -- 00692: only this driver's points. Since 00686 a ride can keep the points of a
    -- driver it was taken from, and one near the target would prove nothing here.
    AND le.driver_id = v_ride.driver_id
    AND le.recorded_at >= v_trail_since
    AND ST_Distance(le.location::geography, v_target) <= v_threshold_m;

  IF v_trail_at IS NOT NULL THEN
    UPDATE rides SET
      status = p_new_status::ride_status,
      gps_check_distance_m = COALESCE(v_distance_m::integer, gps_check_distance_m),
      updated_at = now()
    WHERE id = p_ride_id;
    IF p_new_status = 'arrived_at_pickup' THEN
      -- 00659: bill from when the server received the point, or the
      -- phone's time if later. The phone's time alone can be backdated,
      -- and the wait charge is (pickup_at - driver_arrived_at).
      UPDATE rides SET driver_arrived_at = COALESCE(driver_arrived_at, v_trail_at) WHERE id = p_ride_id;
    END IF;
    RETURN jsonb_build_object(
      'success', true,
      'gated', false,
      'new_status', p_new_status,
      'distance_m', v_distance_m::integer,
      'offline_trail_used', true,
      'trail_arrived_at', v_trail_at
    );
  END IF;

  -- Path D: ni coordenadas en vivo ni rastro que lo respalde -> rechazar.
  IF p_driver_lat IS NULL OR p_driver_lng IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'No pudimos leer tu GPS. Activa la ubicación e intenta de nuevo; si sigue fallando, el pasajero puede confirmar por ti.',
      DETAIL  = 'gps_required';
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = 'P0001',
    MESSAGE = format('Estás a %s m del %s. Acércate más para confirmar.', v_distance_m::integer, v_target_es),
    DETAIL  = 'too_far_for_bypass';
END;
$function$;

REVOKE ALL ON FUNCTION public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean) TO authenticated,service_role;
DO $dependency$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean)'::regprocedure) <> 'e856be9516009c86bb038c0cbb90f4c9' THEN
  RAISE EXCEPTION '00784 scaffold: generic driver RPC does not match 00692';
 END IF;
END $dependency$;
