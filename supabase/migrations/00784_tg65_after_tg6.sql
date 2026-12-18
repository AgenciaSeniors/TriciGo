-- 00784: TG-65 (00753) on top of TG-6 (00745). Same bodies as 00753.
-- 00745 runs first and patches _reclaim_released_ride (638c9028 -> 9d51a1b2); 00753 only knew the
-- body before it and aborts, whole, after 00745. Production has 00745 and never got 00753, so this
-- migration does what 00753 does and takes either reclaim body. Apply 00726, then this one; never
-- apply 00753 to a database that has 00745. On a database that already has 00753 it changes nothing.
--
-- TG-65: preserve the ride and agreed price when its driver cancels before pickup.
-- Prerequisite: 00726, including its exact cancel_ride body. Never accepts the pre-00726 body.
-- Legacy passenger callers keep their old race semantics; the strict version guarantee needs
-- the five-argument overload and updated callers. The accepted KPI denominator still reflects
-- current assignments, not an assignment-event history.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE IF NOT EXISTS public.ride_driver_exclusions(
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(ride_id,driver_profile_id)
);
ALTER TABLE public.ride_driver_exclusions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ride_driver_exclusions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.ride_driver_exclusions TO service_role;
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS driver_redispatch_at timestamptz;
COMMENT ON COLUMN public.rides.driver_redispatch_at IS
 '00753: server-owned notice for the current search after a driver cancellation; never an authorization source.';

CREATE OR REPLACE FUNCTION pg_temp.tg65_patch(p_fn regprocedure,p_old text,p_new text,p_from text[],p_to text[])
RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE v_src text; v_def text; i integer;
BEGIN
 SELECT replace(prosrc,chr(13),'') INTO v_src FROM pg_proc WHERE oid=p_fn;
 IF md5(v_src)=p_new THEN RETURN; END IF;
 IF md5(v_src) IS DISTINCT FROM p_old THEN
  RAISE EXCEPTION '00784: % has unknown md5 %; requires the repository dependency chain including 00726',p_fn,md5(v_src);
 END IF;
 v_def:=replace(pg_get_functiondef(p_fn),chr(13),'');
 FOR i IN 1..cardinality(p_from) LOOP
  IF (length(v_src)-length(replace(v_src,replace(p_from[i],chr(13),''),'')))/length(replace(p_from[i],chr(13),'')) <> 1 THEN
   RAISE EXCEPTION '00784: % anchor % must occur exactly once',p_fn,i;
  END IF;
  v_def:=replace(v_def,replace(p_from[i],chr(13),''),replace(p_to[i],chr(13),''));
 END LOOP;
 EXECUTE v_def;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=p_fn) IS DISTINCT FROM p_new THEN
  RAISE EXCEPTION '00784: % final body differs from expected md5 %',p_fn,p_new;
 END IF;
END
$patch$;


-- cancel_ride: e76dcf712e7a037d39ac3cc806af8b57 -> 8556a6474d9be344070b1ef4df06022d
SELECT pg_temp.tg65_patch('public.cancel_ride(uuid,text)'::regprocedure,
 'e76dcf712e7a037d39ac3cc806af8b57','8556a6474d9be344070b1ef4df06022d',
 ARRAY[$old$  v_expect          jsonb := NULL;  -- 00726$old$,
$old$  UPDATE rides SET
    status = 'canceled',
    canceled_at = now(),
    canceled_by = v_canceled_by,
    cancellation_reason = COALESCE(p_reason, cancellation_reason), cancellation_reason_code = CASE WHEN p_reason = ANY(ARRAY['changed_plans','driver_delay','wrong_price','other','no_show','passenger_gone','breakdown','safety','emergency','too_far','accepted_by_mistake','rider_asked','cant_find_rider']) THEN p_reason ELSE cancellation_reason_code END
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

$old$,
$old$  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',$old$,
$old$    'driver_cancellation', v_dc  -- 00726
  );$old$],
 ARRAY[$new$  v_expect          jsonb := NULL;  -- 00726
  v_redispatch      boolean := false; -- 00753
  v_previous_context text;$new$,
$new$  -- 00753: classify the supplied code under the ride lock, after the verdict comparison.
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

$new$,
$new$  -- 00753: the original locked row still drives the rating and record above.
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

  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',$new$,
$new$    'driver_cancellation', v_dc  -- 00726
  ) || CASE WHEN v_redispatch THEN jsonb_build_object('status','searching','redispatched',true)
            ELSE '{}'::jsonb END;$new$]);

