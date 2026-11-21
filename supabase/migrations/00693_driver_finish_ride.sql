-- 00693_driver_finish_ride.sql
--
-- "Ya terminé el viaje": a driver whose app still shows an earlier step finishes
-- the ride from its GPS trail. Spec: docs/superpowers/specs/2026-11-20-driver-finish-ride-design.md.
--
-- driver_finish_ride proves the trip from the current driver's trail (a point within
-- 100 m of the pickup, then one within 100 m of the destination), walks the missing
-- steps and charges the agreed price through complete_ride_and_pay. A cash ride is
-- charged on the trail alone. Any other ride also needs the passenger's OK
-- (rider_respond_ride_finish); without an answer, after 60 s the driver may collect
-- cash and the ride is closed as a cash ride. A company ride never falls back to cash.
-- A request and the passenger's answer belong to the driver who asked: when the ride
-- changes hands (released, reassigned, accepted again) rides_finish_state_reset clears them.
--
-- Three live functions are patched in place, each with an md5 guard:
--   enforce_ride_update_columns  lets the cash fallback change payment_method
--   notify_ride_status_change    no push for the steps the walk skips
--   notify_ride_status_sms       no SMS for the arrival the walk skips
-- The last block asserts the grants, the triggers and that no new body holds a \r.

SET LOCAL lock_timeout = '5s';

-- 1. Columns. Clients cannot write them: tg_rides_client_write_guard (00634) only
--    lets a client change its allowlist.
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS finish_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS finish_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS finish_rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_via text;
DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.rides'::regclass AND conname = 'rides_finished_via_chk') THEN
    ALTER TABLE public.rides ADD CONSTRAINT rides_finished_via_chk CHECK (finished_via IS NULL OR finished_via IN
      ('driver_trail', 'driver_trail_rider_confirmed', 'driver_trail_cash_fallback'));
  END IF;
END
$c$;

-- 2. The finish state follows the driver. admin_release_active_ride (00660) and
--    release_rides_from_dead_drivers free rides from accepted and driver_en_route, the
--    statuses this button works from: without this, the next driver would inherit an
--    old no (rider_rejected for good), an old yes (a wallet charge the passenger never
--    agreed to for his trip) or an old request (no push, cash at once). finished_via
--    stays: it is only written when the ride is charged. The name sorts after
--    rides_client_write_guard, which must fire first (00634; asserted at the end).
CREATE OR REPLACE FUNCTION public.tg_rides_finish_state_reset()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $f$
BEGIN
  NEW.finish_requested_at := NULL;
  NEW.finish_confirmed_at := NULL;
  NEW.finish_rejected_at := NULL;
  RETURN NEW;
END
$f$;
REVOKE ALL ON FUNCTION public.tg_rides_finish_state_reset() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER rides_finish_state_reset
  BEFORE UPDATE ON public.rides
  FOR EACH ROW
  WHEN (NEW.driver_id IS DISTINCT FROM OLD.driver_id)
  EXECUTE FUNCTION public.tg_rides_finish_state_reset();

