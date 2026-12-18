-- ============================================================
-- 00730 — Vigilantes de la ruta de SMS de los +536 (TG-37).
--
-- Desde el 2026-12-06 los códigos de entrada a los +536 salen primero por Digits Cloud (00727):
-- D7 los acepta y no los entrega. Esta migración agrega dos vigilantes para esa ruta, separados
-- de los de D7. Plan: docs/superpowers/plans/2026-12-09-sms-digits-watch-tg37.md
--
--   A. Ajustes en platform_config (no pisa lo que ya exista).
--   B. sms_digits_balance_usd y sms_digits_balance_error son telemetría: check-digits-balance
--      los escribe en cada corrida y no tienen que llenar admin_actions (la clase de 00606).
--   C. sms_digits_login_codes: copia de los códigos de entrada de los +536 (tabla candado).
--   D. check_sms_digits_logins(): avisa cuando los últimos números +536 no escribieron su código.
--   E. Crons: check-sms-digits-logins (cada 15 min) y check-digits-balance (la Edge Function,
--      a los :20 y :50).
--
-- Por qué los +536 siguen excluidos de check_sms_login_flow (00710): ese vigilante da 'ok' con
-- una sola entrada, así que una entrada por Digits taparía un corte de D7 en el resto de los
-- números, y un corte de Digits nunca se vería entre las entradas del resto. Cada ruta tiene el suyo.
--
-- ORDEN DE DESPLIEGUE: desplegar la Edge Function check-digits-balance ANTES de aplicar esta
-- migración. El cron la llama a los :20 y :50; sin la función, cada llamada da 404 y
-- check_cron_http_failures avisa por correo.
-- ============================================================

