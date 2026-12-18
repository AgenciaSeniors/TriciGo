-- 00778_wallet_history.sql
--
-- TG-122: the wallet history shows every movement of the caller's own wallet with its signed net,
-- filtered on the server, and the rider's month card counts completed rides.
--
-- Read only. No ledger, wallet, policy or table grant changes. Three new functions, all SECURITY
-- DEFINER with search_path pg_catalog, pg_temp, schema-qualified, and EXECUTE for authenticated
-- only (not PUBLIC, anon or service_role):
--
-- 1. get_my_wallet_movements(p_account_id, p_filter, p_limit, p_before_at, p_before_id,
--    p_gift_transfer_id): one row per ledger transaction with a NONZERO net on ONE of the caller's
--    personal wallets (customer_cash, tricicoin, and the historical driver_cash and driver_quota).
--    Starts from the caller's entries on that wallet, sums them per transaction (bigint), drops
--    zero nets before the limit, filters by an allowlisted group, pages by the strict tuple
--    (created_at, id) descending and returns at most p_limit rows (1 to 1000, the PostgREST
--    response cap max_rows), each with has_more = whether more rows follow, so a full page of
--    1000 still has a next page. Returns no user or peer account ids, names, balances, actor,
--    idempotency key, metadata or description, even for the creator. A ride id only when the
--    caller created the ride transaction (as 00729); a payment intent id only for a recharge the
--    caller created (never its refund, which carries the same id). A reference category from an
--    allowlist ('other' otherwise; 'wallet_account' is the FX revaluation, 00458). A gift note
--    only for a participant of that gift.
--    A wallet that is missing, someone else's, or not personal (driver_hold, corporate, platform)
--    is refused with the same 42501, for staff too.
--    Focus mode (p_gift_transfer_id, alone): the movement of one gift the caller RECEIVED, on
--    whichever of the caller's personal wallets it landed. A missing, unrelated or reversal id
--    returns nothing.
--
-- 2. get_my_wallet_history_accounts(): the caller's personal wallets to choose a history from:
--    customer_cash and tricicoin always, driver_cash and driver_quota only with entries (marked
--    historical). Never creates a wallet.
--
-- 3. get_my_month_ride_value(): the caller's completed rides as rider (completed, or completed and
--    later disputed) with completed_at inside the current calendar month of Cuba's official
--    clock (public.cuba_tz, 00670: UTC-4 while Cuba keeps summer time and tzdata does not;
--    half-open bounds from _cuba_month_bounds), counted once each whatever the payment method. total_fare_cup is the sum of
--    final_fare_cup, or NULL when any of those rides has no stored fare. It is the value of the
--    rides, not the caller's spending (shared, company-paid and cash rides count whole).
--
-- The kind classification (_wallet_movement_kind) and its filter groups (_wallet_movement_group)
-- are mirrored in packages/utils/src/walletMovements.ts; supabase/tests/00778/kinds.psv is read by
-- both test suites.
--
-- Idempotent. A copy with Windows line ends installs the same bodies, without carriage returns.

SET LOCAL lock_timeout = '5s';

