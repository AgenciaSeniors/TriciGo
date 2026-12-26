-- Production's bodies on 2026-12-25, byte for byte (scaffold.sql checks their md5).

CREATE OR REPLACE FUNCTION public._dispatch_same_test_world(p_customer_id uuid, p_driver_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_customer_id), false)
       = COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_driver_user_id), false);
$function$
;

CREATE OR REPLACE FUNCTION public._md_driver_allowed(p_driver_profile_id uuid, p_service_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_service_type = 'moto_deportiva' THEN
      EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
    -- 00781: a pilot in "Solo mensajería" gets deliveries. Every caller also refuses him passenger rides.
    ELSE NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
      OR EXISTS (SELECT 1 FROM public.driver_profiles WHERE id = p_driver_profile_id AND cargo_only)
  END
$function$
;

CREATE OR REPLACE FUNCTION public._ride_refused_by_mode(p_ride rides, p_driver_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT (NOT (COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria')
          AND EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = p_driver_id AND dp.cargo_only))
      OR (p_ride.service_type IS DISTINCT FROM 'bicicleta_envio'
          AND EXISTS (SELECT 1 FROM public.vehicles v
                       WHERE v.driver_id = p_driver_id AND v.is_active AND v.type = 'bicicleta'))
$function$
;

CREATE OR REPLACE FUNCTION public._ride_search_open(p_ride rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT NOT COALESCE(p_ride.is_scheduled, false) OR COALESCE(p_ride.scheduled_notified, false) $function$
;

CREATE OR REPLACE FUNCTION public._ride_search_started_at(p_ride rides)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT CASE WHEN NOT COALESCE(p_ride.is_scheduled, false) THEN p_ride.created_at WHEN NOT COALESCE(p_ride.scheduled_notified, false) THEN NULL ELSE COALESCE(p_ride.search_started_at, GREATEST(p_ride.created_at, p_ride.scheduled_at)) END $function$
;

CREATE OR REPLACE FUNCTION public._users_blocked(p_a uuid, p_b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.user_blocks ub
    WHERE (ub.blocker_id = p_a AND ub.blocked_id = p_b)
       OR (ub.blocker_id = p_b AND ub.blocked_id = p_a)
  )
$function$
;

CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;

  -- `#>> '{}'` unwraps the JSONB scalar safely whether it was written
  -- as a string ('"0.15"') or as a JSON number (0.15). Cast to NUMERIC
  -- after.
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;

  RETURN COALESCE(v_out, p_fallback);
END;
$function$
;

CREATE OR REPLACE FUNCTION public._vehicle_types_for_service(p_service_type text)
 RETURNS vehicle_type[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_service_type LIKE 'triciclo%' THEN ARRAY['triciclo'::public.vehicle_type]
    WHEN p_service_type LIKE 'moto%'     THEN ARRAY['moto'::public.vehicle_type]
    -- Confort only to Confort, as find_best_drivers does since 00650.
    WHEN p_service_type = 'auto_confort' THEN ARRAY['confort'::public.vehicle_type]
    WHEN p_service_type LIKE 'auto%'     THEN ARRAY['auto'::public.vehicle_type, 'confort'::public.vehicle_type]
    WHEN p_service_type = 'bicicleta_envio' THEN ARRAY['bicicleta'::public.vehicle_type]  -- 00781
    WHEN p_service_type = 'mensajeria'   THEN NULL
    ELSE ARRAY['triciclo'::public.vehicle_type]
  END
$function$
;

CREATE OR REPLACE FUNCTION public._vehicle_serves_ride(p_vehicle_id uuid, p_driver_id uuid, p_service_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- 00713: an active vehicle of this driver whose type serves the service
  -- (_vehicle_types_for_service; NULL, as for mensajeria, means any type).
  SELECT EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.id = p_vehicle_id AND v.driver_id = p_driver_id AND v.is_active
      AND (public._vehicle_types_for_service(p_service_type) IS NULL
           OR v.type = ANY (public._vehicle_types_for_service(p_service_type))))
$function$
;

CREATE OR REPLACE FUNCTION public._driver_can_serve_ride(p_driver_id uuid, p_service_type text, p_is_delivery boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.driver_id = p_driver_id
      AND v.is_active
      AND (public._vehicle_types_for_service(p_service_type) IS NULL
           OR v.type = ANY (public._vehicle_types_for_service(p_service_type)))
      AND (NOT p_is_delivery OR v.accepts_cargo IS TRUE)
      AND public._md_driver_allowed(p_driver_id, p_service_type)  -- 00679
      AND (p_is_delivery OR NOT EXISTS (
        SELECT 1 FROM public.driver_profiles dp WHERE dp.id = p_driver_id AND dp.cargo_only))  -- 00781
      AND (v.type <> 'bicicleta' OR p_service_type = 'bicicleta_envio')  -- 00781: 15 kg is checked only there
  )
$function$
;

CREATE OR REPLACE FUNCTION public._chosen_vehicle_carries(p_ride rides, p_driver_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT NOT (COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria')
      OR EXISTS (
        SELECT 1 FROM public.vehicles v
         LEFT JOIN public.delivery_details dd ON dd.ride_id = p_ride.id
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.accepts_cargo IS TRUE
           AND (dd.package_category IS NULL OR (
                 v.accepted_cargo_categories IS NOT NULL
                 AND array_length(v.accepted_cargo_categories, 1) > 0
                 AND dd.package_category = ANY(v.accepted_cargo_categories::text[])))
           AND (dd.estimated_weight_kg IS NULL
                OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= dd.estimated_weight_kg))
           AND (dd.package_length_cm IS NULL
                OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= dd.package_length_cm))
           AND (dd.package_width_cm IS NULL
                OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= dd.package_width_cm))
           AND (dd.package_height_cm IS NULL
                OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm)))
$function$
;

CREATE OR REPLACE FUNCTION public.find_best_drivers(p_pickup_lat double precision, p_pickup_lng double precision, p_service_type text, p_limit integer DEFAULT 5, p_radius_m integer DEFAULT 5000, p_is_delivery boolean DEFAULT false, p_estimated_trip_distance_m integer DEFAULT NULL::integer, p_package_category text DEFAULT NULL::text, p_estimated_weight_kg numeric DEFAULT NULL::numeric, p_package_length_cm integer DEFAULT NULL::integer, p_package_width_cm integer DEFAULT NULL::integer, p_package_height_cm integer DEFAULT NULL::integer, p_corporate_account_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, user_id uuid, distance_m double precision, match_score numeric, rating numeric, acceptance_rate numeric, composite double precision)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_pickup GEOGRAPHY;
  v_vehicle_types vehicle_type[];
  v_is_long_trip BOOLEAN;
  v_use_fleet_restriction BOOLEAN := false;
  v_hb_window_s NUMERIC;
BEGIN
  v_pickup := ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography;

  -- 00524: heartbeat freshness window from config. 0 (default) = no filter —
  -- with offers going to ALL candidates in parallel, a stale-GPS driver blocks
  -- nobody (the offer just expires). Setting N>0 restores the R5 hardening.
  v_hb_window_s := get_platform_config_numeric('dispatch_heartbeat_window_s', 0);

  v_vehicle_types := CASE
    WHEN p_service_type LIKE 'triciclo%' THEN ARRAY['triciclo'::vehicle_type]
    WHEN p_service_type LIKE 'moto%'     THEN ARRAY['moto'::vehicle_type]
    -- 00650: the rider of a Confort booking pays Confort, so only Confort
    -- vehicles get it (00263; lost in 00326). Auto bookings also go to
    -- Confort drivers, who see the fare in the offer.
    WHEN p_service_type = 'auto_confort' THEN ARRAY['confort'::vehicle_type]
    WHEN p_service_type LIKE 'auto%'     THEN ARRAY['auto'::vehicle_type, 'confort'::vehicle_type]
    WHEN p_service_type = 'bicicleta_envio' THEN ARRAY['bicicleta'::vehicle_type]  -- 00781
    WHEN p_service_type = 'mensajeria'   THEN NULL
    ELSE ARRAY['triciclo'::vehicle_type]
  END;

  v_is_long_trip := COALESCE(p_estimated_trip_distance_m, 0) > 10000;

  IF p_corporate_account_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM corporate_accounts ca
      WHERE ca.id = p_corporate_account_id
        AND ca.is_fleet_owner = true
        AND EXISTS (
          SELECT 1 FROM fleet_members fm
          JOIN driver_fleets df ON df.id = fm.fleet_id
          WHERE df.corporate_account_id = ca.id
            AND fm.status = 'active'
            AND fm.driver_id IS NOT NULL
        )
    ) INTO v_use_fleet_restriction;
  END IF;

  RETURN QUERY
  WITH eligible_drivers AS (
    SELECT
      dp.id              AS dp_id,
      dp.user_id         AS dp_user_id,
      dp.match_score     AS dp_match_score,
      dp.rating_avg      AS dp_rating,
      dp.acceptance_rate AS dp_acceptance,
      COALESCE(dp.total_rides_completed, 0) AS dp_total_rides,
      ST_Distance(dp.current_location::geography, v_pickup) AS dist_m,
      (
        SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (r.accepted_at - r.created_at))), 300)
        FROM rides r
        WHERE r.driver_id = dp.id
          AND r.status = 'completed'
          AND r.created_at > NOW() - INTERVAL '30 days'
          AND r.accepted_at IS NOT NULL
      )::DOUBLE PRECISION AS avg_response_s
    FROM driver_profiles dp
    INNER JOIN vehicles v ON v.driver_id = dp.id AND v.is_active = true
    LEFT JOIN cities c ON c.id = dp.city_id
    WHERE dp.is_online = true
      AND (
        v_hb_window_s <= 0
        OR dp.last_heartbeat_at IS NULL
        OR dp.last_heartbeat_at > now() - make_interval(secs => v_hb_window_s)
      )
      AND dp.status = 'approved'
      AND dp.is_financially_eligible = true
      AND NOT dp.is_on_break
      AND dp.match_score > 10
      AND (v_vehicle_types IS NULL OR v.type = ANY(v_vehicle_types))
      AND public._md_driver_allowed(dp.id, p_service_type)  -- 00679
      AND NOT public._driver_offers_paused(dp.id)  -- 00726
      AND (NOT p_is_delivery OR v.accepts_cargo = true)
      AND (p_is_delivery OR NOT dp.cargo_only)  -- 00781
      AND (v.type <> 'bicicleta' OR p_service_type = 'bicicleta_envio')  -- 00781: 15 kg is checked only there
      AND (
        p_package_category IS NULL
        OR (
          v.accepted_cargo_categories IS NOT NULL
          AND array_length(v.accepted_cargo_categories, 1) > 0
          AND p_package_category = ANY(v.accepted_cargo_categories::text[])
        )
      )
      AND (
        p_estimated_weight_kg IS NULL
        OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= p_estimated_weight_kg)
      )
      AND (
        p_package_length_cm IS NULL
        OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= p_package_length_cm)
      )
      AND (
        p_package_width_cm IS NULL
        OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= p_package_width_cm)
      )
      AND (
        p_package_height_cm IS NULL
        OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= p_package_height_cm)
      )
      AND (p_radius_m <= 0 OR ST_DWithin(dp.current_location::geography, v_pickup, p_radius_m)) AND ST_Y(dp.current_location::geometry) BETWEEN 19.3 AND 23.7 AND ST_X(dp.current_location::geometry) BETWEEN -85.2 AND -73.8
      AND (c.id IS NULL OR c.is_active = true)
      AND NOT EXISTS (
        SELECT 1 FROM rides r
        WHERE r.driver_id = dp.id
          AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')
      )
      AND (
        (dp.preferences->>'max_distance_km') IS NULL
        OR ST_Distance(dp.current_location::geography, v_pickup)
           <= ((dp.preferences->>'max_distance_km')::int * 1000)
      )
      AND (
        NOT v_is_long_trip
        OR (dp.preferences->>'accepts_long_trips') IS NULL
        OR (dp.preferences->>'accepts_long_trips')::boolean IS TRUE
      )
      AND (
        NOT v_use_fleet_restriction
        OR EXISTS (
          SELECT 1 FROM fleet_members fm
          JOIN driver_fleets df ON df.id = fm.fleet_id
          WHERE df.corporate_account_id = p_corporate_account_id
            AND fm.driver_id = dp.user_id
            AND fm.status = 'active'
        )
      )
  )
  SELECT
    ed.dp_id, ed.dp_user_id, ed.dist_m,
    ed.dp_match_score, ed.dp_rating, ed.dp_acceptance,
    (
      0.30 * (1.0 - LEAST(ed.dist_m / GREATEST(p_radius_m, 10000)::DOUBLE PRECISION, 1.0)) +
      0.25 * (COALESCE(ed.dp_match_score, 50)::DOUBLE PRECISION / 100.0) +
      0.20 * (COALESCE(ed.dp_rating, 4.0)::DOUBLE PRECISION / 5.0) +
      0.10 * (COALESCE(ed.dp_acceptance, 80)::DOUBLE PRECISION / 100.0) +
      0.10 * (1.0 - LEAST(ed.avg_response_s / 300.0, 1.0)) +
      0.05 * LEAST(ed.dp_total_rides::DOUBLE PRECISION / 100.0, 1.0)
    ) AS composite
  FROM eligible_drivers ed
  ORDER BY composite DESC
  LIMIT (CASE WHEN p_limit > 0 THEN p_limit END);
