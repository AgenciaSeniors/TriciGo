-- TG-65 builds on the real TG-64 bodies, never on the pre-00726 cancel RPC.
\ir ../00726/scaffold.sql
-- The connection owns this disposable database; the production-like owner must be able
-- to create the rehearsal and transport schemas without becoming a superuser.
DO $database_privilege$
BEGIN
  EXECUTE format('GRANT CREATE ON DATABASE %I TO postgres', current_database());
END $database_privilege$;
SET ROLE postgres;
\ir ../../migrations/00726_driver_cancellation_pause.sql

ALTER TABLE public.users ADD COLUMN is_active boolean DEFAULT true, ADD COLUMN phone text,
 ADD COLUMN push_token text, ADD COLUMN sms_notifications_enabled boolean DEFAULT false;
ALTER TABLE public.driver_profiles ADD COLUMN total_rides_offered integer DEFAULT 0,
 ADD COLUMN custom_per_km_rate_cup integer;
ALTER TABLE public.vehicles ADD COLUMN created_at timestamptz DEFAULT now(), ADD COLUMN make text,
 ADD COLUMN model text, ADD COLUMN color text, ADD COLUMN plate_number text;
ALTER TABLE public.service_type_configs ADD COLUMN base_fare_cup integer DEFAULT 100,
 ADD COLUMN per_km_rate_cup integer DEFAULT 100, ADD COLUMN per_minute_rate_cup integer DEFAULT 0,
 ADD COLUMN min_fare_cup integer DEFAULT 100;
INSERT INTO public.service_type_configs(slug) VALUES ('moto_standard');
ALTER TABLE public.rides ADD COLUMN estimated_fare_cup integer DEFAULT 1500,
 ADD COLUMN estimated_fare_trc integer DEFAULT 1500, ADD COLUMN wait_time_minutes integer DEFAULT 0, ADD COLUMN estimated_distance_m integer DEFAULT 4200,
 ADD COLUMN estimated_duration_s integer DEFAULT 900, ADD COLUMN discount_amount_cup integer DEFAULT 0,
 ADD COLUMN surge_multiplier numeric DEFAULT 1, ADD COLUMN wallet_ratio numeric DEFAULT 0.5,
 ADD COLUMN insurance_premium_cup integer DEFAULT 0, ADD COLUMN wait_time_charge_cup integer DEFAULT 0,
 ADD COLUMN ride_mode text DEFAULT 'passenger', ADD COLUMN payment_method text DEFAULT 'cash',
 ADD COLUMN corporate_account_id uuid, ADD COLUMN dispatch_round integer DEFAULT 0,
 ADD COLUMN searching_seen_at timestamptz, ADD COLUMN last_dispatched_at timestamptz,
 ADD COLUMN is_scheduled boolean DEFAULT false, ADD COLUMN scheduled_notified boolean DEFAULT false, ADD COLUMN scheduled_at timestamptz,
 ADD COLUMN driver_gps_status text DEFAULT 'healthy', ADD COLUMN driver_gps_unavailable_at timestamptz,
 ADD COLUMN gps_override_requested_at timestamptz, ADD COLUMN gps_override_confirmed_at timestamptz,
 ADD COLUMN gps_check_distance_m numeric, ADD COLUMN driver_custom_rate_cup integer,
 ADD COLUMN proximity_pickup_notified_at timestamptz, ADD COLUMN arrived_at_destination_at timestamptz,
 ADD COLUMN completed_at timestamptz, ADD COLUMN final_fare_cup integer, ADD COLUMN final_fare_trc integer,
 ADD COLUMN actual_distance_m integer, ADD COLUMN actual_duration_s integer,
 ADD COLUMN cancellation_fee_cup integer DEFAULT 0, ADD COLUMN cancellation_fee_trc integer DEFAULT 0,
 ADD COLUMN pickup_address text DEFAULT 'Synthetic pickup', ADD COLUMN dropoff_address text DEFAULT 'Synthetic destination',
 ADD COLUMN pickup_notes text, ADD COLUMN dropoff_notes text,
 ADD COLUMN finish_requested_at timestamptz, ADD COLUMN finish_confirmed_at timestamptz,
 ADD COLUMN finish_rejected_at timestamptz, ADD COLUMN finished_via text, ADD COLUMN vehicle_id uuid;
