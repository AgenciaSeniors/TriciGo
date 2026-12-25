-- Scaffold of the rehearsal of migration 00850: the thirteen tables with only the columns their
-- policies and the tests read, and every policy and grant they have in production, read on
-- 2026-12-25 (the md5 of each expression that calls is_admin() is checked by the migration itself).
-- It ends by recording what every kind of caller can read and write, before the migration.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
ALTER ROLE service_role BYPASSRLS;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  select
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

-- "note" is what the tests write; "filler" gives the rows of the measurements their real width.
CREATE TABLE public.users (id uuid PRIMARY KEY, role public.user_role NOT NULL DEFAULT 'customer', created_at timestamptz NOT NULL DEFAULT now(), note text, filler text);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid UNIQUE NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(), note text, filler text);
CREATE TABLE public.rides (id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES public.users(id), driver_id uuid REFERENCES public.driver_profiles(id), status public.ride_status NOT NULL DEFAULT 'searching', created_at timestamptz NOT NULL DEFAULT now(), note text, filler text);
CREATE TABLE public.ride_offers (id uuid PRIMARY KEY, ride_id uuid NOT NULL REFERENCES public.rides(id), driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id), status text NOT NULL DEFAULT 'pending', expires_at timestamptz NOT NULL, note text);
CREATE TABLE public.ride_messages (id uuid PRIMARY KEY, ride_id uuid NOT NULL REFERENCES public.rides(id), sender_id uuid NOT NULL, note text);
CREATE TABLE public.ride_location_events (id uuid PRIMARY KEY, ride_id uuid NOT NULL REFERENCES public.rides(id), driver_id uuid NOT NULL, note text);
CREATE TABLE public.driver_documents (id uuid PRIMARY KEY, driver_id uuid NOT NULL REFERENCES public.driver_profiles(id), note text);
CREATE TABLE public.notifications (id uuid PRIMARY KEY, user_id uuid NOT NULL, note text);
CREATE TABLE public.support_tickets (id uuid PRIMARY KEY, user_id uuid NOT NULL, note text);
CREATE TABLE public.wallet_accounts (id uuid PRIMARY KEY, user_id uuid NOT NULL, note text);
CREATE TABLE public.ledger_transactions (id uuid PRIMARY KEY, created_by uuid, note text);
CREATE TABLE public.ledger_entries (id uuid PRIMARY KEY, transaction_id uuid, account_id uuid NOT NULL, note text);
CREATE TABLE public.audit_log (id uuid PRIMARY KEY, changed_by uuid, note text);
CREATE INDEX idx_rides_customer_status ON public.rides USING btree (customer_id, status, created_at DESC);
CREATE INDEX idx_rides_driver_status ON public.rides USING btree (driver_id, status, created_at DESC);

CREATE FUNCTION public.current_user_role() RETURNS public.user_role LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
  SELECT COALESCE(
    (SELECT role FROM users WHERE id = auth.uid()),
    'customer'::user_role
  );
$$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, extensions, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$$;
CREATE FUNCTION public.is_marketing() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() = 'marketing';
END;
$$;
CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() = 'operator';
END;
$$;
-- anon cannot ask for a role (00517); is_admin() answers false before asking (00592).
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