-- dispatch_ride: 36b69c9e4c3cb6235d780e41099ea150 -> 6ac19b4d0e78d2d52ea6dce74d4665f9
SELECT pg_temp.tg65_patch('public.dispatch_ride(uuid,integer)'::regprocedure,
 '36b69c9e4c3cb6235d780e41099ea150','6ac19b4d0e78d2d52ea6dce74d4665f9',
 ARRAY[$old$  v_pickup_lat := ST_Y(v_ride.pickup_location::geometry);$old$,
$old$  AND public._dispatch_same_test_world(v_ride.customer_id, fbd.user_id)$old$],
 ARRAY[$new$  -- 00753: all entry points share activate_scheduled_rides' ten-minute window.
  IF COALESCE(v_ride.is_scheduled,false) AND (v_ride.scheduled_at IS NULL OR v_ride.scheduled_at > now() + interval '10 minutes') THEN
    RETURN jsonb_build_object('success',true,'offers_created',0,'deferred','scheduled',
                              'dispatch_round',v_ride.dispatch_round);
  END IF;

  v_pickup_lat := ST_Y(v_ride.pickup_location::geometry);$new$,
$new$  AND public._dispatch_same_test_world(v_ride.customer_id, fbd.user_id)
  AND NOT EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
                  WHERE x.ride_id=p_ride_id AND x.driver_profile_id=fbd.id) -- 00753$new$]);

-- _reopen_ride_offers: 8ea4fb2ce9464d47564ea834fabe06dc -> b3c929242d1d033321c1f613748f52e6
SELECT pg_temp.tg65_patch('public._reopen_ride_offers(uuid,uuid)'::regprocedure,
 '8ea4fb2ce9464d47564ea834fabe06dc','b3c929242d1d033321c1f613748f52e6',
 ARRAY[$old$     AND driver_profile_id IS DISTINCT FROM p_released_driver$old$],
 ARRAY[$new$     AND driver_profile_id IS DISTINCT FROM p_released_driver
     AND NOT EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
                      WHERE x.ride_id=p_ride_id AND x.driver_profile_id=ride_offers.driver_profile_id) -- 00753$new$]);

-- _reclaim_released_ride: 638c90286e1a40992a3e236014a0bf24 -> d831dbdfdd1b190baa9c2fc8a260f963, or
-- after 00745 (which runs first and patches it too): 9d51a1b2e70d44c87c19f21c3c3591c6 ->
-- 046c5e1c2aff7bdded4cf73b244ed575. Without the second pair 00753 aborted after 00745.
SELECT pg_temp.tg65_patch('public._reclaim_released_ride(uuid)'::regprocedure,
 CASE WHEN (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid='public._reclaim_released_ride(uuid)'::regprocedure)
           IN ('9d51a1b2e70d44c87c19f21c3c3591c6','046c5e1c2aff7bdded4cf73b244ed575')
      THEN '9d51a1b2e70d44c87c19f21c3c3591c6' ELSE '638c90286e1a40992a3e236014a0bf24' END,
 CASE WHEN (SELECT md5(replace(prosrc,chr(13),'')) FROM pg_proc WHERE oid='public._reclaim_released_ride(uuid)'::regprocedure)
           IN ('9d51a1b2e70d44c87c19f21c3c3591c6','046c5e1c2aff7bdded4cf73b244ed575')
      THEN '046c5e1c2aff7bdded4cf73b244ed575' ELSE 'd831dbdfdd1b190baa9c2fc8a260f963' END,
 ARRAY[$old$  -- The columns accept_ride_v2 writes, with the values he had when he lost it.$old$],
 ARRAY[$new$  -- 00753: re-read only AFTER acquiring the ride lock, also for a previously selected release.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=v_ride.id AND x.driver_profile_id=p_driver_id) THEN
    RETURN NULL;
  END IF;

  -- The columns accept_ride_v2 writes, with the values he had when he lost it.$new$]);

