INSERT INTO public.driver_profiles (id, user_id)
VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003');

INSERT INTO public.driver_documents (id, driver_id, document_type)
SELECT md5(kind::text)::uuid, '00000000-0000-4000-8000-000000000002', kind
FROM unnest(enum_range(NULL::public.document_type)) AS docs(kind);

GRANT SELECT ON public.test_http_calls TO authenticated;
SET ROLE authenticated;
SET request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';

DO $test$
DECLARE
  v_case record;
  v_id uuid;
  v_verified boolean;
  v_result jsonb;
  v_expected_title text;
  v_expected_body text;
  v_reason constant text := 'La imagen se ve borrosa.';
  v_push jsonb;
BEGIN
  FOR v_case IN
    SELECT * FROM (VALUES
      ('national_id',           'Cédula',                 'cédula',                 'verificada', 'aprobada', 'rechazada'),
      ('drivers_license',      'Licencia de conducción', 'licencia de conducción', 'verificada', 'aprobada', 'rechazada'),
      ('vehicle_registration',  'Registro del vehículo',  'registro del vehículo',  'verificado', 'aprobado', 'rechazado'),
      ('vehicle_photo',         'Foto del vehículo',      'foto del vehículo',      'verificada', 'aprobada', 'rechazada'),
      ('selfie',                'Selfie',                 'selfie',                 'verificada', 'aprobada', 'rechazada'),
      ('operating_license',     'Licencia operativa',     'licencia operativa',     'verificada', 'aprobada', 'rechazada'),
      ('future_document',       'Documento',             'documento',              'verificado', 'aprobado', 'rechazado')
    ) AS expected(kind, title_label, body_label, verified, approved, rejected)
  LOOP
    v_id := md5(v_case.kind)::uuid;
    FOREACH v_verified IN ARRAY ARRAY[true, false] LOOP
      v_result := public.ops_review_driver_document(v_id, v_verified, '  ' || v_reason || '  ');
      IF v_result IS DISTINCT FROM jsonb_build_object('success', true, 'is_verified', v_verified) THEN
        INSERT INTO rehearsal._t_fail VALUES (v_case.kind || ' review result', v_result::text);
      END IF;

      IF v_verified THEN
        v_expected_title := '✅ ' || v_case.title_label || ' ' || v_case.verified;
        v_expected_body := 'Tu ' || v_case.body_label || ' fue ' || v_case.approved || '.';
      ELSE
        v_expected_title := '⚠️ ' || v_case.title_label || ' ' || v_case.rejected;
        v_expected_body := 'Tu ' || v_case.body_label || ' fue ' || v_case.rejected || ': ' || v_reason;
      END IF;

      SELECT payload INTO v_push
      FROM public.test_http_calls
      WHERE jobname = 'ops-driver-review'
        AND payload #>> '{data,document_id}' = v_id::text
        AND payload #>> '{data,action}' = CASE WHEN v_verified THEN 'verified' ELSE 'rejected' END;

      IF (v_push->>'title', v_push->>'body') IS DISTINCT FROM (v_expected_title, v_expected_body) THEN
        INSERT INTO rehearsal._t_fail VALUES (
          v_case.kind || ' expected ' || v_expected_title || ' / ' || v_expected_body,
          COALESCE(v_push::text, 'no push')
        );
      END IF;
    END LOOP;
  END LOOP;

  v_result := public.ops_review_driver_document('00000000-0000-4000-8000-000000000099', true);
  IF v_result IS DISTINCT FROM '{"error":"document_not_found"}'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('missing document returns document_not_found', v_result::text);
  END IF;

  IF (SELECT count(*) FROM public.test_http_calls WHERE jobname = 'ops-driver-review') <> 14 THEN
    INSERT INTO rehearsal._t_fail VALUES ('exactly one push per review of an existing document', NULL);
  END IF;
END;
$test$;

RESET ROLE;
