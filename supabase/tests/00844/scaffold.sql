-- Scaffold of the 00844 rehearsal: the one of 00675 (users and the corporate tables with every live policy,
-- grant and helper) with 00675 and 00722 applied, plus what the message to the recipient, the public page
-- and the link of a ride read. The DDL of business_pilot_accounts (00840) and business_holds (00847) is copied:
-- charge.sql has the real ones. net.http_post writes each SMS in public.sms instead of sending it. accept(),
-- driver_leaves(), complete() and anonymize() are what accept_ride_v2, 00753, complete_ride_and_pay (00831)
-- and anonymize_old_rides write in the columns of the link, as their owner.
\ir ../00675/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
ALTER TABLE public.corporate_accounts ADD COLUMN allowed_service_types text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.rides ADD COLUMN service_type text NOT NULL DEFAULT 'moto_standard',
  ADD COLUMN ride_mode text NOT NULL DEFAULT 'passenger';
GRANT UPDATE ON public.rides TO authenticated;
GRANT ALL ON public.rides TO service_role;
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL REFERENCES public.users(id),
  action text NOT NULL, target_type text NOT NULL, target_id text NOT NULL,
  old_values jsonb, new_values jsonb, reason text, created_at timestamptz NOT NULL DEFAULT now());
\ir ../../migrations/00675_corporate_employee_write_policies.sql
\ir ../../migrations/00722_corporate_allowed_ride_kinds.sql
-- As the project has been since before 2026-10-30: a new table is born open to every client role, so
-- the REVOKE of the migration is what closes it.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
RESET SESSION AUTHORIZATION;

CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO PUBLIC;
CREATE SCHEMA net AUTHORIZATION tricigo_owner;

SET SESSION AUTHORIZATION tricigo_owner;
CREATE TABLE public.business_pilot_accounts (
  corporate_account_id uuid PRIMARY KEY REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  enrolled   boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.business_pilot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_pilot_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_pilot_accounts TO service_role;

ALTER TABLE public.users ADD COLUMN is_test boolean NOT NULL DEFAULT false, ADD COLUMN avatar_url text;
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), rating_avg numeric);
CREATE TABLE public.vehicles (id uuid PRIMARY KEY, driver_id uuid, make text, model text, color text, plate_number text, type text);
CREATE TABLE public.ride_disputes (ride_id uuid, opened_by uuid, status text);
ALTER TABLE public.rides
  ADD COLUMN driver_id uuid REFERENCES public.driver_profiles(id), ADD COLUMN vehicle_id uuid,
  ADD COLUMN share_token text, ADD COLUMN share_token_expires_at timestamptz, ADD COLUMN delivery_recipient_notified_at timestamptz,
  ADD COLUMN estimated_duration_s integer NOT NULL DEFAULT 600,
  ADD COLUMN pickup_lat double precision, ADD COLUMN pickup_lng double precision, ADD COLUMN pickup_address text,
  ADD COLUMN dropoff_lat double precision, ADD COLUMN dropoff_lng double precision, ADD COLUMN dropoff_address text,
  ADD COLUMN accepted_at timestamptz, ADD COLUMN pickup_at timestamptz, ADD COLUMN arrived_at_destination_at timestamptz,
  ADD COLUMN completed_at timestamptz, ADD COLUMN canceled_at timestamptz;
CREATE UNIQUE INDEX idx_rides_share_token ON public.rides (share_token) WHERE share_token IS NOT NULL;
-- Production's policies for a rider and a driver (00001).
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.driver_profiles TO authenticated;
CREATE POLICY r_select ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()) OR is_admin()
  OR driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())));
CREATE POLICY r_update ON public.rides FOR UPDATE USING (customer_id = (SELECT auth.uid()) OR is_admin()
  OR driver_id IN (SELECT id FROM public.driver_profiles WHERE user_id = (SELECT auth.uid())));
CREATE TABLE public.delivery_details (ride_id uuid NOT NULL REFERENCES public.rides(id), recipient_name text, recipient_phone text,
  delivery_otp text, package_description text, package_category text, pickup_photo_url text, delivery_photo_url text);
