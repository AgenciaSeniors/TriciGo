-- Scaffold of the rehearsal of migration 00866: the objects the migration touches, copied from
-- production (scripts/sql/live-definitions.sql prints their current definitions and md5). Keep it
-- minimal: only what the migration and tests.sql read or write.
SET client_min_messages = warning;

-- Supabase roles. postgres owns the objects and applies the migration, without superuser (as in
-- production). Roles are shared by every database of the server, so create them only once.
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

-- The live objects, read in production on 26/12/2026 (read only). Tables: only what the function uses.
SET ROLE postgres;
CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  usd_cup_rate numeric NOT NULL,
  fetched_at timestamptz NOT NULL,
  is_current boolean NOT NULL DEFAULT false
);
ALTER TABLE public.exchange_rates ENABLE ROW LEVEL SECURITY;
CREATE POLICY er_select ON public.exchange_rates FOR SELECT USING (true);
-- Production still gives the three roles every permission on the table; without a policy they write nothing.
GRANT ALL ON public.exchange_rates TO anon, authenticated, service_role;

-- What `is_admin()` answers in production, without its helper.
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog' AS
$$ SELECT EXISTS (SELECT 1 FROM users WHERE id = auth.uid() AND role IN ('admin', 'super_admin')) $$;
CREATE OR REPLACE FUNCTION public.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM users
    WHERE id = auth.uid()
      AND role = 'super_admin'
  );
$function$;

CREATE OR REPLACE FUNCTION public.upsert_exchange_rate(p_source text, p_usd_cup_rate numeric, p_fetched_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_is_admin    boolean := false;
  v_cur         numeric;
  v_cur_fetched timestamptz;
  v_max_jump    numeric;
  v_max_age     numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_is_admin := public.is_admin();
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'not authorized to set exchange rate';
    END IF;
  END IF;

  IF p_usd_cup_rate IS NULL OR p_usd_cup_rate < 100 OR p_usd_cup_rate > 5000 THEN
    RAISE EXCEPTION 'exchange rate % out of sane range [100,5000]', p_usd_cup_rate;
  END IF;

  IF NOT v_is_admin THEN
    SELECT usd_cup_rate, fetched_at INTO v_cur, v_cur_fetched FROM exchange_rates WHERE is_current = true LIMIT 1;
    SELECT (value #>> '{}')::numeric INTO v_max_jump FROM platform_config WHERE key = 'exchange_rate_max_jump_pct';
    v_max_jump := COALESCE(v_max_jump, 0.25);
    SELECT (value #>> '{}')::numeric INTO v_max_age FROM platform_config WHERE key = 'exchange_rate_max_age_hours';
    v_max_age := COALESCE(v_max_age, 24);

    IF v_cur IS NOT NULL AND v_cur > 0 AND v_max_jump > 0
       AND v_cur_fetched IS NOT NULL
       AND v_cur_fetched > (now() - make_interval(hours => v_max_age::int))
       AND abs(p_usd_cup_rate - v_cur) / v_cur > v_max_jump THEN
      RAISE EXCEPTION 'exchange rate jump too large: % -> %; limit is % percent. Rejected (set manually if real).',
        v_cur, p_usd_cup_rate, round(v_max_jump * 100, 1);
    END IF;
  END IF;

  UPDATE exchange_rates SET is_current = false WHERE is_current = true;
  INSERT INTO exchange_rates (source, usd_cup_rate, fetched_at, is_current)
  VALUES (p_source, p_usd_cup_rate, p_fetched_at, true);
END;
$function$;
REVOKE ALL ON FUNCTION public.upsert_exchange_rate(text, numeric, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_exchange_rate(text, numeric, timestamptz) TO authenticated, service_role;

INSERT INTO public.users VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'super_admin'), ('00000000-0000-0000-0000-0000000000a2', 'admin'),
  ('00000000-0000-0000-0000-0000000000a3', 'operator'), ('00000000-0000-0000-0000-0000000000a4', 'marketing'),
  ('00000000-0000-0000-0000-0000000000a5', 'customer');
INSERT INTO public.exchange_rates (source, usd_cup_rate, fetched_at, is_current) VALUES ('eltoque_api', 970, now(), true);
RESET ROLE;
DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.upsert_exchange_rate(text,numeric,timestamptz)'::regprocedure)
     <> 'b3439bec317d45dd7e95f5b454fe9df3' THEN
    RAISE EXCEPTION 'the scaffold does not have the production body';
  END IF;
END
$md5$;
