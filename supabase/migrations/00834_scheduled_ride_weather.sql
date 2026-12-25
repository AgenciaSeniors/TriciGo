-- 00834: a scheduled ride is priced with the weather of its own hour.
--
-- getLocalFareEstimate asked get_weather_surge(), the weather of the moment, also for a ride of next
-- Tuesday: it raised a dry Tuesday because it was raining when it was booked, and left a stormy one at
-- the dry price. Design: docs/superpowers/specs/2026-12-24-scheduled-ride-weather-design.md.
--
--   weather_forecast          one row per 3 hours, written every hour by the Edge Function
--                             sync-weather-forecast. Closed: RLS without policies.
--   get_weather_surge_at(at)  what the app and the web ask to price a ride:
--                             {multiplier, source, condition, may_change}. source says where it comes from:
--                               now       within 2 hours: get_weather_surge(), rain by hand included.
--                                         Without it, scheduling half an hour later would skip the
--                                         rain that is falling.
--                               forecast  the step of that hour, read less than 6 hours ago
--                               none      nobody knows yet (beyond 5 days, or the forecast is old): 1
--                               off       weather_surge_enabled is off: 1
--
-- The price is still worked out when booking, and nothing on the server charges by this function, so the
-- apps that do not know it go on as they are. may_change says that the price of a ride booked for that hour
-- follows the forecast afterwards: 00835 does it, and brings its switch; until then it is false.
--
-- One row per step, 8 a day, never deleted: each hour the newer reading replaces it, so what stays is the
-- last one before its hour. What a ride paid is in the ride (rides.surge_multiplier).
--
-- Order: deploy sync-weather-forecast first, or its job answers 404 until it is there.

SET LOCAL lock_timeout = '5s';

DO $needs$
BEGIN
  IF to_regprocedure('public.get_weather_surge()') IS NULL OR to_regprocedure('public.cron_http_post(text,text,jsonb,jsonb,integer)') IS NULL
     OR to_regprocedure('public.cuba_tz(timestamptz)') IS NULL THEN
    RAISE EXCEPTION '00834 needs get_weather_surge() (00775), cron_http_post() (00506) and cuba_tz() (00670)';
  END IF;
END
$needs$;

CREATE TABLE IF NOT EXISTS public.weather_forecast (
  slot_at         timestamptz PRIMARY KEY,          -- the END of the three hours it speaks of
  multiplier      numeric NOT NULL CHECK (multiplier BETWEEN 1 AND 3),
  condition       text NOT NULL,
  rain_chance_pct integer NOT NULL CHECK (rain_chance_pct BETWEEN 0 AND 100),
  temp_c          numeric NOT NULL,
  points_ok       integer NOT NULL,
  fetched_at      timestamptz NOT NULL
);
ALTER TABLE public.weather_forecast ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.weather_forecast FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.weather_forecast TO service_role;

