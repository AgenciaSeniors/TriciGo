-- Scaffold of the 00873 rehearsal: the one of 00849 (company A with 100,000 CUP at 1,000 per dollar, the booking and
-- the real complete_ride_and_pay) with that migration applied, and on top of it what answers when a parcel is not
-- delivered, with the bodies of production: live-bodies.sql, the recipient's messages of 00844 and the owner of a ride
-- of 00683. run.sh stands in this folder, so awk finds the migrations.
-- Stand-ins: the dispatch of a freed driver, the pushes, the SMS and the emails write down what they were asked.
\ir ../00849/scaffold.sql
CREATE SCHEMA IF NOT EXISTS net;
GRANT USAGE, CREATE ON SCHEMA net TO tricigo_owner;
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00849_business_delivery_charge.sql

ALTER TABLE public.rides ADD COLUMN vehicle_id uuid, ADD COLUMN canceled_by uuid, ADD COLUMN share_token_expires_at timestamptz;
ALTER TABLE public.users ADD COLUMN sms_notifications_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.business_pilot_accounts ADD COLUMN message_name text;
ALTER TABLE public.service_type_configs ADD COLUMN free_wait_minutes integer DEFAULT 5, ADD COLUMN per_wait_minute_rate_cup integer DEFAULT 0;
ALTER TABLE public.pricing_rules ADD COLUMN per_wait_minute_rate_cup integer;
CREATE TABLE public.ride_location_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_id uuid NOT NULL,
  location geography NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ride_assist (ride_id uuid PRIMARY KEY REFERENCES public.rides(id), owner_id uuid, owner_assigned_at timestamptz,
  owner_opened_at timestamptz, owners_tried uuid[] NOT NULL DEFAULT '{}', all_missed_alert_at timestamptz);
CREATE UNIQUE INDEX rides_one_active_per_driver ON public.rides (driver_id)
  WHERE status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination');

CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO public.http_calls (label, body) VALUES (regexp_replace(url, '^.*/', ''), body) RETURNING n $$;
CREATE FUNCTION public.check_rate_limit(p_key text, p_max_requests integer, p_window_seconds integer)
  RETURNS TABLE(allowed boolean, current_count integer, reset_at timestamptz) LANGUAGE sql AS $$ SELECT true, 1, now() $$;
