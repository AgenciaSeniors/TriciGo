-- Live bodies for the rehearsal of 00864 (TG-500). Copied, not written: do not edit by hand.
-- ensure_wallet_account, _gift_wallet_type, admin_adjust_wallet and admin_send_gift: the capture of production of
-- 2026-10-26 (supabase/tests/00668/prod-objects.sql). tg_ledger_maintain_usd_anchor: production on 2026-10-08
-- (supabase/tests/00639/scaffold.sql). admin_refund_ride_commission: 00211 with the patch of 00421; it was not
-- captured from production. current_user_role and is_admin: supabase/tests/00592 and migration 00592.
-- _third_party_person_name: 00635.

CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS public.user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(
    (SELECT role FROM users WHERE id = auth.uid()),
    'customer'::user_role
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron, triggers without a user. None of
  -- them is an admin, and anon may not even call current_user_role().
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$function$;

CREATE OR REPLACE FUNCTION public._gift_wallet_type(p_user_id uuid)
 RETURNS public.wallet_account_type
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN u.role = 'driver' THEN 'tricicoin'::wallet_account_type
              ELSE 'customer_cash'::wallet_account_type END
  FROM users u WHERE u.id = p_user_id;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type public.wallet_account_type DEFAULT 'customer_cash'::public.wallet_account_type)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id  UUID;
  v_uid UUID;
  v_ctx TEXT;
