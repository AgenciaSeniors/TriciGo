-- Checks of the 00711 rehearsal. Each check that does not hold inserts into rehearsal._t_fail.
-- Without the migration reject_ride_offer is missing, T0 fails and the rest is skipped, so
-- `run.sh none` fails. The race checks (R*) read what the multi-session steps of run.sh left.
CREATE OR REPLACE FUNCTION rehearsal._t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
CREATE OR REPLACE FUNCTION rehearsal.offer(p_ride uuid, p_dp uuid) RETURNS public.ride_offers
LANGUAGE sql AS $$ SELECT * FROM public.ride_offers WHERE ride_id = p_ride AND driver_profile_id = p_dp $$;
-- What the last call for a ride logged (its outcome and the round), as support would read it.
CREATE OR REPLACE FUNCTION rehearsal.last_log(p_ride uuid) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT jsonb_build_object('outcome', outcome) || coalesce(metadata, '{}') FROM public.rpc_attempt_log
   WHERE rpc_name = 'reject_ride_offer' AND target_id = p_ride
   ORDER BY id DESC LIMIT 1
$$;

DO $t0$
BEGIN
  PERFORM rehearsal._t('T0 reject_ride_offer exists', to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NOT NULL);
END $t0$;

-- Permissions -------------------------------------------------------------------------------------
DO $t1$
DECLARE c regprocedure;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  c := 'public.reject_ride_offer(uuid,timestamptz)'::regprocedure;
  PERFORM rehearsal._t('T1 anon cannot execute reject_ride_offer', NOT has_function_privilege('anon', c, 'EXECUTE'));
  PERFORM rehearsal._t('T1 authenticated can execute reject_ride_offer', has_function_privilege('authenticated', c, 'EXECUTE'));
  PERFORM rehearsal._t('T1 service_role can execute reject_ride_offer', has_function_privilege('service_role', c, 'EXECUTE'));
  PERFORM rehearsal._t('T1 reject_ride_offer is SECURITY DEFINER with a search_path',
    (SELECT prosecdef AND proconfig::text LIKE '%search_path%' FROM pg_proc WHERE oid = c));
  PERFORM rehearsal._t('T1 reject_ride_offer is owned by postgres',
    (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = c) = 'postgres');
  PERFORM rehearsal._t('T1 clients still cannot run dispatch_ride (00630)',
    NOT has_function_privilege('authenticated', 'public.dispatch_ride(uuid,integer)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.dispatch_ride(uuid,integer)', 'EXECUTE'));
  PERFORM rehearsal._t('T1 the body has no carriage return', (SELECT position(chr(13) IN prosrc) = 0 FROM pg_proc WHERE oid = c));
END $t1$;

