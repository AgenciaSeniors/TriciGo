-- Scaffold of the rehearsal of 00792: the rides columns anonymize_old_rides writes or that link a
-- ride to a person, the two rides triggers that fire on its UPDATE, and the function as it is live in
-- production (the 00427 body without its one inline comment: md5 fbb4851ce609f02b4f137da49a57dc0f).
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid REFERENCES public.users(id));
CREATE TABLE public.vehicles (id uuid PRIMARY KEY, driver_id uuid REFERENCES public.driver_profiles(id));
CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id),
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  service_type text NOT NULL DEFAULT 'triciclo_basico',
  status public.ride_status NOT NULL,
  ride_mode text NOT NULL DEFAULT 'passenger',
  pickup_location point NOT NULL DEFAULT point(-82.3666, 23.1357),
  pickup_address text NOT NULL,
  dropoff_location point NOT NULL DEFAULT point(-82.3830, 23.1394),
  dropoff_address text NOT NULL,
  estimated_fare_cup integer NOT NULL DEFAULT 2000,
  final_fare_cup integer,
  canceled_at timestamptz,
  canceled_by uuid REFERENCES public.users(id),
  cancellation_reason text,
  cancellation_reason_code text,
  share_token text,
  pickup_notes text,
  dropoff_notes text,
  is_scheduled boolean NOT NULL DEFAULT false,
  scheduled_at timestamptz,
  shared_ride boolean NOT NULL DEFAULT false,
  is_split boolean NOT NULL DEFAULT false,
  corporate_account_id uuid,
  requester_rides_along boolean NOT NULL DEFAULT true,
  passenger_name text,
  passenger_phone text,
  excess_distance_reason text,  -- 00267
  created_at timestamptz NOT NULL DEFAULT now()
);
-- 00769, verbatim (rides_guest_booking_rollout is left out so the guest row below can exist).
ALTER TABLE public.rides ADD CONSTRAINT rides_guest_contact_check CHECK (
      (requester_rides_along AND passenger_name IS NULL AND passenger_phone IS NULL)
      OR (NOT requester_rides_along AND ride_mode = 'passenger'
        AND NOT COALESCE(is_scheduled, false) AND scheduled_at IS NULL
        AND NOT shared_ride AND NOT is_split AND corporate_account_id IS NULL
        AND (
          (passenger_name IS NULL AND passenger_phone IS NULL
            AND status IN ('completed', 'canceled', 'disputed')
            AND customer_id = '00000000-0000-0000-0000-000000000099'::uuid
            AND pickup_address = 'ANONYMIZED' AND dropoff_address = 'ANONYMIZED')
          OR (passenger_name IS NOT NULL AND passenger_phone IS NOT NULL
            AND char_length(passenger_name) BETWEEN 1 AND 60
            AND passenger_name !~ '[[:cntrl:]]'
            AND passenger_name = btrim(regexp_replace(passenger_name, '[[:space:]]+', ' ', 'g'))
            AND (passenger_phone ~ '^\+53[56][0-9]{7}$'
              OR (passenger_phone !~ '^\+53' AND passenger_phone !~ '^\+[56][0-9]{7}$'
                AND passenger_phone ~ '^\+[1-9][0-9]{7,14}$')))
        )));
CREATE OR REPLACE FUNCTION public.tg_rides_guard_guest_contact()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.requester_rides_along IS DISTINCT FROM OLD.requester_rides_along THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'guest_ride_slot_immutable';
  END IF;
  -- The existing owner-run anonymizer reassigns the ride and scrubs its
  -- addresses in this update. Clear contact on that same historical row.
  IF NOT OLD.requester_rides_along AND current_user = 'postgres'
     AND OLD.created_at < now() - interval '730 days'
     AND OLD.status IN ('completed', 'canceled', 'disputed') AND NEW.status = OLD.status
     AND NEW.customer_id = '00000000-0000-0000-0000-000000000099'::uuid
     AND NEW.customer_id IS DISTINCT FROM OLD.customer_id
     AND NEW.pickup_address = 'ANONYMIZED' AND NEW.dropoff_address = 'ANONYMIZED'
     AND NEW.driver_id IS NULL AND NEW.share_token IS NULL THEN
    NEW.passenger_name := NULL;
    NEW.passenger_phone := NULL;
  ELSIF (NOT OLD.requester_rides_along AND NEW.customer_id IS DISTINCT FROM OLD.customer_id)
     OR NEW.passenger_name IS DISTINCT FROM OLD.passenger_name
     OR NEW.passenger_phone IS DISTINCT FROM OLD.passenger_phone THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'guest_ride_contact_immutable';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER rides_guest_contact_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_guard_guest_contact();
