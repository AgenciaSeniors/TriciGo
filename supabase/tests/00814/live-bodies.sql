-- The functions a change of a stop runs, as 00814 finds them. scaffold.sql checks each md5.

-- _ride_context_for_caller (00653): production's body, md5 826331ee (2026-12-13, tests/00773).
CREATE OR REPLACE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
RETURNS TABLE (caller_role text, ride_status public.ride_status, other_user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT CASE WHEN r.customer_id = auth.uid() THEN 'customer' ELSE 'driver' END,
         r.status,
         CASE WHEN r.customer_id = auth.uid() THEN dp.user_id ELSE r.customer_id END
  FROM public.rides r
  LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$$;

-- tg_ride_waypoints_client_guard (00655): production's body, md5 8acf6877 (2026-12-13, tests/00773).
CREATE OR REPLACE FUNCTION public.tg_ride_waypoints_client_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_ctx record;
  v_count int;
  v_changed text[];
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT * INTO v_ctx FROM public._ride_context_for_caller(
      CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END);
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
$$;

-- recalc_ride_estimate_with_waypoints: production's body, md5 07dc4362. It is the copy of
-- tests/00708/live-bodies.sql (md5 7309e89e) with the patch of 00708; TG-353 names the same md5.
-- 00814 does not change it.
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
$function$
;

-- tg_recalc_fare_on_waypoint_change: as 00341 has it in git (production's md5 is not in the
-- repository). 00814 does not change it.
CREATE OR REPLACE FUNCTION public.tg_recalc_fare_on_waypoint_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $$
DECLARE
  v_ride_id uuid;
BEGIN
  v_ride_id := COALESCE(NEW.ride_id, OLD.ride_id);
  PERFORM public.recalc_ride_estimate_with_waypoints(v_ride_id);
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  -- Defensive: recalc failure must never block waypoint mutation.
  RAISE WARNING 'tg_recalc_fare_on_waypoint_change failed for ride %: % %',
    v_ride_id, SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$$;
