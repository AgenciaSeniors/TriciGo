-- Minimal 00759 rehearsal. Reuse the verified 00734 scaffold (including the 00180
-- body and the same Supabase default function privileges), then install 00734 as baseline.
-- No live reads are performed by this task. Vehicle columns follow 00001; the maintained
-- and legacy counters deliberately disagree in tests.sql.
\ir ../00734/scaffold.sql
-- The rehearsal user creates the schema; postgres owns it but has no database CREATE privilege.
CREATE SCHEMA baseline AUTHORIZATION postgres;
SET ROLE postgres;
\ir ../../migrations/00734_finished_ride_driver_for_rider.sql
ALTER TABLE public.driver_profiles ADD COLUMN total_rides integer NOT NULL DEFAULT 9999;
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY,
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  make text NOT NULL,
  model text NOT NULL,
  color text NOT NULL,
  plate_number text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.vehicles TO authenticated;
CREATE TABLE baseline.functions AS
  SELECT p.proname, p.prosrc, p.proacl::text, p.proconfig::text, p.prosecdef
  FROM pg_proc p
  WHERE p.oid IN ('public.get_assigned_driver_info(uuid)'::regprocedure,
                 'public.get_finished_ride_driver(uuid)'::regprocedure);
RESET ROLE;
