-- Checks of the rehearsal of 00703. Each check that does not hold inserts a row into
-- rehearsal._t_fail; run.sh prints them as FAIL lines. Without the migration the rider and the
-- driver of a ride still read the earlier driver's points, so R-C1, R-A1 and R-A4 fail.
SET client_min_messages = warning;

-- Drivers A and B; riders C and D.
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('dd000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a'),
  ('dd000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-00000000000b');
INSERT INTO public.rides (id, customer_id, driver_id, status) VALUES
  -- taken by A after the system released it from B: points of A and of B
  ('11111111-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000c', 'dd000000-0000-4000-8000-00000000000a', 'in_progress'),
  -- released from B and still searching: no driver, B's points
  ('11111111-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-00000000000c', NULL, 'searching'),
  -- A's, completed: A no longer reads it, C does
  ('11111111-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-00000000000c', 'dd000000-0000-4000-8000-00000000000a', 'completed'),
  -- D's, driven by A, disputed, with a point of B
  ('11111111-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000d', 'dd000000-0000-4000-8000-00000000000a', 'disputed');
INSERT INTO public.ride_location_events (ride_id, driver_id, recorded_at) VALUES
  ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-00000000000b', '2026-11-23 12:00:00+00'),
  ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-00000000000a', now() - interval '10 minutes'),
  ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-00000000000a', now() - interval '9 minutes'),
  ('11111111-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-00000000000b', now() - interval '8 minutes'),
  ('11111111-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-00000000000b', now() - interval '7 minutes'),
  ('11111111-0000-4000-8000-000000000003', 'dd000000-0000-4000-8000-00000000000a', now() - interval '2 days'),
  ('11111111-0000-4000-8000-000000000004', 'dd000000-0000-4000-8000-00000000000b', now() - interval '1 day 1 hour'),
  ('11111111-0000-4000-8000-000000000004', 'dd000000-0000-4000-8000-00000000000a', now() - interval '1 day');

-- How many points of each ride a user reads through the policy, as authenticated (or anon without a user).
CREATE FUNCTION rehearsal.reads(p_user text, p_admin boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_user, ''), true);
  PERFORM set_config('rehearsal.is_admin', CASE WHEN p_admin THEN '1' ELSE '' END, true);
  IF p_user IS NULL THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
  SELECT string_agg(n::text, ',' ORDER BY k) INTO v FROM (
    SELECT k, (SELECT count(*) FROM public.ride_location_events e WHERE e.ride_id = ('11111111-0000-4000-8000-00000000000' || k)::uuid) AS n
    FROM generate_series(1, 4) AS k) s;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('rehearsal.is_admin', '', true);
  RETURN v;
END
$f$;

DO $t$
DECLARE
  v text;
  v_err text;