GRANT ALL ON public.audit_log TO anon;
GRANT ALL ON public.audit_log TO authenticated;
GRANT ALL ON public.audit_log TO service_role;
GRANT SELECT, REFERENCES ON public.driver_documents TO anon;
GRANT INSERT, SELECT, UPDATE, REFERENCES ON public.driver_documents TO authenticated;
GRANT ALL ON public.driver_documents TO service_role;
GRANT SELECT, REFERENCES ON public.driver_profiles TO anon;
GRANT INSERT, SELECT, UPDATE, REFERENCES ON public.driver_profiles TO authenticated;
GRANT ALL ON public.driver_profiles TO service_role;
GRANT SELECT, REFERENCES, TRIGGER ON public.ledger_entries TO anon;
GRANT SELECT, REFERENCES, TRIGGER ON public.ledger_entries TO authenticated;
GRANT ALL ON public.ledger_entries TO service_role;
GRANT SELECT, REFERENCES, TRIGGER ON public.ledger_transactions TO anon;
GRANT SELECT, REFERENCES, TRIGGER ON public.ledger_transactions TO authenticated;
GRANT ALL ON public.ledger_transactions TO service_role;
GRANT ALL ON public.notifications TO anon;
GRANT ALL ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;
GRANT SELECT ON public.ride_location_events TO anon;
GRANT INSERT, SELECT ON public.ride_location_events TO authenticated;
GRANT ALL ON public.ride_location_events TO service_role;
GRANT ALL ON public.ride_messages TO anon;
GRANT ALL ON public.ride_messages TO authenticated;
GRANT ALL ON public.ride_messages TO service_role;
GRANT ALL ON public.ride_offers TO anon;
GRANT SELECT, TRUNCATE, REFERENCES, TRIGGER ON public.ride_offers TO authenticated;
GRANT ALL ON public.ride_offers TO service_role;
GRANT INSERT, SELECT, UPDATE, DELETE, REFERENCES ON public.rides TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, REFERENCES ON public.rides TO authenticated;
GRANT ALL ON public.rides TO service_role;
GRANT ALL ON public.support_tickets TO anon;
GRANT ALL ON public.support_tickets TO authenticated;
GRANT ALL ON public.support_tickets TO service_role;
GRANT SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.users TO anon;
GRANT SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.users TO authenticated;
GRANT ALL ON public.users TO service_role;
GRANT SELECT, REFERENCES, TRIGGER ON public.wallet_accounts TO anon;
GRANT SELECT, REFERENCES, TRIGGER ON public.wallet_accounts TO authenticated;
GRANT ALL ON public.wallet_accounts TO service_role;

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_location_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_accounts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "al_select" ON public.audit_log FOR SELECT TO public
  USING (is_admin());
CREATE POLICY "dd_admin_insert" ON public.driver_documents FOR INSERT TO public
  WITH CHECK (is_admin());
CREATE POLICY "dd_admin_select" ON public.driver_documents FOR SELECT TO public
  USING (is_admin());
CREATE POLICY "dd_insert" ON public.driver_documents FOR INSERT TO public
  WITH CHECK ((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))));
CREATE POLICY "dd_select" ON public.driver_documents FOR SELECT TO public
  USING (((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))) OR is_admin()));
CREATE POLICY "dd_update" ON public.driver_documents FOR UPDATE TO public
  USING (is_admin());
CREATE POLICY "driver_documents_select_operator" ON public.driver_documents FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "dp_admin_select" ON public.driver_profiles FOR SELECT TO public
  USING (is_admin());
CREATE POLICY "dp_insert" ON public.driver_profiles FOR INSERT TO public
  WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY "dp_select_own" ON public.driver_profiles FOR SELECT TO authenticated
  USING (((user_id = ( SELECT auth.uid() AS uid)) OR is_admin()));
CREATE POLICY "dp_update_own" ON public.driver_profiles FOR UPDATE TO public
  USING (((user_id = ( SELECT auth.uid() AS uid)) OR is_admin()));
CREATE POLICY "driver_profiles_select_operator" ON public.driver_profiles FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "le_select" ON public.ledger_entries FOR SELECT TO public
  USING (((account_id IN ( SELECT wallet_accounts.id
   FROM wallet_accounts
  WHERE (wallet_accounts.user_id = ( SELECT auth.uid() AS uid)))) OR is_admin()));
CREATE POLICY "ledger_entries_select_operator" ON public.ledger_entries FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "ledger_transactions_select_operator" ON public.ledger_transactions FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "lt_select" ON public.ledger_transactions FOR SELECT TO public
  USING (((created_by = ( SELECT auth.uid() AS uid)) OR is_admin()));
