-- Scaffold of the rehearsal of migration 00841: the scaffold of 00815, with 00815 itself applied
-- over it, plus what a split ride needs: rides.is_split and ride_splits (00031, the columns the
-- function reads or complete_ride_and_pay writes).
\ir ../00815/scaffold.sql

SET ROLE postgres;
\ir ../../migrations/00815_completed_push_tricicoin.sql

ALTER TABLE public.rides ADD COLUMN is_split boolean NOT NULL DEFAULT false;
CREATE TABLE public.ride_splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides (id) ON DELETE CASCADE,
  share_pct numeric(5,2) NOT NULL DEFAULT 0,
  amount_trc integer,
  payment_status text NOT NULL DEFAULT 'pending',
  accepted_at timestamptz
);
RESET ROLE;

-- The scaffold must have the body 00815 leaves: any other would make the rehearsal test another function.
DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure)
     IS DISTINCT FROM '5c674aa03360086d2ed4979e3213aaff' THEN
    RAISE EXCEPTION 'scaffold: notify_ride_status_change is not the body 00815 leaves';
  END IF;
END
$check$;
