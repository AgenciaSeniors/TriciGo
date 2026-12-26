-- Production's bodies of what a change of a stop runs, written by pg_get_functiondef from the migrations
-- that left them. scaffold.sql checks each md5 against the one read in production on 2026-12-25.
SET check_function_bodies = off;

-- 00386, 00816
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
       WHERE slug = v_ride.service_type LIMIT 1)  -- 00816: off or not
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

-- 00795
CREATE OR REPLACE FUNCTION public._haversine_m(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
 RETURNS double precision
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_dlat double precision;
  v_dlng double precision;
  v_lat1 double precision;
  v_lat2 double precision;
  v_a    double precision;
BEGIN
  IF p_lat1 IS NULL OR p_lng1 IS NULL OR p_lat2 IS NULL OR p_lng2 IS NULL THEN
    RETURN 0;
  END IF;
  v_dlat := ((p_lat2 - p_lat1) * pi()) / 180;
  v_dlng := ((p_lng2 - p_lng1) * pi()) / 180;
  v_lat1 := (p_lat1 * pi()) / 180;
  v_lat2 := (p_lat2 * pi()) / 180;
  v_a := sin(v_dlat / 2) * sin(v_dlat / 2) + cos(v_lat1) * cos(v_lat2) * (sin(v_dlng / 2) * sin(v_dlng / 2));
  RETURN 6371000 * (2 * atan2(sqrt(v_a), sqrt(1 - v_a)));
END;
$function$;

-- 00795
CREATE OR REPLACE FUNCTION public._vehicle_trip_duration_s(p_distance_m double precision, p_service_type text)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_urban     double precision;
  v_suburban  double precision;
  v_intercity double precision;
  v_remaining double precision;
  v_part      double precision;
  v_seconds   double precision := 0;
BEGIN
  IF p_distance_m IS NULL OR p_distance_m <= 0 THEN
    RETURN 0;
  END IF;

  SELECT s.urban, s.suburban, s.intercity INTO v_urban, v_suburban, v_intercity
  FROM (VALUES
    -- speed profiles (km/h): slug, urban, suburban, intercity
    ('triciclo_basico',  18::double precision, 20::double precision, NULL::double precision),
    ('triciclo_premium', 18, 20, NULL),
    ('triciclo_cargo',    8, 10, NULL),
    ('moto_standard',    21, 40, 55),
    ('moto_deportiva',   21, 40, 55),
    ('auto_standard',    26, 35, 50),
    ('auto_confort',     26, 38, 55),
    ('bicicleta_envio',  12, 14, NULL),
    ('mensajeria',       15, 25, 40)
    -- end of speed profiles
  ) AS s(slug, urban, suburban, intercity)
  WHERE s.slug IN (p_service_type, 'triciclo_basico')
  ORDER BY s.slug IS NOT DISTINCT FROM p_service_type DESC
  LIMIT 1;

  v_remaining := p_distance_m;

  -- Urban: the first 8000 m.
  v_part := LEAST(v_remaining, 8000);
  v_seconds := v_seconds + v_part / ((v_urban * 1000) / 3600);
  v_remaining := v_remaining - v_part;

  -- Suburban: up to 35000 m.
  IF v_remaining > 0 THEN
    v_part := LEAST(v_remaining, 35000 - 8000);
    v_seconds := v_seconds + v_part / ((v_suburban * 1000) / 3600);
    v_remaining := v_remaining - v_part;
  END IF;

  -- Intercity: the rest.
  IF v_remaining > 0 THEN
    v_seconds := v_seconds + v_remaining / ((COALESCE(v_intercity, v_suburban) * 1000) / 3600);
  END IF;

  RETURN floor(v_seconds * 1.10::double precision + 0.5)::integer;
END;
$function$;

-- 00795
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
  v_booked_m             int;      -- 00795
  v_base_m               int;      -- 00795
  v_new_m                int;      -- 00795
  v_floor_m              int;      -- 00795
  v_legs_m               double precision;  -- 00795
  v_booking              boolean := false;  -- 00795
  v_orig_m               int;      -- 00795
  c_max_trip_m           constant int := 200000;  -- 00795: tg_rides_validate_actuals
  c_max_trip_s           constant int := 28800;   -- 00795: tg_rides_validate_actuals
BEGIN
  -- 00795: one recalc of a ride at a time, before reading anything: a stop written by another
  -- transaction meanwhile is seen, so the surcharge, the detour, the line and the stored base all
  -- belong to the same stops. Same order as before (the stop's row, then the ride: the old body
  -- updated the ride last), so no new lock cycle.
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR NO KEY UPDATE;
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

    -- 00795: the distance. The stored base is always the shown distance minus the current detour.
    v_booked_m := COALESCE(v_ride.estimated_distance_m, 0);
    -- 00795: the rider writes estimated_distance_m. One over the limit of a finished ride
    -- (tg_rides_validate_actuals) is not kept: the server measures, as before 00795. It also keeps
    -- every sum below inside an integer: an overflow here would leave the stops without a charge.
    IF v_booked_m > c_max_trip_m THEN
      v_booked_m := 0;
    END IF;
    -- 00795: the app's straight line through the stops (_haversine_m, a copy of haversineDistance:
    -- the line plausibleRoute measures, not PostGIS's ellipsoid, which differs by meters).
    SELECT COALESCE(SUM(public._haversine_m(p.lat, p.lng, p.next_lat, p.next_lng)), 0)
      INTO v_legs_m
    FROM (
      SELECT lat, lng, lead(lat) OVER (ORDER BY ord) AS next_lat, lead(lng) OVER (ORDER BY ord) AS next_lng
      FROM (
        SELECT ST_Y(v_ride.pickup_location::geometry) AS lat, ST_X(v_ride.pickup_location::geometry) AS lng, 0 AS ord
        UNION ALL
        SELECT ST_Y(w.location::geometry), ST_X(w.location::geometry), w.sort_order + 1
          FROM ride_waypoints w WHERE w.ride_id = p_ride_id
        UNION ALL
        SELECT ST_Y(v_ride.dropoff_location::geometry), ST_X(v_ride.dropoff_location::geometry), 9999
      ) pts
    ) p
    WHERE p.next_lat IS NOT NULL;
    IF v_booked_m > 0 AND (
         (v_snap.created_at = now()                      -- 00795: stops sent with the ride (create_ride_with_stops),
          AND (v_snap.pre_waypoints_distance_m IS NULL   -- unless an earlier one already found the booked
               OR v_snap.booked_distance_m IS NOT NULL)) -- distance over the limit and measured
         OR (v_snap.pre_waypoints_distance_m IS NULL     -- 00795: or stops that came before any recalc,
             AND v_snap.pre_waypoints_total IS NULL      -- outside the trip (the apps offer "add a stop"
             AND v_ride.status NOT IN ('in_progress', 'arrived_at_destination'))) THEN  -- only in_progress)
      -- 00795: the booking's stops. The app's distance is its route through them, kept as booked:
      -- the search and the trip show what the rider saw. The one exception is plausibleRoute's own
      -- rule: a distance more than 100 m under the straight line through the stops is not a route
      -- through them (an older app's estimate without a router left them out), and is lifted to
      -- that line. A current app already lifted it, so its routes are never touched; the lift only
      -- raises, so stops inserted one by one end on the same distance.
      -- The rule is applied to the distance the app booked (kept in the snapshot the first time),
      -- so stops inserted one by one end where a batch insert ends.
      v_booking := true;
      v_orig_m := COALESCE(v_snap.booked_distance_m, v_booked_m);
      IF v_orig_m + 100 < v_legs_m THEN
        v_new_m := ROUND(v_legs_m)::int;
      ELSE
        v_new_m := v_orig_m;
      END IF;
    ELSIF v_snap.pre_waypoints_distance_m IS NOT NULL
          AND v_extra_road_m = v_booked_m - v_snap.pre_waypoints_distance_m THEN
      v_new_m := v_booked_m;                             -- 00795: the same stops (an arrival, a departure)
    ELSE
      IF v_snap.pre_waypoints_distance_m IS NOT NULL THEN
        v_base_m := v_snap.pre_waypoints_distance_m;     -- 00795
      ELSIF v_snap.pre_waypoints_total IS NULL AND v_booked_m > 0 THEN
        v_base_m := v_booked_m;                          -- 00795: the first stop added during the trip
      ELSE
        v_base_m := v_path_road_m - v_extra_road_m;      -- 00795: a ride the old recalc already measured
      END IF;
      -- 00795: never under the straight line through the stops left, measured like the app:
      -- no road is shorter. A removed out-and-back stop leaves the line, not 0 km.
      v_floor_m := FLOOR(v_legs_m)::int;
      v_new_m := GREATEST(v_base_m + v_extra_road_m, v_floor_m);
    END IF;
    -- 00795: nothing here takes a ride over that limit when the server's own measure does not.
    IF v_new_m > c_max_trip_m AND v_path_road_m < v_new_m THEN
      v_new_m := v_path_road_m;
    END IF;
    v_base_m := v_new_m - v_extra_road_m;                -- 00795: the next detour adds to what is shown
    -- 00795: same distance, same minutes. The rider writes them too: over the limit of a finished
    -- ride they are not kept (a huge one overflows when the driver finishes the ride).
    IF v_new_m = v_ride.estimated_distance_m AND v_ride.estimated_duration_s BETWEEN 1 AND c_max_trip_s THEN
      v_dur_s := v_ride.estimated_duration_s;
    ELSE
      v_dur_s := public._vehicle_trip_duration_s(v_new_m, v_ride.service_type);  -- 00795
    END IF;

    UPDATE ride_pricing_snapshots SET
      pre_waypoints_total = COALESCE(pre_waypoints_total, total - COALESCE(v_ride.fare_raise_cup, 0)),  -- 00708
      pre_waypoints_distance_m = v_base_m,               -- 00795
      booked_distance_m   = CASE WHEN v_booking THEN COALESCE(booked_distance_m, v_orig_m)
                                 ELSE booked_distance_m END,  -- 00795
      distance_m          = v_new_m,                     -- 00795
      duration_s          = v_dur_s,
      subtotal            = v_new_total,
      total               = v_new_total,
      commission_amount   = v_commission_amount
    WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';

    UPDATE rides SET
      estimated_distance_m = v_new_m,                    -- 00795
      estimated_duration_s = v_dur_s,
      estimated_fare_cup   = v_new_total,
      estimated_fare_trc   = v_new_total
    WHERE id = p_ride_id;
  ELSE
    v_base := COALESCE(v_ride.estimated_fare_cup, 0);
    v_new_total := v_base + v_surcharge;

    UPDATE rides SET
      estimated_distance_m = v_path_road_m,
      estimated_duration_s = v_dur_s,
      estimated_fare_cup   = v_new_total,
      estimated_fare_trc   = v_new_total
    WHERE id = p_ride_id;
  END IF;
END;
$function$;

-- 00341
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

-- 00625, 00670, 00722
CREATE OR REPLACE FUNCTION public.tg_rides_validate_corporate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status text;
  v_creator uuid;
  v_per_ride_cap integer;
  v_monthly_budget integer;
  v_month_spent integer;
  v_in_flight integer;
  v_fare integer;
  v_wallet_id uuid;
  v_balance integer;
  v_held integer;
  v_check_money boolean;
  v_allowed text[];  -- 00722
BEGIN
  IF NEW.corporate_account_id IS NULL THEN
    IF NEW.payment_method = 'corporate' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Elige la empresa que paga el viaje.',
        DETAIL = 'corporate_account_required';
    END IF;
    RETURN NEW;
  END IF;

  SELECT status, created_by, per_ride_cap_trc, monthly_budget_trc, allowed_service_types  -- 00722
    INTO v_status, v_creator, v_per_ride_cap, v_monthly_budget, v_allowed
  FROM corporate_accounts WHERE id = NEW.corporate_account_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa que paga el viaje no existe.',
      DETAIL = 'corporate_not_found';
  END IF;
  IF v_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La cuenta de la empresa no está habilitada para pagar viajes.',
      DETAIL = 'corporate_not_approved';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM corporate_employees
    WHERE corporate_account_id = NEW.corporate_account_id
      AND user_id = NEW.customer_id
      AND is_active = true
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No eres empleado activo de esta empresa.',
      DETAIL = 'corporate_not_employee';
  END IF;

  -- 00722 (TG-9 point 11): the kinds of ride the company pays. A delivery
  -- counts as 'mensajeria', whatever vehicle carries it, and so does the old
  -- 'triciclo_cargo' option of the list; a passenger ride, as its service type;
  -- an empty list pays every kind. Only when the company starts paying the
  -- ride, never on a fare change.
  IF COALESCE(cardinality(v_allowed), 0) > 0
     AND NEW.payment_method = 'corporate'
     AND (TG_OP = 'INSERT'
          OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
          OR NEW.payment_method IS DISTINCT FROM OLD.payment_method)
     AND NOT COALESCE(
       CASE WHEN NEW.ride_mode = 'cargo' OR NEW.service_type = 'triciclo_cargo'
            THEN 'mensajeria' = ANY (v_allowed) OR 'triciclo_cargo' = ANY (v_allowed)
            ELSE NEW.service_type = ANY (v_allowed) END,
       false) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = CASE WHEN NEW.ride_mode = 'cargo' OR NEW.service_type = 'triciclo_cargo'
                     THEN 'La empresa no paga envíos.'
                     ELSE 'La empresa no paga viajes en este tipo de vehículo.' END,
      DETAIL = 'corporate_service_type_not_allowed';
  END IF;

  v_fare := COALESCE(NULLIF(NEW.estimated_fare_trc, 0), NULLIF(NEW.estimated_fare_cup, 0), 0);
  IF TG_OP = 'INSERT' AND v_fare <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No se pudo calcular el precio del viaje. Vuelve a intentarlo.',
      DETAIL = 'corporate_fare_required';
  END IF;

  IF COALESCE(v_per_ride_cap, 0) > 0 AND v_fare > v_per_ride_cap THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('El viaje cuesta %s CUP y la empresa paga hasta %s CUP por viaje.', v_fare, v_per_ride_cap),
      DETAIL = 'corporate_over_ride_cap';
  END IF;

  -- Money: only while the company starts paying this ride or its estimate goes
  -- up, and only for a ride in flight.
  v_check_money := NEW.payment_method = 'corporate'
    AND NEW.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                       'in_progress', 'arrived_at_destination')
    AND (TG_OP = 'INSERT'
         OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
         OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
         OR v_fare > COALESCE(NULLIF(OLD.estimated_fare_trc, 0), NULLIF(OLD.estimated_fare_cup, 0), 0));
  IF v_check_money IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  -- Lock the wallet that funds the company (its creator's) before reading what
  -- is already committed against it, so concurrent rides queue here.
  SELECT id, balance, held_balance INTO v_wallet_id, v_balance, v_held
  FROM wallet_accounts
  WHERE user_id = v_creator AND account_type = 'corporate_cash'
  FOR UPDATE;

  IF COALESCE(v_monthly_budget, 0) > 0 THEN
    SELECT COALESCE(SUM(fare_trc), 0) INTO v_month_spent
    FROM corporate_rides
    WHERE corporate_account_id = NEW.corporate_account_id
      AND created_at >= (date_trunc('month', now() AT TIME ZONE public.cuba_tz()) AT TIME ZONE public.cuba_tz());
    SELECT COALESCE(SUM(COALESCE(NULLIF(r.estimated_fare_trc, 0), NULLIF(r.estimated_fare_cup, 0), 0)), 0)
      INTO v_in_flight
    FROM rides r
    WHERE r.corporate_account_id = NEW.corporate_account_id
      AND r.payment_method = 'corporate'
      AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                       'in_progress', 'arrived_at_destination')
      AND r.id <> NEW.id;
    IF v_month_spent + v_in_flight + v_fare > v_monthly_budget THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = format('El viaje cuesta %s CUP y al presupuesto mensual de la empresa le quedan %s CUP.',
                         v_fare, GREATEST(v_monthly_budget - v_month_spent - v_in_flight, 0)),
        DETAIL = 'corporate_over_monthly_budget';
    END IF;
  END IF;

  -- Prepaid: every company of the creator spends from the same wallet.
  SELECT COALESCE(SUM(COALESCE(NULLIF(r.estimated_fare_trc, 0), NULLIF(r.estimated_fare_cup, 0), 0)), 0)
    INTO v_in_flight
  FROM rides r
  JOIN corporate_accounts ca ON ca.id = r.corporate_account_id
  WHERE ca.created_by = v_creator
    AND r.payment_method = 'corporate'
    AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                     'in_progress', 'arrived_at_destination')
    AND r.id <> NEW.id;
  IF v_wallet_id IS NULL OR v_fare > v_balance - v_held - v_in_flight THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador de la empresa que la recargue.',
      DETAIL = 'corporate_insufficient_balance';
  END IF;

  RETURN NEW;