-- 00713 rides_set_vehicle, stand-in: only its first branch (a ride without a driver has no vehicle),
-- the one anonymize_old_rides reaches.
CREATE FUNCTION public.tg_rides_set_vehicle() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.driver_id IS NULL THEN NEW.vehicle_id := NULL; END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER rides_set_vehicle BEFORE INSERT OR UPDATE OF driver_id, vehicle_id ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_set_vehicle();

-- 00029 ride_waypoints and delivery_details (00014, 00084, 00085, 00505), with the production
-- columns. Their UPDATE triggers that anonymize_old_rides reaches: 00717 normalize phone
-- (verbatim), 00438 protect OTP (verbatim, over auth.uid()/is_admin() stand-ins) and a stand-in
-- of 00341/00386 trg_recalc_fare_on_waypoint_change (the real recalc returns early for a closed
-- ride; the stand-in adds 500 to an open ride's fare, so a write on an open ride would show).
CREATE TABLE public.ride_waypoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sort_order integer NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  address text NOT NULL,
  arrived_at timestamptz,
  departed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.delivery_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES public.rides(id),
  pickup_description text,
  dropoff_description text,
  package_type text,
  estimated_weight text,
  recipient_phone text,
  recipient_name text,
  delivery_photo_url text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  package_description text,
  estimated_weight_kg numeric(6,2),
  special_instructions text,
  package_category text,
  client_accompanies boolean DEFAULT false,
  delivery_vehicle_type text,
  pickup_photo_url text,
  delivery_otp text,
  delivery_otp_validated_at timestamptz
);
CREATE FUNCTION public.uid_stub() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public._normalize_recipient_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $fn$
DECLARE
  v_trimmed  text;
  v_cleaned  text;
  v_national text;
BEGIN
  IF p_phone IS NULL THEN
    RETURN NULL;
  END IF;
  v_trimmed := regexp_replace(p_phone, '^\s+|\s+$', '', 'g');
  v_cleaned := regexp_replace(v_trimmed, '[\s().-]', '', 'g');
  v_national := regexp_replace(v_cleaned, '^\+?53(?=\d{8}$)', '');
  IF v_national ~ '^[2-7]\d{7}$' THEN
    RETURN '+53' || v_national;
  END IF;
  IF v_cleaned !~ '^\+53' AND v_cleaned ~ '^\+[1-9]\d{7,14}$' THEN
    RETURN v_cleaned;
  END IF;
  RETURN v_trimmed;
END;
$fn$;
CREATE OR REPLACE FUNCTION public.tg_delivery_details_normalize_phone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  NEW.recipient_phone := public._normalize_recipient_phone(NEW.recipient_phone);
  RETURN NEW;
END;
$fn$;
CREATE TRIGGER trg_delivery_details_normalize_phone
  BEFORE INSERT OR UPDATE OF recipient_phone ON public.delivery_details
  FOR EACH ROW EXECUTE FUNCTION public.tg_delivery_details_normalize_phone();
CREATE OR REPLACE FUNCTION public.tg_delivery_details_protect_otp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF is_admin() THEN RETURN NEW; END IF;
  IF uid_stub() IS NULL THEN RETURN NEW; END IF;
  IF current_setting('app.trusted_delivery_update', true) = '1' THEN RETURN NEW; END IF;
  NEW.delivery_otp              := OLD.delivery_otp;
  NEW.delivery_otp_validated_at := OLD.delivery_otp_validated_at;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_delivery_details_protect_otp
  BEFORE UPDATE ON public.delivery_details
  FOR EACH ROW EXECUTE FUNCTION public.tg_delivery_details_protect_otp();
CREATE FUNCTION public.tg_recalc_fare_on_waypoint_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  UPDATE public.rides SET estimated_fare_cup = estimated_fare_cup + 500
   WHERE id = COALESCE(NEW.ride_id, OLD.ride_id)
     AND status NOT IN ('completed', 'canceled', 'disputed');
  RETURN COALESCE(NEW, OLD);
END
$fn$;
CREATE TRIGGER trg_recalc_fare_on_waypoint_change
  AFTER INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();
-- Money rows tied to rides, to prove the function never touches them.
CREATE TABLE public.wallet_accounts (id uuid PRIMARY KEY, user_id uuid, balance integer NOT NULL);
CREATE TABLE public.ledger_transactions (id uuid PRIMARY KEY, reference_id uuid, user_id uuid, description text);

-- Live in production.
CREATE OR REPLACE FUNCTION public.anonymize_old_rides()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_updated bigint;
  v_anon_id CONSTANT uuid := '00000000-0000-0000-0000-000000000099';
  v_threshold timestamptz := now() - interval '730 days';
