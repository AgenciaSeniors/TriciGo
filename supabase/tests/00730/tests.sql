-- Checks of the rehearsal of 00730. A check that does not hold inserts a row into rehearsal._t_fail.
-- Without the migration the function, the table and the jobs do not exist: every check that
-- needs them records a failure instead of raising, so `run.sh none` fails with FAIL lines.
-- now() is the start of each DO block's transaction, the same instant the function under test
-- sees, so every time below is relative to it.

-- Helpers. They run as the test user (a superuser), the function under test as its owner.
CREATE FUNCTION pg_temp.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

CREATE FUNCTION pg_temp.ready() RETURNS boolean LANGUAGE sql AS
$$ SELECT to_regprocedure('public.check_sms_digits_logins()') IS NOT NULL
      AND to_regclass('public.sms_digits_login_codes') IS NOT NULL $$;

CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  TRUNCATE public.otp_codes, net.http_request_queue, net._http_response, public.cron_http_calls;
  IF to_regclass('public.sms_digits_login_codes') IS NOT NULL THEN
    EXECUTE 'TRUNCATE public.sms_digits_login_codes';
  END IF;
  DELETE FROM public.platform_config
   WHERE key LIKE 'sms_digits_login_%' AND key NOT LIKE 'sms_digits_login_watch_%';
  UPDATE public.platform_config SET value = '["+536"]'::jsonb WHERE key = 'sms_digits_login_watch_prefixes';
END
$$;

