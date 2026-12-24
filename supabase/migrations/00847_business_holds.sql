-- ============================================================
-- 00847 (TG-445, slice S6 of TG-5) — the fare of a pilot shipment is reserved, in fixed CUP
--
-- WHY
--   Today a company ride reserves nothing: the check before it adds up the estimates in course,
--   and the money leaves when the ride ends. If that charge fails, a WARNING is the only trace.
--   And the balance follows the dollar (D2), so a night with the rate going down can leave a
--   shipment on the way without its money.
--   (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P1-3 and P1-5; the worked example is in
--   docs/superpowers/specs/2026-12-19-locales-mensajeria-design.md.)
--
-- WHAT
--   1. business_holds: one row per ride. _business_hold_open() moves the fare from the available
--      account to the reserved one in ONE ledger transaction, and takes out of the anchor the
--      dollars behind it. The row remembers how many. The reserved account has no anchor: the
--      nightly job never touches it.
--   2. _business_hold_release() gives back the same CUP and the same dollars, once. Only for a
--      ride canceled before pickup; after it the money waits for who pays what (D4, slice S13).
--   3. A trigger releases when the ride is canceled, whoever cancels it. A release that fails
--      never stops the cancellation: it is written in rpc_attempt_log, the hold stays active and
--      the cron job release-business-holds tries again. While nothing can be released the job
--      fails, so check_cron_sql_failures reports it.
--   4. tg_rides_validate_corporate (00840) stops counting a shipment with a hold against the
--      other companies of the same creator: its money already left another account.
--
--   Lock order of everything here: the ride, its hold, every wallet by ascending id in one
--   statement. It is the order of revalue_anchored_wallets(). A transaction that releases several
--   holds waits only for the first one: with accounts in hand, it never waits for others.
--
--   The ledger has the types ride_hold and ride_hold_release, and they are NOT used: the anchor
--   trigger ignores both, so the dollars would stay behind and the nightly job would put the
--   money back from nowhere. The rehearsal keeps a copy with that mistake.
--
-- Nothing calls _business_hold_open() yet: booking is slice S7. Charging a delivered shipment is
-- slice S8. Rehearsal: supabase/tests/00847/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

CREATE TABLE IF NOT EXISTS public.business_holds (
  ride_id              uuid PRIMARY KEY REFERENCES public.rides(id),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  amount_cup           integer NOT NULL CHECK (amount_cup > 0),
  anchor_usd_cents     numeric NOT NULL CHECK (anchor_usd_cents >= 0),
  unbacked_cup         integer NOT NULL CHECK (unbacked_cup >= 0),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  CHECK ((status = 'active') = (closed_at IS NULL))
);
COMMENT ON TABLE public.business_holds IS
  '00847: money of a pilot business reserved for one shipment, in fixed CUP, and the dollars that were behind it. A ride with a row here is a shipment of the pilot. Written only by the _business_hold functions.';
CREATE INDEX IF NOT EXISTS business_holds_active_idx ON public.business_holds (corporate_account_id) WHERE status = 'active';
ALTER TABLE public.business_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_holds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_holds TO service_role;

-- Two accounts of one business, one ledger transaction. The caller already locked both.
CREATE OR REPLACE FUNCTION public._business_hold_move(
  p_type public.ledger_entry_type, p_reference_type text, p_ride_id uuid, p_description text,
  p_available uuid, p_reserved uuid, p_to_reserved integer, p_anchor_usd_cents numeric, p_unbacked_cup integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tx       uuid;
  v_leaving  integer;
  v_arriving integer;
BEGIN
  INSERT INTO public.ledger_transactions
    (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)
  -- Once per ride is what the row of business_holds says, not this key. And no author: a person can
  -- read the ledger rows they made, and this one is the money of the business.
  VALUES (p_reference_type || ':' || gen_random_uuid(), p_type, 'posted', p_reference_type, p_ride_id, p_description,
          -- The exact dollars, instead of what these CUP buy today.
          jsonb_build_object('anchor_directives', jsonb_build_array(jsonb_build_object('account_id', p_available,
            'anchor_usd_cents_delta', p_anchor_usd_cents, 'unbacked_cup_delta', p_unbacked_cup))),
          NULL)
  RETURNING id INTO v_tx;
  UPDATE public.wallet_accounts SET balance = balance - p_to_reserved, updated_at = now()
   WHERE id = p_available RETURNING balance INTO v_leaving;
  UPDATE public.wallet_accounts SET balance = balance + p_to_reserved, updated_at = now()
   WHERE id = p_reserved RETURNING balance INTO v_arriving;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_tx, p_available, -p_to_reserved, v_leaving), (v_tx, p_reserved, p_to_reserved, v_arriving);
