-- Checks of 00888. What does not hold goes to rehearsal._t_fail. Everything runs as the service role, as the two
-- webhooks do, with the receipts stored by the real apply_digits_sms_receipt and apply_d7_sms_receipt.
CREATE OR REPLACE FUNCTION pg_temp.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

-- A notice that p_provider accepted p_ago ago, as send-sms leaves it, with its ride in p_ride ('' is none).
CREATE OR REPLACE FUNCTION rehearsal.noticed(p_id text, p_event text, p_phone text, p_provider text DEFAULT 'digits',
  p_ride text DEFAULT 'in_progress', p_ago interval DEFAULT '20 seconds', p_user uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_ride uuid;
BEGIN
  IF p_ride <> '' THEN INSERT INTO public.rides (status) VALUES (p_ride::public.ride_status) RETURNING id INTO v_ride; END IF;
  INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at) VALUES (p_id, p_phone, p_provider, 'sent', now() - p_ago);
  INSERT INTO public.sms_log (user_id, phone, message_body, ride_id, event_type, twilio_sid, status, created_at)
  VALUES (p_user, p_phone, 'text of ' || p_id, v_ride, p_event, p_id, 'sent', now() - p_ago);
  RETURN v_ride;
END $$;
CREATE OR REPLACE FUNCTION rehearsal.failed(p_id text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT provider FROM public.sms_deliveries WHERE request_id = p_id) = 'd7' THEN
    PERFORM public.apply_d7_sms_receipt(p_id, 'un_delivered', '{"status": "un_delivered"}');
  ELSE
    PERFORM public.apply_digits_sms_receipt(p_id, 6, '2027-01-02T12:05:23.886307600Z', '{"status": 6}');
  END IF;
END $$;
GRANT USAGE ON SCHEMA rehearsal TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO service_role;

DO $t$
DECLARE
  v_got   jsonb;
  v_way   record;
  v_case  record;
  v_event text;
  v_row   record;
  v_user  uuid := gen_random_uuid();
