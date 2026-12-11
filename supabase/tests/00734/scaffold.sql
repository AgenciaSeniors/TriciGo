-- Scaffold of the rehearsal of 00734: the objects the migration reads, copied from production on
-- 2026-12-09 (_third_party_person_name md5 5cf3955820fc9db845f8831fb791fc22, get_assigned_driver_info
-- md5 64a20930268f6a20298273435e73f3bf, checked below), and the columns of rides, driver_profiles
-- and users that the function and the checks use. Owned by postgres, as in production, with the
-- Supabase default privileges (every new function in public executable by anon, authenticated and
-- service_role), so a migration that forgets its REVOKE leaves anon able to call it.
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

SET ROLE postgres;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (
  id         uuid PRIMARY KEY,
  full_name  text,
  phone      text,
  avatar_url text,
  role       text NOT NULL DEFAULT 'customer'
);
CREATE TABLE public.driver_profiles (
  id                    uuid PRIMARY KEY,
  user_id               uuid NOT NULL REFERENCES public.users(id),
  rating_avg            numeric DEFAULT 5.0,
  total_rides_completed integer DEFAULT 0
);
CREATE TABLE public.rides (
  id           uuid PRIMARY KEY,
  customer_id  uuid NOT NULL REFERENCES public.users(id),
  driver_id    uuid REFERENCES public.driver_profiles(id),
  status       public.ride_status NOT NULL DEFAULT 'searching',
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
-- As in production: RLS on, and no policy lets a rider read another person's rows.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.users, public.driver_profiles, public.rides TO authenticated, service_role;

-- is_admin, as far as get_assigned_driver_info needs it (00592 shape: false without a session).
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin', 'super_admin'));
END
$$;

-- 00635, the live body.
CREATE OR REPLACE FUNCTION public._third_party_person_name(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH w AS (
    SELECT t.word, row_number() OVER (ORDER BY t.ord) AS n
    FROM (
      SELECT regexp_replace(s.word, '[^A-Za-zÀ-ÖØ-öø-ÿ''-]', '', 'g') AS word, s.ord
      FROM regexp_split_to_table(coalesce(p_name, ''), '\s+') WITH ORDINALITY AS s(word, ord)
    ) t
    WHERE t.word ~ '[A-Za-zÀ-ÖØ-öø-ÿ]'
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM w WHERE n = 2) THEN (SELECT left(word, 20) FROM w WHERE n = 1)
    ELSE (SELECT left(word, 20) FROM w WHERE n = 1) || ' ' || (SELECT upper(left(word, 1)) FROM w WHERE n = 2) || '.'
  END;
$function$;
REVOKE ALL ON FUNCTION public._third_party_person_name(text) FROM PUBLIC, anon, authenticated, service_role;

-- 00180, the live body: the 24-hour window this migration keeps.
CREATE OR REPLACE FUNCTION public.get_assigned_driver_info(p_driver_profile_id uuid)
 RETURNS TABLE(user_id uuid, rating_avg numeric, total_rides_completed integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT
    dp.user_id,
    dp.rating_avg,
    dp.total_rides_completed
  FROM driver_profiles dp
  WHERE dp.id = p_driver_profile_id
    AND (
      -- Caller is the rider with an active or recent ride with this driver.
      EXISTS (
        SELECT 1 FROM rides r
        WHERE r.driver_id = dp.id
          AND r.customer_id = (SELECT auth.uid())
          AND r.created_at > NOW() - INTERVAL '24 hours'
      )
      -- The driver themselves can read it (covered by RLS too, but
      -- this RPC stays usable from the driver app without surprises).
      OR dp.user_id = (SELECT auth.uid())
      -- Platform admins.
      OR is_admin()
    );
$function$;
REVOKE ALL ON FUNCTION public.get_assigned_driver_info(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_assigned_driver_info(uuid) TO authenticated, service_role;

RESET ROLE;

-- The copies above are the production bodies, or the rehearsal does not test production.
DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._third_party_person_name(text)'::regprocedure)
     <> '5cf3955820fc9db845f8831fb791fc22' THEN
    RAISE EXCEPTION 'scaffold: _third_party_person_name is not the production body';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_assigned_driver_info(uuid)'::regprocedure)
     <> '64a20930268f6a20298273435e73f3bf' THEN
    RAISE EXCEPTION 'scaffold: get_assigned_driver_info is not the production body';
  END IF;
END
$md5$;
