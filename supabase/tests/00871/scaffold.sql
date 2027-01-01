-- Start from the existing passenger cancellation RPC and its actual version guard.
\ir ../00753/scaffold.sql
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00753_redispatch_on_driver_cancel.sql
RESET SESSION AUTHORIZATION;

-- The two trigger effects that the older scaffold does not install. The rating is the real one: the three
-- functions of production (md5 read on 2026-12-31), also for an event without stars.
SET ROLE postgres;
CREATE TABLE public.reviews (id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, reviewee_id uuid,
  rating smallint, is_visible boolean DEFAULT true);
\ir live-rating.sql
CREATE TRIGGER trg_cancellation_rating_event_apply AFTER INSERT OR UPDATE OR DELETE ON public.cancellation_rating_events
  FOR EACH ROW EXECUTE FUNCTION public.tg_cancellation_rating_event_apply();
-- The caller reads their own rows and no others, as in production.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select_own ON public.users FOR SELECT USING (id = (SELECT auth.uid()));
CREATE POLICY cp_select ON public.customer_profiles FOR SELECT USING (user_id = (SELECT auth.uid()));
CREATE POLICY dp_select_own ON public.driver_profiles FOR SELECT USING (user_id = (SELECT auth.uid()));
GRANT SELECT ON public.users, public.customer_profiles, public.driver_profiles TO authenticated;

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
  -- 4.80 today, and 4.50 with a cancellation of 3 stars.
  INSERT INTO public.reviews(reviewee_id,rating) SELECT passenger, stars FROM unnest(ARRAY[5,5,5,5,4]) stars;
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
