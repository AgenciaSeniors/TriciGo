-- 00814 (TG-468): two rules for what a client writes on a ride.
--
-- 1. THE CREATION TIME OF A RIDE IS THE SERVER'S
-- rides.created_at has DEFAULT now(), and a default only fills a column the insert leaves out.
-- The apps leave it out; now the database makes it a rule for every ride a client inserts, as
-- 00607, 00653 and 00655 did for disputes, chat, stops, deliveries and reviews. The retention of
-- old rides (00792) and the time a rider has waited (_ride_search_started_at, 00739) are measured
-- from it. Nothing is rejected: an insert that sends the column is saved with the server's time.
-- create_ride_with_delivery (00733) and create_ride_with_stops (00773) are SECURITY INVOKER, so
-- the rule covers them. A client's UPDATE of the column was already refused (00634).
--
-- 2. AT MOST 3 STOPS, ALSO WITH TWO REQUESTS AT ONCE
-- tg_ride_waypoints_client_guard (00655) counted the stops without a lock: two inserts at the same
-- time counted the same stops, and both went in. Now a client's change of a ride's stops locks the
-- ride first and reads its status and its stops after, so the second one sees the first.
--
-- THE ORDER OF THE LOCKS: the ride, then its estimate snapshot.
-- After any change of a stop, recalc_ride_estimate_with_waypoints (00708) updates the snapshot and
-- then the ride. With the lock only where stops are counted, adding a stop (ride, snapshot) and the
-- driver's arrival at another one (snapshot, ride) would wait for each other; the recalc catches
-- that error, so the stop would stay with the fare of before. That is why the lock is taken for the
-- three operations, insert, update and delete, and not only for the insert. raise_ride_fare (00708)
-- and complete_ride_and_pay lock the ride first too.
-- FOR NO KEY UPDATE is the lock the recalc's own UPDATE of the ride takes a moment later. It does
-- not wait for the rows that only reference the ride (chat, offers).
-- The guard runs as the caller, so the lock needs the rider's and the driver's UPDATE policy on
-- rides (r_update, 00001). A ride the caller may not update is refused as not theirs, as before.
--
-- UNCHANGED: admins (is_admin()), support, cron, the service role, SECURITY DEFINER functions
-- (create_rides_for_recurring) and SQL sessions: both rules look at current_user, as 00634 and
-- 00655 do. Rides and stops that exist are not touched.
--
-- BODIES
-- tg_ride_waypoints_client_guard is patched from its live body (md5 8acf6877, read in production on
-- 2026-12-13, supabase/tests/00773/scaffold.sql); any other body stops the migration.
-- recalc_ride_estimate_with_waypoints is not changed: TG-353 replaces it, in any order with this one.
-- The bodies are written without carriage returns, whatever the line endings of this file.
--
-- Rehearsal: supabase/tests/00814/run.sh

-- Under deadlock_timeout (1 s): on a lock cycle with the apps this migration is the one undone.
-- On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

-- ── 1. The creation time ─────────────────────────────────────────────────────
DO $install$
DECLARE
  c_own constant text := '50d79fcb5e78fc58bfa472c333b3d67e';
  v_md5 text;
BEGIN
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5 FROM pg_catalog.pg_proc p
   WHERE p.oid = to_regprocedure('public.tg_rides_client_insert_time()');
  IF v_md5 IS NOT NULL AND v_md5 <> c_own THEN
    RAISE EXCEPTION '00814: tg_rides_client_insert_time() already exists with an unknown body (md5 %)', v_md5;
  END IF;

  -- SECURITY INVOKER on purpose: as SECURITY DEFINER, current_user would be the owner and the
  -- trigger would never act.
  EXECUTE replace($def$CREATE OR REPLACE FUNCTION public.tg_rides_client_insert_time()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $function$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END;
$function$$def$, chr(13), '');
END
$install$;

REVOKE ALL ON FUNCTION public.tg_rides_client_insert_time() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tg_rides_client_insert_time() IS
  '00814 (TG-468): a ride inserted by a client is created at the server''s time. Must stay SECURITY INVOKER: it tells a client by current_user.';

-- Triggers of the same kind fire in name order: this one comes before the other BEFORE INSERT
-- triggers on rides, so any of them that reads created_at sees the final value.
CREATE OR REPLACE TRIGGER rides_client_insert_time
  BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_insert_time();

