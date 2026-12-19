-- ============================================================
-- 00786 (TG-152, TG-37 delivery 3, release A): login codes know which SMS carried them,
-- and every code gets at most one extra submission.
--
-- Plan: docs/superpowers/plans/2026-12-18-TG-152-sms-receipts-and-resend.md (cross-plan
-- review approved with R1 to R5). This file is release A only: no Digits webhook (B1, B2).
--
-- A. otp_codes gets dispatch metadata. `dispatch_tracked` marks rows issued by a sender that
--    knows about the allowance; a legacy row (false) never reads as an unused allowance.
--    `last_dispatch_at` is when the code was last handed to a provider (the 60 s cooldown reads
--    it before the old "expires_at - 10 min"). `repeat_claimed_at` is the ONE extra submission:
--    a first send that moved to its second provider, a manual repeat or an automatic recovery
--    after a D7 failure receipt. Once set it is never cleared.
-- B. sms_deliveries gets `otp_id` (the code an accepted attempt carried, FK on delete set null,
--    so the hourly OTP cleanup keeps the delivery history), `attempt_kind`, the Digits
--    reference and `receipt` (allowlisted receipt details, apart from the send metadata).
-- C. Service-only functions, all SECURITY INVOKER with a fixed search_path, EXECUTE for
--    service_role only:
--    sms_otp_issue           a new code under the per-phone transaction lock (optionally
--                            expiring the previous active one, atomically), with the row id the
--                            caller chose: the EF's degraded insert reuses that id, so the
--                            primary key keeps one row whichever commits first (round 2, R2).
--                            A call whose id is already taken fails with 23505 and rolls back
--                            whole, its expire of the previous codes included.
--    sms_otp_claim_repeat    the extra submission of an existing code (manual or automatic):
--                            per-phone lock, row lock, every eligibility rule, consumed
--                            atomically; returns the code only to the winner.
--    sms_otp_claim_fallback  the first send's move to its second provider spends the same
--                            allowance, before the second adapter is called.
--    sms_otp_finish_repeat   records the outcome; restores the previous expiry only on a
--                            definite rejection, with a matching claim and an unverified row.
--    sms_delivery_record_send   the senders' merge (replaces their plain insert).
--    sms_delivery_merge_d7_receipt  the D7 webhook's merge (replaces read-then-upsert).
--
-- No existing function is replaced. The section D checks abort when a function of these names
-- already exists with a body the migration does not know, and assert the grants.
-- ============================================================
SET lock_timeout = '5s';

-- ── A. otp_codes ──────────────────────────────────────────────────────────────────────
ALTER TABLE public.otp_codes
  ADD COLUMN IF NOT EXISTS dispatch_tracked    boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_dispatch_at    timestamptz,
  ADD COLUMN IF NOT EXISTS repeat_claimed_at   timestamptz,
  ADD COLUMN IF NOT EXISTS repeat_reason       text,
  ADD COLUMN IF NOT EXISTS repeat_target       text,
  ADD COLUMN IF NOT EXISTS repeat_outcome      text,
  ADD COLUMN IF NOT EXISTS attempted_providers text[]      NOT NULL DEFAULT '{}';

ALTER TABLE public.otp_codes DROP CONSTRAINT IF EXISTS otp_codes_repeat_reason_check;
ALTER TABLE public.otp_codes ADD CONSTRAINT otp_codes_repeat_reason_check
  CHECK (repeat_reason IS NULL OR repeat_reason IN ('fallback', 'manual', 'd7_failure'));
ALTER TABLE public.otp_codes DROP CONSTRAINT IF EXISTS otp_codes_repeat_target_check;
ALTER TABLE public.otp_codes ADD CONSTRAINT otp_codes_repeat_target_check
  CHECK (repeat_target IS NULL OR repeat_target IN ('d7', 'digits'));
ALTER TABLE public.otp_codes DROP CONSTRAINT IF EXISTS otp_codes_repeat_outcome_check;
ALTER TABLE public.otp_codes ADD CONSTRAINT otp_codes_repeat_outcome_check
  CHECK (repeat_outcome IS NULL OR repeat_outcome IN ('pending', 'accepted', 'rejected', 'ambiguous'));