-- Who may refuse, and refusing the second-to-last open offer -----------------------------------------
DO $t2$
DECLARE
  A  uuid := '30000000-0000-0000-0000-00000000000a';
  X  uuid := '00000000-0000-0000-0000-0000000000a9';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  U4 uuid := '00000000-0000-0000-0000-0000000000d4';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  v  jsonb;
  o  public.ride_offers;
  rr public.rides;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D1', 'D2']);
  v := stub.new_ride(A, 20);
  PERFORM rehearsal._t('T2 setup: round 1 offered D1 and D2', (v->>'offers_created')::int = 2, v::text);

  v := stub.reject_as(X, A);
  PERFORM rehearsal._t('T2 a user with no driver profile gets not_found', v->>'status' = 'not_found', v::text);
  v := stub.reject_as(U4, A);
  PERFORM rehearsal._t('T2 a driver with no offer for the ride gets not_found', v->>'status' = 'not_found', v::text);
  v := stub.reject_as(NULL, A);
  PERFORM rehearsal._t('T2 no session gets unauthenticated', v->>'status' = 'unauthenticated', v::text);
  PERFORM rehearsal._t('T2 nobody else changed an offer',
    (SELECT count(*) FROM public.ride_offers WHERE ride_id = A AND status = 'pending') = 2);

  v := stub.reject_as(U1, A);
  o := rehearsal.offer(A, D1);
  PERFORM rehearsal._t('T3 the owner rejects', v->>'status' = 'rejected' AND v->>'offer_status' = 'pending', v::text);
  PERFORM rehearsal._t('T3 the answer tells nothing about other drivers (only status and offer_status)',
    (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v) k) = ARRAY['offer_status', 'status'], v::text);
  PERFORM rehearsal._t('T3 the offer is rejected with responded_at', o.status = 'rejected' AND o.responded_at IS NOT NULL, o.status);
  PERFORM rehearsal._t('T3 another live offer remains: no round', rehearsal.last_log(A)->>'next_round' = 'not_needed',
    rehearsal.last_log(A)::text);
  SELECT * INTO rr FROM public.rides WHERE id = A;
  PERFORM rehearsal._t('T3 round unchanged', rr.dispatch_round = 1, rr.dispatch_round::text);
  PERFORM rehearsal._t('T3 D2 still pending', (rehearsal.offer(A, D2)).status = 'pending');
  PERFORM rehearsal._t('T3 the call is logged with the offer and the expiry the card showed',
    EXISTS (SELECT 1 FROM public.rpc_attempt_log WHERE rpc_name = 'reject_ride_offer' AND target_id = A
             AND caller_uid = U1 AND outcome = 'rejected' AND metadata->>'next_round' = 'not_needed'
             AND metadata->>'offer_status' = 'pending' AND (metadata->>'offer_id')::uuid = o.id
             AND (metadata->>'seen_expires_at')::timestamptz = o.expires_at));
  PERFORM rehearsal._t('T3 the refusals of others are logged too',
    (SELECT count(*) FROM public.rpc_attempt_log WHERE rpc_name = 'reject_ride_offer' AND target_id = A
      AND outcome IN ('not_found', 'unauthenticated')) = 3);
  PERFORM rehearsal._t('T3 the acceptance-rate trigger ran (00412)',
    (SELECT acceptance_rate FROM public.driver_profiles WHERE id = D1) IS NOT NULL);
END $t2$;

-- The last open offer, inside stage 1, with nobody new: the round is undone -------------------------
DO $t4$
DECLARE
  A  uuid := '30000000-0000-0000-0000-00000000000a';
  U2 uuid := '00000000-0000-0000-0000-0000000000d2';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  v  jsonb;
  before_at timestamptz;
  before_resp timestamptz;
  rr public.rides;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  -- D3 is a candidate, but 20 km away: outside the 8 km radius of the first 45 s.
  PERFORM stub.set_candidates(ARRAY['D1', 'D2', 'D3']);
  UPDATE public.rides SET last_dispatched_at = now() - interval '25 seconds' WHERE id = A;
  SELECT last_dispatched_at INTO before_at FROM public.rides WHERE id = A;

  v := stub.reject_as(U2, A);
  PERFORM rehearsal._t('T4 rejected, the round ran and found nobody new',
    v->>'status' = 'rejected' AND rehearsal.last_log(A)->>'next_round' = 'nothing_new'
    AND (rehearsal.last_log(A)->>'offers_created')::int = 0, rehearsal.last_log(A)::text);
  SELECT * INTO rr FROM public.rides WHERE id = A;
  PERFORM rehearsal._t('T4 dispatch_round is as before', rr.dispatch_round = 1, rr.dispatch_round::text);
  PERFORM rehearsal._t('T4 last_dispatched_at is as before (the retry cron keeps its time)',
    rr.last_dispatched_at = before_at, rr.last_dispatched_at::text);
  PERFORM rehearsal._t('T4 no "Seguimos buscando" push', NOT EXISTS (SELECT 1 FROM stub.push WHERE ride_id = A AND kind = 'rider_searching'));
  PERFORM rehearsal._t('T4 D3 got no offer', rehearsal.offer(A, D3) IS NULL OR (rehearsal.offer(A, D3)).id IS NULL);
  PERFORM rehearsal._t('T4 D2 is rejected', (rehearsal.offer(A, D2)).status = 'rejected');
  PERFORM rehearsal._t('T4 the retry cron would now pick the ride up (no live pending offer)',
    NOT EXISTS (SELECT 1 FROM public.ride_offers WHERE ride_id = A AND status = 'pending' AND expires_at > now()));

  -- A second tap, and a retry of the call: nothing changes.
  before_resp := (rehearsal.offer(A, D2)).responded_at;
  v := stub.reject_as(U2, A);
  PERFORM rehearsal._t('T5 a second call answers already_rejected',
    v->>'status' = 'already_rejected' AND rehearsal.last_log(A)->>'next_round' = 'not_needed', v::text);
  PERFORM rehearsal._t('T5 and changes nothing', (rehearsal.offer(A, D2)).responded_at = before_resp);
  SELECT * INTO rr FROM public.rides WHERE id = A;
  PERFORM rehearsal._t('T5 no round either', rr.dispatch_round = 1 AND rr.last_dispatched_at = before_at);
