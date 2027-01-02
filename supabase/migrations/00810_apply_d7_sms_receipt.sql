-- 00810: a D7 delivery receipt is stored once and in order (TG-152)
--
-- process-sms-dlr stored each receipt with separate requests: read the row, decide, write. #1958
-- reproduced four ways that goes wrong, and production shows two of them (read on 2026-12-23):
--   * 2026-12-04: 'delivered' and 'sent' 1 ms apart. Both read the row before either one wrote, and
--     the row ended as 'sent'.
--   * 2026-09-07: a 'sent' that came 306 s after 'delivered' replaced it. The handler keeps the
--     higher state since 00566, but it does not look at the error of its read and takes it for
--     "there is no row yet": the most likely cause.
-- The other two leave no trace: a repeated 'delivered' moved delivered_at, and a failed write of
-- last_event_at was acknowledged to D7 as if it had been stored.
--
-- A third kind of row blinded a watchdog. Two receipts arrived before _shared/d7.ts had recorded
-- the send (2026-11-26 and 2026-11-27), so the webhook created the row, without sent_at.
-- check_sms_delivery_rate (00566) takes the newest rows with ORDER BY sent_at DESC, where NULL goes
-- first: those two deliveries were "the newest" in every run since then, so the streak of failures
-- was always 0 and a route that stopped delivering would not have been reported.
--
-- WHAT IT DOES
--   A. sent_at gets a default, so a writer that does not name it cannot leave it empty. It covers
--      the webhook that is deployed today until the new one replaces it.
--   B. apply_d7_sms_receipt(request_id, status, receipt): one transaction that locks the row,
--      decides and writes, and says whether the row's status moved. _d7_receipt_rank is the scale.
--   C. Corrects the rows the old way left wrong: 2 and 2 in production on 2026-12-23.
--
-- WHAT DOES NOT CHANGE: the watchdogs (00556, 00566, 00710, 00712) keep their bodies and the credit
-- alert its rules. Sending, repeats and login codes are not touched, nor is the status of a Digits row.
-- With the same receipts the watchdogs read the same, with one exception: if D7 ever reported two
-- different failures of one message, the last one used to stay and now the first one does (W6 of the
-- rehearsal).
--
-- ORDER, not optional: this first, then process-sms-dlr. The deployed webhook does not know the function
-- and goes on as always; the new one stores receipts only with it and answers 500 while it is missing.
-- TO GO BACK: deploy the previous process-sms-dlr. Nothing here has to be undone for it to work, and
-- the functions must not be dropped while the new one is deployed.
--
-- Needs 00710 (the statuses insufficient_credit, not_reachable and spam_content).

SET lock_timeout = '5s';

-- ── A. sent_at has a default ──────────────────────────────────────────────────────────
-- The column still takes an explicit NULL, which would blind check_sms_delivery_rate again: no writer
-- sends one. It is not NOT NULL because then such a writer would lose the whole row instead.
ALTER TABLE public.sms_deliveries ALTER COLUMN sent_at SET DEFAULT now();

COMMENT ON COLUMN public.sms_deliveries.sent_at IS
  'When the provider accepted the message. When the receipt came before the send was recorded, the time of that receipt (00810). check_sms_delivery_rate orders by it with the empty ones first: never write NULL here.';
COMMENT ON COLUMN public.sms_deliveries.delivered_at IS
  'When the first delivered receipt arrived. A repeated receipt does not move it (00810).';

