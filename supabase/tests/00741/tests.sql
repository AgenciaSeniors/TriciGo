-- Checks of the rehearsal of 00741. Each DO block is one transaction, so now() does not move in it.
--   H*  the time of a heartbeat      P*  get_driver_position_v2
-- Controls (green without the migration too) say so: they hold what must not change.
SET client_min_messages = warning;

-- People: a driver with an active ride, his passenger, another driver, a stranger, an admin.
INSERT INTO public.users (id, role) VALUES
  ('00000000-0000-4000-8000-0000000000d1', 'driver'), ('00000000-0000-4000-8000-0000000000d2', 'driver'),
  ('00000000-0000-4000-8000-0000000000c1', 'customer'), ('00000000-0000-4000-8000-0000000000c2', 'customer'),
  ('00000000-0000-4000-8000-0000000000a1', 'admin');
INSERT INTO public.driver_profiles (id, user_id, is_online, current_location) VALUES
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000d1', true, ST_SetSRID(ST_MakePoint(-82.10, 23.10), 4326)::geography),
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000d2', true, ST_SetSRID(ST_MakePoint(-82.90, 23.90), 4326)::geography);
INSERT INTO public.vehicles (driver_id, is_active) VALUES
  ('00000000-0000-4000-8000-0000000000e1', true), ('00000000-0000-4000-8000-0000000000e2', true);
INSERT INTO public.rides (id, customer_id, driver_id, status) VALUES
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000e1', 'in_progress'),
  ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000e2', 'in_progress'),
  ('00000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000e1', 'completed');

CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
CREATE FUNCTION rehearsal.act_as(p_role text, p_sub text) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub, ''), true); PERFORM set_config('role', p_role, true); END $$;
CREATE FUNCTION rehearsal.stored() RETURNS timestamptz LANGUAGE sql AS
$$ SELECT last_heartbeat_at FROM public.driver_profiles WHERE id = '00000000-0000-4000-8000-0000000000e1' $$;

-- ── H. The heartbeat ─────────────────────────────────────────────────────────
-- What the driver app does (apps/driver/app/(tabs)/index.tsx): an UPDATE through PostgREST.
DO $t$
DECLARE
  c record; v timestamptz;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('H1 a phone an hour ahead', now() + interval '1 hour'),
    ('H2 a phone an hour behind', now() - interval '1 hour'),
    ('H3 a phone on 31 December', timestamptz '2026-12-31 22:43:14.857+00')) AS x(name, sent)
  LOOP
    UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '2 minutes' WHERE id = '00000000-0000-4000-8000-0000000000e1';
    PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
    UPDATE public.driver_profiles SET last_heartbeat_at = c.sent WHERE id = '00000000-0000-4000-8000-0000000000e1';
    PERFORM rehearsal.act_as('none', NULL);
    v := rehearsal.stored();
    PERFORM rehearsal.t(c.name || ': the server''s time is stored', v = now(), 'stored ' || coalesce((v - now())::text, 'NULL') || ' from now');
  END LOOP;
END
$t$;

-- The log that record_audit keeps has the server's time too, and a heartbeat is still not an audit row.
DO $t$
BEGIN
  PERFORM rehearsal.t('H4 the heartbeat log never holds the phone''s time',
    NOT EXISTS (SELECT 1 FROM public.driver_heartbeat_log WHERE abs(extract(epoch FROM beat_at - now())) > 600));
  PERFORM rehearsal.t('H5 (control) a heartbeat leaves no audit row',
    NOT EXISTS (SELECT 1 FROM public.audit_log WHERE operation = 'UPDATE'));
END
$t$;

DO $t$
DECLARE v_old timestamptz := now() - interval '90 seconds'; v_ok boolean;
BEGIN
  UPDATE public.driver_profiles SET last_heartbeat_at = v_old WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  UPDATE public.driver_profiles SET current_heading = 90 WHERE id = '00000000-0000-4000-8000-0000000000e1';
  UPDATE public.driver_profiles SET last_heartbeat_at = last_heartbeat_at, current_heading = 91 WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H6 (control) a write that does not change the heartbeat leaves it', rehearsal.stored() = v_old);

  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '300 milliseconds' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H7 (control) a phone with the right clock: the same time to the second',
    abs(extract(epoch FROM rehearsal.stored() - now())) < 1);

  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  UPDATE public.driver_profiles SET last_heartbeat_at = NULL WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H8 (control) NULL stays NULL', rehearsal.stored() IS NULL);
