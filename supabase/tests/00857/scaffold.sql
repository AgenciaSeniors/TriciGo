-- Scaffold of the rehearsal of 00857 (the acceptance rate counts what the driver did, TG-494): the
-- columns the migration and the functions around ride offers read, those functions as they run in
-- production (live-bodies.sql, checked by md5), and a history of offers to compute again. PostGIS, as
-- in production.
SET client_min_messages = warning;

DO $roles$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END
$roles$;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA auth AUTHORIZATION postgres;
CREATE SCHEMA stub AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth, stub TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'driver');
CREATE TABLE public.cities (id uuid PRIMARY KEY, is_active boolean);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, is_fleet_owner boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid NOT NULL);
CREATE TABLE public.fleet_members (id uuid PRIMARY KEY, fleet_id uuid NOT NULL, driver_id uuid, status text NOT NULL);
-- acceptance_rate as in production: numeric, nullable, 100.0 unless told otherwise.
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES public.users(id), status text NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT true, approved_at timestamptz, suspended_at timestamptz, suspended_reason text,
  current_location geography, rating_avg numeric NOT NULL DEFAULT 5, total_rides integer DEFAULT 0,
  total_rides_completed integer NOT NULL DEFAULT 0, total_rides_offered integer DEFAULT 0, city_id uuid,
  is_financially_eligible boolean NOT NULL DEFAULT true, match_score numeric NOT NULL DEFAULT 50,
  acceptance_rate numeric DEFAULT 100.0, is_on_break boolean NOT NULL DEFAULT false, quota_blocked boolean DEFAULT false,
  last_heartbeat_at timestamptz DEFAULT now(), preferences jsonb NOT NULL DEFAULT '{}', custom_per_km_rate_cup integer,
  cargo_only boolean NOT NULL DEFAULT false);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  type public.vehicle_type NOT NULL, is_active boolean NOT NULL DEFAULT true, accepts_cargo boolean NOT NULL DEFAULT false,
  accepted_cargo_categories text[], max_cargo_weight_kg numeric, max_cargo_length_cm integer,
  max_cargo_width_cm integer, max_cargo_height_cm integer);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid, service_type text NOT NULL DEFAULT 'moto_standard',
  ride_mode text NOT NULL DEFAULT 'passenger', status text NOT NULL DEFAULT 'searching',
  accepted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'expired', 'superseded')),
  composite_score numeric, distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, responded_at timestamptz, vehicle_id uuid, withdrawn_at timestamptz,
  UNIQUE (ride_id, driver_profile_id));
CREATE TABLE public.ride_driver_exclusions (
  ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL, PRIMARY KEY (ride_id, driver_profile_id));

CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_default) $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._driver_offers_paused(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._md_driver_allowed(uuid, text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

\ir live-bodies.sql

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('tg_ride_offer_refresh_acceptance', '8e41f4bab75a8ca29c6a4c9b6b4a96cd'), ('tg_ride_offer_increment_offered', '34482879e7d798ba9c96c5c8ae67a993'),
    ('tg_ride_offers_clear_withdrawn', '01dcb9c47f64083cda7ca98237a67162'), ('tg_ride_offers_withdraw_check', 'd3fe22cdbc0402fcadf53266bd71ff52'),
    ('_ride_refused_by_mode', '7cc9d2918a3160e0e6800a5bc5783bb8'), ('_reopen_ride_offers', 'b3c929242d1d033321c1f613748f52e6'),
    ('find_best_drivers', 'f4abe7a5cb6db92d05af35ce78b50afb'), ('tg_driver_profiles_protect_insert', '058a94b679a9a9c635e507aa61b26d9f')
  ) t(fn, live) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = r.fn) IS DISTINCT FROM r.live THEN
      RAISE EXCEPTION '% is not the production body', r.fn;
    END IF;
  END LOOP;
END
$md5$;

CREATE TRIGGER ride_offers_increment_offered AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_increment_offered();
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();
CREATE TRIGGER ride_offers_clear_withdrawn BEFORE UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (NEW.status = 'pending' AND OLD.status <> 'pending') EXECUTE FUNCTION public.tg_ride_offers_clear_withdrawn();
CREATE TRIGGER ride_offers_withdraw_check AFTER INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_withdraw_check();
CREATE TRIGGER trg_driver_profiles_protect_insert BEFORE INSERT ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_protect_insert();