ALTER TABLE public.ride_offers ADD COLUMN vehicle_id uuid;
CREATE TABLE public.user_blocks(blocker_id uuid, blocked_id uuid);
CREATE TABLE public.delivery_details(ride_id uuid PRIMARY KEY, package_category text, estimated_weight_kg numeric,
 package_length_cm integer, package_width_cm integer, package_height_cm integer);
CREATE TABLE public.ride_disputes(ride_id uuid, opened_by uuid, status text);
CREATE TABLE public.dead_driver_releases(ride_id uuid, driver_profile_id uuid, released_at timestamptz DEFAULT now(),
 accepted_at timestamptz, driver_custom_rate_cup integer, proximity_pickup_notified_at timestamptz, reclaimed_at timestamptz);
CREATE TABLE public.ride_pricing_snapshots(ride_id uuid, phase text, snapshot jsonb);
ALTER TABLE public.ride_transitions ADD COLUMN actor_id uuid, ADD COLUMN actor_role public.user_role;
CREATE TABLE public.valid_transitions(from_status public.ride_status, to_status public.ride_status,
 allowed_roles public.user_role[], PRIMARY KEY(from_status,to_status));
-- Canonical FSM captured by the 00671 rehearsal. No permissive state stub.
INSERT INTO public.valid_transitions (from_status, to_status, allowed_roles) VALUES ('searching', 'accepted', '{driver,admin,super_admin}'), ('searching', 'canceled', '{customer,admin,super_admin}'), ('accepted', 'searching', '{admin,super_admin}'), ('accepted', 'driver_en_route', '{driver,admin,super_admin}'), ('accepted', 'arrived_at_pickup', '{admin,super_admin}'), ('accepted', 'canceled', '{customer,driver,admin,super_admin}'), ('driver_en_route', 'searching', '{admin,super_admin}'), ('driver_en_route', 'arrived_at_pickup', '{driver,admin,super_admin}'), ('driver_en_route', 'canceled', '{customer,driver,admin,super_admin}'), ('arrived_at_pickup', 'in_progress', '{driver,admin,super_admin}'), ('arrived_at_pickup', 'canceled', '{customer,driver,admin,super_admin}'), ('in_progress', 'arrived_at_destination', '{driver,admin,super_admin}'), ('in_progress', 'completed', '{driver,admin,super_admin}'), ('in_progress', 'canceled', '{admin,driver,customer,super_admin}'), ('in_progress', 'disputed', '{customer,driver,admin,super_admin}'), ('arrived_at_destination', 'completed', '{driver,admin,super_admin}'), ('arrived_at_destination', 'canceled', '{admin,super_admin}'), ('arrived_at_destination', 'disputed', '{customer,driver,admin,super_admin}'), ('completed', 'disputed', '{customer,driver,admin,super_admin}'), ('disputed', 'completed', '{admin,super_admin}');
CREATE SCHEMA rehearsal AUTHORIZATION postgres;
CREATE TABLE rehearsal.push(id bigint GENERATED ALWAYS AS IDENTITY, body jsonb, job text);
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'synthetic-test-transport'::text $$;
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}',
 timeout_milliseconds integer DEFAULT 30000) RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('rehearsal.push_fail',true) = '1' THEN RAISE EXCEPTION 'synthetic transport failure'; END IF;
 INSERT INTO rehearsal.push(body,job) VALUES(body,p_jobname); RETURN 1;
