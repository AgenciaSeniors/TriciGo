-- TG-10, staged rollout. Keep the hard booking gate until supported clients
-- use explicit ride projections and a subsequent migration restricts the
-- contact column grants and Realtime publication. Legacy wildcard reads and
-- the invoker delivery RPC still need their current grants at this stage.

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS requester_rides_along boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS passenger_name text,
  ADD COLUMN IF NOT EXISTS passenger_phone text;

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.rides'::regclass
                 AND conname = 'rides_guest_contact_check') THEN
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
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.rides'::regclass
                 AND conname = 'rides_guest_booking_rollout') THEN
    ALTER TABLE public.rides ADD CONSTRAINT rides_guest_booking_rollout CHECK (requester_rides_along);
  END IF;
END;
$constraints$;

INSERT INTO public.platform_config (key, value) VALUES ('guest_rides_enabled', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_guest_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_phone text;
BEGIN
  IF NEW.requester_rides_along THEN
    IF NEW.passenger_name IS NOT NULL OR NEW.passenger_phone IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'guest_contact_requires_guest_ride';
    END IF;
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.rides'::regclass
      AND conname = 'rides_guest_booking_rollout')
     OR NOT EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'guest_rides_enabled' AND value = 'true'::jsonb) THEN
    RAISE EXCEPTION USING ERRCODE = '0A000', MESSAGE = 'guest_rides_disabled';
  END IF;
  IF NEW.ride_mode IS DISTINCT FROM 'passenger' OR COALESCE(NEW.is_scheduled, false)
     OR NEW.scheduled_at IS NOT NULL OR NEW.shared_ride OR NEW.is_split
     OR NEW.corporate_account_id IS NOT NULL OR NEW.payment_method NOT IN ('cash', 'tricicoin') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'guest_ride_options_invalid';
  END IF;

  IF NEW.passenger_name IS NULL OR NEW.passenger_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'guest_name_invalid';
  END IF;
  NEW.passenger_name := btrim(regexp_replace(NEW.passenger_name, '[[:space:]]+', ' ', 'g'));
  IF char_length(NEW.passenger_name) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'guest_name_invalid';
  END IF;

  v_phone := regexp_replace(NEW.passenger_phone, '[[:space:]().-]', '', 'g');
  IF v_phone ~ '^(\+?53)?[56][0-9]{7}$' THEN
    NEW.passenger_phone := public._normalize_cuban_phone(v_phone);
  ELSIF v_phone ~ '^\+[1-9][0-9]{7,14}$' AND v_phone !~ '^\+53' AND v_phone !~ '^\+[56][0-9]{7}$' THEN
    NEW.passenger_phone := v_phone;
  ELSE
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'guest_phone_invalid';
  END IF;
  RETURN NEW;
END;
$function$;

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

REVOKE ALL ON FUNCTION public.tg_rides_validate_guest_booking() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_rides_guard_guest_contact() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER rides_guest_booking_validate BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_validate_guest_booking();
CREATE OR REPLACE TRIGGER rides_guest_contact_guard BEFORE UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_guard_guest_contact();

-- Replace the old index only after its equivalent slot-wise protection exists.
DO $index$
DECLARE
  v_predicate constant text := $predicate$((status = ANY (ARRAY['searching'::ride_status, 'accepted'::ride_status, 'driver_en_route'::ride_status, 'arrived_at_pickup'::ride_status, 'in_progress'::ride_status, 'arrived_at_destination'::ride_status])) AND (NOT (COALESCE(is_scheduled, false) AND (NOT COALESCE(scheduled_notified, false)))))$predicate$;
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS rides_one_active_per_customer_slot
    ON public.rides (customer_id, requester_rides_along)
    WHERE status = ANY (ARRAY[
      'searching'::public.ride_status, 'accepted'::public.ride_status, 'driver_en_route'::public.ride_status,
      'arrived_at_pickup'::public.ride_status, 'in_progress'::public.ride_status,
      'arrived_at_destination'::public.ride_status])
      AND NOT (COALESCE(is_scheduled, false) AND NOT COALESCE(scheduled_notified, false));
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indexrelid = 'public.rides_one_active_per_customer_slot'::regclass
      AND i.indrelid = 'public.rides'::regclass AND i.indisunique AND i.indisvalid
      AND pg_get_indexdef(i.indexrelid, 1, false) = 'customer_id'
      AND pg_get_indexdef(i.indexrelid, 2, false) = 'requester_rides_along'
      AND i.indnatts = 2
      AND replace(pg_get_expr(i.indpred, i.indrelid), 'public.', '') = v_predicate
  ) THEN
    RAISE EXCEPTION '00769: active slot index does not match the old active predicate';
  END IF;
  DROP INDEX IF EXISTS public.rides_one_active_per_customer;
