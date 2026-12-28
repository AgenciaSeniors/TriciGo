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

-- Only the forecast writer can record a multiplier that the public reader could serve.
CREATE TABLE IF NOT EXISTS public.weather_forecast_history (
  slot_start timestamptz NOT NULL,
  multiplier numeric(3,2) NOT NULL CHECK (multiplier > 1 AND multiplier <= 3),
  served_until timestamptz NOT NULL,
  PRIMARY KEY (slot_start, multiplier)
);
CREATE INDEX IF NOT EXISTS weather_forecast_history_expiry ON public.weather_forecast_history(served_until);
ALTER TABLE public.weather_forecast_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.weather_forecast_history FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.weather_forecast_history TO service_role;

CREATE OR REPLACE FUNCTION public.tg_weather_forecast_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $fn$
DECLARE last_served timestamptz;
BEGIN
  IF TG_TABLE_NAME='platform_config' THEN
    IF NEW.key<>'weather_surge_enabled' OR lower(trim(both '"' FROM NEW.value::text)) IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
    IF TG_OP='UPDATE' THEN
      IF lower(trim(both '"' FROM OLD.value::text))='false' THEN RETURN NULL; END IF;
    END IF;
    -- Before disabling, these values were still available. Later disabled writes must not
    -- authorize a multiplier that the public reader never exposed.
    INSERT INTO public.weather_forecast_history(slot_start,multiplier,served_until)
    SELECT slot_start,multiplier,LEAST(now(),fetched_at+interval '12 hours')
     FROM public.weather_forecast_slots WHERE pop>=0.5 AND multiplier>1
      AND fetched_at+interval '12 hours'>=now()-interval '60 minutes'
    ON CONFLICT (slot_start,multiplier) DO UPDATE
      SET served_until=GREATEST(weather_forecast_history.served_until,excluded.served_until);
    RETURN NULL;
  END IF;
  last_served := LEAST(now(), OLD.fetched_at + interval '12 hours');
  -- A stale slot stopped being served at its freshness deadline, not when the writer returned.
  IF OLD.pop >= 0.5 AND OLD.multiplier > 1 AND last_served >= now() - interval '60 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.platform_config WHERE key='weather_surge_enabled'
                     AND lower(trim(both '"' FROM value::text))='false') THEN
    INSERT INTO public.weather_forecast_history(slot_start, multiplier, served_until)
    VALUES (OLD.slot_start, OLD.multiplier, last_served)
    ON CONFLICT (slot_start, multiplier) DO UPDATE
      SET served_until = GREATEST(weather_forecast_history.served_until, excluded.served_until);
  END IF;
  DELETE FROM public.weather_forecast_history WHERE served_until < now() - interval '60 minutes';
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_weather_forecast_history() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER weather_forecast_history
  AFTER UPDATE OR DELETE ON public.weather_forecast_slots
  FOR EACH ROW EXECUTE FUNCTION public.tg_weather_forecast_history();
CREATE OR REPLACE TRIGGER weather_forecast_history_on_disable
  AFTER INSERT OR UPDATE OF value ON public.platform_config
  FOR EACH ROW EXECUTE FUNCTION public.tg_weather_forecast_history();

-- Keep retention bounded even when the upstream forecast or its HTTP cron is unavailable.
SELECT cron.schedule('prune-weather-forecast-history', '* * * * *', $cron$
  DELETE FROM public.weather_forecast_history WHERE served_until < now() - interval '60 minutes';
  DELETE FROM public.weather_surge_history WHERE served_until < now() - interval '60 minutes';
$cron$);

-- What the public reader served lately: what the writer or the switch put away, and what is still in its
-- slot. A forecast that runs out of its 12 hours is put away by nobody, so the slot itself has to be read.
CREATE OR REPLACE FUNCTION public._weather_forecast_served()
RETURNS TABLE(slot_start timestamptz, multiplier numeric, served_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $fn$
  SELECT h.slot_start, h.multiplier, h.served_until FROM public.weather_forecast_history h
  UNION ALL
  SELECT s.slot_start, s.multiplier, LEAST(now(), s.fetched_at + interval '12 hours')
    FROM public.weather_forecast_slots s
   WHERE s.pop >= 0.5 AND s.multiplier > 1
     AND NOT EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'weather_surge_enabled'
                     AND lower(trim(both '"' FROM value::text)) = 'false')
