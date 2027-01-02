-- 00887: a login code that one provider could not deliver goes out again through the other one (TG-152)
--
-- WHY. Digits accepts a code and says some 20 seconds later that it could not deliver it (00869). On
-- 2027-01-02 that happened to every code of the morning: whoever asked again got it through D7 and came
-- in, and the others did not. The webhook of the receipts now sends that same code through the other
-- provider by itself. It works the same with D7 first and Digits behind it.
--
-- WHAT
--   A. sms_deliveries.code_ref: which code the SMS carried and the expiry its send gave it, never the code
--      itself. Null: not a login code. It has its own column because a receipt of D7 replaces raw_dlr.
--      otp_codes.failed_through: the last provider that said it could not deliver this code.
--   B. claim_login_code_rescue(request id): gives the code to whoever calls first. Its SMS has to have
--      failed (only a receipt writes that), and the code has to be alive, with no later code of the number,
--      not used and with attempts left. Every send moves the expiry of the code before it goes out, so one
--      that is not that of the SMS means that a later SMS has started and no other is needed. With less than
--      five minutes left it is too late. Only the first failure of a code gives it: after the second one
--      there is no provider left that has not failed it. Either way the code says who failed last, and the
--      next SMS that the person asks for tries that one at the end. A receipt that comes again is not a
--      failure: each SMS counts once (code_ref.failed_at).
--   C. record_login_code_rescue(request id, outcome, provider): what happened, in code_ref.rescue of the
--      SMS that failed (the row of otp_codes goes away in two hours), and in sent_through.
--   D. check_sms_delivery_rate() counts the failures of each provider apart. It counted them together, and
--      each delivery of the other one cut the count: with the rescue, a Digits that is down would spend the
--      credit of D7 and nobody would know until it ran out. Its e-mail now says who fails, whether the other
--      one covers and the credit that it has left. One e-mail for each outage: a provider stays announced
--      (sms_delivery_down) until three of its SMS arrive in a row, also after a day with no traffic, which
--      before forgot it and announced it again. Only the last three days count.
--
-- The limits of money (the day of the number, the pause switch, the credit of D7) are in
-- _shared/login-code-rescue.ts.
--
-- ORDER: this first, then send-sms-otp, process-digits-dlr and process-sms-dlr. In any other order nothing is
-- lost and nothing is rescued: without the column each SMS leaves its row as before, after a second try and a
-- line in the log (_shared/sms-delivery-row.ts). An SMS sent before that deploy is not rescued.
-- TO GO BACK: deploy the functions of before. Nothing here has to be undone.
--
-- Needs 00810 (the scale of the statuses), 00869 (whose check_sms_delivery_rate this replaces) and 00881. Rehearsal: supabase/tests/00887/run.sh

-- ── A. What the SMS carried, and who could not deliver it ─────────────────────────────
-- Nullable and with no default: neither rewrites its table. If a login has one for more than two seconds
-- the migration stops, and can be run again.
SET lock_timeout = '2s';
ALTER TABLE public.sms_deliveries ADD COLUMN IF NOT EXISTS code_ref jsonb;
ALTER TABLE public.otp_codes ADD COLUMN IF NOT EXISTS failed_through text;
RESET lock_timeout;
COMMENT ON COLUMN public.sms_deliveries.code_ref IS
  '00887: the login code that this SMS carried, {id, expires_at}: its otp_codes row and the expiry that this send gave it, never the code. failed_at: when it was known that it did not arrive. rescue: what happened when it was sent again through another provider. Null: not a login code, or sent before 00887.';
COMMENT ON COLUMN public.otp_codes.failed_through IS
  '00887: the last provider that said it could not deliver this code. The next SMS with it tries that provider at the end. Null: none has said so.';

