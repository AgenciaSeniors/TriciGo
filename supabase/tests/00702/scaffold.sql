-- Scaffold of the rehearsal of migration 00702: notify_ride_status_change and
-- check_proximity_notification as they are in production (md5 415b877561b83ec9c59456a5f6b53af8 and ea7ce3f2ef2cd0be8065f9b0ffabcde1, read on
-- 2026-11-23), their triggers, the columns they read, and stubs of the functions they call.
-- net.http_post records each push in net._calls instead of sending it.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
CREATE EXTENSION IF NOT EXISTS postgis;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA net AUTHORIZATION postgres;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM (
  'searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
  'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.payment_method AS ENUM ('tricicoin', 'cash', 'mixed', 'stripe', 'tropipay', 'corporate');

CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  customer_id uuid,
  driver_id uuid,
  canceled_by uuid,
  status public.ride_status NOT NULL,
  final_fare_cup integer,
  payment_method public.payment_method,
  ride_mode text NOT NULL DEFAULT 'passenger',
  pickup_location public.geography,
  dropoff_location public.geography,
  proximity_pickup_notified_at timestamptz,
  proximity_dropoff_notified_at timestamptz
);

CREATE TABLE public.ride_location_events (
  id bigserial PRIMARY KEY,
  ride_id uuid NOT NULL,
  driver_id uuid,
  location public.geography NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE net._calls (id bigserial PRIMARY KEY, url text, headers jsonb, body jsonb);

CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint
LANGUAGE sql AS $f$ INSERT INTO net._calls (url, headers, body) VALUES (url, headers, body) RETURNING id $f$;

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'rehearsal-key'::text $f$;

CREATE FUNCTION public.get_driver_user_id(p_driver_id uuid) RETURNS uuid
LANGUAGE sql AS $f$ SELECT '00000000-0000-0000-0000-0000000000a1'::uuid $f$;

CREATE OR REPLACE FUNCTION public.notify_ride_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_recipient_id UUID;
  v_title TEXT;
  v_body TEXT;
  v_payload JSONB;
  v_service_key TEXT;
  v_headers JSONB;
  v_data JSONB;
BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  -- 00699: the "completed" pushes go out when the transaction commits, from the deferred
  -- trigger trg_push_ride_completed (the one that passes an argument), with the ride as it ends
  -- the transaction: complete_ride_and_pay turns a TriciCoin ride the wallet does not cover into
  -- mixed after it completes it (00637), and the push names the payment method.
  IF NEW.status = 'completed' THEN
    IF TG_NARGS = 0 THEN
      RETURN NEW;
    END IF;
    SELECT * INTO NEW FROM public.rides WHERE id = NEW.id;
    IF NOT FOUND OR NEW.status IS DISTINCT FROM 'completed' THEN
      RETURN NEW;
    END IF;
  END IF;
  v_data := jsonb_build_object(
    'type', 'ride',
    'ride_id', NEW.id::text,
    'status', NEW.status::text
  );

  CASE NEW.status
    WHEN 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor asignado';
      v_body := 'Un conductor aceptó tu viaje';

    WHEN 'driver_en_route' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor en camino';
      v_body := 'Tu conductor va en camino';

    WHEN 'arrived_at_pickup' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor llegó';
      v_body := 'Tu conductor está en el punto de recogida';

    WHEN 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Viaje iniciado';
      v_body := 'Tu viaje ha comenzado';

    WHEN 'arrived_at_destination' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Llegaste a tu destino';
      v_body := 'Tu conductor ha llegado al punto de destino';

    WHEN 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Viaje completado';
      IF NEW.final_fare_cup IS NOT NULL AND NEW.final_fare_cup > 0 THEN
        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TRC"):
        -- comma thousands, no dollar sign, TRC on a ride paid with TriciCoin.
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TRC' ELSE ' CUP' END
          || '. ¡Gracias por viajar con TriciGo!';
        v_data := v_data || jsonb_build_object(
          'final_fare_cup', NEW.final_fare_cup,
          'payment_method', COALESCE(NEW.payment_method, 'cash')
        );
      ELSE
        v_body := 'Tu viaje ha terminado. ¡Gracias!';
      END IF;

    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id);
          v_title := 'Viaje cancelado';
          v_body := 'El pasajero canceló el viaje';
        ELSE
          RETURN NEW;
        END IF;
      ELSE
        v_recipient_id := NEW.customer_id;
        v_title := 'Viaje cancelado';
        v_body := 'Tu viaje fue cancelado';
      END IF;

    ELSE
      RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  v_payload := jsonb_build_object(
    'user_id',  v_recipient_id::text,
    'title',    v_title,
    'body',     v_body,
    'category', 'ride',
    'data',     v_data
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := v_payload
  );

  IF NEW.status = 'completed' AND NEW.driver_id IS NOT NULL THEN
    PERFORM net.http_post(
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := v_headers,
      body    := jsonb_build_object(
        'user_id',  get_driver_user_id(NEW.driver_id)::text,
        'title',    'Viaje completado',
        'body',     'Viaje completado. ¡Revisa tus ganancias!',
        'category', 'ride',
        'data', jsonb_build_object(
          'type',    'ride',
          'ride_id', NEW.id::text,
          'status', 'completed'
        )
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_ride_status_change] exception for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.notify_ride_status_change() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_ride_status_change() TO service_role;

CREATE TRIGGER trg_push_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN ((old.status IS DISTINCT FROM new.status)) EXECUTE FUNCTION public.notify_ride_status_change();
CREATE CONSTRAINT TRIGGER trg_push_ride_completed AFTER UPDATE OF status ON public.rides
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (((old.status IS DISTINCT FROM new.status) AND (new.status = 'completed'::public.ride_status)))
  EXECUTE FUNCTION public.notify_ride_status_change('at_commit');

CREATE OR REPLACE FUNCTION public.check_proximity_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride RECORD; v_distance_m DOUBLE PRECISION; v_rows INTEGER; v_headers JSONB; v_driver_user_id UUID;
  v_service_key TEXT;
BEGIN
  SELECT id, status, customer_id, driver_id, pickup_location, dropoff_location,
         proximity_pickup_notified_at, proximity_dropoff_notified_at
  INTO v_ride FROM rides WHERE id = NEW.ride_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF v_ride.status NOT IN ('accepted','driver_en_route','in_progress') THEN RETURN NEW; END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;
  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  IF v_ride.status IN ('accepted','driver_en_route') AND v_ride.proximity_pickup_notified_at IS NULL
     AND v_ride.pickup_location IS NOT NULL THEN
    v_distance_m := ST_Distance(NEW.location, v_ride.pickup_location);
    IF v_distance_m < 1500 THEN
      UPDATE rides SET proximity_pickup_notified_at = NOW()
      WHERE id = v_ride.id AND proximity_pickup_notified_at IS NULL;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 1 THEN
        PERFORM net.http_post(
          url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
          headers := v_headers,
          body := jsonb_build_object('user_id',v_ride.customer_id::text,'title','Conductor cerca','body','Tu conductor está a ~2 minutos del punto de recogida','data',jsonb_build_object('type','proximity','ride_id',v_ride.id::text,'proximity_type','pickup'),'category','proximity')
        );
        v_driver_user_id := get_driver_user_id(v_ride.driver_id);
        IF v_driver_user_id IS NOT NULL THEN
          PERFORM net.http_post(
            url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
            headers := v_headers,
            body := jsonb_build_object('user_id',v_driver_user_id::text,'title','Llegando al punto de recogida','body','Estás a ~2 minutos del punto de recogida','data',jsonb_build_object('type','proximity','ride_id',v_ride.id::text,'proximity_type','pickup'),'category','proximity')
          );
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_ride.status = 'in_progress' AND v_ride.proximity_dropoff_notified_at IS NULL
     AND v_ride.dropoff_location IS NOT NULL THEN
    v_distance_m := ST_Distance(NEW.location, v_ride.dropoff_location);
    IF v_distance_m < 1500 THEN
      UPDATE rides SET proximity_dropoff_notified_at = NOW()
      WHERE id = v_ride.id AND proximity_dropoff_notified_at IS NULL;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 1 THEN
        PERFORM net.http_post(
          url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
          headers := v_headers,
          body := jsonb_build_object('user_id',v_ride.customer_id::text,'title','Llegando a destino','body','Estás a ~2 minutos de tu destino','data',jsonb_build_object('type','proximity','ride_id',v_ride.id::text,'proximity_type','dropoff'),'category','proximity')
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END; $function$;

REVOKE ALL ON FUNCTION public.check_proximity_notification() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_proximity_notification() TO service_role;

CREATE TRIGGER trg_proximity_check AFTER INSERT ON public.ride_location_events
  FOR EACH ROW EXECUTE FUNCTION public.check_proximity_notification();

RESET ROLE;

-- The scaffold must be the production bodies: a transcription error would make the rehearsal test
-- other functions.
DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure)
     IS DISTINCT FROM '415b877561b83ec9c59456a5f6b53af8' THEN
    RAISE EXCEPTION 'scaffold: notify_ride_status_change is not the production body';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.check_proximity_notification()'::regprocedure)
     IS DISTINCT FROM 'ea7ce3f2ef2cd0be8065f9b0ffabcde1' THEN
    RAISE EXCEPTION 'scaffold: check_proximity_notification is not the production body';
  END IF;
END
$check$;
