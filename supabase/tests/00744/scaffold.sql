-- Scaffold of the rehearsal of 00744 (TG-82): what complete_ride_and_pay reads and writes to complete a
-- cash, TriciCoin or company ride, with its live body and tg_rides_validate_actuals' (live-bodies.sql,
-- byte for byte from production on 2026-12-10). The tables carry only the columns those bodies use;
-- the functions they call that 00744 does not touch are stubs.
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
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'driver_hold', 'platform_revenue',
  'platform_promotions', 'corporate_cash', 'driver_quota', 'tricicoin', 'platform_fx_reserve');

CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  total_rides_completed integer NOT NULL DEFAULT 0
);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL,
  driver_id uuid,
  status public.ride_status NOT NULL DEFAULT 'searching',
  service_type text NOT NULL DEFAULT 'moto_standard',
  payment_method public.payment_method NOT NULL DEFAULT 'cash',
  estimated_fare_cup integer NOT NULL DEFAULT 0,
  estimated_distance_m integer NOT NULL DEFAULT 0,
  estimated_duration_s integer NOT NULL DEFAULT 0,
  actual_distance_m integer,
  actual_duration_s integer,
  reported_distance_m integer,
  final_fare_cup integer,
  final_fare_trc integer,
  exchange_rate_usd_cup numeric,
  accepted_at timestamptz,
  driver_arrived_at timestamptz,
  pickup_at timestamptz,
  arrived_at_destination_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  driver_custom_rate_cup integer,
  surge_multiplier numeric,
  discount_amount_cup integer NOT NULL DEFAULT 0,
  shared_ride_discount_cup integer,
  partner_discount_cup integer,
  promo_code_id uuid,
  wait_time_charge_cup integer NOT NULL DEFAULT 0,
  insurance_selected boolean NOT NULL DEFAULT false,
  insurance_premium_cup integer NOT NULL DEFAULT 0,
  corporate_account_id uuid,
  is_split boolean NOT NULL DEFAULT false,
  wallet_ratio numeric,
  wallet_amount_cup integer,
  cash_amount_cup integer,
  excess_distance_uncharged_m integer NOT NULL DEFAULT 0,
  share_token text,
  payment_status text
);

CREATE TABLE public.ride_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL,
  from_status public.ride_status,
  to_status public.ride_status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.service_type_configs (
  slug text PRIMARY KEY,
  is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL,
  per_km_rate_cup integer NOT NULL,
  per_minute_rate_cup integer NOT NULL,
  min_fare_cup integer NOT NULL
);

CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL,
  snapshot_type text NOT NULL,
  base_fare integer,
  per_km_rate integer,
  per_minute_rate integer,
  distance_m integer NOT NULL,
  duration_s integer NOT NULL,
  surge_multiplier numeric,
  subtotal integer,
  commission_rate numeric,
  commission_amount integer,
  total integer,
  pricing_rule_id uuid,
  exchange_rate_usd_cup numeric,
  total_trc integer,
  min_fare integer,
  corporate_commission_rate numeric,
  default_commission_rate_snapshot numeric,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric);
CREATE TABLE public.ride_splits (id uuid PRIMARY KEY, ride_id uuid, user_id uuid, share_pct numeric, accepted_at timestamptz,
  created_at timestamptz DEFAULT now(), amount_trc integer, payment_status text, paid_at timestamptz);
CREATE TABLE public.validation_events (driver_id uuid, event_type text, ride_id uuid, properties jsonb);
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_type public.wallet_account_type NOT NULL,
  balance integer NOT NULL DEFAULT 0,
  UNIQUE (user_id, account_type)
);
CREATE TABLE public.ledger_transactions (id uuid PRIMARY KEY, idempotency_key text UNIQUE, type text, status text,
  reference_type text, reference_id uuid, description text, created_by uuid);
CREATE TABLE public.ledger_entries (transaction_id uuid, account_id uuid, amount integer, balance_after integer);

-- The functions complete_ride_and_pay calls that 00744 does not touch.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._ops_acting_on(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.compute_ride_trail_distance_m(p_ride_id uuid, p_since timestamptz) RETURNS integer
  LANGUAGE sql STABLE AS $$ SELECT NULL::integer $$;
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

-- As in production (00517/00630 era grants): clients other than authenticated cannot complete a ride.
REVOKE ALL ON FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer) TO authenticated, service_role;

CREATE TRIGGER trg_rides_validate_actuals BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_actuals();

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;

INSERT INTO public.service_type_configs VALUES ('moto_standard', true, 300, 120, 10, 580);
INSERT INTO public.platform_config VALUES ('commission_rate', '0.15');

RESET ROLE;

DO $same$
BEGIN
  IF (SELECT md5(prosrc) || '/' || length(prosrc) FROM pg_proc
      WHERE oid = 'public.complete_ride_and_pay(uuid,uuid,integer,integer)'::regprocedure)
     IS DISTINCT FROM '40bdf6f4b152c317d4b0f199f3115d94/31443' THEN
    RAISE EXCEPTION 'scaffold: complete_ride_and_pay is not the production body';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_rides_validate_actuals()'::regprocedure)
     IS DISTINCT FROM '801600c034effe8a139944be5c4ec82a' THEN
    RAISE EXCEPTION 'scaffold: tg_rides_validate_actuals is not the production body';
  END IF;
END
$same$;

-- ── Rides completed before 00744, as production has them ────
-- The driver (user ...0001, profile d...0001) and the rider (...0002).
SET ROLE postgres;
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001');
-- h1 "Ya terminé el viaje": the estimate (1920 s) stored, 889 s from the pickup to the completion.
-- h2 the app, a phone an hour ahead: 4677 s stored; the driver marked the arrival 1093 s after the
--    pickup and the ride was charged 34 s later.
-- h3 disputed after it was completed: 300 s stored, 600 s from the pickup to the completion.
-- h4 with insurance: left as it is, whatever it stores.
-- h5 canceled after the pickup: no completion, nothing to measure.
-- h6 completed with no pickup time: the estimate stored, the server cannot know the duration.
-- h7 an arrival recorded before the pickup does not count: 700 s from the pickup to the completion.
INSERT INTO public.rides (id, customer_id, driver_id, status, estimated_duration_s, actual_duration_s,
                          pickup_at, completed_at, insurance_selected, insurance_premium_cup) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'completed', 1920, 1920, '2026-12-06 15:00:00+00', '2026-12-06 15:14:49+00', false, 0),
  ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'completed', 1541, 4677, '2026-11-28 10:00:00+00', '2026-11-28 10:18:47+00', false, 0),
  ('c0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'disputed', 900, 300, '2026-11-20 10:00:00+00', '2026-11-20 10:10:00+00', false, 0),
  ('c0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'completed', 1920, 1920, '2026-11-19 10:00:00+00', '2026-11-19 10:05:00+00', true, 100),
  ('c0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'canceled', 900, NULL, '2026-11-18 10:00:00+00', NULL, false, 0),
  ('c0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'completed', 600, 600, NULL, '2026-11-17 10:10:00+00', false, 0),
  ('c0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001',
   'completed', 900, 900, '2026-11-16 10:00:00+00', '2026-11-16 10:11:40+00', false, 0);
INSERT INTO public.ride_transitions (ride_id, from_status, to_status, created_at) VALUES
  ('c0000000-0000-4000-8000-000000000002', 'in_progress', 'arrived_at_destination', '2026-11-28 10:18:13+00'),
  ('c0000000-0000-4000-8000-000000000007', 'driver_en_route', 'arrived_at_destination', '2026-11-16 09:55:00+00');
RESET ROLE;
