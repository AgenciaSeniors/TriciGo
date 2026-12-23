-- Scaffold of the rehearsal of migration 00814: the receipt trigger as it runs in production
-- (send_ride_receipt_email, md5 cfdeaa66d9249aa3f899bc51707713c7, read on 2026-12-23) and the tables
-- the new body reads, with the types and the nullability production has. pg_net is faked: net.http_post queues the request in
-- net.http_request_queue, which is what the tests read.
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

CREATE SCHEMA IF NOT EXISTS net AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA net TO PUBLIC;

SET ROLE postgres;

CREATE TABLE net.http_request_queue (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);
CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb)
 RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO net.http_request_queue (url, headers, body) VALUES (url, headers, body) RETURNING id $$;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TYPE public.payment_method AS ENUM ('cash', 'tricicoin', 'mixed', 'corporate', 'stripe');
CREATE TYPE public.pricing_snapshot_type AS ENUM ('estimate', 'final');

CREATE TABLE public.users (
  id uuid PRIMARY KEY, email text, full_name text,
  preferred_language text NOT NULL DEFAULT 'es'
);
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid REFERENCES public.users (id));
CREATE TABLE public.zones (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.pricing_rules (
  id uuid PRIMARY KEY, time_window_start time, time_window_end time
);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid REFERENCES public.users (id),
  driver_id uuid REFERENCES public.driver_profiles (id),
  status public.ride_status NOT NULL DEFAULT 'searching',
  ride_mode text NOT NULL DEFAULT 'passenger',
  service_type text NOT NULL,
  payment_method public.payment_method NOT NULL DEFAULT 'cash',
  pickup_address text,
  dropoff_address text,
  estimated_distance_m integer NOT NULL DEFAULT 0,
  estimated_duration_s integer NOT NULL DEFAULT 0,
  actual_distance_m integer,
  actual_duration_s integer,
  estimated_fare_cup integer NOT NULL DEFAULT 0,
  final_fare_cup integer,
  discount_amount_cup integer NOT NULL DEFAULT 0,
  shared_ride_discount_cup integer NOT NULL DEFAULT 0,
  fare_raise_cup integer NOT NULL DEFAULT 0,
  fare_raise_pct smallint NOT NULL DEFAULT 0,
  wait_time_charge_cup integer NOT NULL DEFAULT 0,
  wait_time_minutes integer NOT NULL DEFAULT 0,
  surge_multiplier numeric NOT NULL DEFAULT 1.0,
  wallet_amount_cup integer DEFAULT 0,
  cash_amount_cup integer DEFAULT 0,
  tip_amount integer NOT NULL DEFAULT 0,
  is_scheduled boolean NOT NULL DEFAULT false,
  scheduled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE TABLE public.ride_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides (id),
  snapshot_type public.pricing_snapshot_type NOT NULL,
  base_fare integer NOT NULL, per_km_rate integer NOT NULL, per_minute_rate integer NOT NULL,
  distance_m integer NOT NULL, duration_s integer NOT NULL, surge_multiplier numeric NOT NULL DEFAULT 1.00,
  subtotal integer NOT NULL, total integer NOT NULL,
  pre_waypoints_total integer, zone_min_fare integer,
  corporate_commission_rate numeric, default_commission_rate_snapshot numeric,
  pricing_zone_id uuid REFERENCES public.zones (id),
  pricing_rule_id uuid REFERENCES public.pricing_rules (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ride_waypoints (
  ride_id uuid NOT NULL REFERENCES public.rides (id), address text NOT NULL, sort_order integer NOT NULL
);

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'sb_secret_rehearsal' $$;
-- 00635 decides which address is proven; here every address is.
CREATE FUNCTION public._user_mailable_email(p_user_id uuid) RETURNS text LANGUAGE sql STABLE AS
$$ SELECT email FROM public.users WHERE id = p_user_id $$;

CREATE OR REPLACE FUNCTION public.send_ride_receipt_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_customer_email TEXT;
  v_driver_name    TEXT;
  v_snapshot       RECORD;
  v_payload        JSONB;
  v_service_key    TEXT;
  v_headers        JSONB;
  v_distance_km    NUMERIC;
  v_duration_min   NUMERIC;
BEGIN
  IF NEW.status <> 'completed' OR OLD.status = 'completed' THEN
    RETURN NEW;
  END IF;

  SELECT public._user_mailable_email(NEW.customer_id) INTO v_customer_email;
  IF v_customer_email IS NULL OR v_customer_email = '' THEN
    RETURN NEW;
  END IF;

  IF NEW.driver_id IS NOT NULL THEN
    SELECT u.full_name INTO v_driver_name
    FROM driver_profiles dp
    JOIN users u ON u.id = dp.user_id
    WHERE dp.id = NEW.driver_id
    LIMIT 1;
  END IF;

  SELECT base_fare, per_km_rate, per_minute_rate, distance_m, duration_s,
         surge_multiplier, subtotal, total
  INTO v_snapshot
  FROM ride_pricing_snapshots
  WHERE ride_id = NEW.id
    -- 00678: complete_ride_and_pay now writes the final snapshot before this
    -- fires. The receipt keeps the breakdown it always had, which it took
    -- from the snapshots that existed before the final one.
    AND snapshot_type <> 'final'
  ORDER BY created_at DESC
  LIMIT 1;

  v_distance_km  := ROUND(COALESCE(NEW.actual_distance_m, NEW.estimated_distance_m, 0) / 1000.0, 2);
  v_duration_min := ROUND(COALESCE(NEW.actual_duration_s, NEW.estimated_duration_s, 0) / 60.0, 1);

  v_payload := jsonb_build_object(
    'template',         'ride_receipt',
    'recipient_email',  v_customer_email,
    'subject',          'Tu recibo de viaje TriciGo',
    'locale',           'es',
    'data', jsonb_build_object(
      'completed_at',      NEW.completed_at,
      'created_at',        NEW.created_at,
      'pickup_address',    NEW.pickup_address,
      'dropoff_address',   NEW.dropoff_address,
      'driver_name',       COALESCE(v_driver_name, ''),
      'service_type',      NEW.service_type,
      'payment_method',    NEW.payment_method,
      'distance_km',       v_distance_km,
      'duration_minutes',  v_duration_min,
      'base_fare',         COALESCE(v_snapshot.base_fare, 0),
      'distance_charge',   COALESCE(ROUND(v_snapshot.per_km_rate * v_snapshot.distance_m / 1000.0), 0),
      'time_charge',       COALESCE(ROUND(v_snapshot.per_minute_rate * v_snapshot.duration_s / 60.0), 0),
      'surge_multiplier',  COALESCE(v_snapshot.surge_multiplier, 1),
      'discount_amount',   0,
      'final_fare',        COALESCE(NEW.final_fare_cup, v_snapshot.total, NEW.estimated_fare_cup, 0),
      'tip_amount',        COALESCE(NEW.tip_amount, 0),
      'estimated_fare',    NEW.estimated_fare_cup
    )
  );

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
    headers := v_headers,
    body    := v_payload
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_send_ride_receipt
  AFTER UPDATE OF status ON public.rides
  FOR EACH ROW
  WHEN (
    NEW.status = 'completed'::ride_status
    AND OLD.status IS DISTINCT FROM 'completed'::ride_status
    AND NEW.ride_mode = 'passenger'
  )
  EXECUTE FUNCTION public.send_ride_receipt_email();

-- Production: only its owner and service_role can run it.
REVOKE ALL ON FUNCTION public.send_ride_receipt_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_ride_receipt_email() TO service_role;
RESET ROLE;

DO $baseline$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.send_ride_receipt_email()'::regprocedure)
       IS DISTINCT FROM 'cfdeaa66d9249aa3f899bc51707713c7' THEN
    RAISE EXCEPTION '00814 scaffold: send_ride_receipt_email is not the production body';
  END IF;
END
$baseline$;
