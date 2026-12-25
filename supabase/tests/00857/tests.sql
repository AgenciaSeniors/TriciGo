-- Checks of 00857. Each case is its own driver, with four accepted rides first, so one more counted
-- offer gives a rate and one that does not count leaves none.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

CREATE FUNCTION pg_temp.eq(p_name text, p_got anyelement, p_want anyelement) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', coalesce(p_got::text, 'NULL'), coalesce(p_want::text, 'NULL'))
   WHERE p_got IS DISTINCT FROM p_want $$;
CREATE FUNCTION pg_temp.rate(p_driver text) RETURNS numeric LANGUAGE sql AS $$ SELECT acceptance_rate FROM public.driver_profiles WHERE id = stub.driver(p_driver) $$;
CREATE FUNCTION pg_temp.start(p_driver text, p_accepted integer DEFAULT 4) RETURNS void LANGUAGE sql AS $$
  SELECT stub.new_driver(p_driver), stub.accepted_before(p_driver, p_accepted) $$;
SELECT stub.new_driver('other');

-- ── Each way an offer ends ───────────────────────────────────
SELECT pg_temp.start('S1'), stub.offer('S1', 'S1'); SELECT stub.accept('S1', 'S1');
SELECT pg_temp.eq('S1 an accepted offer counts', pg_temp.rate('S1'), 100.0);

SELECT pg_temp.start('S2'), stub.offer('S2', 'S2'); SELECT stub.refuse('S2', 'S2');
SELECT pg_temp.eq('S2 a refused offer counts', pg_temp.rate('S2'), 80.0);

SELECT pg_temp.start('S3'), stub.offer('S3', 'S3', -5); SELECT stub.expiry_job();
SELECT pg_temp.eq('S3 an offer let to expire counts', pg_temp.rate('S3'), 80.0);

SELECT pg_temp.start('S4'), stub.offer('S4', 'S4'), stub.offer('S4', 'other'); SELECT stub.accept('S4', 'other');
SELECT pg_temp.eq('S4 an offer another driver took does not count', pg_temp.rate('S4'), NULL::numeric);

SELECT pg_temp.start('S5'), stub.offer('S5', 'S5'); SELECT stub.cancel('S5');
SELECT pg_temp.eq('S5 a ride canceled with time left does not count', pg_temp.rate('S5'), NULL::numeric);

SELECT pg_temp.start('S6'), stub.offer('S6', 'S6', -5), stub.offer('S6', 'other'); SELECT stub.accept('S6', 'other');
SELECT pg_temp.eq('S6 time ran out before another took it, and the expiry job had not run: counts', pg_temp.rate('S6'), 80.0);
SELECT pg_temp.start('S6b'), stub.offer('S6b', 'S6b', -5); SELECT stub.cancel('S6b');
SELECT pg_temp.eq('S6b the same with a cancellation', pg_temp.rate('S6b'), 80.0);

SELECT pg_temp.start('S7'), stub.offer('S7', 'S7'); SELECT stub.take_back_from('S7');
SELECT pg_temp.eq('S7 an offer the server took back does not count', pg_temp.rate('S7'), NULL::numeric);
SELECT pg_temp.start('S7b'), stub.offer('S7b', 'S7b'); SELECT stub.raise_fare('S7b');
SELECT pg_temp.eq('S7b nor one closed by a raise of the fare or a change of service', pg_temp.rate('S7b'), NULL::numeric);

SELECT pg_temp.start('S8'); UPDATE public.driver_profiles SET cargo_only = true WHERE id = stub.driver('S8'); SELECT stub.offer('S8', 'S8');
SELECT pg_temp.eq('S8 one withdrawn by "Solo mensajería" does not count',
  (SELECT (o.status, o.withdrawn_at IS NOT NULL, pg_temp.rate('S8')::text)::text FROM public.ride_offers o WHERE o.ride_id = stub.ride('S8')), '(expired,t,)');

SELECT pg_temp.start('S9'), stub.offer('S9', 'S9');
SELECT pg_temp.eq('S9 a live offer does not count yet', pg_temp.rate('S9'), NULL::numeric);

-- ── The same ride offered again ─────────────────────────────
-- 00660/00753: the ride looks for a driver again and 'superseded' becomes 'expired' with a new
-- expires_at in the past, seconds after somebody else took it. That is not "let expire".
SELECT pg_temp.start('A1'), stub.offer('A1', 'A1'), stub.offer('A1', 'other'); SELECT stub.accept('A1', 'other');
SELECT public._reopen_ride_offers(stub.ride('A1'), stub.driver('other'));
SELECT pg_temp.eq('A1 taken by another and then reopened: still does not count',
  (SELECT (o.status, o.responded_at >= o.expires_at, pg_temp.rate('A1')::text)::text FROM public.ride_offers o WHERE o.ride_id = stub.ride('A1') AND o.driver_profile_id = stub.driver('A1')), '(expired,t,)');

SELECT pg_temp.start('A2'), stub.offer('A2', 'A2', -5), stub.offer('A2', 'other'); SELECT stub.expiry_job();
SELECT stub.offer_again('A2', 'A2'); SELECT stub.accept('A2', 'other');
SELECT pg_temp.eq('A2 let expire, offered again and then taken by another: counts once', pg_temp.rate('A2'), 80.0);

SELECT pg_temp.start('A3'), stub.offer('A3', 'A3', -5); SELECT stub.expiry_job(); SELECT stub.offer_again('A3', 'A3');
SELECT stub.time_runs_out('A3', 'A3'); SELECT stub.expiry_job();
SELECT pg_temp.eq('A3 let expire twice in the same ride: counts once', pg_temp.rate('A3'), 80.0);

