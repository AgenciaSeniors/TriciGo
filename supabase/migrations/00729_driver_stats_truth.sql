-- 00729_driver_stats_truth.sql
--
-- TG-97: the driver's Earnings and Credit tabs show numbers that do not match the database.
-- Two of the causes are on the server.
--
-- 1. get_my_wallet_transactions: the movements of one of the caller's own wallets.
--
--    The wallet lists read ledger_transactions straight through PostgREST, and its read policy
--    lt_select is created_by = auth.uid() OR is_admin(). A transaction someone else created never
--    shows, although it moved the caller's money: the driver approval bonus (created by whoever
--    approved, 00691), a gift received (created by the sender, QA R9-09), an admin adjustment, a
--    dispute refund, the daily FX revaluation (created by the platform). get_wallet_summary
--    (SECURITY DEFINER) sums every entry, so "Total ganado" counted the 5,000 CUP bonus that the
--    list never showed.
--
--    Widening lt_select would show those rows whole, and some carry what is not the owner's to
--    see: admin_adjust_wallet puts the admin's free-text reason in description and the admin's id
--    in reference_id and created_by (00468); send_gift puts the sender's wallet id and how much of
--    the gift was promo money in metadata (00468). So lt_select does not change, and this function
--    returns, for one wallet of the caller, every transaction with an entry on it:
--      * the caller's entries on that wallet only (account_id, amount), as the lists already read
--        them (ledger_entries!inner(account_id, amount) filtered by account_id);
--      * a row the caller created, whole, as lt_select already shows it;
--      * a row someone else created: type, status, reference_type, created_at, only the "kind"
--        key of metadata (the lists classify gifts with it), and the description only when it is
--        a gift from another user (reference_type 'wallet_transfer', kind 'gift': the sender's
--        note is meant for the receiver). Not reference_id, created_by, idempotency_key, the rest
--        of metadata, nor any other description: decided by the row, never by the creator's role
--        today, which changes when someone leaves the team or deletes the account.
--    It refuses a wallet that is not the caller's (42501). Newest first, 20 by default, at most
--    1000 per call (the CSV export asks for 1000). It picks the page first and reads the entries
--    of those transactions only.
--
-- 2. get_driver_performance_trend counts only the trips the driver canceled himself.
--
--    Its canceled series counted every canceled ride the driver had, whoever canceled it: the
--    rider, an admin or the system. rides.canceled_by is the users.id of whoever canceled
--    (cancel_ride 00373, admin_cancel_ride 00485; NULL when the system did). It now counts his own
--    only, and not the ones cancel_ride exempts from reputation (00486: no_show, passenger_gone,
--    breakdown, safety, emergency, and the old app's free-text 'passenger_no_show'). Both 30-day
--    sparklines of /profile/performance that read it change: cancellation
--    (canceled / (completed + canceled)) and acceptance (accepted / (accepted + canceled)). The
--    app's snapshot (driverService.getDriverStats) counts the same way. Patched in place from the
--    live body (00701), one guarded replacement, like 00701.
--
-- Idempotent. A copy with Windows line ends installs the same bodies, without carriage returns.

SET LOCAL lock_timeout = '5s';

-- ── 1. get_my_wallet_transactions ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_my_wallet_transactions(
  p_account_id uuid,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  type text,
  status text,
  reference_type text,
  reference_id uuid,
  description text,
  metadata jsonb,
  created_by uuid,
  idempotency_key text,
  created_at timestamptz,
  ledger_entries jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Inicia sesión para ver tus movimientos.', DETAIL = 'wallet_txns_unauthenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.wallet_accounts wa WHERE wa.id = p_account_id AND wa.user_id = v_uid) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Esa billetera no es tuya.', DETAIL = 'wallet_txns_not_owner';
  END IF;

  RETURN QUERY
  WITH page AS (
    SELECT lt.id
      FROM public.ledger_transactions lt
     WHERE lt.id IN (SELECT le.transaction_id FROM public.ledger_entries le WHERE le.account_id = p_account_id)
     ORDER BY lt.created_at DESC, lt.id DESC
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 1000)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT lt.id,
         lt.type::text,
         lt.status::text,
         lt.reference_type,
         CASE WHEN lt.created_by = v_uid THEN lt.reference_id END,
         CASE WHEN lt.created_by = v_uid THEN lt.description
              WHEN lt.reference_type = 'wallet_transfer' AND lt.metadata ->> 'kind' = 'gift' THEN lt.description
              ELSE '' END,
         CASE WHEN lt.created_by = v_uid THEN lt.metadata
              ELSE NULLIF(jsonb_strip_nulls(jsonb_build_object('kind', lt.metadata -> 'kind')), '{}'::jsonb) END,
         CASE WHEN lt.created_by = v_uid THEN lt.created_by END,
         CASE WHEN lt.created_by = v_uid THEN lt.idempotency_key END,
         lt.created_at,
         (SELECT jsonb_agg(jsonb_build_object('account_id', le.account_id, 'amount', le.amount) ORDER BY le.id)
            FROM public.ledger_entries le
           WHERE le.transaction_id = lt.id AND le.account_id = p_account_id)
    FROM page
    JOIN public.ledger_transactions lt ON lt.id = page.id
   ORDER BY lt.created_at DESC, lt.id DESC;
END
$function$;

-- A copy pasted with Windows line ends stores carriage returns in the body: recreate it without.
DO $crlf$
DECLARE
  c_fn constant regprocedure := 'public.get_my_wallet_transactions(uuid, integer, integer)'::regprocedure;
BEGIN
  IF position(chr(13) IN (SELECT prosrc FROM pg_proc WHERE oid = c_fn)) > 0 THEN
    EXECUTE replace(pg_get_functiondef(c_fn), chr(13), '');
  END IF;
END
$crlf$;

REVOKE ALL ON FUNCTION public.get_my_wallet_transactions(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_wallet_transactions(uuid, integer, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.get_my_wallet_transactions(uuid, integer, integer) IS
  '00729 (TG-97): every ledger transaction with an entry on one of the caller''s own wallets, newest '
  'first, with only the caller''s entries. Rows created by someone else come without reference_id, '
  'created_by, idempotency_key, metadata other than "kind", and description (a gift note excepted).';

-- ── 2. get_driver_performance_trend: only his own cancellations ──────────────────────────────

DO $patch$
DECLARE
  c_fn       constant regprocedure := 'public.get_driver_performance_trend(uuid, integer)'::regprocedure;
  c_old_md5  constant text := '49532a71c2fa81ccef69792862ece4be';
  c_new_md5  constant text := '6f70adac7a7a2f2f2d2def117bef23d3';
  c_new_len  constant integer := 2603;
  v_from     text := replace($from$        AND status = 'canceled'
$from$, chr(13), '');
  v_to       text := replace($to$        AND status = 'canceled'
        -- 00729: only the trips this driver canceled himself (canceled_by is the users.id of whoever canceled),
        -- and not the ones cancel_ride exempts from reputation (00486).
        AND canceled_by = (SELECT dp.user_id FROM driver_profiles dp WHERE dp.id = p_driver_id)
        AND COALESCE(cancellation_reason_code, '') <> ALL (ARRAY['no_show', 'passenger_gone', 'breakdown', 'safety', 'emergency'])
        AND COALESCE(cancellation_reason, '') <> ALL (ARRAY['no_show', 'passenger_no_show', 'passenger_gone', 'breakdown', 'safety', 'emergency'])
$to$, chr(13), '');
  v_md5      text;
  v_src      text;
  v_def      text;
  v_len      integer;
  v_before   text;
  v_after    text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    IF v_md5 IS DISTINCT FROM c_old_md5 THEN
      RAISE EXCEPTION '00729: % has an unknown body (md5 %), expected % (00701)', c_fn, v_md5, c_old_md5;
    END IF;
    IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
      RAISE EXCEPTION '00729: % does not contain the text to replace exactly once', c_fn;
    END IF;
    v_def := pg_get_functiondef(c_fn);
    IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
      RAISE EXCEPTION '00729: the definition of % does not contain the text exactly once', c_fn;
    END IF;
    SELECT concat_ws('|', pg_get_userbyid(proowner), proacl::text, proconfig::text, prosecdef, provolatile, lanname)
      INTO v_before FROM pg_proc JOIN pg_language l ON l.oid = prolang WHERE pg_proc.oid = c_fn;
    EXECUTE replace(v_def, v_from, v_to);
    SELECT concat_ws('|', pg_get_userbyid(proowner), proacl::text, proconfig::text, prosecdef, provolatile, lanname)
      INTO v_after FROM pg_proc JOIN pg_language l ON l.oid = prolang WHERE pg_proc.oid = c_fn;
    IF v_after IS DISTINCT FROM v_before THEN
      RAISE EXCEPTION '00729: % changed more than its body: % -> %', c_fn, v_before, v_after;
    END IF;
  END IF;

  SELECT md5(prosrc), length(prosrc) INTO v_md5, v_len FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 OR v_len IS DISTINCT FROM c_new_len THEN
    RAISE EXCEPTION '00729 check: % is %/% instead of %/%', c_fn, v_md5, v_len, c_new_md5, c_new_len;
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = c_fn) THEN
    RAISE EXCEPTION '00729 check: % must stay SECURITY INVOKER', c_fn;
  END IF;
END
$patch$;

-- ── 3. Checks ─────────────────────────────────────────────────────────────────────────────────

DO $check$
DECLARE
  c_fn  constant regprocedure := 'public.get_my_wallet_transactions(uuid, integer, integer)'::regprocedure;
  c_md5 constant text := 'f7f125d8c7650cc8212c0ea21b96e3d9';
  v_md5 text;
  v_def boolean;
  v_cfg text;
BEGIN
  SELECT md5(prosrc), prosecdef, array_to_string(proconfig, ',') INTO v_md5, v_def, v_cfg FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_md5 THEN
    RAISE EXCEPTION '00729 check: % has md5 %, expected %', c_fn, v_md5, c_md5;
  END IF;
  IF NOT v_def THEN
    RAISE EXCEPTION '00729 check: % must be SECURITY DEFINER', c_fn;
  END IF;
  IF v_cfg IS DISTINCT FROM 'search_path=public, pg_temp' THEN
    RAISE EXCEPTION '00729 check: % has search_path %', c_fn, v_cfg;
  END IF;
  IF has_function_privilege('anon', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00729 check: anon can run %', c_fn;
  END IF;
  IF NOT has_function_privilege('authenticated', c_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00729 check: authenticated and service_role must run %', c_fn;
  END IF;
END
$check$;