END;
$function$
;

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

  -- 00739: a scheduled ride is offered only once activate_scheduled_rides opened its search
  -- (it replaces the ten-minute window of 00753).
  IF NOT public._ride_search_open(v_ride) THEN
    RETURN jsonb_build_object('success', true, 'offers_created', 0,
                              'dispatch_round', v_ride.dispatch_round,
                              'deferred', 'scheduled_not_due');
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
  v_eff_radius := CASE WHEN get_platform_config_numeric('dispatch_stage1_seconds', 45) > 0  AND get_platform_config_numeric('dispatch_stage1_radius_m', 8000) > 0  AND public._ride_search_started_at(v_ride) > now() - make_interval(secs => get_platform_config_numeric('dispatch_stage1_seconds', 45)) THEN GREATEST(0, get_platform_config_numeric('dispatch_stage1_radius_m', 8000))::int ELSE GREATEST(0, get_platform_config_numeric('dispatch_max_radius_m', 0))::int END;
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

CREATE OR REPLACE FUNCTION public._ride_service_change_error(p_ride rides, p_service_type text, p_fare_cup integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_svc public.service_type_configs%ROWTYPE;
  v_zone_min integer;
  v_around_km numeric;
BEGIN
  IF p_ride.status <> 'searching' THEN
    RETURN 'ride_not_searching';
  END IF;
  -- The change dispatches the ride at once, and a driver who accepts it hours early is
  -- cancelled by stale_pre_pickup (00282). The predicate of on_ride_insert_dispatch.
  IF COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now() THEN
    RETURN 'scheduled_not_due';
  END IF;
  IF COALESCE(p_ride.ride_mode, 'passenger') <> 'passenger' THEN
    RETURN 'cargo_not_supported';
  END IF;
  IF p_ride.corporate_account_id IS NOT NULL THEN
    RETURN 'corporate_not_supported';
  END IF;
  -- A prepaid ride cannot change its amount silently. Mixed can: its wallet part is capped at
  -- the balance when the ride completes.
  IF p_ride.payment_method::text NOT IN ('cash', 'tricicoin', 'mixed') THEN
    RETURN 'payment_method_not_supported';
  END IF;
  -- An accepted invitee would be charged a share of a fare they never saw.
  IF EXISTS (SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride.id) THEN
    RETURN 'split_not_supported';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ride_waypoints w WHERE w.ride_id = p_ride.id) THEN
    RETURN 'waypoints_not_supported';
  END IF;
  IF NULLIF(btrim(COALESCE(p_service_type, '')), '') IS NULL THEN
    RETURN 'invalid_service_type';
  END IF;
  IF p_service_type = p_ride.service_type THEN
    RETURN 'same_service_type';
  END IF;
  -- A passenger ride only goes to a type that carries passengers: max_passengers 0 marks a
  -- cargo type (mensajeria, or triciclo_cargo from 00058 if it is ever activated).
  SELECT * INTO v_svc FROM public.service_type_configs WHERE slug = p_service_type AND is_active;
  IF NOT FOUND OR p_service_type IN ('mensajeria', 'moto_deportiva')  -- 00679: never changed into Moto Deportiva
     OR COALESCE(v_svc.max_passengers, 0) <= 0 THEN
    RETURN 'service_type_unavailable';
  END IF;
  IF COALESCE(p_ride.passenger_count, 1) > v_svc.max_passengers THEN
    RETURN 'too_many_passengers';
  END IF;
  IF p_fare_cup IS NULL OR p_fare_cup < v_svc.min_fare_cup THEN
    RETURN 'fare_below_minimum';
  END IF;
  -- 00725: the zone minimum of the new type (the airport). It always widens the
  -- range below; it is a floor only with zone_fare_floor_enforced on. A failed
  -- lookup means no zone.
  BEGIN
    SELECT zm.min_fare_cup INTO v_zone_min
    FROM public._zone_fare_minimum(p_service_type, p_ride.ride_mode,
                                   p_ride.pickup_location, p_ride.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
  END;
  IF v_zone_min IS NOT NULL AND p_fare_cup < v_zone_min AND public._zone_fare_floor_enforced() THEN
    RETURN 'fare_below_minimum';
  END IF;
  -- A typo guard: at most five times the larger of the current fare and the new type's minimum
  -- fare. The minimum keeps the bound usable for a ride with a 0 fare and for a much pricier type.
  -- 00813: a car's fare through the bay tunnel says little about a tricycle's, which goes
  -- round the bay: the new type's fare for twice the shortest way round widens the bound.
  BEGIN
    v_around_km := public._vehicle_bay_detour_km(p_service_type, p_ride.pickup_location, p_ride.dropoff_location);
  EXCEPTION WHEN OTHERS THEN
    v_around_km := NULL;
  END;
  IF p_fare_cup > 5 * GREATEST(COALESCE(p_ride.estimated_fare_cup, 0), v_svc.min_fare_cup,
                               COALESCE(v_zone_min, 0),
                               COALESCE(v_svc.base_fare_cup + v_svc.per_km_rate_cup * 2 * v_around_km, 0)) THEN
    RETURN 'fare_out_of_range';
  END IF;
  -- complete_ride_and_pay charges a TriciCoin ride from the rider's customer_cash, uncapped, and
  -- that balance may not go negative: a fare the rider cannot pay would leave the driver unable
  -- to finish the ride. The rider app books it only with 1.2 times the fare.
  IF p_ride.payment_method::text = 'tricicoin' AND NOT EXISTS (
       SELECT 1 FROM public.wallet_accounts w
       WHERE w.user_id = p_ride.customer_id
         AND w.account_type = 'customer_cash'
         AND w.balance - COALESCE(w.held_balance, 0) >= ceil(p_fare_cup * 1.2)) THEN
    RETURN 'rider_balance_too_low';
  END IF;
  RETURN NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public._apply_ride_service_change(p_ride_id uuid, p_service_type text, p_fare_cup integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride     public.rides%ROWTYPE;
  v_err      text;
  v_old_fare integer;
  v_cooldown integer;
BEGIN
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ride_not_found';
  END IF;
  v_err := public._ride_service_change_error(v_ride, p_service_type, p_fare_cup);
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION '%', v_err;
  END IF;
  v_old_fare := v_ride.estimated_fare_cup;  -- step 1 overwrites v_ride; step 3 compares with it

  -- 1. The estimate row first: complete_ride_and_pay charges its total, and the discount
  --    trigger below reads it as the fare base.
  v_ride.service_type       := p_service_type;
  v_ride.estimated_fare_cup := p_fare_cup;
  v_ride.estimated_fare_trc := p_fare_cup;  -- 1 TRC = 1 CUP: cupToTrc is the identity
  PERFORM public._write_ride_estimate_snapshot(v_ride, true);
  IF NOT EXISTS (
    SELECT 1 FROM public.ride_pricing_snapshots
    WHERE ride_id = p_ride_id AND snapshot_type = 'estimate' AND total = p_fare_cup
  ) THEN
    RAISE EXCEPTION 'snapshot_failed';
  END IF;

  -- 2. The ride. Setting discount_amount_cup fires tg_rides_validate_promo_discount, which
  --    recomputes the promo, partner and shared-ride discounts on the new fare and clears
  --    shared_ride off triciclo; the flag makes it do so for a super_admin too.
  --    tg_rides_validate_insurance recomputes the premium on its own. surge_multiplier stays as
  --    it was: a rider may not change it, and the snapshot only records it.
  PERFORM set_config('app.force_discount_recompute', '1', true);
  UPDATE public.rides
     SET service_type        = p_service_type,
         estimated_fare_cup  = p_fare_cup,
         estimated_fare_trc  = p_fare_cup,
         fare_raise_pct      = 0,     -- 00708: the new type has its own price
         fare_raise_cup      = 0,
         fare_raised_at      = NULL,
         discount_amount_cup = discount_amount_cup
   WHERE id = p_ride_id;
  PERFORM set_config('app.force_discount_recompute', '', true);

  -- 3. Offers. dispatch_ride re-offers an 'expired' row once its expiry is older than
  --    reoffer_cooldown_s, and never a 'superseded' one (00524), so no offer is superseded here:
  --    * on a fare up or the same fare, the pending or expired offer of a driver whose vehicle can
  --      serve the new type (auto_standard and auto_confort share their drivers) is back-dated
  --      past the cooldown. The dispatch_ride below re-offers it at once, on the same row, with a
  --      fresh TTL and a push (trg_notify_driver_reoffer), if find_best_drivers still returns
  --      that driver (online, free, in range); otherwise a later dispatch can;
  --    * every other pending offer only expires: the driver's card may still show the old type
  --      and price, so it must not be acceptable from it. A driver who cannot serve the new type
  --      stays out (find_best_drivers filters the vehicle type) until the ride comes back to a
  --      type they serve; on a fare down, re-dispatch offers the new fare once the cooldown has
  --      passed.
  --    Rejected and accepted offers stay as they are; a pending proposal is void.
  IF p_fare_cup >= COALESCE(v_old_fare, 0) THEN
    -- Read as dispatch_ride reads it.
    v_cooldown := GREATEST(0, public.get_platform_config_numeric('reoffer_cooldown_s', 120))::int;
    UPDATE public.ride_offers o SET status = 'expired', expires_at = now() - make_interval(secs => v_cooldown + 1)
     WHERE o.ride_id = p_ride_id AND o.status IN ('pending', 'expired')
       AND public._driver_can_serve_ride(o.driver_profile_id, p_service_type, false);
  END IF;
  UPDATE public.ride_offers o SET status = 'expired', expires_at = LEAST(o.expires_at, now())
   WHERE o.ride_id = p_ride_id AND o.status = 'pending';
  UPDATE public.ride_service_proposals SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';
  PERFORM public.dispatch_ride(p_ride_id);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.notify_offline_drivers_for_searching_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_enabled      TEXT;
  v_after_s      INT;
  v_cooldown_s   INT;
  v_service_key  TEXT;
  v_headers      JSONB;
  v_group        RECORD;
  v_user_ids     JSONB;
  v_dp_ids       UUID[];
  v_total        INT := 0;
  v_title        TEXT;
  v_body         TEXT;
  v_daily_cap     INT;   -- 00714
  v_ignored_limit INT;   -- 00714
  v_pause_days    INT;   -- 00714
  v_today         DATE;  -- 00714
BEGIN
  -- Kill switch. jsonb value read via #>> '{}' matches both boolean false and
  -- string "false" (platform_config jsonb trap).
  SELECT COALESCE((value #>> '{}'), 'true') INTO v_enabled
  FROM platform_config WHERE key = 'reactivation_push_enabled';
  IF v_enabled IN ('false', 'f') THEN RETURN 0; END IF;

  v_after_s    := GREATEST(0, get_platform_config_numeric('reactivation_push_after_s', 60))::int;
  v_cooldown_s := GREATEST(60, get_platform_config_numeric('reactivation_push_cooldown_s', 1800))::int;
  v_daily_cap     := GREATEST(0, get_platform_config_numeric('reactivation_push_daily_cap', 2))::int;            -- 00714
  v_ignored_limit := GREATEST(0, get_platform_config_numeric('reactivation_push_ignored_limit', 5))::int;        -- 00714
  v_pause_days    := GREATEST(1, get_platform_config_numeric('reactivation_push_ignored_pause_days', 7))::int;  -- 00714
  v_today         := (now() AT TIME ZONE 'America/Havana')::date;                                              -- 00714

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN 0; END IF;
  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  -- One push batch per vehicle-type label so the copy can name the service.
  -- Stamping the cooldown between groups dedupes drivers who match several
  -- searching rides of different types.
  FOR v_group IN
    SELECT
      CASE
        WHEN r.service_type LIKE 'triciclo%' THEN 'triciclo'
        WHEN r.service_type = 'moto_deportiva' THEN 'moto_deportiva'
        WHEN r.service_type LIKE 'moto%'     THEN 'moto'
        WHEN r.service_type = 'auto_confort' THEN 'confort'
        WHEN r.service_type LIKE 'auto%'     THEN 'auto'
        WHEN r.service_type = 'bicicleta_envio' THEN 'bicicleta'  -- 00781
        WHEN r.service_type = 'mensajeria'   THEN 'mensajeria'
        ELSE 'triciclo'
      END AS label,
      -- 00716 (TG-9): a delivery, by the rule dispatch_ride uses.
      (r.ride_mode = 'cargo' OR r.service_type = 'mensajeria') AS is_cargo
    FROM rides r
    WHERE r.status = 'searching'
      AND public._ride_search_started_at(r) <= now() - make_interval(secs => v_after_s)  -- 00739
    GROUP BY 1, 2
    ORDER BY 2 DESC, 1  -- 00716: delivery groups first
  LOOP
    -- Candidates: approved + OFFLINE, financially eligible, active vehicle of
    -- the requested type (auto covers confort; mensajería = any cargo vehicle),
    -- not blocked either way with ANY searching customer of this group, and
    -- outside their reactivation cooldown. No geographic filter — the user's
    -- explicit choice while the whole fleet is in Havana (conscious debt:
    -- add a radius when multi-province supply exists).
    SELECT array_agg(DISTINCT dp.id), jsonb_agg(DISTINCT dp.user_id)
      INTO v_dp_ids, v_user_ids
    FROM driver_profiles dp
    JOIN vehicles v ON v.driver_id = dp.id AND v.is_active = true
    WHERE dp.status = 'approved'
      AND dp.is_online = false
      AND public._md_driver_allowed(dp.id, v_group.label)  -- 00679
      AND dp.is_financially_eligible = true
      AND dp.match_score > 10 AND (dp.current_location IS NULL OR (   ST_Y(dp.current_location::geometry) BETWEEN 19.3 AND 23.7   AND ST_X(dp.current_location::geometry) BETWEEN -85.2 AND -73.8))
      AND (
        (v_group.label = 'triciclo'   AND v.type = 'triciclo')
        OR (v_group.label = 'moto'    AND v.type = 'moto')
        OR (v_group.label = 'auto'    AND v.type IN ('auto', 'confort'))
        OR (v_group.label = 'confort' AND v.type = 'confort')
        OR (v_group.label = 'bicicleta' AND v.type = 'bicicleta')  -- 00781
        OR (v_group.label = 'mensajeria' AND v.accepts_cargo = true AND v.type <> 'bicicleta')  -- 00781
      )
      AND (NOT v_group.is_cargo OR v.accepts_cargo = true)  -- 00716
      AND (v_group.is_cargo OR NOT dp.cargo_only)  -- 00781
      AND NOT EXISTS (
        SELECT 1 FROM driver_reactivation_pushes p
        WHERE p.driver_profile_id = dp.id
          AND (
            p.last_pushed_at > now() - make_interval(secs => v_cooldown_s)
            -- 00714 (TG-42): at most v_daily_cap reminders per Havana day.
            OR (v_daily_cap > 0 AND p.push_day = v_today AND p.pushes_today >= v_daily_cap)
            -- 00714 (TG-42): v_ignored_limit reminders in a row without coming online
            -- earn a v_pause_days rest; coming online since the last one lifts it.
            -- (Coming online sets the streak back to 0: driver_profiles_reset_reactivation_streak.)
            OR (v_ignored_limit > 0
                AND p.ignored_streak >= v_ignored_limit
                AND p.last_pushed_at > now() - make_interval(days => v_pause_days))
          )
      )
      AND EXISTS (
        SELECT 1 FROM rides r2
        WHERE r2.status = 'searching'
          AND public._ride_search_started_at(r2) <= now() - make_interval(secs => v_after_s)  -- 00739
          AND (CASE
                 WHEN r2.service_type LIKE 'triciclo%' THEN 'triciclo'
                 WHEN r2.service_type = 'moto_deportiva' THEN 'moto_deportiva'
                 WHEN r2.service_type LIKE 'moto%'     THEN 'moto'
                 WHEN r2.service_type = 'auto_confort' THEN 'confort'
                 WHEN r2.service_type LIKE 'auto%'     THEN 'auto'
                 WHEN r2.service_type = 'bicicleta_envio' THEN 'bicicleta'  -- 00781
                 WHEN r2.service_type = 'mensajeria'   THEN 'mensajeria'
                 ELSE 'triciclo'
               END) = v_group.label
          -- 00716 (TG-9): a delivery reminder needs a searching delivery this
          -- vehicle can take, checked the way find_best_drivers checks it (00524),
          -- and a delivery with no delivery_details row is not offered yet (00512).
          AND (r2.ride_mode = 'cargo' OR r2.service_type = 'mensajeria') = v_group.is_cargo
          AND (NOT v_group.is_cargo OR EXISTS (
            SELECT 1 FROM delivery_details dd
            WHERE dd.ride_id = r2.id
              AND (dd.package_category IS NULL OR (
                    v.accepted_cargo_categories IS NOT NULL
                    AND array_length(v.accepted_cargo_categories, 1) > 0
                    AND dd.package_category = ANY(v.accepted_cargo_categories::text[])))
              AND (dd.estimated_weight_kg IS NULL
                   OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= dd.estimated_weight_kg))
              AND (dd.package_length_cm IS NULL
                   OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= dd.package_length_cm))
              AND (dd.package_width_cm IS NULL
                   OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= dd.package_width_cm))
              AND (dd.package_height_cm IS NULL
                   OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm))))
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks ub
            WHERE (ub.blocker_id = r2.customer_id AND ub.blocked_id = dp.user_id)
               OR (ub.blocker_id = dp.user_id AND ub.blocked_id = r2.customer_id)
          )
          AND public._dispatch_same_test_world(r2.customer_id, dp.user_id)  -- 00685
      );

    IF v_dp_ids IS NULL OR array_length(v_dp_ids, 1) IS NULL THEN
      CONTINUE;
    END IF;

    IF v_group.is_cargo THEN  -- 00716
      v_title := '📦 Un envío está buscando '
                 || CASE WHEN v_group.label = 'mensajeria' THEN 'conductor' ELSE v_group.label END;
      v_body  := 'Conéctate en TriciGo para tomar el envío.';
    ELSE
      v_title := '🚕 Un pasajero está buscando ' || v_group.label;
      v_body  := 'Conéctate en TriciGo para tomar el viaje.';
    END IF;

    BEGIN
      PERFORM public.cron_http_post('driver-reactivation-push', 
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := v_headers,
        body    := jsonb_build_object(
          'user_ids', v_user_ids,
          'title',    v_title,
          'body',     v_body,
          'category', 'ride_matching',
          'data', jsonb_build_object('reason', 'driver_reactivation')
        )
      );

      -- 00714 (TG-42): count the day's reminders and the ignored streak. Coming
      -- online sets the streak back to 0 (driver_profiles_reset_reactivation_streak).
      INSERT INTO driver_reactivation_pushes AS p
             (driver_profile_id, last_pushed_at, push_day, pushes_today, ignored_streak)
      SELECT unnest(v_dp_ids), now(), v_today, 1, 1
      ON CONFLICT (driver_profile_id) DO UPDATE SET
        last_pushed_at = now(),
        push_day       = v_today,
        pushes_today   = CASE WHEN p.push_day = v_today THEN p.pushes_today + 1 ELSE 1 END,
        ignored_streak = p.ignored_streak + 1;

      v_total := v_total + COALESCE(array_length(v_dp_ids, 1), 0);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[reactivation_push] group % failed: % %', v_group.label, SQLSTATE, SQLERRM;
    END;
  END LOOP;

  RETURN v_total;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_promo_discount()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_promo RECORD;
  v_type TEXT;
  v_correct_discount INTEGER := 0;
  v_slot_claimed BOOLEAN := false;
  v_supplied_discount INTEGER := COALESCE(NEW.discount_amount_cup, 0);
  v_shared_discount INTEGER := 0;
  v_cap INTEGER;
  v_occ INTEGER;
  v_free INTEGER;
  v_pct NUMERIC;
  v_fare_base INTEGER;   -- 00399: immutable fare base for ALL discount math
  -- 00559: partner-place discount
  v_partner_discount INTEGER := 0;
  v_partner_id UUID;
  v_partner_pct NUMERIC;
  v_commission_rate NUMERIC;
  v_corp_rate NUMERIC;
