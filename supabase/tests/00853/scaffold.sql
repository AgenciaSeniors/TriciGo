-- Scaffold of the rehearsal of 00853 (the acceptance rate leaves out the rides another driver took): the
-- tables and triggers of the offers, and the live functions the migration patches (live-bodies.sql,
-- checked by md5 at the end). PostGIS, as in production: find_best_drivers runs for real.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TYPE public.vehicle_type AS ENUM ('triciclo', 'moto', 'auto', 'confort', 'bicicleta');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'driver');
CREATE TABLE public.cities (id uuid PRIMARY KEY, is_active boolean);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE REFERENCES public.users(id),
  status public.driver_status NOT NULL DEFAULT 'approved', is_online boolean NOT NULL DEFAULT false,
  current_location geography, rating_avg numeric NOT NULL DEFAULT 5, total_rides integer NOT NULL DEFAULT 0,
  total_rides_completed integer NOT NULL DEFAULT 0, total_rides_offered integer DEFAULT 0,
  city_id uuid, is_financially_eligible boolean NOT NULL DEFAULT true, match_score numeric NOT NULL DEFAULT 50,
  acceptance_rate numeric DEFAULT 100.0, is_on_break boolean NOT NULL DEFAULT false, cargo_only boolean NOT NULL DEFAULT false,
  last_heartbeat_at timestamptz, preferences jsonb NOT NULL DEFAULT '{}', custom_per_km_rate_cup integer,
  quota_blocked boolean DEFAULT false, approved_at timestamptz, suspended_at timestamptz, suspended_reason text);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  type public.vehicle_type NOT NULL DEFAULT 'moto', is_active boolean NOT NULL DEFAULT true, accepts_cargo boolean NOT NULL DEFAULT false,
  accepted_cargo_categories text[], max_cargo_weight_kg numeric, max_cargo_length_cm integer, max_cargo_width_cm integer, max_cargo_height_cm integer);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY, is_fleet_owner boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid NOT NULL);
CREATE TABLE public.fleet_members (id uuid PRIMARY KEY, fleet_id uuid NOT NULL, driver_id uuid, status text NOT NULL);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid, status public.ride_status NOT NULL DEFAULT 'searching',
  created_at timestamptz NOT NULL DEFAULT now(), accepted_at timestamptz);
CREATE TABLE public.ride_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  from_status public.ride_status, to_status public.ride_status NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ride_driver_exclusions (
  ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL, PRIMARY KEY (ride_id, driver_profile_id));
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status = ANY (ARRAY['pending', 'accepted', 'rejected', 'expired', 'superseded'])),
  composite_score numeric, distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '60 seconds', responded_at timestamptz, vehicle_id uuid,
  withdrawn_at timestamptz, UNIQUE (ride_id, driver_profile_id));
CREATE INDEX ride_offers_driver_status_idx ON public.ride_offers (driver_profile_id, status, expires_at);

