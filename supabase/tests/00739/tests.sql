-- Each case runs in a subtransaction that is always undone. A case that raises has failed.
CREATE PROCEDURE rehearsal.t(p_name text, p_body text) LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE 'DO ' || quote_literal('DECLARE r record; v uuid; n integer; j jsonb; BEGIN ' || p_body || ' END');
    RAISE EXCEPTION 'undo_case';
  EXCEPTION WHEN OTHERS OR ASSERT_FAILURE THEN
    IF SQLERRM <> 'undo_case' THEN
      INSERT INTO rehearsal._t_fail VALUES (p_name, SQLSTATE || ' ' || SQLERRM);
    END IF;
  END;
END $$;

-- A ride asked by the client (role authenticated), as createRide inserts it.
CREATE FUNCTION rehearsal.ask(p_at timestamptz, p_mode text DEFAULT 'passenger',
                              p_user uuid DEFAULT 'a7390000-0000-4000-8000-000000000001') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.rides (customer_id, service_type, payment_method, pickup_location, pickup_address, dropoff_location,
                            dropoff_address, estimated_fare_cup, estimated_distance_m, estimated_duration_s, scheduled_at, ride_mode)
  VALUES (p_user, 'triciclo_basico', 'cash', 'POINT(-82.36 23.13)', 'El Capitolio', 'POINT(-82.38 23.14)', 'Hotel Nacional',
          2000, 3000, 900, p_at, p_mode) RETURNING id INTO v;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $$;
-- The same ride seen later: its hour is p_at.
CREATE FUNCTION rehearsal.at(p_ride uuid, p_at timestamptz) RETURNS void LANGUAGE sql AS
$$ UPDATE public.rides SET scheduled_at = p_at, created_at = now() - interval '5 hours' WHERE id = p_ride $$;
CREATE FUNCTION rehearsal.offers(p_ride uuid) RETURNS integer LANGUAGE sql AS
$$ SELECT count(*)::int FROM public.ride_offers WHERE ride_id = p_ride $$;
CREATE FUNCTION rehearsal.online(p_on boolean) RETURNS void LANGUAGE sql AS
$$ UPDATE public.driver_profiles SET is_online = p_on, last_heartbeat_at = now() WHERE id = 'd7390000-0000-4000-8000-000000000001' $$;
-- Its search opened p_ago before now, for an hour p_in from now.
CREATE FUNCTION rehearsal.opened(p_ride uuid, p_in interval, p_ago interval) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.rides SET scheduled_at = now() + p_in, created_at = now() - interval '5 hours', scheduled_notified = true,
                          search_started_at = now() - p_ago WHERE id = p_ride;
END $$;

