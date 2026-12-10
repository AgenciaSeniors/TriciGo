-- 00736: the page a card payment comes back to can read what happened with it (TG-133, D33).
--
-- /app/client/wallet, /app/driver/wallet and /recargar are opened by the provider's redirect with
-- ?intent=<payment_intents.id>, usually in a browser with no TriciGo session (the app's browser, or
-- a relative abroad who has no account). pi_own_select only lets the owner read the row, so those
-- pages could not know the result and said "the balance is already credited" to everyone.
--
-- get_recharge_result(p_intent_id) answers one word, and nothing else of the row:
--   credited     the wallet was credited (completed)
--   confirming   declined less than 15 minutes ago: the paid notice can still come
--   declined     declined more than 15 minutes ago (failed)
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
-- one (process-netopia-webhook). It happened in production on 2026-05-23, 20 seconds apart, the only
-- case on record. So a recent decline is not a result yet: a page that said "not charged, try again"
-- would invite a second charge. The 15 minutes are 45 times that gap. They are counted here, with
-- the server's clock, from updated_at, which the webhook sets with the decline, so every page says
-- the same. The pages keep asking after a decline: a paid notice that comes later still shows.

CREATE OR REPLACE FUNCTION public.get_recharge_result(p_intent_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $fn$
  SELECT CASE
           WHEN pi.status = 'completed' THEN 'credited'
           WHEN pi.status = 'failed' AND coalesce(pi.updated_at, pi.created_at) > now() - interval '15 minutes' THEN 'confirming'
           WHEN pi.status = 'failed' THEN 'declined'
           WHEN pi.status = 'expired' THEN 'unconfirmed'
           WHEN pi.status = 'refunded' THEN 'refunded'
           ELSE 'processing'
         END
  FROM public.payment_intents pi
  WHERE pi.id = p_intent_id
    AND coalesce(pi.intent_type, 'recharge') = 'recharge';
$fn$;

COMMENT ON FUNCTION public.get_recharge_result(uuid) IS
  '00736 (TG-133): credited, confirming (declined under 15 minutes ago), declined, unconfirmed, refunded or processing for one wallet recharge, by its random id. Open to anon on purpose (the provider sends the payer back without a session); returns nothing else of the row.';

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
END
$check$;