SELECT pg_temp.start('A4'), stub.offer('A4', 'A4', -5); SELECT stub.expiry_job(); SELECT stub.offer_again('A4', 'A4'); SELECT stub.accept('A4', 'A4');
SELECT pg_temp.eq('A4 let expire, offered again and accepted: an accepted ride', pg_temp.rate('A4'), 100.0);

SELECT pg_temp.start('A5'), stub.offer('A5', 'A5'), stub.offer('A5', 'other'); SELECT stub.refuse('A5', 'A5'); SELECT stub.raise_fare('A5');
SELECT stub.offer_again('A5', 'A5'), stub.offer_again('A5', 'other'); SELECT stub.accept('A5', 'other');
SELECT pg_temp.eq('A5 refused, offered again with a higher fare and taken by another: the refusal counts', pg_temp.rate('A5'), 80.0);

-- ── Fewer than 5 ─────────────────────────────────────────────
SELECT pg_temp.start('F4', 4);
SELECT pg_temp.eq('F4 four counted offers: no rate', pg_temp.rate('F4'), NULL::numeric);
SELECT pg_temp.start('F5', 5);
SELECT pg_temp.eq('F5 the fifth gives one', pg_temp.rate('F5'), 100.0);
SELECT pg_temp.start('F0', 0);
SELECT stub.offer('F0 ' || i, 'F0', -5) FROM generate_series(1, 5) i; SELECT stub.expiry_job();
SELECT pg_temp.eq('F0 five let expire: 0 %', pg_temp.rate('F0'), 0.0);
SELECT pg_temp.start('R1', 1); SELECT stub.offer('R1 ' || i, 'R1', -5) FROM generate_series(1, 5) i; SELECT stub.expiry_job();
SELECT pg_temp.eq('R1 rounded to one decimal, as before', pg_temp.rate('R1'), 16.7);

-- ── History ──────────────────────────────────────────────────
SELECT pg_temp.eq('H1 history: 3 accepted of 7 counted (12 offers)', pg_temp.rate('history'), 42.9);
SELECT pg_temp.eq('H2 history with 4 counted offers: no rate', pg_temp.rate('history few'), NULL::numeric);
SELECT pg_temp.eq('H3 a driver with no offers: no rate', pg_temp.rate('history none'), NULL::numeric);
SELECT pg_temp.eq('H4 the count of offers received is not touched', (SELECT total_rides_offered FROM public.driver_profiles WHERE id = stub.driver('history few')), 13);

-- ── A new driver ─────────────────────────────────────────────
INSERT INTO public.users (id) VALUES (md5('user N1')::uuid), (md5('user N2')::uuid);
INSERT INTO public.driver_profiles (id, user_id) VALUES (stub.driver('N2'), md5('user N2')::uuid);
SELECT pg_temp.eq('N2 a profile the server creates has no rate', pg_temp.rate('N2'), NULL::numeric);
BEGIN;
SELECT set_config('request.jwt.claim.sub', md5('user N1')::uuid::text, true), set_config('app.trusted_driver_update', '', true);
SET LOCAL ROLE authenticated;
INSERT INTO public.driver_profiles (id, user_id, acceptance_rate) VALUES (md5('driver N1')::uuid, md5('user N1')::uuid, 100);
COMMIT;
SELECT pg_temp.eq('N1 a driver signing up cannot bring one', pg_temp.rate('N1'), NULL::numeric);

-- The driver accepts with their own session: the guard of driver_profiles lets the trigger write.
SELECT pg_temp.start('J1'), stub.offer('J1', 'J1');
BEGIN;
SELECT set_config('request.jwt.claim.sub', md5('user J1')::uuid::text, true), set_config('app.trusted_driver_update', '', true);
SELECT stub.accept('J1', 'J1');
COMMIT;
SELECT pg_temp.eq('J1 the rate moves when the driver answers with their own session', pg_temp.rate('J1'), 100.0);

-- ── Dispatch: who gets the offer, and in which order ─────────
CREATE TEMP TABLE after_ AS
  SELECT f.id, f.acceptance_rate, f.composite, row_number() OVER (ORDER BY f.composite DESC, f.id) AS place
    FROM public.find_best_drivers(23.13, -82.36, 'triciclo_basico', 0, 50000) f
   WHERE f.id IN (SELECT id FROM stub.before);
SELECT pg_temp.eq('D1 the same drivers get the offer', (SELECT count(*) FROM after_), 4::bigint);
SELECT pg_temp.eq('D2 the score of each one moves only by its rate, 10 points of 100 at most',
  (SELECT count(*) FROM after_ a JOIN stub.before b USING (id)
    WHERE abs((a.composite - b.composite) - 0.10 * (COALESCE(a.acceptance_rate, 80) - COALESCE(b.acceptance_rate, 80)) / 100) > 1e-9), 0::bigint);
SELECT pg_temp.eq('D3 the order is the one of the corrected rate; no rate reads as 80',
  (SELECT string_agg(k || ' ' || coalesce(a.acceptance_rate::text, '-'), ', ' ORDER BY a.place) FROM after_ a JOIN unnest(ARRAY['best', 'middle', 'new', 'worst']) k ON stub.driver(k) = a.id),
  'best 100.0, new -, middle 50.0, worst 0.0');

-- ── Permissions ──────────────────────────────────────────────
SELECT pg_temp.eq('P1 no client can execute the new functions',
  (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('_driver_acceptance_rate', 'tg_ride_offers_mark_not_taken')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')), 2::bigint);