-- Helpers the live bodies call. Only their answers matter here.
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_default) $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT COALESCE((SELECT role = 'admin' FROM public.users WHERE id = auth.uid()), false) $$;
CREATE FUNCTION public._md_driver_allowed(uuid, text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._driver_offers_paused(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._ride_refused_by_mode(p_ride public.rides, p_driver uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
-- As in production (00670).
CREATE OR REPLACE FUNCTION public.cuba_tz(p_at timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$ SELECT CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END $function$;
\ir live-bodies.sql

CREATE TRIGGER ride_offers_clear_withdrawn BEFORE UPDATE OF status ON public.ride_offers FOR EACH ROW
  WHEN (NEW.status = 'pending' AND OLD.status <> 'pending') EXECUTE FUNCTION public.tg_ride_offers_clear_withdrawn();
CREATE TRIGGER ride_offers_increment_offered AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_increment_offered();
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();
CREATE TRIGGER ride_offers_withdraw_check AFTER INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_withdraw_check();
CREATE TRIGGER trg_driver_profiles_protect_insert BEFORE INSERT ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_protect_insert();

ALTER TABLE public.ride_offers ENABLE ROW LEVEL SECURITY;
CREATE POLICY ro_select_driver ON public.ride_offers FOR SELECT
  USING (driver_profile_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())) OR public.is_admin());
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY dp_own ON public.driver_profiles TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
GRANT SELECT ON public.ride_offers TO authenticated;
GRANT SELECT, INSERT ON public.driver_profiles TO authenticated;

-- What the view of the panel adds for a low rate (driver_churn_risk, 00286, only that part of it).
CREATE VIEW public.churn_points AS
SELECT id, CASE WHEN COALESCE(acceptance_rate, 100) < 50 THEN 20 WHEN COALESCE(acceptance_rate, 100) < 70 THEN 10 ELSE 0 END AS points
FROM public.driver_profiles;

-- ── What the drivers had before the migration ───────────────────────────────
-- t_offers(driver, status, n) makes n offers with that status, through the live triggers: 'expired' as the
-- expiry job does it, once their time has run out, and the others with time left.
CREATE FUNCTION public.t_driver(p_n integer, p_online boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := ('00000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid;
BEGIN
  INSERT INTO public.users (id) VALUES (v_id);
  INSERT INTO public.driver_profiles (id, user_id, is_online, last_heartbeat_at, current_location)
  VALUES (v_id, v_id, p_online, CASE WHEN p_online THEN now() END, ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography);
  INSERT INTO public.vehicles (driver_id) VALUES (v_id);
  RETURN v_id;
END $$;
CREATE FUNCTION public.t_offers(p_driver uuid, p_status text, p_n integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_ride uuid;
BEGIN
  FOR i IN 1 .. p_n LOOP
    INSERT INTO public.rides DEFAULT VALUES RETURNING id INTO v_ride;
    INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES (v_ride, p_driver);
    IF p_status = 'expired' THEN
      UPDATE public.ride_offers SET expires_at = now() - interval '10 seconds' WHERE ride_id = v_ride AND driver_profile_id = p_driver;
    END IF;
    IF p_status <> 'pending' THEN
      UPDATE public.ride_offers SET status = p_status, responded_at = now() WHERE ride_id = v_ride AND driver_profile_id = p_driver;
    END IF;
  END LOOP;
END $$;

SELECT public.t_offers(public.t_driver(1), 'superseded', 12), public.t_offers(public.t_driver(2, true), 'accepted', 3);
-- 2: 3 accepted, 1 rejected, 2 expired, 6 taken by another, 1 pending: 50 % of the six that count.
SELECT public.t_offers(d, 'rejected', 1), public.t_offers(d, 'expired', 2), public.t_offers(d, 'superseded', 6), public.t_offers(d, 'pending', 1)
FROM (SELECT '00000000-0000-4000-8000-000000000002'::uuid AS d) x;
-- 3: four that count, one short. 4: five that count, one of them accepted.
SELECT public.t_offers(public.t_driver(3), 'accepted', 4), public.t_offers(public.t_driver(4), 'expired', 4);
SELECT public.t_offers('00000000-0000-4000-8000-000000000004', 'accepted', 1);
-- 5: never got an offer. 6: two expired, and three the server closed with time left (no function that does
-- it writes responded_at): one of them when he turned on "Solo mensajería".
SELECT public.t_driver(5), public.t_offers(public.t_driver(6), 'expired', 2);
SELECT public.t_offers('00000000-0000-4000-8000-000000000006', 'pending', 3);
UPDATE public.ride_offers SET status = 'expired', expires_at = LEAST(expires_at, now())
 WHERE driver_profile_id = '00000000-0000-4000-8000-000000000006' AND status = 'pending';
UPDATE public.ride_offers SET withdrawn_at = now() WHERE id = (
  SELECT id FROM public.ride_offers WHERE driver_profile_id = '00000000-0000-4000-8000-000000000006' AND responded_at IS NULL LIMIT 1);
-- 7: five accepted, and one that another driver took and the release of that driver left as expired.
SELECT public.t_offers(public.t_driver(7), 'accepted', 5), public.t_offers('00000000-0000-4000-8000-000000000007', 'superseded', 1);
DO $old$
DECLARE v_ride uuid;
BEGIN
  SELECT ride_id INTO v_ride FROM public.ride_offers
   WHERE driver_profile_id = '00000000-0000-4000-8000-000000000007' AND status = 'superseded';
  -- accept_ride_v2 stamps the two with the now() of one transaction.
  UPDATE public.ride_offers SET responded_at = now() WHERE ride_id = v_ride;
  INSERT INTO public.ride_transitions (ride_id, from_status, to_status) VALUES (v_ride, 'searching', 'accepted');
  PERFORM public._reopen_ride_offers(v_ride, '00000000-0000-4000-8000-000000000001');
END $old$;

-- 8: five accepted, and five he let expire before another driver took those rides (one of them, before
-- the rider canceled). Those five are his.
SELECT public.t_offers(public.t_driver(8), 'accepted', 5), public.t_offers('00000000-0000-4000-8000-000000000008', 'expired', 5);
INSERT INTO public.ride_transitions (ride_id, from_status, to_status, created_at)
SELECT ride_id, 'searching', 'accepted', responded_at + interval '3 minutes' FROM public.ride_offers
 WHERE driver_profile_id = '00000000-0000-4000-8000-000000000008' AND status = 'expired';
UPDATE public.ride_transitions t SET to_status = 'canceled', created_at = o.responded_at
  FROM public.ride_offers o WHERE o.ride_id = t.ride_id AND o.id = (
    SELECT id FROM public.ride_offers WHERE driver_profile_id = '00000000-0000-4000-8000-000000000008' AND status = 'expired' LIMIT 1);

-- One of those five was reopened later, with a deadline that is after the time it had been closed.
UPDATE public.ride_offers SET expires_at = responded_at + interval '10 minutes' WHERE id = (
  SELECT o.id FROM public.ride_offers o JOIN public.ride_transitions t USING (ride_id)
   WHERE o.driver_profile_id = '00000000-0000-4000-8000-000000000008' AND t.to_status = 'accepted' LIMIT 1);
-- 9: five accepted, and five rides another driver took: three with time left, and two when his time had
-- run out and the expiry job had not run yet.
SELECT public.t_offers(public.t_driver(9), 'accepted', 5), public.t_offers('00000000-0000-4000-8000-000000000009', 'superseded', 5);
UPDATE public.ride_offers SET expires_at = responded_at - interval '20 seconds' WHERE id IN (
  SELECT id FROM public.ride_offers WHERE driver_profile_id = '00000000-0000-4000-8000-000000000009' AND status = 'superseded' LIMIT 2);

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('tg_ride_offer_refresh_acceptance', '8e41f4bab75a8ca29c6a4c9b6b4a96cd'), ('tg_ride_offer_increment_offered', '34482879e7d798ba9c96c5c8ae67a993'),
    ('tg_ride_offers_clear_withdrawn', '01dcb9c47f64083cda7ca98237a67162'), ('tg_ride_offers_withdraw_check', 'd3fe22cdbc0402fcadf53266bd71ff52'),
    ('_reopen_ride_offers', 'b3c929242d1d033321c1f613748f52e6'), ('tg_driver_profiles_protect_insert', '058a94b679a9a9c635e507aa61b26d9f'),
    ('find_best_drivers', 'f4abe7a5cb6db92d05af35ce78b50afb')) v(fn, want)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = r.fn AND pronamespace = 'public'::regnamespace) IS DISTINCT FROM r.want THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', r.fn;
    END IF;
  END LOOP;
END $md5$;
RESET ROLE;
