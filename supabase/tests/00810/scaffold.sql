-- Scaffold of the rehearsal of 00810: sms_deliveries and the SMS watchdogs as production had them
-- on 2026-12-23, built with the migrations that made them, so no body here is a copy by hand.
--   * 00710's scaffold gives the stubs: roles, pg_cron, pg_net, the vault key, platform_config,
--     rate_limits, otp_codes and cron_http_post. Its own sms_deliveries is dropped: it gives sent_at
--     a default that production does not have, which would hide what this migration fixes.
--   * 00266, 00556, 00566, 00710 and 00712 run as postgres, which is not a superuser.
--   * 00640 removed the EXCEPTION handler of the two checks; the same replacement is made here.
-- The four bodies must have the md5 read from production, or this would test something else.
\ir ../00710/scaffold.sql

RESET ROLE;
-- As in production: the service role skips RLS, postgres can act as it, a new function starts open to
-- the roles of the API and the tables of public start with every GRANT. Roles belong to the whole
-- server: only touched when needed, so two rehearsals at once do not collide.
DO $role$
BEGIN
  IF NOT (SELECT r.rolbypassrls FROM pg_roles r WHERE r.rolname = 'service_role') THEN
    ALTER ROLE service_role BYPASSRLS;
  END IF;
  IF NOT pg_has_role('postgres', 'service_role', 'MEMBER') THEN
    GRANT service_role TO postgres;
  END IF;
END
$role$;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
DROP TABLE public.sms_deliveries;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
ALTER FUNCTION public.is_admin() OWNER TO postgres;

SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00266_sms_deliveries.sql
GRANT ALL ON public.sms_deliveries TO anon, authenticated, service_role;
\ir ../../migrations/00556_sms_outage_watchdog.sql
\ir ../../migrations/00566_sms_delivery_rate_watchdog.sql
DO $strip$
DECLARE
  -- 00640's handler, and the comment lines that production's copy of check_sms_delivery_health
  -- does not have: it was applied without them.
  c_handler text := E'EXCEPTION WHEN OTHERS THEN\n  RAISE WARNING ''%s failed: %% %%'', SQLSTATE, SQLERRM;\n  RETURN jsonb_build_object(''ok'', false, ''error'', SQLERRM);\n';
  c_note    text := E'  -- Defensivo: el watchdog NUNCA debe tumbar el cron ni propagar un error.\n';
  c_drop    text[] := ARRAY[
    '  -- Las últimas K solicitudes de OTP (1 fila = 1 ventana de 10 min con actividad).',
    '  -- Teléfonos distintos que pidieron un código desde el último SMS que sí salió.',
    '  -- Persistir SIEMPRE el estado, aunque el email falle después.',
    '  -- ── Alertar SOLO en transición; ''unknown'' nunca notifica ────────────────────────',
    '      -- business_notification_email puede ser CSV; send-email toma un destinatario por llamada.',
    '                       -- HTML crudo: send-email lo acepta por el legacy path de',
    '                       -- resolveTemplate(). El guardrail solo rechaza slugs pelados.'];
  v_def  text;
  v_line text;
BEGIN
  v_def := replace(pg_get_functiondef('public.check_sms_delivery_rate()'::regprocedure), c_note, '');
  EXECUTE replace(v_def, format(c_handler, 'check_sms_delivery_rate'), '');

  v_def := replace(pg_get_functiondef('public.check_sms_delivery_health()'::regprocedure), c_note, '');
  FOREACH v_line IN ARRAY c_drop LOOP
    v_def := replace(v_def, v_line || E'\n', '');
  END LOOP;
  EXECUTE replace(v_def, format(c_handler, 'check_sms_delivery_health'), '');
END
$strip$;
\ir ../../migrations/00710_sms_watchdogs_credit_balance_logins.sql
\ir ../../migrations/00712_sms_login_flow_failed_alert_recovery.sql
RESET SESSION AUTHORIZATION;

