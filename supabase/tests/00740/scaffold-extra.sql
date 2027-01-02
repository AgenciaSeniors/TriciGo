-- Added to the 00739 rehearsal's base for 00740: what the wait charge and 00726's no-show read.
SET ROLE postgres;
ALTER TABLE public.service_type_configs
  ADD COLUMN IF NOT EXISTS free_wait_minutes integer, ADD COLUMN IF NOT EXISTS per_wait_minute_rate_cup integer;
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS wait_time_minutes integer NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS wait_time_charge_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount_cup integer NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS insurance_selected boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS insurance_premium_cup integer NOT NULL DEFAULT 0;
CREATE TABLE public.pricing_rules (service_type text NOT NULL, is_active boolean NOT NULL DEFAULT true,
  per_wait_minute_rate_cup integer, time_window_start time, time_window_end time, day_of_week integer[]);
CREATE TABLE public.ride_pricing_snapshots (ride_id uuid NOT NULL, snapshot_type text NOT NULL, total integer);
-- 00726's table, as it creates it, without the columns the no-show does not read.
CREATE TABLE public.driver_cancellations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL,
  driver_profile_id uuid NOT NULL, kind text NOT NULL, counted boolean NOT NULL DEFAULT false,
  pause_until timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public._ride_trail_finish_proof(p_ride_id uuid) RETURNS jsonb LANGUAGE sql AS $f$ SELECT '{"ok": false}'::jsonb $f$;
CREATE FUNCTION public._driver_cancel_pause_enabled() RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$;
-- Moto: 5 free minutes, 100 CUP a minute; 79 in the band of the morning.
UPDATE public.service_type_configs SET free_wait_minutes = 5, per_wait_minute_rate_cup = 100;
INSERT INTO public.service_type_configs (slug, name_es, name_en, free_wait_minutes, per_wait_minute_rate_cup)
SELECT 'moto_standard', 'Moto', 'Moto', 5, 100 WHERE NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = 'moto_standard');
RESET ROLE;
