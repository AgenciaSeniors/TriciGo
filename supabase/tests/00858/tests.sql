-- Checks of 00858. One ride per case; the driver A lost it, B is another driver, S a stranger.
CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
INSERT INTO public.driver_profiles VALUES (pg_temp.u(11), pg_temp.u(1)), (pg_temp.u(12), pg_temp.u(2)), (pg_temp.u(13), pg_temp.u(3));

CREATE TABLE rehearsal.cases (n int PRIMARY KEY, name text, status public.ride_status, driver int, caller int, expected text);
INSERT INTO rehearsal.cases VALUES
  (100, 'looking for a driver, just released',                  'searching',   NULL, 1, 'waiting'),
  (101, 'looking for a driver, his window is over',             'searching',   NULL, 1, 'waiting'),
  (102, 'another driver has it',                                'accepted',    12,   1, 'taken'),
  (103, 'another driver has it, his release can still be undone', 'accepted',  12,   1, 'waiting'),
  (104, 'another driver has it, his release was undone before', 'in_progress', 12,   1, 'taken'),
  (105, 'another driver has it, his window is over',            'in_progress', 12,   1, 'taken'),
  (106, 'completed by another driver',                          'completed',   12,   1, 'over'),
  (107, 'canceled while it looked for a driver',                'canceled',    NULL, 1, 'over'),
  (108, 'disputed',                                             'disputed',    12,   1, 'over'),
  (109, 'given back to him meanwhile',                          'accepted',    11,   1, 'mine'),
  (110, 'the rider',                                            'searching',   NULL, 9, 'mine'),
  (111, 'known only by a step he made',                         'completed',   12,   1, 'over'),
  (112, 'known only by a message he sent',                      'completed',   12,   1, 'over'),
  (113, 'known only by his release',                            'canceled',    NULL, 1, 'over'),
  (114, 'a stranger, an active ride',                           'accepted',    12,   3, NULL),
  (115, 'a stranger, an ended ride',                            'completed',   12,   3, NULL),
  (116, 'someone who is not a driver',                          'searching',   NULL, 7, NULL),
  (117, 'offered to him and rejected',                          'in_progress', 12,   1, NULL),
  (118, 'offered to him and expired',                           'searching',   NULL, 1, NULL);
INSERT INTO public.rides SELECT pg_temp.u(n), pg_temp.u(9), CASE WHEN driver IS NULL THEN NULL ELSE pg_temp.u(driver) END, status FROM rehearsal.cases;
INSERT INTO public.ride_offers SELECT pg_temp.u(n), pg_temp.u(11), 'accepted' FROM rehearsal.cases WHERE n <= 108;
INSERT INTO public.ride_offers VALUES (pg_temp.u(114), pg_temp.u(11), 'accepted'), (pg_temp.u(117), pg_temp.u(11), 'rejected'), (pg_temp.u(118), pg_temp.u(11), 'expired'), (pg_temp.u(115), pg_temp.u(12), 'accepted');
INSERT INTO public.ride_transitions VALUES (pg_temp.u(111), pg_temp.u(1), 'driver_en_route'), (pg_temp.u(114), pg_temp.u(2), 'accepted');
INSERT INTO public.ride_messages VALUES (pg_temp.u(112), pg_temp.u(1), 'Voy'), (pg_temp.u(115), pg_temp.u(2), 'Voy');
INSERT INTO public.dead_driver_releases VALUES
  (pg_temp.u(100), pg_temp.u(11), now(), NULL),
  (pg_temp.u(101), pg_temp.u(11), now() - interval '16 minutes', NULL),
  (pg_temp.u(103), pg_temp.u(11), now() - interval '14 minutes', NULL),
  (pg_temp.u(104), pg_temp.u(11), now(), now()),
  (pg_temp.u(105), pg_temp.u(11), now() - interval '16 minutes', NULL),
  (pg_temp.u(113), pg_temp.u(11), now() - interval '1 hour', NULL),
  (pg_temp.u(114), pg_temp.u(12), now(), NULL);
GRANT SELECT ON rehearsal.cases TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.u(int) TO PUBLIC;

DO $t$
DECLARE c record; got text;
BEGIN
  IF to_regprocedure('public.get_left_ride_state(uuid)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T0 get_left_ride_state exists', NULL);
    RETURN;
  END IF;
  FOR c IN SELECT * FROM rehearsal.cases ORDER BY n LOOP
    PERFORM set_config('request.jwt.claim.sub', pg_temp.u(c.caller)::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE 'SELECT public.get_left_ride_state($1)' INTO got USING ('00000000-0000-4000-8000-' || lpad(c.n::text, 12, '0'))::uuid;
    RESET ROLE;
    IF got IS DISTINCT FROM c.expected THEN
      INSERT INTO rehearsal._t_fail VALUES (c.n || ' ' || c.name, format('expected %s, got %s', coalesce(c.expected, 'NULL'), coalesce(got, 'NULL')));
    END IF;
  END LOOP;

  -- The window is the one of 00686: closed, another driver's ride is taken at once.
  INSERT INTO public.platform_config VALUES ('dead_driver_reclaim_window_min', '0');
  PERFORM set_config('request.jwt.claim.sub', pg_temp.u(1)::text, true);
  EXECUTE 'SELECT public.get_left_ride_state($1)' INTO got USING pg_temp.u(103);
  IF got IS DISTINCT FROM 'taken' THEN INSERT INTO rehearsal._t_fail VALUES ('T1 the window can be closed', got); END IF;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SELECT public.get_left_ride_state($1)' INTO got USING pg_temp.u(100);
  IF got IS NOT NULL THEN INSERT INTO rehearsal._t_fail VALUES ('T2 nobody signed in learns nothing', got); END IF;
  IF has_function_privilege('anon', 'public.get_left_ride_state(uuid)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 anon cannot call it', NULL);
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_left_ride_state(uuid)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T4 service_role can call it', NULL);
  END IF;
END
$t$;