-- ── B. Whose turn it is ───────────────────────────────────────────────────────────────
-- SECURITY INVOKER on purpose, as apply_digits_sms_receipt: only the service role calls it.
CREATE OR REPLACE FUNCTION public.claim_login_code_rescue(p_request_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_sms  record;
  v_code record;
BEGIN
  -- Each SMS fails once. A receipt that is repeated, or that waited here for another one, changes nothing: not
  -- even who failed last, which by then can be the other provider.
  UPDATE public.sms_deliveries d
     SET code_ref = d.code_ref || jsonb_build_object('failed_at', now())
   WHERE d.request_id = p_request_id AND d.code_ref IS NOT NULL AND NOT d.code_ref ? 'failed_at'
     AND public._d7_receipt_rank(d.status) = public._d7_receipt_rank('failed')
  RETURNING d.recipient, d.provider, (d.code_ref ->> 'id')::uuid AS code_id, (d.code_ref ->> 'expires_at')::timestamptz AS expires_at
    INTO v_sms;
  IF NOT FOUND THEN
    -- A receipt of D7 can come before its SMS is written down, and makes the row without its code (00810). The
    -- send adds it a moment later, maybe since the UPDATE above: the webhook looks again. Ten seconds are
    -- plenty: the send writes the row as soon as the provider takes the SMS.
    RETURN jsonb_build_object('claimed', false, 'reason', COALESCE((
      SELECT CASE WHEN d.code_ref ? 'failed_at' THEN 'repeated'
                  WHEN public._d7_receipt_rank(d.status) = public._d7_receipt_rank('failed')
                       AND (d.code_ref IS NOT NULL OR d.sent_at > now() - interval '10 seconds') THEN 'not_written_yet' END
        FROM public.sms_deliveries d WHERE d.request_id = p_request_id), 'not_a_failed_code'));
  END IF;

  -- A receipt and a resend at once: the second waits for the row and sees what it says then.
  SELECT c.* INTO v_code
    FROM public.otp_codes c
   WHERE c.id = v_sms.code_id AND c.phone = v_sms.recipient
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'no_code');
  END IF;
  UPDATE public.otp_codes c SET failed_through = v_sms.provider WHERE c.id = v_code.id;

  IF v_code.failed_through IS NOT NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_the_first_failure');
  END IF;
  IF v_code.expires_at IS DISTINCT FROM v_sms.expires_at THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'sent_again');
  END IF;
  IF v_code.verified_at IS NOT NULL OR v_code.attempts >= 5 OR v_code.expires_at <= now() + interval '5 minutes'
     OR EXISTS (SELECT 1 FROM public.otp_codes n WHERE n.phone = v_code.phone AND n.created_at > v_code.created_at) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_needed');
  END IF;

  UPDATE public.sms_deliveries d
     SET code_ref = d.code_ref || jsonb_build_object('rescue', jsonb_build_object('outcome', 'claimed', 'at', now()))
   WHERE d.request_id = p_request_id;
  RETURN jsonb_build_object('claimed', true, 'provider', v_sms.provider, 'id', v_code.id, 'phone', v_code.phone,
                            'code', v_code.code, 'expires_at', v_code.expires_at);
END;
$function$;

COMMENT ON FUNCTION public.claim_login_code_rescue(text) IS
  '00887: the login code that this failed SMS carried, to send it again through another provider. Only for the first failure of the code, and if it is the last one of its number, alive, not used and with no later SMS. Answers {claimed, provider, id, phone, code, expires_at} or {claimed: false, reason}; not_written_yet asks to look again in a moment. Called by process-digits-dlr and process-sms-dlr with the service role.';

-- ── C. What happened ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.record_login_code_rescue(p_request_id text, p_outcome text, p_provider text DEFAULT NULL)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- Not if the person asked again meanwhile: that send writes who took it.
  UPDATE public.otp_codes c
     SET sent_through = p_provider
    FROM public.sms_deliveries d
   WHERE p_outcome = 'sent' AND d.request_id = p_request_id
     AND c.id = (d.code_ref ->> 'id')::uuid AND c.expires_at = (d.code_ref ->> 'expires_at')::timestamptz;
  UPDATE public.sms_deliveries d
     SET code_ref = d.code_ref || jsonb_build_object('rescue', jsonb_build_object('outcome', p_outcome, 'provider', p_provider, 'at', now()))
   WHERE d.request_id = p_request_id AND d.code_ref ? 'rescue';
