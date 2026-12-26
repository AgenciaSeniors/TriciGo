-- The triggers of rides that see a change of price, with the names and the columns they have in production
-- (pg_get_triggerdef, 2026-12-26). The names matter: they fire in that order.
SET ROLE postgres;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
CREATE TRIGGER rides_validate_promo_discount BEFORE INSERT OR UPDATE OF promo_code_id, discount_amount_cup, shared_ride, shared_ride_seats_occupied, dropoff_location, corporate_account_id
  ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_promo_discount();
CREATE TRIGGER trg_enforce_ride_update_columns BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.enforce_ride_update_columns();
CREATE TRIGGER trg_rides_business_price_fixed BEFORE UPDATE OF corporate_account_id, payment_method, service_type, estimated_fare_cup, estimated_fare_trc, promo_code_id, discount_amount_cup, shared_ride, shared_ride_seats_occupied, dropoff_location
  ON public.rides FOR EACH ROW WHEN (OLD.corporate_account_id IS NOT NULL
    AND (NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
      OR NEW.service_type IS DISTINCT FROM OLD.service_type OR NEW.estimated_fare_cup IS DISTINCT FROM OLD.estimated_fare_cup
      OR NEW.estimated_fare_trc IS DISTINCT FROM OLD.estimated_fare_trc OR NEW.discount_amount_cup IS DISTINCT FROM OLD.discount_amount_cup))
  EXECUTE FUNCTION public.tg_rides_business_price_fixed();
CREATE TRIGGER trg_rides_validate_corporate BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate();
CREATE TRIGGER trg_rides_validate_corporate_change BEFORE UPDATE OF corporate_account_id, payment_method, estimated_fare_trc
  ON public.rides FOR EACH ROW WHEN (NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
    OR COALESCE(NULLIF(NEW.estimated_fare_trc, 0), NULLIF(NEW.estimated_fare_cup, 0), 0) > COALESCE(NULLIF(OLD.estimated_fare_trc, 0), NULLIF(OLD.estimated_fare_cup, 0), 0))
  EXECUTE FUNCTION public.tg_rides_validate_corporate();
CREATE TRIGGER trg_rides_validate_insurance BEFORE INSERT OR UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_insurance();
RESET ROLE;
