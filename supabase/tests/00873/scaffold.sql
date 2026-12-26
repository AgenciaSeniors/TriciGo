-- Scaffold of the rehearsal of migration 00873: the tables that its functions and the production bodies of
-- live-bodies.sql read, with what they call and is not under test reduced to the least. run.sh then loads
-- live-bodies.sql, triggers.sql and the real migration 00872. PostGIS is not needed: a point is a text and
-- two of them are near when they are equal.
SET client_min_messages = warning;

DO $roles$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END
$roles$;
ALTER ROLE service_role BYPASSRLS;
GRANT anon, authenticated, service_role TO postgres;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA cron AUTHORIZATION postgres;
CREATE SCHEMA net AUTHORIZATION postgres;
CREATE SCHEMA auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
-- Supabase's default privileges, so what keeps clients out is the migration's own REVOKE.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $f$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT COALESCE(current_setting('test.role', true), '') IN ('admin', 'super_admin') $f$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT COALESCE(current_setting('test.role', true), '') = 'super_admin' $f$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT COALESCE(current_setting('test.role', true), '') IN ('admin', 'super_admin', 'operator') $f$;
CREATE FUNCTION public._ops_acting_on(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;
-- Production's cuba_tz, unless the test says in which zone it is: that is how it is noon, or midnight, now.
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT COALESCE(NULLIF(current_setting('test.zone', true), ''),
    CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END) $f$;

CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text);
CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS $f$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (p_name, p_schedule, p_command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING jobid $f$;
CREATE FUNCTION cron.unschedule(p_name text) RETURNS boolean LANGUAGE sql AS $f$
  WITH gone AS (DELETE FROM cron.job WHERE jobname = p_name RETURNING 1) SELECT count(*) > 0 FROM gone $f$;
CREATE TABLE net._http_response (id bigint, status_code integer, content text);
CREATE TABLE public.test_pushes (id bigserial PRIMARY KEY, label text, body jsonb);
CREATE FUNCTION public.cron_http_post(p_job text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 30000)
RETURNS bigint LANGUAGE sql AS $f$ INSERT INTO public.test_pushes (label, body) VALUES (p_job, body) RETURNING id $f$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'the vault' $f$;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.payment_method AS ENUM ('cash', 'tricicoin', 'mixed', 'corporate', 'tropipay');
CREATE TYPE public.promotion_type AS ENUM ('percentage_discount', 'fixed_discount', 'bonus_credit');

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.platform_config (key, value) VALUES ('weather_surge_enabled', 'true'), ('weather_surge_multiplier', '1.0'), ('commission_rate', '0.15');
CREATE TABLE public.feature_flags (key text PRIMARY KEY, value boolean);
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, min_fare_cup integer, max_passengers integer);
INSERT INTO public.service_type_configs VALUES ('moto_standard', 580, 1), ('triciclo_basico', 1250, 4);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid, driver_id uuid,
  status public.ride_status NOT NULL DEFAULT 'searching',
  service_type text NOT NULL DEFAULT 'moto_standard',
  ride_mode text NOT NULL DEFAULT 'passenger',
  payment_method public.payment_method NOT NULL DEFAULT 'cash',
  pickup_location text NOT NULL DEFAULT 'home', dropoff_location text NOT NULL DEFAULT 'work',
  pickup_address text, dropoff_address text, pickup_notes text, dropoff_notes text,
  estimated_fare_cup integer NOT NULL, estimated_fare_trc integer, final_fare_cup integer, final_fare_trc integer,
  estimated_distance_m integer DEFAULT 5000, estimated_duration_s integer DEFAULT 900, actual_distance_m integer, actual_duration_s integer,
  cancellation_fee_cup integer, cancellation_fee_trc integer,
  surge_multiplier numeric NOT NULL DEFAULT 1, discount_amount_cup integer NOT NULL DEFAULT 0,
  promo_code_id uuid, partner_place_id uuid, partner_discount_cup integer NOT NULL DEFAULT 0,
  shared_ride boolean NOT NULL DEFAULT false, shared_ride_seats_occupied integer, shared_ride_discount_cup integer NOT NULL DEFAULT 0,
  insurance_selected boolean NOT NULL DEFAULT false, insurance_premium_cup integer NOT NULL DEFAULT 0,
  corporate_account_id uuid, driver_custom_rate_cup integer, wallet_ratio numeric, wait_time_charge_cup integer,
  fare_raise_pct smallint NOT NULL DEFAULT 0, fare_raise_cup integer NOT NULL DEFAULT 0,
  scheduled_at timestamptz, is_scheduled boolean NOT NULL DEFAULT false, scheduled_notified boolean NOT NULL DEFAULT false,
  search_started_at timestamptz, next_ride_id uuid, is_chained boolean, is_split boolean, share_token text, share_token_expires_at timestamptz,
  accepted_at timestamptz, driver_arrived_at timestamptz, pickup_at timestamptz, arrived_at_destination_at timestamptz,
  completed_at timestamptz, canceled_at timestamptz, cancellation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_all ON public.rides FOR ALL TO authenticated USING (customer_id = auth.uid());
CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE, snapshot_type text NOT NULL,
  surge_multiplier numeric NOT NULL DEFAULT 1, subtotal integer NOT NULL, total integer NOT NULL,
  commission_rate numeric NOT NULL DEFAULT 0.15, commission_amount integer NOT NULL, pre_waypoints_total integer, zone_min_fare integer, min_fare integer
);
CREATE TABLE public.ride_offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, status text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE public.ride_splits (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, user_id uuid);
CREATE TABLE public.wallet_accounts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, account_type text, balance integer NOT NULL, held_balance integer NOT NULL DEFAULT 0);
CREATE TABLE public.promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type public.promotion_type NOT NULL, discount_percent numeric, discount_fixed_cup integer,
  is_active boolean NOT NULL DEFAULT true, valid_from timestamptz NOT NULL DEFAULT now() - interval '30 days', valid_until timestamptz,
  first_ride_only boolean NOT NULL DEFAULT false, grant_only boolean NOT NULL DEFAULT false, current_uses integer NOT NULL DEFAULT 0, max_uses integer
);
CREATE TABLE public.promotion_grants (promotion_id uuid, user_id uuid);
CREATE TABLE public.promotion_uses (promotion_id uuid, user_id uuid, ride_id uuid);
CREATE TABLE public.reward_claims (claim text, ride_id uuid, released_at timestamptz);
CREATE FUNCTION public._claim_reward(p_user uuid, p_claim text, p_ride uuid DEFAULT NULL, p_referral uuid DEFAULT NULL) RETURNS text LANGUAGE sql AS $f$ SELECT 'claimed' $f$;
CREATE TABLE public.admin_promo_audit_log (admin_user_id uuid, ride_id uuid, customer_id uuid, promo_code_id uuid, discount_amount_cup_supplied integer, estimated_fare_cup integer, notes text);
CREATE TABLE public.partner_places (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location text, radius_m integer DEFAULT 100, discount_percent numeric, is_active boolean DEFAULT true, valid_until timestamptz);
CREATE FUNCTION public.st_dwithin(a text, b text, d integer) RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$ SELECT a = b $f$;
CREATE FUNCTION public.st_distance(a text, b text) RETURNS double precision LANGUAGE sql IMMUTABLE AS $f$ SELECT 0::double precision $f$;
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, status text, created_by uuid, per_ride_cap_trc integer, monthly_budget_trc integer, allowed_service_types text[], commission_percent numeric);
CREATE TABLE public.corporate_employees (corporate_account_id uuid, user_id uuid, is_active boolean);
CREATE TABLE public.corporate_rides (corporate_account_id uuid, fare_trc integer, created_at timestamptz);
-- The deliveries of the businesses (00840, 00847, 00848) cannot be booked for later: none here.
CREATE TABLE public.business_holds (ride_id uuid);
CREATE FUNCTION public._business_ride(p_ride_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;
CREATE FUNCTION public._business_pilot_enrolled(p_account_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $f$ SELECT false $f$;
CREATE TABLE public.trip_insurance_configs (service_type text, premium_pct numeric, min_premium_cup integer, is_active boolean);
CREATE TABLE public.rpc_attempt_log (id bigserial PRIMARY KEY, rpc_name text, caller_uid uuid, target_id uuid, outcome text, metadata jsonb, created_at timestamptz DEFAULT now());

-- As 00739 leaves them.
CREATE TABLE public.notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, type text NOT NULL, title text NOT NULL, body text NOT NULL, data jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.scheduled_ride_notices (
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE, kind text NOT NULL CHECK (kind IN ('late', 'canceled')),
  user_id uuid NOT NULL, title text NOT NULL, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  attempts smallint NOT NULL DEFAULT 0, request_id bigint, tried_at timestamptz, settled_at timestamptz, PRIMARY KEY (ride_id, kind));
RESET ROLE;
