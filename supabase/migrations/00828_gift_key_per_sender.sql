-- ============================================================
-- 00828: the retry key of a gift belongs to its sender
-- ============================================================
--
-- WHY
--   00518 lets the app send a key with a gift, so that a retry after a lost answer returns the gift
--   that was already made. The key was looked up without asking whose gift it was, so two senders
--   with the same key shared one gift. A retry key only means something to the person who retries.
--
-- WHAT
--   1. send_gift stores and looks up 'gift:<sender>:<key>'. What the app sees does not change: the
--      same key from the same sender returns the same gift. The 10-second rule of 00351 (which also
--      runs when a key finds nothing) and the random 'gift:<uuid>' without a key stay as they were.
--      A gift made before this migration has the bare key. A retry of it is still that gift: the
--      bare form is also looked up. In both forms the match has to be an original gift of this
--      sender (not a reversal, not a gift from the platform).
--      The key is looked up again once the sender's wallet is locked: a retry that waited there for
--      the first call finds the gift that call made, also when the first call ran on the old body.
--   2. recharge_driver_quota (admins only, no screen uses it), the same:
--      'quota_recharge:<driver>:<key>', and the bare form only for a recharge of that same driver.
--
-- MONEY: no amount, wallet, limit or message changes, and no stored row is touched.
--
-- APPS: nothing to release. walletService.sendGift sends the same arguments before and after.
--
-- Patched from the live bodies (pg_get_functiondef, read on 2026-12-24), each behind its md5: a body
-- that changed since then stops the migration, whole. A later migration that redefines either
-- function starts from these bodies and keeps the lines marked 00828.
--
-- IDEMPOTENT. LOCKS: no table. Grants unchanged.
-- ROLLBACK: patch the lines marked 00828 back. Keys stored meanwhile keep the new form, so a retry
-- that crosses the rollback is not recognised; do that at a quiet time too.
-- Rehearsal: supabase/tests/00828/run.sh
-- ============================================================