$fn$;
REVOKE ALL ON FUNCTION public._weather_forecast_served() FROM PUBLIC, anon, authenticated, service_role;

-- An app installed before this migration quotes a scheduled ride with the weather of that moment. What
-- get_weather_surge() served is kept for its hour too, so the booking can tell that rain is already in the price.
CREATE TABLE IF NOT EXISTS public.weather_surge_history (
  multiplier numeric(3,2) PRIMARY KEY CHECK (multiplier > 1 AND multiplier <= 3),
  served_until timestamptz NOT NULL
);
ALTER TABLE public.weather_surge_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.weather_surge_history FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.weather_surge_history TO service_role;

CREATE OR REPLACE FUNCTION public._weather_surge_served()
RETURNS TABLE(multiplier numeric, served_until timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $fn$
DECLARE
  v_now numeric := round(public.get_weather_surge(), 2);
  v_manual numeric; v_until timestamptz;
BEGIN
  RETURN QUERY SELECT h.multiplier, h.served_until FROM public.weather_surge_history h;
  IF v_now > 1 THEN RETURN QUERY SELECT v_now, now(); END IF;
  -- Rain declared by hand runs out by itself: nobody writes then, so its deadline has to be read.
  IF EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'weather_surge_enabled'
             AND lower(trim(both '"' FROM value::text)) = 'false') THEN RETURN; END IF;
  BEGIN
    SELECT (value #>> '{}')::timestamptz INTO v_until FROM public.platform_config WHERE key = 'weather_manual_surge_until';
  EXCEPTION WHEN OTHERS THEN v_until := NULL;
  END;
  v_manual := round(LEAST(3, public.get_platform_config_numeric('weather_manual_surge_multiplier', 1.7)), 2);
  IF v_until <= now() AND v_manual > v_now THEN RETURN QUERY SELECT v_manual, v_until; END IF;
END $fn$;
REVOKE ALL ON FUNCTION public._weather_surge_served() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tg_weather_surge_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $fn$
BEGIN
  -- Before the write, so get_weather_surge() still answers what it was serving.
  INSERT INTO public.weather_surge_history AS h (multiplier, served_until)
  SELECT s.multiplier, max(s.served_until) FROM public._weather_surge_served() s
   WHERE s.multiplier > 1 AND s.served_until >= now() - interval '60 minutes' GROUP BY s.multiplier
  ON CONFLICT (multiplier) DO UPDATE SET served_until = GREATEST(h.served_until, excluded.served_until);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- The weather is written anyway: without this note, a booking keeps the conservative fallback.
  RAISE WARNING '00867: weather surge history not stored (%)', SQLSTATE;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_weather_surge_history() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER weather_surge_history
  BEFORE INSERT OR UPDATE OF value ON public.platform_config
  FOR EACH ROW WHEN (NEW.key IN ('weather_surge_multiplier', 'weather_surge_enabled', 'weather_manual_surge_until', 'weather_manual_surge_multiplier'))
  EXECUTE FUNCTION public.tg_weather_surge_history();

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

-- Forecast body assertions generated by 00868/build-fixtures.mjs.
DO $fn$ DECLARE r record; actual text; BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public.tg_weather_forecast_history()','be3698852b79599230a5d1340404dfc2'),
  ('public._weather_forecast_served()','24669e5bffb5dc1fada194605cb913da'),
  ('public._weather_surge_served()','3decc94b46c1f5a19c65330fde1cb058'),
  ('public.tg_weather_surge_history()','7a90f720873761242891ceb283249740'),
  ('public.get_weather_forecast_surge(timestamptz)','a8eb5be50ce80c47494ff397a9c610a4')) x(fn,hash) LOOP
  SELECT md5(replace(prosrc,chr(13),'')) INTO actual FROM pg_proc WHERE oid=to_regprocedure(r.fn);
  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION '00867: % unexpected created body (%)',r.fn,actual; END IF;
 END LOOP;
END $fn$;
