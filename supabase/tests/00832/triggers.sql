-- The triggers of rides that see a change of price, with the names and the columns they have in production
-- (pg_get_triggerdef, 2026-12-25). The names matter: they fire in that order.
SET ROLE postgres;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
CREATE TRIGGER rides_validate_promo_discount BEFORE INSERT OR UPDATE OF promo_code_id, discount_amount_cup, shared_ride, shared_ride_seats_occupied, dropoff_location, corporate_account_id
  ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_promo_discount();
CREATE TRIGGER trg_enforce_ride_update_columns BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.enforce_ride_update_columns();
CREATE TRIGGER trg_rides_validate_corporate BEFORE INSERT OR UPDATE OF corporate_account_id, payment_method, estimated_fare_trc ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_corporate();
CREATE TRIGGER trg_rides_validate_insurance BEFORE INSERT OR UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_insurance();
RESET ROLE;
