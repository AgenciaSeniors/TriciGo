-- Checks of the rehearsal of 00700. Each check that does not hold inserts a row into
-- rehearsal._t_fail; run.sh prints them as FAIL lines. Without the migration T1 and T2 fail:
-- the disputed ride that completed drops out of both charts.
SET client_min_messages = warning;

-- The driver (Diego), another driver, and one zone around Centro Habana.
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('dd000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001'),
  ('dd000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002');
INSERT INTO public.platform_config (key, value) VALUES ('commission_rate', '0.15');
INSERT INTO public.zones (id, name, boundary) VALUES
  ('20000000-0000-4000-8000-000000000001', 'Centro Habana',
   ST_GeogFromText('SRID=4326;POLYGON((-82.40 23.10, -82.30 23.10, -82.30 23.16, -82.40 23.16, -82.40 23.10))'));

-- Fares are powers of two, so every sum says which rides it counted.
INSERT INTO public.rides (id, driver_id, status, completed_at, final_fare_cup, pickup_location)
SELECT v.id::uuid, v.driver::uuid, v.status::public.ride_status, v.completed_at, v.fare,
       ST_GeogFromText('SRID=4326;POINT(-82.3666 23.1357)')
FROM (VALUES
  ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-000000000001', 'completed', now() - interval '1 day',   1000),
  ('11111111-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-000000000001', 'disputed',  now() - interval '2 days',  2000),
  -- went to disputed while in progress: never completed, never charged
  ('11111111-0000-4000-8000-000000000003', 'dd000000-0000-4000-8000-000000000001', 'disputed',  NULL,                       4000),
  ('11111111-0000-4000-8000-000000000004', 'dd000000-0000-4000-8000-000000000001', 'canceled',  NULL,                       8000),
  ('11111111-0000-4000-8000-000000000005', 'dd000000-0000-4000-8000-000000000002', 'completed', now() - interval '1 day',  16000),
  ('11111111-0000-4000-8000-000000000006', 'dd000000-0000-4000-8000-000000000001', 'completed', now() - interval '60 days', 32000),
  -- canceled but carrying a completed_at: only the status filter keeps it out, so a patch that
  -- drops or widens that filter fails T1-T3 and not just the md5 check
  ('11111111-0000-4000-8000-000000000007', 'dd000000-0000-4000-8000-000000000001', 'canceled',  now() - interval '1 day',  64000)
) AS v(id, driver, status, completed_at, fare);

DO $t$
DECLARE
  v_trips integer;
  v_fare bigint;
  v_net bigint;
  v_err text;
BEGIN
  -- T1: earnings by zone, last 7 days, as Diego: rides 1 and 2.
  PERFORM set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000001', true);
  SELECT sum(trip_count), sum(total_fare_cup), sum(total_earnings_cup) INTO v_trips, v_fare, v_net
    FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', now() - interval '7 days', now());
  IF v_trips IS DISTINCT FROM 2 OR v_fare IS DISTINCT FROM 3000 OR v_net IS DISTINCT FROM 2550 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 earnings by zone count the completed and the disputed ride',
      format('trips %s, fare %s, net %s; expected 2, 3000, 2550', v_trips, v_fare, v_net));
  END IF;

  -- T2: personal peak hours, last 30 days: rides 1 and 2.
  SELECT sum(trip_count), sum(total_earnings_cup) INTO v_trips, v_fare
    FROM public.get_driver_peak_hours_personal('dd000000-0000-4000-8000-000000000001', 30);
  IF v_trips IS DISTINCT FROM 2 OR v_fare IS DISTINCT FROM 3000 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 peak hours count the completed and the disputed ride',
      format('trips %s, earnings %s; expected 2, 3000', v_trips, v_fare));
  END IF;

  -- T3: with the period widened to 90 days, the 60-day-old ride joins, and still neither the
  -- disputed ride that never completed nor the canceled one nor the other driver's.
  SELECT sum(trip_count), sum(total_fare_cup) INTO v_trips, v_fare
    FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', now() - interval '90 days', now());
  IF v_trips IS DISTINCT FROM 3 OR v_fare IS DISTINCT FROM 35000 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 earnings by zone over 90 days: rides 1, 2 and 6 only',
      format('trips %s, fare %s; expected 3, 35000', v_trips, v_fare));
  END IF;
  SELECT sum(trip_count), sum(total_earnings_cup) INTO v_trips, v_fare
    FROM public.get_driver_peak_hours_personal('dd000000-0000-4000-8000-000000000001', 90);
  IF v_trips IS DISTINCT FROM 3 OR v_fare IS DISTINCT FROM 35000 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 peak hours over 90 days: rides 1, 2 and 6 only',
      format('trips %s, earnings %s; expected 3, 35000', v_trips, v_fare));
  END IF;

  -- T4: another driver still cannot read Diego's earnings by zone.
  PERFORM set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000002', true);
  v_err := NULL;
  BEGIN
    PERFORM * FROM public.get_driver_earnings_by_zone('dd000000-0000-4000-8000-000000000001', now() - interval '7 days', now());
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS DISTINCT FROM 'unauthorized' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 another driver gets unauthorized', coalesce(v_err, 'no error'));
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  -- T5: the bodies are the patched ones and nothing else of the functions moved.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)'::regprocedure)
       IS DISTINCT FROM '646ea034f688a65c9140a3233ba18e21' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 get_driver_earnings_by_zone has the patched body', NULL);
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_driver_peak_hours_personal(uuid, integer)'::regprocedure)
       IS DISTINCT FROM '5a078920701b1ed09da794cbc3d4e1c2' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 get_driver_peak_hours_personal has the patched body', NULL);
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)'::regprocedure)
     OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_driver_peak_hours_personal(uuid, integer)'::regprocedure) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 SECURITY DEFINER is unchanged on both', NULL);
  END IF;
  IF has_function_privilege('anon', 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_driver_earnings_by_zone(uuid, timestamptz, timestamptz)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.get_driver_peak_hours_personal(uuid, integer)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 the grants are unchanged', NULL);
  END IF;
END
$t$;