CREATE TABLE public.rpc_attempt_log (id bigserial PRIMARY KEY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid,
  outcome text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rate_limits (key text, window_start timestamptz, count integer, PRIMARY KEY (key, window_start));
CREATE TABLE public.cron_http_calls (request_id bigint PRIMARY KEY, jobname text NOT NULL, url text NOT NULL, called_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.business_holds (
  ride_id              uuid PRIMARY KEY REFERENCES public.rides(id),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  amount_cup           integer NOT NULL CHECK (amount_cup > 0),
  anchor_usd_cents     numeric NOT NULL CHECK (anchor_usd_cents >= 0),
  unbacked_cup         integer NOT NULL CHECK (unbacked_cup >= 0),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  CHECK ((status = 'active') = (closed_at IS NULL))
);

CREATE TABLE public.sms (id bigserial PRIMARY KEY, phone text, text text, event text, job text);
-- rehearsal.no_key: the vault has no service key. rehearsal.http_down: the queue fails for one of the texts.
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS
  $f$ SELECT CASE WHEN current_setting('rehearsal.no_key', true) = '1' THEN NULL ELSE 'test-service-key' END $f$;
CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
  RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE v_id bigint;
BEGIN
  IF body->>'event_type' = current_setting('rehearsal.http_down', true) THEN RAISE EXCEPTION 'the queue is down'; END IF;
  IF url NOT LIKE '%/functions/v1/send-sms' OR headers->>'apikey' <> 'test-service-key' THEN RAISE EXCEPTION 'not a call to send-sms'; END IF;
  INSERT INTO public.sms (phone, text, event) VALUES (body->>'phone', body->>'body', body->>'event_type') RETURNING id INTO v_id;
  RETURN v_id;
END $f$;

\ir live-bodies.sql

CREATE FUNCTION public.accept(p_ride uuid, p_driver uuid DEFAULT 'd1d1d1d1-0000-4000-8000-000000000001') RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET status = 'accepted', driver_id = p_driver, accepted_at = now() WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.driver_leaves(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET status = 'searching', driver_id = NULL, accepted_at = NULL WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.complete(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET status = 'completed', completed_at = now(), share_token = share_token WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.anonymize(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ UPDATE public.rides SET share_token = NULL, pickup_address = 'ANONYMIZED' WHERE id = p_ride RETURNING 'ok' $f$;
CREATE FUNCTION public.texts() RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ SELECT string_agg(text, ' // ' ORDER BY id) FROM public.sms $f$;
CREATE FUNCTION public.token(p_ride uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
  $f$ SELECT share_token FROM public.rides WHERE id = p_ride $f$;

-- Company A (Ana's, with Beto and Cora) is in the pilot; B (Dani's) is an ordinary one.
INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled) VALUES ('aaaaaaaa-0000-4000-8000-00000000000a', true);
UPDATE public.users SET full_name = 'Cora Mesa', is_test = false WHERE id = 'c0000000-0000-4000-8000-000000000003';
UPDATE public.users SET is_test = true WHERE id = 'b0000000-0000-4000-8000-000000000002';
INSERT INTO public.users (id, full_name) VALUES ('11110000-0000-4000-8000-000000000001', 'Raúl Conductor'), ('11110000-0000-4000-8000-000000000002', 'Otro Conductor');
INSERT INTO public.driver_profiles (id, user_id, rating_avg) VALUES
  ('d1d1d1d1-0000-4000-8000-000000000001', '11110000-0000-4000-8000-000000000001', 4.8),
  ('d1d1d1d1-0000-4000-8000-000000000002', '11110000-0000-4000-8000-000000000002', 4.7);
-- 1: a shipment of the pilot, by Cora. 2: a delivery of the same company with no hold. 3: Cora's own delivery.
-- 4: a shipment by Beto, a test account. 5: Cora's own ride. The gate of a company's rides is off for these rows.
ALTER TABLE public.rides DISABLE TRIGGER trg_rides_validate_corporate;
INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, ride_mode, pickup_address, dropoff_address, estimated_fare_cup, estimated_fare_trc) VALUES
  ('99999999-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003', NULL, 'cash', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-00000000000a', 'corporate', 'cargo', 'Obispo 55', 'Línea 12', 3000, 3000),
  ('99999999-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000003', NULL, 'cash', 'passenger', 'Obispo 55', 'Línea 12', 3000, 3000);
ALTER TABLE public.rides ENABLE TRIGGER trg_rides_validate_corporate;
INSERT INTO public.delivery_details (ride_id, recipient_name, recipient_phone, delivery_otp, package_description)
  SELECT id, 'Yanet Ruiz', '+5352223344', '4821', 'Una pizza' FROM public.rides WHERE ride_mode = 'cargo';
INSERT INTO public.business_holds (ride_id, corporate_account_id, amount_cup, anchor_usd_cents, unbacked_cup)
  SELECT id, corporate_account_id, 3000, 300, 0 FROM public.rides WHERE id IN ('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-000000000004');
RESET SESSION AUTHORIZATION;
