-- Scaffold of the rehearsal of 00861 (a triciclo takes up to 6 people): what offers, assigns, moves and
-- gives back a ride, with production's bodies (live-bodies.sql, byte for byte) and production's columns.
-- What those bodies call and 00861 does not touch are stubs.
SET client_min_messages = warning;

DO $roles$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO postgres, anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.incident_severity AS ENUM ('low', 'medium', 'high', 'critical');
CREATE TYPE public.payment_method AS ENUM ('tricicoin', 'cash', 'mixed', 'stripe', 'tropipay', 'corporate');
CREATE TYPE public.pricing_snapshot_type AS ENUM ('estimate', 'final');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.user_level AS ENUM ('bronce', 'plata', 'oro', 'platino', 'diamante');
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue', 'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');

CREATE TABLE public.customer_profiles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  default_payment_method payment_method DEFAULT 'cash'::payment_method NOT NULL,
  saved_locations jsonb DEFAULT '[]'::jsonb NOT NULL,
  emergency_contact jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  ride_preferences jsonb DEFAULT '{}'::jsonb,
  rating_avg numeric(3,2) DEFAULT 5.00 NOT NULL
);
CREATE TABLE public.dead_driver_releases (
  ride_id uuid NOT NULL,
  driver_profile_id uuid NOT NULL,
  accepted_at timestamp with time zone,
  driver_custom_rate_cup integer,
  proximity_pickup_notified_at timestamp with time zone,
  released_at timestamp with time zone DEFAULT now() NOT NULL,
  reclaimed_at timestamp with time zone
);
CREATE TABLE public.delivery_details (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  ride_id uuid NOT NULL,
  pickup_description text,
  dropoff_description text,
  package_type text,
  estimated_weight text,
  recipient_phone text,
  recipient_name text,
  delivery_photo_url text,
  notes text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  package_description text,
  estimated_weight_kg numeric(6,2),
  special_instructions text,
  package_category text,
  package_length_cm integer,
  package_width_cm integer,
  package_height_cm integer,
  client_accompanies boolean DEFAULT false,
  delivery_vehicle_type text,
  pickup_photo_url text,
  delivery_otp text,
  delivery_otp_validated_at timestamp with time zone
);
CREATE TABLE public.driver_profiles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  status driver_status DEFAULT 'pending_verification'::driver_status NOT NULL,
  is_online boolean DEFAULT false NOT NULL,
  current_location geography(Point,4326),
  current_heading numeric,
  rating_avg numeric(3,2) DEFAULT 5.00 NOT NULL,
  total_rides integer DEFAULT 0 NOT NULL,
  total_rides_completed integer DEFAULT 0 NOT NULL,
  zone_id uuid,
  approved_at timestamp with time zone,
  suspended_at timestamp with time zone,
  suspended_reason text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  is_financially_eligible boolean DEFAULT true,
  negative_balance_since timestamp with time zone,
  match_score numeric DEFAULT 50.0,
  acceptance_rate numeric DEFAULT 100.0,
  total_rides_offered integer DEFAULT 0,
  custom_per_km_rate_cup integer,
  city_id uuid,
  is_on_break boolean DEFAULT false NOT NULL,
  last_heartbeat_at timestamp with time zone DEFAULT now(),
  identity_number text,
  address text,
  province text,
  municipality text,
  has_criminal_record boolean DEFAULT false,
  criminal_record_details text,
  auto_accept_enabled boolean DEFAULT false,
  grace_trips_remaining integer DEFAULT 0,
  quota_blocked boolean DEFAULT false,
  preferences jsonb DEFAULT '{}'::jsonb NOT NULL,
  terms_accepted_at timestamp with time zone,
  auto_offline_at timestamp with time zone,
  cargo_only boolean DEFAULT false NOT NULL,
  signup_vehicle_type vehicle_type
);
CREATE TABLE public.driver_reactivation_pushes (
  driver_profile_id uuid NOT NULL,
  last_pushed_at timestamp with time zone DEFAULT now() NOT NULL,
  push_day date,
  pushes_today integer DEFAULT 0 NOT NULL,
  ignored_streak integer DEFAULT 0 NOT NULL
);
CREATE TABLE public.platform_config (
  key text NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.ride_offers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  ride_id uuid NOT NULL,
  driver_profile_id uuid NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  composite_score numeric,
  distance_m double precision,
  offered_at timestamp with time zone DEFAULT now() NOT NULL,
  expires_at timestamp with time zone NOT NULL,
  responded_at timestamp with time zone,
  vehicle_id uuid,
  withdrawn_at timestamp with time zone
);
CREATE TABLE public.rides (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  customer_id uuid NOT NULL,
  driver_id uuid,
  service_type text NOT NULL,
  status ride_status DEFAULT 'searching'::ride_status NOT NULL,
  payment_method payment_method DEFAULT 'cash'::payment_method NOT NULL,
  pickup_location geography(Point,4326) NOT NULL,
  pickup_address text NOT NULL,
  dropoff_location geography(Point,4326) NOT NULL,
  dropoff_address text NOT NULL,
  estimated_fare_cup integer DEFAULT 0 NOT NULL,
  estimated_distance_m integer DEFAULT 0 NOT NULL,
  estimated_duration_s integer DEFAULT 0 NOT NULL,
  final_fare_cup integer,
  actual_distance_m integer,
  actual_duration_s integer,
  scheduled_at timestamp with time zone,
  is_scheduled boolean DEFAULT false NOT NULL,
  accepted_at timestamp with time zone,
  driver_arrived_at timestamp with time zone,
  pickup_at timestamp with time zone,
  completed_at timestamp with time zone,
  canceled_at timestamp with time zone,
  canceled_by uuid,
  cancellation_reason text,
  share_token text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  promo_code_id uuid,
  discount_amount_cup integer DEFAULT 0 NOT NULL,
  surge_multiplier numeric DEFAULT 1.0 NOT NULL,
  tip_amount integer DEFAULT 0 NOT NULL,
  driver_custom_rate_cup integer,
  exchange_rate_usd_cup numeric,
  estimated_fare_trc integer,
  final_fare_trc integer,
  next_ride_id uuid,
  is_chained boolean DEFAULT false,
  scheduled_notified boolean DEFAULT false,
  city_id uuid,
  insurance_selected boolean DEFAULT false NOT NULL,
  insurance_premium_cup integer DEFAULT 0 NOT NULL,
  rider_preferences jsonb,
  corporate_account_id uuid,
  pickup_lat double precision,
  pickup_lng double precision,
  dropoff_lat double precision,
  dropoff_lng double precision,
  ride_mode text DEFAULT 'passenger'::text NOT NULL,
  estimated_duration_hours numeric(4,2),
  payment_status text DEFAULT 'not_applicable'::text NOT NULL,
  payment_intent_id uuid,
  cancellation_fee_cup numeric DEFAULT 0 NOT NULL,
  cancellation_fee_trc numeric DEFAULT 0 NOT NULL,
  passenger_count integer DEFAULT 1 NOT NULL,
  wait_time_seconds integer DEFAULT 0,
  wait_charge_cup numeric DEFAULT 0,
  is_split boolean DEFAULT false,
  arrived_at_destination_at timestamp with time zone,
  wallet_ratio numeric(3,2) DEFAULT 0,
  wallet_amount_cup integer DEFAULT 0,
  cash_amount_cup integer DEFAULT 0,
  dispatch_round integer DEFAULT 0 NOT NULL,
  last_dispatched_at timestamp with time zone,
  share_token_expires_at timestamp with time zone,
  wait_time_minutes integer DEFAULT 0 NOT NULL,
  wait_time_charge_cup integer DEFAULT 0 NOT NULL,
  proximity_pickup_notified_at timestamp with time zone,
  proximity_dropoff_notified_at timestamp with time zone,
  quota_deduction_amount integer DEFAULT 0,
  excess_distance_uncharged_m integer DEFAULT 0 NOT NULL,
  excess_distance_reason text,
  excess_distance_admin_reviewed boolean DEFAULT false NOT NULL,
  gps_override_requested_at timestamp with time zone,
  gps_override_confirmed_at timestamp with time zone,
  no_gps_validation boolean DEFAULT false NOT NULL,
  gps_check_distance_m integer,
  driver_gps_status text DEFAULT 'healthy' NOT NULL,
  driver_gps_unavailable_at timestamp with time zone,
  rider_gps_consent_at timestamp with time zone,
  delivery_recipient_notified_at timestamp with time zone,
  searching_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  shared_ride boolean DEFAULT false NOT NULL,
  shared_ride_seats_occupied integer,
  shared_ride_discount_cup integer DEFAULT 0 NOT NULL,
  cancellation_reason_code text,
  completed_far_from_pin boolean DEFAULT false NOT NULL,
  actual_dropoff_location geography(Point,4326),
  reported_distance_m integer,
  partner_place_id uuid,
  partner_discount_cup integer DEFAULT 0 NOT NULL,
  pickup_notes text,
  dropoff_notes text,
  finish_requested_at timestamp with time zone,
  finish_confirmed_at timestamp with time zone,
  finish_rejected_at timestamp with time zone,
  finished_via text,
  fare_raise_pct smallint DEFAULT 0 NOT NULL,
  fare_raise_cup integer DEFAULT 0 NOT NULL,
  fare_raised_at timestamp with time zone,
  vehicle_id uuid,
  version bigint DEFAULT 0 NOT NULL,
  requester_rides_along boolean DEFAULT true NOT NULL,
  passenger_name text,
  passenger_phone text,
  driver_redispatch_at timestamp with time zone,
  search_started_at timestamp with time zone
);
CREATE TABLE public.service_type_configs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  slug text NOT NULL,
  name_es text NOT NULL,
  name_en text NOT NULL,
  base_fare_cup integer NOT NULL,
  per_km_rate_cup integer NOT NULL,
  per_minute_rate_cup integer NOT NULL,
  min_fare_cup integer NOT NULL,
  max_passengers integer DEFAULT 2 NOT NULL,
  icon_name text DEFAULT 'car'::text NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  per_wait_minute_rate_cup integer DEFAULT 0 NOT NULL,
  free_wait_minutes integer DEFAULT 5 NOT NULL,
  base_fare_usd numeric,
  per_km_rate_usd numeric,
  per_minute_rate_usd numeric,
  min_fare_usd numeric,
  per_wait_minute_rate_usd numeric
);
CREATE TABLE public.vehicles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  driver_id uuid NOT NULL,
  type vehicle_type NOT NULL,
  make text NOT NULL,
  model text NOT NULL,
  year integer NOT NULL,
  color text NOT NULL,
  plate_number text NOT NULL,
  capacity integer DEFAULT 2 NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  photo_url text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  max_cargo_length_cm integer,
  max_cargo_width_cm integer,
  max_cargo_height_cm integer,
  accepted_cargo_categories text[] DEFAULT '{}'::text[],
  accepts_cargo boolean DEFAULT false,
  max_cargo_weight_kg numeric(8,2),
  review_status text DEFAULT 'pending'::text NOT NULL,
  reviewed_at timestamp with time zone,
  removed_at timestamp with time zone,
  has_plate boolean DEFAULT true NOT NULL,
  plate_key text,
  photo_required_since timestamp with time zone
);

