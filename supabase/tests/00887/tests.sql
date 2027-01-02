-- Checks of 00887. What does not hold goes to rehearsal._t_fail. Everything runs as the service role, as
-- process-digits-dlr does, with the receipts stored by the real apply_digits_sms_receipt.
CREATE OR REPLACE FUNCTION pg_temp.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

-- A code texted p_ago ago and the SMS of Digits that carried it, as send-sms-otp and digits.ts write them.
CREATE OR REPLACE FUNCTION rehearsal.texted(p_id text, p_phone text, p_ago interval DEFAULT '20 seconds') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_code uuid; v_expiry timestamptz := date_trunc('milliseconds', now() - p_ago + interval '10 minutes');
BEGIN
  INSERT INTO public.otp_codes (phone, code, created_at, expires_at, sent_through)
  VALUES (p_phone, '246802', now() - p_ago, v_expiry, 'digits') RETURNING id INTO v_code;
  INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at, raw_dlr)
  VALUES (p_id, p_phone, 'digits', 'sent', now() - p_ago, jsonb_build_object(
    'initial_send_response', '{"reference": "tg-1"}'::jsonb, 'event_type', 'otp',
    'code', jsonb_build_object('id', v_code, 'expires_at', to_char(v_expiry AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))));
  RETURN v_code;
END $$;
CREATE OR REPLACE FUNCTION rehearsal.failed(p_id text, p_status integer DEFAULT 6) RETURNS void
LANGUAGE sql AS $$ SELECT public.apply_digits_sms_receipt(p_id, p_status, '2027-01-02T12:05:23.886307600Z', jsonb_build_object('status', p_status)) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO service_role;

DO $t$
DECLARE
  v_code   uuid;
  v_got    jsonb;
  v_before timestamptz;
  v_row    record;
  v_case   record;
