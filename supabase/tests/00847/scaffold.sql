-- Scaffold of the 00847 rehearsal: the one of 00845 with that migration applied, plus what the holds
-- read of a ride, its transitions (the trigger of production writes one per change of status),
-- rpc_attempt_log (00123) and a stub of pg_cron (../00845/cron.sql). Company A is in the pilot with 100,000 CUP credited
-- at 1,000 CUP per dollar. D is Beto's, not in the pilot, and Ana also belongs to it.
\ir ../00845/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00845_business_account_and_staff_credit.sql
ALTER TABLE public.rides ADD COLUMN pickup_at timestamptz;
CREATE TABLE public.ride_transitions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id), from_status public.ride_status, to_status public.ride_status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public.write_transition() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.ride_transitions (ride_id, from_status, to_status) VALUES (NEW.id, OLD.status, NEW.status);
  END IF; RETURN NEW; END $$;
CREATE TRIGGER trg_enforce_ride_transition BEFORE UPDATE OF status ON public.rides FOR EACH ROW EXECUTE FUNCTION public.write_transition();
CREATE TABLE public.rpc_attempt_log (id bigserial PRIMARY KEY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN NULL;
END; $$;
-- A ledger that fails when a check asks for it.
CREATE FUNCTION public.ledger_down() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF current_setting('rehearsal.ledger_down', true) = '1' THEN RAISE EXCEPTION USING MESSAGE = 'the ledger is down'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER ledger_down BEFORE INSERT ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION public.ledger_down();
-- 00388 dispatches the other searches when a ride with a driver ends, and dispatch_ride locks them. This one
-- only writes what it finds: the reserve has to be whole still, or the business stays locked meanwhile.
CREATE TABLE public.redispatch_saw (hold_status text);
CREATE FUNCTION public.tg_redispatch_searching_on_ride_freed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN
  INSERT INTO public.redispatch_saw SELECT h.status FROM public.business_holds h WHERE h.ride_id = NEW.id; RETURN NEW; END $$;
CREATE TRIGGER trg_redispatch_searching_on_ride_freed AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (OLD.status = 'accepted' AND NEW.status = 'canceled' AND NEW.driver_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_redispatch_searching_on_ride_freed();
RESET SESSION AUTHORIZATION;

\ir ../00845/cron.sql

SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000005', false);
SELECT public.admin_credit_business('aaaaaaaa-0000-4000-8000-00000000000a', 100000, 'Transfer 0001', 'Recibo 17');
SELECT set_config('request.jwt.claim.sub', '', false);
INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by)
  VALUES ('dddddddd-0000-4000-8000-00000000000d', 'a0000000-0000-4000-8000-000000000001', 'employee', 'b0000000-0000-4000-8000-000000000002');
-- Shipments of company A, by Cora. Until S7 the guard of 00840 lets nobody create one, so it is off here.
ALTER TABLE public.rides DISABLE TRIGGER trg_rides_validate_corporate;
INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, ride_mode, status, estimated_fare_cup, estimated_fare_trc)
  SELECT ('99999999-0000-4000-8000-00000000000' || n)::uuid, 'c0000000-0000-4000-8000-000000000003',
         'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'cargo', 'searching', 3000, 3000 FROM generate_series(1, 4) n;
INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, status, estimated_fare_cup, estimated_fare_trc) VALUES
  ('99999999-0000-4000-8000-000000000007', 'c0000000-0000-4000-8000-000000000003', NULL, 'cash', 'searching', 3000, 3000),
  ('99999999-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000002', 'dddddddd-0000-4000-8000-00000000000d', 'corporate', 'searching', 100, 100);
ALTER TABLE public.rides ENABLE TRIGGER trg_rides_validate_corporate;
