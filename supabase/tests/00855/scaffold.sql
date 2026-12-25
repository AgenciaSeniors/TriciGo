-- Scaffold of the rehearsal of 00855: what it takes to ask for, accept, cancel and pay a company ride,
-- with production's bodies (live-bodies.sql; the end of this file compares each md5), triggers and
-- policies. The tables of corporate_*, rides and ride_offers have production's columns; the rest carry
-- only the columns those bodies use. Points are text (no body here measures them), and what the
-- migration does not touch is a stub.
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
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $function$
  select 
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$function$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

-- pg_cron and pg_net: what was scheduled, and what would have been sent.
CREATE SCHEMA cron AUTHORIZATION postgres;
CREATE SCHEMA net AUTHORIZATION postgres;

SET ROLE postgres;
-- As in Supabase, a new function can be called by every client unless the migration says no.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TABLE cron.job (jobname text PRIMARY KEY, schedule text NOT NULL, command text NOT NULL);
CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job VALUES (p_name, p_schedule, p_command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = excluded.schedule, command = excluded.command RETURNING 1::bigint $$;
CREATE TABLE net.sent (id bigint GENERATED ALWAYS AS IDENTITY, url text, body jsonb);
CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}') RETURNS bigint
  LANGUAGE sql SECURITY DEFINER AS $$ INSERT INTO net.sent (url, body) VALUES (url, body) RETURNING id $$;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.payment_method AS ENUM ('tricicoin', 'cash', 'mixed', 'stripe', 'tropipay', 'corporate');
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.driver_gps_status AS ENUM ('healthy', 'degraded', 'unavailable');

CREATE TABLE public.users (id uuid PRIMARY KEY, role public.user_role NOT NULL DEFAULT 'customer',
  is_active boolean NOT NULL DEFAULT true, is_test boolean NOT NULL DEFAULT false, full_name text,
  phone text, sms_notifications_enabled boolean NOT NULL DEFAULT true);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'approved', is_online boolean NOT NULL DEFAULT true,
  last_heartbeat_at timestamptz, custom_per_km_rate_cup integer, acceptance_rate numeric);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.service_type_configs (slug text PRIMARY KEY, base_fare_cup integer, per_km_rate_cup integer,
  per_minute_rate_cup integer, min_fare_cup integer);
INSERT INTO public.service_type_configs VALUES ('auto_standard', 600, 300, 20, 1450);
CREATE TABLE public.wallet_accounts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
  account_type text NOT NULL, balance integer NOT NULL DEFAULT 0, held_balance integer NOT NULL DEFAULT 0);
CREATE TABLE public.corporate_rides (corporate_account_id uuid NOT NULL, fare_trc integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid);
CREATE TABLE public.fleet_members (fleet_id uuid, driver_id uuid, status text);
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.dead_driver_releases (ride_id uuid PRIMARY KEY, driver_profile_id uuid NOT NULL, accepted_at timestamptz,
  driver_custom_rate_cup integer, proximity_pickup_notified_at timestamptz, released_at timestamptz NOT NULL, reclaimed_at timestamptz);
CREATE TABLE public.vehicles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid, is_active boolean);
CREATE TABLE public.customer_profiles (user_id uuid, rating_avg numeric);
CREATE TABLE public.user_blocks (blocker_id uuid, blocked_id uuid);
CREATE TABLE public.delivery_details (ride_id uuid, package_category text, estimated_weight_kg numeric, package_length_cm integer,
  package_width_cm integer, package_height_cm integer);