END
$t$;

-- Writers that are not an app keep what they write.
SET ROLE postgres;
CREATE FUNCTION public.rehearsal_definer_write(p_at timestamptz) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
$$ UPDATE public.driver_profiles SET last_heartbeat_at = p_at WHERE id = '00000000-0000-4000-8000-0000000000e1' $$;
RESET ROLE;
DO $t$
DECLARE v_at timestamptz := now() - interval '20 minutes';
BEGIN
  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  PERFORM public.rehearsal_definer_write(v_at);
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H9 (control) a SECURITY DEFINER function called by the driver keeps its value', rehearsal.stored() = v_at);

  PERFORM rehearsal.act_as('service_role', NULL);
  UPDATE public.driver_profiles SET last_heartbeat_at = v_at - interval '1 minute' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H10 (control) the service role keeps its value', rehearsal.stored() = v_at - interval '1 minute');

  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  PERFORM public.update_driver_position('00000000-0000-4000-8000-0000000000e1', 23.10, -82.10);
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H11 (control) update_driver_position does not touch the heartbeat', rehearsal.stored() = v_at - interval '1 minute');

  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  PERFORM public.driver_heartbeat('00000000-0000-4000-8000-0000000000e1');
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H12 (control) driver_heartbeat writes now()', rehearsal.stored() = now());
END
$t$;

-- The other BEFORE UPDATE triggers still do their part in the same write.
DO $t$
DECLARE d public.driver_profiles;
BEGIN
  UPDATE public.driver_profiles SET is_online = false, auto_offline_at = now(), match_score = 50, last_heartbeat_at = now() - interval '5 minutes'
   WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  UPDATE public.driver_profiles SET is_online = true, match_score = 100, last_heartbeat_at = now() + interval '1 hour'
   WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('none', NULL);
  SELECT * INTO d FROM public.driver_profiles WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.t('H13 (control) going online by hand clears the mark of the 10-minute job, and match_score stays protected',
    d.is_online AND d.auto_offline_at IS NULL AND d.match_score = 50);
  PERFORM rehearsal.t('H14 that same write stores the server''s time', d.last_heartbeat_at = now());
END
$t$;

-- What changes for a phone with a wrong clock: the 10-minute job sees the real time.
DO $t$
DECLARE d public.driver_profiles;
BEGIN
  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '1 hour' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM public.auto_offline_stale_drivers();
  SELECT * INTO d FROM public.driver_profiles WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.t('H15 a driver who just wrote, an hour behind, is not disconnected', d.is_online);

  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() - interval '1 second' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  UPDATE public.driver_profiles SET last_heartbeat_at = now() + interval '1 hour' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('none', NULL);
  -- Eleven minutes of silence go by.
  UPDATE public.driver_profiles SET last_heartbeat_at = last_heartbeat_at - interval '11 minutes' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM public.auto_offline_stale_drivers();
  SELECT * INTO d FROM public.driver_profiles WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.t('H16 a driver silent for 11 minutes, an hour ahead, is disconnected', NOT d.is_online AND d.auto_offline_at IS NOT NULL);

  -- 00540: the next heartbeat brings back a driver the job took offline.
  UPDATE public.driver_profiles SET is_online = false, auto_offline_at = now() - interval '1 minute' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  PERFORM public.driver_heartbeat('00000000-0000-4000-8000-0000000000e1');
  PERFORM rehearsal.act_as('none', NULL);
  SELECT * INTO d FROM public.driver_profiles WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.t('H17 (control) his next heartbeat puts him back online (00540)', d.is_online AND d.last_heartbeat_at = now());
END
$t$;

-- 00686: a ride taken from a silent driver comes back with his heartbeat.
DO $t$
BEGIN
  INSERT INTO public.rides (id, customer_id, driver_id, status) VALUES
    ('00000000-0000-4000-8000-0000000000f3', '00000000-0000-4000-8000-0000000000c2', NULL, 'searching');
  INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id, accepted_at, released_at) VALUES
    ('00000000-0000-4000-8000-0000000000f3', '00000000-0000-4000-8000-0000000000e1', now() - interval '20 minutes', now() - interval '1 minute');
  UPDATE public.rides SET status = 'completed' WHERE id = '00000000-0000-4000-8000-0000000000f1';
  PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000d1');
  PERFORM public.driver_heartbeat('00000000-0000-4000-8000-0000000000e1');
  PERFORM rehearsal.act_as('none', NULL);
  PERFORM rehearsal.t('H18 (control) the released ride goes back to him (00686)',
    (SELECT status = 'accepted' AND driver_id = '00000000-0000-4000-8000-0000000000e1' FROM public.rides WHERE id = '00000000-0000-4000-8000-0000000000f3')
    AND rehearsal.stored() = now());
  DELETE FROM public.rides WHERE id = '00000000-0000-4000-8000-0000000000f3';
  DELETE FROM public.dead_driver_releases;
  UPDATE public.rides SET status = 'in_progress' WHERE id = '00000000-0000-4000-8000-0000000000f1';
