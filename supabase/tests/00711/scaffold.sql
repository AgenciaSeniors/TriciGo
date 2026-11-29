-- Scaffold of the rehearsal of 00711 (reject_ride_offer, TG-41): the columns the new function and the
-- live dispatch_ride read, the real dispatch_ride body (live-bodies.sql, md5-checked below), a
-- find_best_drivers stub that honours the radius it is given, and push triggers that record instead of
-- sending.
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
-- In production postgres is a member of the three API roles (CLAUDE.md, 00630).
GRANT anon, authenticated, service_role TO postgres;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS stub AUTHORIZATION postgres;
-- For the race steps of run.sh: waits (up to 10 s) until p_n sessions whose application_name matches
-- p_app are blocked on a lock (p_lock) or sleeping in pg_sleep (not p_lock). True when they are.
-- Owned by the superuser that builds the scaffold, SECURITY DEFINER: R3 calls it from inside
-- find_best_drivers, where postgres (not a superuser) would not see other sessions' wait_event.
CREATE FUNCTION stub.wait_for(p_app text, p_n int, p_lock boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  FOR i IN 1..200 LOOP
    PERFORM pg_stat_clear_snapshot();
    IF (SELECT count(*) FROM pg_stat_activity
         WHERE datname = current_database() AND application_name LIKE p_app
           AND CASE WHEN p_lock THEN wait_event_type = 'Lock' ELSE wait_event = 'PgSleep' END) >= p_n THEN
      RETURN true;
    END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  RETURN false;
END $$;
GRANT EXECUTE ON FUNCTION stub.wait_for(text, int, boolean) TO PUBLIC;

SET ROLE postgres;

-- What the stubs record.
CREATE TABLE stub.push (id bigint GENERATED ALWAYS AS IDENTITY, kind text, ride_id uuid, driver_profile_id uuid, round int);
CREATE TABLE stub.candidates (driver_profile_id uuid PRIMARY KEY, user_id uuid, distance_m double precision);
CREATE TABLE stub.fbd_calls (radius_m int, at timestamptz DEFAULT clock_timestamp());

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb, updated_at timestamptz DEFAULT now());
-- Production values on 2026-11-29 (CLAUDE.md, "Red de búsqueda de conductores").
INSERT INTO public.platform_config (key, value) VALUES
  ('offer_ttl_seconds', '60'), ('reoffer_cooldown_s', '120'), ('dispatch_offer_limit', '0'),
  ('dispatch_max_radius_m', '50000'), ('dispatch_stage1_seconds', '45'), ('dispatch_stage1_radius_m', '8000'),
  ('low_rating_rider_threshold', '3.0');

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (id uuid PRIMARY KEY, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES public.users(id),
  acceptance_rate numeric, total_rides_offered integer);
CREATE TABLE public.customer_profiles (user_id uuid PRIMARY KEY, rating_avg numeric);
CREATE TABLE public.user_blocks (blocker_id uuid NOT NULL, blocked_id uuid NOT NULL);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES public.users(id), driver_id uuid,
  status public.ride_status NOT NULL DEFAULT 'searching', created_at timestamptz NOT NULL DEFAULT now(),
  scheduled_at timestamptz, is_scheduled boolean DEFAULT false, corporate_account_id uuid,
  service_type text NOT NULL DEFAULT 'moto_standard', ride_mode text DEFAULT 'passenger',
  pickup_location geography(Point, 4326), estimated_distance_m integer,
  dispatch_round integer DEFAULT 0, last_dispatched_at timestamptz);
CREATE TABLE public.delivery_details (ride_id uuid PRIMARY KEY, package_category text, estimated_weight_kg numeric,
  package_length_cm integer, package_width_cm integer, package_height_cm integer);
-- 00120: the statuses, one offer per driver and ride; clients have no write on the table.
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','expired','superseded')),
  composite_score numeric, distance_m double precision, offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, responded_at timestamptz, UNIQUE (ride_id, driver_profile_id));
REVOKE INSERT, UPDATE, DELETE ON public.ride_offers FROM authenticated, anon;
-- 00123
CREATE TABLE public.rpc_attempt_log (id bigint GENERATED ALWAYS AS IDENTITY, rpc_name text NOT NULL, caller_uid uuid,
  target_id uuid, outcome text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());