-- ── B. sms_deliveries ─────────────────────────────────────────────────────────────────
ALTER TABLE public.sms_deliveries
  ADD COLUMN IF NOT EXISTS otp_id           uuid,
  ADD COLUMN IF NOT EXISTS attempt_kind     text,
  ADD COLUMN IF NOT EXISTS digits_reference text,
  ADD COLUMN IF NOT EXISTS receipt          jsonb;

ALTER TABLE public.sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_otp_id_fkey;
ALTER TABLE public.sms_deliveries ADD CONSTRAINT sms_deliveries_otp_id_fkey
  FOREIGN KEY (otp_id) REFERENCES public.otp_codes(id) ON DELETE SET NULL;
ALTER TABLE public.sms_deliveries DROP CONSTRAINT IF EXISTS sms_deliveries_attempt_kind_check;
ALTER TABLE public.sms_deliveries ADD CONSTRAINT sms_deliveries_attempt_kind_check
  CHECK (attempt_kind IS NULL OR attempt_kind IN ('first', 'fallback', 'manual_repeat', 'auto_repeat'));
CREATE INDEX IF NOT EXISTS sms_deliveries_otp_id_idx ON public.sms_deliveries (otp_id) WHERE otp_id IS NOT NULL;

-- ── B2. Switches, all off (plan R2 and rollout step 3). An unreadable value counts as off.
-- ON CONFLICT DO NOTHING: a value set before the migration is kept.
INSERT INTO public.platform_config (key, value) VALUES
  ('sms_otp_manual_resend_routing',    'false'::jsonb),
  ('sms_otp_d7_recovery',              'false'::jsonb),
  ('sms_otp_d7_recovery_all_failures', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ── C. Functions ──────────────────────────────────────────────────────────────────────

-- Guard: none of these functions exists in production before 00786. On a second run each one
-- must still carry this migration's own body (md5 of prosrc without carriage returns, so a copy
-- pasted from Windows counts as the same body). Anything else stops the migration unchanged.
DO $guard$
DECLARE
  v_fn record;
BEGIN
  FOR v_fn IN
    SELECT p.proname, md5(replace(p.prosrc, chr(13), '')) AS body
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_sms_otp_phone_lock', '_sms_receipt_rank', '_sms_otp_paused', 'sms_otp_issue',
                         'sms_otp_claim_repeat', 'sms_otp_claim_fallback', 'sms_otp_finish_repeat',
                         'sms_delivery_record_send', 'sms_delivery_merge_d7_receipt')
  LOOP
    IF (v_fn.proname, v_fn.body) NOT IN (
         ('_sms_otp_phone_lock',           'a3c3e9f2be8ea2f161b66fa743cff118'),
         ('_sms_receipt_rank',             'f2c38ed1510cf0f4ab43e2ceae9c9807'),
         ('_sms_otp_paused',               '17a9ddef2e55a501adfd7e55acf5fd5d'),
         ('sms_otp_issue',                 '1527a38d1dc2466ddcb5ee9442ee8218'),
         ('sms_otp_claim_repeat',          '746864b217dcfbe97ec85eca197c5552'),
         ('sms_otp_claim_fallback',        'fe16d861a8b3b27f32f0cfc7fb2d120b'),
         ('sms_otp_finish_repeat',         'eeed4040fe3cc7b71ec5e2a881803298'),
         ('sms_delivery_record_send',      'a1768f50f1a13136407e0637d2480484'),
         ('sms_delivery_merge_d7_receipt', '14f63d7f4dcc18808747e1b4dcb2db53')) THEN
      RAISE EXCEPTION '00786: public.% already exists with a body this migration does not know (md5 %)', v_fn.proname, v_fn.body;
    END IF;
  END LOOP;
END
$guard$;

-- The per-phone transaction lock shared by issuance, claims and nothing else.
CREATE OR REPLACE FUNCTION public._sms_otp_phone_lock(p_phone text)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
  SELECT pg_advisory_xact_lock(hashtextextended('sms-otp:' || p_phone, 786))
$f$;

