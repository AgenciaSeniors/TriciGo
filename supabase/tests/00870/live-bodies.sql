-- Exact business and manual-button input definitions.
CREATE OR REPLACE FUNCTION public._business_quote_fare(
  p_service_type text, p_distance_m integer, p_duration_s integer, p_at timestamptz DEFAULT now())
 RETURNS TABLE(fare_cup integer, surge_multiplier numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH clock AS (  -- to the minute, as the apps read it
    SELECT date_trunc('minute', p_at AT TIME ZONE public.cuba_tz(p_at)) AS cuba
  ), band AS (
    SELECT pr.base_fare_cup, pr.per_km_rate_cup, pr.per_minute_rate_cup, pr.min_fare_cup
    FROM public.pricing_rules pr, clock c
    WHERE pr.service_type = p_service_type AND pr.is_active AND pr.zone_id IS NULL
      AND (pr.time_window_start IS NULL OR pr.time_window_end IS NULL OR
           CASE WHEN pr.time_window_start <= pr.time_window_end
                THEN c.cuba::time >= pr.time_window_start AND c.cuba::time < pr.time_window_end
                ELSE c.cuba::time >= pr.time_window_start OR c.cuba::time < pr.time_window_end END)
      AND (COALESCE(array_length(pr.day_of_week, 1), 0) = 0 OR EXTRACT(dow FROM c.cuba)::int = ANY (pr.day_of_week))
    ORDER BY (CASE WHEN COALESCE(array_length(pr.day_of_week, 1), 0) > 0 THEN 0 ELSE 2 END)  -- the order of 00780
           + (CASE WHEN pr.time_window_start IS NOT NULL AND pr.time_window_end IS NOT NULL THEN 0 ELSE 1 END),
             COALESCE(pr.derived_from, pr.id)
    LIMIT 1
  ), rates AS (
    SELECT * FROM band
    UNION ALL
    SELECT s.base_fare_cup, s.per_km_rate_cup, s.per_minute_rate_cup, s.min_fare_cup
    FROM public.service_type_configs s WHERE s.slug = p_service_type AND NOT EXISTS (SELECT 1 FROM band)
  ), weather AS (SELECT public.get_weather_surge() AS x)
  SELECT round(GREATEST(round(r.base_fare_cup + p_distance_m / 1000.0 * r.per_km_rate_cup
                              + p_duration_s / 60.0 * r.per_minute_rate_cup), r.min_fare_cup) * w.x)::integer, w.x
  FROM rates r, weather w
  WHERE EXISTS (SELECT 1 FROM public.service_type_configs s WHERE s.slug = p_service_type AND s.is_active);
$function$;

CREATE OR REPLACE FUNCTION public.issue_business_quote(
  p_user_id uuid, p_account_id uuid, p_service_type text,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_distance_m integer, p_duration_s integer, p_route_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_fare    integer;
  v_surge   numeric;
  v_quote   public.business_quotes;
BEGIN
  PERFORM public.business_quote_check(p_user_id, p_account_id);

  -- The vehicles that carry shipments; the bicycle once it is open to everybody (00780).
  IF p_service_type IN ('moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort')
     OR (p_service_type = 'bicicleta_envio' AND EXISTS (SELECT 1 FROM public.platform_config
           WHERE key = 'bicicleta_public' AND lower(btrim(value #>> '{}')) = 'true')) THEN
    SELECT f.fare_cup, f.surge_multiplier INTO v_fare, v_surge
    FROM public._business_quote_fare(p_service_type, p_distance_m, p_duration_s) f;
  END IF;
  IF v_fare IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo no está disponible para envíos. Elige otro.', DETAIL = 'service_not_available';
  END IF;

  INSERT INTO public.business_quotes (corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng,
    dropoff_lat, dropoff_lng, distance_m, duration_s, route_source, surge_multiplier, fare_cup)
  VALUES (p_account_id, p_user_id, p_service_type, p_pickup_lat, p_pickup_lng,
    p_dropoff_lat, p_dropoff_lng, p_distance_m, p_duration_s, p_route_source, v_surge, v_fare)
  RETURNING * INTO v_quote;

  RETURN jsonb_build_object('quote_id', v_quote.id, 'fare_cup', v_quote.fare_cup, 'surge_multiplier', v_quote.surge_multiplier,
    'distance_m', v_quote.distance_m, 'duration_s', v_quote.duration_s, 'expires_at', v_quote.expires_at,
    'enough_funds', EXISTS (SELECT 1 FROM public.wallet_accounts w WHERE w.corporate_account_id = p_account_id
                              AND w.account_type = 'corporate_cash' AND w.balance >= v_quote.fare_cup));
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_manual_rain_surge(p_hours integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_until timestamptz;
BEGIN
  -- 00775 (TG-168). COALESCE: a gate that comes back NULL must refuse.
  IF NOT COALESCE(public.is_ops_staff(), false) THEN
    RAISE EXCEPTION 'set_manual_rain_surge: only admins and operators may declare rain'
      USING ERRCODE = '42501';
  END IF;
  IF p_hours IS NULL OR p_hours < 0 OR p_hours > 6 THEN
    RAISE EXCEPTION 'set_manual_rain_surge: hours must be 0 (off) to 6, got %', p_hours
      USING ERRCODE = '22023';
  END IF;
  IF p_hours > 0 THEN
    v_until := now() + make_interval(hours => p_hours);
  END IF;
  -- platform_config_audit records the caller (auth.uid()) in admin_actions.
  INSERT INTO public.platform_config (key, value, updated_at)
  VALUES ('weather_manual_surge_until', COALESCE(to_jsonb(v_until), 'null'::jsonb), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
  RETURN jsonb_build_object(
    'until', v_until,
    'multiplier', public.get_platform_config_numeric('weather_manual_surge_multiplier', 1.7));
END;
$function$;