END $t4$;

-- A later dispatch (the retry cron, past stage 1) never re-arms a rejected offer ----------------------
DO $t6$
DECLARE
  A  uuid := '30000000-0000-0000-0000-00000000000a';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  v  jsonb;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D1', 'D2', 'D3']);
  UPDATE public.rides SET created_at = now() - interval '90 seconds' WHERE id = A;
  UPDATE public.ride_offers SET expires_at = now() - interval '300 seconds' WHERE ride_id = A;
  v := public.dispatch_ride(A);
  PERFORM rehearsal._t('T6 the next dispatch offers only D3', (v->>'offers_created')::int = 1, v::text);
  PERFORM rehearsal._t('T6 D3 has a live offer', (rehearsal.offer(A, D3)).status = 'pending');
  PERFORM rehearsal._t('T6 D1 and D2 stay rejected',
    (rehearsal.offer(A, D1)).status = 'rejected' AND (rehearsal.offer(A, D2)).status = 'rejected');
  PERFORM rehearsal._t('T6 no push to D1 or D2 after their refusal',
    (SELECT count(*) FROM stub.push WHERE ride_id = A AND kind = 'driver_offer' AND driver_profile_id IN (D1, D2)) = 2);
END $t6$;

-- The last open offer past stage 1, with a new driver in range: the round is kept --------------------
DO $t7$
DECLARE
  F  uuid := '30000000-0000-0000-0000-00000000000f';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  v  jsonb;
  rr public.rides;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D1']);
  PERFORM stub.new_ride(F, 90);
  PERFORM stub.set_candidates(ARRAY['D1', 'D3']);   -- D3 came online meanwhile

  v := stub.reject_as(U1, F);
  PERFORM rehearsal._t('T7 the round offered someone',
    v->>'status' = 'rejected' AND rehearsal.last_log(F)->>'next_round' = 'offered'
    AND (rehearsal.last_log(F)->>'offers_created')::int = 1, rehearsal.last_log(F)::text);
  SELECT * INTO rr FROM public.rides WHERE id = F;
  PERFORM rehearsal._t('T7 it is round 2', rr.dispatch_round = 2, rr.dispatch_round::text);
  PERFORM rehearsal._t('T7 D3 has a live offer and its push',
    (rehearsal.offer(F, D3)).status = 'pending' AND (rehearsal.offer(F, D3)).expires_at > now()
    AND EXISTS (SELECT 1 FROM stub.push WHERE ride_id = F AND kind = 'driver_offer' AND driver_profile_id = D3));
  PERFORM rehearsal._t('T7 the rider hears "Seguimos buscando" (round 2)',
    EXISTS (SELECT 1 FROM stub.push WHERE ride_id = F AND kind = 'rider_searching' AND round = 2));
  PERFORM rehearsal._t('T7 the wide radius was used', (SELECT radius_m FROM stub.fbd_calls ORDER BY at DESC LIMIT 1) = 50000);
  PERFORM rehearsal._t('T7 D1 stays rejected', (rehearsal.offer(F, D1)).status = 'rejected');
  PERFORM rehearsal._t('T7 the round leaves lock_timeout as it was', current_setting('lock_timeout') = '0',
    current_setting('lock_timeout'));
