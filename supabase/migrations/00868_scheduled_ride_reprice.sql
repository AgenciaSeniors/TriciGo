-- TG-90: re-quote a scheduled ride once, before an offer can carry its fare.
-- Apply as one transaction. Expected live bodies are listed in supabase/tests/00868/README.md.
SET LOCAL lock_timeout = '500ms';

-- Dependencies whose behavior is part of the price contract. None is changed here.
DO $guard$
DECLARE r record; v text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public.cancel_scheduled_ride(uuid,text)','b7c07ec7d0f518f9f37a6a85b6ce3117'),
  ('public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)','030ef9f5781c0c30399208c26f76f055'),
  ('public.recalc_ride_estimate_with_waypoints(uuid)','6aeb8724195c124f266c974b3767acf5'),
  ('public._write_ride_estimate_snapshot(public.rides,boolean)','d5eb8d429faa46ab620fbfc082116a9a'),
  ('public.get_weather_surge()','f34b488d5a039c39c77c12aaefb212ed')
 ) x(fn, hash) LOOP
  SELECT md5(replace(prosrc,chr(13),'')) INTO v FROM pg_proc WHERE oid=to_regprocedure(r.fn);
  IF v IS DISTINCT FROM r.hash THEN RAISE EXCEPTION '00868: % has unknown body (%)',r.fn,v; END IF;
 END LOOP;
 IF to_regprocedure('public.get_weather_forecast_surge(timestamptz)') IS NULL
    OR to_regprocedure('public._weather_forecast_served()') IS NULL THEN
  RAISE EXCEPTION '00868: apply 00867 first';
 END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS public.scheduled_ride_quotes (
 ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE CASCADE,
 quoted_fare_cup integer NOT NULL,
 quoted_discount_cup integer NOT NULL DEFAULT 0,
 declared_surge numeric NOT NULL,
 server_forecast_surge numeric NOT NULL,
 forecast_slot timestamptz,
 exchange_rate_usd_cup numeric,
 created_at timestamptz NOT NULL DEFAULT now(),
 repriced_at timestamptz,
 repriced_fare_cup integer,
 repriced_discount_cup integer,
 actual_surge numeric,
 fx_ratio numeric,
 reason text,
 notice_required boolean NOT NULL DEFAULT false,
 free_cancel boolean NOT NULL DEFAULT false,
 notice_sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS scheduled_ride_quotes_notice_pending ON public.scheduled_ride_quotes(repriced_at,ride_id)
 WHERE notice_required AND notice_sent_at IS NULL;
ALTER TABLE public.scheduled_ride_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.scheduled_ride_quotes FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.scheduled_ride_quotes TO service_role;

ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS scheduled_quoted_fare_cup integer;
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS scheduled_repriced_fare_cup integer;
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS scheduled_price_rose boolean;
COMMENT ON COLUMN public.rides.scheduled_quoted_fare_cup IS '00868: payable quote at booking, after discounts; server owned.';
COMMENT ON COLUMN public.rides.scheduled_repriced_fare_cup IS '00868: payable quote at search opening, after discounts; server owned.';
COMMENT ON COLUMN public.rides.scheduled_price_rose IS '00868: a rise reached the notice threshold; cancellation remains free until pickup.';

-- A ride booked before this migration was quoted with the weather of that moment: its multiplier is in its price.
-- Only the first time, and under the lock on rides that the columns above took.
INSERT INTO public.scheduled_ride_quotes(ride_id,quoted_fare_cup,quoted_discount_cup,declared_surge,server_forecast_surge,exchange_rate_usd_cup)
SELECT r.id,r.estimated_fare_cup,COALESCE(r.discount_amount_cup,0),s.surge,s.surge,r.exchange_rate_usd_cup
 FROM public.rides r CROSS JOIN LATERAL (SELECT LEAST(3,GREATEST(1,COALESCE(r.surge_multiplier,1))) AS surge) s
 WHERE r.is_scheduled AND r.scheduled_at IS NOT NULL AND r.status='searching' AND r.driver_id IS NULL
  AND NOT COALESCE(r.scheduled_notified,false) AND to_regprocedure('public.tg_rides_scheduled_quote()') IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.platform_config(key,value) VALUES('scheduled_reprice_notice_pct','10'::jsonb) ON CONFLICT DO NOTHING;
ALTER TABLE public.scheduled_ride_notices DROP CONSTRAINT IF EXISTS scheduled_ride_notices_kind_check;
ALTER TABLE public.scheduled_ride_notices ADD CONSTRAINT scheduled_ride_notices_kind_check
 CHECK(kind IN ('late','canceled','price_changed'));

-- Invoker rights: a direct API write cannot borrow a SECURITY DEFINER caller's identity.
CREATE OR REPLACE FUNCTION public.tg_rides_scheduled_price_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public','pg_catalog' AS $fn$
BEGIN
 IF (TG_OP='INSERT' AND (NEW.scheduled_quoted_fare_cup IS NOT NULL OR NEW.scheduled_repriced_fare_cup IS NOT NULL OR NEW.scheduled_price_rose IS NOT NULL))
 OR (TG_OP='UPDATE' AND (NEW.scheduled_quoted_fare_cup IS DISTINCT FROM OLD.scheduled_quoted_fare_cup
   OR NEW.scheduled_repriced_fare_cup IS DISTINCT FROM OLD.scheduled_repriced_fare_cup
   OR NEW.scheduled_price_rose IS DISTINCT FROM OLD.scheduled_price_rose)) THEN
  IF current_user IN ('anon','authenticated') OR COALESCE(current_setting('app.scheduled_reprice',true),'') <> NEW.id::text THEN
   RAISE EXCEPTION 'scheduled_price_is_server_owned';
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_rides_scheduled_price_guard() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER rides_scheduled_price_guard BEFORE INSERT OR UPDATE ON public.rides
 FOR EACH ROW EXECUTE FUNCTION public.tg_rides_scheduled_price_guard();

CREATE OR REPLACE FUNCTION public.tg_rides_scheduled_quote() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_catalog' AS $fn$
DECLARE f jsonb; served numeric; declared numeric; history_slot timestamptz;
 previous text := current_setting('app.scheduled_reprice',true);
BEGIN
 IF NOT COALESCE(NEW.is_scheduled,false) OR NEW.scheduled_at IS NULL
    OR COALESCE(previous,'')=NEW.id::text THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  f := public.get_weather_forecast_surge(NEW.scheduled_at);
  declared := LEAST(3,GREATEST(1,COALESCE(NEW.surge_multiplier,1)));
  served := COALESCE((f->>'multiplier')::numeric,1);
  -- 00868: a refresh cannot erase the surcharge a quote already included. The writer,
  -- not the client, supplies the historical values; expired or invented values keep LEAST.
  IF declared <> served THEN
    SELECT h.slot_start INTO history_slot FROM public._weather_forecast_served() h
     WHERE h.slot_start <= NEW.scheduled_at AND NEW.scheduled_at < h.slot_start + interval '3 hours'
       AND h.multiplier = declared AND h.served_until >= now() - interval '60 minutes'
       AND h.served_until <= now() ORDER BY h.slot_start DESC LIMIT 1;
    IF FOUND THEN served := declared;
    -- An app from before 00867 quotes with the weather of that moment, which belongs to no hour.
    ELSIF EXISTS (SELECT 1 FROM public._weather_surge_served() w WHERE w.multiplier = declared
       AND w.served_until >= now() - interval '60 minutes' AND w.served_until <= now()) THEN served := declared;
    END IF;
  END IF;
  INSERT INTO public.scheduled_ride_quotes(ride_id,quoted_fare_cup,quoted_discount_cup,declared_surge,
    server_forecast_surge,forecast_slot,exchange_rate_usd_cup)
  VALUES(NEW.id,NEW.estimated_fare_cup,COALESCE(NEW.discount_amount_cup,0),
    declared,served,
    COALESCE((f->>'slot_start')::timestamptz,history_slot),NEW.exchange_rate_usd_cup) ON CONFLICT DO NOTHING;
 ELSE
  -- 00868: track later stops and support fare edits until repricing, including discounts,
  -- without replacing the forecast captured at booking.
  UPDATE public.scheduled_ride_quotes SET quoted_fare_cup=NEW.estimated_fare_cup,
    quoted_discount_cup=COALESCE(NEW.discount_amount_cup,0)
   WHERE ride_id=NEW.id AND repriced_at IS NULL;
 END IF;
 PERFORM set_config('app.scheduled_reprice',NEW.id::text,true);
 UPDATE public.rides r SET scheduled_quoted_fare_cup=GREATEST(q.quoted_fare_cup-q.quoted_discount_cup,0)
  FROM public.scheduled_ride_quotes q WHERE q.ride_id=NEW.id AND r.id=NEW.id AND q.repriced_at IS NULL;
 PERFORM set_config('app.scheduled_reprice',COALESCE(previous,''),true);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 -- The subtransaction restores the flag too. A missing audit row never blocks booking.
 RAISE WARNING '00868: scheduled quote not stored (%)',SQLSTATE;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_rides_scheduled_quote() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER rides_scheduled_quote AFTER INSERT OR UPDATE OF estimated_fare_cup,discount_amount_cup ON public.rides
 FOR EACH ROW EXECUTE FUNCTION public.tg_rides_scheduled_quote();

CREATE OR REPLACE FUNCTION public._scheduled_price_cancel_free(p_ride public.rides) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_catalog' AS $fn$
 SELECT COALESCE(p_ride.is_scheduled,false) AND p_ride.pickup_at IS NULL
  AND p_ride.status IN ('searching','accepted','driver_en_route','arrived_at_pickup')
  AND EXISTS(SELECT 1 FROM public.scheduled_ride_quotes q WHERE q.ride_id=p_ride.id AND q.free_cancel AND q.repriced_at IS NOT NULL)
$fn$;
REVOKE ALL ON FUNCTION public._scheduled_price_cancel_free(public.rides) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public._reprice_scheduled_ride(p_ride_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','extensions','pg_catalog' AS $fn$
DECLARE
 r public.rides; q public.scheduled_ride_quotes; svc public.service_type_configs;
 old_stops integer:=0; base numeric; new_base integer; actual numeric; fx numeric:=1; fresh numeric;
 band_min numeric; zone_min integer; zone_experiment numeric:=1; ceiling numeric;
 max_base numeric; max_km numeric; max_minute numeric; max_min numeric; route_km numeric; around_km numeric;
 old_pay integer; new_pay integer; pct numeric;
 previous text:=current_setting('app.scheduled_reprice',true);
 fixed_hold boolean;
 previous_pre_waypoints_total integer;  -- 00868: NULL marks a ride without a stored stop base.
 previous_discount text:=current_setting('app.force_discount_recompute',true);
BEGIN
 SELECT * INTO r FROM public.rides WHERE id=p_ride_id FOR UPDATE;
 IF NOT FOUND OR NOT COALESCE(r.is_scheduled,false) OR r.scheduled_at IS NULL OR r.driver_id IS NOT NULL OR r.status<>'searching' THEN
  RETURN jsonb_build_object('skipped',true);
 END IF;
 SELECT * INTO q FROM public.scheduled_ride_quotes WHERE ride_id=r.id FOR UPDATE;
 IF FOUND AND q.repriced_at IS NOT NULL THEN RETURN jsonb_build_object('skipped',true); END IF;
 IF NOT FOUND THEN
  -- A booking predating this migration, or whose audit trigger failed: assume no forecast.
  INSERT INTO public.scheduled_ride_quotes(ride_id,quoted_fare_cup,quoted_discount_cup,declared_surge,server_forecast_surge,exchange_rate_usd_cup)
  VALUES(r.id,r.estimated_fare_cup,COALESCE(r.discount_amount_cup,0),LEAST(3,GREATEST(1,COALESCE(r.surge_multiplier,1))),1,r.exchange_rate_usd_cup)
  RETURNING * INTO q;
 END IF;
 IF EXISTS(SELECT 1 FROM public.ride_waypoints WHERE ride_id=r.id) THEN
  -- The stored surcharge belongs to booking's FX/rates, not today's waypoint tariff.
  SELECT r.estimated_fare_cup-COALESCE(r.fare_raise_cup,0)-s.pre_waypoints_total INTO old_stops
   FROM public.ride_pricing_snapshots s WHERE s.ride_id=r.id AND s.snapshot_type='estimate' LIMIT 1;
  IF old_stops IS NULL OR old_stops<0 THEN RAISE EXCEPTION 'scheduled_stops_base_missing'; END IF;
 END IF;
 base := (r.estimated_fare_cup-COALESCE(old_stops,0)-COALESCE(r.fare_raise_cup,0))
   / LEAST(LEAST(3,GREATEST(1,COALESCE(r.surge_multiplier,1))),GREATEST(1,q.server_forecast_surge));
 IF base<=0 THEN RAISE EXCEPTION 'scheduled_base_invalid'; END IF;
 BEGIN
  fresh:=public.get_fresh_exchange_rate();
  IF fresh>0 AND r.exchange_rate_usd_cup>0 THEN fx:=fresh/r.exchange_rate_usd_cup; END IF;
 EXCEPTION WHEN OTHERS THEN fx:=1; END;
 actual:=LEAST(3,GREATEST(1,public.get_weather_surge()));
 SELECT * INTO STRICT svc FROM public.service_type_configs WHERE slug=r.service_type;
 SELECT p.min_fare_cup INTO band_min FROM public.pricing_rules p
  WHERE p.service_type=r.service_type AND p.is_active
   AND (p.day_of_week IS NULL OR cardinality(p.day_of_week)=0 OR extract(dow FROM r.scheduled_at AT TIME ZONE public.cuba_tz(r.scheduled_at))::int=ANY(p.day_of_week))
   AND (p.time_window_start IS NULL OR p.time_window_end IS NULL OR
    CASE WHEN p.time_window_start<=p.time_window_end THEN
      (r.scheduled_at AT TIME ZONE public.cuba_tz(r.scheduled_at))::time>=p.time_window_start
      AND (r.scheduled_at AT TIME ZONE public.cuba_tz(r.scheduled_at))::time<p.time_window_end
    ELSE (r.scheduled_at AT TIME ZONE public.cuba_tz(r.scheduled_at))::time>=p.time_window_start
      OR (r.scheduled_at AT TIME ZONE public.cuba_tz(r.scheduled_at))::time<p.time_window_end END)
  ORDER BY (CASE WHEN cardinality(p.day_of_week)>0 THEN 0 ELSE 2 END
    + CASE WHEN p.time_window_start IS NOT NULL AND p.time_window_end IS NOT NULL THEN 0 ELSE 1 END),COALESCE(p.derived_from,p.id) LIMIT 1;
 SELECT z.min_fare_cup INTO zone_min FROM public._zone_fare_minimum(r.service_type,r.ride_mode,r.pickup_location,r.dropoff_location) z;
 new_base:=GREATEST(round(base*fx*actual),ceil(COALESCE(band_min,svc.min_fare_cup,0)*actual),ceil(COALESCE(zone_min,0)*actual));
 PERFORM set_config('app.scheduled_reprice',r.id::text,true);
 PERFORM set_config('app.force_discount_recompute','1',true);
 -- 00868: retain the marker before temporarily seeding the discount/stop base.
 SELECT pre_waypoints_total INTO previous_pre_waypoints_total FROM public.ride_pricing_snapshots
  WHERE ride_id=r.id AND snapshot_type='estimate' LIMIT 1;
 -- 00795 uses pre_waypoints_total as the base. Seed it BEFORE recalc, preserving its distance fields.
 UPDATE public.ride_pricing_snapshots SET pre_waypoints_total=new_base,
   total=new_base+COALESCE(r.fare_raise_cup,0),subtotal=new_base+COALESCE(r.fare_raise_cup,0)
  WHERE ride_id=r.id AND snapshot_type='estimate';
 UPDATE public.rides SET estimated_fare_cup=new_base+COALESCE(r.fare_raise_cup,0),
  estimated_fare_trc=new_base+COALESCE(r.fare_raise_cup,0),surge_multiplier=actual,
  discount_amount_cup=discount_amount_cup WHERE id=r.id;
 IF EXISTS(SELECT 1 FROM public.ride_waypoints WHERE ride_id=r.id) THEN
  PERFORM public.recalc_ride_estimate_with_waypoints(r.id);
 END IF;
 -- The discount trigger predates re-pricing and does not listen to estimated_fare alone.
 UPDATE public.rides SET discount_amount_cup=discount_amount_cup WHERE id=r.id;
 SELECT * INTO r FROM public.rides WHERE id=r.id;
 -- Fixed CUP already reserved by the business pilot must not be repriced without moving its ledger.
 IF to_regclass('public.business_holds') IS NOT NULL THEN
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.business_holds WHERE ride_id=$1 AND status=''active'' AND amount_cup<>$2)'
   INTO fixed_hold USING r.id,r.estimated_fare_cup;
  IF fixed_hold THEN RAISE EXCEPTION 'scheduled_fixed_business_hold'; END IF;
 END IF;
 -- 00868: the tariff ceiling applies to the new base; stops are priced separately by the server.
 SELECT max(t.b),max(t.k),max(t.m),max(t.f) INTO max_base,max_km,max_minute,max_min FROM (
  SELECT s.base_fare_cup b,s.per_km_rate_cup k,s.per_minute_rate_cup m,s.min_fare_cup f FROM public.service_type_configs s WHERE slug=r.service_type
  UNION ALL SELECT p.base_fare_cup,p.per_km_rate_cup,p.per_minute_rate_cup,p.min_fare_cup FROM public.pricing_rules p WHERE p.service_type=r.service_type AND p.is_active
 ) t;
 route_km:=ST_Distance(r.pickup_location,r.dropoff_location)/1000.0*4+5;
 -- 00868: same bay allowance and error tolerance as the 00813 fare validator.
 BEGIN
  around_km:=public._vehicle_bay_detour_km(r.service_type,r.pickup_location,r.dropoff_location);
 EXCEPTION WHEN OTHERS THEN
  around_km:=NULL;
  RAISE WARNING '_reprice_scheduled_ride: bay lookup failed: % %',SQLSTATE,SQLERRM;
 END;
 route_km:=GREATEST(route_km,2*around_km);
 ceiling:=ceil(GREATEST(COALESCE(max_min,0),COALESCE(max_base,0)+COALESCE(max_km,0)*route_km+COALESCE(max_minute,0)*route_km*6)*actual*1.5);
 IF zone_min IS NOT NULL THEN
  SELECT GREATEST(1,COALESCE(max(GREATEST(e.variant_a_multiplier,e.variant_b_multiplier)),1)) INTO zone_experiment
   FROM public.pricing_experiments e WHERE e.status='active' AND e.service_type=r.service_type;
  ceiling:=GREATEST(ceiling,ceil(zone_min*actual*zone_experiment));
 END IF;
 IF ceiling>0 AND new_base>ceiling THEN RAISE EXCEPTION 'scheduled_fare_above_ceiling'; END IF;
 PERFORM public._write_ride_estimate_snapshot(r,true);
 -- 00868: later service changes and a first in-trip stop still need the original NULL marker.
 IF previous_pre_waypoints_total IS NULL AND NOT EXISTS(SELECT 1 FROM public.ride_waypoints WHERE ride_id=r.id) THEN
  UPDATE public.ride_pricing_snapshots SET pre_waypoints_total=NULL
   WHERE ride_id=r.id AND snapshot_type='estimate';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ride_pricing_snapshots s WHERE s.ride_id=r.id AND s.snapshot_type='estimate' AND s.total=r.estimated_fare_cup) THEN
  RAISE EXCEPTION 'scheduled_snapshot_mismatch';
 END IF;
 old_pay:=GREATEST(q.quoted_fare_cup-q.quoted_discount_cup,0);
 new_pay:=GREATEST(r.estimated_fare_cup-COALESCE(r.discount_amount_cup,0),0);
 pct:=GREATEST(0.01,COALESCE(public.get_platform_config_numeric('scheduled_reprice_notice_pct',10),10));
 UPDATE public.scheduled_ride_quotes SET repriced_at=now(),repriced_fare_cup=r.estimated_fare_cup,
  repriced_discount_cup=COALESCE(r.discount_amount_cup,0),actual_surge=actual,fx_ratio=fx,reason='weather_and_exchange_rate',
  notice_required=(new_pay<>old_pay AND abs(new_pay::numeric-old_pay)*100>=old_pay::numeric*pct),
  free_cancel=(new_pay>old_pay AND (new_pay::numeric-old_pay)*100>=old_pay::numeric*pct)
  WHERE ride_id=r.id;
 UPDATE public.rides SET scheduled_quoted_fare_cup=old_pay,scheduled_repriced_fare_cup=new_pay,
  scheduled_price_rose=(new_pay>old_pay AND (new_pay::numeric-old_pay)*100>=old_pay::numeric*pct) WHERE id=r.id;
 PERFORM set_config('app.scheduled_reprice',COALESCE(previous,''),true);
 PERFORM set_config('app.force_discount_recompute',COALESCE(previous_discount,''),true);
 RETURN jsonb_build_object('fare_cup',r.estimated_fare_cup,'fx_ratio',fx,'actual_surge',actual);
