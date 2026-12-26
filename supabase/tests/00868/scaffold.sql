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
 ADD COLUMN IF NOT EXISTS proximity_pickup_notified_at timestamptz;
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
CREATE TRIGGER test_inbox_failure BEFORE INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.test_inbox_failure();
\ir live-bodies.sql
\ir dependencies.sql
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
CREATE TRIGGER rides_validate_promo_discount BEFORE INSERT OR UPDATE OF discount_amount_cup,shared_ride,corporate_account_id ON public.rides
 FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_promo_discount();
\ir corporate.sql
CREATE TRIGGER trg_corporate_ride_completion AFTER UPDATE ON public.rides FOR EACH ROW
 WHEN(NEW.status='completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.payment_method='corporate')
 EXECUTE FUNCTION public.handle_corporate_ride_completion();
CREATE TRIGGER trg_corporate_check BEFORE INSERT OR UPDATE OF estimated_fare_trc ON public.rides
 FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate();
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
REVOKE ALL ON public.weather_forecast_slots FROM anon,authenticated;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated,service_role;
INSERT INTO public.platform_config VALUES('scheduled_search_lead_min','20'),('weather_surge_multiplier','1'),('test_fx','1000');
SET check_function_bodies=on;
RESET SESSION AUTHORIZATION;
