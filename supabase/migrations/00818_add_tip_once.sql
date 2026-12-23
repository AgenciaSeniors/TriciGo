-- 00818: add_tip_once — a tip sent again with the same attempt id is charged once (TG-18).
--
-- Why. add_tip adds to the tip a ride already has: calling it twice is two tips. On a weak
-- connection the answer of a tip that was charged can get lost, the page says it failed, and the
-- person taps again: the wallet is charged a second time. The server had no way to know that both
-- calls were the same tip.
--
-- What.
--   - tips.attempt_id: the id the app gives to one attempt, unique per ride. NULL for the tips
--     before this migration and for the apps that still call add_tip.
--   - add_tip_once(ride, from_user, amount, attempt_id): the first call charges with add_tip, which
--     does not change, and writes the id on the tip in the same transaction, so an error leaves
--     neither. A repeat returns that same tip and charges nothing.
--       * Two calls at once: the second waits on the wallet row, the first lock add_tip takes, and
--         then reads the tip the first one committed. If the first one failed, the second charges.
--       * The same id with another amount: P0001, DETAIL tip_attempt_conflict, HINT the amount that
--         was charged. The person learns that the first tip went through and nothing else moves.
--       * A repeat counts only when the tip is in the ledger: tips has an INSERT policy for riders
--         (00295), and a row written that way never charged anything.
--   - Only a signed-in caller: EXECUTE for authenticated and service_role.
--
-- add_tip stays as it is, for the apps already installed. rideService.addTip calls add_tip_once and
-- falls back to add_tip while this migration is not applied (PGRST202), so either order works.
--
-- Lock: ADD COLUMN without a default and an index on a table of a few rows. It gives up after 2 s
-- instead of making the apps wait. Idempotent. No DROP, no DELETE, no data changed.
-- Rehearsal: supabase/tests/00818/run.sh.
-- Rollback: DROP FUNCTION public.add_tip_once(uuid, uuid, integer, uuid). Keep the column: it says
-- which attempts were already charged.

SET LOCAL lock_timeout = '2s';

ALTER TABLE public.tips ADD COLUMN IF NOT EXISTS attempt_id uuid;

COMMENT ON COLUMN public.tips.attempt_id IS
  '00818: id the app gives to one attempt to tip. add_tip_once charges an id once per ride. NULL: a tip sent with add_tip.';

-- Per ride and not per person: the ride never changes hands, while deleting an account moves
-- from_user_id to the anonymous user (00657).
CREATE UNIQUE INDEX IF NOT EXISTS tips_ride_attempt_key
  ON public.tips (ride_id, attempt_id) WHERE attempt_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.add_tip_once(
  p_ride_id uuid,
  p_from_user_id uuid,
  p_amount integer,
  p_attempt_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_tip    public.tips;
  v_tip_id uuid;
BEGIN
  IF auth.uid() IS NULL
     OR (auth.uid() IS DISTINCT FROM p_from_user_id AND NOT public.is_admin()) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Solo puedes dar propina desde tu propia billetera.',
      DETAIL  = 'tip_not_own_wallet';
  END IF;

  IF p_attempt_id IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'No pudimos enviar la propina. Vuelve a intentarlo.',
      DETAIL  = 'tip_attempt_missing';
  END IF;

  -- One tip at a time per wallet. It is the first row add_tip locks, so the order does not change.
  PERFORM 1
    FROM public.wallet_accounts w
   WHERE w.user_id = p_from_user_id
     AND w.account_type = 'customer_cash'
     FOR UPDATE;

  -- A new statement: it sees the tip that the call it waited for committed.
  SELECT t.* INTO v_tip
    FROM public.tips t
   WHERE t.ride_id = p_ride_id
     AND t.attempt_id = p_attempt_id
     AND t.from_user_id = p_from_user_id
     AND EXISTS (SELECT 1 FROM public.ledger_transactions l
                  WHERE l.idempotency_key = 'tip:' || t.id::text);

  IF FOUND THEN
    IF v_tip.amount IS DISTINCT FROM p_amount THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'Tu propina anterior ya se había enviado. No te cobramos otra.',
        DETAIL  = 'tip_attempt_conflict',
        HINT    = v_tip.amount::text;
    END IF;
    RETURN v_tip.id;
  END IF;

  v_tip_id := public.add_tip(p_ride_id, p_from_user_id, p_amount);

  UPDATE public.tips SET attempt_id = p_attempt_id WHERE id = v_tip_id;

  RETURN v_tip_id;
END;
$function$;

COMMENT ON FUNCTION public.add_tip_once(uuid, uuid, integer, uuid) IS
  '00818: add_tip charged at most once per attempt id and ride. A repeat returns the same tip; with another amount it raises tip_attempt_conflict and HINT carries the amount charged.';

REVOKE ALL ON FUNCTION public.add_tip_once(uuid, uuid, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_tip_once(uuid, uuid, integer, uuid) TO authenticated, service_role;

DO $check$
DECLARE
  v_fn regprocedure := 'public.add_tip_once(uuid,uuid,integer,uuid)'::regprocedure;
BEGIN
  IF to_regprocedure('public.add_tip(uuid,uuid,integer)') IS NULL THEN
    RAISE EXCEPTION '00818: public.add_tip(uuid,uuid,integer) does not exist';
  END IF;
  IF (SELECT position('''tricicoin''' IN prosrc) = 0 OR NOT prosecdef FROM pg_proc
       WHERE oid = 'public.add_tip(uuid,uuid,integer)'::regprocedure) THEN
    RAISE EXCEPTION '00818: public.add_tip is not the one that pays the live driver wallet (00386)';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00818: add_tip_once has the wrong grants';
  END IF;
  -- IF NOT EXISTS keeps an index of that name whatever it is.
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = to_regclass('public.tips_ride_attempt_key')
       AND i.indrelid = 'public.tips'::regclass
       AND i.indisunique AND i.indisvalid
       AND pg_get_indexdef(i.indexrelid) LIKE '%(ride_id, attempt_id) WHERE (attempt_id IS NOT NULL)'
  ) THEN
    RAISE EXCEPTION '00818: tips_ride_attempt_key is not the unique index of one attempt per ride';
  END IF;
END
$check$;