-- 3. Trail proof. Points are ordered by recorded_at, the phone's clock: it can run an
--    hour ahead in Cuba, but every point comes from the same phone. pickup_point_at is
--    that point's time capped by when the server got it. From in_progress the pickup
--    point is not needed, and the destination point must have reached the server
--    after the start (pickup_at, the server's clock): a point near the destination
--    stored before the trip proves nothing.
CREATE OR REPLACE FUNCTION public._ride_trail_finish_proof(p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_catalog
AS $f$
DECLARE
  v_ride        public.rides%ROWTYPE;
  v_pickup_rec  timestamptz;
  v_pickup_at   timestamptz;
  v_dropoff_rec timestamptz;
  v_since       timestamptz;
  c_radius      CONSTANT integer := 100;
BEGIN
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id;
  IF NOT FOUND OR v_ride.driver_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_driver');
  END IF;
  IF v_ride.status IN ('in_progress', 'arrived_at_destination') THEN
    v_pickup_rec := '-infinity';
    v_since := v_ride.pickup_at;
  ELSE
    SELECT le.recorded_at, LEAST(le.recorded_at, COALESCE(le.received_at, le.recorded_at))
      INTO v_pickup_rec, v_pickup_at
    FROM public.ride_location_events le
    WHERE le.ride_id = p_ride_id
      AND le.driver_id = v_ride.driver_id
      AND ST_Distance(le.location, v_ride.pickup_location) <= c_radius
    ORDER BY le.recorded_at, le.id
    LIMIT 1;
    IF v_pickup_rec IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'no_pickup_point');
    END IF;
  END IF;
  SELECT le.recorded_at INTO v_dropoff_rec
  FROM public.ride_location_events le
  WHERE le.ride_id = p_ride_id
    AND le.driver_id = v_ride.driver_id
    AND le.recorded_at > v_pickup_rec
    AND (v_since IS NULL OR COALESCE(le.received_at, le.recorded_at) >= v_since)
    AND ST_Distance(le.location, v_ride.dropoff_location) <= c_radius
  ORDER BY le.recorded_at, le.id
  LIMIT 1;
  IF v_dropoff_rec IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_dropoff_point');
  END IF;
  RETURN jsonb_build_object('ok', true, 'pickup_point_at', v_pickup_at);
END
$f$;
REVOKE ALL ON FUNCTION public._ride_trail_finish_proof(uuid) FROM PUBLIC, anon, authenticated;

-- 4. Every answer of driver_finish_ride goes to rpc_attempt_log. p_detail goes to the log only,
--    never to the app (the error text of a failed charge).
CREATE OR REPLACE FUNCTION public._driver_finish_log(p_ride_id uuid, p_caller uuid, p_result jsonb,
                                                     p_detail jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $f$
BEGIN
  PERFORM public.log_rpc_attempt('driver_finish_ride', p_caller, p_ride_id,
                                 COALESCE(p_result->>'error', p_result->>'status'),
                                 p_result || COALESCE(p_detail, '{}'::jsonb));
  RETURN p_result;
END
$f$;
REVOKE ALL ON FUNCTION public._driver_finish_log(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- 5. The driver's RPC.
CREATE OR REPLACE FUNCTION public.driver_finish_ride(p_ride_id uuid, p_expected_status text,
                                                     p_cash_fallback boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_catalog
AS $f$
DECLARE
  v_uid         uuid := auth.uid();
  v_ride        public.rides%ROWTYPE;
  v_driver_id   uuid;
  v_driver_user uuid;
  v_proof       jsonb;
  v_company     boolean;
  v_via         text;
  v_arr         timestamptz;
  v_pick        timestamptz;
  v_status      text;
  v_final       integer;
  v_method      text;
  v_row_cash    integer;
  v_cash        integer;
  v_wallet      integer;
  c_fallback_after CONSTANT interval := interval '60 seconds';
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'unauthenticated');
  END IF;
  -- Lock order of update_driver_position and of 00660's release: the driver's row
  -- first, then the ride. update_driver_position updates driver_profiles and then
  -- inserts a trail point, which takes KEY SHARE on the ride. The driver comes from
  -- an unlocked read and is checked again once the ride is locked.
  SELECT r.driver_id INTO v_driver_id FROM public.rides r WHERE r.id = p_ride_id;
  IF NOT FOUND THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'ride_not_found'));
  END IF;
  SELECT dp.user_id INTO v_driver_user FROM public.driver_profiles dp WHERE dp.id = v_driver_id;
  IF v_driver_user IS DISTINCT FROM v_uid THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'not_your_ride'));
  END IF;
  PERFORM 1 FROM public.driver_profiles dp WHERE dp.id = v_driver_id FOR NO KEY UPDATE;
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'ride_not_found'));
  END IF;
  IF v_ride.driver_id IS DISTINCT FROM v_driver_id THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'ride_changed', 'status', v_ride.status::text));
  END IF;
  IF v_ride.status::text IS DISTINCT FROM p_expected_status THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'ride_changed', 'status', v_ride.status::text));
  END IF;
  IF v_ride.status NOT IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'ride_not_active', 'status', v_ride.status::text));
  END IF;
  IF COALESCE(v_ride.ride_mode::text = 'cargo', false) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'cargo_not_supported'));
  END IF;
  -- An invitee's acceptance updates only its own split row and does not lock the
  -- ride: hold the splits too (the ride, then its splits, as 00617).
  PERFORM 1 FROM public.ride_splits s WHERE s.ride_id = p_ride_id FOR SHARE;
  IF COALESCE(v_ride.is_split, false) AND EXISTS (
       SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride_id AND s.accepted_at IS NOT NULL) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'split_not_supported'));
  END IF;

  v_proof := public._ride_trail_finish_proof(p_ride_id);
  IF NOT COALESCE((v_proof->>'ok')::boolean, false) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'no_trail_proof', 'reason', v_proof->>'reason'));
  END IF;

  IF v_ride.finish_requested_at IS NOT NULL AND v_ride.finish_rejected_at >= v_ride.finish_requested_at
     AND NOT COALESCE(v_ride.finish_confirmed_at > v_ride.finish_rejected_at, false) THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'rider_rejected'));
  END IF;

  v_company := v_ride.corporate_account_id IS NOT NULL OR v_ride.payment_method::text = 'corporate';
  IF v_ride.payment_method::text = 'cash' AND NOT v_company THEN
    v_via := 'driver_trail';
  ELSIF v_ride.finish_requested_at IS NOT NULL AND v_ride.finish_confirmed_at >= v_ride.finish_requested_at THEN
    v_via := 'driver_trail_rider_confirmed';
  ELSIF p_cash_fallback AND v_ride.finish_requested_at IS NOT NULL THEN
    IF v_company OR v_ride.payment_method::text NOT IN ('tricicoin', 'mixed') THEN
      RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'needs_rider'));
    END IF;
    IF now() - v_ride.finish_requested_at < c_fallback_after THEN
      RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('error', 'too_soon',
        'retry_after_s', ceil(extract(epoch FROM c_fallback_after - (now() - v_ride.finish_requested_at)))::integer));
    END IF;
    v_via := 'driver_trail_cash_fallback';
  ELSE
    IF v_ride.finish_requested_at IS NULL THEN
      UPDATE public.rides SET finish_requested_at = now(), updated_at = now() WHERE id = p_ride_id;
    END IF;
    RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object('status', 'awaiting_rider',
      'requested_at', COALESCE(v_ride.finish_requested_at, now())));
  END IF;

  -- One step from here to the charge: an error undoes the payment flip, the walk and
  -- the flags (a subtransaction), and the driver gets a typed, logged answer.
  BEGIN
    IF v_via = 'driver_trail_cash_fallback' THEN
      -- A cash ride carries no wallet split.
      PERFORM set_config('app.ride_payment_to_cash', '1', true);
      UPDATE public.rides SET payment_method = 'cash', cash_amount_cup = NULL, wallet_ratio = NULL,
             wallet_amount_cup = NULL, updated_at = now()
       WHERE id = p_ride_id;
      PERFORM set_config('app.ride_payment_to_cash', '', true);
    END IF;

    -- Arrival and start: the driver's own taps win. When this function fills the
    -- arrival, the start is the same instant, so a wait nobody marked is not charged.
    v_arr := COALESCE(v_ride.driver_arrived_at,
                      LEAST(GREATEST((v_proof->>'pickup_point_at')::timestamptz,
                                     COALESCE(v_ride.accepted_at, '-infinity'::timestamptz)), now()),
                      now());
    v_pick := COALESCE(v_ride.pickup_at,
                       CASE WHEN v_ride.driver_arrived_at IS NOT NULL
                            THEN LEAST(COALESCE(public._ride_gps_departure_at(p_ride_id, v_ride.driver_arrived_at),
                                                v_ride.driver_arrived_at), now())
                       END,
                       v_arr);

    -- The missing steps, one UPDATE each, so enforce_ride_transition checks every one.
    PERFORM set_config('app.ride_finish_walk', '1', true);
    IF v_ride.status = 'accepted' THEN
      UPDATE public.rides SET status = 'driver_en_route', updated_at = now() WHERE id = p_ride_id;
    END IF;
    IF v_ride.status IN ('accepted', 'driver_en_route') THEN
      UPDATE public.rides SET status = 'arrived_at_pickup', driver_arrived_at = v_arr, updated_at = now()
       WHERE id = p_ride_id;
    END IF;
    IF v_ride.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup') THEN
      UPDATE public.rides SET status = 'in_progress', pickup_at = v_pick, updated_at = now() WHERE id = p_ride_id;
    END IF;
    IF v_ride.status <> 'arrived_at_destination' THEN
      UPDATE public.rides SET status = 'arrived_at_destination',
             arrived_at_destination_at = COALESCE(arrived_at_destination_at, now()), updated_at = now()
       WHERE id = p_ride_id;
    END IF;
    PERFORM set_config('app.ride_finish_walk', '', true);
    UPDATE public.rides SET finished_via = v_via WHERE id = p_ride_id;

    -- The snapshot sets the price; the distance is only recorded.
    PERFORM public.complete_ride_and_pay(p_ride_id, v_ride.driver_id,
                                         v_ride.estimated_distance_m, v_ride.estimated_duration_s);
  EXCEPTION WHEN OTHERS THEN
    RETURN public._driver_finish_log(p_ride_id, v_uid,
      jsonb_build_object('error', 'charge_failed', 'sqlstate', SQLSTATE),
      jsonb_build_object('message', left(SQLERRM, 500)));
  END;

  SELECT status::text, final_fare_cup, payment_method::text, COALESCE(cash_amount_cup, 0)
    INTO v_status, v_final, v_method, v_row_cash
  FROM public.rides WHERE id = p_ride_id;
  -- Worked out from the row, as admin_complete_active_ride does (00660).
  v_cash := CASE v_method WHEN 'cash' THEN v_final WHEN 'mixed' THEN v_row_cash ELSE 0 END;
  v_wallet := CASE WHEN v_method IN ('tricicoin', 'mixed') THEN GREATEST(v_final - v_cash, 0) ELSE 0 END;

  RETURN public._driver_finish_log(p_ride_id, v_uid, jsonb_build_object(
    'status', v_status, 'finished_via', v_via, 'final_fare_cup', v_final, 'payment_method', v_method,
    'cash_amount_cup', v_cash, 'wallet_amount_cup', v_wallet));
