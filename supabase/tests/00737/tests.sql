-- Checks of 00737. Each one records what does not hold in rehearsal._t_fail. The row is read as
-- jsonb, so a column the old function does not have is a failed check and not an error.
SET client_min_messages = warning;

INSERT INTO public.users VALUES
  ('00000000-0000-0000-0000-00000000000a', 'admin'),
  ('00000000-0000-0000-0000-00000000000b', 'super_admin'),
  ('00000000-0000-0000-0000-00000000000c', 'operator'),
  ('00000000-0000-0000-0000-00000000000d', 'marketing'),
  ('00000000-0000-0000-0000-00000000000e', 'customer');

-- 2 sent their request, 7 never finished; online: 3 with a signal (one on the edge), 2 without
-- one, and 1 disconnected a moment ago.
INSERT INTO public.driver_profiles (status, is_online, last_heartbeat_at)
SELECT 'under_review'::public.driver_status, false, now() FROM generate_series(1, 2)
UNION ALL SELECT 'pending_verification', false, now() FROM generate_series(1, 7)
UNION ALL SELECT 'approved', true, now() FROM generate_series(1, 2)
UNION ALL SELECT 'approved', true, now() - interval '2 minutes'
UNION ALL SELECT 'approved', true, now() - interval '11 minutes' FROM generate_series(1, 2)
UNION ALL SELECT 'approved', false, now();

-- Today, by Cuba's clock: 2 completed, 4 canceled, 1 searching, 1 at its destination, 1 disputed.
-- Yesterday: one of each kind that must stay out, and a ride requested then and completed today.
WITH d AS (SELECT ((now() AT TIME ZONE public.cuba_tz())::date::timestamp AT TIME ZONE public.cuba_tz()) AS start)
INSERT INTO public.rides (status, final_fare_cup, created_at, completed_at)
SELECT s.status::public.ride_status, s.fare, s.at, s.done FROM d, LATERAL (
  SELECT 'completed' AS status, 1000 AS fare, d.start AS at, d.start AS done
  UNION ALL SELECT 'completed', 500, d.start, d.start
  UNION ALL SELECT 'canceled', NULL, d.start, NULL FROM generate_series(1, 4)
  UNION ALL SELECT 'searching', NULL, d.start, NULL
  UNION ALL SELECT 'arrived_at_destination', NULL, d.start, NULL
  UNION ALL SELECT 'disputed', 300, d.start, d.start
  UNION ALL SELECT 'completed', 9000, d.start - interval '1 second', d.start - interval '1 second'
  UNION ALL SELECT 'canceled', NULL, d.start - interval '1 second', NULL
  UNION ALL SELECT 'completed', 2000, d.start - interval '1 hour', d.start
) s;
-- 15 % in the final snapshot; the estimate carries another number that must not count.
INSERT INTO public.ride_pricing_snapshots
SELECT id, 'final', final_fare_cup * 15 / 100 FROM public.rides WHERE final_fare_cup IS NOT NULL
UNION ALL SELECT id, 'estimate', 7777 FROM public.rides WHERE final_fare_cup IS NOT NULL;

INSERT INTO public.incident_reports VALUES ('open'), ('open'), ('investigating'), ('resolved');
INSERT INTO public.corporate_accounts VALUES ('pending'), ('pending'), ('pending'), ('approved'), ('rejected');
INSERT INTO public.support_tickets VALUES ('open'), ('in_progress'), ('waiting_user'), ('waiting_user'), ('closed');
INSERT INTO public.cuba_pois_submissions VALUES ('pending'), ('pending'), ('approved'), ('duplicate');

CREATE FUNCTION rehearsal.metrics_as(p_user text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user, true);
  PERFORM set_config('role', 'authenticated', true);
  SELECT to_jsonb(m) INTO v FROM public.get_admin_dashboard_metrics() m;
  PERFORM set_config('role', 'none', true);
  RETURN v;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN jsonb_build_object('denied', SQLERRM);
END
$$;

DO $t$
DECLARE
  v_admin jsonb := rehearsal.metrics_as('00000000-0000-0000-0000-00000000000a');
  v jsonb;
  r record;
  v_earnings bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('active_rides', 2), ('searching_rides', 1), ('total_rides_today', 9),
    ('completed_today', 2), ('canceled_today', 4),
    ('online_with_signal', 3), ('online_drivers', 3),
    ('drivers_to_review', 2), ('pending_verifications', 2), ('unfinished_signups', 7),
    ('commission_today', 525), ('total_revenue_today', 525),
    ('open_incidents', 2), ('pending_businesses', 3), ('open_tickets', 1), ('pending_poi_submissions', 2)
  ) AS t(col, want) LOOP
    IF (v_admin ->> r.col) IS DISTINCT FROM r.want::text THEN
      INSERT INTO rehearsal._t_fail VALUES ('C ' || r.col, format('got %s, want %s', coalesce(v_admin ->> r.col, 'nothing'), r.want));
    END IF;
  END LOOP;

  -- The home and /earnings say the same commission.
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  SELECT earnings_today INTO v_earnings FROM public.get_platform_earnings();
  IF (v_admin ->> 'commission_today') IS DISTINCT FROM v_earnings::text THEN
    INSERT INTO rehearsal._t_fail VALUES ('E commission equals /earnings', format('%s and %s', v_admin ->> 'commission_today', v_earnings));
  END IF;

  IF rehearsal.metrics_as('00000000-0000-0000-0000-00000000000b') IS DISTINCT FROM v_admin THEN
    INSERT INTO rehearsal._t_fail VALUES ('A1 super_admin reads the same as admin', NULL);
  END IF;
  -- The operator and marketing get the counts and never the commission, in either column.
  FOR r IN SELECT * FROM (VALUES ('operator', 'c'), ('marketing', 'd')) AS t(name, last) LOOP
    v := rehearsal.metrics_as('00000000-0000-0000-0000-00000000000' || r.last);
    IF (v ->> 'drivers_to_review') IS DISTINCT FROM '2' THEN
      INSERT INTO rehearsal._t_fail VALUES ('A2 ' || r.name || ' reads the counts', v::text);
    END IF;
    IF (v ->> 'commission_today') IS NOT NULL OR (v ->> 'total_revenue_today') IS DISTINCT FROM '0' THEN
      INSERT INTO rehearsal._t_fail VALUES ('A3 ' || r.name || ' reads no money', v::text);
    END IF;
  END LOOP;
  IF NOT (rehearsal.metrics_as('00000000-0000-0000-0000-00000000000e') ? 'denied') THEN
    INSERT INTO rehearsal._t_fail VALUES ('A4 a passenger is refused', NULL);
  END IF;
  IF NOT (rehearsal.metrics_as('') ? 'denied') THEN
    INSERT INTO rehearsal._t_fail VALUES ('A5 a call without a session is refused', NULL);
  END IF;
  IF has_function_privilege('anon', 'public.get_admin_dashboard_metrics()', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('A6 anon cannot execute it', NULL);
  END IF;
END
$t$;