-- admin_driver_cancellation_summary: b66aa68ef18e5036ed87128358ed0423 -> 12a3966912b546f3c73ea6fe10e95f9b
SELECT pg_temp.tg65_patch('public.admin_driver_cancellation_summary(integer)'::regprocedure,
 'b66aa68ef18e5036ed87128358ed0423','12a3966912b546f3c73ea6fe10e95f9b',
 ARRAY[$old$'canceled_by_driver', count(*) FILTER (WHERE status = 'canceled' AND canceled_by = driver_user)$old$],
 ARRAY[$new$'canceled_by_driver', (SELECT count(DISTINCT ride_id) FROM dc)$new$]);

-- accept_ride_v2: bf48ed429bebee25eccf9390ac3b56c0 -> e40e452424b7a8d8118bda121256c169
SELECT pg_temp.tg65_patch('public.accept_ride_v2(uuid,uuid)'::regprocedure,
 'bf48ed429bebee25eccf9390ac3b56c0','e40e452424b7a8d8118bda121256c169',
 ARRAY[$old$  SELECT * INTO v_offer FROM ride_offers$old$],
 ARRAY[$new$  -- 00753: stale/manual pending offers never override this ride's permanent exclusion.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=p_ride_id AND x.driver_profile_id=p_driver_id) THEN
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;

  SELECT * INTO v_offer FROM ride_offers$new$]);

-- enforce_ride_update_columns: 2291e64eda11e941e0d2903af2c4b5d1 -> 4b08ffa8e2df4e03e991cd0f888bb2d6
SELECT pg_temp.tg65_patch('public.enforce_ride_update_columns()'::regprocedure,
 '2291e64eda11e941e0d2903af2c4b5d1','4b08ffa8e2df4e03e991cd0f888bb2d6',
 ARRAY[$old$      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify driver_id (use accept_ride RPC)';$old$,
$old$  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN$old$],
 ARRAY[$new$      NULL;
    ELSIF v_is_driver AND NOT v_is_customer
       AND OLD.status IN ('accepted','driver_en_route','arrived_at_pickup')
       AND NEW.status='searching' AND NEW.driver_id IS NULL
       AND COALESCE(current_setting('app.driver_cancel_redispatch_ride',true),'')=NEW.id::text THEN
      -- 00753: one authorized cancellation UPDATE, not a bypass of estimates or money checks.
      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify driver_id (use accept_ride RPC)';$new$,
$new$  -- 00753: the generic status RPC also consults the FSM. These newly allowed edges
  -- must still be reachable only through the authorized cancellation UPDATE.
  IF OLD.status IN ('accepted','driver_en_route','arrived_at_pickup') AND NEW.status='searching'
     AND NOT (v_is_driver AND NOT v_is_customer AND NEW.driver_id IS NULL
       AND COALESCE(current_setting('app.driver_cancel_redispatch_ride',true),'')=NEW.id::text) THEN
    RAISE EXCEPTION 'driver_redispatch_via_cancel_ride';
  END IF;

  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN$new$]);

-- admin_assign_ride_to_driver: b74ff9ea6ab17c6aa64148297e64bcf3 -> f5e0a0a60d22890ed01e7559e8d51da0
SELECT pg_temp.tg65_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure,
 'b74ff9ea6ab17c6aa64148297e64bcf3','f5e0a0a60d22890ed01e7559e8d51da0',
 ARRAY[$old$  IF v_dp.status <> 'approved' THEN$old$],
 ARRAY[$new$  -- 00753: support cannot revive a driver who canceled this same ride.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=p_ride_id AND x.driver_profile_id=v_dp.id) THEN
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;
  IF v_dp.status <> 'approved' THEN$new$]);

