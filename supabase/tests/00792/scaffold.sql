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