BEGIN
  -- 00631: a promo is claimed once, when the ride is created. A client may
  -- not attach, swap or drop it afterwards: every UPDATE applied the
  -- discount again without claiming a use. Admins and the service role
  -- still can (deleting a promotion sets it to NULL, see 00492 below).
  IF TG_OP = 'UPDATE'
     AND NEW.promo_code_id IS DISTINCT FROM OLD.promo_code_id
     AND auth.uid() IS NOT NULL
     AND NOT is_admin() THEN
    NEW.promo_code_id := OLD.promo_code_id;
  END IF;

  -- 00492: deleting a promotion cascades ON DELETE SET NULL onto
  -- rides.promo_code_id. On an already-finished ride, preserve the historical
  -- discount instead of recomputing it to 0.
  -- 00559: returns BEFORE the partner block on purpose — a finished ride keeps
  -- its historical partner_discount_cup / partner_place_id untouched.
  IF TG_OP = 'UPDATE'
     AND OLD.promo_code_id IS NOT NULL
     AND NEW.promo_code_id IS NULL
     AND NEW.status IN ('completed', 'canceled') THEN
    RETURN NEW;
  END IF;

  v_fare_base := COALESCE(
    (SELECT total FROM ride_pricing_snapshots
       WHERE ride_id = NEW.id AND snapshot_type = 'estimate' LIMIT 1),
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.estimated_fare_cup ELSE NEW.estimated_fare_cup END,
    0
  );

  IF COALESCE(NEW.shared_ride, false) AND NEW.service_type = 'triciclo_basico' THEN
    v_cap := COALESCE((SELECT max_passengers FROM service_type_configs WHERE slug = NEW.service_type), 4);
    v_occ := LEAST(GREATEST(COALESCE(NEW.shared_ride_seats_occupied, 1), 1), v_cap - 1);
    v_free := GREATEST(v_cap - v_occ, 0);
    v_pct := get_platform_config_numeric('shared_ride_discount_per_seat_pct', 7);
    NEW.shared_ride_seats_occupied := v_occ;
    v_shared_discount := LEAST(
      FLOOR(v_fare_base * v_free * v_pct / 100.0)::INTEGER,
      v_fare_base
    );
    NEW.shared_ride_discount_cup := v_shared_discount;
  ELSE
    NEW.shared_ride := false;
    NEW.shared_ride_seats_occupied := NULL;
    NEW.shared_ride_discount_cup := 0;
  END IF;

  -- ── 00559: descuento de lugar aliado ────────────────────────────────
  -- Derivado del destino, jamás de lo que manda el cliente.
  -- El tope en la comisión efectiva NO es cosmético: con tarifa F, comisión c y
  -- descuento d, el neto de la plataforma es F(c−d), que solo es >= 0 mientras
  -- d <= c. Sin este tope, un lugar al 50% haría que la plataforma pusiera
  -- plata propia.
  v_partner_discount := 0;
  NEW.partner_place_id := NULL;

  IF NEW.dropoff_location IS NOT NULL AND v_fare_base > 0 AND COALESCE(NEW.ride_mode, 'passenger') = 'passenger' THEN
    SELECT pp.id, pp.discount_percent
      INTO v_partner_id, v_partner_pct
    FROM public.partner_places pp
    WHERE pp.is_active
      AND (pp.valid_until IS NULL OR pp.valid_until > now())
      AND ST_DWithin(pp.location, NEW.dropoff_location, pp.radius_m)
    ORDER BY ST_Distance(pp.location, NEW.dropoff_location)  -- radios solapados: gana el más cercano
    LIMIT 1;

    IF v_partner_id IS NOT NULL THEN
      v_commission_rate := get_platform_config_numeric('commission_rate', 0.15);
      -- guarda de 00494: una comisión 0/NULL/>=1 es config inválida, no "gratis"
      IF v_commission_rate IS NULL OR v_commission_rate <= 0 OR v_commission_rate >= 1 THEN
        v_commission_rate := 0.15;
      END IF;

      -- En corporativo la plataforma cobra la comisión corporativa, que es
      -- menor: el tope baja solo para que el invariante siga valiendo.
      IF NEW.corporate_account_id IS NOT NULL THEN
        SELECT commission_percent / 100.0 INTO v_corp_rate
        FROM public.corporate_accounts WHERE id = NEW.corporate_account_id;
        IF v_corp_rate IS NOT NULL AND v_corp_rate < v_commission_rate THEN
          v_commission_rate := v_corp_rate;
        END IF;
      END IF;

      v_partner_discount := GREATEST(LEAST(
        ROUND(v_fare_base * v_partner_pct / 100.0)::INTEGER,
        ROUND(v_fare_base * v_commission_rate)::INTEGER
      ), 0);

      IF v_partner_discount > 0 THEN
        NEW.partner_place_id := v_partner_id;
      END IF;
    END IF;
  END IF;

  IF is_super_admin() AND COALESCE(current_setting('app.force_discount_recompute', true), '') <> '1' THEN
    IF v_supplied_discount <> 0 OR NEW.promo_code_id IS NOT NULL THEN
      INSERT INTO admin_promo_audit_log (
        admin_user_id, ride_id, customer_id,
        promo_code_id, discount_amount_cup_supplied,
        estimated_fare_cup, notes
      ) VALUES (
        auth.uid(), NEW.id, NEW.customer_id,
        NEW.promo_code_id, v_supplied_discount,
        NEW.estimated_fare_cup,
        format('TG_OP=%s super_admin bypass', TG_OP)
      );
    END IF;
    -- 00559: el bypass sigue dejando pasar discount_amount_cup sin recomputar
    -- (escape hatch deliberado para soporte), pero la atribución al lugar se
    -- escribe con el valor del servidor, no con el que mandó el cliente.
    NEW.partner_discount_cup := v_partner_discount;
    RETURN NEW;
  END IF;

  IF NEW.promo_code_id IS NULL THEN
    NEW.partner_discount_cup := v_partner_discount;
    NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
    RETURN NEW;
  END IF;

  SELECT * INTO v_promo FROM promotions WHERE id = NEW.promo_code_id;

  IF v_promo IS NULL
     -- 00674: a grant-only promotion counts only for the person it was given to.
     OR (COALESCE(v_promo.grant_only, false) AND NOT EXISTS (
           SELECT 1 FROM public.promotion_grants g
            WHERE g.promotion_id = v_promo.id AND g.user_id = NEW.customer_id))
     OR NOT v_promo.is_active
     OR v_promo.valid_from > NOW()
     OR (v_promo.valid_until IS NOT NULL AND v_promo.valid_until <= NOW())
     -- 00482: first-ride-only promos are invalid once the customer has a completed ride
     OR (COALESCE(v_promo.first_ride_only, false) AND EXISTS (
       SELECT 1 FROM rides r0 WHERE r0.customer_id = NEW.customer_id AND r0.status = 'completed'
     ))
  THEN
    NEW.promo_code_id := NULL;
    NEW.partner_discount_cup := v_partner_discount;
    NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    BEGIN
      -- 00658: each promo once per confirmed phone, not per account. No
      -- confirmed phone, or a phone that already used it (also from an
      -- account deleted since), drops the promo like a second use does.
      IF public._claim_reward(NEW.customer_id, 'promo:' || v_promo.id::text, NEW.id) <> 'claimed' THEN
        RAISE unique_violation;
      END IF;
      INSERT INTO promotion_uses (promotion_id, user_id, ride_id)
      VALUES (v_promo.id, NEW.customer_id, NEW.id);
    EXCEPTION WHEN unique_violation THEN
      NEW.promo_code_id := NULL;
      NEW.partner_discount_cup := v_partner_discount;
      NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
      RETURN NEW;
    END;

    UPDATE promotions
    SET current_uses = current_uses + 1
    WHERE id = v_promo.id
      AND (max_uses IS NULL OR current_uses < max_uses)
    RETURNING true INTO v_slot_claimed;

    IF NOT COALESCE(v_slot_claimed, false) THEN
      UPDATE public.reward_claims SET released_at = now()
       WHERE claim = 'promo:' || v_promo.id::text AND ride_id = NEW.id AND released_at IS NULL;
      DELETE FROM promotion_uses
      WHERE promotion_id = v_promo.id
        AND user_id = NEW.customer_id
        AND ride_id = NEW.id;
      NEW.promo_code_id := NULL;
      NEW.partner_discount_cup := v_partner_discount;
      NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
      RETURN NEW;
    END IF;
  END IF;

  v_type := v_promo.type::TEXT;

  IF v_type IN ('percentage_discount', 'bonus_credit') THEN
    v_correct_discount := LEAST(
      ROUND(v_fare_base * COALESCE(v_promo.discount_percent, 0) / 100.0)::INTEGER,
      v_fare_base
    );
  ELSIF v_type = 'fixed_discount' THEN
    v_correct_discount := LEAST(
      COALESCE(v_promo.discount_fixed_cup, 0),
      v_fare_base
    );
  ELSE
    v_correct_discount := 0;
  END IF;

  -- 00631: a client's UPDATE may lower the promo part of the discount but
  -- never raise it. The promo was priced when the ride was created; a
  -- recompute on a grown base (a far stop's surcharge is in the snapshot
  -- total) applied the percentage to the stops too. A type change from
  -- support (app.force_discount_recompute, 00628), admins and the service
  -- role recompute freely.
  IF TG_OP = 'UPDATE'
     AND auth.uid() IS NOT NULL
     AND NOT is_admin()
     AND COALESCE(current_setting('app.force_discount_recompute', true), '') <> '1' THEN
    v_correct_discount := LEAST(v_correct_discount, GREATEST(
      COALESCE(OLD.discount_amount_cup, 0) - COALESCE(OLD.partner_discount_cup, 0)
        - COALESCE(OLD.shared_ride_discount_cup, 0), 0));
  END IF;

  -- 00559: promo y lugar aliado NO se suman — gana el mayor. El perdedor aporta
  -- 0 para que el subsidio de 00481 no cuente dos veces el mismo descuento.
  IF v_partner_discount > GREATEST(v_correct_discount, 0) THEN
    NEW.partner_discount_cup := v_partner_discount;
    v_correct_discount := 0;
  ELSE
    NEW.partner_discount_cup := 0;
    NEW.partner_place_id := NULL;
  END IF;

  NEW.discount_amount_cup := LEAST(
    GREATEST(v_correct_discount, 0) + NEW.partner_discount_cup + v_shared_discount,
    v_fare_base
  );
  RETURN NEW;
