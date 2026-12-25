-- Assert the applicant's stored details via the review RPC, not the account.
DO $test$
DECLARE
  alice constant uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  bob constant uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  carol constant uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  eve constant uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  k constant uuid := '11111111-1111-4111-8111-111111111111';
  request constant jsonb := '{"contact_name":"Ángela","sector":"tourism","employees_count_range":"1-10","estimated_rides_per_month":0,"requires_invoice":false,"preferred_payment":"cash","comments":"Texto QA"}';
  created jsonb;
  company uuid;
  reviewer uuid;
  detail text;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  created := public.submit_corporate_client_request_keyed(alice,k,'Empresa QA','+5351111111',NULL,NULL,'08:00','18:00',request);
  company := (created->>'id')::uuid;
  IF created ? 'contact_name' OR created->>'suspended_reason' IS NOT NULL OR created->>'allowed_hours_start' <> '08:00:00' THEN
    RAISE EXCEPTION 'Unexpected account fields or hours';
  END IF;
  IF (public.submit_corporate_client_request_keyed(alice,k,'Empresa QA','+5351111111',NULL,NULL,'08:00','18:00',request)->>'id')::uuid IS DISTINCT FROM company THEN
    RAISE EXCEPTION 'Replay created another account';
  END IF;
  BEGIN
    PERFORM public.submit_corporate_client_request_keyed(alice,k,'Empresa QA','+5351111111',NULL,NULL,'08:00','18:00',request || '{"contact_name":"B"}');
    RAISE EXCEPTION 'Changed contact accepted under the same key';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS detail = PG_EXCEPTION_DETAIL;
    IF detail IS DISTINCT FROM 'corporate_request_key_conflict' THEN RAISE; END IF;
  END;
  FOREACH reviewer IN ARRAY ARRAY[carol,eve] LOOP
    PERFORM set_config('request.jwt.claim.sub', reviewer::text, true);
    IF public.get_corporate_request_details(company) IS DISTINCT FROM request THEN
      RAISE EXCEPTION 'Missing or incorrect review data';
    END IF;
  END LOOP;
  FOREACH reviewer IN ARRAY ARRAY[alice,bob,'00000000-0000-0000-0000-000000000011'::uuid,
                                  '00000000-0000-0000-0000-000000000012'::uuid,NULL::uuid] LOOP
    PERFORM set_config('request.jwt.claim.sub', coalesce(reviewer::text,''), true);
    BEGIN
      PERFORM public.get_corporate_request_details(company);
      RAISE EXCEPTION 'An ordinary user read the request';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', carol::text, true);
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.corporate_request_details'::regclass)
     OR has_table_privilege('authenticated','public.corporate_request_details','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('anon','public.corporate_request_details','SELECT,INSERT,UPDATE,DELETE')
     OR has_function_privilege('anon','public.get_corporate_request_details(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Invalid grants or RLS';
  END IF;
  INSERT INTO public.driver_fleets VALUES (company);
  IF public.get_corporate_request_details(company) IS NOT NULL THEN RAISE EXCEPTION 'Linked fleet'; END IF;
  DELETE FROM public.driver_fleets WHERE corporate_account_id = company;
  UPDATE public.corporate_accounts SET is_fleet_owner = true WHERE id=company;
  IF public.get_corporate_request_details(company) IS NOT NULL THEN RAISE EXCEPTION 'Flagged fleet'; END IF;
  UPDATE public.corporate_accounts SET is_fleet_owner = false, status = 'approved' WHERE id=company;
  IF public.get_corporate_request_details(company) IS NOT NULL THEN RAISE EXCEPTION 'Closed application'; END IF;
  UPDATE public.corporate_accounts SET status='rejected', suspended_reason='Reason' WHERE id=company;
  IF public.get_corporate_request_details(company) IS NOT NULL THEN RAISE EXCEPTION 'Rejected'; END IF;
  UPDATE public.corporate_accounts SET status='suspended', suspended_reason='Paused' WHERE id=company;
  IF public.get_corporate_request_details(company) IS NOT NULL THEN RAISE EXCEPTION 'Suspended'; END IF;
  UPDATE public.corporate_accounts SET created_by='00000000-0000-0000-0000-000000000099' WHERE id=company;
  IF (SELECT suspended_reason FROM public.corporate_accounts WHERE id=company) IS DISTINCT FROM 'Paused' THEN
    RAISE EXCEPTION 'Lost the moderation reason';
  END IF;
  IF EXISTS (SELECT FROM public.corporate_request_details WHERE account_id=company) THEN
    RAISE EXCEPTION 'Anonymization retained request details';
  END IF;
END $test$;

-- Force a failure *after* registration for a new and an existing wallet.
ALTER TABLE public.corporate_request_details ADD CONSTRAINT reject_fixture CHECK (comments <> 'fail');
DO $test$
DECLARE
  alice constant uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  bob constant uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  carol constant uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  k constant uuid := '22222222-2222-4222-8222-222222222222';
  applicant uuid;
  payload jsonb;
  company uuid;
  previous_wallet jsonb;
  reason text;
BEGIN
  SELECT to_jsonb(w) INTO STRICT previous_wallet FROM public.wallet_accounts w
    WHERE user_id=alice AND account_type='corporate_cash';
  FOREACH applicant IN ARRAY ARRAY[bob,alice] LOOP
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub',applicant::text,true);
    BEGIN
      PERFORM public.submit_corporate_client_request_keyed(applicant,k,'Rollback QA','+5351111111',
        p_request=>'{"comments":"fail"}');
      RAISE EXCEPTION 'Unexpected success';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS reason = CONSTRAINT_NAME;
      IF reason <> 'reject_fixture' THEN RAISE; END IF;
    END;
    RESET ROLE;
    IF EXISTS (SELECT FROM public.corporate_accounts WHERE name='Rollback QA')
       OR EXISTS (SELECT FROM public.corporate_employees WHERE user_id=bob)
       OR EXISTS (SELECT FROM public.wallet_accounts WHERE user_id=bob)
       OR EXISTS (SELECT FROM public.corporate_request_receipts WHERE request_id=k)
       OR previous_wallet IS DISTINCT FROM (SELECT to_jsonb(w) FROM public.wallet_accounts w
                                            WHERE user_id=alice AND account_type='corporate_cash')
    THEN RAISE EXCEPTION 'Partial request after failed details write'; END IF;
  END LOOP;
  SET LOCAL ROLE authenticated;
  FOREACH applicant IN ARRAY ARRAY[alice,NULL::uuid] LOOP
    PERFORM set_config('request.jwt.claim.sub',coalesce(applicant::text,''),true);
    BEGIN
      PERFORM public.submit_corporate_client_request_keyed(bob,k,'Wrong applicant','+5351111111');
      RAISE EXCEPTION 'Wrong applicant accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',bob::text,true);
  FOREACH payload IN ARRAY ARRAY[
    '{"estimated_rides_per_month":-1}'::jsonb, '{"estimated_rides_per_month":1.5}',
    '{"estimated_rides_per_month":"1"}','{"estimated_rides_per_month":2147483648}',
    '{"requires_invoice":"false"}', '{"sector":"invalid"}', '{"comments":[]}',
    '{"preferred_payment":"invalid"}', '{"employees_count_range":"invalid"}',
    jsonb_build_object('contact_name',repeat('X',201)), jsonb_build_object('comments',repeat('X',1001)),
    jsonb_build_object('extra',repeat('X',8000))
  ] LOOP
    BEGIN
      PERFORM public.submit_corporate_client_request_keyed(bob,k,'Invalid QA','+5351111111',p_request=>payload);
      RAISE EXCEPTION 'Invalid field accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  payload := jsonb_build_object('contact_name',repeat(chr(1),200),'comments',repeat(chr(2),1000),
    'sector','gastronomy','employees_count_range','51-200','estimated_rides_per_month',2147483647,
    'preferred_payment','tricicoin','requires_invoice',true);
  company := (public.submit_corporate_client_request_keyed(bob,k,'Valid QA','+5351111111',p_request=>payload)->>'id')::uuid;
  PERFORM set_config('request.jwt.claim.sub',carol::text,true);
  IF public.get_corporate_request_details(company) IS DISTINCT FROM payload THEN
    RAISE EXCEPTION 'Full escaped input changed';
  END IF;
  company := (public.submit_corporate_client_request_keyed(carol,k,'Admin QA','+5351111111',
    p_request=>'{"contact_name":"  Ñ  ","comments":"   "}') ->> 'id')::uuid;
  IF jsonb_strip_nulls(public.get_corporate_request_details(company)) IS DISTINCT FROM '{"contact_name":"Ñ"}'::jsonb THEN
    RAISE EXCEPTION 'Incorrect blank handling';
  END IF;
  IF (SELECT suspended_reason FROM public.corporate_accounts WHERE id=company) IS NOT NULL THEN
    RAISE EXCEPTION 'Admin details in suspension reason';
  END IF;
  RESET ROLE;
  DELETE FROM public.corporate_accounts WHERE id=company;
  IF EXISTS (SELECT FROM public.corporate_request_details WHERE account_id=company) THEN
    RAISE EXCEPTION 'Deleted company retained details';
  END IF;
END $test$;