END
$t$;

-- ── P. The position with its age ─────────────────────────────────────────────

-- A point as the app uploads it. The guard sets received_at to now(); the rehearsal then moves it.
CREATE FUNCTION rehearsal.point(p_lng double precision, p_recorded interval, p_received interval,
  p_ride text DEFAULT 'f1', p_driver text DEFAULT 'e1') RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.ride_location_events (ride_id, driver_id, location, heading, speed, recorded_at)
  VALUES (('00000000-0000-4000-8000-0000000000' || p_ride)::uuid, ('00000000-0000-4000-8000-0000000000' || p_driver)::uuid,
          ST_SetSRID(ST_MakePoint(p_lng, 23.10), 4326)::geography, 45, 6, now() + p_recorded)
  RETURNING id INTO v_id;
  UPDATE public.ride_location_events SET received_at = now() + p_received WHERE id = v_id;
END $$;
-- What the passenger's app gets, as text: "longitude age", or the error.
CREATE FUNCTION rehearsal.v2(p_role text DEFAULT 'authenticated', p_sub text DEFAULT 'c1') RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; v text;
BEGIN
  PERFORM rehearsal.act_as(p_role, CASE WHEN p_sub <> '' THEN '00000000-0000-4000-8000-0000000000' || p_sub END);
  BEGIN
    EXECUTE 'SELECT * FROM public.get_driver_position_v2($1)' INTO r USING '00000000-0000-4000-8000-0000000000e1'::uuid;
    v := round(r.longitude::numeric, 2) || ' ' || coalesce(round(r.age_s::numeric)::text, 'unknown');
  EXCEPTION WHEN OTHERS THEN v := SQLSTATE;
  END;
  PERFORM rehearsal.act_as('none', NULL);
  RETURN v;
