-- Regression: two overlapping active zones must never receive the same ride.
INSERT INTO public.driver_profiles VALUES
  ('dd000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000001'),
  ('dd000000-0000-4000-8000-000000000002', 'aa000000-0000-4000-8000-000000000002');
INSERT INTO public.platform_config VALUES ('commission_rate', '0.15'::jsonb);
INSERT INTO public.zones (id, name, is_active, boundary) VALUES
  ('bb000000-0000-4000-8000-000000000001', 'Large', true, ST_Multi(ST_GeomFromText('POLYGON((0 0, 1 0, 1 1, 0 1, 0 0))', 4326))::geography),
  ('bb000000-0000-4000-8000-000000000002', 'Small', true, ST_Multi(ST_GeomFromText('POLYGON((0.1 0.1, 0.5 0.1, 0.5 0.5, 0.1 0.5, 0.1 0.1))', 4326))::geography),
  ('bb000000-0000-4000-8000-000000000003', 'Same area higher id', true, ST_Multi(ST_GeomFromText('POLYGON((0.1 0.1, 0.5 0.1, 0.5 0.5, 0.1 0.5, 0.1 0.1))', 4326))::geography),
  ('bb000000-0000-4000-8000-000000000004', 'Empty', true, ST_Multi(ST_GeomFromText('POLYGON((3 3, 4 3, 4 4, 3 4, 3 3))', 4326))::geography),
  ('bb000000-0000-4000-8000-000000000005', 'Inactive smallest', false, ST_Multi(ST_GeomFromText('POLYGON((0.2 0.2, 0.3 0.2, 0.3 0.3, 0.2 0.3, 0.2 0.2))', 4326))::geography);
INSERT INTO public.rides (id, driver_id, status, completed_at, final_fare_cup, pickup_location)
SELECT ('cc000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       CASE WHEN n = 5 THEN 'dd000000-0000-4000-8000-000000000002'::uuid
            ELSE 'dd000000-0000-4000-8000-000000000001'::uuid END,
       (CASE WHEN n IN (2, 8) THEN 'disputed' WHEN n = 6 THEN 'canceled' ELSE 'completed' END)::public.ride_status,
       CASE WHEN n = 7 THEN '2026-11-01 12:00Z'::timestamptz
            WHEN n = 8 THEN NULL ELSE '2026-12-12 12:00Z'::timestamptz END,
       n * 1000,
       ST_SetSRID(ST_MakePoint(CASE n WHEN 3 THEN 0.7 WHEN 4 THEN 2 ELSE 0.25 END, 0.25), 4326)::geography
FROM generate_series(1, 8) AS n;

-- A third driver with seven separate zones, one paid trip each: zone-k earns 850 * k CUP net.
INSERT INTO public.driver_profiles VALUES
  ('dd000000-0000-4000-8000-000000000003', 'aa000000-0000-4000-8000-000000000003');
INSERT INTO public.zones (id, name, is_active, boundary)
SELECT ('bb000000-0000-4000-8000-0000000000' || (10 + k)::text)::uuid, 'zone-' || k, true,
       ST_Multi(ST_GeomFromText(format('POLYGON((%1$s 10, %2$s 10, %2$s 11, %1$s 11, %1$s 10))', 10 + 2 * k, 11 + 2 * k), 4326))::geography
FROM generate_series(1, 7) AS k;
INSERT INTO public.rides (id, driver_id, status, completed_at, final_fare_cup, pickup_location)
SELECT ('cc000000-0000-4000-8000-0000000000' || (10 + k)::text)::uuid, 'dd000000-0000-4000-8000-000000000003',
       'completed', '2026-12-12 12:00Z', k * 1000,
       ST_SetSRID(ST_MakePoint(10.5 + 2 * k, 10.5), 4326)::geography
FROM generate_series(1, 7) AS k;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aa000000-0000-4000-8000-000000000001', false);
DO $checks$
DECLARE
  v_count bigint;
  v_fare bigint;
  v_earnings bigint;
BEGIN
  SELECT sum(trip_count), sum(total_fare_cup), sum(total_earnings_cup)
    INTO v_count, v_fare, v_earnings
    FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', '2026-12-12 00:00Z', '2026-12-13 00:00Z');
  IF v_count IS DISTINCT FROM 3::bigint OR v_fare IS DISTINCT FROM 6000::bigint
     OR v_earnings IS DISTINCT FROM 5100::bigint THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 overlapping rides count once', format('trips=%s fare=%s earnings=%s', v_count, v_fare, v_earnings));
  END IF;
  -- Four paid trips in the period, including the one outside every zone: 8500 net.
  IF v_earnings > 8500 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 zone earnings do not exceed period earnings', v_earnings::text);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', '2026-12-12 00:00Z', '2026-12-13 00:00Z')
    WHERE zone_id = 'bb000000-0000-4000-8000-000000000002' AND trip_count = 2
      AND total_fare_cup = 3000 AND total_earnings_cup = 2550
  ) OR NOT EXISTS (
    SELECT 1 FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', '2026-12-12 00:00Z', '2026-12-13 00:00Z')
    WHERE zone_id = 'bb000000-0000-4000-8000-000000000001' AND trip_count = 1 AND total_fare_cup = 3000
  ) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 smallest area then lowest id wins, disputed remains paid', NULL);
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', '2026-12-12 00:00Z', '2026-12-13 00:00Z')
    WHERE zone_id IN ('bb000000-0000-4000-8000-000000000003', 'bb000000-0000-4000-8000-000000000004', 'bb000000-0000-4000-8000-000000000005')
  ) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 empty, unassigned and inactive zones are omitted', NULL);
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', '2027-01-01 00:00Z', '2027-01-02 00:00Z')
  ) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 no rides means no zones', NULL);
  END IF;
  BEGIN
    PERFORM * FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000002', '2026-12-12 00:00Z', '2026-12-13 00:00Z');
    INSERT INTO rehearsal._t_fail VALUES ('T6 another driver is unauthorized', NULL);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'unauthorized' THEN RAISE; END IF;
  END;