-- ── 2. The stops ─────────────────────────────────────────────────────────────
DO $patch$
DECLARE
  v_proc regprocedure := to_regprocedure('public.tg_ride_waypoints_client_guard()');
  c_live constant text := '8acf68773b3636e42e4ae92cf2eb9f14';
  c_own  constant text := '7435438c4d001ff9e089b1a036b928a0';
  v_md5  text;
  v_def  text;
  v_old  text := replace($old$    SELECT * INTO v_ctx FROM public._ride_context_for_caller(
      CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END);
$old$, chr(13), '');
  v_new  text := replace($new$    -- 00814: one change of a ride's stops at a time. The ride is locked before its status and its
    -- stops are read, and before the recalc locks its snapshot (raise_ride_fare's order too).
    PERFORM 1 FROM public.rides r
      WHERE r.id = CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END
      FOR NO KEY UPDATE;
    IF FOUND THEN
      SELECT * INTO v_ctx FROM public._ride_context_for_caller(
        CASE WHEN TG_OP = 'INSERT' THEN NEW.ride_id ELSE OLD.ride_id END);
    END IF;
$new$, chr(13), '');
BEGIN
  IF v_proc IS NULL THEN
    RAISE EXCEPTION '00814: tg_ride_waypoints_client_guard() is missing (00655)';
  END IF;
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5 FROM pg_catalog.pg_proc p WHERE p.oid = v_proc;
  IF v_md5 = c_own THEN
    RETURN;
  END IF;
  IF v_md5 <> c_live THEN
    RAISE EXCEPTION '00814: tg_ride_waypoints_client_guard() has an unknown body (md5 %): start again from the live one', v_md5;
  END IF;
  v_def := replace(pg_get_functiondef(v_proc), chr(13), '');
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION '00814: anchor not found exactly once in tg_ride_waypoints_client_guard()';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

-- ── Checks. A failed one stops the migration ─────────────────────────────────
DO $check$
DECLARE
  -- r_update of 00001 as Postgres writes it back, without spaces nor "public.".
  c_update_policy constant text := '((customer_id=(SELECTauth.uid()ASuid))OR(driver_idIN(SELECTdriver_profiles.idFROMdriver_profilesWHERE(driver_profiles.user_id=(SELECTauth.uid()ASuid))))ORis_admin())';
  r       record;
  v_first name;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('public.tg_rides_client_insert_time()',    '50d79fcb5e78fc58bfa472c333b3d67e'),
      ('public.tg_ride_waypoints_client_guard()', '7435438c4d001ff9e089b1a036b928a0')
    ) AS t(fn, want)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
                    WHERE p.oid = to_regprocedure(r.fn) AND md5(p.prosrc) = r.want AND NOT p.prosecdef
                      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) x
                                       WHERE x.privilege_type = 'EXECUTE'
                                         AND x.grantee IN (0, 'anon'::regrole, 'authenticated'::regrole))) THEN
      RAISE EXCEPTION '00814 check: % does not have the rehearsed body, is SECURITY DEFINER or can be called by a client', r.fn;
    END IF;
  END LOOP;

  -- tgtype: 1 row, 2 before, 4 insert, 8 delete, 16 update. "C" is the order Postgres fires them in.
  SELECT t.tgname INTO v_first
    FROM pg_catalog.pg_trigger t
   WHERE t.tgrelid = 'public.rides'::regclass AND NOT t.tgisinternal
     AND t.tgtype & 7 = 7 AND t.tgenabled <> 'D'
   ORDER BY t.tgname COLLATE "C"
   LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_insert_time' THEN
    RAISE EXCEPTION '00814 check: rides_client_insert_time must fire first among the BEFORE INSERT triggers on rides, % fires before it', v_first;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.ride_waypoints'::regclass AND NOT t.tgisinternal
                    AND t.tgfoid = 'public.tg_ride_waypoints_client_guard()'::regprocedure
                    AND t.tgtype & 31 = 31 AND t.tgenabled IN ('O', 'A')) THEN
    RAISE EXCEPTION '00814 check: tg_ride_waypoints_client_guard() does not guard insert, update and delete of ride_waypoints';
  END IF;

  -- The lock needs it: with a narrower one the rider or the driver could not change a stop. So it is
  -- the policy of 00001 as it is written, for clients, and no other policy takes a part of it away.
  IF NOT has_any_column_privilege('authenticated', 'public.rides', 'UPDATE')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p
                     WHERE p.polrelid = 'public.rides'::regclass AND p.polpermissive AND p.polcmd IN ('w', '*')
                       AND p.polroles && ARRAY[0, 'authenticated'::regrole]::oid[]
                       AND regexp_replace(pg_get_expr(p.polqual, p.polrelid), '\s+|public\.', '', 'g') = c_update_policy)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy p
                 WHERE p.polrelid = 'public.rides'::regclass AND NOT p.polpermissive AND p.polcmd IN ('w', '*')) THEN
    RAISE EXCEPTION '00814 check: the rider and the driver need the UPDATE policy of 00001 on rides (r_update), with nothing that narrows it, for the lock of the stops';
  END IF;
END
$check$;

RESET lock_timeout;
