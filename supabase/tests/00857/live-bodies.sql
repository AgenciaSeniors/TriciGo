-- The functions of ride offers and dispatch as they run in production before 00857 (2026-12-25),
-- taken from the migrations that left them there. scaffold.sql checks their md5.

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
AS $live$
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
$live$;

CREATE OR REPLACE FUNCTION public._ride_refused_by_mode(p_ride public.rides, p_driver_id uuid)
 RETURNS boolean LANGUAGE sql STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT (NOT (COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria')
          AND EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = p_driver_id AND dp.cargo_only))
      OR (p_ride.service_type IS DISTINCT FROM 'bicicleta_envio'
          AND EXISTS (SELECT 1 FROM public.vehicles v
                       WHERE v.driver_id = p_driver_id AND v.is_active AND v.type = 'bicicleta'))
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_offers_clear_withdrawn()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  NEW.withdrawn_at := NULL;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_offers_withdraw_check()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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
     AND NOT EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
                      WHERE x.ride_id=p_ride_id AND x.driver_profile_id=ride_offers.driver_profile_id) -- 00753
     AND status IN ('superseded', 'expired');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_best_drivers(p_pickup_lat double precision, p_pickup_lng double precision, p_service_type text, p_limit integer DEFAULT 5, p_radius_m integer DEFAULT 5000, p_is_delivery boolean DEFAULT false, p_estimated_trip_distance_m integer DEFAULT NULL::integer, p_package_category text DEFAULT NULL::text, p_estimated_weight_kg numeric DEFAULT NULL::numeric, p_package_length_cm integer DEFAULT NULL::integer, p_package_width_cm integer DEFAULT NULL::integer, p_package_height_cm integer DEFAULT NULL::integer, p_corporate_account_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, user_id uuid, distance_m double precision, match_score numeric, rating numeric, acceptance_rate numeric, composite double precision)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $live$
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
$live$;

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_protect_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF is_admin() THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF current_setting('app.trusted_driver_update', true) = '1' THEN RETURN NEW; END IF;

  NEW.status                  := 'pending_verification';
  NEW.is_online               := false;
  NEW.approved_at             := NULL;
  NEW.suspended_at            := NULL;
  NEW.suspended_reason        := NULL;
  NEW.is_financially_eligible := true;
  NEW.match_score             := 50.0;
  NEW.acceptance_rate         := 100.0;
  NEW.rating_avg              := 5.00;
  NEW.total_rides             := 0;
  NEW.total_rides_completed   := 0;
  NEW.total_rides_offered     := 0;
  NEW.quota_blocked           := false;
  NEW.custom_per_km_rate_cup  := NULL;
  RETURN NEW;
END;
$function$;
