-- ============================================================
-- 00732 — Support tickets reach the team, and the answer reaches the person (TG-94)
-- ============================================================
--
-- Plan: docs/superpowers/plans/2026-12-08-support-ticket-alerts-tg94.md.
-- QA on 2026-12-06: a ticket created from the app told nobody (support_tickets has only validation
-- triggers and the apps call nothing after createTicket), and support's answer or status change
-- never reached the person (ops_reply_ticket and ops_update_ticket, 00673, send no push).
--
--   _support_ticket_push         one send-push call through cron_http_post; never fails its caller:
--                                no service key or any error is logged in rpc_attempt_log
--                                (push_failed, with the label)
--   _support_ticket_staff_alert  AFTER INSERT on support_tickets (a new ticket the person opened)
--                                and on ticket_messages (a message the ticket's owner wrote): a push to
--                                every active admin, super_admin and operator except the owner,
--                                label support-ticket-staff-alert, one per person per minute. Its
--                                own block: a failure is logged (alert_failed) and the insert goes
--                                on. lock_timeout 2s, as _sos_staff_alert (00668): a wait on the
--                                rate-limit row becomes an error the handler catches, never a
--                                statement timeout that would cancel the person's insert.
--   ops_reply_ticket (patched)   after its admin_actions row: a push to the ticket's owner that
--                                opens the ticket (label support-ticket-user-notice)
--   ops_update_ticket (patched)  the same when the status changes; an unchanged status and every
--                                refusal send nothing
--
-- The user notices send no category: send-push would overwrite data.type, and the apps route on
-- data.type = 'support_ticket' (with data.ticket_id) to the ticket. The staff alert is category
-- system with data.event = 'support_ticket_staff' and data.url = the panel's support page with the
-- ticket open, which the apps open in the browser (supportPanelLink).
--
-- Both triggers are AFTER INSERT: the BEFORE guards of the two tables (00653, 00663) keep their
-- order. No table is created, so no GRANT is needed. No DELETE, DROP or TRUNCATE statements.
-- Each patched body is replaced only from its known md5 (00673's), each replaced text must appear
-- exactly once, and the migration checks the result. Re-applying it changes nothing. A copy saved
-- with CRLF line ends produces the same bodies.

SET lock_timeout = '5s';

-- ── A. One push ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._support_ticket_push(p_label text, p_rpc text, p_ticket_id uuid,
                                                       p_user_ids uuid[], p_title text, p_body text,
                                                       p_category text, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ids  jsonb;
  v_key  text;
  v_req  jsonb;
BEGIN
  SELECT jsonb_agg(DISTINCT u.id::text) INTO v_ids
  FROM unnest(p_user_ids) AS u(id) WHERE u.id IS NOT NULL;
  IF v_ids IS NULL THEN
    RETURN;
  END IF;
  v_key := public.get_service_role_key();
  IF v_key IS NULL OR v_key = '' THEN
    RAISE WARNING '_support_ticket_push: no service role key, the % push for ticket % was not sent', p_label, p_ticket_id;
    PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_ticket_id, 'push_failed',
      jsonb_build_object('label', p_label, 'user_ids', v_ids, 'error', 'no service role key'));
    RETURN;
  END IF;
  v_req := jsonb_build_object('user_ids', v_ids, 'title', p_title, 'body', p_body,
                              'data', COALESCE(p_data, '{}'::jsonb));
  IF p_category IS NOT NULL THEN
    v_req := v_req || jsonb_build_object('category', p_category);
  END IF;
  PERFORM public.cron_http_post(p_label,
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
    body    := v_req);
EXCEPTION WHEN OTHERS THEN
  -- A push never fails its caller (the person's ticket, support's answer).
  RAISE WARNING '_support_ticket_push failed for ticket %: % %', p_ticket_id, SQLSTATE, SQLERRM;
  PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_ticket_id, 'push_failed',
    jsonb_build_object('label', p_label, 'user_ids', v_ids, 'error', SQLERRM));
END
$function$;

-- ── B. The team hears of a ticket ───────────────────────────
-- A new ticket the person opened, or a message its owner wrote. Only an open ticket: the client
-- guard (00653) makes every ticket a client inserts open, and the server's own tickets need nobody
-- (the missed-ride apology, 00681, opens one waiting_user ticket per person, up to 50 a minute,
-- each of another person, so the per-person limit would not hold them back). The trigger's WHEN
-- clause skips them; the person's answer in such a ticket does tell the team. Support's answers (is_admin, also marketing's direct
-- inserts, 00663) and anyone else's messages tell nobody. The title carries the person's first name
-- and initial (_third_party_person_name) and "[Prueba] " for a test account; the body, the subject
-- or the message, cut at 120 characters.
CREATE OR REPLACE FUNCTION public._support_ticket_staff_alert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '2s'
AS $function$
DECLARE
  v_ticket  public.support_tickets%ROWTYPE;
  v_staff   uuid[];
  v_name    text;
  v_is_test boolean;
  v_allowed boolean;
  v_title   text;
  v_body    text;
BEGIN
  BEGIN
    IF TG_TABLE_NAME = 'support_tickets' THEN
      v_ticket := NEW;
    ELSE
      IF COALESCE(NEW.is_admin, false) THEN
        RETURN NEW;
      END IF;
      SELECT * INTO v_ticket FROM public.support_tickets t WHERE t.id = NEW.ticket_id;
      IF NOT FOUND OR NEW.sender_id IS DISTINCT FROM v_ticket.user_id THEN
        RETURN NEW;
      END IF;
    END IF;

    -- One push per person per minute: a ticket and its first messages are one alert.
    SELECT r.allowed INTO v_allowed
    FROM public.check_rate_limit('support-ticket-staff:' || v_ticket.user_id::text, 1, 60) r;
    IF NOT COALESCE(v_allowed, true) THEN
      RETURN NEW;
    END IF;

    SELECT array_agg(u.id) INTO v_staff
    FROM public.users u
    WHERE u.role IN ('admin', 'super_admin', 'operator') AND u.is_active
      AND u.id IS DISTINCT FROM v_ticket.user_id;
    IF v_staff IS NULL THEN
      RETURN NEW;
    END IF;

    SELECT public._third_party_person_name(u.full_name), COALESCE(u.is_test, false)
      INTO v_name, v_is_test
    FROM public.users u WHERE u.id = v_ticket.user_id;

    IF TG_TABLE_NAME = 'support_tickets' THEN
      v_title := 'Ticket nuevo · '
                 || CASE v_ticket.category
                      WHEN 'ride_issue' THEN 'Viaje'
                      WHEN 'payment_issue' THEN 'Pago'
                      WHEN 'driver_complaint' THEN 'Queja de conductor'
                      WHEN 'passenger_complaint' THEN 'Queja de pasajero'
                      WHEN 'account_issue' THEN 'Cuenta'
                      WHEN 'app_bug' THEN 'Error de la app'
                      WHEN 'feature_request' THEN 'Sugerencia'
                      ELSE 'Otro'
                    END;
      v_body := left(COALESCE(v_ticket.subject, ''), 120);
    ELSE
      v_title := 'Mensaje en un ticket';
      v_body := left(COALESCE(NEW.message, ''), 120);
    END IF;
    v_title := CASE WHEN COALESCE(v_is_test, false) THEN '[Prueba] ' ELSE '' END
               || v_title || ' · ' || COALESCE(NULLIF(v_name, ''), 'Usuario sin nombre');

    PERFORM public._support_ticket_push('support-ticket-staff-alert', '_support_ticket_staff_alert',
      v_ticket.id, v_staff, v_title, v_body, 'system',
      jsonb_build_object('event', 'support_ticket_staff', 'ticket_id', v_ticket.id::text,
                         'url', 'https://admin.tricigo.com/support?ticket=' || v_ticket.id::text));
  EXCEPTION WHEN OTHERS THEN
    -- An alert never fails the person's ticket or message.
    RAISE WARNING '_support_ticket_staff_alert failed for ticket %: % %', v_ticket.id, SQLSTATE, SQLERRM;
    PERFORM public.log_rpc_attempt('_support_ticket_staff_alert', auth.uid(), v_ticket.id, 'alert_failed',
      jsonb_build_object('table', TG_TABLE_NAME, 'error', SQLERRM));
  END;
  RETURN NEW;
END
$function$;

-- A copy pasted with CRLF line ends leaves carriage returns in the two new bodies: recreate them
-- from the catalog without them (privileges and settings stay).
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._support_ticket_push(text,text,uuid,uuid[],text,text,text,jsonb)',
                              'public._support_ticket_staff_alert()']::regprocedure[] LOOP
    SELECT pg_get_functiondef(v_fn) INTO v_def;
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

