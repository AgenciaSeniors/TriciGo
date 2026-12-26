-- Checks of 00855. Each block is one transaction, on the people and companies of seed.reset(). A
-- check that does not hold, or an error nobody expected, is a row of rehearsal._t_fail.
CREATE FUNCTION rehearsal.ok(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
GRANT EXECUTE ON FUNCTION rehearsal.ok(text, boolean, text) TO PUBLIC;

-- ── A. App 1.8.1 removes a person with a plain UPDATE ───────
DO $t$
DECLARE
  v_now uuid; v_later uuid; v_parcel uuid; v_other uuid; v_own uuid; v_beto uuid; v_uid uuid; r record;
BEGIN
  PERFORM seed.reset();
  v_now := seed.ride('ana', 'company');
  v_later := seed.ride('ana', 'company', 'searching', '2027-01-15 14:30:00+00');   -- 10:30 a. m. in Cuba
  v_parcel := seed.ride('ana', 'company', 'searching', '2027-02-01 01:05:00+00', 2000, 'cargo');  -- 31/01, 9:05 p. m.
  v_other := seed.ride('ana', 'other', 'searching', '2027-01-16 14:30:00+00');
  v_own := seed.ride('ana', NULL, 'searching', '2027-01-17 14:30:00+00');
  v_beto := seed.ride('beto', 'company');
  INSERT INTO ride_offers (ride_id, driver_profile_id, expires_at) VALUES
    (v_now, seed.id('profile'), now() + interval '1 minute'), (v_beto, seed.id('profile'), now() + interval '1 minute');
  INSERT INTO ride_offers (ride_id, driver_profile_id, status, expires_at) VALUES (v_now, seed.id('profile2'), 'expired', now());

  PERFORM seed.as('owner');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  v_uid := auth.uid();
  RESET ROLE;

  PERFORM rehearsal.ok('A1 the person is out', NOT is_active) FROM corporate_employees
    WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  PERFORM rehearsal.ok('A2 her rides without a driver are canceled, scheduled ones and deliveries too',
    count(*) = 3, count(*)::text) FROM rides WHERE id IN (v_now, v_later, v_parcel) AND status = 'canceled'
      AND canceled_at IS NOT NULL AND cancellation_reason = 'company_no_longer_pays' AND canceled_by IS NULL;
  PERFORM rehearsal.ok('A3 none of them became hers to pay', count(*) = 3) FROM rides
    WHERE id IN (v_now, v_later, v_parcel) AND payment_method = 'corporate' AND corporate_account_id = seed.id('company');
  PERFORM rehearsal.ok('A4 the rides of the other company, of her own and of a colleague stay', count(*) = 3, count(*)::text)
    FROM rides WHERE id IN (v_other, v_own, v_beto) AND status = 'searching';
  PERFORM rehearsal.ok('A5 the driver who was being asked is not any more', status = 'superseded' AND responded_at IS NOT NULL, status)
    FROM ride_offers WHERE ride_id = v_now AND driver_profile_id = seed.id('profile');
  PERFORM rehearsal.ok('A6 an old offer and the offer of another ride are not touched', count(*) = 2) FROM ride_offers
    WHERE (ride_id = v_now AND status = 'expired') OR (ride_id = v_beto AND status = 'pending');
  PERFORM rehearsal.ok('A7 one notice for each ride, to her', count(*) = 3 AND bool_and(body ->> 'user_id' = seed.id('ana')::text), count(*)::text)
    FROM net.sent;
  FOR r IN SELECT * FROM (VALUES
      (v_now, 'Viaje cancelado', 'Tu empresa ya no paga el viaje. Puedes pedirlo de nuevo y pagarlo por tu cuenta.'),
      (v_later, 'Viaje cancelado', 'Tu empresa ya no paga el viaje del 15/01 a las 10:30 a. m. Puedes pedirlo de nuevo y pagarlo por tu cuenta.'),
      (v_parcel, 'Envío cancelado', 'Tu empresa ya no paga el envío del 31/01 a las 9:05 p. m. Puedes pedirlo de nuevo y pagarlo por tu cuenta.')
    ) AS t(ride, title, body)
  LOOP
    PERFORM rehearsal.ok('A8 the notice says why, and that she can ask for it', EXISTS (SELECT 1 FROM net.sent s
      WHERE s.body #>> '{data,ride_id}' = r.ride::text AND s.body ->> 'title' = r.title AND s.body ->> 'body' = r.body),
      (SELECT s.body ->> 'body' FROM net.sent s WHERE s.body #>> '{data,ride_id}' = r.ride::text));
  END LOOP;
  PERFORM rehearsal.ok('A9 the log keeps who removed her', count(*) = 3, count(*)::text) FROM rpc_attempt_log
    WHERE rpc_name = 'company_ride_canceled' AND outcome = 'employee_removed' AND caller_uid = seed.id('owner')
      AND target_id IN (v_now, v_later, v_parcel);
  PERFORM rehearsal.ok('A10 the owner is still signed in after it', v_uid = seed.id('owner'), v_uid::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('A', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── B. With a driver, the ride goes on ──────────────────────
DO $t$
DECLARE v_ride uuid; v_st text; v_next uuid;
BEGIN
  FOREACH v_st IN ARRAY ARRAY['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'] LOOP
    PERFORM seed.reset();
    v_ride := seed.ride('ana', 'company', v_st);
    v_next := seed.ride('ana', 'company', 'searching', now() + interval '2 days');
    TRUNCATE net.sent;
    PERFORM seed.as('owner');
    UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
    RESET ROLE;
    PERFORM rehearsal.ok('B1 ' || v_st || ': the company still pays it', status::text = v_st AND payment_method = 'corporate'
      AND corporate_account_id = seed.id('company') AND driver_id = seed.id('profile'), status::text) FROM rides WHERE id = v_ride;
    PERFORM rehearsal.ok('B2 ' || v_st || ': the scheduled one is canceled', seed.status(v_next) = 'canceled');
    PERFORM rehearsal.ok('B3 ' || v_st || ': no notice about the ride that goes on', NOT EXISTS (
      SELECT 1 FROM net.sent s WHERE s.body #>> '{data,ride_id}' = v_ride::text));
    PERFORM set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
    IF v_st <> 'arrived_at_destination' THEN
      UPDATE rides SET status = 'arrived_at_destination' WHERE id = v_ride;
      PERFORM rehearsal.ok('B4 ' || v_st || ': and it can end', seed.status(v_ride) = 'arrived_at_destination');
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('B', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── C. Who removes, and what is not a removal ───────────────
DO $t$
DECLARE v_ride uuid; v_who text;
BEGIN
  -- boss has a driver account: enforce_ride_transition does not let that role cancel a search.
  FOREACH v_who IN ARRAY ARRAY['owner', 'boss', 'panel'] LOOP
    PERFORM seed.reset();
    v_ride := seed.ride('ana', 'company');
    PERFORM seed.as(v_who);
    UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
    RESET ROLE;
    PERFORM rehearsal.ok('C1 removed by ' || v_who, seed.status(v_ride) = 'canceled', seed.status(v_ride));
  END LOOP;

  PERFORM seed.reset();
  v_ride := seed.ride('ana', 'company');
  PERFORM seed.as('owner');
  DELETE FROM corporate_employees WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  RESET ROLE;
  PERFORM rehearsal.ok('C2 the row is deleted', seed.status(v_ride) = 'canceled');

  PERFORM seed.reset();
  v_ride := seed.ride('ana', 'company');
  PERFORM seed.as('owner');
  UPDATE corporate_employees SET role = 'admin' WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  RESET ROLE;
  PERFORM rehearsal.ok('C3 a change of role cancels nothing', seed.status(v_ride) = 'searching');

  PERFORM seed.reset();
  v_ride := seed.ride('ana', 'company');
  PERFORM seed.as('stranger');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  RESET ROLE;
  PERFORM rehearsal.ok('C4 an admin of another company cannot', seed.status(v_ride) = 'searching');

  -- boss removes himself: he is not the one who created the company.
  PERFORM seed.reset();
  v_ride := seed.ride('boss', 'company');
  PERFORM seed.as('boss');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('boss');
  RESET ROLE;
  PERFORM rehearsal.ok('C5 an admin who leaves gets the notice too', seed.status(v_ride) = 'canceled'
    AND EXISTS (SELECT 1 FROM net.sent s WHERE s.body ->> 'user_id' = seed.id('boss')::text));
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('C', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── D. The reserved money is free again ─────────────────────
DO $t$
DECLARE v_err text;
BEGIN
  PERFORM seed.reset();
  UPDATE wallet_accounts SET balance = 5000 WHERE user_id = seed.id('owner');
  PERFORM seed.ride('ana', 'company', 'searching', now() + interval '3 days', 4000);
  BEGIN
    PERFORM seed.ride('beto', 'company', 'searching', NULL, 3000);
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_err = PG_EXCEPTION_DETAIL;
  END;
  IF v_err IS DISTINCT FROM 'corporate_insufficient_balance' THEN RAISE EXCEPTION 'the reserve does not hold: %', v_err; END IF;
  PERFORM seed.as('owner');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  RESET ROLE;
  BEGIN
    PERFORM seed.ride('beto', 'company', 'searching', NULL, 3000);
  EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('D1 a colleague can use the money she had reserved', false, SQLERRM);
  END;
  PERFORM rehearsal.ok('D2 no money moved', balance = 5000) FROM wallet_accounts WHERE user_id = seed.id('owner');
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('D', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── E. The company is suspended ─────────────────────────────
DO $t$
DECLARE v_ana uuid; v_beto uuid; v_owner uuid; v_other uuid; v_to text;
BEGIN
  FOREACH v_to IN ARRAY ARRAY['suspended', 'rejected', 'pending'] LOOP
    PERFORM seed.reset();
    v_ana := seed.ride('ana', 'company');
    v_owner := seed.ride('owner', 'company', 'searching', now() + interval '2 days');
    v_beto := seed.ride('beto', 'company', 'accepted');
    v_other := seed.ride('ana', 'other', 'searching', now() + interval '2 days');
    PERFORM seed.as('panel');
    UPDATE corporate_accounts SET status = v_to, suspended_reason = 'x' WHERE id = seed.id('company');
    RESET ROLE;
    PERFORM rehearsal.ok('E1 ' || v_to || ': everybody''s rides without a driver are canceled',
      seed.status(v_ana) = 'canceled' AND seed.status(v_owner) = 'canceled', seed.status(v_ana) || ' ' || seed.status(v_owner));
    PERFORM rehearsal.ok('E2 ' || v_to || ': the one with a driver goes on', seed.status(v_beto) = 'accepted');
    PERFORM rehearsal.ok('E3 ' || v_to || ': another company is not touched', seed.status(v_other) = 'searching');
    PERFORM rehearsal.ok('E4 ' || v_to || ': the log says it was the company', count(*) = 2, count(*)::text) FROM rpc_attempt_log
      WHERE rpc_name = 'company_ride_canceled' AND outcome = 'company_not_approved' AND caller_uid = seed.id('panel');
  END LOOP;

  PERFORM seed.reset();
  v_ana := seed.ride('ana', 'company');
  PERFORM seed.as('owner');   -- 00418: the company cannot change its own status, the trigger puts it back
  UPDATE corporate_accounts SET status = 'suspended', monthly_budget_trc = 9000 WHERE id = seed.id('company');
  RESET ROLE;
  PERFORM rehearsal.ok('E5 the company''s own changes cancel nothing', seed.status(v_ana) = 'searching');
  UPDATE corporate_accounts SET status = 'approved', approved_at = now() WHERE id = seed.id('company');
  PERFORM rehearsal.ok('E6 approving an approved company cancels nothing', seed.status(v_ana) = 'searching');
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('E', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── F. What the person who removes sees first ───────────────
DO $t$
DECLARE v_open jsonb; v_code text; v_who text; v_ended uuid;
BEGIN
  PERFORM seed.reset();
  PERFORM seed.ride('ana', 'company', 'accepted');
  PERFORM seed.ride('ana', 'company', 'searching', now() + interval '2 days');
  PERFORM seed.ride('ana', 'company', 'searching', now() + interval '3 days');
  PERFORM seed.ride('ana', 'other', 'searching', now() + interval '3 days');
  PERFORM seed.ride('ana', NULL, 'searching', now() + interval '3 days');
  PERFORM seed.ride('beto', 'company');
  -- Ended ones do not count.
  v_ended := seed.ride('beto', 'company', 'searching', now() + interval '4 days');
  UPDATE rides SET status = 'canceled' WHERE id = v_ended;
  FOREACH v_who IN ARRAY ARRAY['owner', 'boss', 'panel'] LOOP
    PERFORM seed.as(v_who);
    v_open := public.corporate_open_rides(seed.id('company'), seed.id('ana'));
    PERFORM rehearsal.ok('F1 the two numbers, for ' || v_who, v_open = '{"to_cancel": 2, "to_pay": 1}', v_open::text);
    v_open := public.corporate_open_rides(seed.id('company'));
    PERFORM rehearsal.ok('F2 the whole company, for ' || v_who, v_open = '{"to_cancel": 3, "to_pay": 1}', v_open::text);
    RESET ROLE;
  END LOOP;
  FOREACH v_who IN ARRAY ARRAY['ana', 'stranger', 'driver'] LOOP
    v_code := NULL;
    BEGIN
      PERFORM seed.as(v_who);
      PERFORM public.corporate_open_rides(seed.id('company'), seed.id('ana'));
    EXCEPTION WHEN OTHERS THEN v_code := SQLSTATE;
    END;
    PERFORM rehearsal.ok('F3 not for ' || v_who, v_code = '42501', v_code);
  END LOOP;
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('F', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── G. The removal is tied to those numbers ─────────────────
DO $t$
DECLARE v_go uuid; v_wait uuid; v_res jsonb; v_who text; v_code text; v_active boolean; n record;
BEGIN
  PERFORM seed.reset();
  v_go := seed.ride('ana', 'company', 'in_progress');
  v_wait := seed.ride('ana', 'company', 'searching', now() + interval '2 days');
  FOR n IN SELECT * FROM (VALUES (2, 1), (1, 0), (0, 0), (NULL, NULL)) AS t(c, p) LOOP
    PERFORM seed.as('owner');
    v_res := public.remove_corporate_employee(seed.id('company'), seed.id('ana'), n.c, n.p);
    RESET ROLE;
    SELECT is_active INTO v_active FROM corporate_employees WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
    PERFORM rehearsal.ok(format('G1 with %s and %s nothing changes, and it answers the real ones', n.c, n.p),
      v_res = '{"error": "rides_changed", "to_cancel": 1, "to_pay": 1}' AND v_active AND seed.status(v_wait) = 'searching', v_res::text);
  END LOOP;
  FOREACH v_who IN ARRAY ARRAY['ana', 'beto', 'stranger', 'driver'] LOOP
    PERFORM seed.as(v_who);
    v_res := public.remove_corporate_employee(seed.id('company'), seed.id('ana'), 1, 1);
    RESET ROLE;
    PERFORM rehearsal.ok('G2 not by ' || v_who, v_res = '{"error": "not_removed"}' AND seed.status(v_wait) = 'searching', v_res::text);
  END LOOP;
  PERFORM seed.as('boss');
  v_res := public.remove_corporate_employee(seed.id('company'), seed.id('ana'), 1, 1);
  RESET ROLE;
  SELECT is_active INTO v_active FROM corporate_employees WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  PERFORM rehearsal.ok('G3 with the right numbers she is out', v_res = '{"removed": true, "to_cancel": 1, "to_pay": 1}' AND NOT v_active, v_res::text);
  PERFORM rehearsal.ok('G4 one canceled, one goes on', seed.status(v_wait) = 'canceled' AND seed.status(v_go) = 'in_progress');
  PERFORM seed.as('boss');
  v_res := public.remove_corporate_employee(seed.id('company'), seed.id('ana'), 0, 1);
  PERFORM rehearsal.ok('G5 she is already out', v_res = '{"error": "not_removed"}', v_res::text);
  RESET ROLE;

  v_wait := seed.ride('owner', 'company');
  BEGIN
    PERFORM seed.as('boss');
    PERFORM public.remove_corporate_employee(seed.id('company'), seed.id('owner'), 1, 0);
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_code = PG_EXCEPTION_DETAIL;
  END;
  PERFORM rehearsal.ok('G6 never who created the company', v_code = 'corporate_creator_protected' AND seed.status(v_wait) = 'searching', v_code);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('G', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── H. A ride that was being booked at that moment ──────────
-- rehearsal.late(): the ride as it is left when the removal did not see it (the race itself is in races.sql).
CREATE FUNCTION rehearsal.late(p_status text DEFAULT 'searching') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := seed.ride('ana', 'company', p_status);
BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  SET LOCAL session_replication_role = origin;
  INSERT INTO ride_offers (ride_id, driver_profile_id, expires_at) VALUES (v_id, seed.id('profile'), now() + interval '1 minute');
  RETURN v_id;
END $$;

DO $t$
DECLARE v_ride uuid; v_code text; v_res jsonb;
BEGIN
  PERFORM seed.reset();
  v_ride := rehearsal.late();
  PERFORM seed.as('driver');
  v_res := public.accept_ride_v2(v_ride, seed.id('profile'));
  RESET ROLE;
  PERFORM rehearsal.ok('H1 the driver who accepts it reads that it is gone, and it is canceled',
    v_res = '{"error": "ride_already_taken", "status": "canceled"}' AND seed.status(v_ride) = 'canceled', v_res::text);

  -- Any other writer: support assigning a driver, or the server itself.
  PERFORM seed.reset();
  v_ride := rehearsal.late();
  BEGIN
    UPDATE rides SET status = 'accepted', driver_id = seed.id('profile') WHERE id = v_ride;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_code = PG_EXCEPTION_DETAIL;
  END;
  PERFORM rehearsal.ok('H4 nobody else can give it to a driver', v_code = 'corporate_no_longer_pays' AND seed.status(v_ride) = 'searching', v_code);

  PERFORM seed.reset();
  v_ride := seed.ride('ana', 'company');
  INSERT INTO ride_offers (ride_id, driver_profile_id, expires_at) VALUES (v_ride, seed.id('profile'), now() + interval '1 minute');
  PERFORM seed.as('driver');
  v_res := public.accept_ride_v2(v_ride, seed.id('profile'));
  RESET ROLE;
  PERFORM rehearsal.ok('H2 a company ride is accepted as before', (v_res ->> 'success')::boolean AND seed.status(v_ride) = 'accepted', v_res::text);

  PERFORM seed.reset();
  PERFORM rehearsal.late();
  UPDATE rides SET status = 'canceled';
  v_ride := seed.ride('ana', NULL);
  INSERT INTO ride_offers (ride_id, driver_profile_id, expires_at) VALUES (v_ride, seed.id('profile'), now() + interval '1 minute');
  PERFORM seed.as('driver');
  v_res := public.accept_ride_v2(v_ride, seed.id('profile'));
  RESET ROLE;
  PERFORM rehearsal.ok('H3 a ride she pays herself is accepted', (v_res ->> 'success')::boolean, v_res::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('H', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── I. Every minute: what came back to searching ────────────
DO $t$
DECLARE v_ride uuid; v_good uuid; v_n integer;
BEGIN
  PERFORM seed.reset();
  v_ride := rehearsal.late('accepted');
  v_good := seed.ride('beto', 'company', 'searching', now() + interval '2 days');
  v_n := public.cancel_unpaid_company_rides();
  PERFORM rehearsal.ok('I1 the one with a driver is left alone', v_n = 0 AND seed.status(v_ride) = 'accepted', v_n::text);
  UPDATE rides SET status = 'searching', driver_id = NULL WHERE id = v_ride;   -- her driver canceled
  TRUNCATE net.sent;
  v_n := public.cancel_unpaid_company_rides();
  PERFORM rehearsal.ok('I2 without a driver again, it is canceled', v_n = 1 AND seed.status(v_ride) = 'canceled', v_n::text);
  PERFORM rehearsal.ok('I3 with the notice, and the ride of a colleague stays', (SELECT count(*) FROM net.sent) = 1
    AND seed.status(v_good) = 'searching');
  PERFORM rehearsal.ok('I4 a second run finds nothing', public.cancel_unpaid_company_rides() = 0);
  PERFORM rehearsal.ok('I5 it runs every minute', EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cancel-unpaid-company-rides'
    AND schedule = '* * * * *' AND command = 'SELECT public.cancel_unpaid_company_rides();'));
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('I', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── M. Its driver leaves after she was removed ──────────────
-- rehearsal.orphan(): removed while a driver had the ride; then the ride is searching again, as
-- cancel_ride (p_silent false) or release_rides_from_dead_drivers (true) leaves it.
CREATE FUNCTION rehearsal.orphan(p_silent boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM seed.reset();
  v_id := seed.ride('ana', 'company', 'driver_en_route');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  UPDATE rides SET status = 'searching', driver_id = NULL, accepted_at = NULL, last_dispatched_at = NULL WHERE id = v_id;
  IF p_silent THEN
    INSERT INTO dead_driver_releases (ride_id, driver_profile_id, accepted_at, released_at) VALUES (v_id, seed.id('profile'), now(), now() - interval '5 minutes');
  ELSE
    INSERT INTO ride_driver_exclusions VALUES (v_id, seed.id('profile'));
  END IF;
  TRUNCATE net.sent;
  RETURN v_id;
END $$;

DO $t$
DECLARE v_ride uuid; v_res jsonb; v_back uuid; v_code text; v_n integer;
BEGIN
  v_ride := rehearsal.orphan(false);
  v_res := public.dispatch_ride(v_ride);
  PERFORM rehearsal.ok('M1 her driver canceled: nobody else is rung, and the ride is canceled',
    seed.status(v_ride) = 'canceled' AND NOT EXISTS (SELECT 1 FROM ride_offers) AND v_res = '{"error": "company_no_longer_pays"}', v_res::text);
  PERFORM rehearsal.ok('M2 and she is told', (SELECT count(*) FROM net.sent WHERE body ->> 'body' LIKE 'Tu empresa ya no paga%') = 1);

  -- Its driver lost signal: they had it when she was removed, and most come back within minutes (00686).
  v_ride := rehearsal.orphan(true);
  v_res := public.dispatch_ride(v_ride);
  v_n := public.cancel_unpaid_company_rides();
  PERFORM rehearsal.ok('M3 it waits for the driver who lost signal, and is offered to nobody',
    seed.status(v_ride) = 'searching' AND v_n = 0 AND NOT EXISTS (SELECT 1 FROM ride_offers), seed.status(v_ride) || ' ' || v_n);
  BEGIN
    UPDATE rides SET status = 'accepted', driver_id = seed.id('profile2') WHERE id = v_ride;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_code = PG_EXCEPTION_DETAIL;
  END;
  PERFORM rehearsal.ok('M4 and nobody else can be given it', v_code = 'corporate_no_longer_pays', v_code);
  PERFORM seed.as('driver');
  RESET ROLE;   -- update_driver_position and driver_heartbeat call it as their owner
  v_back := public._reclaim_released_ride(seed.id('profile'));
  PERFORM set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
  PERFORM rehearsal.ok('M5 back with signal, the driver has the ride again and the company pays it', v_back = v_ride AND status = 'accepted'
    AND driver_id = seed.id('profile') AND payment_method = 'corporate', status::text) FROM rides WHERE id = v_ride;
  v_n := public.cancel_unpaid_company_rides();
  PERFORM rehearsal.ok('M6 and it goes on', seed.status(v_ride) = 'accepted' AND v_n = 0);

  v_ride := rehearsal.orphan(true);
  UPDATE dead_driver_releases SET released_at = now() - interval '16 minutes';
  v_n := public.cancel_unpaid_company_rides();
  PERFORM rehearsal.ok('M7 the driver did not come back in time: it is canceled', v_n = 1 AND seed.status(v_ride) = 'canceled');

  v_ride := rehearsal.orphan(true);
  INSERT INTO platform_config VALUES ('dead_driver_reclaim_window_min', '0');
  PERFORM public.dispatch_ride(v_ride);
  PERFORM rehearsal.ok('M8 with the return of rides turned off it does not wait', seed.status(v_ride) = 'canceled');
  DELETE FROM platform_config WHERE key = 'dead_driver_reclaim_window_min';

  v_ride := rehearsal.orphan(true);
  INSERT INTO ride_driver_exclusions VALUES (v_ride, seed.id('profile'));
  PERFORM public.dispatch_ride(v_ride);
  PERFORM rehearsal.ok('M9 nor for a driver who cannot have it back', seed.status(v_ride) = 'canceled');

  v_ride := rehearsal.orphan(true);
  UPDATE dead_driver_releases SET reclaimed_at = now();   -- they came back, and then support took the ride from them
  PERFORM public.dispatch_ride(v_ride);
  PERFORM rehearsal.ok('M13 nor for one who already came back', seed.status(v_ride) = 'canceled');

  -- She is removed while the ride waits for the driver: at that moment it has none, and the question said so.
  v_ride := rehearsal.orphan(true);
  UPDATE corporate_employees SET is_active = true WHERE user_id = seed.id('ana');
  PERFORM seed.as('owner');
  v_res := public.remove_corporate_employee(seed.id('company'), seed.id('ana'), 1, 0);
  RESET ROLE;
  PERFORM rehearsal.ok('M10 removed while the driver is silent', v_res ->> 'removed' = 'true' AND seed.status(v_ride) = 'canceled', v_res::text);

  -- A ride somebody pays is offered as before.
  PERFORM seed.reset();
  v_ride := seed.ride('ana', 'company');
  v_res := public.dispatch_ride(v_ride);
  PERFORM rehearsal.ok('M11 a company ride goes out to drivers', (v_res ->> 'offers_created')::integer = 2, v_res::text);
  v_ride := seed.ride('beto', NULL);
  v_res := public.dispatch_ride(v_ride);
  PERFORM rehearsal.ok('M12 and one its rider pays', (v_res ->> 'offers_created')::integer = 2, v_res::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('M', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

CREATE FUNCTION rehearsal.tg_break() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.pickup_address = 'broken' THEN RAISE EXCEPTION 'broken ride'; END IF; RETURN NEW; END $$;
CREATE TRIGGER rehearsal_break BEFORE UPDATE OF status ON public.rides FOR EACH ROW EXECUTE FUNCTION rehearsal.tg_break();
DO $t$
DECLARE v_bad uuid; v_ok uuid; v_n integer; v_err text;
BEGIN
  PERFORM seed.reset();
  v_bad := rehearsal.late();
  UPDATE rides SET pickup_address = 'broken' WHERE id = v_bad;
  BEGIN PERFORM public.cancel_unpaid_company_rides(); EXCEPTION WHEN raise_exception THEN v_err := SQLERRM; END;
  PERFORM rehearsal.ok('I6 when none can be canceled the run fails, so somebody is told', v_err LIKE '%none of the 1 rides%broken ride%', v_err);
  -- and one that fails does not hold another
  SET LOCAL session_replication_role = replica;
  INSERT INTO rides (customer_id, service_type, payment_method, corporate_account_id, pickup_location, pickup_address, dropoff_location, dropoff_address)
    VALUES (seed.id('stranger'), 'auto_standard', 'corporate', seed.id('company'), 'A', 'A', 'B', 'B') RETURNING id INTO v_ok;
  SET LOCAL session_replication_role = origin;
  v_n := public.cancel_unpaid_company_rides();
  PERFORM rehearsal.ok('I7 one ride that fails does not hold the others', v_n = 1 AND seed.status(v_ok) = 'canceled' AND seed.status(v_bad) = 'searching');
  PERFORM rehearsal.ok('I8 and it is in the log', EXISTS (SELECT 1 FROM rpc_attempt_log WHERE rpc_name = 'company_ride_canceled'
    AND outcome = 'failed' AND target_id = v_bad));
  -- The removal is all or nothing: she does not leave while her ride cannot be canceled.
  UPDATE corporate_employees SET is_active = true WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  v_err := NULL;
  BEGIN
    PERFORM seed.as('owner');
    UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  EXCEPTION WHEN raise_exception THEN v_err := SQLERRM;
  END;
  RESET ROLE;
  PERFORM rehearsal.ok('I9 the removal and the cancellation go together', v_err = 'broken ride' AND is_active, v_err) FROM corporate_employees
    WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('I6-I9', false, SQLSTATE || ' ' || SQLERRM);
END $t$;
DROP TRIGGER rehearsal_break ON public.rides;

-- ── J. It is not "nobody took your ride" ────────────────────
DO $t$
DECLARE v_ride uuid; v_old uuid;
BEGIN
  PERFORM seed.reset();
  v_ride := seed.ride('ana', 'company');
  UPDATE rides SET created_at = now() - interval '10 minutes' WHERE id = v_ride;
  PERFORM seed.as('owner');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  RESET ROLE;
  PERFORM rehearsal.ok('J1 "Sin chofer" does not list it, so there is no apology nor coupon',
    seed.status(v_ride) = 'canceled' AND NOT EXISTS (SELECT 1 FROM _missed_rider_summary(seed.id('ana'))));
  UPDATE rides SET cancellation_reason = 'searching_abandoned' WHERE id = v_ride;
  PERFORM rehearsal.ok('J2 a search nobody took still counts', EXISTS (SELECT 1 FROM _missed_rider_summary(seed.id('ana')) s WHERE s.eligible));
  UPDATE rides SET cancellation_reason = NULL WHERE id = v_ride;
  PERFORM rehearsal.ok('J3 and one without a reason', EXISTS (SELECT 1 FROM _missed_rider_summary(seed.id('ana'))));

  -- Somebody with an older search nobody took: the coupon is for that kind of ride, not for this one.
  PERFORM seed.reset();
  v_old := seed.ride('ana', 'company');
  UPDATE rides SET status = 'canceled', cancellation_reason = 'searching_abandoned', created_at = now() - interval '5 days', canceled_at = now() - interval '5 days' WHERE id = v_old;
  v_ride := seed.ride('ana', 'company');
  UPDATE rides SET created_at = now() - interval '10 minutes' WHERE id = v_ride;
  PERFORM seed.as('owner');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  RESET ROLE;
  PERFORM public.grant_missed_ride_apologies();
  PERFORM rehearsal.ok('J4 the automatic apology skips it', seed.status(v_ride) = 'canceled' AND NOT EXISTS (SELECT 1 FROM missed_ride_auto_apologies));
  UPDATE rides SET cancellation_reason = 'searching_abandoned' WHERE id = v_ride;
  PERFORM public.grant_missed_ride_apologies();
  PERFORM rehearsal.ok('J5 and still goes to a search nobody took', EXISTS (SELECT 1 FROM missed_ride_auto_apologies WHERE ride_id = v_ride AND outcome = 'granted'));
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('J', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── K. The other cancellations say what they said ───────────
DO $t$
DECLARE v_ride uuid;
BEGIN
  PERFORM seed.reset();
  v_ride := seed.ride('ana', NULL);
  UPDATE rides SET status = 'canceled', cancellation_reason = 'admin_cancel', canceled_by = seed.id('panel') WHERE id = v_ride;
  PERFORM rehearsal.ok('K1 canceled by the team', count(*) = 1 AND min(body ->> 'title') = 'Viaje cancelado'
    AND min(body ->> 'body') = 'Tu viaje fue cancelado', min(body ->> 'body')) FROM net.sent;
  TRUNCATE net.sent;
  v_ride := seed.ride('beto', NULL);
  UPDATE rides SET status = 'canceled', canceled_by = seed.id('beto') WHERE id = v_ride;
  PERFORM rehearsal.ok('K2 their own cancel sends nothing', NOT EXISTS (SELECT 1 FROM net.sent));
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('K', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── O. The SMS ──────────────────────────────────────────────
DO $t$
DECLARE r record; v_ride uuid;
BEGIN
  PERFORM seed.reset();
  UPDATE users SET phone = '+5355550133' WHERE id = seed.id('ana');
  PERFORM seed.ride('ana', 'company');
  PERFORM seed.ride('ana', 'company', 'searching', '2027-02-01 02:05:00+00', 2000, 'cargo');
  PERFORM seed.as('owner');
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  RESET ROLE;
  FOR r IN SELECT * FROM (VALUES
      ('TriciGo: Tu empresa ya no paga el viaje. Puedes pedirlo de nuevo y pagarlo por tu cuenta.'),
      ('TriciGo: Tu empresa ya no paga el envío del 31/01 a las 10:05 p. m. Puedes pedirlo de nuevo y pagarlo por tu cuenta.')) AS t(body) LOOP
    PERFORM rehearsal.ok('O1 the SMS says why', EXISTS (SELECT 1 FROM net.sent s WHERE s.url LIKE '%/send-sms'
      AND s.body ->> 'body' = r.body AND s.body ->> 'phone' = '+5355550133' AND s.body ->> 'event_type' = 'company_stopped_paying'),
      (SELECT string_agg(s.body ->> 'body', ' | ') FROM net.sent s WHERE s.url LIKE '%/send-sms'));
  END LOOP;
  -- An SMS goes out in UCS-2 (00819): 134 characters in two parts. The second text is the longest there is.
  PERFORM rehearsal.ok('O2 in two parts at most', max(length(s.body ->> 'body')) <= 134 AND count(*) = 2,
    string_agg(length(s.body ->> 'body')::text, ', ')) FROM net.sent s WHERE s.url LIKE '%/send-sms';

  PERFORM seed.reset();
  UPDATE users SET phone = '+5355550133' WHERE id = seed.id('ana');
  v_ride := seed.ride('ana', NULL);
  UPDATE rides SET status = 'canceled', cancellation_reason = 'admin_cancel' WHERE id = v_ride;
  PERFORM rehearsal.ok('O3 the other cancellations say what they said', min(s.body ->> 'body') = 'TriciGo: Tu viaje fue cancelado.'
    AND min(s.body ->> 'event_type') = 'canceled_by_driver', min(s.body ->> 'body')) FROM net.sent s WHERE s.url LIKE '%/send-sms';
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.ok('O', false, SQLSTATE || ' ' || SQLERRM);
END $t$;

-- ── L. Who may call what ────────────────────────────────────
DO $t$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('public._company_pays_for(uuid,uuid)', false), ('public._cancel_unpaid_company_ride(uuid,text)', false),
      ('public._refuse_unpaid_company_ride(rides)', false),
      ('public._ride_silent_driver(uuid)', false), ('public._company_stopped_paying_text(rides)', false), ('public.cancel_unpaid_company_rides()', false),
      ('public.corporate_open_rides(uuid,uuid)', true), ('public.remove_corporate_employee(uuid,uuid,integer,integer)', true)
    ) AS t(fn, apps)
  LOOP
    PERFORM rehearsal.ok('L1 ' || r.fn, to_regprocedure(r.fn) IS NOT NULL
      AND has_function_privilege('authenticated', to_regprocedure(r.fn), 'EXECUTE') = r.apps
      AND NOT has_function_privilege('anon', to_regprocedure(r.fn), 'EXECUTE')
      AND has_function_privilege('service_role', to_regprocedure(r.fn), 'EXECUTE'));
  END LOOP;
END $t$;

\ir races.sql