BEGIN
  WITH upd AS (
    UPDATE public.rides SET
      customer_id         = v_anon_id,
      driver_id           = NULL,
      pickup_address      = 'ANONYMIZED',
      dropoff_address     = 'ANONYMIZED',
      cancellation_reason = NULL,
      share_token         = NULL
    WHERE created_at < v_threshold
      AND status IN ('completed', 'canceled', 'disputed')
      AND (customer_id <> v_anon_id OR pickup_address <> 'ANONYMIZED')
    RETURNING id
  )
  SELECT COUNT(*) INTO v_updated FROM upd;

  RETURN jsonb_build_object(
    'anonymized_rows', v_updated,
    'threshold_date', v_threshold,
    'ran_at', now()
  );
END;
$function$;
RESET ROLE;
-- 00342. CREATE OR REPLACE keeps them; the migration asserts they do not change.
REVOKE EXECUTE ON FUNCTION public.anonymize_old_rides() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.anonymize_old_rides() TO service_role;

-- Seed. Ana = passenger, Beto = the driver's user, D = driver profile, V = vehicle.
INSERT INTO public.users VALUES
  ('00000000-0000-0000-0000-000000000099', 'Anonimo'),
  ('a0000000-0000-0000-0000-00000000000a', 'Ana'),
  ('b0000000-0000-0000-0000-00000000000b', 'Beto');
INSERT INTO public.driver_profiles VALUES ('d0000000-0000-0000-0000-00000000000d', 'b0000000-0000-0000-0000-00000000000b');
INSERT INTO public.vehicles VALUES ('e0000000-0000-0000-0000-00000000000e', 'd0000000-0000-0000-0000-00000000000d');
INSERT INTO public.rides (id, customer_id, driver_id, vehicle_id, status, pickup_address, dropoff_address,
  final_fare_cup, canceled_at, canceled_by, cancellation_reason, cancellation_reason_code, share_token,
  pickup_notes, dropoff_notes, created_at) VALUES
  -- R1: old ride the passenger canceled with a driver assigned.
  ('10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'canceled', 'Calle 23 #100', 'Hotel Nacional',
   NULL, now() - interval '800 days', 'a0000000-0000-0000-0000-00000000000a', 'cambie de planes', 'changed_plans', 'tok1',
   'Llamar a Ana al 55551234', 'Porton verde', now() - interval '800 days'),
  -- R2: old ride the 00427 body already anonymized, still canceled by the driver's user.
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000099', NULL, NULL, 'canceled',
   'ANONYMIZED', 'ANONYMIZED', NULL, now() - interval '900 days', 'b0000000-0000-0000-0000-00000000000b', NULL,
   'too_far', NULL, NULL, NULL, now() - interval '900 days'),
  -- R3: old completed ride.
  ('10000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'completed', 'Capitolio', 'Malecon', 2500, NULL, NULL, NULL, NULL, 'tok3',
   NULL, 'Entre L y M', now() - interval '750 days'),
  -- R4: recent canceled ride: not touched.
  ('10000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'canceled', 'Vedado', 'Playa', NULL, now() - interval '10 days',
   'a0000000-0000-0000-0000-00000000000a', 'x', NULL, 'tok4', 'nota', NULL, now() - interval '10 days'),
  -- R5: old ride stuck in progress: not touched.
  ('10000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'in_progress', 'A', 'B', NULL, NULL, NULL, NULL, NULL, NULL,
   'nota', NULL, now() - interval '800 days');
-- R6: old guest ride (00769): its guard clears the guest contact in the same UPDATE.
INSERT INTO public.rides (id, customer_id, status, pickup_address, dropoff_address, final_fare_cup,
  requester_rides_along, passenger_name, passenger_phone, created_at) VALUES
  ('10000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-00000000000a', 'completed', 'X', 'Y', 1800,
   false, 'Luis Perez', '+5355551234', now() - interval '760 days');

-- R7: old ride the dcbaf7078 body of 00792 already unlinked; only its stop and its package
-- details still hold text about a person.
INSERT INTO public.rides (id, customer_id, status, pickup_address, dropoff_address, final_fare_cup, created_at) VALUES
  ('10000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000099', 'completed',
   'ANONYMIZED', 'ANONYMIZED', 3000, now() - interval '1000 days');
INSERT INTO public.ride_waypoints (ride_id, sort_order, latitude, longitude, address) VALUES
  ('10000000-0000-0000-0000-000000000001', 1, 23.1401, -82.3601, 'Calle Ficticia 42, casa de Persona Prueba'),
  ('10000000-0000-0000-0000-000000000003', 1, 23.1402, -82.3602, 'Casa de Ana, Calle 8'),
  ('10000000-0000-0000-0000-000000000004', 1, 23.1404, -82.3604, 'Parada reciente'),
  ('10000000-0000-0000-0000-000000000005', 1, 23.1405, -82.3605, 'Parada abierta'),
  ('10000000-0000-0000-0000-000000000007', 1, 23.1407, -82.3607, 'Calle Ficticia 7');