END;
$function$;

-- 00653
CREATE OR REPLACE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
 RETURNS TABLE(caller_role text, ride_status ride_status, other_user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN r.customer_id = auth.uid() THEN 'customer' ELSE 'driver' END,
         r.status,
         CASE WHEN r.customer_id = auth.uid() THEN dp.user_id ELSE r.customer_id END
  FROM public.rides r
  LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$function$;

-- 00655, 00814
CREATE OR REPLACE FUNCTION public.tg_ride_waypoints_client_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ctx record;
  v_count int;
  v_changed text[];
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF auth.uid() IS NOT NULL THEN
    -- 00814: one change of a ride's stops at a time. The ride is locked before its status and its
    -- stops are read, and before the recalc locks its snapshot (raise_ride_fare's order too).
    PERFORM 1 FROM public.rides r
      WHERE r.id = CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END
      FOR NO KEY UPDATE;
    IF FOUND THEN
      SELECT * INTO v_ctx FROM public._ride_context_for_caller(
        CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END);
    END IF;
  END IF;
  IF auth.uid() IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esta parada no es de uno de tus viajes.',
      DETAIL = 'waypoint_not_your_ride';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_ctx.caller_role <> 'customer' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Solo el pasajero puede agregar paradas.',
        DETAIL = 'waypoint_not_your_ride';
    END IF;
    IF v_ctx.ride_status NOT IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ya no puedes cambiar las paradas de este viaje.',
        DETAIL = 'waypoint_locked';
    END IF;
    SELECT count(*) INTO v_count FROM public.ride_waypoints WHERE ride_id = NEW.ride_id;
    IF v_count >= 3 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Un viaje puede tener como máximo 3 paradas.',
        DETAIL = 'waypoint_limit';
    END IF;
    NEW.arrived_at := NULL;
    NEW.departed_at := NULL;
    NEW.created_at := now();
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF v_ctx.caller_role <> 'customer'
       OR v_ctx.ride_status NOT IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup')
       OR OLD.arrived_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ya no puedes quitar esta parada: el viaje ya empezó.',
        DETAIL = 'waypoint_locked';
    END IF;
    RETURN OLD;
  END IF;

  -- UPDATE: which columns changed.
  SELECT coalesce(array_agg(n.key), '{}') INTO v_changed
    FROM jsonb_each(to_jsonb(NEW)) n
   WHERE n.value IS DISTINCT FROM (to_jsonb(OLD) -> n.key);

  IF v_ctx.caller_role = 'driver'
     AND NOT EXISTS (SELECT 1 FROM unnest(v_changed) c WHERE c NOT IN ('arrived_at', 'departed_at'))
     AND NOT (NEW.arrived_at IS DISTINCT FROM OLD.arrived_at AND (OLD.arrived_at IS NOT NULL OR NEW.arrived_at IS NULL))
     AND NOT (NEW.departed_at IS DISTINCT FROM OLD.departed_at AND (OLD.departed_at IS NOT NULL OR NEW.departed_at IS NULL)) THEN
    -- The driver stamps arrival and departure once each, with the server's time.
    IF NEW.arrived_at IS DISTINCT FROM OLD.arrived_at THEN
      NEW.arrived_at := now();
    END IF;
    IF NEW.departed_at IS DISTINCT FROM OLD.departed_at THEN
      NEW.departed_at := now();
    END IF;
    RETURN NEW;
  END IF;

  IF cardinality(v_changed) = 0 THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'P0001',
    MESSAGE = 'Una parada ya agregada no se puede cambiar.',
    DETAIL = 'waypoint_column';
END;
$function$;
