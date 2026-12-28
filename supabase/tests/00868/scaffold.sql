-- Price-contract base: the real completion, snapshot, waypoint and floor bodies, brought through 00816.
\ir ../00816/scaffold.sql
CREATE SCHEMA cron AUTHORIZATION postgres;
CREATE SCHEMA net AUTHORIZATION postgres;
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00816_service_off_keeps_requested_rides.sql
SET check_function_bodies=off;
-- Extra columns read by the untouched cancellation/dispatch/notification paths.
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS search_started_at timestamptz,
 ADD COLUMN IF NOT EXISTS driver_redispatch_at timestamptz, ADD COLUMN IF NOT EXISTS canceled_at timestamptz,
 ADD COLUMN IF NOT EXISTS canceled_by uuid, ADD COLUMN IF NOT EXISTS cancellation_reason text,
 ADD COLUMN IF NOT EXISTS cancellation_reason_code text, ADD COLUMN IF NOT EXISTS cancellation_fee_cup integer,
 ADD COLUMN IF NOT EXISTS cancellation_fee_trc integer, ADD COLUMN IF NOT EXISTS share_token_expires_at timestamptz,
 ADD COLUMN IF NOT EXISTS searching_seen_at timestamptz, ADD COLUMN IF NOT EXISTS last_dispatched_at timestamptz,
 ADD COLUMN IF NOT EXISTS driver_gps_status text, ADD COLUMN IF NOT EXISTS driver_gps_unavailable_at timestamptz,
 ADD COLUMN IF NOT EXISTS gps_override_requested_at timestamptz, ADD COLUMN IF NOT EXISTS gps_override_confirmed_at timestamptz,
 ADD COLUMN IF NOT EXISTS gps_check_distance_m integer, ADD COLUMN IF NOT EXISTS wait_time_minutes integer,
 ADD COLUMN IF NOT EXISTS proximity_pickup_notified_at timestamptz,
 ADD COLUMN IF NOT EXISTS fare_raise_pct integer, ADD COLUMN IF NOT EXISTS fare_raised_at timestamptz;
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS current_location geography,
 ADD COLUMN IF NOT EXISTS rating_avg numeric DEFAULT 5;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS cancellation_count integer DEFAULT 0,
 ADD COLUMN IF NOT EXISTS last_cancellation_at timestamptz;
ALTER TABLE public.ride_offers ADD COLUMN IF NOT EXISTS distance_m integer,
 ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz;
ALTER TABLE public.ride_offers ALTER COLUMN expires_at SET DEFAULT now()+interval '1 minute';
ALTER TABLE public.ride_pricing_snapshots ADD COLUMN pre_waypoints_distance_m integer, ADD COLUMN booked_distance_m integer;
ALTER TABLE public.corporate_accounts ADD COLUMN created_by uuid, ADD COLUMN per_ride_cap_trc integer,
 ADD COLUMN monthly_budget_trc integer, ADD COLUMN current_month_spent integer DEFAULT 0, ADD COLUMN status text DEFAULT 'approved';
CREATE TABLE public.corporate_employees(corporate_account_id uuid,user_id uuid,is_active boolean DEFAULT true);
CREATE TABLE public.corporate_rides(corporate_account_id uuid,ride_id uuid,employee_user_id uuid,fare_trc integer,created_at timestamptz DEFAULT now());
CREATE TABLE public.business_holds(ride_id uuid PRIMARY KEY,amount_cup integer,status text);
CREATE TABLE public.customer_profiles(user_id uuid PRIMARY KEY,rating_avg numeric DEFAULT 5);
INSERT INTO public.customer_profiles SELECT id,5 FROM public.users;
CREATE TABLE public.cancellation_fee_configs(service_type text,is_active boolean,free_cancel_window_s integer);
CREATE TABLE public.cancellation_rating_events(user_id uuid,ride_id uuid,rating_value numeric,role_at_event text,reason text,created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX cancellation_event_once ON public.cancellation_rating_events(user_id,ride_id) WHERE ride_id IS NOT NULL;
CREATE TABLE public.rpc_attempt_log(rpc_name text,caller_uid uuid,target_id uuid,outcome text,metadata jsonb);
CREATE OR REPLACE FUNCTION public.log_rpc_attempt(p_rpc text,p_caller uuid,p_target uuid,p_outcome text,p_meta jsonb) RETURNS void
 LANGUAGE sql AS $$ INSERT INTO public.rpc_attempt_log VALUES(p_rpc,p_caller,p_target,p_outcome,p_meta) $$;
CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text,p_default numeric) RETURNS numeric
 LANGUAGE sql STABLE AS $$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key=p_key),p_default) $$;