END;
$function$
;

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
      -- 00781: a bicycle only on a bicycle delivery, whatever filter support picked.
      AND (v2.type <> 'bicicleta' OR (v_type = 'bicicleta_envio' AND v_ride.ride_mode = 'cargo'))
      -- 00781: and only a vehicle that carries this package (category, weight, size).
      AND public._chosen_vehicle_carries(v_ride, dp.id)
    ORDER BY v2.created_at DESC
    LIMIT 1
  ) v ON true
  LEFT JOIN public.ride_offers o ON o.ride_id = v_ride.id AND o.driver_profile_id = dp.id
  WHERE dp.status = 'approved'
    AND NOT EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
                     WHERE x.ride_id=p_ride_id AND x.driver_profile_id=dp.id) -- 00753
    AND u.is_active
    AND (dp.is_online OR dp.last_heartbeat_at > now() - interval '7 days')
    AND NOT public._users_blocked(v_ride.customer_id, dp.user_id)
    AND public._md_driver_allowed(dp.id, v_type)  -- 00679
  ORDER BY dp.is_online DESC, ST_Distance(dp.current_location, v_ride.pickup_location) ASC NULLS LAST, u.full_name
  LIMIT 60;
END;
$function$
;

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
$function$
;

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

  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type) THEN  -- 00816: off or not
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
                  || COALESCE(public._assign_push_body(v_ride),  -- 00821: the amounts of the offer card
                  'Recogida: ' || left(COALESCE(v_ride.pickup_address, '—'), 60)
                  || ' · ' || COALESCE(v_ride.estimated_fare_cup, 0) || ' CUP. Abre la app.'),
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

