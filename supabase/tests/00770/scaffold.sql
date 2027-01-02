\ir ../00769/scaffold.sql
SET ROLE postgres;
\ir ../../migrations/00769_guest_ride_slots.sql
-- Simulate the later ACL rollout in this disposable database only.
ALTER TABLE rides DROP CONSTRAINT rides_guest_booking_rollout;
UPDATE platform_config SET value = 'true' WHERE key = 'guest_rides_enabled';
RESET ROLE;
CREATE SCHEMA extensions AUTHORIZATION postgres;
CREATE EXTENSION pgcrypto SCHEMA extensions;
SET ROLE postgres;
ALTER TABLE users ADD COLUMN full_name text, ADD COLUMN is_test boolean NOT NULL DEFAULT false,
  ADD COLUMN is_active boolean NOT NULL DEFAULT true;
CREATE TABLE auth.users (id uuid PRIMARY KEY, phone text, phone_confirmed_at timestamptz);
CREATE TABLE vehicles (id uuid PRIMARY KEY, make text, model text, plate_number text);
ALTER TABLE rides ADD COLUMN vehicle_id uuid REFERENCES vehicles(id), ADD COLUMN accepted_at timestamptz;
CREATE TABLE rate_limits (key text NOT NULL, window_start timestamptz NOT NULL,
  count integer NOT NULL, PRIMARY KEY (key, window_start));
CREATE TABLE sms_queue (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, job text NOT NULL, body jsonb NOT NULL);
CREATE FUNCTION get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'fixture'::text $$;
CREATE FUNCTION cron_http_post(p_jobname text, url text, headers jsonb, body jsonb, timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO sms_queue (job, body) VALUES (p_jobname, body) RETURNING id;
$$;
RESET ROLE;
