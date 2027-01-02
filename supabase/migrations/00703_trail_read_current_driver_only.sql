-- 00703_trail_read_current_driver_only.sql
--
-- Reading a ride's GPS trail through the API returns only its current driver's
-- points.
--
-- Since 00686 a ride that the system took away from a silent driver keeps the
-- points he sent while it was searching, and when another driver takes it, the
-- ride carries the trails of both. 00692 made every function that reads the trail
-- keep only the current driver's points (all of them when the ride has no
-- driver). The policy rl_select did not: through PostgREST and Realtime,
--
--   - the rider of the ride read every point of it, the earlier driver's
--     included: the ride detail drew both trails, with a jump between them;
--   - its current driver, while the ride is active or disputed, read the
--     earlier driver's points as well.
--
-- In production on 2026-11-23 one ride had them (79b5d8a9, 74 points of the
-- earlier driver). Both branches now follow the rule of 00692: a point is read
-- when its driver is the ride's current driver, or the ride has no driver. The
-- admin branch does not change (admin_get_ride_track filters by itself), nor
-- rl_insert, the grants or who the policy applies to.
--
-- The new conditions compare the pair (ride_id, driver_id) with the ride's, so
-- the subqueries stay uncorrelated and are still hashed once per query, as
-- before: a condition on ride_location_events.driver_id inside them would run
-- once per point.
--
-- ALTER POLICY replaces the expression in place, without dropping the policy.
-- The current expression must be the one read from production (md5 of
-- pg_get_expr) or this one; anything else stops the migration. Re-running it is
-- a no-op.

SET LOCAL lock_timeout = '5s';

DO $policy$
DECLARE
  c_old_md5 constant text := '12d0ba590cacf4f790f2572c35a706ee';
  c_new_md5 constant text := '28b58323f44773f4d490722cffcd736c';
  v_md5     text;
  v_before  text;
  v_after   text;
BEGIN
  SELECT md5(pg_get_expr(polqual, polrelid)),
         concat_ws('|', polcmd, polpermissive, polroles::text, polwithcheck IS NULL)
    INTO v_md5, v_before
    FROM pg_policy WHERE polrelid = 'public.ride_location_events'::regclass AND polname = 'rl_select';
  IF v_md5 IS NULL THEN
    RAISE EXCEPTION '00703: policy rl_select on public.ride_location_events not found';
  END IF;

  IF v_md5 = c_old_md5 THEN
    ALTER POLICY rl_select ON public.ride_location_events USING (
      public.is_admin()
      -- The rider: the current driver's points of their own rides...
      OR (ride_id, driver_id) IN (
        SELECT rides.id, rides.driver_id FROM public.rides
        WHERE rides.customer_id = (SELECT auth.uid() AS uid))
      -- ...and every point of a ride with no driver (released, or cancelled while searching).
      OR ride_id IN (
        SELECT rides.id FROM public.rides
        WHERE rides.customer_id = (SELECT auth.uid() AS uid) AND rides.driver_id IS NULL)
      -- The driver: his own points of a ride he currently drives, while it is active or disputed.
      OR (ride_id, driver_id) IN (
        SELECT r.id, r.driver_id FROM public.rides r
        WHERE r.driver_id IN (SELECT dp.id FROM public.driver_profiles dp WHERE dp.user_id = (SELECT auth.uid() AS uid))
          AND r.status = ANY (ARRAY['accepted'::public.ride_status, 'driver_en_route'::public.ride_status,
                                    'arrived_at_pickup'::public.ride_status, 'in_progress'::public.ride_status,
                                    'arrived_at_destination'::public.ride_status, 'disputed'::public.ride_status]))
    );
  ELSIF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00703: rl_select has an unknown expression (md5 %), expected %', v_md5, c_old_md5;
  END IF;

  SELECT md5(pg_get_expr(polqual, polrelid)),
         concat_ws('|', polcmd, polpermissive, polroles::text, polwithcheck IS NULL)
    INTO v_md5, v_after
    FROM pg_policy WHERE polrelid = 'public.ride_location_events'::regclass AND polname = 'rl_select';
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00703 check: rl_select ended with md5 %, expected %', v_md5, c_new_md5;
  END IF;
  IF v_after IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION '00703 check: rl_select changed more than its expression: % -> %', v_before, v_after;
  END IF;
END
$policy$;