-- Rank of a receipt status: queued/scheduled/unknown 0, sent 1, terminal failures 2, delivered 3.
CREATE OR REPLACE FUNCTION public._sms_receipt_rank(p_status text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
  SELECT CASE
    WHEN p_status = 'delivered' THEN 3
    WHEN p_status IN ('un_delivered', 'expired', 'failed', 'rejected',
                      'insufficient_credit', 'not_reachable', 'spam_content') THEN 2
    WHEN p_status = 'sent' THEN 1
    ELSE 0
  END
$f$;

-- platform_config.sms_otp_paused as send-sms-otp reads it (configFlag): jsonb true or "true".
CREATE OR REPLACE FUNCTION public._sms_otp_paused()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
  SELECT COALESCE((
    SELECT CASE jsonb_typeof(value)
             WHEN 'boolean' THEN (value #>> '{}')::boolean
             WHEN 'string'  THEN lower(btrim(value #>> '{}', ' "')) = 'true'
             ELSE false END
      FROM public.platform_config WHERE key = 'sms_otp_paused'), false)
$f$;

CREATE OR REPLACE FUNCTION public.sms_otp_issue(
  p_phone text, p_code text, p_ttl_seconds integer, p_expire_previous boolean, p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_id      uuid;
  v_created timestamptz;
  v_expired integer := 0;
BEGIN
  IF p_phone IS NULL OR p_phone !~ '^\+[1-9][0-9]{6,14}$' OR p_code IS NULL OR p_code !~ '^[0-9]{6}$'
     OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 60 AND 1800 OR p_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'sms_otp_issue: invalid arguments';
  END IF;
  PERFORM public._sms_otp_phone_lock(p_phone);
  IF p_expire_previous THEN
    -- Every active unverified code of the number stops working now, so an older code cannot
    -- become the newest again once the new one is verified.
    UPDATE public.otp_codes SET expires_at = now()
     WHERE phone = p_phone AND verified_at IS NULL AND expires_at > now();
    GET DIAGNOSTICS v_expired = ROW_COUNT;
  END IF;
  -- The id the caller chose. If the EF's degraded insert already took it, this raises 23505 and
  -- the UPDATE above rolls back with it.
  INSERT INTO public.otp_codes (id, phone, code, expires_at, dispatch_tracked, last_dispatch_at)
  VALUES (p_id, p_phone, p_code, now() + make_interval(secs => p_ttl_seconds), true, now())
  RETURNING id, created_at INTO v_id, v_created;
  RETURN jsonb_build_object('id', v_id, 'created_at', v_created, 'expired_previous', v_expired);
END
$f$;

CREATE OR REPLACE FUNCTION public.sms_otp_claim_repeat(
  p_otp_id uuid,
  p_phone text,
  p_reason text,
  p_target text,
  p_observed_dispatch_at timestamptz,
  p_failed_request_id text,
  p_failure_statuses text[],
  p_ttl_seconds integer,
  p_check_only boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_row      public.otp_codes%ROWTYPE;
  v_failed   public.sms_deliveries%ROWTYPE;
  v_now      timestamptz := now();
  v_expires  timestamptz;
BEGIN
  IF p_reason NOT IN ('manual', 'd7_failure') OR p_target NOT IN ('d7', 'digits')
     OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 60 AND 1800 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'sms_otp_claim_repeat: invalid arguments';
  END IF;
  IF p_reason = 'd7_failure' AND p_target <> 'digits' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'sms_otp_claim_repeat: a D7 failure recovers through Digits only';
  END IF;
  IF p_phone IS NULL OR p_otp_id IS NULL THEN RETURN jsonb_build_object('status', 'gone'); END IF;

  PERFORM public._sms_otp_phone_lock(p_phone);
  SELECT * INTO v_row FROM public.otp_codes WHERE id = p_otp_id AND phone = p_phone FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'gone'); END IF;

  IF public._sms_otp_paused() THEN RETURN jsonb_build_object('status', 'paused'); END IF;
  -- The current newest issuance only: a newer row (even verified) or a tie means no.
  IF EXISTS (SELECT 1 FROM public.otp_codes o
              WHERE o.phone = p_phone AND o.id <> v_row.id AND o.created_at >= v_row.created_at) THEN
    RETURN jsonb_build_object('status', 'superseded');
  END IF;
  IF v_row.verified_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'verified'); END IF;
  IF v_row.expires_at <= v_now THEN RETURN jsonb_build_object('status', 'expired'); END IF;
  -- _shared/otp-budget.ts: OTP_REPEAT_ATTEMPTS_BELOW = 4, CODE_REPEAT_MAX_AGE_MS = 20 min.
  IF v_row.attempts >= 4 THEN RETURN jsonb_build_object('status', 'attempts'); END IF;
  IF v_row.created_at <= v_now - interval '20 minutes' THEN RETURN jsonb_build_object('status', 'too_old'); END IF;
  IF NOT v_row.dispatch_tracked THEN RETURN jsonb_build_object('status', 'untracked'); END IF;
  IF v_row.repeat_claimed_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'spent'); END IF;
  IF p_observed_dispatch_at IS NOT NULL AND v_row.last_dispatch_at IS DISTINCT FROM p_observed_dispatch_at THEN
    RETURN jsonb_build_object('status', 'changed');
  END IF;

  IF p_reason = 'd7_failure' THEN
    -- Trusted acceptance: the failed message is a D7 attempt the sender linked to this code.
    SELECT * INTO v_failed FROM public.sms_deliveries
     WHERE request_id = p_failed_request_id AND provider = 'd7' AND otp_id = v_row.id;
    IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_linked'); END IF;
    IF NOT (v_failed.status = ANY (
              ARRAY(SELECT unnest(COALESCE(p_failure_statuses, '{}'::text[]))
                    INTERSECT
                    SELECT unnest(ARRAY['insufficient_credit', 'un_delivered', 'failed', 'expired', 'rejected'])))) THEN
      RETURN jsonb_build_object('status', 'not_eligible');
    END IF;
    IF EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.otp_id = v_row.id AND d.status = 'delivered') THEN
      RETURN jsonb_build_object('status', 'delivered');
    END IF;
    IF p_target = ANY (v_row.attempted_providers)
       OR EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.otp_id = v_row.id AND d.provider = p_target) THEN
      RETURN jsonb_build_object('status', 'target_used');
    END IF;
  END IF;

  IF p_check_only THEN RETURN jsonb_build_object('status', 'eligible'); END IF;

  v_expires := LEAST(v_now + make_interval(secs => p_ttl_seconds), v_row.created_at + interval '30 minutes');
  UPDATE public.otp_codes
     SET repeat_claimed_at   = v_now,
         repeat_reason       = p_reason,
         repeat_target       = p_target,
         repeat_outcome      = 'pending',
         attempted_providers = attempted_providers || p_target,
         last_dispatch_at    = v_now,
         expires_at          = v_expires
   WHERE id = v_row.id;
  RETURN jsonb_build_object(
    'status', 'claimed',
    'code', v_row.code,
    'phone', v_row.phone,
    'claimed_at', v_now,
    'expires_at', v_expires,
    'previous_expires_at', v_row.expires_at,
    'previous_dispatch_at', v_row.last_dispatch_at);
END
$f$;

CREATE OR REPLACE FUNCTION public.sms_otp_claim_fallback(p_otp_id uuid, p_phone text, p_target text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_row public.otp_codes%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  IF p_target NOT IN ('d7', 'digits') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'sms_otp_claim_fallback: invalid target';
  END IF;
  IF p_phone IS NULL OR p_otp_id IS NULL THEN RETURN jsonb_build_object('status', 'gone'); END IF;
  PERFORM public._sms_otp_phone_lock(p_phone);
  SELECT * INTO v_row FROM public.otp_codes WHERE id = p_otp_id AND phone = p_phone FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'gone'); END IF;
  IF NOT v_row.dispatch_tracked THEN RETURN jsonb_build_object('status', 'untracked'); END IF;
  IF v_row.verified_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'verified'); END IF;
  IF v_row.expires_at <= v_now THEN RETURN jsonb_build_object('status', 'expired'); END IF;
  IF v_row.repeat_claimed_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'spent'); END IF;
  UPDATE public.otp_codes
     SET repeat_claimed_at   = v_now,
         repeat_reason       = 'fallback',
         repeat_target       = p_target,
         repeat_outcome      = 'pending',
         attempted_providers = attempted_providers || p_target,
         last_dispatch_at    = v_now
   WHERE id = v_row.id;
  RETURN jsonb_build_object('status', 'claimed', 'claimed_at', v_now);
