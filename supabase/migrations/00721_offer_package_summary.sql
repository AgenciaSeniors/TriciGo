-- 00721 (TG-9 point 10): the driver sees the package before accepting.
--
-- The offer card (IncomingRideCard) only showed a "Cargo" chip: the driver
-- accepted a delivery without knowing what it was or how heavy. The package is
-- in delivery_details, which only the rider, the assigned driver and admins can
-- read (get_delivery_details_for_ride), so a driver with a pending offer could
-- not see it.
--
-- get_offer_package(p_ride_id) returns the package only: description,
-- category, weight, measures and whether the sender rides along. Never the
-- recipient's name or phone, the delivery code, the photos or the special
-- instructions (they can carry an address or a phone number): those stay for
-- the driver who accepts, through get_delivery_details_for_ride.
--
-- It answers only for a delivery (ride_mode 'cargo') and only to:
--   - a driver with a pending offer for that ride that has not expired
--     (ride_offers.status 'pending' and expires_at in the future: the status
--     becomes 'expired' only when the dispatch cron gets to it);
--   - the ride's assigned driver;
--   - an admin.
-- Anyone else gets zero rows, so a stranger learns nothing about the ride.
-- Every predicate is COALESCEd: a NULL must deny, never fall through.
-- Rehearsal: supabase/tests/00721/run.sh.

CREATE OR REPLACE FUNCTION public.get_offer_package(p_ride_id uuid)
 RETURNS TABLE(package_description text, package_category text, estimated_weight_kg numeric,
               package_length_cm integer, package_width_cm integer, package_height_cm integer,
               client_accompanies boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_ride_mode  text;
  v_driver_id  uuid;
  v_my_profile uuid;
  v_allowed    boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  SELECT r.ride_mode, r.driver_id INTO v_ride_mode, v_driver_id
  FROM rides r WHERE r.id = p_ride_id;
  IF NOT FOUND OR v_ride_mode IS DISTINCT FROM 'cargo' THEN
    RETURN;
  END IF;

  SELECT dp.id INTO v_my_profile FROM driver_profiles dp WHERE dp.user_id = v_uid;

  IF v_my_profile IS NOT NULL THEN
    v_allowed := COALESCE(v_driver_id = v_my_profile, false)
      OR EXISTS (
        SELECT 1 FROM ride_offers o
        WHERE o.ride_id = p_ride_id
          AND o.driver_profile_id = v_my_profile
          AND o.status = 'pending'
          -- A pending offer past its expiry no longer authorizes: the status
          -- turns 'expired' only when the dispatch cron runs (00120).
          AND o.expires_at > now()
      );
  END IF;

  IF NOT v_allowed THEN
    v_allowed := COALESCE(is_admin(), false);
  END IF;

  IF NOT v_allowed THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT dd.package_description, dd.package_category, dd.estimated_weight_kg,
         dd.package_length_cm, dd.package_width_cm, dd.package_height_cm,
         dd.client_accompanies
  FROM delivery_details dd
  WHERE dd.ride_id = p_ride_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_offer_package(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_offer_package(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_offer_package(uuid) TO authenticated, service_role;

-- Self-check.
DO $check$
DECLARE
  v_fn regprocedure := 'public.get_offer_package(uuid)'::regprocedure;
BEGIN
  IF (SELECT prosecdef FROM pg_proc WHERE oid = v_fn) IS NOT TRUE THEN
    RAISE EXCEPTION '00721: get_offer_package is not SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00721: anon can run get_offer_package';
  END IF;
  IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00721: authenticated cannot run get_offer_package';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest((SELECT proargnames FROM pg_proc WHERE oid = v_fn)) AS a(name)
    WHERE a.name ~ '(recipient|otp|photo|instructions|phone)'
  ) THEN
    RAISE EXCEPTION '00721: get_offer_package returns a field it must not';
  END IF;
END
$check$;