END $$;
CREATE FUNCTION rehearsal.p(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS
$$ SELECT rehearsal.t(p_name, p_got = p_want, 'got ' || coalesce(p_got, 'nothing') || ', want ' || p_want) $$;

DO $t$
BEGIN
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '40 seconds' WHERE id = '00000000-0000-4000-8000-0000000000e1';

  PERFORM rehearsal.point(-82.21, '1 hour', '-5 seconds');
  PERFORM rehearsal.p('P1 a point from a phone an hour ahead: the age is the server''s', rehearsal.v2(), '-82.21 5');
  DELETE FROM public.ride_location_events;

  PERFORM rehearsal.point(-82.22, '-1 hour', '-4 seconds');
  PERFORM rehearsal.p('P2 a point from a phone an hour behind counts', rehearsal.v2(), '-82.22 4');
  DELETE FROM public.ride_location_events;

  -- The review's case (B2): the clock is corrected between two rides.
  UPDATE public.rides SET status = 'in_progress' WHERE id = '00000000-0000-4000-8000-0000000000f0';
  PERFORM rehearsal.point(-82.23, '10 seconds', '-59 minutes 50 seconds', 'f0');
  UPDATE public.rides SET status = 'completed' WHERE id = '00000000-0000-4000-8000-0000000000f0';
  PERFORM rehearsal.point(-82.24, '-3 seconds', '-3 seconds');
  PERFORM rehearsal.p('P3 an old point with a future date does not win over a new one', rehearsal.v2(), '-82.24 3');
  UPDATE public.ride_location_events SET received_at = now() - interval '2 minutes 5 seconds' WHERE ST_X(location::geometry) < -82.235;
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '125 seconds' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.p('P4 nor does it look recent when nothing new arrives', rehearsal.v2(), '-82.10 125');
  DELETE FROM public.ride_location_events;

  PERFORM rehearsal.point(-82.25, '-2 seconds', '-2 seconds');
  PERFORM rehearsal.point(-82.26, '-8 minutes', '-1 second');
  PERFORM rehearsal.p('P5 points kept while offline and uploaded later do not move the car back', rehearsal.v2(), '-82.25 2');
  DELETE FROM public.ride_location_events;

  PERFORM rehearsal.point(-82.27, '-1 second', '-1 second', 'f2', 'e2');
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '40 seconds' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.p('P6 no point of his in the last minute: the heartbeat and its age', rehearsal.v2(), '-82.10 40');
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '5 minutes' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.p('P7 silent for five minutes', rehearsal.v2(), '-82.10 300');
  -- Written by a phone before the trigger existed.
  UPDATE public.driver_profiles SET last_heartbeat_at = now() + interval '1 hour' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.p('P8 a heartbeat from the future has no age', rehearsal.v2(), '-82.10 unknown');
  UPDATE public.driver_profiles SET last_heartbeat_at = NULL WHERE id = '00000000-0000-4000-8000-0000000000e1';
  PERFORM rehearsal.p('P9 no heartbeat, no age', rehearsal.v2(), '-82.10 unknown');
  DELETE FROM public.ride_location_events;
END
$t$;

-- The gate: the same people as get_driver_position.
DO $t$
DECLARE c record; v_old text;
BEGIN
  PERFORM rehearsal.point(-82.28, '-1 second', '-1 second');
  FOR c IN SELECT * FROM (VALUES
    ('the passenger of the ride', 'authenticated', 'c1', '-82.28 1'), ('the driver himself', 'authenticated', 'd1', '-82.28 1'),
    ('an admin', 'authenticated', 'a1', '-82.28 1'), ('the passenger of a finished ride of his', 'authenticated', 'c2', '42501'),
    ('another driver', 'authenticated', 'd2', '42501'), ('a call without a session', 'authenticated', '', '42501'),
    ('anon', 'anon', '', '42501')) AS x(who, r, sub, want)
  LOOP
    PERFORM rehearsal.p('P10 ' || c.who, rehearsal.v2(c.r, c.sub), c.want);
    PERFORM rehearsal.act_as(c.r, CASE WHEN c.sub <> '' THEN '00000000-0000-4000-8000-0000000000' || c.sub END);
    BEGIN
      SELECT 'ok' INTO v_old FROM public.get_driver_position('00000000-0000-4000-8000-0000000000e1');
    EXCEPTION WHEN OTHERS THEN v_old := SQLSTATE;
    END;
    PERFORM rehearsal.act_as('none', NULL);
    PERFORM rehearsal.t('P11 (control) get_driver_position answers ' || c.who || ' the same way', (v_old = 'ok') = (c.want <> '42501'), v_old);
  END LOOP;
END
$t$;

-- With the right clock it is the row of get_driver_position, for a point and for the heartbeat.
DO $t$
DECLARE v_same boolean; i integer;
BEGIN
  UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '30 seconds' WHERE id = '00000000-0000-4000-8000-0000000000e1';
  FOR i IN 1..2 LOOP
    PERFORM rehearsal.act_as('authenticated', '00000000-0000-4000-8000-0000000000c1');
    BEGIN
      EXECUTE 'SELECT (SELECT to_jsonb(o) FROM public.get_driver_position($1) o) = (SELECT to_jsonb(n) - ''age_s'' FROM public.get_driver_position_v2($1) n)'
        INTO v_same USING '00000000-0000-4000-8000-0000000000e1'::uuid;
    EXCEPTION WHEN undefined_function THEN v_same := false;
    END;
    PERFORM rehearsal.act_as('none', NULL);
    PERFORM rehearsal.t('P12 the same row as get_driver_position (' || CASE i WHEN 1 THEN 'point' ELSE 'heartbeat' END || ')', v_same);
    DELETE FROM public.ride_location_events;
  END LOOP;
  PERFORM rehearsal.t('P13 (control) get_driver_position is not touched',
    (SELECT md5(prosrc) = 'b89b7f2efdccdc71342df8fb5180dfed' AND NOT has_function_privilege('anon', oid, 'EXECUTE')
       AND has_function_privilege('authenticated', oid, 'EXECUTE')
     FROM pg_proc WHERE oid = 'public.get_driver_position(uuid)'::regprocedure));
  PERFORM rehearsal.t('P14 the index for one call a second per ride',
    EXISTS (SELECT 1 FROM pg_indexes WHERE tablename = 'ride_location_events' AND indexdef LIKE '%(driver_id, received_at DESC)'));
END
$t$;
