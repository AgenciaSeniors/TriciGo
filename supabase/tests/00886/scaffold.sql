-- On top of the scaffold of 00801: the columns of a trip that the passengers' assistant reads (types as in production).
ALTER TABLE public.rides
  ADD COLUMN estimated_fare_cup integer NOT NULL DEFAULT 0, ADD COLUMN discount_amount_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN cancellation_fee_cup integer NOT NULL DEFAULT 0, ADD COLUMN cancellation_reason text, ADD COLUMN cancellation_reason_code text,
  ADD COLUMN is_scheduled boolean DEFAULT false, ADD COLUMN scheduled_at timestamptz, ADD COLUMN scheduled_notified boolean DEFAULT false,
  ADD COLUMN requester_rides_along boolean NOT NULL DEFAULT true, ADD COLUMN is_split boolean DEFAULT false,
  ALTER COLUMN pickup_location DROP NOT NULL;      -- the trips of these checks have none: nothing here reads it
-- Of postgres, as in production, and nobody reads them with their own session.
SET ROLE postgres;
-- As 00872 answers: here, of every shipment of a business, who asked for it has left.
CREATE TABLE public.business_holds (ride_id uuid PRIMARY KEY, corporate_account_id uuid);
CREATE TABLE public.corporate_employees (corporate_account_id uuid NOT NULL, user_id uuid NOT NULL, is_active boolean NOT NULL DEFAULT true);
CREATE FUNCTION public._business_requester_left(p_ride_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
  AS $$ SELECT EXISTS (SELECT 1 FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id WHERE h.ride_id = p_ride_id AND r.customer_id = auth.uid()) $$;
REVOKE ALL ON public.business_holds, public.corporate_employees FROM anon, authenticated;
RESET ROLE;
