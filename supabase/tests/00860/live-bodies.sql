-- The functions as production had them on 2026-12-25 and 26 (pg_get_functiondef). scaffold.sql checks each md5.

CREATE OR REPLACE FUNCTION public._alert_recharge_refund_shortfall(p_intent_id uuid, p_user_id uuid, p_shortfall_cup integer, p_debited_cup integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 00639: e-mails every address in business_notification_email when a NETOPIA
-- refund or chargeback could not be taken back in full from a rider's wallet.
-- Through cron_http_post, so a send that send-email rejects shows up in
-- check_cron_http_failures. Never raises: the refund is recorded either way.
DECLARE
  v_to_raw      text;
  v_rcpt        text;
  v_service_key text;
  v_headers     jsonb;
  v_subject     text;
  v_html        text;
  v_sent        integer := 0;
BEGIN
  SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'business_notification_email';
  IF v_to_raw IS NULL OR position('@' IN v_to_raw) = 0 THEN
    RAISE WARNING '_alert_recharge_refund_shortfall: business_notification_email unset (intent %)', p_intent_id;
    RETURN 0;
  END IF;

  v_subject := '[TriciGo] Devolución de recarga sin cubrir: ' || COALESCE(p_shortfall_cup, 0) || ' CUP';
  v_html :=
       '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
    || '<h2 style="color:#dc2626;border-bottom:2px solid #dc2626;padding-bottom:8px">Devolución de recarga sin cubrir</h2>'
    || '<p>NETOPIA devolvió una recarga (reembolso o contracargo), pero la billetera del pasajero ya no tenía todo el saldo. '
    || 'Se descontó lo que había y el resto quedó sin recuperar.</p>'
    || '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
    || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Recarga (payment_intent)</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || COALESCE(p_intent_id::text, '-') || '</td></tr>'
    || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Usuario</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || COALESCE(p_user_id::text, '-') || '</td></tr>'
    || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Descontado</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || COALESCE(p_debited_cup, 0) || ' CUP</td></tr>'
    || '<tr><td style="padding:6px"><b>Sin recuperar</b></td><td style="padding:6px;text-align:right">' || COALESCE(p_shortfall_cup, 0) || ' CUP</td></tr>'
    || '</table>'
    || '<p><b>Qué revisar:</b> la recarga en el panel (Pagos) y si hace falta bloquear la cuenta.</p>'
    || '<p style="color:#777;font-size:12px">Alerta automática de operaciones. No responder.</p>'
    || '</body></html>';

  v_service_key := get_service_role_key();
  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey', v_service_key);
  FOR v_rcpt IN
    SELECT btrim(x) FROM unnest(string_to_array(v_to_raw, ',')) AS t(x) WHERE position('@' IN x) > 0
  LOOP
    PERFORM public.cron_http_post('refund-shortfall-alert',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
      headers := v_headers,
      -- Raw HTML, accepted by send-email's legacy path.
      body    := jsonb_build_object('recipient_email', v_rcpt, 'subject', v_subject,
                                    'template', v_html, 'data', '{}'::jsonb));
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '_alert_recharge_refund_shortfall failed for intent %: % %', p_intent_id, SQLSTATE, SQLERRM;
  RETURN 0;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_adjust_wallet(p_target_user_id uuid, p_account_type wallet_account_type, p_amount_cup integer, p_reason text, p_admin_user_id uuid)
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

CREATE OR REPLACE FUNCTION public.process_recharge_payment(p_payment_intent_id uuid, p_webhook_payload jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_intent RECORD;
  v_account_id UUID;
  v_account_user UUID;
  v_account_type TEXT;
  v_txn_id UUID;
  v_idempotency_key TEXT;
  v_provider TEXT;
  v_provider_label TEXT;
  v_webhook_amount_raw TEXT;
  v_webhook_currency TEXT;
  v_webhook_amount NUMERIC;
  v_expected_amount NUMERIC;
  v_tolerance NUMERIC := 0.05;
  v_amount_delta NUMERIC;
BEGIN
  SELECT * INTO v_intent FROM payment_intents WHERE id = p_payment_intent_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment intent not found: %', p_payment_intent_id; END IF;
  IF v_intent.status = 'completed' THEN RETURN v_intent.transaction_id; END IF;
  IF v_intent.status NOT IN ('pending', 'processing') THEN
    RAISE EXCEPTION 'Payment intent status is %, expected pending/processing', v_intent.status;
  END IF;

  IF p_webhook_payload IS NOT NULL THEN
    v_webhook_amount_raw := p_webhook_payload->>'amount';
    v_webhook_currency := UPPER(COALESCE(p_webhook_payload->>'currency', ''));
    IF v_webhook_amount_raw IS NOT NULL AND v_webhook_currency = 'USD' AND v_intent.amount_usd IS NOT NULL THEN
      BEGIN v_webhook_amount := v_webhook_amount_raw::NUMERIC; EXCEPTION WHEN OTHERS THEN v_webhook_amount := NULL; END;
      IF v_webhook_amount IS NOT NULL THEN
        v_expected_amount := v_intent.amount_usd::NUMERIC;
        v_amount_delta := ABS(v_webhook_amount - v_expected_amount);
        IF v_expected_amount > 0 AND (v_amount_delta / v_expected_amount) > v_tolerance THEN
          UPDATE payment_intents SET error_message = format('webhook_amount_mismatch: webhook=%s %s, intent=%s USD, delta=%s (%.2f%%)', v_webhook_amount, v_webhook_currency, v_expected_amount, v_amount_delta, (v_amount_delta / v_expected_amount * 100)), updated_at = NOW() WHERE id = p_payment_intent_id;
          RAISE EXCEPTION 'webhook_amount_mismatch for intent %: webhook=% %, expected=% USD, delta=% (%.2f%%) > tolerance %.0f%%', p_payment_intent_id, v_webhook_amount, v_webhook_currency, v_expected_amount, v_amount_delta, (v_amount_delta / v_expected_amount * 100), (v_tolerance * 100);
        END IF;
      END IF;
    END IF;
  END IF;

  v_provider := COALESCE(v_intent.payment_provider, 'unknown');
  v_provider_label := CASE v_provider WHEN 'netopia' THEN 'NETOPIA' WHEN 'stripe' THEN 'Stripe' WHEN 'euplatesc' THEN 'EuPlatesc' WHEN 'tropipay' THEN 'TropiPay' ELSE v_provider END;

  IF v_intent.corporate_account_id IS NOT NULL THEN
    SELECT created_by INTO v_account_user FROM corporate_accounts WHERE id = v_intent.corporate_account_id;
    IF v_account_user IS NULL THEN RAISE EXCEPTION 'Corporate account % not found for intent %', v_intent.corporate_account_id, p_payment_intent_id; END IF;
    v_account_type := 'corporate_cash';
  ELSIF v_intent.recharge_type IN ('tricicoin', 'driver_quota') THEN
    v_account_user := v_intent.user_id;
    v_account_type := 'tricicoin';
  ELSE
    v_account_user := v_intent.user_id;
    v_account_type := 'customer_cash';
  END IF;

  SELECT id INTO v_account_id FROM wallet_accounts WHERE user_id = v_account_user AND account_type = v_account_type::wallet_account_type;
  IF v_account_id IS NULL THEN
    INSERT INTO wallet_accounts (user_id, account_type, balance, held_balance, currency, is_active)
    VALUES (v_account_user, v_account_type::wallet_account_type, 0, 0, 'TRC', true)
    RETURNING id INTO v_account_id;
  END IF;

  v_idempotency_key := 'stripe_recharge_' || p_payment_intent_id::TEXT;
  SELECT id INTO v_txn_id FROM ledger_transactions WHERE idempotency_key = v_idempotency_key;
  IF v_txn_id IS NOT NULL THEN
    UPDATE payment_intents SET status = 'completed', transaction_id = v_txn_id, webhook_payload = COALESCE(p_webhook_payload, webhook_payload), paid_at = COALESCE(paid_at, NOW()), updated_at = NOW() WHERE id = p_payment_intent_id;
    RETURN v_txn_id;
  END IF;

  INSERT INTO ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)
  VALUES (v_idempotency_key, 'recharge', 'posted', 'payment_intent', p_payment_intent_id,
    'Recarga vía ' || v_provider_label || ': ' || v_intent.amount_cup || ' CUP (~$' || COALESCE(v_intent.amount_usd::TEXT, '?') || ' USD)',
    jsonb_build_object('payment_provider', v_provider, 'provider_intent_id', v_intent.stripe_payment_intent_id, 'amount_usd', v_intent.amount_usd, 'exchange_rate', v_intent.exchange_rate, 'fee_usd', v_intent.fee_usd, 'account_type', v_account_type, 'recharge_type', v_intent.recharge_type, 'corporate_account_id', v_intent.corporate_account_id, 'webhook_amount_validated', COALESCE(v_webhook_amount, NULL), 'webhook_currency', NULLIF(v_webhook_currency, '')),
    v_intent.user_id
  ) RETURNING id INTO v_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_txn_id, v_account_id, v_intent.amount_cup, (SELECT balance FROM wallet_accounts WHERE id = v_account_id) + v_intent.amount_cup);

  UPDATE wallet_accounts SET balance = balance + v_intent.amount_cup, updated_at = NOW() WHERE id = v_account_id;
  UPDATE payment_intents SET status = 'completed', transaction_id = v_txn_id, webhook_payload = COALESCE(p_webhook_payload, webhook_payload), paid_at = NOW(), updated_at = NOW() WHERE id = p_payment_intent_id;

  RETURN v_txn_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_recharge_refund(p_payment_intent_id uuid, p_webhook_payload jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_intent RECORD;
  v_account_id UUID;
  v_account_user UUID;
  v_account_type TEXT;
  v_refund_txn_id UUID;
  v_idempotency_key TEXT;
  v_orig_usd_cents numeric;
  v_rate_today numeric;
  v_debit_cup integer;
  v_bal_before integer;
  v_metadata jsonb;
  v_shortfall integer := 0;
BEGIN
  SELECT * INTO v_intent FROM payment_intents WHERE id = p_payment_intent_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent not found: %', p_payment_intent_id;
  END IF;
  IF v_intent.status = 'refunded' THEN
    SELECT id INTO v_refund_txn_id FROM ledger_transactions
    WHERE idempotency_key = 'recharge_refund_' || p_payment_intent_id::TEXT;
    RETURN v_refund_txn_id;
  END IF;
  IF v_intent.status <> 'completed' THEN
    RAISE EXCEPTION 'Cannot refund intent in status %; expected completed', v_intent.status;
  END IF;
  IF v_intent.corporate_account_id IS NOT NULL THEN
    SELECT created_by INTO v_account_user FROM corporate_accounts WHERE id = v_intent.corporate_account_id;
    IF v_account_user IS NULL THEN
      RAISE EXCEPTION 'Corporate account % not found', v_intent.corporate_account_id;
    END IF;
    v_account_type := 'corporate_cash';
  ELSE
    v_account_user := v_intent.user_id;
    IF v_intent.recharge_type IN ('tricicoin', 'driver_quota') THEN
      v_account_type := 'tricicoin';
    ELSE
      v_account_type := 'customer_cash';
    END IF;
  END IF;
  SELECT id INTO v_account_id FROM wallet_accounts
  WHERE user_id = v_account_user AND account_type = v_account_type::wallet_account_type;
  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Wallet account not found';
  END IF;

  v_idempotency_key := 'recharge_refund_' || p_payment_intent_id::TEXT;
  SELECT id INTO v_refund_txn_id FROM ledger_transactions WHERE idempotency_key = v_idempotency_key;
  IF v_refund_txn_id IS NOT NULL THEN
    UPDATE payment_intents SET status = 'refunded',
      webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
      updated_at = NOW() WHERE id = p_payment_intent_id;
    RETURN v_refund_txn_id;
  END IF;

  v_orig_usd_cents := COALESCE(v_intent.amount_usd * 100,
                               v_intent.amount_cup / NULLIF(v_intent.exchange_rate, 0) * 100);
  v_metadata := jsonb_build_object(
    'payment_provider', v_intent.payment_provider,
    'provider_intent_id', v_intent.stripe_payment_intent_id,
    'refund_amount_cup', v_intent.amount_cup,
    'refund_amount_usd', v_intent.amount_usd,
    'corporate_account_id', v_intent.corporate_account_id,
    'webhook_payload', p_webhook_payload
  );

  IF v_orig_usd_cents IS NOT NULL AND v_orig_usd_cents > 0 THEN
    v_rate_today := public.get_current_exchange_rate();
    v_debit_cup  := ROUND(v_orig_usd_cents / 100.0 * v_rate_today)::int;
    v_metadata := v_metadata || jsonb_build_object(
      'refund_debited_cup', v_debit_cup,
      'refund_original_usd_cents', v_orig_usd_cents,
      'anchor_directives', jsonb_build_array(jsonb_build_object(
        'account_id', v_account_id,
        'anchor_usd_cents_delta', -v_orig_usd_cents
      ))
    );
  ELSE
    v_debit_cup := v_intent.amount_cup;
  END IF;

  -- 00639: a rider's wallet cannot go below zero (CHECK
  -- wallet_accounts_customer_balance_non_negative). If the recharge was
  -- already spent, the debit used to fail, NETOPIA retried for ever and the
  -- refund or chargeback was never recorded. Take what is left, record the
  -- rest as a shortfall, and alert ops. The lock keeps a ride payment from
  -- spending the balance between this read and the debit.
  SELECT balance INTO v_bal_before FROM wallet_accounts WHERE id = v_account_id FOR UPDATE;
  IF v_account_type = 'customer_cash' AND v_debit_cup > GREATEST(v_bal_before, 0) THEN
    v_shortfall := v_debit_cup - GREATEST(v_bal_before, 0);
    v_debit_cup := GREATEST(v_bal_before, 0);
    v_metadata := v_metadata || jsonb_build_object(
      'refund_debited_cup', v_debit_cup,
      'refund_shortfall_cup', v_shortfall);
  END IF;

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, reference_id,
    description, metadata, created_by
  ) VALUES (
    v_idempotency_key, 'refund', 'posted', 'payment_intent', p_payment_intent_id,
    'Refund of wallet recharge: -' || v_debit_cup || ' CUP (~-$' || COALESCE(v_intent.amount_usd::TEXT, '?') || ' USD)',
    v_metadata,
    v_intent.user_id
  ) RETURNING id INTO v_refund_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_refund_txn_id, v_account_id, -v_debit_cup, v_bal_before - v_debit_cup);
  UPDATE wallet_accounts SET balance = balance - v_debit_cup, updated_at = NOW()
  WHERE id = v_account_id;

  IF v_shortfall > 0 THEN
    -- The wallet is empty now: nothing may stay behind to back it, or the
    -- next FX revaluation would rebuild a balance from the leftover anchor.
    UPDATE wallet_accounts
       SET anchor_usd_cents = CASE WHEN anchor_usd_cents IS NULL THEN NULL ELSE 0 END,
           unbacked_cup = 0,
           updated_at = NOW()
     WHERE id = v_account_id;
    PERFORM public._alert_recharge_refund_shortfall(p_payment_intent_id, v_intent.user_id, v_shortfall, v_debit_cup);
  END IF;

  UPDATE payment_intents SET status = 'refunded',
    webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
    error_message = CASE WHEN v_shortfall > 0
      THEN format('refund_shortfall: %s CUP not recovered from the wallet', v_shortfall)
      ELSE error_message END,
    updated_at = NOW() WHERE id = p_payment_intent_id;
  RETURN v_refund_txn_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.revalue_anchored_wallets()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rate       numeric;
  v_fx_account uuid;
  v_fx_balance integer;
  r            RECORD;
  v_bal        integer;
  v_anchor     numeric;
  v_unbacked   integer;
  v_target     integer;
  v_delta      integer;
  v_txn_id     uuid;
  v_key        text;
  v_count      integer := 0;
  v_platform   uuid := '00000000-0000-0000-0000-000000000001';
  c_deadband   constant integer := 1;
