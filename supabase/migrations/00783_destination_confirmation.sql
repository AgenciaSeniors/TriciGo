-- TG-160. Recording arrival never authorizes a payment. The 60 s exception is
-- disabled until rider response support and adoption have been verified.
SET LOCAL lock_timeout = '5s';

INSERT INTO public.platform_config(key, value)
VALUES ('destination_manual_arrival_enabled', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS gps_override_request_id uuid,
  ADD COLUMN IF NOT EXISTS gps_override_target text CHECK (gps_override_target IN ('pickup','destination')),
  ADD COLUMN IF NOT EXISTS gps_override_rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS gps_override_rejection_id uuid;

COMMENT ON COLUMN public.rides.completed_far_from_pin IS
  'Audited destination arrival outside 100 m. Event reason rider_timeout identifies the 60 s exception.';

-- Keep the legacy RPC body untouched. Its ride-only positive write is valid
-- only for an outstanding pickup. The new RPC binds an answer to both UUIDs.
-- The existing client guard runs first and rejects raw updates to these fields.
CREATE OR REPLACE FUNCTION public.tg_arrival_request_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE
  -- Installed 1.8.x rider apps show MESSAGE as is (ride.service.ts throws
  -- error.message). The machine code stays in DETAIL.
  c_legacy_msg CONSTANT text :=
    'Tu app no puede responder esta solicitud. Actualiza la app o recarga la página e inténtalo de nuevo.';
BEGIN
  IF TG_OP='UPDATE' AND NEW.gps_override_confirmed_at IS NOT NULL
     AND NEW.gps_override_confirmed_at IS DISTINCT FROM OLD.gps_override_confirmed_at
     AND (OLD.gps_override_requested_at IS NULL OR OLD.gps_override_target IS NULL) THEN
    RAISE EXCEPTION USING MESSAGE=c_legacy_msg, DETAIL='refresh_request';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
     OR NEW.pickup_location::text IS DISTINCT FROM OLD.pickup_location::text
     OR NEW.dropoff_location::text IS DISTINCT FROM OLD.dropoff_location::text
     OR NEW.gps_override_requested_at IS NULL THEN
    NEW.gps_override_request_id := NULL;
    NEW.gps_override_target := NULL;
    NEW.gps_override_requested_at := NULL;
    NEW.gps_override_confirmed_at := NULL;
    NEW.gps_override_rejection_id := NULL;
    NEW.gps_override_rejected_at := NULL;
  ELSIF NEW.gps_override_confirmed_at IS NOT NULL
        AND NEW.gps_override_confirmed_at IS DISTINCT FROM OLD.gps_override_confirmed_at THEN
    IF OLD.gps_override_request_id IS NULL OR OLD.driver_id IS NULL
       OR auth.uid() IS DISTINCT FROM OLD.customer_id OR auth.uid() IS NULL
       OR OLD.gps_override_confirmed_at IS NOT NULL
       OR (NOT (OLD.status='driver_en_route' AND OLD.gps_override_target='pickup'
                AND OLD.gps_override_rejection_id IS NULL
                -- 00753 exclusions and 00660's retained offers survive reassignment.
                AND NOT EXISTS (SELECT FROM public.ride_driver_exclusions WHERE ride_id=OLD.id)
                AND NOT EXISTS (SELECT FROM public.ride_offers WHERE ride_id=OLD.id
                  AND status='accepted' AND driver_profile_id IS DISTINCT FROM OLD.driver_id))
           AND current_setting('app.arrival_answer',true) IS DISTINCT FROM OLD.gps_override_request_id::text) THEN
      RAISE EXCEPTION USING MESSAGE=c_legacy_msg, DETAIL='refresh_request';
    END IF;
    NEW.gps_override_confirmed_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_arrival_request_guard() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE TRIGGER rides_destination_confirmation BEFORE INSERT OR UPDATE ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.tg_arrival_request_guard();

-- Use the same rounding for the gate, eligibility and the locked manual check.
CREATE OR REPLACE FUNCTION public._arrival_remaining_seconds(p_start timestamptz, p_at timestamptz)
RETURNS integer LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $fn$
  SELECT greatest(0, ceil(60 - extract(epoch FROM (p_at - p_start))))::integer
$fn$;
REVOKE ALL ON FUNCTION public._arrival_remaining_seconds(timestamptz,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.rider_respond_driver_arrival(
  p_ride_id uuid, p_request_id uuid, p_confirm boolean, p_reverses_rejection_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE
  r public.rides%ROWTYPE;
  caller uuid := auth.uid();
BEGIN
  IF caller IS NULL THEN RETURN jsonb_build_object('error','unauthenticated'); END IF;
  IF p_confirm IS NULL THEN RETURN jsonb_build_object('error','invalid_answer'); END IF;
  SELECT * INTO r FROM public.rides WHERE id=p_ride_id AND customer_id=caller FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','not_your_ride'); END IF;
  IF r.driver_id IS NULL OR p_request_id IS NULL OR r.gps_override_request_id IS DISTINCT FROM p_request_id
     OR r.gps_override_requested_at IS NULL OR r.gps_override_target IS NULL
     OR NOT ((r.gps_override_target='pickup' AND r.status='driver_en_route')
          OR (r.gps_override_target='destination' AND r.status='in_progress')) THEN
    RETURN jsonb_build_object('error','request_changed');
  END IF;

  IF p_confirm AND r.gps_override_rejection_id IS DISTINCT FROM p_reverses_rejection_id THEN
    RETURN jsonb_build_object('error','refusal_changed');
  ELSIF r.gps_override_confirmed_at IS NOT NULL THEN
    IF NOT p_confirm THEN RETURN jsonb_build_object('error','request_already_answered'); END IF;
    -- Same yes, including a reversal. Never refresh its five-minute validity.
  ELSIF p_confirm THEN
    PERFORM set_config('app.arrival_answer',p_request_id::text,true);
    UPDATE public.rides SET gps_override_confirmed_at=clock_timestamp()
      WHERE id=p_ride_id RETURNING * INTO r;
    PERFORM set_config('app.arrival_answer','',true);
  ELSIF r.gps_override_rejection_id IS NULL THEN
    UPDATE public.rides SET gps_override_rejection_id=gen_random_uuid(), gps_override_rejected_at=clock_timestamp()
      WHERE id=p_ride_id RETURNING * INTO r;
  END IF;

  RETURN jsonb_build_object('request_id',p_request_id,'target',r.gps_override_target,
    'answer',CASE WHEN p_confirm THEN 'confirmed' ELSE 'rejected' END,
    'rejection_id',r.gps_override_rejection_id,'confirmed_at',r.gps_override_confirmed_at,
    'rejected_at',r.gps_override_rejected_at,'ride_version',r.version);
END
$fn$;
REVOKE ALL ON FUNCTION public.rider_respond_driver_arrival(uuid,uuid,boolean,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.rider_respond_driver_arrival(uuid,uuid,boolean,uuid) TO authenticated,service_role;

-- Eligibility is a read. The caller cannot supply the ride row or the time.
-- The write calls this same decision function after taking the ride lock.
CREATE OR REPLACE FUNCTION public._destination_arrival_decision(r public.rides, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE
  enabled boolean;
  remaining integer := public._arrival_remaining_seconds(r.gps_override_requested_at,p_at);
  reason text;
  answer text;
BEGIN
  SELECT EXISTS (SELECT FROM public.platform_config
    WHERE key='destination_manual_arrival_enabled' AND value='true'::jsonb) INTO enabled;
  answer := CASE WHEN r.gps_override_confirmed_at IS NOT NULL THEN 'confirmed'
                 WHEN r.gps_override_rejection_id IS NOT NULL THEN 'rejected'
                 WHEN r.gps_override_request_id IS NOT NULL THEN 'pending' END;
  reason := CASE
    WHEN NOT enabled THEN 'manual_arrival_disabled'
    WHEN r.status <> 'in_progress' THEN 'not_destination'
    WHEN r.gps_override_request_id IS NULL OR r.gps_override_target IS DISTINCT FROM 'destination'
      OR remaining IS NULL THEN 'request_changed'
    WHEN answer='confirmed' THEN 'rider_confirmed'
    WHEN answer='rejected' THEN 'rider_rejected'
    WHEN r.ride_mode IS DISTINCT FROM 'passenger' THEN 'cargo_not_supported'
    WHEN EXISTS (SELECT FROM public.ride_waypoints WHERE ride_id=r.id AND departed_at IS NULL) THEN 'pending_stop'
    WHEN remaining > 0 THEN 'too_soon'
    ELSE 'eligible' END;
  RETURN jsonb_build_object('manual_enabled',enabled,'eligible',reason='eligible','reason',reason,
    'request_id',r.gps_override_request_id,'target',r.gps_override_target,'answer',answer,
    'rejection_id',r.gps_override_rejection_id,'ride_version',r.version,'ride_status',r.status,
    'requested_at',r.gps_override_requested_at)
    || CASE WHEN r.gps_override_target='destination' THEN
      jsonb_build_object('deadline',r.gps_override_requested_at+interval '60 seconds','remaining_s',remaining)
      ELSE '{}'::jsonb END;
END
$fn$;
REVOKE ALL ON FUNCTION public._destination_arrival_decision(public.rides,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_destination_arrival_eligibility(p_ride_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE
  r public.rides%ROWTYPE;
BEGIN
  SELECT rides.* INTO r FROM public.rides
    JOIN public.driver_profiles d ON d.id=rides.driver_id
    WHERE rides.id=p_ride_id AND d.user_id=auth.uid();
  IF NOT FOUND THEN RETURN jsonb_build_object('error','not_your_ride','manual_enabled',false); END IF;
  RETURN public._destination_arrival_decision(r,statement_timestamp());
END
$fn$;
REVOKE ALL ON FUNCTION public.get_destination_arrival_eligibility(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_destination_arrival_eligibility(uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.driver_manual_destination_arrival(
  p_ride_id uuid, p_request_id uuid, p_driver_lat double precision, p_driver_lng double precision
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp AS $fn$
DECLARE
  r public.rides%ROWTYPE;
  caller uuid := auth.uid();
  decision jsonb;
  measured_at timestamptz;
  requested_at timestamptz;
  pos geography;
  distance_m double precision;
  v_threshold_m CONSTANT integer := 100;
  v_bypass_max_m CONSTANT integer := 500;
BEGIN
  SELECT rides.* INTO r FROM public.rides
    JOIN public.driver_profiles d ON d.id=rides.driver_id
    WHERE rides.id=p_ride_id AND d.user_id=caller FOR UPDATE OF rides;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','not_your_ride'); END IF;

  requested_at := r.gps_override_requested_at;
  measured_at := clock_timestamp();
  decision := public._destination_arrival_decision(r,measured_at);
  IF decision->>'manual_enabled' IS DISTINCT FROM 'true' THEN
    RETURN jsonb_build_object('error','manual_arrival_disabled');
  END IF;
  -- Arrival clears the active request. Only the matching committed audit
  -- can acknowledge a lost response, and never writes a second event.
  IF r.status='arrived_at_destination' AND r.completed_far_from_pin AND EXISTS (
    SELECT FROM public.validation_events e WHERE e.ride_id=r.id AND e.driver_id=caller
      AND e.event_type='arrived_far_from_pin' AND e.properties->>'reason'='rider_timeout'
      AND e.properties->>'request_id'=p_request_id::text
  ) THEN
    RETURN jsonb_build_object('success',true,'ride_status',r.status,'ride_version',r.version,'replayed',true);
  END IF;
  IF p_request_id IS NULL OR p_request_id IS DISTINCT FROM r.gps_override_request_id THEN
    RETURN jsonb_build_object('error','request_changed');
  END IF;
  IF decision->>'eligible' IS DISTINCT FROM 'true' THEN
    RETURN decision || jsonb_build_object('error',decision->>'reason');
  END IF;
  IF p_driver_lat IS NULL OR p_driver_lng IS NULL OR r.dropoff_location IS NULL
     OR p_driver_lat NOT BETWEEN -90 AND 90 OR p_driver_lng NOT BETWEEN -180 AND 180
     OR (p_driver_lat=0 AND p_driver_lng=0) THEN
    RETURN jsonb_build_object('error','gps_required');
  END IF;
  pos := ST_SetSRID(ST_MakePoint(p_driver_lng,p_driver_lat),4326)::geography;
  distance_m := ST_Distance(pos,r.dropoff_location::geography);
  IF distance_m IS NULL OR distance_m <= v_threshold_m OR distance_m > v_bypass_max_m THEN
    RETURN jsonb_build_object('error','outside_manual_range');
  END IF;

  UPDATE public.rides SET status='arrived_at_destination', updated_at=measured_at,
    arrived_at_destination_at=coalesce(arrived_at_destination_at,measured_at),
    completed_far_from_pin=true, actual_dropoff_location=pos, gps_check_distance_m=distance_m::integer
    WHERE id=p_ride_id RETURNING * INTO r;
  INSERT INTO public.validation_events(driver_id,event_type,ride_id,properties)
    VALUES (caller,'arrived_far_from_pin',p_ride_id,jsonb_build_object(
      'reason','rider_timeout','request_id',p_request_id,'requested_at',requested_at,
      'arrived_at',measured_at,'elapsed_s',extract(epoch FROM measured_at-requested_at),
      'driver_lat',p_driver_lat,'driver_lng',p_driver_lng,'distance_m',distance_m::integer));
  RETURN jsonb_build_object('success',true,'ride_status',r.status,'ride_version',r.version);
END
$fn$;
REVOKE ALL ON FUNCTION public.driver_manual_destination_arrival(uuid,uuid,double precision,double precision) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.driver_manual_destination_arrival(uuid,uuid,double precision,double precision) TO authenticated,service_role;

-- 00537 is the last full definition. Preserve all three subsequent patches
-- (00634 owner check, 00659 receipt time, 00692 driver trail). Copy the
-- installed definition only if it matches the final 00692 body byte for byte.
DO $patch$
DECLARE
  fn constant regprocedure :=
    'public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean)'::regprocedure;
  expected constant text := 'ca4155d921146020ff5812ba8f779428';
  prior text;
  src text;
BEGIN
  SELECT prosrc INTO prior FROM pg_proc WHERE oid=fn;
  IF md5(prior)=expected THEN RETURN; END IF;
  IF md5(prior) IS DISTINCT FROM 'e856be9516009c86bb038c0cbb90f4c9' THEN
    RAISE EXCEPTION '00783: unknown update_ride_status_v2 body (%)',md5(prior);
  END IF;

  src := replace(prior, 'v_bypass_max_m  INTEGER := 500;', $vars$v_bypass_max_m  INTEGER := 500;
  v_at timestamptz;
  v_gate jsonb;$vars$);

  -- A gated attempt has no status UPDATE, so the FSM trigger alone would
  -- not reject an old pickup tap that replaces a destination refusal.
  src := replace(src, 'IF NOT is_admin() AND auth.uid() IS DISTINCT FROM v_driver_user_id THEN',
    $owner$IF auth.uid() IS NULL OR v_driver_user_id IS NULL
     OR (is_admin() IS NOT TRUE AND auth.uid() IS DISTINCT FROM v_driver_user_id) THEN$owner$);
  src := replace(src, E'IF p_new_status = ''arrived_at_pickup'' THEN\n    v_target :=', $leg$IF (p_new_status = 'arrived_at_pickup' AND v_ride.status <> 'driver_en_route'
        AND NOT (v_ride.status = 'accepted' AND is_admin() IS TRUE))
     OR (p_new_status = 'arrived_at_destination' AND v_ride.status <> 'in_progress') THEN
    RAISE EXCEPTION USING
      MESSAGE='El viaje cambió mientras enviabas la llegada. Revisa el estado del viaje e inténtalo de nuevo.',
      DETAIL='ride_changed';
  END IF;

  IF p_new_status = 'arrived_at_pickup' THEN
    v_target :=$leg$);

  src := replace(src, replace($old$IF v_ride.gps_override_confirmed_at IS NOT NULL
       AND v_ride.gps_override_confirmed_at > now() - INTERVAL '5 minutes' THEN$old$,chr(13),''),
    $new$v_at := clock_timestamp();
    IF v_distance_m <= v_bypass_max_m
       AND v_ride.gps_override_request_id IS NOT NULL
       AND v_ride.gps_override_target = v_target_label
       AND v_ride.gps_override_confirmed_at >= v_ride.gps_override_requested_at
       AND v_ride.gps_override_confirmed_at > v_at - INTERVAL '5 minutes' THEN$new$);

  src := replace(src, replace($old$UPDATE rides SET gps_override_requested_at = now(), gps_check_distance_m = v_distance_m::integer WHERE id = p_ride_id;
      RETURN jsonb_build_object('success', false, 'gated', true, 'reason', 'pending_rider_confirmation', 'distance_m', v_distance_m::integer, 'target', v_target_label, 'threshold_m', v_threshold_m);$old$,chr(13),''),
    $new$-- A pending request (including a refusal) never ages out. Only
      -- a consumed, expired yes or a different leg needs a fresh identity.
      IF v_ride.gps_override_request_id IS NULL OR v_ride.gps_override_requested_at IS NULL
         OR v_ride.gps_override_target IS DISTINCT FROM v_target_label
         OR v_ride.gps_override_confirmed_at IS NOT NULL THEN
        UPDATE rides SET gps_override_request_id = gen_random_uuid(),
          gps_override_target = v_target_label, gps_override_requested_at = v_at,
          gps_override_confirmed_at = NULL, gps_override_rejection_id = NULL,
          gps_override_rejected_at = NULL, gps_check_distance_m = v_distance_m::integer
          WHERE id = p_ride_id RETURNING * INTO v_ride;
      END IF;
      v_gate := jsonb_build_object('success',false,'gated',true,'reason','pending_rider_confirmation',
        'target',v_target_label,'threshold_m',v_threshold_m,'distance_m',v_distance_m::integer,
        'request_id',v_ride.gps_override_request_id,'requested_at',v_ride.gps_override_requested_at,
        'answer',CASE WHEN v_ride.gps_override_rejection_id IS NULL THEN 'pending' ELSE 'rejected' END,
        'rejection_id',v_ride.gps_override_rejection_id);
      IF v_target_label = 'destination' THEN
        v_gate := v_gate || jsonb_build_object('deadline',v_ride.gps_override_requested_at + interval '60 seconds',
          'remaining_s',public._arrival_remaining_seconds(v_ride.gps_override_requested_at,v_at));
      END IF;
      RETURN v_gate;$new$);

  src := replace(src, 'IF p_new_status = ''arrived_at_destination'' AND p_confirm_far THEN',
    $far$IF p_new_status = 'arrived_at_destination' AND p_confirm_far THEN
      IF v_ride.gps_override_target='destination' AND v_ride.gps_override_rejection_id IS NOT NULL
         AND v_ride.gps_override_confirmed_at IS NULL THEN
        RAISE EXCEPTION USING
          MESSAGE='El pasajero respondió que todavía no llegaste. Acércate al destino para marcar la llegada.',
          DETAIL='rider_rejected';
      END IF;$far$);
  src := replace(src,chr(13),'');
  IF md5(src) IS DISTINCT FROM expected THEN
    RAISE EXCEPTION '00783: incomplete update_ride_status_v2 patch (%)',md5(src);
  END IF;
  EXECUTE replace(pg_get_functiondef(fn),prior,src);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM expected THEN
    RAISE EXCEPTION '00783: update_ride_status_v2 verification failed';
  END IF;
END
$patch$;
ALTER FUNCTION public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean)
  SET search_path = pg_catalog, public, extensions, pg_temp;
REVOKE ALL ON FUNCTION public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean)
  TO authenticated,service_role;
