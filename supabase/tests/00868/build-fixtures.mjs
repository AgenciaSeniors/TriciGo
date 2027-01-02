// Rebuild the frozen input bodies and the guarded patches from repository sources, without a DB.
// Run from the repository root: node supabase/tests/00868/build-fixtures.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
const read = p => fs.readFileSync(p, 'utf8').replace(/\r/g, '');
const hash = s => crypto.createHash('md5').update(s).digest('hex');
function definition(file, name) {
 const source=read(file), at=source.indexOf('CREATE OR REPLACE FUNCTION '+name+'(');
 if(at<0) throw Error(name);
 const rest=source.slice(at), match=/\bAS\s+(\$\w*\$)/i.exec(rest);
 const start=match.index+match[0].length, end=rest.indexOf(match[1],start);
 return { text:rest.slice(0,end+match[1].length)+';', body:rest.slice(start,end) };
}
function change(d,from,to) {
 if(d.body.split(from).length!==2) throw Error('Non-unique anchor '+from.slice(0,70));
 return {text:d.text.replace(from,()=>to),body:d.body.replace(from,()=>to)};
}
const dir='supabase/tests/00868/';
let activate=definition('supabase/tests/00739/live-bodies.sql','public.activate_scheduled_rides');
for(const [a,b] of [
 ['  v_activated INTEGER := 0;\n',"  v_activated INTEGER := 0;\n  -- 00739: how long before its time a ride starts looking for a driver.\n  v_lead INTERVAL := make_interval(mins => LEAST(120, GREATEST(0,\n    public.get_platform_config_numeric('scheduled_search_lead_min', 0)))::int);\n"],
 ["NOW() + interval '10 minutes'",'NOW() + v_lead'],
 ['UPDATE rides SET scheduled_notified = true WHERE id = v_ride.id;','UPDATE rides SET scheduled_notified = true, search_started_at = now() WHERE id = v_ride.id;  -- 00739']]) activate=change(activate,a,b);
let cancel=definition('supabase/migrations/00726_driver_cancellation_pause.sql','public.cancel_ride');
const s753=read('supabase/migrations/00753_redispatch_on_driver_cancel.sql');
const call=s753.slice(s753.indexOf("SELECT pg_temp.tg65_patch('public.cancel_ride(uuid,text)'"),s753.indexOf('-- dispatch_ride:'));
const old=[...call.matchAll(/\$old\$([\s\S]*?)\$old\$/g)].map(x=>x[1]);
const news=[...call.matchAll(/\$new\$([\s\S]*?)\$new\$/g)].map(x=>x[1]);
for(let i=0;i<old.length;i++) cancel=change(cancel,old[i],news[i]);
let offer=definition('supabase/tests/00861/live-bodies.sql','public.admin_offer_ride_to_driver');
offer=change(offer," AND withdrawn_at IS NOT NULL) THEN\n    RETURN jsonb_build_object('error', 'driver_cargo_only');\n"," AND withdrawn_at IS NOT NULL) THEN\n    RETURN jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)  -- 00861\n                                            THEN 'driver_cargo_only' ELSE 'vehicle_cannot_carry' END);\n");
const assign=definition('supabase/tests/00861/live-bodies.sql','public.admin_assign_ride_to_driver');
const notice=definition('supabase/migrations/00739_scheduled_rides_search_at_their_time.sql','public.notify_scheduled_ride_riders');
const scheduled=definition('supabase/migrations/00739_scheduled_rides_search_at_their_time.sql','public.cancel_scheduled_ride');
const strict=definition('supabase/migrations/00753_redispatch_on_driver_cancel.sql','public.cancel_ride');
// 00861 changes the shared-seat cap in the 00674 body; keep the exact live input.
let promo=definition(dir+'promo.sql','public.tg_rides_validate_promo_discount');
const s861Promo=read('supabase/migrations/00861_triciclo_up_to_six_people.sql');
const promoRow=s861Promo.slice(s861Promo.indexOf("('public.tg_rides_validate_promo_discount()', 'e626d10b"));
const promoTexts=[...promoRow.matchAll(/\$t\$([\s\S]*?)\$t\$/g)].slice(0,2).map(x=>x[1]);
if(hash(promo.body)==='e626d10bcd7dd003d981c59401eedf76') {
 promo=change(promo,promoTexts[0],promoTexts[1]);
 fs.writeFileSync(dir+'promo.sql','-- Live promotion validator after 00674 and the exact 00861 seat-cap patch.\n'+promo.text.replaceAll('$function$','$fn$')+'\n');
}
const targets=[
 ['activate_scheduled_rides()',activate,'0ff79fd76f372e4e333cf8e3e665368d'],
 ['admin_offer_ride_to_driver(uuid,uuid)',offer,'b4bbf3542f67842243038b95672f381f'],
 ['admin_assign_ride_to_driver(uuid,uuid,text)',assign,'350bdb450f679d0a55b9d0fd172f6e6d'],
 ['cancel_ride(uuid,text)',cancel,'8556a6474d9be344070b1ef4df06022d'],
 ['notify_scheduled_ride_riders()',notice,'5bea9cbe662d1c7094ffdd5b3469e364'],
 ['tg_rides_validate_promo_discount()',promo,'8c459d806f7778f67a785d77b0e717ac']];