INSERT INTO public.delivery_details (ride_id, pickup_description, dropoff_description, package_type, estimated_weight,
  recipient_phone, recipient_name, delivery_photo_url, notes, package_description, estimated_weight_kg,
  special_instructions, package_category, delivery_vehicle_type, pickup_photo_url, delivery_otp) VALUES
  ('10000000-0000-0000-0000-000000000003', 'Porton azul', 'Al lado de la bodega', 'box', '2kg',
   '+5355551234', 'Persona Prueba', 'https://x/d3.jpg', 'Llamar a Persona Prueba', 'Zapatos', 2.0,
   'Dejar con el vecino', 'parcel', 'moto', 'https://x/p3.jpg', '1234'),
  ('10000000-0000-0000-0000-000000000004', 'a', 'b', 'box', '1kg', '+5355550000', 'Reciente', NULL, 'nota r4',
   'x', 1.0, 'y', 'parcel', 'moto', NULL, '4444'),
  ('10000000-0000-0000-0000-000000000005', 'a', 'b', 'box', '1kg', '+5355550005', 'Abierto', NULL, 'nota r5',
   'x', 1.0, 'y', 'parcel', 'moto', NULL, '5555'),
  ('10000000-0000-0000-0000-000000000007', 'c', 'd', 'document', NULL, '+5355550007', 'Destinatario Siete',
   NULL, 'nota r7', 'Papeles', NULL, 'Tocar fuerte', 'document', 'auto', NULL, '7777');
INSERT INTO public.wallet_accounts VALUES
  ('f0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000a', 4000);
INSERT INTO public.ledger_transactions VALUES
  ('f1000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003',
   'a0000000-0000-0000-0000-00000000000a', 'Viaje de Ana');

-- ── Cross-review round 2 (B1): every other table that points at rides(id) and keeps free text
-- about a place or a person. Production columns only where the routine reads or writes them;
-- triggers that its UPDATE reaches, verbatim or as stand-ins that would show a wrong write.
SET ROLE postgres;
-- Records a side effect a trigger would have had (a push, a rating recompute).
CREATE TABLE public.side_effects (what text NOT NULL, ref uuid);
CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN NEW.updated_at := now(); RETURN NEW; END $fn$;

-- 00038 ride_disputes (+00102 fare columns, 00104 status CHECK), 00400/00673 column lockdown
-- (verbatim except auth.uid()/_ops_acting_on stand-ins), 00673 close-escalations (stand-in).
CREATE TABLE public.ride_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id),
  opened_by uuid NOT NULL REFERENCES public.users(id),
  reason text NOT NULL,
  description text NOT NULL,
  evidence_urls text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open',
  priority text NOT NULL DEFAULT 'normal',
  respondent_id uuid REFERENCES public.users(id),
  respondent_message text,
  respondent_evidence_urls text[] NOT NULL DEFAULT '{}',
  respondent_replied_at timestamptz,
  resolution text,
  resolution_notes text,
  refund_amount_trc integer,
  refund_transaction_id uuid,
  assigned_to uuid REFERENCES public.users(id),
  admin_notes text,
  sla_first_response_at timestamptz,
  sla_resolution_deadline timestamptz,
  support_ticket_id uuid,
  incident_report_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  resolved_at timestamptz,
  ride_estimated_fare_trc integer,
  ride_final_fare_trc integer,
  CONSTRAINT one_dispute_per_ride UNIQUE (ride_id),
  CONSTRAINT chk_dispute_status_valid CHECK (status IN
    ('open', 'under_review', 'resolved_rider', 'resolved_driver', 'escalated', 'closed'))
);
CREATE FUNCTION public._ops_acting_on(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public.tg_ride_disputes_protect_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF is_admin() OR public._ops_acting_on(NEW.id) THEN
    RETURN NEW;
  END IF;
  IF uid_stub() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'under_review' THEN
    NEW.status := OLD.status;
  END IF;
  NEW.description             := OLD.description;
  NEW.resolution_notes        := OLD.resolution_notes;
  NEW.admin_notes             := OLD.admin_notes;
  NEW.refund_amount_trc       := OLD.refund_amount_trc;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER set_ride_disputes_updated_at BEFORE UPDATE ON public.ride_disputes
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_ride_disputes_protect_columns BEFORE UPDATE ON public.ride_disputes
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_disputes_protect_columns();
CREATE FUNCTION public.tg_ride_disputes_close_escalations() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN INSERT INTO public.side_effects VALUES ('dispute_status_trigger', NEW.id); RETURN NEW; END $fn$;
CREATE TRIGGER trg_ride_disputes_close_escalations AFTER UPDATE OF status ON public.ride_disputes
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_disputes_close_escalations();

-- 00041 lost_items; the 00457 push trigger as a stand-in (it pushes on a status or driver_found
-- change); the 00653 client guard as a stand-in (clients only).
CREATE TABLE public.lost_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id),
  reporter_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid NOT NULL REFERENCES public.users(id),
  description text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  photo_urls text[] DEFAULT '{}',
  status text NOT NULL DEFAULT 'reported',
  driver_response text,
  driver_found boolean,
  return_fee_cup integer,
  return_location text,
  return_notes text,
  admin_notes text,
  resolved_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT chk_lost_item_status CHECK (
    status IN ('reported','driver_notified','found','not_found','return_arranged','returned','closed'))
);
CREATE TRIGGER trg_lost_items_updated_at BEFORE UPDATE ON public.lost_items
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE FUNCTION public.notify_lost_item_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status
     OR NEW.driver_found IS DISTINCT FROM OLD.driver_found) THEN
    INSERT INTO public.side_effects VALUES ('lost_item_push', NEW.id);
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER trg_lost_item_notifications AFTER INSERT OR UPDATE ON public.lost_items
  FOR EACH ROW EXECUTE FUNCTION public.notify_lost_item_change();