DO $check$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(fn || ' ' || md5(p.prosrc) || '/' || length(p.prosrc), ', ') INTO v_bad
    FROM (VALUES
      ('public.check_sms_delivery_health()',                     'bf6f70fa0eccf6204f901585a6231ff3'),
      ('public.check_sms_delivery_rate()',                       'b4a1e7798ef2ad6b78c2722591b2137a'),
      ('public.check_sms_login_flow()',                          '9c4f124253be31679508106a9b83ff3c'),
      ('public.alert_sms_insufficient_credit(text,numeric)',     'ff4d0ef846e4d798e1cca57a1cbfc1ce')
    ) AS t(fn, prod) JOIN pg_proc p ON p.oid = t.fn::regprocedure
   WHERE md5(p.prosrc) <> t.prod;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'scaffold: not the production body: %', v_bad;
  END IF;

  -- Column by column, the table production has: in particular sent_at with no default.
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull
                        || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-'), ' ' ORDER BY a.attnum)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.sms_deliveries'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     <> 'id:uuid:true:gen_random_uuid() request_id:text:true:- msg_id:text:false:- recipient:text:true:- '
     || 'originator:text:false:- provider:text:true:''d7''::text status:text:true:''queued''::text tag:text:false:- '
     || 'raw_dlr:jsonb:false:- sent_at:timestamp with time zone:false:- delivered_at:timestamp with time zone:false:- '
     || 'last_event_at:timestamp with time zone:true:now() created_at:timestamp with time zone:true:now()' THEN
    RAISE EXCEPTION 'scaffold: sms_deliveries is not the table of production';
  END IF;
END
$check$;

-- Rows the migration has to correct, and rows it has to leave alone.
SET ROLE postgres;
INSERT INTO public.sms_deliveries
  (request_id, recipient, provider, status, sent_at, delivered_at, last_event_at, created_at, raw_dlr) VALUES
  -- the 2026-09-07 row: a late 'sent' stored over the delivery
  ('seed-late',      '+5355500001', 'd7', 'sent', '2026-09-07 16:05:23.7+00', '2026-09-07 16:05:30.4+00', '2026-09-07 16:10:36.8+00', '2026-09-07 16:05:24.9+00', '{"status":"sent"}'),
  -- a failure stored over the delivery
  ('seed-failed',    '+5355500002', 'd7', 'un_delivered', '2026-12-04 02:29:28.9+00', '2026-12-04 02:31:42.4+00', '2026-12-04 02:31:42.4+00', '2026-12-04 02:29:29.0+00', '{"status":"un_delivered"}'),
  -- the 2026-11-26 row: the receipt came first and left no sent_at
  ('seed-first',     '+5355500003', 'd7', 'delivered', NULL, '2026-11-26 03:39:56.7+00', '2026-11-26 03:39:56.7+00', '2026-11-26 03:39:46.9+00', '{"status":"delivered"}'),
  -- right as they are
  ('seed-ok',        '+5355500004', 'd7', 'delivered', '2026-12-01 10:00:00+00', '2026-12-01 10:00:11+00', '2026-12-01 10:04:55+00', '2026-12-01 10:00:00.1+00', '{"status":"delivered"}'),
  ('seed-sent',      '+5355500005', 'd7', 'sent', '2026-12-01 11:00:00+00', NULL, '2026-12-01 11:00:00+00', '2026-12-01 11:00:00.1+00', '{"event_type":"otp"}'),
  ('seed-fail',      '+5355500006', 'd7', 'un_delivered', '2026-12-01 12:00:00+00', NULL, '2026-12-01 12:00:09+00', '2026-12-01 12:00:00.1+00', '{"status":"un_delivered"}'),
  ('seed-digits',    '+5363500007', 'digits', 'sent', '2026-12-08 10:00:00+00', NULL, '2026-12-08 10:00:00+00', '2026-12-08 10:00:00.1+00', '{"event_type":"otp"}');
RESET ROLE;