ALTER TABLE public.rides ADD PRIMARY KEY (id);
ALTER TABLE public.driver_profiles ADD PRIMARY KEY (id);
ALTER TABLE public.platform_config ADD PRIMARY KEY (key);
ALTER TABLE public.service_type_configs ADD UNIQUE (slug);
ALTER TABLE public.ride_offers ADD UNIQUE (ride_id, driver_profile_id);
ALTER TABLE public.driver_reactivation_pushes ADD PRIMARY KEY (driver_profile_id);
CREATE UNIQUE INDEX vehicles_one_chosen_per_driver ON public.vehicles (driver_id) WHERE is_active;

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text, phone text, is_active boolean NOT NULL DEFAULT true,
  is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.cities (id uuid PRIMARY KEY, is_active boolean);
CREATE TABLE public.user_blocks (blocker_id uuid, blocked_id uuid);
CREATE TABLE public.moto_deportiva_pilots (driver_profile_id uuid PRIMARY KEY);
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric, is_fleet_owner boolean);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid);
CREATE TABLE public.fleet_members (fleet_id uuid, driver_id uuid, status text);
CREATE TABLE public.ride_splits (ride_id uuid);
CREATE TABLE public.ride_waypoints (ride_id uuid);
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);
CREATE TABLE public.wallet_accounts (user_id uuid, account_type public.wallet_account_type, balance integer, held_balance integer);
CREATE TABLE public.admin_actions (admin_id uuid, action text, target_type text, target_id text, old_values jsonb,
  new_values jsonb, reason text);