END $t7$;

-- An expired offer, and a pending one past its expiry, can be refused too, without a round ----------
DO $t8$
DECLARE
  G  uuid := '30000000-0000-0000-0000-000000000006';
  G2 uuid := '30000000-0000-0000-0000-000000000007';
  G3 uuid := '30000000-0000-0000-0000-000000000008';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  v  jsonb;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  -- D3 is a candidate in range: a round would offer it. A refused offer that was not live starts none.
  PERFORM stub.set_candidates(ARRAY['D3']);
  INSERT INTO public.rides (id, customer_id, created_at, pickup_location, dispatch_round, last_dispatched_at) VALUES
    (G,  '00000000-0000-0000-0000-0000000000a1', now() - interval '200 seconds',
     ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 1, now() - interval '150 seconds'),
    (G2, '00000000-0000-0000-0000-0000000000a2', now() - interval '200 seconds',
     ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 1, now() - interval '150 seconds'),
    (G3, '00000000-0000-0000-0000-0000000000a2', now() - interval '200 seconds',
     ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 1, now() - interval '150 seconds');
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, expires_at) VALUES
    (G,  D1, 'expired', now() - interval '30 seconds'),
    (G2, D1, 'expired', now() - interval '30 seconds'),
    (G3, D1, 'pending', now() - interval '5 seconds');

  v := stub.reject_as(U1, G);
  PERFORM rehearsal._t('T8 an expired offer is rejected', v->>'status' = 'rejected' AND v->>'offer_status' = 'expired', v::text);
  PERFORM rehearsal._t('T8 without a round: it was not blocking the retry cron',
    rehearsal.last_log(G)->>'next_round' = 'not_needed' AND rehearsal.offer(G, D3) IS NULL
    AND (SELECT dispatch_round FROM public.rides WHERE id = G) = 1, rehearsal.last_log(G)::text);
  v := stub.reject_as(U1, G3);
  PERFORM rehearsal._t('T8 a pending offer past its expiry is rejected, without a round',
    v->>'status' = 'rejected' AND v->>'offer_status' = 'pending' AND (rehearsal.offer(G3, D1)).status = 'rejected'
    AND rehearsal.last_log(G3)->>'next_round' = 'not_needed' AND rehearsal.offer(G3, D3) IS NULL, v::text);

  -- Past the cooldown: the expired offer nobody refused is re-armed (control), the refused one is not.
  PERFORM stub.set_candidates(ARRAY['D1']);
  UPDATE public.ride_offers SET expires_at = now() - interval '300 seconds' WHERE ride_id IN (G, G2);
  PERFORM public.dispatch_ride(G);
  PERFORM public.dispatch_ride(G2);
  PERFORM rehearsal._t('T8 control: an expired offer nobody refused is re-armed', (rehearsal.offer(G2, D1)).status = 'pending');
  PERFORM rehearsal._t('T8 the refused one is not', (rehearsal.offer(G, D1)).status = 'rejected');
END $t8$;

