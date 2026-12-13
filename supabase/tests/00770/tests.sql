SET ROLE postgres;
INSERT INTO users (id, full_name, is_test) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Test Requester', false),
  ('10000000-0000-0000-0000-000000000002', 'Leo Ramos', false),
  ('10000000-0000-0000-0000-000000000003', 'Other Requester', false),
  ('10000000-0000-0000-0000-000000000004', 'Third Requester', false),
  ('10000000-0000-0000-0000-000000000005', 'QA Requester', true),
  ('10000000-0000-0000-0000-000000000006', 'QA Recipient', true);
INSERT INTO driver_profiles VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002');
INSERT INTO vehicles VALUES ('20000000-0000-0000-0000-000000000002', 'Kia', 'Picanto', 'P000001');
INSERT INTO auth.users VALUES ('10000000-0000-0000-0000-000000000006', '12025550125', now());

CREATE FUNCTION pg_temp.create_guest(p_ride uuid, p_requester uuid, p_phone text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO rides (id, customer_id, requester_rides_along, passenger_name, passenger_phone)
  VALUES (p_ride, p_requester, false, 'Mara Perez', p_phone);
$$;
CREATE FUNCTION pg_temp.accept_guest(p_ride uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE rides SET status = 'accepted', accepted_at = clock_timestamp(),
    driver_id = '20000000-0000-0000-0000-000000000001',
    vehicle_id = '20000000-0000-0000-0000-000000000002', share_token = 'abc123abc123abc123abc123'
  WHERE id = p_ride;
$$;
CREATE FUNCTION pg_temp.send_fixture(p_requester uuid, p_phone text, p_outcome text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_ride uuid := gen_random_uuid();
BEGIN
  PERFORM pg_temp.create_guest(v_ride, p_requester, p_phone);
  PERFORM pg_temp.accept_guest(v_ride);
  IF (SELECT outcome FROM guest_ride_sms_claims WHERE ride_id = v_ride) IS DISTINCT FROM p_outcome THEN
    RAISE EXCEPTION 'Wrong SMS outcome for fixture ride %', v_ride;
  END IF;
  UPDATE rides SET status = 'completed' WHERE id = v_ride;
END;
$$;

DO $$
DECLARE
  v_ride constant uuid := '30000000-0000-0000-0000-000000000001';
  v_expected constant text := 'TriciGo: Te recoge Leo R. en Kia Picanto, chapa P000001. Sigue tu viaje: https://tricigo.com/track/share/abc123abc123abc123abc123';
BEGIN
  PERFORM pg_temp.create_guest(v_ride, '10000000-0000-0000-0000-000000000001', '5551-2345');
  IF EXISTS (SELECT 1 FROM sms_queue) THEN RAISE EXCEPTION 'Sent before acceptance'; END IF;
  PERFORM pg_temp.accept_guest(v_ride);
  IF (SELECT count(*) FROM sms_queue) <> 1 OR NOT EXISTS (
    SELECT 1 FROM sms_queue WHERE job = 'guest_ride_accepted'
      AND body = jsonb_build_object('ride_id', v_ride, 'event_type', 'guest_ride_accepted')
  ) THEN RAISE EXCEPTION 'Guest acceptance did not queue exactly one contact-free event'; END IF;
  IF (SELECT (phone, body) FROM claim_guest_ride_sms(v_ride))
     IS DISTINCT FROM ('+5355512345'::text, v_expected) THEN RAISE EXCEPTION 'Unexpected guest SMS'; END IF;
  IF EXISTS (SELECT 1 FROM claim_guest_ride_sms(v_ride)) THEN RAISE EXCEPTION 'Duplicate provider claim'; END IF;
  UPDATE rides SET status = 'searching' WHERE id = v_ride;
  PERFORM pg_temp.accept_guest(v_ride);
  IF (SELECT count(*) FROM sms_queue) <> 1 THEN RAISE EXCEPTION 'Reassignment queued a second SMS'; END IF;
  UPDATE rides SET status = 'completed' WHERE id = v_ride;

  -- Three requester charges total, and exactly two across spellings of the same number.
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000003', '5355512345', 'queued');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000004', '+53 5551 2345', 'suppressed');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000004', '+12025550123', 'queued');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000001', '+12025550121', 'queued');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000001', '+12025550122', 'queued');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000001', '+12025550124', 'suppressed');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000003', '+12025550124', 'queued');
  IF (SELECT count FROM rate_limits WHERE key = 'guest-ride-requester:10000000-0000-0000-0000-000000000004') <> 1 THEN
    RAISE EXCEPTION 'A number-capped ride consumed requester budget';
  END IF;
  IF EXISTS (SELECT 1 FROM rate_limits WHERE key LIKE 'guest-ride-destination:%' AND key !~ ':[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'Destination budget key is not a digest';
  END IF;

  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000005', '+12025550124', 'suppressed');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000004', '+12025550125', 'suppressed');
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000005', '+12025550125', 'queued');

  BEGIN
    PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000004', '+12025550126', 'queued');
    RAISE SQLSTATE 'P7001';
  EXCEPTION WHEN SQLSTATE 'P7001' THEN NULL;
  END;
  PERFORM pg_temp.send_fixture('10000000-0000-0000-0000-000000000004', '+12025550126', 'queued');
  IF (SELECT count FROM rate_limits WHERE key = 'guest-ride-requester:10000000-0000-0000-0000-000000000004') <> 2 THEN
    RAISE EXCEPTION 'Rolled-back queue consumed requester budget';
  END IF;
  IF (SELECT count(*) FROM sms_queue) <> 8 THEN RAISE EXCEPTION 'Unexpected final queue length'; END IF;

  IF has_function_privilege('authenticated', 'public.claim_guest_ride_sms(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.claim_guest_ride_sms(uuid)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.guest_ride_sms_claims', 'SELECT') THEN
    RAISE EXCEPTION 'Guest SMS payload or claim is exposed to an API role';
  END IF;
END;
$$;
RESET ROLE;
