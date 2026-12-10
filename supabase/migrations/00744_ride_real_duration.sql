-- ============================================================
-- 00744: a ride's duration is the time it really took (TG-82)
-- ============================================================
--
-- rides.actual_duration_s is what every screen shows as the duration of a finished ride: the
-- rider app (detail and end screen), the driver app (summary, trip detail, earnings), the web
-- (/rides/[id], /track/[id]), the panel, the receipts, the emailed receipt and the CSV export.
-- complete_ride_and_pay stored whatever its caller passed in p_actual_duration_s:
--   * driver_finish_ride ("Ya terminé el viaje", 00697) and admin_complete_active_ride (00660)
--     pass rides.estimated_duration_s. All 21 rides finished with "Ya terminé el viaje" in the
--     90 days to 2026-12-10 show the estimate: the reported ride (a13a8f6c) shows 32 min and
--     took 15.
--   * the driver app passes Date.now() - pickup_at, on the phone's clock: 17 of the 99 completed
--     rides are about an hour off (a phone an hour ahead), and 5 more store the estimate.
--
-- Now the server measures it. _ride_real_duration_s(ride, pickup_at, completed_at) is the number
-- of seconds from pickup_at to the first arrival at the destination the server recorded after the
-- pickup (ride_transitions to 'arrived_at_destination'), or to the completion when there is none.
-- Both are server timestamps. The arrival is the end of the trip: 6 rides were charged more than a
-- minute after the driver marked the arrival (one 57 minutes later). It is NULL when pickup_at is
-- missing, or when the result is outside 0 to 8 hours (tg_rides_validate_actuals rejects more than
-- 8 hours from a driver, which would make the completion fail): never the estimate. No completed
-- ride in prod has pickup_at missing or more than 8 hours.
--
-- complete_ride_and_pay (patched in place, behind its md5):
--   * measures the duration with that function and ignores p_actual_duration_s, which stays for
--     the signature (the app, complete_ride_and_pay_versioned, driver_finish_ride and
--     admin_complete_active_ride keep sending it);
--   * writes it to the ride and to the final pricing snapshot (0 there when unknown: the column is
--     NOT NULL, and nothing reads it);
--   * returns it as actual_duration_s, for the driver's summary.
--
-- Money: nothing changes. No function reads rides.actual_duration_s or the final snapshot's
-- duration_s to charge: the fare is the estimate snapshot's total (strict parity), and the path
-- without a snapshot works the time out from the distance (40 km/h). The readers of the column are
-- tg_rides_validate_actuals (a check, with the 8 h limit kept), enforce_ride_update_columns (who may
-- write it), send_ride_receipt_email and the ride_audit_log and panel_rides views (display).
--
-- Data: every completed ride is measured again with the same function, and only rides.actual_
-- duration_s changes (98 of the 99 completed rides on 2026-12-10, 46 of them storing the estimate).
-- That UPDATE fires no push, SMS or email: those triggers watch the status. Rides with insurance
-- are left out, because tg_rides_validate_insurance recomputes the premium on any UPDATE (none in
-- prod). The final snapshots already written are left as they are.
--
-- Patched from the live body (pg_get_functiondef), behind its md5: a body that changed since this
-- was written makes the migration refuse. The inserted text is built from one-line literals, so a
-- copy pasted with carriage returns patches the same bytes. Re-applying the file changes nothing.
-- No DROP, DELETE or TRUNCATE.
-- Rehearsal: supabase/tests/00744/run.sh
-- ============================================================

SET lock_timeout = '5s';