for(const[name,d,want] of targets) {
 if(hash(d.body)!==want) throw Error(name+' '+hash(d.body)+' != '+want);
 console.log(name+' confirmed '+want);
}
if(hash(strict.body)!=='030ef9f5781c0c30399208c26f76f055') throw Error('strict cancellation body');
// Reconstruct the inputs inside PostgreSQL too: apply the original migrations' relevant patches.
const beforeActivate=definition('supabase/tests/00739/live-bodies.sql','public.activate_scheduled_rides');
const beforeCancel=definition('supabase/migrations/00726_driver_cancellation_pause.sql','public.cancel_ride');
const beforeOffer=definition('supabase/tests/00861/live-bodies.sql','public.admin_offer_ride_to_driver');
const s739=read('supabase/migrations/00739_scheduled_rides_search_at_their_time.sql');
const activationStart=s739.indexOf("SELECT pg_temp.m00739_patch('public.activate_scheduled_rides()'");
const activationCall=s739.slice(activationStart,s739.indexOf('\n\n-- 3b.',activationStart));
const s861=read('supabase/migrations/00861_triciclo_up_to_six_people.sql');
const doStart=s861.indexOf('DO $patch$'),valuesStart=s861.indexOf('FOR r IN SELECT * FROM (VALUES',doStart)+'FOR r IN SELECT * FROM (VALUES'.length;
const rowStart=s861.indexOf("('public.admin_offer_ride_to_driver(uuid,uuid)', 'bb359cab",valuesStart);
const rowEnd=s861.indexOf('\n  ) AS t(',rowStart);
const loopEnd=s861.indexOf('\n  END LOOP;',rowEnd)+'\n  END LOOP;'.length;
const offerPatch=s861.slice(doStart,valuesStart).replace('DO $patch$','DO $fn$')+'\n    '+s861.slice(rowStart,rowEnd)+s861.slice(rowEnd,loopEnd)+'\nEND $fn$;';
fs.writeFileSync(dir+'prerequisite-patches.sql','-- Exact patch calls from 00739 / 00753 and the admin-offer row/loop of 00861.\n'
 +definition('supabase/migrations/00739_scheduled_rides_search_at_their_time.sql','pg_temp.m00739_patch').text+'\n'+activationCall+'\n'
 +definition('supabase/migrations/00753_redispatch_on_driver_cancel.sql','pg_temp.tg65_patch').text+'\n'+call+'\n'+offerPatch+'\n');
fs.writeFileSync(dir+'live-bodies.sql','-- Input bodies before the relevant 00739, 00753 and 00861 patches.\n-- The scaffold executes those original patches below, then the real 00821 on the assignment.\nSET check_function_bodies=off;\n'
 +[beforeActivate,beforeCancel,beforeOffer,notice,scheduled,strict].map(d=>d.text).join('\n\n')
 +'\n\\ir prerequisite-patches.sql\nSET check_function_bodies=on;\n');