END $fn$;
REVOKE ALL ON FUNCTION public._reprice_scheduled_ride(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Called only AFTER the failed reprice subtransaction has rolled back. Search must still open.
CREATE OR REPLACE FUNCTION public._scheduled_reprice_failed(p_id uuid,p_state text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_catalog' AS $fn$
DECLARE previous text:=current_setting('app.scheduled_reprice',true);
BEGIN
 BEGIN
  INSERT INTO public.scheduled_ride_quotes(ride_id,quoted_fare_cup,quoted_discount_cup,declared_surge,server_forecast_surge,
   exchange_rate_usd_cup,repriced_at,repriced_fare_cup,repriced_discount_cup,reason)
  SELECT r.id,r.estimated_fare_cup,COALESCE(r.discount_amount_cup,0),COALESCE(r.surge_multiplier,1),1,
   r.exchange_rate_usd_cup,now(),r.estimated_fare_cup,COALESCE(r.discount_amount_cup,0),'reprice_failed'
   FROM public.rides r WHERE r.id=p_id AND r.is_scheduled
  ON CONFLICT(ride_id) DO UPDATE SET repriced_at=now(),repriced_fare_cup=excluded.repriced_fare_cup,
   repriced_discount_cup=excluded.repriced_discount_cup,reason='reprice_failed'
   WHERE scheduled_ride_quotes.repriced_at IS NULL;
  PERFORM set_config('app.scheduled_reprice',p_id::text,true);
  UPDATE public.rides r SET scheduled_quoted_fare_cup=GREATEST(q.quoted_fare_cup-q.quoted_discount_cup,0),
   scheduled_repriced_fare_cup=GREATEST(r.estimated_fare_cup-COALESCE(r.discount_amount_cup,0),0),scheduled_price_rose=false
   FROM public.scheduled_ride_quotes q WHERE q.ride_id=p_id AND r.id=p_id AND q.reason='reprice_failed';
  PERFORM set_config('app.scheduled_reprice',COALESCE(previous,''),true);
 EXCEPTION WHEN OTHERS THEN RAISE WARNING '00868: reprice failure audit not stored (%)',SQLSTATE; END;
 BEGIN
  PERFORM public.log_rpc_attempt('_reprice_scheduled_ride',auth.uid(),p_id,'reprice_failed',jsonb_build_object('sqlstate',p_state));
 EXCEPTION WHEN OTHERS THEN RAISE WARNING '00868: reprice failure log not stored (%)',SQLSTATE; END;
END $fn$;
REVOKE ALL ON FUNCTION public._scheduled_reprice_failed(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public._notify_scheduled_price_changes() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_catalog' AS $fn$
DECLARE r public.rides; q public.scheduled_ride_quotes;
 hour_text text; title_text text; body_text text; written integer:=0; failed integer:=0;
 old_pay integer; new_pay integer; pct numeric;
BEGIN
 -- 00868: lock in the same order as repricing (ride, then quote). Support cannot change
 -- the fare between this read and enqueueing the push in notify_scheduled_ride_riders.
 FOR r IN SELECT x.* FROM public.rides x JOIN public.scheduled_ride_quotes pending ON pending.ride_id=x.id
  WHERE pending.notice_required AND (pending.notice_sent_at IS NULL OR EXISTS (
    SELECT 1 FROM public.scheduled_ride_notices n WHERE n.ride_id=x.id AND n.kind='price_changed'
     AND n.settled_at IS NULL AND n.attempts<3))
   AND x.status IN ('searching','accepted','driver_en_route','arrived_at_pickup')
  ORDER BY pending.repriced_at,pending.ride_id LIMIT 50 FOR UPDATE OF x SKIP LOCKED
 LOOP
  BEGIN
   SELECT * INTO q FROM public.scheduled_ride_quotes WHERE ride_id=r.id FOR UPDATE;
   IF NOT FOUND OR NOT q.notice_required THEN CONTINUE; END IF;
   old_pay:=GREATEST(q.quoted_fare_cup-q.quoted_discount_cup,0);
   new_pay:=GREATEST(r.estimated_fare_cup-COALESCE(r.discount_amount_cup,0),0);
   pct:=GREATEST(0.01,COALESCE(public.get_platform_config_numeric('scheduled_reprice_notice_pct',10),10));
   IF new_pay=old_pay OR abs(new_pay::numeric-old_pay)*100<old_pay::numeric*pct THEN
    -- Retire a pending notice, including its retry, without revoking a granted right.
    UPDATE public.scheduled_ride_quotes SET notice_required=false WHERE ride_id=r.id;
    UPDATE public.scheduled_ride_notices SET settled_at=now()
     WHERE ride_id=r.id AND kind='price_changed' AND settled_at IS NULL;
    DELETE FROM public.notifications WHERE data->>'ride_id'=r.id::text AND data->>'event'='scheduled_price_changed';
    CONTINUE;
   END IF;
   hour_text:=to_char(r.scheduled_at AT TIME ZONE public.cuba_tz(r.scheduled_at),'FMHH12:MI')
    || CASE WHEN extract(hour FROM r.scheduled_at AT TIME ZONE public.cuba_tz(r.scheduled_at))<12 THEN ' a. m.' ELSE ' p. m.' END;
   IF new_pay>old_pay THEN
    title_text:='Tu viaje de las '||hour_text||' cuesta '||public._ride_amount_text(r,new_pay);
    body_text:='El precio cambió por el clima y las condiciones de ahora. Antes era '
     ||public._ride_amount_text(r,old_pay)
     ||CASE WHEN q.free_cancel THEN '. Si no te sirve, cancélalo gratis antes de empezar el viaje.' ELSE '.' END;
   ELSE
    title_text:='Tu viaje de las '||hour_text||' bajó a '||public._ride_amount_text(r,new_pay);
    body_text:='Pagarás menos de lo que viste al programarlo.';
   END IF;
   INSERT INTO public.scheduled_ride_notices(ride_id,kind,user_id,title,body)
    VALUES(r.id,'price_changed',r.customer_id,title_text,body_text) ON CONFLICT DO NOTHING;
   IF FOUND THEN
    INSERT INTO public.notifications(user_id,type,title,body,data) VALUES(r.customer_id,'ride',title_text,body_text,
     jsonb_build_object('type','ride','ride_id',r.id::text,'event','scheduled_price_changed'));
    written:=written+1;
   ELSE
    -- The HTTP retry must carry today's payable amount too, without another inbox row.
    UPDATE public.scheduled_ride_notices SET title=title_text,body=body_text
     WHERE ride_id=r.id AND kind='price_changed' AND settled_at IS NULL;
    UPDATE public.notifications SET title=title_text,body=body_text
     WHERE data->>'ride_id'=r.id::text AND data->>'event'='scheduled_price_changed';
   END IF;
   UPDATE public.scheduled_ride_quotes SET notice_sent_at=now() WHERE ride_id=r.id;
  EXCEPTION WHEN OTHERS THEN
   failed:=failed+1; RAISE WARNING '00868: price notice not written (%)',SQLSTATE;
  END;
 END LOOP;
 IF failed>0 AND written=0 THEN RAISE EXCEPTION '00868: no price notice could be written'; END IF;
 RETURN written;
END $fn$;
REVOKE ALL ON FUNCTION public._notify_scheduled_price_changes() FROM PUBLIC,anon,authenticated,service_role;

-- 00868 guarded patches (generated by build-fixtures.mjs).
CREATE OR REPLACE FUNCTION pg_temp.tg90_patch(p_fn text,p_before text,p_after text,p_from text[],p_to text[])
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE src text; def text; i integer;
BEGIN
 SELECT replace(prosrc,chr(13),'') INTO src FROM pg_proc WHERE oid=to_regprocedure(p_fn);
 IF md5(src)=p_after THEN RETURN; END IF;
 IF md5(src) IS DISTINCT FROM p_before THEN RAISE EXCEPTION '00868: % has unknown body (%)',p_fn,md5(src); END IF;
 def:=replace(pg_get_functiondef(p_fn::regprocedure),chr(13),'');
 FOR i IN 1..cardinality(p_from) LOOP
  IF (length(src)-length(replace(src,replace(p_from[i],chr(13),''),'')))/length(replace(p_from[i],chr(13),'')) <> 1 THEN
   RAISE EXCEPTION '00868: % anchor % is not unique',p_fn,i; END IF;
  def:=replace(def,replace(p_from[i],chr(13),''),replace(p_to[i],chr(13),''));
 END LOOP;
 EXECUTE def;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=p_fn::regprocedure)<>p_after THEN RAISE EXCEPTION '00868: % unexpected result',p_fn; END IF;
END $fn$;

-- 00868: activate_scheduled_rides(): 0ff79fd76f372e4e333cf8e3e665368d -> 34a8965310a0ff6a2c7648691b50935a
SELECT pg_temp.tg90_patch('public.activate_scheduled_rides()','0ff79fd76f372e4e333cf8e3e665368d','34a8965310a0ff6a2c7648691b50935a',
 ARRAY[$old$      PERFORM dispatch_ride(v_ride.id);$old$],
 ARRAY[$new$      BEGIN  -- 00868: a failed re-quote never stops search or a support offer.
        PERFORM public._reprice_scheduled_ride(v_ride.id);
      EXCEPTION WHEN OTHERS THEN
        PERFORM public._scheduled_reprice_failed(v_ride.id,SQLSTATE);
      END;
      PERFORM dispatch_ride(v_ride.id);$new$]);

-- 00868: admin_offer_ride_to_driver(uuid,uuid): b4bbf3542f67842243038b95672f381f -> 16cd2952dee26b016d22993b2a5104ca
SELECT pg_temp.tg90_patch('public.admin_offer_ride_to_driver(uuid,uuid)','b4bbf3542f67842243038b95672f381f','16cd2952dee26b016d22993b2a5104ca',
 ARRAY[$old$  v_own text;$old$,$old$  IF v_offer.id IS NULL THEN$old$,$old$  -- 00781: the driver turned on "Solo mensajería" meanwhile and the offer was taken back.
  IF EXISTS (SELECT 1 FROM public.ride_offers
              WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_profile_id AND withdrawn_at IS NOT NULL) THEN
    RETURN jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)  -- 00861
                                            THEN 'driver_cargo_only' ELSE 'vehicle_cannot_carry' END);
  END IF;

$old$],
 ARRAY[$new$  v_tg90_error jsonb;  -- 00868: the original error returned after rolling back this action.
  v_own text;$new$,$new$  BEGIN  -- 00868: commit the reprice only with a successful support action.
  IF NOT public._ride_search_open(v_ride) THEN  -- 00868: only before its first search opens
    BEGIN  -- 00868: a failed re-quote never stops search or a support offer.
      PERFORM public._reprice_scheduled_ride(p_ride_id);
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._scheduled_reprice_failed(p_ride_id,SQLSTATE);
    END;
    SELECT * INTO v_ride FROM public.rides WHERE id=p_ride_id;  -- 00868
  END IF;

  IF v_offer.id IS NULL THEN$new$,$new$  -- 00781: the driver turned on "Solo mensajería" meanwhile and the offer was taken back.
  IF EXISTS (SELECT 1 FROM public.ride_offers
              WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_profile_id AND withdrawn_at IS NOT NULL) THEN
    v_tg90_error := jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)  -- 00861
                                            THEN 'driver_cargo_only' ELSE 'vehicle_cannot_carry' END);  -- 00868
    RAISE SQLSTATE 'P0868';
  END IF;

  -- 00868: a concurrent withdrawal or an insert suppressed by a guard is not an offer.
  IF NOT EXISTS (SELECT 1 FROM public.ride_offers WHERE ride_id=p_ride_id
      AND driver_profile_id=p_driver_profile_id AND status='pending' AND withdrawn_at IS NULL) THEN
    v_tg90_error := jsonb_build_object('error','offer_not_found_or_expired');  -- 00868
    RAISE SQLSTATE 'P0868';
  END IF;
  EXCEPTION WHEN SQLSTATE 'P0868' THEN
    RETURN v_tg90_error;  -- 00868: the failed support attempt leaves the quote available.
  END;