$function$;

COMMENT ON FUNCTION public.record_login_code_rescue(text, text, text) IS
  '00887: what happened with a code that claim_login_code_rescue gave: code_ref.rescue of the SMS that failed and, when it was sent, sent_through of the code. Called by process-digits-dlr and process-sms-dlr with the service role.';

REVOKE ALL ON FUNCTION public.claim_login_code_rescue(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_login_code_rescue(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_login_code_rescue(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_login_code_rescue(text, text, text) TO service_role;

-- ── D. The watch, provider by provider ────────────────────────────────────────────────
DO $live$
BEGIN
  IF (SELECT position('00887' IN p.prosrc) = 0 AND md5(replace(p.prosrc, chr(13), '')) <> '1bb588d9c53255fc52b9623f0ebaea5f'
        FROM pg_proc p WHERE p.oid = 'public.check_sms_delivery_rate()'::regprocedure) THEN
    RAISE EXCEPTION '00887: check_sms_delivery_rate is not the one of 00869: start again from the live one';
  END IF;
END
$live$;

CREATE OR REPLACE FUNCTION public.check_sms_delivery_rate()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c_recover   constant int := 3;  -- 00887: deliveries in a row that end an outage
  v_now       timestamptz := now();
  v_k         int;
  v_min_dest  int;
  v_atascados int := 0;
  v_announced text[];             -- 00887: the providers already announced as down
  v_fresh     boolean := false;
  v_prev      text;
  v_status    text;
  v_detalle   text;
  v_horas     text;
  v_credit    text;
  v_to_raw    text;
  v_rcpt      text;
  v_headers   jsonb;
  v_subject   text;
  v_html      text;
  v_sent      int := 0;
  r           record;
BEGIN
  SELECT GREATEST(COALESCE((value #>> '{}')::int, 4), 2) INTO v_k
    FROM platform_config WHERE key = 'sms_delivery_fail_streak';
  v_k := COALESCE(v_k, 4);

  SELECT GREATEST(COALESCE((value #>> '{}')::int, 2), 1) INTO v_min_dest
    FROM platform_config WHERE key = 'sms_delivery_min_recipients';
  v_min_dest := COALESCE(v_min_dest, 2);

  SELECT value #>> '{}' INTO v_prev FROM platform_config WHERE key = 'sms_delivery_status';
  v_announced := ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(c.value) = 'array' THEN c.value ELSE '[]' END)
                         FROM platform_config c WHERE c.key = 'sms_delivery_down');

  -- Only for the detail. A receipt can take half an hour for good reasons (15 August, 34 minutes), so this
  -- alone announces nothing: it tells "refuses at once" from "holds them".
  SELECT count(*) INTO v_atascados
    FROM sms_deliveries sd
   WHERE sd.status = 'sent'
     AND sd.sent_at > v_now - interval '24 hours'
     AND sd.sent_at < v_now - interval '30 minutes';

  -- 00869: the e-mail names who sent the failures. 00887: and each provider has its own count, from its
  -- last SMS back to its first delivery.
  FOR r IN
    WITH fin AS (
      SELECT sd.provider, sd.status, sd.recipient, sd.sent_at, sd.request_id,
             row_number() OVER (PARTITION BY sd.provider ORDER BY sd.sent_at DESC) AS rn
        FROM sms_deliveries sd
       WHERE sd.status IN ('delivered', 'un_delivered')
         AND sd.sent_at > v_now - interval '3 days'
    ), cuts AS (
      SELECT f.provider, max(f.sent_at) AS last_at, max(f.sent_at) FILTER (WHERE f.status = 'delivered') AS last_ok,
             COALESCE(min(f.rn) FILTER (WHERE f.status = 'delivered'), count(*) + 1) AS first_ok,
             COALESCE(min(f.rn) FILTER (WHERE f.status = 'un_delivered'), count(*) + 1) - 1 AS arrived
        FROM fin f GROUP BY f.provider
    ), streaks AS (
      SELECT c.provider, c.last_ok, c.arrived, c.last_at > v_now - interval '24 hours' AS fresh,
             count(f.rn) AS failed, count(DISTINCT f.recipient) AS phones, min(f.sent_at) AS since,
             string_agg(f.request_id, ', ' ORDER BY f.rn) FILTER (WHERE f.rn <= 3) AS request_ids
        FROM cuts c LEFT JOIN fin f ON f.provider = c.provider AND f.rn < c.first_ok
       GROUP BY c.provider, c.last_ok, c.arrived, c.last_at
    ), states AS (
      SELECT s.*, s.fresh AND s.failed >= v_k AND s.phones >= v_min_dest AS down,
             CASE s.provider WHEN 'digits' THEN 'Digits Cloud' WHEN 'd7' THEN 'D7' ELSE s.provider END AS name
        FROM streaks s
    )
    -- The other one covers if it has delivered since this one fails, and is not down itself.
    SELECT s.*, CASE s.provider WHEN 'digits' THEN 'D7' ELSE 'Digits Cloud' END AS other,
           EXISTS (SELECT 1 FROM states o WHERE o.provider = CASE s.provider WHEN 'digits' THEN 'd7' ELSE 'digits' END
                      AND NOT o.down AND o.provider <> ALL (v_announced)
                      AND o.last_ok >= GREATEST(s.since, v_now - interval '24 hours')) AS covered
      FROM states s ORDER BY s.provider
  LOOP
    v_fresh   := v_fresh OR r.fresh;
    v_horas   := round(extract(epoch FROM (v_now - r.since)) / 3600.0, 1)::text || ' h';
    v_detalle := concat_ws(' · ', v_detalle, r.name || ': ' || CASE WHEN r.failed = 0 THEN 'entrega'
      ELSE r.failed::text || ' fallos seguidos, ' || r.phones::text || ' teléfonos, desde hace ' || v_horas END);
    v_html    := NULL;

    IF r.down AND r.provider <> ALL (v_announced) THEN
      v_announced := v_announced || r.provider::text;
      SELECT round((c.value #>> '{}')::numeric, 2)::text INTO v_credit FROM platform_config c
       WHERE c.key = CASE r.provider WHEN 'digits' THEN 'sms_balance_usd' ELSE 'sms_digits_balance_usd' END
         AND jsonb_typeof(c.value) = 'number';
      v_subject := CASE WHEN r.covered THEN '[TriciGo] ' || r.name || ' no entrega los SMS; ' || r.other || ' los está cubriendo'
                        ELSE '[TriciGo] Los SMS salen pero NO llegan: falla ' || r.name END;
      v_html := '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">' || r.name || ' acepta los SMS pero no los entrega</h2>'
        || '<p>Los mensajes de ' || r.name || ' vuelven como <code>un_delivered</code>: <b>' || r.failed::text || ' seguidos</b> a <b>'
        || r.phones::text || ' teléfonos distintos</b>, desde hace ' || v_horas || '.</p>'
        || CASE WHEN r.covered THEN
             '<p><b>' || r.other || ' lo está cubriendo:</b> el código de entrada que ' || r.name || ' no entrega sale solo por ' || r.other
             || '. Eso gasta su saldo, y si se acaba nadie recibe su código. <b>Le quedan ' || COALESCE(v_credit, '?') || ' USD.</b></p>'
           ELSE
             '<p>Mientras dure, quien intente entrar <b>no recibe su código</b>, aunque el envío se vea exitoso. ' || r.other
             || ' no lo está cubriendo: falla también, o no ha entregado ninguno desde el primer fallo.</p>' END
        || CASE WHEN r.provider = 'digits' THEN '<p>Los teléfonos +536 dependen de Digits Cloud: D7 no les entrega.</p>' ELSE '' END
        || '<p>El <b>SOS</b> y los avisos a contactos de confianza que salgan por ' || r.name || ' tampoco llegan, y esos no se mandan otra vez.</p>'
        || '<p><b>Qué hacer:</b> esto casi nunca se arregla del lado de TriciGo. Abre un ticket con ' || r.name
        || ' y pide el motivo del <code>un_delivered</code> a Cuba, citando estos request_id:</p>'
        || '<p style="font-family:monospace;font-size:12px;background:#f5f5f5;padding:8px;border-radius:4px">' || COALESCE(r.request_ids, '—') || '</p>'
        || CASE WHEN r.covered THEN '<p>Si ' || r.name || ' va primero en <code>platform_config.sms_routes</code>, conviene poner a ' || r.other
             || ' delante mientras dure' || CASE WHEN r.provider = 'digits' THEN ', menos para los +536' ELSE '' END || '.</p>' ELSE '' END
        || '<p style="color:#777;font-size:12px">Sale un correo por corte, y otro cuando ' || r.name || ' entregue ' || c_recover::text
        || ' seguidos. Vigilante de entrega de SMS (00566, 00887). Umbrales en platform_config.sms_delivery_fail_streak y '
        || 'sms_delivery_min_recipients. No respondas a este correo.</p>';
    ELSIF r.provider = ANY (v_announced) AND r.fresh AND r.arrived >= c_recover THEN
      v_announced := array_remove(v_announced, r.provider::text);
      v_subject := '[TriciGo] ' || r.name || ' vuelve a entregar los SMS';
      v_html := '<h2 style="color:#059669;border-bottom:2px solid #059669;padding-bottom:8px">' || r.name || ' vuelve a entregar</h2>'
        || '<p>Sus últimos ' || r.arrived::text || ' SMS llegaron al teléfono. Si cambiaste el orden de <code>platform_config.sms_routes</code> por el corte, ya lo puedes reponer.</p>'
        || '<p style="color:#777;font-size:12px">Vigilante de entrega de SMS (00566, 00887). No respondas a este correo.</p>';
    END IF;
    CONTINUE WHEN v_html IS NULL;

    SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'business_notification_email';
    CONTINUE WHEN v_to_raw IS NULL OR position('@' IN v_to_raw) = 0;
    v_headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || get_service_role_key(),
      'apikey', get_service_role_key());
    v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
      || v_html || '</body></html>';
    -- It can be a list with commas, and send-email takes one recipient for each call. It takes raw HTML as
    -- its template.
    FOR v_rcpt IN SELECT btrim(x) FROM unnest(string_to_array(v_to_raw, ',')) AS t(x) WHERE position('@' IN x) > 0 LOOP
      PERFORM public.cron_http_post('sms-delivery-alert',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
        headers := v_headers,
        body    := jsonb_build_object('recipient_email', v_rcpt, 'subject', v_subject, 'template', v_html, 'data', '{}'::jsonb));
      v_sent := v_sent + 1;
    END LOOP;
  END LOOP;

  -- 'unknown' with nothing in a day: it cannot say that they arrive, nor that they do not.
  v_status  := CASE WHEN cardinality(v_announced) > 0 THEN 'down' WHEN v_fresh THEN 'ok' ELSE 'unknown' END;
  v_detalle := concat_ws(' · ', COALESCE(v_detalle, 'sin acuses en tres días'),
    CASE WHEN v_atascados > 0 THEN v_atascados::text || ' sin acuse >30 min' END);
  INSERT INTO platform_config (key, value) VALUES
    ('sms_delivery_status', to_jsonb(v_status)),
    ('sms_delivery_at',     to_jsonb(v_now::text)),
    ('sms_delivery_detail', to_jsonb(v_detalle)),
    ('sms_delivery_down',   to_jsonb(v_announced))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  RETURN jsonb_build_object('status', v_status, 'prev', COALESCE(v_prev, 'unknown'), 'down', to_jsonb(v_announced),
    'detail', v_detalle, 'sin_acuse_30min', v_atascados, 'emails_sent', v_sent);
END;
$function$;

COMMENT ON FUNCTION public.check_sms_delivery_rate() IS
  '00566, 00887: announces a provider whose SMS do not arrive (sms_delivery_fail_streak in a row, to sms_delivery_min_recipients phones), with the other one apart, and when three in a row arrive again. Once for each outage: sms_delivery_down keeps who is announced. Cron check-sms-delivery-rate, every 15 minutes.';
REVOKE ALL ON FUNCTION public.check_sms_delivery_rate() FROM PUBLIC, anon, authenticated;

-- ── Checks: the migration fails if something is not as it says ────────────────────────
DO $assert$
DECLARE
  v_fn    text;
  v_got   text[];
  v_first jsonb;
  v_again jsonb;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.claim_login_code_rescue(text)', 'public.record_login_code_rescue(text,text,text)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00887: a client can execute %', v_fn;
    END IF;
    IF NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00887: service_role cannot execute %', v_fn;
    END IF;
    IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00887: % must not be SECURITY DEFINER', v_fn;
    END IF;
  END LOOP;

  IF has_function_privilege('anon', 'public.check_sms_delivery_rate()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_sms_delivery_rate()', 'EXECUTE') THEN
    RAISE EXCEPTION '00887: a client can execute check_sms_delivery_rate';
  END IF;

  -- Creating a plpgsql function does not run its body: run the three on the real tables, as the cron and the
  -- webhooks do. Nothing of this stays, and the e-mail does not go out: pg_net sends what is committed.
  BEGIN
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at)
    SELECT '00887-selftest-' || g, '00887-' || g, '00887-selftest', 'un_delivered', now() - make_interval(secs => g) FROM generate_series(1, 60) g;
    v_first := public.check_sms_delivery_rate();
    v_again := public.check_sms_delivery_rate();
    IF NOT ((v_first -> 'down') ? '00887-selftest') OR (v_again ->> 'emails_sent')::int <> 0 THEN
      RAISE EXCEPTION '00887: check_sms_delivery_rate does not announce a provider once: %, %', v_first, v_again;
    END IF;
    PERFORM set_config('role', 'service_role', true);
    INSERT INTO public.otp_codes (id, phone, code, expires_at)
    VALUES ('00000000-0000-4000-8000-000000000887', '00887-selftest', '000000', '2100-01-01T00:00:00Z');
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, code_ref)
    VALUES ('00887-selftest', '00887-selftest', 'd7', 'un_delivered',
            '{"id": "00000000-0000-4000-8000-000000000887", "expires_at": "2100-01-01T00:00:00.000Z"}');
    v_got := ARRAY[public.claim_login_code_rescue('00887-selftest') ->> 'code', public.claim_login_code_rescue('00887-selftest') ->> 'reason'];
    PERFORM public.record_login_code_rescue('00887-selftest', 'sent', 'digits');
    SELECT v_got || c.failed_through || c.sent_through || (d.code_ref #>> '{rescue,outcome}') INTO v_got
      FROM public.otp_codes c, public.sms_deliveries d WHERE c.phone = '00887-selftest' AND d.request_id = '00887-selftest';
    RAISE EXCEPTION USING ERRCODE = 'P0887', MESSAGE = '00887: self-test done';
  EXCEPTION WHEN SQLSTATE 'P0887' THEN
    IF v_got IS DISTINCT FROM ARRAY['000000', 'repeated', 'd7', 'digits', 'sent'] THEN
      RAISE EXCEPTION '00887: the rescue answered %', v_got;
    END IF;
  END;
END
$assert$;
