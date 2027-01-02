-- Scaffold of the rehearsal of 00879. The SMS watchdogs as the scaffold of 00810 leaves them; and the notice of a parcel, the
-- claim of a business and the answer of a repeated money operation, each one cut out of the migration that made it, with what
-- they call; and anonymize_old_rides() with the columns it touches. The three reports are here only for the migration to find
-- them: what they say is checked in reports-scaffold.sql. The bodies are the ones production has on 2027-01-01, by md5, and
-- the claim and the reports are as 00875 leaves them. run.sh stands in this folder, so awk finds the migrations.
\ir ../00810/scaffold.sql
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
SET SESSION AUTHORIZATION postgres;
INSERT INTO public.platform_config (key, value) VALUES ('sms_digits_balance_usd', '42.5');

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text NOT NULL DEFAULT '', role text NOT NULL DEFAULT 'customer',
  is_active boolean NOT NULL DEFAULT true, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.corporate_accounts (id uuid PRIMARY KEY);
INSERT INTO public.corporate_accounts VALUES ('aaaaaaaa-0000-4000-8000-00000000000a');
CREATE TABLE public.rides (id uuid PRIMARY KEY, customer_id uuid, dropoff_address text, corporate_account_id uuid DEFAULT 'aaaaaaaa-0000-4000-8000-00000000000a',
  pickup_at timestamptz, status text NOT NULL DEFAULT 'completed', created_at timestamptz NOT NULL DEFAULT now(), driver_id uuid, vehicle_id uuid, canceled_by uuid,
  pickup_address text, pickup_notes text, dropoff_notes text, cancellation_reason text, share_token text, excess_distance_reason text);
-- What else anonymize_old_rides() clears. Its own rehearsal (00792) has them whole: here, the columns it names.
CREATE TABLE public.ride_waypoints (id uuid, ride_id uuid, address text);
CREATE TABLE public.delivery_details (id uuid, ride_id uuid, pickup_description text, dropoff_description text, notes text, special_instructions text,
  package_description text, recipient_name text, recipient_phone text, delivery_otp text);
CREATE TABLE public.ride_disputes (id uuid, ride_id uuid, status text, description text, respondent_message text, resolution_notes text, admin_notes text);
CREATE TABLE public.ride_dispute_notes (dispute_id uuid, notes text);
CREATE TABLE public.lost_items (id uuid, ride_id uuid, status text, description text, driver_response text, return_location text, return_notes text, admin_notes text);
CREATE TABLE public.incident_reports (id uuid, ride_id uuid, status text, description text, resolution_notes text);
CREATE TABLE public.ride_messages (id uuid, ride_id uuid, body text);
CREATE TABLE public.support_tickets (id uuid, ride_id uuid, status text, subject text, description text);
CREATE TABLE public.ticket_messages (id uuid, ticket_id uuid, message text);
CREATE TABLE public.sms_log (id uuid, ride_id uuid, phone text, message_body text);
CREATE TABLE public.guest_ride_sms_claims (ride_id uuid, body text);
CREATE TABLE public.driver_cancellations (id uuid, ride_id uuid, needs_review boolean, reviewed_at timestamptz, note text, review_note text, reason_code text);
CREATE TABLE public.reviews (id uuid, ride_id uuid, comment text);
CREATE TABLE public.cancellation_rating_events (id uuid, ride_id uuid, reason text);
CREATE TABLE public.poi_import_queue (id uuid, ride_id uuid, status text, name text);
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('admin', 'super_admin')) $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc text, p_caller uuid, p_target uuid, p_outcome text, p_metadata jsonb) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;