CREATE TABLE public.missed_ride_auto_apologies (ride_id uuid PRIMARY KEY, user_id uuid, outcome text, grant_id uuid, ticket_id uuid);
CREATE TABLE public.promotion_grants (id uuid DEFAULT gen_random_uuid(), promotion_id uuid, user_id uuid, source text, granted_by uuid);
CREATE TABLE public.support_tickets (id uuid DEFAULT gen_random_uuid(), user_id uuid, ride_id uuid, category text, subject text, status text, priority text);
CREATE TABLE public.ticket_messages (ticket_id uuid, sender_id uuid, message text, is_admin boolean);
CREATE TABLE auth.users (id uuid, phone text, phone_confirmed_at timestamptz);
CREATE TABLE public.ride_disputes (ride_id uuid, opened_by uuid, status text);
CREATE TABLE public.valid_transitions (from_status public.ride_status, to_status public.ride_status, allowed_roles public.user_role[]);
INSERT INTO public.valid_transitions VALUES
  ('searching', 'canceled', '{customer,admin,super_admin}'),
  ('searching', 'accepted', '{driver,admin,super_admin}'),
  ('accepted', 'searching', '{customer,driver,admin,super_admin}'),
  ('accepted', 'canceled', '{customer,driver,admin,super_admin}');

CREATE TABLE public.corporate_accounts (
  id uuid NOT NULL DEFAULT gen_random_uuid(), name text NOT NULL, contact_phone text NOT NULL, contact_email text,
  tax_id text, status text NOT NULL DEFAULT 'pending'::text, created_by uuid NOT NULL,
  monthly_budget_trc integer NOT NULL DEFAULT 0, per_ride_cap_trc integer NOT NULL DEFAULT 0,
  allowed_service_types text[] DEFAULT '{}'::text[], allowed_hours_start time without time zone,
  allowed_hours_end time without time zone, current_month_spent integer NOT NULL DEFAULT 0,
  approved_at timestamp with time zone, suspended_at timestamp with time zone, suspended_reason text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(), commission_percent numeric(5,2) DEFAULT NULL::numeric,
  is_fleet_owner boolean NOT NULL DEFAULT false);

CREATE TABLE public.corporate_employees (
  id uuid NOT NULL DEFAULT gen_random_uuid(), corporate_account_id uuid NOT NULL, user_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'employee'::text, is_active boolean NOT NULL DEFAULT true, added_by uuid NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now());