-- From this chance of rain on, the forecast raises the price (Settings, Platform config).
INSERT INTO public.platform_config (key, value) VALUES ('weather_forecast_min_rain_chance_pct', '60'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- When the price of a ride at p_at is looked at again, p_lead before it (00835 does it). At night, from 21:45
-- to 8:00 in Cuba, it is done at 21:00 of the evening before: nobody is woken up to answer about a price.
CREATE OR REPLACE FUNCTION public._scheduled_price_look_at(p_at timestamptz, p_lead interval)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_zone  text := public.cuba_tz(p_at - p_lead);
  v_local timestamp := (p_at - p_lead) AT TIME ZONE v_zone;
BEGIN
  IF v_local::time < '08:00' THEN
    RETURN (date_trunc('day', v_local) - interval '3 hours') AT TIME ZONE v_zone;
  ELSIF v_local::time >= '21:45' THEN
    RETURN (date_trunc('day', v_local) + interval '21 hours') AT TIME ZONE v_zone;
  END IF;
  RETURN p_at - p_lead;
END
$function$;

-- The next look at a ride that was last compared, or booked, at p_last. NULL: there is none left. A day and
-- three hours before, at least an hour after p_last (the forecast is read every hour), between 8:00 and 21:45
-- in Cuba, and with time for a run of the job, every 15 minutes, before the last two hours.
CREATE OR REPLACE FUNCTION public._scheduled_price_next_look(p_at timestamptz, p_last timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_lead  interval;
  v_next  timestamptz;
  v_zone  text;
  v_local timestamp;
BEGIN
  FOREACH v_lead IN ARRAY ARRAY[interval '24 hours', interval '3 hours'] LOOP
    v_next := public._scheduled_price_look_at(p_at, v_lead);
    CONTINUE WHEN v_next <= p_last;
    v_next  := GREATEST(v_next, p_last + interval '1 hour');
    v_zone  := public.cuba_tz(v_next);
    v_local := v_next AT TIME ZONE v_zone;
    IF v_local::time < '08:00' THEN
      v_next := (date_trunc('day', v_local) + interval '8 hours') AT TIME ZONE v_zone;
    ELSIF v_local::time >= '21:45' THEN
      v_next := (date_trunc('day', v_local) + interval '32 hours') AT TIME ZONE v_zone;
    END IF;
    IF v_next < p_at - interval '2 hours 15 minutes' THEN
      RETURN v_next;
    END IF;
  END LOOP;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION public._scheduled_price_look_at(timestamptz, interval), public._scheduled_price_next_look(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._scheduled_price_look_at(timestamptz, interval), public._scheduled_price_next_look(timestamptz, timestamptz) TO service_role;

-- What is forecast for that hour, if it was read in the last six hours. The step that ends after the ride begins:
-- one at 14:00 sharp is in 14:00-17:00, not in 11:00-14:00.
CREATE OR REPLACE FUNCTION public._weather_forecast_at(p_at timestamptz)
RETURNS public.weather_forecast LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT f FROM public.weather_forecast f
   WHERE f.slot_at > p_at AND f.slot_at <= p_at + interval '3 hours' AND f.fetched_at > now() - interval '6 hours'
   ORDER BY f.slot_at LIMIT 1
$function$;
REVOKE ALL ON FUNCTION public._weather_forecast_at(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._weather_forecast_at(timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.get_weather_surge_at(p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_row   public.weather_forecast%ROWTYPE;
  -- Only when somebody will look at it again: one of tomorrow at 7:00, booked at 22:00, stays as it is.
  v_moves boolean := public._scheduled_price_next_look(p_at, now()) IS NOT NULL AND COALESCE(
    (SELECT lower(c.value #>> '{}') = 'true' FROM public.platform_config c WHERE c.key = 'scheduled_weather_reprice_enabled'), false);
BEGIN
  IF p_at IS NULL OR p_at < now() + interval '2 hours' THEN
    RETURN jsonb_build_object('multiplier', public.get_weather_surge(), 'source', 'now', 'condition', NULL, 'may_change', false);
  END IF;
  -- As get_weather_surge() reads it.
  IF lower((SELECT c.value #>> '{}' FROM public.platform_config c WHERE c.key = 'weather_surge_enabled')) = 'false' THEN
    RETURN jsonb_build_object('multiplier', 1, 'source', 'off', 'condition', NULL, 'may_change', false);
  END IF;
  v_row := public._weather_forecast_at(p_at);
  IF v_row.multiplier IS NULL THEN
    RETURN jsonb_build_object('multiplier', 1, 'source', 'none', 'condition', NULL, 'may_change', v_moves);
  END IF;
  RETURN jsonb_build_object('multiplier', v_row.multiplier, 'source', 'forecast', 'condition', v_row.condition, 'may_change', v_moves);
END
$function$;
REVOKE ALL ON FUNCTION public.get_weather_surge_at(timestamptz) FROM PUBLIC;
-- anon too: the web shows prices before signing in, as with get_weather_surge().
GRANT EXECUTE ON FUNCTION public.get_weather_surge_at(timestamptz) TO anon, authenticated, service_role;
COMMENT ON FUNCTION public.get_weather_surge_at(timestamptz) IS
  '00834: the weather surcharge of a ride at that hour, for the quote: {multiplier, source: now|forecast|none|off, condition, may_change}.';

SELECT cron.unschedule('sync-weather-forecast') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sync-weather-forecast');
SELECT cron.schedule('sync-weather-forecast', '11 * * * *', $cron$
  SELECT public.cron_http_post('sync-weather-forecast',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/sync-weather-forecast',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || get_service_role_key(),
                                  'apikey', get_service_role_key()),
    body    := '{}'::jsonb);
$cron$);

DO $check$
DECLARE
  v_answer jsonb;
BEGIN
  IF has_table_privilege('anon', 'public.weather_forecast', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('authenticated', 'public.weather_forecast', 'SELECT, INSERT, UPDATE, DELETE')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.weather_forecast'::regclass)
     OR NOT has_table_privilege('service_role', 'public.weather_forecast', 'INSERT') THEN
    RAISE EXCEPTION '00834: weather_forecast has to be closed to clients and open to service_role';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'sync-weather-forecast') <> 1 THEN
    RAISE EXCEPTION '00834: the job is not there once';
  END IF;
  -- A price is asked without a session too, and the function reads two things that anon cannot.
  BEGIN
    SET LOCAL ROLE anon;
    v_answer := jsonb_build_array(public.get_weather_surge_at(now()), public.get_weather_surge_at(now() + interval '3 days'));
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v_answer::text;
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    IF v_answer -> 0 ->> 'source' <> 'now' OR (v_answer -> 1 ->> 'multiplier')::numeric NOT BETWEEN 1 AND 3 THEN
      RAISE EXCEPTION '00834: get_weather_surge_at answers %', v_answer;
    END IF;
  END;
END
$check$;

RESET lock_timeout;
