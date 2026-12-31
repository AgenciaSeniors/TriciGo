-- Start from the existing passenger cancellation RPC and its actual version guard.
\ir ../00753/scaffold.sql
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00753_redispatch_on_driver_cancel.sql
RESET SESSION AUTHORIZATION;

-- Simulate the two transactional trigger effects not installed by the older scaffold.
-- Give the passenger a deterministic rating change so both star comparisons matter.
SET ROLE postgres;
CREATE FUNCTION rehearsal.rating_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- As apply_user_rating does: the role of the account says which profile it writes.
  IF (SELECT role FROM public.users WHERE id = NEW.user_id) = 'driver' THEN
    UPDATE public.driver_profiles SET rating_avg = 4.60 WHERE user_id = NEW.user_id;
  ELSE
    UPDATE public.customer_profiles SET rating_avg = 4.60 WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rating_update AFTER INSERT ON public.cancellation_rating_events
  FOR EACH ROW WHEN (NEW.rating_value IS NOT NULL) EXECUTE FUNCTION rehearsal.rating_update();

CREATE TABLE rehearsal.cancel_notices (ride_id uuid);
CREATE FUNCTION rehearsal.record_cancel_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rehearsal.cancel_notices VALUES (NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER cancel_notice AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (NEW.status = 'canceled') EXECUTE FUNCTION rehearsal.record_cancel_notice();

-- now() is constant for the duration of the test block, including the exact boundary.
CREATE FUNCTION rehearsal.seed(age interval, prior boolean DEFAULT true)
RETURNS public.rides LANGUAGE plpgsql AS $$
DECLARE
  r public.rides;
  passenger uuid := gen_random_uuid();
  driver_user uuid := gen_random_uuid();
  driver uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.users(id,role,cancellation_count)
    VALUES (passenger,'customer',0), (driver_user,'driver',0);
  INSERT INTO public.customer_profiles(user_id,rating_avg) VALUES (passenger,4.80);
  INSERT INTO public.driver_profiles(id,user_id) VALUES (driver,driver_user);
  INSERT INTO public.vehicles(driver_id,type) VALUES (driver,'moto');
  INSERT INTO public.rides(id,customer_id,driver_id,status,pickup_location,dropoff_location,accepted_at)
    VALUES (gen_random_uuid(),passenger,driver,'accepted','POINT(-82.36 23.13)',
            'POINT(-82.38 23.14)',now() - age) RETURNING * INTO r;
  INSERT INTO public.ride_offers(ride_id,driver_profile_id,expires_at)
    VALUES (r.id,driver,now() + interval '1 minute');
  IF prior THEN
    INSERT INTO public.cancellation_rating_events(user_id,ride_id,role_at_event)
      VALUES (passenger,gen_random_uuid(),'customer');
  END IF;
  RETURN r;
END $$;
RESET ROLE;