CREATE POLICY "notification_insert" ON public.notifications FOR INSERT TO public
  WITH CHECK (is_admin());
CREATE POLICY "notification_select" ON public.notifications FOR SELECT TO public
  USING (((user_id = auth.uid()) OR is_admin()));
CREATE POLICY "notification_update" ON public.notifications FOR UPDATE TO public
  USING (((user_id = auth.uid()) OR is_admin()));
CREATE POLICY "rl_insert" ON public.ride_location_events FOR INSERT TO public
  WITH CHECK ((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))));
CREATE POLICY "rl_select" ON public.ride_location_events FOR SELECT TO public
  USING ((is_admin() OR ((ride_id, driver_id) IN ( SELECT rides.id,
    rides.driver_id
   FROM rides
  WHERE (rides.customer_id = ( SELECT auth.uid() AS uid)))) OR (ride_id IN ( SELECT rides.id
   FROM rides
  WHERE ((rides.customer_id = ( SELECT auth.uid() AS uid)) AND (rides.driver_id IS NULL)))) OR ((ride_id, driver_id) IN ( SELECT r.id,
    r.driver_id
   FROM rides r
  WHERE ((r.driver_id IN ( SELECT dp.id
           FROM driver_profiles dp
          WHERE (dp.user_id = ( SELECT auth.uid() AS uid)))) AND (r.status = ANY (ARRAY['accepted'::ride_status, 'driver_en_route'::ride_status, 'arrived_at_pickup'::ride_status, 'in_progress'::ride_status, 'arrived_at_destination'::ride_status, 'disputed'::ride_status])))))));
CREATE POLICY "ride_messages_select_operator" ON public.ride_messages FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "rm_insert" ON public.ride_messages FOR INSERT TO public
  WITH CHECK (((sender_id = auth.uid()) AND ((ride_id IN ( SELECT rides.id
   FROM rides
  WHERE (rides.customer_id = auth.uid()))) OR (ride_id IN ( SELECT r.id
   FROM (rides r
     JOIN driver_profiles dp ON ((r.driver_id = dp.id)))
  WHERE (dp.user_id = auth.uid()))))));
CREATE POLICY "rm_select" ON public.ride_messages FOR SELECT TO public
  USING ((is_admin() OR (ride_id IN ( SELECT rides.id
   FROM rides
  WHERE (rides.customer_id = ( SELECT auth.uid() AS uid)))) OR (ride_id IN ( SELECT r.id
   FROM (rides r
     JOIN driver_profiles dp ON ((r.driver_id = dp.id)))
  WHERE ((dp.user_id = ( SELECT auth.uid() AS uid)) AND (r.status = ANY (ARRAY['accepted'::ride_status, 'driver_en_route'::ride_status, 'arrived_at_pickup'::ride_status, 'in_progress'::ride_status, 'arrived_at_destination'::ride_status, 'disputed'::ride_status])))))));
CREATE POLICY "ro_select_driver" ON public.ride_offers FOR SELECT TO public
  USING (((driver_profile_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))) OR is_admin()));
CREATE POLICY "r_admin_select" ON public.rides FOR SELECT TO public
  USING (is_admin());
CREATE POLICY "r_insert" ON public.rides FOR INSERT TO public
  WITH CHECK ((customer_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY "r_select_customer" ON public.rides FOR SELECT TO public
  USING (((customer_id = ( SELECT auth.uid() AS uid)) OR is_admin()));
CREATE POLICY "r_select_driver" ON public.rides FOR SELECT TO public
  USING (((driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))) OR (EXISTS ( SELECT 1
   FROM ride_offers o
  WHERE ((o.ride_id = rides.id) AND (o.driver_profile_id IN ( SELECT driver_profiles.id
           FROM driver_profiles
          WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))) AND (o.status = 'pending'::text) AND (o.expires_at > now()))))));
