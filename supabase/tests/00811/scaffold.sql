-- Scaffold of 00811: ride_messages with production's columns, constraints, indexes, policies,
-- grants and insert guard (read from production on 2026-12-23; guard md5 57da12b6…), over minimal
-- users / driver_profiles / rides. The push trigger is a stand-in that writes to public.outbox what
-- production sends to send-push. Owned by postgres, which is not a superuser, as in production.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT anon, authenticated, service_role TO postgres;
CREATE SCHEMA auth AUTHORIZATION postgres;
GRANT USAGE, CREATE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (id uuid PRIMARY KEY);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id),
  status public.ride_status NOT NULL
);
GRANT SELECT ON public.driver_profiles, public.rides TO anon, authenticated;

CREATE TABLE public.ride_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.users(id),
  body text NOT NULL CONSTRAINT ride_messages_body_length_check CHECK (length(body) >= 1 AND length(body) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX idx_ride_messages_ride ON public.ride_messages (ride_id, created_at);
CREATE INDEX idx_ride_messages_unread ON public.ride_messages (ride_id, sender_id) WHERE read_at IS NULL;
CREATE INDEX idx_ride_messages_sender_id ON public.ride_messages (sender_id);
ALTER TABLE public.ride_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY rm_insert ON public.ride_messages FOR INSERT WITH CHECK (
  (sender_id = auth.uid()) AND ((ride_id IN (SELECT rides.id FROM rides WHERE rides.customer_id = auth.uid()))
   OR (ride_id IN (SELECT r.id FROM rides r JOIN driver_profiles dp ON r.driver_id = dp.id WHERE dp.user_id = auth.uid()))));
CREATE POLICY rm_select ON public.ride_messages FOR SELECT USING (
  is_admin() OR (ride_id IN (SELECT rides.id FROM rides WHERE rides.customer_id = (SELECT auth.uid())))
  OR (ride_id IN (SELECT r.id FROM rides r JOIN driver_profiles dp ON r.driver_id = dp.id
      WHERE dp.user_id = (SELECT auth.uid()) AND r.status = ANY (ARRAY['accepted'::ride_status,
        'driver_en_route'::ride_status, 'arrived_at_pickup'::ride_status, 'in_progress'::ride_status,
        'arrived_at_destination'::ride_status, 'disputed'::ride_status]))));
GRANT ALL ON public.ride_messages TO anon, authenticated, service_role;

CREATE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
 RETURNS TABLE(caller_role text, ride_status ride_status, other_user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN r.customer_id = auth.uid() THEN 'customer' ELSE 'driver' END,
         r.status,
         CASE WHEN r.customer_id = auth.uid() THEN dp.user_id ELSE r.customer_id END
  FROM public.rides r
  LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$function$;

CREATE FUNCTION public.tg_ride_messages_client_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ctx record;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_ctx FROM public._ride_context_for_caller(NEW.ride_id);
  IF NOT FOUND OR v_ctx.ride_status NOT IN
       ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El chat de este viaje ya está cerrado.',
      DETAIL = 'chat_closed';
  END IF;

  IF NEW.body IS NULL OR char_length(btrim(NEW.body)) = 0 OR char_length(NEW.body) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El mensaje debe tener entre 1 y 1000 caracteres.',
      DETAIL = 'chat_message_length';
  END IF;

  NEW.created_at := now();
  NEW.read_at := NULL;
  RETURN NEW;
END;
$function$;
DO $$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'tg_ride_messages_client_guard') <> '57da12b675d778ef6b73dc289732ecea' THEN
    RAISE EXCEPTION 'the guard is not the production body';
  END IF;
END $$;
CREATE TRIGGER trg_ride_messages_client_guard BEFORE INSERT ON public.ride_messages
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_messages_client_guard();

CREATE TABLE public.outbox (ride_id uuid, body text);
CREATE FUNCTION public.notify_new_chat_message() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog' AS
  $$ BEGIN INSERT INTO outbox VALUES (NEW.ride_id, NEW.body); RETURN NEW; END $$;
CREATE TRIGGER trg_push_new_message AFTER INSERT ON public.ride_messages
  FOR EACH ROW EXECUTE FUNCTION public.notify_new_chat_message();

-- a1 rider, d1 driver of the ride; b2 another rider with a ride of their own; …0099 anonymous.
INSERT INTO public.users VALUES
  ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000b2'), ('00000000-0000-0000-0000-000000000099');
INSERT INTO public.driver_profiles VALUES ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-0000000000d1');
INSERT INTO public.rides VALUES
  ('00000000-0000-0000-0000-000000000e01', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000dd01', 'in_progress'),
  ('00000000-0000-0000-0000-000000000e02', '00000000-0000-0000-0000-0000000000b2', NULL, 'accepted'),
  ('00000000-0000-0000-0000-000000000e03', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000dd01', 'completed');
-- A message from before the migration.
INSERT INTO public.ride_messages (ride_id, sender_id, body)
  VALUES ('00000000-0000-0000-0000-000000000e01', '00000000-0000-0000-0000-0000000000a1', 'antes');
DELETE FROM public.outbox;
RESET ROLE;
