-- 00741: the server says how old the driver's position is (QA R9-04).
--
-- During a ride the passenger's app decides whether the driver's position is out of date. It
-- could only compare dates, and neither date it got was always the server's:
--   * get_driver_position dates a ride's point with the driver's phone (recorded_at), and picks
--     the points by that same date. A phone an hour ahead makes an old point look new for an
--     hour, and it keeps winning over the real ones once the clock is corrected.
--   * without a recent point it answers with driver_profiles.last_heartbeat_at. The driver app
--     also writes that column directly every 2 minutes, with the time it works out itself. Of
--     170,139 such heartbeats between 2026-11-10 and 2026-12-10, 635 (76 drivers) were stored
--     more than a minute ahead of the server, nearly all by an hour, and 10,109 (338 drivers)
--     more than a minute behind it.
--
-- 1. last_heartbeat_at is the server's. When an app changes it directly (anon or authenticated),
--    the server stores now(). NULL stays NULL. SECURITY DEFINER functions (driver_heartbeat and
--    _reclaim_released_ride already write now()), cron and the service role are left alone: in
--    them current_user is not a client role. No other BEFORE UPDATE trigger of driver_profiles
--    reads or writes the column, so their order does not matter.
--    Whoever reads the column starts to see the real time: the dispatch (find_best_drivers,
--    accept_ride_v2), the disconnection after 10 minutes of silence (auto_offline_stale_drivers),
--    the release of the ride after 12 (release_rides_from_dead_drivers), the silent reminder
--    (nudge_stale_drivers) and the panel.
--
-- 2. get_driver_position_v2: the same row as get_driver_position plus age_s, the seconds since
--    the server got it: now() - received_at for a ride's point (received_at is always the
--    server's, 00659), now() - last_heartbeat_at for the heartbeat. Same gate and same grants.
--    It picks the last point among those RECEIVED in the last 60 seconds. recorded_at still
--    orders them: a phone that was offline uploads its old points after a new one.
--    age_s is NULL when the server cannot tell, and the app does not take NULL as recent.
--
-- get_driver_position stays as it is for the installed apps. The new app falls back to it while
-- this migration is not applied.

DO $pre$
BEGIN
  -- age_s is only true because this trigger overwrites received_at on every insert (00659).
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.ride_location_events'::regclass
      AND t.tgname = 'trg_ride_location_events_guard' AND t.tgenabled IN ('O', 'A')
  ) THEN
    RAISE EXCEPTION '00741 needs trg_ride_location_events_guard on ride_location_events (00659)';
  END IF;
END
$pre$;

-- Both locks are short, and in the order update_driver_position takes them: the driver's
-- profile first, then the ride's points.
SET lock_timeout = '5s';

-- ── 1. The heartbeat's time is the server's ──────────────────────────────────

-- SECURITY INVOKER on purpose: current_user has to be the role that writes.
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_heartbeat_server_time()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $fn$
BEGIN
  IF current_user IN ('anon', 'authenticated')
     AND NEW.last_heartbeat_at IS NOT NULL
     AND NEW.last_heartbeat_at IS DISTINCT FROM OLD.last_heartbeat_at THEN
    NEW.last_heartbeat_at := now();
  END IF;
  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.tg_driver_profiles_heartbeat_server_time() IS
  '00741: a heartbeat an app writes directly is stored with the server''s time, not the phone''s.';

REVOKE ALL ON FUNCTION public.tg_driver_profiles_heartbeat_server_time() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_driver_profiles_heartbeat_server_time
  BEFORE UPDATE OF last_heartbeat_at ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_heartbeat_server_time();

-- ── 2. The position with its age ─────────────────────────────────────────────

-- The app asks once a second per ride. Without this index each call reads every point the
-- driver ever sent (10,234 for the busiest one on 2026-12-10).
CREATE INDEX IF NOT EXISTS idx_ride_location_events_driver_received
  ON public.ride_location_events (driver_id, received_at DESC);

