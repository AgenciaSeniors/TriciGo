-- On top of the scaffold of 00801: the columns of a trip that the passengers' assistant reads (types as in production).
ALTER TABLE public.rides
  ADD COLUMN estimated_fare_cup integer NOT NULL DEFAULT 0, ADD COLUMN discount_amount_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN cancellation_fee_cup integer NOT NULL DEFAULT 0, ADD COLUMN cancellation_reason text, ADD COLUMN cancellation_reason_code text,
  ADD COLUMN is_scheduled boolean DEFAULT false, ADD COLUMN scheduled_at timestamptz, ADD COLUMN scheduled_notified boolean DEFAULT false,
  ADD COLUMN requester_rides_along boolean NOT NULL DEFAULT true,
  ALTER COLUMN pickup_location DROP NOT NULL;      -- the trips of these checks have none: nothing here reads it