-- Production signatures (log_rpc_attempt: 00123; find_best_drivers: 00524).
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric) RETURNS numeric
LANGUAGE sql STABLE AS
$$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM public.platform_config WHERE key = p_key), p_fallback) $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text,
  p_metadata jsonb DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;
-- Every candidate within the radius it is given (0 = no limit), nearest first, as the live one ranks
-- them. rehearsal.fbd_fail = '1' makes it raise, to test a dispatch that errors; rehearsal.fbd_wait_for =
-- an application_name pattern makes it wait until such a session is blocked on a lock (race R3).
CREATE FUNCTION public.find_best_drivers(p_pickup_lat double precision, p_pickup_lng double precision,
  p_service_type text, p_limit integer DEFAULT 5, p_radius_m integer DEFAULT 5000, p_is_delivery boolean DEFAULT false,
  p_estimated_trip_distance_m integer DEFAULT NULL::integer, p_package_category text DEFAULT NULL::text,
  p_estimated_weight_kg numeric DEFAULT NULL::numeric, p_package_length_cm integer DEFAULT NULL::integer,
  p_package_width_cm integer DEFAULT NULL::integer, p_package_height_cm integer DEFAULT NULL::integer,
  p_corporate_account_id uuid DEFAULT NULL::uuid)
RETURNS TABLE(id uuid, user_id uuid, distance_m double precision, match_score numeric, rating numeric,
  acceptance_rate numeric, composite double precision)
LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('rehearsal.fbd_fail', true), '') = '1' THEN
    RAISE EXCEPTION 'rehearsal: find_best_drivers failed';
  END IF;
  IF coalesce(current_setting('rehearsal.fbd_wait_for', true), '') <> '' THEN
    PERFORM stub.wait_for(current_setting('rehearsal.fbd_wait_for'), 1, true);
  END IF;
  INSERT INTO stub.fbd_calls (radius_m) VALUES (p_radius_m);
  RETURN QUERY
    SELECT c.driver_profile_id, c.user_id, c.distance_m, 50::numeric, 5::numeric, 1::numeric, 1 - c.distance_m / 100000
      FROM stub.candidates c
     WHERE p_radius_m <= 0 OR c.distance_m <= p_radius_m
     ORDER BY c.distance_m
     LIMIT (CASE WHEN p_limit > 0 THEN p_limit END);
END $$;

