-- A shipment of the pilot from the booking to the charge, with the real functions: the scaffold of 00849 with that
-- migration applied, the link of a ride, and the complete_ride_and_pay of production. run.sh stands in this
-- folder, so that awk finds the files that scaffold reads. -v link=before leaves out 00831 (the control).
\ir ../00849/scaffold.sql
CREATE SCHEMA net AUTHORIZATION tricigo_owner;
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00849_business_delivery_charge.sql
ALTER TABLE public.rides ADD COLUMN share_token_expires_at timestamptz, ADD COLUMN delivery_recipient_notified_at timestamptz,
  ADD COLUMN vehicle_id uuid, ADD COLUMN pickup_lat double precision, ADD COLUMN pickup_lng double precision,
  ADD COLUMN dropoff_lat double precision, ADD COLUMN dropoff_lng double precision;
CREATE TABLE public.rate_limits (key text, window_start timestamptz, count integer, PRIMARY KEY (key, window_start));
CREATE TABLE public.cron_http_calls (request_id bigint PRIMARY KEY, jobname text NOT NULL, url text NOT NULL);
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO public.http_calls (label, body) VALUES ('sms', body) RETURNING n $$;
-- What the page reads and that scaffold does not have.
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS id uuid, ADD COLUMN IF NOT EXISTS make text, ADD COLUMN IF NOT EXISTS model text,
  ADD COLUMN IF NOT EXISTS color text, ADD COLUMN IF NOT EXISTS plate_number text, ADD COLUMN IF NOT EXISTS type text;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_url text, ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS rating_avg numeric;
\ir live-bodies.sql
SELECT :'link' <> 'before' AS now \gset
\if :now
  \ir ../../migrations/00831_shared_link_survives_the_end.sql
\endif
RESET SESSION AUTHORIZATION;
