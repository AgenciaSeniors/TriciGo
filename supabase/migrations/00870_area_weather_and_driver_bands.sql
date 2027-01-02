-- TG-33: one service-area rule for weather, forecasts and the rider's availability band.
-- Apply after 00867 and 00868, before deploying the weather writers and the apps.
SET LOCAL lock_timeout = '500ms';

CREATE TABLE IF NOT EXISTS public.service_areas (
 slug text PRIMARY KEY,
 name text NOT NULL,
 center geography(Point,4326) NOT NULL,
 radius_m integer NOT NULL CHECK (radius_m > 0),
 active boolean NOT NULL DEFAULT true,
 sort_order integer NOT NULL DEFAULT 0,
 weather_points jsonb NOT NULL CHECK (jsonb_typeof(weather_points) = 'array')
);
CREATE TABLE IF NOT EXISTS public.service_area_weather (
 area text PRIMARY KEY REFERENCES public.service_areas(slug),
 multiplier numeric(3,2) NOT NULL DEFAULT 1 CHECK (multiplier BETWEEN 1 AND 3),
 condition text NOT NULL DEFAULT 'unknown',
 point text,
 description text NOT NULL DEFAULT '',
 temp numeric,
 checked_at timestamptz,
 manual_until timestamptz
);
-- Havana's table and its published writer keep their original primary key.
CREATE TABLE IF NOT EXISTS public.weather_area_forecast_slots (
 area text NOT NULL REFERENCES public.service_areas(slug),
 slot_start timestamptz NOT NULL,
 multiplier numeric(3,2) NOT NULL CHECK (multiplier BETWEEN 1 AND 3),
 pop numeric(3,2) NOT NULL CHECK (pop BETWEEN 0 AND 1),
 condition text NOT NULL,
 point text NOT NULL,
 codes jsonb NOT NULL,
 fetched_at timestamptz NOT NULL,
 PRIMARY KEY (area,slot_start)
);
-- 00867 keeps for an hour the rain Havana served, so a quote read just before a refresh is not
-- charged twice. Each other area keeps its own: what one area served says nothing about another.
-- '*' is not an area: it is what every place was served until this migration.
CREATE TABLE IF NOT EXISTS public.weather_area_forecast_history (
 area text NOT NULL,
 slot_start timestamptz NOT NULL,
 multiplier numeric(3,2) NOT NULL CHECK (multiplier > 1 AND multiplier <= 3),
 served_until timestamptz NOT NULL,
 PRIMARY KEY (area,slot_start,multiplier)
);
CREATE INDEX IF NOT EXISTS weather_area_forecast_history_expiry ON public.weather_area_forecast_history(served_until);
ALTER TABLE public.weather_area_forecast_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.weather_area_forecast_history FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.weather_area_forecast_history TO service_role;
ALTER TABLE public.service_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_area_weather ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weather_area_forecast_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.service_areas,public.service_area_weather,public.weather_area_forecast_slots FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.service_areas TO service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.service_area_weather TO service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.weather_area_forecast_slots TO service_role;

INSERT INTO public.service_areas(slug,name,center,radius_m,sort_order,weather_points) VALUES
 ('habana','La Habana',ST_SetSRID(ST_MakePoint(-82.38,23.10),4326)::geography,45000,0,
  '[{"name":"centro","lat":23.137,"lng":-82.359},{"name":"playa","lat":23.112,"lng":-82.43},{"name":"boyeros","lat":22.99,"lng":-82.405},{"name":"habana_del_este","lat":23.16,"lng":-82.265},{"name":"arroyo_naranjo","lat":23.045,"lng":-82.34}]'),
 ('matanzas','Matanzas',ST_SetSRID(ST_MakePoint(-81.40,23.07),4326)::geography,32000,1,
  '[{"name":"matanzas","lat":23.05,"lng":-81.58},{"name":"cardenas","lat":23.04,"lng":-81.20},{"name":"varadero","lat":23.15,"lng":-81.25}]')
