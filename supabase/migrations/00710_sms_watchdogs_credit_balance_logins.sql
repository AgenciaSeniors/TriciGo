-- 00710: Vigilantes de SMS que ven un corte de saldo y una ruta que no entrega (TG-29)
--
-- CONTEXTO (corte del 2026-11-25)
-- D7 se quedó sin saldo de 21:02 UTC del 25-11 a 02:35 UTC del 26-11 y, hasta las 04:55,
-- marcó los códigos como entregados sin que llegaran. Ningún vigilante avisó:
--   • check_sms_delivery_health (00556) mira los reembolsos de send-sms-otp, y D7 respondía
--     "aceptado", así que no hubo ninguno.
--   • check_sms_delivery_rate (00566) mira las rachas de un_delivered, y los acuses no decían eso.
--   • process-sms-dlr descartó 2239 acuses insufficient_credit como 'unknown' (sin loguear el texto).
--   • check-sms-balance miraba cada 6 h y ya estaba en 'low', así que la caída a cero no mandó
--     nada nuevo: el recordatorio era cada 24 h.
-- La señal que sí cayó a cero: las entradas con código. Ningún vigilante la miraba.
--
-- QUÉ HACE
--   A. sms_deliveries acepta insufficient_credit, not_reachable y spam_content (la lista de D7).
--   B. alert_sms_insufficient_credit: process-sms-dlr la llama con cada acuse insufficient_credit
--      y el saldo que leyó de D7; con el saldo agotado manda un correo como mucho cada
--      sms_credit_alert_cooldown_min (60).
--   C. check_sms_login_flow (cron cada 5 min): números a los que se les mandó un código contra
--      códigos verificados. Avisa cuando cambia el estado.
--   D. sms_balance_samples (tabla candado) para que check-sms-balance mida el gasto de la última
--      hora, y su cron pasa a cada 30 min.
--   E. sms_balance_usd deja de auditarse: check-sms-balance lo escribe cada 30 min.
--
-- LA REGLA DE C, MEDIDA CONTRA 29 DÍAS (2026-10-30 a 2026-11-28, evaluada cada 10 min)
-- Pedidos: filas send-sms-otp:phone:* de rate_limits con count >= 1 (salió el SMS). Entradas:
-- para la historia, sesiones con contraseña de usuarios con teléfono; en vivo, otp_codes.verified_at.
-- Sin los +536, a los que D7 no llega (TG-37):
--   >= 5 números pidieron hace 60 a 10 min, 0 entradas en 30 min -> 4 falsos, avisa a las 21:40
--   >= 5 números pidieron hace 60 a 10 min, 0 entradas en 45 min -> 1 falso, avisa a las 21:50  <- elegido
--   >= 5 números pidieron hace 60 a 10 min, 0 entradas en 60 min -> 0 falsos, avisa a las 22:10 y
--      no ve la segunda parte (03:15 a 04:55, "entregado" que no llega)
-- El falso que queda es de la 1 de la madrugada en Cuba (gente que pidió y se fue). El aviso de B
-- cubre el corte de saldo en segundos; C es el que ve "D7 dice entregado y no llega".
--
-- ESTADO PEGAJOSO: una entrada en la ventana dice 'ok'; >= 5 números sin entradas dice 'failing';
-- con menos pedidos no hay evidencia y queda el estado anterior. Así un corte de noche, cuando la
-- gente deja de intentar, no se lee como recuperación, y el correo de recuperación sale con la
-- primera entrada real.
--
-- Las funciones de cron no tienen EXCEPTION WHEN OTHERS (CLAUDE.md, 00640): si fallan, la corrida
-- falla y la ve check_cron_sql_failures. Los correos salen por public.cron_http_post (etiquetas
-- sms-credit-alert y sms-login-alert) para que check_cron_http_failures vea si send-email falla.

SET lock_timeout = '5s';

-- ── A. Estados de D7 en sms_deliveries ──────────────────────────────────────────────
ALTER TABLE public.sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_status_check;
ALTER TABLE public.sms_deliveries ADD CONSTRAINT sms_deliveries_status_check CHECK (status IN (
  'queued', 'sent', 'scheduled', 'delivered', 'un_delivered', 'expired', 'failed', 'rejected',
  'unknown', 'insufficient_credit', 'not_reachable', 'spam_content'));

