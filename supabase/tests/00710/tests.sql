-- Checks of the rehearsal of 00710. A check that does not hold inserts a row into rehearsal._t_fail.
-- Without the migration the functions, the table and the jobs do not exist: every check that
-- needs them records a failure instead of raising, so `run.sh none` fails with FAIL lines.

-- Helpers. They run as the test user (a superuser), the functions under test as their owner.
CREATE FUNCTION pg_temp.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  TRUNCATE public.rate_limits, public.otp_codes, net.http_request_queue, net._http_response, public.cron_http_calls;
  DELETE FROM public.platform_config WHERE key LIKE 'sms_login_%' AND key NOT LIKE 'sms_login_watch_%';
  DELETE FROM public.platform_config WHERE key IN ('sms_credit_alerted_at', 'sms_credit_detail');
$$;

-- p phones that were sent a code 30 min ago (inside the 60 to 10 min window).
CREATE FUNCTION pg_temp.ask(p_prefix text, p_n int, p_ago interval DEFAULT '30 minutes', p_count int DEFAULT 1)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rate_limits (key, window_start, count)
  SELECT 'send-sms-otp:phone:' || p_prefix || lpad(g::text, 6, '0'), now() - p_ago, p_count
    FROM generate_series(1, p_n) g
$$;

CREATE FUNCTION pg_temp.emails(p_job text) RETURNS int LANGUAGE sql AS
$$ SELECT count(*)::int FROM public.cron_http_calls WHERE jobname = p_job $$;

CREATE FUNCTION pg_temp.login_status() RETURNS text LANGUAGE sql AS
$$ SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_login_status' $$;

-- ── Login flow ───────────────────────────────────────────────────────────────────────
DO $t$
DECLARE r jsonb;
BEGIN
  IF to_regprocedure('public.check_sms_login_flow()') IS NULL THEN
    PERFORM pg_temp.fail('L0 check_sms_login_flow exists');
    RETURN;
  END IF;
  PERFORM pg_temp.reset();

  -- L1: 5 phones, nobody verified: failing, one email per recipient.
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L1 five phones and no entry is failing', r::text); END IF;
  IF pg_temp.emails('sms-login-alert') <> 2 THEN PERFORM pg_temp.fail('L1 emails both recipients', pg_temp.emails('sms-login-alert')::text); END IF;
  IF NOT EXISTS (SELECT 1 FROM net.http_request_queue WHERE url LIKE '%/functions/v1/send-email'
                   AND body->>'subject' LIKE '%5 números lo pidieron y 0 entraron en 45 min%'
                   AND headers->>'apikey' = 'test-key') THEN
    PERFORM pg_temp.fail('L1 the email goes to send-email with the counts and the key');
  END IF;

  -- L2: still failing: no new email.
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 2 THEN PERFORM pg_temp.fail('L2 no repeat while failing', pg_temp.emails('sms-login-alert')::text); END IF;

  -- L4: fewer requests keep the state (a quiet night is not a recovery).
  DELETE FROM public.rate_limits WHERE key NOT LIKE '%000001';
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L4 few requests keep failing', r::text); END IF;

  -- L12: a verification with no real SMS behind it (the store demo code is stored without
  -- sending, so no send-sms-otp:phone: row) does not count: still failing, no recovery email.
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+5355550100', '000000', now() + interval '5 minutes', now() - interval '2 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' OR pg_temp.emails('sms-login-alert') <> 2 THEN
    PERFORM pg_temp.fail('L12 a demo login does not clear the alert', r::text);
  END IF;
  -- Nor does a real send that is too old for the code that was verified.
  INSERT INTO public.rate_limits (key, window_start, count) VALUES ('send-sms-otp:phone:+5355550101', now() - interval '3 hours', 1);
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+5355550101', '000000', now() + interval '5 minutes', now() - interval '2 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L12 a send from 3 h ago does not back it', r::text); END IF;

  -- L3: one verified code of a number we texted: ok and a recovery email.
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+53550000001', '123456', now() + interval '5 minutes', now() - interval '5 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'ok' THEN PERFORM pg_temp.fail('L3 one entry is ok', r::text); END IF;
  IF pg_temp.emails('sms-login-alert') <> 4 THEN PERFORM pg_temp.fail('L3 recovery emails both recipients', pg_temp.emails('sms-login-alert')::text); END IF;
  IF NOT EXISTS (SELECT 1 FROM net.http_request_queue WHERE body->>'subject' = '[TriciGo] Se volvió a entrar con el código por SMS') THEN
    PERFORM pg_temp.fail('L3 recovery subject');
  END IF;

  -- L3b: ok again, no email.
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 4 THEN PERFORM pg_temp.fail('L3b no email while ok'); END IF;
END
$t$;

