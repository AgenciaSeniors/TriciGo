-- ============================================================
-- 00849 (TG-447, slice S8 of TG-5) — a delivered shipment is charged to its reserve, once
--
-- WHY
--   When a company ride ends, handle_corporate_ride_completion (00447) takes the fare from the wallet of
--   the company's creator. For a shipment of the pilot that is the wrong money, its reserve would stay for
--   ever, and any error ends in a WARNING: delivered, nobody charged, driver unpaid and no trace.
--   (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P1-3.)
--
-- WHAT
--   1. _business_settle(): one ledger transaction for one shipment. It takes the fare out of the reserved
--      account, pays the driver and keeps the commission, with the figures that complete_ride_and_pay wrote
--      in the final snapshot (15 % for the pilot: 00848).
--        · It cost less than the reserve: the rest goes back to the business, with its dollars.
--        · It cost more (the driver waited): the whole reserve is taken and what is missing is written in
--          business_extras. The driver is paid in full that day and TriciGo puts the difference (D3).
--          Nothing more is taken from the business until its admin approves it: that, and the limit of
--          what a business may have pending, are slice S14.
--   2. A trigger settles when the ride ends. If it cannot, the delivery stands: the reserve stays active, the
--      failure is written in rpc_attempt_log and the job settle-business-shipments tries again every five
--      minutes. While it can settle none the job fails, so check_cron_sql_failures reports it.
--   3. Two functions of today leave these shipments alone: the charge of 00447, and the extra 5 % for a
--      delivery (00419), because the pilot was agreed at 85 % for the driver and 15 % for TriciGo.
--
--   4. A driver cannot delete the account while one of those deliveries has not been paid.
--
--   Lock order: the ride, its hold, and every account by ascending id in one statement, none of them waited for:
--   the end of a ride may have paid a referral or a bonus before, and the job has the accounts of the shipments
--   before. Waiting for another one with those in hand is how the nightly revaluation gets into a deadlock. For
--   anything else (the key of a person who is deleting the account) it waits half a second at most.
--
-- Needs 00848. Rehearsal: supabase/tests/00849/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

-- 1. How a reserve ends when it is charged. ------------------------------------------------
ALTER TABLE public.business_holds
  ADD COLUMN IF NOT EXISTS captured_cup integer,
  DROP CONSTRAINT IF EXISTS business_holds_status_check,
  DROP CONSTRAINT IF EXISTS business_holds_captured;
ALTER TABLE public.business_holds
  ADD CONSTRAINT business_holds_status_check CHECK (status IN ('active', 'released', 'captured')),
  ADD CONSTRAINT business_holds_captured CHECK ((status = 'captured') = (captured_cup IS NOT NULL) AND captured_cup BETWEEN 1 AND amount_cup);
COMMENT ON COLUMN public.business_holds.captured_cup IS
  '00849: what was taken for the shipment. The rest of amount_cup went back to the business.';

