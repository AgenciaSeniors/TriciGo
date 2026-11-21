-- 00694: a silent nudge keeps a driver online when the phone stops the app.
--
-- Most driver shifts are ended by the system, not by the driver: the phone stops the app in the
-- background, its heartbeat stops, and auto_offline_stale_drivers takes the driver offline 10
-- minutes later. In the 14 days to 2026-11-20 that was 67 % to 92 % of shift ends depending on the
-- phone maker. Case that started this: a Samsung driver whose app beat every 60 s from 12:16 to
-- 12:40, stopped at once, and was taken offline at 12:55; 8 of his 9 shifts ended that way.
--
-- Now, after driver_keepalive_after_minutes (5) without a heartbeat, nudge_stale_drivers sends the
-- driver's Android phone a data-only, high-priority push (send-push, category driver_keepalive).
-- It shows nothing and wakes the driver app even after the phone stopped it (not after a force
-- stop), and the app answers with driver_keepalive: a heartbeat, plus the position when the driver
-- gave the "always" location permission.
--
-- The owner chose this over a visible warning knowing its limit: the app cannot turn location back
-- on from the background (expo-location refuses, and so does Android 14), so a driver without the
-- "always" permission stays online with the position where the app died. To bound that:
--   - one nudge per silent gap (none while no heartbeat arrived since the last one);
--   - at most driver_keepalive_max_without_location (3) nudges in a row answered without a
--     position: then the system takes the driver offline as before, about 30 minutes after the
--     app died instead of 10;
--   - at most driver_keepalive_daily_cap (12) nudges a day per driver: Google lowers the priority
--     of an app's high-priority messages that show nothing, and the ride-offer launch uses one;
--   - driver_keepalive_enabled turns it all off.
-- Measured over 7 days: of the heartbeat gaps that reached 5 minutes, about 150 came back on their
-- own and about 500 ended with the system taking the driver offline.
--
-- driver_heartbeat also brings back a driver the system took offline less than 60 minutes ago
-- (00540), so a late answer still helps.

-- 1. One row per nudge. Lock table: only these functions read and write it.
CREATE TABLE IF NOT EXISTS public.driver_keepalive_nudges (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  -- The driver's last heartbeat when the nudge went out: the gap it answers.
  heartbeat_at      timestamptz NOT NULL,
  -- Nudges in a row answered without a position, this one included.
  streak            integer NOT NULL CHECK (streak >= 1),
  sent_at           timestamptz NOT NULL DEFAULT now(),
  answered_at       timestamptz,
  with_location     boolean
);
CREATE INDEX IF NOT EXISTS driver_keepalive_nudges_driver_sent
  ON public.driver_keepalive_nudges (driver_profile_id, sent_at DESC);
ALTER TABLE public.driver_keepalive_nudges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_keepalive_nudges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.driver_keepalive_nudges TO service_role;

