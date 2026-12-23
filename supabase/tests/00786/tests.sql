-- Checks of the rehearsal of 00786. Each one that does not hold inserts a row into
-- rehearsal._t_fail. Every block runs as service_role (the only caller) and catches its own
-- error, so a missing function (run.sh none) records a FAIL instead of stopping the file.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
GRANT EXECUTE ON FUNCTION rehearsal.t(text, boolean, text) TO PUBLIC;

-- A code row as the sender leaves it. tracked = issued by an allowance-aware sender.
CREATE FUNCTION rehearsal.seed(p_phone text, p_code text, p_created_ago interval, p_tracked boolean,
                               p_attempts integer DEFAULT 1, p_ttl interval DEFAULT interval '10 minutes')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  EXECUTE format('INSERT INTO public.otp_codes (phone, code, created_at, expires_at, attempts) VALUES (%L, %L, %L, %L, %s) RETURNING id',
    p_phone, p_code, now() - p_created_ago, now() - p_created_ago + p_ttl, p_attempts) INTO v_id;
  IF p_tracked THEN
    EXECUTE format('UPDATE public.otp_codes SET dispatch_tracked = true, last_dispatch_at = created_at WHERE id = %L', v_id);
  END IF;
  RETURN v_id;
END $$;
GRANT EXECUTE ON FUNCTION rehearsal.seed(text, text, interval, boolean, integer, interval) TO PUBLIC;

-- T1 issuance: a tracked row, ten minutes, the previous active code expired atomically.
DO $t$
DECLARE r jsonb; v_old uuid; v_new uuid;
BEGIN
  SET LOCAL ROLE service_role;
  v_old := rehearsal.seed('+5358880101', '111111', interval '2 minutes', true);
  r := public.sms_otp_issue('+5358880101', '004219', 600, false, gen_random_uuid());
  v_new := (r->>'id')::uuid;
  PERFORM rehearsal.t('T1a issue returns the new row', v_new IS NOT NULL AND v_new <> v_old);
  PERFORM rehearsal.t('T1b the new row is tracked, dispatched now and keeps the leading zeros',
    (SELECT dispatch_tracked AND last_dispatch_at = now() AND code = '004219' AND expires_at = now() + interval '600 seconds'
       FROM public.otp_codes WHERE id = v_new));
  PERFORM rehearsal.t('T1c without expire_previous the older code keeps its expiry',
    (SELECT expires_at > now() FROM public.otp_codes WHERE id = v_old));
  r := public.sms_otp_issue('+5358880101', '815302', 600, true, gen_random_uuid());
  PERFORM rehearsal.t('T1d with expire_previous every older active code stops now',
    (SELECT count(*) = 0 FROM public.otp_codes WHERE phone = '+5358880101' AND id <> (r->>'id')::uuid AND expires_at > now())
    AND (r->>'expired_previous')::int = 2);
  PERFORM rehearsal.t('T1e verify_cuba_otp checks the newest code', (public.verify_cuba_otp('+5358880101', '815302')->>'ok')::boolean);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T1 issuance', false, SQLERRM);
END $t$;

