-- ============================================================
-- 00858: what became of a ride that is not the driver's any more (TG-471)
--
-- A driver without data for 12 minutes loses his ride, and his next heartbeat can give it back
-- (00686). A chat message he wrote meanwhile gets "chat closed", and _ride_context_for_caller
-- (00653) returns nothing for him, the same for a ride that can come back and for one that cannot.
-- The app dropped the message after a second heartbeat; the heartbeat answers "ok" also when the
-- ride did not come back with it (Codex, chat-queue-everywhere-v3, B2).
--
-- get_left_ride_state(ride) tells them apart, only to someone the server already told about that
-- ride: its rider or driver, or a driver who accepted it, or has a release, a step or a message in it.
-- One who only got an offer learns nothing (00711 hides from him who has the ride).
--   mine     it is the caller's now
--   waiting  it can still be his: it looks for a driver, or his release can still be undone (00686),
--            also while another driver has it, because that one can leave it
--   taken    another driver has it
--   over     completed, canceled or disputed
--   NULL     nothing the caller may know
-- The app drops the message only with `taken` or `over`.
--
-- Read only: no table, policy or existing function changes. Without this function the app keeps the
-- message and asks again, so either order of deployment is safe.
-- Rehearsal: supabase/tests/00858/run.sh.
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_left_ride_state(p_ride_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT CASE
           WHEN r.customer_id = auth.uid() OR now_driver.user_id = auth.uid() THEN 'mine'
           WHEN r.status IN ('completed', 'canceled', 'disputed') THEN 'over'
           WHEN r.driver_id IS NULL THEN 'waiting'
           WHEN EXISTS (
             SELECT 1 FROM public.dead_driver_releases d
             WHERE d.ride_id = r.id AND d.driver_profile_id = me.id AND d.reclaimed_at IS NULL
               AND d.released_at > now() - make_interval(mins =>
                 COALESCE(public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15)::integer)
           ) THEN 'waiting'
           ELSE 'taken'
         END
  FROM public.rides r
  LEFT JOIN public.driver_profiles now_driver ON now_driver.id = r.driver_id
  LEFT JOIN public.driver_profiles me ON me.user_id = auth.uid()
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid()
      OR now_driver.user_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.ride_offers o WHERE o.ride_id = r.id AND o.driver_profile_id = me.id AND o.status = 'accepted')
      OR EXISTS (SELECT 1 FROM public.dead_driver_releases d WHERE d.ride_id = r.id AND d.driver_profile_id = me.id)
      OR EXISTS (SELECT 1 FROM public.ride_transitions x WHERE x.ride_id = r.id AND x.actor_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.ride_messages m WHERE m.ride_id = r.id AND m.sender_id = auth.uid()));
$$;

COMMENT ON FUNCTION public.get_left_ride_state(uuid) IS
  '00858: whether a ride that is not the caller''s now can still be: mine, waiting, taken, over, or NULL.';

REVOKE ALL ON FUNCTION public.get_left_ride_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_left_ride_state(uuid) TO authenticated, service_role;

DO $check$
BEGIN
  IF has_function_privilege('anon', 'public.get_left_ride_state(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00858: anon can execute get_left_ride_state';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_left_ride_state(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00858: authenticated cannot execute get_left_ride_state';
  END IF;
END
$check$;