END
$checks$;
-- The existing admin exception still allows another driver's data.
SELECT set_config('rehearsal.is_admin', '1', false);
DO $admin$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.get_driver_earnings_by_zone(
    'dd000000-0000-4000-8000-000000000002', '2026-12-12 00:00Z', '2026-12-13 00:00Z')) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T7 admin can read another driver', NULL);
  END IF;
END
$admin$;
SELECT set_config('rehearsal.is_admin', '', false);
-- The five zones that earned most, highest first, out of seven.
SELECT set_config('request.jwt.claim.sub', 'aa000000-0000-4000-8000-000000000003', false);
DO $top5$
DECLARE
  v_names text[];
  v_total bigint;
BEGIN
  SELECT array_agg(zone_name ORDER BY ord), sum(total_earnings_cup)
    INTO v_names, v_total
    FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000003', '2026-12-12 00:00Z', '2026-12-13 00:00Z')
         WITH ORDINALITY AS t(zone_id, zone_name, trip_count, total_fare_cup, total_earnings_cup, ord);
  IF v_names IS DISTINCT FROM ARRAY['zone-7', 'zone-6', 'zone-5', 'zone-4', 'zone-3']
     OR v_total IS DISTINCT FROM 21250::bigint THEN
    INSERT INTO rehearsal._t_fail VALUES ('T11 top five zones by earnings, highest first', format('zones=%s total=%s', v_names, v_total));
  END IF;
END
$top5$;
RESET ROLE;

DO $metadata$
DECLARE
  v_fn regprocedure := 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)'::regprocedure;
BEGIN
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T8 execution privileges preserved', NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = v_fn AND prosecdef AND provolatile = 's'
    AND proowner = 'postgres'::regrole AND proconfig = ARRAY['search_path=public, pg_catalog']) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T9 definer, owner, stability and search_path preserved', NULL);
  END IF;
END
$metadata$;

-- Exercise the real migration on an unknown body. A subtransaction in DO could
-- hide a caught exception; psql records the actual SQLSTATE from the patch.
BEGIN;
SET LOCAL ROLE postgres;
DO $drift$
DECLARE
  v_fn regprocedure := 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)'::regprocedure;
  v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = v_fn;
  EXECUTE replace(pg_get_functiondef(v_fn), v_src, v_src || E'\n-- rehearsal drift\n');
END
$drift$;
\set ON_ERROR_STOP off
\ir ../../migrations/00752_driver_zone_earnings_once.sql
\set guard_state :SQLSTATE
\set guard_message :LAST_ERROR_MESSAGE
\set ON_ERROR_STOP on
ROLLBACK;
SELECT set_config('rehearsal.guard_state', :'guard_state', false);
SELECT set_config('rehearsal.guard_message', :'guard_message', false);
DO $guard$
BEGIN
  IF current_setting('rehearsal.guard_state') <> 'P0001'
     OR current_setting('rehearsal.guard_message') NOT LIKE '00752: unknown body%' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T10 md5 fence rejects a changed body', current_setting('rehearsal.guard_message'));
  END IF;
END
$guard$;
