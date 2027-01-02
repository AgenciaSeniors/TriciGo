-- Checks of the rehearsal of 00701. Each check that does not hold inserts a row into
-- rehearsal._t_fail; run.sh prints them as FAIL lines. Without the migration T1 and T2 fail:
-- the disputed ride that completed drops out of its day.
SET client_min_messages = warning;

-- All of Diego's rides fall on the same day, two days ago.
INSERT INTO public.rides (id, driver_id, status, created_at, accepted_at, completed_at, canceled_at)
SELECT v.id::uuid, v.driver::uuid, v.status::public.ride_status,
       now() - interval '2 days' - interval '11 minutes', v.accepted_at, v.completed_at, v.canceled_at
FROM (VALUES
  ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-000000000001', 'completed',
   now() - interval '2 days' - interval '10 minutes', now() - interval '2 days', NULL::timestamptz),
  ('11111111-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-000000000001', 'disputed',
   now() - interval '2 days' - interval '10 minutes', now() - interval '2 days', NULL),
  -- went to disputed while in progress: never completed, never charged
  ('11111111-0000-4000-8000-000000000003', 'dd000000-0000-4000-8000-000000000001', 'disputed',
   now() - interval '2 days' - interval '10 minutes', NULL, NULL),
  -- canceled, carrying a stray completed_at: only the status filter keeps it out of the completed series
  ('11111111-0000-4000-8000-000000000004', 'dd000000-0000-4000-8000-000000000001', 'canceled',
   NULL, now() - interval '2 days', now() - interval '2 days'),
  -- in progress, carrying a stray completed_at
  ('11111111-0000-4000-8000-000000000005', 'dd000000-0000-4000-8000-000000000001', 'in_progress',
   NULL, now() - interval '2 days', NULL),
  -- another driver's
  ('11111111-0000-4000-8000-000000000006', 'dd000000-0000-4000-8000-000000000002', 'completed',
   now() - interval '2 days' - interval '10 minutes', now() - interval '2 days', NULL)
) AS v(id, driver, status, accepted_at, completed_at, canceled_at);

DO $t$
DECLARE
  v_day date := (now() - interval '2 days')::date;
  v_completed integer;
  v_canceled integer;
  v_accepted integer;
  v_total integer;
  v_days integer;
BEGIN
  SELECT completed_count, canceled_count, accepted_count INTO v_completed, v_canceled, v_accepted
    FROM public.get_driver_performance_trend('dd000000-0000-4000-8000-000000000001', 30) WHERE day = v_day;
  SELECT sum(completed_count), count(*) INTO v_total, v_days
    FROM public.get_driver_performance_trend('dd000000-0000-4000-8000-000000000001', 30);

  -- T1: that day counts the completed and the disputed ride that completed (rides 1 and 2).
  IF v_completed IS DISTINCT FROM 2 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 completed series counts the completed and the disputed ride',
      format('completed %s; expected 2', v_completed));
  END IF;
  -- T2: no other day has completed trips, and the series still covers every day.
  IF v_total IS DISTINCT FROM 2 OR v_days IS DISTINCT FROM 31 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 the series total and length',
      format('total %s over %s days; expected 2 over 31', v_total, v_days));
  END IF;
  -- T3: the canceled and accepted series do not change (ride 4; rides 1, 2 and 3).
  IF v_canceled IS DISTINCT FROM 1 OR v_accepted IS DISTINCT FROM 3 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 canceled and accepted series unchanged',
      format('canceled %s, accepted %s; expected 1, 3', v_canceled, v_accepted));
  END IF;

  -- T4: the body is the patched one, it stays SECURITY INVOKER, and the grants did not move.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_driver_performance_trend(uuid, integer)'::regprocedure)
       IS DISTINCT FROM '49532a71c2fa81ccef69792862ece4be' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 get_driver_performance_trend has the patched body', NULL);
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_driver_performance_trend(uuid, integer)'::regprocedure) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 it stays SECURITY INVOKER', NULL);
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_driver_performance_trend(uuid, integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_driver_performance_trend(uuid, integer)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 the grants are unchanged', NULL);
  END IF;
END
$t$;
