-- 00737: the panel home and bell count what really waits (TG-137).
--
-- get_admin_dashboard_metrics (00479) fed the home, the bell and /reports with wrong definitions.
-- Measured on 2026-12-08:
--   * "to verify" added 824 sign-ups nobody finished (pending_verification) to the 5 drivers who
--     sent their request (under_review);
--   * "revenue today" was the sum of the fares (1,565 CUP), not what the platform earns (235);
--   * "online" was is_online alone: 14, of which 9 had given a signal in the last 3 minutes. The
--     assist page already refuses to assign to the others (00628);
--   * active rides left out arrived_at_destination, which the live map counts;
--   * completed and canceled rides, businesses, tickets and place suggestions were not there.
--
-- Every count uses the filter of the list the panel links it to, test accounts included, so the
-- number and the list agree:
--   active_rides              /live-map               the six active states
--   searching_rides           /rides?status=searching
--   total_rides_today         /rides?day=today        requested today (Cuba), in any state
--   completed_today           ... &status=completed   requested today and completed
--   canceled_today            ... &status=canceled    requested today and canceled
--   online_with_signal        /drivers?connection=online   is_online and a heartbeat in 3 minutes
--   drivers_to_review         /drivers?status=under_review
--   unfinished_signups        /drivers?status=pending_verification
--   open_incidents            /incidents?status=open  (it also counted 'investigating')
--   pending_businesses        /businesses?status=pending   fleets are corporate accounts too
--   open_tickets              /support                status open
--   pending_poi_submissions   /pois/submissions       status pending
--   commission_today          /earnings               same sum as get_platform_earnings.earnings_today
--
-- commission_today is NULL for anyone who is not an admin: the operator and marketing call this
-- function but may not open /earnings or call get_platform_earnings.
--
-- online_drivers, total_revenue_today and pending_verifications stay for a panel tab loaded before
-- the deploy, with the corrected values. The panel reads the new columns, and shows a dash for
-- them until this migration runs.
--
-- New columns change the return type, so DROP + CREATE (42P13). Only over the body 00670 left, or
-- over this one.

DO $guard$
DECLARE
  v_oid oid := to_regprocedure('public.get_admin_dashboard_metrics()');
  v_md5 text;
BEGIN
  IF v_oid IS NULL THEN
    RETURN;
  END IF;
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5 FROM pg_proc p WHERE p.oid = v_oid;
  IF v_md5 <> 'a8928a91483088931f8457e3f71b2f70'
     AND pg_get_function_result(v_oid) NOT LIKE '%drivers_to_review%' THEN
    RAISE EXCEPTION '00737: get_admin_dashboard_metrics has an unknown body (md5 %); start again from the live one', v_md5;
  END IF;
END
$guard$;

DROP FUNCTION IF EXISTS public.get_admin_dashboard_metrics();

CREATE FUNCTION public.get_admin_dashboard_metrics()
RETURNS TABLE (
  active_rides bigint,
  total_rides_today bigint,
  online_drivers bigint,
  total_revenue_today bigint,
  pending_verifications bigint,
  open_incidents bigint,
  searching_rides bigint,
  completed_today bigint,
  canceled_today bigint,
  online_with_signal bigint,
  commission_today bigint,
  drivers_to_review bigint,
  unfinished_signups bigint,
  pending_businesses bigint,
  open_tickets bigint,
  pending_poi_submissions bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
  v_online bigint;
  v_to_review bigint;
  v_unfinished bigint;
  v_commission bigint;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*) FILTER (WHERE dp.is_online AND dp.last_heartbeat_at >= now() - interval '3 minutes'),
         COUNT(*) FILTER (WHERE dp.status = 'under_review'),
         COUNT(*) FILTER (WHERE dp.status = 'pending_verification')
    INTO v_online, v_to_review, v_unfinished
  FROM public.driver_profiles dp;

  IF public.is_admin() THEN
    SELECT COALESCE(SUM(rps.commission_amount), 0)::bigint INTO v_commission
    FROM public.ride_pricing_snapshots rps
    JOIN public.rides r ON r.id = rps.ride_id
    WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_day_start;
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM public.rides r
      WHERE r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                         'in_progress', 'arrived_at_destination')),
    t.requested,
    v_online,
    COALESCE(v_commission, 0),
    v_to_review,
    (SELECT COUNT(*) FROM public.incident_reports i WHERE i.status = 'open'),
    (SELECT COUNT(*) FROM public.rides r WHERE r.status = 'searching'),
    t.completed,
    t.canceled,
    v_online,
    v_commission,
    v_to_review,
    v_unfinished,
    (SELECT COUNT(*) FROM public.corporate_accounts c WHERE c.status = 'pending'),
    (SELECT COUNT(*) FROM public.support_tickets s WHERE s.status = 'open'),
    (SELECT COUNT(*) FROM public.cuba_pois_submissions p WHERE p.status = 'pending')
  FROM (
    SELECT COUNT(*) AS requested,
           COUNT(*) FILTER (WHERE r.status = 'completed') AS completed,
           COUNT(*) FILTER (WHERE r.status = 'canceled') AS canceled
    FROM public.rides r
    WHERE r.created_at >= v_day_start
  ) t;
END;
$function$;

COMMENT ON FUNCTION public.get_admin_dashboard_metrics() IS
  '00737 (TG-137): the counts of the panel home, bell and /reports, each with the filter of the list it links to. Admin, operator and marketing; commission_today only for admins. online_drivers, total_revenue_today and pending_verifications are kept for older panel tabs.';

REVOKE ALL ON FUNCTION public.get_admin_dashboard_metrics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() TO authenticated, service_role;

DO $check$
DECLARE
  v_oid oid := to_regprocedure('public.get_admin_dashboard_metrics()');
BEGIN
  IF has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00737: get_admin_dashboard_metrics must be open to authenticated and closed to anon';
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';
