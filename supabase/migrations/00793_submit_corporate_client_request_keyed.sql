-- ============================================================
-- Migration 00793: submit_corporate_client_request_keyed — a company
-- request that is replayed with the same request id returns its original
-- account instead of registering a second company (TG-273).
--
-- Why (docs/superpowers/plans/2026-12-18-tg273-corporate-request-replay.md):
--   00791 registers a company in one transaction, but when the response is
--   lost after the commit the form keeps its fields and the user can press
--   Submit again. The second call registers a second company: 00791 has no
--   way to know it is the same submission.
--
-- What:
--   - public.corporate_request_receipts: one row per (owner, request id),
--     with a server-computed digest of the normalized fields and the account
--     that request produced. RLS on, no policies, no grants to anon or
--     authenticated: only the two functions below and service_role use it.
--     No foreign keys on purpose: a receipt outlives its account and its user,
--     so a missing account can never be read as "register again".
--   - submit_corporate_client_request_keyed(p_expected_user_id, p_request_id,
--     ... the 00791 fields): checks the session and the expected owner before
--     any lookup, validates the request JSON as 00791 does, then claims the
--     (auth.uid(), request id) pair with INSERT ... ON CONFLICT DO NOTHING.
--       * The winner calls submit_corporate_client_request (00791) unchanged
--         and stores the account id on its receipt, in the same transaction:
--         an error rolls back the claim and the registration together.
--       * A competing call for the same pair waits on the unique index until
--         the winner commits (then it reads the committed receipt in a new
--         statement) or rolls back (then it is the winner).
--       * Same digest: the original account, only for its owner. Another
--         digest: P0001 with DETAIL corporate_request_key_conflict. A receipt
--         without an account it can read: P0001 with DETAIL
--         corporate_request_account_missing. Neither case registers anything.
--   - get_corporate_client_request_receipt(p_request_id): the owner-only
--     lookup a form makes when it mounts with a stored request id. Returns
--     {account_id, status, name} or NULL. Never another user's receipt. The
--     form shows the request as the server has it (its name and its current
--     status, pending, approved or rejected), never the fields on screen.
--   - A replay returns the account as it is now (to_jsonb), status included,
--     so a request already decided is never shown as waiting for review.
--
-- 00601 and 00791 are unchanged. Old clients that still call 00791 directly
-- keep its behaviour until they update.
--
-- Rehearsal: supabase/tests/00793/run.sh (Postgres 16/17). Idempotent:
-- CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE, REVOKE/GRANT.
-- Rollback: DROP FUNCTION public.submit_corporate_client_request_keyed(uuid,
-- uuid, text, text, text, text, time, time, jsonb) and
-- public.get_corporate_client_request_receipt(uuid). Keep the table: it is
-- the only record of which request ids already produced an account.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.corporate_request_receipts (
  owner_id       uuid        NOT NULL,
  request_id     uuid        NOT NULL,
  payload_digest text        NOT NULL,
  account_id     uuid,
  created_at     timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT corporate_request_receipts_pkey PRIMARY KEY (owner_id, request_id)
);

COMMENT ON TABLE public.corporate_request_receipts IS
  '00793: one row per company request id and owner. Written only by submit_corporate_client_request_keyed; read by it and by get_corporate_client_request_receipt. Never expires (TG-273).';

ALTER TABLE public.corporate_request_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.corporate_request_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.corporate_request_receipts TO service_role;

-- The normalized fields of one request, as text. jsonb keeps keys sorted, so
-- the same values always give the same text. Blank strings are NULL, hours
-- are times, and a NULL request is the empty object 00791 stores for it.
CREATE OR REPLACE FUNCTION public._corporate_request_digest(
  p_name text,
  p_contact_phone text,
  p_contact_email text,
  p_tax_id text,
  p_hours_start time without time zone,
  p_hours_end time without time zone,
  p_request jsonb
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'name',          NULLIF(pg_catalog.btrim(p_name), ''),
    'contact_phone', NULLIF(pg_catalog.btrim(p_contact_phone), ''),
    'contact_email', NULLIF(pg_catalog.btrim(p_contact_email), ''),
    'tax_id',        NULLIF(pg_catalog.btrim(p_tax_id), ''),
    'hours_start',   p_hours_start,
    'hours_end',     p_hours_end,
    'request',       COALESCE(p_request, '{}'::jsonb)
  )::text, 'UTF8')), 'hex')
$function$;