-- Nothing to refuse, and rides that are not looking ------------------------------------------------
DO $t9$
DECLARE
  H  uuid := '30000000-0000-0000-0000-000000000009';
  I  uuid := '30000000-0000-0000-0000-000000000010';
  J  uuid := '30000000-0000-0000-0000-000000000011';
  J2 uuid := '30000000-0000-0000-0000-000000000012';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  U2 uuid := '00000000-0000-0000-0000-0000000000d2';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  v  jsonb;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D3']);
  INSERT INTO public.rides (id, customer_id, status, driver_id, created_at, pickup_location, dispatch_round,
                            is_scheduled, scheduled_at) VALUES
    (H,  '00000000-0000-0000-0000-0000000000a1', 'accepted', D2, now() - interval '200 seconds',
     ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 1, false, NULL),
    (I,  '00000000-0000-0000-0000-0000000000a1', 'canceled', NULL, now() - interval '200 seconds',
     ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 1, false, NULL),
    (J,  '00000000-0000-0000-0000-0000000000a2', 'searching', NULL, now() - interval '200 seconds',
     ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 1, true, now() + interval '1 hour'),
    (J2, '00000000-0000-0000-0000-0000000000a2', 'searching', NULL, now() - interval '200 seconds',
     ST_SetSRID(ST_MakePoint(-82.3666, 23.1357), 4326)::geography, 0, false, NULL);
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, expires_at) VALUES
    (H, D1, 'superseded', now() + interval '30 seconds'),
    (H, D2, 'accepted', now() + interval '30 seconds'),
    (I, D1, 'pending', now() + interval '30 seconds'),
    (J, D1, 'pending', now() + interval '30 seconds'),
    (J2, D1, 'pending', now() + interval '30 seconds');

  v := stub.reject_as(U1, H);
  PERFORM rehearsal._t('T9 a superseded offer answers not_open', v->>'status' = 'not_open' AND v->>'offer_status' = 'superseded', v::text);
  v := stub.reject_as(U2, H);
  PERFORM rehearsal._t('T9 an accepted offer answers not_open', v->>'status' = 'not_open' AND v->>'offer_status' = 'accepted', v::text);
  PERFORM rehearsal._t('T9 and both stay as they were',
    (rehearsal.offer(H, D1)).status = 'superseded' AND (rehearsal.offer(H, D2)).status = 'accepted');

  v := stub.reject_as(U1, I);
  PERFORM rehearsal._t('T10 an offer of a canceled ride is rejected without a round',
    v->>'status' = 'rejected' AND rehearsal.last_log(I)->>'next_round' = 'not_needed'
    AND (SELECT dispatch_round FROM public.rides WHERE id = I) = 1, v::text);
  v := stub.reject_as(U1, J);
  PERFORM rehearsal._t('T10 a ride scheduled for later gets no round',
    v->>'status' = 'rejected' AND rehearsal.last_log(J)->>'next_round' = 'not_needed' AND rehearsal.offer(J, D3) IS NULL, v::text);
  v := stub.reject_as(U1, J2);
  PERFORM rehearsal._t('T10 a ride never dispatched gets no round (as the retry cron)',
    v->>'status' = 'rejected' AND rehearsal.last_log(J2)->>'next_round' = 'not_needed' AND rehearsal.offer(J2, D3) IS NULL, v::text);
END $t9$;

-- An answer that changes nothing takes no lock on someone else's ride --------------------------------
DO $t9b$
DECLARE
  H  uuid := '30000000-0000-0000-0000-000000000009';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  v  jsonb;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  v := stub.reject_as(U1, H);
  PERFORM rehearsal._t('T9b not_open again', v->>'status' = 'not_open', v::text);
  -- A row this transaction locked FOR UPDATE carries its xid in xmax.
  PERFORM rehearsal._t('T9b the ride was not locked',
    (SELECT xmax::text FROM public.rides WHERE id = H) <> pg_current_xact_id()::xid::text);
END $t9b$;