BEGIN
  IF to_regprocedure('public.claim_notice_rescue(text)') IS NULL THEN
    PERFORM pg_temp.fail('A1 a notice that could not be delivered can go out again');
    RETURN;
  END IF;
  SET LOCAL ROLE service_role;

  -- The same in both directions, and one message is one row.
  FOR v_way IN SELECT * FROM (VALUES ('digits', 'd7'), ('d7', 'digits')) AS w(failed, other) LOOP
    PERFORM rehearsal.noticed('a-' || v_way.failed, 'trusted_contact_share', '+5355510001', v_way.failed);
    IF (public.claim_notice_rescue('a-' || v_way.failed) ->> 'claimed')::boolean THEN
      PERFORM pg_temp.fail('A0 not before its receipt says that it failed', v_way.failed);
    END IF;
    PERFORM rehearsal.failed('a-' || v_way.failed);
    v_got := public.claim_notice_rescue('a-' || v_way.failed);
    IF v_got IS DISTINCT FROM jsonb_build_object('claimed', true, 'provider', v_way.failed, 'phone', '+5355510001',
         'body', 'text of a-' || v_way.failed, 'event_type', 'trusted_contact_share') THEN
      PERFORM pg_temp.fail('A1 a notice that could not be delivered can go out again', v_way.failed || ' ' || v_got::text);
    END IF;
    IF (public.claim_notice_rescue('a-' || v_way.failed) ->> 'claimed')::boolean THEN
      PERFORM pg_temp.fail('A2 once, although the receipt comes again', v_way.failed);
    END IF;
    -- The other one takes it, and fails too: it does not go back and forth.
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at) VALUES ('b-' || v_way.failed, '+5355510001', v_way.other, 'sent', now());
    PERFORM public.record_notice_rescue('a-' || v_way.failed, 'sent', v_way.other, 'b-' || v_way.failed);
    PERFORM rehearsal.failed('b-' || v_way.failed);
    IF (public.claim_notice_rescue('b-' || v_way.failed) ->> 'claimed')::boolean OR (public.claim_notice_rescue('a-' || v_way.failed) ->> 'claimed')::boolean THEN
      PERFORM pg_temp.fail('A3 once for each message, also if the second one fails', v_way.failed);
    END IF;
    SELECT count(*) AS n, min(l.twilio_sid) AS sid, min(l.status) AS status, min(l.rescue::text)::jsonb - 'at' AS rescue INTO v_row
      FROM public.sms_log l WHERE l.message_body = 'text of a-' || v_way.failed;
    IF v_row.n <> 1 OR v_row.sid <> 'b-' || v_way.failed OR v_row.status <> 'sent'
       OR v_row.rescue IS DISTINCT FROM jsonb_build_object('outcome', 'sent', 'failed', 'a-' || v_way.failed, 'provider', v_way.failed, 'through', v_way.other) THEN
      PERFORM pg_temp.fail('A4 its row says which SMS failed and which one went out', v_way.failed || ' ' || COALESCE(v_row.rescue::text, 'null'));
    END IF;
  END LOOP;

  -- Every notice of somebody's safety or of a parcel, while it still serves.
  FOREACH v_event IN ARRAY ARRAY['sos_alert', 'emergency_broadcast', 'trusted_contact_share', 'trip_completed_safe',
                                 'delivery_recipient_notify', 'business_recipient_link', 'business_recipient_code'] LOOP
    PERFORM rehearsal.noticed('b1-' || v_event, v_event, '+5355510002'); PERFORM rehearsal.failed('b1-' || v_event);
    IF NOT (public.claim_notice_rescue('b1-' || v_event) ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B1 it goes out again', v_event); END IF;
  END LOOP;
  -- What is not one of them: the steps of a ride, a campaign (it leaves no row in sms_log), a guest's.
  FOREACH v_event IN ARRAY ARRAY['accepted', 'canceled_by_driver', 'completed', 'fleet_invite', 'session_relogin_notice', 'unknown'] LOOP
    PERFORM rehearsal.noticed('b2-' || v_event, v_event, '+5355510003'); PERFORM rehearsal.failed('b2-' || v_event);
    v_got := public.claim_notice_rescue('b2-' || v_event);
    IF v_got ->> 'reason' IS DISTINCT FROM 'not_one_of_these' THEN PERFORM pg_temp.fail('B2 it does not go out again', v_event || ' ' || v_got::text); END IF;
  END LOOP;
  INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at) VALUES ('b3', '+5355510003', 'd7', 'un_delivered', now());
  IF public.claim_notice_rescue('b3') ->> 'reason' IS DISTINCT FROM 'not_one_of_these' OR (public.claim_notice_rescue('nobody') ->> 'claimed')::boolean THEN
    PERFORM pg_temp.fail('B3 an SMS of a campaign, or one that is not there, does not go out again');
  END IF;
  -- A login code has its own rescue, whatever its log says.
  PERFORM rehearsal.noticed('b4', 'sos_alert', '+5355510003');
  UPDATE public.sms_deliveries SET code_ref = '{"id": "7d4b64a3-d00e-4d06-98cc-08df63d3b0d2"}' WHERE request_id = 'b4';
  PERFORM rehearsal.failed('b4');
  IF (public.claim_notice_rescue('b4') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B4 a login code is not a notice'); END IF;

  -- The failure comes before send-sms wrote the message: with the row of its SMS there (b5), and without it, so
  -- that the receipt makes it (b6). Once it is written, it goes.
  PERFORM rehearsal.noticed('b5', 'sos_alert', '+5355510010', 'd7', '', '2 seconds');
  PERFORM rehearsal.noticed('b6', 'sos_alert', '+5355510011', 'd7', '', '2 seconds');
  DELETE FROM public.sms_deliveries WHERE request_id = 'b6';
  FOR v_row IN SELECT * FROM public.sms_log WHERE twilio_sid IN ('b5', 'b6') ORDER BY twilio_sid LOOP
    DELETE FROM public.sms_log WHERE id = v_row.id;
    PERFORM public.apply_d7_sms_receipt(v_row.twilio_sid, 'un_delivered', '{"status": "un_delivered"}');
    -- The webhook asks both, in this order, and looks again when the first one says not_written_yet.
    v_got := jsonb_build_array(public.claim_login_code_rescue(v_row.twilio_sid) -> 'reason', public.claim_notice_rescue(v_row.twilio_sid) -> 'reason');
    IF v_got IS DISTINCT FROM '["not_written_yet", "not_one_of_these"]' THEN PERFORM pg_temp.fail('B5 its message is still to come', v_row.twilio_sid || ' ' || v_got::text); END IF;
    INSERT INTO public.sms_log (phone, message_body, event_type, twilio_sid, status) VALUES (v_row.phone, v_row.message_body, v_row.event_type, v_row.twilio_sid, 'sent');
    IF NOT (public.claim_notice_rescue(v_row.twilio_sid) ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B6 and then it goes out again', v_row.twilio_sid); END IF;
  END LOOP;

  -- Late: D7 gives a phone that is off for lost after two days.
  FOR v_case IN SELECT * FROM (VALUES ('59 minutes'::interval, true), ('61 minutes', false), ('48 hours', false)) AS c(ago, goes) LOOP
    PERFORM rehearsal.noticed('c1-' || v_case.ago, 'sos_alert', '+5355510004', 'd7', '', v_case.ago); PERFORM rehearsal.failed('c1-' || v_case.ago);
    v_got := public.claim_notice_rescue('c1-' || v_case.ago);
    DELETE FROM public.sms_log WHERE phone = '+5355510004';
    IF (v_got ->> 'claimed')::boolean IS DISTINCT FROM v_case.goes OR (NOT v_case.goes AND v_got ->> 'reason' <> 'too_late') THEN
      PERFORM pg_temp.fail('C1 only within the hour', v_case.ago || ' ' || v_got::text);
    END IF;
  END LOOP;
  -- To follow a ride, or to get a parcel, the ride has to be under way; the other three do not need it.
  FOR v_case IN SELECT e.event, s.ride, s.goes OR e.event IN ('sos_alert', 'emergency_broadcast', 'trip_completed_safe') AS goes
      FROM unnest(ARRAY['sos_alert', 'emergency_broadcast', 'trip_completed_safe', 'trusted_contact_share', 'delivery_recipient_notify',
                        'business_recipient_link', 'business_recipient_code']) AS e(event),
           (VALUES ('accepted', true), ('driver_en_route', true), ('arrived_at_pickup', true), ('in_progress', true), ('arrived_at_destination', true),
                   ('searching', false), ('completed', false), ('canceled', false), ('disputed', false), ('', false)) AS s(ride, goes) LOOP
    PERFORM rehearsal.noticed(concat_ws('-', 'c2', v_case.event, v_case.ride), v_case.event, '+5355510005', 'digits', v_case.ride);
    PERFORM rehearsal.failed(concat_ws('-', 'c2', v_case.event, v_case.ride));
    v_got := public.claim_notice_rescue(concat_ws('-', 'c2', v_case.event, v_case.ride));
    -- Each case alone: a later one of the same kind would be enough, and that is D1.
    DELETE FROM public.sms_log WHERE phone = '+5355510005';
    IF (v_got ->> 'claimed')::boolean IS DISTINCT FROM v_case.goes THEN
      PERFORM pg_temp.fail('C2 it goes only if it still serves', concat_ws(' ', v_case.event, v_case.ride, v_got::text));
    END IF;
  END LOOP;

  -- There is a later one of the same to the same phone: that one is enough.
  PERFORM rehearsal.noticed('d1', 'sos_alert', '+5355510006', 'digits', '', '90 seconds', v_user);
  PERFORM rehearsal.noticed('d2', 'sos_alert', '+5355510006', 'digits', '', '10 seconds', v_user);
  PERFORM rehearsal.failed('d1'); PERFORM rehearsal.failed('d2');
  IF public.claim_notice_rescue('d1') ->> 'reason' IS DISTINCT FROM 'sent_again' THEN PERFORM pg_temp.fail('D1 the older one of two does not go out again'); END IF;
  IF NOT (public.claim_notice_rescue('d2') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('D2 the newer one does'); END IF;
  -- The same phone is the contact of two people: neither of the two SOS covers the other.
  PERFORM rehearsal.noticed('d3', 'sos_alert', '+5355510007', 'digits', '', '90 seconds', v_user);
  PERFORM rehearsal.noticed('d4', 'sos_alert', '+5355510007', 'digits', '', '10 seconds', gen_random_uuid());
  PERFORM rehearsal.failed('d3');
  IF NOT (public.claim_notice_rescue('d3') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('D3 the SOS of somebody else does not count'); END IF;

  -- Not sent: it is written down, and it stays with the SMS that failed.
  PERFORM rehearsal.noticed('e1', 'sos_alert', '+5355510008'); PERFORM rehearsal.failed('e1');
  PERFORM public.claim_notice_rescue('e1');
  PERFORM public.record_notice_rescue('e1', 'no_provider', NULL, NULL);
  IF (SELECT l.twilio_sid || ' ' || (l.rescue ->> 'outcome') FROM public.sms_log l WHERE l.phone = '+5355510008') IS DISTINCT FROM 'e1 no_provider' THEN
    PERFORM pg_temp.fail('E1 what stopped it is written down');
  END IF;
  PERFORM rehearsal.noticed('e2', 'sos_alert', '+5355510009');
  PERFORM public.record_notice_rescue('e2', 'sent', 'd7', 'e3');
  IF (SELECT l.twilio_sid || COALESCE(l.rescue::text, '') FROM public.sms_log l WHERE l.phone = '+5355510009') IS DISTINCT FROM 'e2' THEN
    PERFORM pg_temp.fail('E2 nothing is written for one that nobody claimed');
  END IF;
  RESET ROLE;
END
$t$;

-- No client can take a notice or read its text, with or without a session.
DO $t$
DECLARE
  v_role text;
  v_fn   text;
BEGIN
  IF to_regprocedure('public.claim_notice_rescue(text)') IS NULL THEN RETURN; END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_fn IN ARRAY ARRAY['SELECT public.claim_notice_rescue(''d4'')', 'SELECT public.record_notice_rescue(''d4'', ''sent'', ''d7'', ''x'')'] LOOP
      BEGIN
        EXECUTE format('SET LOCAL ROLE %I', v_role);
        EXECUTE v_fn;
        RESET ROLE;
        PERFORM pg_temp.fail('F1 closed to the clients', v_role || ' ' || v_fn);
      EXCEPTION WHEN insufficient_privilege THEN RESET ROLE;
      END;
    END LOOP;
  END LOOP;
END
$t$;

-- The e-mail of the watch (00887) no longer says that the SOS is not sent again.
DO $t$
DECLARE
  v_covered boolean;
  v_mail    text;
BEGIN
  FOREACH v_covered IN ARRAY ARRAY[true, false] LOOP
    TRUNCATE public.sms_deliveries;
    DELETE FROM net.http_request_queue;
    DELETE FROM public.platform_config WHERE key = 'sms_delivery_down';
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at)
    SELECT 'g' || g, '+535551100' || g, 'digits', 'un_delivered', now() - make_interval(mins => g) FROM generate_series(1, 5) g;
    IF v_covered THEN
      INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at) VALUES ('g9', '+5355511009', 'd7', 'delivered', now());
    END IF;
    PERFORM public.check_sms_delivery_rate();
    SELECT string_agg(q.body::text, ' ') INTO v_mail FROM net.http_request_queue q;
    IF v_mail IS NULL OR v_mail LIKE '%no se mandan otra vez%' OR (v_mail LIKE '%Lo mismo hace con el <b>SOS</b>%') IS DISTINCT FROM v_covered
       OR (v_mail LIKE '%tampoco llegan%') IS NOT DISTINCT FROM v_covered THEN
      PERFORM pg_temp.fail('G1 the e-mail says what happens with the SOS', concat_ws(' ', v_covered, left(v_mail, 300)));
    END IF;
  END LOOP;
  TRUNCATE public.sms_deliveries;
END
$t$;
