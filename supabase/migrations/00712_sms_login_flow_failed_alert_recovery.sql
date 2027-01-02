-- 00712: el vigilante de entradas no anuncia la recuperación de un corte cuyo aviso no llegó (TG-29)
--
-- Hallazgo del bot de Codex en #1305 (P2), la misma reserva R1-01 que dejó la ronda 5 de la
-- revisión cruzada. check_sms_login_flow (00710) miraba si el último aviso había llegado solo
-- cuando tenía 10 min o más. Si todos los correos del aviso de corte respondían con error enseguida
-- y alguien entraba con su código en la corrida siguiente, se mandaba la recuperación de un corte
-- del que nadie se había enterado, y ese envío pisaba el registro del aviso fallido.
--
-- Ahora la entrega se mira siempre. Los 10 min solo frenan repetir el mismo aviso: con el estado
-- todavía en corte, el aviso fallido se reenvía a los 10 min, como antes.
--
-- Cambia solo ese bloque de la función. El resto del cuerpo es el de 00710, copiado del archivo.
-- Se niega a reemplazar un cuerpo que no conoce: el de 00710 (md5 60d6485f..., medido en prod
-- el 2026-11-29) o el suyo si se vuelve a correr.

SET lock_timeout = '5s';

DO $guard$
DECLARE v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.check_sms_login_flow()'::regprocedure;
  IF md5(v_src) <> '60d6485f05b6f4df0dda436f7e6878a5' AND position('(00712)' IN v_src) = 0 THEN
    RAISE EXCEPTION '00712: check_sms_login_flow no es el cuerpo de 00710 (md5 %)', md5(v_src);
  END IF;
END
$guard$;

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
  -- respondieron con error, no llegó, y se sabe en cuanto respondieron (00712). Repetir el mismo
  -- aviso espera 10 min; si el estado ya cambió, se decide enseguida: un corte que terminó no manda
  -- la recuperación de un corte del que nadie se enteró. Uno sin respuesta todavía, o con la
  -- respuesta ya podada (net._http_response guarda 6 h), cuenta como llegado.
  SELECT value #>> '{}' INTO v_told FROM platform_config WHERE key = 'sms_login_alerted_status';
  v_told := COALESCE(v_told, 'unknown');
  SELECT CASE WHEN (value #>> '{}') ~ '^[0-9]{4}-' THEN (value #>> '{}')::timestamptz END
    INTO v_told_at FROM platform_config WHERE key = 'sms_login_alerted_at';
  IF v_told_at IS NOT NULL THEN
    SELECT count(*), count(r.id), count(*) FILTER (WHERE r.status_code BETWEEN 200 AND 299)
      INTO v_calls, v_answered, v_delivered
      FROM cron_http_calls c LEFT JOIN net._http_response r ON r.id = c.request_id
     WHERE c.jobname = 'sms-login-alert' AND c.called_at = v_told_at;
    IF v_calls > 0 AND v_answered = v_calls AND v_delivered = 0
       AND NOT (v_status = v_told AND v_told_at > v_now - interval '10 minutes') THEN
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
  '00710/00712: números a los que se les mandó un código (rate_limits) contra códigos verificados '
  '(otp_codes). >= sms_login_watch_min_phones sin ninguna entrada en sms_login_watch_silence_min '
  'es failing. Correo cuando cambia lo que se le dijo al equipo (sms_login_alerted_status), '
  'repetido a los 10 min si todos sus correos fallaron.';

REVOKE ALL ON FUNCTION public.check_sms_login_flow() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_sms_login_flow() TO service_role;

DO $assert$
BEGIN
  IF has_function_privilege('anon', 'public.check_sms_login_flow()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_sms_login_flow()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.check_sms_login_flow()', 'EXECUTE') THEN
    RAISE EXCEPTION '00712: permisos de check_sms_login_flow';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.check_sms_login_flow()'::regprocedure)
     OR (SELECT prosrc ~* 'exception[[:space:]]+when' FROM pg_proc WHERE oid = 'public.check_sms_login_flow()'::regprocedure)
     OR (SELECT position('(00712)' IN prosrc) = 0 FROM pg_proc WHERE oid = 'public.check_sms_login_flow()'::regprocedure) THEN
    RAISE EXCEPTION '00712: check_sms_login_flow no quedó como debe';
  END IF;
END
$assert$;

RESET lock_timeout;