CREATE OR REPLACE FUNCTION public.get_driver_position_v2(p_driver_id uuid)
RETURNS TABLE(
  latitude double precision, longitude double precision, heading double precision,
  speed double precision, recorded_at timestamp with time zone, age_s double precision)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
BEGIN
  -- The gate of get_driver_position (00352), word for word.
  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM rides r
       WHERE r.driver_id = p_driver_id
         AND r.customer_id = auth.uid()
         AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')
     )
     AND NOT EXISTS (
       SELECT 1 FROM driver_profiles dp
       WHERE dp.id = p_driver_id AND dp.user_id = auth.uid()
     )
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ST_Y(rle.location::geometry)::double precision AS latitude,
    ST_X(rle.location::geometry)::double precision AS longitude,
    COALESCE(rle.heading, 0)::double precision     AS heading,
    COALESCE(rle.speed, 0)::double precision       AS speed,
    rle.recorded_at,
    -- A point whose transaction began after this one can be some milliseconds ahead.
    GREATEST(0, EXTRACT(EPOCH FROM now() - rle.received_at))::double precision AS age_s
  FROM ride_location_events rle
  WHERE rle.driver_id = p_driver_id
    AND rle.received_at > now() - interval '60 seconds'
  ORDER BY rle.recorded_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT
      ST_Y(dp.current_location::geometry)::double precision AS latitude,
      ST_X(dp.current_location::geometry)::double precision AS longitude,
      0::double precision AS heading,
      0::double precision AS speed,
      dp.last_heartbeat_at AS recorded_at,
      -- A heartbeat from the future was written by a phone before the trigger above existed:
      -- when it really arrived is not known.
      CASE WHEN dp.last_heartbeat_at <= now() + interval '5 seconds'
        THEN GREATEST(0, EXTRACT(EPOCH FROM now() - dp.last_heartbeat_at))::double precision
      END AS age_s
    FROM driver_profiles dp
    WHERE dp.id = p_driver_id
      AND dp.current_location IS NOT NULL
    LIMIT 1;
  END IF;
END;
$fn$;

COMMENT ON FUNCTION public.get_driver_position_v2(uuid) IS
  '00741 (R9-04): get_driver_position plus age_s, the seconds since the server last heard from the driver, worked out with the server''s clock. Picks among the points received in the last 60 s. age_s NULL means not known, never recent.';

REVOKE ALL ON FUNCTION public.get_driver_position_v2(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_driver_position_v2(uuid) TO authenticated, service_role;

RESET lock_timeout;

-- ── Checks ───────────────────────────────────────────────────────────────────

DO $check$
DECLARE
  v_fn  oid := to_regprocedure('public.get_driver_position_v2(uuid)');
  v_trg oid := to_regprocedure('public.tg_driver_profiles_heartbeat_server_time()');
BEGIN
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn)
     OR NOT EXISTS (SELECT 1 FROM pg_proc p, unnest(p.proconfig) c WHERE p.oid = v_fn AND c LIKE 'search_path=%') THEN
    RAISE EXCEPTION '00741: get_driver_position_v2 must be SECURITY DEFINER with its search_path';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
             WHERE p.oid = v_fn AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
     OR has_function_privilege('anon', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00741: anon and PUBLIC must not execute get_driver_position_v2';
  END IF;
  IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00741: authenticated and service_role must execute get_driver_position_v2';
  END IF;
  -- As SECURITY DEFINER current_user would be its owner, and the trigger would never do anything.
  IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_trg) THEN
    RAISE EXCEPTION '00741: tg_driver_profiles_heartbeat_server_time must be SECURITY INVOKER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                 WHERE t.tgrelid = 'public.driver_profiles'::regclass AND t.tgfoid = v_trg AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION '00741: the heartbeat trigger is not active on driver_profiles';
  END IF;
END
$check$;
