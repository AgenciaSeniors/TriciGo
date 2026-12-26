-- Scaffold of the 00849 rehearsal: the one of 00848 with that migration applied (company A with 100,000 CUP at
-- 1,000 per dollar, the real complete_ride_and_pay), the charge that runs in production and the bonus of 00414 and 00419 with
-- their triggers, and Fede as a driver. run.sh stands in this folder, so awk finds the migrations.
\ir ../00848/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00848_book_business_delivery.sql
ALTER TABLE public.corporate_rides ADD COLUMN ride_id uuid NOT NULL REFERENCES public.rides(id), ADD COLUMN employee_user_id uuid NOT NULL REFERENCES public.users(id),
  ADD CONSTRAINT corporate_rides_fare_trc_nonneg CHECK (fare_trc >= 0);
\set f `awk '/^CREATE OR REPLACE FUNCTION public.handle_corporate_ride_completion\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../00831/company-charge.sql`
:f
\set f `awk '/^CREATE OR REPLACE FUNCTION public.apply_cargo_bonus\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00414_*.sql`
:f
\set f `awk '/^CREATE OR REPLACE FUNCTION public.apply_cargo_completion_bonus\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00419_*.sql`
:f
CREATE TRIGGER trg_corporate_ride_completion AFTER UPDATE ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.payment_method = 'corporate') EXECUTE FUNCTION public.handle_corporate_ride_completion();
CREATE TRIGGER trg_apply_cargo_completion_bonus AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'completed' AND NEW.ride_mode = 'cargo' AND OLD.status IS DISTINCT FROM 'completed') EXECUTE FUNCTION public.apply_cargo_completion_bonus();
INSERT INTO public.driver_profiles (id, user_id) VALUES ('f1000000-0000-4000-8000-000000000006', 'f0000000-0000-4000-8000-000000000006');
RESET SESSION AUTHORIZATION;
DO $same$
BEGIN
  IF (SELECT string_agg(md5(prosrc), ',' ORDER BY proname COLLATE "C") FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND proname IN ('apply_cargo_bonus', 'apply_cargo_completion_bonus', 'handle_corporate_ride_completion'))
     <> 'c078e28ed656d79d11ec0a64b629f398,991f6bcc78d8d93849792c5d2134cde6,b9aad3bb14cd7a3f25ff0f64a35b2d89' THEN
    RAISE EXCEPTION 'scaffold: not the production bodies';
  END IF;
END
$same$;