CREATE TABLE public.rides (
  id uuid NOT NULL DEFAULT gen_random_uuid(), customer_id uuid NOT NULL, driver_id uuid, service_type text NOT NULL,
  status ride_status NOT NULL DEFAULT 'searching'::ride_status,
  payment_method payment_method NOT NULL DEFAULT 'cash'::payment_method, pickup_location text NOT NULL,
  pickup_address text NOT NULL, dropoff_location text NOT NULL, dropoff_address text NOT NULL,
  estimated_fare_cup integer NOT NULL DEFAULT 0, estimated_distance_m integer NOT NULL DEFAULT 0,
  estimated_duration_s integer NOT NULL DEFAULT 0, final_fare_cup integer, actual_distance_m integer,
  actual_duration_s integer, scheduled_at timestamp with time zone, is_scheduled boolean NOT NULL DEFAULT false,
  accepted_at timestamp with time zone, driver_arrived_at timestamp with time zone, pickup_at timestamp with time zone,
  completed_at timestamp with time zone, canceled_at timestamp with time zone, canceled_by uuid,
  cancellation_reason text, share_token text, created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(), promo_code_id uuid,
  discount_amount_cup integer NOT NULL DEFAULT 0, surge_multiplier numeric NOT NULL DEFAULT 1.0,
  tip_amount integer NOT NULL DEFAULT 0, driver_custom_rate_cup integer, exchange_rate_usd_cup numeric,
  estimated_fare_trc integer, final_fare_trc integer, next_ride_id uuid, is_chained boolean DEFAULT false,
  scheduled_notified boolean DEFAULT false, city_id uuid, insurance_selected boolean NOT NULL DEFAULT false,
  insurance_premium_cup integer NOT NULL DEFAULT 0, rider_preferences jsonb, corporate_account_id uuid,
  pickup_lat double precision, pickup_lng double precision, dropoff_lat double precision, dropoff_lng double precision,
  ride_mode text NOT NULL DEFAULT 'passenger'::text, estimated_duration_hours numeric(4,2),
  payment_status text NOT NULL DEFAULT 'not_applicable'::text, payment_intent_id uuid,
  cancellation_fee_cup numeric NOT NULL DEFAULT 0, cancellation_fee_trc numeric NOT NULL DEFAULT 0,
  passenger_count integer NOT NULL DEFAULT 1, wait_time_seconds integer DEFAULT 0, wait_charge_cup numeric DEFAULT 0,
  is_split boolean DEFAULT false, arrived_at_destination_at timestamp with time zone,
  wallet_ratio numeric(3,2) DEFAULT 0, wallet_amount_cup integer DEFAULT 0, cash_amount_cup integer DEFAULT 0,
  dispatch_round integer NOT NULL DEFAULT 0, last_dispatched_at timestamp with time zone,
  share_token_expires_at timestamp with time zone, wait_time_minutes integer NOT NULL DEFAULT 0,
  wait_time_charge_cup integer NOT NULL DEFAULT 0, proximity_pickup_notified_at timestamp with time zone,
  proximity_dropoff_notified_at timestamp with time zone, quota_deduction_amount integer DEFAULT 0,
  excess_distance_uncharged_m integer NOT NULL DEFAULT 0, excess_distance_reason text,
  excess_distance_admin_reviewed boolean NOT NULL DEFAULT false, gps_override_requested_at timestamp with time zone,
  gps_override_confirmed_at timestamp with time zone, no_gps_validation boolean NOT NULL DEFAULT false,
  gps_check_distance_m integer, driver_gps_status driver_gps_status NOT NULL DEFAULT 'healthy'::driver_gps_status,
  driver_gps_unavailable_at timestamp with time zone, rider_gps_consent_at timestamp with time zone,
  delivery_recipient_notified_at timestamp with time zone,
  searching_seen_at timestamp with time zone NOT NULL DEFAULT now(), shared_ride boolean NOT NULL DEFAULT false,
  shared_ride_seats_occupied integer, shared_ride_discount_cup integer NOT NULL DEFAULT 0,
  cancellation_reason_code text, completed_far_from_pin boolean NOT NULL DEFAULT false, actual_dropoff_location text,
  reported_distance_m integer, partner_place_id uuid, partner_discount_cup integer NOT NULL DEFAULT 0,
  pickup_notes text, dropoff_notes text, finish_requested_at timestamp with time zone,
  finish_confirmed_at timestamp with time zone, finish_rejected_at timestamp with time zone, finished_via text,
  fare_raise_pct smallint NOT NULL DEFAULT 0, fare_raise_cup integer NOT NULL DEFAULT 0,
  fare_raised_at timestamp with time zone, vehicle_id uuid, version bigint NOT NULL DEFAULT 0,
  requester_rides_along boolean NOT NULL DEFAULT true, passenger_name text, passenger_phone text,
  driver_redispatch_at timestamp with time zone, search_started_at timestamp with time zone);

CREATE TABLE public.ride_offers (
  id uuid NOT NULL DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'::text, composite_score numeric, distance_m double precision,
  offered_at timestamp with time zone NOT NULL DEFAULT now(), expires_at timestamp with time zone NOT NULL,
  responded_at timestamp with time zone, vehicle_id uuid, withdrawn_at timestamp with time zone);

CREATE TABLE public.ride_transitions (
  id uuid NOT NULL DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, from_status ride_status,
  to_status ride_status NOT NULL, actor_id uuid, actor_role user_role, reason text, metadata jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now());

CREATE TABLE public.rpc_attempt_log (
  id bigint GENERATED ALWAYS AS IDENTITY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text NOT NULL, metadata jsonb, created_at timestamp with time zone NOT NULL DEFAULT now());

ALTER TABLE public.corporate_accounts ADD PRIMARY KEY (id), ADD FOREIGN KEY (created_by) REFERENCES public.users(id),
  ADD CONSTRAINT corporate_accounts_status_check CHECK (status = ANY (ARRAY['pending', 'approved', 'suspended', 'rejected']));
