-- What charges the company of a corporate ride when it is completed: production's body, which is the
-- one of 00447 without its comments (md5 b9aad3bb14cd7a3f25ff0f64a35b2d89, the one 00678 asks for), and
-- the trigger of 00151. complete_ride_and_pay writes the final snapshot before it (00678).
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

CREATE TRIGGER trg_corporate_ride_completion
  AFTER UPDATE ON public.rides
  FOR EACH ROW
  WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.payment_method = 'corporate')
  EXECUTE FUNCTION public.handle_corporate_ride_completion();