DO $t$
DECLARE r jsonb;
BEGIN
  IF to_regprocedure('public.check_sms_login_flow()') IS NULL THEN RETURN; END IF;

  -- L4b: from unknown, few requests stay unknown and send nothing.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 4);
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'unknown' OR pg_temp.emails('sms-login-alert') <> 0 THEN
    PERFORM pg_temp.fail('L4b four phones from unknown stay unknown', r::text);
  END IF;

  -- L5: +536 numbers do not count.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53630', 8);
  PERFORM pg_temp.ask('+53550', 4);
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'unknown' THEN PERFORM pg_temp.fail('L5 +536 is excluded', r::text); END IF;

  -- L6: refunded sends (count 0), sends younger than the grace and older than the window do not
  -- count. A 10-min window that started 15 min ago ends 5 min ago: inside the grace, so it waits.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5, '30 minutes', 0);
  PERFORM pg_temp.ask('+53551', 5, '2 minutes');
  PERFORM pg_temp.ask('+53552', 5, '80 minutes');
  PERFORM pg_temp.ask('+53553', 5, '15 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'unknown' THEN PERFORM pg_temp.fail('L6 refunded, too recent and too old sends do not count', r::text); END IF;
  PERFORM pg_temp.ask('+53554', 5, '21 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L6 a window that ended 11 min ago counts', r::text); END IF;

  -- L7: an old verification (outside the 45 min) does not save it.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5);
  INSERT INTO public.rate_limits (key, window_start, count) VALUES ('send-sms-otp:phone:+5355000009', now() - interval '70 minutes', 1);
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+5355000009', '123456', now() - interval '40 minutes', now() - interval '50 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L7 a verification 50 min ago does not count', r::text); END IF;

  -- L8: the tunables move the rule.
  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = '3'::jsonb WHERE key = 'sms_login_watch_min_phones';
  UPDATE public.platform_config SET value = '[]'::jsonb WHERE key = 'sms_login_watch_exclude_prefixes';
  PERFORM pg_temp.ask('+53630', 3);
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L8 min phones and prefixes come from platform_config', r::text); END IF;
  UPDATE public.platform_config SET value = '5'::jsonb WHERE key = 'sms_login_watch_min_phones';
  UPDATE public.platform_config SET value = '["+536"]'::jsonb WHERE key = 'sms_login_watch_exclude_prefixes';
END
$t$;

