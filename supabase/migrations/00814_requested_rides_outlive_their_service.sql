-- 00814: turning a service off stops new requests, not the rides already requested.
--
-- service_type_configs.is_active is the switch of /settings/service-types and of «Desactivar» in Moto
-- Deportiva. Four functions asked for it again on a ride that already existed. With Moto off, a ride
-- in progress could not be charged (complete_ride_and_pay: "No active service config for type"), so the
-- driver kept an open ride with no fare and no commission; one still searching could not be accepted
-- (accept_ride_v2) nor assigned by support (service_config_missing), although its offers kept going out;
-- and a stop added on the way was free (_waypoint_pricing found no price per km).
--
--   1. Those four read the service whether it is on or off. Nothing else in them changes: a ride with an
--      estimate is charged its estimate, and the prices of a service that is off keep following the rate.
--      So does the function that writes that estimate (_write_ride_estimate_snapshot): it runs after the
--      INSERT, so with the service turned off in between, the ride was left without the price it was
--      requested at, and would now be charged by its GPS trail.
--   2. A new ride of a service that is off is refused at the INSERT, for everybody. Until now nothing
--      refused it: the ride was created, offered, and nobody could accept it. The rider may have had its
--      price on screen when the service was turned off.
--
-- Not changed: changing the vehicle of a ride (_ride_service_change_error) still needs the new service on,
-- and the stops quoted before a request (preview_stops_surcharge) too.
--
-- Patches the live body under an md5 guard: an unknown body stops the migration, with nothing applied.
-- A later migration that replaces one of these five starts from the bodies named below and keeps the
-- "-- 00814" lines.
-- Rehearsal: supabase/tests/00814/run.sh

-- CREATE TRIGGER locks rides against writes. Half of production's deadlock_timeout: in a tangle with the
-- app this migration gives up (55P03), never a ride. If it does, run it again.
SET lock_timeout = '500ms';

CREATE OR REPLACE FUNCTION pg_temp.m00814_patch(p_fn regprocedure, p_from text, p_to text, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE
  v_def text := replace(pg_get_functiondef(p_fn), chr(13), '');
  v_md5 text := (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = p_fn);
  -- Pasted from Windows, this file has a carriage return in every line of the texts below too.
  v_old text := replace(p_old, chr(13), '');
  v_new text := replace(p_new, chr(13), '');
BEGIN
  IF v_md5 = p_to THEN RETURN; END IF;  -- already applied
  IF v_md5 <> p_from THEN
    RAISE EXCEPTION '00814: % has an unknown body (md5 %): start from pg_get_functiondef', p_fn, v_md5;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION '00814: the text to replace in % is not there exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = p_fn) <> p_to THEN
    RAISE EXCEPTION '00814: % did not end on the expected body', p_fn;
  END IF;
END
$patch$;

-- ── 1. A ride already requested ──────────────────────────────
SELECT pg_temp.m00814_patch('public.accept_ride_v2(uuid,uuid)',
  'e40e452424b7a8d8118bda121256c169', '9c51ae321847c4eb88b1dd6489219e7e',
  $t$  FROM service_type_configs
  WHERE slug = v_ride.service_type AND is_active = true;$t$,
  $t$  FROM service_type_configs
  WHERE slug = v_ride.service_type;  -- 00814: also when it was turned off after the request$t$);

SELECT pg_temp.m00814_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)',
  '71499ed45801a9d1fa7f3140ef9b4691', '59389904f63385d1bbf486bb1533d5b2',
  $t$  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type AND is_active) THEN$t$,
  $t$  -- 00814: also when it was turned off after the request.
  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type) THEN$t$);

SELECT pg_temp.m00814_patch('public.complete_ride_and_pay(uuid,uuid,integer,integer)',
  '3a76958e01d3e525521733bebdd79a2c', '9243318f24140f453a20d10d58231ba0',
  $t$  SELECT * INTO v_svc FROM service_type_configs WHERE slug = v_ride.service_type AND is_active = true;
  IF v_svc IS NULL THEN
    RAISE EXCEPTION 'No active service config for type: %', v_ride.service_type;$t$,
  $t$  -- 00814: also when it was turned off after the request.
  SELECT * INTO v_svc FROM service_type_configs WHERE slug = v_ride.service_type;
  IF v_svc IS NULL THEN
    RAISE EXCEPTION 'No service config for type: %', v_ride.service_type;$t$);

SELECT pg_temp.m00814_patch('public._waypoint_pricing(uuid,double precision,double precision)',
  '4f31a24cb67d82b2e8dd240eb45f5501', '5300ca28f07507f6f0f6a5b25a7f64b9',
  $t$       WHERE slug = v_ride.service_type AND is_active = true LIMIT 1)$t$,
  $t$       WHERE slug = v_ride.service_type LIMIT 1)  -- 00814: also when it was turned off after the request$t$);

SELECT pg_temp.m00814_patch('public._write_ride_estimate_snapshot(public.rides,boolean)',
  '905f31df5ec0eaab9024d9dda088d407', '904b3b10a4ca9ef41a57296f7f1d74dd',
  $t$  WHERE slug = p_ride.service_type AND is_active = true
  LIMIT 1;$t$,
  $t$  WHERE slug = p_ride.service_type  -- 00814: also when it is turned off while the ride is being created
  LIMIT 1;$t$);

-- ── 2. A new request ─────────────────────────────────────────
-- SECURITY DEFINER: what a client may read of the catalogue must not decide this.
CREATE OR REPLACE FUNCTION public.tg_rides_service_on()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.service_type_configs s
              WHERE s.slug = NEW.service_type AND NOT s.is_active) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Este servicio no está disponible en este momento. Elige otro vehículo.',
      DETAIL  = 'service_unavailable';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.tg_rides_service_on() FROM PUBLIC, anon, authenticated;

-- After rides_moto_deportiva_guard by name, whose own message says more.
CREATE OR REPLACE TRIGGER rides_service_on BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_service_on();

-- ── Checks ───────────────────────────────────────────────────
DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.accept_ride_v2(uuid,uuid)', 'public.admin_assign_ride_to_driver(uuid,uuid,text)',
    'public.complete_ride_and_pay(uuid,uuid,integer,integer)',
    'public._waypoint_pricing(uuid,double precision,double precision)',
    'public._write_ride_estimate_snapshot(public.rides,boolean)']::regprocedure[]
  LOOP
    IF (SELECT prosrc ~ 'service_type_configs[^;]*is_active' OR NOT prosecdef FROM pg_proc WHERE oid = v_fn) THEN
      RAISE EXCEPTION '00814: % still asks whether the service is on, or lost SECURITY DEFINER', v_fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.complete_ride_and_pay(uuid,uuid,integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.accept_ride_v2(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._waypoint_pricing(uuid,double precision,double precision)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._write_ride_estimate_snapshot(public.rides,boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_rides_service_on()', 'EXECUTE') THEN
    RAISE EXCEPTION '00814: a client can execute a function it could not';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND tgname = 'rides_service_on'
                   AND tgenabled = 'O' AND tgfoid = 'public.tg_rides_service_on()'::regprocedure) THEN
    RAISE EXCEPTION '00814: the guard of new requests is missing or off';
  END IF;
END
$check$;

RESET lock_timeout;
