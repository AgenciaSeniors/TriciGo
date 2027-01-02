-- 00736: the page a card payment comes back to can read what happened with it (TG-133, D33).
--
-- /app/client/wallet, /app/driver/wallet and /recargar are opened by the provider's redirect with
-- ?intent=<payment_intents.id>, usually in a browser with no TriciGo session (the app's browser, or
-- a relative abroad who has no account). pi_own_select only lets the owner read the row, so those
-- pages could not know the result and said "the balance is already credited" to everyone.
--
-- get_recharge_result(p_intent_id) answers one word, and nothing else of the row:
--   credited     the wallet was credited (completed)
--   confirming   declined (failed), and NETOPIA has not said that it ended: the paid notice can still come
--   canceled     a notice that failed it, and NETOPIA said 4 (canceled): the payer canceled it
--   declined     declined, and NETOPIA said that it ended without a charge (23)
--   closed       no decline recorded, and NETOPIA said that it ended without a charge
--   unconfirmed  no notice in 24 hours (expired by expire-stale-payment-intents)
--   refunded     it was credited and then refunded
--   processing   anything else: no confirmation yet
-- NULL when there is no wallet recharge with that id.
--
-- It is open to anon on purpose. The id is a random uuid (gen_random_uuid, 122 bits) that only the
-- payer's browser, the provider and the owner have, so it works as the key to its own result, and
-- the answer names no person, amount, card, phone or date. It never writes. A ride payment
-- (intent_type other than recharge) is not answered.
--
-- A failed intent can still become completed: NETOPIA may send a declined notice and then the paid
-- one, and process-netopia-webhook credits it however late it comes. It happened in production on
-- 2026-05-23, 20 seconds apart, the only case on record. So time never turns a decline into a result:
-- a page that said "declined, try again" could invite a second charge. 'canceled', 'declined' and 'closed', the
-- answers after which a page offers to pay again, need NETOPIA to have said that the payment ended
-- without a charge (status 4 or 23). check-netopia-payment asks it, and writes provider_closed_*.
--
-- Both switches start off:
--   netopia_close_enabled      check-netopia-payment may ask NETOPIA to close a declined payment
--                              (POST /operation/expire), which we have never used;
--   netopia_retry_unprocessed  status 1 (created, not processed) is also enough to pay again, when no
--                              decline was recorded.
-- Plan: docs/superpowers/plans/2026-12-10-recharge-retry-after-decline.md

SET lock_timeout = '5s';

ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS provider_closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_closed_status smallint;

COMMENT ON COLUMN public.payment_intents.provider_closed_at IS
  '00736 (TG-133): when NETOPIA answered that this payment ended without a charge. Written only by check-netopia-payment.';

DO $constraint$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.payment_intents'::regclass AND conname = 'payment_intents_provider_closed_check') THEN
    ALTER TABLE public.payment_intents ADD CONSTRAINT payment_intents_provider_closed_check CHECK (
      (provider_closed_at IS NULL AND provider_closed_status IS NULL)
      OR (provider_closed_at IS NOT NULL AND provider_closed_status IS NOT NULL AND provider_closed_status IN (4, 23)));
  END IF;
END
$constraint$;

INSERT INTO public.platform_config (key, value)
VALUES ('netopia_close_enabled', 'false'::jsonb), ('netopia_retry_unprocessed', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_recharge_result(p_intent_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
  SELECT CASE
           WHEN pi.status = 'completed' THEN 'credited'
           WHEN pi.status = 'refunded' THEN 'refunded'
           WHEN pi.status = 'failed' AND pi.provider_closed_status = 4 THEN 'canceled'
           WHEN pi.status = 'failed' AND pi.provider_closed_at IS NOT NULL THEN 'declined'
           WHEN pi.status = 'failed' THEN 'confirming'
           WHEN pi.status IN ('created', 'pending', 'expired') AND pi.provider_closed_at IS NOT NULL THEN 'closed'
           WHEN pi.status = 'expired' THEN 'unconfirmed'
           ELSE 'processing'
         END
  FROM public.payment_intents pi
  WHERE pi.id = p_intent_id
    AND coalesce(pi.intent_type, 'recharge') = 'recharge';
$fn$;

COMMENT ON FUNCTION public.get_recharge_result(uuid) IS
  '00736 (TG-133): credited, refunded, confirming (declined, NETOPIA has not said it ended), canceled (it ended in 4, canceled), declined (it ended), closed (no decline, it ended), unconfirmed (expired without a notice) or processing for one wallet recharge, by its random id. Open to anon on purpose (the provider sends the payer back without a session); returns nothing else of the row.';

REVOKE ALL ON FUNCTION public.get_recharge_result(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_recharge_result(uuid) TO anon, authenticated, service_role;

-- The function must stay what this migration says: one text, read only, with its search_path; and
-- the table itself must stay closed to anon.
DO $check$
DECLARE
  v_oid oid := to_regprocedure('public.get_recharge_result(uuid)');
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00736: public.get_recharge_result(uuid) was not created';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'get_recharge_result') <> 1 THEN
    RAISE EXCEPTION '00736: there must be only one get_recharge_result';
  END IF;
  IF pg_get_function_result(v_oid) <> 'text' THEN
    RAISE EXCEPTION '00736: get_recharge_result returns %, expected one text', pg_get_function_result(v_oid);
  END IF;
  IF NOT (SELECT p.prosecdef AND p.provolatile = 's' FROM pg_proc p WHERE p.oid = v_oid) THEN
    RAISE EXCEPTION '00736: get_recharge_result must be SECURITY DEFINER and STABLE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p, unnest(p.proconfig) c
                 WHERE p.oid = v_oid AND c LIKE 'search_path=%') THEN
    RAISE EXCEPTION '00736: get_recharge_result must set its search_path';
  END IF;
  IF NOT has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION '00736: anon, authenticated and service_role must execute get_recharge_result';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.payment_intents'::regclass) THEN
    RAISE EXCEPTION '00736: payment_intents must keep row level security';
  END IF;
  IF has_table_privilege('anon', 'public.payment_intents', 'UPDATE') OR has_table_privilege('authenticated', 'public.payment_intents', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.payment_intents', 'provider_closed_at', 'UPDATE') THEN
    RAISE EXCEPTION '00736: only the server may say that a payment ended';
  END IF;
END
$check$;

RESET lock_timeout;
