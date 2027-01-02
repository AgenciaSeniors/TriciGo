-- Checks of 00887. What does not hold goes to rehearsal._t_fail. Everything runs as the service role, as
-- the two webhooks do, with the receipts stored by the real apply_digits_sms_receipt and apply_d7_sms_receipt.
CREATE OR REPLACE FUNCTION pg_temp.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

-- The SMS of a code, as digits.ts and d7.ts write it: what it carried, with the expiry the code has now.
-- plpgsql, so that without the migration the file gets to A1: a SQL function looks for the column here.
CREATE OR REPLACE FUNCTION rehearsal.sms(p_id text, p_code uuid, p_provider text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at, raw_dlr, code_ref)
  SELECT p_id, c.phone, p_provider, 'sent', now(), '{"initial_send_response": {"reference": "tg-1"}, "event_type": "otp"}',
         jsonb_build_object('id', c.id, 'expires_at', to_char(c.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    FROM public.otp_codes c WHERE c.id = p_code;
END $$;
-- A code texted p_ago ago, and its SMS.
CREATE OR REPLACE FUNCTION rehearsal.texted(p_id text, p_phone text, p_provider text DEFAULT 'digits', p_ago interval DEFAULT '20 seconds') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_code uuid;
BEGIN
  INSERT INTO public.otp_codes (phone, code, created_at, expires_at, sent_through)
  VALUES (p_phone, '246802', now() - p_ago, date_trunc('milliseconds', now() - p_ago + interval '10 minutes'), p_provider) RETURNING id INTO v_code;
  PERFORM rehearsal.sms(p_id, v_code, p_provider);
  RETURN v_code;
END $$;
-- The person asks again and p_provider takes it: send-sms-otp moves the expiry before the SMS goes out.
CREATE OR REPLACE FUNCTION rehearsal.texted_again(p_id text, p_code uuid, p_provider text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.otp_codes SET expires_at = expires_at + interval '61 seconds', sent_through = p_provider WHERE id = p_code;
  PERFORM rehearsal.sms(p_id, p_code, p_provider);
END $$;
-- The receipt of the provider of that SMS that says it did not arrive.
CREATE OR REPLACE FUNCTION rehearsal.failed(p_id text, p_status integer DEFAULT 6) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT provider FROM public.sms_deliveries WHERE request_id = p_id) = 'd7' THEN
    PERFORM public.apply_d7_sms_receipt(p_id, 'un_delivered', '{"status": "un_delivered"}');
  ELSE
    PERFORM public.apply_digits_sms_receipt(p_id, p_status, '2027-01-02T12:05:23.886307600Z', jsonb_build_object('status', p_status));
  END IF;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO service_role;

DO $t$
DECLARE
  v_code   uuid;
  v_got    jsonb;
  v_before timestamptz;
  v_row    record;
  v_case   record;
  v_way    record;
  v_phone  text;
BEGIN
  IF to_regprocedure('public.claim_login_code_rescue(text)') IS NULL THEN
    PERFORM pg_temp.fail('A1 a code that could not be delivered can go out again');
    RETURN;
  END IF;
  SET LOCAL ROLE service_role;

  -- The same in both directions.
  FOR v_way IN SELECT * FROM (VALUES ('digits', 'd7', '+5355510001'), ('d7', 'digits', '+5355510002')) AS w(failed, other, phone) LOOP
    v_code := rehearsal.texted('a-' || v_way.failed, v_way.phone, v_way.failed);
    PERFORM rehearsal.failed('a-' || v_way.failed);
    SELECT expires_at INTO v_before FROM public.otp_codes WHERE id = v_code;
    v_got := public.claim_login_code_rescue('a-' || v_way.failed);
    IF NOT (v_got ->> 'claimed')::boolean OR v_got ->> 'code' <> '246802' OR v_got ->> 'phone' <> v_way.phone
       OR v_got ->> 'provider' <> v_way.failed OR (v_got ->> 'id')::uuid <> v_code
       OR (v_got ->> 'expires_at')::timestamptz IS DISTINCT FROM v_before THEN
      PERFORM pg_temp.fail('A1 a code that could not be delivered can go out again', v_way.failed || ' ' || (v_got - 'code' #>> '{}'));
    END IF;
    IF (public.claim_login_code_rescue('a-' || v_way.failed) ->> 'claimed')::boolean THEN
      PERFORM pg_temp.fail('A2 once, although the receipt comes again', v_way.failed);
    END IF;
    PERFORM public.record_login_code_rescue('a-' || v_way.failed, 'sent', v_way.other);
    SELECT c.failed_through, c.sent_through, c.expires_at, c.attempts, d.status, d.raw_dlr, d.code_ref INTO v_row
      FROM public.otp_codes c, public.sms_deliveries d WHERE c.id = v_code AND d.request_id = 'a-' || v_way.failed;
    IF v_row.failed_through IS DISTINCT FROM v_way.failed OR v_row.sent_through IS DISTINCT FROM v_way.other THEN
      PERFORM pg_temp.fail('A3 the code says who could not and who sent it', v_way.failed);
    END IF;
    IF v_row.expires_at IS DISTINCT FROM v_before OR v_row.attempts <> 0 THEN
      PERFORM pg_temp.fail('A4 its 60 seconds, its expiry and its attempts stay', v_way.failed);
    END IF;
    IF v_row.code_ref #>> '{rescue,outcome}' IS DISTINCT FROM 'sent' OR v_row.code_ref #>> '{rescue,provider}' IS DISTINCT FROM v_way.other
       OR v_row.status <> 'un_delivered' OR (v_row.code_ref ->> 'id')::uuid IS DISTINCT FROM v_code THEN
      PERFORM pg_temp.fail('A5 the SMS that failed says what happened', v_way.failed || ' ' || v_row.code_ref::text);
    END IF;
    IF (v_row.raw_dlr::text || v_row.code_ref::text) LIKE '%246802%' THEN
      PERFORM pg_temp.fail('A6 the row of the SMS does not carry the code', v_way.failed);
    END IF;

    -- The second provider fails it too: nobody is left to try, and the next SMS goes back to the first.
    PERFORM rehearsal.sms('a2-' || v_way.failed, v_code, v_way.other);
    PERFORM rehearsal.failed('a2-' || v_way.failed);
    IF (public.claim_login_code_rescue('a2-' || v_way.failed) ->> 'claimed')::boolean THEN
      PERFORM pg_temp.fail('A7 one for each code, not for each SMS', v_way.failed);
    END IF;
    IF (SELECT failed_through FROM public.otp_codes WHERE id = v_code) IS DISTINCT FROM v_way.other THEN
      PERFORM pg_temp.fail('A8 the code says who failed last', v_way.failed);
    END IF;
    -- The receipt of the first one comes again: it is not a new failure.
    PERFORM rehearsal.failed('a-' || v_way.failed);
    v_got := public.claim_login_code_rescue('a-' || v_way.failed);
    IF (v_got ->> 'claimed')::boolean OR (SELECT failed_through FROM public.otp_codes WHERE id = v_code) IS DISTINCT FROM v_way.other THEN
      PERFORM pg_temp.fail('A9 a receipt that is repeated does not change who failed last', v_way.failed || ' ' || v_got::text);
    END IF;
    IF (SELECT code_ref #>> '{rescue,outcome}' FROM public.sms_deliveries WHERE request_id = 'a-' || v_way.failed) IS DISTINCT FROM 'sent' THEN
      PERFORM pg_temp.fail('A10 nor what was written down', v_way.failed);
    END IF;
  END LOOP;

  -- Each of these changes one thing of a code that could go out again.
  FOR v_case IN SELECT * FROM (VALUES
    ('B1 not one that was used',                 'UPDATE public.otp_codes SET verified_at = now() WHERE phone = $1'),
    ('B2 not one with no attempts left',         'UPDATE public.otp_codes SET attempts = 5 WHERE phone = $1'),
    ('B3 not if the person already asked again', 'UPDATE public.otp_codes SET expires_at = expires_at + interval ''61 seconds'' WHERE phone = $1'),
    ('B4 not if the number has a later code',    'INSERT INTO public.otp_codes (phone, code, expires_at) VALUES ($1, ''135791'', now() + interval ''10 minutes'')'),
    ('B5 not if a later code was used',          'INSERT INTO public.otp_codes (phone, code, expires_at, verified_at) VALUES ($1, ''135791'', now() + interval ''10 minutes'', now())'),
    ('B6 not one of another number',             'UPDATE public.otp_codes SET phone = ''+5355519999'' WHERE phone = $1'),
    ('B7 not an SMS that carried no code',       'UPDATE public.sms_deliveries SET code_ref = NULL WHERE recipient = $1'),
    ('B8 not one that arrived',                  'UPDATE public.sms_deliveries SET status = ''delivered'' WHERE recipient = $1'),
    ('B9 not one that is still on its way',      'UPDATE public.sms_deliveries SET status = ''sent'' WHERE recipient = $1'),
    ('B10 not one that nobody knows about',      'UPDATE public.sms_deliveries SET status = ''unknown'' WHERE recipient = $1')
  ) AS c(name, change) LOOP
    v_phone := '+53555' || lpad(hashtext(v_case.name)::text, 12, '0');
    PERFORM rehearsal.texted(v_case.name, v_phone);
    PERFORM rehearsal.failed(v_case.name);
    EXECUTE v_case.change USING v_phone;
    v_got := public.claim_login_code_rescue(v_case.name);
    IF (v_got ->> 'claimed')::boolean THEN PERFORM pg_temp.fail(v_case.name); END IF;
    IF EXISTS (SELECT 1 FROM public.sms_deliveries WHERE request_id = v_case.name AND code_ref ? 'rescue') THEN
      PERFORM pg_temp.fail(v_case.name || ', and no rescue is written');
    END IF;
  END LOOP;

  PERFORM rehearsal.texted('late', '+5355510003', p_ago => '5 minutes 1 second');
  PERFORM rehearsal.failed('late');
  IF (public.claim_login_code_rescue('late') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B11 not with less than five minutes left'); END IF;
  PERFORM rehearsal.texted('intime', '+5355510004', p_ago => '4 minutes');
  PERFORM rehearsal.failed('intime', 3);
  IF NOT (public.claim_login_code_rescue('intime') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B12 one that the carrier refused, with six minutes left, goes'); END IF;
  IF (public.claim_login_code_rescue('nobody') ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('B13 not an SMS that is not there'); END IF;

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
  IF (SELECT c.sent_through || ' ' || (d.code_ref #>> '{rescue,outcome}') FROM public.otp_codes c, public.sms_deliveries d
       WHERE c.id = v_code AND d.request_id = 'd') IS DISTINCT FROM 'digits no_provider' THEN
    PERFORM pg_temp.fail('C2 one that was not sent is written down, and the code keeps who sent it');
  END IF;

  -- E: D7 first, and it says nothing. The person asks again, and that SMS, through Digits, fails.
  v_code := rehearsal.texted('e1', '+5355510007', 'd7', '70 seconds');
  PERFORM rehearsal.texted_again('e2', v_code, 'digits');
  PERFORM rehearsal.failed('e2');
  v_got := public.claim_login_code_rescue('e2');
  IF NOT (v_got ->> 'claimed')::boolean OR v_got ->> 'provider' <> 'digits' THEN
    PERFORM pg_temp.fail('E1 the SMS that the person asked for again is rescued too', v_got ->> 'reason');
  END IF;
  -- The first SMS fails once the second one has gone: nothing else goes out, and the code knows.
  v_code := rehearsal.texted('e3', '+5355510008', 'd7', '70 seconds');
  PERFORM rehearsal.texted_again('e4', v_code, 'digits');
  PERFORM rehearsal.failed('e3');
  v_got := public.claim_login_code_rescue('e3');
  IF (v_got ->> 'claimed')::boolean OR (SELECT failed_through FROM public.otp_codes WHERE id = v_code) IS DISTINCT FROM 'd7' THEN
    PERFORM pg_temp.fail('E2 a failure that comes late sends nothing and is remembered', v_got ->> 'reason');
  END IF;

  -- H: a receipt of D7 comes before its SMS is written down, and makes the row itself (00810). The INSERT of the
  -- SMS then finds it there, and _shared/sms-delivery-row.ts adds only what it carried. Before that the SMS may
  -- have failed already, with its first receipt or with the second one.
  FOR v_case IN SELECT * FROM (VALUES ('h1', 'sent', 'after', '+5355510011'), ('h2', 'sent', 'before', '+5355510012'),
                                      ('h3', 'un_delivered', 'before', '+5355510013')) AS c(name, first, fails, phone) LOOP
    v_code := rehearsal.texted(v_case.name, v_case.phone, 'd7', '2 seconds');
    DELETE FROM public.sms_deliveries WHERE request_id = v_case.name;
    PERFORM public.apply_d7_sms_receipt(v_case.name, v_case.first, jsonb_build_object('status', v_case.first));
    IF v_case.fails = 'before' THEN PERFORM rehearsal.failed(v_case.name); END IF;
    v_got := public.claim_login_code_rescue(v_case.name);
    IF v_got ->> 'reason' IS DISTINCT FROM (CASE v_case.fails WHEN 'before' THEN 'not_written_yet' ELSE 'not_a_failed_code' END) THEN
      PERFORM pg_temp.fail('H1 nobody knows yet which code it carried', v_case.name || ' ' || v_got::text);
    END IF;
    SELECT d.status, d.raw_dlr INTO v_row FROM public.sms_deliveries d WHERE d.request_id = v_case.name;
    BEGIN
      PERFORM rehearsal.sms(v_case.name, v_code, 'd7');
      PERFORM pg_temp.fail('H2 the INSERT finds the row of the receipt', v_case.name);
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.sms_deliveries d
         SET recipient = c.phone, code_ref = jsonb_build_object('id', c.id, 'expires_at', to_char(c.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        FROM public.otp_codes c WHERE d.request_id = v_case.name AND d.code_ref IS NULL AND c.id = v_code;
    END;
    IF NOT EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.request_id = v_case.name AND d.status = v_row.status AND d.raw_dlr = v_row.raw_dlr) THEN
      PERFORM pg_temp.fail('H3 what the receipt wrote stays', v_case.name);
    END IF;
    IF v_case.fails = 'after' THEN PERFORM rehearsal.failed(v_case.name); END IF;
    v_got := public.claim_login_code_rescue(v_case.name);
    IF NOT (v_got ->> 'claimed')::boolean THEN PERFORM pg_temp.fail('H4 its failure gives the code', v_case.name || ' ' || v_got::text); END IF;
    v_got := public.claim_login_code_rescue(v_case.name);
    IF v_got ->> 'reason' IS DISTINCT FROM 'repeated' THEN PERFORM pg_temp.fail('H5 and only once', v_case.name || ' ' || v_got::text); END IF;
  END LOOP;
  -- An SMS that is not a code stops being looked for.
  INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at) VALUES ('h4', '+5355510014', 'd7', 'un_delivered', now() - interval '11 seconds');
  IF public.claim_login_code_rescue('h4') ->> 'reason' IS DISTINCT FROM 'not_a_failed_code' THEN PERFORM pg_temp.fail('H6 ten seconds later it was not a code'); END IF;

  -- D7 can say later that it did arrive, and its receipt replaces raw_dlr: what happened stays.
  PERFORM public.apply_d7_sms_receipt('a-d7', 'delivered', '{"status": "delivered"}');
  IF (SELECT status || ' ' || (code_ref #>> '{rescue,outcome}') FROM public.sms_deliveries WHERE request_id = 'a-d7') IS DISTINCT FROM 'delivered sent' THEN
    PERFORM pg_temp.fail('E3 a later receipt does not erase the rescue');
  END IF;
  RESET ROLE;
END
$t$;

-- F: the watch of the SMS that do not arrive, provider by provider. rehearsal.watch() runs it as its cron
-- does and answers the subjects and the texts of the e-mails it sends, or '' when it sends none.
CREATE OR REPLACE FUNCTION rehearsal.watch() RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM net.http_request_queue;
  PERFORM public.check_sms_delivery_rate();
  RETURN COALESCE((SELECT string_agg(q.body::text, E'\n' ORDER BY q.id) FROM net.http_request_queue q), '');
END $$;
-- p_n SMS of a provider, a minute apart and the last one p_ago ago, to p_phones phones.
CREATE OR REPLACE FUNCTION rehearsal.seen(p_provider text, p_status text, p_n integer, p_ago interval DEFAULT '1 minute', p_phones integer DEFAULT 9) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at)
  SELECT gen_random_uuid()::text, '+53555300' || (g % p_phones), p_provider, p_status, now() - p_ago - make_interval(mins => g)
    FROM generate_series(0, p_n - 1) g;
$$;
CREATE OR REPLACE FUNCTION rehearsal.forget() RETURNS void
LANGUAGE sql AS $$
  TRUNCATE public.sms_deliveries;
  DELETE FROM public.platform_config WHERE key IN ('sms_delivery_status', 'sms_delivery_at', 'sms_delivery_detail', 'sms_delivery_down');
$$;
INSERT INTO public.platform_config (key, value) VALUES ('sms_balance_usd', '7.423'), ('sms_digits_balance_usd', '8.04')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

DO $t$
DECLARE
  v_way  record;
  v_mail text;
BEGIN
  -- The same whichever fails: the other one delivers what this one does not, as the rescue does.
  FOR v_way IN SELECT * FROM (VALUES ('digits', 'd7', 'Digits Cloud', 'D7', '7.42 USD'), ('d7', 'digits', 'D7', 'Digits Cloud', '8.04 USD')) AS w(failed, other, name, other_name, credit) LOOP
    PERFORM rehearsal.forget();
    PERFORM rehearsal.seen(v_way.failed, 'un_delivered', 3, '30 minutes');
    PERFORM rehearsal.seen(v_way.other, 'delivered', 3, '29 minutes 30 seconds');
    IF rehearsal.watch() <> '' THEN PERFORM pg_temp.fail('F1 three failures are not an outage yet', v_way.failed); END IF;
    PERFORM rehearsal.seen(v_way.failed, 'un_delivered', 1, '20 minutes');
    PERFORM rehearsal.seen(v_way.other, 'delivered', 1, '19 minutes');
    v_mail := rehearsal.watch();
    IF v_mail NOT LIKE '%' || v_way.name || ' no entrega los SMS; ' || v_way.other_name || ' los está cubriendo%' THEN
      PERFORM pg_temp.fail('F2 one that fails is seen although the other one delivers, and the e-mail says both', v_way.failed || ' ' || left(v_mail, 200));
    END IF;
    IF v_mail NOT LIKE '%' || v_way.credit || '%' THEN PERFORM pg_temp.fail('F3 it says what credit is left to the one that covers', v_way.failed); END IF;
    IF (v_mail LIKE '%+536%') IS DISTINCT FROM (v_way.failed = 'digits') THEN
      PERFORM pg_temp.fail('F4 it says that D7 does not cover the +536', v_way.failed);
    END IF;

    -- A long outage: more failures, a day and a half with nothing, one SMS that does arrive, and failures again.
    PERFORM rehearsal.seen(v_way.failed, 'un_delivered', 5, '10 minutes');
    v_mail := rehearsal.watch() || rehearsal.watch();
    UPDATE public.sms_deliveries SET sent_at = sent_at - interval '36 hours';
    v_mail := v_mail || rehearsal.watch();
    PERFORM rehearsal.seen(v_way.failed, 'un_delivered', 5, '20 minutes');
    v_mail := v_mail || rehearsal.watch();
    PERFORM rehearsal.seen(v_way.failed, 'delivered', 1, '15 minutes');
    v_mail := v_mail || rehearsal.watch();
    PERFORM rehearsal.seen(v_way.failed, 'un_delivered', 5, '5 minutes');
    v_mail := v_mail || rehearsal.watch();
    IF v_mail <> '' THEN PERFORM pg_temp.fail('F5 one e-mail for each outage, however long', v_way.failed || ' ' || left(v_mail, 200)); END IF;
    IF (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_delivery_status') IS DISTINCT FROM 'down' THEN
      PERFORM pg_temp.fail('F6 it stays down until it is over', v_way.failed);
    END IF;

    PERFORM rehearsal.seen(v_way.failed, 'delivered', 3, '30 seconds');
    v_mail := rehearsal.watch();
    IF v_mail NOT LIKE '%' || v_way.name || ' vuelve a entregar los SMS%' OR rehearsal.watch() <> '' THEN
      PERFORM pg_temp.fail('F7 three that arrive in a row end it, with one e-mail', v_way.failed || ' ' || left(v_mail, 200));
    END IF;
    IF (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_delivery_status') IS DISTINCT FROM 'ok' THEN
      PERFORM pg_temp.fail('F8 and then it is ok', v_way.failed);
    END IF;
  END LOOP;

  -- A loose failure, and four to one phone that is off.
  PERFORM rehearsal.forget();
  PERFORM rehearsal.seen('digits', 'un_delivered', 1);
  PERFORM rehearsal.seen('d7', 'delivered', 5);
  IF rehearsal.watch() <> '' THEN PERFORM pg_temp.fail('F9 a loose failure sends nothing'); END IF;
  PERFORM rehearsal.seen('digits', 'un_delivered', 6, '2 minutes', 1);
  IF rehearsal.watch() <> '' THEN PERFORM pg_temp.fail('F10 one phone is not an outage'); END IF;

  -- Nobody covers: the other one has delivered nothing since, or fails too.
  PERFORM rehearsal.forget();
  PERFORM rehearsal.seen('d7', 'delivered', 5, '2 hours');
  PERFORM rehearsal.seen('digits', 'un_delivered', 4);
  v_mail := rehearsal.watch();
  IF v_mail NOT LIKE '%NO llegan%' OR v_mail LIKE '%los está cubriendo%' OR v_mail NOT LIKE '%no recibe su código%' THEN
    PERFORM pg_temp.fail('F11 it does not say that somebody covers when nobody does', left(v_mail, 200));
  END IF;
  PERFORM rehearsal.seen('d7', 'un_delivered', 4);
  v_mail := rehearsal.watch();
  IF v_mail NOT LIKE '%NO llegan%falla D7%' OR v_mail LIKE '%los está cubriendo%' THEN
    PERFORM pg_temp.fail('F12 the second one that falls is announced too', left(v_mail, 200));
  END IF;
  IF rehearsal.watch() <> '' THEN PERFORM pg_temp.fail('F13 and once'); END IF;

  -- Nothing in a day: it does not know, and sends nothing.
  PERFORM rehearsal.forget();
  PERFORM rehearsal.seen('d7', 'un_delivered', 9, '25 hours');
  v_mail := rehearsal.watch();  -- apart: one expression does not see what a function of it has just written
  IF v_mail <> '' OR (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_delivery_status') IS DISTINCT FROM 'unknown' THEN
    PERFORM pg_temp.fail('F14 with nothing in a day it does not know');
  END IF;
  PERFORM rehearsal.forget();
END
$t$;

-- No client can take a code, with or without a session.
DO $t$
DECLARE v_role text; v_call text;
BEGIN
  IF to_regprocedure('public.claim_login_code_rescue(text)') IS NULL THEN RETURN; END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_call IN ARRAY ARRAY['public.claim_login_code_rescue(''a-d7'')', 'public.record_login_code_rescue(''a-d7'', ''sent'', ''d7'')'] LOOP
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