-- ── A. Ajustes ──────────────────────────────────────────────────────────────────────────
INSERT INTO public.platform_config (key, value) VALUES
  ('sms_digits_balance_alert_usd',        '3'::jsonb),
  ('sms_digits_balance_empty_usd',        '0.2'::jsonb),
  ('sms_digits_login_watch_prefixes',     '["+536"]'::jsonb),
  ('sms_digits_login_watch_min_phones',   '2'::jsonb),
  ('sms_digits_login_watch_window_hours', '168'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ── B. Telemetría ─────────────────────────────────────────────────────────────────────
-- Se niega a reemplazar un cuerpo que no conoce: el de 00710 (md5 leído en producción el
-- 2026-12-09), o el suyo si se vuelve a correr. Los dos se comparan sin retornos de carro, por si
-- uno se aplicó pegado desde Windows. Un cuerpo posterior que extienda la lista no se pisa.
DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc
   WHERE oid = 'public._platform_config_is_telemetry(text)'::regprocedure;
  IF v_md5 NOT IN ('bb8657470b9dfeec9165a0805b905204', 'ee12c9257e751a36deba8f27e93d1a36') THEN
    RAISE EXCEPTION '00730: _platform_config_is_telemetry no es el cuerpo de 00710 ni el de 00730 (md5 %)', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public._platform_config_is_telemetry(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p_key ~ '_(at|detail)$' OR p_key IN ('weather_last_check', 'sms_balance_usd', 'sms_balance_error',
                                               'sms_digits_balance_usd', 'sms_digits_balance_error');
$function$;

-- ── C. Copia de los códigos de entrada de los +536 ────────────────────────────────────
-- otp_codes se borra 2 h después de que un código vence (00063) y los +536 piden uno o dos
-- códigos por día, así que el vigilante guarda los suyos. Una fila por código (otp_id =
-- otp_codes.id). verified_at es la prueba de que el código llegó: alguien lo escribió.
-- Tabla candado: RLS sin políticas y solo service_role. La escribe solo check_sms_digits_logins
-- (SECURITY DEFINER), que borra las filas de más de sms_digits_login_watch_window_hours + 24 h.
CREATE TABLE IF NOT EXISTS public.sms_digits_login_codes (
  otp_id      uuid        PRIMARY KEY,
  phone       text        NOT NULL,
  created_at  timestamptz NOT NULL,
  expires_at  timestamptz NOT NULL,
  verified_at timestamptz,
  copied_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sms_digits_login_codes_created_at_idx
  ON public.sms_digits_login_codes (created_at DESC);
ALTER TABLE public.sms_digits_login_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_digits_login_codes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sms_digits_login_codes TO service_role;
COMMENT ON TABLE public.sms_digits_login_codes IS
  '00730: copia de los códigos de entrada de los números de sms_digits_login_watch_prefixes, '
  'para el vigilante check_sms_digits_logins. Tabla candado, solo service_role.';

-- ── D. Vigilante de entradas de los +536 ──────────────────────────────────────────────
-- Cada corrida:
--   1. copia los otp_codes de los prefijos vigilados creados en las últimas 6 h (expires_at al
--      día, verified_at el primero que aparezca) y borra las copias viejas;
--   2. toma, por número, su código juzgado más nuevo creado en la ventana
--      (sms_digits_login_watch_window_hours más 1 h: la ventana se cuenta desde la corrida que
--      juzga, y un código se juzga hasta ~45 min después de creado). Un código se juzga cuando
--      venció (nadie puede reenviarlo ni escribirlo después) o apenas lo escribieron (un código
--      escrito no vuelve atrás). Así, quien escribió un código nuevo no cuenta como falla por uno
--      viejo que no escribió;
--   3. mira los sms_digits_login_watch_min_phones números juzgados más nuevos: 'failing' si
--      ninguno escribió su código, 'ok' si alguno lo escribió; con menos números, el estado queda.
-- Solo cuenta el código escrito (verified_at): un login con Google después de un código que no
-- llegó es justo la falla que hay que ver, y un reenvío repite la misma fila de otp_codes.
-- Quien no tiene sesión puede pedir códigos para dos +536 y no escribirlos: el aviso sale. Como
-- un aviso de corte no se repite hasta la recuperación, eso da como mucho un aviso por cada
-- entrada real.
-- Sin EXCEPTION alrededor del cuerpo (00640): un error tiene que llegar a check_cron_sql_failures.
-- Si la corrida falla al avisar (sin la clave del vault), se deshace también la copia; si eso
-- dura más de ~2 h, los códigos de ese hueco se pierden (otp_codes ya los borró).
CREATE OR REPLACE FUNCTION public.check_sms_digits_logins()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_now       timestamptz := now();
  v_prefixes  text[];
  v_min       int;
  v_window    int;
  v_copied    int := 0;
  v_pruned    int := 0;
  v_judged    int := 0;
  v_typed     int := 0;
  v_prev      text;
  v_status    text;
  v_since     timestamptz;
  v_minutes   int;
  v_detail    text;
  v_balance   text;
  v_bal_state text;
  v_to_raw    text;
  v_rcpt      text;
  v_key       text;
  v_headers   jsonb;
  v_subject   text;
  v_html      text;
  v_sent      int := 0;
  v_told      text;
  v_told_at   timestamptz;
  v_calls     int;
  v_answered  int;
  v_delivered int;
BEGIN
  v_min    := public._sms_cfg_int('sms_digits_login_watch_min_phones', 2, 1);
  -- Como mucho 720 h (30 días): la ventana decide también cuánto se guardan los teléfonos
  -- (la ventana más 24 h), y un error de tipeo en el panel no tiene que guardarlos meses.
  v_window := LEAST(public._sms_cfg_int('sms_digits_login_watch_window_hours', 168, 1), 720);

  -- Prefijos vigilados. Como array jsonb (lo que escribe esta migración), como texto separado
  -- por comas (lo que guarda el panel al editarlo, a veces con los corchetes) o como un número
  -- escrito por SQL (536). Se normalizan con un '+' adelante. Sin la fila, '+536'; una lista
  -- vacía no vigila nada.
  IF EXISTS (SELECT 1 FROM platform_config WHERE key = 'sms_digits_login_watch_prefixes') THEN
    SELECT COALESCE(array_agg('+' || ltrim(btrim(e.p), '+')) FILTER (WHERE ltrim(btrim(e.p), '+') <> ''), '{}')
      INTO v_prefixes
      FROM platform_config c,
           LATERAL unnest(CASE jsonb_typeof(c.value)
                            WHEN 'array'  THEN ARRAY(SELECT jsonb_array_elements_text(c.value))
                            WHEN 'string' THEN string_to_array(regexp_replace(c.value #>> '{}', '[]["]', '', 'g'), ',')
                            WHEN 'number' THEN ARRAY[c.value #>> '{}']
                            ELSE '{}'::text[] END) AS e(p)
     WHERE c.key = 'sms_digits_login_watch_prefixes';
  ELSE
    v_prefixes := ARRAY['+536'];
  END IF;
  v_prefixes := COALESCE(v_prefixes, '{}');

  -- 1. Copiar los códigos de los prefijos vigilados y borrar las copias viejas.
  INSERT INTO sms_digits_login_codes (otp_id, phone, created_at, expires_at, verified_at)
  SELECT o.id, o.phone, o.created_at, o.expires_at, o.verified_at
    FROM otp_codes o
   WHERE o.created_at >= v_now - interval '6 hours'
     AND EXISTS (SELECT 1 FROM unnest(v_prefixes) AS x(p) WHERE starts_with(o.phone, x.p))
  ON CONFLICT (otp_id) DO UPDATE
     SET expires_at  = EXCLUDED.expires_at,
         verified_at = COALESCE(sms_digits_login_codes.verified_at, EXCLUDED.verified_at);
  GET DIAGNOSTICS v_copied = ROW_COUNT;

  DELETE FROM sms_digits_login_codes
   WHERE created_at < v_now - make_interval(hours => v_window + 24);
  GET DIAGNOSTICS v_pruned = ROW_COUNT;

  -- 2 y 3. Juzgar los números más nuevos.
  WITH decided AS (
    SELECT DISTINCT ON (c.phone) c.phone, c.created_at, c.verified_at
      FROM sms_digits_login_codes c
     WHERE c.created_at >= v_now - make_interval(hours => v_window + 1)
       AND (c.verified_at IS NOT NULL OR c.expires_at < v_now)
       AND EXISTS (SELECT 1 FROM unnest(v_prefixes) AS x(p) WHERE starts_with(c.phone, x.p))
     ORDER BY c.phone, c.created_at DESC
  ), judged AS (
    SELECT d.verified_at
      FROM decided d
     ORDER BY d.created_at DESC
     LIMIT v_min
  )
  SELECT count(*), count(*) FILTER (WHERE verified_at IS NOT NULL)
    INTO v_judged, v_typed
    FROM judged;

  SELECT value #>> '{}' INTO v_prev FROM platform_config WHERE key = 'sms_digits_login_status';
  v_prev := COALESCE(v_prev, 'unknown');

  v_status := CASE WHEN v_typed > 0 THEN 'ok'
                   WHEN v_judged >= v_min THEN 'failing'
                   ELSE v_prev END;

  SELECT CASE WHEN (value #>> '{}') ~ '^[0-9]{4}-' THEN (value #>> '{}')::timestamptz END
    INTO v_since FROM platform_config WHERE key = 'sms_digits_login_since_at';
  IF v_status IS DISTINCT FROM v_prev OR v_since IS NULL THEN
    v_minutes := CASE WHEN v_since IS NULL THEN NULL
                      ELSE (extract(epoch FROM v_now - v_since) / 60)::int END;
    v_since := v_now;
  END IF;

  v_detail := v_judged::text || ' de ' || v_min::text || ' números juzgados, '
           || v_typed::text || ' escribieron su código (ventana de ' || v_window::text || ' h)'
           || CASE WHEN v_typed = 0 AND v_judged < v_min
                   THEN ' · pocos números, se mantiene el estado' ELSE '' END;

  INSERT INTO platform_config (key, value) VALUES
    ('sms_digits_login_status',   to_jsonb(v_status)),
    ('sms_digits_login_at',       to_jsonb(v_now::text)),
    ('sms_digits_login_since_at', to_jsonb(v_since::text)),
    ('sms_digits_login_detail',   to_jsonb(v_detail))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  -- Lo último que se le dijo al equipo, aparte del estado, con la regla de 00712: un aviso cuenta
  -- recién cuando salió. Si todos sus correos respondieron con error, no llegó, y se sabe en
  -- cuanto respondieron. Repetir el mismo aviso espera 10 min; si el estado ya cambió, se decide
  -- enseguida: un corte que terminó no manda la recuperación de un corte del que nadie se enteró.
  -- Uno sin respuesta todavía, o con la respuesta ya podada (6 h), cuenta como llegado.
  SELECT value #>> '{}' INTO v_told FROM platform_config WHERE key = 'sms_digits_login_alerted_status';
  v_told := COALESCE(v_told, 'unknown');
  SELECT CASE WHEN (value #>> '{}') ~ '^[0-9]{4}-' THEN (value #>> '{}')::timestamptz END
    INTO v_told_at FROM platform_config WHERE key = 'sms_digits_login_alerted_at';
  IF v_told_at IS NOT NULL THEN
    SELECT count(*), count(r.id), count(*) FILTER (WHERE r.status_code BETWEEN 200 AND 299)
      INTO v_calls, v_answered, v_delivered
      FROM cron_http_calls c LEFT JOIN net._http_response r ON r.id = c.request_id
     WHERE c.jobname = 'sms-digits-login-alert' AND c.called_at = v_told_at;
    IF v_calls > 0 AND v_answered = v_calls AND v_delivered = 0
       AND NOT (v_status = v_told AND v_told_at > v_now - interval '10 minutes') THEN
      -- Un aviso de corte que no llegó: nadie sabe del corte. Una recuperación que no llegó: el
      -- equipo sigue creyendo que hay corte.
      v_told := CASE WHEN v_told = 'failing' THEN 'unknown' ELSE 'failing' END;
    END IF;
  END IF;

  IF NOT ((v_status = 'failing' AND v_told <> 'failing') OR (v_status = 'ok' AND v_told = 'failing')) THEN
    RETURN jsonb_build_object('status', v_status, 'prev', v_prev, 'judged', v_judged, 'typed', v_typed,
                              'copied', v_copied, 'pruned', v_pruned,
                              'transitioned', v_status IS DISTINCT FROM v_prev, 'emails_sent', 0);
  END IF;

  SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'business_notification_email';
  IF v_to_raw IS NOT NULL AND position('@' IN v_to_raw) > 0 THEN
    v_key := get_service_role_key();
    IF v_key IS NULL THEN
      RAISE EXCEPTION 'check_sms_digits_logins: no service role key in the vault'
        USING DETAIL = 'sms_digits_login_alert_no_service_key';
    END IF;
    v_headers := jsonb_build_object('Content-Type', 'application/json',
                                    'Authorization', 'Bearer ' || v_key, 'apikey', v_key);

    IF v_status = 'failing' THEN
      SELECT value #>> '{}' INTO v_balance FROM platform_config WHERE key = 'sms_digits_balance_usd';
      SELECT value #>> '{}' INTO v_bal_state FROM platform_config WHERE key = 'sms_digits_balance_status';

      v_subject := '[TriciGo] Los +536 no entran con el código por SMS: los últimos '
                || v_judged::text || ' números no lo escribieron';
      v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
        || '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">Los códigos a los +536 no llegan</h2>'
        || '<p>Los últimos <b>' || v_judged::text || ' números +536</b> que pidieron un código de entrada no lo escribieron. '
        || 'Los +536 reciben el código por Digits Cloud, porque D7 no les llega. Mientras dure, quien tenga un +536 '
        || '<b>no puede entrar por teléfono</b>.</p>'
        || '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Último saldo de Digits</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">$' || public._html_escape(COALESCE(v_balance, '?')) || ' (' || public._html_escape(COALESCE(v_bal_state, 'sin leer')) || ')</td></tr>'
        || '<tr><td style="padding:6px"><b>Fecha (UTC)</b></td><td style="padding:6px;text-align:right">' || v_now::text || '</td></tr>'
        || '</table>'
        || '<p><b>Qué revisar, en este orden:</b></p><ol>'
        || '<li><b>El saldo de Digits</b> en <code>portal.totp.digits-cloud.com</code> (Saldo y recargas). Sin saldo, '
        || 'Digits rechaza el envío y el código sale por D7, que no llega a los +536.</li>'
        || '<li><b>Los mensajes</b> en el portal: si dicen Entregado y nadie escribe el código, cambió la ruta de Digits '
        || 'a ETECSA. Eso lo resuelve el soporte de Digits.</li>'
        || '<li><b>Los logs <code>[digits]</code> y <code>[sms]</code></b> de send-sms-otp: un rechazo o un '
        || '<code>timed out</code> de Digits manda el código por D7.</li>'
        || '</ol>'
        || '<p style="color:#777;font-size:12px">Vigilante de entradas de los +536 (check_sms_digits_logins, 00730). '
        || 'Mira los números que empiezan con ' || public._html_escape(array_to_string(v_prefixes, ', '))
        || '. Ajustes en platform_config.sms_digits_login_watch_*. No respondas.</p>'
        || '</body></html>';
    ELSE
      v_subject := '[TriciGo] Los +536 volvieron a entrar con el código por SMS';
      v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
        || '<h2 style="color:#059669;border-bottom:2px solid #059669;padding-bottom:8px">Los códigos a los +536 llegan otra vez</h2>'
        || '<p>Un número +536 volvió a escribir su código'
        || CASE WHEN v_minutes IS NOT NULL THEN ' después de unos <b>' || v_minutes::text || ' min</b> sin entradas' ELSE '' END
        || '.</p>'
        || '<p style="color:#777;font-size:12px">Vigilante de entradas de los +536 (check_sms_digits_logins, 00730). No respondas.</p>'
        || '</body></html>';
    END IF;

    FOR v_rcpt IN
      SELECT btrim(x) FROM unnest(string_to_array(v_to_raw, ',')) AS t(x) WHERE position('@' IN x) > 0
    LOOP
      PERFORM public.cron_http_post('sms-digits-login-alert',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
        headers := v_headers,
        body    := jsonb_build_object('recipient_email', v_rcpt, 'subject', v_subject,
                                      'template', v_html, 'data', '{}'::jsonb));
      v_sent := v_sent + 1;
    END LOOP;
  END IF;

  IF v_sent > 0 THEN
    INSERT INTO platform_config (key, value) VALUES
      ('sms_digits_login_alerted_status', to_jsonb(v_status)),
      ('sms_digits_login_alerted_at',     to_jsonb(v_now::text))
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  END IF;

  RETURN jsonb_build_object('status', v_status, 'prev', v_prev, 'judged', v_judged, 'typed', v_typed,
                            'copied', v_copied, 'pruned', v_pruned,
                            'transitioned', v_status IS DISTINCT FROM v_prev, 'emails_sent', v_sent);
END;
$function$;

COMMENT ON FUNCTION public.check_sms_digits_logins() IS
  '00730: copia los códigos de entrada de los +536 (otp_codes) y avisa cuando los últimos '
  'sms_digits_login_watch_min_phones números no escribieron el suyo. Separado de '
  'check_sms_login_flow (00710), que vigila la ruta de D7.';

REVOKE ALL ON FUNCTION public.check_sms_digits_logins() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_sms_digits_logins() TO service_role;

-- ── E. Crons ──────────────────────────────────────────────────────────────────────────
SELECT cron.unschedule('check-sms-digits-logins')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-digits-logins');
SELECT cron.schedule('check-sms-digits-logins', '*/15 * * * *',
  $cron$SELECT public.check_sms_digits_logins();$cron$);

SELECT cron.unschedule('check-digits-balance')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-digits-balance');
SELECT cron.schedule(
  'check-digits-balance',
  '20,50 * * * *',
  $cron$
  SELECT public.cron_http_post('check-digits-balance',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/check-digits-balance',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || get_service_role_key(),
                 'apikey', get_service_role_key()),
    body    := '{}'::jsonb);
  $cron$
);

-- ── Comprobación final ────────────────────────────────────────────────────────────────
DO $check$
DECLARE v_fn oid := to_regprocedure('public.check_sms_digits_logins()');
BEGIN
  IF v_fn IS NULL OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_fn) THEN
    RAISE EXCEPTION '00730: check_sms_digits_logins tiene que existir y ser SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00730: anon y authenticated no pueden ejecutar check_sms_digits_logins';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.sms_digits_login_codes'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.sms_digits_login_codes'::regclass) THEN
    RAISE EXCEPTION '00730: sms_digits_login_codes tiene que tener RLS y ninguna política';
  END IF;
  -- Con una lista, has_table_privilege es verdadero si el rol tiene cualquiera de ellos.
  IF has_table_privilege('anon', 'public.sms_digits_login_codes', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('authenticated', 'public.sms_digits_login_codes', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'UPDATE')
     OR NOT has_table_privilege('service_role', 'public.sms_digits_login_codes', 'DELETE') THEN
    RAISE EXCEPTION '00730: sms_digits_login_codes es solo de service_role';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = v_fn) ~* 'exception[[:space:]]+when' THEN
    RAISE EXCEPTION '00730: check_sms_digits_logins no puede atrapar sus errores (00640)';
  END IF;
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
       WHERE oid = 'public._platform_config_is_telemetry(text)'::regprocedure) <> 'ee12c9257e751a36deba8f27e93d1a36' THEN
    RAISE EXCEPTION '00730: _platform_config_is_telemetry no quedó con el cuerpo de 00730';
  END IF;
  IF NOT public._platform_config_is_telemetry('sms_digits_balance_usd')
     OR NOT public._platform_config_is_telemetry('sms_digits_balance_error')
     OR NOT public._platform_config_is_telemetry('sms_balance_usd')
     OR public._platform_config_is_telemetry('sms_digits_balance_status') THEN
    RAISE EXCEPTION '00730: las claves de telemetría no quedaron como se esperaba';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-digits-logins')
     OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-digits-balance'
                      AND command LIKE '%cron_http_post(''check-digits-balance''%') THEN
    RAISE EXCEPTION '00730: faltan los crons';
  END IF;
END
$check$;