CREATE FUNCTION public.tg_lost_items_client_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'lost_item_column';
END $fn$;
CREATE TRIGGER trg_lost_items_client_guard BEFORE INSERT OR UPDATE ON public.lost_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_lost_items_client_guard();

-- 00001 incident_reports (incident_status enum).
CREATE TYPE public.incident_status AS ENUM ('open', 'investigating', 'resolved', 'dismissed');
CREATE TABLE public.incident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid REFERENCES public.rides(id),
  reported_by uuid NOT NULL REFERENCES public.users(id),
  description text NOT NULL,
  evidence_urls text[] NOT NULL DEFAULT '{}',
  status public.incident_status NOT NULL DEFAULT 'open',
  resolved_at timestamptz,
  resolution_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 00005 ride_messages + 00202 length CHECK.
CREATE TABLE public.ride_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.users(id),
  body text NOT NULL CONSTRAINT ride_messages_body_length_check CHECK (length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 00014 support_tickets / ticket_messages; 00663 client update guard (clients only, stand-in).
CREATE TABLE public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  ride_id uuid REFERENCES public.rides(id),
  category text NOT NULL,
  subject text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  resolved_at timestamptz
);
CREATE TABLE public.ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.users(id),
  message text NOT NULL,
  is_admin boolean DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.tg_support_tickets_client_update_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'ticket_column_staff_only';
END $fn$;
CREATE TRIGGER trg_support_tickets_client_update_guard BEFORE UPDATE ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.tg_support_tickets_client_update_guard();