-- 2. Settings (Settings > Platform config).
INSERT INTO public.platform_config (key, value) VALUES
  ('driver_keepalive_enabled', 'true'::jsonb),
  ('driver_keepalive_after_minutes', '5'::jsonb),
  ('driver_keepalive_max_without_location', '3'::jsonb),
  ('driver_keepalive_daily_cap', '12'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 3. The nudge, every minute. No handler around the body: a failure fails the run, so
--    check_cron_sql_failures sees it, and rolls back the nudge rows of a push that never went out.
CREATE OR REPLACE FUNCTION public.nudge_stale_drivers()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_after   integer;
  v_offline integer;
  v_max     integer;
  v_cap     integer;
  v_users   jsonb;
  v_count   integer;
  v_key     text;
BEGIN
  IF COALESCE((SELECT value #>> '{}' FROM public.platform_config WHERE key = 'driver_keepalive_enabled'), 'true')
     IN ('false', 'f') THEN
    RETURN 0;
  END IF;
  v_after   := GREATEST(1, public.get_platform_config_numeric('driver_keepalive_after_minutes', 5))::integer;
  v_offline := GREATEST(1, public.get_platform_config_numeric('driver_offline_after_minutes', 10))::integer;
  v_max     := GREATEST(1, public.get_platform_config_numeric('driver_keepalive_max_without_location', 3))::integer;
  v_cap     := GREATEST(1, public.get_platform_config_numeric('driver_keepalive_daily_cap', 12))::integer;

  WITH candidates AS (
    SELECT dp.id, dp.user_id, dp.last_heartbeat_at,
           prev.answered_at AS prev_answered_at,
           prev.with_location AS prev_with_location,
           prev.streak AS prev_streak
    FROM public.driver_profiles dp
    LEFT JOIN LATERAL (
      SELECT n.answered_at, n.with_location, n.streak
      FROM public.driver_keepalive_nudges n
      WHERE n.driver_profile_id = dp.id
      ORDER BY n.sent_at DESC
      LIMIT 1
    ) prev ON true
    WHERE dp.is_online
      AND dp.last_heartbeat_at < now() - make_interval(mins => v_after)
      -- Past the offline threshold the drop is due anyway (auto_offline_stale_drivers runs every
      -- 5 minutes); a nudge then is only a late answer, which driver_heartbeat still honors.
      AND dp.last_heartbeat_at >= now() - make_interval(mins => v_offline + 5)
      -- One nudge per silent gap: none sent since the last heartbeat.
      AND NOT EXISTS (SELECT 1 FROM public.driver_keepalive_nudges n
                      WHERE n.driver_profile_id = dp.id AND n.sent_at > dp.last_heartbeat_at)
      AND (SELECT count(*) FROM public.driver_keepalive_nudges n
           WHERE n.driver_profile_id = dp.id AND n.sent_at > now() - interval '24 hours') < v_cap
  ), scored AS (
    SELECT c.id, c.last_heartbeat_at,
      CASE
        -- The last heartbeat is the answer to the previous nudge (nothing real arrived after it)
        -- and that answer had no position: this gap continues the streak.
        WHEN c.prev_answered_at IS NOT NULL
             AND NOT COALESCE(c.prev_with_location, false)
             AND c.last_heartbeat_at <= c.prev_answered_at + interval '5 seconds'
          THEN c.prev_streak + 1
        ELSE 1
      END AS streak
    FROM candidates c
  ), sent AS (
    INSERT INTO public.driver_keepalive_nudges (driver_profile_id, heartbeat_at, streak)
    SELECT s.id, s.last_heartbeat_at, s.streak FROM scored s WHERE s.streak <= v_max
    RETURNING driver_profile_id
  )
  SELECT COALESCE(jsonb_agg(DISTINCT dp.user_id), '[]'::jsonb), count(*)
    INTO v_users, v_count
  FROM sent JOIN public.driver_profiles dp ON dp.id = sent.driver_profile_id;

  IF v_count = 0 THEN
    RETURN 0;
  END IF;

  v_key := public.get_service_role_key();
  IF v_key IS NULL OR v_key = '' THEN
    RAISE EXCEPTION 'nudge_stale_drivers: no service role key in the vault'
      USING DETAIL = 'driver_keepalive_no_service_key';
  END IF;

  PERFORM public.cron_http_post('driver-keepalive',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || v_key,
      'apikey',        v_key
    ),
    body    := jsonb_build_object('user_ids', v_users, 'category', 'driver_keepalive')
  );

  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.nudge_stale_drivers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nudge_stale_drivers() TO service_role;

-- 4. The app's answer. Owner or admin, like driver_heartbeat.
CREATE OR REPLACE FUNCTION public.driver_keepalive(
  p_driver_id uuid,
  p_latitude  double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_owner         uuid;
  -- NaN is greater than every number in Postgres, so it fails BETWEEN too.
  v_with_location boolean := p_latitude IS NOT NULL AND p_longitude IS NOT NULL
                             AND p_latitude BETWEEN -90 AND 90
                             AND p_longitude BETWEEN -180 AND 180;
BEGIN
  SELECT user_id INTO v_owner FROM public.driver_profiles WHERE id = p_driver_id;
  IF v_owner IS NULL OR (auth.uid() IS DISTINCT FROM v_owner AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'Forbidden: cannot answer another driver''s keepalive' USING ERRCODE = '42501';
  END IF;

  IF v_with_location THEN
    PERFORM public.update_driver_position(p_driver_id, p_latitude, p_longitude, NULL, NULL, NULL);
  END IF;
  -- The heartbeat; it also brings back a driver the system took offline less than 60 minutes ago.
  PERFORM public.driver_heartbeat(p_driver_id);

  UPDATE public.driver_keepalive_nudges
     SET answered_at = now(), with_location = v_with_location
   WHERE id = (SELECT n.id FROM public.driver_keepalive_nudges n
               WHERE n.driver_profile_id = p_driver_id
                 AND n.answered_at IS NULL
                 AND n.sent_at > now() - interval '30 minutes'
               ORDER BY n.sent_at DESC
               LIMIT 1);

  RETURN jsonb_build_object('ok', true, 'with_location', v_with_location);
END;
$function$;
REVOKE ALL ON FUNCTION public.driver_keepalive(uuid, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_keepalive(uuid, double precision, double precision) TO authenticated, service_role;

-- 5. The nudge every minute, and the retention of its rows: 30 days to see how the nudges went (the
--    streak and the daily cap only read the last day). About 100 rows a day measured, so one
--    statement a day is enough. cron.schedule keeps a paused job paused: switch it back on.
DO $cron$
DECLARE
  v_job bigint;
BEGIN
  v_job := cron.schedule('nudge-stale-drivers', '* * * * *', 'SELECT public.nudge_stale_drivers();');
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job AND NOT active) THEN
    PERFORM cron.alter_job(v_job, active := true);
  END IF;
  v_job := cron.schedule('prune-driver-keepalive-nudges', '23 3 * * *',
    'DELETE FROM public.driver_keepalive_nudges WHERE sent_at < now() - interval ''30 days'';');
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job AND NOT active) THEN
    PERFORM cron.alter_job(v_job, active := true);
  END IF;
END
$cron$;

-- Pasted from Windows (CRLF), the new bodies carry a carriage return: rewrite them without it.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.nudge_stale_drivers()',
                              'public.driver_keepalive(uuid,double precision,double precision)']::regprocedure[]
  LOOP
    v_def := pg_catalog.pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- 6. Self-checks.
DO $check$
BEGIN
  IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = 'public.nudge_stale_drivers()'::regprocedure)
     OR NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p
             WHERE p.oid = 'public.driver_keepalive(uuid,double precision,double precision)'::regprocedure) THEN
    RAISE EXCEPTION '00694: the keepalive functions must be SECURITY DEFINER';
  END IF;
  IF pg_catalog.has_function_privilege('anon', 'public.nudge_stale_drivers()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.nudge_stale_drivers()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.driver_keepalive(uuid,double precision,double precision)', 'EXECUTE') THEN
    RAISE EXCEPTION '00694: a keepalive function is open to the wrong role';
  END IF;
  IF NOT pg_catalog.has_function_privilege('authenticated', 'public.driver_keepalive(uuid,double precision,double precision)', 'EXECUTE') THEN
    RAISE EXCEPTION '00694: drivers cannot call driver_keepalive';
  END IF;
  IF pg_catalog.has_table_privilege('anon', 'public.driver_keepalive_nudges', 'SELECT,INSERT,UPDATE,DELETE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.driver_keepalive_nudges', 'SELECT,INSERT,UPDATE,DELETE')
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
              WHERE c.oid = 'public.driver_keepalive_nudges'::regclass) THEN
    RAISE EXCEPTION '00694: driver_keepalive_nudges is open to a client';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'nudge-stale-drivers' AND active) THEN
    RAISE EXCEPTION '00694: the nudge-stale-drivers job is not scheduled';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-driver-keepalive-nudges' AND active) THEN
    RAISE EXCEPTION '00694: the prune-driver-keepalive-nudges job is not scheduled';
  END IF;
END
$check$;