-- T2 manual claim: one winner, the code only to it, ten minutes from the dispatch.
DO $t$
DECLARE r jsonb; r2 jsonb; v_id uuid;
BEGIN
  SET LOCAL ROLE service_role;
  v_id := rehearsal.seed('+5358880102', '004219', interval '1 minute', true);
  r := public.sms_otp_claim_repeat(v_id, '+5358880102', 'manual', 'digits', NULL, NULL, NULL, 600, false);
  PERFORM rehearsal.t('T2a the first claim wins with the stored code', r->>'status' = 'claimed' AND r->>'code' = '004219', r::text);
  PERFORM rehearsal.t('T2b the claim moves expiry and dispatch, leaves attempts',
    (SELECT expires_at = now() + interval '600 seconds' AND last_dispatch_at = now() AND attempts = 1
            AND repeat_reason = 'manual' AND repeat_target = 'digits' AND repeat_outcome = 'pending'
            AND attempted_providers = ARRAY['digits']
       FROM public.otp_codes WHERE id = v_id));
  r2 := public.sms_otp_claim_repeat(v_id, '+5358880102', 'manual', 'd7', NULL, NULL, NULL, 600, false);
  PERFORM rehearsal.t('T2c a second claim is spent and returns no code', r2->>'status' = 'spent' AND NOT r2 ? 'code', r2::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T2 manual claim', false, SQLERRM);
END $t$;

-- T3 every refusal writes nothing and returns no code.
DO $t$
DECLARE v_id uuid; r jsonb; v_case text; v_expect text; v_phone text;
BEGIN
  SET LOCAL ROLE service_role;
  FOR v_case, v_expect IN VALUES ('verified', 'verified'), ('expired', 'expired'), ('attempts', 'attempts'),
      ('too_old', 'too_old'), ('untracked', 'untracked'), ('superseded', 'superseded'), ('tie', 'superseded'),
      ('changed', 'changed'), ('paused', 'paused'), ('wrong_phone', 'gone') LOOP
    v_phone := '+53588802' || lpad((10 + length(v_case))::text, 2, '0') || substr(md5(v_case), 1, 1);
    v_phone := '+5358' || lpad((abs(hashtext(v_case)) % 1000000)::text, 6, '0');
    v_id := rehearsal.seed(v_phone, '123456', CASE WHEN v_case = 'too_old' THEN interval '21 minutes' ELSE interval '1 minute' END,
                           v_case <> 'untracked', CASE WHEN v_case = 'attempts' THEN 4 ELSE 1 END,
                           CASE WHEN v_case = 'too_old' THEN interval '30 minutes' ELSE interval '10 minutes' END);
    IF v_case = 'verified' THEN UPDATE public.otp_codes SET verified_at = now() WHERE id = v_id; END IF;
    IF v_case = 'expired' THEN UPDATE public.otp_codes SET expires_at = now() WHERE id = v_id; END IF;
    IF v_case = 'superseded' THEN PERFORM rehearsal.seed(v_phone, '222222', interval '0 seconds', true); END IF;
    IF v_case = 'tie' THEN
      INSERT INTO public.otp_codes (phone, code, created_at, expires_at)
      SELECT phone, '333333', created_at, expires_at FROM public.otp_codes WHERE id = v_id;
    END IF;
    IF v_case = 'paused' THEN INSERT INTO public.platform_config VALUES ('sms_otp_paused', '"true"'::jsonb); END IF;
    r := public.sms_otp_claim_repeat(v_id, CASE WHEN v_case = 'wrong_phone' THEN '+5358889999' ELSE v_phone END,
                                     'manual', 'digits', CASE WHEN v_case = 'changed' THEN now() - interval '1 hour' END,
                                     NULL, NULL, 600, false);
    PERFORM rehearsal.t('T3 ' || v_case || ' is refused as ' || v_expect, r->>'status' = v_expect AND NOT r ? 'code', r::text);
    PERFORM rehearsal.t('T3 ' || v_case || ' spends nothing',
      (SELECT repeat_claimed_at IS NULL FROM public.otp_codes WHERE id = v_id));
    DELETE FROM public.platform_config WHERE key = 'sms_otp_paused';
  END LOOP;
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T3 refusals', false, SQLERRM);
END $t$;

-- T4 automatic recovery after a D7 failure: trusted link, eligible status, nothing delivered,
-- an unused target, Digits only; a check-only call writes nothing.
DO $t$
DECLARE v_id uuid; r jsonb; s jsonb;
BEGIN
  SET LOCAL ROLE service_role;
  v_id := rehearsal.seed('+5358880142', '004219', interval '10 seconds', true);
  r := public.sms_otp_claim_repeat(v_id, '+5358880142', 'd7_failure', 'digits', NULL, 'd1', ARRAY['insufficient_credit'], 600, false);
  PERFORM rehearsal.t('T4a a failure with no linked D7 attempt is not_linked', r->>'status' = 'not_linked', r::text);
  s := public.sms_delivery_record_send('d7', 'd1', '+5358880142', 'TriciGo', 'otp', v_id, 'first', NULL, '{}'::jsonb);
  PERFORM rehearsal.t('T4b the sender links its accepted attempt', s->>'result' = 'inserted' AND (s->>'otp_id')::uuid = v_id, s::text);
  s := public.sms_delivery_merge_d7_receipt('d1', 'un_delivered', '5358880142', NULL, NULL, NULL, '{"status":"un_delivered"}');
  r := public.sms_otp_claim_repeat(v_id, '+5358880142', 'd7_failure', 'digits', NULL, 'd1', ARRAY['insufficient_credit'], 600, false);
  PERFORM rehearsal.t('T4c un_delivered is not eligible while only insufficient_credit is switched on', r->>'status' = 'not_eligible', r::text);
  UPDATE public.sms_deliveries SET status = 'insufficient_credit' WHERE request_id = 'd1';
  r := public.sms_otp_claim_repeat(v_id, '+5358880142', 'd7_failure', 'digits', NULL, 'd1', ARRAY['insufficient_credit'], 600, true);
  PERFORM rehearsal.t('T4d check-only says eligible and writes nothing',
    r->>'status' = 'eligible' AND (SELECT repeat_claimed_at IS NULL FROM public.otp_codes WHERE id = v_id), r::text);
  r := public.sms_otp_claim_repeat(v_id, '+5358880142', 'd7_failure', 'digits', NULL, 'd1', ARRAY['insufficient_credit', 'spam_content'], 600, false);
  PERFORM rehearsal.t('T4e the eligible failure claims and returns the code',
    r->>'status' = 'claimed' AND r->>'code' = '004219'
    AND (SELECT expires_at = now() + interval '600 seconds' AND attempts = 1 FROM public.otp_codes WHERE id = v_id), r::text);
  -- spam_content is never eligible even when a caller lists it.
  v_id := rehearsal.seed('+5358880143', '004219', interval '10 seconds', true);
  PERFORM public.sms_delivery_record_send('d7', 'd2', '+5358880143', NULL, 'otp', v_id, 'first', NULL, '{}');
  PERFORM public.sms_delivery_merge_d7_receipt('d2', 'spam_content', NULL, NULL, NULL, NULL, '{}');
  r := public.sms_otp_claim_repeat(v_id, '+5358880143', 'd7_failure', 'digits', NULL, 'd2', ARRAY['spam_content'], 600, false);
  PERFORM rehearsal.t('T4f spam_content never recovers', r->>'status' = 'not_eligible', r::text);
  -- A delivered attempt suppresses recovery.
  v_id := rehearsal.seed('+5358880144', '004219', interval '10 seconds', true);
  PERFORM public.sms_delivery_record_send('d7', 'd3', '+5358880144', NULL, 'otp', v_id, 'first', NULL, '{}');
  PERFORM public.sms_delivery_record_send('d7', 'd3b', '+5358880144', NULL, 'otp', v_id, 'first', NULL, '{}');
  PERFORM public.sms_delivery_merge_d7_receipt('d3', 'insufficient_credit', NULL, NULL, NULL, NULL, '{}');
  PERFORM public.sms_delivery_merge_d7_receipt('d3b', 'delivered', NULL, NULL, NULL, NULL, '{}');
  r := public.sms_otp_claim_repeat(v_id, '+5358880144', 'd7_failure', 'digits', NULL, 'd3', ARRAY['insufficient_credit'], 600, false);
  PERFORM rehearsal.t('T4g a delivered linked attempt suppresses recovery', r->>'status' = 'delivered', r::text);
  -- Digits already carried the code: target used.
  v_id := rehearsal.seed('+5358880145', '004219', interval '10 seconds', true);
  PERFORM public.sms_delivery_record_send('d7', 'd4', '+5358880145', NULL, 'otp', v_id, 'first', NULL, '{}');
  PERFORM public.sms_delivery_record_send('digits', 'g4', '+5358880145', NULL, 'otp', v_id, 'first', 'tg-x', '{}');
  PERFORM public.sms_delivery_merge_d7_receipt('d4', 'insufficient_credit', NULL, NULL, NULL, NULL, '{}');
  r := public.sms_otp_claim_repeat(v_id, '+5358880145', 'd7_failure', 'digits', NULL, 'd4', ARRAY['insufficient_credit'], 600, false);
  PERFORM rehearsal.t('T4h a target that already carried the code is not used again', r->>'status' = 'target_used', r::text);
  BEGIN
    PERFORM public.sms_otp_claim_repeat(v_id, '+5358880145', 'd7_failure', 'd7', NULL, 'd4', ARRAY['insufficient_credit'], 600, false);
    PERFORM rehearsal.t('T4i a D7 failure never recovers through D7', false);
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T4 automatic recovery', false, SQLERRM);
END $t$;

-- T5 the first send's fallback spends the same allowance, once.
DO $t$
DECLARE v_id uuid; r jsonb;
BEGIN
  SET LOCAL ROLE service_role;
  v_id := rehearsal.seed('+5358880150', '004219', interval '0 seconds', true);
  r := public.sms_otp_claim_fallback(v_id, '+5358880150', 'digits');
  PERFORM rehearsal.t('T5a the fallback claims', r->>'status' = 'claimed', r::text);
  r := public.sms_otp_claim_fallback(v_id, '+5358880150', 'digits');
  PERFORM rehearsal.t('T5b a second fallback is spent', r->>'status' = 'spent', r::text);
  r := public.sms_otp_claim_repeat(v_id, '+5358880150', 'manual', 'digits', NULL, NULL, NULL, 600, false);
  PERFORM rehearsal.t('T5c a manual repeat after the fallback is spent', r->>'status' = 'spent', r::text);
  v_id := rehearsal.seed('+5358880151', '004219', interval '0 seconds', false);
  r := public.sms_otp_claim_fallback(v_id, '+5358880151', 'digits');
  PERFORM rehearsal.t('T5d a legacy row never takes a claim', r->>'status' = 'untracked', r::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T5 fallback claim', false, SQLERRM);
END $t$;

-- T6 finishing: only the owner of the claim, only a definite rejection restores, never unspends.
DO $t$
DECLARE v_id uuid; r jsonb; f jsonb; v_prev timestamptz;
BEGIN
  SET LOCAL ROLE service_role;
  v_id := rehearsal.seed('+5358880160', '004219', interval '1 minute', true);
  v_prev := (SELECT expires_at FROM public.otp_codes WHERE id = v_id);
  r := public.sms_otp_claim_repeat(v_id, '+5358880160', 'manual', 'digits', NULL, NULL, NULL, 600, false);
  f := public.sms_otp_finish_repeat(v_id, now() - interval '1 second', 'rejected', v_prev, NULL);
  PERFORM rehearsal.t('T6a another claim time is not the owner', f->>'status' = 'not_owner', f::text);
  f := public.sms_otp_finish_repeat(v_id, (r->>'claimed_at')::timestamptz, 'rejected',
                                    (r->>'previous_expires_at')::timestamptz, (r->>'previous_dispatch_at')::timestamptz);
  PERFORM rehearsal.t('T6b a definite rejection restores the expiry and keeps the claim spent',
    (f->>'restored')::boolean AND (SELECT expires_at = v_prev AND repeat_claimed_at IS NOT NULL AND repeat_outcome = 'rejected'
                                     FROM public.otp_codes WHERE id = v_id), f::text);
  v_id := rehearsal.seed('+5358880161', '004219', interval '1 minute', true);
  r := public.sms_otp_claim_repeat(v_id, '+5358880161', 'manual', 'digits', NULL, NULL, NULL, 600, false);
  f := public.sms_otp_finish_repeat(v_id, (r->>'claimed_at')::timestamptz, 'ambiguous',
                                    (r->>'previous_expires_at')::timestamptz, (r->>'previous_dispatch_at')::timestamptz);
  PERFORM rehearsal.t('T6c an ambiguous outcome keeps the new expiry',
    NOT (f->>'restored')::boolean AND (SELECT expires_at = now() + interval '600 seconds' FROM public.otp_codes WHERE id = v_id));
  -- T6d cross-review R3: claim of O, substitute issuance N, late rejected finish of O,
  -- verification of N. O must not come back: not restored, still expired, and its code rejected.
  v_id := rehearsal.seed('+5358880162', '004219', interval '1 minute', true);
  r := public.sms_otp_claim_repeat(v_id, '+5358880162', 'manual', 'digits', NULL, NULL, NULL, 600, false);
  PERFORM public.sms_otp_issue('+5358880162', '815302', 600, true, gen_random_uuid());
  f := public.sms_otp_finish_repeat(v_id, (r->>'claimed_at')::timestamptz, 'rejected',
                                    (r->>'previous_expires_at')::timestamptz, (r->>'previous_dispatch_at')::timestamptz);
  PERFORM rehearsal.t('T6d a late rejected finish after a substitute issuance restores nothing',
    NOT coalesce((f->>'restored')::boolean, true)
    AND (SELECT expires_at <= now() FROM public.otp_codes WHERE id = v_id), f::text);
  f := public.verify_cuba_otp('+5358880162', '815302');
  PERFORM rehearsal.t('T6d the substitute code verifies', (f->>'ok')::boolean, f::text);
  f := public.verify_cuba_otp('+5358880162', '004219');
  PERFORM rehearsal.t('T6d after the substitute is verified the old code stays invalid',
    NOT coalesce((f->>'ok')::boolean, false), f::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T6 finish', false, SQLERRM);
END $t$;

-- T7 the senders' merge: insert, duplicate, provider conflict, receipt first then bind once.
DO $t$
DECLARE v_id uuid; v_other uuid; s jsonb;
BEGIN
  SET LOCAL ROLE service_role;
  v_id := rehearsal.seed('+5358880170', '004219', interval '0 seconds', true);
  v_other := rehearsal.seed('+5358880171', '999999', interval '0 seconds', true);
  s := public.sms_delivery_record_send('digits', 'g7', '+5358880170', NULL, 'otp', v_id, 'first', 'tg-00000000-0000-4000-8000-000000000002', '{"path":"/api/Otp/Send"}');
  PERFORM rehearsal.t('T7a insert keeps the reference and the link', s->>'result' = 'inserted'
    AND (SELECT digits_reference = 'tg-00000000-0000-4000-8000-000000000002' AND attempt_kind = 'first' AND status = 'sent'
           FROM public.sms_deliveries WHERE request_id = 'g7'), s::text);
  s := public.sms_delivery_record_send('digits', 'g7', '+5358880170', NULL, 'otp', v_id, 'first', NULL, '{}');
  PERFORM rehearsal.t('T7b the same send again is a duplicate', s->>'result' = 'duplicate', s::text);
  s := public.sms_delivery_record_send('d7', 'g7', '+5358880170', NULL, 'otp', v_id, 'first', NULL, '{}');
  PERFORM rehearsal.t('T7c another provider with the same id is refused', s->>'result' = 'provider_conflict', s::text);
  s := public.sms_delivery_record_send('digits', 'g7', '+5358880171', NULL, 'otp', v_other, 'first', NULL, '{}');
  PERFORM rehearsal.t('T7d another code cannot take a linked row', s->>'result' = 'binding_conflict'
    AND (SELECT otp_id = v_id FROM public.sms_deliveries WHERE request_id = 'g7'), s::text);
  -- Receipt first: the failure is preserved and the sender binds it once.
  s := public.sms_delivery_merge_d7_receipt('d7x', 'insufficient_credit', '5358880170', NULL, NULL, NULL, '{"status":"insufficient_credit"}');
  PERFORM rehearsal.t('T7e an early receipt creates an unlinked row', s->>'result' = 'inserted' AND s->>'otp_id' IS NULL, s::text);
  s := public.sms_delivery_record_send('d7', 'd7x', '+5358880170', 'TriciGo', 'otp', v_id, 'fallback', NULL, '{}');
  PERFORM rehearsal.t('T7f the sender binds the early receipt and sees its failure',
    s->>'result' = 'bound' AND s->>'status' = 'insufficient_credit'
    AND (SELECT status = 'insufficient_credit' AND otp_id = v_id AND attempt_kind = 'fallback' FROM public.sms_deliveries WHERE request_id = 'd7x'), s::text);
  s := public.sms_delivery_record_send('d7', 'd7x', '+5358880170', 'TriciGo', 'otp', v_id, 'fallback', NULL, '{}');
  PERFORM rehearsal.t('T7g binding twice is a duplicate', s->>'result' = 'duplicate', s::text);
  PERFORM public.sms_delivery_merge_d7_receipt('d7y', 'sent', '5358889999', NULL, NULL, NULL, '{}');
  s := public.sms_delivery_record_send('d7', 'd7y', '+5358880170', NULL, 'otp', v_id, 'first', NULL, '{}');
  PERFORM rehearsal.t('T7h a receipt for another recipient is not bound', s->>'result' = 'recipient_mismatch'
    AND (SELECT otp_id IS NULL FROM public.sms_deliveries WHERE request_id = 'd7y'), s::text);
  s := public.sms_delivery_record_send('d7', 'plain-1', '+5358880170', NULL, 'ride_accepted', NULL, NULL, NULL, '{}');
  PERFORM rehearsal.t('T7i an ordinary send is recorded without a link', s->>'result' = 'inserted'
    AND (SELECT otp_id IS NULL AND attempt_kind IS NULL FROM public.sms_deliveries WHERE request_id = 'plain-1'), s::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T7 sender merge', false, SQLERRM);
END $t$;

-- T8 the D7 receipt merge: ranks, first delivered_at, no cross-provider writes.
DO $t$
DECLARE v_id uuid; m jsonb; v_first timestamptz;
BEGIN
  SET LOCAL ROLE service_role;
  v_id := rehearsal.seed('+5358880180', '004219', interval '0 seconds', true);
  PERFORM public.sms_delivery_record_send('d7', 'd8', '+5358880180', NULL, 'otp', v_id, 'first', NULL, '{}');
  m := public.sms_delivery_merge_d7_receipt('d8', 'queued', NULL, NULL, NULL, NULL, '{}');
  PERFORM rehearsal.t('T8a a lower rank keeps sent', m->>'result' = 'kept' AND m->>'status' = 'sent', m::text);
  m := public.sms_delivery_merge_d7_receipt('d8', 'delivered', NULL, NULL, 'm-1', NULL, '{"status":"delivered"}');
  PERFORM rehearsal.t('T8b delivered applies and returns the link', m->>'result' = 'applied' AND (m->>'otp_id')::uuid = v_id
    AND m->>'attempt_kind' = 'first', m::text);
  UPDATE public.sms_deliveries SET delivered_at = now() - interval '5 seconds' WHERE request_id = 'd8';
  v_first := (SELECT delivered_at FROM public.sms_deliveries WHERE request_id = 'd8');
  m := public.sms_delivery_merge_d7_receipt('d8', 'insufficient_credit', NULL, NULL, NULL, NULL, '{}');
  PERFORM rehearsal.t('T8c a failure after delivered is kept as delivered', m->>'status' = 'delivered', m::text);
  m := public.sms_delivery_merge_d7_receipt('d8', 'delivered', NULL, NULL, NULL, NULL, '{}');
  PERFORM rehearsal.t('T8d a duplicate delivered keeps the first delivered_at',
    (SELECT delivered_at = v_first AND receipt->>'status' = 'delivered' FROM public.sms_deliveries WHERE request_id = 'd8'));
  PERFORM public.sms_delivery_merge_d7_receipt('d9', 'un_delivered', NULL, NULL, NULL, NULL, '{}');
  m := public.sms_delivery_merge_d7_receipt('d9', 'insufficient_credit', NULL, NULL, NULL, NULL, '{}');
  PERFORM rehearsal.t('T8e the first terminal evidence stays on a tie', m->>'status' = 'un_delivered', m::text);
  PERFORM public.sms_delivery_record_send('digits', 'g1', '+5363555012', NULL, 'otp', NULL, NULL, 'tg-1', '{}');
  m := public.sms_delivery_merge_d7_receipt('g1', 'insufficient_credit', NULL, NULL, NULL, NULL, '{}');
  PERFORM rehearsal.t('T8f a D7 receipt naming a Digits row changes nothing', m->>'result' = 'provider_conflict'
    AND (SELECT status = 'sent' FROM public.sms_deliveries WHERE request_id = 'g1'), m::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T8 receipt merge', false, SQLERRM);
END $t$;

-- T9 the history survives the hourly OTP cleanup.
DO $t$
DECLARE v_id uuid;
BEGIN
  SET LOCAL ROLE service_role;
  v_id := rehearsal.seed('+5358880190', '004219', interval '3 hours', true, 1, interval '10 minutes');
  PERFORM public.sms_delivery_record_send('d7', 'd19', '+5358880190', NULL, 'otp', v_id, 'first', NULL, '{}');
  DELETE FROM public.otp_codes WHERE expires_at < now() - interval '2 hours';
  PERFORM rehearsal.t('T9 deleting the code keeps the delivery, unlinked',
    (SELECT otp_id IS NULL AND attempt_kind = 'first' FROM public.sms_deliveries WHERE request_id = 'd19'));
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T9 cleanup', false, SQLERRM);
END $t$;

-- T13 cross-review round 2 (R2): the caller chooses the id of a new code, so the function and
-- the EF's degraded insert can never both leave a consumable row.
DO $t$
DECLARE r jsonb; v_id uuid := gen_random_uuid(); v_dup boolean := false;
BEGIN
  SET LOCAL ROLE service_role;
  r := public.sms_otp_issue('+5358880201', '004219', 600, false, v_id);
  PERFORM rehearsal.t('T13a issue uses the id it is given', (r->>'id')::uuid = v_id, r::text);
  BEGIN
    INSERT INTO public.otp_codes (id, phone, code, expires_at) VALUES (v_id, '+5358880201', '004219', now() + interval '10 minutes');
  EXCEPTION WHEN unique_violation THEN v_dup := true;
  END;
  PERFORM rehearsal.t('T13b a direct insert with the same id fails on the key', v_dup);
  PERFORM rehearsal.t('T13c one row for that issuance', (SELECT count(*) = 1 FROM public.otp_codes WHERE phone = '+5358880201'));
  r := public.verify_cuba_otp('+5358880201', '004219');
  PERFORM rehearsal.t('T13d the code verifies once', (r->>'ok')::boolean, r::text);
  r := public.verify_cuba_otp('+5358880201', '004219');
  PERFORM rehearsal.t('T13e the same code does not verify a second time', NOT (r->>'ok')::boolean, r::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T13a-e issuance with a chosen id', false, SQLERRM);
END $t$;

-- T14 a late sms_otp_issue whose id the degraded insert already took fails and rolls back its
-- expire of the previous code.
DO $t$
DECLARE v_old uuid; v_id uuid := gen_random_uuid(); v_dup boolean := false;
BEGIN
  SET LOCAL ROLE service_role;
  v_old := rehearsal.seed('+5358880202', '111111', interval '2 minutes', true);
  INSERT INTO public.otp_codes (id, phone, code, expires_at) VALUES (v_id, '+5358880202', '815302', now() + interval '10 minutes');
  BEGIN
    PERFORM public.sms_otp_issue('+5358880202', '815302', 600, true, v_id);
  EXCEPTION WHEN unique_violation THEN v_dup := true;
  END;
  PERFORM rehearsal.t('T14a the late issue fails on the key', v_dup);
  PERFORM rehearsal.t('T14b its expire of the previous code rolled back',
    (SELECT expires_at > now() FROM public.otp_codes WHERE id = v_old));
  PERFORM rehearsal.t('T14c the degraded row stays untracked and single',
    (SELECT count(*) = 1 AND bool_and(NOT dispatch_tracked) FROM public.otp_codes WHERE id = v_id));
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T14 late issue after the degraded insert', false, SQLERRM);
END $t$;

-- T15 a degraded replacement as the EF does it (expire every other active code, then insert the
-- chosen id): after the replacement is verified, the old code stays invalid.
DO $t$
DECLARE r jsonb; v_old uuid; v_id uuid := gen_random_uuid();
BEGIN
  SET LOCAL ROLE service_role;
  v_old := rehearsal.seed('+5358880203', '004219', interval '2 minutes', true);
  UPDATE public.otp_codes SET expires_at = now()
   WHERE phone = '+5358880203' AND verified_at IS NULL AND expires_at > now() AND id <> v_id;
  INSERT INTO public.otp_codes (id, phone, code, expires_at, last_dispatch_at)
  VALUES (v_id, '+5358880203', '815302', now() + interval '10 minutes', now());
  r := public.verify_cuba_otp('+5358880203', '815302');
  PERFORM rehearsal.t('T15a the replacement verifies', (r->>'ok')::boolean, r::text);
  r := public.verify_cuba_otp('+5358880203', '004219');
  PERFORM rehearsal.t('T15b the old code does not verify after the replacement', NOT (r->>'ok')::boolean, r::text);
  -- The 00786 replacement through the function, with a chosen id, behaves the same.
  v_old := rehearsal.seed('+5358880204', '004219', interval '2 minutes', true);
  PERFORM public.sms_otp_issue('+5358880204', '815302', 600, true, gen_random_uuid());
  r := public.verify_cuba_otp('+5358880204', '815302');
  PERFORM rehearsal.t('T15c the function replacement verifies', (r->>'ok')::boolean, r::text);
  r := public.verify_cuba_otp('+5358880204', '004219');
  PERFORM rehearsal.t('T15d and the old code does not', NOT (r->>'ok')::boolean, r::text);
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.t('T15 replacement', false, SQLERRM);
END $t$;

-- T12 the three switches exist and are off; a value set before the migration is kept (the
-- scaffold sets none; run.sh N5 plants one).
DO $t$
BEGIN
  PERFORM rehearsal.t('T12 the switches are seeded off',
    (SELECT count(*) = 3 FROM public.platform_config
      WHERE key IN ('sms_otp_manual_resend_routing', 'sms_otp_d7_recovery', 'sms_otp_d7_recovery_all_failures')
        AND value = 'false'::jsonb));
END $t$;

-- T10 grants: no client EXECUTE, inherited PUBLIC included; service_role only.
DO $t$
DECLARE v_sig text; v_oid regprocedure;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.sms_otp_issue(text, text, integer, boolean, uuid)',
    'public.sms_otp_claim_repeat(uuid, text, text, text, timestamptz, text, text[], integer, boolean)',
    'public.sms_otp_claim_fallback(uuid, text, text)',
    'public.sms_otp_finish_repeat(uuid, timestamptz, text, timestamptz, timestamptz)',
    'public.sms_delivery_record_send(text, text, text, text, text, uuid, text, text, jsonb)',
    'public.sms_delivery_merge_d7_receipt(text, text, text, text, text, text, jsonb)'] LOOP
    v_oid := to_regprocedure(v_sig);
    PERFORM rehearsal.t('T10 ' || v_sig || ' exists', v_oid IS NOT NULL);
    CONTINUE WHEN v_oid IS NULL;
    PERFORM rehearsal.t('T10 ' || v_sig || ' closed to anon and authenticated',
      NOT has_function_privilege('anon', v_oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', v_oid, 'EXECUTE'));
    PERFORM rehearsal.t('T10 ' || v_sig || ' open to service_role', has_function_privilege('service_role', v_oid, 'EXECUTE'));
  END LOOP;
END $t$;
-- And a real call as authenticated is refused.
DO $t$
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM public.sms_otp_claim_repeat(gen_random_uuid(), '+5358880199', 'manual', 'digits', NULL, NULL, NULL, 600, false);
  PERFORM rehearsal.t('T11 authenticated cannot claim a code', false);
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
  WHEN undefined_function THEN PERFORM rehearsal.t('T11 authenticated cannot claim a code', false, 'function missing');
END $t$;