-- L10: the panel saves an edited value as a jsonb string. The prefixes still exclude, with or
-- without the brackets it showed, and with several prefixes; a decimal tunable is rounded.
DO $t$
DECLARE r jsonb; v_val jsonb;
BEGIN
  IF to_regprocedure('public.check_sms_login_flow()') IS NULL THEN RETURN; END IF;
  FOREACH v_val IN ARRAY ARRAY[to_jsonb('+536'::text), to_jsonb('["+536"]'::text),
                               to_jsonb(' +5363 , +5364 '::text), '["+5363", "+5364"]'::jsonb] LOOP
    PERFORM pg_temp.reset();
    UPDATE public.platform_config SET value = v_val WHERE key = 'sms_login_watch_exclude_prefixes';
    PERFORM pg_temp.ask('+53630', 4);
    PERFORM pg_temp.ask('+53640', 4);
    r := public.check_sms_login_flow();
    IF pg_temp.login_status() IS DISTINCT FROM 'unknown' THEN
      PERFORM pg_temp.fail('L10 prefixes stored as ' || v_val::text || ' still exclude', r::text);
    END IF;
  END LOOP;
  UPDATE public.platform_config SET value = '["+536"]'::jsonb WHERE key = 'sms_login_watch_exclude_prefixes';

  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = to_jsonb('4.6'::text) WHERE key = 'sms_login_watch_min_phones';
  UPDATE public.platform_config SET value = to_jsonb('45.0'::text) WHERE key = 'sms_login_watch_silence_min';
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L11 decimal tunables are rounded, not an error', r::text); END IF;
  UPDATE public.platform_config SET value = to_jsonb('mucho'::text) WHERE key = 'sms_login_watch_min_phones';
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('L11 a word falls back to the default of 5', r::text); END IF;
  UPDATE public.platform_config SET value = '5'::jsonb WHERE key = 'sms_login_watch_min_phones';
  UPDATE public.platform_config SET value = '45'::jsonb WHERE key = 'sms_login_watch_silence_min';
END
$t$;

-- L13 (round-4 R1-01): an excluded number's entry does not clear an outage of the watched ones.
DO $t$
DECLARE r jsonb;
BEGIN
  IF to_regprocedure('public.check_sms_login_flow()') IS NULL THEN RETURN; END IF;
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  PERFORM pg_temp.ask('+53630', 1);
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+53630000001', '123456', now() + interval '5 minutes', now() - interval '2 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' OR pg_temp.emails('sms-login-alert') <> 2 THEN
    PERFORM pg_temp.fail('L13 a +536 entry keeps failing and sends no recovery', r::text);
  END IF;
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+53550000002', '123456', now() + interval '5 minutes', now() - interval '2 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'ok' OR pg_temp.emails('sms-login-alert') <> 4 THEN
    PERFORM pg_temp.fail('L13 a watched entry recovers', r::text);
  END IF;
END
$t$;

-- L14 (round-4 R1-02): an alert counts only once it went out. No recipients: the next run with
-- recipients sends it. All its emails answered with an error: it is sent again 10 min later. No
-- answer yet, or one delivered: no repeat.
CREATE FUNCTION pg_temp.age_alert(p_ago interval) RETURNS void LANGUAGE sql AS $$
  UPDATE public.cron_http_calls SET called_at = now() - p_ago
   WHERE jobname = 'sms-login-alert' AND called_at = now();
  UPDATE public.platform_config SET value = to_jsonb((now() - p_ago)::text) WHERE key = 'sms_login_alerted_at';