-- 00032 sms_log, 00770 guest_ride_sms_claims, 00726 driver_cancellations.
CREATE TABLE public.sms_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id),
  phone text NOT NULL,
  message_body text NOT NULL,
  ride_id uuid REFERENCES public.rides(id),
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'sent',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.guest_ride_sms_claims (
  ride_id uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('suppressed', 'queued', 'claimed', 'accepted', 'failed')),
  reason text,
  queue_id bigint,
  body text,
  driver_id uuid,
  vehicle_id uuid,
  ride_accepted_at timestamptz
);
-- 00726 driver_cancellations, verbatim; ride_offers as a stand-in (the columns its producer
-- touches); _driver_cancellation_record, verbatim (00726 line 285), the producer of reason_code.
CREATE TABLE public.driver_cancellations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id              uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id    uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  reason_code          text,
  note                 text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 300),
  from_status          text,
  seconds_since_accept integer,
  distance_to_pickup_m integer,
  kind                 text NOT NULL CHECK (kind IN
                         ('counted','quick_repeat','grace','exempt_reason','no_show_verified','trip_done','history')),
  counted              boolean NOT NULL DEFAULT false,
  strike               integer,
  pause_minutes        integer CHECK (pause_minutes IS NULL OR pause_minutes > 0),
  pause_until          timestamptz,
  needs_review         boolean NOT NULL DEFAULT false,
  review_reason        text CHECK (review_reason IS NULL OR review_reason IN ('trip_done','exempt_repeat','repeat')),
  reviewed_at          timestamptz,
  reviewed_by          uuid,  -- no FK on purpose: the review survives the reviewer's account
  review_note          text CHECK (review_note IS NULL OR char_length(review_note) <= 300),
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_cancellations_ride_driver_key UNIQUE (ride_id, driver_profile_id)
);
CREATE TABLE public.ride_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_profile_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 minute'
);
CREATE OR REPLACE FUNCTION public._driver_cancellation_record(p_ride public.rides, p_reason text, p_assess jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_note    text := NULLIF(btrim(COALESCE(current_setting('app.driver_cancel_note', true), '')), '');
  v_minutes integer := COALESCE((p_assess->>'pause_minutes')::int, 0);
  v_prev    timestamptz;
  v_until   timestamptz;
  v_id      uuid;
BEGIN
  PERFORM set_config('app.driver_cancel_note', '', true);
  IF p_assess IS NULL OR p_ride.driver_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_note IS NOT NULL THEN
    v_note := left(v_note, 300);
  END IF;
  IF v_minutes > 0 THEN
    SELECT max(dc.pause_until) INTO v_prev FROM public.driver_cancellations dc
     WHERE dc.driver_profile_id = p_ride.driver_id AND dc.pause_until > now();
    v_until := GREATEST(COALESCE(v_prev, now()), now() + make_interval(mins => v_minutes));
  END IF;

  INSERT INTO public.driver_cancellations
    (ride_id, driver_profile_id, reason_code, note, from_status, seconds_since_accept, distance_to_pickup_m,
     kind, counted, strike, pause_minutes, pause_until, needs_review, review_reason)
  VALUES
    (p_ride.id, p_ride.driver_id, NULLIF(p_reason, ''), v_note, p_assess->>'from_status',
     (p_assess->>'seconds_since_accept')::int, (p_assess->>'distance_to_pickup_m')::int,
     p_assess->>'kind', COALESCE((p_assess->>'counted')::boolean, false), (p_assess->>'strike')::int,
     NULLIF(v_minutes, 0), v_until, COALESCE((p_assess->>'needs_review')::boolean, false), p_assess->>'review_reason')
  ON CONFLICT (ride_id, driver_profile_id) DO NOTHING
  RETURNING id INTO v_id;

  -- A paused driver keeps no live offer: find_best_drivers leaves it out, and these would still
  -- ring. Expired with a past expiry, so the re-arm cooldown runs from now.
  IF v_id IS NOT NULL AND v_until IS NOT NULL THEN
    UPDATE public.ride_offers
       SET status = 'expired', expires_at = LEAST(expires_at, now())
     WHERE driver_profile_id = p_ride.driver_id AND status = 'pending';
  END IF;

  RETURN jsonb_build_object(
    'id', v_id,
    'kind', p_assess->>'kind',
    'counted', COALESCE((p_assess->>'counted')::boolean, false),
    'strike', (p_assess->>'strike')::int,
    'pause_minutes', v_minutes,
    'pause_until', v_until,
    'needs_review', COALESCE((p_assess->>'needs_review')::boolean, false)
  );
END
$fn$;


-- 00001 reviews and 00372 cancellation_rating_events; their AFTER triggers recompute ratings
-- (stand-ins record the recompute).
CREATE TABLE public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id),
  reviewer_id uuid NOT NULL REFERENCES public.users(id),
  reviewee_id uuid NOT NULL REFERENCES public.users(id),
  rating integer NOT NULL,
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.update_rating_avg() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN INSERT INTO public.side_effects VALUES ('rating_recompute', NEW.reviewee_id); RETURN NEW; END $fn$;
CREATE TRIGGER trg_update_rating_avg AFTER INSERT OR UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.update_rating_avg();
CREATE TABLE public.cancellation_rating_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  ride_id uuid REFERENCES public.rides(id) ON DELETE SET NULL,
  rating_value numeric(3,2),
  role_at_event text,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.tg_cancellation_rating_event_apply() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN INSERT INTO public.side_effects VALUES ('cancel_rating_recompute', COALESCE(NEW.user_id, OLD.user_id));
  RETURN COALESCE(NEW, OLD); END $fn$;
CREATE TRIGGER trg_cancellation_rating_event_apply AFTER INSERT OR UPDATE OR DELETE ON public.cancellation_rating_events
  FOR EACH ROW EXECUTE FUNCTION public.tg_cancellation_rating_event_apply();

-- 00584 poi_import_queue (the venue name the passenger typed).
CREATE TABLE public.poi_import_queue (
  id bigserial PRIMARY KEY,
  ride_id uuid REFERENCES public.rides(id) ON DELETE SET NULL,
  endpoint text NOT NULL CHECK (endpoint IN ('pickup', 'dropoff')),
  name text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
RESET ROLE;

-- Seed. R3 (750 days, completed) has a resolved dispute and a returned lost item with an
-- address and a contact in every swept column, plus chat, a closed ticket, an incident, SMS, a
-- review and a queued venue; R1 (800 days, canceled) has the cancellation records. R7 (1000
-- days) has every case still open: untouched. R4 (recent) has closed ones: untouched.
INSERT INTO public.ride_disputes (id, ride_id, opened_by, reason, description, status, respondent_id,
  respondent_message, resolution, resolution_notes, refund_amount_trc, admin_notes, resolved_at) VALUES
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a',
   'overcharge', 'Me dejo en Calle 23 #100, llamen al 55551234', 'resolved_rider', 'b0000000-0000-0000-0000-00000000000b',
   'La recogi en Obispo 55, su hermana Marta tiene mi numero', 'refund', 'Reembolso; vive en Calle 8 entre 9 y 11', 300,
   'Llamamos a Ana al +5355551234', now() - interval '700 days'),
  ('20000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-00000000000a',
   'route', 'Abierta: Calle Ficticia 7', 'open', NULL, 'Respuesta abierta', NULL, 'nota abierta', NULL,
   'admin abierta', NULL),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a',
   'route', 'Reciente: Vedado', 'closed', NULL, 'Respuesta reciente', NULL, 'nota reciente', 100,
   'admin reciente', now() - interval '5 days');