-- admin_offer_ride_to_driver: acb8692ca5d6ea8cfe0211646996a9a7 -> 1ad34cdaf337de25bcaab755cf3b1b7d
SELECT pg_temp.tg65_patch('public.admin_offer_ride_to_driver(uuid,uuid)'::regprocedure,
 'acb8692ca5d6ea8cfe0211646996a9a7','1ad34cdaf337de25bcaab755cf3b1b7d',
 ARRAY[$old$  IF v_dp.status <> 'approved' THEN$old$],
 ARRAY[$new$  -- 00753: support cannot revive a driver who canceled this same ride.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=p_ride_id AND x.driver_profile_id=v_dp.id) THEN
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;
  IF v_dp.status <> 'approved' THEN$new$]);

-- admin_ride_assist_candidates: a858e14c0195e64bceb8c77417c4e472 -> 354022e10fbd7fe8a3d2417c791e264b
SELECT pg_temp.tg65_patch('public.admin_ride_assist_candidates(uuid,text)'::regprocedure,
 'a858e14c0195e64bceb8c77417c4e472','354022e10fbd7fe8a3d2417c791e264b',
 ARRAY[$old$  WHERE dp.status = 'approved'$old$],
 ARRAY[$new$  WHERE dp.status = 'approved'
    AND NOT EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
                     WHERE x.ride_id=p_ride_id AND x.driver_profile_id=dp.id) -- 00753$new$]);

DO $install$
DECLARE v_oid regprocedure:=to_regprocedure('public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)');v_hash text;
BEGIN
 IF v_oid IS NOT NULL THEN
  SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid=v_oid;
  IF v_hash IS DISTINCT FROM '030ef9f5781c0c30399208c26f76f055' THEN
   RAISE EXCEPTION '00784: public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz) has unknown md5 %; expected exact 00753 body',v_hash;
  END IF;
 ELSE
  EXECUTE replace($definition$CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid,p_reason text,
  p_expected_status public.ride_status,p_expected_driver_id uuid,p_expected_driver_redispatch_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public,pg_catalog
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ride public.rides%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('error','unauthenticated'); END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id=p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','ride_not_found'); END IF;
  IF v_ride.customer_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('error','unauthorized');
  END IF;
  IF v_ride.status IN ('completed','canceled') THEN
    RETURN jsonb_build_object('error','ride_already_closed','status',v_ride.status);
  END IF;
  IF p_expected_status IS NULL THEN RETURN jsonb_build_object('error','invalid_cancel_expectation'); END IF;
  IF v_ride.status IS DISTINCT FROM p_expected_status
     OR v_ride.driver_id IS DISTINCT FROM p_expected_driver_id
     OR v_ride.driver_redispatch_at IS DISTINCT FROM p_expected_driver_redispatch_at THEN
    RETURN jsonb_build_object('error','ride_cancel_version_changed','status',v_ride.status,
      'driver_id',v_ride.driver_id,'driver_redispatch_at',v_ride.driver_redispatch_at,
      'redispatched',v_ride.status='searching' AND v_ride.driver_id IS NULL AND v_ride.driver_redispatch_at IS NOT NULL);
  END IF;
  -- The legacy RPC re-enters this same ride lock within this transaction.
  RETURN public.cancel_ride(p_ride_id,p_reason);
END;
$function$;
$definition$,chr(13),'');
 END IF;
END $install$;

DO $install$
DECLARE v_oid regprocedure:=to_regprocedure('public.tg_rides_redispatch_notice()');v_hash text;
BEGIN
 IF v_oid IS NOT NULL THEN
  SELECT md5(prosrc) INTO v_hash FROM pg_proc WHERE oid=v_oid;
  IF v_hash IS DISTINCT FROM 'ca311ce9ff05857889c7dc619b664bef' THEN
   RAISE EXCEPTION '00784: public.tg_rides_redispatch_notice() has unknown md5 %; expected exact 00753 body',v_hash;
  END IF;
 ELSE
  EXECUTE replace($definition$CREATE OR REPLACE FUNCTION public.tg_rides_redispatch_notice()
RETURNS trigger LANGUAGE plpgsql SET search_path = public,pg_catalog
AS $function$
BEGIN
  -- A booking can acquire this notice only through a later cancellation UPDATE.
  IF TG_OP = 'INSERT' OR NEW.status <> 'searching' OR NEW.driver_id IS NOT NULL THEN
    NEW.driver_redispatch_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;
$definition$,chr(13),'');
 END IF;
