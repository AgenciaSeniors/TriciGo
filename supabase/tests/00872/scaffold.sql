-- Scaffold of the 00872 rehearsal: the one of ../00844/charge.sql (a shipment from the booking to the charge with the real
-- functions: 00848, 00849 and the charge of production) with 00844 applied, the policies and triggers of production on rides,
-- and the functions 00872 patches or leans on (live-bodies.sql, whose md5 is compared at the end). run.sh stands in this folder.
-- Stand-ins: who may get an SMS, the emails that can be written to, the trusted contacts.
\set link after
\ir ../00844/charge.sql
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00844_business_recipient_message_and_link.sql

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS canceled_by uuid, ADD COLUMN IF NOT EXISTS cancellation_reason_code text, ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS searching_seen_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS passenger_phone text,
  ADD COLUMN IF NOT EXISTS cancellation_fee_cup integer, ADD COLUMN IF NOT EXISTS cancellation_fee_trc integer,
  ADD COLUMN IF NOT EXISTS gps_override_requested_at timestamptz, ADD COLUMN IF NOT EXISTS gps_override_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS proximity_pickup_notified_at timestamptz, ADD COLUMN IF NOT EXISTS proximity_dropoff_notified_at timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS sms_notifications_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS cancellation_count integer, ADD COLUMN IF NOT EXISTS last_cancellation_at timestamptz;
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS current_location geography;
ALTER TABLE public.ride_transitions ADD COLUMN IF NOT EXISTS actor_id uuid, ADD COLUMN IF NOT EXISTS actor_role public.user_role;
CREATE TABLE IF NOT EXISTS public.ride_assist (ride_id uuid PRIMARY KEY, help_requested_at timestamptz, owner_id uuid, owner_opened_at timestamptz);
CREATE TABLE public.customer_profiles (user_id uuid PRIMARY KEY, rating_avg numeric DEFAULT 5);
CREATE TABLE public.cancellation_fee_configs (service_type text, is_active boolean, free_cancel_window_s integer);
CREATE TABLE public.cancellation_rating_events (user_id uuid, ride_id uuid, rating_value numeric, role_at_event text, reason text, created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX ON public.cancellation_rating_events (user_id, ride_id) WHERE ride_id IS NOT NULL;
CREATE TABLE public.valid_transitions (from_status public.ride_status, to_status public.ride_status, allowed_roles public.user_role[]);
INSERT INTO public.valid_transitions SELECT f::public.ride_status, 'canceled', r::public.user_role[] FROM (VALUES
  ('searching', '{customer,admin,super_admin}'), ('accepted', '{customer,driver,admin,super_admin}'), ('driver_en_route', '{customer,driver,admin,super_admin}'),
  ('arrived_at_pickup', '{customer,driver,admin,super_admin}'), ('in_progress', '{admin,driver,customer,super_admin}'), ('arrived_at_destination', '{admin,super_admin}')) AS v(f, r);
CREATE TABLE public.ride_messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  sender_id uuid NOT NULL, body text NOT NULL, read_at timestamptz);
CREATE TABLE public.ride_location_events (ride_id uuid, driver_id uuid, location geography, heading numeric, speed numeric,
  recorded_at timestamptz DEFAULT now(), received_at timestamptz DEFAULT now());
