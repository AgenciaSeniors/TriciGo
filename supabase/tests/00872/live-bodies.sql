-- The functions of production that 00872 patches or leans on, as pg_get_functiondef gave them on 2027-01-01.
-- scaffold.sql compares their md5 with the ones read then.
CREATE OR REPLACE FUNCTION public.get_delivery_details_for_ride(p_ride_id uuid)
 RETURNS TABLE(id uuid, ride_id uuid, package_description text, recipient_name text, recipient_phone text, estimated_weight_kg numeric, special_instructions text, package_category text, package_length_cm integer, package_width_cm integer, package_height_cm integer, client_accompanies boolean, delivery_vehicle_type text, pickup_photo_url text, delivery_photo_url text, delivery_otp text, delivery_otp_validated_at timestamp with time zone, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_customer_id  UUID;
  v_driver_id    UUID;
  v_is_customer  BOOLEAN := false;
  v_is_driver    BOOLEAN := false;
  v_is_admin     BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  SELECT r.customer_id, r.driver_id INTO v_customer_id, v_driver_id
  FROM rides r WHERE r.id = p_ride_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- COALESCE on every predicate is load-bearing, not defensive noise. Without
  -- it this gate fails OPEN: a caller with no driver_profiles row makes the
  -- sub-select NULL, so `v_driver_id = NULL` yields NULL rather than false;
  -- then `NOT (false OR NULL OR false)` is NULL, the deny branch never runs,
  -- and the function falls through to RETURN QUERY handing the shipment to a
  -- stranger.
  v_is_customer := COALESCE(v_customer_id = auth.uid(), false);

  -- The correct comparison: rides.driver_id is a driver_profiles.id.
  IF NOT v_is_customer AND v_driver_id IS NOT NULL THEN
    v_is_driver := COALESCE(v_driver_id = (
      SELECT dp.id FROM driver_profiles dp WHERE dp.user_id = auth.uid()
    ), false);
  END IF;

  IF NOT v_is_customer AND NOT v_is_driver THEN
    v_is_admin := COALESCE(is_admin(), false);
  END IF;

  -- Return zero rows rather than raising: an unrelated caller learns nothing
  -- about whether the ride exists, and the TS side maps [] to null exactly the
  -- way `.maybeSingle()` already did.
  IF NOT (v_is_customer OR v_is_driver OR v_is_admin) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    dd.id,
    dd.ride_id,
    dd.package_description,
    dd.recipient_name,
    dd.recipient_phone,
    dd.estimated_weight_kg,
    dd.special_instructions,
    dd.package_category,
    dd.package_length_cm,
    dd.package_width_cm,
    dd.package_height_cm,
    dd.client_accompanies,
    dd.delivery_vehicle_type,
    dd.pickup_photo_url,
    dd.delivery_photo_url,
    -- The whole point of this migration: the driver must obtain this code from
    -- the recipient's mouth, never from their own screen.
    CASE WHEN v_is_customer OR v_is_admin THEN dd.delivery_otp ELSE NULL END,
    dd.delivery_otp_validated_at,
    dd.created_at
  FROM delivery_details dd
  WHERE dd.ride_id = p_ride_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_ride_contact_info(p_ride_id uuid)
 RETURNS TABLE(rider_phone text, driver_phone text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_rider uuid;
  v_driver_user uuid;
  v_status text;
  v_guest_phone text;
BEGIN
  SELECT r.customer_id, dp.user_id, r.status::text,
         CASE WHEN NOT r.requester_rides_along THEN r.passenger_phone END
    INTO v_rider, v_driver_user, v_status, v_guest_phone
  FROM rides r
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id;

  IF v_rider IS NULL THEN
    RAISE EXCEPTION 'ride_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;

  IF v_caller IS DISTINCT FROM v_rider AND v_caller IS DISTINCT FROM v_driver_user THEN
    RAISE EXCEPTION 'not_authorized_for_ride' USING ERRCODE = 'P0001';
  END IF;

  IF v_status NOT IN (
    'accepted', 'driver_en_route', 'arrived_at_pickup',
    'in_progress', 'arrived_at_destination'
  ) THEN
    RETURN QUERY SELECT NULL::text, NULL::text;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    CASE WHEN v_caller = v_driver_user THEN COALESCE(v_guest_phone, ru.phone)
         ELSE ru.phone END AS rider_phone,
    du.phone AS driver_phone
  FROM (SELECT 1) one
  LEFT JOIN users ru ON ru.id = v_rider
  LEFT JOIN users du ON du.id = v_driver_user;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_ride_party_profiles(p_ride_id uuid)
 RETURNS TABLE(rider_id uuid, rider_name text, rider_avatar_url text, rider_rating numeric, driver_id uuid, driver_name text, driver_avatar_url text, driver_rating numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_rider uuid;
  v_driver_user uuid;
  v_driver_profile uuid;
BEGIN
  -- Look up the participants of the ride. We need both the rider's user id
  -- (rides.customer_id) and the driver's user id (joined via driver_profiles).
  SELECT r.customer_id, dp.user_id, r.driver_id
    INTO v_rider, v_driver_user, v_driver_profile
  FROM rides r
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id;

  IF v_rider IS NULL THEN
    RAISE EXCEPTION 'ride_not_found' USING ERRCODE = 'P0001';
  END IF;

  -- Authorization: caller must be either the rider or the driver of the ride.
  IF v_caller IS DISTINCT FROM v_rider AND v_caller IS DISTINCT FROM v_driver_user THEN
    RAISE EXCEPTION 'not_authorized_for_ride' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT
    v_rider                                                                AS rider_id,
    COALESCE(NULLIF(ru.full_name, ''), 'Pasajero')                          AS rider_name,
    ru.avatar_url                                                          AS rider_avatar_url,
    COALESCE(cp.rating_avg, 5.0)::numeric                                  AS rider_rating,
    v_driver_profile                                                       AS driver_id,
    COALESCE(NULLIF(du.full_name, ''), 'Conductor')                        AS driver_name,
    du.avatar_url                                                          AS driver_avatar_url,
    COALESCE(dp2.rating_avg, 5.0)::numeric                                 AS driver_rating
  FROM (SELECT 1) one
  LEFT JOIN users ru               ON ru.id = v_rider
  LEFT JOIN customer_profiles cp   ON cp.user_id = v_rider
  LEFT JOIN users du               ON du.id = v_driver_user
  LEFT JOIN driver_profiles dp2    ON dp2.id = v_driver_profile;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_ride_party(p_ride_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM rides r
    WHERE r.id = p_ride_id
      AND (
        r.customer_id = auth.uid()
        OR r.driver_id IN (SELECT dp.id FROM driver_profiles dp WHERE dp.user_id = auth.uid())
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public._ride_context_for_caller(p_ride_id uuid)
 RETURNS TABLE(caller_role text, ride_status ride_status, other_user_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN r.customer_id = auth.uid() THEN 'customer' ELSE 'driver' END,
         r.status,
         CASE WHEN r.customer_id = auth.uid() THEN dp.user_id ELSE r.customer_id END
  FROM public.rides r
  LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id
    AND auth.uid() IS NOT NULL
    AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.get_driver_position(p_driver_id uuid)
 RETURNS TABLE(latitude double precision, longitude double precision, heading double precision, speed double precision, recorded_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM rides r
       WHERE r.driver_id = p_driver_id
         AND r.customer_id = auth.uid()
         AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination')
     )
     AND NOT EXISTS (
       SELECT 1 FROM driver_profiles dp
       WHERE dp.id = p_driver_id AND dp.user_id = auth.uid()
     )
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ST_Y(rle.location::geometry)::double precision AS latitude,
    ST_X(rle.location::geometry)::double precision AS longitude,
    COALESCE(rle.heading, 0)::double precision     AS heading,
    COALESCE(rle.speed, 0)::double precision       AS speed,
    rle.recorded_at
  FROM ride_location_events rle
  WHERE rle.driver_id = p_driver_id
    AND rle.recorded_at > now() - interval '60 seconds'
  ORDER BY rle.recorded_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT
      ST_Y(dp.current_location::geometry)::double precision AS latitude,
      ST_X(dp.current_location::geometry)::double precision AS longitude,
      0::double precision AS heading,
      0::double precision AS speed,
      dp.last_heartbeat_at AS recorded_at
    FROM driver_profiles dp
    WHERE dp.id = p_driver_id
      AND dp.current_location IS NOT NULL
    LIMIT 1;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_driver_position_v2(p_driver_id uuid)
 RETURNS TABLE(latitude double precision, longitude double precision, heading double precision, speed double precision, recorded_at timestamp with time zone, age_s double precision)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- The gate of get_driver_position (00352), word for word.
  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM rides r
       WHERE r.driver_id = p_driver_id
         AND r.customer_id = auth.uid()
         AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination')
     )
     AND NOT EXISTS (
       SELECT 1 FROM driver_profiles dp
       WHERE dp.id = p_driver_id AND dp.user_id = auth.uid()
     )
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ST_Y(rle.location::geometry)::double precision AS latitude,
    ST_X(rle.location::geometry)::double precision AS longitude,
    COALESCE(rle.heading, 0)::double precision     AS heading,
    COALESCE(rle.speed, 0)::double precision       AS speed,
    rle.recorded_at,
    -- A point whose transaction began after this one can be some milliseconds ahead.
    GREATEST(0, EXTRACT(EPOCH FROM now() - rle.received_at))::double precision AS age_s
  FROM ride_location_events rle
  WHERE rle.driver_id = p_driver_id
    AND rle.received_at > now() - interval '60 seconds'
  ORDER BY rle.recorded_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT
      ST_Y(dp.current_location::geometry)::double precision AS latitude,
      ST_X(dp.current_location::geometry)::double precision AS longitude,
      0::double precision AS heading,
      0::double precision AS speed,
      dp.last_heartbeat_at AS recorded_at,
      -- A heartbeat from the future was written by a phone before the trigger above existed:
      -- when it really arrived is not known.
      CASE WHEN dp.last_heartbeat_at <= now() + interval '5 seconds'
        THEN GREATEST(0, EXTRACT(EPOCH FROM now() - dp.last_heartbeat_at))::double precision
      END AS age_s
    FROM driver_profiles dp
    WHERE dp.id = p_driver_id
      AND dp.current_location IS NOT NULL
    LIMIT 1;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_ride_messages_read(p_ride_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_customer_id UUID;
  v_driver_id   UUID;
  v_participant BOOLEAN := false;
  v_marked      INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN 0;
  END IF;

  SELECT r.customer_id, r.driver_id INTO v_customer_id, v_driver_id
  FROM rides r WHERE r.id = p_ride_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  -- COALESCE on both predicates is load-bearing, not defensive noise. A caller
  -- with no driver_profiles row makes the sub-select NULL, so
  -- `v_driver_id = NULL` yields NULL rather than false; `false OR NULL` is
  -- NULL, `NOT NULL` is NULL, and the deny branch never runs — the gate would
  -- fail OPEN. That exact bug was caught in 00511 by running the function under
  -- impersonation rather than reading it.
  v_participant :=
    COALESCE(v_customer_id = auth.uid(), false)
    OR COALESCE(v_driver_id = (
         SELECT dp.id FROM driver_profiles dp WHERE dp.user_id = auth.uid()
       ), false);

  IF NOT v_participant THEN
    RETURN 0;
  END IF;

  -- `sender_id <> auth.uid()` is what makes this a read receipt rather than a
  -- self-serve timestamp: you can only mark what was sent TO you.
  UPDATE ride_messages
     SET read_at = now()
   WHERE ride_id = p_ride_id
     AND sender_id <> auth.uid()
     AND read_at IS NULL;

  GET DIAGNOSTICS v_marked = ROW_COUNT;
  RETURN v_marked;
END;
$function$;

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
        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TriciCoin"):
        -- comma thousands, no dollar sign.
        -- 00815: on a ride paid with the wallet the unit is called TriciCoin, never TRC (TG-469).
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TriciCoin' ELSE ' CUP' END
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
        -- 00855: nobody canceled this one: the company stopped paying (TG-492).
        IF NEW.cancellation_reason = 'company_no_longer_pays' THEN
          v_title := CASE WHEN v_is_delivery THEN 'Envío cancelado' ELSE 'Viaje cancelado' END;
          v_body := public._company_stopped_paying_text(NEW);
        END IF;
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

CREATE OR REPLACE FUNCTION public.notify_ride_status_sms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_recipient_id UUID; v_phone TEXT; v_sms_enabled BOOLEAN;
  v_body TEXT; v_event_type TEXT; v_payload JSONB;
  v_service_key TEXT; v_headers JSONB;
BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  -- 00819: with their accents; an SMS goes out in UCS-2 anyway (70 characters in one part), so they cost nothing.
  CASE NEW.status
    WHEN 'accepted' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Un conductor aceptó tu viaje.'; v_event_type := 'accepted';
    WHEN 'arrived_at_pickup' THEN v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu conductor llegó al punto de recogida.'; v_event_type := 'arrived_at_pickup';
    -- 00704: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
    WHEN 'completed' THEN v_recipient_id := NEW.customer_id; v_body := CASE WHEN COALESCE(NEW.ride_mode, '') = 'cargo' THEN 'TriciGo: Tu paquete fue entregado. ¡Gracias!' ELSE 'TriciGo: Viaje completado. ¡Gracias!' END; v_event_type := 'completed';
    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id); v_body := 'TriciGo: El pasajero canceló el viaje.'; v_event_type := 'canceled_by_rider';
        ELSE RETURN NEW; END IF;
      ELSE
        v_recipient_id := NEW.customer_id; v_body := 'TriciGo: Tu viaje fue cancelado.'; v_event_type := 'canceled_by_driver';
        -- 00855: nobody canceled this one. Two parts at most, as the texts of 00819 (134 characters in UCS-2).
        IF NEW.cancellation_reason = 'company_no_longer_pays' THEN
          v_body := 'TriciGo: ' || public._company_stopped_paying_text(NEW);
          v_event_type := 'company_stopped_paying';
        END IF;
      END IF;
    ELSE RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
  SELECT phone, sms_notifications_enabled INTO v_phone, v_sms_enabled FROM users WHERE id = v_recipient_id;
  IF v_phone IS NULL OR NOT v_sms_enabled THEN RETURN NEW; END IF;
  IF NOT can_send_sms(v_recipient_id) THEN RETURN NEW; END IF;
  -- 00743: at most 20 of these SMS a day go outside Cuba, all accounts together (TG-130).
  IF NOT public._sms_abroad_allowed('ride_status', v_phone, v_recipient_id, NEW.id, v_event_type) THEN RETURN NEW; END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;

  v_headers := jsonb_build_object('Content-Type','application/json','apikey',v_service_key,'Authorization','Bearer '||v_service_key);
  v_payload := jsonb_build_object('user_id',v_recipient_id::text,'phone',v_phone,'body',v_body,'ride_id',NEW.id::text,'event_type',v_event_type);

  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
    headers := v_headers, body := v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.notify_new_chat_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride RECORD;
  v_recipient_id UUID;
  v_sender_name TEXT;
  v_body_preview TEXT;
  v_service_key TEXT;
BEGIN
  SELECT customer_id, driver_id INTO v_ride
  FROM rides WHERE id = NEW.ride_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT full_name INTO v_sender_name
  FROM users WHERE id = NEW.sender_id;

  IF NEW.sender_id = v_ride.customer_id THEN
    IF v_ride.driver_id IS NOT NULL THEN
      v_recipient_id := get_driver_user_id(v_ride.driver_id);
    ELSE
      RETURN NEW;
    END IF;
  ELSE
    v_recipient_id := v_ride.customer_id;
  END IF;

  IF v_recipient_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_body_preview := LEFT(NEW.body, 100);
  IF LENGTH(NEW.body) > 100 THEN
    v_body_preview := v_body_preview || '...';
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || v_service_key,
      'apikey',        v_service_key
    ),
    body := jsonb_build_object(
      'user_id', v_recipient_id::text,
      'title', COALESCE(v_sender_name, 'Nuevo mensaje'),
      'body', v_body_preview,
      'category', 'chat',
      'data', jsonb_build_object(
        'type', 'chat',
        'ride_id', NEW.ride_id::text
      )
    )
  );

  RETURN NEW;
END;
$function$;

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
         proximity_pickup_notified_at, proximity_dropoff_notified_at, ride_mode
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
          body := jsonb_build_object('user_id',v_ride.customer_id::text,'title',CASE WHEN v_ride.ride_mode = 'cargo' THEN 'Tu paquete está por llegar' ELSE 'Llegando a destino' END,'body',CASE WHEN v_ride.ride_mode = 'cargo' THEN 'Llega al destino en unos 2 minutos' ELSE 'Estás a ~2 minutos de tu destino' END,'data',jsonb_build_object('type','proximity','ride_id',v_ride.id::text,'proximity_type','dropoff'),'category','proximity')
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.notify_rider_gps_override_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_service_key TEXT;
  v_headers JSONB;
  v_payload JSONB;
  v_data JSONB;
BEGIN
  IF NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_data := jsonb_build_object(
    'type',    'ride',
    'ride_id', NEW.id::text,
    'status',  NEW.status::text
  );

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  v_payload := jsonb_build_object(
    'user_id',  NEW.customer_id::text,
    'title',    '¿Ves a tu conductor?',
    'body',     'Tu conductor dice que está cerca. Abre la app y confirma si lo ves.',
    'category', 'ride',
    'data',     v_data
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := v_payload
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_rider_gps_override_request] exception for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.send_delivery_receipt_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_customer_email TEXT; v_customer_name TEXT; v_driver_name TEXT;
  v_dd RECORD; v_payload JSONB; v_service_key TEXT; v_headers JSONB;
BEGIN
  IF NEW.ride_mode <> 'cargo' OR NEW.status <> 'completed' OR OLD.status = 'completed' THEN RETURN NEW; END IF;
  SELECT public._user_mailable_email(u.id), u.full_name INTO v_customer_email, v_customer_name FROM users u WHERE u.id = NEW.customer_id LIMIT 1;
  IF v_customer_email IS NULL OR v_customer_email = '' THEN RETURN NEW; END IF;
  IF NEW.driver_id IS NOT NULL THEN
    SELECT u.full_name INTO v_driver_name
    FROM driver_profiles dp JOIN users u ON u.id = dp.user_id
    WHERE dp.id = NEW.driver_id LIMIT 1;
  END IF;
  SELECT recipient_name, package_category::text AS package_category,
    delivery_photo_url, delivery_otp_validated_at
  INTO v_dd FROM delivery_details WHERE ride_id = NEW.id LIMIT 1;
  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;
  v_payload := jsonb_build_object(
    'template', 'delivery_receipt_customer',
    'recipient_email', v_customer_email,
    'subject', 'Tu envío llegó — recibo TriciGo',
    'data', jsonb_build_object(
      'completed_at', NEW.completed_at,
      'pickup_address', NEW.pickup_address,
      'dropoff_address', NEW.dropoff_address,
      'driver_name', COALESCE(v_driver_name, ''),
      'recipient_name', COALESCE(v_dd.recipient_name, ''),
      'package_category', COALESCE(v_dd.package_category, ''),
      'delivery_photo_url', v_dd.delivery_photo_url,
      'delivery_otp_validated_at', v_dd.delivery_otp_validated_at,
      'final_fare', COALESCE(NEW.final_fare_cup, NEW.estimated_fare_cup, 0)
    )
  );
  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey', v_service_key
  );
  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
    headers := v_headers, body := v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cleanup_orphan_searching_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_count   INTEGER;
  v_abandon INTEGER;
BEGIN
  SELECT ((value #>> '{}')::INTEGER) INTO v_abandon
  FROM platform_config WHERE key = 'searching_abandon_seconds';
  v_abandon := COALESCE(v_abandon, 180);

  UPDATE rides
  SET status = 'canceled',
      cancellation_reason = 'searching_abandoned',
      canceled_at = now()
  WHERE status = 'searching'
    AND CASE
          WHEN is_scheduled = TRUE AND scheduled_at IS NOT NULL
            THEN scheduled_at     < now() - (v_abandon || ' seconds')::interval
          ELSE     searching_seen_at < now() - (v_abandon || ' seconds')::interval
        END
    -- 00628: a ride whose rider asked for help stays while support works on it.
    AND NOT EXISTS (
      SELECT 1 FROM public.ride_assist ra
      WHERE ra.ride_id = rides.id
        AND ra.help_requested_at > now() - make_interval(secs => public.get_platform_config_numeric('support_help_keepalive_s', 1800)))
    -- 00738: nor one its support owner opened, or with an offer of support's still running.
    AND NOT EXISTS (
      SELECT 1 FROM public.ride_assist ra
      WHERE ra.ride_id = rides.id AND ra.owner_id IS NOT NULL
        AND ra.owner_opened_at > now() - make_interval(secs => public.get_platform_config_numeric('support_help_keepalive_s', 1800)))
    AND NOT EXISTS (
      SELECT 1 FROM public.admin_actions a
      JOIN public.ride_offers o ON o.ride_id = rides.id AND o.driver_profile_id::text = a.new_values ->> 'driver_profile_id'
      WHERE a.action = 'support_offer_ride' AND a.target_id = rides.id::text
        AND a.created_at > now() - make_interval(secs => GREATEST(30, public.get_platform_config_numeric('support_offer_ttl_s', 120)))
        AND o.status = 'pending' AND o.expires_at > now());
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid      uuid;
  v_ride            rides%ROWTYPE;
  v_is_customer     boolean := false;
  v_is_driver       boolean := false;
  v_canceled_by     uuid;
  v_window_s        integer := 120;
  v_active          boolean := false;
  v_within_grace    boolean := false;
  v_eligible        boolean := false;
  v_count_24h       integer := 0;
  v_rating_value    numeric := NULL;
  v_is_grace        boolean := true;
  v_stars_before    numeric := NULL;
  v_stars_after     numeric := NULL;
  v_assess          jsonb := NULL;  -- 00726
  v_reason_exempt   boolean;        -- 00726
  v_dc              jsonb := NULL;  -- 00726
  v_expect          jsonb := NULL;  -- 00726
  v_redispatch      boolean := false; -- 00753
  v_previous_context text;
BEGIN
  -- 00726: the consequence the driver's sheet showed, set by driver_cancel_ride (a client cannot set
  -- app.* through PostgREST). Read once and cleared, so it never reaches another call.
  v_expect := NULLIF(current_setting('app.driver_cancel_expect', true), '')::jsonb;
  PERFORM set_config('app.driver_cancel_expect', '', true);

  v_caller_uid := auth.uid();
  IF v_caller_uid IS NULL THEN
    PERFORM log_rpc_attempt('cancel_ride', NULL, p_ride_id, 'unauthenticated', NULL);
    RETURN jsonb_build_object('error','unauthenticated');
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_not_found', NULL);
    RETURN jsonb_build_object('error','ride_not_found');
  END IF;

  IF v_ride.status IN ('completed','canceled') THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_already_closed', jsonb_build_object('status', v_ride.status));
    RETURN jsonb_build_object('error','ride_already_closed','status',v_ride.status);
  END IF;

  v_is_customer := (v_ride.customer_id = v_caller_uid);
  IF v_ride.driver_id IS NOT NULL THEN
    v_is_driver := EXISTS (
      SELECT 1 FROM driver_profiles WHERE id = v_ride.driver_id AND user_id = v_caller_uid
    );
  END IF;

  IF NOT v_is_customer AND NOT v_is_driver THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'unauthorized', NULL);
    RETURN jsonb_build_object('error','unauthorized');
  END IF;

  v_canceled_by := v_caller_uid;

  -- 00726: the driver's verdict is read before the UPDATE (the trail proof reads the live status).
  -- A failure here never stops the cancellation: it is logged and the ride cancels as before 00726.
  IF v_is_driver AND NOT v_is_customer THEN
    BEGIN
      v_assess := public._driver_cancellation_assess(v_ride, p_reason);
    EXCEPTION WHEN OTHERS THEN
      v_assess := NULL;
      PERFORM log_rpc_attempt('driver_cancellation', v_caller_uid, p_ride_id, 'assess_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  -- 00726: the driver confirmed the consequence the sheet showed. It must be the verdict applied now,
  -- by the server's clock and under the ride lock; when it changed (the grace ended, the no-show wait
  -- passed, another pause began) nothing is cancelled and the app asks again. Without a verdict
  -- (v_assess NULL: the assessment failed) there is nothing to compare: the ride cancels as before
  -- 00726, with no pause, never harsher than what was shown.
  IF v_expect IS NOT NULL AND v_assess IS NOT NULL
     AND ((v_expect->>'kind') IS DISTINCT FROM (v_assess->>'kind')
          OR COALESCE((v_expect->>'pause_minutes')::int, 0) <> COALESCE((v_assess->>'pause_minutes')::int, 0)) THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'verdict_changed',
      jsonb_build_object('expected', v_expect, 'kind', v_assess->>'kind',
                         'pause_minutes', COALESCE((v_assess->>'pause_minutes')::int, 0)));
    RETURN jsonb_build_object('error', 'verdict_changed', 'kind', v_assess->>'kind',
                              'pause_minutes', COALESCE((v_assess->>'pause_minutes')::int, 0));
  END IF;

  -- 00753: classify the supplied code under the ride lock, after the verdict comparison.
  v_redispatch := v_is_driver AND NOT v_is_customer
    AND v_ride.status IN ('accepted','driver_en_route','arrived_at_pickup')
    AND COALESCE(p_reason = ANY(ARRAY['too_far','accepted_by_mistake','cant_find_rider',
      'breakdown','safety','emergency','changed_plans','driver_delay','wrong_price','other']), false);
  IF v_redispatch THEN
    -- Required, not best effort: failure rolls back the release, independently of TG-64 logging.
    INSERT INTO public.ride_driver_exclusions(ride_id,driver_profile_id)
    VALUES(p_ride_id,v_ride.driver_id) ON CONFLICT DO NOTHING;
    v_previous_context := current_setting('app.driver_cancel_redispatch_ride',true);
    PERFORM set_config('app.driver_cancel_redispatch_ride',p_ride_id::text,true);
    BEGIN
      UPDATE public.rides SET
        status='searching', driver_id=NULL, accepted_at=NULL, driver_arrived_at=NULL,
        pickup_at=NULL, wait_time_minutes=0, wait_time_charge_cup=0,
        searching_seen_at=now(), last_dispatched_at=NULL, driver_redispatch_at=clock_timestamp(),
        canceled_at=NULL, canceled_by=NULL, cancellation_reason=NULL, cancellation_reason_code=NULL,
        driver_gps_status='healthy', driver_gps_unavailable_at=NULL,
        gps_override_requested_at=NULL, gps_override_confirmed_at=NULL, gps_check_distance_m=NULL,
        driver_custom_rate_cup=NULL, proximity_pickup_notified_at=NULL,
        scheduled_notified=CASE WHEN COALESCE(v_ride.is_scheduled,false)
          AND (v_ride.scheduled_at IS NULL OR v_ride.scheduled_at > now() + interval '10 minutes')
          THEN false ELSE scheduled_notified END
      WHERE id=p_ride_id;
      PERFORM set_config('app.driver_cancel_redispatch_ride',COALESCE(v_previous_context,''),true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.driver_cancel_redispatch_ride',COALESCE(v_previous_context,''),true);
      RAISE;
    END;
    -- Keep the accepted row for acceptance-rate history. A stale pending row cannot ring again.
    UPDATE public.ride_offers SET status='superseded',responded_at=now()
      WHERE ride_id=p_ride_id AND driver_profile_id=v_ride.driver_id AND status='pending';
    PERFORM public._reopen_ride_offers(p_ride_id,v_ride.driver_id);
    UPDATE public.dead_driver_releases SET reclaimed_at=now()
      WHERE ride_id=p_ride_id AND driver_profile_id=v_ride.driver_id AND reclaimed_at IS NULL;
  ELSE
  UPDATE rides SET
    status = 'canceled',
    canceled_at = now(),
    canceled_by = v_canceled_by,
    cancellation_reason = COALESCE(p_reason, cancellation_reason), cancellation_reason_code = CASE WHEN p_reason = ANY(ARRAY['changed_plans','driver_delay','wrong_price','other','no_show','passenger_gone','breakdown','safety','emergency','too_far','accepted_by_mistake','rider_asked','cant_find_rider']) THEN p_reason ELSE cancellation_reason_code END
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

  END IF;

  SELECT COALESCE(free_cancel_window_s, 120) INTO v_window_s
    FROM cancellation_fee_configs
   WHERE service_type = v_ride.service_type AND is_active = true;
  IF v_window_s IS NULL THEN v_window_s := 120; END IF;

  v_active := v_ride.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress');
  v_within_grace := (v_ride.accepted_at IS NOT NULL
                     AND EXTRACT(EPOCH FROM (now() - v_ride.accepted_at)) <= v_window_s);
  -- A driver cancelling for passenger no-show is NOT penalized.
  -- 00726: for a driver the exemption is the server's verdict: a no-show counts as one only when the
  -- driver arrived, waited and was near the pickup.
  IF v_assess IS NOT NULL THEN
    v_reason_exempt := COALESCE((v_assess->>'reason_exempt')::boolean, false);
  ELSE
    v_reason_exempt := COALESCE(p_reason, '') = ANY(ARRAY['no_show','passenger_no_show','passenger_gone','breakdown','safety','emergency']);
  END IF;
  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt;

  IF v_is_driver THEN
    SELECT rating_avg INTO v_stars_before FROM driver_profiles WHERE user_id = v_canceled_by;
  ELSE
    SELECT rating_avg INTO v_stars_before FROM customer_profiles WHERE user_id = v_canceled_by;
  END IF;
  v_stars_after := v_stars_before;

  IF v_eligible THEN
    SELECT COUNT(*) INTO v_count_24h
      FROM cancellation_rating_events
     WHERE user_id = v_canceled_by
       AND created_at > now() - INTERVAL '24 hours';

    v_rating_value := CASE
      WHEN v_count_24h = 0 THEN NULL
      WHEN v_count_24h = 1 THEN get_platform_config_numeric('cancel_rating_value_second', 3.0)
      ELSE                        get_platform_config_numeric('cancel_rating_value_third', 2.0)
    END;
    v_is_grace := (v_rating_value IS NULL);

    INSERT INTO cancellation_rating_events (user_id, ride_id, rating_value, role_at_event, reason)
    VALUES (
      v_canceled_by, p_ride_id, v_rating_value,
      CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      COALESCE(p_reason, 'late_cancellation')
    )
    ON CONFLICT (user_id, ride_id) WHERE ride_id IS NOT NULL DO NOTHING;

    PERFORM set_config('app.trusted_cancel_update', '1', true);
    UPDATE users
       SET cancellation_count = COALESCE(cancellation_count, 0) + 1,
           last_cancellation_at = now()
     WHERE id = v_canceled_by;
    PERFORM set_config('app.trusted_cancel_update', 'off', true);

    IF v_is_driver THEN
      SELECT rating_avg INTO v_stars_after FROM driver_profiles WHERE user_id = v_canceled_by;
    ELSE
      SELECT rating_avg INTO v_stars_after FROM customer_profiles WHERE user_id = v_canceled_by;
    END IF;
  ELSE
    v_is_grace := true;
  END IF;

  -- 00726: the driver's cancellation, and the pause of offers when it counts.
  IF v_assess IS NOT NULL THEN
    BEGIN
      v_dc := public._driver_cancellation_record(v_ride, p_reason, v_assess);
    EXCEPTION WHEN OTHERS THEN
      v_dc := NULL;
      PERFORM log_rpc_attempt('driver_cancellation', v_caller_uid, p_ride_id, 'record_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  -- 00753: the original locked row still drives the rating and record above.
  IF v_redispatch THEN
    PERFORM public._support_ride_push('cancel_ride',p_ride_id,v_ride.customer_id,
      'Buscando otro conductor','Tu conductor canceló. Buscamos otro.','ride',
      jsonb_build_object('reason','driver_canceled_redispatch'));
    IF NOT COALESCE(v_ride.is_scheduled,false) OR v_ride.scheduled_at <= now() + interval '10 minutes' THEN
      BEGIN
        PERFORM public.dispatch_ride(p_ride_id);
      EXCEPTION WHEN OTHERS THEN
        PERFORM public.log_rpc_attempt('cancel_ride',v_caller_uid,p_ride_id,'dispatch_failed',
          jsonb_build_object('sqlstate',SQLSTATE,'error',SQLERRM));
      END;
    END IF;
  END IF;

  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',
    jsonb_build_object(
      'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      'eligible', v_eligible,
      'is_grace', v_is_grace,
      'rating_value', v_rating_value,
      'cancel_count_24h', v_count_24h,
      'stars_before', v_stars_before,
      'stars_after', v_stars_after
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'canceled_by', v_canceled_by,
    'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
    'fee_cup', 0,
    'fee_trc', 0,
    'fee_reason', CASE WHEN v_eligible AND NOT v_is_grace THEN 'rating_penalty' ELSE 'free_cancel' END,
    'penalty_amount', 0,
    'is_blocked', false,
    'rating_penalized', (v_eligible AND v_rating_value IS NOT NULL),
    'is_grace', v_is_grace,
    'cancel_count_24h', v_count_24h,
    'rating_value', v_rating_value,
    'stars_before', v_stars_before,
    'stars_after', v_stars_after,
    'driver_cancellation', v_dc  -- 00726
  ) || CASE WHEN v_redispatch THEN jsonb_build_object('status','searching','redispatched',true)
            ELSE '{}'::jsonb END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.touch_searching_ride(p_ride_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  UPDATE rides SET searching_seen_at = now()
  WHERE id = p_ride_id
    AND status = 'searching'
    AND customer_id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ride_update_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid uuid;
  v_is_admin   boolean;
  v_is_customer boolean;
  v_is_driver  boolean;
BEGIN
  v_caller_uid := auth.uid();
  IF v_caller_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- 00671: ops staff inside an ops function acting on this ride.
  SELECT is_admin() OR public._ops_acting_on(NEW.id) INTO v_is_admin;
  IF v_is_admin THEN
    RETURN NEW;
  END IF;
  v_is_customer := (OLD.customer_id = v_caller_uid);
  v_is_driver := (OLD.driver_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM driver_profiles WHERE id = OLD.driver_id AND user_id = v_caller_uid
  ));
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'cannot modify customer_id';
  END IF;

  -- 00753: the generic status RPC also consults the FSM. These newly allowed edges
  -- must still be reachable only through the authorized cancellation UPDATE.
  IF OLD.status IN ('accepted','driver_en_route','arrived_at_pickup') AND NEW.status='searching'
     AND NOT (v_is_driver AND NOT v_is_customer AND NEW.driver_id IS NULL
       AND COALESCE(current_setting('app.driver_cancel_redispatch_ride',true),'')=NEW.id::text) THEN
    RAISE EXCEPTION 'driver_redispatch_via_cancel_ride';
  END IF;

  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
    IF OLD.driver_id IS NULL
       AND NEW.driver_id IS NOT NULL
       AND OLD.status = 'searching'
       AND NEW.status = 'accepted' THEN
      NULL;
    ELSIF v_is_driver AND NOT v_is_customer
       AND OLD.status IN ('accepted','driver_en_route','arrived_at_pickup')
       AND NEW.status='searching' AND NEW.driver_id IS NULL
       AND COALESCE(current_setting('app.driver_cancel_redispatch_ride',true),'')=NEW.id::text THEN
      -- 00753: one authorized cancellation UPDATE, not a bypass of estimates or money checks.
      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify driver_id (use accept_ride RPC)';
    END IF;
  END IF;

  IF NEW.final_fare_cup IS DISTINCT FROM OLD.final_fare_cup
     OR NEW.final_fare_trc IS DISTINCT FROM OLD.final_fare_trc THEN
    IF OLD.final_fare_cup IS NULL
       AND NEW.final_fare_cup IS NOT NULL
       AND OLD.status IN ('in_progress','arrived_at_destination')
       AND NEW.status = 'completed' THEN
      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify final_fare (use complete_ride RPC)';
    END IF;
  END IF;

  IF NEW.payment_method IS DISTINCT FROM OLD.payment_method
     AND NOT (OLD.status = 'completed' AND OLD.payment_method = 'tricicoin'
              AND NEW.payment_method = 'mixed'
              AND COALESCE(current_setting('app.ride_payment_to_mixed', true), '') = '1')
     -- 00694: driver_finish_ride's cash fallback, while the ride is still active.
     AND NOT (OLD.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
              AND OLD.payment_method IN ('tricicoin', 'mixed') AND NEW.payment_method = 'cash'
              AND COALESCE(current_setting('app.ride_payment_to_cash', true), '') = '1') THEN
    RAISE EXCEPTION 'cannot modify payment_method on active ride';
  END IF;
  IF NEW.cancellation_fee_cup IS DISTINCT FROM OLD.cancellation_fee_cup
     OR NEW.cancellation_fee_trc IS DISTINCT FROM OLD.cancellation_fee_trc THEN
    RAISE EXCEPTION 'cannot modify cancellation_fee (use cancel_ride RPC)';
  END IF;
  IF v_is_driver AND NOT v_is_customer THEN
    IF NEW.estimated_fare_cup IS DISTINCT FROM OLD.estimated_fare_cup
       OR NEW.estimated_fare_trc IS DISTINCT FROM OLD.estimated_fare_trc
       OR NEW.estimated_distance_m IS DISTINCT FROM OLD.estimated_distance_m
       OR NEW.estimated_duration_s IS DISTINCT FROM OLD.estimated_duration_s THEN
      RAISE EXCEPTION 'driver cannot modify ride estimates';
    END IF;
    IF NEW.pickup_location::text IS DISTINCT FROM OLD.pickup_location::text
       OR NEW.dropoff_location::text IS DISTINCT FROM OLD.dropoff_location::text
       OR NEW.pickup_address IS DISTINCT FROM OLD.pickup_address
       OR NEW.dropoff_address IS DISTINCT FROM OLD.dropoff_address
       OR NEW.pickup_notes IS DISTINCT FROM OLD.pickup_notes
       OR NEW.dropoff_notes IS DISTINCT FROM OLD.dropoff_notes THEN
      RAISE EXCEPTION 'driver cannot modify pickup/dropoff';
    END IF;
  END IF;
  IF v_is_customer AND NOT v_is_driver THEN
    IF NEW.driver_arrived_at IS DISTINCT FROM OLD.driver_arrived_at
       OR NEW.pickup_at IS DISTINCT FROM OLD.pickup_at
       OR NEW.arrived_at_destination_at IS DISTINCT FROM OLD.arrived_at_destination_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
      RAISE EXCEPTION 'customer cannot modify driver timestamps';
    END IF;
    IF NEW.actual_distance_m IS DISTINCT FROM OLD.actual_distance_m
       OR NEW.actual_duration_s IS DISTINCT FROM OLD.actual_duration_s THEN
      RAISE EXCEPTION 'customer cannot modify actuals';
    END IF;
    -- CLI-001: pricing fields used as source of truth by complete_ride_and_pay
    IF NEW.surge_multiplier IS DISTINCT FROM OLD.surge_multiplier
       OR NEW.driver_custom_rate_cup IS DISTINCT FROM OLD.driver_custom_rate_cup
       OR NEW.wallet_ratio IS DISTINCT FROM OLD.wallet_ratio
       OR NEW.insurance_premium_cup IS DISTINCT FROM OLD.insurance_premium_cup
       OR NEW.wait_time_charge_cup IS DISTINCT FROM OLD.wait_time_charge_cup THEN
      RAISE EXCEPTION 'customer cannot modify pricing fields (surge_multiplier, driver_custom_rate_cup, wallet_ratio, insurance_premium_cup, wait_time_charge_cup)';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ride_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_user_role user_role;
  v_transition_valid BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    INSERT INTO ride_transitions (ride_id, from_status, to_status, actor_id, actor_role)
    VALUES (NEW.id, OLD.status, NEW.status, NULL, 'admin');
    RETURN NEW;
  END IF;

  SELECT role INTO v_user_role FROM users WHERE id = auth.uid();

  -- Marketing rides as a passenger: its rights over a ride are a customer's
  -- (or a driver's, below, when it owns the approved driver profile).
  -- 00671: inside an ops function acting on this ride (_ops_allow), the operator moves it as
  -- an admin.
  IF v_user_role = 'operator' AND public._ops_acting_on(NEW.id) THEN
    v_user_role := 'admin';
  ELSIF v_user_role IN ('marketing', 'operator') THEN
    v_user_role := 'customer';
  END IF;

  IF v_user_role NOT IN ('admin', 'super_admin')
     AND NEW.driver_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM driver_profiles dp
       WHERE dp.id = NEW.driver_id
         AND dp.user_id = auth.uid()
         AND dp.status = 'approved'
     ) THEN
    v_user_role := 'driver';
  -- 00826: a driver who asked for this ride is its passenger, whatever the account is.
  ELSIF v_user_role = 'driver' AND NEW.customer_id = auth.uid()
     AND NOT EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.user_id = auth.uid()) THEN
    v_user_role := 'customer';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM valid_transitions
    WHERE from_status = OLD.status
      AND to_status = NEW.status
      AND v_user_role = ANY(allowed_roles)
  ) INTO v_transition_valid;

  IF NOT v_transition_valid THEN
    RAISE EXCEPTION 'Invalid ride transition from % to % for role %',
      OLD.status, NEW.status, v_user_role;
  END IF;

  INSERT INTO ride_transitions (ride_id, from_status, to_status, actor_id, actor_role)
  VALUES (NEW.id, OLD.status, NEW.status, auth.uid(), v_user_role);

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public._support_ride_push(p_rpc text, p_ride_id uuid, p_user_id uuid,
  p_title text, p_body text, p_category text, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;
  BEGIN
    v_key := public.get_service_role_key();
    IF v_key IS NULL OR v_key = '' THEN
      RAISE WARNING '%: no service role key, no push for ride %', p_rpc, p_ride_id;
      PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_ride_id, 'push_failed',
        jsonb_build_object('user_id', p_user_id, 'error', 'no service role key'));
    ELSE
      PERFORM public.cron_http_post('support-ride-resolved',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object('user_id', p_user_id::text, 'title', p_title, 'body', p_body,
                                      'category', p_category,
                                      'data', COALESCE(p_data, '{}'::jsonb) || jsonb_build_object('ride_id', p_ride_id::text)));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '%: the push for ride % failed: % %', p_rpc, p_ride_id, SQLSTATE, SQLERRM;
    PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_ride_id, 'push_failed',
      jsonb_build_object('user_id', p_user_id, 'error', SQLERRM));
  END;
END;
$function$;