CREATE OR REPLACE FUNCTION pg_temp.m00828_patch(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                               VARIADIC p_edits text[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_md5 text;
  v_def text;
  v_old text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00828: % has an unknown body (md5 %)', p_fn, v_md5;
  END IF;
  v_def := pg_get_functiondef(p_fn);
  -- p_edits: text to find, text to put, and so on. A copy pasted from Windows carries chr(13).
  FOR i IN 1 .. array_length(p_edits, 1) BY 2 LOOP
    v_old := replace(p_edits[i], chr(13), '');
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00828: % does not have patched text % exactly once', p_fn, (i + 1) / 2;
    END IF;
    v_def := replace(v_def, v_old, replace(p_edits[i + 1], chr(13), ''));
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00828: % came out with md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
END
$function$;

DO $patch$
BEGIN
  PERFORM pg_temp.m00828_patch('public.send_gift(uuid,uuid,integer,text,public.wallet_account_type,text)',
    '85c4972a325aabb56af981f5b82b5d5f', '48ee28b29ab142c705e61e30d6c4575c',
    $o1$    WHERE lt.idempotency_key = p_idempotency_key
$o1$,
    $n1$    -- 00828: the key belongs to its sender. The bare key is a gift made before 00828.
    WHERE lt.idempotency_key IN ('gift:' || p_from_user_id::TEXT || ':' || p_idempotency_key, p_idempotency_key)
      AND wt.from_user_id = p_from_user_id
      AND wt.kind = 'gift'
      AND wt.reversal_of IS NULL
$n1$,
    $o3$    WHERE user_id = p_from_user_id AND account_type = v_from_type FOR UPDATE;
$o3$,
    $n3$    WHERE user_id = p_from_user_id AND account_type = v_from_type FOR UPDATE;

  -- 00828: again, now that the wallet is locked: the first call of this gift may have committed
  -- while this one waited for it.
  IF p_idempotency_key IS NOT NULL THEN
    SELECT wt.id INTO v_dup
    FROM wallet_transfers wt
    JOIN ledger_transactions lt ON lt.id = wt.transaction_id
    WHERE lt.idempotency_key IN ('gift:' || p_from_user_id::TEXT || ':' || p_idempotency_key, p_idempotency_key)
      AND wt.from_user_id = p_from_user_id
      AND wt.kind = 'gift'
      AND wt.reversal_of IS NULL
    LIMIT 1;
    IF v_dup IS NOT NULL THEN
      RETURN v_dup;
    END IF;
  END IF;

$n3$,
    $o2$    COALESCE(p_idempotency_key, 'gift:' || gen_random_uuid()::TEXT), 'transfer_out', 'posted', 'wallet_transfer',
$o2$,
    $n2$    -- 00828: 'gift:<sender>:<key>', or a random one without a key.
    COALESCE('gift:' || p_from_user_id::TEXT || ':' || p_idempotency_key, 'gift:' || gen_random_uuid()::TEXT),
    'transfer_out', 'posted', 'wallet_transfer',
$n2$);

  PERFORM pg_temp.m00828_patch('public.recharge_driver_quota(uuid,integer,text)',
    '2b181f7278ffb260db46b5e53a32b1d1', '266777d7eba2aa4441428411106abf1f',
    $o1$  v_idem_key := COALESCE(p_idempotency_key, 'quota_recharge_' || gen_random_uuid()::TEXT);
$o1$,
    $n1$  -- 00828: the key belongs to the driver of the recharge.
  v_idem_key := COALESCE('quota_recharge:' || p_driver_user_id::TEXT || ':' || p_idempotency_key,
                         'quota_recharge_' || gen_random_uuid()::TEXT);
$n1$,
    $o2$  SELECT id INTO v_tx_id FROM ledger_transactions WHERE idempotency_key = v_idem_key;
$o2$,
    $n2$  -- 00828: the bare key is a recharge of this driver made before 00828.
  SELECT id INTO v_tx_id FROM ledger_transactions
  WHERE idempotency_key = v_idem_key
     OR (idempotency_key = p_idempotency_key AND type = 'quota_recharge' AND created_by = p_driver_user_id)
  LIMIT 1;
$n2$);
END
$patch$;

COMMENT ON FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) IS
  'Closed-loop P2P gift. Pass p_idempotency_key (00518) so a retry after a timeout returns the same gift instead of debiting twice. The key belongs to its sender: it is stored as gift:<sender>:<key> (00828). The 10-second (from, to, amount) heuristic of older builds still runs when the key finds nothing.';

-- ── Checks: abort the whole migration if anything did not land ──
DO $check$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(e.fn || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('public.send_gift(uuid,uuid,integer,text,public.wallet_account_type,text)', '48ee28b29ab142c705e61e30d6c4575c'),
    ('public.recharge_driver_quota(uuid,integer,text)',                          '266777d7eba2aa4441428411106abf1f')
  ) AS e(fn, want)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.fn)
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want
     OR NOT p.prosecdef
     OR array_to_string(p.proconfig, ',') IS DISTINCT FROM 'search_path=public, pg_catalog';
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00828 check: unexpected function: %', v_bad;
  END IF;

  -- One signature of each.
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_bad
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('send_gift', 'recharge_driver_quota')
    AND p.oid NOT IN ('public.send_gift(uuid,uuid,integer,text,public.wallet_account_type,text)'::regprocedure,
                      'public.recharge_driver_quota(uuid,integer,text)'::regprocedure);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00828 check: another signature exists: %', v_bad;
  END IF;

  SELECT string_agg(f.fn, ', ') INTO v_bad
  FROM (VALUES
    ('public.send_gift(uuid,uuid,integer,text,public.wallet_account_type,text)'),
    ('public.recharge_driver_quota(uuid,integer,text)')
  ) AS f(fn)
  WHERE has_function_privilege('anon', f.fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', f.fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', f.fn, 'EXECUTE');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00828 check: wrong grants: %', v_bad;
  END IF;
END
$check$;
