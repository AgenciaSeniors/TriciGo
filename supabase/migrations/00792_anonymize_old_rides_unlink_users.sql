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
-- The WHERE now also picks up rides anonymized by the 00427 body that still have one of these set,
-- so the next run fixes them. Return shape, SECURITY DEFINER, search_path, owner and grants are the
-- same (asserted below). Repeatable. Rehearsal: supabase/tests/00792/run.sh.
SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE
  c_old CONSTANT text := 'fbb4851ce609f02b4f137da49a57dc0f';  -- 00427, as live in production
  c_new CONSTANT text := 'b0d5de5907e56c09c6543e67067db421';  -- this migration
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

  RETURN jsonb_build_object(
    'anonymized_rows', v_updated,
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
  IF v_after.md5 <> 'b0d5de5907e56c09c6543e67067db421' THEN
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
