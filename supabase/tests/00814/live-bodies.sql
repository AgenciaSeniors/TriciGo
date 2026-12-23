-- Byte for byte from production, read on 2026-12-23. complete_ride_and_pay is not here: 00744 leaves its body.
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

  -- 00753: stale/manual pending offers never override this ride's permanent exclusion.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=p_ride_id AND x.driver_profile_id=p_driver_id) THEN
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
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

  -- 00781: his offer before his profile, the order of accept_ride_v2 and set_my_cargo_only.
  PERFORM 1 FROM public.ride_offers
   WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_profile_id FOR UPDATE;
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
    IF SQLERRM LIKE '%rides_one_active_per_customer%' THEN  -- 00739: the rider's slot, not the driver
      RETURN jsonb_build_object('error', 'rider_busy');
    END IF;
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
          'body', CASE WHEN v_ride.scheduled_at > now() THEN 'Para las '  -- 00739: a ride for later says its hour
                    || to_char(v_ride.scheduled_at AT TIME ZONE public.cuba_tz(v_ride.scheduled_at), 'FMHH12:MI')
                    || CASE WHEN extract(hour FROM v_ride.scheduled_at AT TIME ZONE public.cuba_tz(v_ride.scheduled_at)) < 12
                            THEN ' a. m.' ELSE ' p. m.' END || ' (hora de Cuba). ' ELSE '' END
                  || 'Recogida: ' || left(COALESCE(v_ride.pickup_address, '—'), 60)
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

CREATE OR REPLACE FUNCTION public._waypoint_pricing(p_ride_id uuid, p_extra_lat double precision DEFAULT NULL::double precision, p_extra_lng double precision DEFAULT NULL::double precision)
 RETURNS TABLE(path_road_m integer, extra_road_m integer, surcharge_cup integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride       rides%ROWTYPE;
  v_direct_m   numeric;
  v_path_m     numeric;
  v_extra_road numeric;
  v_per_km     numeric;
  v_surge      numeric;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, 0, 0; RETURN;
  END IF;

  v_surge := COALESCE(NULLIF(v_ride.surge_multiplier, 0), 1.0);

  v_direct_m := ST_Length(
    ST_MakeLine(v_ride.pickup_location::geometry, v_ride.dropoff_location::geometry)::geography
  );

  WITH pts AS (
    SELECT v_ride.pickup_location::geometry AS geom, 0 AS ord
    UNION ALL
    SELECT w.location::geometry, w.sort_order + 1
      FROM ride_waypoints w WHERE w.ride_id = p_ride_id
    UNION ALL
    SELECT ST_SetSRID(ST_MakePoint(p_extra_lng, p_extra_lat), 4326), 9000
      WHERE p_extra_lat IS NOT NULL AND p_extra_lng IS NOT NULL
    UNION ALL
    SELECT v_ride.dropoff_location::geometry, 9999
  )
  SELECT ST_Length(ST_MakeLine(geom ORDER BY ord)::geography) INTO v_path_m FROM pts;

  IF v_path_m IS NULL THEN
    RETURN QUERY SELECT 0, 0, 0; RETURN;
  END IF;

  v_extra_road := GREATEST(v_path_m - v_direct_m, 0) * 1.3;

  v_per_km := COALESCE(
    v_ride.driver_custom_rate_cup,
    (SELECT per_km_rate_cup FROM service_type_configs
       WHERE slug = v_ride.service_type AND is_active = true LIMIT 1)
  );
  IF v_per_km IS NULL THEN
    RETURN QUERY SELECT ROUND(v_path_m * 1.3)::int, ROUND(v_extra_road)::int, 0; RETURN;
  END IF;

  RETURN QUERY SELECT
    ROUND(v_path_m * 1.3)::int,
    ROUND(v_extra_road)::int,
    ROUND(v_extra_road / 1000.0 * v_per_km * v_surge)::int;
END;
$function$;

CREATE OR REPLACE FUNCTION public.recalc_ride_estimate_with_waypoints(p_ride_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride                 rides%ROWTYPE;
  v_snap                 ride_pricing_snapshots%ROWTYPE;
  v_path_road_m          int;
  v_extra_road_m         int;
  v_surcharge            int;
  v_base                 int;
  v_new_total            int;
  v_dur_s                int;
  v_commission_rate      numeric;
  v_corp_commission_rate numeric;
  v_commission_amount    int;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_ride.status NOT IN (
    'searching','accepted','driver_en_route',
    'arrived_at_pickup','in_progress','arrived_at_destination'
  ) THEN RETURN; END IF;

  SELECT path_road_m, extra_road_m, surcharge_cup
    INTO v_path_road_m, v_extra_road_m, v_surcharge
  FROM public._waypoint_pricing(p_ride_id);

  IF v_path_road_m IS NULL OR v_path_road_m < 100 THEN RETURN; END IF;

  v_dur_s := ROUND((v_path_road_m / 1000.0) / 25.0 * 3600.0)::int;

  SELECT * INTO v_snap FROM ride_pricing_snapshots
   WHERE ride_id = p_ride_id AND snapshot_type = 'estimate' LIMIT 1;

  IF FOUND THEN
    -- 00708: the rider's raise is added last; pre_waypoints_total never holds it.
    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total - COALESCE(v_ride.fare_raise_cup, 0));
    v_new_total := v_base + v_surcharge + COALESCE(v_ride.fare_raise_cup, 0);

    SELECT (value #>> '{}')::NUMERIC INTO v_commission_rate
      FROM platform_config WHERE key = 'commission_rate';
    v_commission_rate := COALESCE(v_commission_rate, 0.15);
    IF v_ride.corporate_account_id IS NOT NULL THEN
      SELECT commission_percent / 100.0 INTO v_corp_commission_rate
        FROM corporate_accounts WHERE id = v_ride.corporate_account_id;
    END IF;
    IF v_corp_commission_rate IS NOT NULL AND v_corp_commission_rate < v_commission_rate THEN
      v_commission_amount := ROUND(v_new_total * v_corp_commission_rate)::int;
    ELSE
      v_commission_amount := ROUND(v_new_total * v_commission_rate)::int;
    END IF;

    UPDATE ride_pricing_snapshots SET
      pre_waypoints_total = COALESCE(pre_waypoints_total, total - COALESCE(v_ride.fare_raise_cup, 0)),  -- 00708
      distance_m          = v_path_road_m,
      duration_s          = v_dur_s,
      subtotal            = v_new_total,
      total               = v_new_total,
      commission_amount   = v_commission_amount
    WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';
  ELSE
    v_base := COALESCE(v_ride.estimated_fare_cup, 0);
    v_new_total := v_base + v_surcharge;
  END IF;

  UPDATE rides SET
    estimated_distance_m = v_path_road_m,
    estimated_duration_s = v_dur_s,
    estimated_fare_cup   = v_new_total,
    estimated_fare_trc   = v_new_total
  WHERE id = p_ride_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_recalc_fare_on_waypoint_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride_id uuid;
BEGIN
  v_ride_id := COALESCE(NEW.ride_id, OLD.ride_id);
  PERFORM public.recalc_ride_estimate_with_waypoints(v_ride_id);
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'tg_recalc_fare_on_waypoint_change failed for ride %: % %',
    v_ride_id, SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