INSERT INTO public.lost_items (id, ride_id, reporter_id, driver_id, description, status, driver_response, driver_found,
  return_fee_cup, return_location, return_notes, admin_notes, resolved_at) VALUES
  ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a',
   'b0000000-0000-0000-0000-00000000000b', 'Mochila azul con mi carne a nombre de Ana Perez', 'returned',
   'La tengo, llamame al 55559999', true, 200, 'Parque Central, frente al Hotel Inglaterra',
   'Entregar a su madre Rosa, telefono 55558888', 'Ana confirmo por el 55551234', now() - interval '700 days'),
  ('30000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-00000000000a',
   'b0000000-0000-0000-0000-00000000000b', 'Abierto: llaves', 'return_arranged', 'abierto', true, 100,
   'Lugar abierto', 'nota abierta', 'admin abierta', NULL),
  ('30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a',
   'b0000000-0000-0000-0000-00000000000b', 'Reciente: gafas', 'closed', 'reciente', false, NULL,
   'Lugar reciente', 'nota reciente', 'admin reciente', now() - interval '5 days');
INSERT INTO public.incident_reports (id, ride_id, reported_by, description, status, resolved_at, resolution_notes) VALUES
  ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a',
   'El conductor me siguio hasta Calle 8 #12', 'resolved', now() - interval '700 days', 'Hablamos con Beto al 55557777'),
  ('40000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-00000000000a',
   'Abierto: incidente', 'investigating', NULL, 'nota abierta'),
  ('40000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a',
   'Reciente: incidente', 'dismissed', now() - interval '5 days', 'nota reciente');
INSERT INTO public.ride_messages (id, ride_id, sender_id, body) VALUES
  ('50000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a',
   'Estoy en la puerta de Calle 23 #100, mi telefono es 55551234'),
  ('50000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a',
   'Mensaje reciente');
INSERT INTO public.support_tickets (id, user_id, ride_id, category, subject, description, status, resolved_at) VALUES
  ('60000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000003',
   'ride', 'Viaje a Calle 8 entre 9 y 11', 'Dejé el paraguas, llamen a Ana al 55551234', 'closed', now() - interval '700 days'),
  ('60000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000007',
   'ride', 'Abierto', 'ticket abierto', 'waiting_user', NULL),
  ('60000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000004',
   'ride', 'Reciente', 'ticket reciente', 'resolved', now() - interval '5 days');
INSERT INTO public.ticket_messages (id, ticket_id, sender_id, message, is_admin) VALUES
  ('61000000-0000-0000-0000-000000000003', '60000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a',
   'Vivo en Obispo 55, mi madre Rosa recibe', false),
  ('61000000-0000-0000-0000-000000000007', '60000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-00000000000a',
   'mensaje abierto', false),
  ('61000000-0000-0000-0000-000000000004', '60000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a',
   'mensaje reciente', false);
INSERT INTO public.sms_log (id, user_id, phone, message_body, ride_id, event_type) VALUES
  ('70000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a', '+5355551234',
   'TriciGo: Ana llego a Calle 23 #100', '10000000-0000-0000-0000-000000000003', 'trusted_contact_complete'),
  ('70000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a', '+5355550000',
   'TriciGo: reciente', '10000000-0000-0000-0000-000000000004', 'ride_accepted');
INSERT INTO public.guest_ride_sms_claims (ride_id, outcome, body) VALUES
  ('10000000-0000-0000-0000-000000000006', 'accepted', 'TriciGo: Te recoge Beto P. en Lada, chapa P123. https://tricigo.com/track/share/tok6'),
  ('10000000-0000-0000-0000-000000000004', 'accepted', 'TriciGo: reciente');
INSERT INTO public.driver_cancellations (id, ride_id, driver_profile_id, reason_code, note, kind, pause_minutes,
  needs_review, reviewed_at, review_note) VALUES
  ('80000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-00000000000d',
   'rider_asked', 'Ana me pidio cancelar, esta en Calle 23', 'counted', 15, true, now() - interval '790 days',
   'Revisado: Ana confirmo por el 55551234'),
  ('80000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-00000000000d',
   'rider_asked', 'nota reciente', 'counted', 15, false, NULL, NULL);
INSERT INTO public.reviews (id, ride_id, reviewer_id, reviewee_id, rating, comment) VALUES
  ('90000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-00000000000a',
   'b0000000-0000-0000-0000-00000000000b', 5, 'Beto me llevo hasta Calle 8 #12, gracias'),
  ('90000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a',
   'b0000000-0000-0000-0000-00000000000b', 4, 'reciente');