-- What tg_driver_profiles_protect_admin_fields does with these two columns in production.
CREATE FUNCTION public.tg_driver_profiles_protect_admin_fields() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF auth.uid() IS NULL OR current_setting('app.trusted_driver_update', true) = '1' THEN RETURN NEW; END IF;
  NEW.acceptance_rate := OLD.acceptance_rate;
  NEW.total_rides_offered := OLD.total_rides_offered;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_driver_profiles_protect_admin_fields BEFORE UPDATE ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_protect_admin_fields();
GRANT SELECT, INSERT ON public.driver_profiles TO authenticated;

-- ── What closes an offer in production, statement by statement ──
CREATE FUNCTION stub.driver(p_key text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('driver ' || p_key)::uuid $$;
CREATE FUNCTION stub.ride(p_key text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5('ride ' || p_key)::uuid $$;
CREATE FUNCTION stub.new_driver(p_key text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.users (id) VALUES (md5('user ' || p_key)::uuid);
  INSERT INTO public.driver_profiles (id, user_id, current_location)
  VALUES (stub.driver(p_key), md5('user ' || p_key)::uuid, ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography);
$$;
-- An offer with that many seconds left (negative: its time already ran out and nobody closed it yet).
CREATE FUNCTION stub.offer(p_ride text, p_driver text, p_seconds integer DEFAULT 60) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rides (id) VALUES (stub.ride(p_ride)) ON CONFLICT DO NOTHING;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  VALUES (stub.ride(p_ride), stub.driver(p_driver), now() + make_interval(secs => p_seconds));
$$;
-- accept_ride_v2
CREATE FUNCTION stub.accept(p_ride text, p_driver text) RETURNS void LANGUAGE sql AS $$
  UPDATE ride_offers SET status = 'accepted', responded_at = now() WHERE ride_id = stub.ride(p_ride) AND driver_profile_id = stub.driver(p_driver);
  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = stub.ride(p_ride) AND driver_profile_id <> stub.driver(p_driver) AND status = 'pending';
$$;
-- cancel_ride, admin_cancel_ride
CREATE FUNCTION stub.cancel(p_ride text) RETURNS void LANGUAGE sql AS $$
  UPDATE ride_offers SET status = 'superseded', responded_at = now() WHERE ride_id = stub.ride(p_ride) AND status = 'pending' $$;
-- the job expire-ride-offers, once a minute
CREATE FUNCTION stub.expiry_job() RETURNS void LANGUAGE sql AS $$
  UPDATE ride_offers SET status = 'expired', responded_at = now() WHERE status = 'pending' AND expires_at < now() $$;
-- reject_ride_offer
CREATE FUNCTION stub.refuse(p_ride text, p_driver text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.ride_offers SET status = 'rejected', responded_at = now() WHERE ride_id = stub.ride(p_ride) AND driver_profile_id = stub.driver(p_driver) $$;
-- _driver_cancellation_record (the pause), set_current_vehicle, remove_my_vehicle, tg_vehicles_client_guard
CREATE FUNCTION stub.take_back_from(p_driver text) RETURNS void LANGUAGE sql AS $$
  UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now()) WHERE driver_profile_id = stub.driver(p_driver) AND status = 'pending' $$;
-- raise_ride_fare, and _apply_ride_service_change without the refused ones
CREATE FUNCTION stub.raise_fare(p_ride text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.ride_offers SET status = 'expired', expires_at = now() - make_interval(secs => 121)
   WHERE ride_id = stub.ride(p_ride) AND status IN ('pending', 'expired', 'rejected') $$;
-- dispatch_ride, a new round (its ON CONFLICT)
CREATE FUNCTION stub.offer_again(p_ride text, p_driver text, p_seconds integer DEFAULT 60) RETURNS void LANGUAGE sql AS $$
  UPDATE ride_offers SET status = 'pending', expires_at = now() + make_interval(secs => p_seconds), responded_at = NULL
   WHERE ride_id = stub.ride(p_ride) AND driver_profile_id = stub.driver(p_driver) AND status = 'expired' $$;
-- Time passes: the live offer of a ride is past its deadline.
CREATE FUNCTION stub.time_runs_out(p_ride text, p_driver text) RETURNS void LANGUAGE sql AS $$
  UPDATE ride_offers SET expires_at = now() - interval '1 second' WHERE ride_id = stub.ride(p_ride) AND driver_profile_id = stub.driver(p_driver) $$;
-- N offers accepted, so a case reads as "one more counted offer, or not".
CREATE FUNCTION stub.accepted_before(p_driver text, p_n integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  FOR i IN 1..p_n LOOP
    PERFORM stub.offer('warm ' || p_driver || i, p_driver);
    PERFORM stub.accept('warm ' || p_driver || i, p_driver);
  END LOOP;
END $$;

-- ── History, as production has it ──────────────────────────
-- history: 3 accepted, 1 refused, 2 the job expired, 1 closed by a cancellation after its time ran
-- out, and 5 that do not count: taken by another, canceled in time, taken back, reopened, withdrawn.
CREATE FUNCTION stub.past(p_driver text, p_n integer, p_status text, p_expires interval, p_responded interval, p_withdrawn boolean DEFAULT false)
RETURNS void LANGUAGE sql AS $$
  WITH r AS (INSERT INTO public.rides (id) SELECT gen_random_uuid() FROM generate_series(1, p_n) RETURNING id)
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, offered_at, expires_at, responded_at, withdrawn_at)
  SELECT id, stub.driver(p_driver), p_status, now() - interval '10 days', now() - interval '10 days' + p_expires,
         now() - interval '10 days' + p_responded, CASE WHEN p_withdrawn THEN now() - interval '10 days' END FROM r;
$$;
SELECT stub.new_driver(k) FROM unnest(ARRAY['history', 'history few', 'history none', 'best', 'middle', 'new', 'worst']) k;
SELECT stub.past('history', 3, 'accepted', '60 s', '20 s'), stub.past('history', 1, 'rejected', '60 s', '5 s'),
       stub.past('history', 2, 'expired', '60 s', '80 s'), stub.past('history', 1, 'superseded', '60 s', '70 s'),
       stub.past('history', 1, 'superseded', '60 s', '30 s'), stub.past('history', 1, 'superseded', '60 s', '10 s'),
       stub.past('history', 1, 'expired', '30 s', NULL), stub.past('history', 1, 'expired', '3600 s', '20 s'),
       stub.past('history', 1, 'expired', '30 s', '30 s', true);
SELECT stub.past('history few', 1, 'accepted', '60 s', '20 s'), stub.past('history few', 3, 'expired', '60 s', '80 s'),
       stub.past('history few', 9, 'superseded', '60 s', '20 s');
-- Dispatch: four drivers that differ only in the rate. Before 00857 the two that others beat to the
-- ride read far below what they did.
SELECT stub.past('best', 5, 'accepted', '60 s', '20 s'), stub.past('best', 15, 'superseded', '60 s', '20 s'),
       stub.past('middle', 3, 'accepted', '60 s', '20 s'), stub.past('middle', 3, 'expired', '60 s', '80 s'),
       stub.past('worst', 6, 'expired', '60 s', '80 s');
INSERT INTO public.vehicles (driver_id, type) SELECT stub.driver(k), 'triciclo' FROM unnest(ARRAY['best', 'middle', 'new', 'worst']) k;
-- The rate each one has today: accepted over all, by the trigger that runs in production.
UPDATE public.driver_profiles dp SET acceptance_rate = COALESCE((SELECT least(100.0, round(100.0 * count(*) FILTER (WHERE o.status = 'accepted') / nullif(count(*), 0), 1))
  FROM public.ride_offers o WHERE o.driver_profile_id = dp.id AND o.withdrawn_at IS NULL), 100.0);
CREATE TABLE stub.before AS
  SELECT f.id, f.acceptance_rate, f.composite, row_number() OVER (ORDER BY f.composite DESC, f.id) AS place
    FROM public.find_best_drivers(23.13, -82.36, 'triciclo_basico', 0, 50000) f;
RESET ROLE;