-- cut FUNCTION FILE: the definition, until the line that closes its body.
\set f `awk '/FUNCTION public._third_party_person_name\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00635_*.sql`
:f
\set f `awk '/^CREATE TABLE IF NOT EXISTS public.admin_money_receipts/ { on = 1 } on { print } on && /^\);/ { exit }' ../../migrations/00864_*.sql`
:f
\set f `awk '/FUNCTION public._admin_money_claim\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00864_*.sql`
:f
REVOKE ALL ON FUNCTION public._admin_money_claim(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
\set f `awk '/FUNCTION public._support_send\(/ { on = 1 } on { print } on && /^;/ { exit }' ../00873/live-bodies.sql`
:f
\set f `awk '/FUNCTION public._business_parcel_tell_team\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00873_*.sql`
:f
REVOKE ALL ON FUNCTION public._business_parcel_tell_team(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._business_parcel_tell_team(uuid, text) TO service_role;
CREATE TABLE public.ride_dispute_escalations (id uuid, dispute_id uuid, status text, reason text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 1000));
CREATE TABLE public.business_corrections (request_key uuid, ride_id uuid, amount_cup integer, reason text NOT NULL, dispute_id uuid);
CREATE TABLE public.admin_actions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid, action text NOT NULL, target_type text NOT NULL, target_id text NOT NULL,
  reason text, old_values jsonb, new_values jsonb, created_at timestamptz NOT NULL DEFAULT now());
-- The claim of 00875. Who may follow a shipment (00872) is a stand-in: everybody, as an admin of the business.
CREATE FUNCTION public._business_access(p_ride_id uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'admin'::text $$;
CREATE FUNCTION public._business_shipment_refused() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$;
\set f `awk '/^CREATE TABLE IF NOT EXISTS public.business_claims/ { on = 1 } on { print } on && /^\);/ { exit }' ../../migrations/00875_*.sql`
:f
\set f `awk '/FUNCTION public.open_business_claim\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00875_*.sql`
:f
REVOKE ALL ON FUNCTION public.open_business_claim(uuid, text, text, uuid) FROM PUBLIC, anon;
\ir retention.sql
\set f `awk '/FUNCTION public.get_platform_earnings\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../00875/live-bodies.sql`
:f
\set f `awk '/FUNCTION public.get_admin_dashboard_metrics\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../00875/live-bodies.sql`
:f
\set f `awk '/FUNCTION public._team_digest_totals\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../00875/live-bodies.sql`
:f
DO $m00875$
DECLARE
  c_owed CONSTANT text := 'commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0))';
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.get_platform_earnings()', 'public.get_admin_dashboard_metrics()'] LOOP
    EXECUTE regexp_replace(replace(pg_get_functiondef(f::regprocedure), 'SUM(rps.commission_amount)', 'SUM(rps.' || c_owed),
      '( +)(JOIN public\._panel_real_rides\(\) r ON r\.id = rps\.ride_id\n)', E'\\1\\2\\1LEFT JOIN public.business_extras x ON x.ride_id = r.id  -- 00875\n', 'g');
  END LOOP;
  EXECUTE replace(replace(pg_get_functiondef('public._team_digest_totals(date)'::regprocedure), 'sum(s.commission_amount)', 'sum(s.' || c_owed),
    '     JOIN completed c ON c.id = s.ride_id WHERE', E'     JOIN completed c ON c.id = s.ride_id\n     LEFT JOIN public.business_extras x ON x.ride_id = s.ride_id  -- 00875\n     WHERE');
END
$m00875$;
RESET SESSION AUTHORIZATION;

DO $check$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public._business_parcel_tell_team(uuid,text)', '595cb6f32523a243a347a05df8585eda'),
    ('public.open_business_claim(uuid,text,text,uuid)', '9fbd25abd9a9fe583515edddcefd0b55'),
    ('public._admin_money_claim(uuid,text,jsonb)', '547e7440b66159ba5ca33c778428dc48'),
    ('public.check_sms_login_flow()', '9c4f124253be31679508106a9b83ff3c'),
    ('public.check_sms_delivery_health()', 'bf6f70fa0eccf6204f901585a6231ff3'),
    ('public.alert_sms_insufficient_credit(text,numeric)', 'ff4d0ef846e4d798e1cca57a1cbfc1ce'),
    ('public.get_platform_earnings()', '96e9b62a4aa48bb6f09c82d9fa878621'),
    ('public.get_admin_dashboard_metrics()', '1f1a9ca6e1ebaa54f6cb4e77f3a80d1a'),
    ('public._team_digest_totals(date)', 'c45d987e10f00e48c63f0e8be29b3f4e'),
    ('public.anonymize_old_rides()', '568c179a10bc1c28e29508c5a0e48980')) v(fn, md5) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(r.fn)) IS DISTINCT FROM r.md5 THEN
      RAISE EXCEPTION 'scaffold: % is not the body of production (md5 %)', r.fn, (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(r.fn));
    END IF;
  END LOOP;
END
$check$;
