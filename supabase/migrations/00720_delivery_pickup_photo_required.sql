-- 00720 (TG-9 point 9): a delivery starts only with the pickup photo.
--
-- The driver app asks for a photo of the package at the pickup and hides
-- "Iniciar viaje" until it is uploaded, but the server never checked it: a
-- driver calling update_ride_status_v2 directly, or an old or broken app, could
-- start a delivery with no pickup photo. Both deliveries that reached
-- in_progress in prod (test accounts, 2026-11-23) have none.
--
-- tg_rides_require_delivery_proof now also refuses the move of a delivery to
-- in_progress without delivery_details.pickup_photo_url, with a Spanish MESSAGE
-- the driver app shows and DETAIL 'pickup_photo_required'. Only when the
-- assigned driver makes the move (auth.uid() is the driver's user): support
-- (admin_advance_active_ride, admins and operators), cron and the service role
-- keep doing what they do today, since the pickup photo is evidence, not what
-- the ride is charged on. The completion check (recipient code and delivery
-- photo) is unchanged.
--
-- Only the upload-delivery-photo Edge Function writes pickup_photo_url (the
-- driver cannot update delivery_details through the API), and from this PR it
-- takes the pickup photo only while the ride is at the pickup.
--
-- The function checked the ride's status before the upload and wrote the URL
-- after it, filtering only by ride_id: a ride that was completed or canceled
-- during the upload still got its proof replaced. record_delivery_photo (section
-- 2) does the check and the write in one transaction, with the ride locked, so
-- a status change either waits for the write or is seen by it. Support (admin,
-- super_admin) still writes at any step, as before. Only the service role runs it.
--
-- The patch is applied in place on the live body (md5-guarded); a later
-- redefinition of this function has to keep the "-- 00720" block.
-- Rehearsal: supabase/tests/00720/run.sh.

SET lock_timeout = '5s';

DO $patch$
DECLARE
  c_live CONSTANT text := '96a9eb2e83ff763cc1b9067765589fd2';  -- prod on 2026-12-05
  c_new  CONSTANT text := 'fae9a2d6d5279c09776b7f383d3e5520';
  v_md5  text;
  v_def  text;
  a_old  text := $a$  IF is_admin() THEN RETURN NEW; END IF;
$a$;
  a_new  text := $a$  IF is_admin() THEN RETURN NEW; END IF;

  -- 00720 (TG-9 point 9): the driver starts a delivery only with the pickup
  -- photo. Support, cron and the service role are not the driver: unchanged.
  IF NEW.ride_mode = 'cargo'
     AND NEW.status::text = 'in_progress'
     AND OLD.status::text IS DISTINCT FROM 'in_progress'
     AND auth.uid() IS NOT NULL
     AND auth.uid() = (SELECT dp.user_id FROM driver_profiles dp WHERE dp.id = NEW.driver_id)
     AND NOT EXISTS (
       SELECT 1 FROM delivery_details dd
       WHERE dd.ride_id = NEW.id AND dd.pickup_photo_url IS NOT NULL
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Toma la foto del paquete antes de empezar el envío.',
      DETAIL = 'pickup_photo_required';
  END IF;
$a$;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.tg_rides_require_delivery_proof()'::regprocedure;

  IF v_md5 = c_new THEN
    RAISE NOTICE '00720: tg_rides_require_delivery_proof already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef('public.tg_rides_require_delivery_proof()'::regprocedure);
    -- A copy pasted from Windows carries CRLF: the live body has none.
    a_old := replace(a_old, chr(13), '');
    a_new := replace(a_new, chr(13), '');
    IF (length(v_def) - length(replace(v_def, a_old, ''))) / length(a_old) <> 1 THEN
      RAISE EXCEPTION '00720: the patched segment is not exactly once in the live body';
    END IF;
    EXECUTE replace(v_def, a_old, a_new);
  ELSE
    RAISE EXCEPTION '00720: tg_rides_require_delivery_proof has an unknown body (md5 %): re-read it from prod and redo the patch', v_md5;
  END IF;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.tg_rides_require_delivery_proof()'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00720: the patched body has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- Self-check: still SECURITY DEFINER, and the trigger is still there.
DO $check$
BEGIN
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = 'public.tg_rides_require_delivery_proof()'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '00720: tg_rides_require_delivery_proof is no longer SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'trg_rides_require_delivery_proof'
                    AND tgrelid = 'public.rides'::regclass AND tgenabled <> 'D') THEN
    RAISE EXCEPTION '00720: trg_rides_require_delivery_proof is missing or disabled';
  END IF;
END
$check$;

-- ─── 2. record_delivery_photo: check and write the proof with the ride locked ───
-- Returns 'ok' or the refusal the Edge Function maps to an HTTP status:
-- invalid_phase, ride_not_found, forbidden_not_ride_driver, not_a_delivery,
-- wrong_ride_status, delivery_details_not_found. Lock order: rides, then
-- delivery_details (validate_delivery_otp locks only delivery_details).
CREATE OR REPLACE FUNCTION public.record_delivery_photo(
  p_ride_id uuid, p_phase text, p_url text, p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_driver_id uuid;
  v_status    text;
  v_mode      text;
  v_is_admin  boolean;
  v_rows      integer;
BEGIN
  IF p_phase IS NULL OR p_phase NOT IN ('pickup', 'delivery') THEN
    RETURN 'invalid_phase';
  END IF;

  SELECT r.driver_id, r.status::text, r.ride_mode
    INTO v_driver_id, v_status, v_mode
    FROM rides r
   WHERE r.id = p_ride_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'ride_not_found';
  END IF;

  v_is_admin := EXISTS (SELECT 1 FROM users u
                         WHERE u.id = p_user_id AND u.role IN ('admin', 'super_admin'));
  IF NOT v_is_admin AND NOT EXISTS (
       SELECT 1 FROM driver_profiles dp
        WHERE dp.id = v_driver_id AND dp.user_id = p_user_id) THEN
    RETURN 'forbidden_not_ride_driver';
  END IF;

  IF v_mode IS DISTINCT FROM 'cargo' THEN
    RETURN 'not_a_delivery';
  END IF;

  IF NOT v_is_admin AND NOT (
       (p_phase = 'pickup'   AND v_status = 'arrived_at_pickup')
    OR (p_phase = 'delivery' AND v_status IN ('in_progress', 'arrived_at_destination'))) THEN
    RETURN 'wrong_ride_status';
  END IF;

  IF p_phase = 'pickup' THEN
    UPDATE delivery_details SET pickup_photo_url = p_url WHERE ride_id = p_ride_id;
  ELSE
    UPDATE delivery_details SET delivery_photo_url = p_url WHERE ride_id = p_ride_id;
  END IF;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN 'delivery_details_not_found';
  END IF;
  RETURN 'ok';
END;
$fn$;

REVOKE ALL ON FUNCTION public.record_delivery_photo(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_delivery_photo(uuid, text, text, uuid) TO service_role;

DO $check2$
BEGIN
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = 'public.record_delivery_photo(uuid, text, text, uuid)'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '00720: record_delivery_photo is not SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon', 'public.record_delivery_photo(uuid, text, text, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.record_delivery_photo(uuid, text, text, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00720: a client role can execute record_delivery_photo';
  END IF;
END
$check2$;

RESET lock_timeout;