REVOKE ALL ON FUNCTION public._support_ticket_push(text, text, uuid, uuid[], text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._support_ticket_staff_alert() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER support_tickets_staff_alert
  AFTER INSERT ON public.support_tickets
  FOR EACH ROW WHEN (NEW.status = 'open')
  EXECUTE FUNCTION public._support_ticket_staff_alert();

CREATE OR REPLACE TRIGGER ticket_messages_staff_alert
  AFTER INSERT ON public.ticket_messages
  FOR EACH ROW WHEN (NOT COALESCE(NEW.is_admin, false))
  EXECUTE FUNCTION public._support_ticket_staff_alert();

-- ── C. The person hears support ─────────────────────────────
CREATE OR REPLACE FUNCTION pg_temp.m00732_patch(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                               p_old text, p_new text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_md5 text;
  v_def text;
  v_old text := replace(p_old, chr(13), '');
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00732: % has a body this migration does not know (md5 %); patch it from the live body', p_fn, v_md5;
  END IF;
  SELECT pg_get_functiondef(p_fn) INTO v_def;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION '00732: % does not have the patched text exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, v_old, v_old || replace(p_new, chr(13), ''));
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00732: % patched to an unexpected body (md5 %)', p_fn, v_md5;
  END IF;
END
$function$;

-- The answer: the message itself, cut at 140 characters.
SELECT pg_temp.m00732_patch('public.ops_reply_ticket(uuid,text)', 'd20d12828bc22e58cadc2445f6cc5af6',
  '813fa3a4bfb352e1904479b2024e5366',
$old$
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values)
  VALUES (v_me, 'ticket_reply', 'support_ticket', v_t.id::text,
          jsonb_build_object('message_id', v_row.id, 'status', v_status));
$old$,
$new$
  -- 00732: the person hears the answer, in a push that opens the ticket (never fails the reply).
  PERFORM public._support_ticket_push('support-ticket-user-notice', 'ops_reply_ticket', v_t.id,
    ARRAY[v_t.user_id], 'Soporte respondió tu ticket',
    CASE WHEN length(v_msg) > 140 THEN left(v_msg, 139) || chr(8230) ELSE v_msg END,
    NULL, jsonb_build_object('type', 'support_ticket', 'ticket_id', v_t.id::text));
$new$);

-- A status change: what it means for the person, and the subject.
SELECT pg_temp.m00732_patch('public.ops_update_ticket(uuid,text,text)', '3e0f20ffb58b3a944e45754dfbbf54c5',
  '5e42eed7eca34d6988041067e2f99a81',
$old$
          jsonb_build_object('status', v_t.status), jsonb_build_object('status', p_status));
$old$,
$new$
  -- 00732: the person hears the change, in a push that opens the ticket (never fails the change).
  PERFORM public._support_ticket_push('support-ticket-user-notice', 'ops_update_ticket', v_t.id,
    ARRAY[v_t.user_id], 'Soporte TriciGo',
    CASE p_status
      WHEN 'in_progress' THEN 'Estamos revisando tu ticket: '
      WHEN 'waiting_user' THEN 'Necesitamos tu respuesta en tu ticket: '
      WHEN 'resolved' THEN 'Resolvimos tu ticket: '
      WHEN 'closed' THEN 'Cerramos tu ticket: '
      ELSE 'Reabrimos tu ticket: '
    END || left(COALESCE(v_t.subject, ''), 80),
    NULL, jsonb_build_object('type', 'support_ticket', 'ticket_id', v_t.id::text));
$new$);

