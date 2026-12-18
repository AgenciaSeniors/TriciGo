-- 00714 (TG-42): fewer "Conéctate" reminders for offline drivers.
--
-- notify_offline_drivers_for_searching_rides sends "Un pasajero está buscando…
-- Conéctate" to every approved, offline driver of the requested vehicle type,
-- at most once per reactivation_push_cooldown_s (30 min). Measured over the 28
-- days before 2026-12-04 (real drivers only):
--   - 7,005 reminders to 584 drivers;
--   - 6.3 % were followed by the driver going online within 15 minutes, and only
--     32 (0.5 %) by an accepted offer within 30 minutes;
--   - 365 drivers (62 %) never went online after any reminder and got 4,524 of
--     them (65 %); 159 got 10 or more without ever answering;
--   - the 3rd and 4th reminders of a day converted 3.9 %, the 5th and later 0 %.
-- They ring like a ride offer, so they teach drivers to ignore the sound.
--
-- Decision (options 2 and 4 of TG-42), both tunable in platform_config:
--   - reactivation_push_daily_cap (2): at most that many per driver and Havana
--     day. 0 turns the cap off.
--   - reactivation_push_ignored_limit (5) and reactivation_push_ignored_pause_days
--     (7): a driver who did not come online after that many reminders in a row
--     rests that many days; after the rest one more reminder goes out. Coming
--     online at any time restarts the streak. 0 turns it off.
-- The cooldown, the kill switch and every other filter are unchanged.
--
-- Coming online restarts the streak at the moment it happens: the trigger
-- driver_profiles_reset_reactivation_streak (section 2) sets ignored_streak to 0
-- when is_online turns true. A first version read driver_heartbeat_log at reminder
-- time instead, which 00576 prunes after 30 days: with the kill switch off for a
-- month, a driver who had come online lost the reset and got the 7-day rest anyway.
--
-- The patch is applied in place on the live body (md5-guarded) so it cannot
-- lose the 00679 and 00685 lines. A later redefinition of this function has to
-- keep the "-- 00714" lines.
-- Rehearsal: supabase/tests/00714/run.sh.

SET lock_timeout = '5s';

ALTER TABLE public.driver_reactivation_pushes
  ADD COLUMN IF NOT EXISTS push_day       date,
  ADD COLUMN IF NOT EXISTS pushes_today   integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ignored_streak integer NOT NULL DEFAULT 0;

