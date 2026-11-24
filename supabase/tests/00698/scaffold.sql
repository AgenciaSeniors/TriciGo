-- Scaffold of the rehearsal of migration 00698: tg_ride_location_events_guard as it is in
-- production (md5 6d0986059b39608f0458172f2e9f37d8, read on 2026-11-22), its trigger, and the
-- columns of the tables it reads. ride_location_events.location is geography in production; the
-- guard never reads it, so it is text here and the rehearsal needs no PostGIS.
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

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM (
  'searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid,
  driver_id uuid,
  status public.ride_status NOT NULL,
  accepted_at timestamptz,
  completed_at timestamptz,
  canceled_at timestamptz
);

CREATE TABLE public.dead_driver_releases (
  ride_id uuid NOT NULL,
  driver_profile_id uuid NOT NULL,
  accepted_at timestamptz,
  driver_custom_rate_cup integer,
  proximity_pickup_notified_at timestamptz,
  released_at timestamptz NOT NULL,
  reclaimed_at timestamptz
);

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
INSERT INTO public.platform_config VALUES ('dead_driver_reclaim_window_min', '15');

CREATE TABLE public.ride_location_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL,
  driver_id uuid NOT NULL,
  location text NOT NULL,
  heading numeric,
  speed numeric,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  accuracy numeric,
  client_event_id uuid,
  received_at timestamptz DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;

  -- `#>> '{}'` unwraps the JSONB scalar safely whether it was written
  -- as a string ('"0.15"') or as a JSON number (0.15). Cast to NUMERIC
  -- after.
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;

  RETURN COALESCE(v_out, p_fallback);
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_location_events_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- The server's clock, whatever the writer sent.
  NEW.received_at := now();
  -- A point belongs to a ride its driver drives. Dropped, not refused: the app
  -- uploads in batches, and one stale point (a ride reassigned while the phone
  -- was offline) must not sink the rest.
  IF NOT EXISTS (
    SELECT 1 FROM public.rides r
    WHERE r.id = NEW.ride_id AND r.driver_id = NEW.driver_id
  ) AND NOT EXISTS (
    -- 00686: the driver the dead-driver job took this ride from, while nobody
    -- has it: his points are the record of the trip, and his trail if he gets
    -- it back. The proximity push only runs for a ride with a driver.
    SELECT 1 FROM public.rides r
    JOIN public.dead_driver_releases d ON d.ride_id = r.id
    WHERE r.id = NEW.ride_id
      AND r.driver_id IS NULL
      AND d.driver_profile_id = NEW.driver_id
      AND d.reclaimed_at IS NULL
      AND d.released_at > now() - make_interval(mins => GREATEST(0,
            COALESCE(public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15))::integer)
  ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_ride_location_events_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tg_ride_location_events_guard() TO service_role;

CREATE TRIGGER trg_ride_location_events_guard BEFORE INSERT ON public.ride_location_events
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_location_events_guard();

RESET ROLE;

-- The scaffold has to be production's body, or the migration's md5 guard tests something else.
DO $c$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_ride_location_events_guard()'::regprocedure)
     <> '6d0986059b39608f0458172f2e9f37d8' THEN
    RAISE EXCEPTION 'scaffold: tg_ride_location_events_guard is not the production body';
  END IF;
END
$c$;