-- ── D. Checks ───────────────────────────────────────────────
DO $check$
DECLARE
  v_got text;
  v_rec record;
BEGIN
  -- Every body as written: the two new ones and the two patched ones.
  SELECT string_agg(e.fn || ' (md5 ' || coalesce(md5(p.prosrc), 'missing') || ')', ', ') INTO v_got
  FROM (VALUES
      ('public._support_ticket_push(text,text,uuid,uuid[],text,text,text,jsonb)', '2852ebe35421b6c09d6364994686ecb6'),
      ('public._support_ticket_staff_alert()', 'cc19cf76024dd3f285cd3b2b2a154aea'),
      ('public.ops_reply_ticket(uuid,text)', '813fa3a4bfb352e1904479b2024e5366'),
      ('public.ops_update_ticket(uuid,text,text)', '5e42eed7eca34d6988041067e2f99a81')) AS e(fn, md5)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.fn)
  WHERE md5(p.prosrc) IS DISTINCT FROM e.md5;
  IF v_got IS NOT NULL THEN
    RAISE EXCEPTION '00732: unexpected bodies: %', v_got;
  END IF;

  -- The two new functions: SECURITY DEFINER, their settings, no client and no service_role grant.
  FOR v_rec IN
    SELECT * FROM (VALUES
      ('public._support_ticket_push(text,text,uuid,uuid[],text,text,text,jsonb)', 'search_path=""'),
      ('public._support_ticket_staff_alert()', 'search_path="", lock_timeout=2s')) AS e(fn, cfg)
  LOOP
    SELECT array_to_string(proconfig, ', ') INTO v_got FROM pg_proc WHERE oid = v_rec.fn::regprocedure;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_rec.fn::regprocedure) OR v_got IS DISTINCT FROM v_rec.cfg THEN
      RAISE EXCEPTION '00732: % must be SECURITY DEFINER with %; it has %', v_rec.fn, v_rec.cfg, coalesce(v_got, 'none');
    END IF;
    IF has_function_privilege('anon', v_rec.fn, 'EXECUTE')
       OR has_function_privilege('authenticated', v_rec.fn, 'EXECUTE')
       OR has_function_privilege('service_role', v_rec.fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00732: % is executable by a client or by service_role', v_rec.fn;
    END IF;
  END LOOP;

  -- The panel still calls the two patched functions.
  IF NOT has_function_privilege('authenticated', 'public.ops_reply_ticket(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.ops_update_ticket(uuid,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.ops_reply_ticket(uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.ops_update_ticket(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00732: ops_reply_ticket and ops_update_ticket must stay executable by authenticated only';
  END IF;

  -- The two triggers: AFTER INSERT FOR EACH ROW (tgtype 5), enabled, on the alert function; the
  -- ticket one only for open tickets, the message one only for messages that are not support's.
  SELECT string_agg(e.tbl || '.' || e.tg, ', ') INTO v_got
  FROM (VALUES ('support_tickets', 'support_tickets_staff_alert', '%WHEN ((new.status = ''open''::text))%'),
               ('ticket_messages', 'ticket_messages_staff_alert', '%WHEN ((NOT COALESCE(new.is_admin, false)))%'))
       AS e(tbl, tg, want_when)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = ('public.' || e.tbl)::regclass AND t.tgname = e.tg AND NOT t.tgisinternal
      AND t.tgenabled = 'O' AND t.tgtype = 5
      AND t.tgfoid = 'public._support_ticket_staff_alert()'::regprocedure
      AND pg_get_triggerdef(t.oid) LIKE e.want_when);
  IF v_got IS NOT NULL THEN
    RAISE EXCEPTION '00732: triggers missing, disabled or not as written: %', v_got;
  END IF;

  -- The functions run as their owner: the owner must be able to call each function they call.
  SELECT string_agg(f::text, ', ') INTO v_got
  FROM unnest(ARRAY['public.cron_http_post(text,text,jsonb,jsonb,integer)', 'public.get_service_role_key()',
                    'public.log_rpc_attempt(text,uuid,uuid,text,jsonb)', 'public.check_rate_limit(text,integer,integer)',
                    'public._third_party_person_name(text)',
                    'public._support_ticket_push(text,text,uuid,uuid[],text,text,text,jsonb)']::regprocedure[]) AS f
  WHERE NOT has_function_privilege(
    (SELECT proowner FROM pg_proc WHERE oid = 'public._support_ticket_staff_alert()'::regprocedure), f, 'EXECUTE')
     OR NOT has_function_privilege(
    (SELECT proowner FROM pg_proc WHERE oid = 'public.ops_reply_ticket(uuid,text)'::regprocedure), f, 'EXECUTE');
  IF v_got IS NOT NULL THEN
    RAISE EXCEPTION '00732: the owner of the support functions cannot execute %', v_got;
  END IF;
END
$check$;

RESET lock_timeout;
