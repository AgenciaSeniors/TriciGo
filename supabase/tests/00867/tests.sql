-- TG-90: missing, stale and out-of-horizon forecasts never borrow today's weather.
DO $t$
DECLARE v jsonb; t timestamptz := date_trunc('day', now()) + interval '2 days';
BEGIN
 IF to_regprocedure('public.get_weather_forecast_surge(timestamptz)') IS NULL THEN
  INSERT INTO rehearsal._t_fail VALUES ('F1 forecast reader exists', NULL); RETURN;
 END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.weather_forecast_slots'::regclass)
    OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.weather_forecast_slots'::regclass)
    OR has_table_privilege('anon','public.weather_forecast_slots','SELECT')
    OR has_table_privilege('authenticated','public.weather_forecast_slots','INSERT')
    OR NOT has_table_privilege('service_role','public.weather_forecast_slots','INSERT') THEN
  INSERT INTO rehearsal._t_fail VALUES ('F2 forecast table is server only',NULL);
 END IF;
 IF NOT has_function_privilege('anon','public.get_weather_forecast_surge(timestamptz)','EXECUTE') THEN
  INSERT INTO rehearsal._t_fail VALUES ('F3 anonymous quotes can use the reader',NULL);
 END IF;
 INSERT INTO public.weather_forecast_slots VALUES(t,1.7,0.5,'rain','centro','[501]',now());
 v := public.get_weather_forecast_surge(t + interval '179 minutes');
 IF (v->>'multiplier')::numeric <> 1.7 OR v->>'source' <> 'forecast' OR (v->>'pop')::numeric <> 0.5 THEN
  INSERT INTO rehearsal._t_fail VALUES ('F4 full rain surcharge starts at 50 percent',v::text);
 END IF;
 v := public.get_weather_forecast_surge(t + interval '3 hours');
 IF (v->>'multiplier')::numeric <> 1 OR v->>'source' <> 'none' THEN
  INSERT INTO rehearsal._t_fail VALUES ('F5 end of slot is exclusive',v::text);
 END IF;
 UPDATE public.weather_forecast_slots SET pop=0.49;
 v := public.get_weather_forecast_surge(t);
 IF (v->>'multiplier')::numeric <> 1 OR (v->>'potential_multiplier')::numeric <> 1.7 THEN
  INSERT INTO rehearsal._t_fail VALUES ('F6 possible rain is an advisory without surcharge',v::text);
 END IF;
 UPDATE public.weather_forecast_slots SET fetched_at=now()-interval '12 hours 1 second';
 v := public.get_weather_forecast_surge(t);
 IF (v->>'multiplier')::numeric <> 1 OR v->>'source' <> 'stale' OR v->>'pop' IS NOT NULL THEN
  INSERT INTO rehearsal._t_fail VALUES ('F7 stale forecasts are flat and have no advisory',v::text);
 END IF;
 UPDATE public.weather_forecast_slots SET fetched_at=now(),pop=0.9;
 INSERT INTO public.platform_config VALUES('weather_surge_enabled','false');
 v := public.get_weather_forecast_surge(t);
 IF (v->>'multiplier')::numeric <> 1 OR v->>'source' <> 'disabled' THEN
  INSERT INTO rehearsal._t_fail VALUES ('F8 kill switch',v::text);
 END IF;
 DELETE FROM public.platform_config;
 v := public.get_weather_forecast_surge(now()+interval '7 days');
 IF (v->>'multiplier')::numeric <> 1 OR v->>'source' <> 'none' THEN
  INSERT INTO rehearsal._t_fail VALUES ('F9 days six and seven have no forecast',v::text);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='sync-weather-forecast'
     AND schedule='0 */3 * * *' AND command LIKE '%public.cron_http_post(%') THEN
  INSERT INTO rehearsal._t_fail VALUES ('F10 cron uses the HTTP watchdog',NULL);
 END IF;
END $t$;
SET ROLE anon;
DO $t$
BEGIN
 IF to_regclass('public.weather_forecast_slots') IS NULL THEN RETURN; END IF;
 BEGIN
  PERFORM 1 FROM public.weather_forecast_slots;
  INSERT INTO rehearsal._t_fail VALUES ('F11 anonymous table read denied',NULL);
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.get_weather_forecast_surge(now());
END $t$;
RESET ROLE;
