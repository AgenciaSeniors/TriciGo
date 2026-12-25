-- 00856: when somebody opens a dispute over a ride, the other party and the team hear of it (TG-496)
--
-- Plan: docs/superpowers/plans/2026-12-25-tg496-dispute-notices.md. Rehearsal: supabase/tests/00856.
-- ride_disputes has no trigger that tells anybody: the driver only saw a dispute by opening that
-- ride's page, and the team by opening /disputes.
--
--   _ride_dispute_opened   AFTER INSERT on ride_disputes, for a dispute that starts open. Two pushes
--                          through _support_ticket_push (00732: cron_http_post to send-push, never
--                          fails its caller, a failure is logged as push_failed):
--     the other party      respondent_id. Category dispute_update (no preference turns it off), label
--                          ride-dispute-respondent-notice, data = {event: 'dispute_opened',
--                          dispute_id, ride_id, respondent: 'driver' | 'rider'}, which the apps and
--                          the web open (@tricigo/utils/disputePush). At most 10 per hour and
--                          opener. Never between a test account and a real one.
--     the team             every active admin, super_admin and operator who is not a party of the
--                          ride. Label ride-dispute-staff-alert, category system,
--                          data.url = the disputes page with this dispute open (supportPanelLink).
--                          One per opener per minute, as in 00732: the panel counts them all.
--
-- The texts name the reason from a fixed list. reason has no CHECK and the client writes it, so
-- anything else is "Otro": nothing the opener typed (reason, description) goes into a push. Names
-- go through _third_party_person_name.
--
-- Each notice has its own block, so a failure of one does not stop the other, and neither stops the
-- dispute: it is logged in rpc_attempt_log (alert_failed). lock_timeout 1s: a wait becomes an error
-- those blocks catch. At most four waits follow one another (the limiter and the log, for each
-- notice), so 4s, half the statement timeout of the API, which would cancel the insert.
--
-- AFTER INSERT: trg_ride_disputes_protect_insert (00607) has already set the respondent on the
-- server and the state of a client's dispute. No table is created, so no GRANT is needed. No
-- existing function changes. Applying it again changes nothing.

SET lock_timeout = '500ms';

CREATE OR REPLACE FUNCTION public._ride_dispute_opened()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '1s'
AS $function$
DECLARE
  v_reason      text := CASE NEW.reason
                          WHEN 'wrong_fare' THEN 'Tarifa incorrecta'
                          WHEN 'wrong_route' THEN 'Ruta incorrecta'
                          WHEN 'driver_behavior' THEN 'Comportamiento del conductor'
                          WHEN 'vehicle_condition' THEN 'Condición del vehículo'
                          WHEN 'safety_issue' THEN 'Problema de seguridad'
                          WHEN 'unauthorized_charge' THEN 'Cobro no autorizado'
                          WHEN 'service_not_rendered' THEN 'Servicio no prestado'
                          WHEN 'excessive_wait' THEN 'Espera excesiva'
                          WHEN 'lost_item' THEN 'Objeto perdido'
                          ELSE 'Otro'
                        END;
  v_customer    uuid;
  v_allowed     boolean;
  v_staff       uuid[];
  v_opener      text;
  v_other       text;
  v_opener_test boolean;
  v_other_test  boolean;