CREATE OR REPLACE FUNCTION public._ops_acting_on(p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public._sms_abroad_allowed(p_kind text, p_phone text, p_user uuid, p_ride uuid, p_event text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE OR REPLACE FUNCTION public.can_send_sms(p_user uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE OR REPLACE FUNCTION public.get_driver_user_id(p_driver uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT user_id FROM public.driver_profiles WHERE id = p_driver $$;
CREATE OR REPLACE FUNCTION public._user_mailable_email(p_user uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT lower(full_name) || '@example.invalid' FROM public.users WHERE id = p_user $$;

DROP TRIGGER trg_enforce_ride_transition ON public.rides;
DROP FUNCTION IF EXISTS public.write_transition();
-- The ones 00816 or 00849 brought are replaced by the same bodies.
\ir live-bodies.sql
REVOKE ALL ON FUNCTION public._support_ride_push(text, uuid, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_enforce_ride_transition BEFORE UPDATE OF status ON public.rides FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.enforce_ride_transition();
CREATE TRIGGER trg_enforce_ride_update_columns BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.enforce_ride_update_columns();
CREATE TRIGGER trg_push_ride_status AFTER UPDATE OF status ON public.rides FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.notify_ride_status_change();
CREATE CONSTRAINT TRIGGER trg_push_ride_completed AFTER UPDATE OF status ON public.rides DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed') EXECUTE FUNCTION public.notify_ride_status_change('at_commit');
CREATE TRIGGER trg_sms_ride_status AFTER UPDATE OF status ON public.rides FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.notify_ride_status_sms();
CREATE TRIGGER trg_notify_gps_override AFTER UPDATE OF gps_override_requested_at ON public.rides FOR EACH ROW
  WHEN (NEW.gps_override_requested_at IS NOT NULL AND NEW.gps_override_requested_at IS DISTINCT FROM OLD.gps_override_requested_at) EXECUTE FUNCTION public.notify_rider_gps_override_request();
CREATE TRIGGER trg_send_delivery_receipt AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'completed' AND NEW.ride_mode = 'cargo' AND OLD.status IS DISTINCT FROM 'completed') EXECUTE FUNCTION public.send_delivery_receipt_email();
CREATE TRIGGER trg_ride_messages_push AFTER INSERT ON public.ride_messages FOR EACH ROW EXECUTE FUNCTION public.notify_new_chat_message();
CREATE TRIGGER trg_proximity AFTER INSERT ON public.ride_location_events FOR EACH ROW EXECUTE FUNCTION public.check_proximity_notification();

-- The policies of production on a ride, read on 2027-01-01, and the one of its messages.
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ride_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select_customer ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()) OR (SELECT is_admin()));
CREATE POLICY r_admin_select ON public.rides FOR SELECT USING ((SELECT is_admin()));
CREATE POLICY r_select_driver ON public.rides FOR SELECT USING (driver_id IN (SELECT driver_profiles.id FROM driver_profiles WHERE driver_profiles.user_id = (SELECT auth.uid())));
CREATE POLICY r_insert ON public.rides FOR INSERT WITH CHECK (customer_id = (SELECT auth.uid()));
CREATE POLICY r_update ON public.rides FOR UPDATE USING (customer_id = (SELECT auth.uid())
  OR driver_id IN (SELECT driver_profiles.id FROM driver_profiles WHERE driver_profiles.user_id = (SELECT auth.uid())) OR (SELECT is_admin()));
CREATE POLICY rm_select ON public.ride_messages FOR SELECT USING (ride_id IN (SELECT id FROM public.rides WHERE customer_id = (SELECT auth.uid())));
GRANT SELECT, INSERT, UPDATE ON public.rides, public.ride_messages TO authenticated;
GRANT SELECT ON public.rides, public.driver_profiles TO anon, authenticated;
INSERT INTO public.customer_profiles (user_id) SELECT id FROM public.users;
UPDATE public.users SET phone = '+5350000006' WHERE id = 'f0000000-0000-4000-8000-000000000006';
-- The moto of Fede.
INSERT INTO public.vehicles (id, driver_id, type, make, model, color, plate_number) VALUES ('f3000000-0000-4000-8000-000000000006', 'f1000000-0000-4000-8000-000000000006', 'moto', 'Suzuki', 'GN', 'rojo', 'B123456');
RESET SESSION AUTHORIZATION;

DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('get_delivery_details_for_ride', '51b8f914f8cffcd9bee3202e268f4173'),
    ('get_ride_contact_info', 'f2f8070e023aa750365ad578c2478e1c'),
    ('get_ride_party_profiles', 'eafe1e7954b7e829ecec5572895fa6e2'),
    ('is_ride_party', 'bd590fb4a11688064745ba625829e3aa'),
    ('_ride_context_for_caller', '826331ee1be732c71ef99af7a5c1208e'),
    ('get_driver_position', '1a675e081d0c6f3919ced833c3ee1634'),
    ('get_driver_position_v2', '47b27730ed380c164b81c80a7a0b24e1'),
    ('mark_ride_messages_read', 'a0d8b3f2954040238723137bc7d4e399'),
    ('notify_ride_status_change', '80550451c12466cc2f26f65c1c4e2280'),
    ('notify_ride_status_sms', '025b1e953bdbb327648ad0d4413290b6'),
    ('notify_new_chat_message', 'd4eff2a8b151d5445d6984bc5c6569fe'),
    ('check_proximity_notification', '4c03b6ef957a0e40c63eb20a403ed0d8'),
    ('notify_rider_gps_override_request', '919ef4587bcf09fcc9690b63d5a375ea'),
    ('send_delivery_receipt_email', '74abee2cf4a87acb3c3f045bb520575b'),
    ('cleanup_orphan_searching_rides', 'bed6fb24039abad4880f0ca9826caaba'),
    ('cancel_ride', '8556a6474d9be344070b1ef4df06022d'),
    ('touch_searching_ride', '39fb08ebc4eef6110b8e29fd11f123c3'),
    ('enforce_ride_update_columns', '4b08ffa8e2df4e03e991cd0f888bb2d6'),
    ('enforce_ride_transition', 'e1fcdfde7a8b8ddf40835ff9105a3677'),
    ('_support_ride_push', '6c76e4ed818883ee43730d4b25b0ab11')
  ) AS e(name, want) LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'scaffold: not the production body: %', v_bad; END IF;
END
$same$;