CREATE OR REPLACE FUNCTION public.get_fresh_exchange_rate() RETURNS numeric LANGUAGE plpgsql AS $$
BEGIN IF current_setting('rehearsal.fx_missing',true)='1' THEN RAISE EXCEPTION 'no fresh rate'; END IF;
 RETURN public.get_platform_config_numeric('test_fx',1000); END $$;
CREATE OR REPLACE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'America/Santo_Domingo'::text $$;
CREATE OR REPLACE FUNCTION public._ride_search_open(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS
 $$ SELECT NOT COALESCE(p_ride.is_scheduled,false) OR COALESCE(p_ride.scheduled_notified,false) $$;
CREATE FUNCTION public._ride_search_started_at(p_ride public.rides) RETURNS timestamptz LANGUAGE sql STABLE AS
 $$ SELECT COALESCE(p_ride.search_started_at,p_ride.created_at) $$;
CREATE OR REPLACE FUNCTION public._ride_support_from(p_ride public.rides) RETURNS timestamptz LANGUAGE sql STABLE AS
 $$ SELECT p_ride.scheduled_at-interval '140 minutes' $$;
CREATE FUNCTION public._driver_cancellation_assess(public.rides,text,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION public._driver_cancellation_record(public.rides,text,uuid,jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE cron.job(jobname text PRIMARY KEY,schedule text,command text);
CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO cron.job VALUES($1,$2,$3) ON CONFLICT(jobname) DO UPDATE SET command=excluded.command,schedule=excluded.schedule; RETURN 1; END $$;
CREATE TABLE net._http_response(id bigint,status_code integer,content text);
CREATE TABLE public.test_http_calls(id bigint GENERATED ALWAYS AS IDENTITY,label text,body jsonb);
CREATE OR REPLACE FUNCTION public.cron_http_post(p_job text,url text,headers jsonb,body jsonb) RETURNS bigint LANGUAGE sql AS
 $$ INSERT INTO public.test_http_calls(label,body) VALUES(p_job,body) RETURNING id $$;
CREATE FUNCTION net.http_post(url text,body jsonb DEFAULT '{}',params jsonb DEFAULT '{}',headers jsonb DEFAULT '{}',timeout_milliseconds integer DEFAULT 5000)
 RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.test_http_calls(label,body) VALUES('offer',body) RETURNING id $$;
CREATE OR REPLACE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'test-only'::text $$;
CREATE TABLE public.scheduled_ride_notices(ride_id uuid,kind text CHECK(kind IN ('late','canceled')),user_id uuid,title text,body text,
 created_at timestamptz DEFAULT now(),attempts smallint DEFAULT 0,request_id bigint,tried_at timestamptz,settled_at timestamptz,PRIMARY KEY(ride_id,kind));
ALTER TABLE public.scheduled_ride_notices ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.notifications(user_id uuid,type text,title text,body text,data jsonb);
CREATE OR REPLACE FUNCTION public._zone_fare_minimum(p_service text,p_mode text,p_pickup geography,p_dropoff geography)
 RETURNS TABLE(min_fare_cup integer,zone_id uuid) LANGUAGE sql STABLE AS $$
 SELECT (value #>> '{}')::integer,NULL::uuid FROM public.platform_config WHERE key='test_zone_min' $$;
CREATE FUNCTION public.test_inbox_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF current_setting('rehearsal.inbox_down',true)='1' THEN RAISE EXCEPTION 'inbox unavailable'; END IF; RETURN NEW; END $$;
CREATE TRIGGER test_inbox_failure BEFORE INSERT OR UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.test_inbox_failure();
-- Synthetic promotion/phone storage; the validator and cancellation rollback bodies are real.
CREATE TABLE public.feature_flags(key text PRIMARY KEY,value boolean NOT NULL DEFAULT false);
CREATE TABLE public.promotions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),code text,type text NOT NULL,
 discount_percent numeric,discount_fixed_cup integer,is_active boolean NOT NULL DEFAULT true,
 valid_from timestamptz NOT NULL DEFAULT now()-interval '1 day',valid_until timestamptz,
 max_uses integer,current_uses integer NOT NULL DEFAULT 0,first_ride_only boolean NOT NULL DEFAULT false,
 grant_only boolean NOT NULL DEFAULT false,CHECK(NOT grant_only OR NOT first_ride_only));
CREATE TABLE public.promotion_uses(promotion_id uuid REFERENCES public.promotions(id),user_id uuid,ride_id uuid,
 UNIQUE(promotion_id,user_id));
CREATE TABLE public.promotion_grants(promotion_id uuid,user_id uuid,source text);
CREATE TABLE public.reward_claims(user_id uuid,claim text,ride_id uuid,released_at timestamptz,PRIMARY KEY(user_id,claim));
CREATE TABLE public.test_reward_claim_calls(user_id uuid,claim text,ride_id uuid);
CREATE FUNCTION public._claim_reward(p_user uuid,p_claim text,p_ride uuid) RETURNS text LANGUAGE plpgsql AS $fn$
DECLARE claimed uuid;
BEGIN
 INSERT INTO public.test_reward_claim_calls VALUES(p_user,p_claim,p_ride);
 INSERT INTO public.reward_claims VALUES(p_user,p_claim,p_ride,NULL)
  ON CONFLICT(user_id,claim) DO UPDATE SET ride_id=excluded.ride_id,released_at=NULL
   WHERE reward_claims.released_at IS NOT NULL RETURNING ride_id INTO claimed;
 RETURN CASE WHEN claimed IS NOT NULL THEN 'claimed' ELSE 'taken' END;
END $fn$;
-- Source lookups are boundaries; the actual booking-source triggers run under the rider role.
CREATE FUNCTION public._my_signup_promotion_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT (value #>> '{}')::uuid FROM public.platform_config WHERE key='test_signup_promotion' $$;
CREATE FUNCTION public._my_granted_promotion_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT (value #>> '{}')::uuid FROM public.platform_config WHERE key='test_granted_promotion' $$;
CREATE TABLE public.admin_promo_audit_log(admin_user_id uuid,ride_id uuid,customer_id uuid,promo_code_id uuid,
 discount_amount_cup_supplied integer,estimated_fare_cup integer,notes text);
\ir live-bodies.sql
\ir dependencies.sql
DO $fn$ DECLARE r record; BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public._ride_service_change_error(public.rides,text,integer)','bafc6bf3b97e9611391aff9f3d64055f'),
  ('public._apply_ride_service_change(uuid,text,integer)','1f55ede644cc7283d130186e226957bd')
 ) expected(fn,hash) LOOP
  IF (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid=r.fn::regprocedure) IS DISTINCT FROM r.hash THEN
   RAISE EXCEPTION '00868 scaffold: unexpected service-change body %',r.fn;
  END IF;
 END LOOP;
END $fn$;
REVOKE ALL ON FUNCTION public._ride_people(public.rides),public._apply_ride_service_change(uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public._ride_people(public.rides),public._apply_ride_service_change(uuid,text,integer) TO service_role;
-- The grants of production, which 00821 checks.
REVOKE ALL ON FUNCTION public.notify_driver_new_offer() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.admin_assign_ride_to_driver(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_assign_ride_to_driver(uuid,uuid,text) TO authenticated,service_role;
\ir ../../migrations/00821_offer_push_discounted_fare.sql
\ir ../../migrations/00867_scheduled_weather_forecast.sql
-- Complete through 00831, without altering that production function in 00868 itself.
DO $p$ DECLARE d text; BEGIN
 d:=pg_get_functiondef('public.complete_ride_and_pay(uuid,uuid,integer,integer)'::regprocedure);
 EXECUTE replace(d,'  v_share_token := encode(gen_random_bytes(12), ''hex'');','  v_share_token := v_ride.share_token;  -- 00831: the link of the ride, or none');
END $p$;
ALTER TABLE public.corporate_accounts ADD COLUMN allowed_service_types text[] DEFAULT '{}';
ALTER TABLE public.rides ADD COLUMN shared_ride boolean DEFAULT false,ADD COLUMN shared_ride_seats_occupied integer,ADD COLUMN partner_place_id uuid;
CREATE TABLE public.partner_places(id uuid,discount_percent numeric,is_active boolean,valid_until timestamptz,location geography,radius_m numeric);
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
\ir promo.sql
DO $fn$ BEGIN
 IF (SELECT md5(replace(prosrc,chr(13),''))<>'8c459d806f7778f67a785d77b0e717ac' OR length(replace(prosrc,chr(13),''))<>10020
      FROM pg_proc WHERE oid='public.tg_rides_validate_promo_discount()'::regprocedure) THEN
  RAISE EXCEPTION '00868 scaffold: promotion validator is not the live 00861 body';
 END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_rides_validate_promo_discount() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tg_rides_validate_promo_discount() TO service_role;
\ir promotion-dependencies.sql
CREATE TRIGGER rides_signup_promo BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_signup_promo();
CREATE TRIGGER rides_promo_grant BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_promo_grant();
CREATE TRIGGER tg_rides_rollback_promo_on_cancel AFTER UPDATE ON public.rides FOR EACH ROW
 WHEN(NEW.status='canceled' AND OLD.status IS DISTINCT FROM 'canceled') EXECUTE FUNCTION public.tg_rides_rollback_promo_on_cancel();
CREATE TRIGGER rides_validate_promo_discount BEFORE INSERT OR UPDATE OF discount_amount_cup,shared_ride,corporate_account_id ON public.rides
 FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_promo_discount();
\ir corporate.sql
CREATE TRIGGER trg_corporate_ride_completion AFTER UPDATE ON public.rides FOR EACH ROW
 WHEN(NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.payment_method='corporate')
 EXECUTE FUNCTION public.handle_corporate_ride_completion();
CREATE TRIGGER trg_corporate_check BEFORE INSERT OR UPDATE OF estimated_fare_trc ON public.rides
 FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate();
CREATE FUNCTION public.test_support_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
  IF current_setting('rehearsal.assignment_guard',true)='race' THEN
   RAISE unique_violation USING MESSAGE='rides_one_active_per_driver';
  ELSIF current_setting('rehearsal.assignment_guard',true)='suppressed' THEN RETURN NULL;
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER test_support_assignment_guard BEFORE UPDATE OF driver_id ON public.rides FOR EACH ROW EXECUTE FUNCTION public.test_support_assignment_guard();
CREATE FUNCTION public.test_support_offer_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 IF current_setting('rehearsal.offer_guard',true)='withdrawn' THEN NEW.withdrawn_at:=now(); END IF;
 IF current_setting('rehearsal.offer_guard',true)='suppressed' THEN RETURN NULL; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER test_support_offer_guard BEFORE INSERT OR UPDATE ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION public.test_support_offer_guard();
CREATE TRIGGER trg_notify_driver_new_offer AFTER INSERT ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION public.notify_driver_new_offer();
-- Dispatch is deliberately a boundary probe: it observes the final persisted price and writes a real
-- offer, whose real notify_driver_new_offer trigger sends the push. 00868 does not change dispatch.
CREATE TABLE public.test_dispatch(ride_id uuid,fare integer);
CREATE FUNCTION public.dispatch_ride(p_id uuid,p_radius integer DEFAULT 5000) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN
 INSERT INTO public.test_dispatch SELECT id,estimated_fare_cup FROM public.rides WHERE id=p_id;
 INSERT INTO public.ride_offers(ride_id,driver_profile_id) VALUES(p_id,'d0000000-0000-4000-8000-000000000001');
 RETURN '{"success":true}'::jsonb; END $$;
REVOKE ALL ON FUNCTION public.activate_scheduled_rides(),public.notify_scheduled_ride_riders(),public.notify_driver_new_offer() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.cancel_ride(uuid,text),public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz),
 public.cancel_scheduled_ride(uuid,text),public.admin_offer_ride_to_driver(uuid,uuid),public.admin_assign_ride_to_driver(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cancel_ride(uuid,text),public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz),
 public.cancel_scheduled_ride(uuid,text),public.admin_offer_ride_to_driver(uuid,uuid),public.admin_assign_ride_to_driver(uuid,uuid,text) TO authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated,service_role;
REVOKE ALL ON public.weather_forecast_slots,public.weather_forecast_history,public.weather_surge_history FROM anon,authenticated;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated,service_role;
INSERT INTO public.platform_config VALUES('scheduled_search_lead_min','20'),('weather_surge_multiplier','1'),('test_fx','1000');
SET check_function_bodies=on;
-- Booked before the migration, with the rain of that moment inside its price.
INSERT INTO public.rides(id,customer_id,service_type,pickup_location,dropoff_location,estimated_distance_m,estimated_duration_s,
  estimated_fare_cup,estimated_fare_trc,surge_multiplier,is_scheduled,scheduled_at,exchange_rate_usd_cup)
 VALUES('e0000000-0000-4000-8000-000000000868','a0000000-0000-4000-8000-000000000002','moto_standard','POINT(-82.3597 23.1352)','POINT(-82.3830 23.1415)',3200,700,
  3400,3400,1.7,true,now()+interval '2 days',1000);
RESET SESSION AUTHORIZATION;
