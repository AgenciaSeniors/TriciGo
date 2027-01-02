-- Scaffold for the 00718 rehearsal (supabase/tests/00718/run.sh).
-- Only what notify_delivery_recipient_on_accept reads and calls, with prod's
-- live body (md5 27ad1ad563f821a01cf7802a52912d0e, read with
-- pg_get_functiondef on 2026-12-04) and its trigger as prod has it.
-- _third_party_person_name and log_rpc_attempt are prod's bodies;
-- get_service_role_key returns a test value, and net.http_post records each
-- call in public.test_http_calls instead of sending it.
-- The tables and the function belong to tricigo_owner, a non-superuser (prod: postgres).

DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tricigo_owner') THEN CREATE ROLE tricigo_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;
GRANT CREATE, USAGE ON SCHEMA public TO tricigo_owner;

CREATE TABLE public.test_http_calls (id bigserial PRIMARY KEY, url text, body jsonb);
CREATE SCHEMA net;
CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
  RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_catalog
  AS $f$ INSERT INTO public.test_http_calls (url, body) VALUES (url, body) RETURNING id $f$;
GRANT USAGE ON SCHEMA net TO tricigo_owner;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'completed', 'canceled');
ALTER TYPE public.ride_status OWNER TO tricigo_owner;

SET ROLE tricigo_owner;

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL, ride_mode text NOT NULL DEFAULT 'passenger',
  status public.ride_status NOT NULL DEFAULT 'searching', share_token text, estimated_duration_s integer,
  delivery_recipient_notified_at timestamptz);
CREATE TABLE public.delivery_details (ride_id uuid NOT NULL, recipient_phone text, recipient_name text, delivery_otp text);
CREATE TABLE public.rpc_attempt_log (
  id bigserial PRIMARY KEY, rpc_name text, caller_uid uuid, target_id uuid, outcome text, metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now());

CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'test-service-key'::text $f$;

CREATE FUNCTION public._third_party_person_name(p_name text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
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
$f$;

CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $f$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$f$;

CREATE FUNCTION public.notify_delivery_recipient_on_accept()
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
  v_recipient_first TEXT;
  v_customer_first TEXT;
  v_eta_s INTEGER;
  v_eta_label TEXT;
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
  RETURNING share_token, estimated_duration_s
  INTO v_share_token, v_eta_s;

  GET DIAGNOSTICS v_claimed_rows = ROW_COUNT;
  IF v_claimed_rows = 0 OR v_share_token IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT dd.recipient_phone,
         split_part(COALESCE(dd.recipient_name, ''), ' ', 1),
         split_part(COALESCE(u.full_name, ''), ' ', 1),
         dd.delivery_otp
  INTO v_recipient_phone, v_recipient_first, v_customer_first, v_otp
  FROM delivery_details dd
  LEFT JOIN users u ON u.id = NEW.customer_id
  WHERE dd.ride_id = NEW.id
  LIMIT 1;

  IF v_recipient_phone IS NULL OR v_recipient_phone = '' THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RAISE WARNING '[notify_recipient] service_role_key missing — skipping send-sms for ride %', NEW.id;
    RETURN NEW;
  END IF;

  v_eta_label := CASE
    WHEN v_eta_s IS NOT NULL AND v_eta_s > 0 THEN '~' || CEIL(v_eta_s / 60.0)::text || ' min'
    ELSE NULL
  END;

  v_body := COALESCE(NULLIF(v_recipient_first, ''), 'Hola') || ', ' ||
            COALESCE(NULLIF(v_customer_first, ''), 'un contacto') ||
            ' te envia un paquete via TriciGo.' ||
            CASE WHEN v_eta_label IS NOT NULL THEN ' ETA ' || v_eta_label || '.' ELSE '' END ||
            ' Sigue tu envio: https://tricigo.com/track/share/' || v_share_token ||
            CASE WHEN v_otp IS NOT NULL AND v_otp <> '' THEN ' Codigo para recibir: ' || v_otp ELSE '' END;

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

CREATE TRIGGER trg_notify_delivery_recipient AFTER UPDATE OF status ON public.rides FOR EACH ROW
  WHEN (((new.status = 'accepted'::public.ride_status) AND (old.status = 'searching'::public.ride_status) AND (new.ride_mode = 'cargo'::text)))
  EXECUTE FUNCTION public.notify_delivery_recipient_on_accept();

RESET ROLE;

DO $c$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_delivery_recipient_on_accept()'::regprocedure)
     <> '27ad1ad563f821a01cf7802a52912d0e' THEN
    RAISE EXCEPTION 'scaffold: notify_delivery_recipient_on_accept is not the live body';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = '_third_party_person_name') <> '5cf3955820fc9db845f8831fb791fc22' THEN
    RAISE EXCEPTION 'scaffold: _third_party_person_name is not the live body';
  END IF;
END $c$;
