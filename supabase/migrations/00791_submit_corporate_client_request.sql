-- ============================================================
-- Migration 00791: submit_corporate_client_request — register a corporate
-- client request and store its details in one transaction (TG-234).
--
-- Why (reproduced on 2026-12-18, docs/superpowers/plans/
-- 2026-12-18-tg234-company-registration-retry.md):
--   corporateService.submitClientRequest made two separate writes:
--     1. register_corporate_account (00601): account, admin row, wallet
--     2. a client UPDATE of corporate_accounts with the operating hours and
--        the request data
--   When step 2 failed, the whole call rejected and both web forms (and the
--   client app form) re-enabled Submit with the fields intact. Pressing it
--   again ran step 1 again and registered a second company.
--
-- What: one SECURITY DEFINER function that calls register_corporate_account
-- for auth.uid() and updates that new account in the same transaction. Any
-- failure, or an UPDATE that touches no row, rolls back the account, the
-- creator's admin row and the wallet bootstrap of this call (a wallet that
-- already existed is untouched: ensure_wallet_account only inserts).
--   - The requester is auth.uid(). There is no parameter for the creator, the
--     account id, the status, a role or a balance. p_expected_user_id is the
--     user the client bound its draft to: when it is not auth.uid() (the
--     session changed while the form was open) the call raises 42501 with
--     DETAIL corporate_request_session_changed and writes nothing. It is a
--     check only, never the author.
--   - register_corporate_account (00601) is called unchanged, so its
--     INSERT still fires tg_corporate_accounts_protect_insert.
--   - The UPDATE still fires tg_corporate_accounts_protect_admin_fields with
--     the caller's JWT, as the client UPDATE did. For a non-admin that
--     trigger keeps suspended_reason as it was (NULL), so the request data is
--     not stored for them, exactly as before this migration. Only the hours
--     are. Changing that is a separate decision (a column or a trigger
--     exception), out of scope here.
--   - p_request must be a JSON object (or NULL) of at most 8000 characters.
--     The stored text has the shape the client wrote: {"request": {...}}.
--
-- Clients: corporateService.submitClientRequest calls only this function.
-- It has no two-step fallback: this migration is applied before the client
-- ships, and any error, a missing function included, is surfaced as is.
--
-- Rehearsal: supabase/tests/00791/run.sh (Postgres 16). Idempotent:
-- CREATE OR REPLACE plus REVOKE/GRANT.
-- Rollback: DROP FUNCTION public.submit_corporate_client_request(uuid, text,
-- text, text, text, time, time, jsonb); company requests then fail until it
-- is back.
-- ============================================================

CREATE OR REPLACE FUNCTION public.submit_corporate_client_request(
  p_expected_user_id uuid,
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
  v_created jsonb;
  v_id      uuid;
  v_rows    integer;
  v_account public.corporate_accounts;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Tu sesión no está disponible. Cierra la app por completo y vuelve a abrirla.',
      DETAIL  = 'session_mismatch';
  END IF;

  -- The form belongs to the user who started filling it. If the session is
  -- now another account, nothing is written: auth.uid() stays the author.
  IF p_expected_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Tu sesión cambió mientras llenabas la solicitud. No enviamos nada.',
      DETAIL  = 'corporate_request_session_changed';
  END IF;

  IF p_request IS NOT NULL
     AND (pg_catalog.jsonb_typeof(p_request) <> 'object'
          OR pg_catalog.length(p_request::text) > 8000) THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Revisa los datos de la solicitud y vuelve a enviarla.',
      DETAIL  = 'corporate_request_invalid';
  END IF;

  v_created := public.register_corporate_account(v_uid, p_name, p_contact_phone, p_contact_email, p_tax_id);
  v_id := (v_created ->> 'id')::uuid;

  UPDATE public.corporate_accounts
     SET allowed_hours_start = COALESCE(p_hours_start, allowed_hours_start),
         allowed_hours_end   = COALESCE(p_hours_end, allowed_hours_end),
         suspended_reason    = pg_catalog.jsonb_build_object('request', COALESCE(p_request, '{}'::jsonb))::text
   WHERE id = v_id
     AND created_by = v_uid
  RETURNING * INTO v_account;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  IF v_rows <> 1 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'No pudimos guardar tu solicitud. Vuelve a intentarlo.',
      DETAIL  = 'corporate_request_details_not_saved';
  END IF;

  RETURN pg_catalog.to_jsonb(v_account);
END;
$function$;

COMMENT ON FUNCTION public.submit_corporate_client_request(uuid, text, text, text, text, time, time, jsonb) IS
  '00791: registers a corporate client request for auth.uid() (refused when p_expected_user_id is another user) through register_corporate_account (00601) and stores its hours and request data on that new account in the same transaction. Returns the account row as jsonb.';

REVOKE ALL ON FUNCTION public.submit_corporate_client_request(uuid, text, text, text, text, time, time, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_corporate_client_request(uuid, text, text, text, text, time, time, jsonb) TO authenticated, service_role;

DO $check$
DECLARE
  v_fn regprocedure := pg_catalog.to_regprocedure('public.submit_corporate_client_request(uuid,text,text,text,text,time without time zone,time without time zone,jsonb)');
  v_reg regprocedure := pg_catalog.to_regprocedure('public.register_corporate_account(uuid,text,text,text,text)');
BEGIN
  IF v_reg IS NULL THEN
    RAISE EXCEPTION '00791: register_corporate_account (00601) is missing';
  END IF;
  IF v_fn IS NULL THEN
    RAISE EXCEPTION '00791: submit_corporate_client_request does not exist';
  END IF;
  IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_fn) THEN
    RAISE EXCEPTION '00791: submit_corporate_client_request must be SECURITY DEFINER';
  END IF;
  IF NOT COALESCE((SELECT 'search_path=""' = ANY (p.proconfig) FROM pg_catalog.pg_proc p WHERE p.oid = v_fn), false) THEN
    RAISE EXCEPTION '00791: submit_corporate_client_request must have an empty search_path';
  END IF;
  IF pg_catalog.has_function_privilege('anon', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00791: anon can execute submit_corporate_client_request';
  END IF;
  IF NOT pg_catalog.has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00791: authenticated cannot execute submit_corporate_client_request';
  END IF;
END
$check$;
