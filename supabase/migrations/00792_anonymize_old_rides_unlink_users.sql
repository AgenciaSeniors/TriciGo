-- 00792 (TG-128): after 2 years a ride is no longer linked to anybody's account.
--
-- The privacy policy (00788) says: "A los 2 años, tus viajes salen de tu historial y les quitamos las
-- direcciones y las notas; los registros de pagos y de la billetera los guardamos en nuestra contabilidad."
-- (Cross-review of PR #1640, round 2: payment_intent_id and the wallet ledger keep a ride traceable to
-- the payer on purpose, so the policy no longer says the ride stops being linked to the account.)
-- anonymize_old_rides() (cron, latest body from 00427, live md5 fbb4851ce609f02b4f137da49a57dc0f, the
-- 00427 text without its one inline comment) already re-points customer_id to the anonymous user
-- ...0099 and clears driver_id, the two addresses, cancellation_reason and share_token. The
-- cross-review of PR #1640 found what it left: canceled_by (REFERENCES users(id)), so a canceled ride
-- stayed linked to whoever canceled it.
--
-- Audit of the rides columns (00001 and every later ADD COLUMN on rides) for a link to a person:
--   customer_id          users              already re-pointed to ...0099
--   driver_id            driver_profiles    already NULL
--   canceled_by          users              NEW: set to NULL (nullable since 00001)
--   vehicle_id           vehicles (driver)  NEW: set to NULL. rides_set_vehicle (00713) already
--                                           clears it when driver_id is NULL; written explicitly so
--                                           the function says it and does not depend on that trigger.
--   pickup_notes,        free text the      NEW: set to NULL. A passenger writes them for the driver
--   dropoff_notes        passenger writes   ("call Juan at 5..."), so they can hold a name or phone.
--   passenger_name,      guest contact      cleared by rides_guest_contact_guard (00769) in this same
--   passenger_phone      (00769)            UPDATE; not written here, that guard rejects other writes.
-- Kept: coordinates, fares, times, status, service, codes (cancellation_reason_code,
-- excess_distance_reason), city, promotion, partner place, corporate_account_id (a company) and
-- payment_intent_id (money audit trail). See the PR for the open questions.
--
-- Cross-review of PR #1640, round 3 (B1): the policy also promises the addresses and the notes are
-- gone, and two tables of the ride kept them. For the same rides (older than 730 days, closed):
--   ride_waypoints.address   NEW: 'ANONYMIZED' (NOT NULL, 00029). Kept: latitude, longitude,
--                            sort_order, arrived_at, departed_at (no person in them).
--   delivery_details         NEW: NULL in pickup_description, dropoff_description, notes,
--                            special_instructions, package_description (free text the sender
--                            writes), recipient_name, recipient_phone (a third person) and
--                            delivery_otp. Kept: package_type, package_category, estimated_weight,
--                            estimated_weight_kg, the package size, client_accompanies,
--                            delivery_vehicle_type and delivery_otp_validated_at (no person).
--   Every column cleared is nullable and no trigger rejects the NULL: the 00438 OTP guard lets an
--   admin, a caller without JWT or app.trusted_delivery_update through (the function sets the flag
--   around its UPDATE and restores it), 00717 normalizes NULL to NULL, and the 00655 client guards
--   and the 00780 weight guard do not fire for this owner-run UPDATE of these columns. On
--   ride_waypoints, trg_recalc_fare_on_waypoint_change fires but returns early for a closed ride.
-- OPEN QUESTION: delivery_photo_url and pickup_photo_url are left as they are. Clearing the URL
-- would orphan the object in Storage, and deleting the photos is out of scope; a photo of a
-- package can show the recipient or the door. To decide with the owner.
-- The result adds waypoints_cleared and deliveries_cleared (the cron only runs SELECT on it).
--
-- The WHERE now also picks up rides anonymized by the 00427 body that still have one of these set,
-- so the next run fixes them. The 00427 result keys, SECURITY DEFINER, search_path, owner and grants are the
-- same (asserted below). Repeatable. Rehearsal: supabase/tests/00792/run.sh.
SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE
  c_old CONSTANT text := 'fbb4851ce609f02b4f137da49a57dc0f';  -- 00427, as live in production
  c_new CONSTANT text := 'ad9ce102518b791ef1efdb60f70f000a';  -- this migration
  v_md5 text;
BEGIN
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5
  FROM pg_proc WHERE oid = to_regprocedure('public.anonymize_old_rides()');
  IF v_md5 IS NULL THEN
    RAISE EXCEPTION '00792: public.anonymize_old_rides() does not exist';
  END IF;
  IF v_md5 NOT IN (c_old, c_new) THEN
    RAISE EXCEPTION '00792: anonymize_old_rides has an unknown body (md5 %); expected % or %. Start again from the live body.',
      v_md5, c_old, c_new;
  END IF;
END
$guard$;

CREATE TEMP TABLE m00792_before ON COMMIT DROP AS
SELECT p.proacl::text AS acl, p.proowner, p.prosecdef, p.proconfig, pg_get_function_result(p.oid) AS result
FROM pg_proc p WHERE p.oid = 'public.anonymize_old_rides()'::regprocedure;