-- ── Ajustes (editables sin redeploy) ──────────────────────────────────────────────────
INSERT INTO public.platform_config (key, value) VALUES
  ('sms_credit_alert_cooldown_min',    '60'::jsonb),
  ('sms_login_watch_min_phones',       '5'::jsonb),
  ('sms_login_watch_window_min',       '60'::jsonb),
  ('sms_login_watch_grace_min',        '10'::jsonb),
  ('sms_login_watch_silence_min',      '45'::jsonb),
  ('sms_login_watch_exclude_prefixes', '["+536"]'::jsonb),
  ('sms_balance_empty_usd',            '0.5'::jsonb),
  ('sms_balance_runway_alert_hours',   '6'::jsonb),
  ('sms_balance_urgent_realert_hours', '2'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- check-sms-balance compara contra el nivel del último correo que salió. Hasta 00710 ese nivel
-- era sms_balance_status; se copia una vez para que el primer aviso después del despliegue no
-- se repita ni se pierda.
INSERT INTO public.platform_config (key, value)
SELECT 'sms_balance_alerted_status', value FROM public.platform_config WHERE key = 'sms_balance_status'
ON CONFLICT (key) DO NOTHING;

-- Lee un ajuste entero sin romperse: el panel guarda los valores como texto ("60") y alguien
-- puede escribir "30.5". Un valor que no es un número de hasta 6 cifras vale el de por defecto.
-- Un error acá dejaría muerto el aviso de saldo agotado sin que nadie lo vea, porque
-- process-sms-dlr solo loguea lo que falla en esa llamada.
CREATE OR REPLACE FUNCTION public._sms_cfg_num(p_key text, p_default numeric)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(
    (SELECT CASE WHEN (value #>> '{}') ~ '^[[:space:]]*[0-9]{1,6}([.][0-9]+)?[[:space:]]*$'
                 THEN btrim(value #>> '{}')::numeric END
       FROM public.platform_config WHERE key = p_key),
    p_default);
$function$;
REVOKE ALL ON FUNCTION public._sms_cfg_num(text, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._sms_cfg_int(p_key text, p_default int, p_min int)
 RETURNS int
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT GREATEST(round(public._sms_cfg_num(p_key, p_default))::int, p_min);
$function$;
REVOKE ALL ON FUNCTION public._sms_cfg_int(text, int, int) FROM PUBLIC, anon, authenticated;

-- ── E. sms_balance_usd y sms_balance_error son telemetría ─────────────────────────────
-- check-sms-balance los escribe en cada corrida, y cada 30 min serían 48 filas por día en
-- admin_actions (la clase de 00606). Una edición de una persona se sigue auditando: el trigger
-- solo saltea las escrituras sin JWT.
-- Se niega a reemplazar un cuerpo que no conoce: el de 00606, o el suyo si se vuelve a correr.
DO $guard$
DECLARE v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc
   WHERE oid = 'public._platform_config_is_telemetry(text)'::regprocedure;
  IF md5(v_src) <> 'f9a571619f76ddd653767f4211c19912' AND position('sms_balance_usd' IN v_src) = 0 THEN
    RAISE EXCEPTION '00710: _platform_config_is_telemetry no es el cuerpo de 00606 (md5 %)', md5(v_src);
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public._platform_config_is_telemetry(p_key text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p_key ~ '_(at|detail)$' OR p_key IN ('weather_last_check', 'sms_balance_usd', 'sms_balance_error');
$function$;

-- ── D. Muestras de saldo ──────────────────────────────────────────────────────────────
-- Tabla candado: RLS sin políticas, solo service_role (check-sms-balance). 8 días de muestras,
-- los poda la propia función.
CREATE TABLE IF NOT EXISTS public.sms_balance_samples (
  taken_at    timestamptz PRIMARY KEY DEFAULT now(),
  balance_usd numeric(12, 4) NOT NULL
);
ALTER TABLE public.sms_balance_samples ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_balance_samples FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.sms_balance_samples TO service_role;
COMMENT ON TABLE public.sms_balance_samples IS
  '00710: una muestra del saldo de D7 por corrida de check-sms-balance (cada 30 min, 8 días).';

-- ── B. Aviso de saldo agotado ─────────────────────────────────────────────────────────
-- process-sms-dlr la llama con cada acuse insufficient_credit, después de preguntar si toca
-- avisar (sms_credit_alert_due) y de leer el saldo de D7 con su propia clave. El acuse solo no
-- prueba nada: el webhook es público detrás de un secreto que viaja en la URL, y su propio
-- upsert crea una fila para cualquier request_id. El saldo de D7 nadie de afuera lo cambia:
-- por encima de sms_balance_empty_usd no se avisa ni se gasta la espera, y sin poder leerlo
-- (NULL) tampoco. Así tampoco importa si el acuse llega antes o después de que _shared/d7.ts
-- registre el envío.

-- ¿Toca avisar? Solo lee: para que una ráfaga de acuses lea el saldo de D7 una sola vez.
CREATE OR REPLACE FUNCTION public.sms_credit_alert_due()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(
    (SELECT CASE WHEN (value #>> '{}') ~ '^[0-9]{4}-'
                 THEN (value #>> '{}')::timestamptz
                 ELSE '-infinity'::timestamptz END
       FROM public.platform_config WHERE key = 'sms_credit_alerted_at'),
    '-infinity'::timestamptz)
    < now() - make_interval(mins => public._sms_cfg_int('sms_credit_alert_cooldown_min', 60, 1));
$function$;

COMMENT ON FUNCTION public.sms_credit_alert_due() IS
  '00710: true cuando pasó sms_credit_alert_cooldown_min desde el último aviso de saldo agotado.';

REVOKE ALL ON FUNCTION public.sms_credit_alert_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sms_credit_alert_due() TO service_role;

CREATE OR REPLACE FUNCTION public.alert_sms_insufficient_credit(p_request_id text, p_balance_usd numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_cooldown   int;
  v_empty      numeric;
  v_now        timestamptz := now();
  v_rid        text;
  v_won        boolean;
  v_to_raw     text;
  v_rcpt       text;
  v_key        text;
  v_headers    jsonb;
  v_count      int;
  v_balance    text;
  v_subject    text;
  v_html       text;
  v_sent       int := 0;
BEGIN
  v_empty := public._sms_cfg_num('sms_balance_empty_usd', 0.5);
  IF p_balance_usd IS NULL THEN
    -- Sin el saldo de D7 el acuse no prueba nada, y avisar gastaría la espera con un acuse que
    -- puede ser inventado. Ese caso lo ven check-sms-balance (502 si no puede leer el saldo, que
    -- reporta check_cron_http_failures) y check_sms_login_flow.
    RETURN jsonb_build_object('alerted', false, 'reason', 'balance_unknown');
  END IF;
  IF p_balance_usd > v_empty THEN
    -- D7 dice que hay saldo: el acuse no lo prueba. No se avisa y la espera queda libre.
    RETURN jsonb_build_object('alerted', false, 'reason', 'balance_ok', 'balance', p_balance_usd);
  END IF;

  v_cooldown := public._sms_cfg_int('sms_credit_alert_cooldown_min', 60, 1);
  -- El request_id solo sirve para el correo, y solo con la forma de D7.
  v_rid := CASE WHEN p_request_id ~ '^[0-9a-fA-F-]{36}$' THEN p_request_id END;
  v_balance := '$' || round(p_balance_usd, 2)::text;

  -- Destinatarios y clave antes de marcar la espera: sin correo a quién mandar, o sin la clave,
  -- la marca no se toma y el próximo acuse lo vuelve a intentar.
  SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'business_notification_email';
  IF v_to_raw IS NULL OR position('@' IN v_to_raw) = 0 THEN
    RETURN jsonb_build_object('alerted', false, 'reason', 'no_recipients');
  END IF;

  v_key := get_service_role_key();
  IF v_key IS NULL THEN
    -- Sin la clave el correo saldría sin autenticar y moriría en 401 sin que nadie lo vea.
    RAISE EXCEPTION 'alert_sms_insufficient_credit: no service role key in the vault'
      USING DETAIL = 'sms_credit_alert_no_service_key';
  END IF;
  v_headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key, 'apikey', v_key);

  -- Un solo ganador entre acuses simultáneos: el ON CONFLICT bloquea la fila y vuelve a evaluar
  -- el WHERE sobre la versión que dejó el otro, así que el segundo no actualiza ni devuelve nada.
  INSERT INTO platform_config (key, value) VALUES ('sms_credit_alerted_at', to_jsonb(v_now::text))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
   WHERE (CASE WHEN (platform_config.value #>> '{}') ~ '^[0-9]{4}-'
               THEN (platform_config.value #>> '{}')::timestamptz
               ELSE '-infinity'::timestamptz END) < v_now - make_interval(mins => v_cooldown)
  RETURNING true INTO v_won;

  IF v_won IS NOT TRUE THEN
    RETURN jsonb_build_object('alerted', false, 'reason', 'cooldown');
  END IF;

  -- Fila que lee la clave publicable: solo la hora y el saldo, nada que venga del acuse.
  INSERT INTO platform_config (key, value) VALUES
    ('sms_credit_detail', to_jsonb('insufficient_credit a las ' || v_now::text || ' · saldo de D7: ' || v_balance))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  SELECT count(*) INTO v_count FROM sms_deliveries
   WHERE status = 'insufficient_credit' AND last_event_at > v_now - interval '1 hour';

  v_subject := '[TriciGo] D7 se quedó sin saldo: los SMS se aceptan y no se entregan';
  v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
    || '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">D7 sin saldo</h2>'
    || '<p>D7 acaba de devolver un acuse <code>insufficient_credit</code>: acepta los mensajes pero '
    || 'no los entrega porque la cuenta no tiene saldo. Mientras dure, <b>nadie puede iniciar '
    || 'sesión por teléfono</b>, y tampoco salen el <b>SOS</b> ni el link de viaje a contactos de confianza.</p>'
    || '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
    || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Saldo de D7 ahora</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(v_balance) || '</td></tr>'
    || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Acuses sin saldo en la última hora</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || (v_count + 1)::text || '</td></tr>'
    || CASE WHEN v_rid IS NOT NULL
            THEN '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>request_id</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right;font-family:monospace">' || public._html_escape(v_rid) || '</td></tr>'
            ELSE '' END
    || '<tr><td style="padding:6px"><b>Fecha (UTC)</b></td><td style="padding:6px;text-align:right">' || v_now::text || '</td></tr>'
    || '</table>'
    || '<p><b>Qué hacer:</b> recargar ya en <code>app.d7networks.com</code>. Los mensajes rechazados '
    || 'por falta de saldo no se reenvían solos: quien pidió un código tiene que pedir otro.</p>'
    || '<p style="color:#777;font-size:12px">Aviso de saldo agotado (00710). Como mucho uno cada '
    || v_cooldown::text || ' min (platform_config.sms_credit_alert_cooldown_min). No respondas.</p>'
    || '</body></html>';

  FOR v_rcpt IN
    SELECT btrim(x) FROM unnest(string_to_array(v_to_raw, ',')) AS t(x) WHERE position('@' IN x) > 0
  LOOP
    PERFORM public.cron_http_post('sms-credit-alert',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
      headers := v_headers,
      body    := jsonb_build_object('recipient_email', v_rcpt, 'subject', v_subject,
                                    'template', v_html, 'data', '{}'::jsonb));
    v_sent := v_sent + 1;
  END LOOP;

  RETURN jsonb_build_object('alerted', true, 'emails_sent', v_sent, 'balance', p_balance_usd);
END;
$function$;

COMMENT ON FUNCTION public.alert_sms_insufficient_credit(text, numeric) IS
  '00710: la llama process-sms-dlr con un acuse insufficient_credit y el saldo que leyó de D7. '
  'Sin saldo leído o con saldo por encima de sms_balance_empty_usd no avisa; si no, correo a '
  'business_notification_email como mucho cada sms_credit_alert_cooldown_min.';

REVOKE ALL ON FUNCTION public.alert_sms_insufficient_credit(text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alert_sms_insufficient_credit(text, numeric) TO service_role;

-- ── C. Vigilante de entradas con código ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.check_sms_login_flow()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_min_phones int;
  v_window     int;
  v_grace      int;
  v_silence    int;
  v_excl       text[];
  v_now        timestamptz := now();
  v_requests   int;
  v_verified   int;
  v_prev       text;
  v_status     text;
  v_since      timestamptz;
  v_minutes    int;
  v_detail     text;
  v_dlr        text;
  v_balance    text;
  v_to_raw     text;
  v_rcpt       text;
  v_key        text;
  v_headers    jsonb;
  v_subject    text;
  v_html       text;
  v_sent       int := 0;
  v_told       text;
  v_told_at    timestamptz;
  v_calls      int;
  v_answered   int;
  v_delivered  int;
BEGIN
  v_min_phones := public._sms_cfg_int('sms_login_watch_min_phones', 5, 1);
  v_window     := public._sms_cfg_int('sms_login_watch_window_min', 60, 20);
  v_grace      := LEAST(public._sms_cfg_int('sms_login_watch_grace_min', 10, 0), v_window - 10);
  v_silence    := public._sms_cfg_int('sms_login_watch_silence_min', 45, 15);

  -- Prefijos que no cuentan. Como array jsonb (lo que escribe esta migración) o como texto
  -- separado por comas (lo que guarda el panel al editarlo, a veces con los corchetes).
  SELECT COALESCE(array_agg(btrim(e.p)) FILTER (WHERE btrim(e.p) <> ''), '{}') INTO v_excl
    FROM platform_config c,
         LATERAL unnest(CASE jsonb_typeof(c.value)
                          WHEN 'array'  THEN ARRAY(SELECT jsonb_array_elements_text(c.value))
                          WHEN 'string' THEN string_to_array(regexp_replace(c.value #>> '{}', '[]["]', '', 'g'), ',')
                          ELSE '{}'::text[] END) AS e(p)
   WHERE c.key = 'sms_login_watch_exclude_prefixes';
  v_excl := COALESCE(v_excl, '{}');

  -- Números a los que se les mandó un código (count >= 1: el SMS salió; 0 es un envío fallido y
  -- reembolsado, que ya ve 00556). Las ventanas de rate_limits empiezan en múltiplos de 10 min:
  -- cuentan las que empezaron dentro de la ventana y terminaron hace al menos el margen, así cada
  -- pedido contado tiene al menos ese margen de antigüedad, también en las corridas de :x5.
  SELECT count(DISTINCT substr(rl.key, 20)) INTO v_requests
    FROM rate_limits rl
   WHERE starts_with(rl.key, 'send-sms-otp:phone:')
     AND rl.count >= 1
     AND rl.window_start >= v_now - make_interval(mins => v_window)
     AND rl.window_start + interval '10 minutes' <= v_now - make_interval(mins => v_grace)
     AND NOT EXISTS (SELECT 1 FROM unnest(v_excl) AS x(p) WHERE starts_with(substr(rl.key, 20), x.p));

  -- Códigos verificados (verify-otp y link-phone) de números a los que se les mandó un SMS de
  -- verdad poco antes: una fila send-sms-otp:phone: con count >= 1. El código demo de las
  -- tiendas se guarda sin mandar SMS ni escribir esa fila, así que un login de demo no tapa un
  -- corte ni anuncia una recuperación. Un código vale hasta 30 min desde el primer envío, y la
  -- ventana de rate_limits puede empezar 10 min antes del envío: 50 min alcanzan. otp_codes
  -- guarda cada fila 2 h después de que vence, más que la ventana. Los prefijos excluidos no
  -- cuentan tampoco acá: la entrada de un +536 no prueba que lleguen los códigos a los demás.
  SELECT count(*) INTO v_verified FROM otp_codes o
   WHERE o.verified_at >= v_now - make_interval(mins => v_silence)
     AND NOT EXISTS (SELECT 1 FROM unnest(v_excl) AS x(p) WHERE starts_with(o.phone, x.p))
     AND EXISTS (SELECT 1 FROM rate_limits rl
                  WHERE rl.key = 'send-sms-otp:phone:' || o.phone
                    AND rl.count >= 1
                    AND rl.window_start >= o.verified_at - interval '50 minutes'
                    AND rl.window_start <= o.verified_at);

  SELECT value #>> '{}' INTO v_prev FROM platform_config WHERE key = 'sms_login_status';
  v_prev := COALESCE(v_prev, 'unknown');

  v_status := CASE WHEN v_verified > 0 THEN 'ok'
                   WHEN v_requests >= v_min_phones THEN 'failing'
                   ELSE v_prev END;

  SELECT CASE WHEN (value #>> '{}') ~ '^[0-9]{4}-' THEN (value #>> '{}')::timestamptz END
    INTO v_since FROM platform_config WHERE key = 'sms_login_since_at';
  IF v_status IS DISTINCT FROM v_prev OR v_since IS NULL THEN
    v_minutes := CASE WHEN v_since IS NULL THEN NULL
                      ELSE (extract(epoch FROM v_now - v_since) / 60)::int END;
    v_since := v_now;
  END IF;

  v_detail := v_requests::text || ' números pidieron código (de hace ' || v_window::text || ' a '
           || v_grace::text || ' min) · ' || v_verified::text || ' entradas en ' || v_silence::text || ' min'
           || CASE WHEN v_verified = 0 AND v_requests < v_min_phones
                   THEN ' · pocos pedidos, se mantiene el estado' ELSE '' END;

  INSERT INTO platform_config (key, value) VALUES
    ('sms_login_status',    to_jsonb(v_status)),
    ('sms_login_at',        to_jsonb(v_now::text)),
    ('sms_login_since_at',  to_jsonb(v_since::text)),
    ('sms_login_detail',    to_jsonb(v_detail))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  -- Lo último que se le dijo al equipo, aparte del estado: un aviso cuenta recién cuando salió.
  -- Sin destinatarios no sale, y la corrida siguiente que los tenga lo manda. Si todos sus correos
  -- respondieron con error, no llegó: se vuelve a mandar, como mucho cada 10 min. Uno sin respuesta
  -- todavía, o con la respuesta ya podada (net._http_response guarda 6 h), cuenta como llegado.
  SELECT value #>> '{}' INTO v_told FROM platform_config WHERE key = 'sms_login_alerted_status';
  v_told := COALESCE(v_told, 'unknown');
  SELECT CASE WHEN (value #>> '{}') ~ '^[0-9]{4}-' THEN (value #>> '{}')::timestamptz END
    INTO v_told_at FROM platform_config WHERE key = 'sms_login_alerted_at';
  IF v_told_at IS NOT NULL AND v_told_at <= v_now - interval '10 minutes' THEN
    SELECT count(*), count(r.id), count(*) FILTER (WHERE r.status_code BETWEEN 200 AND 299)
      INTO v_calls, v_answered, v_delivered
      FROM cron_http_calls c LEFT JOIN net._http_response r ON r.id = c.request_id
     WHERE c.jobname = 'sms-login-alert' AND c.called_at = v_told_at;
    IF v_calls > 0 AND v_answered = v_calls AND v_delivered = 0 THEN
      -- Un aviso de corte que no llegó: nadie sabe del corte. Una recuperación que no llegó: el
      -- equipo sigue creyendo que hay corte.
      v_told := CASE WHEN v_told = 'failing' THEN 'unknown' ELSE 'failing' END;
    END IF;
  END IF;

  IF NOT ((v_status = 'failing' AND v_told <> 'failing') OR (v_status = 'ok' AND v_told = 'failing')) THEN
    RETURN jsonb_build_object('status', v_status, 'prev', v_prev, 'requests', v_requests,
                              'verified', v_verified, 'transitioned', v_status IS DISTINCT FROM v_prev,
                              'emails_sent', 0);
  END IF;

  SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'business_notification_email';
  IF v_to_raw IS NOT NULL AND position('@' IN v_to_raw) > 0 THEN
    v_key := get_service_role_key();
    IF v_key IS NULL THEN
      RAISE EXCEPTION 'check_sms_login_flow: no service role key in the vault'
        USING DETAIL = 'sms_login_alert_no_service_key';
    END IF;
    v_headers := jsonb_build_object('Content-Type', 'application/json',
                                    'Authorization', 'Bearer ' || v_key, 'apikey', v_key);

    IF v_status = 'failing' THEN
      SELECT string_agg(status || ': ' || n::text, ' · ' ORDER BY n DESC) INTO v_dlr
        FROM (SELECT status, count(*) AS n FROM sms_deliveries
               WHERE created_at > v_now - interval '1 hour' GROUP BY status) s;
      SELECT value #>> '{}' INTO v_balance FROM platform_config WHERE key = 'sms_balance_usd';

      v_subject := '[TriciGo] Nadie entra con el código por SMS: ' || v_requests::text
                || ' números lo pidieron y 0 entraron en ' || v_silence::text || ' min';
      v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
        || '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">Los códigos por SMS no llegan</h2>'
        || '<p>En la última hora se mandó un código a <b>' || v_requests::text || ' números</b> y en los últimos <b>'
        || v_silence::text || ' min</b> nadie lo escribió. Lo normal es que entre la mayoría. Mientras dure, '
        || 'quien intente entrar por teléfono <b>no recibe su código</b>, aunque los envíos se vean exitosos.</p>'
        || '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Acuses de D7 en la última hora</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(COALESCE(v_dlr, 'ninguno')) || '</td></tr>'
        || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Último saldo leído</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">$' || public._html_escape(COALESCE(v_balance, '?')) || '</td></tr>'
        || '<tr><td style="padding:6px"><b>Fecha (UTC)</b></td><td style="padding:6px;text-align:right">' || v_now::text || '</td></tr>'
        || '</table>'
        || '<p><b>Qué revisar, en este orden:</b></p><ol>'
        || '<li><b>Saldo de D7</b> en <code>app.d7networks.com</code>. Sin saldo, D7 acepta los mensajes y no los entrega.</li>'
        || '<li><b>Los acuses</b>: muchos <code>delivered</code> y nadie entra quiere decir que la ruta a Cuba '
        || 'cambió o se cortó (pasó el 26-11). Eso lo arregla soporte de D7.</li>'
        || '<li><b>verify-otp</b>: si los acuses dicen <code>sent</code> y no hay errores de D7, mira los logs de la función.</li>'
        || '</ol>'
        || '<p style="color:#777;font-size:12px">Vigilante de entradas con código (00710). Excluye los números que '
        || 'empiezan con ' || public._html_escape(array_to_string(v_excl, ', ')) || '. Umbrales en '
        || 'platform_config.sms_login_watch_*. No respondas.</p>'
        || '</body></html>';
    ELSE
      v_subject := '[TriciGo] Se volvió a entrar con el código por SMS';
      v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
        || '<h2 style="color:#059669;border-bottom:2px solid #059669;padding-bottom:8px">Los códigos por SMS llegan otra vez</h2>'
        || '<p>Alguien volvió a entrar con su código'
        || CASE WHEN v_minutes IS NOT NULL THEN ' después de unos <b>' || v_minutes::text || ' min</b> sin entradas' ELSE '' END
        || '. ' || v_verified::text || ' entradas en los últimos ' || v_silence::text || ' min.</p>'
        || '<p style="color:#777;font-size:12px">Vigilante de entradas con código (00710). No respondas.</p>'
        || '</body></html>';
    END IF;

    FOR v_rcpt IN
      SELECT btrim(x) FROM unnest(string_to_array(v_to_raw, ',')) AS t(x) WHERE position('@' IN x) > 0
    LOOP
      PERFORM public.cron_http_post('sms-login-alert',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
        headers := v_headers,
        body    := jsonb_build_object('recipient_email', v_rcpt, 'subject', v_subject,
                                      'template', v_html, 'data', '{}'::jsonb));
      v_sent := v_sent + 1;
    END LOOP;
  END IF;

  IF v_sent > 0 THEN
    INSERT INTO platform_config (key, value) VALUES
      ('sms_login_alerted_status', to_jsonb(v_status)),
      ('sms_login_alerted_at',     to_jsonb(v_now::text))
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  END IF;

  RETURN jsonb_build_object('status', v_status, 'prev', v_prev, 'requests', v_requests,
                            'verified', v_verified, 'transitioned', v_status IS DISTINCT FROM v_prev,
                            'emails_sent', v_sent);
END;
$function$;

COMMENT ON FUNCTION public.check_sms_login_flow() IS
  '00710: números a los que se les mandó un código (rate_limits) contra códigos verificados '
  '(otp_codes). >= sms_login_watch_min_phones sin ninguna entrada en sms_login_watch_silence_min '
  'es failing. Correo cuando cambia lo que se le dijo al equipo (sms_login_alerted_status), '
  'repetido si todos sus correos fallaron.';

REVOKE ALL ON FUNCTION public.check_sms_login_flow() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_sms_login_flow() TO service_role;

-- ── Crons ─────────────────────────────────────────────────────────────────────────────
SELECT cron.unschedule('check-sms-login-flow')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-login-flow');
SELECT cron.schedule('check-sms-login-flow', '*/5 * * * *',
  $cron$SELECT public.check_sms_login_flow();$cron$);

-- check-sms-balance pasa de cada 6 h a cada 30 min, con el mismo comando que 00557.
SELECT cron.unschedule('check-sms-balance')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-balance');
SELECT cron.schedule(
  'check-sms-balance',
  '7,37 * * * *',
  $cron$
  SELECT public.cron_http_post('check-sms-balance',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/check-sms-balance',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || get_service_role_key(),
                 'apikey', get_service_role_key()),
    body    := '{}'::jsonb);
  $cron$
);

-- ── Comprobaciones: la migración falla si algo no quedó como dice ─────────────────────
DO $assert$
DECLARE v_fn text;
BEGIN
  IF NOT public._platform_config_is_telemetry('sms_balance_usd')
     OR NOT public._platform_config_is_telemetry('sms_balance_error')
     OR public._platform_config_is_telemetry('sms_balance_alert_usd')
     OR NOT public._platform_config_is_telemetry('weather_last_check')
     OR NOT public._platform_config_is_telemetry('sms_login_at') THEN
    RAISE EXCEPTION '00710: _platform_config_is_telemetry no quedó como debe';
  END IF;

  IF pg_get_constraintdef((SELECT oid FROM pg_constraint
        WHERE conrelid = 'public.sms_deliveries'::regclass AND conname = 'sms_deliveries_status_check'))
     NOT LIKE '%insufficient_credit%' THEN
    RAISE EXCEPTION '00710: el CHECK de sms_deliveries no acepta insufficient_credit';
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public.alert_sms_insufficient_credit(text,numeric)', 'public.check_sms_login_flow()',
                              'public.sms_credit_alert_due()'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00710: % es ejecutable por un cliente', v_fn;
    END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00710: % no es SECURITY DEFINER', v_fn;
    END IF;
    IF (SELECT prosrc ~* 'exception[[:space:]]+when' FROM pg_proc WHERE oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00710: % atrapa sus errores (ver 00640)', v_fn;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public._sms_cfg_int(text,int,int)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._sms_cfg_int(text,int,int)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._sms_cfg_num(text,numeric)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._sms_cfg_num(text,numeric)', 'EXECUTE') THEN
    RAISE EXCEPTION '00710: _sms_cfg_int o _sms_cfg_num es ejecutable por un cliente';
  END IF;

  IF has_table_privilege('anon', 'public.sms_balance_samples', 'SELECT')
     OR has_table_privilege('authenticated', 'public.sms_balance_samples', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.sms_balance_samples', 'INSERT') THEN
    RAISE EXCEPTION '00710: permisos de sms_balance_samples';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-login-flow' AND schedule = '*/5 * * * *')
     OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'check-sms-balance' AND schedule = '7,37 * * * *') THEN
    RAISE EXCEPTION '00710: crons no programados';
  END IF;
END
$assert$;

RESET lock_timeout;
