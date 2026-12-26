-- Scaffold of the rehearsal of 00816: what it takes to request, accept, assign, change the stops of and
-- charge a ride, with production's bodies (live-bodies.sql, byte for byte). The tables carry only the
-- columns those bodies use, with production's types and defaults; the functions they call that 00816
-- does not touch are stubs.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS postgis;
-- complete_ride_and_pay makes the share token with pgcrypto's gen_random_bytes, from schema extensions.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO postgres, anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.payment_method AS ENUM ('tricicoin', 'cash', 'mixed', 'stripe', 'tropipay', 'corporate');
CREATE TYPE public.pricing_snapshot_type AS ENUM ('estimate', 'final');
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue',
  'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');

CREATE TABLE public.users (id uuid PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT true,
  last_heartbeat_at timestamptz DEFAULT now(),
  custom_per_km_rate_cup integer,
  total_rides_completed integer NOT NULL DEFAULT 0
);

CREATE TABLE public.service_type_configs (
  slug text PRIMARY KEY,
  is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL,
  per_km_rate_cup integer NOT NULL,
  per_minute_rate_cup integer NOT NULL,
  min_fare_cup integer NOT NULL,
  max_passengers integer NOT NULL DEFAULT 2
);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  driver_id uuid,
  service_type text NOT NULL REFERENCES public.service_type_configs(slug) ON UPDATE CASCADE ON DELETE RESTRICT,
  status public.ride_status NOT NULL DEFAULT 'searching',
  payment_method public.payment_method NOT NULL DEFAULT 'cash',
  pickup_location geography NOT NULL,
  pickup_address text NOT NULL DEFAULT 'A',
  dropoff_location geography NOT NULL,
  dropoff_address text NOT NULL DEFAULT 'B',
  ride_mode text NOT NULL DEFAULT 'passenger',
  passenger_count integer NOT NULL DEFAULT 1,
  estimated_fare_cup integer NOT NULL DEFAULT 0,
  estimated_fare_trc integer,
  estimated_distance_m integer NOT NULL DEFAULT 0,
  estimated_duration_s integer NOT NULL DEFAULT 0,
  actual_distance_m integer,
  actual_duration_s integer,
  reported_distance_m integer,
  final_fare_cup integer,
  final_fare_trc integer,
  exchange_rate_usd_cup numeric,
  scheduled_at timestamptz,
  is_scheduled boolean NOT NULL DEFAULT false,
  scheduled_notified boolean DEFAULT false,
  requester_rides_along boolean NOT NULL DEFAULT true,
  accepted_at timestamptz,
  driver_arrived_at timestamptz,
  pickup_at timestamptz,
  arrived_at_destination_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  driver_custom_rate_cup integer,
  surge_multiplier numeric NOT NULL DEFAULT 1.0,
  discount_amount_cup integer NOT NULL DEFAULT 0,
  shared_ride_discount_cup integer NOT NULL DEFAULT 0,
  partner_discount_cup integer NOT NULL DEFAULT 0,
  promo_code_id uuid,
  fare_raise_cup integer NOT NULL DEFAULT 0,
  wait_time_charge_cup integer NOT NULL DEFAULT 0,
  insurance_selected boolean NOT NULL DEFAULT false,
  insurance_premium_cup integer NOT NULL DEFAULT 0,
  corporate_account_id uuid,
  is_split boolean DEFAULT false,
  wallet_ratio numeric DEFAULT 0,
  wallet_amount_cup integer DEFAULT 0,
  cash_amount_cup integer DEFAULT 0,
  excess_distance_uncharged_m integer NOT NULL DEFAULT 0,
  share_token text,
  payment_status text NOT NULL DEFAULT 'not_applicable'
);

CREATE TABLE public.ride_waypoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sort_order integer NOT NULL,
  location geography NOT NULL,
  address text NOT NULL DEFAULT 'stop',
  arrived_at timestamptz
);

CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL,
  driver_profile_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL,
  responded_at timestamptz
);

CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL,
  snapshot_type public.pricing_snapshot_type NOT NULL,
  base_fare integer NOT NULL,
  per_km_rate integer NOT NULL,
  per_minute_rate integer NOT NULL,
  distance_m integer NOT NULL,
  duration_s integer NOT NULL,
  surge_multiplier numeric NOT NULL DEFAULT 1.00,
  subtotal integer NOT NULL,
  commission_rate numeric NOT NULL DEFAULT 0.150,
  commission_amount integer NOT NULL DEFAULT 0,
  total integer NOT NULL,
  pricing_rule_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  exchange_rate_usd_cup numeric,
  total_trc integer,
  min_fare integer,
  corporate_commission_rate numeric,
  default_commission_rate_snapshot numeric,
  pre_waypoints_total integer,
  zone_min_fare integer,
  pricing_zone_id uuid
);

CREATE TABLE public.pricing_rules (id uuid PRIMARY KEY, service_type text, is_active boolean, base_fare_cup integer,
  per_km_rate_cup integer, per_minute_rate_cup integer, min_fare_cup integer, time_window_start time,
  time_window_end time, day_of_week integer[], derived_from uuid);
CREATE TABLE public.pricing_experiments (service_type text, status text, variant_a_multiplier numeric, variant_b_multiplier numeric);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric, is_fleet_owner boolean);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid);
CREATE TABLE public.fleet_members (fleet_id uuid, driver_id uuid, status text);
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);
CREATE TABLE public.admin_actions (admin_id uuid, action text, target_type text, target_id text, old_values jsonb,
  new_values jsonb, reason text);
CREATE TABLE public.ride_splits (id uuid PRIMARY KEY, ride_id uuid, user_id uuid, share_pct numeric, accepted_at timestamptz,
  created_at timestamptz DEFAULT now(), amount_trc integer, payment_status text, paid_at timestamptz);
CREATE TABLE public.validation_events (driver_id uuid, event_type text, ride_id uuid, properties jsonb);
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0,
  held_balance integer NOT NULL DEFAULT 0,
  UNIQUE (user_id, account_type)
);
CREATE TABLE public.ledger_transactions (id uuid PRIMARY KEY, idempotency_key text UNIQUE, type text, status text,
  reference_type text, reference_id uuid, description text, created_by uuid);
CREATE TABLE public.ledger_entries (transaction_id uuid, account_id uuid, amount integer, balance_after integer);

