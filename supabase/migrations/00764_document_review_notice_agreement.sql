-- Match the Spanish review push title and body to the gender of the document name.
-- The function body comes from migration 00672. Compare it with the live definition before applying.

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
  v_ending  text;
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
  v_ending := CASE WHEN v_doc.document_type::text IN (
    'national_id', 'drivers_license', 'vehicle_photo', 'selfie', 'operating_license'
  ) THEN 'a' ELSE 'o' END;
  PERFORM public._ops_user_push('ops_review_driver_document', v_doc.id, v_user,
    CASE WHEN p_verified THEN '✅ ' || v_label || ' verificad' || v_ending
         ELSE '⚠️ ' || v_label || ' rechazad' || v_ending END,
    CASE WHEN p_verified THEN 'Tu ' || lower(v_label) || ' fue aprobad' || v_ending || '.'
         ELSE 'Tu ' || lower(v_label) || ' fue rechazad' || v_ending || ': ' || v_message END,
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
