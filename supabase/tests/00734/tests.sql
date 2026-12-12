-- Checks of the rehearsal of 00734. A check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration the function does not exist, so every check of it
-- fails ("missing"); the controls of the 24-hour window hold either way.
SET client_min_messages = warning;

-- People and rides. Ids by role: a = riders, b = driver users, c = driver profiles, d = admin,
-- e = rides.
INSERT INTO public.users (id, full_name, phone, role) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'María Pérez',            '+5355550100', 'customer'),
  ('a0000000-0000-0000-0000-000000000002', 'Ana López',              '+5355550110', 'customer'),
  ('a0000000-0000-0000-0000-000000000003', 'Pedro Extraño',          '+5355550120', 'customer'),
  ('b0000000-0000-0000-0000-000000000001', 'Carlos Hernández Pérez', '+5355550101', 'driver'),
  ('b0000000-0000-0000-0000-000000000002', 'Luis Manuel Gómez',      '+5355550102', 'driver'),
  ('b0000000-0000-0000-0000-000000000003', '12345',                  '+5355550103', 'driver'),
  ('d0000000-0000-0000-0000-000000000001', 'Admin Uno',              '+5355550199', 'admin');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001'),
  ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002'),
  ('c0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003');
INSERT INTO public.rides (id, customer_id, driver_id, status, created_at, completed_at) VALUES
  -- María's completed ride with Carlos, 30 days ago.
  ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'completed', now() - interval '30 days', now() - interval '30 days'),
  -- María's disputed ride with Luis, 40 days ago (her only ride with him).
  ('e0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', 'disputed', now() - interval '40 days', now() - interval '40 days'),
  -- María's ride with Carlos still in progress.
  ('e0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'in_progress', now(), NULL),
  -- María's ride canceled while searching: no driver.
  ('e0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', NULL, 'canceled', now() - interval '30 days', NULL),
  -- María's ride canceled after Carlos accepted it.
  ('e0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'canceled', now() - interval '30 days', NULL),
  -- Ana's completed ride with Luis.
  ('e0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'completed', now() - interval '30 days', now() - interval '30 days'),
  -- María's completed ride with a driver whose name has no letters.
  ('e0000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'completed', now() - interval '30 days', now() - interval '30 days');

-- Calls get_finished_ride_driver(p_ride) as p_role with the session of p_sub, the way PostgREST
-- does. Returns the rows as jsonb, "missing" when the function does not exist and "denied"
-- when the role cannot execute it.
CREATE FUNCTION rehearsal.finished_as(p_sub uuid, p_ride uuid, p_role text DEFAULT 'authenticated')
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v jsonb;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.get_finished_ride_driver($1) t'
      INTO v USING p_ride;
    RESET ROLE;
  EXCEPTION
    WHEN undefined_function THEN v := '"missing"';
    WHEN insufficient_privilege THEN v := '"denied"';
  END;
  RETURN v;
END
$f$;

-- The same for get_assigned_driver_info(p_driver_profile), the 24-hour lookup.
CREATE FUNCTION rehearsal.assigned_as(p_sub uuid, p_driver_profile uuid)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  SET LOCAL ROLE authenticated;
  SELECT coalesce(jsonb_agg(t.user_id), '[]'::jsonb) INTO v
  FROM public.get_assigned_driver_info(p_driver_profile) t;
  RESET ROLE;
  RETURN v;
END
$f$;

CREATE FUNCTION rehearsal.expect(p_name text, p_got jsonb, p_want jsonb) RETURNS void
LANGUAGE sql AS $f$
  INSERT INTO rehearsal._t_fail
  SELECT p_name, 'got ' || coalesce(p_got::text, 'NULL') || ', want ' || p_want::text
  WHERE p_got IS DISTINCT FROM p_want;
$f$;

-- T1 the motivating case: María sees the driver of her 30-day-old completed ride, with his first
-- name and initial only.
SELECT rehearsal.expect('T1 the rider sees the driver of her 30-day-old completed ride',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001'),
  '[{"driver_user_id": "b0000000-0000-0000-0000-000000000001", "driver_display_name": "Carlos H."}]');

-- T2 a disputed ride counts as finished.
SELECT rehearsal.expect('T2 the rider sees the driver of her 40-day-old disputed ride',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002'),
  '[{"driver_user_id": "b0000000-0000-0000-0000-000000000002", "driver_display_name": "Luis M."}]');

-- T3 a ride still in progress: nothing from here (get_assigned_driver_info answers it, T14).
SELECT rehearsal.expect('T3 a ride in progress gets nothing',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000003'), '[]');

-- T4 a ride canceled while searching has no driver.
SELECT rehearsal.expect('T4 a ride canceled without a driver gets nothing',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000004'), '[]');

-- T5 a ride canceled after a driver accepted it is not finished: nothing.
SELECT rehearsal.expect('T5 a ride canceled after acceptance gets nothing',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000005'), '[]');

-- T6 a stranger asking for María's ride gets nothing.
SELECT rehearsal.expect('T6 a stranger gets nothing',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001'), '[]');

-- T7 the driver of the ride is not its rider: nothing.
SELECT rehearsal.expect('T7 the driver of the ride gets nothing',
  rehearsal.finished_as('b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001'), '[]');

-- T8 the driver of another ride gets nothing, and María gets nothing from Ana's ride.
SELECT rehearsal.expect('T8a the driver of another ride gets nothing',
  rehearsal.finished_as('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001'), '[]');
SELECT rehearsal.expect('T8b a rider gets nothing from another rider''s ride',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000006'), '[]');

-- T9 no session: nothing.
SELECT rehearsal.expect('T9 a call without a session gets nothing',
  rehearsal.finished_as(NULL, 'e0000000-0000-0000-0000-000000000001'), '[]');

-- T10 anon cannot call it at all.
SELECT rehearsal.expect('T10 anon cannot execute it',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'anon'), '"denied"');

-- T11 an admin who is not the rider gets nothing (the panel has its own reads).
SELECT rehearsal.expect('T11 an admin who is not the rider gets nothing',
  rehearsal.finished_as('d0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001'), '[]');

-- T12 no phone, location or vehicle, ever: the function returns exactly the two columns, and the
-- name in T1 carries neither the last name nor the phone.
DO $t$
DECLARE v_oid oid := to_regprocedure('public.get_finished_ride_driver(uuid)');
BEGIN
  IF v_oid IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T12 the function exists', 'missing');
  ELSIF pg_get_function_result(v_oid) <> 'TABLE(driver_user_id uuid, driver_display_name text)'
        OR pg_get_function_result(v_oid) ~* '(phone|lat|lng|location|vehicle|plate|avatar|rating)' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T12 the function returns only the driver id and display name',
      pg_get_function_result(v_oid));
  END IF;
END
$t$;

-- T13 a driver whose name has no letter: the id still comes, the name is NULL (the app shows the
-- actions without a name rather than invent one).
SELECT rehearsal.expect('T13 a driver without letters in the name still gives the id',
  rehearsal.finished_as('a0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000007'),
  '[{"driver_user_id": "b0000000-0000-0000-0000-000000000003", "driver_display_name": null}]');

-- T14 the 24-hour window of get_assigned_driver_info stays: María has no ride with Luis in the last
-- day, so it still says nothing about him; her ride in progress with Carlos still opens it. These
-- hold with or without the migration (controls), and its body is the production one.
SELECT rehearsal.expect('T14a get_assigned_driver_info keeps its 24-hour window',
  rehearsal.assigned_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002'), '[]');
SELECT rehearsal.expect('T14b get_assigned_driver_info still answers a recent ride',
  rehearsal.assigned_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001'),
  '["b0000000-0000-0000-0000-000000000001"]');
SELECT rehearsal.expect('T14c get_assigned_driver_info body unchanged',
  to_jsonb((SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_assigned_driver_info(uuid)'::regprocedure)),
  '"64a20930268f6a20298273435e73f3bf"');

-- T15 grants and shape: SECURITY DEFINER with its search_path, PUBLIC and anon out,
-- authenticated and service_role in.
DO $t$
DECLARE v_oid oid := to_regprocedure('public.get_finished_ride_driver(uuid)');
BEGIN
  IF v_oid IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15 the function exists', 'missing');
    RETURN;
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15a SECURITY DEFINER', NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p, unnest(p.proconfig) c WHERE p.oid = v_oid AND c LIKE 'search_path=%') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15b search_path set', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = v_oid AND a.grantee = 0) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15c PUBLIC has no EXECUTE', NULL);
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15d anon has no EXECUTE', NULL);
  END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15e authenticated has EXECUTE', NULL);
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T15f service_role has EXECUTE', NULL);
  END IF;
END
$t$;
