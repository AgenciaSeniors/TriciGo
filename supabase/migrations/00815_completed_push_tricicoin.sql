-- 00815_completed_push_tricicoin.sql
--
-- The "Viaje completado" push calls the wallet's unit TriciCoin (TG-469).
--
-- notify_ride_status_change wrote 'Pago: 2,974 TRC. ...' on a ride paid with the wallet (00699). The
-- unit has one name everywhere people read it, TriciCoin (TG-81), and Eduardo approved this text on
-- 2026-12-23: 'Pago: 2,974 TriciCoin. ...'. A delivery ("Paquete entregado", 00702) uses the same
-- line. Nothing else changes: the amount, CUP on any other payment method, the other texts, who
-- gets each push and when. The pushes already saved in public.notifications keep "TRC": the
-- inboxes show each row as it was saved and nothing reads the unit out of the text.
--
-- Patched in place from the live body, only when it is the one 00739 leaves: 00702 and 00739 changed
-- it after 00699. The md5 is compared without carriage returns, and every text below is one line, so
-- a body or a copy of this file pasted from Windows gives the same function.
--   md5 of the body: eefb6e1502eac914e34cc84fdb280dc3 (00739) -> 5c674aa03360086d2ed4979e3213aaff
-- ORDER: after 00739. If this one ran first, 00739 would stop on a body it does not know.
-- A second run finds the new body and does nothing. A later migration that redefines the function
-- starts from the body this one leaves and keeps its "-- 00815" line.
-- Rehearsal: supabase/tests/00815/run.sh, and mutants.sh.

DO $patch$
DECLARE
  c_fn      constant text := 'public.notify_ride_status_change()';
  c_old_md5 constant text := 'eefb6e1502eac914e34cc84fdb280dc3';
  c_new_md5 constant text := '5c674aa03360086d2ed4979e3213aaff';
  c_from    constant text[] := ARRAY[
    '("2,974 TRC"):',
    '        -- comma thousands, no dollar sign, TRC on a ride paid with TriciCoin.',
    'THEN '' TRC'' ELSE '' CUP'' END'];
  c_to      constant text[] := ARRAY[
    '("2,974 TriciCoin"):',
    '        -- comma thousands, no dollar sign.' || chr(10) ||
    '        -- 00815: on a ride paid with the wallet the unit is called TriciCoin, never TRC (TG-469).',
    'THEN '' TriciCoin'' ELSE '' CUP'' END'];
  v_oid oid := to_regprocedure(c_fn);
  v_md5 text;
  v_def text;
  i     integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00815: % is missing', c_fn;
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = c_new_md5 THEN
    RAISE NOTICE '00815: % already patched', c_fn;
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM c_old_md5 THEN
    RAISE EXCEPTION '00815: % has a body this migration does not know (md5 %). It needs the one 00739 leaves (md5 %): apply 00739 first, or start again from the live body',
      c_fn, v_md5, c_old_md5;
  END IF;

  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  FOR i IN 1 .. array_length(c_from, 1) LOOP
    v_def := replace(v_def, c_from[i], c_to[i]);
  END LOOP;
  EXECUTE v_def;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00815: % ended with md5 %, expected %', c_fn, v_md5, c_new_md5;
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
    RAISE EXCEPTION '00815: notify_ride_status_change must be owned by postgres and SECURITY DEFINER with its search_path (owner %, definer %, settings %)',
      pg_get_userbyid(v_fn.proowner), v_fn.prosecdef, v_fn.proconfig;
  END IF;
  IF has_function_privilege('anon', v_fn.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00815: a client can execute notify_ride_status_change (acl %)', v_fn.proacl;
  END IF;
END
$check$;