-- A dispatch that fails keeps the rejection ------------------------------------------------------
DO $t11$
DECLARE
  K  uuid := '30000000-0000-0000-0000-000000000013';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  v  jsonb;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D1']);
  PERFORM stub.new_ride(K, 90);
  PERFORM stub.set_candidates(ARRAY['D1', 'D3']);
  PERFORM set_config('rehearsal.fbd_fail', '1', true);
  v := stub.reject_as(U1, K);
  PERFORM set_config('rehearsal.fbd_fail', '', true);
  PERFORM rehearsal._t('T11 the refusal stands', v->>'status' = 'rejected' AND (rehearsal.offer(K, D1)).status = 'rejected', v::text);
  PERFORM rehearsal._t('T11 the log says failed', rehearsal.last_log(K)->>'next_round' = 'failed', rehearsal.last_log(K)::text);
  PERFORM rehearsal._t('T11 the error is in the call''s row',
    rehearsal.last_log(K)->>'outcome' = 'rejected'
    AND rehearsal.last_log(K)->>'dispatch_error' LIKE '%find_best_drivers failed%'
    AND rehearsal.last_log(K)->>'dispatch_sqlstate' IS NOT NULL, rehearsal.last_log(K)::text);
  -- One call, one row: the rollout query (outcome x next_round) counts calls.
  PERFORM rehearsal._t('T11 one row for the one call',
    (SELECT count(*) FROM public.rpc_attempt_log WHERE rpc_name = 'reject_ride_offer' AND target_id = K) = 1,
    (SELECT string_agg(outcome || ' ' || coalesce(metadata::text, ''), '; ') FROM public.rpc_attempt_log WHERE target_id = K));
  PERFORM rehearsal._t('T11 the rollout query counts it once as rejected/failed',
    (SELECT string_agg(outcome || '/' || coalesce(nr, '-') || '=' || n, ',')
       FROM (SELECT outcome, metadata->>'next_round' AS nr, count(*) AS n FROM public.rpc_attempt_log
              WHERE rpc_name = 'reject_ride_offer' AND target_id = K GROUP BY 1, 2) q) = 'rejected/failed=1');
  PERFORM rehearsal._t('T11 the round is left to the retry cron', (SELECT dispatch_round FROM public.rides WHERE id = K) = 1);
END $t11$;

-- "Sube tu oferta" (00708) still re-offers a refused ride, on purpose -------------------------------
DO $t12$
DECLARE
  L  uuid := '30000000-0000-0000-0000-000000000014';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  U2 uuid := '00000000-0000-0000-0000-0000000000d2';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  v  jsonb;
  n  int;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D1', 'D2']);
  PERFORM stub.new_ride(L, 90);
  PERFORM stub.reject_as(U1, L);
  PERFORM stub.reject_as(U2, L);
  SELECT count(*) INTO n FROM stub.push WHERE ride_id = L AND kind = 'driver_offer';
  -- The offer step of raise_ride_fare, as 00708 writes it.
  UPDATE public.ride_offers
     SET status = 'expired', expires_at = now() - make_interval(secs => 120 + 1)
   WHERE ride_id = L AND status IN ('pending', 'expired', 'rejected');
  v := public.dispatch_ride(L);
  PERFORM rehearsal._t('T12 a raise re-arms the refused offers', (v->>'offers_created')::int = 2, v::text);
  PERFORM rehearsal._t('T12 D1 and D2 are pending again',
    (rehearsal.offer(L, D1)).status = 'pending' AND (rehearsal.offer(L, D2)).status = 'pending');
  PERFORM rehearsal._t('T12 and are rung again',
    (SELECT count(*) FROM stub.push WHERE ride_id = L AND kind = 'driver_offer') = n + 2);
END $t12$;