CREATE POLICY "r_update" ON public.rides FOR UPDATE TO public
  USING (((customer_id = ( SELECT auth.uid() AS uid)) OR (driver_id IN ( SELECT driver_profiles.id
   FROM driver_profiles
  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid)))) OR is_admin()));
CREATE POLICY "rides_select_operator" ON public.rides FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "Admins update tickets" ON public.support_tickets FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = ANY (ARRAY['admin'::user_role, 'super_admin'::user_role]))))));
CREATE POLICY "Users create own tickets" ON public.support_tickets FOR INSERT TO public
  WITH CHECK ((user_id = auth.uid()));
CREATE POLICY "Users read own tickets" ON public.support_tickets FOR SELECT TO public
  USING (((user_id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM users
  WHERE ((users.id = auth.uid()) AND (users.role = ANY (ARRAY['admin'::user_role, 'super_admin'::user_role])))))));
CREATE POLICY "st_admin_select" ON public.support_tickets FOR SELECT TO public
  USING (is_admin());
CREATE POLICY "support_tickets_select_marketing" ON public.support_tickets FOR SELECT TO authenticated
  USING (( SELECT is_marketing() AS is_marketing));
CREATE POLICY "support_tickets_select_operator" ON public.support_tickets FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "support_tickets_update_marketing" ON public.support_tickets FOR UPDATE TO authenticated
  USING (( SELECT is_marketing() AS is_marketing))
  WITH CHECK (( SELECT is_marketing() AS is_marketing));
CREATE POLICY "users_admin_select" ON public.users FOR SELECT TO public
  USING (is_admin());
CREATE POLICY "users_select_marketing" ON public.users FOR SELECT TO authenticated
  USING (( SELECT is_marketing() AS is_marketing));
CREATE POLICY "users_select_operator" ON public.users FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
CREATE POLICY "users_select_own" ON public.users FOR SELECT TO public
  USING (((id = ( SELECT auth.uid() AS uid)) OR is_admin()));
CREATE POLICY "users_update_own" ON public.users FOR UPDATE TO public
  USING ((id = ( SELECT auth.uid() AS uid)));
CREATE POLICY "wa_select" ON public.wallet_accounts FOR SELECT TO public
  USING (((user_id = ( SELECT auth.uid() AS uid)) OR is_admin()));
CREATE POLICY "wallet_accounts_select_operator" ON public.wallet_accounts FOR SELECT TO authenticated
  USING (( SELECT is_operator() AS is_operator));
RESET ROLE;

-- People: 1 and 2 passengers, 3 and 4 drivers, 5 a passenger whose sign-up as a driver is unfinished,
-- 6 marketing, 7 operator, 8 admin, 9 super admin.
INSERT INTO public.users (id, role)
SELECT ('00000000-0000-4000-8000-00000000000' || n)::uuid,
       (ARRAY['customer', 'customer', 'driver', 'driver', 'customer', 'marketing', 'operator', 'admin', 'super_admin'])[n]::public.user_role
  FROM generate_series(1, 9) n;
INSERT INTO public.driver_profiles (id, user_id)
SELECT ('d0000000-0000-4000-8000-00000000000' || n)::uuid, ('00000000-0000-4000-8000-00000000000' || n)::uuid FROM unnest(ARRAY[3, 4, 5]) n;

-- Each passenger has a ride in each status with each driver, and one in each status without a driver.
INSERT INTO public.rides (id, customer_id, driver_id, status)
SELECT md5('ride' || c || coalesce(d::text, '-') || s)::uuid, ('00000000-0000-4000-8000-00000000000' || c)::uuid,
       ('d0000000-0000-4000-8000-00000000000' || d)::uuid, s
  FROM generate_series(1, 2) c, unnest(ARRAY[3, 4, NULL]) d, unnest(enum_range(NULL::public.ride_status)) s;