BEGIN
  v_rate := public.get_fresh_exchange_rate();
  IF v_rate IS NULL OR v_rate <= 0 THEN
    RAISE WARNING 'revalue_anchored_wallets: no exchange rate; skipping';
    RETURN 0;
  END IF;

  SELECT id, balance INTO v_fx_account, v_fx_balance
    FROM public.wallet_accounts WHERE account_type = 'platform_fx_reserve' AND user_id = '00000000-0000-0000-0000-000000000001' LIMIT 1
    FOR UPDATE;
  IF v_fx_account IS NULL THEN
    RAISE WARNING 'revalue_anchored_wallets: platform_fx_reserve missing; skipping';
    RETURN 0;
  END IF;

  FOR r IN
    SELECT id FROM public.wallet_accounts
     WHERE account_type IN ('customer_cash', 'corporate_cash', 'tricicoin')
       AND anchor_usd_cents IS NOT NULL
     ORDER BY id
  LOOP
    SELECT balance, GREATEST(0, anchor_usd_cents), COALESCE(unbacked_cup, 0)
      INTO v_bal, v_anchor, v_unbacked
      FROM public.wallet_accounts WHERE id = r.id
      FOR UPDATE;

    v_target := ROUND(v_anchor / 100.0 * v_rate)::int + v_unbacked;
    v_delta  := v_target - v_bal;
    CONTINUE WHEN abs(v_delta) <= c_deadband;

    v_key := 'fx_reval:' || r.id::text || ':' || to_char((now() AT TIME ZONE 'UTC'), 'YYYYMMDD');
    IF EXISTS (SELECT 1 FROM public.ledger_transactions WHERE idempotency_key = v_key) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.ledger_transactions
      (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)
    VALUES
      (v_key, 'fx_revaluation', 'posted', 'wallet_account', r.id,
       'Ajuste por tipo de cambio (ancla USD)',
       jsonb_build_object('rate', v_rate, 'anchor_usd_cents', v_anchor, 'unbacked_cup', v_unbacked, 'delta_cup', v_delta),
       v_platform)
    RETURNING id INTO v_txn_id;

    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, r.id, v_delta, v_target);
    UPDATE public.wallet_accounts SET balance = v_target, updated_at = now() WHERE id = r.id;

    v_fx_balance := v_fx_balance - v_delta;
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_fx_account, -v_delta, v_fx_balance);
    UPDATE public.wallet_accounts SET balance = v_fx_balance, updated_at = now() WHERE id = v_fx_account;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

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