CREATE TABLE IF NOT EXISTS public.business_extras (
  ride_id              uuid PRIMARY KEY REFERENCES public.rides(id),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  amount_cup           integer NOT NULL CHECK (amount_cup > 0),
  created_at           timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.business_extras IS
  '00849: what a shipment cost over its reserve. TriciGo paid it to the driver and the business has not approved it: it is not a charge. Written only by _business_settle().';
CREATE INDEX IF NOT EXISTS business_extras_account_idx ON public.business_extras (corporate_account_id);
ALTER TABLE public.business_extras ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_extras FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_extras TO service_role;

-- 2. Charge it. ------------------------------------------------------------------------------
-- settled, or why not: no_hold, already_settled, already_released, not_completed.
CREATE OR REPLACE FUNCTION public._business_settle(p_ride_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  c_platform  CONSTANT uuid := '00000000-0000-0000-0000-000000000001';
  v_ride      public.rides;
  v_hold      public.business_holds;
  v_fee       integer;
  v_driver    uuid;
  v_available uuid;
  v_reserved  uuid;
  v_earner    uuid;
  v_revenue   uuid;
  v_capture   integer;
  v_rest      integer;
  v_unbacked  integer;
  v_tx        uuid;
BEGIN
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR NO KEY UPDATE NOWAIT;
  SELECT * INTO v_hold FROM public.business_holds h WHERE h.ride_id = p_ride_id FOR UPDATE NOWAIT;
  IF v_hold.ride_id IS NULL THEN
    RETURN 'no_hold';
  ELSIF v_hold.status = 'captured' THEN
    RETURN 'already_settled';
  ELSIF v_hold.status <> 'active' THEN
    RETURN 'already_' || v_hold.status;
  ELSIF v_ride.status <> 'completed' AND (v_ride.status <> 'disputed' OR v_ride.completed_at IS NULL) THEN  -- a dispute may be from before the end
    RETURN 'not_completed';
  END IF;

  -- The amounts the driver was shown.
  SELECT s.commission_amount INTO v_fee FROM public.ride_pricing_snapshots s
   WHERE s.ride_id = p_ride_id AND s.snapshot_type = 'final' AND s.total = v_ride.final_fare_cup
   ORDER BY s.created_at DESC LIMIT 1;
  SELECT dp.user_id INTO v_driver FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id;
  IF v_ride.final_fare_cup <= 0 OR v_fee IS NULL OR v_fee < 0 OR v_fee > v_ride.final_fare_cup OR v_driver IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'business_nothing_to_settle',
      MESSAGE = format('The shipment has no driver or no final price to settle (%s, commission %s).', v_ride.final_fare_cup, v_fee);
  END IF;

  v_available := public._business_wallet(v_hold.corporate_account_id, 'corporate_cash');
  v_reserved  := public._business_wallet(v_hold.corporate_account_id, 'business_hold');
  v_earner    := public.ensure_wallet_account(v_driver, 'tricicoin');
  v_revenue   := public.ensure_wallet_account(c_platform, 'platform_revenue');
  PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_reserved, v_earner, v_revenue) ORDER BY w.id FOR UPDATE NOWAIT;

  v_capture := LEAST(v_ride.final_fare_cup, v_hold.amount_cup);
  v_rest    := v_hold.amount_cup - v_capture;
  -- The key of 00447: whatever settles a ride, it is paid once.
  INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, created_by)
  VALUES ('corporate_ride_payment:' || p_ride_id, 'ride_payment', 'posted', 'ride', p_ride_id,
          'Envío de un negocio #' || left(p_ride_id::text, 8), NULL)
  RETURNING id INTO v_tx;
  WITH moved AS (
    UPDATE public.wallet_accounts w SET balance = w.balance + m.amount, updated_at = now()
    FROM (VALUES (v_reserved, -v_capture), (v_earner, v_ride.final_fare_cup - v_fee),
                 (v_revenue, v_capture - (v_ride.final_fare_cup - v_fee))) m(id, amount)
    WHERE w.id = m.id AND m.amount <> 0
    RETURNING w.id, m.amount, w.balance)
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
  SELECT v_tx, moved.id, moved.amount, moved.balance FROM moved;

  IF v_rest > 0 THEN
    -- The charge took first what had no dollars behind it, as the ledger does with any spending.
    v_unbacked := GREATEST(v_hold.unbacked_cup - v_capture, 0);
    PERFORM public._business_hold_move('transfer_in', 'business_hold_release', p_ride_id, 'Devolución de lo que sobró de una reserva',
      v_available, v_reserved, -v_rest,
      v_hold.anchor_usd_cents * (v_rest - v_unbacked) / NULLIF(v_hold.amount_cup - v_hold.unbacked_cup, 0), v_unbacked);
  ELSIF v_ride.final_fare_cup > v_capture THEN
    INSERT INTO public.business_extras (ride_id, corporate_account_id, amount_cup)
    VALUES (p_ride_id, v_hold.corporate_account_id, v_ride.final_fare_cup - v_capture);
  END IF;

  -- What the business spent: its month's budget and its reports read it.
  INSERT INTO public.corporate_rides (corporate_account_id, ride_id, employee_user_id, fare_trc)
  VALUES (v_hold.corporate_account_id, p_ride_id, v_ride.customer_id, v_capture);
  UPDATE public.business_holds SET status = 'captured', captured_cup = v_capture, closed_at = now() WHERE ride_id = p_ride_id;
  RETURN 'settled';
END;
$function$;

-- 3. When the ride ends, and again while it could not. ----------------------------------------
CREATE OR REPLACE FUNCTION public.tg_rides_business_settle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_answer text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = NEW.id) THEN
    BEGIN
      v_answer := public._business_settle(NEW.id);
      IF v_answer NOT IN ('settled', 'already_settled') THEN  -- its reserve was given back: the driver is unpaid
        PERFORM public.log_rpc_attempt('business_settle', auth.uid(), NEW.id, 'failed', jsonb_build_object('error', v_answer));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- The parcel was delivered: that stands. The job tries again in a few minutes.
      PERFORM public.log_rpc_attempt('business_settle', auth.uid(), NEW.id, 'failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', left(SQLERRM, 300)));
    END;
  END IF;
  RETURN NULL;
END;
$function$;

-- zz_: after the triggers that dispatch or pay something else at the end of a ride (00847).
CREATE OR REPLACE TRIGGER zz_rides_business_settle
  AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.corporate_account_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_rides_business_settle();

-- A run that settles something keeps it; one that finds shipments and settles none fails (00648).
CREATE OR REPLACE FUNCTION public.settle_business_shipments()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride    uuid;
  v_settled integer := 0;
  v_errors  text[] := '{}';
BEGIN
  FOR v_ride IN
    SELECT h.ride_id FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id
     WHERE h.status = 'active' AND (r.status = 'completed' OR (r.status = 'disputed' AND r.completed_at IS NOT NULL))
     ORDER BY r.completed_at, h.ride_id
  LOOP
    BEGIN
      IF public._business_settle(v_ride) = 'settled' THEN
        v_settled := v_settled + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || format('ride %s: %s %s', v_ride, SQLSTATE, left(SQLERRM, 200));
      PERFORM public.log_rpc_attempt('business_settle', NULL, v_ride, 'failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', left(SQLERRM, 300), 'retry', true));
    END;
  END LOOP;
  IF v_settled = 0 AND v_errors <> '{}' THEN  -- this undoes the rows of the log, so it says which ones
    RAISE EXCEPTION 'settle_business_shipments: % shipment(s) could not be settled: %', cardinality(v_errors), array_to_string(v_errors[1:5], '; ');
  END IF;
  RETURN v_settled;