-- ── 1. The measure ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._ride_real_duration_s(p_ride_id uuid, p_pickup_at timestamptz,
                                                       p_completed_at timestamptz)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- 00744: seconds from the pickup to the first arrival at the destination recorded after it, or to
  -- the completion. NULL when unknown or outside 0..8 h (tg_rides_validate_actuals' limit). Cast
  -- after the range check: a pickup_at years off would not fit an integer and fail the completion.
  SELECT CASE WHEN m.seconds BETWEEN 0 AND 28800 THEN m.seconds::integer END
  FROM (SELECT round(extract(epoch FROM
                 LEAST(p_completed_at,
                       COALESCE((SELECT min(t.created_at) FROM public.ride_transitions t
                                  WHERE t.ride_id = p_ride_id
                                    AND t.to_status = 'arrived_at_destination'
                                    AND t.created_at >= p_pickup_at),
                                p_completed_at))
                 - p_pickup_at)) AS seconds) m
  WHERE p_pickup_at IS NOT NULL AND p_completed_at IS NOT NULL
$function$;

REVOKE ALL ON FUNCTION public._ride_real_duration_s(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_real_duration_s(uuid, timestamptz, timestamptz) TO service_role;

-- A copy pasted from Windows into the SQL Editor leaves carriage returns in the body: rebuilt
-- without them, so the body is the same byte for byte.
DO $crlf$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef('public._ride_real_duration_s(uuid,timestamptz,timestamptz)'::regprocedure) INTO v_def;
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

-- ── 2. complete_ride_and_pay stores the measure ─────────────
CREATE OR REPLACE FUNCTION pg_temp.m00744_patch(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                               p_olds text[], p_news text[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_md5 text;
  v_def text;
  i integer;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00744: % has an unknown body (md5 %)', p_fn, v_md5;
  END IF;
  SELECT pg_get_functiondef(p_fn) INTO v_def;
  FOR i IN 1 .. array_length(p_olds, 1) LOOP
    IF (length(v_def) - length(replace(v_def, p_olds[i], ''))) / length(p_olds[i]) <> 1 THEN
      RAISE EXCEPTION '00744: % does not have text % exactly once', p_fn, i;
    END IF;
    v_def := replace(v_def, p_olds[i], p_news[i]);
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00744: % came out with md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
END
$function$;

DO $patch$
DECLARE
  -- The service config read that follows the distance block: the measure goes right before it.
  c_svc CONSTANT text :=
    '  SELECT * INTO v_svc FROM service_type_configs WHERE slug = v_ride.service_type AND is_active = true;';
  c_measure CONSTANT text := array_to_string(ARRAY[
    '  -- 00744 (TG-82): the duration is measured on the server, from the pickup to the arrival at the',
    '  -- destination (or now), and the value the caller passes is ignored: driver_finish_ride and',
    '  -- admin_complete_active_ride pass the estimate, the app a time on the phone''s clock.',
    '  p_actual_duration_s := public._ride_real_duration_s(p_ride_id, v_ride.pickup_at, now());',
    ''], chr(10));
  c_snap_old CONSTANT text := '    v_eff_per_min, v_chargeable_distance_m, p_actual_duration_s,';
  c_snap_new CONSTANT text := '    v_eff_per_min, v_chargeable_distance_m, COALESCE(p_actual_duration_s, 0),  -- 00744: NOT NULL';
  c_ret_old CONSTANT text := '    ''actual_distance_m'', p_actual_distance_m,';
  c_ret_new CONSTANT text := array_to_string(ARRAY[
    '    ''actual_distance_m'', p_actual_distance_m,',
    '    ''actual_duration_s'', p_actual_duration_s,  -- 00744'], chr(10));
BEGIN
  PERFORM pg_temp.m00744_patch('public.complete_ride_and_pay(uuid,uuid,integer,integer)',
    '40bdf6f4b152c317d4b0f199f3115d94', '3a76958e01d3e525521733bebdd79a2c',
    ARRAY[c_svc, c_snap_old, c_ret_old],
    ARRAY[c_measure || chr(10) || c_svc, c_snap_new, c_ret_new]);
END
$patch$;

-- ── 3. The rides already completed ──────────────────────────
-- Only the duration changes. tg_rides_validate_insurance recomputes the premium on any UPDATE, so
-- a ride with insurance is not touched.
UPDATE public.rides r
   SET actual_duration_s = public._ride_real_duration_s(r.id, r.pickup_at, r.completed_at)
 WHERE r.status IN ('completed', 'disputed')
   AND r.completed_at IS NOT NULL
   AND NOT COALESCE(r.insurance_selected, false)
   AND COALESCE(r.insurance_premium_cup, 0) = 0
   AND r.actual_duration_s IS DISTINCT FROM public._ride_real_duration_s(r.id, r.pickup_at, r.completed_at);

-- ── Checks ──────────────────────────────────────────────────
DO $check$
DECLARE
  v_row record;
BEGIN
  SELECT p.prosecdef, p.proconfig, md5(p.prosrc) AS md5, position(chr(13) IN p.prosrc) > 0 AS has_cr
    INTO v_row
  FROM pg_proc p WHERE p.oid = 'public.complete_ride_and_pay(uuid,uuid,integer,integer)'::regprocedure;
  IF v_row.md5 <> '3a76958e01d3e525521733bebdd79a2c' OR NOT v_row.prosecdef OR v_row.has_cr
     OR v_row.proconfig IS DISTINCT FROM ARRAY['search_path=public, extensions, pg_catalog'] THEN
    RAISE EXCEPTION '00744 check: complete_ride_and_pay is not as expected (md5 %)', v_row.md5;
  END IF;
  SELECT p.provolatile, p.prosecdef, p.proconfig, md5(p.prosrc) AS md5, position(chr(13) IN p.prosrc) > 0 AS has_cr
    INTO v_row
  FROM pg_proc p WHERE p.oid = 'public._ride_real_duration_s(uuid,timestamptz,timestamptz)'::regprocedure;
  IF v_row.md5 <> '50af31fd8733b7befcb7588a81b4ff79' OR v_row.provolatile <> 's' OR v_row.prosecdef OR v_row.has_cr
     OR v_row.proconfig IS DISTINCT FROM ARRAY['search_path=""'] THEN
    RAISE EXCEPTION '00744 check: _ride_real_duration_s is not as expected';
  END IF;
  IF has_function_privilege('anon', 'public._ride_real_duration_s(uuid,timestamptz,timestamptz)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._ride_real_duration_s(uuid,timestamptz,timestamptz)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00744 check: wrong grants';
  END IF;
  -- Every completed ride carries the measure (rides with insurance aside).
  IF EXISTS (SELECT 1 FROM public.rides r
             WHERE r.status IN ('completed', 'disputed') AND r.completed_at IS NOT NULL
               AND NOT COALESCE(r.insurance_selected, false) AND COALESCE(r.insurance_premium_cup, 0) = 0
               AND r.actual_duration_s IS DISTINCT FROM public._ride_real_duration_s(r.id, r.pickup_at, r.completed_at)) THEN
    RAISE EXCEPTION '00744 check: a completed ride does not carry the measured duration';
  END IF;
END
$check$;

RESET lock_timeout;
