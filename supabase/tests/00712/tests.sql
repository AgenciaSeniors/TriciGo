-- Checks of the rehearsal of 00712. A check that does not hold inserts a row into rehearsal._t_fail.
-- The scaffold is production as 00710 left it, so the login-flow checks of 00710 (L1 to L14, L9)
-- run again here as regressions, and L15, L16 and G0 are the ones 00712 adds: without it,
-- `run.sh none` fails on those.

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

-- ── 00712 ─────────────────────────────────────────────────────────────────────────────
-- G0: 00712 is applied (without it, every L15 check below would pass for the wrong reason only if
-- the old behaviour happened to match, so this records a failure of its own).
DO $t$
BEGIN
  IF (SELECT position('(00712)' IN prosrc) = 0 FROM pg_proc WHERE oid = 'public.check_sms_login_flow()'::regprocedure) THEN
    PERFORM pg_temp.fail('G0 check_sms_login_flow has the 00712 change');
  END IF;
END
$t$;

-- L15 (Codex bot review of #1305, round-5 R1-01): every email of the outage alert answered with an
-- error 4 min ago and then someone enters: ok, no recovery email, and the failed alert's record is
-- kept. A later run does not send it either.
DO $t$
DECLARE r jsonb; v_told text; v_told_at text;
BEGIN
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  PERFORM pg_temp.age_alert('4 minutes');
  PERFORM pg_temp.answer_alert('4 minutes', 503);
  SELECT value #>> '{}' INTO v_told_at FROM public.platform_config WHERE key = 'sms_login_alerted_at';
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+53550000001', '123456', now() + interval '5 minutes', now() - interval '2 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'ok' OR pg_temp.emails('sms-login-alert') <> 2 THEN
    PERFORM pg_temp.fail('L15 a recent failed outage alert sends no recovery', r::text);
  END IF;
  SELECT value #>> '{}' INTO v_told FROM public.platform_config WHERE key = 'sms_login_alerted_status';
  IF v_told IS DISTINCT FROM 'failing'
     OR (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_login_alerted_at') IS DISTINCT FROM v_told_at THEN
    PERFORM pg_temp.fail('L15 the failed alert''s record is not overwritten', coalesce(v_told, 'null'));
  END IF;
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 2 THEN PERFORM pg_temp.fail('L15 nor on the next run', r::text); END IF;
END
$t$;

-- L16: a recovery email that failed. While still ok it waits 10 min and is sent again; if the
-- outage comes back first, no new outage alert (the team was told about it and never told it ended).
DO $t$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.reset();
  PERFORM pg_temp.ask('+53550', 5);
  r := public.check_sms_login_flow();
  PERFORM pg_temp.age_alert('40 minutes');
  PERFORM pg_temp.answer_alert('40 minutes', 200);
  INSERT INTO public.otp_codes (phone, code, expires_at, verified_at)
  VALUES ('+53550000001', '123456', now() + interval '5 minutes', now() - interval '2 minutes');
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 4 THEN PERFORM pg_temp.fail('L16 the recovery goes out', r::text); END IF;
  PERFORM pg_temp.age_alert('4 minutes');
  PERFORM pg_temp.answer_alert('4 minutes', 503);
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 4 THEN PERFORM pg_temp.fail('L16 a failed recovery waits 10 min', r::text); END IF;
  -- Still waiting at 7 min (a 5-minute brake would resend here).
  UPDATE public.cron_http_calls SET called_at = now() - interval '7 minutes'
   WHERE jobname = 'sms-login-alert' AND called_at = now() - interval '4 minutes';
  UPDATE public.platform_config SET value = to_jsonb((now() - interval '7 minutes')::text) WHERE key = 'sms_login_alerted_at';
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 4 THEN PERFORM pg_temp.fail('L16 a failed recovery still waits at 7 min', r::text); END IF;
  UPDATE public.cron_http_calls SET called_at = now() - interval '11 minutes'
   WHERE jobname = 'sms-login-alert' AND called_at = now() - interval '7 minutes';
  UPDATE public.platform_config SET value = to_jsonb((now() - interval '11 minutes')::text) WHERE key = 'sms_login_alerted_at';
  r := public.check_sms_login_flow();
  IF pg_temp.emails('sms-login-alert') <> 6 THEN PERFORM pg_temp.fail('L16 a failed recovery is sent again', r::text); END IF;

  -- The outage comes back 4 min after a failed recovery.
  PERFORM pg_temp.age_alert('4 minutes');
  PERFORM pg_temp.answer_alert('4 minutes', 503);
  DELETE FROM public.otp_codes;
  r := public.check_sms_login_flow();
  IF pg_temp.login_status() IS DISTINCT FROM 'failing' OR pg_temp.emails('sms-login-alert') <> 6 THEN
    PERFORM pg_temp.fail('L16 no new outage alert after a recovery that never arrived', r::text);
  END IF;
END
$t$;
