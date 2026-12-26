-- Checks of 00853. Each records what does not hold in rehearsal._t_fail. The history of the nine
-- drivers is in scaffold.sql.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.d(p_n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT ('00000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
CREATE FUNCTION rehearsal.rate_is(p_name text, p_driver uuid, p_want numeric) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v numeric := (SELECT acceptance_rate FROM public.driver_profiles WHERE id = p_driver);
BEGIN
  IF v IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('rate %s, expected %s', COALESCE(v::text, 'NULL'), COALESCE(p_want::text, 'NULL')));
  END IF;
END $$;
CREATE FUNCTION rehearsal.ok(p_name text, p_cond boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_cond IS NOT TRUE $$;
-- As the check query of the migration, but the red run has no function to call.
CREATE FUNCTION rehearsal.wrong_rates() RETURNS SETOF uuid LANGUAGE plpgsql AS $$
BEGIN
  RETURN QUERY EXECUTE 'SELECT id FROM public.driver_profiles WHERE acceptance_rate IS DISTINCT FROM public._driver_acceptance_rate(id)';
EXCEPTION WHEN undefined_function THEN RETURN QUERY SELECT id FROM public.driver_profiles;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

-- ── The history, recalculated by the migration ──────────────────────────────
SELECT rehearsal.rate_is('H1 twelve rides that others took are not his: no rate', rehearsal.d(1), NULL);
SELECT rehearsal.rate_is('H2 three accepted of six: the taken and the pending ones do not count', rehearsal.d(2), 50);
SELECT rehearsal.rate_is('H3 four counted offers are too few', rehearsal.d(3), NULL);
SELECT rehearsal.rate_is('H4 five counted offers are enough', rehearsal.d(4), 20);
SELECT rehearsal.rate_is('H5 a driver without offers has no rate', rehearsal.d(5), NULL);
SELECT rehearsal.rate_is('H6 the ones the server closed with time left do not count', rehearsal.d(6), NULL);
SELECT rehearsal.rate_is('H7 an offer another driver took, reopened when that driver was released, does not count', rehearsal.d(7), 100);
SELECT rehearsal.rate_is('H8 the ones he let expire before another driver took the ride do count, also reopened', rehearsal.d(8), 50);
SELECT rehearsal.rate_is('H9 a ride taken after his time had run out was let expire', rehearsal.d(9), 71.4);

SELECT rehearsal.ok('H10 every rate is the one of the function', NOT EXISTS (SELECT 1 FROM rehearsal.wrong_rates()));

-- ── New offers, through the triggers ────────────────────────────────────────
SELECT public.t_driver(20);
SELECT public.t_offers(rehearsal.d(20), 'accepted', 2), public.t_offers(rehearsal.d(20), 'superseded', 9);
SELECT rehearsal.rate_is('N1 two answers are too few', rehearsal.d(20), NULL);
SELECT public.t_offers(rehearsal.d(20), 'rejected', 1), public.t_offers(rehearsal.d(20), 'expired', 2);
SELECT rehearsal.rate_is('N2 rejected and expired count', rehearsal.d(20), 40);
SELECT public.t_offers(rehearsal.d(20), 'superseded', 5);
SELECT rehearsal.rate_is('N3 a ride another driver takes leaves the rate as it was', rehearsal.d(20), 40);
SELECT rehearsal.ok('N4 the count of offers still has them all',
  (SELECT total_rides_offered FROM public.driver_profiles WHERE id = rehearsal.d(20)) = 19);

-- The server closes an offer that still has time, as each function does it.
CREATE FUNCTION rehearsal.close_live(p_name text, p_set text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.t_offers(rehearsal.d(20), 'pending', 1);
  EXECUTE format('UPDATE public.ride_offers SET %s WHERE driver_profile_id = %L AND status = %L', p_set, rehearsal.d(20), 'pending');
  PERFORM rehearsal.rate_is(p_name, rehearsal.d(20), 40);
END $$;
SELECT rehearsal.close_live('N5 "Solo mensajería" (set_my_cargo_only)', $$status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())$$);
SELECT rehearsal.close_live('N6 a pause, or a change of vehicle', $$status = 'expired', expires_at = LEAST(expires_at, now())$$);
SELECT rehearsal.close_live('N7 a raised fare, or support changing the vehicle', $$status = 'expired', expires_at = now() - interval '121 seconds'$$);
SELECT rehearsal.close_live('N8 the rider cancels', $$status = 'superseded', responded_at = now()$$);

-- ── The same ride, more than once ───────────────────────────────────────────
-- Four accepted offers and the one each of these checks is about, written as dispatch and the expiry job do.
CREATE TABLE rehearsal.again (id uuid, ride_id uuid);
CREATE FUNCTION rehearsal.four_and_one(p_n integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.t_driver(p_n);
  PERFORM public.t_offers(rehearsal.d(p_n), 'accepted', 4), public.t_offers(rehearsal.d(p_n), 'pending', 1);
  DELETE FROM rehearsal.again;
  INSERT INTO rehearsal.again SELECT id, ride_id FROM public.ride_offers WHERE driver_profile_id = rehearsal.d(p_n) AND status = 'pending';
END $$;
CREATE FUNCTION rehearsal.steps(VARIADIC p_steps text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_id   uuid := (SELECT id FROM rehearsal.again);
  v_step text;
BEGIN
  FOREACH v_step IN ARRAY p_steps LOOP
    IF v_step = 'offer' THEN
      UPDATE public.ride_offers SET status = 'pending', responded_at = NULL, expires_at = now() + interval '1 minute' WHERE id = v_id;
    ELSIF v_step = 'time out' THEN
      UPDATE public.ride_offers SET expires_at = now() - interval '1 second' WHERE id = v_id;
    ELSIF v_step = 'released' THEN
      PERFORM rehearsal.ok('R0 the release reopens it', public._reopen_ride_offers((SELECT ride_id FROM rehearsal.again), rehearsal.d(1)) = 1);
    ELSE
      UPDATE public.ride_offers SET status = v_step, responded_at = now() WHERE id = v_id;
    END IF;
  END LOOP;
END $$;

SELECT rehearsal.four_and_one(21);
SELECT rehearsal.steps('superseded');
SELECT rehearsal.rate_is('R1 another driver took it in time: four counted offers', rehearsal.d(21), NULL);
-- Minutes later, with the first deadline long past.
SELECT rehearsal.steps('time out', 'released');
SELECT rehearsal.rate_is('R2 that driver was released, and it is still not his', rehearsal.d(21), NULL);
SELECT rehearsal.ok('R3 dispatch can offer it to him again: expired and past the wait',
  (SELECT status = 'expired' AND expires_at < now() - interval '120 seconds' FROM public.ride_offers JOIN rehearsal.again USING (id)));
SELECT rehearsal.steps('offer', 'superseded', 'released');
SELECT rehearsal.rate_is('R4 the same again', rehearsal.d(21), NULL);
SELECT rehearsal.steps('offer', 'time out', 'superseded');
SELECT rehearsal.rate_is('R5 his time ran out, and another driver took it before the expiry job ran', rehearsal.d(21), 80);

SELECT rehearsal.four_and_one(22);
SELECT rehearsal.steps('time out', 'expired');
SELECT rehearsal.rate_is('R6 he let it expire', rehearsal.d(22), 80);
CREATE TABLE rehearsal.first_time AS SELECT to_jsonb(o) ->> 'not_taken_at' AS at FROM public.ride_offers o JOIN rehearsal.again USING (id);
SELECT rehearsal.steps('offer');
SELECT rehearsal.rate_is('R7 offered again, it still counts', rehearsal.d(22), 80);
SELECT rehearsal.steps('superseded');
SELECT rehearsal.rate_is('R8 another driver taking it now does not undo it', rehearsal.d(22), 80);
SELECT rehearsal.steps('released', 'offer', 'time out', 'expired');
SELECT rehearsal.rate_is('R9 let expire twice, it is one ride', rehearsal.d(22), 80);
SELECT rehearsal.ok('R13 and the mark keeps the first time',
  (SELECT to_jsonb(o) ->> 'not_taken_at' FROM public.ride_offers o JOIN rehearsal.again USING (id)) = (SELECT at FROM rehearsal.first_time));
SELECT rehearsal.steps('released', 'offer', 'accepted');
SELECT rehearsal.rate_is('R10 accepted in the end, it counts as accepted', rehearsal.d(22), 100);

-- A raised fare offers it again also to who refused it (raise_ride_fare).
SELECT rehearsal.four_and_one(23);
SELECT rehearsal.steps('rejected');
SELECT rehearsal.rate_is('R11 he refused it', rehearsal.d(23), 80);
SELECT rehearsal.steps('expired', 'offer', 'superseded');
SELECT rehearsal.rate_is('R12 offered again with a higher fare and taken by another, the refusal stays', rehearsal.d(23), 80);

-- ── A new profile ───────────────────────────────────────────────────────────
-- The app creates it as the driver; an admin and a server function can too.
INSERT INTO public.users (id, role) VALUES (rehearsal.d(30), 'driver'), (rehearsal.d(31), 'admin'), (rehearsal.d(32), 'driver'), (rehearsal.d(33), 'driver');
SET request.jwt.claim.sub = '00000000-0000-4000-8000-000000000030';
SET ROLE authenticated;
INSERT INTO public.driver_profiles (id, user_id, acceptance_rate, match_score) VALUES (rehearsal.d(30), rehearsal.d(30), 100, 99);
RESET ROLE;
SELECT rehearsal.rate_is('P1 a driver who signs up has no rate, also asking for 100', rehearsal.d(30), NULL);
SELECT rehearsal.ok('P2 the other columns the server sets are still set',
  (SELECT match_score = 50 AND status = 'pending_verification' AND rating_avg = 5 FROM public.driver_profiles WHERE id = rehearsal.d(30)));
SET request.jwt.claim.sub = '00000000-0000-4000-8000-000000000031';
INSERT INTO public.driver_profiles (id, user_id, match_score) VALUES (rehearsal.d(32), rehearsal.d(32), 77);
SELECT rehearsal.rate_is('P3 one an admin creates', rehearsal.d(32), NULL);
SELECT rehearsal.ok('P4 an admin still chooses the other columns', (SELECT match_score = 77 FROM public.driver_profiles WHERE id = rehearsal.d(32)));
RESET request.jwt.claim.sub;
INSERT INTO public.driver_profiles (id, user_id) VALUES (rehearsal.d(33), rehearsal.d(33));
SELECT rehearsal.rate_is('P5 one the server creates', rehearsal.d(33), NULL);

-- ── Who reads it ────────────────────────────────────────────────────────────
-- The same drivers get the offer whatever their rate, and one without a rate orders as an 80.
SELECT public.t_driver(40, true), public.t_driver(41, true), public.t_driver(42, true);
UPDATE public.driver_profiles SET acceptance_rate = 0 WHERE id = rehearsal.d(40);
UPDATE public.driver_profiles SET acceptance_rate = NULL WHERE id = rehearsal.d(41);
UPDATE public.driver_profiles SET acceptance_rate = 80 WHERE id = rehearsal.d(42);
CREATE TABLE rehearsal.found AS SELECT * FROM public.find_best_drivers(23.13, -82.36, 'moto_standard', 0, 50000);
SELECT rehearsal.ok('F1 without a limit a driver at 0 %, one without a rate and one at 80 % all get the offer',
  (SELECT count(*) FROM rehearsal.found WHERE id IN (rehearsal.d(40), rehearsal.d(41), rehearsal.d(42))) = 3);
SELECT rehearsal.ok('F2 without a rate orders the same as 80 %, and 0 % after them',
  (SELECT composite FROM rehearsal.found WHERE id = rehearsal.d(41)) = (SELECT composite FROM rehearsal.found WHERE id = rehearsal.d(42))
  AND (SELECT composite FROM rehearsal.found WHERE id = rehearsal.d(40)) < (SELECT composite FROM rehearsal.found WHERE id = rehearsal.d(42)));
SELECT rehearsal.ok('F3 no rate adds nothing to the churn risk',
  NOT EXISTS (SELECT 1 FROM public.churn_points WHERE id IN (rehearsal.d(1), rehearsal.d(41)) AND points <> 0));

-- ── The trend of "Mi desempeño" ─────────────────────────────────────────────
DO $trend$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz(now()))::date;
  v_noon  timestamptz := (v_today + time '12:00') AT TIME ZONE public.cuba_tz(now());
  v_d     uuid := rehearsal.d(50);
BEGIN
  PERFORM rehearsal.ok('T0 the function exists', to_regprocedure('public.get_driver_acceptance_trend(uuid,integer)') IS NOT NULL);
  IF to_regprocedure('public.get_driver_acceptance_trend(uuid,integer)') IS NULL THEN RETURN; END IF;
  PERFORM public.t_driver(50);
  PERFORM public.t_offers(v_d, 'accepted', 2), public.t_offers(v_d, 'expired', 1), public.t_offers(v_d, 'superseded', 4);
  -- One taken back, one declined and one he has not answered yet.
  PERFORM public.t_offers(v_d, 'pending', 1);
  UPDATE public.ride_offers SET status = 'expired', withdrawn_at = now() WHERE driver_profile_id = v_d AND status = 'pending';
  PERFORM public.t_offers(v_d, 'rejected', 1), public.t_offers(v_d, 'pending', 1);
  -- Two days ago: one accepted at 23:59 in Cuba and one expired at 00:00 of the next day.
  UPDATE public.ride_offers SET offered_at = v_noon;
  UPDATE public.ride_offers SET offered_at = ((v_today - 2) + time '23:59') AT TIME ZONE public.cuba_tz(now())
   WHERE id = (SELECT id FROM public.ride_offers WHERE driver_profile_id = v_d AND status = 'accepted' LIMIT 1);
  UPDATE public.ride_offers SET offered_at = ((v_today - 1) + time '00:00') AT TIME ZONE public.cuba_tz(now())
   WHERE driver_profile_id = v_d AND status = 'expired' AND withdrawn_at IS NULL;

  EXECUTE 'CREATE TABLE rehearsal.trend AS SELECT * FROM public.get_driver_acceptance_trend($1, 7)' USING v_d;
  PERFORM rehearsal.ok('T1 one row per day, in order, up to today',
    (SELECT array_agg(day) FROM rehearsal.trend) = ARRAY(SELECT v_today - 6 + n FROM generate_series(0, 6) n));
  PERFORM rehearsal.ok('T2 today: one accepted and one declined; the taken, the pending and the one taken back are not there',
    (SELECT accepted_count = 1 AND counted_count = 2 FROM rehearsal.trend WHERE day = v_today));
  PERFORM rehearsal.ok('T3 the days are the ones of Cuba',
    (SELECT accepted_count = 0 AND counted_count = 1 FROM rehearsal.trend WHERE day = v_today - 1)
    AND (SELECT accepted_count = 1 AND counted_count = 1 FROM rehearsal.trend WHERE day = v_today - 2));
  PERFORM rehearsal.ok('T4 a day without offers says none', (SELECT counted_count = 0 FROM rehearsal.trend WHERE day = v_today - 5));
  PERFORM rehearsal.ok('T5 the number of days is limited',
    (SELECT count(*) FROM public.get_driver_acceptance_trend(v_d, 100000)) = 90
    AND (SELECT count(*) FROM public.get_driver_acceptance_trend(v_d, -3)) = 1
    AND (SELECT count(*) FROM public.get_driver_acceptance_trend(v_d, NULL)) = 30);

  -- Who can read it: the driver his own, nobody else's; an admin, anyone's; without a session, nothing.
  PERFORM set_config('request.jwt.claim.sub', v_d::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM rehearsal.ok('T6 a driver reads his own', (SELECT sum(counted_count) FROM public.get_driver_acceptance_trend(v_d, 7)) = 4);
  PERFORM rehearsal.ok('T7 a driver does not read another one''s', (SELECT sum(counted_count) FROM public.get_driver_acceptance_trend(rehearsal.d(2), 7)) = 0);
  PERFORM set_config('request.jwt.claim.sub', rehearsal.d(31)::text, true);
  PERFORM rehearsal.ok('T8 an admin reads anyone''s', (SELECT sum(counted_count) FROM public.get_driver_acceptance_trend(v_d, 7)) = 4);
  BEGIN
    PERFORM public._driver_acceptance_rate(v_d);
    PERFORM rehearsal.ok('T9 a client cannot run the helper', false);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM * FROM public.get_driver_acceptance_trend(v_d, 7);
    PERFORM rehearsal.ok('T10 nobody without a session', false);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END
$trend$;
