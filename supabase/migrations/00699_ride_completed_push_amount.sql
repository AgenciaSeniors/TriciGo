-- 00699_ride_completed_push_amount.sql
--
-- The "Viaje completado" push shows the amount as the app does (QA R8-10).
--
-- notify_ride_status_change built 'Pago: $2.974 CUP. ...': a dollar sign before an amount in
-- CUP, a dot as the thousands separator (the app shows "2,974 TRC") and CUP on a ride paid with
-- TriciCoin. It now writes 'Pago: 2,974 TRC. ...' on a TriciCoin ride and 'Pago: 2,974 CUP. ...'
-- on any other (cash, mixed, corporate), as the "Viaje completado" screen does
-- (formatTRC / formatCUP, 1 TRC = 1 CUP). Measured on 2026-11-22: the last 6 completed rides of
-- the demo rider got the old text, in cash and with TriciCoin. The text stays in Spanish, like
-- every push this function sends.
--
-- The payment method is read when the transaction commits. complete_ride_and_pay completes a
-- TriciCoin ride the wallet does not cover and turns it mixed in a later UPDATE of the same
-- transaction (00637), and a split ride the same way; that UPDATE does not change the status, so
-- a push sent at the completion would say TRC on a ride the app shows in CUP. The "completed"
-- pushes (rider and driver) now go out from a deferred constraint trigger, trg_push_ride_completed,
-- that calls the same function with an argument when the transaction commits; the function
-- reads the ride again and sends them with the row as it ends the transaction. The immediate
-- trigger trg_push_ride_status keeps every other status and skips 'completed'. A ride that is no
-- longer completed at the commit gets no "completed" push. Nothing else changes: the title, the
-- data payload (now with the final method), the driver's push, the other statuses and the 00694
-- early return for driver_finish_ride.
--
-- Patched in place from the live body, guarded by its md5: a body that is neither the expected
-- one nor the patched one stops the migration. Re-running it is a no-op. A copy with Windows
-- line ends patches the same text, without carriage returns.

SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  c_fn       constant regprocedure := 'public.notify_ride_status_change()'::regprocedure;
  c_old_md5  constant text := 'ad07cfa2447b827c44e29da6fb6ff0f0';
  c_new_md5  constant text := '415b877561b83ec9c59456a5f6b53af8';
  -- 1: the "completed" pushes wait for the commit and read the ride again.
  v_from1    text := replace($from1$    RETURN NEW;
  END IF;
  v_data := jsonb_build_object(
$from1$, chr(13), '');
  v_to1      text := replace($to1$    RETURN NEW;
  END IF;
  -- 00699: the "completed" pushes go out when the transaction commits, from the deferred
  -- trigger trg_push_ride_completed (the one that passes an argument), with the ride as it ends
  -- the transaction: complete_ride_and_pay turns a TriciCoin ride the wallet does not cover into
  -- mixed after it completes it (00637), and the push names the payment method.
  IF NEW.status = 'completed' THEN
    IF TG_NARGS = 0 THEN
      RETURN NEW;
    END IF;
    SELECT * INTO NEW FROM public.rides WHERE id = NEW.id;
    IF NOT FOUND OR NEW.status IS DISTINCT FROM 'completed' THEN
      RETURN NEW;
    END IF;
  END IF;
  v_data := jsonb_build_object(
$to1$, chr(13), '');
  -- 2: the amount as the app shows it.
  v_from2    text := replace($from2$        v_body := 'Pago: $' || replace(to_char(NEW.final_fare_cup, 'FM999,999,999'), ',', '.') || ' CUP. ¡Gracias por viajar con TriciGo!';
$from2$, chr(13), '');
  v_to2      text := replace($to2$        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TRC"):
        -- comma thousands, no dollar sign, TRC on a ride paid with TriciCoin.
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TRC' ELSE ' CUP' END
          || '. ¡Gracias por viajar con TriciGo!';
$to2$, chr(13), '');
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
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_src) - length(replace(v_src, v_from1, ''))) / length(v_from1) <> 1
     OR (length(v_def) - length(replace(v_def, v_from1, ''))) / length(v_from1) <> 1 THEN
    RAISE EXCEPTION '00699: notify_ride_status_change does not contain the start of the push exactly once';
  END IF;
  IF (length(v_src) - length(replace(v_src, v_from2, ''))) / length(v_from2) <> 1
     OR (length(v_def) - length(replace(v_def, v_from2, ''))) / length(v_from2) <> 1 THEN
    RAISE EXCEPTION '00699: notify_ride_status_change does not contain the amount line exactly once';
  END IF;
  EXECUTE replace(replace(v_def, v_from1, v_to1), v_from2, v_to2);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00699: notify_ride_status_change ended with md5 %, expected %', v_md5, c_new_md5;
  END IF;
END
$patch$;

-- The deferred trigger. Created only if it is missing (a constraint trigger cannot be replaced);
-- the check below stops the migration if one with this name is not this one.
DO $trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_push_ride_completed') THEN
    EXECUTE $sql$
      CREATE CONSTRAINT TRIGGER trg_push_ride_completed
        AFTER UPDATE OF status ON public.rides
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW
        WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed')
        EXECUTE FUNCTION public.notify_ride_status_change('at_commit')
    $sql$;
  END IF;
END
$trigger$;

-- CREATE OR REPLACE keeps the owner, SECURITY DEFINER, search_path and grants; check them, and
-- that each trigger is the one the function expects: the immediate one without arguments (it
-- skips 'completed'), the deferred one with one.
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
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_push_ride_status'
      AND tgfoid = 'public.notify_ride_status_change()'::regprocedure
      AND tgnargs = 0 AND NOT tgdeferrable AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00699: trg_push_ride_status is not the enabled immediate trigger without arguments';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_push_ride_completed'
      AND tgfoid = 'public.notify_ride_status_change()'::regprocedure
      AND tgnargs = 1 AND tgconstraint <> 0 AND tgdeferrable AND tginitdeferred AND tgenabled = 'O'
      AND pg_get_triggerdef(oid) LIKE '%AFTER UPDATE OF status ON % DEFERRABLE INITIALLY DEFERRED FOR EACH ROW '
            || 'WHEN (((old.status IS DISTINCT FROM new.status) AND (new.status = ''completed''::%'
      AND pg_get_triggerdef(oid) LIKE '%notify_ride_status_change(''at_commit'')') THEN
    RAISE EXCEPTION '00699: trg_push_ride_completed is not the deferred trigger of this migration';
  END IF;
END
$check$;
