-- 00719 (TG-9 point 3): the delivery vehicle picker counts only vehicles that a
-- real delivery can reach.
--
-- get_cargo_vehicle_caps (00644) tells the app and the web, per vehicle type,
-- the largest package a vehicle can carry and how many vehicles there are. It
-- counted every active vehicle that accepts cargo, whoever drove it: a vehicle
-- whose driver is still pending, rejected or suspended, or has not opened the
-- app in months, could set the largest weight or make a type look available
-- when nobody would ever take the delivery.
--
-- Now a vehicle counts only when its driver:
--   - is approved (driver_profiles.status = 'approved');
--   - connected in the last 30 days (last_heartbeat_at): the wake-up push
--     (notify_offline_drivers_for_searching_rides) reaches an approved driver
--     who is offline, so being offline now is no reason to hide the vehicle;
--   - is not a test account: since 00685 a real rider's delivery never goes to
--     a test driver. A test rider still sees the same picker as a real one
--     (the store reviewers' demo accounts pick vehicles too).
--
-- Measured in prod on 2026-12-05: 454 active cargo vehicles, 445 with an
-- approved driver, 386 connected in the last 30 days. Every type keeps at least
-- one vehicle, its largest weight and its categories; only Auto's largest
-- length and height go down (1000 x 500 cm to 435 x 167 cm).
--
-- Same signature, return type, SECURITY DEFINER, search_path and grants. The
-- replace runs only over the body read from prod (md5-guarded).
-- Rehearsal: supabase/tests/00719/run.sh.

SET lock_timeout = '5s';

DO $patch$
DECLARE
  v_md5 text;
  -- The new definition, applied with EXECUTE so a copy pasted from Windows
  -- (CRLF) leaves the same body: the CRs are stripped first.
  v_def text := $def$CREATE OR REPLACE FUNCTION public.get_cargo_vehicle_caps()
 RETURNS TABLE(vehicle_type text, max_weight_kg numeric, max_length_cm integer, max_width_cm integer, max_height_cm integer, accepted_categories text[], available_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00644: what the delivery selector needs, per vehicle type. No plate, photo
  -- or driver id.
  -- 00719: only vehicles a real delivery can reach: an approved driver, not a
  -- test account, who connected in the last 30 days.
  WITH reachable AS (
    SELECT v.type, v.max_cargo_weight_kg, v.max_cargo_length_cm, v.max_cargo_width_cm,
           v.max_cargo_height_cm, v.accepted_cargo_categories
    FROM vehicles v
    JOIN driver_profiles dp ON dp.id = v.driver_id
    JOIN users u ON u.id = dp.user_id
    WHERE v.is_active AND v.accepts_cargo
      AND dp.status = 'approved'
      AND dp.last_heartbeat_at > now() - interval '30 days'
      AND NOT u.is_test
  )
  SELECT
    r.type::text,
    max(r.max_cargo_weight_kg),
    max(r.max_cargo_length_cm),
    max(r.max_cargo_width_cm),
    max(r.max_cargo_height_cm),
    COALESCE((
      SELECT array_agg(DISTINCT c ORDER BY c)
      FROM reachable r2, unnest(r2.accepted_cargo_categories) c
      WHERE r2.type = r.type
    ), '{}'::text[]),
    count(*)::integer
  FROM reachable r
  GROUP BY r.type
  ORDER BY r.type;
$function$$def$;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.get_cargo_vehicle_caps()'::regprocedure;
  IF v_md5 IS DISTINCT FROM 'e4d063916fcd783dbec9371253d9fbfb'   -- prod on 2026-12-05
     AND v_md5 IS DISTINCT FROM 'e745bfcc0a1b490f412f4f8c8c3c01b7' THEN
    RAISE EXCEPTION '00719: get_cargo_vehicle_caps has an unknown body (md5 %): re-read it from prod and redo the change', v_md5;
  END IF;
  EXECUTE replace(v_def, chr(13), '');
END
$patch$;

-- Self-check: the new body, and the same security and grants as before.
DO $check$
DECLARE
  v_fn regprocedure := 'public.get_cargo_vehicle_caps()'::regprocedure;
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_fn) IS DISTINCT FROM 'e745bfcc0a1b490f412f4f8c8c3c01b7' THEN
    RAISE EXCEPTION '00719: the new body has md5 %, expected e745bfcc0a1b490f412f4f8c8c3c01b7',
      (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_fn);
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = v_fn) IS NOT TRUE THEN
    RAISE EXCEPTION '00719: get_cargo_vehicle_caps is no longer SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00719: anon can run get_cargo_vehicle_caps';
  END IF;
  IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00719: authenticated can no longer run get_cargo_vehicle_caps';
  END IF;
END
$check$;

RESET lock_timeout;