END $install$;

REVOKE ALL ON FUNCTION public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.tg_rides_redispatch_notice() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE TRIGGER rides_redispatch_notice BEFORE INSERT OR UPDATE ON public.rides
 FOR EACH ROW EXECUTE FUNCTION public.tg_rides_redispatch_notice();

-- A legacy driver profile may still have users.role=customer (00143). Raw writes remain
-- blocked by 00634 and the column guard requires the RPC context and the original driver.
INSERT INTO public.valid_transitions(from_status,to_status,allowed_roles)
 SELECT s::public.ride_status,'searching'::public.ride_status,ARRAY['driver','customer']::public.user_role[]
 FROM unnest(ARRAY['accepted','driver_en_route','arrived_at_pickup']) s
 ON CONFLICT(from_status,to_status) DO UPDATE SET allowed_roles=
   ARRAY(SELECT DISTINCT allowed_role FROM unnest(valid_transitions.allowed_roles || EXCLUDED.allowed_roles) allowed_role ORDER BY allowed_role);

DO $verify$
DECLARE r record;v_owner oid;
BEGIN
 SELECT proowner INTO v_owner FROM pg_proc WHERE oid='public.cancel_ride(uuid,text)'::regprocedure;
 FOR r IN SELECT * FROM (VALUES
 ('public.cancel_ride(uuid,text)','8556a6474d9be344070b1ef4df06022d'),
 ('public.dispatch_ride(uuid,integer)','6ac19b4d0e78d2d52ea6dce74d4665f9'),
 ('public._reopen_ride_offers(uuid,uuid)','b3c929242d1d033321c1f613748f52e6'),
 ('public._reclaim_released_ride(uuid)','d831dbdfdd1b190baa9c2fc8a260f963|046c5e1c2aff7bdded4cf73b244ed575'),
 ('public.admin_driver_cancellation_summary(integer)','12a3966912b546f3c73ea6fe10e95f9b'),
 ('public.accept_ride_v2(uuid,uuid)','e40e452424b7a8d8118bda121256c169'),
 ('public.enforce_ride_update_columns()','4b08ffa8e2df4e03e991cd0f888bb2d6'),
 ('public.admin_assign_ride_to_driver(uuid,uuid,text)','f5e0a0a60d22890ed01e7559e8d51da0'),
 ('public.admin_offer_ride_to_driver(uuid,uuid)','1ad34cdaf337de25bcaab755cf3b1b7d'),
 ('public.admin_ride_assist_candidates(uuid,text)','354022e10fbd7fe8a3d2417c791e264b'),
 ('public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)','030ef9f5781c0c30399208c26f76f055'),
 ('public.tg_rides_redispatch_notice()','ca311ce9ff05857889c7dc619b664bef')) f(sig,h) LOOP
  IF NOT COALESCE((SELECT md5(prosrc) FROM pg_proc WHERE oid=r.sig::regprocedure) = ANY(string_to_array(r.h,'|')),false) THEN
   RAISE EXCEPTION '00784: % final md5 verification failed',r.sig;
  END IF;
 END LOOP;
 IF has_function_privilege('anon','public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)','EXECUTE')
    OR NOT has_function_privilege('authenticated','public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)','EXECUTE')
    OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)'::regprocedure
       AND prosecdef AND proowner=v_owner AND pronargdefaults=0 AND proconfig=ARRAY['search_path=public, pg_catalog']) THEN
  RAISE EXCEPTION '00784: passenger overload owner/defaults/ACLs differ';
 END IF;
 IF has_table_privilege('anon','public.ride_driver_exclusions','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','public.ride_driver_exclusions','SELECT,INSERT,UPDATE,DELETE')
    OR EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.ride_driver_exclusions'::regclass) THEN
  RAISE EXCEPTION '00784: exclusions must be private';
 END IF;
END $verify$;
COMMIT;