CREATE OR REPLACE FUNCTION public._reclaim_released_ride(p_driver_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  -- 00781: he turned on "Solo mensajería" since (a passenger ride keeps searching), or the vehicle
  -- he works with now does not carry this delivery.
  IF public._ride_refused_by_mode(v_ride, p_driver_id)
     OR NOT public._chosen_vehicle_carries(v_ride, p_driver_id) THEN
    RETURN NULL;
  END IF;

  -- 00745: only with a vehicle that serves this ride. While it was searching he could choose
  -- another vehicle (offline, no ride in progress).
  IF NOT EXISTS (SELECT 1 FROM public.vehicles v
                 WHERE v.driver_id = p_driver_id AND v.is_active
                   AND public._vehicle_serves_ride(v.id, p_driver_id, v_ride.service_type)) THEN
    RETURN NULL;
  END IF;

  -- 00753: re-read only AFTER acquiring the ride lock, also for a previously selected release.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=v_ride.id AND x.driver_profile_id=p_driver_id) THEN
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
$function$
;

CREATE OR REPLACE FUNCTION public._plate_key(p_plate text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  -- 00745: a plate reduced to its letters and digits, upper case; NULL when nothing is left. The
  -- rule of plateKey in @tricigo/utils and of the 00650 guard.
  SELECT nullif(upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g')), '')
$function$
;

CREATE OR REPLACE FUNCTION public._plate_is_placeholder(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  -- 00745: no plate, or one the forms gave as an example (P123456, X12345, P00000...). Anchored, so
  -- a real plate that only contains 12345 is not one. isPlaceholderPlate in @tricigo/utils is the
  -- same rule.
  SELECT p_key IS NULL
      OR p_key ~ '^[A-Z]{0,2}(0+|12345|123456|1234567)$'
      OR p_key ~ '^[A-Z]{0,2}([0-9])\1{4,}$'
      OR p_key IN ('SINCHAPA', 'SINPLACA')
$function$
;

CREATE OR REPLACE FUNCTION public.tg_vehicles_client_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status text;
  v_count integer;
  v_client boolean;
  v_review boolean;
BEGIN
  -- 00745. A vehicle never changes account, whoever writes: its review, its documents, its note and
  -- its plate's rule belong to the account that registered it. To pass one to another driver, it is
  -- removed here and the other account registers it.
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.driver_id IS DISTINCT FROM OLD.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Un vehículo no se puede pasar a otra cuenta: se elimina de esta y la otra cuenta lo registra.',
      DETAIL = 'vehicle_owner_locked';
  END IF;
  -- The 00745 functions (set_current_vehicle, remove_my_vehicle, ops_review_vehicle, the approval of
  -- a driver, the document trigger) and this function set app.vehicles_internal around exactly the
  -- write they need.
  IF coalesce(current_setting('app.vehicles_internal', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  v_client := auth.uid() IS NOT NULL AND NOT public.is_admin();

  -- A client writes only his own vehicles. Row-level security checks an insert after this trigger,
  -- so without this a passenger could learn another driver's state (suspended, three vehicles) from
  -- the error, and take his profile's lock.
  IF v_client AND NOT EXISTS (SELECT 1 FROM driver_profiles dp
                              WHERE dp.id = NEW.driver_id AND dp.user_id = auth.uid()) THEN
    IF TG_OP = 'UPDATE' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Un vehículo no se puede pasar a otra cuenta.',
        DETAIL = 'vehicle_owner_locked';
    END IF;
    RETURN NEW;  -- v_insert refuses it
  END IF;

  -- Locks the profile: the status read here holds until the end, and a choice or a review of the
  -- same driver waits (00650).
  SELECT dp.status::text INTO v_status FROM driver_profiles dp WHERE dp.id = NEW.driver_id FOR UPDATE;

  IF TG_OP = 'INSERT' THEN
    -- Before approval a registration replaces the one before it (a retried or redone onboarding).
    IF v_client AND NEW.is_active
       AND (v_status IS NULL OR v_status IN ('pending_verification', 'under_review', 'rejected')) THEN
      PERFORM set_config('app.vehicles_internal', '1', true);
      UPDATE vehicles SET is_active = false, removed_at = now()
       WHERE driver_id = NEW.driver_id AND removed_at IS NULL AND id IS DISTINCT FROM NEW.id;
      PERFORM set_config('app.vehicles_internal', '', true);
    END IF;
    SELECT count(*) INTO v_count FROM vehicles
     WHERE driver_id = NEW.driver_id AND removed_at IS NULL AND id IS DISTINCT FROM NEW.id;
    -- A driver's removed_at is reset below: it does not take a vehicle out of the count.
    IF v_count >= 3 AND (v_client OR NEW.removed_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Puedes tener hasta 3 vehículos. Elimina uno para agregar otro.',
        DETAIL = 'vehicle_limit';
    END IF;
  ELSIF NOT v_client AND NEW.removed_at IS NULL AND OLD.removed_at IS NOT NULL THEN
    -- An admin who undoes a removal adds one to that driver's vehicles: the limit holds for it too.
    -- A client cannot (below).
    SELECT count(*) INTO v_count FROM vehicles
     WHERE driver_id = NEW.driver_id AND removed_at IS NULL
       AND id IS DISTINCT FROM NEW.id AND id IS DISTINCT FROM OLD.id;
    IF v_count >= 3 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ese conductor ya tiene 3 vehículos: elimina uno antes.',
        DETAIL = 'vehicle_limit';
    END IF;
  END IF;

  IF NOT v_client THEN
    RETURN NEW;
  END IF;

  -- What only the review, the choice and the removal write.
  IF TG_OP = 'INSERT' THEN
    NEW.review_status := 'pending';
    NEW.reviewed_at := NULL;
    NEW.plate_key := NULL;
    NEW.removed_at := NULL;
  ELSE
    IF OLD.removed_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ese vehículo fue eliminado.',
        DETAIL = 'vehicle_removed';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Elige con qué vehículo trabajas en «Mis vehículos».',
        DETAIL = 'vehicle_active_locked';
    END IF;
    NEW.review_status := OLD.review_status;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.plate_key := OLD.plate_key;
    NEW.removed_at := OLD.removed_at;
  END IF;

  -- An app before 00745 does not send has_plate: a real plate written on a vehicle without one
  -- means it has one now.
  IF TG_OP = 'UPDATE' AND NOT OLD.has_plate AND NOT NEW.has_plate
     AND NEW.plate_number IS DISTINCT FROM OLD.plate_number
     AND NOT public._plate_is_placeholder(public._plate_key(NEW.plate_number)) THEN
    NEW.has_plate := true;
  END IF;

  -- The plate: a filler plate on a moto or a triciclo means it has none; an auto needs a real one.
  IF NEW.has_plate AND public._plate_is_placeholder(public._plate_key(NEW.plate_number))
     AND (TG_OP = 'INSERT' OR NOT OLD.has_plate OR NEW.type IS DISTINCT FROM OLD.type
          OR public._plate_key(NEW.plate_number) IS DISTINCT FROM public._plate_key(OLD.plate_number)) THEN
    IF NEW.type::text IN ('moto', 'triciclo', 'bicicleta') THEN  -- 00782
      NEW.has_plate := false;
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Escribe la chapa tal como aparece en la circulación del vehículo.',
        DETAIL = 'vehicle_plate_placeholder';
    END IF;
  END IF;
  IF NOT NEW.has_plate AND NEW.type::text NOT IN ('moto', 'triciclo', 'bicicleta') THEN  -- 00782
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Un auto necesita chapa: escríbela tal como aparece en la circulación.',
      DETAIL = 'vehicle_plate_required';
  END IF;

  -- A new type, or a different real plate (adding or removing it included). Without a plate the
  -- text does not count: an app before 00745 cannot leave "Sin chapa" in its form and retypes a
  -- filler, which the plate trigger turns back into "Sin chapa".
  IF TG_OP = 'UPDATE' THEN
    v_review := NEW.type IS DISTINCT FROM OLD.type OR NEW.has_plate IS DISTINCT FROM OLD.has_plate
                OR CASE WHEN NEW.has_plate THEN public._plate_key(NEW.plate_number) END
                   IS DISTINCT FROM CASE WHEN OLD.has_plate THEN public._plate_key(OLD.plate_number) END;
  END IF;

  -- Not approved yet: the vehicle is reviewed with the rest of the profile. A vehicle approved
  -- before (a driver sent back to review by a direct write) whose type or plate changes is reviewed
  -- again: approving the profile approves only the vehicle he works with.
  IF v_status IS NULL OR v_status IN ('pending_verification', 'under_review', 'rejected') THEN
    IF TG_OP = 'UPDATE' AND v_review AND OLD.review_status = 'approved' THEN
      NEW.review_status := 'pending';
      NEW.reviewed_at := NULL;
      NEW.plate_key := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_status <> 'approved' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Tu cuenta está suspendida: para agregar un vehículo, escribe a soporte.',
        DETAIL = 'vehicle_add_while_suspended';
    END IF;
    -- A vehicle added after approval waits for its own review and is not chosen.
    NEW.is_active := false;
    RETURN NEW;
  END IF;

  IF NOT v_review THEN
    -- Make, model, year, color, capacity, photo and cargo save as they are; a rejected vehicle the
    -- driver corrects goes back to review.
    IF OLD.review_status = 'rejected' THEN
      NEW.review_status := 'pending';
      NEW.reviewed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF v_status <> 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Tu cuenta está suspendida: para cambiar el tipo o la chapa del vehículo, escribe a soporte.',
      DETAIL = 'vehicle_change_while_suspended';
  END IF;

  IF OLD.is_active THEN
    IF EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = NEW.driver_id
               AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Termina el viaje en curso antes de cambiar el tipo o la chapa del vehículo.',
        DETAIL = 'vehicle_change_during_ride';
    END IF;
    IF EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.is_online) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Desconéctate antes de cambiar el tipo o la chapa del vehículo con el que trabajas.',
        DETAIL = 'vehicle_change_while_online';
    END IF;
    -- It stops being chosen until a reviewer approves it again; the offers made for it expire.
    NEW.is_active := false;
    UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now())
     WHERE driver_profile_id = NEW.driver_id AND status = 'pending';
  END IF;
  NEW.review_status := 'pending';
  NEW.reviewed_at := NULL;
  NEW.plate_key := NULL;
  RETURN NEW;
END;
$function$
;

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
$function$
;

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
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM ride_offers
  WHERE driver_profile_id = NEW.driver_profile_id
    AND withdrawn_at IS NULL;  -- 00781: taken back when he turned on "Solo mensajería"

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
$function$
;

CREATE OR REPLACE FUNCTION public.tg_ride_offers_clear_withdrawn()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  NEW.withdrawn_at := NULL;
  RETURN NEW;
END
$function$
;

CREATE OR REPLACE FUNCTION public.tg_ride_offers_withdraw_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride    public.rides%ROWTYPE;
  v_trusted text;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.withdrawn_at IS NULL) <> (NEW.withdrawn_at IS NULL) THEN
    v_trusted := current_setting('app.trusted_driver_update', true);
    PERFORM set_config('app.trusted_driver_update', '1', true);
    UPDATE public.driver_profiles
       SET total_rides_offered = GREATEST(0, COALESCE(total_rides_offered, 0) + CASE WHEN NEW.withdrawn_at IS NULL THEN 1 ELSE -1 END)
     WHERE id = NEW.driver_profile_id;
    PERFORM set_config('app.trusted_driver_update', COALESCE(v_trusted, ''), true);
  END IF;
  IF NEW.status = 'pending' THEN
    SELECT * INTO v_ride FROM public.rides WHERE id = NEW.ride_id;
    IF public._ride_refused_by_mode(v_ride, NEW.driver_profile_id) THEN
      UPDATE public.ride_offers
         SET status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())
       WHERE id = NEW.id AND status = 'pending';
    END IF;
  END IF;
  RETURN NULL;
END
$function$
;

CREATE OR REPLACE FUNCTION public.tg_rides_driver_mode_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- Waits for a change of mode in progress; the next statement reads its result.
  PERFORM 1 FROM public.driver_profiles WHERE id = NEW.driver_id FOR NO KEY UPDATE;
  IF public._ride_refused_by_mode(NEW, NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este conductor solo hace envíos y no puede tomar este viaje.',
      DETAIL = 'driver_cargo_only';
  END IF;
  RETURN NEW;
END
$function$
;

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
  -- 00855: the company stopped paying it. For every app it is a ride that is gone (TG-492).
  IF public._refuse_unpaid_company_ride(v_ride) THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'company_no_longer_pays', v_log_meta);
    RETURN jsonb_build_object('error','ride_already_taken','status','canceled');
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
  WHERE slug = v_ride.service_type;  -- 00816: off or not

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
$function$
;
