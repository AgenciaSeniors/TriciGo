-- Checks of 00853. Each records what does not hold in rehearsal._t_fail. The history of the seven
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
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

-- ── The history, recalculated by the migration ──────────────────────────────
SELECT rehearsal.rate_is('H1 twelve rides that others took are not his: no rate', rehearsal.d(1), NULL);
SELECT rehearsal.rate_is('H2 three accepted of six: the taken and the pending ones do not count', rehearsal.d(2), 50);
SELECT rehearsal.rate_is('H3 four counted offers are too few', rehearsal.d(3), NULL);
SELECT rehearsal.rate_is('H4 five counted offers are enough', rehearsal.d(4), 20);
SELECT rehearsal.rate_is('H5 a driver without offers has no rate', rehearsal.d(5), NULL);
SELECT rehearsal.rate_is('H6 offers taken back do not count', rehearsal.d(6), NULL);
SELECT rehearsal.rate_is('H7 an offer another driver took, reopened when that driver was released, does not count', rehearsal.d(7), 100);
SELECT rehearsal.ok('H8 it is marked as taken back in the history',
  EXISTS (SELECT 1 FROM public.ride_offers WHERE driver_profile_id = rehearsal.d(7) AND status = 'expired' AND withdrawn_at = responded_at));
SELECT rehearsal.rate_is('H9 the ones he let expire before another driver took the ride do count', rehearsal.d(8), 50);
SELECT rehearsal.ok('H10 and they are not marked',
  NOT EXISTS (SELECT 1 FROM public.ride_offers WHERE driver_profile_id = rehearsal.d(8) AND withdrawn_at IS NOT NULL));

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

-- Taken back when he turns on "Solo mensajería" (set_my_cargo_only): one update, status and mark together.
SELECT public.t_offers(rehearsal.d(20), 'pending', 1);
UPDATE public.ride_offers SET status = 'expired', withdrawn_at = clock_timestamp()
 WHERE driver_profile_id = rehearsal.d(20) AND status = 'pending';
SELECT rehearsal.rate_is('N5 an offer taken back leaves the rate as it was (00781)', rehearsal.d(20), 40);

-- ── A ride another driver took and then gave back ───────────────────────────
CREATE TABLE rehearsal.reopened AS
  SELECT ride_id FROM public.ride_offers WHERE driver_profile_id = rehearsal.d(20) AND status = 'superseded' LIMIT 1;
SELECT rehearsal.ok('R1 the release reopens the offer', (SELECT public._reopen_ride_offers(ride_id, rehearsal.d(1)) FROM rehearsal.reopened) = 1);
SELECT rehearsal.rate_is('R2 he did not let it expire', rehearsal.d(20), 40);
SELECT rehearsal.ok('R3 dispatch can offer it to him again: expired, past the wait and not excluded',
  (SELECT status = 'expired' AND expires_at < now() - interval '120 seconds' FROM public.ride_offers o JOIN rehearsal.reopened USING (ride_id)
    WHERE o.driver_profile_id = rehearsal.d(20)));
-- Released a second time: the mark stays.
SELECT public._reopen_ride_offers(ride_id, rehearsal.d(1)) FROM rehearsal.reopened;
SELECT rehearsal.ok('R4 a second release does not turn it into his',
  (SELECT withdrawn_at IS NOT NULL FROM public.ride_offers o JOIN rehearsal.reopened USING (ride_id) WHERE o.driver_profile_id = rehearsal.d(20)));
-- Offered again and this time he lets it expire: now it is his.
UPDATE public.ride_offers SET status = 'pending', expires_at = now() + interval '1 minute'
 WHERE driver_profile_id = rehearsal.d(20) AND ride_id = (SELECT ride_id FROM rehearsal.reopened);
SELECT rehearsal.ok('R5 offering it again clears the mark',
  (SELECT withdrawn_at IS NULL FROM public.ride_offers o JOIN rehearsal.reopened USING (ride_id) WHERE o.driver_profile_id = rehearsal.d(20)));
UPDATE public.ride_offers SET status = 'expired', responded_at = now()
 WHERE driver_profile_id = rehearsal.d(20) AND ride_id = (SELECT ride_id FROM rehearsal.reopened);
SELECT rehearsal.rate_is('R6 the second time he let it expire himself', rehearsal.d(20), 33.3);
-- An offer that had expired by itself before the other driver took the ride stays his after the release.
SELECT public.t_driver(21), public.t_offers(rehearsal.d(21), 'accepted', 4);
SELECT public.t_offers(rehearsal.d(21), 'expired', 1);
SELECT public._reopen_ride_offers((SELECT ride_id FROM public.ride_offers WHERE driver_profile_id = rehearsal.d(21) AND status = 'expired'), rehearsal.d(1));
SELECT public.t_offers(rehearsal.d(21), 'accepted', 1);
SELECT rehearsal.rate_is('R7 one he had let expire before still counts', rehearsal.d(21), 83.3);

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
