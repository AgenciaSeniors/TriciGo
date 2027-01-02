-- 00880_rides_by_province.sql
--
-- The team can see rides and reports by province (TG-33, points 6 and 7).
--
-- The province of a ride is the one of its PICKUP, by the rule that campaigns already use
-- (_last_pickup_provinces, 00798): the level-4 polygon of cuba_admin_areas that covers the point, the
-- lowest id on a border, and 'unknown' outside the 16 provinces. It is the ISO code (CU-04 is
-- Matanzas; packages/utils/src/cuba-geo.ts has the pairs).
--
--   panel_rides, panel_ride_search   get pickup_province, their last column. The rides list filters by
--                                    it, shows it and exports it. Never the point.
--   admin_rides_by_province(from, to) the table of /reports: rides requested, completed and canceled
--                                    without a driver, by province of the pickup, and the drivers who
--                                    were online at least once, by the province of their profile (the
--                                    one the drivers list filters by). Real customers and drivers only,
--                                    as the charts of that page (00777).
--
-- Worked out when the panel reads, not stored: nothing is written in rides, so requesting a ride
-- cannot get slower nor fail because of this. Measured in production on 2027-01-02 with 729 rides:
-- 0.07 ms per ride, 53 ms for the whole table. A list page works it out for every ride that passes its
-- other filters, so with some tens of thousands of rides a stored column will be worth it.
--
-- Nobody sees a ride they did not see: the views keep their gate (admin, marketing and operator) and
-- their grants, and the function asks for the same roles. No row changes.
-- A lock cycle with the panel makes this migration give up and roll back whole (500 ms, half of
-- production's deadlock_timeout): run it again on 55P03.
-- Rehearsal: supabase/tests/00880/run.sh (none: RED; with this file: GREEN, applied twice).

SET LOCAL lock_timeout = '500ms';

-- 1. The two views, from their live definition only ------------------------------------------------
-- Replacing a view that exists keeps its grants (3 checks them).
DO $views$
DECLARE
  c_path constant text := current_setting('search_path');
  v_row  record;
  v_def  text;
  v_md5  text;
BEGIN
  IF to_regclass('public.panel_rides') IS NULL OR to_regclass('public.panel_ride_search') IS NULL
     OR to_regclass('public.cuba_admin_areas') IS NULL OR to_regclass('public.driver_online_hourly') IS NULL THEN
    RAISE EXCEPTION '00880: panel_rides, panel_ride_search, cuba_admin_areas or driver_online_hourly does not exist';
  END IF;
  -- With an empty path pg_get_viewdef writes every name with its schema, always the same way.
  PERFORM set_config('search_path', 'pg_catalog', true);
  FOR v_row IN
    SELECT * FROM (VALUES
      (1, 'public.panel_rides', '65c5849302a4794352aefdd7d1b037ac', '5757e5338a43d180b631d3fc8ee4ac04',
       'security_barrier = true, security_invoker = false',
       ' AS driver_is_test' || chr(10) || '   FROM public.rides r' || chr(10),
       'COALESCE((SELECT a.iso_code FROM public.cuba_admin_areas a WHERE a.admin_level = 4'
         || ' AND public.st_covers(a.geom, r.pickup_location::public.geometry) ORDER BY a.id LIMIT 1), ''unknown'')'),
      (2, 'public.panel_ride_search', '7ddbb4c33a16381da6602d6beba80f69', '0e46a45408a6c91e835a62c57cffff27',
       'security_invoker = true, security_barrier = true',
       'r.driver_is_test' || chr(10) || '   FROM ((public.panel_rides r' || chr(10),
       'r.pickup_province')
    ) AS t(ord, name, before, after, options, anchor, expr)
    ORDER BY ord
  LOOP
    v_def := pg_get_viewdef(v_row.name::regclass);
    v_md5 := md5(v_def);
    CONTINUE WHEN v_md5 = v_row.after;
    IF v_md5 <> v_row.before THEN
      RAISE EXCEPTION '00880: % has an unknown definition (md5 %). Start again from the live one.', v_row.name, v_md5;
    END IF;
    IF (length(v_def) - length(replace(v_def, v_row.anchor, ''))) / length(v_row.anchor) <> 1 THEN
      RAISE EXCEPTION '00880: %: the end of the select list is not where expected', v_row.name;
    END IF;
    v_def := replace(v_def, v_row.anchor,
                     replace(v_row.anchor, 'driver_is_test', 'driver_is_test, ' || v_row.expr || ' AS pickup_province'));
    EXECUTE format('CREATE OR REPLACE VIEW %s WITH (%s) AS %s', v_row.name, v_row.options, v_def);
    v_md5 := md5(pg_get_viewdef(v_row.name::regclass));
    IF v_md5 <> v_row.after THEN
      RAISE EXCEPTION '00880: % ended with md5 %', v_row.name, v_md5;
    END IF;
  END LOOP;
  PERFORM set_config('search_path', c_path, true);
END
$views$;

-- 2. The table of /reports -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_rides_by_province(p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_rides     jsonb;
  v_drivers   jsonb;
  v_hours_end timestamptz;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Solo el equipo del panel puede ver los reportes.',
      DETAIL = 'province_report_forbidden';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from >= p_to THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Ese período no es válido.',
      DETAIL = 'province_report_period';
  END IF;

  -- From panel_rides: the province has one definition, the one the rides list filters by.
  SELECT COALESCE(jsonb_agg(jsonb_build_object('province', x.province, 'requested', x.requested,
                    'completed', x.completed, 'without_driver', x.without_driver)
                    ORDER BY x.requested DESC, x.province), '[]'::jsonb)
    INTO v_rides
    FROM (SELECT r.pickup_province AS province,
                 count(*) AS requested,
                 count(*) FILTER (WHERE r.status = 'completed') AS completed,
                 count(*) FILTER (WHERE r.status = 'canceled' AND r.driver_id IS NULL) AS without_driver
            FROM public.panel_rides r
           WHERE r.created_at >= p_from AND r.created_at < p_to AND NOT r.customer_is_test
           GROUP BY r.pickup_province) x;

  -- Who was online, hour by hour (00621). A period that starts before the first hour it has is not
  -- known, and NULL says so: the page shows a dash and not a number that is too low.
  IF EXISTS (SELECT 1 FROM public.driver_online_hourly h WHERE h.hour_start <= p_from) THEN
    SELECT max(h.hour_start) + interval '1 hour' INTO v_hours_end FROM public.driver_online_hourly h;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('province', x.province, 'active', x.active)
                      ORDER BY x.active DESC, x.province), '[]'::jsonb)
      INTO v_drivers
      FROM (SELECT dp.province, count(*) AS active
              FROM public.driver_profiles dp
             WHERE dp.id IN (
                     SELECT d.id
                       FROM public.driver_online_hourly h CROSS JOIN LATERAL unnest(h.driver_ids) AS d(id)
                      WHERE h.hour_start >= p_from AND h.hour_start < p_to
                     UNION
                     -- The hours that the hourly job has not added up yet.
                     SELECT b.driver_profile_id
                       FROM public.driver_heartbeat_log b
                      WHERE b.is_online AND b.beat_at >= GREATEST(p_from, v_hours_end) AND b.beat_at < p_to)
               AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = dp.user_id AND u.is_test)
             GROUP BY dp.province) x;
  END IF;

  RETURN jsonb_build_object('rides', v_rides, 'drivers', v_drivers);