ON CONFLICT (slug) DO NOTHING;
INSERT INTO public.service_area_weather(area) SELECT slug FROM public.service_areas ON CONFLICT DO NOTHING;
INSERT INTO public.platform_config(key,value) VALUES('area_driver_bands','[5,10,25]'::jsonb) ON CONFLICT DO NOTHING;

-- Until this moment every pickup in the country was served Havana's forecast. The booking recognizes that rain in a
-- quote already on a screen, for its hour, wherever the pickup is. Only the first time: the reader by pickup does
-- not exist yet.
INSERT INTO public.weather_area_forecast_history(area,slot_start,multiplier,served_until)
SELECT '*',h.slot_start,h.multiplier,max(h.served_until)
 FROM public._weather_forecast_served() h
 WHERE h.served_until>=now()-interval '60 minutes'
  AND to_regprocedure('public.get_weather_forecast_surge(timestamptz,double precision,double precision)') IS NULL
 GROUP BY 1,2,3
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public._service_area_at(p_lat double precision,p_lng double precision)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public,extensions,pg_catalog AS $fn$
 SELECT a.slug FROM public.service_areas a
 WHERE p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180 AND a.active
  AND ST_DWithin(a.center,ST_SetSRID(ST_MakePoint(p_lng,p_lat),4326)::geography,a.radius_m)
 ORDER BY ST_Distance(a.center,ST_SetSRID(ST_MakePoint(p_lng,p_lat),4326)::geography),a.sort_order,a.slug COLLATE "C"
 LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION public._service_area_at(double precision,double precision) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_weather_surge_at(p_lat double precision,p_lng double precision)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO public,pg_catalog AS $fn$