BEGIN
  -- 00591: a DIRECT call (PostgREST RPC from a signed-in, non-admin user)
  -- may only create the caller's own spendable accounts. Internal callers
  -- (send_gift, complete_ride_and_pay, admin_send_gift, the referral and
  -- corporate triggers, ...) are PL/pgSQL functions, so for them PG_CONTEXT
  -- carries at least one more frame below this one; a direct call has
  -- exactly one frame and therefore no newline. Service-role/cron callers
  -- have auth.uid() IS NULL and admins are exempt.
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    GET DIAGNOSTICS v_ctx = PG_CONTEXT;
    IF position(E'\n' IN v_ctx) = 0 AND NOT is_admin() THEN
      IF p_user_id IS DISTINCT FROM v_uid
         OR p_type NOT IN ('customer_cash', 'tricicoin', 'corporate_cash') THEN
        RAISE EXCEPTION 'forbidden: ensure_wallet_account may only create your own customer_cash, tricicoin or corporate_cash account'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  SELECT id INTO v_id FROM wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
  IF v_id IS NULL THEN
    INSERT INTO wallet_accounts (id, user_id, account_type, balance, held_balance, currency, anchor_usd_cents)
    VALUES (gen_random_uuid(), p_user_id, p_type, 0, 0, 'TRC',
            CASE WHEN p_type IN ('customer_cash', 'corporate_cash', 'tricicoin') THEN 0 ELSE NULL END)
    ON CONFLICT (user_id, account_type) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
    END IF;
  END IF;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_adjust_wallet(p_target_user_id uuid, p_account_type public.wallet_account_type, p_amount_cup integer, p_reason text, p_admin_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_account_id UUID;
  v_new_balance INTEGER;
  v_tx_id UUID;
  v_is_admin BOOLEAN;
  v_metadata jsonb := '{}'::jsonb;
BEGIN
  IF auth.uid() <> p_admin_user_id THEN
    RAISE EXCEPTION 'Forbidden: p_admin_user_id must match caller';
  END IF;
  SELECT (role IN ('admin', 'super_admin')) INTO v_is_admin FROM users WHERE id = p_admin_user_id;
  IF NOT COALESCE(v_is_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;
  IF p_target_user_id = p_admin_user_id THEN
    RAISE EXCEPTION 'Forbidden: an admin cannot adjust their own wallet';
  END IF;
  IF p_amount_cup = 0 THEN
    RAISE EXCEPTION 'Amount cannot be zero';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'Reason is required (min 3 chars)';
  END IF;

  IF p_account_type NOT IN ('customer_cash', 'driver_cash', 'corporate_cash', 'tricicoin') THEN
    RAISE EXCEPTION 'Unsupported account type: %', p_account_type;
  END IF;

  SELECT id INTO v_account_id FROM wallet_accounts
    WHERE user_id = p_target_user_id AND account_type = p_account_type LIMIT 1;
  IF v_account_id IS NULL THEN
    INSERT INTO wallet_accounts (user_id, account_type, balance, held_balance, currency, is_active)
    VALUES (
      p_target_user_id, p_account_type, 0, 0,
      CASE WHEN p_account_type = 'tricicoin' THEN 'TRC' ELSE 'CUP' END,
      true
    )
    RETURNING id INTO v_account_id;
  END IF;

  IF p_amount_cup > 0 AND p_account_type IN ('customer_cash', 'corporate_cash', 'tricicoin') THEN
    v_metadata := jsonb_build_object('anchor_directives', jsonb_build_array(
      jsonb_build_object('account_id', v_account_id, 'unbacked_cup_delta', p_amount_cup)
    ));
  END IF;

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by
  )
  VALUES (
    'admin_adjust:' || gen_random_uuid()::TEXT,
    'adjustment', 'posted', 'admin_action',
    p_admin_user_id, p_reason, v_metadata, p_admin_user_id
  )
  RETURNING id INTO v_tx_id;

  UPDATE wallet_accounts SET balance = balance + p_amount_cup, updated_at = NOW()
  WHERE id = v_account_id RETURNING balance INTO v_new_balance;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_tx_id, v_account_id, p_amount_cup, v_new_balance);

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, reason)
  VALUES (p_admin_user_id, 'adjust_wallet', 'wallet_account', v_account_id::TEXT, p_reason);

  RETURN jsonb_build_object(
    'transaction_id', v_tx_id,
    'account_id', v_account_id,
    'amount_cup', p_amount_cup,
    'new_balance', v_new_balance
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_send_gift(p_to_user_id uuid, p_amount integer, p_note text, p_admin_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_is_admin BOOLEAN;
  v_to_type  wallet_account_type;
  v_to_account_id UUID;
  v_new_balance INTEGER;
  v_to_active BOOLEAN;
  v_txn_id UUID;
  v_transfer_id UUID;
  v_platform_account_id UUID;
  v_platform_balance INTEGER;
BEGIN
  IF auth.uid() <> p_admin_user_id THEN
    RAISE EXCEPTION 'Forbidden: p_admin_user_id must match caller';
  END IF;
  SELECT (role IN ('admin', 'super_admin')) INTO v_is_admin FROM users WHERE id = p_admin_user_id;
  IF NOT COALESCE(v_is_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;
  -- 00631: like admin_adjust_wallet, never the admin's own wallet.
  IF p_to_user_id = p_admin_user_id THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'No puedes enviarte un regalo a ti mismo.',
      DETAIL = 'gift_to_self';
  END IF;
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Gift amount must be positive';
  END IF;
  IF p_note IS NULL OR length(trim(p_note)) < 3 THEN
    RAISE EXCEPTION 'Reason/note is required (min 3 chars)';
  END IF;
  SELECT is_active INTO v_to_active FROM users WHERE id = p_to_user_id;
  IF NOT COALESCE(v_to_active, false) THEN
    RAISE EXCEPTION 'Recipient not found or inactive';
  END IF;

  v_to_type := _gift_wallet_type(p_to_user_id);
  PERFORM ensure_wallet_account(p_to_user_id, v_to_type);

  v_platform_account_id := ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_promotions');
  SELECT balance INTO v_platform_balance FROM wallet_accounts WHERE id = v_platform_account_id FOR UPDATE;

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by
  )
  VALUES (
    'admin_gift:' || gen_random_uuid()::TEXT, 'promo_credit', 'posted', 'admin_action',
    p_admin_user_id, p_note, jsonb_build_object('kind', 'gift', 'admin', true), p_admin_user_id
  )
  RETURNING id INTO v_txn_id;

  UPDATE wallet_accounts SET balance = balance - p_amount, updated_at = NOW() WHERE id = v_platform_account_id;
  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_platform_account_id, -p_amount, v_platform_balance - p_amount);

  UPDATE wallet_accounts SET balance = balance + p_amount, updated_at = NOW()
    WHERE user_id = p_to_user_id AND account_type = v_to_type
  RETURNING id, balance INTO v_to_account_id, v_new_balance;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_to_account_id, p_amount, v_new_balance);

  INSERT INTO wallet_transfers (from_user_id, to_user_id, amount, note, transaction_id, kind)
    VALUES (NULL, p_to_user_id, p_amount, p_note, v_txn_id, 'gift')
  RETURNING id INTO v_transfer_id;

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, reason)
    VALUES (p_admin_user_id, 'send_gift', 'user', p_to_user_id::TEXT, p_note);

  RETURN v_transfer_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_refund_ride_commission(
  p_ride_id uuid, p_admin_user_id uuid, p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_driver_user_id UUID; v_commission_amount INTEGER; v_result JSONB; v_is_admin BOOLEAN;
BEGIN
  IF auth.uid() <> p_admin_user_id THEN
    RAISE EXCEPTION 'Forbidden: p_admin_user_id must match caller';
  END IF;
  SELECT (role IN ('admin','super_admin')) INTO v_is_admin FROM users WHERE id = p_admin_user_id;
  IF NOT COALESCE(v_is_admin, false) THEN RAISE EXCEPTION 'Forbidden: admin role required'; END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN RAISE EXCEPTION 'Reason is required'; END IF;

  SELECT dp.user_id INTO v_driver_user_id
  FROM rides r JOIN driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id;
  IF v_driver_user_id IS NULL THEN RAISE EXCEPTION 'Ride not found or has no driver'; END IF;

  SELECT SUM(ABS(le.amount))::INTEGER INTO v_commission_amount
  FROM ledger_transactions lt
  JOIN ledger_entries le ON le.transaction_id = lt.id
  JOIN wallet_accounts wa ON wa.id = le.account_id
  WHERE lt.type = 'commission' AND lt.reference_id = p_ride_id
    AND wa.user_id = v_driver_user_id AND wa.account_type = 'tricicoin'
    AND le.amount < 0;
  IF v_commission_amount IS NULL OR v_commission_amount = 0 THEN
    RAISE EXCEPTION 'No commission to refund on this ride';
  END IF;

  v_result := admin_adjust_wallet(v_driver_user_id, 'tricicoin'::wallet_account_type,
    v_commission_amount, 'Refund ride ' || p_ride_id::TEXT || ': ' || p_reason, p_admin_user_id);
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.tg_ledger_maintain_usd_anchor()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_type     public.wallet_account_type;
  v_txn_type public.ledger_entry_type;
  v_rate     numeric;
  v_spend    integer;
  v_meta     jsonb;
  v_dir      jsonb;
BEGIN
  SELECT account_type INTO v_type FROM public.wallet_accounts WHERE id = NEW.account_id;
  IF v_type IS NULL OR v_type NOT IN ('customer_cash', 'corporate_cash', 'tricicoin') THEN
    RETURN NEW;
  END IF;

  SELECT type, metadata INTO v_txn_type, v_meta FROM public.ledger_transactions WHERE id = NEW.transaction_id;
  IF v_txn_type IN ('fx_revaluation', 'ride_hold', 'ride_hold_release') THEN
    RETURN NEW;
  END IF;

  IF NEW.amount = 0 THEN RETURN NEW; END IF;

  IF v_meta ? 'anchor_directives' AND jsonb_typeof(v_meta->'anchor_directives') = 'array' THEN
    SELECT d INTO v_dir
    FROM jsonb_array_elements(v_meta->'anchor_directives') d
    WHERE (d->>'account_id')::uuid = NEW.account_id
    LIMIT 1;
    IF v_dir IS NOT NULL THEN
      UPDATE public.wallet_accounts
         SET anchor_usd_cents = GREATEST(0, COALESCE(anchor_usd_cents, 0) + COALESCE((v_dir->>'anchor_usd_cents_delta')::numeric, 0)),
             unbacked_cup     = GREATEST(0, unbacked_cup + COALESCE((v_dir->>'unbacked_cup_delta')::integer, 0)),
             updated_at = now()
       WHERE id = NEW.account_id;
      RETURN NEW;
    END IF;
  END IF;

  IF v_txn_type = 'promo_credit' THEN
    IF NEW.amount < 0 THEN
      PERFORM 1 FROM public.wallet_accounts WHERE id = NEW.account_id AND unbacked_cup + NEW.amount < 0;
      IF FOUND THEN
        RAISE NOTICE 'promo_credit clawback exceeds unbacked balance for wallet % (entry %)', NEW.account_id, NEW.id;
      END IF;
    END IF;
    UPDATE public.wallet_accounts
       SET unbacked_cup = GREATEST(0, unbacked_cup + NEW.amount), updated_at = now()
     WHERE id = NEW.account_id;
    RETURN NEW;
  END IF;

  v_rate := public.get_current_exchange_rate();
  IF v_rate IS NULL OR v_rate <= 0 THEN
    RETURN NEW;
  END IF;

  IF NEW.amount > 0 THEN
    UPDATE public.wallet_accounts
       SET anchor_usd_cents = COALESCE(anchor_usd_cents, 0) + NEW.amount / v_rate * 100,
           updated_at = now()
     WHERE id = NEW.account_id;
  ELSE
    v_spend := -NEW.amount;
    UPDATE public.wallet_accounts
       SET unbacked_cup = unbacked_cup - LEAST(unbacked_cup, v_spend),
           anchor_usd_cents = GREATEST(
             0,
             COALESCE(anchor_usd_cents, 0) - (v_spend - LEAST(unbacked_cup, v_spend)) / v_rate * 100
           ),
           updated_at = now()
     WHERE id = NEW.account_id;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public._third_party_person_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $fn$
  WITH w AS (
    SELECT t.word, row_number() OVER (ORDER BY t.ord) AS n
    FROM (
      SELECT regexp_replace(s.word, '[^A-Za-zÀ-ÖØ-öø-ÿ''-]', '', 'g') AS word, s.ord
      FROM regexp_split_to_table(coalesce(p_name, ''), '\s+') WITH ORDINALITY AS s(word, ord)
    ) t
    WHERE t.word ~ '[A-Za-zÀ-ÖØ-öø-ÿ]'
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM w WHERE n = 2) THEN (SELECT left(word, 20) FROM w WHERE n = 1)
    ELSE (SELECT left(word, 20) FROM w WHERE n = 1) || ' ' || (SELECT upper(left(word, 1)) FROM w WHERE n = 2) || '.'
  END;
$fn$;
REVOKE ALL ON FUNCTION public._third_party_person_name(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_ledger_maintain_usd_anchor AFTER INSERT ON public.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.tg_ledger_maintain_usd_anchor();

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_adjust_wallet(uuid, public.wallet_account_type, integer, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_send_gift(uuid, integer, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_refund_ride_commission(uuid, uuid, text) FROM PUBLIC, anon;
