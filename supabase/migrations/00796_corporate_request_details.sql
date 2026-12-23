-- TG-251. Keep application details out of employee-visible accounts, receipts
-- and moderation reasons. No backfill. 00793 still owns replay and calls the
-- inner 00791 signature only for a new claim, in the same transaction.
-- The function below is replaced whole. Stop if the live body is neither the one
-- of 00791 (read in production on 2026-12-23) nor this file's own, on a second run.
DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT pg_catalog.md5(p.prosrc) INTO v_md5 FROM pg_catalog.pg_proc p
   WHERE p.oid = pg_catalog.to_regprocedure('public.submit_corporate_client_request(uuid,text,text,text,text,time,time,jsonb)');
  IF v_md5 IS NULL OR v_md5 NOT IN ('e2f04908a6b85ebb0543ba65e3abf8e8', '19ee56e33878da1507a5fbc819f10fc4') THEN
    RAISE EXCEPTION '00796: unexpected body of submit_corporate_client_request (%). Start from the live one.', v_md5;
  END IF;
END
$guard$;

CREATE TABLE IF NOT EXISTS public.corporate_request_details (
  account_id uuid PRIMARY KEY REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  contact_name text CHECK (pg_catalog.length(contact_name) <= 200),
  sector text CHECK (sector IN ('tourism','gastronomy','health','education','tech','logistics','other')),
  employees_count_range text CHECK (employees_count_range IN ('1-10','11-50','51-200','200+')),
  estimated_rides_per_month integer CHECK (estimated_rides_per_month >= 0),
  preferred_payment text CHECK (preferred_payment IN ('cash','tricicoin','mixed')),
  requires_invoice boolean,
  comments text CHECK (pg_catalog.length(comments) <= 1000)
);
ALTER TABLE public.corporate_request_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.corporate_request_details FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.corporate_request_details TO service_role;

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

  -- Accept the original six fields and missing/null optional values. Never
  -- coerce a numeric string, fractional ride count or string boolean.
  IF EXISTS (
    SELECT FROM pg_catalog.jsonb_each(p_request) AS e(key, value)
    WHERE pg_catalog.jsonb_typeof(value) <> 'null' AND
      CASE
        WHEN key IN ('contact_name','sector','employees_count_range','preferred_payment','comments')
          THEN pg_catalog.jsonb_typeof(value) <> 'string'
        WHEN key = 'requires_invoice' THEN pg_catalog.jsonb_typeof(value) <> 'boolean'
        WHEN key = 'estimated_rides_per_month' THEN pg_catalog.jsonb_typeof(value) <> 'number'
        ELSE false
      END
  ) OR pg_catalog.length(pg_catalog.btrim(p_request->>'contact_name')) > 200
    OR pg_catalog.length(pg_catalog.btrim(p_request->>'comments')) > 1000
    OR p_request->>'sector' NOT IN ('tourism','gastronomy','health','education','tech','logistics','other')
    OR p_request->>'employees_count_range' NOT IN ('1-10','11-50','51-200','200+')
    OR p_request->>'preferred_payment' NOT IN ('cash','tricicoin','mixed')
    OR (CASE WHEN (p_request->>'estimated_rides_per_month') ~ '^[0-9]{1,10}$'
         THEN (p_request->>'estimated_rides_per_month')::bigint > 2147483647
         ELSE (p_request->>'estimated_rides_per_month') IS NOT NULL END)
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', DETAIL = 'corporate_request_invalid',
      MESSAGE = 'Revisa los datos de la solicitud y vuelve a enviarla.';
  END IF;

  v_created := public.register_corporate_account(v_uid, p_name, p_contact_phone, p_contact_email, p_tax_id);
  v_id := (v_created ->> 'id')::uuid;

  UPDATE public.corporate_accounts
     SET allowed_hours_start = COALESCE(p_hours_start, allowed_hours_start),
         allowed_hours_end   = COALESCE(p_hours_end, allowed_hours_end)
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

  INSERT INTO public.corporate_request_details
    (account_id, contact_name, sector, employees_count_range, estimated_rides_per_month,
     preferred_payment, requires_invoice, comments)
  VALUES
    (v_id, NULLIF(pg_catalog.btrim(p_request->>'contact_name'), ''), p_request->>'sector',
     p_request->>'employees_count_range', (p_request->>'estimated_rides_per_month')::integer,
     p_request->>'preferred_payment', (p_request->>'requires_invoice')::boolean,
     NULLIF(pg_catalog.btrim(p_request->>'comments'), ''));
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'corporate_request_details_not_saved',
      MESSAGE = 'No pudimos guardar tu solicitud. Vuelve a intentarlo.';
  END IF;
  RETURN pg_catalog.to_jsonb(v_account);
END;
$function$;

COMMENT ON FUNCTION public.submit_corporate_client_request(uuid,text,text,text,text,time,time,jsonb)
  IS 'TG-251: create a client account for auth.uid(), its hours and private application in one transaction.';
REVOKE ALL ON FUNCTION public.submit_corporate_client_request(uuid, text, text, text, text, time, time, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_corporate_client_request(uuid, text, text, text, text, time, time, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_corporate_request_details(p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Acceso denegado.';
  END IF;
  RETURN (
    SELECT pg_catalog.jsonb_build_object(
      'contact_name', d.contact_name, 'sector', d.sector,
      'employees_count_range', d.employees_count_range,
      'estimated_rides_per_month', d.estimated_rides_per_month,
      'preferred_payment', d.preferred_payment, 'requires_invoice', d.requires_invoice,
      'comments', d.comments)
    FROM public.corporate_request_details d
    JOIN public.corporate_accounts a ON a.id = d.account_id
    WHERE a.id = p_account_id AND a.status = 'pending' AND a.is_fleet_owner IS FALSE
      AND NOT EXISTS (SELECT FROM public.driver_fleets f WHERE f.corporate_account_id = a.id)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_corporate_request_details(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_corporate_request_details(uuid) TO authenticated;

-- 00287 reassigns the account FK to the anonymous user, without deleting
-- the company. Drop the applicant's private details at the same time.
CREATE OR REPLACE FUNCTION public.erase_anonymized_corporate_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  DELETE FROM public.corporate_request_details WHERE account_id = OLD.id;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.erase_anonymized_corporate_request() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS erase_anonymized_corporate_request ON public.corporate_accounts;
CREATE TRIGGER erase_anonymized_corporate_request AFTER UPDATE OF created_by ON public.corporate_accounts
FOR EACH ROW WHEN (OLD.created_by IS DISTINCT FROM NEW.created_by
                   AND NEW.created_by = '00000000-0000-0000-0000-000000000099'::uuid)
EXECUTE FUNCTION public.erase_anonymized_corporate_request();