END;
$index$;

CREATE OR REPLACE FUNCTION pg_temp.guest_replace_once(p_body text, p_old text, p_new text)
RETURNS text LANGUAGE plpgsql AS $function$
BEGIN
  p_old := replace(p_old, chr(13), '');
  p_new := replace(p_new, chr(13), '');
  IF (length(p_body) - length(replace(p_body, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION '00769: expected exactly one function patch anchor';
  END IF;
  RETURN replace(p_body, p_old, p_new);
END;
$function$;

DO $patch$
DECLARE
  v_fn regprocedure;
  v_hash text;
  v_expected text;
  v_source text;
BEGIN
  v_fn := 'public.enforce_one_active_ride_per_customer()'::regprocedure;
  SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid = v_fn;
  IF v_hash = 'dedba4180be1ee385df85ecf86b940c4' THEN
    v_source := pg_temp.guest_replace_once(pg_get_functiondef(v_fn), 'WHERE customer_id = NEW.customer_id',
      'WHERE customer_id = NEW.customer_id' || chr(10) || '        AND requester_rides_along = NEW.requester_rides_along');
    EXECUTE v_source;
  ELSIF v_hash <> 'cf49ca7b9c868bcab4dd5dbcf901216e' THEN
    RAISE EXCEPTION '00769: unknown active slot trigger body %', v_hash;
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_fn) <> 'cf49ca7b9c868bcab4dd5dbcf901216e' THEN
    RAISE EXCEPTION '00769: unexpected active slot trigger body after patch';
  END IF;

  v_fn := 'public.get_ride_contact_info(uuid)'::regprocedure;
  SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid = v_fn;
  -- The deployed body is 0770ee47. Fresh restores of 00490 carry additional
  -- comments and have a separate pinned source and result.
  v_expected := CASE v_hash
    WHEN '0770ee473278e6378df51f9d701222c3' THEN 'f2f8070e023aa750365ad578c2478e1c'
    WHEN 'f0a7f3a3d5ed6409fae8529c7983b3a6' THEN '3de9489e8871cb0799ad0ce8a743f966'
  END;
  IF v_expected IS NOT NULL THEN
    v_source := pg_temp.guest_replace_once(pg_get_functiondef(v_fn), '  v_status text;',
      '  v_status text;' || chr(10) || '  v_guest_phone text;');
    v_source := pg_temp.guest_replace_once(v_source, $old$SELECT r.customer_id, dp.user_id, r.status::text
    INTO v_rider, v_driver_user, v_status$old$, $new$SELECT r.customer_id, dp.user_id, r.status::text,
         CASE WHEN NOT r.requester_rides_along THEN r.passenger_phone END
    INTO v_rider, v_driver_user, v_status, v_guest_phone$new$);
    v_source := pg_temp.guest_replace_once(v_source, '    ru.phone AS rider_phone,', $new$    CASE WHEN v_caller = v_driver_user THEN COALESCE(v_guest_phone, ru.phone)
         ELSE ru.phone END AS rider_phone,$new$);
    EXECUTE v_source;
  ELSIF v_hash NOT IN ('f2f8070e023aa750365ad578c2478e1c', '3de9489e8871cb0799ad0ce8a743f966') THEN
    RAISE EXCEPTION '00769: unknown contact RPC body %', v_hash;
  END IF;
  IF v_expected IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_fn) <> v_expected THEN
    RAISE EXCEPTION '00769: unexpected contact RPC body after patch';
  END IF;

  v_fn := 'public.record_audit()'::regprocedure;
  SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid = v_fn;
  -- Production holds 00576's body without its comments (d6c42cef); a fresh
  -- restore of 00576 keeps them (f87ece7c). Each has its own patched result.
  v_expected := CASE v_hash
    WHEN 'd6c42cef8dcb7ab3639bed61cc3137be' THEN '59d9fc1b244e518c5630037218e51740'
    WHEN 'f87ece7c42a438786c7d01ba0d5323f7' THEN 'd55c38ef939176800c79d4b03e410abe'
  END;
  IF v_expected IS NOT NULL THEN
    v_source := pg_temp.guest_replace_once(pg_get_functiondef(v_fn), 'THEN to_jsonb(OLD) ELSE NULL END,',
      $new$THEN to_jsonb(OLD) - CASE WHEN TG_TABLE_NAME = 'rides'
      THEN ARRAY['passenger_name', 'passenger_phone'] ELSE ARRAY[]::text[] END ELSE NULL END,$new$);
    v_source := pg_temp.guest_replace_once(v_source, 'THEN to_jsonb(NEW) ELSE NULL END,',
      $new$THEN to_jsonb(NEW) - CASE WHEN TG_TABLE_NAME = 'rides'
      THEN ARRAY['passenger_name', 'passenger_phone'] ELSE ARRAY[]::text[] END ELSE NULL END,$new$);
    EXECUTE v_source;
  ELSIF v_hash NOT IN ('59d9fc1b244e518c5630037218e51740', 'd55c38ef939176800c79d4b03e410abe') THEN
    RAISE EXCEPTION '00769: unknown audit trigger body %', v_hash;
  END IF;
  IF v_expected IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_fn) <> v_expected THEN
    RAISE EXCEPTION '00769: unexpected audit trigger body after patch';
  END IF;
