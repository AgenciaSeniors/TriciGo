-- 00698_trail_closed_after_ride_ends.sql
--
-- A ride that ended takes no GPS point recorded after it ended.
--
-- tg_ride_location_events_guard keeps a point when its writer is the ride's driver,
-- or the driver the dead-driver job released it from (00686), and never looks at the
-- ride's status. The former rider reads every point of the ride (rl_select, "even
-- post-completion") and so does the share link, for 48 h after the end
-- (get_shared_trip_state). So a driver whose app keeps recording after the end shows
-- where he went next:
--   - the app swiped away from recents mid-ride, now that the shift survives it
--     (fix/driver-swipe-keeps-tracking): the screen that unbinds the finished ride
--     is gone, and a rider or support cancellation does not reach the task;
--   - a process the system revived without a screen mid-ride;
--   - a ride released by silence and then cancelled during the reclaim window:
--     the released driver can no longer read it (r_select_driver), so his app
--     cannot know it ended, and the 00686 exception still took his points.
-- Measured on 2026-11-22, last 90 days: 179 points stored after their ride was
-- completed (5 rides, up to 52 minutes after) and 15 after it was cancelled (8 rides).
--
-- The rule compares LEAST(recorded_at, received_at) with the end; received_at is the
-- server's clock (00659) and recorded_at the phone's. A point recorded before the
-- end and uploaded late (the offline buffer) is kept when the phone's clock is
-- right. Clock skew moves the line both ways: a phone running behind lets through
-- as much as it is behind, and one running ahead (an hour is common in Cuba) loses
-- the late uploads of points recorded in that last stretch of the trip. Nothing
-- billed depends on them: the distance and the trail proofs are computed before the
-- ride ends. Dropping at write time is final: a ride an admin later moves from
-- cancelled to completed keeps no point recorded after the cancellation (none of
-- the 3 rides cancelled in progress in the last 90 days had one). Every ride that
-- ended has completed_at or canceled_at (0 without both on 2026-11-22); a disputed
-- ride ended when it was completed.
--
-- Patched in place from the live body, guarded by its md5: a body that is neither
-- the expected one nor the patched one stops the migration. Re-running it is a
-- no-op. A copy with Windows line ends patches the same text, without carriage
-- returns.

SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  c_fn       constant regprocedure := 'public.tg_ride_location_events_guard()'::regprocedure;
  c_old_md5  constant text := '6d0986059b39608f0458172f2e9f37d8';
  c_new_md5  constant text := '6ecb6703fb9e33ff86e646deeda9fb4f';
  v_from     text := replace($from$  -- The server's clock, whatever the writer sent.
  NEW.received_at := now();
$from$, chr(13), '');
  v_to       text := replace($to$  -- The server's clock, whatever the writer sent.
  NEW.received_at := now();
  -- 00698: a ride that ended takes no point recorded after it ended, whoever
  -- sends it: the former rider and the share link read every point of the ride.
  -- recorded_at is the phone's clock and received_at the server's: a late upload
  -- of a point recorded before the end is kept unless the phone's clock runs
  -- ahead past the end.
  IF EXISTS (
    SELECT 1 FROM public.rides r
    WHERE r.id = NEW.ride_id
      AND r.status IN ('completed', 'canceled', 'disputed')
      AND LEAST(NEW.recorded_at, NEW.received_at) > COALESCE(r.completed_at, r.canceled_at)
  ) THEN
    RETURN NULL;
  END IF;
$to$, chr(13), '');
  v_md5 text;
  v_src text;
  v_def text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = c_new_md5 THEN
    RAISE NOTICE '00698: tg_ride_location_events_guard already patched';
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM c_old_md5 THEN
    RAISE EXCEPTION '00698: tg_ride_location_events_guard has an unknown body (md5 %), expected %', v_md5, c_old_md5;
  END IF;
  IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00698: tg_ride_location_events_guard does not contain the text to replace exactly once';
  END IF;
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00698: the definition of tg_ride_location_events_guard does not contain the text exactly once';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00698: tg_ride_location_events_guard ended with md5 %, expected %', v_md5, c_new_md5;
  END IF;
END
$patch$;

-- CREATE OR REPLACE keeps the owner, SECURITY DEFINER, search_path and grants; check them.
DO $check$
DECLARE
  v_owner text;
  v_secdef boolean;
  v_acl text;
BEGIN
  SELECT pg_get_userbyid(proowner), prosecdef, proacl::text INTO v_owner, v_secdef, v_acl
  FROM pg_proc WHERE oid = 'public.tg_ride_location_events_guard()'::regprocedure;
  IF v_owner <> 'postgres' OR NOT v_secdef THEN
    RAISE EXCEPTION '00698: tg_ride_location_events_guard lost its owner or SECURITY DEFINER (%, %)', v_owner, v_secdef;
  END IF;
  IF has_function_privilege('anon', 'public.tg_ride_location_events_guard()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_ride_location_events_guard()', 'EXECUTE') THEN
    RAISE EXCEPTION '00698: a client can execute tg_ride_location_events_guard (acl %)', v_acl;
  END IF;
END
$check$;