-- ── The dispatch ────────────────────────────────────────────────────────────
CALL rehearsal.t('D1 2026-11-22: a ride in one hour, a driver connects, no offer', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.online(true);
  ASSERT rehearsal.offers(v) = 0, rehearsal.offers(v) || ' offer(s)';
$c$);
CALL rehearsal.t('D2 a driver who ends a trip gets no early offer', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers;
  PERFORM public.dispatch_searching_rides_for_driver('d7390000-0000-4000-8000-000000000001');
  ASSERT rehearsal.offers(v) = 0, 'offered';
$c$);
CALL rehearsal.t('D3 the retry of every minute leaves it alone, also after an early round', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers;
  UPDATE public.rides SET dispatch_round = 1, last_dispatched_at = now() - interval '5 minutes' WHERE id = v;
  n := public.retry_dispatch_expired_rides();
  ASSERT rehearsal.offers(v) = 0 AND n = 0, 'offers ' || rehearsal.offers(v) || ', processed ' || n;
$c$);
CALL rehearsal.t('D4 a scheduled delivery waits too', $c$
  v := rehearsal.ask(now() + interval '1 hour', 'cargo');
  INSERT INTO public.delivery_details (ride_id) VALUES (v);
  PERFORM rehearsal.online(true);
  UPDATE public.rides SET created_at = now() - interval '5 minutes' WHERE id = v;
  PERFORM public.retry_dispatch_expired_rides();
  ASSERT rehearsal.offers(v) = 0, 'offered';
$c$);
CALL rehearsal.t('D5 dispatch_ride itself refuses, whoever calls it', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers;
  j := public.dispatch_ride(v);
  ASSERT (j->>'deferred') IS NOT DISTINCT FROM 'scheduled_not_due' AND rehearsal.offers(v) = 0, j::text;
$c$);
CALL rehearsal.t('D6 21 minutes before: still closed', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM rehearsal.at(v, now() + interval '21 minutes');
  DELETE FROM public.ride_offers;
  n := public.activate_scheduled_rides();
  ASSERT n = 0 AND rehearsal.offers(v) = 0, 'opened';
$c$);
CALL rehearsal.t('D7 19 minutes before: it opens, stamps the start and looks near first', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM rehearsal.at(v, now() + interval '19 minutes');
  DELETE FROM public.ride_offers; DELETE FROM public.test_searches;
  n := public.activate_scheduled_rides();
  ASSERT n = 1, 'not opened';
  SELECT * INTO r FROM public.rides WHERE id = v;
  ASSERT rehearsal.offers(v) = 1 AND r.scheduled_notified AND r.search_started_at = now(), 'not offered or not stamped';
  ASSERT (SELECT radius_m FROM public.test_searches) = 8000, 'radius ' || (SELECT radius_m FROM public.test_searches);
$c$);
CALL rehearsal.t('D8 a minute into the search the whole radius opens, and the retry works', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '60 seconds');
  DELETE FROM public.ride_offers; DELETE FROM public.test_searches;
  UPDATE public.rides SET dispatch_round = 1, last_dispatched_at = now() - interval '1 minute' WHERE id = v;
  n := public.retry_dispatch_expired_rides();
  ASSERT n = 1 AND rehearsal.offers(v) = 1 AND (SELECT radius_m FROM public.test_searches) = 50000, 'not retried';
$c$);
CALL rehearsal.t('D9 the lead is a setting, also as the text the panel saves', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.at(v, now() + interval '19 minutes');
  UPDATE public.platform_config SET value = '"5"' WHERE key = 'scheduled_search_lead_min';
  ASSERT public.activate_scheduled_rides() = 0, 'opened with 5';
  UPDATE public.platform_config SET value = '"30"' WHERE key = 'scheduled_search_lead_min';
  ASSERT public.activate_scheduled_rides() = 1, 'closed with 30';
$c$);
CALL rehearsal.t('D10 a rider on another ride: the search stays closed on every path', $c$
  PERFORM rehearsal.ask(NULL);
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.at(v, now() + interval '10 minutes');
  ASSERT public.activate_scheduled_rides() = 0, 'opened a second active ride';
  PERFORM rehearsal.online(true);
  ASSERT rehearsal.offers(v) = 0, 'offered';
$c$);
CALL rehearsal.t('D11 a ride for now is offered at once, as before', $c$
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.test_searches;
  v := rehearsal.ask(NULL);
  ASSERT rehearsal.offers(v) = 1 AND (SELECT radius_m FROM public.test_searches) = 8000, 'not offered';
$c$);
CALL rehearsal.t('D12 a scheduled ride released before its hour is offered again', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM rehearsal.opened(v, interval '8 minutes', interval '12 minutes');
  DELETE FROM public.ride_offers;
  j := public.dispatch_ride(v);
  ASSERT rehearsal.offers(v) = 1, j::text;
$c$);

-- ── How far ahead ───────────────────────────────────────────────────────────
CREATE FUNCTION rehearsal.refused(p_at timestamptz) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text; m text;
BEGIN
  PERFORM rehearsal.ask(p_at);
  RETURN 'accepted';
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL, m = MESSAGE_TEXT;
  RETURN d || '|' || m;