const block=id=>`  BEGIN  -- 00868: a failed re-quote never stops search or a support offer.\n    PERFORM public._reprice_scheduled_ride(${id});\n  EXCEPTION WHEN OTHERS THEN\n    PERFORM public._scheduled_reprice_failed(${id},SQLSTATE);\n  END;\n`;
const supportBlock = () => "  IF NOT public._ride_search_open(v_ride) THEN  -- 00868: only before its first search opens\n" + block('p_ride_id').split('\n').map(line => line ? '  ' + line : line).join('\n') + "    SELECT * INTO v_ride FROM public.rides WHERE id=p_ride_id;  -- 00868\n  END IF;\n";
const priceSettledFrom = "          OR (n.kind = 'late' AND NOT EXISTS";
const priceSettledTo = "          OR (n.kind = 'price_changed' AND EXISTS (SELECT 1 FROM rides r WHERE r.id=n.ride_id AND r.status IN ('completed','canceled','disputed')))  -- 00868\n          OR (n.kind = 'late' AND NOT EXISTS";
const rollbackOpen = '  BEGIN  -- 00868: commit the reprice only with a successful support action.\n';
const rollbackClose = "  EXCEPTION WHEN SQLSTATE 'P0868' THEN\n    RETURN v_tg90_error;  -- 00868: the failed support attempt leaves the quote available.\n  END;\n";
const abortSupport = payload => "    v_tg90_error := " + payload + ";  -- 00868\n    RAISE SQLSTATE 'P0868';";
const offerRefused = offer.body.slice(offer.body.indexOf('  -- 00781: the driver turned on'),offer.body.indexOf('  INSERT INTO public.admin_actions'));
const offerRefusedAfter = offerRefused.replace(/    RETURN (jsonb_build_object\([\s\S]*?\));/,(_,payload)=>abortSupport(payload));
const assignLow = "    RETURN jsonb_build_object('error', 'insufficient_balance',\n      'balance_trc', (v_afford->>'balance_trc')::int, 'required_trc', (v_afford->>'required_trc')::int);";
const assignRiderBusy = "      RETURN jsonb_build_object('error', 'rider_busy');";
const assignDriverBusy = "    RETURN jsonb_build_object('error', 'busy', 'race', true);";
const assignEnd = "  UPDATE public.ride_offers SET status = 'accepted', responded_at = now()";
const promoValidationStart=promo.body.indexOf('  IF v_promo IS NULL');
const promoValidationEnd=promo.body.indexOf("  IF TG_OP = 'INSERT' THEN",promoValidationStart);
const promoValidation=promo.body.slice(promoValidationStart,promoValidationEnd);
const promoValidationAfter="  -- 00868: a booked use survives expiry, disabling and later eligibility changes.\n"
 +"  v_booked_promo := COALESCE(v_scheduled_reprice AND FOUND\n"
 +"    AND NEW.promo_code_id=OLD.promo_code_id AND EXISTS (\n"
 +"      SELECT 1 FROM public.promotion_uses u WHERE u.ride_id=NEW.id\n"
 +"        AND u.user_id=NEW.customer_id AND u.promotion_id=NEW.promo_code_id),false);\n"
 +promoValidation.replace('  IF v_promo IS NULL', '  IF NOT v_booked_promo AND (v_promo IS NULL')
 .replace('  THEN\n', '  ) THEN\n');