INSERT INTO public.cancellation_rating_events (id, user_id, ride_id, rating_value, role_at_event, reason) VALUES
  ('91000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001',
   3.0, 'customer', 'Cambie de planes, me quedo en casa de Rosa'),
  ('91000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000004',
   NULL, 'customer', 'reciente');
INSERT INTO public.poi_import_queue (ride_id, endpoint, name, lat, lng, status) VALUES
  ('10000000-0000-0000-0000-000000000003', 'dropoff', 'Casa de Ana', 23.14, -82.36, 'done'),
  ('10000000-0000-0000-0000-000000000003', 'pickup', 'Paladar pendiente', 23.13, -82.35, 'pending'),
  ('10000000-0000-0000-0000-000000000004', 'dropoff', 'Paladar reciente', 23.12, -82.34, 'done');

-- ── Cross-review round 5 (B1, B2): two columns that mix catalog codes with free text.
-- rides.excess_distance_reason: the driver app (ExcessDistanceSheet) sends one of four codes, or
-- `other: <what the driver typed>`, through set_excess_distance_reason; written here as that RPC
-- stores it. driver_cancellations.reason_code: _driver_cancellation_record writes p_reason as it
-- comes (cancel_ride accepts free text), so these rows go through the real producer.
-- R8: old completed ride with a typed excess reason. R9: old ride already anonymized whose only
-- text left is that reason. R3 keeps a valid excess code. R11..R13: old driver cancellations
-- (free text, a valid code, free text still in review). R14: recent, free text, untouched.
INSERT INTO public.rides (id, customer_id, driver_id, vehicle_id, status, pickup_address, dropoff_address,
  final_fare_cup, canceled_at, canceled_by, cancellation_reason, cancellation_reason_code, created_at) VALUES
  ('10000000-0000-0000-0000-000000000008', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'completed', 'Obispo 55', 'Calle 8', 2200, NULL, NULL, NULL, NULL,
   now() - interval '750 days'),
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000099', NULL, NULL, 'completed',
   'ANONYMIZED', 'ANONYMIZED', 2100, NULL, NULL, NULL, NULL, now() - interval '900 days'),
  ('10000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'canceled', 'Calle 10', 'Calle 12', NULL, now() - interval '800 days',
   'b0000000-0000-0000-0000-00000000000b', NULL, NULL, now() - interval '800 days'),
  ('10000000-0000-0000-0000-000000000012', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'canceled', 'Calle 14', 'Calle 16', NULL, now() - interval '800 days',
   'b0000000-0000-0000-0000-00000000000b', NULL, 'too_far', now() - interval '800 days'),
  ('10000000-0000-0000-0000-000000000013', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'canceled', 'Calle 18', 'Calle 20', NULL, now() - interval '800 days',
   'b0000000-0000-0000-0000-00000000000b', NULL, NULL, now() - interval '800 days'),
  ('10000000-0000-0000-0000-000000000014', 'a0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000d',
   'e0000000-0000-0000-0000-00000000000e', 'canceled', 'Calle 22', 'Calle 24', NULL, now() - interval '3 days',
   'b0000000-0000-0000-0000-00000000000b', NULL, NULL, now() - interval '3 days');
UPDATE public.rides SET excess_distance_reason = 'other: ' || btrim(
  '  El cliente pidio pasar por Calle Ficticia 42, llamar a Persona Prueba al 55550000  ')
 WHERE id IN ('10000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000009');
UPDATE public.rides SET excess_distance_reason = 'street_blocked'
 WHERE id = '10000000-0000-0000-0000-000000000003';
UPDATE public.rides SET excess_distance_reason = 'other: Calle cerrada en Reina 300, cliente Persona Prueba'
 WHERE id = '10000000-0000-0000-0000-000000000004';
SELECT public._driver_cancellation_record(r, x.reason,
         jsonb_build_object('kind', 'counted', 'counted', true, 'strike', 1, 'needs_review', x.review,
                            'review_reason', CASE WHEN x.review THEN 'repeat' END, 'from_status', 'accepted'))
  FROM public.rides r
  JOIN (VALUES
    ('10000000-0000-0000-0000-000000000011'::uuid, 'No encontre la casa en Calle Ficticia 55, llamar a Persona Prueba al 55550001', false),
    ('10000000-0000-0000-0000-000000000012'::uuid, 'too_far', false),
    ('10000000-0000-0000-0000-000000000013'::uuid, 'Persona Prueba no salio de Calle Ficticia 60', true),
    ('10000000-0000-0000-0000-000000000014'::uuid, 'Persona Prueba me pidio ir a Calle Ficticia 70', false)
  ) AS x(id, reason, review) ON x.id = r.id;
