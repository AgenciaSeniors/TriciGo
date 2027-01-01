-- Real prepaid gate and real company completion charge.
CREATE OR REPLACE FUNCTION public.tg_rides_validate_corporate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status text;
  v_creator uuid;
  v_per_ride_cap integer;
  v_monthly_budget integer;
  v_month_spent integer;
  v_in_flight integer;
  v_fare integer;
  v_wallet_id uuid;
  v_balance integer;
  v_held integer;
  v_check_money boolean;
  v_allowed text[];  -- 00722
BEGIN
  IF NEW.corporate_account_id IS NULL THEN
    IF NEW.payment_method = 'corporate' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Elige la empresa que paga el viaje.',
        DETAIL = 'corporate_account_required';
    END IF;
    RETURN NEW;
  END IF;

  SELECT status, created_by, per_ride_cap_trc, monthly_budget_trc, allowed_service_types  -- 00722
    INTO v_status, v_creator, v_per_ride_cap, v_monthly_budget, v_allowed
  FROM corporate_accounts WHERE id = NEW.corporate_account_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa que paga el viaje no existe.',
      DETAIL = 'corporate_not_found';
  END IF;
  IF v_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La cuenta de la empresa no está habilitada para pagar viajes.',
      DETAIL = 'corporate_not_approved';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM corporate_employees
    WHERE corporate_account_id = NEW.corporate_account_id
      AND user_id = NEW.customer_id
      AND is_active = true
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No eres empleado activo de esta empresa.',
      DETAIL = 'corporate_not_employee';
  END IF;

  -- 00722 (TG-9 point 11): the kinds of ride the company pays. A delivery
  -- counts as 'mensajeria', whatever vehicle carries it, and so does the old
  -- 'triciclo_cargo' option of the list; a passenger ride, as its service type;
  -- an empty list pays every kind. Only when the company starts paying the
  -- ride, never on a fare change.
  IF COALESCE(cardinality(v_allowed), 0) > 0
     AND NEW.payment_method = 'corporate'
     AND (TG_OP = 'INSERT'
          OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
          OR NEW.payment_method IS DISTINCT FROM OLD.payment_method)
     AND NOT COALESCE(
       CASE WHEN NEW.ride_mode = 'cargo' OR NEW.service_type = 'triciclo_cargo'
            THEN 'mensajeria' = ANY (v_allowed) OR 'triciclo_cargo' = ANY (v_allowed)
            ELSE NEW.service_type = ANY (v_allowed) END,
       false) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = CASE WHEN NEW.ride_mode = 'cargo' OR NEW.service_type = 'triciclo_cargo'
                     THEN 'La empresa no paga envíos.'
                     ELSE 'La empresa no paga viajes en este tipo de vehículo.' END,
      DETAIL = 'corporate_service_type_not_allowed';
  END IF;

  v_fare := COALESCE(NULLIF(NEW.estimated_fare_trc, 0), NULLIF(NEW.estimated_fare_cup, 0), 0);
  IF TG_OP = 'INSERT' AND v_fare <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No se pudo calcular el precio del viaje. Vuelve a intentarlo.',
      DETAIL = 'corporate_fare_required';
  END IF;

  IF COALESCE(v_per_ride_cap, 0) > 0 AND v_fare > v_per_ride_cap THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('El viaje cuesta %s CUP y la empresa paga hasta %s CUP por viaje.', v_fare, v_per_ride_cap),
      DETAIL = 'corporate_over_ride_cap';
  END IF;

  -- Money: only while the company starts paying this ride or its estimate goes
  -- up, and only for a ride in flight.
  v_check_money := NEW.payment_method = 'corporate'
    AND NEW.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                       'in_progress', 'arrived_at_destination')
    AND (TG_OP = 'INSERT'
         OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
         OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
         OR v_fare > COALESCE(NULLIF(OLD.estimated_fare_trc, 0), NULLIF(OLD.estimated_fare_cup, 0), 0));
  IF v_check_money IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  -- Lock the wallet that funds the company (its creator's) before reading what
  -- is already committed against it, so concurrent rides queue here.
  SELECT id, balance, held_balance INTO v_wallet_id, v_balance, v_held
  FROM wallet_accounts
  WHERE user_id = v_creator AND account_type = 'corporate_cash'
  FOR UPDATE;

  IF COALESCE(v_monthly_budget, 0) > 0 THEN
    SELECT COALESCE(SUM(fare_trc), 0) INTO v_month_spent
    FROM corporate_rides
    WHERE corporate_account_id = NEW.corporate_account_id
      AND created_at >= (date_trunc('month', now() AT TIME ZONE public.cuba_tz()) AT TIME ZONE public.cuba_tz());
    SELECT COALESCE(SUM(COALESCE(NULLIF(r.estimated_fare_trc, 0), NULLIF(r.estimated_fare_cup, 0), 0)), 0)
      INTO v_in_flight
    FROM rides r
    WHERE r.corporate_account_id = NEW.corporate_account_id
      AND r.payment_method = 'corporate'
      AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                       'in_progress', 'arrived_at_destination')
      AND r.id <> NEW.id;
    IF v_month_spent + v_in_flight + v_fare > v_monthly_budget THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = format('El viaje cuesta %s CUP y al presupuesto mensual de la empresa le quedan %s CUP.',
                         v_fare, GREATEST(v_monthly_budget - v_month_spent - v_in_flight, 0)),
        DETAIL = 'corporate_over_monthly_budget';
    END IF;
  END IF;

  -- Prepaid: every company of the creator spends from the same wallet.
  SELECT COALESCE(SUM(COALESCE(NULLIF(r.estimated_fare_trc, 0), NULLIF(r.estimated_fare_cup, 0), 0)), 0)
    INTO v_in_flight
  FROM rides r
  JOIN corporate_accounts ca ON ca.id = r.corporate_account_id
  WHERE ca.created_by = v_creator
    AND r.payment_method = 'corporate'
    AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                     'in_progress', 'arrived_at_destination')
    AND r.id <> NEW.id;
  IF v_wallet_id IS NULL OR v_fare > v_balance - v_held - v_in_flight THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador de la empresa que la recargue.',
      DETAIL = 'corporate_insufficient_balance';
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.handle_corporate_ride_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_corp_owner_id UUID;
  v_driver_user_id UUID;
  v_platform_user_id CONSTANT UUID := '00000000-0000-0000-0000-000000000001';
  v_customer_account_id UUID;
  v_driver_account_id UUID;
  v_platform_account_id UUID;
  v_customer_balance NUMERIC;
  v_driver_balance NUMERIC;
  v_platform_balance NUMERIC;
  v_final_fare_trc NUMERIC;
  v_commission_amount NUMERIC;
  v_driver_earnings NUMERIC;
  v_commission_rate NUMERIC;
  v_txn_id UUID;
  v_cap INTEGER;
  v_budget INTEGER;
  v_spent INTEGER;
