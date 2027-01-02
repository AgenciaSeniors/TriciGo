-- 00759 (TG-112): minimal driver profile for a rider with any assigned ride, at any age.
-- This adds a separate read and extends the identity-only 00734 read to any
-- assigned state. The 24-hour contact contract of 00180 stays unchanged.
-- There is no admin or driver-self bypass.
-- driver_documents.is_verified verifies one document, not the driver: omit verification.

DO $pre$
BEGIN
  IF to_regprocedure('public._third_party_person_name(text)') IS NULL THEN
    RAISE EXCEPTION '00759 needs public._third_party_person_name(text) (00635)';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.get_past_driver_profile(p_driver_id uuid)
RETURNS TABLE (
  driver_display_name text,
  total_rides_completed integer,
  vehicle_make text,
  vehicle_model text,
  vehicle_color text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
  SELECT public._third_party_person_name(u.full_name),
         dp.total_rides_completed,
         vehicle.make,
         vehicle.model,
         vehicle.color
  FROM public.driver_profiles dp
  LEFT JOIN public.users u ON u.id = dp.user_id
  LEFT JOIN LATERAL (
    -- No service type is selected on a profile. The newest active vehicle is
    -- current; the id breaks timestamp ties, as in the existing vehicle lookup.
    SELECT v.make, v.model, v.color
    FROM public.vehicles v
    WHERE v.driver_id = dp.id AND v.is_active
    ORDER BY v.created_at DESC, v.id
    LIMIT 1
  ) vehicle ON true
  WHERE dp.id = p_driver_id
    AND COALESCE(EXISTS (
      SELECT 1
      FROM public.rides r
      WHERE r.driver_id = dp.id
        AND COALESCE(r.customer_id = (SELECT auth.uid()), false)
    ), false);
$fn$;

COMMENT ON FUNCTION public.get_past_driver_profile(uuid) IS
  '00759 (TG-112): driver_profiles.id to abbreviated name, maintained completed-trip count and current vehicle make/model/color, only for a customer with any assigned ride with this driver. No plate, phone, location, documents or verification. No history and nonexistent driver both return zero rows.';

REVOKE ALL ON FUNCTION public.get_past_driver_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_past_driver_profile(uuid) TO authenticated;

DO $check$
DECLARE
  v_oid oid := to_regprocedure('public.get_past_driver_profile(uuid)');
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00759: get_past_driver_profile(uuid) was not created';
  END IF;
  IF NOT COALESCE((SELECT p.prosecdef AND p.provolatile = 's'
                         AND p.proconfig @> ARRAY['search_path=public, pg_catalog']
                  FROM pg_proc p WHERE p.oid = v_oid), false) THEN
    RAISE EXCEPTION '00759: the profile read must be STABLE SECURITY DEFINER with the fixed search_path';
  END IF;
  IF pg_get_function_result(v_oid) <> 'TABLE(driver_display_name text, total_rides_completed integer, vehicle_make text, vehicle_model text, vehicle_color text)' THEN
    RAISE EXCEPTION '00759: unexpected driver profile output columns';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND proname = 'get_past_driver_profile') <> 1 THEN
    RAISE EXCEPTION '00759: get_past_driver_profile must not have overloads';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
             WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00759: authenticated clients must have EXECUTE, PUBLIC and anon must not execute get_past_driver_profile';
  END IF;
END
$check$;

-- Identity is required by the detail link and by the profile's driver/ride check.
-- Start from 00734: retain the caller check, fixed path and exact output columns.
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
    AND r.customer_id = (SELECT auth.uid());
$fn$;

COMMENT ON FUNCTION public.get_finished_ride_driver(uuid) IS
  '00759 (TG-112): for the customer of any assigned ride, at any age, only the driver user id and abbreviated display name. No contact, vehicle, admin or driver-self bypass.';

REVOKE ALL ON FUNCTION public.get_finished_ride_driver(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_finished_ride_driver(uuid) TO authenticated, service_role;
