-- Scaffold of the rehearsal of migration 00732: what the migration and tests.sql touch, as in prod.
-- Copied from the migrations that define them (the version in prod): the ticket tables (00014) with
-- their RLS and client guards (00653, 00663), the role checks (00592, 00642, 00668), check_rate_limit
-- (00105, search_path pinned by 00122), log_rpc_attempt (00123) and _third_party_person_name
-- (00635). Two stand-ins: get_service_role_key reads rehearsal.service_key (default a fake key) and
-- cron_http_post records each call in rehearsal_http instead of calling send-push; it fails when
-- rehearsal.http_fail = '1'. live-bodies.sql adds ops_update_ticket and ops_reply_ticket.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN CREATE ROLE supabase_admin NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

SET ROLE postgres;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');

CREATE TABLE public.users (
  id        uuid PRIMARY KEY,
  role      public.user_role NOT NULL DEFAULT 'customer',
  is_active boolean NOT NULL DEFAULT true,
  is_test   boolean DEFAULT false,
  full_name text
);

CREATE TABLE public.rides (
  id          uuid PRIMARY KEY,
  customer_id uuid REFERENCES public.users(id)
);

CREATE TABLE public.support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id),
  ride_id UUID REFERENCES public.rides(id),
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  priority TEXT DEFAULT 'normal',
  assigned_to UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ
);