BEGIN
  IF NEW.payment_method <> 'corporate' THEN RETURN NEW; END IF;
  IF NEW.status <> 'completed' OR OLD.status = 'completed' THEN RETURN NEW; END IF;

  BEGIN
    IF NEW.corporate_account_id IS NULL THEN
      RAISE WARNING 'Corporate ride % has NULL corporate_account_id', NEW.id;
      RETURN NEW;
    END IF;

    SELECT created_by INTO v_corp_owner_id FROM corporate_accounts WHERE id = NEW.corporate_account_id;
    IF v_corp_owner_id IS NULL THEN
      RAISE WARNING 'Corporate account % not found for ride %', NEW.corporate_account_id, NEW.id;
      RETURN NEW;
    END IF;

    SELECT user_id INTO v_driver_user_id FROM driver_profiles WHERE id = NEW.driver_id;
    IF v_driver_user_id IS NULL THEN
      RAISE WARNING 'Driver profile % not found for ride %', NEW.driver_id, NEW.id;
      RETURN NEW;
    END IF;

    IF EXISTS (SELECT 1 FROM ledger_transactions WHERE idempotency_key = 'corporate_ride_payment:' || NEW.id::TEXT) THEN
      RETURN NEW;
    END IF;

    v_final_fare_trc := NEW.final_fare_trc;
    IF v_final_fare_trc IS NULL OR v_final_fare_trc <= 0 THEN
      RAISE WARNING 'Corporate ride % has nothing to charge (final_fare_trc=%)', NEW.id, v_final_fare_trc;
      RETURN NEW;
    END IF;

    SELECT commission_amount INTO v_commission_amount
      FROM ride_pricing_snapshots
      WHERE ride_id = NEW.id AND snapshot_type = 'final'
      ORDER BY created_at DESC LIMIT 1;

    IF v_commission_amount IS NULL THEN
      SELECT commission_percent / 100.0 INTO v_commission_rate
        FROM corporate_accounts WHERE id = NEW.corporate_account_id;
      IF v_commission_rate IS NULL THEN
        SELECT (value #>> '{}')::NUMERIC INTO v_commission_rate FROM platform_config WHERE key = 'commission_rate';
        v_commission_rate := COALESCE(v_commission_rate, 0.15);
      END IF;
      v_commission_amount := ROUND(v_final_fare_trc * v_commission_rate);
    END IF;

    v_commission_amount := GREATEST(0, LEAST(v_commission_amount, v_final_fare_trc));
    v_driver_earnings := v_final_fare_trc - v_commission_amount;

    SELECT per_ride_cap_trc, monthly_budget_trc, current_month_spent
      INTO v_cap, v_budget, v_spent
      FROM corporate_accounts WHERE id = NEW.corporate_account_id;
    IF COALESCE(v_cap, 0) > 0 AND v_final_fare_trc > v_cap THEN
      RAISE WARNING 'corporate ride % final fare % exceeds per-ride cap % — charged, needs reconciliation',
        NEW.id, v_final_fare_trc, v_cap;
    END IF;
    IF COALESCE(v_budget, 0) > 0 AND COALESCE(v_spent, 0) + v_final_fare_trc > v_budget THEN
      RAISE WARNING 'corporate ride % pushes monthly spend over budget (% + % > %) — charged, needs reconciliation',
        NEW.id, v_spent, v_final_fare_trc, v_budget;
    END IF;

    v_customer_account_id := ensure_wallet_account(v_corp_owner_id, 'corporate_cash');
    v_driver_account_id := ensure_wallet_account(v_driver_user_id, 'tricicoin');
    v_platform_account_id := ensure_wallet_account(v_platform_user_id, 'platform_revenue');

    SELECT balance INTO v_customer_balance FROM wallet_accounts WHERE id = v_customer_account_id FOR UPDATE;
    SELECT balance INTO v_driver_balance FROM wallet_accounts WHERE id = v_driver_account_id FOR UPDATE;
    SELECT balance INTO v_platform_balance FROM wallet_accounts WHERE id = v_platform_account_id FOR UPDATE;

    INSERT INTO ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id, description, created_by)
    VALUES (gen_random_uuid(), 'corporate_ride_payment:' || NEW.id::TEXT, 'ride_payment', 'posted', 'ride', NEW.id,
            'Pago corporativo viaje #' || LEFT(NEW.id::TEXT, 8), v_corp_owner_id)
    RETURNING id INTO v_txn_id;

    INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after) VALUES
      (v_txn_id, v_customer_account_id, -v_final_fare_trc, v_customer_balance - v_final_fare_trc),
      (v_txn_id, v_driver_account_id,   v_driver_earnings, v_driver_balance + v_driver_earnings),
      (v_txn_id, v_platform_account_id, v_commission_amount, v_platform_balance + v_commission_amount);

    UPDATE wallet_accounts SET balance = balance - v_final_fare_trc WHERE id = v_customer_account_id;
    UPDATE wallet_accounts SET balance = balance + v_driver_earnings WHERE id = v_driver_account_id;
    UPDATE wallet_accounts SET balance = balance + v_commission_amount WHERE id = v_platform_account_id;

    INSERT INTO corporate_rides (corporate_account_id, ride_id, employee_user_id, fare_trc)
    VALUES (NEW.corporate_account_id, NEW.id, NEW.customer_id, v_final_fare_trc);

    PERFORM set_config('app.trusted_corporate_update', '1', true);
    UPDATE corporate_accounts
    SET current_month_spent = current_month_spent + v_final_fare_trc
    WHERE id = NEW.corporate_account_id;

  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'handle_corporate_ride_completion failed for ride %: % % — ride completion preserved; corporate payment needs reconciliation',
      NEW.id, SQLSTATE, SQLERRM;
  END;

  RETURN NEW;
END;
$function$;