const partnerStart='    SELECT pp.id, pp.discount_percent';
const partnerEnd='    LIMIT 1;';
const patches=[
 [targets[0],['      PERFORM dispatch_ride(v_ride.id);'],[block('v_ride.id').split('\n').map(x=>x?'    '+x:x).join('\n')+'      PERFORM dispatch_ride(v_ride.id);']],
 [targets[1],['  v_own text;', '  IF v_offer.id IS NULL THEN',offerRefused],[
  '  v_tg90_error jsonb;  -- 00868: the original error returned after rolling back this action.\n  v_own text;',
  rollbackOpen+supportBlock()+'\n  IF v_offer.id IS NULL THEN',
  offerRefusedAfter+"  -- 00868: a concurrent withdrawal or an insert suppressed by a guard is not an offer.\n"
   +"  IF NOT EXISTS (SELECT 1 FROM public.ride_offers WHERE ride_id=p_ride_id\n"
   +"      AND driver_profile_id=p_driver_profile_id AND status='pending' AND withdrawn_at IS NULL) THEN\n"
   +abortSupport("jsonb_build_object('error','offer_not_found_or_expired')")+'\n  END IF;\n'+rollbackClose+'\n']],
 [targets[2],['  v_own text;','  -- 00677: the company pays the commission on a company ride, not the driver.',assignLow,assignRiderBusy,assignDriverBusy,assignEnd],[
  '  v_tg90_error jsonb;  -- 00868: the original error returned after rolling back this action.\n  v_own text;',
  rollbackOpen+supportBlock()+'\n  -- 00677: the company pays the commission on a company ride, not the driver.',
  abortSupport(assignLow.slice('    RETURN '.length,-1)),
  abortSupport("jsonb_build_object('error', 'rider_busy')"),
  abortSupport("jsonb_build_object('error', 'busy', 'race', true)"),
  "  IF NOT FOUND THEN  -- 00868: a suppressed update must not consume the quote.\n"
   +abortSupport("jsonb_build_object('error','ride_not_searching')")+'\n  END IF;\n'+rollbackClose+'\n'+assignEnd]],
 [targets[3],['  v_canceled_by := v_caller_uid;','  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt;'],[
 "  -- 00868: the right belongs to this ride and rider, independent of the supplied reason.\n  IF v_is_customer AND public._scheduled_price_cancel_free(v_ride)\n     AND NULLIF(btrim(p_reason),'') IS NULL THEN\n    p_reason := 'scheduled_price_rose';\n  END IF;\n  v_canceled_by := v_caller_uid;",
 "  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt\n    AND NOT (v_is_customer AND public._scheduled_price_cancel_free(v_ride));  -- 00868"]],
 [targets[4],["  -- 1. The notice, in the rider's inbox.",priceSettledFrom,"      v_key := COALESCE(v_key, get_service_role_key());"],["  -- 00868: one inbox row; the existing push loop retries its delivery.\n  BEGIN\n    v_written := public._notify_scheduled_price_changes();\n  EXCEPTION WHEN OTHERS THEN\n    v_failed:=v_failed+1;\n    v_error:='price notice: '||SQLSTATE;\n  END;\n  -- 1. The notice, in the rider's inbox.",priceSettledTo,
  "      IF v_rec.kind='price_changed' AND NOT EXISTS (SELECT 1 FROM public.scheduled_ride_quotes q\n"
   +"        WHERE q.ride_id=v_rec.ride_id AND q.notice_required AND q.notice_sent_at=now()) THEN\n"
   +"        CONTINUE;  -- 00868: never send a stale or suppressed price notice, including retries.\n"
   +"      END IF;\n      v_key := COALESCE(v_key, get_service_role_key());"]],
 [targets[5],['  v_promo RECORD;','  -- 00631: a promo is claimed once,',partnerStart,partnerEnd,promoValidation,"  IF COALESCE(NEW.shared_ride, false) AND NEW.service_type = 'triciclo_basico' THEN"],[
  '  v_scheduled_reprice boolean := false;  -- 00868: bound to this scheduled ride only.\n  v_booked_promo boolean := false;\n  v_promo RECORD;',
  "  IF TG_OP='UPDATE' THEN  -- 00868\n"
   +"    v_scheduled_reprice := COALESCE(NEW.is_scheduled,false)\n"
   +"      AND COALESCE(current_setting('app.scheduled_reprice',true),'')=NEW.id::text;\n  END IF;\n\n  -- 00631: a promo is claimed once,",
  "    IF v_scheduled_reprice AND OLD.partner_place_id IS NOT NULL AND COALESCE(OLD.partner_discount_cup,0)>0 THEN  -- 00868\n"
   +"      SELECT pp.id,pp.discount_percent INTO v_partner_id,v_partner_pct\n"
   +"       FROM public.partner_places pp WHERE pp.id=OLD.partner_place_id;\n    ELSE\n"+partnerStart,
  partnerEnd+'\n    END IF;  -- 00868: retain the booked partner even when its offer has ended.',promoValidationAfter,
  "  IF v_scheduled_reprice THEN  -- 00868: stops and the rider's raise never earn a discount.\n"
   +"    SELECT pre_waypoints_total INTO STRICT v_fare_base FROM public.ride_pricing_snapshots\n"
   +"     WHERE ride_id=NEW.id AND snapshot_type='estimate' LIMIT 1;\n"
   +"    IF v_fare_base IS NULL THEN RAISE EXCEPTION 'scheduled_discount_base_missing'; END IF;  -- 00868\n"
   +"  END IF;\n\n  IF COALESCE(NEW.shared_ride, false) AND NEW.service_type = 'triciclo_basico' THEN"]]
];
let appended=`\n-- 00868 guarded patches (generated by build-fixtures.mjs).\nCREATE OR REPLACE FUNCTION pg_temp.tg90_patch(p_fn text,p_before text,p_after text,p_from text[],p_to text[])\nRETURNS void LANGUAGE plpgsql AS $fn$\nDECLARE src text; def text; i integer;\nBEGIN\n SELECT replace(prosrc,chr(13),'') INTO src FROM pg_proc WHERE oid=to_regprocedure(p_fn);\n IF md5(src)=p_after THEN RETURN; END IF;\n IF md5(src) IS DISTINCT FROM p_before THEN RAISE EXCEPTION '00868: % has unknown body (%)',p_fn,md5(src); END IF;\n def:=replace(pg_get_functiondef(p_fn::regprocedure),chr(13),'');\n FOR i IN 1..cardinality(p_from) LOOP\n  IF (length(src)-length(replace(src,replace(p_from[i],chr(13),''),'')))/length(replace(p_from[i],chr(13),'')) <> 1 THEN\n   RAISE EXCEPTION '00868: % anchor % is not unique',p_fn,i; END IF;\n  def:=replace(def,replace(p_from[i],chr(13),''),replace(p_to[i],chr(13),''));\n END LOOP;\n EXECUTE def;\n IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=p_fn::regprocedure)<>p_after THEN RAISE EXCEPTION '00868: % unexpected result',p_fn; END IF;\nEND $fn$;\n`;
const hashes=[];
for(const [[name,d,before],from,to] of patches) {
 let out=d; for(let i=0;i<from.length;i++) out=change(out,from[i],to[i]);
 const after=hash(out.body); hashes.push([name,before,after]);
 appended+=`\n-- 00868: ${name}: ${before} -> ${after}\nSELECT pg_temp.tg90_patch('public.${name}','${before}','${after}',\n ARRAY[${from.map(s=>'$old$'+s+'$old$').join(',')}],\n ARRAY[${to.map(s=>'$new$'+s+'$new$').join(',')}]);\n`;
}
appended+=`\n-- Normalize just this migration's new bodies after a CRLF paste.\nDO $fn$ DECLARE r record; BEGIN\n FOR r IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace\n  AND proname IN ('tg_rides_scheduled_price_guard','tg_rides_scheduled_quote','_scheduled_price_cancel_free',\n   '_reprice_scheduled_ride','_scheduled_reprice_failed','_notify_scheduled_price_changes')\n  AND position(chr(13) IN prosrc)>0 LOOP\n  EXECUTE replace(pg_get_functiondef(r.oid),chr(13),'');\n END LOOP;\nEND $fn$;\n`;
const migration='supabase/migrations/00868_scheduled_ride_reprice.sql';
const NEW_BODIES=['tg_rides_scheduled_price_guard()','tg_rides_scheduled_quote()',
 '_scheduled_price_cancel_free(public.rides)','_reprice_scheduled_ride(uuid)',
 '_scheduled_reprice_failed(uuid,text)','_notify_scheduled_price_changes()'];