-- A refusal that arrives after a re-arm leaves the new offer alone ---------------------------------
DO $t13$
DECLARE
  M  uuid := '30000000-0000-0000-0000-000000000015';
  N  uuid := '30000000-0000-0000-0000-000000000016';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  v  jsonb;
  seen timestamptz;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D1']);
  PERFORM stub.new_ride(M, 90);
  -- The card shows the first offer, with this expiry.
  UPDATE public.ride_offers SET expires_at = now() + interval '20 seconds' WHERE ride_id = M;
  seen := (rehearsal.offer(M, D1)).expires_at;
  -- A raise re-arms D1's offer before the refusal arrives (00708's offer step and dispatch_ride).
  UPDATE public.ride_offers SET status = 'expired', expires_at = now() - interval '121 seconds' WHERE ride_id = M;
  PERFORM public.dispatch_ride(M);
  PERFORM rehearsal._t('T13 setup: D1 was re-armed with a new expiry',
    (rehearsal.offer(M, D1)).status = 'pending' AND (rehearsal.offer(M, D1)).expires_at <> seen);

  v := stub.reject_as(U1, M, seen);
  PERFORM rehearsal._t('T13 the late refusal answers offer_changed', v->>'status' = 'offer_changed', v::text);
  PERFORM rehearsal._t('T13 and the re-armed offer stays pending', (rehearsal.offer(M, D1)).status = 'pending');
  PERFORM rehearsal._t('T13 the log keeps both expiries',
    (rehearsal.last_log(M)->>'seen_expires_at')::timestamptz = seen
    AND (rehearsal.last_log(M)->>'offer_expires_at')::timestamptz = (rehearsal.offer(M, D1)).expires_at,
    rehearsal.last_log(M)::text);
  -- Refusing the new card works.
  v := stub.reject_as(U1, M);
  PERFORM rehearsal._t('T13 refusing the offer on screen works', v->>'status' = 'rejected', v::text);

  -- A tap repeated on that card after the offer was re-armed again (00708 re-arms a rejected offer
  -- on purpose): the repeated call carries the card's expiry (cross-review R1), so it answers
  -- offer_changed and the newer offer stays pending.
  seen := (rehearsal.offer(M, D1)).expires_at;
  UPDATE public.ride_offers SET status = 'pending', responded_at = NULL, expires_at = now() + interval '45 seconds'
   WHERE ride_id = M AND driver_profile_id = D1;
  v := stub.reject_as(U1, M, seen);
  PERFORM rehearsal._t('T13 a repeated tap after a second re-arm answers offer_changed', v->>'status' = 'offer_changed', v::text);
  PERFORM rehearsal._t('T13 and the second re-armed offer stays pending', (rehearsal.offer(M, D1)).status = 'pending');

  -- Without the expiry (an unknown card), the refusal applies to whatever offer is open.
  PERFORM stub.new_ride(N, 90);
  v := stub.reject_as(U1, N, NULL);
  PERFORM rehearsal._t('T14 a refusal without an expiry still works', v->>'status' = 'rejected', v::text);
END $t13$;

-- The expiry the app sends back may lose its microseconds: within 1 ms it is the same offer ---------
DO $t15$
DECLARE
  P  uuid := '30000000-0000-0000-0000-000000000017';
  U1 uuid := '00000000-0000-0000-0000-0000000000d1';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  v  jsonb;
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  PERFORM stub.set_candidates(ARRAY['D1']);
  PERFORM stub.new_ride(P, 90);
  UPDATE public.ride_offers SET expires_at = date_trunc('second', now()) + interval '30.123456 seconds' WHERE ride_id = P;
  v := stub.reject_as(U1, P, date_trunc('milliseconds', (rehearsal.offer(P, D1)).expires_at));
  PERFORM rehearsal._t('T15 an expiry rounded to the millisecond is the same offer', v->>'status' = 'rejected', v::text);
END $t15$;

-- Races (several sessions, run.sh) -----------------------------------------------------------------
DO $r$
DECLARE
  RA uuid := '40000000-0000-0000-0000-0000000000a1';
  RB uuid := '40000000-0000-0000-0000-0000000000b1';
  RX uuid := '40000000-0000-0000-0000-0000000000c1';
  RY uuid := '40000000-0000-0000-0000-0000000000c2';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