$new$]);

-- 00868: admin_assign_ride_to_driver(uuid,uuid,text): 350bdb450f679d0a55b9d0fd172f6e6d -> 2b1508374c18d77b927ffcc4c2c0aaaf
SELECT pg_temp.tg90_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)','350bdb450f679d0a55b9d0fd172f6e6d','2b1508374c18d77b927ffcc4c2c0aaaf',
 ARRAY[$old$  v_own text;$old$,$old$  -- 00677: the company pays the commission on a company ride, not the driver.$old$,$old$    RETURN jsonb_build_object('error', 'insufficient_balance',
      'balance_trc', (v_afford->>'balance_trc')::int, 'required_trc', (v_afford->>'required_trc')::int);$old$,$old$      RETURN jsonb_build_object('error', 'rider_busy');$old$,$old$    RETURN jsonb_build_object('error', 'busy', 'race', true);$old$,$old$  UPDATE public.ride_offers SET status = 'accepted', responded_at = now()$old$],
 ARRAY[$new$  v_tg90_error jsonb;  -- 00868: the original error returned after rolling back this action.
  v_own text;$new$,$new$  BEGIN  -- 00868: commit the reprice only with a successful support action.
  IF NOT public._ride_search_open(v_ride) THEN  -- 00868: only before its first search opens
    BEGIN  -- 00868: a failed re-quote never stops search or a support offer.
      PERFORM public._reprice_scheduled_ride(p_ride_id);
    EXCEPTION WHEN OTHERS THEN
      PERFORM public._scheduled_reprice_failed(p_ride_id,SQLSTATE);
    END;
    SELECT * INTO v_ride FROM public.rides WHERE id=p_ride_id;  -- 00868
  END IF;

  -- 00677: the company pays the commission on a company ride, not the driver.$new$,$new$    v_tg90_error := jsonb_build_object('error', 'insufficient_balance',
      'balance_trc', (v_afford->>'balance_trc')::int, 'required_trc', (v_afford->>'required_trc')::int);  -- 00868
    RAISE SQLSTATE 'P0868';$new$,$new$    v_tg90_error := jsonb_build_object('error', 'rider_busy');  -- 00868
    RAISE SQLSTATE 'P0868';$new$,$new$    v_tg90_error := jsonb_build_object('error', 'busy', 'race', true);  -- 00868
    RAISE SQLSTATE 'P0868';$new$,$new$  IF NOT FOUND THEN  -- 00868: a suppressed update must not consume the quote.
    v_tg90_error := jsonb_build_object('error','ride_not_searching');  -- 00868
    RAISE SQLSTATE 'P0868';
  END IF;
  EXCEPTION WHEN SQLSTATE 'P0868' THEN
    RETURN v_tg90_error;  -- 00868: the failed support attempt leaves the quote available.
  END;

  UPDATE public.ride_offers SET status = 'accepted', responded_at = now()$new$]);