BEGIN
  IF to_regprocedure('public.claim_login_code_rescue(text)') IS NULL THEN
    PERFORM pg_temp.fail('A1 a code that could not be delivered can go out again');
    RETURN;
  END IF;
  SET LOCAL ROLE service_role;

  v_code := rehearsal.texted('a', '+5355510001');
  PERFORM rehearsal.failed('a');
  SELECT expires_at INTO v_before FROM public.otp_codes WHERE id = v_code;
  v_got := public.claim_login_code_rescue('a');
  IF NOT (v_got ->> 'claimed')::boolean OR v_got ->> 'code' <> '246802' OR v_got ->> 'phone' <> '+5355510001'
     OR (v_got ->> 'expires_at')::timestamptz IS DISTINCT FROM v_before THEN
    PERFORM pg_temp.fail('A1 a code that could not be delivered can go out again', v_got - 'code' #>> '{}');
  END IF;
  IF (public.claim_login_code_rescue('a') ->> 'claimed')::boolean THEN
    PERFORM pg_temp.fail('A2 once, although the receipt comes again');
  END IF;
  PERFORM public.record_login_code_rescue('a', 'sent', 'd7');
  SELECT c.rescued_from, c.sent_through, c.expires_at, c.attempts, d.status, d.raw_dlr INTO v_row
    FROM public.otp_codes c, public.sms_deliveries d WHERE c.id = v_code AND d.request_id = 'a';
  IF v_row.rescued_from IS DISTINCT FROM 'digits' OR v_row.sent_through IS DISTINCT FROM 'd7' THEN
    PERFORM pg_temp.fail('A3 the code says who could not and who sent it', v_row.rescued_from || ' ' || v_row.sent_through);
  END IF;
  IF v_row.expires_at IS DISTINCT FROM v_before OR v_row.attempts <> 0 THEN
    PERFORM pg_temp.fail('A4 its 60 seconds, its expiry and its attempts stay');
  END IF;
  IF v_row.raw_dlr #>> '{rescue,outcome}' IS DISTINCT FROM 'sent' OR v_row.raw_dlr #>> '{rescue,provider}' IS DISTINCT FROM 'd7'
     OR v_row.status <> 'un_delivered' OR NOT v_row.raw_dlr ?& ARRAY['receipt', 'code', 'initial_send_response'] THEN
    PERFORM pg_temp.fail('A5 the SMS that failed keeps what it said, and says what happened', v_row.raw_dlr::text);
  END IF;
  IF v_row.raw_dlr::text LIKE '%246802%' THEN
    PERFORM pg_temp.fail('A6 the row of the SMS does not carry the code');
  END IF;

  -- Another SMS of the same code that fails too: the code already had its rescue.
  INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, raw_dlr)
  SELECT 'a2', recipient, 'digits', 'un_delivered', raw_dlr - 'rescue' FROM public.sms_deliveries WHERE request_id = 'a';
  IF (public.claim_login_code_rescue('a2') ->> 'claimed')::boolean THEN
    PERFORM pg_temp.fail('A7 one for each code, not for each SMS');
  END IF;

  -- Each of these changes one thing of a code that could go out again.
  FOR v_case IN SELECT * FROM (VALUES
    ('B1 not one that was used',                 'UPDATE public.otp_codes SET verified_at = now() WHERE phone = $1'),
    ('B2 not one with no attempts left',         'UPDATE public.otp_codes SET attempts = 5 WHERE phone = $1'),
    ('B3 not if the person already asked again', 'UPDATE public.otp_codes SET expires_at = expires_at + interval ''61 seconds'' WHERE phone = $1'),
    ('B4 not if the number has a later code',    'INSERT INTO public.otp_codes (phone, code, expires_at) VALUES ($1, ''135791'', now() + interval ''10 minutes'')'),
    ('B5 not if a later code was used',          'INSERT INTO public.otp_codes (phone, code, expires_at, verified_at) VALUES ($1, ''135791'', now() + interval ''10 minutes'', now())'),
    ('B6 not one of another number',             'UPDATE public.otp_codes SET phone = ''+5355519999'' WHERE phone = $1'),
    ('B7 not a notice of a ride',                'UPDATE public.sms_deliveries SET raw_dlr = jsonb_set(raw_dlr, ''{event_type}'', ''"accepted"'') WHERE recipient = $1'),
    ('B8 not an SMS that does not say its code', 'UPDATE public.sms_deliveries SET raw_dlr = raw_dlr - ''code'' WHERE recipient = $1'),
    ('B9 not an SMS of D7',                      'UPDATE public.sms_deliveries SET provider = ''d7'' WHERE recipient = $1'),
    ('B10 not one that arrived',                 'UPDATE public.sms_deliveries SET status = ''delivered'' WHERE recipient = $1'),
    ('B11 not one that is still on its way',     'UPDATE public.sms_deliveries SET status = ''sent'' WHERE recipient = $1')
  ) AS c(name, change) LOOP
    PERFORM rehearsal.texted(v_case.name, '+53555' || lpad(hashtext(v_case.name)::text, 12, '0'));
    PERFORM rehearsal.failed(v_case.name);
    EXECUTE v_case.change USING '+53555' || lpad(hashtext(v_case.name)::text, 12, '0');
    v_got := public.claim_login_code_rescue(v_case.name);
    IF (v_got ->> 'claimed')::boolean THEN PERFORM pg_temp.fail(v_case.name); END IF;
    IF EXISTS (SELECT 1 FROM public.sms_deliveries WHERE request_id = v_case.name AND raw_dlr ? 'rescue') THEN
      PERFORM pg_temp.fail(v_case.name || ', and nothing is written');
    END IF;
  END LOOP;

  PERFORM rehearsal.texted('late', '+5355510003', '5 minutes 1 second');
  PERFORM rehearsal.failed('late');
  IF (public.claim_login_code_rescue('late') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B12 not with less than five minutes left'); END IF;
  PERFORM rehearsal.texted('intime', '+5355510004', '4 minutes');
  PERFORM rehearsal.failed('intime', 3);
  IF NOT (public.claim_login_code_rescue('intime') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B13 one that the carrier refused, with six minutes left, goes'); END IF;
  IF (public.claim_login_code_rescue('nobody') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B14 not an SMS that is not there'); END IF;

  -- The person asked again between the claim and the end of the rescue: that send says who took it.
  v_code := rehearsal.texted('c', '+5355510005');
  PERFORM rehearsal.failed('c');
  PERFORM public.claim_login_code_rescue('c');
  UPDATE public.otp_codes SET expires_at = expires_at + interval '61 seconds', sent_through = 'other' WHERE id = v_code;
  PERFORM public.record_login_code_rescue('c', 'sent', 'd7');
  IF (SELECT sent_through FROM public.otp_codes WHERE id = v_code) <> 'other' THEN PERFORM pg_temp.fail('C1 a later send is not overwritten'); END IF;
  v_code := rehearsal.texted('d', '+5355510006');
  PERFORM rehearsal.failed('d');
  PERFORM public.claim_login_code_rescue('d');
  PERFORM public.record_login_code_rescue('d', 'no_provider');
  IF (SELECT c.sent_through || ' ' || (d.raw_dlr #>> '{rescue,outcome}') FROM public.otp_codes c, public.sms_deliveries d
       WHERE c.id = v_code AND d.request_id = 'd') IS DISTINCT FROM 'digits no_provider' THEN
    PERFORM pg_temp.fail('C2 one that was not sent is written down, and the code keeps who sent it');
  END IF;
  RESET ROLE;
END
$t$;

-- No client can take a code, with or without a session.
DO $t$
DECLARE v_role text; v_call text;
BEGIN
  IF to_regprocedure('public.claim_login_code_rescue(text)') IS NULL THEN RETURN; END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_call IN ARRAY ARRAY['public.claim_login_code_rescue(''a'')', 'public.record_login_code_rescue(''a'', ''sent'', ''d7'')'] LOOP
      BEGIN
        EXECUTE format('SET LOCAL ROLE %I', v_role);
        EXECUTE 'SELECT ' || v_call;
        RESET ROLE;
        PERFORM pg_temp.fail('D1 a client cannot call it', v_role || ' ' || v_call);
      EXCEPTION WHEN insufficient_privilege THEN RESET ROLE;
      END;
    END LOOP;
  END LOOP;
END
$t$;