END;
$function$;

-- 1. Reserve. For the booking (S7), inside its transaction. --------------------------
CREATE OR REPLACE FUNCTION public._business_hold_open(p_ride_id uuid, p_amount_cup integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride      public.rides;
  v_available uuid;
  v_reserved  uuid;
  v_wallet    public.wallet_accounts;
  v_rate      numeric;
  v_anchor    numeric;
  v_unbacked  integer;
BEGIN
  IF p_amount_cup IS NULL OR p_amount_cup <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'El envío no tiene precio.', DETAIL = 'invalid_amount';
  END IF;
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR NO KEY UPDATE;
  IF v_ride.corporate_account_id IS NULL OR v_ride.status <> 'searching' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Este viaje no se le puede cobrar a un negocio.', DETAIL = 'not_a_business_ride';
  END IF;
  -- Leaving the pilot waits for this, and this waits for it.
  PERFORM 1 FROM public.business_pilot_accounts b
   WHERE b.corporate_account_id = v_ride.corporate_account_id AND b.enrolled FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esta empresa no está en el piloto de negocios.', DETAIL = 'business_not_in_pilot';
  END IF;

  v_available := public._business_wallet(v_ride.corporate_account_id, 'corporate_cash');
  v_reserved  := public._business_wallet(v_ride.corporate_account_id, 'business_hold');
  PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_reserved) ORDER BY w.id FOR UPDATE;
  SELECT * INTO v_wallet FROM public.wallet_accounts w WHERE w.id = v_available;
  IF v_wallet.balance < p_amount_cup THEN
    -- No figures: whoever asks for a shipment may not see the balance.
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio no tiene saldo para este envío. Avísale a su administrador.', DETAIL = 'business_insufficient_funds';
  END IF;

  -- The dollars behind these CUP, counted as the ledger counts any other spending.
  v_unbacked := LEAST(COALESCE(v_wallet.unbacked_cup, 0), p_amount_cup);
  v_rate := public.get_current_exchange_rate();
  IF v_rate IS NULL OR v_rate <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay una tasa del dólar. Vuelve a intentarlo más tarde.', DETAIL = 'fx_unavailable';
  END IF;
  v_anchor := LEAST(COALESCE(v_wallet.anchor_usd_cents, 0), (p_amount_cup - v_unbacked) / v_rate * 100);

  -- One per ride: the primary key refuses a second one and undoes the whole booking.
  INSERT INTO public.business_holds (ride_id, corporate_account_id, amount_cup, anchor_usd_cents, unbacked_cup)
  VALUES (p_ride_id, v_ride.corporate_account_id, p_amount_cup, v_anchor, v_unbacked);
  PERFORM public._business_hold_move('transfer_out', 'business_hold', p_ride_id, 'Reserva de un envío',
    v_available, v_reserved, p_amount_cup, -v_anchor, -v_unbacked);
END;
$function$;

-- Was the parcel ever with the driver? 00753 clears pickup_at only before pickup.
CREATE OR REPLACE FUNCTION public._business_ride_picked_up(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT p_ride.pickup_at IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.ride_transitions t
     WHERE t.ride_id = p_ride.id AND t.to_status IN ('in_progress', 'arrived_at_destination', 'completed'));
$function$;