BEGIN
  IF to_regprocedure('public.reject_ride_offer(uuid,timestamptz)') IS NULL THEN RETURN; END IF;
  -- R1: D1 refuses while D2's accept holds the ride; the accept wins and the refusal sees it.
  PERFORM rehearsal._t('R1 the race ran', EXISTS (SELECT 1 FROM public.rides WHERE id = RA));
  PERFORM rehearsal._t('R1 the refusal that waited answers not_open (superseded)',
    EXISTS (SELECT 1 FROM public.rpc_attempt_log WHERE rpc_name = 'reject_ride_offer' AND target_id = RA
             AND outcome = 'not_open' AND metadata->>'offer_status' = 'superseded'),
    (SELECT string_agg(outcome || ' ' || coalesce(metadata::text, ''), '; ') FROM public.rpc_attempt_log WHERE target_id = RA));
  PERFORM rehearsal._t('R1 the accept is untouched',
    (rehearsal.offer(RA, D1)).status = 'superseded' AND (rehearsal.offer(RA, D2)).status = 'accepted');
  -- R2: D1 and D2 refuse the last two open offers at the same time: one round, not none and not two.
  PERFORM rehearsal._t('R2 the race ran', EXISTS (SELECT 1 FROM public.rides WHERE id = RB));
  PERFORM rehearsal._t('R2 both refusals stand',
    (rehearsal.offer(RB, D1)).status = 'rejected' AND (rehearsal.offer(RB, D2)).status = 'rejected');
  PERFORM rehearsal._t('R2 one refusal ran the round, the other did not',
    (SELECT string_agg(metadata->>'next_round', ',' ORDER BY metadata->>'next_round') FROM public.rpc_attempt_log
      WHERE rpc_name = 'reject_ride_offer' AND target_id = RB AND outcome = 'rejected') = 'not_needed,offered',
    (SELECT string_agg(outcome || ' ' || coalesce(metadata::text, ''), '; ') FROM public.rpc_attempt_log WHERE target_id = RB));
  PERFORM rehearsal._t('R2 exactly one new round', (SELECT dispatch_round FROM public.rides WHERE id = RB) = 2);
  PERFORM rehearsal._t('R2 D3 got the offer', (rehearsal.offer(RB, D3)).status = 'pending');
  -- R3: D1 refuses ride X while D2 accepts ride Y, where D1 also had an offer. The round of X needs
  -- D2's driver_profiles row (the accept holds it) while the accept needs D1's (the refusal holds it).
  -- The round gives up on the lock; the accept goes through.
  PERFORM rehearsal._t('R3 the race ran', EXISTS (SELECT 1 FROM public.rides WHERE id = RY));
  PERFORM rehearsal._t('R3 the accept went through',
    (SELECT status::text || ' ' || coalesce(driver_id::text, '-') FROM public.rides WHERE id = RY) = 'accepted ' || D2
    AND (rehearsal.offer(RY, D1)).status = 'superseded',
    (SELECT status::text || ' ' || coalesce(driver_id::text, '-') FROM public.rides WHERE id = RY));
  PERFORM rehearsal._t('R3 the refusal stands', (rehearsal.offer(RX, D1)).status = 'rejected');
  PERFORM rehearsal._t('R3 its round gave up on the lock and is left to the retry cron',
    rehearsal.last_log(RX)->>'next_round' = 'failed'
    AND rehearsal.last_log(RX)->>'dispatch_sqlstate' = '55P03'
    AND (SELECT count(*) FROM public.rpc_attempt_log WHERE rpc_name = 'reject_ride_offer' AND target_id = RX) = 1,
    (SELECT string_agg(outcome || ' ' || coalesce(metadata::text, ''), '; ') FROM public.rpc_attempt_log WHERE target_id = RX));
END $r$;
