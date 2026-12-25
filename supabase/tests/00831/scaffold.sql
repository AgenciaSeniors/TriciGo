-- Scaffold of the rehearsal of 00831: the one of 00816 (production's complete_ride_and_pay and
-- accept_ride_v2), 00816 itself, which production has since 2026-12-24, and what the shared link of a
-- ride goes through: who makes it, who ends it and who opens it.
\ir ../00816/scaffold.sql

SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00816_service_off_keeps_requested_rides.sql

ALTER TABLE public.rides ADD COLUMN share_token_expires_at timestamptz;
CREATE UNIQUE INDEX idx_rides_share_token ON public.rides (share_token) WHERE share_token IS NOT NULL;

-- 00145
CREATE FUNCTION public.generate_share_token_on_accept()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.status = 'accepted' AND OLD.status = 'searching' AND NEW.share_token IS NULL THEN
    NEW.share_token := encode(extensions.gen_random_bytes(12), 'hex');
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_share_token_on_accept
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  WHEN (NEW.status = 'accepted' AND OLD.status = 'searching')
  EXECUTE FUNCTION public.generate_share_token_on_accept();

-- 00135, from its file, so the body is the one of git.
CREATE FUNCTION public.set_share_token_expiry()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.status IN ('completed', 'canceled', 'disputed')
     AND (OLD.status IS NULL OR OLD.status NOT IN ('completed', 'canceled', 'disputed'))
     AND NEW.share_token IS NOT NULL
     AND NEW.share_token_expires_at IS NULL
  THEN
    NEW.share_token_expires_at := NOW() + INTERVAL '48 hours';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_set_share_token_expiry
  BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW
  EXECUTE FUNCTION public.set_share_token_expiry();

-- 00268 with the line of 00692: what the page of the link reads every few seconds.
CREATE TABLE public.ride_location_events (ride_id uuid, driver_id uuid, location geography, heading numeric, recorded_at timestamptz);
CREATE FUNCTION public.get_shared_trip_state(p_token text)
RETURNS TABLE (status text, accepted_at timestamptz, pickup_at timestamptz, arrived_at_destination_at timestamptz,
  completed_at timestamptz, canceled_at timestamptz, driver_lat double precision, driver_lng double precision,
  driver_heading numeric, driver_recorded_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $$
  SELECT r.status::text, r.accepted_at, r.pickup_at, r.arrived_at_destination_at, r.completed_at, NULL::timestamptz,
    ST_Y(le.location::geometry), ST_X(le.location::geometry), le.heading, le.recorded_at
  FROM rides r
  LEFT JOIN LATERAL (
    SELECT location, heading, recorded_at
    FROM ride_location_events
    WHERE ride_id = r.id
      AND ride_location_events.driver_id IS NOT DISTINCT FROM COALESCE(r.driver_id, ride_location_events.driver_id)
    ORDER BY recorded_at DESC
    LIMIT 1
  ) le ON true
  WHERE r.share_token = p_token
    AND (r.share_token_expires_at IS NULL OR r.share_token_expires_at > NOW())
  LIMIT 1;
$$;
RESET SESSION AUTHORIZATION;

-- The body that charges today, under another name: tests.sql charges the same ride with both.
CREATE SCHEMA charged_before AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA charged_before TO authenticated;
DO $copy$
DECLARE v_def text;
BEGIN
  SELECT pg_get_functiondef('public.complete_ride_and_pay(uuid,uuid,integer,integer)'::regprocedure) INTO v_def;
  EXECUTE replace(v_def, 'FUNCTION public.complete_ride_and_pay', 'FUNCTION charged_before.complete_ride_and_pay');
  ALTER FUNCTION charged_before.complete_ride_and_pay(uuid, uuid, integer, integer) OWNER TO postgres;
  IF (SELECT count(*) FROM pg_proc WHERE proname = 'complete_ride_and_pay' AND md5(prosrc) = '736567cea6543c375a00249976c164c6') <> 2 THEN
    RAISE EXCEPTION 'scaffold: complete_ride_and_pay is not the body of 00816';
  END IF;
END
$copy$;
