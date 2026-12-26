-- Scaffold of the rehearsal: rides with the columns that the share link uses, and production's
-- body of generate_share_token_on_accept (md5 read on 2026-12-24 and checked below).
-- Stub: extensions.gen_random_bytes, which is pgcrypto's in production.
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

CREATE SCHEMA extensions AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;
SET ROLE postgres;
CREATE FUNCTION extensions.gen_random_bytes(integer) RETURNS bytea LANGUAGE sql AS
$$ SELECT substring(decode(replace(gen_random_uuid()::text, '-', ''), 'hex') FROM 1 FOR $1) $$;
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'completed', 'canceled');
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  status public.ride_status NOT NULL DEFAULT 'searching',
  share_token text
);
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select ON public.rides FOR SELECT USING (customer_id = auth.uid());
CREATE POLICY r_insert ON public.rides FOR INSERT WITH CHECK (customer_id = auth.uid());
CREATE POLICY r_update ON public.rides FOR UPDATE USING (customer_id = auth.uid());
GRANT SELECT, INSERT, UPDATE ON public.rides TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.generate_share_token_on_accept()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.status = 'accepted' AND OLD.status = 'searching' AND NEW.share_token IS NULL THEN
    NEW.share_token := encode(extensions.gen_random_bytes(12), 'hex');
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_share_token_on_accept BEFORE UPDATE ON public.rides FOR EACH ROW
  WHEN (new.status = 'accepted' AND old.status = 'searching') EXECUTE FUNCTION public.generate_share_token_on_accept();
RESET ROLE;
DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'generate_share_token_on_accept') <> 'cac582dbc0ab24e1f530486ab6d6da2b' THEN
    RAISE EXCEPTION 'generate_share_token_on_accept is not the production body';
  END IF;
END $md5$;
