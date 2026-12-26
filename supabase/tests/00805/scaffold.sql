-- Scaffold of the rehearsal of migration 00805 (the two booking functions, TG-10). run.sh loads 00773's
-- scaffold first: rides, delivery_details and ride_waypoints with their RLS, grants and live guards, and
-- its labelled stand-ins (dispatch_ride, 500 CUP per stop, the client guard on rides). This file adds the
-- columns 00805 is about and the two functions, from their own migrations.
SET ROLE postgres;

-- A dropped column in the middle of rides keeps its slot in the row type, and a function that fills the
-- row by position has to skip it. wallet_ratio (00112) has a type modifier.
ALTER TABLE public.rides ADD COLUMN dropped_later integer;
ALTER TABLE public.rides
  ADD COLUMN wallet_ratio numeric(3,2) DEFAULT 0,
  ADD COLUMN shared_ride boolean NOT NULL DEFAULT false,
  ADD COLUMN is_split boolean NOT NULL DEFAULT false,
  ADD COLUMN corporate_account_id uuid;
ALTER TABLE public.rides DROP COLUMN dropped_later;

-- 00769, word for word: the guest columns and their two constraints.
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS requester_rides_along boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS passenger_name text,
  ADD COLUMN IF NOT EXISTS passenger_phone text;
ALTER TABLE public.rides ADD CONSTRAINT rides_guest_contact_check CHECK (
      (requester_rides_along AND passenger_name IS NULL AND passenger_phone IS NULL)
      OR (NOT requester_rides_along AND ride_mode = 'passenger'
        AND NOT COALESCE(is_scheduled, false) AND scheduled_at IS NULL
        AND NOT shared_ride AND NOT is_split AND corporate_account_id IS NULL
        AND (
          (passenger_name IS NULL AND passenger_phone IS NULL
            AND status IN ('completed', 'canceled', 'disputed')
            AND customer_id = '00000000-0000-0000-0000-000000000099'::uuid
            AND pickup_address = 'ANONYMIZED' AND dropoff_address = 'ANONYMIZED')
          OR (passenger_name IS NOT NULL AND passenger_phone IS NOT NULL
            AND char_length(passenger_name) BETWEEN 1 AND 60
            AND passenger_name !~ '[[:cntrl:]]'
            AND passenger_name = btrim(regexp_replace(passenger_name, '[[:space:]]+', ' ', 'g'))
            AND (passenger_phone ~ '^\+53[56][0-9]{7}$'
              OR (passenger_phone !~ '^\+53' AND passenger_phone !~ '^\+[56][0-9]{7}$'
                AND passenger_phone ~ '^\+[1-9][0-9]{7,14}$')))
        )));
ALTER TABLE public.rides ADD CONSTRAINT rides_guest_booking_rollout CHECK (requester_rides_along);

\ir ../../migrations/00733_create_ride_with_delivery.sql
\ir ../../migrations/00773_create_ride_with_stops.sql
RESET ROLE;

-- The same two functions under another schema: tests.sql makes every booking with both and compares.
CREATE SCHEMA before_00805 AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA before_00805 TO authenticated;
SET ROLE postgres;
DO $copy$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.proname AS name, pg_get_functiondef(p.oid) AS def FROM pg_proc p
            WHERE p.oid IN ('public.create_ride_with_delivery(jsonb,jsonb,jsonb)'::regprocedure,
                            'public.create_ride_with_stops(jsonb,jsonb)'::regprocedure) LOOP
    EXECUTE replace(r.def, 'FUNCTION public.' || r.name, 'FUNCTION before_00805.' || r.name);
  END LOOP;
END
$copy$;
RESET ROLE;