-- 2. Give it back. ---------------------------------------------------------------------
-- released, or why not: no_hold, already_released, not_canceled, picked_up.
-- A cancellation of several rides at once, or the cron job, locks the accounts of several businesses
-- in the order of the rides. If it waited for one while it holds another, it could deadlock with the
-- nightly job, and then no wallet is revalued that night. So app.business_hold_tried marks the
-- transaction: only its first release waits, 0.5 s at most, and the next ones take the accounts at
-- once or leave them to the cron job.
CREATE OR REPLACE FUNCTION public._business_hold_release(p_ride_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  v_ride      public.rides;
  v_hold      public.business_holds;
  v_available uuid;
  v_reserved  uuid;
BEGIN
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR NO KEY UPDATE;
  SELECT * INTO v_hold FROM public.business_holds h WHERE h.ride_id = p_ride_id FOR UPDATE;
  IF v_hold.ride_id IS NULL THEN
    RETURN 'no_hold';
  ELSIF v_hold.status <> 'active' THEN
    RETURN 'already_' || v_hold.status;
  ELSIF v_ride.status <> 'canceled' THEN
    RETURN 'not_canceled';
  ELSIF public._business_ride_picked_up(v_ride) THEN
    RETURN 'picked_up';
  END IF;

  v_available := public._business_wallet(v_hold.corporate_account_id, 'corporate_cash');
  v_reserved  := public._business_wallet(v_hold.corporate_account_id, 'business_hold');
  IF current_setting('app.business_hold_tried', true) = '1' THEN
    PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_reserved) ORDER BY w.id FOR UPDATE NOWAIT;
  ELSE
    PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_reserved) ORDER BY w.id FOR UPDATE;
  END IF;
  PERFORM set_config('app.business_hold_tried', '1', true);
  PERFORM public._business_hold_move('transfer_in', 'business_hold_release', p_ride_id, 'Devolución de una reserva',
    v_available, v_reserved, -v_hold.amount_cup, v_hold.anchor_usd_cents, v_hold.unbacked_cup);
  UPDATE public.business_holds SET status = 'released', closed_at = now() WHERE ride_id = p_ride_id;
  RETURN 'released';
END;
$function$;

-- 3. Any cancellation, by anybody. -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_rides_business_hold_release()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = NEW.id AND h.status = 'active') THEN
    BEGIN
      PERFORM public._business_hold_release(NEW.id);
    EXCEPTION WHEN OTHERS THEN
      -- The person canceled: that stands. The hold stays active and the cron job tries again.
      PERFORM set_config('app.business_hold_tried', '1', true);  -- the error undid the one of the release
      PERFORM public.log_rpc_attempt('business_hold_release', auth.uid(), NEW.id, 'failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', left(SQLERRM, 300)));
    END;
  END IF;
  RETURN NULL;
END;
$function$;

-- zz_: the last of the ride's AFTER triggers. Before it, trg_redispatch_searching_on_ride_freed (00388)
-- would dispatch, and lock, other rides with the accounts of this business in hand.
CREATE OR REPLACE TRIGGER zz_rides_business_hold_release
  AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (NEW.status = 'canceled' AND OLD.status IS DISTINCT FROM 'canceled')
  EXECUTE FUNCTION public.tg_rides_business_hold_release();

-- What the trigger could not release. A run that releases something keeps it; one that finds holds
-- to release and releases none fails, for check_cron_sql_failures (00648 does the same).
CREATE OR REPLACE FUNCTION public.release_canceled_business_holds()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride     uuid;
  v_released integer := 0;
  v_failed   integer := 0;
  v_error    text;
BEGIN
  FOR v_ride IN
    SELECT h.ride_id FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id
     WHERE h.status = 'active' AND r.status = 'canceled' AND NOT public._business_ride_picked_up(r)
     ORDER BY h.opened_at, h.ride_id
  LOOP
    BEGIN
      IF public._business_hold_release(v_ride) = 'released' THEN
        v_released := v_released + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      PERFORM set_config('app.business_hold_tried', '1', true);  -- the error undid the one of the release
      v_error := format('ride %s: %s %s', v_ride, SQLSTATE, SQLERRM);
      PERFORM public.log_rpc_attempt('business_hold_release', NULL, v_ride, 'failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', left(SQLERRM, 300), 'retry', true));
    END;
  END LOOP;
  IF v_failed > 0 AND v_released = 0 THEN
    RAISE EXCEPTION 'release_canceled_business_holds: % hold(s) could not be released; last: %', v_failed, v_error;
  END IF;
  RETURN v_released;