BEGIN
  -- Rider C: R1 only A's 2 points (was 3), R2 all of B's (no driver), R3 A's, R4 is D's.
  v := rehearsal.reads('c0000000-0000-4000-8000-00000000000c');
  IF v IS DISTINCT FROM '2,2,1,0' THEN
    INSERT INTO rehearsal._t_fail VALUES ('R-C1 rider C reads the current driver''s points, or all on a ride with no driver',
      format('R1..R4 = %s; expected 2,2,1,0', v));
  END IF;
  -- Rider D: only R4, and only A's point.
  v := rehearsal.reads('c0000000-0000-4000-8000-00000000000d');
  IF v IS DISTINCT FROM '0,0,0,1' THEN
    INSERT INTO rehearsal._t_fail VALUES ('R-D1 rider D reads only A''s point of R4', format('R1..R4 = %s; expected 0,0,0,1', v));
  END IF;
  -- Driver A: his own points of R1 (active) and R4 (disputed); nothing of R2 or of the completed R3.
  v := rehearsal.reads('d0000000-0000-4000-8000-00000000000a');
  IF v IS DISTINCT FROM '2,0,0,1' THEN
    INSERT INTO rehearsal._t_fail VALUES ('R-A1 driver A reads only his own points of the rides he drives (R-A4: the disputed one)',
      format('R1..R4 = %s; expected 2,0,0,1', v));
  END IF;
  -- Driver B, released from R1 and R2: nothing.
  v := rehearsal.reads('d0000000-0000-4000-8000-00000000000b');
  IF v IS DISTINCT FROM '0,0,0,0' THEN
    INSERT INTO rehearsal._t_fail VALUES ('R-B1 the released driver reads nothing', format('R1..R4 = %s; expected 0,0,0,0', v));
  END IF;
  -- No session: nothing. Admin: every point.
  v := rehearsal.reads(NULL);
  IF v IS DISTINCT FROM '0,0,0,0' THEN
    INSERT INTO rehearsal._t_fail VALUES ('R-N1 anon reads nothing', format('R1..R4 = %s', v));
  END IF;
  v := rehearsal.reads('e0000000-0000-4000-8000-00000000000e', true);
  IF v IS DISTINCT FROM '3,2,1,2' THEN
    INSERT INTO rehearsal._t_fail VALUES ('R-ADM admin reads every point', format('R1..R4 = %s; expected 3,2,1,2', v));
  END IF;

  -- Driver A still writes his points the way the app does: an upsert with the conflict target
  -- (ride_id, recorded_at), which checks the new row against rl_select too, so a driver branch that
  -- stopped covering his own points would reject every upload. Also on the (ride_id, recorded_at)
  -- that B already has in R1: nothing is inserted and there is no error.
  PERFORM set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-00000000000a', true);
  SET LOCAL ROLE authenticated;
  v_err := NULL;
  BEGIN
    INSERT INTO public.ride_location_events (ride_id, driver_id, recorded_at)
    VALUES ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-00000000000a', now())
    ON CONFLICT (ride_id, recorded_at) DO NOTHING;
    INSERT INTO public.ride_location_events (ride_id, driver_id, recorded_at)
    VALUES ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-00000000000a', '2026-11-23 12:00:00+00')
    ON CONFLICT (ride_id, recorded_at) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  IF v_err IS NOT NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('W-A1 driver A inserts his point with ON CONFLICT DO NOTHING', v_err);
  END IF;
  -- R1 now has its 3 points plus A's new one; B's point at 12:00 is still B's.
  IF (SELECT count(*) FROM public.ride_location_events WHERE ride_id = '11111111-0000-4000-8000-000000000001') IS DISTINCT FROM 4
     OR (SELECT driver_id FROM public.ride_location_events
         WHERE ride_id = '11111111-0000-4000-8000-000000000001' AND recorded_at = '2026-11-23 12:00:00+00')
        IS DISTINCT FROM 'dd000000-0000-4000-8000-00000000000b'::uuid THEN
    INSERT INTO rehearsal._t_fail VALUES ('W-A2 the upsert over B''s (ride_id, recorded_at) inserts nothing and keeps B''s point', NULL);
  END IF;

  -- The policy changed only its expression; rl_insert did not change.
  IF (SELECT md5(pg_get_expr(polqual, polrelid)) FROM pg_policy
      WHERE polrelid = 'public.ride_location_events'::regclass AND polname = 'rl_select')
     IS DISTINCT FROM '28b58323f44773f4d490722cffcd736c' THEN
    INSERT INTO rehearsal._t_fail VALUES ('P1 rl_select has the new expression', NULL);
  END IF;
  IF (SELECT concat_ws('|', polcmd, polpermissive, polroles::text, polwithcheck IS NULL) FROM pg_policy
      WHERE polrelid = 'public.ride_location_events'::regclass AND polname = 'rl_select')
     IS DISTINCT FROM 'r|t|{0}|t' THEN
    INSERT INTO rehearsal._t_fail VALUES ('P2 rl_select is still a permissive SELECT policy for PUBLIC', NULL);
  END IF;
  IF (SELECT md5(pg_get_expr(polwithcheck, polrelid)) FROM pg_policy
      WHERE polrelid = 'public.ride_location_events'::regclass AND polname = 'rl_insert')
     IS DISTINCT FROM (SELECT md5('(driver_id IN ( SELECT driver_profiles.id' || chr(10) || '   FROM driver_profiles'
                                  || chr(10) || '  WHERE (driver_profiles.user_id = ( SELECT auth.uid() AS uid))))')) THEN
    INSERT INTO rehearsal._t_fail VALUES ('P3 rl_insert did not change', NULL);
  END IF;
END
$t$;
