-- Scaffold of the 00848 rehearsal: the one of 00847 (company A in the pilot with 100,000 CUP credited at
-- 1,000 per dollar) with 00843, 00846 and 00847 applied, and everything that answers when a ride and its
-- parcel are inserted, with the bodies of production: the ones of 00816 (charging, stops, the estimate
-- snapshot, one ride at a time) with that migration applied, the price ceiling of 00813, the parcel
-- triggers of 00505, 00512 and 00717, and the two of live-bodies.sql. The tables carry the columns those
-- bodies read. Needs PostGIS.
-- Stand-ins: dispatch_ride keeps the branch of 00512 and writes down what it sees; the weather, the zone
-- and the bay answer what a row says.
\ir ../00847/scaffold.sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO tricigo_owner, anon, authenticated, service_role;
DELETE FROM public.rides;

SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00843_business_places_and_booking_permission.sql

ALTER TABLE public.rides
  ALTER COLUMN created_at SET DEFAULT now(),
  ADD COLUMN pickup_location geography NOT NULL, ADD COLUMN pickup_address text NOT NULL DEFAULT 'A', ADD COLUMN pickup_notes text,
  ADD COLUMN dropoff_location geography NOT NULL, ADD COLUMN dropoff_address text NOT NULL DEFAULT 'B', ADD COLUMN dropoff_notes text,
  ADD COLUMN passenger_count integer NOT NULL DEFAULT 1,
  ADD COLUMN estimated_distance_m integer NOT NULL DEFAULT 0, ADD COLUMN estimated_duration_s integer NOT NULL DEFAULT 0,
  ADD COLUMN actual_distance_m integer, ADD COLUMN actual_duration_s integer, ADD COLUMN reported_distance_m integer,
  ADD COLUMN final_fare_cup integer, ADD COLUMN final_fare_trc integer, ADD COLUMN exchange_rate_usd_cup numeric,
  ADD COLUMN scheduled_at timestamptz, ADD COLUMN is_scheduled boolean NOT NULL DEFAULT false, ADD COLUMN scheduled_notified boolean DEFAULT false,
  ADD COLUMN requester_rides_along boolean NOT NULL DEFAULT true,
  ADD COLUMN accepted_at timestamptz, ADD COLUMN driver_arrived_at timestamptz, ADD COLUMN arrived_at_destination_at timestamptz,
  ADD COLUMN completed_at timestamptz, ADD COLUMN canceled_at timestamptz, ADD COLUMN cancellation_reason text, ADD COLUMN driver_custom_rate_cup integer,
  ADD COLUMN surge_multiplier numeric NOT NULL DEFAULT 1.0, ADD COLUMN discount_amount_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN shared_ride boolean NOT NULL DEFAULT false, ADD COLUMN shared_ride_seats_occupied integer,
  ADD COLUMN shared_ride_discount_cup integer NOT NULL DEFAULT 0, ADD COLUMN partner_discount_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN partner_place_id uuid, ADD COLUMN promo_code_id uuid, ADD COLUMN fare_raise_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN wait_time_charge_cup integer NOT NULL DEFAULT 0, ADD COLUMN insurance_selected boolean NOT NULL DEFAULT false,
  ADD COLUMN insurance_premium_cup integer NOT NULL DEFAULT 0, ADD COLUMN is_split boolean DEFAULT false,
  ADD COLUMN wallet_ratio numeric DEFAULT 0, ADD COLUMN wallet_amount_cup integer DEFAULT 0, ADD COLUMN cash_amount_cup integer DEFAULT 0,
  ADD COLUMN excess_distance_uncharged_m integer NOT NULL DEFAULT 0, ADD COLUMN share_token text,
  ADD COLUMN payment_status text NOT NULL DEFAULT 'not_applicable', ADD COLUMN dispatch_round integer NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX rides_one_active_per_customer_slot ON public.rides (customer_id, requester_rides_along)
  WHERE status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
    AND NOT (COALESCE(is_scheduled, false) AND NOT COALESCE(scheduled_notified, false));
