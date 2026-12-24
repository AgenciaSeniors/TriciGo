-- The wait functions 00740 changes or uses, as production has them (pg_get_functiondef read there on
-- 2026-12-11), replacing the stand-ins of the 00683 scaffold. admin_advance_active_ride comes from the 00683 rehearsal (md5 1bd366ae...), and
-- _driver_cancellation_assess from 00726 itself (run.sh copies it out of the migration).

DROP FUNCTION IF EXISTS public._wait_charge_for(text, timestamptz, timestamptz);  -- the 00683 scaffold's stand-in
-- _wait_charge_for: md5 cd7a8577019dd8945d6e5575639e63ea
CREATE OR REPLACE FUNCTION public._wait_charge_for(p_service_type text, p_arrived_at timestamp with time zone, p_pickup_at timestamp with time zone, OUT wait_minutes integer, OUT billable_minutes integer, OUT charge integer)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_svc public.service_type_configs%ROWTYPE;
  v_wait_seconds numeric;
  v_max_billable integer;
  v_band_rate integer;
  v_at_t time;
  v_at_dow int;
BEGIN
  IF p_arrived_at IS NULL OR p_pickup_at IS NULL THEN
    wait_minutes := 0; billable_minutes := 0; charge := 0;
    RETURN;
  END IF;
  SELECT * INTO v_svc FROM public.service_type_configs WHERE slug = p_service_type;
  v_wait_seconds := EXTRACT(EPOCH FROM (p_pickup_at - p_arrived_at));
  wait_minutes := GREATEST(0, FLOOR(v_wait_seconds / 60)::integer);
  billable_minutes := GREATEST(0, wait_minutes - COALESCE(v_svc.free_wait_minutes, 5));
  v_max_billable := GREATEST(0, public.get_platform_config_numeric('max_billable_wait_minutes', 20)::integer);
  billable_minutes := LEAST(billable_minutes, v_max_billable);

  -- 00502: the rate of the band the wait STARTED in (Havana time).
  BEGIN
    v_at_t   := (p_arrived_at AT TIME ZONE public.cuba_tz(p_arrived_at))::time;
    v_at_dow := EXTRACT(dow FROM (p_arrived_at AT TIME ZONE public.cuba_tz(p_arrived_at)))::int;
    SELECT pr.per_wait_minute_rate_cup INTO v_band_rate
    FROM public.pricing_rules pr
    WHERE pr.service_type = p_service_type
      AND pr.is_active = true
      AND pr.per_wait_minute_rate_cup IS NOT NULL
      AND (pr.time_window_start IS NULL OR pr.time_window_end IS NULL OR
           CASE WHEN pr.time_window_start <= pr.time_window_end
                THEN v_at_t >= pr.time_window_start AND v_at_t < pr.time_window_end
                ELSE v_at_t >= pr.time_window_start OR v_at_t < pr.time_window_end END)
      AND (pr.day_of_week IS NULL OR array_length(pr.day_of_week, 1) IS NULL
           OR v_at_dow = ANY(pr.day_of_week))
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_band_rate := NULL;
  END;

  charge := billable_minutes * COALESCE(v_band_rate, v_svc.per_wait_minute_rate_cup, 0);
END;
$function$
;
REVOKE ALL ON FUNCTION public._wait_charge_for(text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._wait_charge_for(text, timestamptz, timestamptz) TO service_role;

DROP FUNCTION IF EXISTS public.calculate_wait_charge(uuid);  -- the 00683 scaffold's stand-in
-- calculate_wait_charge: md5 dcf518cffa45073e26fbd84833776bc5
CREATE OR REPLACE FUNCTION public.calculate_wait_charge(p_ride_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride rides%ROWTYPE;
  v_w record;
  result RECORD;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  -- 00660: the rules live in _wait_charge_for, which the support preview also uses.
  SELECT * INTO v_w FROM _wait_charge_for(v_ride.service_type, v_ride.driver_arrived_at, v_ride.pickup_at);
  UPDATE rides SET wait_time_minutes = v_w.wait_minutes, wait_time_charge_cup = v_w.charge WHERE id = p_ride_id;
  SELECT v_w.wait_minutes AS wait_minutes, v_w.billable_minutes AS billable_minutes, v_w.charge AS charge INTO result;
  RETURN result;
END;
$function$
;
REVOKE ALL ON FUNCTION public.calculate_wait_charge(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_wait_charge(uuid) TO service_role;

DROP FUNCTION IF EXISTS public._active_ride_charge_preview(public.rides, timestamptz);  -- the 00683 scaffold's stand-in
-- _active_ride_charge_preview: md5 967c581fec575a08b19ff76bbcf88da8
CREATE OR REPLACE FUNCTION public._active_ride_charge_preview(p_ride rides, p_pickup_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_total integer;
  v_w record;
BEGIN
  SELECT s.total INTO v_total FROM public.ride_pricing_snapshots s
   WHERE s.ride_id = p_ride.id AND s.snapshot_type = 'estimate' LIMIT 1;
  IF v_total IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_w FROM public._wait_charge_for(p_ride.service_type, p_ride.driver_arrived_at, p_pickup_at);
  RETURN jsonb_build_object(
    'agreed_cup', v_total,
    'discount_cup', COALESCE(p_ride.discount_amount_cup, 0),
    'wait_minutes', v_w.wait_minutes,
    'billable_minutes', v_w.billable_minutes,
    'wait_cup', v_w.charge,
    'insurance_cup', CASE WHEN p_ride.insurance_selected AND p_ride.insurance_premium_cup > 0
                          THEN p_ride.insurance_premium_cup ELSE 0 END,
    'is_corporate', p_ride.corporate_account_id IS NOT NULL,
    'total_cup', GREATEST(v_total - COALESCE(p_ride.discount_amount_cup, 0), 0) + v_w.charge);
END;
$function$
;
REVOKE ALL ON FUNCTION public._active_ride_charge_preview(public.rides, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._active_ride_charge_preview(public.rides, timestamptz) TO service_role;