END $$;
CALL rehearsal.t('W1 less than 30 minutes ahead is refused, with a sentence', $c$
  ASSERT rehearsal.refused(now() + interval '15 minutes') = 'schedule_too_soon|Programa el viaje con al menos 30 minutos de anticipación.', '15 minutes';
  ASSERT rehearsal.refused(now() - interval '1 hour') LIKE 'schedule_too_soon|%', 'the past was accepted';
$c$);
CALL rehearsal.t('W2 more than 7 days ahead is refused', $c$
  ASSERT rehearsal.refused(now() + interval '8 days') = 'schedule_too_far|Puedes programar un viaje hasta con 7 días de anticipación.', '8 days';
$c$);
CALL rehearsal.t('W3a 29 minutes: the minute it takes to confirm', $c$
  ASSERT rehearsal.refused(now() + interval '29 minutes') = 'accepted', 'refused';
$c$);
CALL rehearsal.t('W3b 7 days', $c$
  ASSERT rehearsal.refused(now() + interval '7 days') = 'accepted', 'refused';
$c$);
CALL rehearsal.t('W4 the server is not limited, and no insert opens a search', $c$
  INSERT INTO public.rides (customer_id, service_type, payment_method, pickup_location, pickup_address, dropoff_location,
    dropoff_address, estimated_fare_cup, estimated_distance_m, estimated_duration_s, scheduled_at, search_started_at, scheduled_notified)
  VALUES ('a7390000-0000-4000-8000-000000000002', 'triciclo_basico', 'cash', 'POINT(-82 23)', 'a', 'POINT(-82 23)', 'b', 2000, 1, 1,
    now() + interval '10 minutes', now(), true) RETURNING * INTO r;
  ASSERT r.is_scheduled AND r.search_started_at IS NULL AND NOT r.scheduled_notified, 'the insert opened the search';
$c$);

-- ── The wait counts from the search ─────────────────────────────────────────
CALL rehearsal.t('C1 support lists it from the search, with that wait', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.rides SET created_at = now() - interval '5 hours' WHERE id = v;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  ASSERT NOT EXISTS (SELECT 1 FROM public.admin_support_waiting_rides_v2()), 'listed before its time';
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '2 minutes');
  SELECT to_jsonb(x) INTO j FROM public.admin_support_waiting_rides_v2() x;
  ASSERT COALESCE(j::text, '') LIKE '%: 120,%', COALESCE(j::text, 'not listed');
$c$);
CALL rehearsal.t('C2 the support alert goes out after a minute of search, not before', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.rides SET created_at = now() - interval '2 hours' WHERE id = v;
  ASSERT public.notify_support_waiting_rides() = 0, 'alerted a closed search';
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '2 minutes');
  ASSERT public.notify_support_waiting_rides() = 1, 'no alert';
  ASSERT EXISTS (SELECT 1 FROM public.test_pushes WHERE label = 'support-wait-alert' AND body->>'body' LIKE '%Espera 2 min%'),
    (SELECT string_agg(label || body::text, ' ') FROM public.test_pushes);