CREATE TABLE public.ticket_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.users(id),
  message TEXT NOT NULL,
  is_admin BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.admin_actions (
  id          bigserial PRIMARY KEY,
  admin_id    uuid,
  action      text,
  target_type text,
  target_id   text,
  old_values  jsonb,
  new_values  jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.rate_limits (
  key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.rpc_attempt_log (
  id         bigserial PRIMARY KEY,
  rpc_name   text        NOT NULL,
  caller_uid uuid,
  target_id  uuid,
  outcome    text        NOT NULL,
  metadata   jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What the cron_http_post stand-in records.
CREATE TABLE public.rehearsal_http (
  id      bigserial PRIMARY KEY,
  label   text NOT NULL,
  url     text NOT NULL,
  headers jsonb,
  body    jsonb
);

-- ── Helpers as in prod ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $$ SELECT role::text FROM public.users WHERE id = auth.uid() $$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_marketing()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() = 'marketing';
END;
$$;

CREATE OR REPLACE FUNCTION public.is_ops_staff()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_catalog
AS $fn$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin', 'operator');
END;
$fn$;
GRANT EXECUTE ON FUNCTION public.is_admin(), public.is_marketing(), public.is_ops_staff(), public.current_user_role()
  TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key TEXT,
  p_max_requests INTEGER,
  p_window_seconds INTEGER
) RETURNS TABLE(allowed BOOLEAN, current_count INTEGER, reset_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  v_window_start TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  v_window_start := to_timestamp(
    floor(EXTRACT(EPOCH FROM NOW()) / p_window_seconds) * p_window_seconds
  );
  INSERT INTO rate_limits (key, window_start, count)
  VALUES (p_key, v_window_start, 1)
  ON CONFLICT (key, window_start)
  DO UPDATE SET count = rate_limits.count + 1
  RETURNING rate_limits.count INTO v_count;
  RETURN QUERY SELECT
    v_count <= p_max_requests,
    v_count,
    v_window_start + (p_window_seconds * INTERVAL '1 second');
END;
$$;

CREATE OR REPLACE FUNCTION public.log_rpc_attempt(
  p_rpc_name   text,
  p_caller_uid uuid,
  p_target_id  uuid,
  p_outcome    text,
  p_metadata   jsonb DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._third_party_person_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $fn$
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
$fn$;
REVOKE ALL ON FUNCTION public._third_party_person_name(text) FROM PUBLIC, anon, authenticated, service_role;

-- Stand-ins: the key and the HTTP call.
CREATE OR REPLACE FUNCTION public.get_service_role_key()
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $$ SELECT coalesce(current_setting('rehearsal.service_key', true), 'svc-key') $$;
REVOKE ALL ON FUNCTION public.get_service_role_key() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cron_http_post(
  p_jobname            text,
  url                  text,
  headers              jsonb DEFAULT '{}'::jsonb,
  body                 jsonb DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 30000
) RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'net', 'pg_catalog'
AS $function$
DECLARE
  v_id bigint;
BEGIN
  IF current_setting('rehearsal.http_fail', true) = '1' THEN
    RAISE EXCEPTION 'rehearsal: the HTTP call failed';
  END IF;
  INSERT INTO public.rehearsal_http (label, url, headers, body) VALUES (p_jobname, url, headers, body)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;
REVOKE ALL ON FUNCTION public.cron_http_post(text, text, jsonb, jsonb, integer) FROM PUBLIC, anon, authenticated;

-- A ride of the caller (00653): its passenger. The real one also returns the driver's side.
CREATE OR REPLACE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
 RETURNS TABLE(role text, other_user_id uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $$ SELECT 'passenger'::text, NULL::uuid FROM public.rides r WHERE r.id = p_ride_id AND r.customer_id = auth.uid() $$;
REVOKE ALL ON FUNCTION public._ride_context_for_caller(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._ride_context_for_caller(uuid) TO authenticated;

-- ── Client guards (00653; the message guard and the update guard as 00663 left them) ──
CREATE OR REPLACE FUNCTION public.tg_support_tickets_client_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.ride_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public._ride_context_for_caller(NEW.ride_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese viaje no es tuyo.',
      DETAIL = 'ticket_ride_not_yours';
  END IF;

  NEW.status := 'open';
  NEW.priority := 'normal';
  NEW.assigned_to := NULL;
  NEW.resolved_at := NULL;
  NEW.created_at := now();
  NEW.updated_at := NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_support_tickets_client_guard
  BEFORE INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.tg_support_tickets_client_guard();

CREATE OR REPLACE FUNCTION public.tg_support_tickets_client_update_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $fn$
DECLARE
  c_free constant text[] := ARRAY['status', 'resolved_at', 'updated_at'];
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - c_free) IS DISTINCT FROM (to_jsonb(OLD) - c_free) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Solo puedes cambiar el estado del ticket.',
      DETAIL = 'ticket_column_staff_only';
  END IF;
  IF NEW.status IS NULL OR NEW.status NOT IN ('open', 'in_progress', 'waiting_user', 'resolved', 'closed') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese estado de ticket no existe.',
      DETAIL = 'ticket_status_invalid';
  END IF;
  NEW.updated_at := now();
  IF NEW.status IN ('resolved', 'closed') THEN
    NEW.resolved_at := CASE WHEN OLD.status IN ('resolved', 'closed') THEN coalesce(OLD.resolved_at, now()) ELSE now() END;
  ELSE
    NEW.resolved_at := NULL;
  END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER trg_support_tickets_client_update_guard
  BEFORE UPDATE ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.tg_support_tickets_client_update_guard();

CREATE OR REPLACE FUNCTION public.tg_ticket_messages_client_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  -- Marketing answers tickets as support (00663), except in a ticket of its own.
  IF public.is_marketing() AND NOT EXISTS (
    SELECT 1 FROM public.support_tickets t WHERE t.id = NEW.ticket_id AND t.user_id = auth.uid()
  ) THEN
    NEW.is_admin := true;
  ELSE
    NEW.is_admin := false;
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_ticket_messages_client_guard
  BEFORE INSERT ON public.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION public.tg_ticket_messages_client_guard();
REVOKE ALL ON FUNCTION public.tg_support_tickets_client_guard(), public.tg_support_tickets_client_update_guard(),
  public.tg_ticket_messages_client_guard() FROM PUBLIC, anon, authenticated;

-- ── RLS of the ticket tables (00014) ─────────────────────────
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own tickets" ON public.support_tickets FOR SELECT
  USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "Users create own tickets" ON public.support_tickets FOR INSERT
  WITH CHECK (user_id = auth.uid());
ALTER TABLE public.ticket_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Ticket participants read messages" ON public.ticket_messages FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = ticket_id AND t.user_id = auth.uid()));
CREATE POLICY "Ticket participants insert messages" ON public.ticket_messages FOR INSERT
  WITH CHECK (sender_id = auth.uid()
              AND EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = ticket_id AND t.user_id = auth.uid()));
GRANT SELECT, INSERT ON public.support_tickets, public.ticket_messages TO authenticated;
GRANT ALL ON public.support_tickets, public.ticket_messages TO service_role;
RESET ROLE;
