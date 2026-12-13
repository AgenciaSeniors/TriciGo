-- 00751: the data of the ride receipt e-mail, for the "Email receipt" button (TG-3 D1).
--
-- The button of the rider app and the web called send-email with the user's session. send-email
-- takes only the service key, so it answered 401, the client swallowed the error and the screen
-- said "sent". The Edge Function send-ride-receipt now checks that the caller is the rider or the
-- driver of a completed ride and mails the receipt to the caller's proven address, with the
-- service key. It needs the same `data` the automatic receipt sends: this function builds it.
--
-- The automatic receipt (trigger trg_send_ride_receipt -> send_ride_receipt_email) is not touched.
-- This function copies the part of its live body that builds `data` (00134, patched in place by
-- 00635 and 00678; md5 41ecd20713dc554384c356291012c478, 3056 characters), with NEW read from the
-- ride row. The rehearsal completes a ride and compares the `data` the trigger queued with what
-- this function returns, so a later change to one of the two shows up there. The self-check below
-- refuses to run if the trigger body is not the one this was copied from.
--
-- Executable by service_role only: the receipt carries the trip's addresses and the driver's name,
-- and the Edge Function decides who may ask for it. No DROP, no DELETE.
--
-- Rehearsal: supabase/tests/00751/run.sh.