$c$);
CALL rehearsal.t('C3 support offers by hand from the opening of the search', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'scheduled_not_due', 'closed: ' || j::text;
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '2 minutes');
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NULL AND rehearsal.offers(v) = 1, 'open: ' || j::text;
$c$);
CALL rehearsal.t('C4 support assigns by hand from the opening of the search', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '2 minutes');
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, j::text;
$c$);
CALL rehearsal.t('C5 "Sin chofer" counts a rider who gave up during the search, not one who canceled before it', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.rides SET created_at = now() - interval '5 hours', status = 'canceled', canceled_at = now() WHERE id = v;
  ASSERT NOT EXISTS (SELECT 1 FROM public._missed_rider_summary()), 'a plain cancellation counted';
  PERFORM rehearsal.opened(v, interval '15 minutes', interval '5 minutes');
  ASSERT (SELECT count(*) FROM public._missed_rider_summary()) = 1, 'not counted';
  ASSERT public.grant_missed_ride_apologies() = 1, 'no apology considered';
$c$);
CALL rehearsal.t('C6 a scheduled ride opened before 00739 keeps its old clock', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.rides SET created_at = now() - interval '5 hours', scheduled_at = now() - interval '8 minutes', scheduled_notified = true WHERE id = v;
  ASSERT (SELECT public._ride_search_started_at(x) FROM public.rides x WHERE id = v) = now() - interval '8 minutes', 'another clock';
$c$);
CALL rehearsal.t('C7 raising the offer: closed no, 10 s too early, a minute yes', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  ASSERT (SELECT public._fare_raise_error(x, 10, 2000) FROM public.rides x WHERE id = v) = 'not_allowed', 'closed';
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '10 seconds');
  ASSERT (SELECT COALESCE(public._fare_raise_error(x, 10, 2000), 'ok') FROM public.rides x WHERE id = v) = 'too_early', '10 s';
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '60 seconds');
  ASSERT (SELECT COALESCE(public._fare_raise_error(x, 10, 2000), 'ok') FROM public.rides x WHERE id = v) = 'ok', '60 s';
$c$);
CALL rehearsal.t('C8 offline drivers are called during the search, not before', $c$
  UPDATE public.driver_profiles SET is_online = false, is_financially_eligible = true, match_score = 50;
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.rides SET created_at = now() - interval '2 hours' WHERE id = v;
  ASSERT public.notify_offline_drivers_for_searching_rides() = 0, 'called for a closed search';
  PERFORM rehearsal.opened(v, interval '18 minutes', interval '2 minutes');
  ASSERT public.notify_offline_drivers_for_searching_rides() = 1, 'nobody called';
$c$);

-- ── The sweep of stale rides ────────────────────────────────────────────────
CREATE FUNCTION rehearsal.sweep(p_status text, p_sched interval, p_ago interval) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  v := rehearsal.ask(NULL);
  UPDATE public.rides SET status = p_status::public.ride_status, driver_id = 'd7390000-0000-4000-8000-000000000001',
    scheduled_at = now() + p_sched, is_scheduled = p_sched IS NOT NULL, scheduled_notified = true, accepted_at = now() - p_ago,
    driver_arrived_at = CASE WHEN p_status = 'arrived_at_pickup' THEN now() - p_ago END WHERE id = v;
  PERFORM public.cleanup_stale_active_rides();
  RETURN (SELECT status::text FROM public.rides WHERE id = v);
END $$;
CALL rehearsal.t('S1 accepted 20 minutes early, 11 minutes past the hour: the ride stays', $c$
  ASSERT rehearsal.sweep('accepted', interval '-11 minutes', interval '31 minutes') = 'accepted', 'canceled';
$c$);
CALL rehearsal.t('S2 the driver at the door since before the hour keeps the ride', $c$
  ASSERT rehearsal.sweep('arrived_at_pickup', interval '-3 minutes', interval '21 minutes') = 'arrived_at_pickup', 'canceled';
$c$);
CALL rehearsal.t('S3 half an hour after its hour it is swept, and so is a stale ride for now', $c$
  ASSERT rehearsal.sweep('accepted', interval '-31 minutes', interval '50 minutes') = 'canceled', 'scheduled kept';
  ASSERT rehearsal.sweep('accepted', NULL, interval '31 minutes') = 'canceled', 'ride for now kept';
  ASSERT rehearsal.sweep('arrived_at_pickup', NULL, interval '21 minutes') = 'canceled', 'arrived kept';
$c$);

