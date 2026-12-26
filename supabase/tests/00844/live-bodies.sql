-- The nine functions of production that 00844 patches or leans on (run.sh compares their md5) and their triggers
-- on rides. Used by scaffold.sql and by charge.sql.
CREATE OR REPLACE FUNCTION public.get_public_delivery_by_token(p_token text)
 RETURNS TABLE(ride_id uuid, status text, pickup_lat double precision, pickup_lng double precision, pickup_address text, dropoff_lat double precision, dropoff_lng double precision, dropoff_address text, accepted_at timestamp with time zone, pickup_at timestamp with time zone, arrived_at_destination_at timestamp with time zone, completed_at timestamp with time zone, canceled_at timestamp with time zone, estimated_duration_s integer, customer_first_name text, recipient_first_name text, driver_first_name text, driver_avatar_url text, driver_rating numeric, vehicle_make text, vehicle_model text, vehicle_color text, vehicle_plate text, vehicle_type text, package_description text, package_category text, pickup_photo_url text, delivery_photo_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT r.id, r.status::text, r.pickup_lat, r.pickup_lng, r.pickup_address,
    r.dropoff_lat, r.dropoff_lng, r.dropoff_address,
    r.accepted_at, r.pickup_at, r.arrived_at_destination_at,
    r.completed_at, r.canceled_at, r.estimated_duration_s,
    split_part(COALESCE(uc.full_name, ''), ' ', 1),
    split_part(COALESCE(dd.recipient_name, ''), ' ', 1),
    split_part(COALESCE(ud.full_name, ''), ' ', 1),
    ud.avatar_url, dp.rating_avg,
    v.make, v.model, v.color, v.plate_number, v.type::text,
    dd.package_description, dd.package_category::text,
    dd.pickup_photo_url, dd.delivery_photo_url
  FROM rides r
  LEFT JOIN users uc ON uc.id = r.customer_id
  LEFT JOIN delivery_details dd ON dd.ride_id = r.id
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  LEFT JOIN users ud ON ud.id = dp.user_id
  LEFT JOIN vehicles v ON v.id = r.vehicle_id
  WHERE r.share_token = p_token AND r.ride_mode = 'cargo'
    AND (r.share_token_expires_at IS NULL OR r.share_token_expires_at > NOW())
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.check_rate_limit(p_key text, p_max_requests integer, p_window_seconds integer)
RETURNS TABLE(allowed boolean, current_count integer, reset_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $function$
DECLARE
  v_window_start TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  v_window_start := to_timestamp(
    floor(EXTRACT(EPOCH FROM NOW()) / p_window_seconds) * p_window_seconds
  );

  INSERT INTO rate_limits (key, window_start, count)
  VALUES (p_key, v_window_start, 1)
  ON CONFLICT (key, window_start)
  DO UPDATE SET count = rate_limits.count + 1
  RETURNING rate_limits.count INTO v_count;

  RETURN QUERY SELECT
    v_count <= p_max_requests,
    v_count,
    v_window_start + (p_window_seconds * INTERVAL '1 second');
END;
$function$;

CREATE OR REPLACE FUNCTION public._third_party_person_name(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH w AS (
    SELECT t.word, row_number() OVER (ORDER BY t.ord) AS n
    FROM (
      SELECT regexp_replace(s.word, '[^A-Za-zÀ-ÖØ-öø-ÿ''-]', '', 'g') AS word, s.ord
      FROM regexp_split_to_table(coalesce(p_name, ''), '\s+') WITH ORDINALITY AS s(word, ord)
    ) t
    WHERE t.word ~ '[A-Za-zÀ-ÖØ-öø-ÿ]'
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM w WHERE n = 2) THEN (SELECT left(word, 20) FROM w WHERE n = 1)
    ELSE (SELECT left(word, 20) FROM w WHERE n = 1) || ' ' || (SELECT upper(left(word, 1)) FROM w WHERE n = 2) || '.'
  END;
$function$;

CREATE OR REPLACE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $f$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$f$;

CREATE OR REPLACE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 30000)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net', 'pg_catalog'
AS $function$
DECLARE
  v_url     text := url;
  v_headers jsonb := headers;
  v_body    jsonb := body;
  v_timeout integer := timeout_milliseconds;
  v_id      bigint;
BEGIN
  v_id := net.http_post(url := v_url, headers := v_headers, body := v_body,
                        timeout_milliseconds := v_timeout);
  BEGIN
    INSERT INTO public.cron_http_calls (request_id, jobname, url)
    VALUES (v_id, p_jobname, v_url)
    ON CONFLICT (request_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'cron_http_post: bookkeeping failed for % (request %): % %',
      p_jobname, v_id, SQLSTATE, SQLERRM;
  END;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_share_token_on_accept()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.status = 'accepted' AND OLD.status = 'searching' AND NEW.share_token IS NULL THEN
    NEW.share_token := encode(extensions.gen_random_bytes(12), 'hex');
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_share_token_expiry()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $function$
BEGIN
  -- When the ride ends, or when a ride that already ended gets a link (00831).
  IF NEW.status IN ('completed', 'canceled', 'disputed')
     AND (OLD.status IS NULL OR OLD.status NOT IN ('completed', 'canceled', 'disputed')
          OR NEW.share_token IS DISTINCT FROM OLD.share_token)
     AND NEW.share_token IS NOT NULL
     AND NEW.share_token_expires_at IS NULL
  THEN
    NEW.share_token_expires_at := NOW() + INTERVAL '48 hours';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_client_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- The only columns the apps write on a ride directly: the share link, chained
  -- rides and the fare split. Everything else belongs to the ride RPCs.
  c_client_columns CONSTANT text[] := ARRAY[
    'share_token', 'share_token_expires_at', 'next_ride_id', 'is_chained',
    'is_split', 'status', 'updated_at'];
BEGIN
  -- Inside a SECURITY DEFINER RPC current_user is the function's owner, and the
  -- service role, cron and SQL sessions are other roles: only a raw PostgREST
  -- write from an app arrives here as anon or authenticated.
  IF current_user NOT IN ('anon', 'authenticated') OR is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'completed' AND NEW.status = 'disputed'
              AND EXISTS (SELECT 1 FROM ride_disputes d
                          WHERE d.ride_id = NEW.id
                            AND d.opened_by = auth.uid()
                            AND d.status IN ('open', 'under_review', 'escalated'))) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'El estado del viaje solo cambia desde la app: aceptar, llegar, iniciar, terminar o cancelar.',
      DETAIL  = 'ride_status_via_rpc';
  END IF;

  IF (to_jsonb(NEW) - c_client_columns) IS DISTINCT FROM (to_jsonb(OLD) - c_client_columns) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'Ese dato del viaje no se puede cambiar desde la app.',
      DETAIL  = 'ride_column_via_rpc';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_delivery_recipient_on_accept()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_service_key TEXT;
  v_headers JSONB;
  v_body TEXT;
  v_share_token TEXT;
  v_recipient_phone TEXT;
  v_customer_first TEXT;
  v_claimed_rows INTEGER;
  v_otp TEXT;
BEGIN
  IF NEW.ride_mode <> 'cargo' OR NEW.status <> 'accepted' OR OLD.status = 'accepted' THEN
    RETURN NEW;
  END IF;

  UPDATE rides
  SET delivery_recipient_notified_at = NOW()
  WHERE id = NEW.id
    AND delivery_recipient_notified_at IS NULL
  RETURNING share_token
  INTO v_share_token;

  GET DIAGNOSTICS v_claimed_rows = ROW_COUNT;
  IF v_claimed_rows = 0 OR v_share_token IS NULL THEN
    RETURN NEW;
  END IF;

  -- 00718: the name reaches a third party. First word only, letters only
  -- (_third_party_person_name, 00635).
  SELECT dd.recipient_phone,
         split_part(COALESCE(public._third_party_person_name(u.full_name), ''), ' ', 1),
         dd.delivery_otp
  INTO v_recipient_phone, v_customer_first, v_otp
  FROM delivery_details dd
  LEFT JOIN users u ON u.id = NEW.customer_id
  WHERE dd.ride_id = NEW.id
  LIMIT 1;

  IF v_recipient_phone IS NULL OR v_recipient_phone = '' THEN
    RETURN NEW;
  END IF;

  -- 00718 (TG-9 point 13): a delivery from a test account never texts its
  -- recipient: the tester types the number, and it can be anyone's.
  IF EXISTS (SELECT 1 FROM public.users tu WHERE tu.id = NEW.customer_id AND tu.is_test) THEN
    PERFORM public.log_rpc_attempt('notify_delivery_recipient_on_accept', NEW.customer_id, NEW.id, 'skipped_test_sender', NULL);
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RAISE WARNING '[notify_recipient] service_role_key missing — skipping send-sms for ride %', NEW.id;
    RETURN NEW;
  END IF;

  -- 00819: two parts of UCS-2 (134 characters) with a name of up to 10 letters. The recipient's
  -- own name and the minutes of the trip are out: they took it to three.
  v_body := 'TriciGo: ' || COALESCE(NULLIF(v_customer_first, ''), 'Alguien') ||
            ' te envía un paquete. Síguelo: https://tricigo.com/track/share/' || v_share_token ||
            CASE WHEN v_otp IS NOT NULL AND v_otp <> '' THEN ' Código para recibirlo: ' || v_otp ELSE '' END;

  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey', v_service_key
  );

  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
    headers := v_headers,
    body := jsonb_build_object(
      'phone', v_recipient_phone,
      'body', v_body,
      'ride_id', NEW.id::text,
      'event_type', 'delivery_recipient_notify'
    )
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_recipient] exception for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

-- Their search_path in production.
ALTER FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) SET search_path TO 'public', 'pg_catalog';
ALTER FUNCTION public.generate_share_token_on_accept() SET search_path TO 'public', 'extensions', 'pg_catalog';
GRANT EXECUTE ON FUNCTION public.get_public_delivery_by_token(text) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer), public.log_rpc_attempt(text, uuid, uuid, text, jsonb),
  public.cron_http_post(text, text, jsonb, jsonb, integer), public._third_party_person_name(text) FROM PUBLIC, anon, authenticated;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();
CREATE TRIGGER trg_set_share_token_expiry BEFORE UPDATE OF status, share_token ON public.rides FOR EACH ROW EXECUTE FUNCTION public.set_share_token_expiry();
CREATE TRIGGER trg_share_token_on_accept BEFORE UPDATE ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'accepted' AND OLD.status = 'searching') EXECUTE FUNCTION public.generate_share_token_on_accept();
CREATE TRIGGER trg_notify_delivery_recipient AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (NEW.status = 'accepted' AND OLD.status = 'searching' AND NEW.ride_mode = 'cargo') EXECUTE FUNCTION public.notify_delivery_recipient_on_accept();