END;
$function$;

-- Pure SQL: no cron_http_post for the job itself.
SELECT cron.unschedule('settle-business-shipments') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'settle-business-shipments');
SELECT cron.schedule('settle-business-shipments', '2-59/5 * * * *', 'SELECT public.settle_business_shipments();');

-- 4. What pays or charges today for a delivery, and must not for these; and the account of who is owed one. ----
DO $patch$
DECLARE
  c_skip CONSTANT text := '  IF EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = NEW.id) THEN RETURN NEW; END IF;  -- 00849';
  c_owed CONSTANT text := '     -- 00849: a delivery of a business that is still to be paid.
     OR EXISTS (SELECT 1 FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id
                  JOIN public.driver_profiles dp ON dp.id = r.driver_id
                 WHERE h.status = ''active'' AND dp.user_id = p_user_id)';
  v_fn   regprocedure;
  v_old  text;
  v_new  text;
  v_at   text;
  v_add  text;
  v_md5  text;
  v_def  text;
BEGIN
  FOR v_fn, v_old, v_new, v_at, v_add IN VALUES
    -- The charge to the creator's wallet: production's body, the one of 00447 without its comments (00678).
    ('public.handle_corporate_ride_completion()'::regprocedure, 'b9aad3bb14cd7a3f25ff0f64a35b2d89', '73c7f2e42f5dc91f366e832b59b24f3a',
     '  IF NEW.status <> ''completed'' OR OLD.status = ''completed'' THEN RETURN NEW; END IF;' || chr(10), c_skip || chr(10)),
    -- The extra 5 % of a delivery (00419).
    ('public.apply_cargo_completion_bonus()'::regprocedure, '991f6bcc78d8d93849792c5d2134cde6', '3c8bded6de02111e5b5e069379a0c8f4',
     '  IF NEW.driver_id IS NULL OR NEW.final_fare_cup IS NULL THEN RETURN NEW; END IF;' || chr(10), c_skip || chr(10)),
    -- Who deletes an account (00657, 00845).
    ('public.prepare_account_deletion(uuid)'::regprocedure, '155753c7de8682f6f050622f6b1d9c5b', 'b906b710e893123f225669073032f3e3',
     '                AND pi.created_at > now() - interval ''2 hours'')', chr(10) || replace(c_owed, chr(13), ''))
  LOOP
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_fn;
    IF v_md5 = v_old THEN
      v_def := pg_get_functiondef(v_fn);
      IF (length(v_def) - length(replace(v_def, v_at, ''))) / length(v_at) <> 1 THEN
        RAISE EXCEPTION '00849: the patched segment is not exactly once in %', v_fn;
      END IF;
      EXECUTE replace(v_def, v_at, v_at || v_add);
    ELSIF v_md5 <> v_new THEN
      RAISE EXCEPTION '00849: % has an unknown body (md5 %): re-read it from prod and redo the patch', v_fn, v_md5;
    END IF;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_fn;
    IF v_md5 <> v_new THEN
      RAISE EXCEPTION '00849: the patched body of % has md5 %, expected %', v_fn, v_md5, v_new;
    END IF;
  END LOOP;
END
$patch$;

-- Who may call what: nobody but the server. ------------------------------------------------
REVOKE ALL ON FUNCTION public._business_settle(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_rides_business_settle() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_business_shipments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._business_settle(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_business_shipments() TO service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._business_settle(uuid)', 'public.tg_rides_business_settle()',
    'public.settle_business_shipments()']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- Assert the end state. ----------------------------------------------------------------------
DO $check$
DECLARE
  v_role text;
  v_priv text;
  v_fn   text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_role, 'public.business_extras', v_priv) THEN
        RAISE EXCEPTION '00849: % has % on business_extras', v_role, v_priv;
      END IF;
    END LOOP;
    FOREACH v_fn IN ARRAY ARRAY['_business_settle(uuid)', 'settle_business_shipments()'] LOOP
      IF has_function_privilege(v_role, 'public.' || v_fn, 'EXECUTE') THEN
        RAISE EXCEPTION '00849: % can call %', v_role, v_fn;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_extras'::regclass) THEN
    RAISE EXCEPTION '00849: business_extras has no RLS';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND tgenabled = 'O'
        AND tgname IN ('zz_rides_business_settle', 'trg_corporate_ride_completion', 'trg_apply_cargo_completion_bonus')) <> 3 THEN
    RAISE EXCEPTION '00849: a trigger of the end of a ride is missing or off';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'settle-business-shipments' AND active) <> 1 THEN
    RAISE EXCEPTION '00849: the job settle-business-shipments is not scheduled once';
  END IF;
END
$check$;

RESET lock_timeout;
