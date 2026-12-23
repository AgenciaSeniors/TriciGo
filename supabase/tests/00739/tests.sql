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

-- ── The lead ────────────────────────────────────────────────────────────────
CALL rehearsal.t('L1 it ships as 0: no early search, so no driver can arrive before the hour', $c$
  ASSERT (SELECT value FROM public.platform_config WHERE key = 'scheduled_search_lead_min') IS NOT DISTINCT FROM '0'::jsonb, 'another lead';
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM rehearsal.at(v, now() + interval '1 minute');
  DELETE FROM public.ride_offers;
  ASSERT public.activate_scheduled_rides() = 0 AND rehearsal.offers(v) = 0, 'opened a minute before';
  PERFORM rehearsal.at(v, now());
  ASSERT public.activate_scheduled_rides() = 1 AND rehearsal.offers(v) = 1, 'not opened at the hour';
$c$);
CALL rehearsal.t('L2 without the setting it is 0 too', $c$
  DELETE FROM public.platform_config WHERE key = 'scheduled_search_lead_min';
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.at(v, now() + interval '1 minute');
  ASSERT public.activate_scheduled_rides() = 0, 'opened a minute before';
$c$);
-- The rest runs with an early search, the harder case.
INSERT INTO public.platform_config (key, value) VALUES ('scheduled_search_lead_min', '20')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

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
CALL rehearsal.t('C1b the support page gives the wait of the list', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.rides SET created_at = now() - interval '5 hours' WHERE id = v;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_ride_assist_context(v);
  ASSERT (j #>> '{ride,wait_s}') IS NOT DISTINCT FROM '0', 'closed: ' || j::text;
  PERFORM rehearsal.opened(v, interval '5 minutes', interval '15 minutes');
  j := public.admin_ride_assist_context(v);
  ASSERT (j #>> '{ride,wait_s}') IS NOT DISTINCT FROM '900', 'open: ' || j::text;
  SELECT to_jsonb(x) INTO j FROM public.admin_support_waiting_rides_v2() x;
  ASSERT COALESCE(j::text, '') LIKE '%: 900,%', COALESCE(j::text, 'not listed');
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
CALL rehearsal.t('C3 support offers by hand from 2 hours before the search opens (scheduled_support_early_min), not earlier', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  -- Lead 20 + 120: from 140 minutes before the hour. At 150 it is too early, and says from when.
  PERFORM rehearsal.at(v, now() + interval '150 minutes');
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'scheduled_not_due', 'too early: ' || j::text;
  ASSERT (j->>'support_from')::timestamptz = (SELECT scheduled_at FROM public.rides WHERE id = v) - interval '140 minutes',
         'support_from ' || j::text;
  PERFORM rehearsal.at(v, now() + interval '130 minutes');
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NULL AND rehearsal.offers(v) = 1, 'early: ' || j::text;
  SELECT * INTO r FROM public.rides WHERE id = v;
  ASSERT r.status = 'searching' AND NOT r.scheduled_notified AND r.search_started_at IS NULL,
         'the offer opened the search: ' || r.status || ' ' || r.scheduled_notified;
$c$);
CALL rehearsal.t('C3b with scheduled_support_early_min 0, support waits for the search, as before (also as the text the panel saves)', $c$
  INSERT INTO public.platform_config (key, value) VALUES ('scheduled_support_early_min', '"0"')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'scheduled_not_due', 'closed: ' || j::text;
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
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
CALL rehearsal.t('C4b support assigns an hour before the hour: the search stays closed, nothing opens it, and the push says the hour', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers; DELETE FROM public.test_pushes;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, j::text;
  SELECT * INTO r FROM public.rides WHERE id = v;
  ASSERT r.status = 'accepted' AND NOT r.scheduled_notified AND r.search_started_at IS NULL, 'ride ' || r.status;
  ASSERT (SELECT body->>'body' FROM public.test_pushes WHERE label = 'support-assign-push') LIKE 'Para las % (hora de Cuba). Recogida: %',
         'push ' || COALESCE((SELECT body->>'body' FROM public.test_pushes WHERE label = 'support-assign-push'), 'none');
  -- Its hour comes: the opening leaves a ride with a driver alone, and the dispatch offers it to nobody.
  PERFORM rehearsal.at(v, now() + interval '5 minutes');
  ASSERT public.activate_scheduled_rides() = 0 AND rehearsal.offers(v) = 0, 'opened or offered';
  ASSERT (SELECT status FROM public.rides WHERE id = v) = 'accepted', 'not accepted any more';
$c$);
-- B1: a ride for later that a driver took before its search opened holds the rider's slot.
CREATE FUNCTION rehearsal.second_driver() RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.users (id, role, full_name) VALUES ('a7390000-0000-4000-8000-0000000000d2', 'driver', 'Otro')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.driver_profiles (id, user_id, status, is_online, current_location)
  VALUES ('d7390000-0000-4000-8000-000000000002', 'a7390000-0000-4000-8000-0000000000d2', 'approved', true, 'POINT(-82.36 23.13)')
  ON CONFLICT (id) DO NOTHING;
  SELECT 'd7390000-0000-4000-8000-000000000002'::uuid $$;
-- A ride for now of Ana, in progress with the other driver.
CREATE FUNCTION rehearsal.riding() RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  v := rehearsal.ask(NULL);
  UPDATE public.rides SET status = 'in_progress', driver_id = rehearsal.second_driver(), accepted_at = now() WHERE id = v;
  RETURN v;
END $$;
CREATE FUNCTION rehearsal.own_active() RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.rides WHERE customer_id = 'a7390000-0000-4000-8000-000000000001'
     AND status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
     AND NOT (status = 'searching' AND COALESCE(is_scheduled, false) AND NOT COALESCE(scheduled_notified, false)) $$;
CALL rehearsal.t('B1a support does not assign a ride for later early while its rider is on another ride', $c$
  PERFORM rehearsal.riding();
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'rider_busy', 'assign: ' || j::text;
  ASSERT (SELECT status FROM public.rides WHERE id = v) = 'searching' AND rehearsal.own_active() = 1, 'two active';
$c$);
CALL rehearsal.t('B1b support does not offer it early either', $c$
  PERFORM rehearsal.riding();
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'rider_busy' AND rehearsal.offers(v) = 0, 'offer: ' || j::text;
$c$);
CALL rehearsal.t('B1c accepting an early offer while the rider is on another ride is refused with a sentence', $c$
  PERFORM rehearsal.riding();
  v := rehearsal.ask(now() + interval '1 hour');
  BEGIN
    -- What accept_ride_v2 writes.
    UPDATE public.rides SET driver_id = 'd7390000-0000-4000-8000-000000000001', status = 'accepted', accepted_at = now()
     WHERE id = v AND status = 'searching';
    RAISE EXCEPTION 'accepted';
  EXCEPTION WHEN OTHERS THEN
    ASSERT SQLERRM LIKE 'El pasajero tiene otro viaje en curso.%', 'error: ' || SQLSTATE || ' ' || SQLERRM;
  END;
  ASSERT rehearsal.own_active() = 1, 'two active';
$c$);
CALL rehearsal.t('B1d the index alone refuses it (a race the trigger cannot see)', $c$
  PERFORM rehearsal.riding();
  v := rehearsal.ask(now() + interval '1 hour');
  ALTER TABLE public.rides DISABLE TRIGGER rides_scheduled_take_slot;
  BEGIN
    UPDATE public.rides SET driver_id = 'd7390000-0000-4000-8000-000000000001', status = 'accepted', accepted_at = now()
     WHERE id = v AND status = 'searching';
    RAISE EXCEPTION 'accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
  ASSERT rehearsal.own_active() = 1, 'two active';
$c$);
CALL rehearsal.t('B1e two bookings: support assigns one early, the other is refused', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, 'first: ' || j::text;
  v := rehearsal.ask(now() + interval '90 minutes');
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_assign_ride_to_driver(v, rehearsal.second_driver(), 'prueba');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'rider_busy', 'second: ' || j::text;
  ASSERT rehearsal.own_active() = 1, 'two active';
$c$);
CALL rehearsal.t('B1f after an early assignment a new ride for now is refused', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, j::text;
  BEGIN
    PERFORM rehearsal.ask(NULL);
    RAISE EXCEPTION 'created';
  EXCEPTION WHEN unique_violation THEN
    ASSERT SQLERRM LIKE '%rides_one_active_per_customer_slot%', SQLERRM;
  END;
  ASSERT rehearsal.own_active() = 1, 'two active';
$c$);
CALL rehearsal.t('R3 with scheduled_support_early_min 0 support waits for the search to open, not for its theoretical hour', $c$
  INSERT INTO public.platform_config (key, value) VALUES ('scheduled_support_early_min', '0')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.at(v, now() + interval '10 minutes');  -- inside the 20-minute lead, the opening has not run
  UPDATE public.driver_profiles SET is_online = true;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_offer_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'scheduled_not_due', 'offer: ' || j::text;
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'scheduled_not_due', 'assign: ' || j::text;
$c$);
CALL rehearsal.t('C4c a ride for now keeps the push without an hour', $c$
  v := rehearsal.ask(NULL);
  UPDATE public.driver_profiles SET is_online = true;
  DELETE FROM public.ride_offers; DELETE FROM public.test_pushes;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_assign_ride_to_driver(v, 'd7390000-0000-4000-8000-000000000001', 'prueba');
  ASSERT (j->>'error') IS NULL, j::text;
  ASSERT (SELECT body->>'body' FROM public.test_pushes WHERE label = 'support-assign-push') LIKE 'Recogida: %',
         'push ' || COALESCE((SELECT body->>'body' FROM public.test_pushes WHERE label = 'support-assign-push'), 'none');
$c$);
CALL rehearsal.t('C4d the support page gets the hour, whether the search opened and from when support may take it', $c$
  v := rehearsal.ask(now() + interval '3 hours');
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000003', true);
  j := public.admin_ride_assist_context(v);
  SELECT * INTO r FROM public.rides WHERE id = v;
  ASSERT (j->'ride'->>'scheduled_at')::timestamptz = r.scheduled_at
     AND (j->'ride'->>'search_open')::boolean IS FALSE
     AND (j->'ride'->>'support_from')::timestamptz = r.scheduled_at - interval '140 minutes', j::text;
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

-- ── The rider's notices ─────────────────────────────────────────────────────
CREATE FUNCTION rehearsal.inbox(p_ride uuid, p_kind text) RETURNS integer LANGUAGE sql AS
$$ SELECT count(*)::int FROM public.notifications WHERE data->>'ride_id' = p_ride::text AND data->>'event' = 'scheduled_' || p_kind $$;
CREATE FUNCTION rehearsal.pushes() RETURNS integer LANGUAGE sql AS
$$ SELECT count(*)::int FROM public.test_pushes WHERE label = 'scheduled-ride-notice' $$;
-- A ride whose hour came without a driver, after a first run: its notice is written and its push queued.
CREATE FUNCTION rehearsal.told() RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := rehearsal.ask(now() + interval '1 hour');
BEGIN
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  IF public.notify_scheduled_ride_riders() <> 1 THEN RAISE EXCEPTION 'the first push was not queued'; END IF;
  RETURN v;
END $$;
-- The answer of the last request; NULL is a timeout, with the minute that takes.
CREATE FUNCTION rehearsal.answers(p_ride uuid, p_status integer, p_content text DEFAULT '{"sent":1,"failed":0}') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_status IS NULL THEN
    UPDATE public.scheduled_ride_notices SET tried_at = now() - interval '61 seconds' WHERE ride_id = p_ride;
  ELSE
    INSERT INTO net._http_response (id, status_code, content)
    SELECT request_id, p_status, p_content FROM public.scheduled_ride_notices WHERE ride_id = p_ride;
  END IF;
END $$;

CALL rehearsal.t('N1 at the hour without a driver: one notice and one push, with the hour of Cuba', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '1 minute', interval '19 minutes');
  ASSERT public.notify_scheduled_ride_riders() = 0 AND rehearsal.inbox(v, 'late') = 0, 'told before the hour';
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not told';
  ASSERT public.notify_scheduled_ride_riders() = 0 AND rehearsal.inbox(v, 'late') = 1, 'told twice';
  SELECT body INTO j FROM public.test_pushes WHERE label = 'scheduled-ride-notice';
  ASSERT j->>'user_id' = 'a7390000-0000-4000-8000-000000000001' AND j->>'title' = 'Todavía buscamos conductor'
     AND j->>'body' LIKE 'Tu viaje de las ' || to_char(now() AT TIME ZONE public.cuba_tz(now()), 'FMHH12:MI') || ' _. m. aún no%', j::text;
  ASSERT (j->'push_only') IS NOT DISTINCT FROM 'true'::jsonb, 'send-push would write the inbox again';
  SELECT * INTO r FROM public.notifications WHERE data->>'ride_id' = v::text;
  ASSERT r.user_id = 'a7390000-0000-4000-8000-000000000001' AND r.type = 'ride' AND r.title = j->>'title' AND r.body = j->>'body', 'another text in the inbox';
$c$);
CALL rehearsal.t('N1b a search that opened at the hour: "still looking" waits five minutes', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '-4 minutes', interval '4 minutes');
  ASSERT public.notify_scheduled_ride_riders() = 0, 'told after four minutes';
  PERFORM rehearsal.opened(v, interval '-5 minutes', interval '5 minutes');
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not told';
$c$);
CALL rehearsal.t('N2 with a driver nobody is told', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  UPDATE public.rides SET status = 'accepted', driver_id = 'd7390000-0000-4000-8000-000000000001' WHERE id = v;
  ASSERT public.notify_scheduled_ride_riders() = 0 AND rehearsal.inbox(v, 'late') = 0, 'told';
$c$);
CALL rehearsal.t('N3 canceled because nobody took it: the reason, once, and not the generic push', $c$
  v := rehearsal.told();
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned', canceled_at = now() WHERE id = v;
  ASSERT (SELECT count(*) FROM public.test_pushes WHERE label = 'net') = 0, 'the generic push went out too';
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not told';
  ASSERT public.notify_scheduled_ride_riders() = 0 AND rehearsal.inbox(v, 'canceled') = 1, 'told twice';
  SELECT body INTO j FROM public.test_pushes WHERE label = 'scheduled-ride-notice' ORDER BY id DESC LIMIT 1;
  ASSERT j->>'title' = 'No encontramos conductor' AND j->>'body' LIKE '%ningún conductor lo tomó a tiempo%', j::text;
$c$);
CALL rehearsal.t('N4 a ride for now keeps its push when nobody takes it', $c$
  v := rehearsal.ask(NULL);
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned', canceled_at = now() WHERE id = v;
  ASSERT (SELECT count(*) FROM public.test_pushes WHERE label = 'net' AND body->>'body' = 'Tu viaje fue cancelado') = 1, 'no push';
  ASSERT public.notify_scheduled_ride_riders() = 0, 'a notice too';
$c$);
CALL rehearsal.t('N4b support cancels a scheduled ride, with its default reason or a written one: the generic push, once', $c$
  FOREACH j IN ARRAY ARRAY['"admin_cancel"', '"El pasajero llamó"']::jsonb[] LOOP
    DELETE FROM public.test_pushes;
    v := rehearsal.ask(now() + interval '1 hour');
    UPDATE public.rides SET status = 'canceled', cancellation_reason = j #>> '{}', canceled_at = now(),
                            canceled_by = 'a7390000-0000-4000-8000-000000000003' WHERE id = v;
    PERFORM rehearsal.at(v, now() - interval '1 minute');
    ASSERT (SELECT count(*) FROM public.test_pushes WHERE label = 'net' AND body->>'body' = 'Tu viaje fue cancelado') = 1, j::text || ': no push';
    ASSERT public.notify_scheduled_ride_riders() = 0 AND rehearsal.inbox(v, 'canceled') = 0, j::text || ': a notice too';
  END LOOP;
$c$);
CALL rehearsal.t('N4c the rider cancels: nobody tells them', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '-5 minutes', interval '25 minutes');
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'rider_canceled', canceled_at = now(), canceled_by = customer_id WHERE id = v;
  ASSERT public.notify_scheduled_ride_riders() = 0 AND (SELECT count(*) FROM public.test_pushes) = 0, 'told';
$c$);
CALL rehearsal.t('N5 a search that never opened says why', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.at(v, now() - interval '10 minutes');
  UPDATE public.rides SET status = 'canceled', cancellation_reason = 'searching_abandoned', canceled_at = now() WHERE id = v;
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not told';
  ASSERT (SELECT body->>'body' FROM public.test_pushes WHERE label = 'scheduled-ride-notice') LIKE '%tenías otro viaje en curso%', 'wrong reason';
$c$);
CALL rehearsal.t('N6 the push cannot be queued: the notice stays, the next run fails, and then it goes out', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  PERFORM set_config('test.http_fail', '1', true);
  ASSERT public.notify_scheduled_ride_riders() = 0 AND rehearsal.inbox(v, 'late') = 1, 'the notice was lost with the push';
  BEGIN
    PERFORM public.notify_scheduled_ride_riders();
    ASSERT false, 'the run succeeded';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM LIKE '%nothing went out%', SQLERRM;
  END;
  PERFORM set_config('test.http_fail', '', true);
  ASSERT public.notify_scheduled_ride_riders() = 1 AND rehearsal.inbox(v, 'late') = 1, 'not tried again, or written again';
$c$);
CALL rehearsal.t('N6b the inbox refuses the row: nothing is recorded, and the next run writes it', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '0', interval '20 minutes');
  ALTER TABLE public.notifications ADD CONSTRAINT broken CHECK (false) NOT VALID;
  BEGIN
    PERFORM public.notify_scheduled_ride_riders();
    ASSERT false, 'the run succeeded';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM LIKE '%nothing went out%', SQLERRM;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.scheduled_ride_notices) AND rehearsal.pushes() = 0, 'recorded without an inbox row';
  ALTER TABLE public.notifications DROP CONSTRAINT broken;
  ASSERT public.notify_scheduled_ride_riders() = 1 AND rehearsal.inbox(v, 'late') = 1, 'not written later';
$c$);
CALL rehearsal.t('N7 a 502 is sent again, and a 200 ends it', $c$
  v := rehearsal.told();
  PERFORM rehearsal.answers(v, 502, 'bad gateway');
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not sent again';
  PERFORM rehearsal.answers(v, 200);
  ASSERT public.notify_scheduled_ride_riders() = 0, 'sent after a 200';
  ASSERT (SELECT settled_at IS NOT NULL AND attempts = 2 FROM public.scheduled_ride_notices WHERE ride_id = v), 'not settled';
  ASSERT rehearsal.inbox(v, 'late') = 1, 'two notices in the inbox';
$c$);
CALL rehearsal.t('N8 no answer: sent again after a minute, also if the first one ends later', $c$
  v := rehearsal.told();
  ASSERT public.notify_scheduled_ride_riders() = 0, 'did not wait for the answer';
  SELECT request_id AS first INTO r FROM public.scheduled_ride_notices WHERE ride_id = v;
  PERFORM rehearsal.answers(v, NULL);
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not sent again';
  INSERT INTO net._http_response (id, status_code, content) VALUES (r.first, 200, '{"sent":1,"failed":0}');
  PERFORM rehearsal.answers(v, 200);
  ASSERT public.notify_scheduled_ride_riders() = 0 AND rehearsal.inbox(v, 'late') = 1, 'more than one notice in the inbox';
$c$);
CALL rehearsal.t('N9 a 200 that no phone accepted is sent again; one without phones is not', $c$
  v := rehearsal.told();
  PERFORM rehearsal.answers(v, 200, '{"sent":0,"failed":1,"total_tokens":1,"opted_out":0}');
  ASSERT public.notify_scheduled_ride_riders() = 1, 'not sent again';
  PERFORM rehearsal.answers(v, 200, '{"message":"No devices found","sent":0,"failed":0,"opted_out":0}');
  ASSERT public.notify_scheduled_ride_riders() = 0, 'sent to nobody again';
$c$);
CALL rehearsal.t('N10 three pushes at most', $c$
  v := rehearsal.told();
  FOR n IN 1..4 LOOP
    PERFORM rehearsal.answers(v, 500, 'x');
    PERFORM public.notify_scheduled_ride_riders();
  END LOOP;
  ASSERT rehearsal.pushes() = 3, rehearsal.pushes() || ' pushes';
$c$);
CALL rehearsal.t('N11 "still looking" is not sent again once a driver took the ride', $c$
  v := rehearsal.told();
  PERFORM rehearsal.answers(v, 502, 'x');
  UPDATE public.rides SET status = 'accepted', driver_id = 'd7390000-0000-4000-8000-000000000001' WHERE id = v;
  ASSERT public.notify_scheduled_ride_riders() = 0, 'sent with a driver';
$c$);
CALL rehearsal.t('N12 no push is sent again 15 minutes after its notice', $c$
  v := rehearsal.told();
  PERFORM rehearsal.answers(v, 502, 'x');
  UPDATE public.scheduled_ride_notices SET created_at = now() - interval '16 minutes' WHERE ride_id = v;
  ASSERT public.notify_scheduled_ride_riders() = 0, 'sent too late';
$c$);

