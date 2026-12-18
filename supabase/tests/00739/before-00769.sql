-- What production held before 00769 (TG-10), as far as 00769 reads it, so the 00739 rehearsal
-- applies the real 00769 instead of adding its column by hand (cross-review pr1434-tg90-v5, B1).
-- Loaded as postgres. The bodies are the ones the 00769 rehearsal pins (its scaffold.sql and
-- baseline-triggers.sql), with their md5 checks; the ride client write guard is a stand-in that only
-- has the production trigger's name and timing, which is all 00769 checks (its behavior is rehearsed
-- in supabase/tests/00634).
SET search_path = public, pg_catalog;
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS shared_ride boolean NOT NULL DEFAULT false;

-- 00448: the one-active-ride trigger and the index 00769 replaces with the slot index.
\ir ../../migrations/00448_scheduled_ride_active_lock_carveout.sql
CREATE TRIGGER trg_enforce_one_active_ride_per_customer BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.enforce_one_active_ride_per_customer();

CREATE FUNCTION public.tg_rides_client_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RETURN NEW; END $$;
CREATE TRIGGER rides_client_write_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();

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
BEGIN
  SELECT r.customer_id, dp.user_id, r.status::text
    INTO v_rider, v_driver_user, v_status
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
    ru.phone AS rider_phone,
    du.phone AS driver_phone
  FROM (SELECT 1) one
  LEFT JOIN users ru ON ru.id = v_rider
  LEFT JOIN users du ON du.id = v_driver_user;
END;
$function$;
REVOKE ALL ON FUNCTION get_ride_contact_info(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_ride_contact_info(uuid) TO authenticated, service_role;
DO $$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_ride_contact_info(uuid)'::regprocedure)
     <> '0770ee473278e6378df51f9d701222c3' THEN
    RAISE EXCEPTION 'The rehearsal has the wrong contact RPC baseline';
  END IF;
END $$;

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

-- The phone normalizer 00769's guest booking trigger calls (prod has it since 00461).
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