-- What 00860 patches or calls besides, and the gifts, as production had them on 2026-12-26.
CREATE OR REPLACE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$function$;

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

CREATE OR REPLACE FUNCTION public._gift_wallet_type(p_user_id uuid)
 RETURNS wallet_account_type
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN u.role = 'driver' THEN 'tricicoin'::wallet_account_type
              ELSE 'customer_cash'::wallet_account_type END
  FROM users u WHERE u.id = p_user_id;
$function$;

CREATE OR REPLACE FUNCTION public.send_gift(p_from_user_id uuid, p_to_user_id uuid, p_amount integer, p_note text DEFAULT NULL::text, p_from_wallet wallet_account_type DEFAULT NULL::wallet_account_type, p_idempotency_key text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_from_type wallet_account_type;
  v_to_type   wallet_account_type;
  v_from_account_id UUID;
  v_to_account_id   UUID;
  v_from_balance INTEGER;
  v_to_balance   INTEGER;
  v_from_frozen  BOOLEAN;
  v_to_frozen    BOOLEAN;
  v_to_active    BOOLEAN;
  v_txn_id UUID;
  v_transfer_id UUID;
  v_dup UUID;
  v_from_unbacked INTEGER;
  v_rate numeric;
  v_unbacked_used INTEGER;
  v_backed_used INTEGER;
  v_backed_usd_cents numeric;
  v_metadata jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Forbidden: authentication required';
  END IF;
  IF NOT is_admin() AND auth.uid() <> p_from_user_id THEN
    RAISE EXCEPTION 'Forbidden: can only gift from your own wallet';
  END IF;

  IF auth.uid() <> p_from_user_id THEN
    INSERT INTO admin_actions (admin_id, action, target_type, target_id, reason)
    VALUES (auth.uid(), 'send_gift_on_behalf', 'user', p_from_user_id::TEXT, COALESCE(p_note, 'Regalo'));
  END IF;

  IF p_amount <= 0 THEN RAISE EXCEPTION 'Gift amount must be positive'; END IF;
  IF p_from_user_id = p_to_user_id THEN RAISE EXCEPTION 'Cannot gift to yourself'; END IF;

  IF p_from_wallet IS NOT NULL
     AND p_from_wallet NOT IN ('customer_cash'::wallet_account_type, 'tricicoin'::wallet_account_type) THEN
    RAISE EXCEPTION 'Invalid gift source wallet: %', p_from_wallet;
  END IF;

  SELECT is_active INTO v_to_active FROM users WHERE id = p_to_user_id;
  IF NOT COALESCE(v_to_active, false) THEN
    RAISE EXCEPTION 'Recipient not found or inactive';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT wt.id INTO v_dup
    FROM wallet_transfers wt
    JOIN ledger_transactions lt ON lt.id = wt.transaction_id
    -- 00828: the key belongs to its sender. The bare key is a gift made before 00828.
    WHERE lt.idempotency_key IN ('gift:' || p_from_user_id::TEXT || ':' || p_idempotency_key, p_idempotency_key)
      AND wt.from_user_id = p_from_user_id
      AND wt.kind = 'gift'
      AND wt.reversal_of IS NULL
    LIMIT 1;
    IF v_dup IS NOT NULL THEN
      RETURN v_dup;
    END IF;
  END IF;

  SELECT id INTO v_dup
  FROM wallet_transfers
  WHERE from_user_id = p_from_user_id
    AND to_user_id = p_to_user_id
    AND amount = p_amount
    AND kind = 'gift'
    AND reversal_of IS NULL
    AND created_at > NOW() - INTERVAL '10 seconds'
  ORDER BY created_at DESC
  LIMIT 1;
  IF v_dup IS NOT NULL THEN
    RETURN v_dup;
  END IF;

  -- 00635: every gift e-mails and pushes the recipient with the sender's name and
  -- note, so the note keeps the apps' 500-character limit and a sender gets 20
  -- gifts a day. A refused or failed gift rolls back and does not count.
  IF length(p_note) > 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_note_too_long',
      MESSAGE = 'La nota del regalo no puede pasar de 500 caracteres.';
  END IF;
  IF NOT (SELECT r.allowed FROM public.check_rate_limit('send-gift:' || p_from_user_id::text, 20, 86400) r) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'gift_rate_limited',
      MESSAGE = 'Enviaste demasiados regalos hoy. Intenta de nuevo más tarde.';
  END IF;

  v_from_type := COALESCE(p_from_wallet, _gift_wallet_type(p_from_user_id));
  v_to_type   := _gift_wallet_type(p_to_user_id);

  PERFORM ensure_wallet_account(p_from_user_id, v_from_type);
  PERFORM ensure_wallet_account(p_to_user_id, v_to_type);

  SELECT id, balance, is_frozen, COALESCE(unbacked_cup, 0)
    INTO v_from_account_id, v_from_balance, v_from_frozen, v_from_unbacked
    FROM wallet_accounts
    WHERE user_id = p_from_user_id AND account_type = v_from_type FOR UPDATE;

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

  IF COALESCE(v_from_frozen, false) THEN
    RAISE EXCEPTION 'Your wallet is frozen';
  END IF;
  IF v_from_balance < p_amount THEN
    RAISE EXCEPTION 'Insufficient balance. Available: %, Required: %', v_from_balance, p_amount;
  END IF;

  SELECT id, balance, is_frozen INTO v_to_account_id, v_to_balance, v_to_frozen
    FROM wallet_accounts
    WHERE user_id = p_to_user_id AND account_type = v_to_type FOR UPDATE;
  IF COALESCE(v_to_frozen, false) THEN
    RAISE EXCEPTION 'Recipient wallet is frozen';
  END IF;

  v_rate := public.get_current_exchange_rate();
  v_unbacked_used := LEAST(v_from_unbacked, p_amount);
  v_backed_used := p_amount - v_unbacked_used;
  v_backed_usd_cents := CASE WHEN v_rate > 0 THEN ROUND(v_backed_used / v_rate * 100) ELSE 0 END;
  v_metadata := jsonb_build_object('kind', 'gift', 'anchor_directives', jsonb_build_array(
    jsonb_build_object('account_id', v_from_account_id, 'unbacked_cup_delta', -v_unbacked_used, 'anchor_usd_cents_delta', -v_backed_usd_cents),
    jsonb_build_object('account_id', v_to_account_id,   'unbacked_cup_delta',  v_unbacked_used, 'anchor_usd_cents_delta',  v_backed_usd_cents)
  ));

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, description, metadata, created_by
  )
  VALUES (
    -- 00828: 'gift:<sender>:<key>', or a random one without a key.
    COALESCE('gift:' || p_from_user_id::TEXT || ':' || p_idempotency_key, 'gift:' || gen_random_uuid()::TEXT),
    'transfer_out', 'posted', 'wallet_transfer',
    COALESCE(p_note, 'Regalo'), v_metadata, p_from_user_id
  )
  RETURNING id INTO v_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_from_account_id, -p_amount, v_from_balance - p_amount);
  UPDATE wallet_accounts SET balance = v_from_balance - p_amount, updated_at = NOW()
    WHERE id = v_from_account_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_to_account_id, p_amount, v_to_balance + p_amount);
  UPDATE wallet_accounts SET balance = v_to_balance + p_amount, updated_at = NOW()
    WHERE id = v_to_account_id;

  INSERT INTO wallet_transfers (from_user_id, to_user_id, amount, note, transaction_id, kind)
    VALUES (p_from_user_id, p_to_user_id, p_amount, p_note, v_txn_id, 'gift')
  RETURNING id INTO v_transfer_id;

  DECLARE
    v_service_key TEXT;
    v_from_name   TEXT;
  BEGIN
    v_service_key := get_service_role_key();
    IF v_service_key IS NOT NULL AND v_service_key <> '' THEN
      SELECT full_name INTO v_from_name FROM users WHERE id = p_from_user_id;
      PERFORM net.http_post(
        url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', v_service_key,
          'Authorization', 'Bearer ' || v_service_key
        ),
        body := jsonb_build_object(
          'user_id', p_to_user_id,
          'title', '🎁 Recibiste un regalo',
          'body', COALESCE(NULLIF(v_from_name, ''), 'Alguien')
                  || ' te regaló ' || p_amount::text || ' TriciCoin'
                  || CASE WHEN COALESCE(p_note, '') <> '' THEN ': ' || p_note ELSE '' END,
          'category', 'wallet_credit',
          'data', jsonb_build_object(
            'type', 'wallet_credit',
            'transfer_id', v_transfer_id::text,
            'amount', p_amount::text,
            'from_name', COALESCE(v_from_name, '')
          )
        )
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN v_transfer_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_reverse_gift(p_transfer_id uuid, p_admin_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_is_admin BOOLEAN;
  v_orig RECORD;
  v_recip_type wallet_account_type;
  v_sender_type wallet_account_type;
  v_recip_account_id UUID;
  v_sender_account_id UUID;
  v_recip_balance INTEGER;
  v_sender_balance INTEGER;
  v_recip_unbacked INTEGER;
  v_txn_id UUID;
  v_new_transfer_id UUID;
  v_rate numeric;
  v_unbacked_used INTEGER;
  v_backed_used INTEGER;
  v_backed_usd_cents numeric;
  v_metadata jsonb;
BEGIN
  IF auth.uid() <> p_admin_user_id THEN
    RAISE EXCEPTION 'Forbidden: p_admin_user_id must match caller';
  END IF;
  SELECT (role IN ('admin', 'super_admin')) INTO v_is_admin FROM users WHERE id = p_admin_user_id;
  IF NOT COALESCE(v_is_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  SELECT * INTO v_orig FROM wallet_transfers WHERE id = p_transfer_id;
  IF v_orig.id IS NULL THEN
    RAISE EXCEPTION 'Gift not found';
  END IF;
  IF v_orig.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Gift already reversed';
  END IF;
  IF v_orig.from_user_id IS NULL THEN
    RAISE EXCEPTION 'Cannot reverse a platform-originated gift; use admin_adjust_wallet instead';
  END IF;

  v_recip_type  := _gift_wallet_type(v_orig.to_user_id);
  v_sender_type := _gift_wallet_type(v_orig.from_user_id);
  PERFORM ensure_wallet_account(v_orig.to_user_id, v_recip_type);
  PERFORM ensure_wallet_account(v_orig.from_user_id, v_sender_type);

  SELECT id, balance, COALESCE(unbacked_cup, 0) INTO v_recip_account_id, v_recip_balance, v_recip_unbacked
    FROM wallet_accounts
    WHERE user_id = v_orig.to_user_id AND account_type = v_recip_type FOR UPDATE;
  IF v_recip_type <> 'customer_cash' AND v_recip_balance < v_orig.amount THEN
    RAISE EXCEPTION 'Cannot reverse: recipient already spent the gift (balance %, gift %)',
      v_recip_balance, v_orig.amount;
  END IF;

  SELECT id, balance INTO v_sender_account_id, v_sender_balance FROM wallet_accounts
    WHERE user_id = v_orig.from_user_id AND account_type = v_sender_type FOR UPDATE;

  v_rate := public.get_current_exchange_rate();
  v_unbacked_used := LEAST(v_recip_unbacked, v_orig.amount);
  v_backed_used := v_orig.amount - v_unbacked_used;
  v_backed_usd_cents := CASE WHEN v_rate > 0 THEN ROUND(v_backed_used / v_rate * 100) ELSE 0 END;
  v_metadata := jsonb_build_object('kind', 'gift_reversal', 'reversal_of', p_transfer_id, 'anchor_directives', jsonb_build_array(
    jsonb_build_object('account_id', v_recip_account_id,  'unbacked_cup_delta', -v_unbacked_used, 'anchor_usd_cents_delta', -v_backed_usd_cents),
    jsonb_build_object('account_id', v_sender_account_id, 'unbacked_cup_delta',  v_unbacked_used, 'anchor_usd_cents_delta',  v_backed_usd_cents)
  ));

  INSERT INTO ledger_transactions (
    idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by
  )
  VALUES (
    'gift_reversal:' || p_transfer_id::TEXT, 'adjustment', 'posted', 'wallet_transfer',
    p_transfer_id, 'Reversión de regalo',
    v_metadata, p_admin_user_id
  )
  RETURNING id INTO v_txn_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_recip_account_id, -v_orig.amount, v_recip_balance - v_orig.amount);
  UPDATE wallet_accounts SET balance = v_recip_balance - v_orig.amount, updated_at = NOW()
    WHERE id = v_recip_account_id;

  INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_sender_account_id, v_orig.amount, v_sender_balance + v_orig.amount);
  UPDATE wallet_accounts SET balance = v_sender_balance + v_orig.amount, updated_at = NOW()
    WHERE id = v_sender_account_id;

  INSERT INTO wallet_transfers (from_user_id, to_user_id, amount, note, transaction_id, kind, reversal_of)
    VALUES (v_orig.to_user_id, v_orig.from_user_id, v_orig.amount,
            'Reversión de regalo', v_txn_id, 'gift_reversal', p_transfer_id)
  RETURNING id INTO v_new_transfer_id;

  UPDATE wallet_transfers SET reversed_at = NOW(), reversed_by = p_admin_user_id
    WHERE id = p_transfer_id;

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, reason)
    VALUES (p_admin_user_id, 'reverse_gift', 'wallet_transfer', p_transfer_id::TEXT, 'Reversión de regalo');

  RETURN v_new_transfer_id;
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type wallet_account_type DEFAULT 'customer_cash'::wallet_account_type)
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