-- Offers of rides without a driver: valid and expired pending ones, and a rejected one.
INSERT INTO public.ride_offers (id, ride_id, driver_profile_id, status, expires_at)
SELECT md5('offer' || r.id || d)::uuid, r.id, ('d0000000-0000-4000-8000-00000000000' || d)::uuid,
       CASE WHEN r.status = 'canceled' THEN 'rejected' ELSE 'pending' END,
       CASE WHEN r.status = 'completed' THEN now() - interval '1 hour' ELSE now() + interval '1 day' END
  FROM public.rides r, unnest(ARRAY[3, 4]) d
 WHERE r.driver_id IS NULL AND (d = 3 OR r.status = 'searching');
-- The trail and the chat of every ride; driver 4 left points on every ride (a released ride, 00692).
INSERT INTO public.ride_location_events (id, ride_id, driver_id)
SELECT md5('point' || r.id || d)::uuid, r.id, ('d0000000-0000-4000-8000-00000000000' || d)::uuid FROM public.rides r, unnest(ARRAY[3, 4]) d;
INSERT INTO public.ride_messages (id, ride_id, sender_id) SELECT md5('msg' || id)::uuid, id, customer_id FROM public.rides;
INSERT INTO public.driver_documents (id, driver_id) SELECT md5('doc' || id || n)::uuid, id FROM public.driver_profiles, generate_series(1, 3) n;
INSERT INTO public.notifications (id, user_id) SELECT md5('ntf' || id || n)::uuid, id FROM public.users, generate_series(1, 5) n;
INSERT INTO public.support_tickets (id, user_id) SELECT md5('tkt' || id || n)::uuid, id FROM public.users, generate_series(1, 3) n;
INSERT INTO public.wallet_accounts (id, user_id) SELECT md5('wal' || id || n)::uuid, id FROM public.users, generate_series(1, 2) n;
INSERT INTO public.ledger_transactions (id, created_by) SELECT md5('ltx' || id || n)::uuid, id FROM public.users, generate_series(1, 3) n;
INSERT INTO public.ledger_transactions (id, created_by) VALUES (md5('ltx-none')::uuid, NULL);
INSERT INTO public.ledger_entries (id, transaction_id, account_id) SELECT md5('len' || w.id || n)::uuid, md5('ltx' || w.user_id || n)::uuid, w.id FROM public.wallet_accounts w, generate_series(1, 3) n;
INSERT INTO public.audit_log (id, changed_by) SELECT md5('aud' || n)::uuid, NULL FROM generate_series(1, 20) n;

-- ── What each caller can do ──────────────────────────────────────────────────────────────────
CREATE SCHEMA probe;
CREATE TABLE probe.callers (caller text PRIMARY KEY, db_role text NOT NULL, uid text NOT NULL);
INSERT INTO probe.callers VALUES
  ('no session', 'anon', ''),
  ('authenticated without a user', 'authenticated', ''),
  ('deleted account', 'authenticated', '00000000-0000-4000-8000-0000000000ff'),
  ('passenger 1', 'authenticated', '00000000-0000-4000-8000-000000000001'),
  ('passenger 2', 'authenticated', '00000000-0000-4000-8000-000000000002'),
  ('driver 3', 'authenticated', '00000000-0000-4000-8000-000000000003'),
  ('driver 4', 'authenticated', '00000000-0000-4000-8000-000000000004'),
  ('unfinished driver', 'authenticated', '00000000-0000-4000-8000-000000000005'),
  ('marketing', 'authenticated', '00000000-0000-4000-8000-000000000006'),
  ('operator', 'authenticated', '00000000-0000-4000-8000-000000000007'),
  ('admin', 'authenticated', '00000000-0000-4000-8000-000000000008'),
  ('super admin', 'authenticated', '00000000-0000-4000-8000-000000000009'),
  ('service role', 'service_role', '');
