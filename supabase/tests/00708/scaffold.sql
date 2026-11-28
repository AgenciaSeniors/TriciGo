-- Scaffold of the rehearsal of 00708 (rider offer raise, TG-34): the columns the migration and its
-- patched functions read, the three live bodies it patches (byte for byte from production, checked
-- by md5 at the end), and stubs that record what the real functions would do.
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
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS net AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA net TO postgres;
-- What the stubs record. Created before SET ROLE: postgres has no CREATE on the database.
CREATE SCHEMA IF NOT EXISTS stub AUTHORIZATION postgres;

SET ROLE postgres;

CREATE TABLE stub.push (id bigint GENERATED ALWAYS AS IDENTITY, body jsonb);
CREATE TABLE stub.rpc_log (rpc text, caller uuid, target uuid, outcome text, metadata jsonb);
CREATE TABLE stub.candidates (ride_id uuid, driver_profile_id uuid);  -- who find_best_drivers returns
CREATE TABLE stub.waypoint_price (ride_id uuid PRIMARY KEY, path_road_m int, extra_road_m int, surcharge_cup int);
CREATE TABLE stub.dispatch_calls (ride_id uuid, at timestamptz DEFAULT clock_timestamp());

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb, updated_at timestamptz DEFAULT now());
INSERT INTO public.platform_config (key, value) VALUES
  ('commission_rate', '0.15'), ('reoffer_cooldown_s', '120'), ('offer_ttl_seconds', '60');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer', is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, commission_percent numeric);
CREATE TABLE public.wallet_accounts (user_id uuid NOT NULL, account_type text NOT NULL,
  balance numeric NOT NULL DEFAULT 0, held_balance numeric NOT NULL DEFAULT 0);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES public.users(id), driver_id uuid,
  status text NOT NULL DEFAULT 'searching', created_at timestamptz NOT NULL DEFAULT now(),
  scheduled_at timestamptz, is_scheduled boolean DEFAULT false, corporate_account_id uuid,
  payment_method text NOT NULL DEFAULT 'cash', service_type text NOT NULL DEFAULT 'moto_standard',
  ride_mode text DEFAULT 'passenger', estimated_fare_cup integer, estimated_fare_trc integer,
  estimated_distance_m integer, estimated_duration_s integer, pickup_address text,
  discount_amount_cup integer DEFAULT 0, shared_ride boolean DEFAULT false,
  passenger_count integer DEFAULT 1, dispatch_round integer DEFAULT 1, last_dispatched_at timestamptz);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id), status text NOT NULL DEFAULT 'pending',
  composite_score numeric, distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, responded_at timestamptz, UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.ride_pricing_snapshots (ride_id uuid NOT NULL, snapshot_type text NOT NULL,
  subtotal integer, total integer, commission_rate numeric, commission_amount integer, pre_waypoints_total integer,
  distance_m integer, duration_s integer);
CREATE TABLE public.ride_splits (ride_id uuid NOT NULL);
CREATE TABLE public.ride_waypoints (ride_id uuid NOT NULL);
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);

-- Stubs with the production signatures (checked 2026-11-28).
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric) RETURNS numeric
LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_fallback) $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'rehearsal-key' $$;
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}',
  headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
LANGUAGE sql AS $$ INSERT INTO stub.push (body) VALUES (body) RETURNING id $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb)
RETURNS void LANGUAGE sql AS $$ INSERT INTO stub.rpc_log VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata) $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('rehearsal.ops', true), '') = '1' $$;
CREATE FUNCTION public._waypoint_pricing(p_ride_id uuid, p_extra_lat double precision DEFAULT NULL, p_extra_lng double precision DEFAULT NULL)
RETURNS TABLE(path_road_m integer, extra_road_m integer, surcharge_cup integer) LANGUAGE sql AS
$$ SELECT w.path_road_m, w.extra_road_m, w.surcharge_cup FROM stub.waypoint_price w WHERE w.ride_id = p_ride_id $$;
CREATE FUNCTION public._ride_service_change_error(p_ride public.rides, p_service_type text, p_fare_cup integer)
RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._driver_can_serve_ride(p_driver_id uuid, p_service_type text, p_is_delivery boolean)
RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public._write_ride_estimate_snapshot(p_ride public.rides, p_replace boolean) RETURNS void
LANGUAGE sql AS $$
  UPDATE public.ride_pricing_snapshots SET subtotal = p_ride.estimated_fare_cup, total = p_ride.estimated_fare_cup,
         pre_waypoints_total = NULL
   WHERE ride_id = p_ride.id AND snapshot_type = 'estimate'
$$;
-- dispatch_ride: what the live one does to offers. It re-arms an 'expired' offer whose expiry is
-- older than reoffer_cooldown_s, and inserts one for a candidate never offered; pushes come from
-- the ride_offers triggers below, as in production.
CREATE FUNCTION public.dispatch_ride(p_ride_id uuid, p_radius_m integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE v_ttl int := public.get_platform_config_numeric('offer_ttl_seconds', 60)::int;
        v_cd  int := public.get_platform_config_numeric('reoffer_cooldown_s', 120)::int;
BEGIN
  INSERT INTO stub.dispatch_calls (ride_id) VALUES (p_ride_id);
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  SELECT c.ride_id, c.driver_profile_id, now() + make_interval(secs => v_ttl)
    FROM stub.candidates c WHERE c.ride_id = p_ride_id
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE
    SET status = 'pending', expires_at = EXCLUDED.expires_at, responded_at = NULL
    WHERE ride_offers.status = 'expired' AND ride_offers.expires_at < now() - make_interval(secs => v_cd);
  UPDATE public.rides SET dispatch_round = dispatch_round + 1, last_dispatched_at = now() WHERE id = p_ride_id;
  RETURN jsonb_build_object('success', true);
END $$;

-- Live function definitions supplied byte for byte by the orchestra.
\ir live-bodies.sql

-- The ride_offers triggers, as in production.
CREATE TRIGGER trg_notify_driver_new_offer AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER trg_notify_driver_reoffer AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (old.status = 'expired' AND new.status = 'pending')
  EXECUTE FUNCTION public.notify_driver_new_offer();
-- And the rider's "Buscando conductor" push of rounds 2 and 3 (status is text here, an enum in prod).
CREATE TRIGGER trg_notify_dispatch_retry AFTER UPDATE OF dispatch_round ON public.rides
  FOR EACH ROW WHEN (new.dispatch_round > old.dispatch_round AND new.status = 'searching')
  EXECUTE FUNCTION public.notify_dispatch_retry();

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.recalc_ride_estimate_with_waypoints(uuid)', '7309e89e31bd6b52549b375e43a6e8df'),
    ('public.notify_driver_new_offer()', '6226f91fe0acacd99b298718a3c35937'),
    ('public._apply_ride_service_change(uuid,text,integer)', '7bbc900894549274d58b0e77b52b83cf'),
    ('public.notify_dispatch_retry()', '07b7af045a99651b5e426a1f78a1b7f7')) v(fn, want)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn::regprocedure) IS DISTINCT FROM r.want THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END $md5$;

RESET ROLE;