CALL rehearsal.t('N13 the notices are kept 30 days after they settled, and a deleted one is not written again', $c$
  v := rehearsal.told();
  PERFORM rehearsal.answers(v, 200);
  PERFORM public.notify_scheduled_ride_riders();
  ASSERT public.prune_scheduled_ride_notices() = 0, 'a settled one of today was deleted';
  UPDATE public.scheduled_ride_notices SET settled_at = now() - interval '29 days' WHERE ride_id = v;
  ASSERT public.prune_scheduled_ride_notices() = 0, '29 days';
  UPDATE public.scheduled_ride_notices SET settled_at = now() - interval '31 days' WHERE ride_id = v;
  UPDATE public.rides SET scheduled_at = now() - interval '31 days' WHERE id = v;
  -- Old and unsettled: the run of every minute still owes it an end.
  INSERT INTO public.scheduled_ride_notices (ride_id, kind, user_id, title, body, created_at)
  VALUES (v, 'canceled', 'a7390000-0000-4000-8000-000000000001', 'x', 'x', now() - interval '40 days');
  ASSERT public.prune_scheduled_ride_notices() = 1 AND public.prune_scheduled_ride_notices() = 0, 'not exactly one, once';
  ASSERT (SELECT string_agg(kind, ',') FROM public.scheduled_ride_notices WHERE ride_id = v) = 'canceled', 'the unsettled one went';
  PERFORM public.notify_scheduled_ride_riders();
  ASSERT rehearsal.inbox(v, 'late') = 1 AND NOT EXISTS (SELECT 1 FROM public.scheduled_ride_notices WHERE ride_id = v AND kind = 'late'), 'told again';
$c$);
CALL rehearsal.t('N14 the cleaning goes in batches, oldest first, and refuses an empty batch', $c$
  v := rehearsal.told();
  INSERT INTO public.scheduled_ride_notices (ride_id, kind, user_id, title, body)
  VALUES (v, 'canceled', 'a7390000-0000-4000-8000-000000000001', 'x', 'x');
  UPDATE public.scheduled_ride_notices SET settled_at = now() - CASE kind WHEN 'late' THEN interval '50 days' ELSE interval '40 days' END WHERE ride_id = v;
  ASSERT public.prune_scheduled_ride_notices(1) = 1, 'not one';
  ASSERT (SELECT string_agg(kind, ',') FROM public.scheduled_ride_notices WHERE ride_id = v) = 'canceled', 'not the oldest';
  BEGIN
    PERFORM public.prune_scheduled_ride_notices(0);
    ASSERT false, 'an empty batch was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
$c$);