INSERT INTO public.platform_config (key, value) VALUES
  ('reactivation_push_daily_cap', '2'::jsonb),
  ('reactivation_push_ignored_limit', '5'::jsonb),
  ('reactivation_push_ignored_pause_days', '7'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $patch$
DECLARE
  c_live CONSTANT text := 'dc738b434302e9f010ca8ff28d72b125';  -- prod on 2026-12-04 (after 00685)
  c_new  CONSTANT text := '028212856e674508b0f386c9b836a1d6';
  v_md5  text;
  v_def  text;
  v_out  text;
  -- the four places the patch touches, exactly as the live body has them
  a_old text := $a$      AND NOT EXISTS (
        SELECT 1 FROM driver_reactivation_pushes p
        WHERE p.driver_profile_id = dp.id
          AND p.last_pushed_at > now() - make_interval(secs => v_cooldown_s)
      )$a$;
  a_new text := $a$      AND NOT EXISTS (
        SELECT 1 FROM driver_reactivation_pushes p
        WHERE p.driver_profile_id = dp.id
          AND (
            p.last_pushed_at > now() - make_interval(secs => v_cooldown_s)
            -- 00714 (TG-42): at most v_daily_cap reminders per Havana day.
            OR (v_daily_cap > 0 AND p.push_day = v_today AND p.pushes_today >= v_daily_cap)
            -- 00714 (TG-42): v_ignored_limit reminders in a row without coming online
            -- earn a v_pause_days rest; coming online since the last one lifts it.
            -- (Coming online sets the streak back to 0: driver_profiles_reset_reactivation_streak.)
            OR (v_ignored_limit > 0
                AND p.ignored_streak >= v_ignored_limit
                AND p.last_pushed_at > now() - make_interval(days => v_pause_days))
          )
      )$a$;
  b_old text := $b$      INSERT INTO driver_reactivation_pushes (driver_profile_id, last_pushed_at)
      SELECT unnest(v_dp_ids), now()
      ON CONFLICT (driver_profile_id) DO UPDATE SET last_pushed_at = now();$b$;
  b_new text := $b$      -- 00714 (TG-42): count the day's reminders and the ignored streak. Coming
      -- online sets the streak back to 0 (driver_profiles_reset_reactivation_streak).
      INSERT INTO driver_reactivation_pushes AS p
             (driver_profile_id, last_pushed_at, push_day, pushes_today, ignored_streak)
      SELECT unnest(v_dp_ids), now(), v_today, 1, 1
      ON CONFLICT (driver_profile_id) DO UPDATE SET
        last_pushed_at = now(),
        push_day       = v_today,
        pushes_today   = CASE WHEN p.push_day = v_today THEN p.pushes_today + 1 ELSE 1 END,
        ignored_streak = p.ignored_streak + 1;$b$;
  c_old text := $c$  v_body         TEXT;
BEGIN$c$;
  c_new_txt text := $c$  v_body         TEXT;
  v_daily_cap     INT;   -- 00714
  v_ignored_limit INT;   -- 00714
  v_pause_days    INT;   -- 00714
  v_today         DATE;  -- 00714
BEGIN$c$;
  d_old text := $d$  v_cooldown_s := GREATEST(60, get_platform_config_numeric('reactivation_push_cooldown_s', 1800))::int;
$d$;
  d_new text := $d$  v_cooldown_s := GREATEST(60, get_platform_config_numeric('reactivation_push_cooldown_s', 1800))::int;
  v_daily_cap     := GREATEST(0, get_platform_config_numeric('reactivation_push_daily_cap', 2))::int;            -- 00714
  v_ignored_limit := GREATEST(0, get_platform_config_numeric('reactivation_push_ignored_limit', 5))::int;        -- 00714
  v_pause_days    := GREATEST(1, get_platform_config_numeric('reactivation_push_ignored_pause_days', 7))::int;  -- 00714
  v_today         := (now() AT TIME ZONE 'America/Havana')::date;                                              -- 00714
$d$;
  pair text[];
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure;

  IF v_md5 = c_new THEN
    RAISE NOTICE '00714: notify_offline_drivers_for_searching_rides already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef('public.notify_offline_drivers_for_searching_rides()'::regprocedure);
    v_out := v_def;
    FOREACH pair SLICE 1 IN ARRAY ARRAY[[a_old, a_new], [b_old, b_new], [c_old, c_new_txt], [d_old, d_new]] LOOP
      -- A copy pasted from Windows carries CRLF: the live body has none.
      pair[1] := replace(pair[1], chr(13), '');
      pair[2] := replace(pair[2], chr(13), '');
      IF (length(v_out) - length(replace(v_out, pair[1], ''))) / length(pair[1]) <> 1 THEN
        RAISE EXCEPTION '00714: a patched segment is not exactly once in the live body';
      END IF;
      v_out := replace(v_out, pair[1], pair[2]);
    END LOOP;
    EXECUTE v_out;
  ELSE
    RAISE EXCEPTION '00714: notify_offline_drivers_for_searching_rides has an unknown body (md5 %): re-read it from prod and redo the patch', v_md5;
  END IF;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00714: the patched body has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- ─── 2. Coming online restarts the streak, durably ───
-- An AFTER trigger: it never stops a driver from going online. A failure (or a
-- lock held longer than 2 s by the reminder run) is a WARNING and the streak keeps
-- its value; at worst the driver rests once more than they should.
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_reset_reactivation_streak()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
 SET lock_timeout TO '2s'
AS $fn$
BEGIN
  BEGIN
    UPDATE driver_reactivation_pushes
       SET ignored_streak = 0
     WHERE driver_profile_id = NEW.id
       AND ignored_streak <> 0;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'driver_profiles_reset_reactivation_streak (driver %): % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$fn$;

REVOKE ALL ON FUNCTION public.tg_driver_profiles_reset_reactivation_streak() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS driver_profiles_reset_reactivation_streak ON public.driver_profiles;
CREATE TRIGGER driver_profiles_reset_reactivation_streak
  AFTER UPDATE OF is_online ON public.driver_profiles
  FOR EACH ROW
  WHEN (NEW.is_online IS TRUE AND OLD.is_online IS DISTINCT FROM TRUE)
  EXECUTE FUNCTION public.tg_driver_profiles_reset_reactivation_streak();

-- Self-checks.
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'driver_reactivation_pushes'
                    AND column_name = 'ignored_streak') THEN
    RAISE EXCEPTION '00714: driver_reactivation_pushes.ignored_streak is missing';
  END IF;
  IF (SELECT count(*) FROM public.platform_config
       WHERE key IN ('reactivation_push_daily_cap', 'reactivation_push_ignored_limit',
                     'reactivation_push_ignored_pause_days')) <> 3 THEN
    RAISE EXCEPTION '00714: a reactivation_push setting is missing';
  END IF;
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '00714: notify_offline_drivers_for_searching_rides is no longer SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'driver_profiles_reset_reactivation_streak'
                    AND tgrelid = 'public.driver_profiles'::regclass AND tgenabled <> 'D') THEN
    RAISE EXCEPTION '00714: the streak reset trigger is missing or disabled';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure)
       LIKE '%driver_heartbeat_log%' THEN
    RAISE EXCEPTION '00714: the reminder still reads driver_heartbeat_log, which is pruned after 30 days';
  END IF;
END
$check$;

RESET lock_timeout;
