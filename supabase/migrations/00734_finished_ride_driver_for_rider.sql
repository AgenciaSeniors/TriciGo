-- 00734: a rider's own finished ride names its driver at any age (TG-149).
--
-- The ride detail (app and web) learns who drove through get_assigned_driver_info (00180),
-- which only answers a rider with a ride with that driver created in the last 24 hours. After
-- a day the detail loses the driver, and with it "Calificar al conductor", "Objeto perdido" and
-- blocking or reporting the driver. The review rule (rev_insert and can_review_ride, 00312) has
-- no window: only the lookup did.
--
-- get_finished_ride_driver(p_ride_id) answers only the rider of that ride (customer_id), only
-- when the ride is completed or disputed, and only with what those actions need: the driver's
-- user id and a display name (first name and initial, as _third_party_person_name, 00635).
-- Never a phone, a location or a vehicle. The 24-hour window of get_assigned_driver_info, which
-- also feeds the contact data (rating, phone, vehicle), stays as it is: this migration does not
-- touch it.
--
-- The rider already knows who drove their own ride, so this reveals nothing new and needs no
-- rate limit. A stranger, the driver of the ride or of another ride, a session-less call and
-- anon get nothing.

DO $pre$
BEGIN
  IF to_regprocedure('public._third_party_person_name(text)') IS NULL THEN
    RAISE EXCEPTION '00734 needs public._third_party_person_name(text) (00635)';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.get_finished_ride_driver(p_ride_id uuid)
RETURNS TABLE (driver_user_id uuid, driver_display_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
  SELECT dp.user_id,
         public._third_party_person_name(u.full_name)
  FROM public.rides r
  JOIN public.driver_profiles dp ON dp.id = r.driver_id
  LEFT JOIN public.users u ON u.id = dp.user_id
  WHERE r.id = p_ride_id
    AND r.customer_id = (SELECT auth.uid())
    AND r.status IN ('completed', 'disputed');
$fn$;

COMMENT ON FUNCTION public.get_finished_ride_driver(uuid) IS
  '00734 (TG-149): for the rider of a completed or disputed ride, at any age, the driver''s user id and display name (first name and initial). Nothing for anyone else. No phone, location or vehicle: those stay behind the 24-hour window of get_assigned_driver_info.';

REVOKE ALL ON FUNCTION public.get_finished_ride_driver(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_finished_ride_driver(uuid) TO authenticated, service_role;

-- The function must stay what this migration says: a SECURITY DEFINER with its search_path,
-- closed to anon and PUBLIC, open to authenticated and service_role, returning only the two
-- columns above.
DO $check$
DECLARE
  v_oid oid := to_regprocedure('public.get_finished_ride_driver(uuid)');
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00734: public.get_finished_ride_driver(uuid) was not created';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_oid) THEN
    RAISE EXCEPTION '00734: get_finished_ride_driver must be SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p, unnest(p.proconfig) c
                 WHERE p.oid = v_oid AND c LIKE 'search_path=%') THEN
    RAISE EXCEPTION '00734: get_finished_ride_driver must set its search_path';
  END IF;
  IF pg_get_function_result(v_oid) <> 'TABLE(driver_user_id uuid, driver_display_name text)' THEN
    RAISE EXCEPTION '00734: get_finished_ride_driver returns %, expected only the driver id and display name',
      pg_get_function_result(v_oid);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
             WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION '00734: PUBLIC must not execute get_finished_ride_driver';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00734: anon must not execute get_finished_ride_driver';
  END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00734: authenticated and service_role must execute get_finished_ride_driver';
  END IF;
END
$check$;