BEGIN
  BEGIN
    SELECT r.customer_id INTO v_customer FROM public.rides r WHERE r.id = NEW.ride_id;
    SELECT public._third_party_person_name(u.full_name), COALESCE(u.is_test, false)
      INTO v_opener, v_opener_test FROM public.users u WHERE u.id = NEW.opened_by;
    SELECT public._third_party_person_name(u.full_name), COALESCE(u.is_test, false)
      INTO v_other, v_other_test FROM public.users u WHERE u.id = NEW.respondent_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_ride_dispute_opened could not read the parties of dispute %: % %', NEW.id, SQLSTATE, SQLERRM;
    PERFORM public.log_rpc_attempt('_ride_dispute_opened', auth.uid(), NEW.id, 'alert_failed',
      jsonb_build_object('notice', 'parties', 'error', SQLERRM));
    RETURN NEW;
  END;

  -- The other party.
  BEGIN
    IF NEW.respondent_id IS NOT NULL AND NEW.respondent_id IS DISTINCT FROM NEW.opened_by
       AND COALESCE(v_opener_test, false) = COALESCE(v_other_test, false) THEN
      SELECT r.allowed INTO v_allowed
      FROM public.check_rate_limit('ride-dispute-respondent:' || NEW.opened_by::text, 10, 3600) r;
      IF COALESCE(v_allowed, true) THEN
        PERFORM public._support_ticket_push('ride-dispute-respondent-notice', '_ride_dispute_opened',
          NEW.id, ARRAY[NEW.respondent_id], 'Abrieron una disputa por tu viaje',
          'Motivo: ' || v_reason || '. '
          || CASE WHEN NEW.respondent_id = v_customer THEN 'Nuestro equipo la va a revisar.'
                  ELSE 'Da tu versión en la app del conductor.' END,
          'dispute_update',
          jsonb_build_object('event', 'dispute_opened', 'dispute_id', NEW.id::text, 'ride_id', NEW.ride_id::text,
                             'respondent', CASE WHEN NEW.respondent_id = v_customer THEN 'rider' ELSE 'driver' END));
      ELSE
        PERFORM public.log_rpc_attempt('_ride_dispute_opened', auth.uid(), NEW.id, 'rate_limited',
          jsonb_build_object('notice', 'respondent'));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_ride_dispute_opened: the respondent of dispute % was not told: % %', NEW.id, SQLSTATE, SQLERRM;
    PERFORM public.log_rpc_attempt('_ride_dispute_opened', auth.uid(), NEW.id, 'alert_failed',
      jsonb_build_object('notice', 'respondent', 'error', SQLERRM));
  END;

  -- The team.
  BEGIN
    SELECT array_agg(u.id) INTO v_staff
    FROM public.users u
    WHERE u.role IN ('admin', 'super_admin', 'operator') AND u.is_active
      AND u.id IS DISTINCT FROM NEW.opened_by AND u.id IS DISTINCT FROM NEW.respondent_id;
    IF v_staff IS NOT NULL THEN
      SELECT r.allowed INTO v_allowed
      FROM public.check_rate_limit('ride-dispute-staff:' || NEW.opened_by::text, 1, 60) r;
      IF COALESCE(v_allowed, true) THEN
        PERFORM public._support_ticket_push('ride-dispute-staff-alert', '_ride_dispute_opened',
          NEW.id, v_staff,
          CASE WHEN COALESCE(v_opener_test, false) OR COALESCE(v_other_test, false) THEN '[Prueba] ' ELSE '' END
          || 'Disputa nueva · ' || v_reason,
          CASE WHEN NEW.opened_by = v_customer THEN 'La abrió el pasajero ' ELSE 'La abrió el conductor ' END
          || COALESCE(NULLIF(v_opener, ''), '(sin nombre)')
          || CASE WHEN NEW.respondent_id IS NULL THEN ''
                  ELSE ' · contra ' || COALESCE(NULLIF(v_other, ''), '(sin nombre)') END,
          'system',
          jsonb_build_object('event', 'support_dispute_staff', 'dispute_id', NEW.id::text,
                             'url', 'https://admin.tricigo.com/disputes?dispute=' || NEW.id::text));
      ELSE
        PERFORM public.log_rpc_attempt('_ride_dispute_opened', auth.uid(), NEW.id, 'rate_limited',
          jsonb_build_object('notice', 'staff'));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_ride_dispute_opened: the team was not told of dispute %: % %', NEW.id, SQLSTATE, SQLERRM;
    PERFORM public.log_rpc_attempt('_ride_dispute_opened', auth.uid(), NEW.id, 'alert_failed',
      jsonb_build_object('notice', 'staff', 'error', SQLERRM));
  END;
  RETURN NEW;
END
$function$;

-- A copy pasted with CRLF line ends leaves carriage returns in the body: recreate it without them.
DO $crlf$
DECLARE
  v_def text := pg_get_functiondef('public._ride_dispute_opened()'::regprocedure);
BEGIN
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

REVOKE ALL ON FUNCTION public._ride_dispute_opened() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER ride_disputes_opened_notices
  AFTER INSERT ON public.ride_disputes
  FOR EACH ROW WHEN (NEW.status = 'open')
  EXECUTE FUNCTION public._ride_dispute_opened();

DO $check$
DECLARE
  v_fn  constant regprocedure := 'public._ride_dispute_opened()'::regprocedure;
  v_got text;
BEGIN
  SELECT md5(prosrc) || ' ' || prosecdef::text || ' ' || array_to_string(proconfig, ', ') INTO v_got FROM pg_proc WHERE oid = v_fn;
  IF v_got IS DISTINCT FROM '54a89f0cc63bae6cc050d7e201bfdc5a true search_path="", lock_timeout=1s' THEN
    RAISE EXCEPTION '00856: _ride_dispute_opened is not as written: %', v_got;
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00856: _ride_dispute_opened is executable by a client or by service_role';
  END IF;
  -- AFTER INSERT FOR EACH ROW (tgtype 5), enabled, only for a dispute that starts open.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.ride_disputes'::regclass AND t.tgname = 'ride_disputes_opened_notices'
                    AND t.tgenabled = 'O' AND t.tgtype = 5 AND t.tgfoid = v_fn
                    AND pg_get_triggerdef(t.oid) LIKE '%WHEN ((new.status = ''open''::text))%') THEN
    RAISE EXCEPTION '00856: the trigger is missing, disabled or not as written';
  END IF;
  -- It runs as its owner, who must be able to call what it calls.
  SELECT string_agg(f::text, ', ') INTO v_got
  FROM unnest(ARRAY['public._support_ticket_push(text,text,uuid,uuid[],text,text,text,jsonb)',
                    'public.log_rpc_attempt(text,uuid,uuid,text,jsonb)', 'public.check_rate_limit(text,integer,integer)',
                    'public._third_party_person_name(text)']::regprocedure[]) AS f
  WHERE NOT has_function_privilege((SELECT proowner FROM pg_proc WHERE oid = v_fn), f, 'EXECUTE');
  IF v_got IS NOT NULL THEN
    RAISE EXCEPTION '00856: the owner of _ride_dispute_opened cannot execute %', v_got;
  END IF;
END
$check$;

RESET lock_timeout;