CREATE TABLE probe.tables (tbl text PRIMARY KEY, own_insert text NOT NULL, other_insert text NOT NULL, give_away text);
-- One row in the caller's name (%1$s: the caller, %2$s: their driver profile, %3$s: a ride of theirs)
-- and one in somebody else's.
INSERT INTO probe.tables VALUES
  ('users', '(id) VALUES (gen_random_uuid())', '(id, role) VALUES (gen_random_uuid(), ''admin'')'),
  ('driver_profiles', '(id, user_id) VALUES (gen_random_uuid(), %1$s)', '(id, user_id) VALUES (gen_random_uuid(), ''00000000-0000-4000-8000-000000000001'')'),
  ('rides', '(id, customer_id) VALUES (gen_random_uuid(), %1$s)', '(id, customer_id) VALUES (gen_random_uuid(), ''00000000-0000-4000-8000-000000000003'')'),
  ('ride_offers', '(id, ride_id, driver_profile_id, expires_at) SELECT gen_random_uuid(), %3$s, %2$s, now()', '(id, ride_id, driver_profile_id, expires_at) SELECT gen_random_uuid(), %3$s, ''d0000000-0000-4000-8000-000000000005'', now()'),
  ('ride_messages', '(id, ride_id, sender_id) SELECT gen_random_uuid(), %3$s, %1$s', '(id, ride_id, sender_id) SELECT gen_random_uuid(), %3$s, ''00000000-0000-4000-8000-0000000000ee'''),
  ('ride_location_events', '(id, ride_id, driver_id) SELECT gen_random_uuid(), %3$s, %2$s', '(id, ride_id, driver_id) SELECT gen_random_uuid(), %3$s, ''d0000000-0000-4000-8000-000000000005'''),
  ('driver_documents', '(id, driver_id) VALUES (gen_random_uuid(), %2$s)', '(id, driver_id) VALUES (gen_random_uuid(), ''d0000000-0000-4000-8000-000000000005'')'),
  ('notifications', '(id, user_id) VALUES (gen_random_uuid(), %1$s)', '(id, user_id) VALUES (gen_random_uuid(), ''00000000-0000-4000-8000-000000000001'')'),
  ('support_tickets', '(id, user_id) VALUES (gen_random_uuid(), %1$s)', '(id, user_id) VALUES (gen_random_uuid(), ''00000000-0000-4000-8000-000000000003'')'),
  ('wallet_accounts', '(id, user_id) VALUES (gen_random_uuid(), %1$s)', '(id, user_id) VALUES (gen_random_uuid(), ''00000000-0000-4000-8000-000000000001'')'),
  ('ledger_transactions', '(id, created_by) VALUES (gen_random_uuid(), %1$s)', '(id, created_by) VALUES (gen_random_uuid(), NULL)'),
  ('ledger_entries', '(id, account_id) VALUES (gen_random_uuid(), gen_random_uuid())', '(id, account_id) VALUES (gen_random_uuid(), gen_random_uuid())'),
  ('audit_log', '(id, changed_by) VALUES (gen_random_uuid(), %1$s)', '(id) VALUES (gen_random_uuid())');
-- What makes a row somebody else's: an UPDATE policy without WITH CHECK also judges the new row.
UPDATE probe.tables SET give_away = CASE tbl
    WHEN 'users' THEN 'role = ''marketing'''
    WHEN 'rides' THEN 'customer_id = ''00000000-0000-4000-8000-000000000002'''
    WHEN 'ride_messages' THEN 'sender_id = ''00000000-0000-4000-8000-000000000002'''
    WHEN 'ride_offers' THEN 'driver_profile_id = ''d0000000-0000-4000-8000-000000000005'''
    WHEN 'ride_location_events' THEN 'driver_id = ''d0000000-0000-4000-8000-000000000005'''
    WHEN 'driver_documents' THEN 'driver_id = ''d0000000-0000-4000-8000-000000000005'''
    WHEN 'ledger_transactions' THEN 'created_by = ''00000000-0000-4000-8000-000000000002'''
    WHEN 'ledger_entries' THEN 'account_id = gen_random_uuid()'
    WHEN 'audit_log' THEN 'changed_by = ''00000000-0000-4000-8000-000000000002'''
    ELSE 'user_id = ''00000000-0000-4000-8000-000000000002''' END;

