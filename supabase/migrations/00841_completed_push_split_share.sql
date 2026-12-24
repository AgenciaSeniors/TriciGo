-- 00841_completed_push_split_share.sql
--
-- On a split ride the "Viaje completado" push says what the rider paid, not the whole fare (TG-469).
--
-- notify_ride_status_change always wrote the fare of the ride: 'Pago: 2,974 TriciCoin' to a rider
-- who split it in two and paid 1,487. The completed screen and the ride detail, in the app and on the
-- web, already show the rider's own part. Decided on 2026-12-24.
--
-- The part is worked out as complete_ride_and_pay charges it, and as the app shows it
-- (requesterShareTrc in packages/utils/src/fareSplit.ts): the fare minus ROUND(fare * share / 100)
-- of each split the server charged. An invitation nobody accepted was not charged, so its part is
-- the rider's. An invitee whose wallet fell short owes the rest in cash, not the rider: that ride
-- ends mixed (00637), the push says CUP as it did, and now the rider's part too. A rider who pays
-- nothing gets the text and the data without an amount, as on a ride with no fare.
--
-- ride_splits is read only on a split ride. The push goes out in the commit, where statement_timeout
-- does not run: a lock on that table must not hold the commit of every other ride.
--
-- Nothing else changes: the unit, the other texts, who gets each push and when. `data` still carries
-- the fare of the ride, not the part, in final_fare_cup.
--
-- Patched in place from the live body, only when it is the one 00815 leaves. Carriage returns are
-- taken out of the body and of the texts below, so a copy pasted from Windows gives the same function.
--   md5 of the body: 5c674aa03360086d2ed4979e3213aaff (00815) -> b72c39d3bd8695d1d19b6714d8ec69d3
-- ORDER: after 00739 and 00815, which would stop on a body they do not know.
-- A second run finds the new body and does nothing. A later migration that redefines the function
-- starts from the body this one leaves and keeps its "-- 00841" line.
-- Rehearsal: supabase/tests/00841/run.sh, and mutants.sh.

DO $patch$
DECLARE
  c_fn      constant text := 'public.notify_ride_status_change()';
  c_old_md5 constant text := '5c674aa03360086d2ed4979e3213aaff';
  c_new_md5 constant text := 'b72c39d3bd8695d1d19b6714d8ec69d3';
  c_from    constant text[] := ARRAY[
    '  v_is_delivery BOOLEAN;',
    '      IF NEW.final_fare_cup IS NOT NULL AND NEW.final_fare_cup > 0 THEN',
    'to_char(NEW.final_fare_cup, '];
  c_to      constant text[] := ARRAY[
    $t$  v_is_delivery BOOLEAN;
  v_paid_cup INTEGER;$t$,
    $t$      -- 00841: on a split ride the rider paid the fare minus the parts the server charged the others.
      v_paid_cup := NEW.final_fare_cup;
      IF NEW.is_split THEN
        SELECT v_paid_cup - COALESCE(SUM(ROUND(v_paid_cup * share_pct / 100)), 0) INTO v_paid_cup
        FROM public.ride_splits WHERE ride_id = NEW.id AND payment_status = 'paid';
      END IF;
      IF v_paid_cup > 0 THEN$t$,
    'to_char(v_paid_cup, '];
  v_oid oid := to_regprocedure(c_fn);
  v_md5 text;
  v_def text;
  i     integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00841: % is missing', c_fn;
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = c_new_md5 THEN
    RAISE NOTICE '00841: % already patched', c_fn;
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM c_old_md5 THEN
    RAISE EXCEPTION '00841: % has a body this migration does not know (md5 %). It needs the one 00815 leaves (md5 %): apply 00815 first, or start again from the live body',
      c_fn, v_md5, c_old_md5;
  END IF;

  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  FOR i IN 1 .. array_length(c_from, 1) LOOP
    v_def := replace(v_def, c_from[i], replace(c_to[i], chr(13), ''));
  END LOOP;
  EXECUTE v_def;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00841: % ended with md5 %, expected %', c_fn, v_md5, c_new_md5;
  END IF;
END
$patch$;

-- CREATE OR REPLACE keeps the owner and the grants, and pg_get_functiondef carries SECURITY DEFINER and
-- the search_path. Check them on every run, the second one included.
DO $check$
DECLARE
  v_fn pg_proc%ROWTYPE;
BEGIN
  SELECT * INTO v_fn FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure;
  IF pg_get_userbyid(v_fn.proowner) <> 'postgres' OR NOT v_fn.prosecdef
     OR v_fn.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] THEN
    RAISE EXCEPTION '00841: notify_ride_status_change must be owned by postgres and SECURITY DEFINER with its search_path (owner %, definer %, settings %)',
      pg_get_userbyid(v_fn.proowner), v_fn.prosecdef, v_fn.proconfig;
  END IF;
  IF has_function_privilege('anon', v_fn.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00841: a client can execute notify_ride_status_change (acl %)', v_fn.proacl;
  END IF;
END
$check$;