-- ── Canceling for free ──────────────────────────────────────────────────────
CREATE FUNCTION rehearsal.cancel(p_ride uuid, p_user uuid DEFAULT 'a7390000-0000-4000-8000-000000000001') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
  SET LOCAL ROLE authenticated;
  j := public.cancel_scheduled_ride(p_ride);
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN j;
END $$;
CREATE FUNCTION rehearsal.status(p_ride uuid) RETURNS text LANGUAGE sql AS $$ SELECT status::text FROM public.rides WHERE id = p_ride $$;
CALL rehearsal.t('F1 waiting for its hour, or looking for a driver: canceled, and nothing is held against the rider', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  j := rehearsal.cancel(v);
  ASSERT (j->>'success') IS NOT DISTINCT FROM 'true' AND rehearsal.status(v) = 'canceled', 'waiting: ' || j::text;
  v := rehearsal.ask(now() + interval '1 hour');
  PERFORM rehearsal.opened(v, interval '0', interval '10 minutes');
  j := rehearsal.cancel(v);
  ASSERT (j->>'success') IS NOT DISTINCT FROM 'true' AND rehearsal.status(v) = 'canceled', 'searching: ' || j::text;
  ASSERT NOT EXISTS (SELECT 1 FROM public.cancellation_rating_events), 'it counted against the rider';
  ASSERT (SELECT cancellation_reason FROM public.rides WHERE id = v) = 'rider_canceled', 'no reason';
$c$);
CALL rehearsal.t('F2 once a driver took it, nothing is canceled; cancel_ride would have counted it', $c$
  FOREACH j IN ARRAY ARRAY['"accepted"', '"driver_en_route"', '"arrived_at_pickup"', '"in_progress"', '"arrived_at_destination"', '"disputed"']::jsonb[] LOOP
    DELETE FROM public.ride_offers; DELETE FROM public.rides;
    v := rehearsal.ask(now() + interval '1 hour');
    PERFORM rehearsal.opened(v, interval '0', interval '10 minutes');
    UPDATE public.rides SET status = (j #>> '{}')::public.ride_status, accepted_at = now() - interval '5 minutes',
                            driver_id = 'd7390000-0000-4000-8000-000000000001' WHERE id = v;
    ASSERT rehearsal.cancel(v) = jsonb_build_object('error', 'ride_changed', 'status', j #>> '{}'), j::text;
    ASSERT rehearsal.status(v) = j #>> '{}' AND NOT EXISTS (SELECT 1 FROM public.cancellation_rating_events), j::text || ' changed';
  END LOOP;
  UPDATE public.rides SET status = 'accepted' WHERE id = v;
  PERFORM set_config('request.jwt.claim.sub', 'a7390000-0000-4000-8000-000000000001', true);
  PERFORM public.cancel_ride(v, 'rider_canceled');
  ASSERT EXISTS (SELECT 1 FROM public.cancellation_rating_events WHERE ride_id = v), 'the control: cancel_ride did not count it';
$c$);
CALL rehearsal.t('F3 a ride already closed says so; someone else''s, or without a session, does not exist', $c$
  v := rehearsal.ask(now() + interval '1 hour');
  ASSERT rehearsal.cancel(v, 'a7390000-0000-4000-8000-000000000002') = '{"error": "ride_not_found"}'::jsonb, 'another rider';
  ASSERT rehearsal.cancel(v, NULL) = '{"error": "ride_not_found"}'::jsonb, 'no session';
  ASSERT rehearsal.status(v) = 'searching', 'canceled by someone else';
  PERFORM rehearsal.cancel(v);
  j := rehearsal.cancel(v);
  ASSERT (j->>'error') IS NOT DISTINCT FROM 'ride_already_closed', j::text;
$c$);

-- ── What is installed ───────────────────────────────────────────────────────
CALL rehearsal.t('I1 the opening and the notices run every minute, the cleaning once a day', $c$
  ASSERT (SELECT count(*) FROM cron.job WHERE active AND schedule = '* * * * *'
           AND jobname IN ('activate-scheduled-rides', 'notify-scheduled-ride-riders')) = 2, 'jobs';
  ASSERT (SELECT count(*) FROM cron.job WHERE active AND jobname = 'prune-scheduled-ride-notices'
           AND command = 'SELECT public.prune_scheduled_ride_notices();') = 1, 'no cleaning';
$c$);
CALL rehearsal.t('I2 no client reads the notices table or runs the new functions', $c$
  ASSERT NOT has_table_privilege('authenticated', 'public.scheduled_ride_notices', 'SELECT, INSERT, UPDATE, DELETE'), 'table';
  ASSERT has_table_privilege('service_role', 'public.scheduled_ride_notices', 'SELECT'), 'service_role';
  ASSERT NOT has_function_privilege('authenticated', 'public.notify_scheduled_ride_riders()', 'EXECUTE'), 'function';
  ASSERT NOT has_function_privilege('authenticated', 'public.prune_scheduled_ride_notices(integer)', 'EXECUTE'), 'cleaning';
  ASSERT NOT has_function_privilege('anon', 'public.cancel_scheduled_ride(uuid,text)', 'EXECUTE'), 'anon cancels';
$c$);