ALTER TABLE public.driver_profiles ADD COLUMN status text NOT NULL DEFAULT 'approved', ADD COLUMN is_online boolean NOT NULL DEFAULT true,
  ADD COLUMN last_heartbeat_at timestamptz DEFAULT now(), ADD COLUMN custom_per_km_rate_cup integer, ADD COLUMN total_rides_completed integer NOT NULL DEFAULT 0;

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TYPE public.pricing_snapshot_type AS ENUM ('estimate', 'final');
CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, snapshot_type public.pricing_snapshot_type NOT NULL,
  base_fare integer NOT NULL, per_km_rate integer NOT NULL, per_minute_rate integer NOT NULL, distance_m integer NOT NULL,
  duration_s integer NOT NULL, surge_multiplier numeric NOT NULL DEFAULT 1.00, subtotal integer NOT NULL,
  commission_rate numeric NOT NULL DEFAULT 0.150, commission_amount integer NOT NULL DEFAULT 0, total integer NOT NULL,
  pricing_rule_id uuid, created_at timestamptz NOT NULL DEFAULT now(), exchange_rate_usd_cup numeric, total_trc integer,
  min_fare integer, corporate_commission_rate numeric, default_commission_rate_snapshot numeric, pre_waypoints_total integer,
  zone_min_fare integer, pricing_zone_id uuid);
CREATE TABLE public.ride_waypoints (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sort_order integer NOT NULL, location geography NOT NULL, address text NOT NULL DEFAULT 'stop', arrived_at timestamptz);
CREATE TABLE public.delivery_details (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL UNIQUE REFERENCES public.rides(id),
  package_description text, recipient_name text, recipient_phone text, estimated_weight_kg numeric(6,2), special_instructions text,
  package_category text, package_length_cm integer, package_width_cm integer, package_height_cm integer, client_accompanies boolean DEFAULT false,
  delivery_vehicle_type text, pickup_photo_url text, delivery_photo_url text, delivery_otp text, delivery_otp_validated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());

-- The price tables, as 00846 reads them, with one band for the whole day.
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL, per_minute_rate_cup integer NOT NULL, min_fare_cup integer NOT NULL,
  max_passengers integer NOT NULL DEFAULT 2);
CREATE TABLE public.pricing_rules (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), derived_from uuid UNIQUE, zone_id uuid, service_type text NOT NULL,
  time_window_start time, time_window_end time, day_of_week integer[], is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL, per_minute_rate_cup integer NOT NULL, min_fare_cup integer NOT NULL);
CREATE TABLE public.pricing_experiments (service_type text, status text, variant_a_multiplier numeric, variant_b_multiplier numeric);
CREATE FUNCTION public.get_weather_surge() RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog
AS $$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM platform_config WHERE key = 'weather_surge_multiplier'), 1) $$;
INSERT INTO public.service_type_configs (slug, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup) VALUES
  ('moto_standard', 300, 120, 10, 580), ('triciclo_basico', 500, 200, 15, 1250), ('auto_standard', 600, 300, 20, 1450), ('auto_confort', 800, 400, 25, 1900);
INSERT INTO public.platform_config (key, value) VALUES ('commission_rate', '0.20');  -- not the 15 % of the pilot, on purpose

-- What those bodies call and this rehearsal does not touch.
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.dead_driver_releases (ride_id uuid, driver_profile_id uuid, released_at timestamptz DEFAULT now(), reclaimed_at timestamptz);
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);
CREATE TABLE public.validation_events (driver_id uuid, event_type text, ride_id uuid, properties jsonb);
CREATE TABLE public.ride_offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending', expires_at timestamptz NOT NULL, responded_at timestamptz);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid);
CREATE TABLE public.fleet_members (fleet_id uuid, driver_id uuid, status text);
CREATE TABLE public.promotions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), is_active boolean, valid_from timestamptz, valid_until timestamptz,
  first_ride_only boolean, max_uses integer, current_uses integer DEFAULT 0, type text, discount_percent numeric, discount_fixed_cup integer, grant_only boolean DEFAULT false);