-- ── B. The scale and the function ─────────────────────────────────────────────────────
-- What can replace what: a receipt is stored only over a lower rank. With the same rank the first
-- one stays, so a repeated receipt does not move the status or the hour of delivery, and a failure
-- never follows a delivery. NULL: not a known status.
-- To add a status later: a new migration that extends the CHECK and writes this whole function again,
-- and _shared/d7-receipt.ts. The tests of process-sms-dlr compare the three, reading the newest
-- migration that defines each one. This file and its rehearsal stay with these 12.
CREATE OR REPLACE FUNCTION public._d7_receipt_rank(p_status text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_status IN ('queued', 'scheduled', 'unknown') THEN 0
    WHEN p_status = 'sent' THEN 1
    WHEN p_status IN ('un_delivered', 'expired', 'failed', 'rejected',
                      'insufficient_credit', 'not_reachable', 'spam_content') THEN 2
    WHEN p_status = 'delivered' THEN 3
  END;
$function$;

COMMENT ON FUNCTION public._d7_receipt_rank(text) IS
  '00810: rank of an sms_deliveries status. A D7 receipt is stored only over a lower rank. A status added to the CHECK of the table needs its rank here, or its receipts are stored as failed.';

-- SECURITY INVOKER on purpose: process-sms-dlr calls it as service_role, which can already write
-- the table. If a client were ever given EXECUTE, the RLS of sms_deliveries (no write policy)
-- would still stop it.
CREATE OR REPLACE FUNCTION public.apply_d7_sms_receipt(p_request_id text, p_status text, p_receipt jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rank       int  := public._d7_receipt_rank(p_status);
  v_recipient  text := NULLIF(p_receipt ->> 'recipient', '');
  v_originator text := NULLIF(p_receipt ->> 'originator', '');
  v_msg_id     text := NULLIF(p_receipt ->> 'msg_id', '');
  v_tag        text := NULLIF(p_receipt ->> 'tag', '');
  v_status     text;
  v_provider   text;
BEGIN
  IF COALESCE(p_request_id, '') = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'apply_d7_sms_receipt: no request id';
  END IF;
  IF v_rank IS NULL THEN
    -- The code the CHECK of the table gives: process-sms-dlr then stores a failure that this
    -- database does not know as 'failed', instead of losing it.
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'apply_d7_sms_receipt: status not accepted';
  END IF;

  -- Lock the row, or create it. From here to the commit no other receipt of this message can
  -- decide with what this one is about to change.
  LOOP
    SELECT d.status, d.provider INTO v_status, v_provider
      FROM public.sms_deliveries d
     WHERE d.request_id = p_request_id
       FOR UPDATE;
    EXIT WHEN FOUND;

    -- The receipt came before _shared/d7.ts recorded the send. That insert will find this row and
    -- leave it as it is (23505), so sent_at is set here, with the closest time known to the send. (A
    -- send whose record was lost looks the same from here.)
    INSERT INTO public.sms_deliveries
      (request_id, recipient, originator, msg_id, tag, provider, status,
       sent_at, delivered_at, last_event_at, raw_dlr)
    VALUES
      (p_request_id, COALESCE(v_recipient, ''), v_originator, v_msg_id, v_tag, 'd7', p_status,
       now(), CASE WHEN p_status = 'delivered' THEN now() END, now(), p_receipt)
    ON CONFLICT (request_id) DO NOTHING;
    IF FOUND THEN
      RETURN jsonb_build_object('changed', true, 'outcome', 'created', 'status', p_status);
    END IF;
    -- The send, or another receipt, created it in between: look again, now it is there.
  END LOOP;

  -- This webhook only speaks for D7.
  IF v_provider <> 'd7' THEN
    RETURN jsonb_build_object('changed', false, 'outcome', 'other_provider', 'status', v_status);
  END IF;

  -- A status with no place on the scale (one that a later migration added only to the CHECK) counts
  -- as the lowest: sent, a failure or a delivery is stored over it.
  IF v_rank > COALESCE(public._d7_receipt_rank(v_status), 0) THEN
    UPDATE public.sms_deliveries d
       SET status        = p_status,
           delivered_at  = CASE WHEN p_status = 'delivered' THEN COALESCE(d.delivered_at, now())
                                ELSE d.delivered_at END,
           last_event_at = GREATEST(d.last_event_at, now()),
           raw_dlr       = p_receipt,
           recipient     = COALESCE(NULLIF(d.recipient, ''), v_recipient, ''),
           originator    = COALESCE(d.originator, v_originator),
           msg_id        = COALESCE(d.msg_id, v_msg_id),
           tag           = COALESCE(d.tag, v_tag)
     WHERE d.request_id = p_request_id;
    RETURN jsonb_build_object('changed', true, 'outcome', 'advanced', 'status', p_status);
  END IF;

  -- Repeated or late: the row keeps its status, its hours and its raw receipt, and last_event_at says
  -- that something came. Here and above, the phone, originator, msg_id and tag that the row already
  -- has stay, and the receipt fills the empty ones: the send does not know the msg_id.
  UPDATE public.sms_deliveries d
     SET last_event_at = GREATEST(d.last_event_at, now()),
         recipient     = COALESCE(NULLIF(d.recipient, ''), v_recipient, ''),
         originator    = COALESCE(d.originator, v_originator),
         msg_id        = COALESCE(d.msg_id, v_msg_id),
         tag           = COALESCE(d.tag, v_tag)
   WHERE d.request_id = p_request_id;
  RETURN jsonb_build_object('changed', false, 'outcome', 'kept', 'status', v_status);
END;
$function$;

COMMENT ON FUNCTION public.apply_d7_sms_receipt(text, text, jsonb) IS
  '00810: stores one D7 delivery receipt with the row locked. Answers {changed, outcome, status}: created, advanced, kept (repeated or late) or other_provider, and the status the row ends with. Called by process-sms-dlr with the service role.';

REVOKE ALL ON FUNCTION public._d7_receipt_rank(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_d7_sms_receipt(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._d7_receipt_rank(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_d7_sms_receipt(text, text, jsonb) TO service_role;

-- ── C. Rows the old way left wrong ────────────────────────────────────────────────────
-- A delivery that a late or crossed receipt put back to an earlier state (the correction 00566 did
-- for 6 rows). delivered_at is only ever written with a delivered receipt. A failure that went back to
-- 'sent' left no mark, so it cannot be told apart and stays.
-- Running this file again corrects any row the old webhook damages until it is replaced.
UPDATE public.sms_deliveries
   SET status = 'delivered'
 WHERE provider = 'd7'
   AND status <> 'delivered'
   AND delivered_at IS NOT NULL;

-- Rows created by a receipt, whatever the provider. created_at is when it arrived, the closest time
-- to the send there is.
UPDATE public.sms_deliveries
   SET sent_at = created_at
 WHERE sent_at IS NULL;

-- ── Checks: the migration fails if something is not as it says ────────────────────────
DO $assert$
DECLARE
  v_accepted text[];
  v_scale    text[] := ARRAY['queued', 'scheduled', 'unknown', 'sent', 'un_delivered', 'expired', 'failed',
                             'rejected', 'insufficient_credit', 'not_reachable', 'spam_content', 'delivered'];
  v_fn       text;
  v_answers  text[];
BEGIN
  SELECT array_agg(m.s[1]) INTO v_accepted
    FROM pg_constraint c, LATERAL regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') AS m(s)
   WHERE c.conrelid = 'public.sms_deliveries'::regclass
     AND c.conname = 'sms_deliveries_status_check';
  IF v_accepted IS NULL OR NOT (v_accepted @> v_scale AND v_accepted <@ v_scale) THEN
    RAISE EXCEPTION '00810: the statuses sms_deliveries accepts are not the ones of the scale (is 00710 missing, or did a later migration add one?): %', v_accepted;
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_scale) AS s(status) WHERE public._d7_receipt_rank(s.status) IS NULL) THEN
    RAISE EXCEPTION '00810: a status of sms_deliveries has no rank';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                  WHERE a.attrelid = 'public.sms_deliveries'::regclass AND a.attname = 'sent_at'
                    AND pg_get_expr(d.adbin, d.adrelid) = 'now()') THEN
    RAISE EXCEPTION '00810: sent_at has no default';
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public._d7_receipt_rank(text)', 'public.apply_d7_sms_receipt(text,text,jsonb)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00810: a client can execute %', v_fn;
    END IF;
    IF NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00810: service_role cannot execute %', v_fn;
    END IF;
    IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00810: % must not be SECURITY DEFINER', v_fn;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.sms_deliveries WHERE sent_at IS NULL) THEN
    RAISE EXCEPTION '00810: sms_deliveries still has rows without sent_at';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sms_deliveries
              WHERE provider = 'd7' AND status <> 'delivered' AND delivered_at IS NOT NULL) THEN
    RAISE EXCEPTION '00810: a delivered message still shows another status';
  END IF;

  -- Creating a plpgsql function does not run its body, so run it on the real table: three receipts of
  -- a message that does not exist, as the webhook calls it. The exception takes them back.
  BEGIN
    PERFORM set_config('role', 'service_role', true);
    SELECT array_agg(public.apply_d7_sms_receipt('00810-selftest', s.status, '{}') ->> 'outcome' ORDER BY s.n) INTO v_answers
      FROM (VALUES (1, 'sent'), (2, 'delivered'), (3, 'sent')) AS s(n, status);
    RAISE EXCEPTION USING ERRCODE = 'P0810', MESSAGE = '00810: self-test done';
  EXCEPTION WHEN SQLSTATE 'P0810' THEN
    IF v_answers IS DISTINCT FROM ARRAY['created', 'advanced', 'kept'] THEN
      RAISE EXCEPTION '00810: apply_d7_sms_receipt answered %', v_answers;
    END IF;
  END;
END
$assert$;

RESET lock_timeout;
