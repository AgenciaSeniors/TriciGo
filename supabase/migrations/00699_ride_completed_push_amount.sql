-- 00699_ride_completed_push_amount.sql
--
-- The "Viaje completado" push shows the amount as the app does (QA R8-10).
--
-- notify_ride_status_change built 'Pago: $2.974 CUP. ...': a dollar sign before an amount in
-- CUP, a dot as the thousands separator (the app shows "2,974 TRC") and CUP on a ride paid with
-- TriciCoin. It now writes 'Pago: 2,974 TRC. ...' on a TriciCoin ride and 'Pago: 2,974 CUP. ...'
-- on any other (cash, mixed, corporate), as the "Viaje completado" screen does
-- (formatTRC / formatCUP, 1 TRC = 1 CUP). Measured on 2026-11-22: the last 6 completed rides of
-- the demo rider got the old text, in cash and with TriciCoin. Only the body changes: the
-- title, the data payload and the driver's push stay as they are. The text stays in Spanish,
-- like every push this function sends.
--
-- Known gap, left as it is: a TriciCoin ride the wallet does not cover (00637) is completed as
-- tricicoin and turned mixed by a later UPDATE of complete_ride_and_pay, which does not fire
-- this trigger again (it fires on a status change). Its push says TRC while the screen shows
-- CUP; the number is the same. Reading the wallet here to guess the shortfall would be fragile;
-- the fix is to flip the method before the completion UPDATE, in complete_ride_and_pay (money,
-- its own change). No completed ride since 2026-10-07 had wallet_ratio = 1.
--
-- Patched in place from the live body, guarded by its md5: a body that is neither the expected
-- one nor the patched one stops the migration. Re-running it is a no-op. A copy with Windows
-- line ends patches the same text, without carriage returns. The 00694 line of the live body
-- (driver_finish_ride) is kept.

SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  c_fn       constant regprocedure := 'public.notify_ride_status_change()'::regprocedure;
  c_old_md5  constant text := 'ad07cfa2447b827c44e29da6fb6ff0f0';
  c_new_md5  constant text := '9d721e3a272e0ba0653c4b040fb7e0ec';
  v_from     text := replace($from$        v_body := 'Pago: $' || replace(to_char(NEW.final_fare_cup, 'FM999,999,999'), ',', '.') || ' CUP. ¡Gracias por viajar con TriciGo!';
$from$, chr(13), '');
  v_to       text := replace($to$        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TRC"):
        -- comma thousands, no dollar sign, TRC on a ride paid with TriciCoin.
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TRC' ELSE ' CUP' END
          || '. ¡Gracias por viajar con TriciGo!';
$to$, chr(13), '');
  v_md5 text;
  v_src text;
  v_def text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = c_new_md5 THEN
    RAISE NOTICE '00699: notify_ride_status_change already patched';
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM c_old_md5 THEN
    RAISE EXCEPTION '00699: notify_ride_status_change has an unknown body (md5 %), expected %', v_md5, c_old_md5;
  END IF;
  IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00699: notify_ride_status_change does not contain the text to replace exactly once';
  END IF;
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00699: the definition of notify_ride_status_change does not contain the text exactly once';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00699: notify_ride_status_change ended with md5 %, expected %', v_md5, c_new_md5;
  END IF;
END
$patch$;

-- CREATE OR REPLACE keeps the owner, SECURITY DEFINER, search_path and grants; check them.
DO $check$
DECLARE
  v_owner text;
  v_secdef boolean;
  v_acl text;
BEGIN
  SELECT pg_get_userbyid(proowner), prosecdef, proacl::text INTO v_owner, v_secdef, v_acl
  FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure;
  IF v_owner <> 'postgres' OR NOT v_secdef THEN
    RAISE EXCEPTION '00699: notify_ride_status_change lost its owner or SECURITY DEFINER (%, %)', v_owner, v_secdef;
  END IF;
  IF has_function_privilege('anon', 'public.notify_ride_status_change()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.notify_ride_status_change()', 'EXECUTE') THEN
    RAISE EXCEPTION '00699: a client can execute notify_ride_status_change (acl %)', v_acl;
  END IF;
END
$check$;
