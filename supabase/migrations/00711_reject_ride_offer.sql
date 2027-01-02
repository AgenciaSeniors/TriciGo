-- 00711: the driver's "Rechazar" reaches ride_offers and starts the next round at once (TG-41).
-- Plan: docs/superpowers/plans/2026-11-29-reject-offer-tg41.md
--
-- Until now "Rechazar" only hid the card in the phone. The offer stayed 'pending' until it expired
-- (offer_ttl_seconds = 60), and retry_dispatch_expired_rides does not start a round while a live
-- pending offer exists: the second round went out at a median of 104 s, and a rider left without a
-- driver cancels at 75 s (TG-34, 2026-11-28).
--
-- reject_ride_offer(ride, offer_expires_at): the driver's RPC, keyed by ride (the app only knows the
-- ride id, and UNIQUE (ride_id, driver_profile_id) makes the pair one offer).
--   * Only the driver the offer was made to: driver_profiles.user_id = auth.uid().
--   * Bound to the offer the card showed: p_offer_expires_at is the card's offer_expires_at. Every
--     re-arm sets a new expiry (raise_ride_fare, support's offer or service change, the retry cron
--     past the cooldown), so a refusal that reaches the server after one answers 'offer_changed' and
--     leaves the new offer alone. NULL skips the check.
--   * 'pending' (live or stale) or 'expired' -> 'rejected', responded_at = now(). dispatch_ride
--     re-arms only 'expired' rows past reoffer_cooldown_s, so no retry offers it again; a fare raise
--     (00708) and support's manual offer (00628) do, on purpose.
--   * Idempotent: a second call, or an offer already 'accepted' or 'superseded', changes nothing, and
--     those answers take no lock.
--   * Lock order ride -> offer, as accept_ride_v2 and dispatch_ride.
--   * The next round, only when the refused offer was live (pending, not yet expired), the ride is
--     still searching, was dispatched before, is not scheduled for later and has no other live
--     offer: dispatch_ride runs now. A refused offer past its expiry was not blocking the retry cron,
--     which picks the ride up anyway; leaving it to the cron also keeps this function out of the
--     rows the offer-expiry cron (00120) is locking.
--   * The round runs in a subtransaction:
--       - one that creates no offer is undone. dispatch_ride bumps dispatch_round and
--         last_dispatched_at even then, which would push the retry cron 30 s back and send the rider
--         a useless "Seguimos buscando"; most refusals come inside the 45 s stage-1 radius (00525),
--         where the near drivers already had the offer, so that empty round is the common case;
--       - it waits at most 500 ms for any lock (half of production's deadlock_timeout), then gives
--         up. The offer triggers of 00412 lock driver_profiles rows, so the round can otherwise close
--         a cycle with another driver's accept or with the expiry cron, and the other side would be
--         the one aborted;
--       - an error never undoes the rejection: logged, and the retry cron picks the ride up.
--   * The answer carries only the caller's own offer; the round's outcome goes to rpc_attempt_log
--     (one row per call).
-- No table is created (no GRANT rule applies). The function body is ASCII; a CRLF copy of this file
-- is rewritten without carriage returns below.

CREATE OR REPLACE FUNCTION public.reject_ride_offer(p_ride_id uuid, p_offer_expires_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_offer        public.ride_offers%ROWTYPE;
  v_ride         public.rides%ROWTYPE;
  v_before       text;
  v_live         boolean;
  v_seconds_left integer;
  v_status       text;
  v_next         text := 'not_needed';
  v_dispatch     jsonb;
  v_created      integer := 0;
  v_lock_timeout text;
  v_dispatch_err jsonb := '{}'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    PERFORM public.log_rpc_attempt('reject_ride_offer', NULL, p_ride_id, 'unauthenticated', '{}'::jsonb);
    RETURN jsonb_build_object('status', 'unauthenticated');
  END IF;

  -- The caller's offer for this ride. driver_profile_id is a driver_profiles.id, not a users.id.
  SELECT o.* INTO v_offer
    FROM public.ride_offers o
    JOIN public.driver_profiles dp ON dp.id = o.driver_profile_id
   WHERE o.ride_id = p_ride_id AND dp.user_id = v_uid;
  IF NOT FOUND THEN
    PERFORM public.log_rpc_attempt('reject_ride_offer', v_uid, p_ride_id, 'not_found', '{}'::jsonb);
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  -- Twice: on the unlocked read, so an answer that changes nothing takes no lock, and again after the
  -- locks, for an accept, an expiry or a re-arm that won the race.
  FOR pass IN 1..2 LOOP
    IF pass = 2 THEN
      SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
      SELECT * INTO v_offer FROM public.ride_offers WHERE id = v_offer.id FOR UPDATE;
      IF NOT FOUND THEN
        PERFORM public.log_rpc_attempt('reject_ride_offer', v_uid, p_ride_id, 'not_found', '{}'::jsonb);
        RETURN jsonb_build_object('status', 'not_found');
      END IF;
    END IF;
    v_before := v_offer.status;
    v_status := CASE
      WHEN v_before = 'rejected' THEN 'already_rejected'
      WHEN v_before NOT IN ('pending', 'expired') THEN 'not_open'
      WHEN p_offer_expires_at IS NOT NULL
           AND abs(extract(epoch FROM (v_offer.expires_at - p_offer_expires_at))) >= 0.001 THEN 'offer_changed'
    END;
    EXIT WHEN v_status IS NOT NULL;
  END LOOP;
  v_seconds_left := round(extract(epoch FROM (v_offer.expires_at - now())))::integer;

  IF v_status IS NULL THEN
    v_live := v_before = 'pending' AND v_offer.expires_at > now();
    UPDATE public.ride_offers SET status = 'rejected', responded_at = now() WHERE id = v_offer.id;
    v_status := 'rejected';

    -- The next round, when this was the last live offer of a ride that is still looking. Same rides
    -- as retry_dispatch_expired_rides, minus its 30 s wait.
    IF v_live
       AND v_ride.status = 'searching'
       AND (v_ride.dispatch_round >= 1 OR v_ride.ride_mode = 'cargo')
       AND NOT (COALESCE(v_ride.is_scheduled, false) AND v_ride.scheduled_at > now())
       AND NOT EXISTS (
         SELECT 1 FROM public.ride_offers o
          WHERE o.ride_id = p_ride_id AND o.status = 'pending' AND o.expires_at > now()) THEN
      v_lock_timeout := current_setting('lock_timeout');
      BEGIN
        PERFORM set_config('lock_timeout', '500ms', true);
        v_dispatch := public.dispatch_ride(p_ride_id);
        v_created := COALESCE((v_dispatch ->> 'offers_created')::integer, 0);
        IF v_created = 0 THEN
          -- Nobody new: undo the round (dispatch_round, last_dispatched_at, the rider's push).
          RAISE EXCEPTION USING ERRCODE = 'TG041', MESSAGE = 'reject_ride_offer: round offered nobody';
        END IF;
        PERFORM set_config('lock_timeout', v_lock_timeout, true);
        v_next := 'offered';
      EXCEPTION
        WHEN SQLSTATE 'TG041' THEN
          v_next := 'nothing_new';
        WHEN OTHERS THEN
          -- Goes into the call's own row below: one row per call, so a count of rows is a count of calls.
          v_next := 'failed';
          v_created := 0;
          v_dispatch_err := jsonb_build_object('dispatch_sqlstate', SQLSTATE, 'dispatch_error', SQLERRM);
      END;
    END IF;
  END IF;

  PERFORM public.log_rpc_attempt('reject_ride_offer', v_uid, p_ride_id, v_status,
    jsonb_build_object('offer_id', v_offer.id, 'offer_status', v_before, 'seconds_left', v_seconds_left,
                       'seen_expires_at', p_offer_expires_at, 'offer_expires_at', v_offer.expires_at,
                       'ride_status', v_ride.status::text, 'next_round', v_next, 'offers_created', v_created)
      || v_dispatch_err);
  RETURN jsonb_build_object('status', v_status, 'offer_status', v_before);
END
$function$;

REVOKE ALL ON FUNCTION public.reject_ride_offer(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_ride_offer(uuid, timestamptz) TO authenticated, service_role;

COMMENT ON FUNCTION public.reject_ride_offer(uuid, timestamptz) IS
  'The driver refuses his offer for a ride (TG-41), bound to the expiry the card showed (offer_changed after a re-arm): pending or expired -> rejected, never re-offered by a retry (a fare raise and support''s offer do, on purpose). When the refused offer was the last live one of a searching ride, runs dispatch_ride now; a round that creates no offer is undone, and the round waits at most 500 ms for a lock. Returns {status, offer_status}; the round goes to rpc_attempt_log.';

-- Line endings: a CRLF copy leaves carriage returns inside the body. Recreate it from the catalog
-- without them (CREATE OR REPLACE keeps the grants).
DO $crlf$
BEGIN
  IF position(chr(13) IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.reject_ride_offer(uuid, timestamptz)'::regprocedure)) > 0 THEN
    EXECUTE replace(pg_get_functiondef('public.reject_ride_offer(uuid, timestamptz)'::regprocedure), chr(13), '');
  END IF;
END
$crlf$;

-- Asserts ----------------------------------------------------------------------------------------
DO $assert$
DECLARE
  c_fn       CONSTANT regprocedure := 'public.reject_ride_offer(uuid, timestamptz)'::regprocedure;
  c_dispatch CONSTANT regprocedure := 'public.dispatch_ride(uuid, integer)'::regprocedure;
  v_owner    name;
  v_src      text;
BEGIN
  SELECT pg_get_userbyid(p.proowner) INTO v_owner FROM pg_proc p WHERE p.oid = c_fn;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = c_fn) THEN
    RAISE EXCEPTION '00711: reject_ride_offer is not SECURITY DEFINER, so it would run dispatch_ride as its caller';
  END IF;
  IF has_function_privilege('anon', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00711: anon can execute reject_ride_offer';
  END IF;
  IF NOT has_function_privilege('authenticated', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00711: authenticated cannot execute reject_ride_offer';
  END IF;
  IF NOT has_function_privilege(v_owner, c_dispatch, 'EXECUTE') THEN
    RAISE EXCEPTION '00711: the owner of reject_ride_offer (%) cannot execute dispatch_ride', v_owner;
  END IF;
  IF has_function_privilege('authenticated', c_dispatch, 'EXECUTE') OR has_function_privilege('anon', c_dispatch, 'EXECUTE') THEN
    RAISE EXCEPTION '00711: a client can execute dispatch_ride (00630)';
  END IF;
  IF position(chr(13) IN (SELECT prosrc FROM pg_proc WHERE oid = c_fn)) > 0 THEN
    RAISE EXCEPTION '00711: reject_ride_offer still has carriage returns';
  END IF;
  -- What this function relies on: dispatch_ride re-arms only 'expired' rows, so 'rejected' stays put.
  -- The live body names rejected offers only in a comment, without quotes.
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_dispatch;
  IF (length(v_src) - length(replace(v_src, 'ON CONFLICT', ''))) / length('ON CONFLICT') <> 1
     OR position('WHERE ride_offers.status = ''expired''' IN v_src) = 0
     OR position('''rejected''' IN v_src) > 0 THEN
    RAISE EXCEPTION '00711: dispatch_ride no longer re-arms only expired offers; check that a rejected offer stays rejected';
  END IF;
END
$assert$;
