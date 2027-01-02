// Rebuild only 00870 fixtures and patches from the unchanged repository definitions.
// Run from the repository root. No database or network access.
import fs from 'node:fs';
import crypto from 'node:crypto';
const dir='supabase/tests/00870/';
const migration='supabase/migrations/00870_area_weather_and_driver_bands.sql';
const read=p=>fs.readFileSync(p,'utf8').replace(/\r/g,'');
const hash=s=>crypto.createHash('md5').update(s).digest('hex');
function definition(file,name) {
 const source=read(file),at=source.indexOf('CREATE OR REPLACE FUNCTION public.'+name+'(');
 if(at<0) throw Error(name+' missing');
 const rest=source.slice(at),m=/\bAS\s+(\$\w*\$)/i.exec(rest);
 const start=m.index+m[0].length,end=rest.indexOf(m[1],start);
 return {text:rest.slice(0,end+m[1].length)+';',body:rest.slice(start,end)};
}
function change(body,from,to) {
 if(body.split(from).length!==2) throw Error('Nonunique patch anchor: '+from);
 // A function replacement keeps SQL dollar quotes literal (String.replace would consume $$).
 return body.replace(from,()=>to);
}
const b=definition('supabase/migrations/00846_business_quotes.sql','_business_quote_fare');
if(hash(b.body)!=='6cc37c7564022a01db0a30bd9145d336') throw Error('Unexpected business fare input');
const issue=definition('supabase/migrations/00846_business_quotes.sql','issue_business_quote');
const scheduled=definition('supabase/migrations/00868_scheduled_ride_reprice.sql','_reprice_scheduled_ride');
const quote=definition('supabase/migrations/00868_scheduled_ride_reprice.sql','tg_rides_scheduled_quote');
const manual=definition('supabase/migrations/00775_tg168_afternoon_per_km_and_manual_rain_surge.sql','set_manual_rain_surge');
fs.writeFileSync(dir+'live-bodies.sql','-- Exact business and manual-button input definitions.\n'+[b,issue,manual].map(d=>d.text).join('\n\n')+'\n');
const quoteEnd='FROM public._weather_forecast_served() h';
const quoteFrom=quote.body.slice(quote.body.indexOf('public.get_weather_forecast_surge(NEW.scheduled_at)'),quote.body.indexOf(quoteEnd)+quoteEnd.length);
const patches=[
 ['issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text)',issue,
  'public._business_quote_fare(p_service_type, p_distance_m, p_duration_s)',
  'public._business_quote_fare(p_service_type, p_distance_m, p_duration_s, p_pickup_lat, p_pickup_lng)'],
 ['_reprice_scheduled_ride(uuid)',scheduled,'public.get_weather_surge()',
  'public.get_weather_surge_at(ST_Y(r.pickup_location::geometry),ST_X(r.pickup_location::geometry))'],
 // One fence: the forecast and the history that vouches for it move to the pickup's area together.
 ['tg_rides_scheduled_quote()',quote,quoteFrom,change(change(quoteFrom,'public.get_weather_forecast_surge(NEW.scheduled_at)',
  'public.get_weather_forecast_surge(NEW.scheduled_at,ST_Y(NEW.pickup_location::geometry),ST_X(NEW.pickup_location::geometry))'),
  'public._weather_forecast_served() h','public._weather_forecast_served_at(ST_Y(NEW.pickup_location::geometry),ST_X(NEW.pickup_location::geometry)) h')],
];
const hashes=[];
const after=hash(change(b.body,'public.get_weather_surge()','public.get_weather_surge_at(p_lat,p_lng)'));
hashes.push(['_business_quote_fare(text,integer,integer,double precision,double precision,timestamptz)',hash(b.body),after]);
let sql=String.raw`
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
   IS DISTINCT FROM 'BUSINESS_AFTER' THEN RAISE EXCEPTION '00870: unknown new business fare body'; END IF;
  RETURN;
 END IF;
 SELECT replace(prosrc,chr(13),'') INTO src FROM pg_proc WHERE oid=fn;
 IF md5(src)<>'BUSINESS_BEFORE' THEN RAISE EXCEPTION '00870: unknown business fare body (%)',md5(src); END IF;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace
  AND proname NOT IN ('_business_quote_fare','issue_business_quote') AND prosrc ~ '_business_quote_fare\s*\(')
 THEN RAISE EXCEPTION '00870: unexpected business fare caller'; END IF;
 IF (length(src)-length(replace(src,'public.get_weather_surge()','')))/length('public.get_weather_surge()')<>1 THEN RAISE EXCEPTION '00870: business anchor not unique'; END IF;
 src:=replace(src,'public.get_weather_surge()','public.get_weather_surge_at(p_lat,p_lng)');
 d:='CREATE OR REPLACE FUNCTION public._business_quote_fare(p_service_type text,p_distance_m integer,p_duration_s integer,p_lat double precision,p_lng double precision,p_at timestamptz DEFAULT now()) RETURNS TABLE(fare_cup integer,surge_multiplier numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '''' AS $fn$'||src||'$fn$';
 EXECUTE d;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz)'::regprocedure)<>'BUSINESS_AFTER' THEN RAISE EXCEPTION '00870: unexpected new business body'; END IF;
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
`;
sql=sql.replaceAll('BUSINESS_AFTER',after).replaceAll('BUSINESS_BEFORE',hash(b.body));
for(const [name,input,oldText,newText] of patches) {
 const next=hash(change(input.body,oldText,newText));
 hashes.push([name,hash(input.body),next]);
 sql+='\nSELECT pg_temp.area_patch(\'public.'+name+'\',\''+hash(input.body)+'\',\''+next+'\',\n $old$'+oldText+'$old$,\n $new$'+newText+'$new$);\n';
}
sql+=String.raw`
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
`;
const original=read(migration).split('-- Guarded live-body patches and exact before/after hashes follow')[0];
fs.writeFileSync(migration,original+'-- Guarded live-body patches and exact before/after hashes follow (build-fixtures.mjs).\n'+sql);
fs.writeFileSync(dir+'hashes.json',JSON.stringify(hashes,null,2)+'\n');
for(const [name,before,after] of hashes) console.log(name+': '+before+' -> '+after);