CREATE OR REPLACE FUNCTION public.anonymize_old_rides()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_updated bigint;
  v_waypoints bigint;
  v_deliveries bigint;
  v_trusted text;
  v_anon_id CONSTANT uuid := '00000000-0000-0000-0000-000000000099';
  v_threshold timestamptz := now() - interval '730 days';
BEGIN
  -- 00792: nothing left that links the ride to an account (canceled_by, vehicle_id, the notes).
  WITH upd AS (
    UPDATE public.rides SET
      customer_id         = v_anon_id,
      driver_id           = NULL,
      vehicle_id          = NULL,
      canceled_by         = NULL,
      pickup_address      = 'ANONYMIZED',
      dropoff_address     = 'ANONYMIZED',
      pickup_notes        = NULL,
      dropoff_notes       = NULL,
      cancellation_reason = NULL,
      share_token         = NULL
    WHERE created_at < v_threshold
      AND status IN ('completed', 'canceled', 'disputed')
      AND (customer_id <> v_anon_id
           OR driver_id IS NOT NULL
           OR vehicle_id IS NOT NULL
           OR canceled_by IS NOT NULL
           OR pickup_address <> 'ANONYMIZED'
           OR dropoff_address <> 'ANONYMIZED'
           OR pickup_notes IS NOT NULL
           OR dropoff_notes IS NOT NULL
           OR cancellation_reason IS NOT NULL
           OR share_token IS NOT NULL)
    RETURNING id
  )
  SELECT COUNT(*) INTO v_updated FROM upd;

  -- 00792: the stops of those rides lose their address (NOT NULL since 00029); coordinates,
  -- order and times stay.
  WITH wp AS (
    UPDATE public.ride_waypoints w SET address = 'ANONYMIZED'
    WHERE w.address <> 'ANONYMIZED'
      AND w.ride_id IN (SELECT r.id FROM public.rides r
                         WHERE r.created_at < v_threshold
                           AND r.status IN ('completed', 'canceled', 'disputed'))
    RETURNING w.id
  )
  SELECT COUNT(*) INTO v_waypoints FROM wp;

  -- 00792: the package details lose the free text and the recipient; the package type, category,
  -- weight, vehicle and the two photo URLs stay. The trusted flag lets the 00438 OTP guard keep
  -- the NULL OTP if this is ever run with a non-admin JWT; restored right after.
  v_trusted := current_setting('app.trusted_delivery_update', true);
  PERFORM set_config('app.trusted_delivery_update', '1', true);
  WITH dd AS (
    UPDATE public.delivery_details d SET
      pickup_description   = NULL,
      dropoff_description  = NULL,
      notes                = NULL,
      special_instructions = NULL,
      package_description  = NULL,
      recipient_name       = NULL,
      recipient_phone      = NULL,
      delivery_otp         = NULL
    WHERE (d.pickup_description IS NOT NULL
           OR d.dropoff_description IS NOT NULL
           OR d.notes IS NOT NULL
           OR d.special_instructions IS NOT NULL
           OR d.package_description IS NOT NULL
           OR d.recipient_name IS NOT NULL
           OR d.recipient_phone IS NOT NULL
           OR d.delivery_otp IS NOT NULL)
      AND d.ride_id IN (SELECT r.id FROM public.rides r
                         WHERE r.created_at < v_threshold
                           AND r.status IN ('completed', 'canceled', 'disputed'))
    RETURNING d.id
  )
  SELECT COUNT(*) INTO v_deliveries FROM dd;
  PERFORM set_config('app.trusted_delivery_update', coalesce(v_trusted, ''), true);

  RETURN jsonb_build_object(
    'anonymized_rows', v_updated,
    'waypoints_cleared', v_waypoints,
    'deliveries_cleared', v_deliveries,
    'threshold_date', v_threshold,
    'ran_at', now()
  );
END;
$function$;

DO $check$
DECLARE
  v_before record;
  v_after  record;
BEGIN
  SELECT * INTO v_before FROM m00792_before;
  SELECT p.proacl::text AS acl, p.proowner, p.prosecdef, p.proconfig, pg_get_function_result(p.oid) AS result,
         md5(replace(p.prosrc, chr(13), '')) AS md5
    INTO v_after
  FROM pg_proc p WHERE p.oid = 'public.anonymize_old_rides()'::regprocedure;
  IF v_after.md5 <> 'ad9ce102518b791ef1efdb60f70f000a' THEN
    RAISE EXCEPTION '00792 check: anonymize_old_rides ended with md5 %', v_after.md5;
  END IF;
  IF v_after.acl IS DISTINCT FROM v_before.acl OR v_after.proowner <> v_before.proowner
     OR NOT v_after.prosecdef OR v_after.proconfig IS DISTINCT FROM v_before.proconfig
     OR v_after.result <> 'jsonb' THEN
    RAISE EXCEPTION '00792 check: anonymize_old_rides changed grants, owner, SECURITY DEFINER, search_path or result';
  END IF;
  IF v_after.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] THEN
    RAISE EXCEPTION '00792 check: anonymize_old_rides search_path is %', v_after.proconfig;
  END IF;
END
$check$;