-- ── What the live bodies call and 00816 does not touch ──────
-- One member of support: user ...0009.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT auth.uid() IS NOT DISTINCT FROM 'a0000000-0000-4000-8000-000000000009'::uuid $$;
CREATE FUNCTION public._ops_acting_on(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._ops_allow(p_ids uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public._assist_claim_or_refuse(p_ride uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ride_search_open(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._ride_support_from(p_ride public.rides) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT now() $$;
CREATE FUNCTION public._rider_has_other_active_ride(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._driver_can_serve_ride(p_driver uuid, p_service text, p_cargo boolean) RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._ride_refused_by_mode(p_ride public.rides, p_driver uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_driver uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._users_blocked(p_a uuid, p_b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT p_default $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
CREATE FUNCTION public.cron_http_post(p_job text, url text, headers jsonb, body jsonb) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc text, p_caller uuid, p_target uuid, p_outcome text, p_meta jsonb) RETURNS void
  LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'UTC'::text $$;
CREATE FUNCTION public._zone_fare_floor_enforced() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._zone_fare_minimum(p_service text, p_mode text, p_pickup geography, p_dropoff geography)
  RETURNS TABLE(min_fare_cup integer, zone_id uuid) LANGUAGE sql STABLE AS $$ SELECT NULL::integer, NULL::uuid WHERE false $$;
CREATE FUNCTION public.get_moto_deportiva_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT jsonb_build_object('status', CASE WHEN s.is_active THEN 'available' ELSE 'off' END)
   FROM public.service_type_configs s WHERE s.slug = 'moto_deportiva' $$;
CREATE FUNCTION public.compute_ride_trail_distance_m(p_ride_id uuid, p_since timestamptz) RETURNS integer
  LANGUAGE sql STABLE AS $$ SELECT NULL::integer $$;
CREATE FUNCTION public._ride_real_duration_s(p_ride_id uuid, p_pickup_at timestamptz, p_completed_at timestamptz)
  RETURNS integer LANGUAGE sql STABLE AS $$ SELECT extract(epoch FROM p_completed_at - p_pickup_at)::integer $$;
CREATE FUNCTION public.get_weather_surge() RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT 1.0 $$;
CREATE FUNCTION public.get_current_exchange_rate() RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT 500.0 $$;
CREATE FUNCTION public.cup_to_trc_centavos(p_cup_pesos numeric, p_exchange_rate numeric) RETURNS integer
  LANGUAGE sql IMMUTABLE AS $$ SELECT round(p_cup_pesos)::integer $$;
CREATE FUNCTION public.calculate_wait_charge(p_ride_id uuid, OUT charge_cup integer, OUT minutes integer)
  LANGUAGE sql AS $$ SELECT 0, 0 $$;
CREATE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type public.wallet_account_type DEFAULT 'customer_cash')
  RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
  IF v_id IS NULL THEN
    INSERT INTO public.wallet_accounts (user_id, account_type) VALUES (p_user_id, p_type) RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

\ir live-bodies.sql

-- Production's grants.
REVOKE ALL ON FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer),
  public.accept_ride_v2(uuid, uuid), public.admin_assign_ride_to_driver(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer),
  public.accept_ride_v2(uuid, uuid), public.admin_assign_ride_to_driver(uuid, uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._waypoint_pricing(uuid, double precision, double precision),
  public._write_ride_estimate_snapshot(public.rides, boolean), public.recalc_ride_estimate_with_waypoints(uuid),
  public._ride_service_change_error(public.rides, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._waypoint_pricing(uuid, double precision, double precision),
  public._write_ride_estimate_snapshot(public.rides, boolean), public.recalc_ride_estimate_with_waypoints(uuid),
  public._ride_service_change_error(public.rides, text, integer) TO service_role;

-- Production's triggers, with their names (BEFORE triggers fire in name order).
CREATE TRIGGER rides_moto_deportiva_guard BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_moto_deportiva_guard();
CREATE TRIGGER trg_rides_validate_estimated_fare BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_estimated_fare();
CREATE TRIGGER rides_create_estimate_snapshot AFTER INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_create_estimate_snapshot();
CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR DELETE OR UPDATE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;

INSERT INTO public.service_type_configs VALUES
  ('moto_standard',  true, 300, 120, 10, 580, 1),
  ('auto_standard',  true, 600, 300, 20, 1450, 4),
  ('moto_deportiva', true, 300, 120, 10, 380, 1);
INSERT INTO public.platform_config VALUES ('commission_rate', '0.15');
-- The driver (user ...0001, profile d...0001), the rider (...0002), support (...0009).
INSERT INTO public.users (id) VALUES ('a0000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000002'), ('a0000000-0000-4000-8000-000000000009');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001');
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'tricicoin', 100000);

RESET ROLE;

DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('complete_ride_and_pay',               '3a76958e01d3e525521733bebdd79a2c'),
    ('accept_ride_v2',                      'e40e452424b7a8d8118bda121256c169'),
    ('admin_assign_ride_to_driver',         '71499ed45801a9d1fa7f3140ef9b4691'),
    ('_waypoint_pricing',                   '4f31a24cb67d82b2e8dd240eb45f5501'),
    ('_write_ride_estimate_snapshot',       '905f31df5ec0eaab9024d9dda088d407'),
    ('recalc_ride_estimate_with_waypoints', '07dc4362dd5d8dff434bd950b9c8e67f'),
    ('tg_recalc_fare_on_waypoint_change',   'dee7178bdff433ee931ba8bcc90b45fb'),
    ('tg_rides_create_estimate_snapshot',   'cf0cdf9863bc96a4422e96f4006eab74'),
    ('tg_rides_validate_estimated_fare',    'dd6175282efbc6d805c19a77cedba82b'),
    ('tg_rides_moto_deportiva_guard',       '2f812a853fcae15d16173825f81c771c'),
    ('_ride_service_change_error',          'f0a582bb615ed4c710e4973b7455a419'),
    ('driver_can_afford_commission',        'cc0dde026b1e9262afbda4bde8f79723'),
    ('enforce_one_active_ride_per_customer', 'cf49ca7b9c868bcab4dd5dbcf901216e')
  ) AS e(name, want)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: not the production body: %', v_bad;
  END IF;
END
$same$;