END;
$function$;

-- Pure SQL: no cron_http_post for the job itself.
SELECT cron.unschedule('release-business-holds') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'release-business-holds');
SELECT cron.schedule('release-business-holds', '4-59/5 * * * *', 'SELECT public.release_canceled_business_holds();');

-- Who may call what: nobody but the server. ------------------------------------------------
REVOKE ALL ON FUNCTION public._business_hold_move(public.ledger_entry_type, text, uuid, text, uuid, uuid, integer, numeric, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._business_hold_open(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._business_ride_picked_up(public.rides) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._business_hold_release(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_rides_business_hold_release() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_canceled_business_holds() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._business_hold_open(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public._business_ride_picked_up(public.rides) TO service_role;
GRANT EXECUTE ON FUNCTION public._business_hold_release(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_canceled_business_holds() TO service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public._business_hold_move(public.ledger_entry_type,text,uuid,text,uuid,uuid,integer,numeric,integer)',
    'public._business_hold_open(uuid,integer)', 'public._business_ride_picked_up(public.rides)',
    'public._business_hold_release(uuid)', 'public.tg_rides_business_hold_release()',
    'public.release_canceled_business_holds()']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- 4. The other companies of the same creator. -----------------------------------------------
DO $patch$
DECLARE
  c_old constant text := '93ad95e3313fd4eb17afcb2accd919f5';  -- 00840
  c_new constant text := '97fdd6c3a11b9d985a8635b812895eac';
  v_at  text := $a$  WHERE ca.created_by = v_creator
$a$;
  v_add text := $b$    AND NOT EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = r.id)  -- 00847
$b$;
  v_md5 text;
  v_def text;
BEGIN
  v_at  := replace(v_at, chr(13), '');
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure;
  IF v_md5 = c_old THEN
    v_def := pg_get_functiondef('public.tg_rides_validate_corporate()'::regprocedure);
    IF (length(v_def) - length(replace(v_def, v_at, ''))) / length(v_at) <> 1 THEN
      RAISE EXCEPTION '00847: the patched segment is not exactly once in tg_rides_validate_corporate';
    END IF;
    EXECUTE replace(v_def, v_at, v_at || replace(v_add, chr(13), ''));
  ELSIF v_md5 <> c_new THEN
    RAISE EXCEPTION '00847: tg_rides_validate_corporate has an unknown body (md5 %): re-read it from prod and redo the patch', v_md5;
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00847: the patched body of tg_rides_validate_corporate has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- Assert the end state. ----------------------------------------------------------------------
DO $check$
DECLARE
  v_role text;
  v_priv text;
  v_fn   text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_role, 'public.business_holds', v_priv) THEN
        RAISE EXCEPTION '00847: % has % on business_holds', v_role, v_priv;
      END IF;
    END LOOP;
    FOREACH v_fn IN ARRAY ARRAY['_business_hold_open(uuid,integer)', '_business_hold_release(uuid)',
        '_business_ride_picked_up(public.rides)', 'release_canceled_business_holds()',
        '_business_hold_move(public.ledger_entry_type,text,uuid,text,uuid,uuid,integer,numeric,integer)'] LOOP
      IF has_function_privilege(v_role, 'public.' || v_fn, 'EXECUTE') THEN
        RAISE EXCEPTION '00847: % can call %', v_role, v_fn;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_holds'::regclass) THEN
    RAISE EXCEPTION '00847: business_holds has no RLS';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass
                   AND tgname = 'zz_rides_business_hold_release' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00847: the trigger that releases a canceled shipment is missing';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'release-business-holds' AND active) <> 1 THEN
    RAISE EXCEPTION '00847: the job release-business-holds is not scheduled once';
  END IF;
END
$check$;

RESET lock_timeout;
