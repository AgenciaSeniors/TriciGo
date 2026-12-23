-- 00813: the price ceiling for the vehicles that go round the bay, and who turns a
--        feature flag on or off (TG-89)
--
-- WHY
--   With vehicle_routes_enabled on, the apps quote a motorbike, a tricycle or a bicycle
--   the way round the bay, because it may not use the tunnel (#2076). The fare trigger
--   allows a route of 4 x the straight line + 5 km. Between the two banks that is not
--   enough: La Punta to El Morro is 600 m in a straight line and 20 km on the road. The
--   server would refuse honest fares (DETAIL fare_above_ceiling).
--   The flag changes fares, and nothing records who changes a flag.
--
-- WHAT
--   1. _vehicle_bay_detour_km(): the shortest way round for those vehicles when the ends
--      are on different sides of the bay; NULL otherwise, and NULL with the switch off.
--      Nothing changes until vehicle_routes_enabled is created and turned on.
--   2. tg_rides_validate_estimated_fare: the route it allows is at least twice that.
--   3. _ride_service_change_error: support's 5x typo guard counts that way round, so a
--      ride can change from a car (through the tunnel) to a tricycle.
--   4. tg_feature_flags_audit: every flag added, changed or deleted leaves a row in
--      admin_actions, as platform_config does (00603).
--
-- WHY TWICE
--   Measured on 48 routes between the banks, 4 services and 4 bands (768 honest fares,
--   supabase/tests/00813): today's ceiling refuses 66. The road is 2.7 to 3.6 times the
--   way round in a straight line; the ceiling already takes the dearest band, 10 km/h and
--   50 % on top, so twice is enough: none refused, not even 10 % dearer in the rain. 1.5
--   times is not. Twice the fare of the dearest band is still refused on every route.
--
-- A later migration that redefines either of the two live functions must start from
-- these bodies and keep the lines marked 00813.
--
-- IDEMPOTENT. LOCKS: only feature_flags, for the trigger (SHARE ROW EXCLUSIVE).
--
-- A PRICING EXPERIMENT on one of these services multiplies the fare, and the ceiling only
--   counts it for the zone minimum (00725): at 1.2, 4 of the 768 fares would be refused.
--   There is none today; check these trips before starting one.
--
-- ROLLBACK: turn vehicle_routes_enabled off (the ceiling is then the previous one). The apps
--   keep the switch for 5 minutes: until then some of them still quote the way round, and
--   the shortest of those trips are refused with "Vuelve a calcularlo". To undo it all,
--   re-create the two functions from 00725, then
--   DROP TRIGGER feature_flags_audit ON public.feature_flags;
--   DROP FUNCTION public.tg_feature_flags_audit();
--   DROP FUNCTION public._vehicle_bay_detour_km(text, geography, geography);

SET lock_timeout = '500ms';

-- ── Guard: the two live functions are production's bodies (or this migration's) ──
DO $guard$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(b.src) || '/' || length(b.src), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('tg_rides_validate_estimated_fare', 'dd6175282efbc6d805c19a77cedba82b/5319', 'f5c754091db7d1ffd7b252cac88982ed/5947'),
    ('_ride_service_change_error',       'f0a582bb615ed4c710e4973b7455a419/3825', '3bbad4cdc70c15000948f8a24fb77c60/4321')
  ) AS e(name, old_sig, new_sig)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  LEFT JOIN LATERAL (SELECT replace(p.prosrc, chr(13), '') AS src) b ON true
  WHERE coalesce(md5(b.src) || '/' || length(b.src), '') NOT IN (e.old_sig, e.new_sig);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00813: a function is not the body this migration was written against: %', v_bad;
  END IF;
END
$guard$;

-- ── 1. The way round the bay ──
CREATE OR REPLACE FUNCTION public._vehicle_bay_detour_km(
  p_service_type text, p_pickup geography, p_dropoff geography)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
$function$;

REVOKE ALL ON FUNCTION public._vehicle_bay_detour_km(text, geography, geography) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._vehicle_bay_detour_km(text, geography, geography) TO service_role;

-- ── 2. The ceiling ──
CREATE OR REPLACE FUNCTION public.tg_rides_validate_estimated_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
$function$;

-- ── 3. Support's change of vehicle ──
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
$function$;

-- ── 4. Who changes a flag ──
CREATE OR REPLACE FUNCTION public.tg_feature_flags_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- As tg_platform_config_audit (00603): the platform account when there is no session.
  v_admin uuid := COALESCE(auth.uid(), '00000000-0000-0000-0000-000000000001'::uuid);
BEGIN
  -- 00813: who turned a switch on or off, and when. Its description is not a switch.
  IF TG_OP = 'UPDATE' AND (OLD.key, OLD.value) IS NOT DISTINCT FROM (NEW.key, NEW.value) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
  VALUES (v_admin, lower(TG_OP) || '_feature_flag', 'feature_flag',
          CASE WHEN TG_OP = 'DELETE' THEN OLD.key ELSE NEW.key END,
          -- target_id is the key it has now; a rename also keeps the one it had.
          CASE WHEN TG_OP = 'UPDATE' AND OLD.key <> NEW.key THEN jsonb_build_object('key', OLD.key, 'value', OLD.value)
               WHEN TG_OP <> 'INSERT' THEN jsonb_build_object('value', OLD.value) END,
          CASE WHEN TG_OP <> 'DELETE' THEN jsonb_build_object('value', NEW.value) END);
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_feature_flags_audit() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER feature_flags_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.feature_flags
  FOR EACH ROW EXECUTE FUNCTION public.tg_feature_flags_audit();

-- ── 5. A copy pasted with CRLF leaves \r in the bodies: re-create them without it ──
DO $crlf$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('tg_rides_validate_estimated_fare', '_ride_service_change_error',
                        '_vehicle_bay_detour_km', 'tg_feature_flags_audit')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;

-- ── 6. Assertions: abort the whole migration if anything did not land ──
DO $check$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc) || '/' || length(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('tg_rides_validate_estimated_fare', 'f5c754091db7d1ffd7b252cac88982ed/5947'),
    ('_ride_service_change_error', '3bbad4cdc70c15000948f8a24fb77c60/4321'),
    ('_vehicle_bay_detour_km', '20e109925acd6e1af7261540df3368b6/1654'),
    ('tg_feature_flags_audit', '45581ba85b00caaccf1b6c1a1d1719a7/1032')
  ) AS e(name, sig)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE coalesce(md5(p.prosrc) || '/' || length(p.prosrc), '') <> e.sig;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00813: unexpected function body: %', v_bad;
  END IF;

  IF has_function_privilege('anon', 'public._vehicle_bay_detour_km(text, geography, geography)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._vehicle_bay_detour_km(text, geography, geography)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._ride_service_change_error(public.rides, text, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_feature_flags_audit()', 'EXECUTE')
     OR NOT has_function_privilege('postgres', 'public._vehicle_bay_detour_km(text, geography, geography)', 'EXECUTE') THEN
    RAISE EXCEPTION '00813: unexpected grants';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.feature_flags'::regclass
                   AND tgname = 'feature_flags_audit' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00813: the audit trigger is missing';
  END IF;
END
$check$;

RESET lock_timeout;