-- Run one statement as a caller and say what it left: the rows it returned, the rows it changed, or
-- the error. Everything it does is undone.
CREATE FUNCTION probe.try(p_role text, p_uid text, p_sql text, p_tbl text, p_seen boolean) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_out text;
  v_n bigint;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_uid, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    IF p_seen THEN
      EXECUTE p_sql INTO v_out;
    ELSE
      EXECUTE p_sql;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      RESET ROLE;
      EXECUTE format('SELECT count(*) || '' '' || md5(coalesce(string_agg(id::text, '','' ORDER BY id), '''')) FROM public.%I WHERE note = ''probe''', p_tbl) INTO v_out;
      v_out := v_n || ' rows, left ' || v_out;
      IF p_sql LIKE 'DELETE%' THEN
        EXECUTE format('SELECT %L || count(*) || '' '' || md5(coalesce(string_agg(id::text, '','' ORDER BY id), '''')) FROM public.%I', v_n || ' rows, left ', p_tbl) INTO v_out;
      ELSIF p_sql LIKE 'INSERT%' THEN
        v_out := 'inserted ' || v_n;
      END IF;
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN NULL;
    WHEN OTHERS THEN v_out := 'error ' || SQLSTATE;
  END;
  RESET ROLE;
  RETURN v_out;
END
$$;

CREATE FUNCTION probe.matrix() RETURNS TABLE (caller text, tbl text, what text, result text) LANGUAGE plpgsql AS $$
DECLARE
  c record;
  t record;
  v_prof text;
  v_ride text;
  v_status text;
BEGIN
  FOR c IN SELECT * FROM probe.callers ORDER BY callers.caller LOOP
    SELECT quote_nullable(id) || '::uuid' INTO v_prof FROM public.driver_profiles WHERE user_id = nullif(c.uid, '')::uuid;
    v_prof := coalesce(v_prof, 'gen_random_uuid()');
    SELECT quote_literal(r.id) || '::uuid' INTO v_ride FROM public.rides r LEFT JOIN public.driver_profiles d ON d.id = r.driver_id
     ORDER BY (nullif(c.uid, '')::uuid IN (r.customer_id, d.user_id)) DESC NULLS LAST, r.id LIMIT 1;
    FOR t IN SELECT * FROM probe.tables ORDER BY tables.tbl LOOP
      caller := c.caller; tbl := t.tbl;
      what := 'sees';
      result := probe.try(c.db_role, c.uid, format('SELECT count(*) || '' '' || md5(coalesce(string_agg(id::text, '','' ORDER BY id), '''')) FROM public.%I', t.tbl), t.tbl, true);
      RETURN NEXT;
      what := 'updates, blind';
      result := probe.try(c.db_role, c.uid, format('UPDATE public.%I SET note = ''probe''', t.tbl), t.tbl, false);
      RETURN NEXT;
      what := 'updates, reading';
      result := probe.try(c.db_role, c.uid, format('UPDATE public.%I SET note = ''probe'' WHERE id IS NOT NULL', t.tbl), t.tbl, false);
      RETURN NEXT;
      what := 'gives away';
      result := probe.try(c.db_role, c.uid, format('UPDATE public.%I SET note = ''probe'', %s', t.tbl, t.give_away), t.tbl, false);
      RETURN NEXT;
      what := 'deletes';
      result := probe.try(c.db_role, c.uid, format('DELETE FROM public.%I', t.tbl), t.tbl, false);
      RETURN NEXT;
      what := 'inserts own';
      result := probe.try(c.db_role, c.uid, format('INSERT INTO public.%I ', t.tbl) || format(t.own_insert, coalesce(quote_literal(nullif(c.uid, '')), 'gen_random_uuid()') || '::uuid', v_prof, v_ride), t.tbl, false);
      RETURN NEXT;
      what := 'inserts for another, reading back';
      result := probe.try(c.db_role, c.uid, format('INSERT INTO public.%I ', t.tbl) || format(t.other_insert, coalesce(quote_literal(nullif(c.uid, '')), 'gen_random_uuid()') || '::uuid', v_prof, v_ride) || ' RETURNING id', t.tbl, false);
      RETURN NEXT;
      -- The upload of the trail: ON CONFLICT with columns also goes through the SELECT policy (00703).
      IF t.tbl = 'ride_location_events' THEN
        FOREACH v_status IN ARRAY ARRAY['in_progress', 'completed'] LOOP
          what := 'uploads the trail, ' || v_status;
          result := probe.try(c.db_role, c.uid, format('INSERT INTO public.ride_location_events (id, ride_id, driver_id) VALUES (gen_random_uuid(), %L, %s) ON CONFLICT (id) DO NOTHING',
            (SELECT r.id FROM public.rides r JOIN public.driver_profiles d ON d.id = r.driver_id WHERE r.status::text = v_status
              ORDER BY (d.user_id = nullif(c.uid, '')::uuid) DESC NULLS LAST, r.id LIMIT 1), v_prof), t.tbl, false);
          RETURN NEXT;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