END
$f$;
REVOKE ALL ON FUNCTION public.driver_finish_ride(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_finish_ride(uuid, text, boolean) TO authenticated, service_role;

-- 6. The passenger's answer. It never charges: the driver's next call does.
CREATE OR REPLACE FUNCTION public.rider_respond_ride_finish(p_ride_id uuid, p_confirm boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_uid  uuid := auth.uid();
  v_ride public.rides%ROWTYPE;
  v_out  text := CASE WHEN p_confirm THEN 'confirmed' ELSE 'rejected' END;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'unauthenticated');
  END IF;
  -- Yes or no: a NULL would otherwise be recorded as a no.
  IF p_confirm IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid_answer');
  END IF;
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND OR v_ride.customer_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('error', 'not_your_ride');
  END IF;
  IF v_ride.status NOT IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination') THEN
    RETURN jsonb_build_object('error', 'ride_not_active', 'status', v_ride.status::text);
  END IF;
  IF v_ride.finish_requested_at IS NULL THEN
    RETURN jsonb_build_object('error', 'no_request');
  END IF;
  IF p_confirm THEN
    UPDATE public.rides SET finish_confirmed_at = now(), updated_at = now() WHERE id = p_ride_id;
  ELSE
    UPDATE public.rides SET finish_rejected_at = now(), updated_at = now() WHERE id = p_ride_id;
  END IF;
  PERFORM public.log_rpc_attempt('rider_respond_ride_finish', v_uid, p_ride_id, v_out, '{}'::jsonb);
  RETURN jsonb_build_object('status', v_out);
END
$f$;
REVOKE ALL ON FUNCTION public.rider_respond_ride_finish(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rider_respond_ride_finish(uuid, boolean) TO authenticated, service_role;

-- 7. Push to the passenger when the driver asks. A failure never blocks the request.
--    Category 'system': send-push never filters it by the passenger's preferences
--    (muting ride updates must not hide a question about his own fare).
CREATE OR REPLACE FUNCTION public.notify_rider_finish_request()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_key text;
BEGIN
  v_key := public.get_service_role_key();
  IF v_key IS NULL OR v_key = '' THEN
    RETURN NEW;
  END IF;
  PERFORM public.cron_http_post('driver-finish-request',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
    body    := jsonb_build_object(
      'user_id',  NEW.customer_id::text,
      'title',    '¿Llegaste a tu destino?',
      'body',     'Tu chofer dice que el viaje terminó. Abre la app y confírmalo.',
      'category', 'system',
      'data',     jsonb_build_object('type', 'ride', 'ride_id', NEW.id::text, 'status', NEW.status::text)));
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  PERFORM public.log_rpc_attempt('notify_rider_finish_request', NULL, NEW.id, 'push_failed',
                                 jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  RETURN NEW;
END
$f$;
REVOKE ALL ON FUNCTION public.notify_rider_finish_request() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER trg_notify_rider_finish_request
  AFTER UPDATE OF finish_requested_at ON public.rides
  FOR EACH ROW
  WHEN (NEW.finish_requested_at IS NOT NULL AND OLD.finish_requested_at IS NULL)
  EXECUTE FUNCTION public.notify_rider_finish_request();

-- 8. Guarded patches of three live bodies (same helper as 00692).
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                            p_from text, p_to text)
RETURNS text
LANGUAGE plpgsql
AS $p$
DECLARE
  v_from text := replace(p_from, chr(13), '');
  v_to   text := replace(p_to, chr(13), '');
  v_md5  text;
  v_src  text;
  v_def  text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN 'already';
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00693: % has an unknown body (md5 %), expected %', p_fn, v_md5, p_old_md5;
  END IF;
  IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00693: % does not contain the text to replace exactly once', p_fn;
  END IF;
  v_def := pg_get_functiondef(p_fn);
  EXECUTE replace(v_def, v_from, v_to);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00693: % ended with md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
  RETURN 'patched';
END
$p$;

SELECT pg_temp.patch_fn('public.enforce_ride_update_columns()'::regprocedure,
  '0b912f46f8ec7e63eca4777c4b28c495', '5abe685b5af555628d0747d09569b2dd',
$from1$              AND COALESCE(current_setting('app.ride_payment_to_mixed', true), '') = '1') THEN$from1$,
$to1$              AND COALESCE(current_setting('app.ride_payment_to_mixed', true), '') = '1')
     -- 00693: driver_finish_ride's cash fallback, while the ride is still active.
     AND NOT (OLD.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
              AND OLD.payment_method IN ('tricicoin', 'mixed') AND NEW.payment_method = 'cash'
              AND COALESCE(current_setting('app.ride_payment_to_cash', true), '') = '1') THEN$to1$);