CREATE TABLE public.admin_promo_audit_log (admin_user_id uuid, ride_id uuid, customer_id uuid, promo_code_id uuid,
  discount_amount_cup_supplied integer, estimated_fare_cup integer, notes text);
CREATE TABLE public.ride_pricing_snapshots (ride_id uuid, snapshot_type public.pricing_snapshot_type, total integer);
CREATE TABLE public.partner_places (id uuid, discount_percent numeric, is_active boolean, valid_until timestamptz,
  location geography, radius_m integer);
CREATE TABLE public.promotions (id uuid);
CREATE TABLE public.promotion_grants (promotion_id uuid, user_id uuid);
CREATE TABLE public.promotion_uses (promotion_id uuid, user_id uuid, ride_id uuid);
CREATE TABLE public.reward_claims (claim text, ride_id uuid, released_at timestamptz);

-- One member of support: user ...0009.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT auth.uid() IS NOT DISTINCT FROM 'a0000000-0000-4000-8000-000000000009'::uuid $$;
CREATE FUNCTION public._ops_allow(p_ids uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public._assist_claim_or_refuse(p_ride uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ride_support_from(p_ride public.rides) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT now() $$;
CREATE FUNCTION public._rider_has_other_active_ride(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._driver_offers_paused(p_driver uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.driver_can_afford_commission(p_driver uuid, p_fare integer) RETURNS jsonb LANGUAGE sql STABLE AS
$$ SELECT '{"ok": true}'::jsonb $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'k'::text $$;
CREATE FUNCTION public.cron_http_post(p_job text, url text, headers jsonb, body jsonb) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc text, p_caller uuid, p_target uuid, p_outcome text, p_meta jsonb) RETURNS void
  LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'UTC'::text $$;
CREATE FUNCTION public._assign_push_body(p_ride public.rides) RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._zone_fare_floor_enforced() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._zone_fare_minimum(p_service text, p_mode text, p_pickup geography, p_dropoff geography)
  RETURNS TABLE(min_fare_cup integer, zone_id uuid) LANGUAGE sql STABLE AS $$ SELECT NULL::integer, NULL::uuid WHERE false $$;
CREATE FUNCTION public._vehicle_bay_detour_km(p_service text, p_pickup geography, p_dropoff geography) RETURNS numeric
  LANGUAGE sql STABLE AS $$ SELECT NULL::numeric $$;
CREATE FUNCTION public._claim_reward(p_user uuid, p_claim text, p_ride uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'claimed'::text $$;
CREATE FUNCTION public._write_ride_estimate_snapshot(p_ride public.rides, p_replace boolean) RETURNS void LANGUAGE sql AS
$$ INSERT INTO public.ride_pricing_snapshots VALUES (p_ride.id, 'estimate', p_ride.estimated_fare_cup) $$;

-- 00855: this company pays, or there is none.
CREATE FUNCTION public._refuse_unpaid_company_ride(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

\ir live-bodies.sql

-- Production's grants: only the owner and service_role, save the three of support.
DO $grants$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS fn, p.proname FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proowner = 'postgres'::regrole LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.fn);
  END LOOP;
END
$grants$;

CREATE TRIGGER rides_validate_promo_discount BEFORE INSERT OR UPDATE OF discount_amount_cup, shared_ride, service_type
  ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_promo_discount();
-- The triggers of production that lock the driver's profile, or read his mode and his vehicle.
CREATE TRIGGER rides_driver_mode_check BEFORE UPDATE OF driver_id ON public.rides FOR EACH ROW
  WHEN (NEW.driver_id IS NOT NULL AND NEW.driver_id IS DISTINCT FROM OLD.driver_id
        AND NEW.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'))
  EXECUTE FUNCTION public.tg_rides_driver_mode_check();
CREATE TRIGGER ride_offers_clear_withdrawn BEFORE UPDATE OF status ON public.ride_offers FOR EACH ROW
  WHEN (NEW.status = 'pending' AND OLD.status <> 'pending') EXECUTE FUNCTION public.tg_ride_offers_clear_withdrawn();
CREATE TRIGGER ride_offers_increment_offered AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_increment_offered();
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();
CREATE TRIGGER ride_offers_withdraw_check AFTER INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_withdraw_check();
CREATE TRIGGER trg_vehicles_client_guard BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_client_guard();

INSERT INTO public.service_type_configs (slug, name_es, name_en, base_fare_cup, per_km_rate_cup, per_minute_rate_cup,
  min_fare_cup, max_passengers) VALUES
  ('triciclo_basico', 'Triciclo', 'Tricycle', 300, 120, 10, 1250, 4),
  ('moto_standard', 'Moto', 'Motorcycle', 300, 120, 10, 580, 1),
  ('auto_standard', 'Auto', 'Car', 600, 300, 20, 1450, 4);
INSERT INTO public.platform_config (key, value) VALUES ('shared_ride_discount_per_seat_pct', '7'),
  ('dispatch_max_radius_m', '50000'), ('offer_ttl_seconds', '60'), ('low_rating_rider_dispatch_limit', '2');

RESET ROLE;

DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('get_platform_config_numeric', '13d2587037eca74854cf2394ba42a90c'),
    ('_vehicle_types_for_service', 'ad83eb63bb375786412e724ce12dc4a8'),
    ('_vehicle_serves_ride', 'fd1d451a191f074d12a0d0de0bc81f6c'),
    ('_driver_can_serve_ride', 'b6d3c997d5c13ed8dc52f8d6976be4fd'),
    ('_chosen_vehicle_carries', '06e76ec75df42b53d32502d2d8674fd6'),
    ('find_best_drivers', 'f4abe7a5cb6db92d05af35ce78b50afb'),
    ('dispatch_ride', 'e8e31b6d01bb285d9409b87ab7605f03'),
    ('_ride_service_change_error', '3bbad4cdc70c15000948f8a24fb77c60'),
    ('_apply_ride_service_change', '83823b82363e35d39a62718924f12f92'),
    ('notify_offline_drivers_for_searching_rides', '4cd079f1748e2e78648c2a8b4a64456b'),
    ('tg_rides_validate_promo_discount', 'e626d10bcd7dd003d981c59401eedf76'),
    ('admin_ride_assist_candidates', '69bb568907f4d677189358dfb000a92c'),
    ('admin_offer_ride_to_driver', 'bb359cab986b094fbc92888df330af6a'),
    ('admin_assign_ride_to_driver', '350bdb450f679d0a55b9d0fd172f6e6d'),
    ('_reclaim_released_ride', '5c4bb71b291c097363c24e24442f9e06'),
    ('accept_ride_v2', 'e99d4ae15154ade38ec905228cc012f3'),
    ('tg_vehicles_client_guard', '05bc35ed69424f439431505246c5e00e'),
    ('tg_rides_driver_mode_check', 'c752368decf3d7ab556ed1c9de06b0b0'),
    ('tg_ride_offers_withdraw_check', 'd3fe22cdbc0402fcadf53266bd71ff52'),
    ('tg_ride_offer_refresh_acceptance', '8e41f4bab75a8ca29c6a4c9b6b4a96cd'),
    ('tg_ride_offer_increment_offered', '34482879e7d798ba9c96c5c8ae67a993')
  ) AS e(name, want)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: not the production body: %', v_bad;
  END IF;
END
$same$;
