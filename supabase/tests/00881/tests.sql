-- Checks of the rehearsal of 00881. One that does not hold inserts a row into rehearsal._t_fail. What the watch decides and how
-- it repeats an email is in 00730 and does not change: here, which numbers it looks at and what the email says.
CREATE FUNCTION pg_temp.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  TRUNCATE public.otp_codes, net.http_request_queue, net._http_response, public.cron_http_calls, public.sms_digits_login_codes;
  DELETE FROM public.platform_config WHERE key LIKE 'sms_digits_login_%' AND key NOT LIKE 'sms_digits_login_watch_%';
$$;

-- A code asked p_ago ago, with its ten minutes: older than that it has expired. Typed a minute later, or never.
CREATE FUNCTION pg_temp.code(p_phone text, p_ago interval, p_typed boolean DEFAULT false) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.otp_codes (phone, code, created_at, expires_at, verified_at)
  VALUES (p_phone, '123456', now() - p_ago, now() - p_ago + interval '10 minutes', CASE WHEN p_typed THEN now() - p_ago + interval '1 minute' END)
$$;

CREATE FUNCTION pg_temp.emails() RETURNS TABLE (subject text, html text) LANGUAGE sql AS
$$ SELECT body->>'subject', body->>'template' FROM net.http_request_queue ORDER BY id $$;

-- ── 0: who sent the code ─────────────────────────────────────────────────────────────
DO $t$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'otp_codes'
                  AND column_name = 'sent_through' AND data_type = 'text' AND is_nullable = 'YES' AND column_default IS NULL) THEN
    PERFORM pg_temp.fail('O1 a code can say who sent it, and one of before says nothing');
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.otp_codes'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.otp_codes'::regclass) THEN
    PERFORM pg_temp.fail('O2 the codes stay closed to the clients');
  END IF;
END
$t$;

-- ── A: the settings ──────────────────────────────────────────────────────────────────
DO $t$
BEGIN
  IF (SELECT value FROM public.platform_config WHERE key = 'sms_digits_login_watch_prefixes') IS DISTINCT FROM '["+53"]'::jsonb THEN
    PERFORM pg_temp.fail('A1 it watches every Cuban number');
  END IF;
  IF (SELECT value FROM public.platform_config WHERE key = 'sms_digits_login_watch_min_phones') IS DISTINCT FROM '4'::jsonb THEN
    PERFORM pg_temp.fail('A2 it judges the last four');
  END IF;
  IF (SELECT value FROM public.platform_config WHERE key = 'sms_login_watch_exclude_prefixes') IS DISTINCT FROM '["+536"]'::jsonb THEN
    PERFORM pg_temp.fail('A3 the watch by the hour keeps its own setting');
  END IF;
END
$t$;

-- ── B: the night of 2027-01-01 ───────────────────────────────────────────────────────
DO $t$
DECLARE r jsonb; v_subject text; v_html text;
BEGIN
  PERFORM pg_temp.reset();
  PERFORM pg_temp.code('+5350000001', interval '3 hours');
  PERFORM pg_temp.code('+5350000002', interval '2 hours');
  PERFORM pg_temp.code('+5350000003', interval '1 hour');
  r := public.check_sms_digits_logins();
  IF (SELECT count(*) FROM pg_temp.emails()) <> 0 THEN PERFORM pg_temp.fail('B1 three numbers are not enough', r::text); END IF;

  PERFORM pg_temp.code('+5363000004', interval '20 minutes');
  r := public.check_sms_digits_logins();
  SELECT subject, html INTO v_subject, v_html FROM pg_temp.emails() LIMIT 1;
  IF v_subject IS DISTINCT FROM '[TriciGo] Los +53 no entran con el código por SMS: los últimos 4 números no lo escribieron' THEN
    PERFORM pg_temp.fail('B2 the fourth calls the team, and the subject says which numbers', COALESCE(v_subject, r::text));
  END IF;
  IF (SELECT count(*) FROM pg_temp.emails()) <> 2 THEN PERFORM pg_temp.fail('B2 one email for each recipient'); END IF;
  IF v_html NOT LIKE '%Los códigos a los +53 no llegan%' OR v_html NOT LIKE '%<b>4 números +53</b>%'
     OR v_html NOT LIKE '%nadie con uno de esos números <b>pueda entrar por teléfono</b>.</p>%' THEN
    PERFORM pg_temp.fail('B3 the text speaks of those numbers', v_html);
  END IF;
  IF v_html LIKE '%Los +536 reciben%' OR v_html LIKE '%números +536%' OR v_html LIKE '%entradas de los +536%' THEN
    PERFORM pg_temp.fail('B4 it does not blame the +536');
  END IF;
  IF v_html NOT LIKE '%<ol><li><b>El aviso de cortes</b>%' THEN PERFORM pg_temp.fail('B5 first, the notice of outages'); END IF;
  IF v_html LIKE '%5350000001%' OR v_html LIKE '%5363000004%' THEN PERFORM pg_temp.fail('B6 no phone in the email'); END IF;

  -- Somebody gets in: one recovery.
  TRUNCATE net.http_request_queue;
  PERFORM pg_temp.code('+5350000005', interval '3 minutes', true);
  r := public.check_sms_digits_logins();
  SELECT subject, html INTO v_subject, v_html FROM pg_temp.emails() LIMIT 1;
  IF v_subject IS DISTINCT FROM '[TriciGo] Los +53 volvieron a entrar con el código por SMS' THEN
    PERFORM pg_temp.fail('B7 the recovery says which numbers', COALESCE(v_subject, r::text));
  END IF;
  IF v_html NOT LIKE '%Los códigos a los +53 llegan otra vez%' OR v_html NOT LIKE '%<p>Alguien volvió a escribir su código%' OR v_html LIKE '%+536%' THEN
    PERFORM pg_temp.fail('B8 and its text too', v_html);
  END IF;
END
$t$;

-- ── C: another setting, and who can run it ───────────────────────────────────────────
DO $t$
DECLARE r jsonb; v_subject text;
BEGIN
  PERFORM pg_temp.reset();
  UPDATE public.platform_config SET value = to_jsonb('5364, +5363<b>'::text) WHERE key = 'sms_digits_login_watch_prefixes';
  UPDATE public.platform_config SET value = '1'::jsonb WHERE key = 'sms_digits_login_watch_min_phones';
  PERFORM pg_temp.code('+5364000001', interval '20 minutes');
  r := public.check_sms_digits_logins();
  SELECT subject INTO v_subject FROM pg_temp.emails() LIMIT 1;
  IF v_subject IS DISTINCT FROM '[TriciGo] Los +5364, +5363<b> no entran con el código por SMS: los últimos 1 números no lo escribieron' THEN
    PERFORM pg_temp.fail('C1 the subject names every prefix', COALESCE(v_subject, r::text));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_temp.emails() WHERE html LIKE '%+5363<b>%') THEN PERFORM pg_temp.fail('C2 the setting is escaped in the text'); END IF;
  IF has_function_privilege('anon', 'public.check_sms_digits_logins()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_sms_digits_logins()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.check_sms_digits_logins()', 'EXECUTE') THEN
    PERFORM pg_temp.fail('C3 only the service role runs it');
  END IF;
  UPDATE public.platform_config SET value = '["+53"]'::jsonb WHERE key = 'sms_digits_login_watch_prefixes';
  UPDATE public.platform_config SET value = '4'::jsonb WHERE key = 'sms_digits_login_watch_min_phones';
END
$t$;
