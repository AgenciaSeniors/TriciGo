-- ============================================================
-- 00739 — scheduled rides search at their time (TG-90, TG-86)
--
-- WHY
--   dispatch_ride and the two loops that call it (a driver goes online or ends
--   a trip; the retry of every minute) never looked at the scheduled time. A
--   ride for later got its first offer as soon as any driver connected and was
--   re-dispatched every minute after that. The two real scheduled rides
--   (2026-11-22) rang 70 minutes early and both were lost.
--
-- WHAT
--   * One door. A scheduled ride is born with scheduled_notified = false and
--     only activate_scheduled_rides opens its search, scheduled_search_lead_min
--     minutes before its time (platform_config, 20). Opening stamps the new
--     column rides.search_started_at. dispatch_ride itself refuses a ride whose
--     search is closed, so every path that calls it, today's and later ones,
--     follows the rule. Support's manual offer and assignment do not go through
--     it: they are allowed from the moment the search opens (until now, from
--     the ride's time).
--   * One clock. How long a ride has been waiting is measured from the start of
--     its search: the near-first stage of the dispatch, the "Conectate" push,
--     the support alerts and list, "Sin chofer", the automatic apology and the
--     fare raise.
--   * The advance: a client schedules between 30 minutes and 7 days ahead.
--   * cleanup_stale_active_rides does not count the time before the ride's
--     hour: a driver who accepts early and waits at the door keeps the ride.
--   * The rider is told once when the hour comes without a driver and once when
--     the ride is canceled because nobody took it.
--
-- A later migration that redefines one of the patched functions must start
-- from the body this one leaves and keep its "-- 00739" lines.
-- Needs 00714 and 00716 (it patches the body they leave).
-- Plan: docs/superpowers/plans/2026-12-10-scheduled-rides.md
-- Rehearsal: supabase/tests/00739/run.sh
-- ============================================================

SET LOCAL lock_timeout = '5s';

-- 1. The column and the setting. ---------------------------------------------
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS search_started_at timestamptz;
COMMENT ON COLUMN public.rides.search_started_at IS
  '00739: when the search of a scheduled ride opened (activate_scheduled_rides). NULL for a ride asked for now and for one still waiting for its time.';

INSERT INTO public.platform_config (key, value) VALUES ('scheduled_search_lead_min', '20'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 2. The rule and the clock. -------------------------------------------------
-- May drivers be offered this ride? A flag and not the time: the opening is
-- refused while the rider is on another ride (rides_one_active_per_customer),
-- and a time rule would offer a second ride behind that index.
CREATE OR REPLACE FUNCTION public._ride_search_open(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT NOT COALESCE(p_ride.is_scheduled, false) OR COALESCE(p_ride.scheduled_notified, false) $fn$;

-- Since when the ride waits for a driver; NULL while its search is closed. A
-- scheduled ride opened before 00739 keeps the clock it had.
CREATE OR REPLACE FUNCTION public._ride_search_started_at(p_ride public.rides)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT CASE WHEN NOT COALESCE(p_ride.is_scheduled, false) THEN p_ride.created_at WHEN NOT COALESCE(p_ride.scheduled_notified, false) THEN NULL ELSE COALESCE(p_ride.search_started_at, GREATEST(p_ride.created_at, p_ride.scheduled_at)) END $fn$;

REVOKE ALL ON FUNCTION public._ride_search_open(public.rides) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._ride_search_started_at(public.rides) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._ride_search_open(public.rides) TO service_role;
GRANT EXECUTE ON FUNCTION public._ride_search_started_at(public.rides) TO service_role;

-- 3. The live functions, patched in place. -----------------------------------
-- Every text in p_olds must be there p_times[i] times; the result must have p_new_md5.
CREATE OR REPLACE FUNCTION pg_temp.m00739_patch(p_fn text, p_old_md5 text, p_new_md5 text,
                                               p_times integer[], p_olds text[], p_news text[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_oid oid := to_regprocedure(p_fn);
  v_md5 text;
  v_def text;
  v_old text;
  i     integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00739: % is missing', p_fn;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new_md5 THEN
    RETURN;  -- already patched
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00739: % has a body this migration does not know (md5 %, expected %)', p_fn, v_md5, p_old_md5;
  END IF;
  v_def := pg_get_functiondef(v_oid);
  FOR i IN 1 .. array_length(p_olds, 1) LOOP
    v_old := p_olds[i];
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> p_times[i] THEN
      RAISE EXCEPTION '00739: % does not have text % exactly % time(s)', p_fn, i, p_times[i];
    END IF;
    v_def := replace(v_def, v_old, p_news[i]);
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00739: % was patched to md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
END
$function$;

-- 3a. The dispatch.
SELECT pg_temp.m00739_patch('public.dispatch_ride(uuid,integer)',
  '36b69c9e4c3cb6235d780e41099ea150', '34599a36eb4f2ae9874dfef031f6d959', ARRAY[1, 1],
  ARRAY[E'    RETURN jsonb_build_object(''error'',''ride_not_searching'',''status'',v_ride.status);\n  END IF;\n',
        'v_ride.created_at > now() - make_interval('],
  ARRAY[E'    RETURN jsonb_build_object(''error'',''ride_not_searching'',''status'',v_ride.status);\n  END IF;\n'
        || E'  -- 00739: a scheduled ride is offered only once activate_scheduled_rides opened its search.\n'
        || E'  IF NOT public._ride_search_open(v_ride) THEN\n'
        || E'    RETURN jsonb_build_object(''success'', true, ''offers_created'', 0,\n'
        || E'                              ''dispatch_round'', v_ride.dispatch_round,\n'
        || E'                              ''deferred'', ''scheduled_not_due'');\n'
        || E'  END IF;\n',
        'public._ride_search_started_at(v_ride) > now() - make_interval(']);

SELECT pg_temp.m00739_patch('public.dispatch_searching_rides_for_driver(uuid)',
  '5bb66ef3d51603259b1e39b8f830c806', '6a2f712053d274631e177ee4145ec5f2', ARRAY[1],
  ARRAY[E'    WHERE status = ''searching''\n'],
  ARRAY[E'    WHERE status = ''searching''\n      AND public._ride_search_open(rides)  -- 00739\n']);

SELECT pg_temp.m00739_patch('public.retry_dispatch_expired_rides()',
  '1782a21256deceb7288892daae968729', '1899600ae2d9e21ebd30f4b7483b1137', ARRAY[1],
  ARRAY[E'    WHERE status = ''searching''\n'],
  ARRAY[E'    WHERE status = ''searching''\n      AND public._ride_search_open(rides)  -- 00739\n']);

SELECT pg_temp.m00739_patch('public.activate_scheduled_rides()',
  '4ccac5902f86f94f4b4b4d3d2a7743e1', '815408958cbe30b38e509c3313562319', ARRAY[1, 1, 1],
  ARRAY[E'  v_activated INTEGER := 0;\n',
        'NOW() + interval ''10 minutes''',
        'UPDATE rides SET scheduled_notified = true WHERE id = v_ride.id;'],
  ARRAY[E'  v_activated INTEGER := 0;\n'
        || E'  -- 00739: how long before its time a ride starts looking for a driver.\n'
        || E'  v_lead INTERVAL := make_interval(mins => LEAST(120, GREATEST(0,\n'
        || E'    public.get_platform_config_numeric(''scheduled_search_lead_min'', 20)))::int);\n',
        'NOW() + v_lead',
        'UPDATE rides SET scheduled_notified = true, search_started_at = now() WHERE id = v_ride.id;  -- 00739']);

-- 3b. "Conectate" to offline drivers: from the start of the search.
SELECT pg_temp.m00739_patch('public.notify_offline_drivers_for_searching_rides()',
  '169dbc8b959c8366565eca55a08ab6fc', 'fdfce805ae305a0e4e545afc3e5ea4a1', ARRAY[1, 1],
  ARRAY[E'      AND r.created_at <= now() - make_interval(secs => v_after_s)\n'
        || E'      AND NOT (COALESCE(r.is_scheduled, false) AND r.scheduled_at IS NOT NULL AND r.scheduled_at > now())\n',
        E'          AND r2.created_at <= now() - make_interval(secs => v_after_s)\n'
        || E'          AND NOT (COALESCE(r2.is_scheduled, false) AND r2.scheduled_at IS NOT NULL AND r2.scheduled_at > now())\n'],
  ARRAY[E'      AND public._ride_search_started_at(r) <= now() - make_interval(secs => v_after_s)  -- 00739\n',
        E'          AND public._ride_search_started_at(r2) <= now() - make_interval(secs => v_after_s)  -- 00739\n']);

-- 3c. Support: the alerts, the list, the manual offer and assignment.
SELECT pg_temp.m00739_patch('public.notify_support_waiting_rides()',
  '141a09e7e6a5e09dd03caee251ecb874', 'dedad26b2bf29f83e02021ba23472efd', ARRAY[5],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public.admin_support_waiting_rides_v2()',
  '641b1d41d25edc88c172efce823953e2', '94eae699cea4a73aa63cc03bc8c87356', ARRAY[5],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public._support_alert_text(uuid,text)',
  'ac6b21fefbdce73a32ce41d25dd775ec', '2c4e3e59f85772f6ae18b072eec87f19', ARRAY[1],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public._support_help_email(uuid)',
  'b4715316e8e4eb6e16d7f47cad1fc587', '0855cc8583edf90c0a7ee3c26bdca860', ARRAY[1],
  ARRAY['GREATEST(r.created_at, r.scheduled_at)'], ARRAY['public._ride_search_started_at(r)']);
-- Before: from the ride's time. Now also from the moment its search opens.
SELECT pg_temp.m00739_patch('public.admin_offer_ride_to_driver(uuid,uuid)',
  'acb8692ca5d6ea8cfe0211646996a9a7', '082b3abd51a81736184b3efaceaa677b', ARRAY[1],
  ARRAY['v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now() THEN'],
  ARRAY[E'v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now()\n     AND NOT public._ride_search_open(v_ride) THEN  -- 00739']);
SELECT pg_temp.m00739_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)',
  'b74ff9ea6ab17c6aa64148297e64bcf3', 'f9b526b5e1dfe80eca0d3cb4e514c3b2', ARRAY[1],
  ARRAY['v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now() THEN'],
  ARRAY[E'v_ride.scheduled_at IS NOT NULL AND v_ride.scheduled_at > now()\n     AND NOT public._ride_search_open(v_ride) THEN  -- 00739']);

-- 3d. "Sin chofer" and the automatic apology.
SELECT pg_temp.m00739_patch('public._missed_rider_summary(uuid)',
  '000c363a587e56216be9c32362144bf5', 'bce7b2e283f1ff68f6565d9036aa00c1', ARRAY[1],
  ARRAY['GREATEST(r.created_at, COALESCE(r.scheduled_at, r.created_at))'], ARRAY['public._ride_search_started_at(r)']);
SELECT pg_temp.m00739_patch('public.grant_missed_ride_apologies()',
  '3f4714fd9cee90970bddbff000a7ab0f', '9898fe15d11b1baaff4b7d6387f8c7dd', ARRAY[1],
  ARRAY['GREATEST(r.created_at, COALESCE(r.scheduled_at, r.created_at))'], ARRAY['public._ride_search_started_at(r)']);

-- 3e. "Sube tu oferta".
SELECT pg_temp.m00739_patch('public._fare_raise_error(public.rides,integer,integer)',
  'c799c32e30980023c2cf0463d6d04fbf', '0427e6a3b810e80c9c74a1df3a3ed579', ARRAY[1, 1],
  ARRAY['(COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now())',
        'GREATEST(p_ride.created_at, COALESCE(p_ride.scheduled_at, p_ride.created_at))'],
  ARRAY['NOT public._ride_search_open(p_ride)', 'public._ride_search_started_at(p_ride)']);

-- 3f. The sweep of stale rides: no minute before the ride's time counts.
SELECT pg_temp.m00739_patch('public.cleanup_stale_active_rides()',
  '6c7be312785908d2f8f8b9d241e76978', '6e32c08ae9a59081881a2c63d1fead88', ARRAY[1, 1],
  ARRAY['      AND accepted_at < now() - ', '      AND driver_arrived_at < now() - '],
  ARRAY['      AND GREATEST(accepted_at, scheduled_at) < now() - ', '      AND GREATEST(driver_arrived_at, scheduled_at) < now() - ']);

-- 3g. The generic "Tu viaje fue cancelado" gives way to the notice of section 5.
SELECT pg_temp.m00739_patch('public.notify_ride_status_change()',
  '77b86ba35c66e0b7d75f1dfd7a4d4277', 'eefb6e1502eac914e34cc84fdb280dc3', ARRAY[1],
  ARRAY[E'      ELSE\n        v_recipient_id := NEW.customer_id;\n        v_title := ''Viaje cancelado'';\n'],
  ARRAY[E'      ELSE\n'
        || E'        -- 00739: notify_scheduled_ride_riders tells this one, with the reason.\n'
        || E'        IF NEW.is_scheduled AND NEW.driver_id IS NULL AND NEW.cancellation_reason = ''searching_abandoned'' THEN\n'
        || E'          RETURN NEW;\n'
        || E'        END IF;\n'
        || E'        v_recipient_id := NEW.customer_id;\n        v_title := ''Viaje cancelado'';\n']);

-- 4. How far ahead a client may schedule. ------------------------------------
-- Runs after rides_normalize_scheduling (triggers fire by name). The same limits
-- as SCHEDULE_MIN_ADVANCE_MIN and SCHEDULE_MAX_ADVANCE_DAYS (@tricigo/utils);
-- the 2 minutes are the time between choosing the hour and confirming.
CREATE OR REPLACE FUNCTION public.tg_rides_schedule_window()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  c_min_advance CONSTANT interval := interval '30 minutes';
  c_max_advance CONSTANT interval := interval '7 days';
BEGIN
  NEW.search_started_at := NULL;  -- only activate_scheduled_rides opens a search
  IF NEW.scheduled_at IS NULL OR current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.scheduled_at < now() + c_min_advance - interval '2 minutes' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Programa el viaje con al menos 30 minutos de anticipación.',
      DETAIL = 'schedule_too_soon';
  END IF;
  IF NEW.scheduled_at > now() + c_max_advance + interval '2 minutes' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Puedes programar un viaje hasta con 7 días de anticipación.',
      DETAIL = 'schedule_too_far';
  END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.tg_rides_schedule_window() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER rides_schedule_window
  BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_schedule_window();

-- 5. The two notices to the rider. -------------------------------------------
CREATE TABLE IF NOT EXISTS public.scheduled_ride_notices (
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  kind    text NOT NULL CHECK (kind IN ('late', 'canceled')),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, kind)
);
ALTER TABLE public.scheduled_ride_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_ride_notices FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_ride_notices TO service_role;

CREATE OR REPLACE FUNCTION public.notify_scheduled_ride_riders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_key    text;
  v_rec    record;
  v_at     timestamp;
  v_hour   text;
  v_title  text;
  v_body   text;
  v_sent   integer := 0;
  v_failed integer := 0;
  v_error  text;
BEGIN
  FOR v_rec IN
    SELECT r.id, r.customer_id, r.scheduled_at, COALESCE(r.scheduled_notified, false) AS searched,
           CASE WHEN r.status = 'searching' THEN 'late' ELSE 'canceled' END AS kind
      FROM rides r
     WHERE r.is_scheduled
       AND r.driver_id IS NULL
       AND r.customer_id IS NOT NULL
       AND r.scheduled_at <= now()
       AND r.scheduled_at > now() - interval '6 hours'
       AND ((r.status = 'searching' AND public._ride_search_open(r))
            OR (r.status = 'canceled' AND r.cancellation_reason = 'searching_abandoned'
                AND r.canceled_at > now() - interval '1 hour'))
       AND NOT EXISTS (SELECT 1 FROM scheduled_ride_notices n
                        WHERE n.ride_id = r.id
                          AND n.kind = CASE WHEN r.status = 'searching' THEN 'late' ELSE 'canceled' END)
     ORDER BY r.scheduled_at, r.id
     LIMIT 50
  LOOP
    IF v_key IS NULL THEN
      v_key := get_service_role_key();
      IF COALESCE(v_key, '') = '' THEN
        RAISE EXCEPTION 'notify_scheduled_ride_riders: no service role key in the vault'
          USING DETAIL = 'scheduled_notice_no_service_key';
      END IF;
    END IF;

    BEGIN
      INSERT INTO scheduled_ride_notices (ride_id, kind) VALUES (v_rec.id, v_rec.kind)
      ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;  -- another run took it

      v_at   := v_rec.scheduled_at AT TIME ZONE public.cuba_tz(v_rec.scheduled_at);
      v_hour := to_char(v_at, 'FMHH12:MI') || CASE WHEN extract(hour FROM v_at) < 12 THEN ' a. m.' ELSE ' p. m.' END;
      IF v_rec.kind = 'late' THEN
        v_title := 'Todavía buscamos conductor';
        v_body  := 'Tu viaje de las ' || v_hour || ' aún no tiene conductor. Seguimos buscando unos minutos más. '
                   || 'Puedes cancelarlo gratis.';
      ELSIF v_rec.searched THEN
        v_title := 'No encontramos conductor';
        v_body  := 'Cancelamos tu viaje de las ' || v_hour || ' porque ningún conductor lo tomó a tiempo. '
                   || 'Puedes pedirlo de nuevo.';
      ELSE
        -- The search never opened: the rider was on another ride the whole time.
        v_title := 'Cancelamos tu viaje programado';
        v_body  := 'A las ' || v_hour || ' tenías otro viaje en curso, así que no buscamos conductor. '
                   || 'Puedes pedirlo de nuevo.';
      END IF;

      PERFORM cron_http_post('scheduled-ride-notice',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object(
                     'user_id', v_rec.customer_id::text,
                     'title', v_title,
                     'body', v_body,
                     'category', 'ride',
                     'data', jsonb_build_object('type', 'ride', 'ride_id', v_rec.id::text,
                                                'event', 'scheduled_' || v_rec.kind)));
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      -- This ride only: its row is undone and the next run tries again.
      v_failed := v_failed + 1;
      v_error  := 'ride ' || v_rec.id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[scheduled_notice] not sent, %', v_error;
    END;
  END LOOP;

  -- Nothing went out: fail the run, so check_cron_sql_failures reports it.
  IF v_failed > 0 AND v_sent = 0 THEN
    RAISE EXCEPTION 'notify_scheduled_ride_riders: none of % notice(s) could be sent, last error: %', v_failed, v_error;
  END IF;
  RETURN v_sent;
END;
$fn$;
REVOKE ALL ON FUNCTION public.notify_scheduled_ride_riders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_scheduled_ride_riders() TO service_role;

-- cron.schedule with a name replaces the job of that name. The opening ran every 5 minutes.
SELECT cron.schedule('activate-scheduled-rides', '* * * * *', 'SELECT public.activate_scheduled_rides();');
SELECT cron.schedule('notify-scheduled-ride-riders', '* * * * *', 'SELECT public.notify_scheduled_ride_riders();');

-- 6. Checks. -----------------------------------------------------------------
DO $check$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.dispatch_ride(uuid,integer)', 'public.activate_scheduled_rides()',
    'public.retry_dispatch_expired_rides()', 'public.dispatch_searching_rides_for_driver(uuid)',
    'public.notify_scheduled_ride_riders()', 'public._ride_search_open(public.rides)',
    'public._ride_search_started_at(public.rides)', 'public.cleanup_stale_active_rides()']
  LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00739: a client can execute %', v_fn;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.rides'::regclass AND t.tgname = 'rides_normalize_scheduling'
              AND t.tgname COLLATE "C" > 'rides_schedule_window' COLLATE "C") THEN
    RAISE EXCEPTION '00739: rides_normalize_scheduling must fire before rides_schedule_window';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'activate-scheduled-rides' AND active) THEN
    RAISE EXCEPTION '00739: the job activate-scheduled-rides is missing or inactive: no scheduled ride would ever search';
  END IF;
  IF has_table_privilege('anon', 'public.scheduled_ride_notices', 'SELECT')
     OR has_table_privilege('authenticated', 'public.scheduled_ride_notices', 'SELECT') THEN
    RAISE EXCEPTION '00739: a client can read scheduled_ride_notices';
  END IF;
END
$check$;