CREATE FUNCTION public._user_mailable_email(p_user_id uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'somebody@example.invalid'::text $$;
CREATE FUNCTION public.can_send_sms(p_user_id uuid, p_max_per_hour integer DEFAULT 10) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public._sms_abroad_allowed(p_kind text, p_phone text, p_user_id uuid, p_ride_id uuid, p_event text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.get_driver_user_id(p_driver_profile_id uuid) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT user_id FROM public.driver_profiles WHERE id = p_driver_profile_id $$;
CREATE TABLE public.freed_drivers (n bigserial, driver_id uuid);
CREATE FUNCTION public.dispatch_searching_rides_for_driver(p_driver_profile_id uuid) RETURNS jsonb LANGUAGE sql AS
$$ INSERT INTO public.freed_drivers (driver_id) VALUES (p_driver_profile_id); SELECT '{}'::jsonb $$;
-- 00831: a ride that ends keeps its link, or none. The one of 00848 is from before.
\set f `awk '/FUNCTION (public[.])?set_share_token_expiry\(/ { on = 1 } on { print } on && /^\$[a-z]*\$/ { exit }' ../../migrations/00135_*.sql`
:f
\ir ../../migrations/00831_shared_link_survives_the_end.sql
DROP FUNCTION public._assist_claim_or_refuse(uuid);
\set f `awk '/^CREATE OR REPLACE FUNCTION public._assist_claim_or_refuse\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00683_*.sql`
:f
\set f `awk '/^CREATE OR REPLACE FUNCTION public.(_business_shipment_account|_business_recipient_sms|_business_link_revoke)\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { on = 0 }' ../../migrations/00844_*.sql`
:f
\ir live-bodies.sql
\set f `awk '/^CREATE OR REPLACE FUNCTION public._ride_wait_starts_at\(/ { on = 1 } on { print } on && /\$fn\$;$/ { exit }' ../../migrations/00740_*.sql`
:f
-- The one of 00845 has four columns. The states are the ones of 00104.
ALTER TABLE public.ride_disputes ADD COLUMN ride_id uuid UNIQUE REFERENCES public.rides(id),
  ADD CONSTRAINT chk_dispute_status_valid CHECK (status IN ('open', 'under_review', 'resolved_rider', 'resolved_driver', 'escalated', 'closed'));

-- rides_set_vehicle (00713): a new ride takes the vehicle the driver has chosen now. Here, always another one.
CREATE FUNCTION public.chosen_vehicle() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.driver_id IS NOT NULL THEN NEW.vehicle_id := 'c9000000-0000-4000-8000-000000000009'; END IF; RETURN NEW; END $$;
CREATE TRIGGER rides_set_vehicle BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.chosen_vehicle();
-- The first of production (00634): the migration checks that its own trigger comes after it.
CREATE FUNCTION public.tg_rides_client_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
CREATE TRIGGER trg_rides_require_delivery_proof BEFORE UPDATE OF status ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_require_delivery_proof();
CREATE TRIGGER trg_push_ride_status AFTER UPDATE OF status ON public.rides FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.notify_ride_status_change();
CREATE CONSTRAINT TRIGGER trg_push_ride_completed AFTER UPDATE OF status ON public.rides DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed') EXECUTE FUNCTION public.notify_ride_status_change('at_commit');
CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.notify_ride_status_sms();
CREATE TRIGGER trg_send_delivery_receipt AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'completed' AND NEW.ride_mode = 'cargo' AND OLD.status IS DISTINCT FROM 'completed') EXECUTE FUNCTION public.send_delivery_receipt_email();
DROP TRIGGER trg_redispatch_searching_on_ride_freed ON public.rides;
CREATE TRIGGER trg_redispatch_searching_on_ride_freed AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (OLD.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') AND NEW.status IN ('completed', 'canceled') AND NEW.driver_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_redispatch_searching_on_ride_freed();

-- Hugo is the super admin.
INSERT INTO public.users (id, role, full_name) VALUES ('30000000-0000-4000-8000-000000000009', 'super_admin', 'Hugo');
RESET SESSION AUTHORIZATION;
DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES ('complete_ride_and_pay', 'e94fc0e15abaf913e2f418d688c15202'),
    ('is_super_admin', '5655a4615e92e8b1e323d06c7566b058'),
    ('is_ops_staff', 'd6774e4677be1072e66b247492e9cb9a'),
    ('_ops_allow', '4762cf93cce4a747dc420cf3cdd7c7e9'),
    ('_support_ride_push', '6c76e4ed818883ee43730d4b25b0ab11'),
    ('_support_send', 'b3629c7af8796787cb828e654d994716'),
    ('_wait_charge_for', '92a37a823809263cd70bdb7781a1296c'),
    ('cancel_ride', '8556a6474d9be344070b1ef4df06022d'),
    ('admin_cancel_ride', '31ec7299e61d01e3dd9a0923684bcfc1'),
    ('validate_delivery_otp', 'f7ff1d74e04c3429c4e40542445a51e4'),
    ('tg_rides_require_delivery_proof', 'fae9a2d6d5279c09776b7f383d3e5520'),
    ('tg_rides_service_type_active', 'e912d6c3a5f553fa4a518a5822e4362a'),
    ('tg_redispatch_searching_on_ride_freed', '97283c1dd46d529810292e0c9ed9de8e'),
    ('notify_ride_status_change', '80550451c12466cc2f26f65c1c4e2280'),
    ('notify_ride_status_sms', '025b1e953bdbb327648ad0d4413290b6'),
    ('send_delivery_receipt_email', '74abee2cf4a87acb3c3f045bb520575b'),
    ('_assist_claim_or_refuse', '316d59ca9db378b143caeb10447ac2dd'),
    ('_business_recipient_sms', '63c64e5f33d48117c10ad7736c2b0803'),
    ('_business_link_revoke', 'a0d7b3f958d02215efc6547ae1d2be6d')) AS e(name, want)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'scaffold: not the production body: %', v_bad; END IF;
END
$same$;
\ir from-00872.sql
\ir from-00870.sql
