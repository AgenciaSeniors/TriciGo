-- TG-90: missing, stale and out-of-horizon forecasts never borrow today's weather.
DO $t$
DECLARE v jsonb; t timestamptz := date_trunc('day', now()) + interval '2 days'; prune text;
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
 IF NOT EXISTS (SELECT 1 FROM public.weather_forecast_history
                WHERE slot_start=t AND multiplier=1.7 AND served_until=now()) THEN
  INSERT INTO rehearsal._t_fail VALUES ('H1 refresh preserves a recently served multiplier',NULL);
 END IF;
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
 DELETE FROM public.weather_forecast_history;
 INSERT INTO public.platform_config VALUES('weather_surge_enabled','false');
 IF NOT EXISTS (SELECT 1 FROM public.weather_forecast_history
                WHERE slot_start=t AND multiplier=1.7 AND served_until=now()) THEN
  INSERT INTO rehearsal._t_fail VALUES ('H8 disabling preserves the last actually available surcharge',NULL);
 END IF;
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
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.weather_forecast_history'::regclass)
    OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.weather_forecast_history'::regclass)
    OR has_table_privilege('anon','public.weather_forecast_history','SELECT')
    OR has_table_privilege('authenticated','public.weather_forecast_history','INSERT')
    OR NOT has_table_privilege('service_role','public.weather_forecast_history','INSERT') THEN
  INSERT INTO rehearsal._t_fail VALUES ('H2 forecast history is server only',NULL);
 END IF;
 -- The old value was no longer available once its 12-hour freshness deadline passed.
 UPDATE public.weather_forecast_slots SET pop=0.9,multiplier=2,fetched_at=now()-interval '12 hours 30 minutes';
 UPDATE public.weather_forecast_slots SET pop=0,multiplier=1,fetched_at=now();
 IF NOT EXISTS (SELECT 1 FROM public.weather_forecast_history
                WHERE slot_start=t AND multiplier=2 AND served_until=now()-interval '30 minutes') THEN
  INSERT INTO rehearsal._t_fail VALUES ('H3 stale history expires from the last service time',NULL);
 END IF;
 UPDATE public.weather_forecast_history SET served_until=now()-interval '60 minutes 1 second' WHERE multiplier=2;
 SELECT command INTO prune FROM cron.job WHERE jobname='prune-weather-forecast-history' AND schedule='* * * * *';
 IF prune IS NULL THEN
  INSERT INTO rehearsal._t_fail VALUES ('H4 history has automatic independent retention',NULL);
 ELSE
  EXECUTE prune;
  IF EXISTS (SELECT 1 FROM public.weather_forecast_history WHERE multiplier=2)
     OR NOT EXISTS (SELECT 1 FROM public.weather_forecast_history WHERE slot_start=t AND multiplier=1.7) THEN
   INSERT INTO rehearsal._t_fail VALUES ('H5 pruning drops expired history and retains the last hour',NULL);
  END IF;
 END IF;
 INSERT INTO public.platform_config VALUES('weather_surge_enabled','false');
 UPDATE public.weather_forecast_slots SET pop=1,multiplier=2.2,fetched_at=now();
 UPDATE public.weather_forecast_slots SET pop=0,multiplier=1;
 IF EXISTS (SELECT 1 FROM public.weather_forecast_history WHERE multiplier=2.2) THEN
  INSERT INTO rehearsal._t_fail VALUES ('H7 disabled forecasts do not authorize an unserved multiplier',NULL);
 END IF;
 -- What was served: the history, and a slot until its own deadline, though nobody wrote it again.
 DELETE FROM public.weather_forecast_slots; DELETE FROM public.weather_forecast_history;
 INSERT INTO public.weather_forecast_slots VALUES(t,1.7,0.5,'rain','centro','[501]',now()-interval '12 hours 1 minute');
 IF EXISTS (SELECT 1 FROM public._weather_forecast_served()) THEN
  INSERT INTO rehearsal._t_fail VALUES ('H8 a switched off forecast was not served',NULL);
 END IF;
 UPDATE public.platform_config SET value='true' WHERE key='weather_surge_enabled';
 IF (SELECT count(*) FROM public._weather_forecast_served()
      WHERE slot_start=t AND multiplier=1.7 AND served_until=now()-interval '1 minute') <> 1
    OR (SELECT count(*) FROM public.weather_forecast_history) <> 0 THEN
  INSERT INTO rehearsal._t_fail VALUES ('H9 a forecast that ran out alone was served until its deadline',NULL);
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
 BEGIN
  PERFORM 1 FROM public.weather_forecast_history;
  INSERT INTO rehearsal._t_fail VALUES ('H6 anonymous history read denied',NULL);
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM public._weather_forecast_served();
  INSERT INTO rehearsal._t_fail VALUES ('H10 anonymous read of what was served denied',NULL);
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $t$;
RESET ROLE;
