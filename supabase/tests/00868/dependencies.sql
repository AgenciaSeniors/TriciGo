-- Real bodies from 00775, 00795 and the 00821 input push.
SET check_function_bodies=off;
CREATE OR REPLACE FUNCTION public.get_weather_surge()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_enabled TEXT;
  v_mult NUMERIC;
  v_until TIMESTAMPTZ;
BEGIN
  SELECT (value #>> '{}') INTO v_enabled FROM platform_config WHERE key = 'weather_surge_enabled';
  IF v_enabled IS NOT NULL AND lower(v_enabled) = 'false' THEN
    RETURN 1.0;
  END IF;
  v_mult := get_platform_config_numeric('weather_surge_multiplier', 1.0);
  -- 00775 (TG-168): rain declared by hand in the panel, until the time it was given. The higher
  -- multiplier wins. A value that is not a time counts as off.
  BEGIN
    SELECT (value #>> '{}')::timestamptz INTO v_until FROM platform_config WHERE key = 'weather_manual_surge_until';
  EXCEPTION WHEN OTHERS THEN
    v_until := NULL;
  END;
  IF v_until IS NOT NULL AND v_until > now() THEN
    v_mult := GREATEST(COALESCE(v_mult, 1.0),
                       COALESCE(get_platform_config_numeric('weather_manual_surge_multiplier', 1.7), 1.0));
  END IF;
  RETURN LEAST(GREATEST(COALESCE(v_mult, 1.0), 1.0), 3.0);
END;
$fn$;

CREATE OR REPLACE FUNCTION public._vehicle_trip_duration_s(p_distance_m double precision, p_service_type text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $fn$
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
$fn$;

CREATE OR REPLACE FUNCTION public._haversine_m(p_lat1 double precision, p_lng1 double precision,
                                               p_lat2 double precision, p_lng2 double precision)
RETURNS double precision
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $fn$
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
$fn$;

CREATE OR REPLACE FUNCTION public.recalc_ride_estimate_with_waypoints(p_ride_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $fn$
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
$fn$;

CREATE OR REPLACE FUNCTION public.notify_driver_new_offer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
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
  -- 00781: taken back since it was written ("Solo mensajería"): no push.
  IF EXISTS (SELECT 1 FROM ride_offers o WHERE o.id = NEW.id AND (o.status <> 'pending' OR o.withdrawn_at IS NOT NULL)) THEN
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
$fn$;

CREATE OR REPLACE FUNCTION public._vehicle_bay_detour_km(
  p_service_type text, p_pickup geography, p_dropoff geography)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  -- Down the channel and the bay to its head, [lng lat]. The same line as BAY_CUT in
  -- packages/utils/src/vehicleRouteRules.ts: change both.
  c_cut  constant geometry := ST_GeomFromText(
    'LINESTRING(-82.357 23.4, -82.357 23.15, -82.352 23.144, -82.346 23.139, -82.343 23.133, -82.342 23.124, -82.3425 23.1185)', 4326);
  -- The head of the bay: whoever may not use the tunnel passes south of it.
  c_head constant geography := ST_SetSRID(ST_MakePoint(-82.3425, 23.1185), 4326)::geography;
BEGIN
  -- 00813: the shortest way round the bay, in km, for a vehicle that may not use the
  -- tunnel, in a straight line to the head of the bay and from there. NULL when it does
  -- not apply: another vehicle, the switch off, or both ends on the same side.
  IF p_service_type IS NULL OR p_service_type NOT IN (
       'moto_standard', 'moto_deportiva', 'triciclo_basico', 'triciclo_premium', 'triciclo_cargo', 'bicicleta_envio')
     OR p_pickup IS NULL OR p_dropoff IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.feature_flags f WHERE f.key = 'vehicle_routes_enabled' AND f.value) THEN
    RETURN NULL;
  END IF;
  -- An odd number of crossings leaves the ends on different sides.
  IF COALESCE(ST_NumGeometries(ST_Intersection(ST_MakeLine(p_pickup::geometry, p_dropoff::geometry), c_cut)), 0) % 2 = 0 THEN
    RETURN NULL;
  END IF;
  -- At most 12.5 km. Only short trips need it, and between the banks they never reach that;
  -- the cut runs out to sea, where two points beside it would give 57.
  RETURN LEAST((ST_Distance(p_pickup, c_head) + ST_Distance(c_head, p_dropoff)) / 1000.0, 12.5)::numeric;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_estimated_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_min integer;
  v_client boolean := auth.uid() IS NOT NULL AND NOT is_admin();
  v_base numeric;
  v_per_km numeric;
  v_per_min numeric;
  v_min_fare numeric;
  v_route_km numeric;
  v_ceiling numeric;
  v_zone_min integer;
  v_zone_mult numeric := 1;
  v_around_km numeric;
BEGIN
  -- 00631: the only surge left is the weather one, which get_weather_surge()
  -- keeps in [1, 3]. A client may not declare more (the snapshot keeps it and
  -- the waypoint surcharge multiplies by it).
  IF v_client THEN
    NEW.surge_multiplier := LEAST(GREATEST(COALESCE(NEW.surge_multiplier, 1), 1), 3);
  END IF;

  IF NEW.estimated_fare_cup IS NULL OR NEW.estimated_fare_cup <= 0 THEN
    -- 00655: without a price there is no floor, no ceiling and no estimate
    -- snapshot, and complete_ride_and_pay charges the uncapped GPS trail.
    IF v_client THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos calcular el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_required';
    END IF;
    RETURN NEW;
  END IF;

  -- 00725: the zone minimum (the airport): a passenger ride that enters or
  -- leaves an active zone with a minimum for its service. The ceiling always
  -- counts it; the floor only with zone_fare_floor_enforced on, because the
  -- installed apps that predate the zone quote less. A failed lookup never
  -- blocks a ride.
  BEGIN
    SELECT zm.min_fare_cup INTO v_zone_min
    FROM public._zone_fare_minimum(NEW.service_type, NEW.ride_mode,
                                   NEW.pickup_location, NEW.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
    RAISE WARNING 'tg_rides_validate_estimated_fare: zone lookup failed: % %', SQLSTATE, SQLERRM;
  END;

  SELECT min_fare_cup INTO v_min
  FROM service_type_configs
  WHERE slug = NEW.service_type AND is_active = true
  LIMIT 1;

  IF v_min IS NULL THEN
    SELECT MIN(min_fare_cup) INTO v_min
    FROM pricing_rules
    WHERE service_type = NEW.service_type AND is_active = true;
  END IF;

  IF v_min IS NOT NULL AND v_min > 0 AND NEW.estimated_fare_cup < v_min THEN
    RAISE EXCEPTION 'estimated_fare_cup % is below the minimum fare % for service % (server-side fare floor / tamper guard)',
      NEW.estimated_fare_cup, v_min, NEW.service_type;
  END IF;

  IF v_client AND v_zone_min IS NOT NULL AND NEW.estimated_fare_cup < v_zone_min
     AND public._zone_fare_floor_enforced() THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'El precio de este viaje cambió. Vuelve a calcularlo; si sigue igual, actualiza la app.',
      DETAIL = 'zone_fare_minimum',
      HINT = format('estimated_fare_cup %s is below the zone minimum %s for %s',
                    NEW.estimated_fare_cup, v_zone_min, NEW.service_type);
  END IF;

  -- 00631: the ceiling. The snapshot taken after this insert is what
  -- complete_ride_and_pay charges, and a promo above the commission pays the
  -- driver a share of it, so the fare a client declares must be one the
  -- tariff could produce: the most expensive band of the service, a route of
  -- 4 x the straight distance + 5 km driven at 10 km/h (6 min per km), the
  -- surge, and 50 % on top. 00725: and the zone minimum, below.
  IF v_client THEN
    SELECT max(t.base_fare_cup), max(t.per_km_rate_cup), max(t.per_minute_rate_cup), max(t.min_fare_cup)
      INTO v_base, v_per_km, v_per_min, v_min_fare
    FROM (
      SELECT s.base_fare_cup, s.per_km_rate_cup, s.per_minute_rate_cup, s.min_fare_cup
      FROM service_type_configs s WHERE s.slug = NEW.service_type
      UNION ALL
      SELECT p.base_fare_cup, p.per_km_rate_cup, p.per_minute_rate_cup, p.min_fare_cup
      FROM pricing_rules p WHERE p.service_type = NEW.service_type AND p.is_active
    ) t;

    v_route_km := ST_Distance(NEW.pickup_location, NEW.dropoff_location) / 1000.0 * 4 + 5;
    -- 00813: from La Punta to El Morro there are 600 m in a straight line and 20 km
    -- for a vehicle that may not use the bay tunnel. For it, the route counts as at
    -- least twice the shortest way round. A failed lookup leaves the ceiling as it was.
    BEGIN
      v_around_km := public._vehicle_bay_detour_km(NEW.service_type, NEW.pickup_location, NEW.dropoff_location);
    EXCEPTION WHEN OTHERS THEN
      v_around_km := NULL;
      RAISE WARNING 'tg_rides_validate_estimated_fare: bay lookup failed: % %', SQLSTATE, SQLERRM;
    END;
    v_route_km := GREATEST(v_route_km, 2 * v_around_km);
    v_ceiling := ceil(
      GREATEST(COALESCE(v_min_fare, 0),
               COALESCE(v_base, 0) + COALESCE(v_per_km, 0) * v_route_km
                 + COALESCE(v_per_min, 0) * v_route_km * 6)
      * NEW.surge_multiplier * 1.5);

    -- 00725: the zone minimum times the surge and the highest active pricing
    -- experiment of the service. No 50 % on top: that margin is for the route,
    -- and the minimum does not depend on it (a promo above the commission pays
    -- the driver a share of whatever fits under the ceiling).
    IF v_zone_min IS NOT NULL THEN
      BEGIN
        SELECT GREATEST(1, COALESCE(max(GREATEST(e.variant_a_multiplier, e.variant_b_multiplier)), 1))
          INTO v_zone_mult
        FROM public.pricing_experiments e
        WHERE e.status = 'active' AND e.service_type = NEW.service_type;
      EXCEPTION WHEN OTHERS THEN
        v_zone_mult := 1.5;
      END;
      v_ceiling := GREATEST(v_ceiling, ceil(v_zone_min * NEW.surge_multiplier * v_zone_mult));
    END IF;

    IF v_ceiling > 0 AND NEW.estimated_fare_cup > v_ceiling THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos confirmar el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_above_ceiling',
        HINT = format('estimated_fare_cup %s is above the ceiling %s for %s', NEW.estimated_fare_cup, v_ceiling, NEW.service_type);
    END IF;
  END IF;

  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION public._ride_people(p_ride public.rides)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $fn$
  SELECT GREATEST(1, p_ride.passenger_count,
                  CASE WHEN p_ride.shared_ride THEN p_ride.shared_ride_seats_occupied END)
$fn$;

CREATE OR REPLACE FUNCTION public._ride_service_change_error(p_ride rides, p_service_type text, p_fare_cup integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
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
  IF public._ride_people(p_ride) > v_svc.max_passengers THEN  -- 00861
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
$fn$;

CREATE OR REPLACE FUNCTION public._apply_ride_service_change(p_ride_id uuid, p_service_type text, p_fare_cup integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $fn$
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
         passenger_count     = public._ride_people(v_ride),  -- 00861: the seats of a shared ride go away here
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
$fn$;
SET check_function_bodies=on;