-- ── The rider's notices ─────────────────────────────────────────────────────
CALL rehearsal.t('N1 at the hour without a driver: one push, once, with the hour of Cuba', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '1 minute', interval '19 minutes');
  ASSERT public.notify_scheduled_ride_riders() = 0, 'told before the hour';
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not told';
  ASSERT public.notify_scheduled_ride_riders() = 0, 'told twice';
  SELECT body INTO j FROM public.test_pushes WHERE label = 'scheduled-ride-notice';
  ASSERT j->>'user_id' = 'a7390000-0000-4000-8000-000000000001' AND j->>'title' = 'Todavía buscamos conductor'
     AND j->>'body' LIKE 'Tu viaje de las ' || to_char(now() AT TIME ZONE public.cuba_tz(now()), 'FMHH12:MI') || ' _. m. aún no%', j::text;
$c$);
CALL rehearsal.t('N2 with a driver nobody is told', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  UPDATE public.rides SET status = 'accepted', driver_id = 'd7390000-0000-4000-8000-000000000001' WHERE id = v;
  ASSERT public.notify_scheduled_ride_riders() = 0, 'told';
$c$);
CALL rehearsal.t('N3 canceled because nobody took it: the reason, once, and not the generic push', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '-10 minutes', interval '30 minutes');
  INSERT INTO public.scheduled_ride_notices (ride_id, kind) VALUES (v, 'late');
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned', canceled_at = now() WHERE id = v;
  ASSERT (SELECT count(*) FROM public.test_pushes WHERE label = 'net') = 0, 'the generic push went out too';
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not told';
  ASSERT public.notify_scheduled_ride_riders() = 0, 'told twice';
  SELECT body INTO j FROM public.test_pushes WHERE label = 'scheduled-ride-notice';
  ASSERT j->>'title' = 'No encontramos conductor' AND j->>'body' LIKE '%ningún conductor lo tomó a tiempo%', j::text;
$c$);
CALL rehearsal.t('N4 other cancellations keep their push and get no notice', $c$
  v := rehearsal.ask(NULL);
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned', canceled_at = now() WHERE id = v;
  ASSERT (SELECT count(*) FROM public.test_pushes WHERE label = 'net' AND body->>'body' = 'Tu viaje fue cancelado') = 1, 'ride for now';
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '-5 minutes', interval '25 minutes');
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'rider_canceled', canceled_at = now(), canceled_by = customer_id WHERE id = v;
  ASSERT public.notify_scheduled_ride_riders() = 0, 'the rider canceled it';
$c$);
CALL rehearsal.t('N5 a search that never opened says why', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.at(v, now() - interval '10 minutes');
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned', canceled_at = now() WHERE id = v;
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not told';
  ASSERT (SELECT body->>'body' FROM public.test_pushes WHERE label = 'scheduled-ride-notice') LIKE '%tenías otro viaje en curso%', 'wrong reason';
$c$);
CALL rehearsal.t('N6 a push that fails fails the run and is tried again', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  PERFORM set_config('test.http_fail', '1', true);
  BEGIN
    PERFORM public.notify_scheduled_ride_riders();
    ASSERT false, 'the run succeeded';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM LIKE '%none of 1 notice%', SQLERRM;
  END;
  PERFORM set_config('test.http_fail', '', true);
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not tried again';
$c$);

-- ── What is installed ───────────────────────────────────────────────────────
CALL rehearsal.t('I1 the opening and the notices run every minute', $c$
  ASSERT (SELECT count(*) FROM cron.job WHERE active AND schedule = '* * * * *'
           AND jobname IN ('activate-scheduled-rides', 'notify-scheduled-ride-riders')) = 2, 'jobs';
$c$);
CALL rehearsal.t('I2 no client reads the notices table or runs the new functions', $c$
  ASSERT NOT has_table_privilege('authenticated', 'public.scheduled_ride_notices', 'SELECT, INSERT, UPDATE, DELETE'), 'table';
  ASSERT has_table_privilege('service_role', 'public.scheduled_ride_notices', 'SELECT'), 'service_role';
  ASSERT NOT has_function_privilege('authenticated', 'public.notify_scheduled_ride_riders()', 'EXECUTE'), 'function';
$c$);
