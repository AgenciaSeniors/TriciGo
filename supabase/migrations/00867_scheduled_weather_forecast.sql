-- TG-90: a scheduled quote uses the forecast, never today's weather or manual rain.
SET lock_timeout = '500ms';

CREATE TABLE IF NOT EXISTS public.weather_forecast_slots (
  slot_start timestamptz PRIMARY KEY,
  multiplier numeric(3,2) NOT NULL CHECK (multiplier BETWEEN 1 AND 3),
  pop numeric(3,2) NOT NULL CHECK (pop BETWEEN 0 AND 1),
  condition text NOT NULL,
  point text NOT NULL,
  codes jsonb NOT NULL,
  fetched_at timestamptz NOT NULL
);
ALTER TABLE public.weather_forecast_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.weather_forecast_slots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.weather_forecast_slots TO service_role;

CREATE OR REPLACE FUNCTION public.get_weather_forecast_surge(p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_slot public.weather_forecast_slots;
  v_none jsonb := jsonb_build_object('multiplier', 1.0, 'potential_multiplier', 1.0,
    'pop', NULL, 'condition', NULL, 'slot_start', NULL, 'fetched_at', NULL, 'source', 'none');
BEGIN
  IF EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'weather_surge_enabled'
             AND lower(trim(both '"' FROM value::text)) = 'false') THEN
    RETURN v_none || jsonb_build_object('source', 'disabled');
  END IF;
  SELECT * INTO v_slot FROM public.weather_forecast_slots
   WHERE slot_start <= p_at AND p_at < slot_start + interval '3 hours'
   ORDER BY slot_start DESC LIMIT 1;
  IF NOT FOUND THEN RETURN v_none; END IF;
  IF v_slot.fetched_at < now() - interval '12 hours' THEN
    RETURN v_none || jsonb_build_object('source', 'stale');
  END IF;
  RETURN jsonb_build_object(
    'multiplier', CASE WHEN v_slot.pop >= 0.5 THEN v_slot.multiplier ELSE 1.0 END,
    'potential_multiplier', v_slot.multiplier,
    'pop', v_slot.pop, 'condition', v_slot.condition,
    'slot_start', v_slot.slot_start, 'fetched_at', v_slot.fetched_at, 'source', 'forecast');
EXCEPTION WHEN OTHERS THEN
  -- A quote remains available if the forecast cannot be read.
  RETURN v_none;
END
$function$;
REVOKE ALL ON FUNCTION public.get_weather_forecast_surge(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_weather_forecast_surge(timestamptz) TO anon, authenticated, service_role;

SELECT cron.schedule('sync-weather-forecast', '0 */3 * * *', $cron$
  SELECT public.cron_http_post('sync-weather-forecast',
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/sync-weather-forecast',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || public.get_service_role_key(), 'apikey', public.get_service_role_key()),
    body := '{}'::jsonb);
$cron$);