END
$$;

-- Twenty more rows in every table, of people who already have some and of new ones.
CREATE FUNCTION probe.fill() RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.users (id) SELECT md5('more' || n)::uuid FROM generate_series(1, 20) n;
  INSERT INTO public.driver_profiles (id, user_id) SELECT md5('prof' || n)::uuid, md5('more' || n)::uuid FROM generate_series(1, 20) n;
  INSERT INTO public.rides (id, customer_id, driver_id, status)
    SELECT md5('more ride' || n)::uuid, ('00000000-0000-4000-8000-00000000000' || 1 + n % 2)::uuid, 'd0000000-0000-4000-8000-000000000003', 'completed' FROM generate_series(1, 20) n;
  INSERT INTO public.ride_offers (id, ride_id, driver_profile_id, expires_at) SELECT gen_random_uuid(), md5('more ride' || n)::uuid, 'd0000000-0000-4000-8000-000000000003', now() FROM generate_series(1, 20) n;
  INSERT INTO public.ride_messages (id, ride_id, sender_id) SELECT gen_random_uuid(), md5('more ride' || n)::uuid, md5('more1')::uuid FROM generate_series(1, 20) n;
  INSERT INTO public.ride_location_events (id, ride_id, driver_id) SELECT gen_random_uuid(), md5('more ride' || n)::uuid, 'd0000000-0000-4000-8000-000000000003' FROM generate_series(1, 20) n;
  INSERT INTO public.driver_documents (id, driver_id) SELECT gen_random_uuid(), 'd0000000-0000-4000-8000-000000000003' FROM generate_series(1, 20) n;
  INSERT INTO public.notifications (id, user_id) SELECT gen_random_uuid(), md5('more1')::uuid FROM generate_series(1, 20) n;
  INSERT INTO public.support_tickets (id, user_id) SELECT gen_random_uuid(), md5('more1')::uuid FROM generate_series(1, 20) n;
  INSERT INTO public.wallet_accounts (id, user_id) SELECT gen_random_uuid(), md5('more1')::uuid FROM generate_series(1, 20) n;
  INSERT INTO public.ledger_transactions (id, created_by) SELECT gen_random_uuid(), md5('more1')::uuid FROM generate_series(1, 20) n;
  INSERT INTO public.ledger_entries (id, account_id) SELECT gen_random_uuid(), gen_random_uuid() FROM generate_series(1, 20) n;
  INSERT INTO public.audit_log (id) SELECT gen_random_uuid() FROM generate_series(1, 20) n;
$$;

CREATE TABLE probe.before AS SELECT * FROM probe.matrix();
