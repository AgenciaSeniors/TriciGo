-- Included by tests.sql: two sessions at once, through dblink. The first one holds its transaction open
-- until the second one is waiting for it, or has finished, so nothing depends on how fast the machine is.
CREATE EXTENSION dblink;
CREATE TABLE rehearsal.race (ride_id uuid);
GRANT SELECT ON rehearsal.race TO PUBLIC;
SELECT dblink_connect(c, format('host=127.0.0.1 port=%s dbname=%s user=%s', inet_server_port(), current_database(), session_user))
FROM (VALUES ('one'), ('two')) AS t(c);

-- Answers what the second session was told, after 'waited: ' if it had to wait. Each statement returns
-- one text. p_then: what the first one does before it commits, with the second waiting or finished.
CREATE FUNCTION rehearsal.race(p_who1 text, p_first text, p_who2 text, p_second text, p_then text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_pid integer; v_first text; v_answer text; v_blocked boolean := false;
BEGIN
  PERFORM dblink_exec('one', 'BEGIN'), dblink_exec('two', 'BEGIN');
  PERFORM * FROM dblink('one', format('SELECT seed.as(%L)::text', p_who1)) AS t(r text);
  PERFORM * FROM dblink('two', format('SELECT seed.as(%L)::text', p_who2)) AS t(r text);
  SELECT r INTO v_pid FROM dblink('two', 'SELECT pg_backend_pid()') AS t(r integer);

  SELECT r INTO v_first FROM dblink('one', p_first, false) AS t(r text);
  IF v_first IS NULL THEN
    v_answer := 'the first one did nothing: ' || dblink_error_message('one');
    PERFORM dblink_exec('one', 'ROLLBACK'), dblink_exec('two', 'ROLLBACK');
    RETURN v_answer;
  END IF;
  PERFORM dblink_send_query('two', p_second);
  FOR i IN 1..400 LOOP
    v_blocked := EXISTS (SELECT 1 FROM pg_locks WHERE pid = v_pid AND NOT granted);
    EXIT WHEN v_blocked OR dblink_is_busy('two') = 0;
    PERFORM pg_sleep(0.05);
  END LOOP;
  IF v_blocked THEN
    IF p_then IS NOT NULL THEN PERFORM * FROM dblink('one', p_then, false) AS t(r text); END IF;
    PERFORM dblink_exec('one', 'COMMIT', false);
  END IF;
  SELECT r INTO v_answer FROM dblink_get_result('two', false) AS t(r text);
  IF v_answer IS NULL THEN v_answer := dblink_error_message('two'); END IF;
  PERFORM * FROM dblink_get_result('two', false) AS t(r text);
  PERFORM dblink_exec('two', 'COMMIT', false);
  IF NOT v_blocked THEN
    IF p_then IS NOT NULL THEN PERFORM * FROM dblink('one', p_then, false) AS t(r text); END IF;
    PERFORM dblink_exec('one', 'COMMIT');
  END IF;
  RETURN CASE WHEN v_blocked THEN 'waited: ' ELSE '' END || v_answer;
END $$;

-- What accept_ride_v2 does first.
CREATE FUNCTION rehearsal.hold() RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN PERFORM 1 FROM rides WHERE id = (SELECT ride_id FROM rehearsal.race) FOR UPDATE; RETURN 'held'; END $$;
CREATE FUNCTION rehearsal.she_cancels() RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN UPDATE rides SET status = 'canceled', cancellation_reason = 'changed_plans', canceled_by = seed.id('ana'); RETURN 'done'; END $$;
CREATE FUNCTION rehearsal.sweep() RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN public.cancel_unpaid_company_rides()::text; END $$;

-- How the ride and the person ended.
CREATE FUNCTION rehearsal.ended() RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT (SELECT string_agg(status || coalesce(' ' || cancellation_reason, ''), ',') FROM rides) || ', ' ||
         (SELECT CASE WHEN is_active THEN 'in' ELSE 'out' END FROM corporate_employees
           WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana')) $$;
CREATE PROCEDURE rehearsal.prepare() LANGUAGE plpgsql AS $$
DECLARE v_ride uuid;
BEGIN
  PERFORM seed.reset();
  v_ride := seed.ride('ana', 'company');
  TRUNCATE rehearsal.race;
  INSERT INTO rehearsal.race VALUES (v_ride);
  INSERT INTO ride_offers (ride_id, driver_profile_id, expires_at) VALUES (v_ride, seed.id('profile'), now() + interval '5 minutes');
  COMMIT;
END $$;

DO $t$
DECLARE
  c_accept   CONSTANT text := $q$SELECT public.accept_ride_v2((SELECT ride_id FROM rehearsal.race), seed.id('profile'))::text$q$;
  c_old_app  CONSTANT text := $q$UPDATE corporate_employees SET is_active = false
    WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana') RETURNING 'updated'$q$;
  c_remove   CONSTANT text := $q$SELECT public.remove_corporate_employee(seed.id('company'), seed.id('ana'), 1, 0)::text$q$;
  c_suspend  CONSTANT text := $q$UPDATE corporate_accounts SET status = 'suspended' WHERE id = seed.id('company') RETURNING 'updated'$q$;
  c_book     CONSTANT text := $q$INSERT INTO rides (customer_id, service_type, payment_method, corporate_account_id, pickup_location,
    pickup_address, dropoff_location, dropoff_address, estimated_fare_cup, estimated_fare_trc)
    VALUES (seed.id('ana'), 'auto_standard', 'corporate', seed.id('company'), 'A', 'A', 'B', 'B', 2000, 2000) RETURNING 'booked'$q$;
  v_said text; v_ride uuid;
BEGIN
  CALL rehearsal.prepare();
  v_said := rehearsal.race('driver', c_accept, 'owner', c_old_app);
  PERFORM rehearsal.ok('R1 the driver accepted first: the ride goes on, and she is out',
    rehearsal.ended() = 'accepted, out' AND v_said = 'waited: updated', rehearsal.ended() || ' / ' || v_said);

  CALL rehearsal.prepare();
  v_said := rehearsal.race('owner', c_old_app, 'driver', c_accept);
  PERFORM rehearsal.ok('R2 she was removed first: the ride is canceled, and the driver is told it is gone',
    rehearsal.ended() = 'canceled company_no_longer_pays, out' AND v_said LIKE 'waited: %ride_already_taken%', rehearsal.ended() || ' / ' || v_said);

  -- What the question showed stopped being true, so nothing happens and it answers the new numbers.
  CALL rehearsal.prepare();
  v_said := rehearsal.race('driver', c_accept, 'owner', c_remove);
  PERFORM rehearsal.ok('R3 a driver accepted while the question was on screen: she is still in', rehearsal.ended() = 'accepted, in'
    AND v_said = 'waited: {"error": "rides_changed", "to_pay": 1, "to_cancel": 0}', rehearsal.ended() || ' / ' || v_said);

  CALL rehearsal.prepare();
  v_said := rehearsal.race('owner', c_remove, 'driver', c_accept);
  PERFORM rehearsal.ok('R4 removed with the new function first', rehearsal.ended() = 'canceled company_no_longer_pays, out'
    AND v_said LIKE 'waited: %ride_already_taken%', rehearsal.ended() || ' / ' || v_said);

  CALL rehearsal.prepare();
  v_said := rehearsal.race('driver', c_accept, 'panel', c_suspend);
  PERFORM rehearsal.ok('R5 the driver accepted before the company was suspended, which waits for nobody', rehearsal.ended() = 'accepted, in'
    AND v_said = 'updated', rehearsal.ended() || ' / ' || v_said);

  CALL rehearsal.prepare();
  v_said := rehearsal.race('panel', c_suspend, 'driver', c_accept);
  PERFORM rehearsal.ok('R6 the company was suspended first', rehearsal.ended() = 'canceled company_no_longer_pays, in'
    AND v_said LIKE 'waited: %ride_already_taken%', rehearsal.ended() || ' / ' || v_said);

  -- Two people remove her at once: the second one finds her out, and nobody waits for ever.
  CALL rehearsal.prepare();
  v_said := rehearsal.race('owner', c_remove, 'boss', c_remove);
  PERFORM rehearsal.ok('R7 removed twice at once', rehearsal.ended() = 'canceled company_no_longer_pays, out'
    AND v_said = 'waited: {"error": "not_removed"}', rehearsal.ended() || ' / ' || v_said);

  -- She has two rides, offered to the same driver, who accepts one while she is removed. Closing the
  -- offer of the other one writes that driver's row, which accepting needs.
  CALL rehearsal.prepare();
  v_ride := seed.ride('ana', 'company', p_at => now() + interval '1 hour');
  UPDATE rides SET id = '00000000-0000-4000-8000-000000000001' WHERE id = v_ride;
  INSERT INTO ride_offers (ride_id, driver_profile_id, expires_at) VALUES
    ('00000000-0000-4000-8000-000000000001', seed.id('profile'), now() + interval '5 minutes');
  COMMIT;
  v_said := rehearsal.race('driver', 'SELECT rehearsal.hold()', 'owner', c_old_app, c_accept);
  PERFORM rehearsal.ok('R10 removed while a driver of two of her rides accepts one', (SELECT string_agg(status::text, ',' ORDER BY id) FROM rides)
    = 'canceled,accepted' AND v_said = 'waited: updated', rehearsal.ended() || ' / ' || v_said);

  -- A driver with offers for two rides of the company accepts one while the company is suspended.
  -- Suspending does not wait for that ride (whoever ends a ride needs the company's row to be paid):
  -- it cancels the other one, and the driver reads that theirs is gone.
  CALL rehearsal.prepare();
  v_ride := seed.ride('beto', 'company');
  UPDATE rides SET id = '00000000-0000-4000-8000-000000000001' WHERE id = v_ride;
  INSERT INTO ride_offers (ride_id, driver_profile_id, expires_at) VALUES
    ('00000000-0000-4000-8000-000000000001', seed.id('profile'), now() + interval '5 minutes');
  COMMIT;
  v_said := rehearsal.race('driver', 'SELECT rehearsal.hold()', 'panel', c_suspend, c_accept);
  PERFORM rehearsal.ok('R11 suspended while a driver of two of its rides accepts one', (SELECT string_agg(status::text, ',' ORDER BY id) FROM rides)
    = 'canceled,canceled' AND v_said = 'updated', rehearsal.ended() || ' / ' || v_said);

  -- She cancels it herself while the job of every minute is about to: hers stands, with her reason.
  CALL rehearsal.prepare();
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE corporate_employees SET is_active = false WHERE corporate_account_id = seed.id('company') AND user_id = seed.id('ana');
  PERFORM set_config('session_replication_role', 'origin', true);
  COMMIT;
  v_said := rehearsal.race('ana', 'SELECT rehearsal.she_cancels()', 'owner', 'SELECT rehearsal.sweep()');
  PERFORM rehearsal.ok('R12 canceled by her at that moment', rehearsal.ended() = 'canceled changed_plans, out' AND v_said = 'waited: 0',
    rehearsal.ended() || ' / ' || v_said);

  -- She books at that same moment. The removal cannot see the ride: the next minute cancels it (and a
  -- driver who accepts before is refused, H1).
  CALL rehearsal.prepare();
  ALTER TABLE rides DISABLE ROW LEVEL SECURITY;
  GRANT INSERT ON rides TO authenticated;
  TRUNCATE rides, ride_offers;
  COMMIT;
  v_said := rehearsal.race('ana', c_book, 'owner', c_old_app);
  PERFORM rehearsal.ok('R8 (the case itself) booked while she was being removed', rehearsal.ended() = 'searching, out', rehearsal.ended() || ' / ' || v_said);
  BEGIN PERFORM public.cancel_unpaid_company_rides(); EXCEPTION WHEN undefined_function THEN NULL; END;
  PERFORM rehearsal.ok('R9 the next minute cancels it', rehearsal.ended() = 'canceled company_no_longer_pays, out', rehearsal.ended());
  REVOKE INSERT ON rides FROM authenticated;
  ALTER TABLE rides ENABLE ROW LEVEL SECURITY;
END $t$;

SELECT dblink_disconnect(c) FROM (VALUES ('one'), ('two')) AS t(c);