END
$f$;

CREATE OR REPLACE FUNCTION public.sms_otp_finish_repeat(
  p_otp_id uuid, p_claimed_at timestamptz, p_outcome text,
  p_previous_expires_at timestamptz, p_previous_dispatch_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_row public.otp_codes%ROWTYPE;
  v_phone text;
  v_restored boolean := false;
BEGIN
  IF p_outcome NOT IN ('accepted', 'rejected', 'ambiguous') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'sms_otp_finish_repeat: invalid outcome';
  END IF;
  -- Same lock order as sms_otp_issue and the claims: the per-phone lock, then the row. A
  -- substitute issuance (p_expire_previous) and this restoration are serialized by it.
  SELECT phone INTO v_phone FROM public.otp_codes WHERE id = p_otp_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_owner'); END IF;
  PERFORM public._sms_otp_phone_lock(v_phone);
  SELECT * INTO v_row FROM public.otp_codes WHERE id = p_otp_id FOR UPDATE;
  IF NOT FOUND OR v_row.repeat_claimed_at IS DISTINCT FROM p_claimed_at THEN
    RETURN jsonb_build_object('status', 'not_owner');
  END IF;
  -- The claim stays spent whatever happened. Only a definite rejection of an unverified row that
  -- is still exactly as the claim left it (its dispatch stamp, still active) and that no newer
  -- issuance of the number superseded puts the previous expiry (and cooldown start) back. A
  -- substitute issuance expires this row at once (sms_otp_issue), so a late finish never revives
  -- an older code once the new one exists, verified or not (cross-review R3).
  IF p_outcome = 'rejected' AND v_row.verified_at IS NULL AND p_previous_expires_at IS NOT NULL
     AND v_row.last_dispatch_at IS NOT DISTINCT FROM p_claimed_at
     AND v_row.expires_at > now()
     AND NOT EXISTS (SELECT 1 FROM public.otp_codes o
                      WHERE o.phone = v_row.phone AND o.id <> v_row.id AND o.created_at >= v_row.created_at) THEN
    UPDATE public.otp_codes
       SET repeat_outcome = p_outcome, expires_at = p_previous_expires_at, last_dispatch_at = p_previous_dispatch_at
     WHERE id = v_row.id;
    v_restored := true;
  ELSE
    UPDATE public.otp_codes SET repeat_outcome = p_outcome WHERE id = v_row.id;
  END IF;
  RETURN jsonb_build_object('status', 'recorded', 'restored', v_restored);
END
$f$;

-- The senders' record of an accepted message. Global uniqueness of request_id (00266) stays;
-- the provider is checked on every conflict. A row a D7 receipt created first is bound once, to
-- the same provider and a compatible recipient. A receipt can never change sender identity.
CREATE OR REPLACE FUNCTION public.sms_delivery_record_send(
  p_provider text, p_request_id text, p_recipient text, p_originator text, p_event_type text,
  p_otp_id uuid, p_attempt_kind text, p_digits_reference text, p_initial jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_row  public.sms_deliveries%ROWTYPE;
  v_otp  uuid;
  v_init jsonb := jsonb_build_object('initial_send_response', COALESCE(p_initial, 'null'::jsonb),
                                     'event_type', p_event_type);
BEGIN
  IF p_provider NOT IN ('d7', 'digits') OR p_request_id IS NULL OR length(p_request_id) = 0
     OR (p_attempt_kind IS NOT NULL AND p_attempt_kind NOT IN ('first', 'fallback', 'manual_repeat', 'auto_repeat')) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'sms_delivery_record_send: invalid arguments';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sms-delivery:' || p_request_id, 786));
  SELECT id INTO v_otp FROM public.otp_codes WHERE id = p_otp_id;

  SELECT * INTO v_row FROM public.sms_deliveries WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.sms_deliveries
      (request_id, recipient, originator, provider, status, sent_at, raw_dlr, otp_id, attempt_kind, digits_reference)
    VALUES
      (p_request_id, COALESCE(p_recipient, ''), p_originator, p_provider, 'sent', now(), v_init, v_otp,
       CASE WHEN v_otp IS NULL THEN NULL ELSE p_attempt_kind END, p_digits_reference);
    RETURN jsonb_build_object('result', 'inserted', 'status', 'sent', 'otp_id', v_otp);
  END IF;
  IF v_row.provider IS DISTINCT FROM p_provider THEN
    RETURN jsonb_build_object('result', 'provider_conflict');
  END IF;
  IF v_row.otp_id IS NOT NULL OR v_row.sent_at IS NOT NULL THEN
    IF v_row.otp_id IS NOT DISTINCT FROM v_otp THEN
      RETURN jsonb_build_object('result', 'duplicate', 'status', v_row.status, 'otp_id', v_row.otp_id);
    END IF;
    RETURN jsonb_build_object('result', 'binding_conflict', 'status', v_row.status);
  END IF;
  -- Receipt first: bind once, when the recipient digits agree (D7 may echo it without "+").
  IF COALESCE(v_row.recipient, '') <> ''
     AND regexp_replace(v_row.recipient, '[^0-9]', '', 'g') <> regexp_replace(COALESCE(p_recipient, ''), '[^0-9]', '', 'g') THEN
    RETURN jsonb_build_object('result', 'recipient_mismatch', 'status', v_row.status);
  END IF;
  UPDATE public.sms_deliveries
     SET otp_id = v_otp,
         attempt_kind = CASE WHEN v_otp IS NULL THEN NULL ELSE p_attempt_kind END,
         digits_reference = p_digits_reference,
         originator = COALESCE(originator, p_originator),
         recipient = CASE WHEN COALESCE(recipient, '') = '' THEN COALESCE(p_recipient, '') ELSE recipient END,
         sent_at = now(),
         raw_dlr = COALESCE(raw_dlr, '{}'::jsonb) || v_init
   WHERE id = v_row.id;
  RETURN jsonb_build_object('result', 'bound', 'status', v_row.status, 'otp_id', v_otp);
END
$f$;

-- The D7 webhook's merge, ordered under a lock on the request id. Only a higher rank advances;
-- the first terminal evidence and the first delivered_at stay. Receipt details go to `receipt`
-- (allowlisted by the caller), never into sender identity.
CREATE OR REPLACE FUNCTION public.sms_delivery_merge_d7_receipt(
  p_request_id text, p_status text, p_recipient text, p_originator text, p_msg_id text, p_tag text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $f$
DECLARE
  v_row public.sms_deliveries%ROWTYPE;
BEGIN
  IF p_request_id IS NULL OR length(p_request_id) = 0 OR p_status NOT IN (
       'queued', 'sent', 'scheduled', 'delivered', 'un_delivered', 'expired', 'failed', 'rejected',
       'unknown', 'insufficient_credit', 'not_reachable', 'spam_content') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'sms_delivery_merge_d7_receipt: invalid arguments';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sms-delivery:' || p_request_id, 786));
  SELECT * INTO v_row FROM public.sms_deliveries WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.sms_deliveries
      (request_id, recipient, originator, msg_id, tag, provider, status, last_event_at, raw_dlr, receipt, delivered_at)
    VALUES
      (p_request_id, COALESCE(p_recipient, ''), p_originator, p_msg_id, p_tag, 'd7', p_status, now(), p_detail, p_detail,
       CASE WHEN p_status = 'delivered' THEN now() END);
    RETURN jsonb_build_object('result', 'inserted', 'status', p_status, 'previous_status', NULL,
                              'otp_id', NULL, 'attempt_kind', NULL);
  END IF;
  IF v_row.provider IS DISTINCT FROM 'd7' THEN
    RETURN jsonb_build_object('result', 'provider_conflict', 'status', v_row.status);
  END IF;
  IF public._sms_receipt_rank(p_status) > public._sms_receipt_rank(v_row.status) THEN
    UPDATE public.sms_deliveries
       SET status = p_status,
           msg_id = COALESCE(msg_id, p_msg_id),
           tag = COALESCE(tag, p_tag),
           last_event_at = GREATEST(last_event_at, now()),
           delivered_at = CASE WHEN p_status = 'delivered' THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
           receipt = p_detail
     WHERE id = v_row.id;
    RETURN jsonb_build_object('result', 'applied', 'status', p_status, 'previous_status', v_row.status,
                              'otp_id', v_row.otp_id, 'attempt_kind', v_row.attempt_kind);
  END IF;
  UPDATE public.sms_deliveries SET last_event_at = GREATEST(last_event_at, now()) WHERE id = v_row.id;
  RETURN jsonb_build_object('result', 'kept', 'status', v_row.status, 'previous_status', v_row.status,
                            'otp_id', v_row.otp_id, 'attempt_kind', v_row.attempt_kind);
END
$f$;

-- ── Grants: service_role only ─────────────────────────────────────────────────────────
DO $grants$
DECLARE
  v_sig text;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public._sms_otp_phone_lock(text)',
    'public._sms_receipt_rank(text)',
    'public._sms_otp_paused()',
    'public.sms_otp_issue(text, text, integer, boolean, uuid)',
    'public.sms_otp_claim_repeat(uuid, text, text, text, timestamptz, text, text[], integer, boolean)',
    'public.sms_otp_claim_fallback(uuid, text, text)',
    'public.sms_otp_finish_repeat(uuid, timestamptz, text, timestamptz, timestamptz)',
    'public.sms_delivery_record_send(text, text, text, text, text, uuid, text, text, jsonb)',
    'public.sms_delivery_merge_d7_receipt(text, text, text, text, text, text, jsonb)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
  END LOOP;
END
$grants$;

-- ── D. Checks ─────────────────────────────────────────────────────────────────────────
DO $checks$
DECLARE
  v_fn  record;
  v_bad text;
BEGIN
  -- Every function of this migration: invoker, fixed search_path, no client EXECUTE (inherited
  -- PUBLIC included), EXECUTE for service_role.
  FOR v_fn IN
    SELECT p.oid, p.proname, p.prosecdef, p.proconfig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('_sms_otp_phone_lock', '_sms_receipt_rank', '_sms_otp_paused', 'sms_otp_issue',
                         'sms_otp_claim_repeat', 'sms_otp_claim_fallback', 'sms_otp_finish_repeat',
                         'sms_delivery_record_send', 'sms_delivery_merge_d7_receipt')
  LOOP
    IF v_fn.prosecdef THEN RAISE EXCEPTION '00786: % must be SECURITY INVOKER', v_fn.proname; END IF;
    IF v_fn.proconfig IS NULL OR NOT ('search_path=public, pg_catalog' = ANY (v_fn.proconfig)) THEN
      RAISE EXCEPTION '00786: % has no fixed search_path', v_fn.proname;
    END IF;
    IF has_function_privilege('anon', v_fn.oid, 'EXECUTE') OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION '00786: % is executable by a client role', v_fn.proname;
    END IF;
    IF NOT has_function_privilege('service_role', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION '00786: % is not executable by service_role', v_fn.proname;
    END IF;
  END LOOP;
  -- One overload each: a second signature would make PostgREST ambiguous.
  SELECT string_agg(proname, ', ') INTO v_bad FROM (
    SELECT proname FROM pg_proc
     WHERE pronamespace = 'public'::regnamespace
       AND proname IN ('sms_otp_issue', 'sms_otp_claim_repeat', 'sms_otp_claim_fallback', 'sms_otp_finish_repeat',
                       'sms_delivery_record_send', 'sms_delivery_merge_d7_receipt')
     GROUP BY proname HAVING count(*) > 1) d;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION '00786: more than one signature of %', v_bad; END IF;
  -- The two tables stay closed to clients: RLS on, no client writes.
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.otp_codes'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.sms_deliveries'::regclass) THEN
    RAISE EXCEPTION '00786: RLS is off on otp_codes or sms_deliveries';
  END IF;
  IF has_table_privilege('anon', 'public.otp_codes', 'SELECT') OR has_table_privilege('authenticated', 'public.otp_codes', 'SELECT') THEN
    -- Privileges alone do not open the table (RLS has no policy), but the migration does not widen anything.
    RAISE NOTICE '00786: otp_codes has client SELECT privileges (closed by RLS with no policy)';
  END IF;
  -- verify_cuba_otp is untouched: its body must still pick the newest active row by created_at.
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.verify_cuba_otp(text, text)'::regprocedure
                    AND prosrc LIKE '%ORDER BY created_at DESC%') THEN
    RAISE EXCEPTION '00786: verify_cuba_otp is not the body this migration assumes';
  END IF;
END
$checks$;

RESET lock_timeout;