const createdHashes=NEW_BODIES.map(name=>[name,hash(definition(migration,'public.'+name.split('(')[0]).body)]);
appended+='\n-- Assert created bodies too; regenerate with build-fixtures.mjs after an edit.\n'
 +'DO $fn$ DECLARE r record; actual text; BEGIN\n FOR r IN SELECT * FROM (VALUES\n'
 +createdHashes.map(([name,digest])=>"  ('public."+name+"','"+digest+"')").join(',\n')
 +") x(fn,hash) LOOP\n  SELECT md5(prosrc) INTO actual FROM pg_proc WHERE oid=to_regprocedure(r.fn);\n"
 +"  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION '00868: % unexpected created body (%)',r.fn,actual; END IF;\n"
 +' END LOOP;\nEND $fn$;\n';
fs.writeFileSync(migration,read(migration).split('\n-- 00868 guarded patches')[0]+appended);
fs.writeFileSync(dir+'hashes.json',JSON.stringify(hashes,null,2)+'\n');
// Keep the created repricer's handoff hash generated for migrations that start from its body.
const repriceHash=hash(definition(migration,'public._reprice_scheduled_ride').body);
const readme=dir+'README.md';
fs.writeFileSync(readme,read(readme).replace(/(The revised `_reprice_scheduled_ride\(uuid\)` body is `)[0-9a-f]{32}(`)/,
 (_,before,after)=>before+repriceHash+after));