CREATE OR REPLACE FUNCTION public.get_current_exchange_rate()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE v_rate NUMERIC;
BEGIN
  SELECT usd_cup_rate INTO v_rate FROM exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL THEN
    SELECT usd_cup_rate INTO v_rate FROM exchange_rates ORDER BY fetched_at DESC LIMIT 1;
  END IF;
  IF v_rate IS NULL THEN
    SELECT (value #>> '{}')::NUMERIC INTO v_rate FROM platform_config WHERE key = 'exchange_rate_fallback_cup';
    v_rate := COALESCE(v_rate, 640.0);
  END IF;
  RETURN v_rate;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_fresh_exchange_rate()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_rate    NUMERIC;
  v_fetched TIMESTAMPTZ;
  v_max_age NUMERIC;
BEGIN
  SELECT usd_cup_rate, fetched_at INTO v_rate, v_fetched FROM exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL OR v_fetched IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT (value #>> '{}')::NUMERIC INTO v_max_age FROM platform_config WHERE key = 'exchange_rate_max_age_hours';
  v_max_age := COALESCE(v_max_age, 24);
  IF v_max_age > 0 AND v_fetched < (now() - make_interval(hours => v_max_age::int)) THEN
    RAISE WARNING 'get_fresh_exchange_rate: is_current rate stale (fetched_at=%, max_age hours=%) -> NULL', v_fetched, v_max_age;
    RETURN NULL;
  END IF;
  RETURN v_rate;
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_exchange_rate(p_source text, p_usd_cup_rate numeric, p_fetched_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_is_admin    boolean := false;
  v_cur         numeric;
  v_cur_fetched timestamptz;
  v_max_jump    numeric;
  v_max_age     numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_is_admin := public.is_admin();
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'not authorized to set exchange rate';
    END IF;
  END IF;

  IF p_usd_cup_rate IS NULL OR p_usd_cup_rate < 100 OR p_usd_cup_rate > 5000 THEN
    RAISE EXCEPTION 'exchange rate % out of sane range [100,5000]', p_usd_cup_rate;
  END IF;

  IF NOT v_is_admin THEN
    SELECT usd_cup_rate, fetched_at INTO v_cur, v_cur_fetched FROM exchange_rates WHERE is_current = true LIMIT 1;
    SELECT (value #>> '{}')::numeric INTO v_max_jump FROM platform_config WHERE key = 'exchange_rate_max_jump_pct';
    v_max_jump := COALESCE(v_max_jump, 0.25);
    SELECT (value #>> '{}')::numeric INTO v_max_age FROM platform_config WHERE key = 'exchange_rate_max_age_hours';
    v_max_age := COALESCE(v_max_age, 24);

    IF v_cur IS NOT NULL AND v_cur > 0 AND v_max_jump > 0
       AND v_cur_fetched IS NOT NULL
       AND v_cur_fetched > (now() - make_interval(hours => v_max_age::int))
       AND abs(p_usd_cup_rate - v_cur) / v_cur > v_max_jump THEN
      RAISE EXCEPTION 'exchange rate jump too large: % -> %; limit is % percent. Rejected (set manually if real).',
        v_cur, p_usd_cup_rate, round(v_max_jump * 100, 1);
    END IF;
  END IF;

  UPDATE exchange_rates SET is_current = false WHERE is_current = true;
  INSERT INTO exchange_rates (source, usd_cup_rate, fetched_at, is_current)
  VALUES (p_source, p_usd_cup_rate, p_fetched_at, true);
END;
$function$;
