-- Scaffold of the rehearsal of migration 00815: notify_ride_status_change as 00739 leaves it (md5
-- eefb6e1502eac914e34cc84fdb280dc3, the md5 00739 itself checks), its two triggers, the columns of
-- rides it reads, and stubs of what it calls. The body was not copied by hand: it is what the
-- patches of 00702 and 00739 make of the body in supabase/tests/00702/scaffold.sql (00699).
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
  cancellation_reason text,
  status public.ride_status NOT NULL,
  final_fare_cup integer,
  payment_method public.payment_method,
  ride_mode text NOT NULL DEFAULT 'passenger',
  is_scheduled boolean NOT NULL DEFAULT false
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
  v_is_delivery BOOLEAN;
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
  -- 00702: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
  v_is_delivery := COALESCE(NEW.ride_mode, '') = 'cargo';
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
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete va en camino' ELSE 'Viaje iniciado' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor recogió tu paquete y va al destino' ELSE 'Tu viaje ha comenzado' END;

    WHEN 'arrived_at_destination' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete llegó al destino' ELSE 'Llegaste a tu destino' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor está entregando tu paquete' ELSE 'Tu conductor ha llegado al punto de destino' END;

    WHEN 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Paquete entregado' ELSE 'Viaje completado' END;
      IF NEW.final_fare_cup IS NOT NULL AND NEW.final_fare_cup > 0 THEN
        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TRC"):
        -- comma thousands, no dollar sign, TRC on a ride paid with TriciCoin.
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TRC' ELSE ' CUP' END
          || CASE WHEN v_is_delivery THEN '. ¡Gracias por enviar con TriciGo!' ELSE '. ¡Gracias por viajar con TriciGo!' END;
        v_data := v_data || jsonb_build_object(
          'final_fare_cup', NEW.final_fare_cup,
          'payment_method', COALESCE(NEW.payment_method, 'cash')
        );
      ELSE
        v_body := CASE WHEN v_is_delivery THEN 'Tu paquete fue entregado. ¡Gracias!' ELSE 'Tu viaje ha terminado. ¡Gracias!' END;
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
        -- 00739: notify_scheduled_ride_riders tells this one, with the reason.
        IF NEW.is_scheduled AND NEW.driver_id IS NULL AND NEW.cancellation_reason = 'searching_abandoned' THEN
          RETURN NEW;
        END IF;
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

RESET ROLE;

-- The scaffold must have the body 00739 leaves: any other would make the rehearsal test another function.
DO $check$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure)
     IS DISTINCT FROM 'eefb6e1502eac914e34cc84fdb280dc3' THEN
    RAISE EXCEPTION 'scaffold: notify_ride_status_change is not the body 00739 leaves';
  END IF;
END
$check$;