END;
$function$;

COMMENT ON FUNCTION public.admin_rides_by_province(timestamptz, timestamptz) IS
  '00880 (TG-33): /reports by province. rides: by the province of the pickup (ISO code or unknown). drivers: online at least once in the period, by the province of their profile; null when the period starts before driver_online_hourly does. Admin, marketing and operator; no test accounts.';

REVOKE ALL ON FUNCTION public.admin_rides_by_province(timestamptz, timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_rides_by_province(timestamptz, timestamptz) TO authenticated;

-- A copy pasted from Windows leaves carriage returns in the body.
DO $crlf$
DECLARE
  v_def text := pg_get_functiondef('public.admin_rides_by_province(timestamptz, timestamptz)'::regprocedure);
BEGIN
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

-- 3. Checks ----------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_row  record;
  v_last text;
  v_n    integer;
BEGIN
  FOR v_row IN
    SELECT * FROM (VALUES
      ('public.panel_rides', 51, ARRAY['security_barrier=true', 'security_invoker=false']),
      ('public.panel_ride_search', 55, ARRAY['security_barrier=true', 'security_invoker=true'])
    ) AS t(name, columns, options)
  LOOP
    SELECT count(*), (array_agg(a.attname::text ORDER BY a.attnum DESC))[1] INTO v_n, v_last
      FROM pg_attribute a WHERE a.attrelid = v_row.name::regclass AND a.attnum > 0 AND NOT a.attisdropped;
    IF v_n <> v_row.columns OR v_last <> 'pickup_province' THEN
      RAISE EXCEPTION '00880: % has % columns and ends with %', v_row.name, v_n, v_last;
    END IF;
    -- No point, no tracking link: only the name of the province was added.
    IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = v_row.name::regclass AND a.attnum > 0
                 AND (a.attname = 'share_token' OR a.attname ~ '_(location|lat|lng|lon|coords)$')) THEN
      RAISE EXCEPTION '00880: % shows a point or the tracking link', v_row.name;
    END IF;
    IF NOT (SELECT c.reloptions @> v_row.options FROM pg_class c WHERE c.oid = v_row.name::regclass) THEN
      RAISE EXCEPTION '00880: % lost its options', v_row.name;
    END IF;
    IF has_table_privilege('anon', v_row.name, 'SELECT')
       OR NOT has_table_privilege('authenticated', v_row.name, 'SELECT')
       OR NOT has_table_privilege('service_role', v_row.name, 'SELECT')
       OR has_table_privilege('authenticated', v_row.name, 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
      RAISE EXCEPTION '00880: the grants of % changed', v_row.name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = 'public.admin_rides_by_province(timestamptz, timestamptz)'::regprocedure
       AND p.prosecdef AND p.proconfig = ARRAY['search_path=""'] AND position(chr(13) IN p.prosrc) = 0
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
       AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')) THEN
    RAISE EXCEPTION '00880: admin_rides_by_province is not SECURITY DEFINER with an empty search_path, or the wrong role can run it';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname = 'admin_rides_by_province') <> 1 THEN
    RAISE EXCEPTION '00880: admin_rides_by_province has more than one version';
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';