console.log('_reprice_scheduled_ride(uuid) generated '+repriceHash);
const createdTable='<!-- created-body-hashes -->\n| Created function | md5 |\n| --- | --- |\n'
 +createdHashes.map(([name,digest])=>'| '+name+' | '+digest+' |').join('\n')
 +'\n<!-- /created-body-hashes -->';
let note=read(readme);
for(const [name,before,after] of hashes) {
 note=note.split('\n').map(line=>line.startsWith('| '+name+' |')?'| '+name+' | '+before+' | '+after+' |':line).join('\n');
}
if(note.includes('<!-- created-body-hashes -->')) {
 note=note.replace(/<!-- created-body-hashes -->[\s\S]*?<!-- \/created-body-hashes -->/,()=>createdTable);
} else {
 note=note.replace('The revised `_reprice_scheduled_ride(uuid)`',()=>createdTable+'\n\nThe revised `_reprice_scheduled_ride(uuid)`');
}
fs.writeFileSync(readme,note);
for(const [name,digest] of createdHashes) console.log(name+' created '+digest);
const forecastMigration='supabase/migrations/00867_scheduled_weather_forecast.sql';
const forecastHashes=['tg_weather_forecast_history()','_weather_forecast_served()','_weather_surge_served()','tg_weather_surge_history()','get_weather_forecast_surge(timestamptz)']
 .map(name=>[name,hash(definition(forecastMigration,'public.'+name.split('(')[0]).body)]);
const forecastAssertions='\n-- Forecast body assertions generated by 00868/build-fixtures.mjs.\n'
 +'DO $fn$ DECLARE r record; actual text; BEGIN\n FOR r IN SELECT * FROM (VALUES\n'
 +forecastHashes.map(([name,digest])=>"  ('public."+name+"','"+digest+"')").join(',\n')
 +") x(fn,hash) LOOP\n  SELECT md5(replace(prosrc,chr(13),'')) INTO actual FROM pg_proc WHERE oid=to_regprocedure(r.fn);\n"
 +"  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION '00867: % unexpected created body (%)',r.fn,actual; END IF;\n"
 +' END LOOP;\nEND $fn$;\n';