DECLARE a text; w public.service_area_weather; m numeric;
BEGIN
 a:=public._service_area_at(p_lat,p_lng);
 IF a IS NULL THEN RETURN 1.0; END IF;
 -- Keep the old writer and the one-argument manual button authoritative for Havana.
 IF a='habana' THEN RETURN public.get_weather_surge(); END IF;
 IF EXISTS(SELECT 1 FROM public.platform_config WHERE key='weather_surge_enabled' AND lower(value #>> '{}')='false') THEN RETURN 1.0; END IF;
 SELECT * INTO w FROM public.service_area_weather WHERE area=a;
 m:=COALESCE(w.multiplier,1);
 IF w.manual_until>now() THEN m:=GREATEST(m,COALESCE(public.get_platform_config_numeric('weather_manual_surge_multiplier',1.7),1)); END IF;
 RETURN LEAST(3,GREATEST(1,m));
END $fn$;
REVOKE ALL ON FUNCTION public.get_weather_surge_at(double precision,double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_weather_surge_at(double precision,double precision) TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_weather_forecast_surge(p_at timestamptz,p_lat double precision,p_lng double precision)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO public,pg_catalog AS $fn$
DECLARE a text; w public.weather_area_forecast_slots;
 n jsonb:=jsonb_build_object('multiplier',1.0,'potential_multiplier',1.0,'pop',NULL,'condition',NULL,'slot_start',NULL,'fetched_at',NULL,'source','none');
BEGIN
 a:=public._service_area_at(p_lat,p_lng);
 IF a IS NULL THEN RETURN n; END IF;
 IF a='habana' THEN RETURN public.get_weather_forecast_surge(p_at); END IF;
 IF EXISTS(SELECT 1 FROM public.platform_config WHERE key='weather_surge_enabled' AND lower(value #>> '{}')='false') THEN RETURN n||jsonb_build_object('source','disabled'); END IF;
 SELECT * INTO w FROM public.weather_area_forecast_slots WHERE area=a AND slot_start<=p_at AND p_at<slot_start+interval '3 hours' ORDER BY slot_start DESC LIMIT 1;
 IF NOT FOUND THEN RETURN n; END IF;
 IF w.fetched_at<now()-interval '12 hours' THEN RETURN n||jsonb_build_object('source','stale'); END IF;
 RETURN jsonb_build_object('multiplier',CASE WHEN w.pop>=0.5 THEN w.multiplier ELSE 1.0 END,
  'potential_multiplier',w.multiplier,'pop',w.pop,'condition',w.condition,'slot_start',w.slot_start,'fetched_at',w.fetched_at,'source','forecast');
EXCEPTION WHEN OTHERS THEN RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION public.get_weather_forecast_surge(timestamptz,double precision,double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_weather_forecast_surge(timestamptz,double precision,double precision) TO anon,authenticated,service_role;
-- The reader without a place says Havana's forecast for any pickup. A page or an app from before this migration
-- quotes without the forecast from now on; the rain of the hour of the ride is charged then, once.
REVOKE ALL ON FUNCTION public.get_weather_forecast_surge(timestamptz) FROM PUBLIC,anon,authenticated;

-- The same rules as tg_weather_forecast_history (00867), with the area.
CREATE OR REPLACE FUNCTION public.tg_weather_area_forecast_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public,pg_catalog AS $fn$
DECLARE last_served timestamptz;
BEGIN
 IF TG_TABLE_NAME='platform_config' THEN
  IF NEW.key<>'weather_surge_enabled' OR lower(NEW.value #>> '{}') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
  IF TG_OP='UPDATE' THEN
   IF lower(OLD.value #>> '{}')='false' THEN RETURN NULL; END IF;
  END IF;
  -- Turning the surcharge off: these values were being served until now.
  INSERT INTO public.weather_area_forecast_history(area,slot_start,multiplier,served_until)
  SELECT area,slot_start,multiplier,LEAST(now(),fetched_at+interval '12 hours')
   FROM public.weather_area_forecast_slots WHERE pop>=0.5 AND multiplier>1
    AND fetched_at+interval '12 hours'>=now()-interval '60 minutes'
  ON CONFLICT (area,slot_start,multiplier) DO UPDATE
   SET served_until=GREATEST(weather_area_forecast_history.served_until,excluded.served_until);
  RETURN NULL;
 END IF;
 -- A stale slot stopped being served at its deadline, not when the writer came back.
 last_served:=LEAST(now(),OLD.fetched_at+interval '12 hours');
 IF OLD.pop>=0.5 AND OLD.multiplier>1 AND last_served>=now()-interval '60 minutes'
  AND NOT EXISTS(SELECT 1 FROM public.platform_config WHERE key='weather_surge_enabled' AND lower(value #>> '{}')='false') THEN
  INSERT INTO public.weather_area_forecast_history(area,slot_start,multiplier,served_until)
  VALUES(OLD.area,OLD.slot_start,OLD.multiplier,last_served)
  ON CONFLICT (area,slot_start,multiplier) DO UPDATE
   SET served_until=GREATEST(weather_area_forecast_history.served_until,excluded.served_until);
 END IF;
 DELETE FROM public.weather_area_forecast_history WHERE served_until<now()-interval '60 minutes';
 RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_weather_area_forecast_history() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE TRIGGER weather_area_forecast_history
 AFTER UPDATE OR DELETE ON public.weather_area_forecast_slots
 FOR EACH ROW EXECUTE FUNCTION public.tg_weather_area_forecast_history();
CREATE OR REPLACE TRIGGER weather_area_forecast_history_on_disable
 AFTER INSERT OR UPDATE OF value ON public.platform_config
 FOR EACH ROW EXECUTE FUNCTION public.tg_weather_area_forecast_history();
SELECT cron.schedule('prune-weather-area-forecast-history','* * * * *',$cron$
 DELETE FROM public.weather_area_forecast_history WHERE served_until < now() - interval '60 minutes';
$cron$);

-- What the pickup's own area served lately, with the rules of _weather_forecast_served (00867): what was put
-- away, and each slot until its own deadline. Outside every area there is only what was served before this migration.
CREATE OR REPLACE FUNCTION public._weather_forecast_served_at(p_lat double precision,p_lng double precision)
RETURNS TABLE(slot_start timestamptz,multiplier numeric,served_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public,pg_catalog AS $fn$
 WITH a AS (SELECT public._service_area_at(p_lat,p_lng) AS slug)
 SELECT h.slot_start,h.multiplier,h.served_until FROM a JOIN public._weather_forecast_served() h ON a.slug='habana'
 UNION ALL
 SELECT h.slot_start,h.multiplier,h.served_until FROM a JOIN public.weather_area_forecast_history h ON h.area IN (a.slug,'*')
 UNION ALL
 SELECT s.slot_start,s.multiplier,LEAST(now(),s.fetched_at+interval '12 hours') FROM a JOIN public.weather_area_forecast_slots s ON s.area=a.slug
  WHERE s.pop>=0.5 AND s.multiplier>1
   AND NOT EXISTS(SELECT 1 FROM public.platform_config WHERE key='weather_surge_enabled' AND lower(value #>> '{}')='false')
$fn$;
REVOKE ALL ON FUNCTION public._weather_forecast_served_at(double precision,double precision) FROM PUBLIC,anon,authenticated,service_role;

-- The original one-argument function is unchanged and continues to mean Havana.
CREATE OR REPLACE FUNCTION public.set_manual_rain_surge(p_hours integer,p_area text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO public,pg_catalog AS $fn$
DECLARE until_at timestamptz;
BEGIN
 IF NOT COALESCE(public.is_ops_staff(),false) THEN RAISE EXCEPTION 'only operations staff may declare rain' USING ERRCODE='42501'; END IF;
 IF p_hours IS NULL OR p_hours<0 OR p_hours>6 THEN RAISE EXCEPTION 'hours must be between 0 and 6' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.service_areas WHERE slug=p_area AND active) THEN RAISE EXCEPTION 'unknown service area' USING ERRCODE='22023'; END IF;
 IF p_area='habana' THEN RETURN public.set_manual_rain_surge(p_hours); END IF;
 IF p_hours>0 THEN until_at:=now()+make_interval(hours=>p_hours); END IF;
 INSERT INTO public.service_area_weather(area,manual_until) VALUES(p_area,until_at)
 ON CONFLICT(area) DO UPDATE SET manual_until=excluded.manual_until;
 -- Preserve the manual button's audit trail for the new area too.
 INSERT INTO public.admin_actions(admin_id,action,target_type,target_id,new_values)
 VALUES(auth.uid(),'set_manual_rain_surge','service_area',p_area,jsonb_build_object('area',p_area,'until',until_at));
 RETURN jsonb_build_object('until',until_at,'multiplier',public.get_platform_config_numeric('weather_manual_surge_multiplier',1.7));
END $fn$;
REVOKE ALL ON FUNCTION public.set_manual_rain_surge(integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_manual_rain_surge(integer,text) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_area_weather_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO public,pg_catalog AS $fn$
BEGIN
 IF NOT COALESCE(public.is_ops_staff(),false) THEN RAISE EXCEPTION 'only operations staff may read weather status' USING ERRCODE='42501'; END IF;
 RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('area',a.slug,'name',a.name,'multiplier',w.multiplier,
  'condition',w.condition,'description',w.description,'temp',w.temp,'lastCheck',w.checked_at,'manualUntil',w.manual_until)
  ORDER BY a.sort_order,a.slug COLLATE "C"),'[]'::jsonb)
  FROM public.service_areas a LEFT JOIN public.service_area_weather w ON w.area=a.slug WHERE a.active);
END $fn$;
REVOKE ALL ON FUNCTION public.get_area_weather_status() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_area_weather_status() TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_area_driver_band(p_lat double precision,p_lng double precision)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO public,extensions,pg_catalog AS $fn$
DECLARE a text; n integer; bands jsonb; result integer;
BEGIN
 IF auth.uid() IS NULL THEN RETURN NULL; END IF;
 a:=public._service_area_at(p_lat,p_lng);
 IF a IS NULL THEN RETURN NULL; END IF;
 SELECT count(*)::integer INTO n FROM public.driver_profiles d JOIN public.users u ON u.id=d.user_id
 WHERE d.status='approved' AND d.is_online AND d.last_heartbeat_at>=now()-interval '5 minutes'
  AND (NOT COALESCE(u.is_test,false) OR EXISTS(SELECT 1 FROM public.users me WHERE me.id=auth.uid() AND me.is_test))
  AND public._service_area_at(ST_Y(d.current_location::geometry),ST_X(d.current_location::geometry))=a;
 SELECT value INTO bands FROM public.platform_config WHERE key='area_driver_bands';
 IF jsonb_typeof(bands) IS DISTINCT FROM 'array' THEN bands:='[5,10,25]'::jsonb; END IF;
 -- Only integer thresholds of at least five are accepted, even after a bad config edit.
 SELECT max(v::integer) INTO result FROM jsonb_array_elements_text(bands) t(v)
 WHERE CASE WHEN v ~ '^[0-9]{1,6}$' THEN v::integer BETWEEN 5 AND n ELSE false END;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.get_area_driver_band(double precision,double precision) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_area_driver_band(double precision,double precision) TO authenticated,service_role;

-- Guarded live-body patches and exact before/after hashes follow (build-fixtures.mjs).

DO $guard$
BEGIN
 IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid=to_regprocedure('public.get_weather_surge()'))
  IS DISTINCT FROM 'f34b488d5a039c39c77c12aaefb212ed' THEN RAISE EXCEPTION '00870: unknown Havana weather body'; END IF;
END $guard$;

-- Build the new signature from the live body, retaining its price formula and time bands.
DO $patch$
DECLARE src text; fn regprocedure; d text;
BEGIN
 fn:=to_regprocedure('public._business_quote_fare(text,integer,integer,timestamptz)');
 IF fn IS NULL THEN
  IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid=to_regprocedure('public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz)'))
   IS DISTINCT FROM 'f19ef60a1d0bcf134a9ea5af00868114' THEN RAISE EXCEPTION '00870: unknown new business fare body'; END IF;
  RETURN;
 END IF;
 SELECT replace(prosrc,chr(13),'') INTO src FROM pg_proc WHERE oid=fn;
 IF md5(src)<>'6cc37c7564022a01db0a30bd9145d336' THEN RAISE EXCEPTION '00870: unknown business fare body (%)',md5(src); END IF;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace
  AND proname NOT IN ('_business_quote_fare','issue_business_quote') AND prosrc ~ '_business_quote_fare\s*\(')
 THEN RAISE EXCEPTION '00870: unexpected business fare caller'; END IF;
 IF (length(src)-length(replace(src,'public.get_weather_surge()','')))/length('public.get_weather_surge()')<>1 THEN RAISE EXCEPTION '00870: business anchor not unique'; END IF;
 src:=replace(src,'public.get_weather_surge()','public.get_weather_surge_at(p_lat,p_lng)');
 d:='CREATE OR REPLACE FUNCTION public._business_quote_fare(p_service_type text,p_distance_m integer,p_duration_s integer,p_lat double precision,p_lng double precision,p_at timestamptz DEFAULT now()) RETURNS TABLE(fare_cup integer,surge_multiplier numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '''' AS $fn$'||src||'$fn$';
 EXECUTE d;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz)'::regprocedure)<>'f19ef60a1d0bcf134a9ea5af00868114' THEN RAISE EXCEPTION '00870: unexpected new business body'; END IF;
END $patch$;
REVOKE ALL ON FUNCTION public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION pg_temp.area_patch(fn text,before_hash text,after_hash text,old_text text,new_text text)
RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE src text; d text;
BEGIN
 SELECT replace(prosrc,chr(13),'') INTO src FROM pg_proc WHERE oid=to_regprocedure(fn);
 IF md5(src)=after_hash THEN RETURN; END IF;
 IF md5(src) IS DISTINCT FROM before_hash THEN RAISE EXCEPTION '00870: % unknown body (%)',fn,md5(src); END IF;
 old_text:=replace(old_text,chr(13),''); new_text:=replace(new_text,chr(13),'');
 IF (length(src)-length(replace(src,old_text,'')))/length(old_text)<>1 THEN RAISE EXCEPTION '00870: % nonunique anchor',fn; END IF;
 d:=replace(replace(pg_get_functiondef(fn::regprocedure),chr(13),''),src,replace(src,old_text,new_text));
 EXECUTE d;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn::regprocedure)<>after_hash THEN RAISE EXCEPTION '00870: % unexpected result',fn; END IF;
END $patch$;

SELECT pg_temp.area_patch('public.issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text)','b4517fda223850d03160e34d0855fb77','06e9b4846c9f3dc277e309f1f0d152a0',
 $old$public._business_quote_fare(p_service_type, p_distance_m, p_duration_s)$old$,
 $new$public._business_quote_fare(p_service_type, p_distance_m, p_duration_s, p_pickup_lat, p_pickup_lng)$new$);

SELECT pg_temp.area_patch('public._reprice_scheduled_ride(uuid)','94ddf5af83434b0bfb9c5621729b428f','fd24a752f7274345ea8c2d26cbe1d846',
 $old$public.get_weather_surge()$old$,
 $new$public.get_weather_surge_at(ST_Y(r.pickup_location::geometry),ST_X(r.pickup_location::geometry))$new$);

SELECT pg_temp.area_patch('public.tg_rides_scheduled_quote()','d469928b47a3f152d7e1b199fb623530','d239bc542365e31a0791cd32785e74b9',
 $old$public.get_weather_forecast_surge(NEW.scheduled_at);
  declared := LEAST(3,GREATEST(1,COALESCE(NEW.surge_multiplier,1)));
  served := COALESCE((f->>'multiplier')::numeric,1);
  -- 00868: a refresh cannot erase the surcharge a quote already included. The writer,
  -- not the client, supplies the historical values; expired or invented values keep LEAST.
  IF declared <> served THEN
    SELECT h.slot_start INTO history_slot FROM public._weather_forecast_served() h$old$,
 $new$public.get_weather_forecast_surge(NEW.scheduled_at,ST_Y(NEW.pickup_location::geometry),ST_X(NEW.pickup_location::geometry));
  declared := LEAST(3,GREATEST(1,COALESCE(NEW.surge_multiplier,1)));
  served := COALESCE((f->>'multiplier')::numeric,1);
  -- 00868: a refresh cannot erase the surcharge a quote already included. The writer,
  -- not the client, supplies the historical values; expired or invented values keep LEAST.
  IF declared <> served THEN
    SELECT h.slot_start INTO history_slot FROM public._weather_forecast_served_at(ST_Y(NEW.pickup_location::geometry),ST_X(NEW.pickup_location::geometry)) h$new$);

DROP FUNCTION IF EXISTS public._business_quote_fare(text,integer,integer,timestamptz);
REVOKE ALL ON FUNCTION public.issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text) TO service_role;

-- CRLF copies must leave exactly the same bodies, including SQL-language functions.
DO $normalize$ DECLARE r record; BEGIN
 FOR r IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace
  AND proname IN ('_service_area_at','get_weather_surge_at','get_weather_forecast_surge','tg_weather_area_forecast_history','_weather_forecast_served_at','set_manual_rain_surge','get_area_weather_status','get_area_driver_band')
  AND position(chr(13) IN prosrc)>0 LOOP
  EXECUTE replace(pg_get_functiondef(r.oid),chr(13),'');
 END LOOP;
END $normalize$;