CREATE OR REPLACE FUNCTION public._ride_receipt_email_data(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  r                public.rides%ROWTYPE;
  v_driver_name    TEXT;
  v_snapshot       RECORD;
  v_distance_km    NUMERIC;
  v_duration_min   NUMERIC;
BEGIN
  SELECT * INTO r FROM rides WHERE id = p_ride_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- From here on, the body of send_ride_receipt_email with NEW read as r.
  IF r.driver_id IS NOT NULL THEN
    SELECT u.full_name INTO v_driver_name
    FROM driver_profiles dp
    JOIN users u ON u.id = dp.user_id
    WHERE dp.id = r.driver_id
    LIMIT 1;
  END IF;

  SELECT base_fare, per_km_rate, per_minute_rate, distance_m, duration_s,
         surge_multiplier, subtotal, total
  INTO v_snapshot
  FROM ride_pricing_snapshots
  WHERE ride_id = r.id
    AND snapshot_type <> 'final'
  ORDER BY created_at DESC
  LIMIT 1;

  v_distance_km  := ROUND(COALESCE(r.actual_distance_m, r.estimated_distance_m, 0) / 1000.0, 2);
  v_duration_min := ROUND(COALESCE(r.actual_duration_s, r.estimated_duration_s, 0) / 60.0, 1);

  RETURN jsonb_build_object(
    'completed_at',      r.completed_at,
    'created_at',        r.created_at,
    'pickup_address',    r.pickup_address,
    'dropoff_address',   r.dropoff_address,
    'driver_name',       COALESCE(v_driver_name, ''),
    'service_type',      r.service_type,
    'payment_method',    r.payment_method,
    'distance_km',       v_distance_km,
    'duration_minutes',  v_duration_min,
    'base_fare',         COALESCE(v_snapshot.base_fare, 0),
    'distance_charge',   COALESCE(ROUND(v_snapshot.per_km_rate * v_snapshot.distance_m / 1000.0), 0),
    'time_charge',       COALESCE(ROUND(v_snapshot.per_minute_rate * v_snapshot.duration_s / 60.0), 0),
    'surge_multiplier',  COALESCE(v_snapshot.surge_multiplier, 1),
    'discount_amount',   0,
    'final_fare',        COALESCE(r.final_fare_cup, v_snapshot.total, r.estimated_fare_cup, 0),
    'estimated_fare',    r.estimated_fare_cup
  );
END;
$function$;

REVOKE ALL ON FUNCTION public._ride_receipt_email_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_receipt_email_data(uuid) TO service_role;

COMMENT ON FUNCTION public._ride_receipt_email_data(uuid) IS
  '00751: the data of the ride_receipt e-mail, as send_ride_receipt_email builds it. Used by the '
  'Edge Function send-ride-receipt. service_role only.';

-- Self-check: the trigger is the body this was copied from, and only the service may run this.
DO $check$
DECLARE
  v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = to_regprocedure('public.send_ride_receipt_email()');
  IF v_src IS NULL OR md5(v_src) <> '41ecd20713dc554384c356291012c478' THEN
    RAISE EXCEPTION '00751: send_ride_receipt_email has md5 %, not the body _ride_receipt_email_data copies',
      coalesce(md5(v_src), 'none');
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public._ride_receipt_email_data(uuid)'::regprocedure) THEN
    RAISE EXCEPTION '00751: _ride_receipt_email_data is not SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon', 'public._ride_receipt_email_data(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._ride_receipt_email_data(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00751: a client can run _ride_receipt_email_data';
  END IF;
  IF NOT has_function_privilege('service_role', 'public._ride_receipt_email_data(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00751: service_role cannot run _ride_receipt_email_data';
  END IF;
END
$check$;

-- Driver income statement, requested explicitly from the driver app. Match the driver PDF's
-- final snapshot, rounding and tip arithmetic; no passenger identity leaves the database.
CREATE OR REPLACE FUNCTION public._ride_driver_receipt_email_data(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  r public.rides%ROWTYPE;
  v_rate numeric;
  v_commission numeric;
  v_tip numeric;
  v_stops jsonb;
BEGIN
  SELECT * INTO r FROM rides WHERE id = p_ride_id;
  -- R1-01: resolving a dispute opened before completion does not charge the ride.
  -- Return no statement until both charge fields exist; a zero final fare is valid.
  IF NOT FOUND OR r.status NOT IN ('completed', 'disputed')
     OR r.completed_at IS NULL OR r.final_fare_cup IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT commission_rate, commission_amount INTO v_rate, v_commission
  FROM ride_pricing_snapshots
  WHERE ride_id = r.id AND snapshot_type = 'final';
  v_rate := COALESCE(v_rate, 0);
  v_commission := COALESCE(v_commission, ROUND(r.final_fare_cup * v_rate));
  v_tip := COALESCE(r.tip_amount, 0);

  SELECT COALESCE(jsonb_agg(address ORDER BY sort_order), '[]'::jsonb) INTO v_stops
  FROM ride_waypoints
  WHERE ride_id = r.id AND address IS NOT NULL AND btrim(address) <> '';

  RETURN jsonb_build_object(
    'completed_at', r.completed_at,
    'created_at', r.created_at,
    'pickup_address', r.pickup_address,
    'dropoff_address', r.dropoff_address,
    'stops', v_stops,
    'service_type', r.service_type,
    'payment_method', r.payment_method,
    'distance_km', COALESCE(r.actual_distance_m, r.estimated_distance_m, 0) / 1000.0,
    'duration_minutes', COALESCE(r.actual_duration_s, r.estimated_duration_s, 0) / 60.0,
    'gross_fare', r.final_fare_cup,
    'commission_rate', v_rate,
    'commission_amount', v_commission,
    'tip_amount', v_tip,
    'net_earnings', r.final_fare_cup - v_commission + v_tip
  );
END;
$function$;

REVOKE ALL ON FUNCTION public._ride_driver_receipt_email_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_driver_receipt_email_data(uuid) TO service_role;

COMMENT ON FUNCTION public._ride_driver_receipt_email_data(uuid) IS
  '00751: driver income statement data, matching the driver PDF. Used only by send-ride-receipt; service_role only.';

DO $check$
BEGIN
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public._ride_driver_receipt_email_data(uuid)'::regprocedure) THEN
    RAISE EXCEPTION '00751: _ride_driver_receipt_email_data is not SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon', 'public._ride_driver_receipt_email_data(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._ride_driver_receipt_email_data(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00751: a client can run _ride_driver_receipt_email_data';
  END IF;
  IF NOT has_function_privilege('service_role', 'public._ride_driver_receipt_email_data(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00751: service_role cannot run _ride_driver_receipt_email_data';
  END IF;
END
$check$;