CREATE TABLE public.promotion_uses (promotion_id uuid, user_id uuid, ride_id uuid);
CREATE TABLE public.promotion_grants (promotion_id uuid, user_id uuid);
CREATE FUNCTION public._claim_reward(p_user uuid, p_claim text, p_ride uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'claimed'::text $$;
CREATE TABLE public.admin_promo_audit_log (admin_user_id uuid, ride_id uuid, customer_id uuid, promo_code_id uuid, discount_amount_cup_supplied integer,
  estimated_fare_cup integer, notes text);
CREATE TABLE public.partner_places (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), is_active boolean, valid_until timestamptz, location geography, radius_m integer, discount_percent numeric);
CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._users_blocked(p_a uuid, p_b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._ops_allow(p_ids uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public._assist_claim_or_refuse(p_ride uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ride_search_open(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._ride_support_from(p_ride public.rides) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT now() $$;
CREATE FUNCTION public._rider_has_other_active_ride(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._driver_can_serve_ride(p_driver uuid, p_service text, p_cargo boolean) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._ride_refused_by_mode(p_ride public.rides, p_driver uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_driver uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_default) $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'key'::text $$;
CREATE TABLE public.http_calls (n bigserial, label text, body jsonb);
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb, body jsonb, timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO public.http_calls (label, body) VALUES (p_jobname, body) RETURNING n $$;
CREATE FUNCTION public._zone_fare_floor_enforced() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._zone_fare_minimum(p_service text, p_mode text, p_pickup geography, p_dropoff geography)
  RETURNS TABLE(min_fare_cup integer, zone_id uuid) LANGUAGE sql STABLE AS $$ SELECT NULL::integer, NULL::uuid WHERE false $$;
CREATE FUNCTION public._vehicle_bay_detour_km(p_service text, p_pickup geography, p_dropoff geography) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT NULL::numeric $$;
CREATE FUNCTION public.get_moto_deportiva_status() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"status": "off"}'::jsonb $$;
CREATE FUNCTION public.compute_ride_trail_distance_m(p_ride_id uuid, p_since timestamptz) RETURNS integer LANGUAGE sql STABLE AS $$ SELECT NULL::integer $$;
CREATE FUNCTION public._ride_real_duration_s(p_ride_id uuid, p_pickup_at timestamptz, p_completed_at timestamptz) RETURNS integer LANGUAGE sql STABLE AS $$ SELECT 600 $$;
CREATE FUNCTION public.cup_to_trc_centavos(p_cup_pesos numeric, p_exchange_rate numeric) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT round(p_cup_pesos)::integer $$;
CREATE FUNCTION public.calculate_wait_charge(p_ride_id uuid, OUT charge_cup integer, OUT minutes integer) LANGUAGE sql AS $$ SELECT 0, 0 $$;
CREATE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type public.wallet_account_type DEFAULT 'customer_cash') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid; BEGIN
  SELECT id INTO v_id FROM public.wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
  IF v_id IS NULL THEN INSERT INTO public.wallet_accounts (user_id, account_type) VALUES (p_user_id, p_type) RETURNING id INTO v_id; END IF;
  RETURN v_id; END $$;
CREATE FUNCTION public._vehicle_types_for_service(p_service_type text) RETURNS public.vehicle_type[] LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN p_service_type LIKE 'moto%' THEN ARRAY['moto'] WHEN p_service_type = 'auto_confort' THEN ARRAY['confort']
               WHEN p_service_type LIKE 'auto%' THEN ARRAY['auto', 'confort'] WHEN p_service_type LIKE 'bici%' THEN ARRAY['bicicleta'] ELSE ARRAY['triciclo'] END::public.vehicle_type[] $$;
-- The fleet. A moto takes 20 kg and 50 x 40 x 40, no fragile things. Another takes things of up to a metre, of 1 kg. The confort
-- declares no weight. And five triciclos that would take anything and get no offer: one out of use, one without shipments, one
-- of a driver under review, one of a driver who has not opened the app for 31 days, and one of a test account.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
CREATE TABLE public.vehicles (driver_id uuid NOT NULL REFERENCES public.driver_profiles(id), type public.vehicle_type NOT NULL, is_active boolean NOT NULL DEFAULT true,
  accepts_cargo boolean DEFAULT false, max_cargo_weight_kg numeric, max_cargo_length_cm integer, max_cargo_width_cm integer, max_cargo_height_cm integer,
  accepted_cargo_categories text[] DEFAULT '{}');
INSERT INTO public.users (id, full_name, is_test) SELECT ('f2000000-0000-4000-8000-00000000000' || n)::uuid, 'Chofer ' || n, n = 8 FROM generate_series(1, 8) n;
INSERT INTO public.driver_profiles (id, user_id, status, last_heartbeat_at)
SELECT u.id, u.id, CASE right(u.id::text, 1) WHEN '6' THEN 'under_review' ELSE 'approved' END, now() - CASE right(u.id::text, 1) WHEN '7' THEN interval '31 days' ELSE interval '29 days' END
FROM public.users u WHERE u.id::text LIKE 'f2000000-%';
INSERT INTO public.vehicles VALUES
  ('f2000000-0000-4000-8000-000000000001', 'moto', true, true, 20, 50, 40, 40, '{documentos,comida,paquete_pequeno}'),
  ('f2000000-0000-4000-8000-000000000002', 'moto', true, true, 1, 100, 100, 100, '{documentos}'),
  ('f2000000-0000-4000-8000-000000000003', 'confort', true, true, NULL, 90, 90, 90, '{documentos}'),
  ('f2000000-0000-4000-8000-000000000004', 'triciclo', false, true, 500, 200, 200, 200, '{documentos}'),
  ('f2000000-0000-4000-8000-000000000005', 'triciclo', true, false, 500, 200, 200, 200, '{documentos}'),
  ('f2000000-0000-4000-8000-000000000006', 'triciclo', true, true, 500, 200, 200, 200, '{documentos}'),
  ('f2000000-0000-4000-8000-000000000007', 'triciclo', true, true, 500, 200, 200, 200, '{documentos}'),
  ('f2000000-0000-4000-8000-000000000008', 'triciclo', true, true, 500, 200, 200, 200, '{documentos}');
-- The dispatch: 00512's branch, the lock that each offer takes on its driver (00412), and what each round finds.
CREATE TABLE public.dispatch_log (n bigserial PRIMARY KEY, ride_id uuid, reserved integer, quote_booked boolean, fare integer);
CREATE FUNCTION public.dispatch_ride(p_ride_id uuid, p_radius_m integer DEFAULT 5000) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v_ride public.rides; BEGIN
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF v_ride.ride_mode = 'cargo' AND NOT EXISTS (SELECT 1 FROM public.delivery_details d WHERE d.ride_id = p_ride_id) THEN
    RETURN '{"deferred": "awaiting_delivery_details"}'; END IF;
  PERFORM 1 FROM public.driver_profiles FOR NO KEY UPDATE;
  INSERT INTO public.dispatch_log (ride_id, reserved, quote_booked, fare)
    SELECT p_ride_id, (SELECT h.amount_cup FROM public.business_holds h WHERE h.ride_id = p_ride_id),
           EXISTS (SELECT 1 FROM public.business_quotes q WHERE q.ride_id = p_ride_id), v_ride.estimated_fare_cup;
  UPDATE public.rides SET dispatch_round = dispatch_round + 1 WHERE id = p_ride_id;
  RETURN '{"success": true}'; END $$;

ALTER TABLE public.rides ADD CONSTRAINT rides_service_type_fkey FOREIGN KEY (service_type) REFERENCES public.service_type_configs(slug) ON UPDATE CASCADE ON DELETE RESTRICT;
\ir ../00816/live-bodies.sql
-- Production's grants, which 00816 checks.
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
\ir ../../migrations/00816_service_off_keeps_requested_rides.sql
\ir live-bodies.sql
-- Whole functions of other migrations: run.sh stands in this folder, so awk finds them.
\set f `awk '/^CREATE OR REPLACE FUNCTION public.tg_rides_validate_estimated_fare\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00813_*.sql`
:f
\set f `awk '/^CREATE OR REPLACE FUNCTION public.tg_dispatch_on_delivery_details\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00512_*.sql`
:f
\set f `awk '/^CREATE OR REPLACE FUNCTION public.generate_delivery_otp\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00505_*.sql`
:f
\set f `awk '/^CREATE OR REPLACE FUNCTION public.(_normalize_recipient_phone|tg_delivery_details_normalize_phone)\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { on = 0 }' ../../migrations/00717_*.sql`
:f
CREATE TRIGGER rides_normalize_scheduling BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_normalize_scheduling();
CREATE TRIGGER rides_validate_promo_discount BEFORE INSERT OR UPDATE OF promo_code_id, discount_amount_cup, shared_ride, shared_ride_seats_occupied, dropoff_location, corporate_account_id
  ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_promo_discount();
CREATE TRIGGER trg_enforce_one_active_ride_per_customer BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.enforce_one_active_ride_per_customer();
CREATE TRIGGER trg_rides_validate_estimated_fare BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_estimated_fare();
CREATE TRIGGER rides_create_estimate_snapshot AFTER INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_create_estimate_snapshot();
CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR DELETE OR UPDATE ON public.ride_waypoints FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();
CREATE TRIGGER trg_delivery_details_generate_otp BEFORE INSERT ON public.delivery_details FOR EACH ROW EXECUTE FUNCTION public.generate_delivery_otp();
CREATE TRIGGER trg_delivery_details_normalize_phone BEFORE INSERT OR UPDATE OF recipient_phone ON public.delivery_details FOR EACH ROW EXECUTE FUNCTION public.tg_delivery_details_normalize_phone();
CREATE TRIGGER trg_dispatch_on_delivery_details AFTER INSERT ON public.delivery_details FOR EACH ROW EXECUTE FUNCTION public.tg_dispatch_on_delivery_details();
\ir ../../migrations/00846_business_quotes.sql
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00847_business_holds.sql
-- What came to master meanwhile and answers for a ride of a company: a stop it does not pay (00834), a fare that
-- goes down (00851), and who leaves the company or a company that is suspended (00855: its rule, its triggers and its
-- job; what it says to the rider and what the dispatch does with it are not here).
REVOKE ALL ON FUNCTION public.tg_recalc_fare_on_waypoint_change() FROM PUBLIC, anon, authenticated;
\ir ../../migrations/00834_company_refuses_unpaid_stop.sql
\ir ../../migrations/00851_company_does_not_refuse_a_lower_fare.sql
\set f `awk '/ 1 and 2[.] The rule/ { on = 1 } / 6[.] What the screens ask/ { exit } on { print }' ../../migrations/00855_*.sql`
:f
-- As the project is since before 2026-10-30: the clients have everything on the tables, and RLS or a guard decides.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ride_waypoints, public.delivery_details, public.rides TO authenticated, service_role;
RESET SESSION AUTHORIZATION;

DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES ('complete_ride_and_pay', '736567cea6543c375a00249976c164c6'), ('_write_ride_estimate_snapshot', 'd5eb8d429faa46ab620fbfc082116a9a'),
    ('tg_rides_create_estimate_snapshot', 'cf0cdf9863bc96a4422e96f4006eab74'), ('enforce_one_active_ride_per_customer', 'cf49ca7b9c868bcab4dd5dbcf901216e'),
    ('tg_rides_validate_estimated_fare', 'f5c754091db7d1ffd7b252cac88982ed'), ('tg_rides_normalize_scheduling', '334490def0189fc365079bd31942036c'),
    ('tg_rides_validate_promo_discount', 'e626d10bcd7dd003d981c59401eedf76'), ('tg_dispatch_on_delivery_details', '51502acbd2f9cac1efd8f2a5c606f135'),
    ('generate_delivery_otp', 'e4b1722be41bfe7d25591743cd16f653'), ('_normalize_recipient_phone', '59c0935248bd6f81f1d3bb6bd9349e05'),
    ('tg_rides_validate_corporate', '97fdd6c3a11b9d985a8635b812895eac')) AS e(name, want)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'scaffold: not the production body: %', v_bad; END IF;
END
$same$;

-- Places of A: the shop and a store that is out of use. Cora may ask for shipments; Ana (who manages A) may
-- not, because nobody gave it to her. Gil works in A and in B, a second business of the pilot, with money and
-- one place, and may ask in both.
SET SESSION AUTHORIZATION tricigo_owner;
INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled) VALUES ('bbbbbbbb-0000-4000-8000-00000000000b', true);
INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES
  ('aaaaaaaa-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000007', 'employee', 'a0000000-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-00000000000b', '10000000-0000-4000-8000-000000000007', 'employee', 'd0000000-0000-4000-8000-000000000004');
UPDATE public.corporate_employees SET can_book = true WHERE user_id IN ('c0000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000007');
INSERT INTO public.business_pickups (id, corporate_account_id, name, address, lat, lng, instructions, is_active, created_by) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000a', 'Tienda', 'Calle 23 #100, Vedado', 23.13, -82.38, 'Puerta azul', true, 'a0000000-0000-4000-8000-000000000001'),
  ('a1000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-00000000000a', 'Almacén', 'Calle 12 #5, Vedado', 23.12, -82.39, NULL, false, 'a0000000-0000-4000-8000-000000000001'),
  ('b1000000-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-00000000000b', 'Local', 'Obispo #20, La Habana Vieja', 23.14, -82.35, NULL, true, 'd0000000-0000-4000-8000-000000000004');
RESET SESSION AUTHORIZATION;
SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000005', false);
SELECT public.admin_credit_business('bbbbbbbb-0000-4000-8000-00000000000b', 50000, 'Transfer 0002', 'Recibo 18');
SELECT set_config('request.jwt.claim.sub', '', false);
