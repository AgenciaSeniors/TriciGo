-- Checks of the rehearsal of 00743. The rides move through the real triggers, and every SMS or
-- e-mail they queue is a row of net._calls (the stub of net.http_post).
-- One transaction, so the day of the counter cannot change halfway.
BEGIN;

CREATE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END
$f$;

-- A rider with one contact, and a ride still searching.
CREATE FUNCTION pg_temp.new_ride(p_phone text, p_email text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE
  v_rider uuid := gen_random_uuid();
  v_ride uuid;
BEGIN
  INSERT INTO public.users (id, full_name) VALUES (v_rider, 'María Pérez');
  INSERT INTO public.trusted_contacts (user_id, name, phone, email) VALUES (v_rider, 'Ana Gómez', p_phone, p_email);
  INSERT INTO public.rides (customer_id) VALUES (v_rider) RETURNING id INTO v_ride;
  RETURN v_ride;
END
$f$;
CREATE FUNCTION pg_temp.move(p_ride uuid, p_status text) RETURNS void LANGUAGE sql AS $f$
  UPDATE public.rides SET status = p_status::public.ride_status WHERE id = p_ride
$f$;
CREATE FUNCTION pg_temp.calls(p_function text) RETURNS text LANGUAGE sql AS $f$
  SELECT count(*)::text FROM net._calls WHERE url LIKE '%/' || p_function
$f$;
CREATE FUNCTION pg_temp.counted() RETURNS text LANGUAGE sql AS $f$
  SELECT COALESCE(sum(count), 0)::text FROM public.rate_limits
  WHERE key = 'trusted-contact-sms:abroad' AND window_start > now() - interval '1 day'
$f$;

DO $cases$
DECLARE
  v_ride  uuid;
  v_phone text;
  v_rider uuid;
BEGIN
  -- S: users.phone of a new account, as GoTrue creates it.
  INSERT INTO auth.users (id, phone) VALUES
    ('00000000-0000-0000-0000-0000000000c1', '34612345678'),
    ('00000000-0000-0000-0000-0000000000c2', '5355550122'),
    ('00000000-0000-0000-0000-0000000000c3', NULL),
    ('00000000-0000-0000-0000-0000000000c4', '');
  PERFORM pg_temp.expect('S1 a number from abroad keeps its +', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000c1'), '+34612345678');
  PERFORM pg_temp.expect('S2 a Cuban number stays as before', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000c2'), '+5355550122');
  PERFORM pg_temp.expect('S3 an account without a phone has none', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000c3'), NULL);
  PERFORM pg_temp.expect('S4 an empty phone is none', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000c4'), NULL);

  -- B: the accounts that were there (scaffold).
  PERFORM pg_temp.expect('B1 a confirmed number from abroad gets one +', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000b1'), '+12025550140');
  PERFORM pg_temp.expect('B2 a number never confirmed stays', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000b2'), '12025550141');
  PERFORM pg_temp.expect('B3 a number the account did not confirm stays', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000b3'), '12025550199');
  PERFORM pg_temp.expect('B4 a Cuban number stays', (SELECT phone FROM public.users WHERE id = '00000000-0000-0000-0000-0000000000b4'), '+5355550111');

  -- C: the cap. Yesterday's count, full, does not matter today.
  INSERT INTO public.rate_limits (key, window_start, count)
  VALUES ('trusted-contact-sms:abroad', to_timestamp((floor(extract(epoch FROM now()) / 86400) - 1) * 86400), 20);
  FOREACH v_phone IN ARRAY ARRAY['55550122', '5355550122', '+53 5 555 0122', '+5363123456', '+5378612345', '78612345'] LOOP
    PERFORM pg_temp.move(pg_temp.new_ride(v_phone), 'accepted');
  END LOOP;
  PERFORM pg_temp.expect('C1 Cuban contacts get their SMS', pg_temp.calls('send-sms'), '6');
  PERFORM pg_temp.expect('C2 and do not count', pg_temp.counted(), '0');

  -- 10 rides of 10 riders, started and finished: 20 SMS.
  FOR i IN 1..10 LOOP
    v_ride := pg_temp.new_ride('+34612345678');
    PERFORM pg_temp.move(v_ride, 'accepted');
    PERFORM pg_temp.move(v_ride, 'completed');
  END LOOP;
  PERFORM pg_temp.expect('C3 the first 20 to numbers from abroad go out', pg_temp.calls('send-sms'), '26');
  PERFORM pg_temp.expect('C4 nothing is held back until then', (SELECT count(*)::text FROM public.rpc_attempt_log), '0');

  -- The 21st and 22nd, from a client's own UPDATE.
  v_ride := pg_temp.new_ride('+1 (202) 555-0150');
  SELECT customer_id INTO v_rider FROM public.rides WHERE id = v_ride;
  SET LOCAL ROLE authenticated;
  UPDATE public.rides SET status = 'accepted' WHERE id = v_ride;
  UPDATE public.rides SET status = 'completed' WHERE id = v_ride;
  RESET ROLE;
  PERFORM pg_temp.expect('C5 past 20, the SMS are held back', pg_temp.calls('send-sms'), '26');
  PERFORM pg_temp.expect('C6 the ride goes on', (SELECT status::text FROM public.rides WHERE id = v_ride), 'completed');
  PERFORM pg_temp.expect('C7 each one leaves its trace, without the number',
    (SELECT string_agg(outcome || ' ' || (caller_uid = v_rider)::text || ' ' || metadata::text, '; ' ORDER BY id)
     FROM public.rpc_attempt_log WHERE rpc_name = 'trusted_contact_sms' AND target_id = v_ride),
    'held_back true {"event": "trusted_contact_share", "reason": "abroad_daily_cap"}; '
    'held_back true {"event": "trip_completed_safe", "reason": "abroad_daily_cap"}');

  -- With the cap used up, everything else still goes out.
  INSERT INTO public.trusted_contacts (user_id, name, phone) VALUES (v_rider, 'Luis Díaz', '+5355550133');
  UPDATE public.rides SET status = 'searching' WHERE id = v_ride;
  PERFORM pg_temp.move(v_ride, 'accepted');
  PERFORM pg_temp.expect('C8 the Cuban contact of the same rider hears', pg_temp.calls('send-sms'), '27');
  v_phone := pg_temp.counted();
  PERFORM pg_temp.move(pg_temp.new_ride('+34612345678', 'ana@contact.test'), 'accepted');
  PERFORM pg_temp.expect('C9 a contact with an e-mail gets the e-mail', pg_temp.calls('send-email'), '1');
  INSERT INTO public.incident_reports (type, reported_by, ride_id) VALUES ('sos', v_rider, v_ride);
  PERFORM pg_temp.expect('C10 an SOS reaches both contacts, the one abroad too',
    (SELECT string_agg(body->>'phone', ' ' ORDER BY body->>'phone' COLLATE "C") FROM net._calls WHERE body->>'event_type' = 'sos_alert'),
    '+1 (202) 555-0150 +5355550133');
  PERFORM pg_temp.expect('C11 neither the e-mail nor the SOS counts', pg_temp.counted(), v_phone);
END
$cases$;

-- E: an error in the counter holds back the SMS abroad, and nothing else.
DO $break$
DECLARE
  v_rides uuid[] := ARRAY[pg_temp.new_ride('+34612345678'), pg_temp.new_ride('55550122')];
  v_before int := pg_temp.calls('send-sms')::int;
BEGIN
  ALTER TABLE public.rate_limits RENAME TO rate_limits_gone;
  PERFORM pg_temp.move(r, 'accepted') FROM unnest(v_rides) r;
  ALTER TABLE public.rate_limits_gone RENAME TO rate_limits;
  PERFORM pg_temp.expect('E1 only the Cuban contact gets the SMS', (pg_temp.calls('send-sms')::int - v_before)::text, '1');
  PERFORM pg_temp.expect('E2 both rides go on', (SELECT count(*)::text FROM public.rides WHERE id = ANY (v_rides) AND status = 'accepted'), '2');
  PERFORM pg_temp.expect('E3 the trace says why',
    (SELECT metadata::text FROM public.rpc_attempt_log WHERE target_id = v_rides[1]),
    '{"event": "trusted_contact_share", "reason": "limiter_error", "sqlstate": "42P01"}');
END
$break$;

COMMIT;