$$;
CREATE FUNCTION pg_temp.answer_alert(p_ago interval, p_status int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO net._http_response (id, status_code)
  SELECT request_id, p_status FROM public.cron_http_calls
   WHERE jobname = 'sms-login-alert' AND called_at = now() - p_ago;
$$;

DO $t$
DECLARE r jsonb;
BEGIN
  IF to_regprocedure('public.check_sms_login_flow()') IS NULL THEN RETURN; END IF;

  -- No recipients during the outage, then recipients come back.
  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = '""'::jsonb WHERE key = 'business_notification_email';
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' OR pg_temp.emails('sms-login-alert') <> 0 THEN
    PERFORM pg_temp.fail('L14 with no recipients nothing is sent', r::text);
  END IF;
  UPDATE public.platform_config SET value = '"ops@example.com, dueno@example.com"'::jsonb WHERE key = 'business_notification_email';
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 2 THEN
    PERFORM pg_temp.fail('L14 recipients restored during the outage get the alert', r::text);
  END IF;
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 2 THEN PERFORM pg_temp.fail('L14 then no repeat', r::text); END IF;

  -- Every email of the alert answered 503.
  PERFORM pg_temp.age_alert('4 minutes');
  PERFORM pg_temp.answer_alert('4 minutes', 503);
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 2 THEN PERFORM pg_temp.fail('L14 a failed alert waits 10 min to be sent again', r::text); END IF;
  UPDATE public.cron_http_calls SET called_at = now() - interval '11 minutes' WHERE jobname = 'sms-login-alert';
  UPDATE public.platform_config SET value = to_jsonb((now() - interval '11 minutes')::text) WHERE key = 'sms_login_alerted_at';
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 4 THEN PERFORM pg_temp.fail('L14 a failed alert is sent again', r::text); END IF;

  -- The resend was delivered (one 200 is enough): no repeat, even 20 min later.
  PERFORM pg_temp.age_alert('20 minutes');
  PERFORM pg_temp.answer_alert('20 minutes', 200);
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 4 THEN PERFORM pg_temp.fail('L14 a delivered alert is not repeated', r::text); END IF;

  -- An alert with no answer yet (or one pruned) counts as sent.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  PERFORM pg_temp.age_alert('30 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 2 THEN PERFORM pg_temp.fail('L14 an unanswered alert is not repeated', r::text); END IF;

  -- The failing alert never got through and the outage ends: no recovery email for an outage
  -- nobody was told about.
  PERFORM pg_temp.answer_alert('30 minutes', 500);
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+53550000001', '123456', now() + interval '5 minutes', now() - interval '2 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'ok' OR pg_temp.emails('sms-login-alert') <> 2 THEN
    PERFORM pg_temp.fail('L14 no recovery email when the failing one never got through', r::text);
  END IF;
END
$t$;

-- L9: without the vault key the run fails (so check_cron_sql_failures sees it) and keeps nothing.
DO $t$
DECLARE v_detail text;
BEGIN
  IF to_regprocedure('public.check_sms_login_flow()') IS NULL THEN RETURN; END IF;
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5);
  PERFORM set_config('rehearsal.service_key', 'none', true);
  BEGIN
    PERFORM public.check_sms_login_flow();
    PERFORM pg_temp.fail('L9 no vault key raises');
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    IF v_detail IS DISTINCT FROM 'sms_login_alert_no_service_key' THEN PERFORM pg_temp.fail('L9 detail', v_detail); END IF;
  END;
  IF pg_temp.login_status() IS NOT NULL THEN PERFORM pg_temp.fail('L9 the failed run keeps no state'); END IF;
  PERFORM set_config('rehearsal.service_key', '', true);
END
$t$;

-- ── Credit alert ─────────────────────────────────────────────────────────────────────
DO $t$
DECLARE r jsonb; v_detail text;
BEGIN
  IF to_regprocedure('public.alert_sms_insufficient_credit(text,numeric)') IS NULL
     OR to_regprocedure('public.sms_credit_alert_due()') IS NULL THEN
    PERFORM pg_temp.fail('C0 alert_sms_insufficient_credit and sms_credit_alert_due exist');
    RETURN;
  END IF;
  PERFORM pg_temp.reset();

  -- C6 (round-1 R1): a receipt when D7 says there is money is not proof. Repeated, with a UUID we
  -- never sent or with free text, it sends nothing and spends no cooldown.
  IF NOT public.sms_credit_alert_due() THEN PERFORM pg_temp.fail('C6 due with no mark'); END IF;
  r := public.alert_sms_insufficient_credit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 15.2);
  r := public.alert_sms_insufficient_credit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 15.2);
  IF (r->>'reason') IS DISTINCT FROM 'balance_ok' THEN PERFORM pg_temp.fail('C6 a balance above empty does not alert', r::text); END IF;
  r := public.alert_sms_insufficient_credit('free text <b>x</b>', 0.51);
  IF (r->>'reason') IS DISTINCT FROM 'balance_ok' THEN PERFORM pg_temp.fail('C6 just above the empty mark does not alert', r::text); END IF;
  IF pg_temp.emails('sms-credit-alert') <> 0 OR EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'sms_credit_alerted_at')
     OR NOT public.sms_credit_alert_due() THEN
    PERFORM pg_temp.fail('C6 no email and the cooldown stays free');
  END IF;

  -- C8: no recipients: nothing sent and the cooldown is not spent.
  UPDATE public.platform_config SET value = '""'::jsonb WHERE key = 'business_notification_email';
  r := public.alert_sms_insufficient_credit(NULL, 0);
  IF (r->>'reason') IS DISTINCT FROM 'no_recipients' OR EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'sms_credit_alerted_at') THEN
    PERFORM pg_temp.fail('C8 no recipients keeps no mark', r::text);
  END IF;
  UPDATE public.platform_config SET value = '"ops@example.com, dueno@example.com"'::jsonb WHERE key = 'business_notification_email';

  -- C1 (round-1 R2): an empty balance alerts with a request id that is in no row yet (the receipt
  -- came before the sender recorded the send). The email names it; the public row does not.
  r := public.alert_sms_insufficient_credit('11111111-1111-4111-8111-111111111111', 0.03);
  IF NOT (r->>'alerted')::boolean OR pg_temp.emails('sms-credit-alert') <> 2 THEN PERFORM pg_temp.fail('C1 empty balance emails', r::text); END IF;
  IF NOT EXISTS (SELECT 1 FROM net.http_request_queue WHERE body->>'template' LIKE '%11111111-1111-4111-8111-111111111111%'
                   AND body->>'template' LIKE '%$0.03%') THEN
    PERFORM pg_temp.fail('C1 the email names the request id and the balance');
  END IF;
  SELECT value #>> '{}' INTO v_detail FROM public.platform_config WHERE key = 'sms_credit_detail';
  IF v_detail IS NULL OR position('1111' IN v_detail) > 0 OR position('$0.03' IN v_detail) = 0 THEN
    PERFORM pg_temp.fail('C1 the public detail has the balance and no request id', v_detail);
  END IF;
  IF public.sms_credit_alert_due() THEN PERFORM pg_temp.fail('C1 not due right after an alert'); END IF;

  -- C2: inside the cooldown it does not.
  r := public.alert_sms_insufficient_credit('22222222-2222-4222-8222-222222222222', 0);
  IF (r->>'alerted')::boolean OR pg_temp.emails('sms-credit-alert') <> 2 THEN PERFORM pg_temp.fail('C2 inside the cooldown it does not', r::text); END IF;

  -- C3: after the cooldown it does.
  UPDATE public.platform_config SET value = to_jsonb((now() - interval '61 minutes')::text) WHERE key = 'sms_credit_alerted_at';
  IF NOT public.sms_credit_alert_due() THEN PERFORM pg_temp.fail('C3 due after the cooldown'); END IF;
  r := public.alert_sms_insufficient_credit('22222222-2222-4222-8222-222222222222', 0);
  IF NOT (r->>'alerted')::boolean OR pg_temp.emails('sms-credit-alert') <> 4 THEN PERFORM pg_temp.fail('C3 after the cooldown it does', r::text); END IF;

  -- C4: an unreadable mark does not block it.
  UPDATE public.platform_config SET value = '"garbage"'::jsonb WHERE key = 'sms_credit_alerted_at';
  r := public.alert_sms_insufficient_credit(NULL, 0);
  IF NOT (r->>'alerted')::boolean THEN PERFORM pg_temp.fail('C4 an unreadable mark does not block it', r::text); END IF;

  -- C10 (round-2 R1): a balance that could not be read (NULL) proves nothing: no email, no mark,
  -- still due, even repeated with a UUID we never sent; the next receipt with a real empty
  -- balance still alerts.
  UPDATE public.platform_config SET value = to_jsonb((now() - interval '61 minutes')::text) WHERE key = 'sms_credit_alerted_at';
  r := public.alert_sms_insufficient_credit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', NULL);
  r := public.alert_sms_insufficient_credit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', NULL);
  IF (r->>'reason') IS DISTINCT FROM 'balance_unknown' OR pg_temp.emails('sms-credit-alert') <> 6
     OR NOT public.sms_credit_alert_due() THEN
    PERFORM pg_temp.fail('C10 an unread balance sends nothing and spends no cooldown', r::text);
  END IF;
  r := public.alert_sms_insufficient_credit('free text <b>x</b>', 0);
  IF NOT (r->>'alerted')::boolean OR pg_temp.emails('sms-credit-alert') <> 8 THEN
    PERFORM pg_temp.fail('C10 a later empty balance still alerts', r::text);
  END IF;
  IF EXISTS (SELECT 1 FROM net.http_request_queue WHERE body->>'template' LIKE '%free text%') THEN
    PERFORM pg_temp.fail('C10 free text never reaches the email');
  END IF;

  -- C9: a decimal cooldown and a decimal empty mark typed in the panel are read, not an error.
  UPDATE public.platform_config SET value = to_jsonb('30.5'::text) WHERE key = 'sms_credit_alert_cooldown_min';
  UPDATE public.platform_config SET value = to_jsonb('1.25'::text) WHERE key = 'sms_balance_empty_usd';
  UPDATE public.platform_config SET value = to_jsonb((now() - interval '32 minutes')::text) WHERE key = 'sms_credit_alerted_at';
  r := public.alert_sms_insufficient_credit(NULL, 1.2);
  IF NOT (r->>'alerted')::boolean THEN PERFORM pg_temp.fail('C9 decimal tunables work', r::text); END IF;
  UPDATE public.platform_config SET value = '60'::jsonb WHERE key = 'sms_credit_alert_cooldown_min';
  UPDATE public.platform_config SET value = '0.5'::jsonb WHERE key = 'sms_balance_empty_usd';