-- The live bodies.
\ir live-bodies.sql
-- 00630: only its owner and service_role can run dispatch_ride. 00685: the same for the helper.
REVOKE EXECUTE ON FUNCTION public.dispatch_ride(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_ride(uuid, integer) TO service_role;
REVOKE ALL ON FUNCTION public._dispatch_same_test_world(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._dispatch_same_test_world(uuid, uuid) TO service_role;

-- The pushes, recorded: the driver's offer (insert and re-arm, as trg_notify_driver_new_offer and
-- trg_notify_driver_reoffer) and the rider's "Seguimos buscando" of rounds 2 and 3 (notify_dispatch_retry).
CREATE FUNCTION public.notify_driver_new_offer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO stub.push (kind, ride_id, driver_profile_id) VALUES ('driver_offer', NEW.ride_id, NEW.driver_profile_id);
  RETURN NEW;
END $$;
CREATE FUNCTION public.notify_dispatch_retry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'searching' AND NEW.dispatch_round > OLD.dispatch_round AND NEW.dispatch_round IN (2, 3) THEN
    INSERT INTO stub.push (kind, ride_id, round) VALUES ('rider_searching', NEW.id, NEW.dispatch_round);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_notify_driver_new_offer AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER trg_notify_driver_reoffer AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (old.status = 'expired' AND new.status = 'pending')
  EXECUTE FUNCTION public.notify_driver_new_offer();
CREATE TRIGGER trg_notify_dispatch_retry AFTER UPDATE OF dispatch_round ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.notify_dispatch_retry();
-- The KPI triggers of production (00152, 00155; bodies of 00412): every offer insert and every status
-- change updates the driver's driver_profiles row.
CREATE TRIGGER ride_offers_increment_offered AFTER INSERT ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_increment_offered();
CREATE TRIGGER ride_offers_refresh_acceptance AFTER UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offer_refresh_acceptance();

DO $md5$
BEGIN
  IF (SELECT md5(prosrc) || '/' || length(prosrc) FROM pg_proc
       WHERE oid = 'public.dispatch_ride(uuid,integer)'::regprocedure) IS DISTINCT FROM '36b69c9e4c3cb6235d780e41099ea150/5837' THEN
    RAISE EXCEPTION 'scaffold: dispatch_ride is not the production body';
  END IF;
  -- The two KPI trigger bodies as 00412 writes them (production to be confirmed, see the PR).
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_ride_offer_increment_offered()'::regprocedure)
       IS DISTINCT FROM '34482879e7d798ba9c96c5c8ae67a993'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_ride_offer_refresh_acceptance()'::regprocedure)
       IS DISTINCT FROM '3643ec69ce31c4bef3081e52fde629c4' THEN
    RAISE EXCEPTION 'scaffold: a KPI trigger is not the 00412 body';
  END IF;
END $md5$;

-- Fixtures shared by the race steps of run.sh and by tests.sql. Riders R (a1) and R2 (a2), a user X
-- with no driver profile (a9); drivers D1 at 2 km, D2 at 3 km, D3 at 20 km (outside the 8 km stage-1
-- radius), D4 (never a candidate).
INSERT INTO public.users (id) VALUES
  ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000a9'), ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000d2'), ('00000000-0000-0000-0000-0000000000d3'),
  ('00000000-0000-0000-0000-0000000000d4');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-00000000dd02', '00000000-0000-0000-0000-0000000000d2'),
  ('00000000-0000-0000-0000-00000000dd03', '00000000-0000-0000-0000-0000000000d3'),
  ('00000000-0000-0000-0000-00000000dd04', '00000000-0000-0000-0000-0000000000d4');

-- Sets who the candidates are: D1 2 km, D2 3 km, D3 20 km.
CREATE FUNCTION stub.set_candidates(p_ids text[]) RETURNS void LANGUAGE sql AS $$
  DELETE FROM stub.candidates;
  INSERT INTO stub.candidates (driver_profile_id, user_id, distance_m)
  SELECT dp.id, dp.user_id, v.d
    FROM (VALUES ('D1', '00000000-0000-0000-0000-00000000dd01'::uuid, 2000::float8),
                 ('D2', '00000000-0000-0000-0000-00000000dd02'::uuid, 3000),
                 ('D3', '00000000-0000-0000-0000-00000000dd03'::uuid, 20000)) v(k, id, d)
    JOIN public.driver_profiles dp ON dp.id = v.id
   WHERE v.k = ANY (p_ids);
$$;
-- A searching ride created p_age_s ago in Havana, dispatched once by the live dispatch_ride (round 1),
-- as its insert trigger does.
CREATE FUNCTION stub.new_ride(p_id uuid, p_age_s int, p_customer uuid DEFAULT '00000000-0000-0000-0000-0000000000a1')
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.rides (id, customer_id, created_at, pickup_location, estimated_distance_m)
  VALUES (p_id, p_customer, now() - make_interval(secs => p_age_s),
          ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 4000);
  RETURN public.dispatch_ride(p_id);
END $$;
-- Calls reject_ride_offer as a signed-in user (p_uid NULL: a session without sub). p_seen is the
-- offer_expires_at of the card; by default the offer's current expiry, as the app sends it.
CREATE FUNCTION stub.reject_as(p_uid uuid, p_ride uuid, p_seen timestamptz DEFAULT 'infinity') RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  IF p_seen = 'infinity' THEN
    SELECT o.expires_at INTO p_seen FROM public.ride_offers o JOIN public.driver_profiles dp ON dp.id = o.driver_profile_id
     WHERE o.ride_id = p_ride AND dp.user_id = p_uid;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  SET LOCAL ROLE authenticated;
  v := public.reject_ride_offer(p_ride, p_seen);
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $$;
GRANT USAGE ON SCHEMA stub TO PUBLIC;

RESET ROLE;