fs.writeFileSync(forecastMigration,read(forecastMigration).split('\n-- Forecast body assertions generated')[0]+forecastAssertions);
for(const [name,digest] of forecastHashes) console.log(name+' forecast '+digest);
// Real support service-change bodies, reconstructed through the exact 00861 patches.
const serviceDeps=[];
for(const [name,file,before,after] of [
 ['_ride_service_change_error(public.rides,text,integer)','supabase/migrations/00813_bay_detour_fare_ceiling_and_flag_audit.sql','3bbad4cdc70c15000948f8a24fb77c60','bafc6bf3b97e9611391aff9f3d64055f'],
 ['_apply_ride_service_change(uuid,text,integer)','supabase/tests/00861/live-bodies.sql','83823b82363e35d39a62718924f12f92','1f55ede644cc7283d130186e226957bd']
]) {
 let d=definition(file,'public.'+name.split('(')[0]);
 if(hash(d.body)!==before) throw Error(name+' unexpected input '+hash(d.body));
 const start=s861.indexOf("('public."+name+"', '"+before+"'");
 if(start<0) throw Error(name+' missing 00861 patch');
 const texts=[...s861.slice(start).matchAll(/\$t\$([\s\S]*?)\$t\$/g)].slice(0,2).map(x=>x[1]);
 d=change(d,texts[0],texts[1]);
 if(hash(d.body)!==after) throw Error(name+' unexpected output '+hash(d.body));
 serviceDeps.push(d); console.log(name+' fixture confirmed '+after);
}
serviceDeps.unshift(definition('supabase/migrations/00861_triciclo_up_to_six_people.sql','public._ride_people'));
// Full real price-contract dependencies, read by the isolated scaffold after its base.
const deps=[
 definition('supabase/migrations/00775_tg168_afternoon_per_km_and_manual_rain_surge.sql','public.get_weather_surge'),
 definition('supabase/migrations/00795_stop_trip_length.sql','public._vehicle_trip_duration_s'),
 definition('supabase/migrations/00795_stop_trip_length.sql','public._haversine_m'),
 definition('supabase/migrations/00795_stop_trip_length.sql','public.recalc_ride_estimate_with_waypoints'),
 definition('supabase/tests/00821/live-bodies.sql','public.notify_driver_new_offer'),
 definition('supabase/migrations/00813_bay_detour_fare_ceiling_and_flag_audit.sql','public._vehicle_bay_detour_km'),
 definition('supabase/migrations/00813_bay_detour_fare_ceiling_and_flag_audit.sql','public.tg_rides_validate_estimated_fare'),
 ...serviceDeps,
];
fs.writeFileSync(dir+'dependencies.sql','-- Real bodies from 00775, 00795 and the 00821 input push.\nSET check_function_bodies=off;\n'+deps.map(d=>d.text.replaceAll('$function$','$fn$')).join('\n\n')+'\nSET check_function_bodies=on;\n');

// Real cancellation-use rollback, including the exact 00658 phone-claim release.
let rollback=definition('supabase/tests/00658/scaffold.sql','public.tg_rides_rollback_promo_on_cancel');
const releaseSource=read('supabase/migrations/00658_rewards_once_per_phone.sql');
const releaseCall=releaseSource.slice(releaseSource.indexOf("SELECT pg_temp.patch_00658('public.tg_rides_rollback_promo_on_cancel()'"));
const releaseOld=/\$a1\$([\s\S]*?)\$a1\$/.exec(releaseCall)[1];
const releaseNew=/\$r1\$([\s\S]*?)\$r1\$/.exec(releaseCall)[1];
rollback=change(rollback,releaseOld,releaseNew);
if(hash(rollback.body)!=='0fd8994f3d1dd121e5168ff58ab0fdbc') throw Error('promo cancellation rollback body');
fs.writeFileSync(dir+'promotion-dependencies.sql','-- Real 00658 rollback and 00665/00674 booking-source triggers.\n'
 +[rollback,definition('supabase/migrations/00665_signup_code_promotion.sql','public.tg_rides_signup_promo'),
   definition('supabase/migrations/00674_missed_ride_apology_coupon.sql','public.tg_rides_promo_grant')]
   .map(d=>d.text.replaceAll('$function$','$fn$')).join('\n\n')+'\n');