ALTER TABLE public.corporate_employees ADD PRIMARY KEY (id), ADD FOREIGN KEY (user_id) REFERENCES public.users(id),
  ADD FOREIGN KEY (corporate_account_id) REFERENCES public.corporate_accounts(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX corporate_employees_corporate_account_id_user_id_key ON public.corporate_employees
  (corporate_account_id, user_id) WHERE (user_id <> '00000000-0000-0000-0000-000000000099'::uuid);
ALTER TABLE public.rides ADD PRIMARY KEY (id), ADD FOREIGN KEY (customer_id) REFERENCES public.users(id),
  ADD FOREIGN KEY (canceled_by) REFERENCES public.users(id),
  ADD FOREIGN KEY (driver_id) REFERENCES public.driver_profiles(id) ON DELETE SET NULL;
CREATE INDEX idx_rides_corporate_account ON public.rides (corporate_account_id) WHERE (corporate_account_id IS NOT NULL);
CREATE UNIQUE INDEX rides_one_active_per_driver ON public.rides (driver_id) WHERE ((driver_id IS NOT NULL) AND
  (status = ANY (ARRAY['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination']::ride_status[])));
CREATE UNIQUE INDEX rides_one_active_per_customer_slot ON public.rides (customer_id, requester_rides_along)
  WHERE ((status = ANY (ARRAY['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination']::ride_status[]))
    AND (NOT ((status = 'searching') AND COALESCE(is_scheduled, false) AND (NOT COALESCE(scheduled_notified, false)))));
ALTER TABLE public.ride_offers ADD PRIMARY KEY (id), ADD FOREIGN KEY (ride_id) REFERENCES public.rides(id) ON DELETE CASCADE,
  ADD UNIQUE (ride_id, driver_profile_id);

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'key'::text $$;
CREATE FUNCTION public.driver_can_afford_commission(p_driver uuid, p_fare integer) RETURNS jsonb LANGUAGE sql STABLE AS
$$ SELECT '{"ok": true}'::jsonb $$;
-- Who the ride is offered to: every driver online. Where it is does not matter here (points are text).
CREATE DOMAIN public.geometry AS text;
CREATE FUNCTION public.ST_X(p public.geometry) RETURNS double precision LANGUAGE sql IMMUTABLE AS $$ SELECT -82.36::double precision $$;
CREATE FUNCTION public.ST_Y(p public.geometry) RETURNS double precision LANGUAGE sql IMMUTABLE AS $$ SELECT 23.13::double precision $$;
CREATE FUNCTION public.find_best_drivers(double precision, double precision, text, integer, integer, boolean, integer, text, numeric,
    integer, integer, integer, uuid) RETURNS TABLE (id uuid, user_id uuid, composite numeric, distance_m double precision) LANGUAGE sql AS
$$ SELECT dp.id, dp.user_id, 1::numeric, 100::double precision FROM public.driver_profiles dp WHERE dp.is_online $$;
CREATE FUNCTION public._ride_refused_by_mode(r public.rides, d uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public._chosen_vehicle_carries(r public.rides, d uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public._vehicle_serves_ride(v uuid, d uuid, s text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
-- The SMS goes to whoever has a phone, and the coupon to everybody.
CREATE FUNCTION public.can_send_sms(p_user uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public._sms_abroad_allowed(a text, b text, c uuid, d uuid, e text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}') RETURNS bigint
  LANGUAGE sql AS $$ SELECT net.http_post(url, headers, body) $$;
CREATE FUNCTION public._missed_ride_current_coupon() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$;
CREATE FUNCTION public._apology_discount_text(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT '10 % de descuento'::text $$;
CREATE FUNCTION public._claim_reward(p_user uuid, p_claim text) RETURNS text LANGUAGE sql AS $$ SELECT 'claimed'::text $$;
CREATE FUNCTION public._third_party_person_name(p text) RETURNS text LANGUAGE sql AS $$ SELECT p $$;

\ir live-bodies.sql

-- Production's grants of what a client may call, and nothing else.
REVOKE ALL ON FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb), public.get_driver_user_id(uuid),
  public._missed_rider_summary(uuid), public.get_platform_config_numeric(text, numeric), public.get_service_role_key(),
  public._ride_search_started_at(public.rides), public.driver_can_afford_commission(uuid, integer),
  public.notify_ride_status_change(), public.notify_ride_status_sms(), public.dispatch_ride(uuid, integer),
  public._reclaim_released_ride(uuid), public.grant_missed_ride_apologies() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_corp_admin(uuid), public.accept_ride_v2(uuid, uuid), public.current_user_role() FROM PUBLIC, anon;

-- Production's triggers, with their names (BEFORE triggers fire in name order).
CREATE TRIGGER trg_corporate_employees_protect_creator BEFORE DELETE OR UPDATE ON public.corporate_employees
  FOR EACH ROW EXECUTE FUNCTION public.tg_corporate_employees_protect_creator();
CREATE TRIGGER trg_corporate_accounts_protect_admin_fields BEFORE UPDATE ON public.corporate_accounts
  FOR EACH ROW EXECUTE FUNCTION public.tg_corporate_accounts_protect_admin_fields();
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
CREATE TRIGGER trg_enforce_ride_transition BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.enforce_ride_transition();
CREATE TRIGGER trg_enforce_ride_update_columns BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ride_update_columns();
CREATE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF corporate_account_id, payment_method, estimated_fare_trc
  ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate();
CREATE TRIGGER trg_push_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.notify_ride_status_change();
CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.notify_ride_status_sms();
-- Production's tg_ride_offer_refresh_acceptance (00412) computes a rate; what counts here is that
-- closing an offer writes the row of its driver.
CREATE FUNCTION public.tg_ride_offer_refresh_acceptance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS
$$ BEGIN UPDATE public.driver_profiles SET acceptance_rate = 1 WHERE id = NEW.driver_profile_id; RETURN NEW; END $$;
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();

-- Production's policies on the two tables a client writes here.
ALTER TABLE public.corporate_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.corporate_employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY corporate_accounts_admin_read ON public.corporate_accounts FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid() AND users.role = ANY (ARRAY['admin'::user_role, 'super_admin'::user_role])));
CREATE POLICY corporate_accounts_admin_update ON public.corporate_accounts FOR UPDATE TO authenticated USING (
  EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid() AND users.role = ANY (ARRAY['admin'::user_role, 'super_admin'::user_role])));
CREATE POLICY corporate_accounts_corp_admin_update ON public.corporate_accounts FOR UPDATE TO authenticated USING (
  EXISTS (SELECT 1 FROM corporate_employees WHERE corporate_employees.corporate_account_id = corporate_accounts.id
    AND corporate_employees.user_id = auth.uid() AND corporate_employees.role = 'admin' AND corporate_employees.is_active = true));
CREATE POLICY corporate_accounts_creator_read ON public.corporate_accounts FOR SELECT TO authenticated USING (created_by = auth.uid());
CREATE POLICY corporate_employees_corp_admin_read ON public.corporate_employees FOR SELECT TO authenticated USING (
  is_corp_admin(corporate_account_id) OR EXISTS (SELECT 1 FROM users WHERE users.id = auth.uid()
    AND users.role = ANY (ARRAY['admin'::user_role, 'super_admin'::user_role])));
CREATE POLICY corporate_employees_self_read ON public.corporate_employees FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY corporate_employees_corp_admin_update ON public.corporate_employees FOR UPDATE TO authenticated
  USING (is_corp_admin(corporate_account_id) OR (SELECT is_admin())) WITH CHECK (is_corp_admin(corporate_account_id) OR (SELECT is_admin()));
CREATE POLICY corporate_employees_corp_admin_delete ON public.corporate_employees FOR DELETE TO authenticated
  USING (is_corp_admin(corporate_account_id) OR (SELECT is_admin()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.corporate_accounts, public.corporate_employees TO authenticated;
GRANT SELECT ON public.users TO authenticated;
GRANT SELECT, UPDATE ON public.rides TO authenticated;

RESET ROLE;

DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('cuba_tz', '473c67ed19be15450f4bba4b42745ec5'),
    ('get_platform_config_numeric', '13d2587037eca74854cf2394ba42a90c'),
    ('current_user_role', 'cb4a7c12d4e21fe2997135833f141e25'),
    ('is_admin', '22cb75e91980d512498034cd33e1eda2'),
    ('is_ops_staff', 'd6774e4677be1072e66b247492e9cb9a'),
    ('_ops_acting_on', '3fb1b0523206ef664115ce6be52cac17'),
    ('is_corp_admin', '18fddc29b4046e10ff1c2a8030c58ab0'),
    ('log_rpc_attempt', '0a902c34a1148dac5686403a7c941bc0'),
    ('get_driver_user_id', 'a11e7a77d9dcdea08e08d0c8346d9dbc'),
    ('_ride_search_started_at', 'afa9af5f2eb4355c7a2c6cdd5900072b'),
    ('enforce_ride_transition', 'e1fcdfde7a8b8ddf40835ff9105a3677'),
    ('enforce_ride_update_columns', '4b08ffa8e2df4e03e991cd0f888bb2d6'),
    ('tg_rides_client_write_guard', 'dadf42ea83ba7ee425208128543162b0'),
    ('tg_rides_validate_corporate', '48e76f032b380bf3fbe8d1814b4adb5c'),
    ('notify_ride_status_change', '5c674aa03360086d2ed4979e3213aaff'),
    ('_missed_rider_summary', 'bce7b2e283f1ff68f6565d9036aa00c1'),
    ('accept_ride_v2', 'fab412ede27ebb45ffd501b9e23da164'),
    ('dispatch_ride', 'e8e31b6d01bb285d9409b87ab7605f03'),
    ('_reclaim_released_ride', '5c4bb71b291c097363c24e24442f9e06'),
    ('_ride_search_open', '45df993e0015ed486664e351c8203626'),
    ('notify_ride_status_sms', '50830d9e7aeb8b728922086e28068bda'),
    ('grant_missed_ride_apologies', '9898fe15d11b1baaff4b7d6387f8c7dd'),
    ('tg_corporate_employees_protect_creator', '61ee78d1a57cb9cefa8de5965923f857'),
    ('tg_corporate_accounts_protect_admin_fields', 'a8263f1d55d0af6ade45d972b21e6800')
  ) AS e(name, want)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: not the production body: %', v_bad;
  END IF;
END
$same$;

-- ── The people and companies of every test, put back by rehearsal_seed() ──
CREATE SCHEMA seed;
GRANT USAGE ON SCHEMA seed TO PUBLIC;
CREATE TABLE seed.id (name text PRIMARY KEY, id uuid NOT NULL);
INSERT INTO seed.id VALUES
  ('owner',    'a0000000-0000-4000-8000-000000000001'),  -- created the company, pays with their wallet
  ('boss',     'a0000000-0000-4000-8000-000000000002'),  -- a second admin, with a driver account
  ('ana',      'a0000000-0000-4000-8000-000000000003'),  -- employee, also of the other company
  ('beto',     'a0000000-0000-4000-8000-000000000004'),  -- employee
  ('panel',    'a0000000-0000-4000-8000-000000000005'),  -- admin of the platform
  ('stranger', 'a0000000-0000-4000-8000-000000000006'),
  ('driver',   'a0000000-0000-4000-8000-000000000007'),
  ('driver2',  'a0000000-0000-4000-8000-000000000008'),
  ('profile',  'd0000000-0000-4000-8000-000000000007'),
  ('profile2', 'd0000000-0000-4000-8000-000000000008'),
  ('company',  'c0000000-0000-4000-8000-000000000001'),
  ('other',    'c0000000-0000-4000-8000-000000000002');
GRANT SELECT ON seed.id TO PUBLIC;
CREATE FUNCTION seed.id(p text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT i.id FROM seed.id i WHERE i.name = p $$;

INSERT INTO public.users (id, role)
SELECT i.id, (CASE i.name WHEN 'boss' THEN 'driver' WHEN 'driver' THEN 'driver' WHEN 'driver2' THEN 'driver'
                          WHEN 'panel' THEN 'admin' ELSE 'customer' END)::public.user_role
FROM seed.id i WHERE i.id::text LIKE 'a%';
INSERT INTO public.driver_profiles (id, user_id, last_heartbeat_at) VALUES
  (seed.id('profile'), seed.id('driver'), now()), (seed.id('profile2'), seed.id('driver2'), now());
INSERT INTO public.vehicles (driver_id, is_active) VALUES (seed.id('profile'), true), (seed.id('profile2'), true);
INSERT INTO auth.users SELECT id, '53' || right(id::text, 8), now() FROM public.users;
INSERT INTO public.platform_config VALUES ('missed_ride_auto_apology_since', '"2026-01-01T00:00:00Z"');

CREATE FUNCTION seed.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
  TRUNCATE public.rides, public.ride_offers, public.corporate_employees, public.corporate_accounts, public.wallet_accounts,
           public.ride_transitions, public.rpc_attempt_log, net.sent, public.dead_driver_releases, public.ride_driver_exclusions,
           public.missed_ride_auto_apologies, public.support_tickets;
  UPDATE public.driver_profiles SET last_heartbeat_at = now(), is_online = true;
  UPDATE public.users SET phone = NULL;
  INSERT INTO public.corporate_accounts (id, name, contact_phone, status, created_by) VALUES
    (seed.id('company'), 'Empresa', '+5350000001', 'approved', seed.id('owner')),
    (seed.id('other'), 'Otra', '+5350000002', 'approved', seed.id('stranger'));
  INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES
    (seed.id('company'), seed.id('owner'), 'admin', seed.id('owner')),
    (seed.id('company'), seed.id('boss'), 'admin', seed.id('owner')),
    (seed.id('company'), seed.id('ana'), 'employee', seed.id('owner')),
    (seed.id('company'), seed.id('beto'), 'employee', seed.id('owner')),
    (seed.id('other'), seed.id('ana'), 'employee', seed.id('stranger'));
  INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES
    (seed.id('owner'), 'corporate_cash', 50000), (seed.id('stranger'), 'corporate_cash', 50000);
END $$;

-- A ride as it is in the table: asked for (the real validator decides if the company pays), and then
-- moved to its status by the server. p_at: scheduled for then.
CREATE FUNCTION seed.ride(p_who text, p_company text, p_status text DEFAULT 'searching', p_at timestamptz DEFAULT NULL,
                          p_fare integer DEFAULT 2000, p_mode text DEFAULT 'passenger') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_sub text := current_setting('request.jwt.claim.sub', true);
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO public.rides (customer_id, service_type, payment_method, corporate_account_id, pickup_location, pickup_address,
    dropoff_location, dropoff_address, estimated_fare_cup, estimated_fare_trc, ride_mode, scheduled_at, is_scheduled)
  VALUES (seed.id(p_who), 'auto_standard', (CASE WHEN p_company IS NULL THEN 'cash' ELSE 'corporate' END)::payment_method,
    seed.id(p_company), 'A', 'A', 'B', 'B', p_fare, p_fare, p_mode, p_at, p_at IS NOT NULL) RETURNING id INTO v_id;
  IF p_status <> 'searching' THEN
    UPDATE public.rides SET status = p_status::ride_status, driver_id = seed.id('profile'), accepted_at = now() WHERE id = v_id;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  RETURN v_id;
END $$;

-- Sign in as one of them, the way PostgREST does. Runs until the end of the transaction.
CREATE FUNCTION seed.as(p_who text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', seed.id(p_who)::text, true),
         set_config('request.jwt.claims', jsonb_build_object('sub', seed.id(p_who), 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true) $$;
CREATE FUNCTION seed.status(p_ride uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT status::text FROM public.rides WHERE id = p_ride $$;