SELECT pg_temp.patch_fn('public.notify_ride_status_change()'::regprocedure,
  'b99d013d5585771cfd2be51788ae1fa4', '2674ba13c59fcb5ee94c8957573a08d6',
$from2$BEGIN
  v_data := jsonb_build_object($from2$,
$to2$BEGIN
  -- 00693: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  v_data := jsonb_build_object($to2$);

SELECT pg_temp.patch_fn('public.notify_ride_status_sms()'::regprocedure,
  '7d5f465ef54704a7ac2740b13769f26f', '75e29af9875520ba386f7a50058c55f5',
$from3$BEGIN
  CASE NEW.status
$from3$,
$to3$BEGIN
  -- 00693: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  CASE NEW.status
$to3$);

-- 9. A copy with Windows line ends puts \r in the new bodies. Rebuild them from the catalog.
DO $crlf$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_ride_trail_finish_proof', '_driver_finish_log', 'driver_finish_ride',
                        'rider_respond_ride_finish', 'notify_rider_finish_request', 'tg_rides_finish_state_reset')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;

-- 10. The result, asserted: a failed check rolls the whole migration back.
DO $check$
DECLARE
  c_rpcs    CONSTANT regprocedure[] := ARRAY['public.driver_finish_ride(uuid, text, boolean)',
                                             'public.rider_respond_ride_finish(uuid, boolean)']::regprocedure[];
  c_helpers CONSTANT regprocedure[] := ARRAY['public._ride_trail_finish_proof(uuid)',
                                             'public._driver_finish_log(uuid, uuid, jsonb, jsonb)',
                                             'public.notify_rider_finish_request()',
                                             'public.tg_rides_finish_state_reset()']::regprocedure[];
  v_fn      regprocedure;
  v_first   text;
BEGIN
  FOREACH v_fn IN ARRAY c_rpcs LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00693 check: anon can execute %', v_fn;
    END IF;
    IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00693 check: authenticated cannot execute %', v_fn;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY c_helpers LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00693 check: a client can execute %', v_fn;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p
             WHERE p.oid = ANY ((c_rpcs || c_helpers)::oid[]) AND position(chr(13) IN p.prosrc) > 0) THEN
    RAISE EXCEPTION '00693 check: a new body holds a carriage return';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.rides'::regclass AND tgname = 'rides_finish_state_reset'
                   AND tgfoid = 'public.tg_rides_finish_state_reset()'::regprocedure AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00693 check: rides_finish_state_reset is missing or disabled';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_notify_rider_finish_request'
                   AND tgfoid = 'public.notify_rider_finish_request()'::regprocedure AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00693 check: trg_notify_rider_finish_request is missing or disabled';
  END IF;
  -- 00634: its guard stays the first BEFORE UPDATE row trigger on rides
  -- (tgtype bits: 1 = row, 2 = before, 16 = update).
  SELECT tgname INTO v_first FROM pg_trigger
  WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal
    AND (tgtype & 1) = 1 AND (tgtype & 2) = 2 AND (tgtype & 16) = 16
  ORDER BY tgname COLLATE "C" LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_write_guard' THEN
    RAISE EXCEPTION '00693 check: rides_client_write_guard must fire first among BEFORE UPDATE triggers on rides, % fires before it', v_first;
  END IF;
END
$check$;

DROP FUNCTION pg_temp.patch_fn(regprocedure, text, text, text, text);