-- One login code: created p_ago before now, expiring at now + p_expires (negative: expired),
-- typed one minute after it was created when p_typed. The watch copies only the codes of the last
-- 6 h, and a whole test runs at one instant, so a code older than that is also put in the copy
-- table, as the run of its day would have left it. plpgsql: the table does not exist without the
-- migration, and a SQL function would fail to be created.
CREATE FUNCTION pg_temp.code(p_phone text, p_ago interval, p_expires interval, p_typed boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.otp_codes (phone, code, created_at, expires_at, verified_at)
  VALUES (p_phone, '123456', now() - p_ago, now() + p_expires,
          CASE WHEN p_typed THEN now() - p_ago + interval '1 minute' END)
  RETURNING id INTO v_id;
  IF p_ago > interval '6 hours' THEN
    INSERT INTO public.sms_digits_login_codes (otp_id, phone, created_at, expires_at, verified_at)
    SELECT id, phone, created_at, expires_at, verified_at FROM public.otp_codes WHERE id = v_id;
  END IF;
  RETURN v_id;
END
$$;

CREATE FUNCTION pg_temp.emails(p_job text) RETURNS int LANGUAGE sql AS
$$ SELECT count(*)::int FROM public.cron_http_calls WHERE jobname = p_job $$;

CREATE FUNCTION pg_temp.status() RETURNS text LANGUAGE sql AS
$$ SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_digits_login_status' $$;

CREATE FUNCTION pg_temp.set_status(p_status text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.platform_config (key, value) VALUES ('sms_digits_login_status', to_jsonb(p_status))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
$$;

-- ── W: the watch ─────────────────────────────────────────────────────────────────────
DO $t$
DECLARE r jsonb;
BEGIN
  IF NOT pg_temp.ready() THEN
    PERFORM pg_temp.fail('W0 check_sms_digits_logins and sms_digits_login_codes exist');
    RETURN;
  END IF;

  -- W1 (plan review P1-01): two untyped codes 24 h apart, the second expired 4 min ago: failing,
  -- one email per recipient, through cron_http_post to send-email with the service key.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '24 hours 15 minutes', interval '-24 hours -5 minutes');
  PERFORM pg_temp.code('+5363000002', interval '14 minutes', interval '-4 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('W1 two untyped codes 24 h apart are failing', r::text); END IF;
  IF (r->>'judged')::int <> 2 OR (r->>'typed')::int <> 0 THEN PERFORM pg_temp.fail('W1 judges two numbers, none typed', r::text); END IF;
  IF pg_temp.emails('sms-digits-login-alert') <> 2 THEN PERFORM pg_temp.fail('W1 emails both recipients', pg_temp.emails('sms-digits-login-alert')::text); END IF;
  IF NOT EXISTS (SELECT 1 FROM net.http_request_queue
                  WHERE url = 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email'
                    AND body->>'subject' = '[TriciGo] Los +536 no entran con el código por SMS: los últimos 2 números no lo escribieron'
                    AND body->>'template' LIKE '%portal.totp.digits-cloud.com%'
                    AND body->>'template' LIKE '%$10.39 (ok)%'
                    AND headers->>'apikey' = 'test-key') THEN
    PERFORM pg_temp.fail('W1 the email goes to send-email with the counts, the balance and the key');
  END IF;
  IF EXISTS (SELECT 1 FROM net.http_request_queue WHERE body::text LIKE '%5363000001%' OR body::text LIKE '%5363000002%') THEN
    PERFORM pg_temp.fail('W1 the email carries no phone number');
  END IF;
  IF (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_digits_login_alerted_status') IS DISTINCT FROM 'failing' THEN
    PERFORM pg_temp.fail('W1 records what it told');
  END IF;

  -- W2: still failing on the next run: no new email.
  r := public.check_sms_digits_logins();
  IF pg_temp.emails('sms-digits-login-alert') <> 2 THEN PERFORM pg_temp.fail('W2 no repeat while failing', pg_temp.emails('sms-digits-login-alert')::text); END IF;

  -- W3: a typed code makes it ok and sends the recovery once, even before the code expires.
  PERFORM pg_temp.code('+5364000003', interval '3 minutes', interval '7 minutes', true);
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'ok' THEN PERFORM pg_temp.fail('W3 a typed code is ok', r::text); END IF;
  IF pg_temp.emails('sms-digits-login-alert') <> 4 THEN PERFORM pg_temp.fail('W3 recovery to both recipients', pg_temp.emails('sms-digits-login-alert')::text); END IF;
  IF NOT EXISTS (SELECT 1 FROM net.http_request_queue WHERE body->>'subject' = '[TriciGo] Los +536 volvieron a entrar con el código por SMS') THEN
    PERFORM pg_temp.fail('W3 the recovery subject');
  END IF;
  r := public.check_sms_digits_logins();
  IF pg_temp.emails('sms-digits-login-alert') <> 4 THEN PERFORM pg_temp.fail('W3 the recovery goes once', pg_temp.emails('sms-digits-login-alert')::text); END IF;
END
$t$;

DO $t$
DECLARE r jsonb;
BEGIN
  IF NOT pg_temp.ready() THEN RETURN; END IF;

  -- W4: the second code has not expired yet: only one number is judged, the status stays.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '24 hours 15 minutes', interval '-24 hours -5 minutes');
  PERFORM pg_temp.code('+5363000002', interval '5 minutes', interval '5 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'unknown' OR (r->>'judged')::int <> 1 THEN
    PERFORM pg_temp.fail('W4 a code not expired yet is not judged', r::text);
  END IF;
  IF pg_temp.emails('sms-digits-login-alert') <> 0 THEN PERFORM pg_temp.fail('W4 no email'); END IF;

  -- W5: one number alone keeps the status (one person who asks and leaves).
  PERFORM pg_temp.reset();
  PERFORM pg_temp.set_status('ok');
  PERFORM pg_temp.code('+5363000001', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'ok' THEN PERFORM pg_temp.fail('W5 one number alone keeps ok', r::text); END IF;
  IF (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_digits_login_detail') NOT LIKE '%pocos números, se mantiene el estado%' THEN
    PERFORM pg_temp.fail('W5 the detail says why the status stays');
  END IF;

  -- W6: numbers outside the prefixes are ignored, the copy included.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5355000001', interval '2 hours', interval '-1 hour');
  PERFORM pg_temp.code('+5355000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'unknown' OR (r->>'judged')::int <> 0 THEN PERFORM pg_temp.fail('W6 other numbers are ignored', r::text); END IF;
  IF EXISTS (SELECT 1 FROM public.sms_digits_login_codes) THEN PERFORM pg_temp.fail('W6 other numbers are not copied'); END IF;
END
$t$;

DO $t$
DECLARE r jsonb;
BEGIN
  IF NOT pg_temp.ready() THEN RETURN; END IF;

  -- W7 (plan review round 2, P1-01): two codes created 167 h 55 min apart, judged 25 min after the
  -- second was created (15 min after it expired): both are still in the window.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '168 hours 20 minutes', interval '-168 hours -10 minutes');
  PERFORM pg_temp.code('+5363000002', interval '25 minutes', interval '-15 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('W7 two codes less than 7 days apart are failing at the edge', r::text); END IF;

  -- W8: a code older than the window plus 1 h does not count.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '169 hours 30 minutes', interval '-169 hours -20 minutes');
  PERFORM pg_temp.code('+5363000002', interval '25 minutes', interval '-15 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'unknown' OR (r->>'judged')::int <> 1 THEN PERFORM pg_temp.fail('W8 a code older than the window is not judged', r::text); END IF;

  -- W9: per number, its newest code: an older untyped one does not count against a typed one.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '3 hours', interval '-170 minutes');
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes', true);
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'ok' OR (r->>'judged')::int <> 2 OR (r->>'typed')::int <> 1 THEN
    PERFORM pg_temp.fail('W9 each number counts with its newest code', r::text);
  END IF;
END
$t$;

DO $t$
DECLARE
  r  jsonb;
  v_id uuid;
BEGIN
  IF NOT pg_temp.ready() THEN RETURN; END IF;

  -- W10 (plan review round 2, P1-02): a resend repeats the same row and moves its expiry; the copy
  -- follows it. A code copied while live and never typed counts as not typed once its last send
  -- expired, whatever else happened on the account.
  PERFORM pg_temp.reset();
  v_id := pg_temp.code('+5363000001', interval '20 minutes', interval '-10 minutes');
  PERFORM pg_temp.code('+5363000002', interval '12 minutes', interval '2 minutes');
  r := public.check_sms_digits_logins();
  -- The second code after its resends: the row stays, its expiry moved, and it went by untyped.
  UPDATE public.otp_codes SET expires_at = now() - interval '1 minute' WHERE phone = '+5363000002';
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('W10 untyped codes fail after their last send expired', r::text); END IF;
  IF (SELECT count(*) FROM public.sms_digits_login_codes) <> 2 THEN PERFORM pg_temp.fail('W10 one copy per code'); END IF;
  IF (SELECT expires_at FROM public.sms_digits_login_codes WHERE phone = '+5363000002') <> now() - interval '1 minute' THEN
    PERFORM pg_temp.fail('W10 the copy follows the expiry of the resend');
  END IF;

  -- W11: a code typed after it was first copied: the next run picks up verified_at.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '40 minutes', interval '-30 minutes');
  v_id := pg_temp.code('+5363000002', interval '4 minutes', interval '6 minutes');
  r := public.check_sms_digits_logins();
  UPDATE public.otp_codes SET verified_at = now() WHERE id = v_id;
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'ok' THEN PERFORM pg_temp.fail('W11 a code typed later counts', r::text); END IF;

  -- W12: the copy keeps verified_at after otp_codes prunes the row (00063, 2 h after expiry).
  PERFORM pg_temp.reset();
  v_id := pg_temp.code('+5363000001', interval '5 hours', interval '-290 minutes', true);
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  DELETE FROM public.otp_codes WHERE id = v_id;
  -- Without the copy the second run would judge one number and keep this status.
  PERFORM pg_temp.set_status('unknown');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'ok' THEN PERFORM pg_temp.fail('W12 the copy survives the pruning of otp_codes', r::text); END IF;
  IF (SELECT verified_at FROM public.sms_digits_login_codes WHERE otp_id = v_id) IS NULL THEN
    PERFORM pg_temp.fail('W12 the copy keeps verified_at');
  END IF;

  -- W13: copies older than the window plus 24 h are deleted.
  PERFORM pg_temp.reset();
  INSERT INTO public.sms_digits_login_codes (otp_id, phone, created_at, expires_at)
  VALUES (gen_random_uuid(), '+5363000009', now() - interval '9 days', now() - interval '9 days' + interval '10 minutes'),
         (gen_random_uuid(), '+5363000008', now() - interval '7 days', now() - interval '7 days' + interval '10 minutes');
  r := public.check_sms_digits_logins();
  IF EXISTS (SELECT 1 FROM public.sms_digits_login_codes WHERE phone = '+5363000009') THEN PERFORM pg_temp.fail('W13 a 9-day-old copy is deleted', r::text); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sms_digits_login_codes WHERE phone = '+5363000008') THEN PERFORM pg_temp.fail('W13 a 7-day-old copy stays'); END IF;
END
$t$;

DO $t$
DECLARE
  r    jsonb;
  v_at text;
BEGIN
  IF NOT pg_temp.ready() THEN RETURN; END IF;

  -- W14: prefixes saved by the panel as comma text, one without the '+'.
  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = to_jsonb('5364, +5363'::text) WHERE key = 'sms_digits_login_watch_prefixes';
  PERFORM pg_temp.code('+5364000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'failing' THEN PERFORM pg_temp.fail('W14 comma text prefixes, with or without +', r::text); END IF;

  -- W15: an empty list watches nothing.
  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = '[]'::jsonb WHERE key = 'sms_digits_login_watch_prefixes';
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'unknown' OR (r->>'copied')::int <> 0 THEN PERFORM pg_temp.fail('W15 an empty list watches nothing', r::text); END IF;

  -- W16: an alert all of whose emails answered with an error is sent again after 10 min.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  v_at := (now() - interval '11 minutes')::text;
  UPDATE public.platform_config SET value = to_jsonb(v_at) WHERE key = 'sms_digits_login_alerted_at';
  UPDATE public.cron_http_calls SET called_at = v_at::timestamptz WHERE jobname = 'sms-digits-login-alert';
  INSERT INTO net._http_response (id, status_code) SELECT request_id, 500 FROM public.cron_http_calls WHERE jobname = 'sms-digits-login-alert';
  r := public.check_sms_digits_logins();
  IF pg_temp.emails('sms-digits-login-alert') <> 4 THEN PERFORM pg_temp.fail('W16 a lost alert is sent again', pg_temp.emails('sms-digits-login-alert')::text); END IF;

  -- W17: with an email due and no service key in the vault, the run fails (for check_cron_sql_failures).
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  PERFORM set_config('rehearsal.service_key', 'none', true);
  BEGIN
    r := public.check_sms_digits_logins();
    PERFORM pg_temp.fail('W17 no service key raises');
  EXCEPTION WHEN raise_exception THEN
    NULL;
  END;
  PERFORM set_config('rehearsal.service_key', '', true);
END
$t$;

DO $t$
DECLARE r jsonb;
BEGIN
  IF NOT pg_temp.ready() THEN RETURN; END IF;

  -- W18: per number, its newest judged code. A number whose new code is still live is judged by
  -- its older code that expired untyped.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000001', interval '3 minutes', interval '7 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'failing' OR (r->>'judged')::int <> 2 THEN
    PERFORM pg_temp.fail('W18 a live new code does not hide an older untyped one', r::text);
  END IF;

  -- W19: a typed code is judged at once: a number that typed its new code is not counted as a
  -- failure by its older untyped one.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000001', interval '3 minutes', interval '7 minutes', true);
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'ok' OR (r->>'typed')::int <> 1 THEN
    PERFORM pg_temp.fail('W19 a typed code counts before it expires', r::text);
  END IF;
  IF pg_temp.emails('sms-digits-login-alert') <> 0 THEN PERFORM pg_temp.fail('W19 no email from unknown to ok'); END IF;
END
$t$;

DO $t$
DECLARE
  r    jsonb;
  v_at text;
BEGIN
  IF NOT pg_temp.ready() THEN RETURN; END IF;

  -- W21 (schema review, the 00712 rule): an outage alert all of whose emails failed, then a typed
  -- code within 10 min. No recovery goes out for an outage nobody was told about, and the record
  -- of the failed alert stays.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  v_at := (now() - interval '5 minutes')::text;
  UPDATE public.platform_config SET value = to_jsonb(v_at) WHERE key = 'sms_digits_login_alerted_at';
  UPDATE public.cron_http_calls SET called_at = v_at::timestamptz WHERE jobname = 'sms-digits-login-alert';
  INSERT INTO net._http_response (id, status_code) SELECT request_id, 500 FROM public.cron_http_calls WHERE jobname = 'sms-digits-login-alert';
  PERFORM pg_temp.code('+5364000003', interval '3 minutes', interval '7 minutes', true);
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'ok' THEN PERFORM pg_temp.fail('W21 the typed code is ok', r::text); END IF;
  IF pg_temp.emails('sms-digits-login-alert') <> 2 THEN
    PERFORM pg_temp.fail('W21 no recovery for an alert that never arrived', pg_temp.emails('sms-digits-login-alert')::text);
  END IF;
  IF (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_digits_login_alerted_status') IS DISTINCT FROM 'failing' THEN
    PERFORM pg_temp.fail('W21 the record of the failed alert stays');
  END IF;

  -- W22: an outage alert all of whose emails failed, the status still failing: not sent again
  -- before 10 min (W16 sends it after 10 min).
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  v_at := (now() - interval '5 minutes')::text;
  UPDATE public.platform_config SET value = to_jsonb(v_at) WHERE key = 'sms_digits_login_alerted_at';
  UPDATE public.cron_http_calls SET called_at = v_at::timestamptz WHERE jobname = 'sms-digits-login-alert';
  INSERT INTO net._http_response (id, status_code) SELECT request_id, 500 FROM public.cron_http_calls WHERE jobname = 'sms-digits-login-alert';
  r := public.check_sms_digits_logins();
  IF pg_temp.emails('sms-digits-login-alert') <> 2 THEN
    PERFORM pg_temp.fail('W22 a failed alert is not sent again within 10 min', pg_temp.emails('sms-digits-login-alert')::text);
  END IF;

  -- W23 (schema review): one number that asked twice and never typed is one person, not two.
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000001', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'unknown' OR (r->>'judged')::int <> 1 THEN
    PERFORM pg_temp.fail('W23 two codes of one number are one number', r::text);
  END IF;
  IF pg_temp.emails('sms-digits-login-alert') <> 0 THEN PERFORM pg_temp.fail('W23 no email'); END IF;

  -- W24 (schema review): a prefix written by SQL as a jsonb number is watched.
  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = '536'::jsonb WHERE key = 'sms_digits_login_watch_prefixes';
  PERFORM pg_temp.code('+5363000001', interval '2 hours', interval '-110 minutes');
  PERFORM pg_temp.code('+5363000002', interval '30 minutes', interval '-20 minutes');
  r := public.check_sms_digits_logins();
  IF pg_temp.status() IS DISTINCT FROM 'failing' OR (r->>'copied')::int <> 2 THEN
    PERFORM pg_temp.fail('W24 a numeric prefix is watched', r::text);
  END IF;

  -- W25 (access review): the window, and with it how long the phones are kept, has a ceiling of
  -- 720 h whatever the setting says (a typo of 1680 for 168).
  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = '1680'::jsonb WHERE key = 'sms_digits_login_watch_window_hours';
  INSERT INTO public.sms_digits_login_codes (otp_id, phone, created_at, expires_at)
  VALUES (gen_random_uuid(), '+5363000009', now() - interval '40 days', now() - interval '40 days' + interval '10 minutes'),
         (gen_random_uuid(), '+5363000008', now() - interval '20 days', now() - interval '20 days' + interval '10 minutes');
  r := public.check_sms_digits_logins();
  IF EXISTS (SELECT 1 FROM public.sms_digits_login_codes WHERE phone = '+5363000009') THEN
    PERFORM pg_temp.fail('W25 a 40-day-old copy is deleted with a window of 1680 h', r::text);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sms_digits_login_codes WHERE phone = '+5363000008') THEN
    PERFORM pg_temp.fail('W25 a 20-day-old copy stays');
  END IF;
  IF (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'sms_digits_login_detail') NOT LIKE '%ventana de 720 h%' THEN
    PERFORM pg_temp.fail('W25 the detail shows the ceiling');
  END IF;
  UPDATE public.platform_config SET value = '168'::jsonb WHERE key = 'sms_digits_login_watch_window_hours';
  PERFORM pg_temp.reset();
END
$t$;

-- ── S: settings, telemetry, privileges and jobs ─────────────────────────────────────
DO $t$
BEGIN
  IF (SELECT value FROM public.platform_config WHERE key = 'sms_digits_balance_alert_usd') IS DISTINCT FROM '5'::jsonb THEN
    PERFORM pg_temp.fail('S1 a setting set before the migration is kept');
  END IF;
  IF (SELECT value FROM public.platform_config WHERE key = 'sms_digits_balance_empty_usd') IS DISTINCT FROM '0.2'::jsonb
     OR (SELECT value FROM public.platform_config WHERE key = 'sms_digits_login_watch_min_phones') IS DISTINCT FROM '2'::jsonb
     OR (SELECT value FROM public.platform_config WHERE key = 'sms_digits_login_watch_window_hours') IS DISTINCT FROM '168'::jsonb
     OR NOT EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'sms_digits_login_watch_prefixes') THEN
    PERFORM pg_temp.fail('S2 the migration seeds the settings');
  END IF;
  IF (SELECT value FROM public.platform_config WHERE key = 'sms_login_watch_exclude_prefixes') IS DISTINCT FROM '["+536"]'::jsonb THEN
    PERFORM pg_temp.fail('S3 the D7 watch keeps excluding +536');
  END IF;

  IF NOT public._platform_config_is_telemetry('sms_digits_balance_usd')
     OR NOT public._platform_config_is_telemetry('sms_digits_balance_error') THEN
    PERFORM pg_temp.fail('S4 the Digits balance and error are telemetry');
  END IF;
  IF NOT public._platform_config_is_telemetry('sms_balance_usd')
     OR NOT public._platform_config_is_telemetry('sms_balance_error')
     OR NOT public._platform_config_is_telemetry('weather_last_check')
     OR NOT public._platform_config_is_telemetry('sms_digits_login_detail') THEN
    PERFORM pg_temp.fail('S5 the telemetry keys of before stay');
  END IF;
  IF public._platform_config_is_telemetry('sms_digits_balance_status')
     OR public._platform_config_is_telemetry('sms_digits_login_status')
     OR public._platform_config_is_telemetry('sms_digits_balance_alert_usd') THEN
    PERFORM pg_temp.fail('S6 statuses and settings are still audited');
  END IF;

  IF to_regprocedure('public.check_sms_digits_logins()') IS NOT NULL THEN
    IF has_function_privilege('anon', 'public.check_sms_digits_logins()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.check_sms_digits_logins()', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.check_sms_digits_logins()', 'EXECUTE') THEN
      PERFORM pg_temp.fail('S7 only service_role runs the watch');
    END IF;
  END IF;
  IF to_regclass('public.sms_digits_login_codes') IS NOT NULL THEN
    -- The scaffold grants every new table to the three roles (as production did until
    -- 2026-10-30), so these hold only because of the migration's REVOKE.
    IF has_table_privilege('anon', 'public.sms_digits_login_codes', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR has_table_privilege('authenticated', 'public.sms_digits_login_codes', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'SELECT')
       OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'UPDATE')
       OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'INSERT')
       OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'DELETE') THEN
      PERFORM pg_temp.fail('S8 the copy table is only service_role''s');
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.sms_digits_login_codes'::regclass) THEN
      PERFORM pg_temp.fail('S8 the copy table has RLS');
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-digits-logins' AND schedule = '*/15 * * * *'
                   AND command LIKE '%public.check_sms_digits_logins()%') THEN
    PERFORM pg_temp.fail('S9 the watch runs every 15 min');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-digits-balance' AND schedule = '20,50 * * * *'
                   AND command LIKE '%cron_http_post(''check-digits-balance''%'
                   AND command LIKE '%/functions/v1/check-digits-balance%'
                   AND command LIKE '%''apikey'', get_service_role_key()%'
                   AND command NOT LIKE '%net.http_post%') THEN
    PERFORM pg_temp.fail('S10 the balance function runs at :20 and :50 through cron_http_post');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-login-flow' AND command = 'SELECT public.check_sms_login_flow();') THEN
    PERFORM pg_temp.fail('S11 the D7 watch job is left alone');
  END IF;
END
$t$;
