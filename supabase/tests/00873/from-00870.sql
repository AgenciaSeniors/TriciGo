-- What 00873 needs of 00870 (TG-33), copied from that migration: the weather of each area, and the price of a shipment that
-- asks for the point where the parcel is picked up.
SET ROLE tricigo_owner;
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

INSERT INTO public.service_areas(slug,name,center,radius_m,sort_order,weather_points) VALUES
 ('habana','La Habana',ST_SetSRID(ST_MakePoint(-82.38,23.10),4326)::geography,45000,0,
  '[{"name":"centro","lat":23.137,"lng":-82.359},{"name":"playa","lat":23.112,"lng":-82.43},{"name":"boyeros","lat":22.99,"lng":-82.405},{"name":"habana_del_este","lat":23.16,"lng":-82.265},{"name":"arroyo_naranjo","lat":23.045,"lng":-82.34}]'),
 ('matanzas','Matanzas',ST_SetSRID(ST_MakePoint(-81.40,23.07),4326)::geography,32000,1,
  '[{"name":"matanzas","lat":23.05,"lng":-81.58},{"name":"cardenas","lat":23.04,"lng":-81.20},{"name":"varadero","lat":23.15,"lng":-81.25}]')
ON CONFLICT (slug) DO NOTHING;
INSERT INTO public.service_area_weather(area) SELECT slug FROM public.service_areas ON CONFLICT DO NOTHING;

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

DROP FUNCTION public._business_quote_fare(text,integer,integer,timestamptz);
RESET ROLE;
