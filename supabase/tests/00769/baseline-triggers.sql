-- Definitions from 00451, 00634, 00487 and 00427.

CREATE OR REPLACE FUNCTION public.tg_rides_normalize_scheduling()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_catalog'
AS $$
BEGIN
  -- Un ride es "scheduled" solo si lleva un scheduled_at futuro real; scheduled_notified es siempre
  -- false al crear (el cron activate_scheduled_rides lo pone true vía UPDATE, no INSERT). Esto cierra
  -- el bypass del lock: un cliente no puede marcar un ride normal como pending-scheduled.
  NEW.is_scheduled := (NEW.scheduled_at IS NOT NULL AND NEW.scheduled_at > now());
  NEW.scheduled_notified := false;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_scheduled_rides()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride RECORD;
  v_activated INTEGER := 0;
BEGIN
  FOR v_ride IN
    SELECT r.id
    FROM rides r
    WHERE r.is_scheduled = true
      AND r.scheduled_notified = false
      AND r.status = 'searching'
      AND r.scheduled_at IS NOT NULL
      AND r.scheduled_at <= NOW() + interval '10 minutes'
      AND r.scheduled_at >  NOW() - interval '15 minutes'
  LOOP
    BEGIN
      UPDATE rides SET scheduled_notified = true WHERE id = v_ride.id;
      PERFORM dispatch_ride(v_ride.id);
      v_activated := v_activated + 1;
    EXCEPTION WHEN OTHERS THEN
      -- p.ej. el cliente ya tiene otro ride activo → conflicto con el índice único. No abortar el
      -- batch: dejar este ride pending (se reintenta el próximo tick / cuando se libere el otro).
      RAISE WARNING 'activate_scheduled_rides: ride % no activado (%) — queda pending, reintenta', v_ride.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_activated;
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

CREATE OR REPLACE FUNCTION public._normalize_cuban_phone(p_phone text)
  RETURNS text
  LANGUAGE plpgsql
  IMMUTABLE
  SET search_path TO 'pg_catalog'
AS $$
DECLARE
  v_digits text;
BEGIN
  IF p_phone IS NULL THEN
    RETURN NULL;
  END IF;
  v_digits := regexp_replace(p_phone, '\D', '', 'g');
  -- Bare local mobile: 8 digits starting with 5 (legacy) or 6 (new 63/64)
  IF v_digits ~ '^[56]\d{7}$' THEN
    RETURN '+53' || v_digits;
  -- With country code, no +: 53 followed by the 8-digit subscriber number
  ELSIF v_digits ~ '^53\d{8}$' THEN
    RETURN '+' || v_digits;
  END IF;
  RETURN p_phone;
END;
$$;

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
      customer_id         = v_anon_id,   -- NOT NULL → re-point to the anon user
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

CREATE TRIGGER rides_normalize_scheduling BEFORE INSERT ON rides
  FOR EACH ROW EXECUTE FUNCTION tg_rides_normalize_scheduling();
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON rides
  FOR EACH ROW EXECUTE FUNCTION tg_rides_client_write_guard();

-- Shared audit function from 00576, as deployed: production holds the body without its comments
-- (md5 d6c42cef), not the file's text (f87ece7c). 00769 must patch the deployed one.
CREATE OR REPLACE FUNCTION public.record_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c_telemetry CONSTANT text[] :=
    ARRAY['last_heartbeat_at', 'current_location', 'current_heading', 'updated_at'];
BEGIN
  IF TG_TABLE_NAME = 'driver_profiles' AND TG_OP = 'UPDATE' THEN
    IF (to_jsonb(OLD) - c_telemetry) IS NOT DISTINCT FROM (to_jsonb(NEW) - c_telemetry) THEN
      IF NEW.last_heartbeat_at IS DISTINCT FROM OLD.last_heartbeat_at THEN
        INSERT INTO driver_heartbeat_log (driver_profile_id, beat_at, is_online)
        VALUES (NEW.id, NEW.last_heartbeat_at, NEW.is_online);
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO audit_log (table_name, record_id, operation, old_values, new_values, changed_by)
  VALUES (
    TG_TABLE_NAME,
    COALESCE(NEW.id::TEXT, OLD.id::TEXT),
    TG_OP,
    CASE WHEN TG_OP IN ('DELETE', 'UPDATE') THEN to_jsonb(OLD) ELSE NULL END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END,
    auth.uid()
  );
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'record_audit failed for %.%: % %',
    TG_TABLE_NAME, COALESCE(NEW.id::TEXT, OLD.id::TEXT), SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$;
DO $$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.record_audit()'::regprocedure)
     <> 'd6c42cef8dcb7ab3639bed61cc3137be' THEN
    RAISE EXCEPTION 'The rehearsal has the wrong audit trigger baseline';
  END IF;
END $$;
CREATE TRIGGER audit_rides AFTER INSERT OR UPDATE OR DELETE ON rides
  FOR EACH ROW EXECUTE FUNCTION record_audit();