END
$t$;

-- C5: without the vault key it raises, and the cooldown mark is not kept.
DO $t$
DECLARE v_detail text;
BEGIN
  IF to_regprocedure('public.alert_sms_insufficient_credit(text,numeric)') IS NULL THEN RETURN; END IF;
  PERFORM pg_temp.reset();
  PERFORM set_config('rehearsal.service_key', 'none', true);
  BEGIN
    PERFORM public.alert_sms_insufficient_credit(NULL, 0);
    PERFORM pg_temp.fail('C5 no vault key raises');
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    IF v_detail IS DISTINCT FROM 'sms_credit_alert_no_service_key' THEN PERFORM pg_temp.fail('C5 detail', v_detail); END IF;
  END;
  IF EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'sms_credit_alerted_at') THEN
    PERFORM pg_temp.fail('C5 the cooldown mark is rolled back');
  END IF;
  PERFORM set_config('rehearsal.service_key', '', true);
END
$t$;

-- ── Schema, permissions and jobs ─────────────────────────────────────────────────────
DO $t$
DECLARE v_status text;
BEGIN
  FOREACH v_status IN ARRAY ARRAY['insufficient_credit', 'not_reachable', 'spam_content'] LOOP
    BEGIN
      INSERT INTO public.sms_deliveries (request_id, status) VALUES ('s1-' || v_status, v_status);
    EXCEPTION WHEN check_violation THEN
      PERFORM pg_temp.fail('S1 sms_deliveries accepts ' || v_status);
    END;
  END LOOP;
  BEGIN
    INSERT INTO public.sms_deliveries (request_id, status) VALUES ('s1-bogus', 'bogus');
    PERFORM pg_temp.fail('S1 sms_deliveries still rejects an unknown status');
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  IF to_regclass('public.sms_balance_samples') IS NULL THEN
    PERFORM pg_temp.fail('S2 sms_balance_samples exists');
  ELSE
    IF has_table_privilege('anon', 'public.sms_balance_samples', 'SELECT')
       OR has_table_privilege('authenticated', 'public.sms_balance_samples', 'INSERT')
       OR NOT has_table_privilege('service_role', 'public.sms_balance_samples', 'INSERT')
       OR NOT has_table_privilege('service_role', 'public.sms_balance_samples', 'DELETE')
       OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.sms_balance_samples'::regclass) THEN
      PERFORM pg_temp.fail('S2 sms_balance_samples is a service_role lock table');
    END IF;
  END IF;

  IF NOT public._platform_config_is_telemetry('sms_balance_usd') OR NOT public._platform_config_is_telemetry('sms_balance_error') THEN
    PERFORM pg_temp.fail('S3 sms_balance_usd and sms_balance_error are telemetry');
  END IF;
  IF (SELECT value FROM public.platform_config WHERE key = 'sms_balance_alerted_status') IS DISTINCT FROM '"low"'::jsonb THEN
    PERFORM pg_temp.fail('S5 the last alerted level starts as the current status');
  END IF;
  IF public._platform_config_is_telemetry('sms_balance_alert_usd') OR public._platform_config_is_telemetry('sms_balance_status') THEN
    PERFORM pg_temp.fail('S3 the tunables and the status are still audited');
  END IF;
  IF NOT public._platform_config_is_telemetry('weather_last_check') OR NOT public._platform_config_is_telemetry('sms_login_detail') THEN
    PERFORM pg_temp.fail('S3 the 00606 cases still hold');
  END IF;

  IF (SELECT value FROM public.platform_config WHERE key = 'sms_balance_alert_usd') IS DISTINCT FROM '20'::jsonb THEN
    PERFORM pg_temp.fail('S4 an existing tunable is not overwritten');
  END IF;
  IF (SELECT count(*) FROM public.platform_config WHERE key IN (
        'sms_credit_alert_cooldown_min', 'sms_login_watch_min_phones', 'sms_login_watch_window_min',
        'sms_login_watch_grace_min', 'sms_login_watch_silence_min', 'sms_login_watch_exclude_prefixes',
        'sms_balance_empty_usd', 'sms_balance_runway_alert_hours', 'sms_balance_urgent_realert_hours')) <> 9 THEN
    PERFORM pg_temp.fail('S4 the nine tunables exist');
  END IF;

  IF to_regprocedure('public.check_sms_login_flow()') IS NOT NULL THEN
    IF has_function_privilege('anon', 'public.check_sms_login_flow()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.check_sms_login_flow()', 'EXECUTE')
       OR has_function_privilege('anon', 'public.alert_sms_insufficient_credit(text,numeric)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.alert_sms_insufficient_credit(text,numeric)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.alert_sms_insufficient_credit(text,numeric)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.sms_credit_alert_due()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.sms_credit_alert_due()', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.sms_credit_alert_due()', 'EXECUTE')
       OR has_function_privilege('anon', 'public._sms_cfg_num(text,numeric)', 'EXECUTE')
       OR has_function_privilege('anon', 'public._sms_cfg_int(text,int,int)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public._sms_cfg_int(text,int,int)', 'EXECUTE') THEN
      PERFORM pg_temp.fail('G1 only service_role runs the functions');
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname IN ('check_sms_login_flow', 'alert_sms_insufficient_credit', 'sms_credit_alert_due')
                 AND pronamespace = 'public'::regnamespace AND prosrc ~* 'exception[[:space:]]+when') THEN
      PERFORM pg_temp.fail('E1 the functions do not catch their errors');
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-login-flow' AND schedule = '*/5 * * * *'
                   AND command LIKE '%public.check_sms_login_flow()%') THEN
    PERFORM pg_temp.fail('J1 check-sms-login-flow every 5 min');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-balance' AND schedule = '7,37 * * * *'
                   AND command LIKE '%public.cron_http_post(''check-sms-balance''%'
                   AND command LIKE '%/functions/v1/check-sms-balance%') THEN
    PERFORM pg_temp.fail('J1 check-sms-balance every 30 min through cron_http_post');
  END IF;
END
$t$;
