-- TG-10: transactional queue and single-attempt provider claim. Guest creation
-- remains blocked by 00769 until the contact ACL and client rollout is ready.

CREATE TABLE IF NOT EXISTS public.guest_ride_sms_claims (
  ride_id uuid PRIMARY KEY REFERENCES public.rides (id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('suppressed', 'queued', 'claimed', 'accepted', 'failed')),
  reason text,
  queue_id bigint,
  body text,
  driver_id uuid,
  vehicle_id uuid,
  ride_accepted_at timestamptz
);
ALTER TABLE public.guest_ride_sms_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guest_ride_sms_claims FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON public.guest_ride_sms_claims TO service_role;

-- A dedicated server-owned HMAC key, generated once as for invitation codes.
-- grants-exempt: public.guest_ride_sms_salt Owner-only HMAC key used within the acceptance trigger.
CREATE TABLE IF NOT EXISTS public.guest_ride_sms_salt (
  id smallint PRIMARY KEY CHECK (id = 1),
  salt text NOT NULL CHECK (salt ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.guest_ride_sms_salt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guest_ride_sms_salt FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.guest_ride_sms_salt TO postgres;
INSERT INTO public.guest_ride_sms_salt (id, salt)
VALUES (1, encode(extensions.gen_random_bytes(32), 'hex')) ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.notify_guest_ride_on_accept()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET lock_timeout = '500ms'
AS $function$
DECLARE
  v_day timestamptz := date_trunc('day', clock_timestamp(), 'UTC');
  v_phone_digits text;
  v_requester_test boolean;
  v_verified_matches bigint;
  v_active_test_matches bigint;
  v_test_matches bigint;
  v_driver text;
  v_vehicle text;
  v_plate text;
  v_prefix text;
  v_suffix text;
  v_body text;
  v_service_key text;
  v_destination_key text;
  v_queue_id bigint;
BEGIN
  IF OLD.status <> 'searching' OR NEW.status <> 'accepted'
     OR NEW.requester_rides_along OR NEW.ride_mode <> 'passenger' THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.guest_ride_sms_claims (ride_id, outcome, reason)
  VALUES (NEW.id, 'suppressed', 'ineligible') ON CONFLICT (ride_id) DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;

  IF NEW.passenger_phone IS NULL OR NEW.share_token IS NULL OR NEW.share_token !~ '^[0-9a-f]{24}$'
     OR NEW.driver_id IS NULL OR NEW.vehicle_id IS NULL OR NEW.accepted_at IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT u.is_test INTO v_requester_test FROM public.users u WHERE u.id = NEW.customer_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  v_phone_digits := substr(NEW.passenger_phone, 2);
  SELECT count(*), count(*) FILTER (WHERE u.is_test), count(*) FILTER (WHERE u.is_test AND u.is_active)
  INTO v_verified_matches, v_test_matches, v_active_test_matches
  FROM auth.users au JOIN public.users u ON u.id = au.id
  WHERE au.phone_confirmed_at IS NOT NULL
    AND au.phone IN (v_phone_digits, NEW.passenger_phone,
      CASE WHEN v_phone_digits ~ '^53[56][0-9]{7}$' THEN substr(v_phone_digits, 3) END);
  IF (v_requester_test AND (v_verified_matches <> 1 OR v_active_test_matches <> 1))
     OR (NOT v_requester_test AND v_test_matches > 0) THEN
    RETURN NEW;
  END IF;

  SELECT btrim(regexp_replace(translate(u.full_name,
    'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z]+', ' ', 'g'))
  INTO v_driver FROM public.driver_profiles d JOIN public.users u ON u.id = d.user_id
  WHERE d.id = NEW.driver_id;
  v_driver := CASE WHEN COALESCE(v_driver, '') = '' THEN 'tu conductor'
    ELSE left(split_part(v_driver, ' ', 1), 20) || CASE WHEN strpos(v_driver, ' ') > 0
      THEN ' ' || upper(left(regexp_replace(v_driver, '^.* ', ''), 1)) || '.' ELSE '' END END;

  SELECT btrim(regexp_replace(translate(concat_ws(' ', v.make, v.model),
      'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z0-9 -]+', ' ', 'g')),
    btrim(v.plate_number)
  INTO v_vehicle, v_plate FROM public.vehicles v WHERE v.id = NEW.vehicle_id;
  IF v_plate IS NULL OR v_plate !~ '^[A-Za-z0-9][A-Za-z0-9 -]*$' THEN RETURN NEW; END IF;
  v_prefix := 'TriciGo: Te recoge ' || v_driver || ' en ';
  v_suffix := ', chapa ' || v_plate || '. Sigue tu viaje: https://tricigo.com/track/share/' || NEW.share_token;
  IF length(v_prefix) + length(v_suffix) >= 160 THEN RETURN NEW; END IF;
  v_body := v_prefix || rtrim(left(COALESCE(NULLIF(v_vehicle, ''), 'su vehiculo'),
    160 - length(v_prefix) - length(v_suffix))) || v_suffix;

  v_service_key := public.get_service_role_key();
  SELECT 'guest-ride-destination:' || encode(extensions.hmac(NEW.passenger_phone, s.salt, 'sha256'), 'hex')
  INTO v_destination_key FROM public.guest_ride_sms_salt s WHERE s.id = 1;
  IF COALESCE(v_service_key, '') = '' OR v_destination_key IS NULL THEN RETURN NEW; END IF;

  -- Every transaction locks requester first, then destination. The exception
  -- block is a savepoint for both counters and the transactional HTTP enqueue.
  BEGIN
    INSERT INTO public.rate_limits AS limits (key, window_start, count)
    VALUES ('guest-ride-requester:' || NEW.customer_id, v_day, 1)
    ON CONFLICT (key, window_start) DO UPDATE SET count = limits.count + 1 WHERE limits.count < 3;
    IF NOT FOUND THEN RAISE SQLSTATE 'P7030'; END IF;

    INSERT INTO public.rate_limits AS limits (key, window_start, count)
    VALUES (v_destination_key, v_day, 1)
    ON CONFLICT (key, window_start) DO UPDATE SET count = limits.count + 1 WHERE limits.count < 2;
    IF NOT FOUND THEN RAISE SQLSTATE 'P7030'; END IF;

    v_queue_id := public.cron_http_post('guest_ride_accepted',
      url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-sms',
      headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', v_service_key,
        'Authorization', 'Bearer ' || v_service_key),
      body := jsonb_build_object('ride_id', NEW.id, 'event_type', 'guest_ride_accepted'));
    IF v_queue_id IS NULL THEN RAISE SQLSTATE 'P7031'; END IF;

    UPDATE public.guest_ride_sms_claims SET outcome = 'queued', reason = NULL, queue_id = v_queue_id,
      body = v_body, driver_id = NEW.driver_id, vehicle_id = NEW.vehicle_id, ride_accepted_at = NEW.accepted_at
    WHERE ride_id = NEW.id;
  EXCEPTION WHEN SQLSTATE 'P7030' THEN
    UPDATE public.guest_ride_sms_claims SET reason = 'daily_cap' WHERE ride_id = NEW.id;
  WHEN OTHERS THEN
    UPDATE public.guest_ride_sms_claims SET reason = 'queue_failed' WHERE ride_id = NEW.id;
    RAISE WARNING 'Guest ride SMS queue failed for ride % (%)', NEW.id, SQLSTATE;
  END;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Guest ride SMS preparation failed for ride % (%)', NEW.id, SQLSTATE;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.notify_guest_ride_on_accept() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER trg_notify_guest_ride_sms AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (OLD.status = 'searching' AND NEW.status = 'accepted' AND NOT NEW.requester_rides_along)
  EXECUTE FUNCTION public.notify_guest_ride_on_accept();

CREATE OR REPLACE FUNCTION public.claim_guest_ride_sms(p_ride_id uuid)
RETURNS TABLE (phone text, body text)
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
  WITH candidate AS MATERIALIZED (
    SELECT c.ride_id, r.passenger_phone, c.body,
      r.status IN ('accepted', 'driver_en_route') AND r.accepted_at = c.ride_accepted_at
        AND r.driver_id = c.driver_id AND r.vehicle_id = c.vehicle_id
        AND r.share_token IS NOT NULL AND right(c.body, 24) = r.share_token
        AND r.passenger_phone IS NOT NULL AS eligible
    FROM public.guest_ride_sms_claims c JOIN public.rides r ON r.id = c.ride_id
    WHERE c.ride_id = p_ride_id AND c.outcome = 'queued'
    FOR UPDATE OF c
  ), claimed AS (
    UPDATE public.guest_ride_sms_claims c SET outcome = CASE WHEN a.eligible THEN 'claimed' ELSE 'suppressed' END,
      reason = CASE WHEN a.eligible THEN NULL ELSE 'acceptance_expired' END, body = NULL
    FROM candidate a WHERE c.ride_id = a.ride_id AND c.outcome = 'queued'
    RETURNING a.passenger_phone, a.body, a.eligible
  )
  SELECT passenger_phone, claimed.body FROM claimed WHERE eligible;
$function$;

REVOKE ALL ON FUNCTION public.claim_guest_ride_sms(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_guest_ride_sms(uuid) TO service_role;

DO $wiring$
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
      WHERE oid = 'public.notify_guest_ride_on_accept()'::regprocedure) <> '2d8c00cc173b155cea12bf789ee5101e'
     OR (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
      WHERE oid = 'public.claim_guest_ride_sms(uuid)'::regprocedure) <> '37cdf33fcec8bd2b7be867f2b51d696b'
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass
      AND tgname = 'trg_notify_guest_ride_sms' AND tgtype = 17 AND tgenabled = 'O'
      AND tgfoid = 'public.notify_guest_ride_on_accept()'::regprocedure) THEN
    RAISE EXCEPTION '00770: unexpected guest SMS body or trigger wiring';
  END IF;
END;
$wiring$;