END;
$patch$;

CREATE OR REPLACE FUNCTION public.get_ride_guest_details(p_ride_id uuid)
RETURNS TABLE (passenger_display_name text, requester_phone text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not_authenticated';
  END IF;

  RETURN QUERY
  SELECT CASE WHEN r.customer_id = v_caller THEN r.passenger_name
           ELSE split_part(r.passenger_name, ' ', 1)
             || CASE WHEN strpos(r.passenger_name, ' ') > 0
                     THEN ' ' || upper(left(regexp_replace(r.passenger_name, '^.* ', ''), 1)) || '.'
                     ELSE '' END END,
         CASE WHEN driver.user_id = v_caller AND r.status IN ('accepted', 'driver_en_route',
           'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN requester.phone END
  FROM public.rides r
  LEFT JOIN public.driver_profiles driver ON driver.id = r.driver_id
  LEFT JOIN public.users requester ON requester.id = r.customer_id
  WHERE r.id = p_ride_id AND NOT r.requester_rides_along AND r.passenger_name IS NOT NULL
    AND (r.customer_id = v_caller OR public.is_admin() OR public.is_operator()
      OR (driver.user_id = v_caller AND r.status IN ('accepted', 'driver_en_route',
        'arrived_at_pickup', 'in_progress', 'arrived_at_destination')));
END;
$function$;

REVOKE ALL ON FUNCTION public.get_ride_guest_details(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ride_guest_details(uuid) TO authenticated;

DO $wiring$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.get_ride_contact_info(uuid)'::regprocedure
    AND prosecdef AND pg_get_userbyid(proowner) = 'postgres' AND proconfig = ARRAY['search_path=public'])
     OR has_function_privilege('anon', 'public.get_ride_contact_info(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_ride_contact_info(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00769: contact RPC ownership, settings, or access drift';
  END IF;
  IF (SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass
      AND NOT tgisinternal AND tgenabled IN ('O', 'A') AND (tgtype & 19) = 19
      ORDER BY tgname LIMIT 1) IS DISTINCT FROM 'rides_client_write_guard' THEN
    RAISE EXCEPTION '00769: ride client write guard must be the first BEFORE UPDATE trigger';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass
      AND tgname = 'trg_enforce_one_active_ride_per_customer' AND tgtype = 7 AND tgenabled = 'O'
      AND tgfoid = 'public.enforce_one_active_ride_per_customer()'::regprocedure) THEN
    RAISE EXCEPTION '00769: active slot trigger is missing, disabled, or wired incorrectly';
  END IF;
  IF EXISTS (SELECT 1 FROM (VALUES
      ('public.tg_rides_validate_guest_booking()'::regprocedure, 'c3ae1e13cf6932bad2e8f95b26d92862'),
      ('public.tg_rides_guard_guest_contact()'::regprocedure, '164f0b04c2f822945155af077ebeb804'),
      ('public.get_ride_guest_details(uuid)'::regprocedure, '25198388c1f5c1e674110d48f26d85ce')
    ) AS f(signature, body_hash) JOIN pg_proc p ON p.oid = f.signature
    WHERE md5(replace(p.prosrc, chr(13), '')) IS DISTINCT FROM f.body_hash) THEN
    RAISE EXCEPTION '00769: unexpected body in a guest ride function';
  END IF;
END;
$wiring$;