END $$;
CREATE FUNCTION public._ops_acting_on(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._vehicle_types_for_service(p_type text) RETURNS public.vehicle_type[] LANGUAGE sql AS $$ SELECT ARRAY['moto']::public.vehicle_type[] $$;
CREATE FUNCTION public.driver_can_afford_commission(p_id uuid,p_amount integer) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"can_afford":true,"ok":true}'::jsonb $$;
CREATE FUNCTION public._users_blocked(p_a uuid,p_b uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public._driver_can_serve_ride(p_id uuid,p_service text,p_cargo boolean) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public._assist_claim_or_refuse(p_ride_id uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ops_allow(p_ids uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE TABLE public.ride_service_proposals(ride_id uuid,status text,responded_at timestamptz);
CREATE SCHEMA net AUTHORIZATION postgres;
CREATE FUNCTION net.http_post(url text,body jsonb DEFAULT '{}',params jsonb DEFAULT '{}',headers jsonb DEFAULT '{}',timeout_milliseconds integer DEFAULT 1000)
 RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN INSERT INTO rehearsal.push(body,job) VALUES(body,CASE WHEN url LIKE '%send-sms' THEN 'sms' ELSE 'push' END); RETURN 1; END $$;
CREATE FUNCTION public.get_driver_user_id(p_driver_id uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT user_id FROM public.driver_profiles WHERE id=p_driver_id $$;
CREATE FUNCTION public.can_send_sms(p_user_id uuid,p_max_per_hour integer DEFAULT 5) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
\ir live-bodies.sql

CREATE TRIGGER trg_push_ride_status AFTER UPDATE OF status ON public.rides FOR EACH ROW
 WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.notify_ride_status_change();
CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides FOR EACH ROW
 WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.notify_ride_status_sms();
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
CREATE TRIGGER trg_enforce_ride_transition BEFORE UPDATE OF status ON public.rides FOR EACH ROW
 WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.enforce_ride_transition();
CREATE TRIGGER trg_enforce_ride_update_columns BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.enforce_ride_update_columns();
CREATE TRIGGER rides_finish_state_reset BEFORE UPDATE ON public.rides FOR EACH ROW
 WHEN (NEW.driver_id IS DISTINCT FROM OLD.driver_id) EXECUTE FUNCTION public.tg_rides_finish_state_reset();
CREATE TRIGGER rides_set_vehicle BEFORE INSERT OR UPDATE OF driver_id,vehicle_id ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_set_vehicle();
CREATE TRIGGER ride_offers_increment_offered AFTER INSERT ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_increment_offered();
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();
REVOKE ALL ON FUNCTION public.dispatch_ride(uuid,integer),public._reclaim_released_ride(uuid),
 public._reopen_ride_offers(uuid,uuid),public._support_ride_push(text,uuid,uuid,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_ride(uuid,integer),public._reclaim_released_ride(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.accept_ride_v2(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.accept_ride_v2(uuid,uuid) TO authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.rides TO authenticated;
GRANT SELECT ON public.driver_profiles,public.ride_offers TO authenticated;
RESET ROLE;

-- The real offer/reoffer and reassurance triggers; only net.http_post is a sink.
SET ROLE postgres;
CREATE TRIGGER trg_notify_driver_new_offer AFTER INSERT ON public.ride_offers FOR EACH ROW EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER trg_notify_driver_reoffer AFTER UPDATE OF status ON public.ride_offers FOR EACH ROW
 WHEN (OLD.status='expired' AND NEW.status='pending') EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER trg_notify_dispatch_retry AFTER UPDATE OF dispatch_round ON public.rides FOR EACH ROW EXECUTE FUNCTION public.notify_dispatch_retry();
-- The lock barrier is SECURITY DEFINER under the cluster superuser so pg_stat_activity exposes
-- the other connection's wait state, even when the application role is non-superuser postgres.
RESET ROLE;
CREATE FUNCTION rehearsal.wait_for(p_application text,p_wait text DEFAULT 'Lock') RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 FOR i IN 1..200 LOOP
  PERFORM pg_stat_clear_snapshot();
  IF EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
    AND application_name=p_application AND (wait_event_type=p_wait OR wait_event=p_wait)) THEN RETURN true; END IF;
  PERFORM pg_sleep(0.05);
 END LOOP;
 RETURN false;
END $$;
GRANT EXECUTE ON FUNCTION rehearsal.wait_for(text,text) TO postgres;

SET ROLE postgres;
CREATE TABLE rehearsal.original_function_contract AS
 SELECT i.signature,p.proowner,p.proacl,p.prosecdef,p.proconfig,p.pronargdefaults
 FROM rehearsal.body_inventory i JOIN pg_proc p ON p.oid=to_regprocedure(i.signature)
 WHERE i.starting_md5 IS NOT NULL;
RESET ROLE;
