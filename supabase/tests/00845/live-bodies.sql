-- Live bodies the business account leans on, copied from the migration that last wrote each one:
-- tg_ledger_maintain_usd_anchor (00467), revalue_anchored_wallets (00458, with the two in-place
-- patches of 00466 and 00591 already in), get_current_exchange_rate and get_fresh_exchange_rate
-- (00466), get_corporate_balance (00624, with the operator of 00668) and prepare_account_deletion (00657).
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

  -- Explicit per-account anchor directive: refunds / transfers / admin adjusts that
  -- know the exact backed/unbacked movement set it, bypassing the today-rate recompute.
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

CREATE OR REPLACE FUNCTION public.revalue_anchored_wallets()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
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
  c_deadband   constant integer := 1;  -- AUD-015 (numeric anchor → flat days are exact 0)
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
    CONTINUE WHEN abs(v_delta) <= c_deadband;  -- AUD-015: no churn from a single-ROUND boundary

    -- one revaluation per wallet per UTC day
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

    -- user wallet leg
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, r.id, v_delta, v_target);
    UPDATE public.wallet_accounts SET balance = v_target, updated_at = now() WHERE id = r.id;

    -- platform contra leg (opposite sign)
    v_fx_balance := v_fx_balance - v_delta;
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_fx_account, -v_delta, v_fx_balance);
    UPDATE public.wallet_accounts SET balance = v_fx_balance, updated_at = now() WHERE id = v_fx_account;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_current_exchange_rate()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE v_rate NUMERIC;
BEGIN
  SELECT usd_cup_rate INTO v_rate
  FROM exchange_rates
  WHERE is_current = true
  LIMIT 1;

  -- No current row → most recent known rate, then config fallback, then 640.
  -- (Last-known beats the hardcoded floor so a missing is_current never undervalues.)
  IF v_rate IS NULL THEN
    SELECT usd_cup_rate INTO v_rate
    FROM exchange_rates
    ORDER BY fetched_at DESC
    LIMIT 1;
  END IF;

  IF v_rate IS NULL THEN
    SELECT (value #>> '{}')::NUMERIC INTO v_rate
    FROM platform_config WHERE key = 'exchange_rate_fallback_cup';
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
  SELECT usd_cup_rate, fetched_at INTO v_rate, v_fetched
  FROM exchange_rates
  WHERE is_current = true
  LIMIT 1;

  IF v_rate IS NULL OR v_fetched IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT (value #>> '{}')::NUMERIC INTO v_max_age
  FROM platform_config WHERE key = 'exchange_rate_max_age_hours';
  v_max_age := COALESCE(v_max_age, 24);

  IF v_max_age > 0 AND v_fetched < (now() - make_interval(hours => v_max_age::int)) THEN
    RAISE WARNING 'get_fresh_exchange_rate: is_current rate stale (fetched_at=%, max_age hours=%) -> NULL',
      v_fetched, v_max_age;
    RETURN NULL;
  END IF;

  RETURN v_rate;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_corporate_balance(p_account_id uuid)
 RETURNS TABLE(available integer, held integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'get_corporate_balance needs a signed-in user';
  END IF;
  IF NOT (public.is_admin() OR public.is_operator() OR public.is_corp_admin(p_account_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador de la empresa puede ver su saldo.',
      DETAIL = 'not_corporate_admin';
  END IF;

  -- The company's money is its creator's corporate_cash wallet.
  RETURN QUERY
    SELECT coalesce(w.balance, 0), coalesce(w.held_balance, 0)
    FROM public.corporate_accounts ca
    LEFT JOIN public.wallet_accounts w
      ON w.user_id = ca.created_by AND w.account_type = 'corporate_cash'
    WHERE ca.id = p_account_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prepare_account_deletion(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  c_anon constant uuid := '00000000-0000-0000-0000-000000000099';
  c_platform constant uuid := '00000000-0000-0000-0000-000000000001';
  v_debt bigint;
  v_settled jsonb;
  v_anonymized jsonb;
  v_failed text;
BEGIN
  IF p_user_id IS NULL OR p_user_id IN (c_anon, c_platform) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esta cuenta no se puede eliminar.',
      DETAIL = 'deletion_system_account';
  END IF;

  -- Two deletions of the same account run one after the other.
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.rides r
     WHERE r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                        'in_progress', 'arrived_at_destination')
       AND (r.customer_id = p_user_id
            OR r.driver_id IN (SELECT dp.id FROM public.driver_profiles dp WHERE dp.user_id = p_user_id)
            OR EXISTS (SELECT 1 FROM public.ride_splits s
                        WHERE s.ride_id = r.id AND s.user_id = p_user_id AND s.accepted_at IS NOT NULL))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Tienes un viaje en curso o programado. Termínalo o cancélalo antes de eliminar tu cuenta.',
      DETAIL = 'deletion_active_ride';
  END IF;

  IF EXISTS (SELECT 1 FROM public.incident_reports i
              WHERE i.against_user_id = p_user_id AND i.status IN ('open', 'investigating'))
     OR EXISTS (SELECT 1 FROM public.ride_disputes d
                 WHERE (d.opened_by = p_user_id OR d.respondent_id = p_user_id)
                   AND d.resolved_at IS NULL
                   AND d.status IN ('open', 'under_review', 'escalated')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Tienes un reporte o una disputa abierta. Escríbenos a soporte para cerrarla antes de eliminar tu cuenta.',
      DETAIL = 'deletion_open_case';
  END IF;

  SELECT -sum(w.balance) INTO v_debt
    FROM public.wallet_accounts w
   WHERE w.user_id = p_user_id AND w.balance < 0;
  IF v_debt > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('Tienes una deuda de %s CUP con TriciGo. Págala antes de eliminar tu cuenta.', v_debt),
      DETAIL = 'deletion_debt';
  END IF;

  IF EXISTS (SELECT 1 FROM public.payment_intents pi
              WHERE pi.user_id = p_user_id
                AND pi.status IN ('created', 'pending', 'processing')
                AND pi.created_at > now() - interval '2 hours') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Tienes un pago en proceso. Espera unos minutos e inténtalo de nuevo.',
      DETAIL = 'deletion_payment_pending';
  END IF;

  v_settled := public.settle_and_scrub_for_deletion(p_user_id);
  v_anonymized := public.anonymize_user_references(p_user_id);

  -- anonymize_user_references reports a failed column instead of raising. Any
  -- failure undoes the settlement and the anonymization too.
  SELECT string_agg(e.key, ', ' ORDER BY e.key) INTO v_failed
    FROM jsonb_each(v_anonymized) e
   WHERE jsonb_typeof(e.value) = 'object' AND e.value ? 'error';
  IF v_failed IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No pudimos eliminar tu cuenta. Escríbenos a soporte.',
      DETAIL = 'deletion_incomplete',
      HINT = v_failed;
  END IF;

  RETURN jsonb_build_object('settled', v_settled, 'anonymized', v_anonymized);
END;
$$;