REVOKE ALL ON FUNCTION public._corporate_request_digest(text, text, text, text, time, time, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_corporate_client_request_keyed(
  p_expected_user_id uuid,
  p_request_id uuid,
  p_name text,
  p_contact_phone text,
  p_contact_email text DEFAULT NULL,
  p_tax_id text DEFAULT NULL,
  p_hours_start time without time zone DEFAULT NULL,
  p_hours_end time without time zone DEFAULT NULL,
  p_request jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_digest  text;
  v_rows    integer;
  v_created jsonb;
  v_receipt public.corporate_request_receipts;
  v_account jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Tu sesión no está disponible. Cierra la app por completo y vuelve a abrirla.',
      DETAIL  = 'session_mismatch';
  END IF;

  -- Before any lookup: a session that is not the draft owner learns nothing.
  IF p_expected_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Tu sesión cambió mientras llenabas la solicitud. No enviamos nada.',
      DETAIL  = 'corporate_request_session_changed';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Revisa los datos de la solicitud y vuelve a enviarla.',
      DETAIL  = 'corporate_request_key_missing';
  END IF;

  IF p_request IS NOT NULL
     AND (pg_catalog.jsonb_typeof(p_request) <> 'object'
          OR pg_catalog.length(p_request::text) > 8000) THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Revisa los datos de la solicitud y vuelve a enviarla.',
      DETAIL  = 'corporate_request_invalid';
  END IF;

  v_digest := public._corporate_request_digest(
    p_name, p_contact_phone, p_contact_email, p_tax_id, p_hours_start, p_hours_end, p_request);

  -- The claim. A concurrent call for the same pair waits here for the winner.
  INSERT INTO public.corporate_request_receipts (owner_id, request_id, payload_digest)
  VALUES (v_uid, p_request_id, v_digest)
  ON CONFLICT (owner_id, request_id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  IF v_rows = 1 THEN
    v_created := public.submit_corporate_client_request(
      p_expected_user_id, p_name, p_contact_phone, p_contact_email, p_tax_id,
      p_hours_start, p_hours_end, p_request);

    UPDATE public.corporate_request_receipts
       SET account_id = (v_created ->> 'id')::uuid
     WHERE owner_id = v_uid
       AND request_id = p_request_id;

    RETURN v_created;
  END IF;

  -- A new statement: it sees the receipt the winner committed.
  SELECT * INTO v_receipt
    FROM public.corporate_request_receipts
   WHERE owner_id = v_uid
     AND request_id = p_request_id;

  IF v_receipt.payload_digest IS DISTINCT FROM v_digest THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Ya recibimos esta solicitud con otros datos. Revisa el estado de tu solicitud.',
      DETAIL  = 'corporate_request_key_conflict';
  END IF;

  SELECT pg_catalog.to_jsonb(a) INTO v_account
    FROM public.corporate_accounts a
   WHERE a.id = v_receipt.account_id
     AND a.created_by = v_uid;

  IF v_account IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Ya recibimos esta solicitud. Revisa el estado de tu solicitud.',
      DETAIL  = 'corporate_request_account_missing';
  END IF;

  RETURN v_account;
END;
$function$;

COMMENT ON FUNCTION public.submit_corporate_client_request_keyed(uuid, uuid, text, text, text, text, time, time, jsonb) IS
  '00793: submit_corporate_client_request (00791) with a caller request id. The first call for (auth.uid(), request id) registers the company; a replay with the same fields returns that account; changed fields raise corporate_request_key_conflict (TG-273).';

REVOKE ALL ON FUNCTION public.submit_corporate_client_request_keyed(uuid, uuid, text, text, text, text, time, time, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_corporate_client_request_keyed(uuid, uuid, text, text, text, text, time, time, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_corporate_client_request_receipt(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_uid IS NULL OR p_request_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT pg_catalog.jsonb_build_object('account_id', a.id, 'status', a.status, 'name', a.name)
    INTO v_result
    FROM public.corporate_request_receipts r
    JOIN public.corporate_accounts a
      ON a.id = r.account_id
     AND a.created_by = v_uid
   WHERE r.owner_id = v_uid
     AND r.request_id = p_request_id;

  RETURN v_result;
END;
$function$;

COMMENT ON FUNCTION public.get_corporate_client_request_receipt(uuid) IS
  '00793: the account a company request id of auth.uid() produced, as {account_id, status, name}, or NULL (TG-273).';

REVOKE ALL ON FUNCTION public.get_corporate_client_request_receipt(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_corporate_client_request_receipt(uuid) TO authenticated;

DO $check$
DECLARE
  v_fn     regprocedure := pg_catalog.to_regprocedure('public.submit_corporate_client_request_keyed(uuid,uuid,text,text,text,text,time without time zone,time without time zone,jsonb)');
  v_lookup regprocedure := pg_catalog.to_regprocedure('public.get_corporate_client_request_receipt(uuid)');
  v_base   regprocedure := pg_catalog.to_regprocedure('public.submit_corporate_client_request(uuid,text,text,text,text,time without time zone,time without time zone,jsonb)');
  v_f      regprocedure;
BEGIN
  IF v_base IS NULL THEN
    RAISE EXCEPTION '00793: submit_corporate_client_request (00791) is missing';
  END IF;
  FOREACH v_f IN ARRAY ARRAY[v_fn, v_lookup] LOOP
    IF v_f IS NULL THEN
      RAISE EXCEPTION '00793: a function of this migration does not exist';
    END IF;
    IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_f) THEN
      RAISE EXCEPTION '00793: % must be SECURITY DEFINER', v_f;
    END IF;
    IF NOT COALESCE((SELECT 'search_path=""' = ANY (p.proconfig) FROM pg_catalog.pg_proc p WHERE p.oid = v_f), false) THEN
      RAISE EXCEPTION '00793: % must have an empty search_path', v_f;
    END IF;
    IF pg_catalog.has_function_privilege('anon', v_f, 'EXECUTE') THEN
      RAISE EXCEPTION '00793: anon can execute %', v_f;
    END IF;
    IF NOT pg_catalog.has_function_privilege('authenticated', v_f, 'EXECUTE') THEN
      RAISE EXCEPTION '00793: authenticated cannot execute %', v_f;
    END IF;
  END LOOP;
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = 'public.corporate_request_receipts'::regclass) THEN
    RAISE EXCEPTION '00793: corporate_request_receipts must have RLS enabled';
  END IF;
  IF pg_catalog.has_table_privilege('anon', 'public.corporate_request_receipts', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.corporate_request_receipts', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.corporate_request_receipts', 'INSERT') THEN
    RAISE EXCEPTION '00793: corporate_request_receipts is readable or writable by an API client';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid = 'public.corporate_request_receipts'::regclass) THEN
    RAISE EXCEPTION '00793: corporate_request_receipts must have no policies';
  END IF;
END
$check$;