-- ── 0. Classification helpers ────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public._wallet_movement_kind(p_type text, p_reference_type text, p_meta_kind text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE
    WHEN p_meta_kind = 'gift_reversal' THEN 'gift_reversal'
    WHEN p_meta_kind = 'gift' THEN 'gift'
    WHEN p_reference_type = 'tip' THEN 'tip'
    WHEN p_reference_type = 'cancellation_penalty' THEN 'penalty'
    WHEN p_type IN ('recharge', 'quota_recharge') THEN 'recharge'
    WHEN p_type IN ('ride_payment', 'ride_hold', 'ride_hold_release', 'redemption') THEN 'ride'
    WHEN p_type = 'commission' THEN 'commission'
    WHEN p_type = 'promo_credit' OR p_reference_type = 'referral' THEN 'bonus'
    WHEN p_type = 'insurance_premium' THEN 'insurance'
    WHEN p_type = 'refund' THEN 'refund'
    WHEN p_type = 'fx_revaluation' THEN 'fx'
    WHEN p_type IN ('adjustment', 'quota_purchase', 'quota_deduction') THEN 'adjustment'
    WHEN p_type IN ('transfer_in', 'transfer_out') THEN 'transfer'
    ELSE 'other'
  END
$function$;

CREATE OR REPLACE FUNCTION public._wallet_movement_group(p_kind text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE
    WHEN p_kind = 'ride' THEN 'rides'
    WHEN p_kind = 'recharge' THEN 'recharges'
    WHEN p_kind IN ('gift', 'gift_reversal') THEN 'gifts'
    WHEN p_kind = 'bonus' THEN 'bonuses'
    WHEN p_kind IN ('adjustment', 'fx') THEN 'adjustments'
    ELSE NULL
  END
$function$;

-- ── 1. get_my_wallet_movements ───────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_my_wallet_movements(
  p_account_id uuid DEFAULT NULL,
  p_filter text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_before_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_gift_transfer_id uuid DEFAULT NULL
)
RETURNS TABLE (
  account_id uuid,
  account_type text,
  transaction_id uuid,
  created_at timestamptz,
  txn_type text,
  txn_status text,
  reference_category text,
  kind text,
  net_amount bigint,
  leg_amounts bigint[],
  ride_id uuid,
  payment_intent_id uuid,
  gift_note text,
  gift_reversed boolean,
  has_more boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  c_personal constant text[] := ARRAY['customer_cash', 'tricicoin', 'driver_cash', 'driver_quota'];
  c_refs     constant text[] := ARRAY['ride', 'payment_intent', 'wallet_transfer', 'tip', 'referral',
                                      'cancellation_penalty', 'driver_approval_bonus', 'fx_revaluation',
                                      'wallet_account', 'admin_action', 'dispute', 'promotion'];
  v_uid      uuid := auth.uid();
  v_filter   text := COALESCE(p_filter, 'all');
  v_limit    integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 1000);
  v_focus    uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Inicia sesión para ver tus movimientos.', DETAIL = 'wallet_movements_unauthenticated';
  END IF;
  IF v_filter NOT IN ('all', 'rides', 'recharges', 'gifts', 'bonuses', 'adjustments') THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Ese filtro no existe.', DETAIL = 'wallet_movements_bad_filter';
  END IF;
  IF (p_before_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'La página pedida no es válida.', DETAIL = 'wallet_movements_bad_cursor';
  END IF;

  IF p_gift_transfer_id IS NOT NULL THEN
    IF p_account_id IS NOT NULL OR p_before_at IS NOT NULL OR v_filter <> 'all' THEN
      RAISE EXCEPTION USING ERRCODE = '22023',
        MESSAGE = 'La página pedida no es válida.', DETAIL = 'wallet_movements_focus_exclusive';
    END IF;
    SELECT wt.transaction_id INTO v_focus
      FROM public.wallet_transfers wt
     WHERE wt.id = p_gift_transfer_id AND wt.to_user_id = v_uid AND wt.kind = 'gift';
    IF v_focus IS NULL THEN
      RETURN;
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.wallet_accounts wa
     WHERE wa.id = p_account_id AND wa.user_id = v_uid AND wa.account_type::text = ANY (c_personal)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Esa billetera no es tuya.', DETAIL = 'wallet_movements_not_owner';
  END IF;

  RETURN QUERY
  WITH legs AS (
    SELECT le.account_id AS acct, wa.account_type::text AS acct_type, le.transaction_id AS txn,
           sum(le.amount) AS net, array_agg(le.amount::bigint ORDER BY le.id) AS amounts
      FROM public.ledger_entries le
      JOIN public.wallet_accounts wa ON wa.id = le.account_id
     WHERE v_focus IS NULL AND le.account_id = p_account_id
       AND wa.user_id = v_uid AND wa.account_type::text = ANY (c_personal)
     GROUP BY le.account_id, wa.account_type, le.transaction_id
    HAVING sum(le.amount) <> 0
    UNION ALL
    SELECT le.account_id, wa.account_type::text, le.transaction_id,
           sum(le.amount), array_agg(le.amount::bigint ORDER BY le.id)
      FROM public.ledger_entries le
      JOIN public.wallet_accounts wa ON wa.id = le.account_id
     WHERE v_focus IS NOT NULL AND le.transaction_id = v_focus
       AND wa.user_id = v_uid AND wa.account_type::text = ANY (c_personal)
     GROUP BY le.account_id, wa.account_type, le.transaction_id
    HAVING sum(le.amount) <> 0
  ), rows AS (
    SELECT l.acct, l.acct_type, l.net, l.amounts, lt.id AS txn_id, lt.created_at AS at, lt.type::text AS t,
           lt.status::text AS st, lt.reference_type AS ref, lt.reference_id AS ref_id, lt.created_by AS creator,
           public._wallet_movement_kind(lt.type::text, lt.reference_type, lt.metadata ->> 'kind') AS k
      FROM legs l
      JOIN public.ledger_transactions lt ON lt.id = l.txn
  ), page AS (
    SELECT r.*
      FROM rows r
     WHERE (v_filter = 'all' OR public._wallet_movement_group(r.k) = v_filter)
       AND (p_before_at IS NULL OR (r.at, r.txn_id) < (p_before_at, p_before_id))
     ORDER BY r.at DESC, r.txn_id DESC
     LIMIT v_limit + 1
  ), counted AS (
    SELECT pg.*, count(*) OVER () > v_limit AS more
      FROM page pg
     ORDER BY pg.at DESC, pg.txn_id DESC
     LIMIT v_limit
  )
  SELECT p.acct,
         p.acct_type,
         p.txn_id,
         p.at,
         p.t,
         p.st,
         CASE WHEN p.ref IS NULL THEN NULL WHEN p.ref = ANY (c_refs) THEN p.ref ELSE 'other' END,
         p.k,
         p.net,
         p.amounts,
         CASE WHEN p.creator = v_uid AND p.ref = 'ride' THEN p.ref_id END,
         CASE WHEN p.creator = v_uid AND p.ref = 'payment_intent' AND p.k = 'recharge' THEN p.ref_id END,
         g.note,
         g.reversed,
         p.more
    FROM counted p
    LEFT JOIN LATERAL (
      SELECT wt.note, wt.reversed_at IS NOT NULL AS reversed
        FROM public.wallet_transfers wt
       WHERE p.k = 'gift' AND p.ref = 'wallet_transfer'
         AND wt.transaction_id = p.txn_id AND wt.kind = 'gift'
         AND (wt.from_user_id = v_uid OR wt.to_user_id = v_uid)
       LIMIT 1
    ) g ON true
   ORDER BY p.at DESC, p.txn_id DESC;
END
$function$;

-- ── 2. get_my_wallet_history_accounts ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_my_wallet_history_accounts()
RETURNS TABLE (
  account_id uuid,
  account_type text,
  is_active boolean,
  is_historical boolean,
  has_history boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Inicia sesión para ver tus movimientos.', DETAIL = 'wallet_movements_unauthenticated';
  END IF;

  RETURN QUERY
  SELECT wa.id,
         wa.account_type::text,
         wa.is_active,
         wa.account_type::text IN ('driver_cash', 'driver_quota'),
         h.has_history
    FROM public.wallet_accounts wa
   CROSS JOIN LATERAL (
     SELECT EXISTS (SELECT 1 FROM public.ledger_entries le WHERE le.account_id = wa.id) AS has_history
   ) h
   WHERE wa.user_id = v_uid
     AND (wa.account_type::text IN ('customer_cash', 'tricicoin')
          OR (wa.account_type::text IN ('driver_cash', 'driver_quota') AND h.has_history))
   ORDER BY wa.account_type::text IN ('driver_cash', 'driver_quota'), wa.account_type::text, wa.id;
END
$function$;

-- ── 3. get_my_month_ride_value ───────────────────────────────────────────────────────────────

-- The calendar month of Cuba's official clock that holds p_at, as a half-open UTC interval
-- (public.cuba_tz, 00670): December 2026 is [2026-12-01 04:00Z, 2027-01-01 04:00Z), not the tzdata
-- 05:00Z, and November 2026 starts at 04:00Z (Cuba never fell back on 2026-11-01). A bound is the
-- earliest instant that reads as that local midnight on Cuba's clock, from the two zones cuba_tz
-- can return; reading the midnight in one fixed zone gets one side of 2026-11-01 05:00Z wrong.
CREATE OR REPLACE FUNCTION public._cuba_month_bounds(p_at timestamptz)
RETURNS TABLE (month_start timestamptz, month_end timestamptz)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  WITH m AS (
    SELECT date_trunc('month', p_at AT TIME ZONE public.cuba_tz(p_at)) AS s
  ), b AS (
    SELECT k, l.local_midnight,
           (SELECT min(c.at)
              FROM unnest(ARRAY['America/Santo_Domingo', 'America/Havana']) z(zone)
             CROSS JOIN LATERAL (SELECT l.local_midnight AT TIME ZONE z.zone AS at) c
             WHERE c.at AT TIME ZONE public.cuba_tz(c.at) = l.local_midnight) AS at
      FROM m
     CROSS JOIN LATERAL (VALUES (1, m.s), (2, m.s + interval '1 month')) l(k, local_midnight)
  )
  SELECT (SELECT b.at FROM b WHERE b.k = 1), (SELECT b.at FROM b WHERE b.k = 2)
$function$;

-- The month value of one rider at an instant (the body of get_my_month_ride_value, testable at any
-- date). Not callable by clients.
CREATE OR REPLACE FUNCTION public._month_ride_value(p_uid uuid, p_at timestamptz)
RETURNS TABLE (month_start timestamptz, ride_count integer, total_fare_cup bigint)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT b.month_start,
         count(DISTINCT r.id)::integer,
         CASE WHEN count(r.id) > 0 AND bool_and(r.final_fare_cup IS NOT NULL)
              THEN sum(r.final_fare_cup)::bigint END
    FROM public._cuba_month_bounds(p_at) b
    LEFT JOIN public.rides r
      ON r.customer_id = p_uid
     AND r.status::text IN ('completed', 'disputed')
     AND r.completed_at >= b.month_start
     AND r.completed_at < b.month_end
   GROUP BY b.month_start
$function$;

CREATE OR REPLACE FUNCTION public.get_my_month_ride_value()
RETURNS TABLE (
  month_start timestamptz,
  ride_count integer,
  total_fare_cup bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  v_uid   uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Inicia sesión para ver tus viajes.', DETAIL = 'month_rides_unauthenticated';
  END IF;

  RETURN QUERY
  SELECT v.month_start, v.ride_count, v.total_fare_cup
    FROM public._month_ride_value(v_uid, now()) v;
END
$function$;

-- A copy pasted with Windows line ends stores carriage returns in the bodies: recreate them without.
DO $crlf$
DECLARE
  v_fn regprocedure;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public._wallet_movement_kind(text, text, text)'::regprocedure,
    'public._wallet_movement_group(text)'::regprocedure,
    'public._cuba_month_bounds(timestamptz)'::regprocedure,
    'public._month_ride_value(uuid, timestamptz)'::regprocedure,
    'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)'::regprocedure,
    'public.get_my_wallet_history_accounts()'::regprocedure,
    'public.get_my_month_ride_value()'::regprocedure
  ] LOOP
    IF position(chr(13) IN (SELECT prosrc FROM pg_proc WHERE oid = v_fn)) > 0 THEN
      EXECUTE replace(pg_get_functiondef(v_fn), chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- ── 4. Grants ────────────────────────────────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION public._wallet_movement_kind(text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._wallet_movement_group(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._cuba_month_bounds(timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._month_ride_value(uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.get_my_wallet_history_accounts() FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.get_my_month_ride_value() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_wallet_history_accounts() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_month_ride_value() TO authenticated;

COMMENT ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) IS
  '00778 (TG-122): signed nonzero movements of one of the caller''s personal wallets, filtered and '
  'paged by (created_at, id), at most 1000 rows with has_more; or one received gift by transfer id. No peer ids, '
  'names, balances, metadata or descriptions.';
COMMENT ON FUNCTION public.get_my_wallet_history_accounts() IS
  '00778 (TG-122): the caller''s personal wallets with a history to show.';
COMMENT ON FUNCTION public.get_my_month_ride_value() IS
  '00778 (TG-122): the caller''s completed rides this Cuban calendar month (cuba_tz) and their stored fare value.';

-- ── 5. Checks ────────────────────────────────────────────────────────────────────────────────

DO $check$
DECLARE
  v_fn  regprocedure;
  v_def boolean;
  v_cfg text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)'::regprocedure,
    'public.get_my_wallet_history_accounts()'::regprocedure,
    'public.get_my_month_ride_value()'::regprocedure
  ] LOOP
    SELECT prosecdef, array_to_string(proconfig, ',') INTO v_def, v_cfg FROM pg_proc WHERE oid = v_fn;
    IF NOT v_def THEN
      RAISE EXCEPTION '00778 check: % must be SECURITY DEFINER', v_fn;
    END IF;
    IF v_cfg IS DISTINCT FROM 'search_path=pg_catalog, pg_temp' THEN
      RAISE EXCEPTION '00778 check: % has search_path %', v_fn, v_cfg;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00778 check: anon can run %', v_fn;
    END IF;
    IF has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00778 check: service_role can run %', v_fn;
    END IF;
    IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00778 check: authenticated must run %', v_fn;
    END IF;
    IF position(chr(13) IN (SELECT prosrc FROM pg_proc WHERE oid = v_fn)) > 0 THEN
      RAISE EXCEPTION '00778 check: % has carriage returns', v_fn;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY[
    'public._wallet_movement_kind(text, text, text)'::regprocedure,
    'public._wallet_movement_group(text)'::regprocedure,
    'public._cuba_month_bounds(timestamptz)'::regprocedure,
    'public._month_ride_value(uuid, timestamptz)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00778 check: a client can run %', v_fn;
    END IF;
  END LOOP;
END
$check$;
