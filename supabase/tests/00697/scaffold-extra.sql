-- supabase/tests/00697/scaffold-extra.sql
-- Additions to the 00660 rehearsal chain for 00697. Columns and tables mirror prod (2026-11-20).
SET ROLE tricigo_owner;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS sms_notifications_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS is_split boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS arrived_at_destination_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS estimated_fare_trc integer,
  ADD COLUMN IF NOT EXISTS final_fare_trc integer,
  ADD COLUMN IF NOT EXISTS cancellation_fee_cup integer,
  ADD COLUMN IF NOT EXISTS cancellation_fee_trc integer,
  ADD COLUMN IF NOT EXISTS pickup_notes text,
  ADD COLUMN IF NOT EXISTS dropoff_notes text,
  ADD COLUMN IF NOT EXISTS actual_distance_m integer,
  ADD COLUMN IF NOT EXISTS actual_duration_s integer,
  ADD COLUMN IF NOT EXISTS surge_multiplier numeric NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS wallet_ratio numeric,
  ADD COLUMN IF NOT EXISTS wallet_amount_cup integer;

CREATE TABLE public.ride_splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  accepted_at timestamptz
);
CREATE TABLE public.sms_log (user_id uuid, created_at timestamptz NOT NULL DEFAULT now());
-- Only the columns tg_rides_client_write_guard (00634) reads.
CREATE TABLE public.ride_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id),
  opened_by uuid,
  status text NOT NULL DEFAULT 'open'
);
GRANT SELECT ON public.ride_disputes TO authenticated;

-- 00671's helper; only its "false" matters here (no ops staff in these tests).
CREATE OR REPLACE FUNCTION public._ops_acting_on(p_ride_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $f$ SELECT false $f$;

\ir live-bodies.sql

-- The prod triggers, as pg_get_triggerdef printed them.
CREATE TRIGGER trg_enforce_ride_update_columns BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ride_update_columns();
CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status) EXECUTE FUNCTION public.notify_ride_status_sms();
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
RESET ROLE;
