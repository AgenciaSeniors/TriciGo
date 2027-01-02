-- Minimal dependencies for the review RPC and the push helper from 00672.
SET client_min_messages = warning;

-- Supabase roles. postgres owns the objects and applies the migration, without superuser (as in
-- production). Roles are shared by every database of the server, so create them only once.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

-- The synthetic final value exercises the fallback for a future document type.
CREATE TYPE public.document_type AS ENUM (
  'national_id', 'drivers_license', 'vehicle_registration', 'vehicle_photo',
  'selfie', 'operating_license', 'future_document'
);

CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE public.driver_documents (
  id uuid PRIMARY KEY,
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  document_type public.document_type NOT NULL,
  is_verified boolean NOT NULL DEFAULT false,
  verified_by uuid,
  verified_at timestamptz,
  verification_notes text,
  rejection_reason text
);
CREATE TABLE public.admin_actions (
  admin_id uuid, action text, target_type text, target_id text, reason text
);
CREATE TABLE public.notification_preferences (user_id uuid, driver_approval boolean);
CREATE TABLE public.test_http_calls (
  id bigint GENERATED ALWAYS AS IDENTITY,
  jobname text NOT NULL,
  payload jsonb NOT NULL
);

CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT auth.uid() = '00000000-0000-4000-8000-000000000001'::uuid $$;
CREATE FUNCTION public._ops_target_refusal(uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ops_allow(uuid[]) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END; $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'fixture'::text $$;
CREATE FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) RETURNS void LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'Unexpected RPC attempt log: %', $4; END; $$;

-- Capture the real push helper's payload at the HTTP boundary without sending it.
CREATE FUNCTION public.cron_http_post(p_jobname text, url text, headers jsonb DEFAULT '{}'::jsonb,
                                      body jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 30000)
 RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO public.test_http_calls (jobname, payload) VALUES (p_jobname, body) RETURNING id $$;

CREATE OR REPLACE FUNCTION public._ops_user_push(p_rpc text, p_target uuid, p_user_id uuid,
                                                 p_title text, p_body text, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_key text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.notification_preferences np
             WHERE np.user_id = p_user_id AND np.driver_approval IS FALSE) THEN
    RETURN;
  END IF;
  BEGIN
    v_key := public.get_service_role_key();
    IF v_key IS NULL OR v_key = '' THEN
      PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_target, 'push_failed',
        jsonb_build_object('user_id', p_user_id, 'error', 'no service role key'));
    ELSE
      PERFORM public.cron_http_post('ops-driver-review',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object('user_ids', jsonb_build_array(p_user_id::text), 'title', p_title,
                                      'body', p_body, 'data', COALESCE(p_data, '{}'::jsonb)));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_target, 'push_failed',
      jsonb_build_object('user_id', p_user_id, 'error', SQLERRM));
  END;
END
$function$;

CREATE OR REPLACE FUNCTION public.ops_review_driver_document(p_document_id uuid, p_verified boolean,
                                                             p_message text DEFAULT NULL,
                                                             p_reason_codes text[] DEFAULT '{}',
                                                             p_note text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me      uuid := auth.uid();
  v_message text := NULLIF(btrim(COALESCE(p_message, '')), '');
  v_doc     public.driver_documents%ROWTYPE;
  v_user    uuid;
  v_refusal text;
  v_label   text;
  v_key     text;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_verified IS NULL THEN
    RETURN jsonb_build_object('error', 'invalid_decision');
  END IF;
  IF NOT p_verified AND v_message IS NULL THEN
    RETURN jsonb_build_object('error', 'reason_required');
  END IF;

  SELECT * INTO v_doc FROM public.driver_documents WHERE id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'document_not_found');
  END IF;
  SELECT dp.user_id INTO v_user FROM public.driver_profiles dp WHERE dp.id = v_doc.driver_id;
  v_refusal := public._ops_target_refusal(v_user);
  IF v_refusal IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_refusal);
  END IF;

  PERFORM public._ops_allow(ARRAY[v_doc.id]);
  UPDATE public.driver_documents
     SET is_verified = p_verified, verified_by = v_me, verified_at = now(),
         verification_notes = v_message,
         rejection_reason = CASE WHEN p_verified THEN NULL ELSE v_message END
   WHERE id = v_doc.id;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason)
  VALUES (v_me, CASE WHEN p_verified THEN 'verify_document' ELSE 'reject_document' END,
          'driver_document', v_doc.id::text, v_message);

  v_label := CASE v_doc.document_type::text
    WHEN 'national_id' THEN 'Cédula'
    WHEN 'drivers_license' THEN 'Licencia de conducción'
    WHEN 'vehicle_registration' THEN 'Registro del vehículo'
    WHEN 'vehicle_photo' THEN 'Foto del vehículo'
    WHEN 'selfie' THEN 'Selfie'
    WHEN 'operating_license' THEN 'Licencia operativa'
    ELSE 'Documento' END;
  PERFORM public._ops_user_push('ops_review_driver_document', v_doc.id, v_user,
    CASE WHEN p_verified THEN '✅ ' || v_label || ' verificado' ELSE '⚠️ ' || v_label || ' rechazado' END,
    CASE WHEN p_verified THEN 'Tu ' || lower(v_label) || ' fue aprobado.'
         ELSE 'Tu ' || lower(v_label) || ' fue rechazado: ' || v_message END,
    jsonb_build_object('type', 'driver_document', 'document_id', v_doc.id::text,
                       'action', CASE WHEN p_verified THEN 'verified' ELSE 'rejected' END,
                       'cta', '/profile/documents'));

  -- The rejection e-mail (verification sends none). notify-document-rejection takes the service key.
  IF NOT p_verified THEN
    BEGIN
      v_key := public.get_service_role_key();
      IF v_key IS NULL OR v_key = '' THEN
        PERFORM public.log_rpc_attempt('ops_review_driver_document', v_me, v_doc.id, 'email_failed',
          jsonb_build_object('error', 'no service role key'));
      ELSE
        PERFORM public.cron_http_post('ops-document-rejection-email',
          url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/notify-document-rejection',
          headers := jsonb_build_object('Content-Type', 'application/json',
                                        'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
          body    := jsonb_build_object('documentId', v_doc.id::text,
                                        'reasonCodes', to_jsonb(COALESCE(p_reason_codes, '{}'::text[])),
                                        'note', COALESCE(btrim(p_note), '')));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_rpc_attempt('ops_review_driver_document', v_me, v_doc.id, 'email_failed',
        jsonb_build_object('error', SQLERRM));
    END;
  END IF;

  RETURN jsonb_build_object('success', true, 'is_verified', p_verified);
END
$function$;

REVOKE ALL ON FUNCTION public.ops_review_driver_document(uuid, boolean, text, text[], text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_review_driver_document(uuid, boolean, text, text[], text)
  TO authenticated, service_role;

RESET ROLE;