-- 00868: cancel_ride(uuid,text): 8556a6474d9be344070b1ef4df06022d -> 6ae1d33742d68692beb1b41468181be6
SELECT pg_temp.tg90_patch('public.cancel_ride(uuid,text)','8556a6474d9be344070b1ef4df06022d','6ae1d33742d68692beb1b41468181be6',
 ARRAY[$old$  v_canceled_by := v_caller_uid;$old$,$old$  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt;$old$],
 ARRAY[$new$  -- 00868: the right belongs to this ride and rider, independent of the supplied reason.
  IF v_is_customer AND public._scheduled_price_cancel_free(v_ride)
     AND NULLIF(btrim(p_reason),'') IS NULL THEN
    p_reason := 'scheduled_price_rose';
  END IF;
  v_canceled_by := v_caller_uid;$new$,$new$  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt
    AND NOT (v_is_customer AND public._scheduled_price_cancel_free(v_ride));  -- 00868$new$]);

-- 00868: notify_scheduled_ride_riders(): 5bea9cbe662d1c7094ffdd5b3469e364 -> e53325cef489c4ead5d1500133856464
SELECT pg_temp.tg90_patch('public.notify_scheduled_ride_riders()','5bea9cbe662d1c7094ffdd5b3469e364','e53325cef489c4ead5d1500133856464',
 ARRAY[$old$  -- 1. The notice, in the rider's inbox.$old$,$old$          OR (n.kind = 'late' AND NOT EXISTS$old$,$old$      v_key := COALESCE(v_key, get_service_role_key());$old$],
 ARRAY[$new$  -- 00868: one inbox row; the existing push loop retries its delivery.
  BEGIN
    v_written := public._notify_scheduled_price_changes();
  EXCEPTION WHEN OTHERS THEN
    v_failed:=v_failed+1;
    v_error:='price notice: '||SQLSTATE;
  END;
  -- 1. The notice, in the rider's inbox.$new$,$new$          OR (n.kind = 'price_changed' AND EXISTS (SELECT 1 FROM rides r WHERE r.id=n.ride_id AND r.status IN ('completed','canceled','disputed')))  -- 00868
          OR (n.kind = 'late' AND NOT EXISTS$new$,$new$      IF v_rec.kind='price_changed' AND NOT EXISTS (SELECT 1 FROM public.scheduled_ride_quotes q
        WHERE q.ride_id=v_rec.ride_id AND q.notice_required AND q.notice_sent_at=now()) THEN
        CONTINUE;  -- 00868: never send a stale or suppressed price notice, including retries.
      END IF;
      v_key := COALESCE(v_key, get_service_role_key());$new$]);

-- 00868: tg_rides_validate_promo_discount(): 8c459d806f7778f67a785d77b0e717ac -> 449441751d7953e869b771ca0129d334
SELECT pg_temp.tg90_patch('public.tg_rides_validate_promo_discount()','8c459d806f7778f67a785d77b0e717ac','449441751d7953e869b771ca0129d334',
 ARRAY[$old$  v_promo RECORD;$old$,$old$  -- 00631: a promo is claimed once,$old$,$old$    SELECT pp.id, pp.discount_percent$old$,$old$    LIMIT 1;$old$,$old$  IF v_promo IS NULL
     -- 00674: a grant-only promotion counts only for the person it was given to.
     OR (COALESCE(v_promo.grant_only, false) AND NOT EXISTS (
           SELECT 1 FROM public.promotion_grants g
            WHERE g.promotion_id = v_promo.id AND g.user_id = NEW.customer_id))
     OR NOT v_promo.is_active
     OR v_promo.valid_from > NOW()
     OR (v_promo.valid_until IS NOT NULL AND v_promo.valid_until <= NOW())
     -- 00482: first-ride-only promos are invalid once the customer has a completed ride
     OR (COALESCE(v_promo.first_ride_only, false) AND EXISTS (
       SELECT 1 FROM rides r0 WHERE r0.customer_id = NEW.customer_id AND r0.status = 'completed'
     ))
  THEN
    NEW.promo_code_id := NULL;
    NEW.partner_discount_cup := v_partner_discount;
    NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
    RETURN NEW;
  END IF;

$old$,$old$  IF COALESCE(NEW.shared_ride, false) AND NEW.service_type = 'triciclo_basico' THEN$old$],
 ARRAY[$new$  v_scheduled_reprice boolean := false;  -- 00868: bound to this scheduled ride only.
  v_booked_promo boolean := false;
  v_promo RECORD;$new$,$new$  IF TG_OP='UPDATE' THEN  -- 00868
    v_scheduled_reprice := COALESCE(NEW.is_scheduled,false)
      AND COALESCE(current_setting('app.scheduled_reprice',true),'')=NEW.id::text;
  END IF;

  -- 00631: a promo is claimed once,$new$,$new$    IF v_scheduled_reprice AND OLD.partner_place_id IS NOT NULL AND COALESCE(OLD.partner_discount_cup,0)>0 THEN  -- 00868
      SELECT pp.id,pp.discount_percent INTO v_partner_id,v_partner_pct
       FROM public.partner_places pp WHERE pp.id=OLD.partner_place_id;
    ELSE
    SELECT pp.id, pp.discount_percent$new$,$new$    LIMIT 1;
    END IF;  -- 00868: retain the booked partner even when its offer has ended.$new$,$new$  -- 00868: a booked use survives expiry, disabling and later eligibility changes.
  v_booked_promo := COALESCE(v_scheduled_reprice AND FOUND
    AND NEW.promo_code_id=OLD.promo_code_id AND EXISTS (
      SELECT 1 FROM public.promotion_uses u WHERE u.ride_id=NEW.id
        AND u.user_id=NEW.customer_id AND u.promotion_id=NEW.promo_code_id),false);
  IF NOT v_booked_promo AND (v_promo IS NULL
     -- 00674: a grant-only promotion counts only for the person it was given to.
     OR (COALESCE(v_promo.grant_only, false) AND NOT EXISTS (
           SELECT 1 FROM public.promotion_grants g
            WHERE g.promotion_id = v_promo.id AND g.user_id = NEW.customer_id))
     OR NOT v_promo.is_active
     OR v_promo.valid_from > NOW()
     OR (v_promo.valid_until IS NOT NULL AND v_promo.valid_until <= NOW())
     -- 00482: first-ride-only promos are invalid once the customer has a completed ride
     OR (COALESCE(v_promo.first_ride_only, false) AND EXISTS (
       SELECT 1 FROM rides r0 WHERE r0.customer_id = NEW.customer_id AND r0.status = 'completed'
     ))
  ) THEN
    NEW.promo_code_id := NULL;
    NEW.partner_discount_cup := v_partner_discount;
    NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
    RETURN NEW;
  END IF;

$new$,$new$  IF v_scheduled_reprice THEN  -- 00868: stops and the rider's raise never earn a discount.
    SELECT pre_waypoints_total INTO STRICT v_fare_base FROM public.ride_pricing_snapshots
     WHERE ride_id=NEW.id AND snapshot_type='estimate' LIMIT 1;
    IF v_fare_base IS NULL THEN RAISE EXCEPTION 'scheduled_discount_base_missing'; END IF;  -- 00868
  END IF;

  IF COALESCE(NEW.shared_ride, false) AND NEW.service_type = 'triciclo_basico' THEN$new$]);

-- Normalize just this migration's new bodies after a CRLF paste.
DO $fn$ DECLARE r record; BEGIN
 FOR r IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace
  AND proname IN ('tg_rides_scheduled_price_guard','tg_rides_scheduled_quote','_scheduled_price_cancel_free',
   '_reprice_scheduled_ride','_scheduled_reprice_failed','_notify_scheduled_price_changes')
  AND position(chr(13) IN prosrc)>0 LOOP
  EXECUTE replace(pg_get_functiondef(r.oid),chr(13),'');
 END LOOP;
END $fn$;

-- Assert created bodies too; regenerate with build-fixtures.mjs after an edit.
DO $fn$ DECLARE r record; actual text; BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public.tg_rides_scheduled_price_guard()','650300923a1cd9bcdbb8d59f0c74d9a2'),
  ('public.tg_rides_scheduled_quote()','d469928b47a3f152d7e1b199fb623530'),
  ('public._scheduled_price_cancel_free(public.rides)','b09d478562260d67f487620031a99af3'),
  ('public._reprice_scheduled_ride(uuid)','94ddf5af83434b0bfb9c5621729b428f'),
  ('public._scheduled_reprice_failed(uuid,text)','6dc8306b6ffb19be91a38d35be8105d1'),
  ('public._notify_scheduled_price_changes()','aebdbc42a03972132780c873036a1b6d')) x(fn,hash) LOOP
  SELECT md5(prosrc) INTO actual FROM pg_proc WHERE oid=to_regprocedure(r.fn);
  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION '00868: % unexpected created body (%)',r.fn,actual; END IF;
 END LOOP;
END $fn$;
