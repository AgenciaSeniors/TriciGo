-- Every check records what does not hold. Columns of 00812 are read through to_jsonb, so the same
-- file runs without the migration and says what is missing.
CREATE FUNCTION pg_temp.ok(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail); END IF; END $$;
CREATE FUNCTION pg_temp.be(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true); END $$;
CREATE FUNCTION pg_temp.root() RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('role', 'none', true), set_config('request.jwt.claim.sub', '', true); END $$;
-- The private row without its key, nulls out: '{}' means that nothing of the form is left.
CREATE FUNCTION pg_temp.form(p uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_strip_nulls(to_jsonb(d)) - 'account_id' - 'resolution' - 'resolved_at' - 'resolved_by' - 'contact_erased'
    FROM public.corporate_request_details d WHERE d.account_id = p $$;
CREATE FUNCTION pg_temp.mark(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('/', to_jsonb(d)->>'resolution', left(to_jsonb(d)->>'resolved_by', 4))
    FROM public.corporate_request_details d WHERE d.account_id = p $$;
CREATE FUNCTION pg_temp.contact(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT concat('[', contact_phone, '][', contact_email, ']') FROM public.corporate_accounts WHERE id = p $$;
CREATE FUNCTION pg_temp.st(p uuid) RETURNS text LANGUAGE sql AS $$ SELECT status::text FROM public.corporate_accounts WHERE id = p $$;
-- Writes a status as the panel of before 00812 did, by id and nothing else: the code of the refusal,
-- or 'written'. Whatever it writes is undone.
CREATE FUNCTION pg_temp.try_status(p_user uuid, p uuid, p_status text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_code text; v_text text;
BEGIN
  IF p_user IS NULL THEN PERFORM pg_temp.root(); ELSE PERFORM pg_temp.be(p_user); END IF;
  BEGIN
    UPDATE public.corporate_accounts
       SET status = p_status, approved_at = CASE WHEN p_status = 'approved' THEN now() ELSE approved_at END, suspended_reason = 'Otra pestaña'
     WHERE id = p;
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN v_code := 'written';
    WHEN SQLSTATE 'P0001' THEN GET STACKED DIAGNOSTICS v_code = PG_EXCEPTION_DETAIL, v_text = MESSAGE_TEXT;
  END;
  PERFORM pg_temp.root();
  RETURN concat_ws(': ', v_code, v_text);
END $$;

-- Writes a contact on an account: the code of the refusal, or 'written'. It stays.
CREATE FUNCTION pg_temp.try_contact(p_user uuid, p uuid, p_phone text, p_email text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_code text := 'written';
BEGIN
  PERFORM pg_temp.be(p_user);
  BEGIN
    UPDATE public.corporate_accounts SET contact_phone = p_phone, contact_email = p_email WHERE id = p;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN GET STACKED DIAGNOSTICS v_code = PG_EXCEPTION_DETAIL;
  END;
  PERFORM pg_temp.root();
  RETURN v_code;
END $$;
-- The decision of the new panel, run by name so that this file also runs without the migration.
CREATE FUNCTION pg_temp.decide(p_user uuid, p uuid, p_decision text, p_reason text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM pg_temp.be(p_user);
  BEGIN
    EXECUTE 'SELECT public.admin_decide_corporate_request($1, $2, $3)' INTO v USING p, p_decision, p_reason;
  EXCEPTION WHEN undefined_function OR insufficient_privilege OR check_violation THEN v := jsonb_build_object('error', SQLSTATE);
  END;
  PERFORM pg_temp.root();
  RETURN COALESCE(v->>'error', CASE WHEN v = jsonb_build_object('success', true, 'status', p_decision) THEN 'done' ELSE v::text END);
END $$;
CREATE FUNCTION pg_temp.logged(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(concat_ws('/', action, left(admin_id::text, 4), old_values->>'status', new_values->>'status', reason), ' + ' ORDER BY created_at, action)
    FROM public.admin_actions WHERE target_id = p::text $$;

DO $old$
DECLARE
  o constant text := '00000000-0000-4000-8000-0000000000';
  n text;
BEGIN
  FOREACH n IN ARRAY ARRAY['01', '02', '03'] LOOP
    PERFORM pg_temp.ok('B1 a request decided before keeps none of its form: ' || n, pg_temp.form((o || n)::uuid) = '{}', pg_temp.form((o || n)::uuid)::text);
  END LOOP;
  PERFORM pg_temp.ok('B2 the author comes from the panel log', pg_temp.mark((o || '01')::uuid) = 'approved/cccc', pg_temp.mark((o || '01')::uuid));
  PERFORM pg_temp.ok('B2 without a log, the decision has no author', pg_temp.mark((o || '02')::uuid) = 'rejected', pg_temp.mark((o || '02')::uuid));
  PERFORM pg_temp.ok('B2 a suspended company was approved first', pg_temp.mark((o || '03')::uuid) = 'approved', pg_temp.mark((o || '03')::uuid));
  PERFORM pg_temp.ok('B2 a rejected request without a private row gets its decision', pg_temp.mark((o || '07')::uuid) = 'rejected', pg_temp.mark((o || '07')::uuid));
  PERFORM pg_temp.ok('B3 the time is the one of the log, of the approval or of the last change',
    (SELECT array_agg((to_jsonb(d)->>'resolved_at')::timestamptz ORDER BY d.account_id)
       FROM public.corporate_request_details d WHERE d.account_id::text ~ '^0{8}-.*0[1237]$')
      = ARRAY['2026-12-02 12:00:01+00', '2026-12-10 12:00+00', '2026-12-03 12:00+00', '2026-12-10 12:00+00']::timestamptz[]);
  PERFORM pg_temp.ok('B4 approved and suspended companies keep their contact',
    pg_temp.contact((o || '01')::uuid) = '[+5351111101][vieja01@example.invalid]' AND pg_temp.contact((o || '03')::uuid) = '[+5351111103][vieja03@example.invalid]');
  PERFORM pg_temp.ok('B5 rejected companies lose it', pg_temp.contact((o || '02')::uuid) = '[][]' AND pg_temp.contact((o || '07')::uuid) = '[][]',
    pg_temp.contact((o || '02')::uuid) || pg_temp.contact((o || '07')::uuid));
  PERFORM pg_temp.ok('B5 and only those are marked as erased', (SELECT array_agg((to_jsonb(d)->>'contact_erased')::boolean ORDER BY d.account_id)
       FROM public.corporate_request_details d WHERE d.account_id::text ~ '^0{8}-.*0[12347]$') = ARRAY[false, true, false, false, true]);
  PERFORM pg_temp.ok('B6 a pending request is not touched',
    pg_temp.form((o || '04')::uuid) = '{"contact_name":"Persona 04","sector":"tourism","comments":"Nota 04","requires_invoice":true}'
    AND pg_temp.mark((o || '04')::uuid) = '' AND pg_temp.contact((o || '04')::uuid) = '[+5351111104][vieja04@example.invalid]');
  PERFORM pg_temp.ok('B8 nor does a form that 00791 kept in the account stay, and a reason does',
    (SELECT array_agg(suspended_reason ORDER BY id) FROM public.corporate_accounts WHERE id IN ((o || '03')::uuid, (o || '08')::uuid)) = ARRAY['Pausa', NULL]);
  PERFORM pg_temp.ok('B7 fleets are not touched', pg_temp.contact((o || '05')::uuid) = '[+5351111105][vieja05@example.invalid]'
    AND pg_temp.contact((o || '06')::uuid) = '[+5351111106][vieja06@example.invalid]'
    AND NOT EXISTS (SELECT FROM public.corporate_request_details WHERE account_id IN ((o || '05')::uuid, (o || '06')::uuid)));
END $old$;

-- Whoever owns a company can write its contact (corporate_accounts_corp_admin_update).
DO $contact$
DECLARE
  alice constant uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  o constant text := '00000000-0000-4000-8000-0000000000';
  r text;
BEGIN
  INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by)
  SELECT (o || n)::uuid, alice, 'admin', alice FROM unnest(ARRAY['01', '02', '05', '07']) n;
  r := pg_temp.try_contact(alice, (o || '02')::uuid, '+5359999999', NULL);
  PERFORM pg_temp.ok('W1 the owner of a rejected company does not write its phone back', r = 'corporate_request_decided' AND pg_temp.contact((o || '02')::uuid) = '[][]', r);
  r := pg_temp.try_contact(alice, (o || '07')::uuid, '', 'otra@example.invalid');
  PERFORM pg_temp.ok('W1 nor its email', r = 'corporate_request_decided' AND pg_temp.contact((o || '07')::uuid) = '[][]', r);
  PERFORM pg_temp.ok('W2 leaving it blank is not writing it', pg_temp.try_contact(alice, (o || '02')::uuid, '', '') = 'written');
  r := pg_temp.try_contact(alice, (o || '01')::uuid, '+5358888888', NULL);
  PERFORM pg_temp.ok('W3 an approved company changes its own', r = 'written' AND pg_temp.contact((o || '01')::uuid) = '[+5358888888][]', r);
  PERFORM pg_temp.try_contact(alice, (o || '01')::uuid, '+5351111101', 'vieja01@example.invalid');
  r := pg_temp.try_contact(alice, (o || '05')::uuid, '+5357777777', NULL);
  PERFORM pg_temp.ok('W4 and a rejected fleet too, which kept it', r = 'written' AND pg_temp.contact((o || '05')::uuid) = '[+5357777777][]', r);
END $contact$;

DO $new$
DECLARE
  alice constant uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  bob   constant uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  carol constant uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  eve   constant uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  op    constant uuid := '00000000-0000-0000-0000-000000000011';
  refused constant text := 'corporate_request_decided: Esta solicitud ya se resolvió. Vuelve a abrirla para ver la decisión.';
  form  constant jsonb := '{"contact_name":"Ángela","sector":"tourism","employees_count_range":"1-10","estimated_rides_per_month":0,"requires_invoice":false,"preferred_payment":"cash","comments":"Llámame al 5355"}';
  ids uuid[] := '{}';
  k uuid; v uuid; w uuid; x uuid; got jsonb; was jsonb; who uuid; i int;
BEGIN
  -- Seven requests of Alice, through the real form function.
  FOR i IN 1..7 LOOP
    PERFORM pg_temp.be(alice);
    k := ('10000000-0000-4000-8000-00000000000' || i)::uuid;
    ids := ids || (public.submit_corporate_client_request_keyed(alice, k, 'Nueva ' || i, '+535222222' || i, 'nueva' || i || '@example.invalid', 'NIT', '08:00', '18:00', form)->>'id')::uuid;
  END LOOP;

  PERFORM pg_temp.be(carol);
  got := public.get_corporate_request_details(ids[1]);
  PERFORM pg_temp.ok('A1 an admin reads a pending request whole, and that deciding erases it', got = form || '{"erased_on_decision":true}', got::text);
  PERFORM pg_temp.root();
  UPDATE public.corporate_accounts SET monthly_budget_trc = 5, name = 'Nueva 1b' WHERE id = ids[1];
  PERFORM pg_temp.ok('A2 another change of a pending company erases nothing', pg_temp.form(ids[1]) = form AND pg_temp.contact(ids[1]) LIKE '[+53%');

  -- The applicant cannot decide, so cannot erase either: the guard of 00625 puts the status back.
  PERFORM pg_temp.be(alice);
  UPDATE public.corporate_accounts SET status = 'rejected' WHERE id = ids[1];
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('A3 a status written by the applicant erases nothing', pg_temp.form(ids[1]) = form
    AND (SELECT status FROM public.corporate_accounts WHERE id = ids[1]) = 'pending');

  -- A decision that is rolled back erases nothing.
  BEGIN
    PERFORM pg_temp.be(carol);
    UPDATE public.corporate_accounts SET status = 'rejected', suspended_reason = 'No' WHERE id = ids[1];
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;
  END;
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('A4 a decision that is undone gives everything back', pg_temp.form(ids[1]) = form AND pg_temp.contact(ids[1]) LIKE '[+53%');

  -- Approved, as the panel writes it.
  PERFORM pg_temp.be(carol);
  UPDATE public.corporate_accounts SET status = 'approved', approved_at = now() WHERE id = ids[1];
  got := public.get_corporate_request_details(ids[1]);
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('P1 approved: nothing of the form is left', pg_temp.form(ids[1]) = '{}', pg_temp.form(ids[1])::text);
  PERFORM pg_temp.ok('P2 approved: the phone and the email stay', pg_temp.contact(ids[1]) = '[+5352222221][nueva1@example.invalid]', pg_temp.contact(ids[1]));
  PERFORM pg_temp.ok('P3 approved: what, who and when stay', pg_temp.mark(ids[1]) = 'approved/cccc'
    AND (SELECT (to_jsonb(d)->>'resolved_at')::timestamptz FROM public.corporate_request_details d WHERE account_id = ids[1]) = now(), pg_temp.mark(ids[1]));
  PERFORM pg_temp.ok('P4 approved: the panel reads the decision and no form', got - 'resolved_at' = '{"resolution":"approved","resolved_by_name":"Carol Admin","contact_erased":false}' AND got ? 'resolved_at', got::text);

  -- Rejected.
  SELECT to_jsonb(a) INTO was FROM public.corporate_accounts a WHERE id = ids[2];
  PERFORM pg_temp.be(carol);
  UPDATE public.corporate_accounts SET status = 'rejected', suspended_reason = 'Faltan papeles' WHERE id = ids[2];
  got := public.get_corporate_request_details(ids[2]);
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('R1 rejected: nothing of the form, the phone or the email is left', pg_temp.form(ids[2]) = '{}' AND pg_temp.contact(ids[2]) = '[][]', pg_temp.contact(ids[2]));
  PERFORM pg_temp.ok('R2 rejected: the rest of the account does not change',
    (SELECT to_jsonb(a) - 'contact_phone' - 'contact_email' - 'updated_at' FROM public.corporate_accounts a WHERE id = ids[2])
      = (was || '{"status":"rejected","suspended_reason":"Faltan papeles"}') - 'contact_phone' - 'contact_email' - 'updated_at');
  PERFORM pg_temp.ok('R3 rejected: the panel reads the decision and that the contact went', got - 'resolved_at' = '{"resolution":"rejected","resolved_by_name":"Carol Admin","contact_erased":true}', got::text);
  PERFORM pg_temp.ok('R4 the other requests keep theirs', pg_temp.form(ids[3]) = form AND pg_temp.contact(ids[3]) LIKE '[+53%');

  -- Sent again after the rejection: the same id is the same request, a new one is a new company.
  PERFORM pg_temp.be(alice);
  got := public.submit_corporate_client_request_keyed(alice, '10000000-0000-4000-8000-000000000002', 'Nueva 2', '+5352222222', 'nueva2@example.invalid', 'NIT', '08:00', '18:00', form);
  v := (public.submit_corporate_client_request_keyed(alice, '20000000-0000-4000-8000-000000000002', 'Nueva 2', '+5352222222', 'nueva2@example.invalid', 'NIT', '08:00', '18:00', form || '{"comments":"Ahora sí"}')->>'id')::uuid;
  PERFORM pg_temp.root();
  -- The decision is the first one. This is how the panel of before 00812 writes: by id, whatever the status is.
  PERFORM pg_temp.ok('C1 a rejected company is not approved from an old tab', pg_temp.try_status(carol, ids[2], 'approved') = refused, pg_temp.try_status(carol, ids[2], 'approved'));
  PERFORM pg_temp.ok('C1 nor by a super admin, nor without a session', pg_temp.try_status(eve, ids[2], 'approved') = refused AND pg_temp.try_status(NULL, ids[2], 'approved') = refused);
  PERFORM pg_temp.ok('C1 nor in two steps', pg_temp.try_status(carol, ids[2], 'suspended') = refused AND pg_temp.try_status(carol, ids[2], 'pending') = refused, pg_temp.try_status(carol, ids[2], 'suspended'));
  PERFORM pg_temp.ok('C2 an approved company is not rejected from an old tab', pg_temp.try_status(carol, ids[1], 'rejected') = refused, pg_temp.try_status(carol, ids[1], 'rejected'));
  PERFORM pg_temp.ok('C2 nor is a request again', pg_temp.try_status(carol, ids[1], 'pending') = refused, pg_temp.try_status(carol, ids[1], 'pending'));
  PERFORM pg_temp.ok('C2 nor one decided before the migration', pg_temp.try_status(carol, '00000000-0000-4000-8000-000000000002', 'approved') = refused
    AND pg_temp.try_status(carol, '00000000-0000-4000-8000-000000000003', 'rejected') = refused);
  PERFORM pg_temp.ok('C3 what was refused leaves the first decision as it was',
    pg_temp.st(ids[1]) = 'approved' AND pg_temp.mark(ids[1]) = 'approved/cccc' AND pg_temp.contact(ids[1]) = '[+5352222221][nueva1@example.invalid]'
    AND pg_temp.st(ids[2]) = 'rejected' AND pg_temp.mark(ids[2]) = 'rejected/cccc' AND pg_temp.contact(ids[2]) = '[][]'
    AND (SELECT approved_at IS NULL AND suspended_reason = 'Faltan papeles' FROM public.corporate_accounts WHERE id = ids[2]));
  PERFORM pg_temp.ok('C4 a status written by the applicant is put back without an error, as before', pg_temp.try_status(alice, ids[2], 'approved') = 'written', pg_temp.try_status(alice, ids[2], 'approved'));

  PERFORM pg_temp.ok('N1 a repeated send gives the rejected account and revives nothing', (got->>'id')::uuid = ids[2] AND got->>'contact_phone' = '' AND pg_temp.form(ids[2]) = '{}', got::text);
  PERFORM pg_temp.ok('N2 a new request stores its own data', v <> ids[2] AND pg_temp.form(v) = form || '{"comments":"Ahora sí"}' AND pg_temp.contact(v) = '[+5352222222][nueva2@example.invalid]' AND pg_temp.mark(v) = '');

  -- Later changes of a company are not the decision of its request.
  SELECT to_jsonb(d) INTO was FROM public.corporate_request_details d WHERE account_id = ids[1];
  PERFORM pg_temp.be(eve);
  UPDATE public.corporate_accounts SET status = 'suspended', suspended_at = now() WHERE id = ids[1];
  PERFORM pg_temp.ok('S1 a suspended company is not rejected', pg_temp.try_status(eve, ids[1], 'rejected') = refused, pg_temp.try_status(eve, ids[1], 'rejected'));
  PERFORM pg_temp.be(eve);
  UPDATE public.corporate_accounts SET status = 'approved', suspended_at = NULL WHERE id = ids[1];
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('S1 suspending and reactivating a company work and keep its contact', pg_temp.st(ids[1]) = 'approved' AND pg_temp.contact(ids[1]) = '[+5352222221][nueva1@example.invalid]', pg_temp.contact(ids[1]));
  PERFORM pg_temp.ok('S2 and keep the first decision', was ? 'resolution' AND was = (SELECT to_jsonb(d) FROM public.corporate_request_details d WHERE account_id = ids[1]));

  -- Fleets keep their contact. The form of a company that became one still goes.
  INSERT INTO public.corporate_accounts (name, contact_phone, contact_email, created_by) VALUES ('Flota', '+5353333333', 'flota@example.invalid', alice) RETURNING id INTO w;
  INSERT INTO public.driver_fleets VALUES (w), (ids[3]);
  PERFORM pg_temp.be(carol);
  UPDATE public.corporate_accounts SET status = 'rejected' WHERE id IN (w, ids[3]);
  UPDATE public.corporate_accounts SET status = 'approved', is_fleet_owner = true WHERE id = ids[4];
  got := public.get_corporate_request_details(ids[3]);
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('F1 a rejected fleet keeps its contact and gets no private row', pg_temp.contact(w) = '[+5353333333][flota@example.invalid]' AND pg_temp.form(w) IS NULL, pg_temp.contact(w));
  PERFORM pg_temp.ok('F2 a company that became a fleet loses the form and keeps the contact', pg_temp.form(ids[3]) = '{}' AND pg_temp.contact(ids[3]) = '[+5352222223][nueva3@example.invalid]', pg_temp.contact(ids[3]));
  PERFORM pg_temp.ok('F3 approved with the fleet flag in the same change', pg_temp.form(ids[4]) = '{}' AND pg_temp.contact(ids[4]) = '[+5352222224][nueva4@example.invalid]');
  PERFORM pg_temp.ok('F4 the panel does not read the request of a fleet', got IS NULL, got::text);
  PERFORM pg_temp.ok('F5 the decision of a fleet is the first one too', pg_temp.try_status(carol, w, 'approved') = refused AND pg_temp.try_status(carol, ids[4], 'rejected') = refused
    AND pg_temp.try_status(carol, ids[4], 'suspended') = 'written', pg_temp.try_status(carol, w, 'approved'));

  -- A decision without a session (SQL, service role) has no author and still erases.
  UPDATE public.corporate_accounts SET status = 'rejected' WHERE id = ids[5];
  PERFORM pg_temp.ok('D1 a decision without a session', pg_temp.mark(ids[5]) = 'rejected' AND pg_temp.form(ids[5]) = '{}' AND pg_temp.contact(ids[5]) = '[][]', pg_temp.mark(ids[5]));
  -- Suspended before any decision: the form waits for the decision.
  UPDATE public.corporate_accounts SET status = 'suspended' WHERE id = ids[6];
  PERFORM pg_temp.ok('D2 suspended while pending is not a decision', pg_temp.form(ids[6]) = form);
  PERFORM pg_temp.ok('D2 and it can still be rejected', pg_temp.try_status(carol, ids[6], 'rejected') = 'written', pg_temp.try_status(carol, ids[6], 'rejected'));
  UPDATE public.corporate_accounts SET status = 'approved' WHERE id = ids[6];
  PERFORM pg_temp.ok('D3 and its approval is', pg_temp.form(ids[6]) = '{}' AND pg_temp.contact(ids[6]) LIKE '[+53%');

  -- An old request has no private row, and a contact can be blank without anybody having erased it.
  INSERT INTO public.corporate_accounts (name, contact_phone, created_by) VALUES ('Sin formulario', '', bob) RETURNING id INTO x;
  PERFORM pg_temp.be(carol);
  got := public.get_corporate_request_details(x);
  PERFORM pg_temp.ok('E1 a pending request without a form also says that deciding erases', got = '{"erased_on_decision":true}', got::text);
  UPDATE public.corporate_accounts SET status = 'approved', approved_at = now() WHERE id = x;
  got := public.get_corporate_request_details(x);
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('E2 an approved company without a contact did not lose it here', got->'contact_erased' = 'false', got::text);

  -- Nobody writes the form back into a decided request, and only admins read it.
  BEGIN
    UPDATE public.corporate_request_details SET contact_name = 'Otra vez' WHERE account_id = ids[2];
    PERFORM pg_temp.ok('G1 a decided request takes form data again', false);
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  FOREACH who IN ARRAY ARRAY[alice, bob, op, NULL::uuid] LOOP
    PERFORM pg_temp.be(who);
    BEGIN
      PERFORM public.get_corporate_request_details(ids[2]);
      PERFORM pg_temp.ok('G2 someone who is not an admin reads the decision', false, who::text);
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM 1 FROM public.corporate_request_details;
      PERFORM pg_temp.ok('G3 a client reads the private table', false, who::text);
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      EXECUTE format('SELECT public._close_corporate_request(%L, ''rejected'', now(), NULL)', ids[7]);
      PERFORM pg_temp.ok('G4 a client erases a request on its own', false, who::text);
    EXCEPTION WHEN insufficient_privilege OR undefined_function THEN NULL;
    END;
  END LOOP;
  PERFORM pg_temp.root();
  PERFORM pg_temp.ok('G5 a pending request nobody decided is whole', pg_temp.form(ids[7]) = form);

  -- The account deletion of 00796 still removes the row.
  UPDATE public.corporate_accounts SET created_by = '00000000-0000-0000-0000-000000000099' WHERE id = ids[2];
  UPDATE public.corporate_accounts SET created_by = '00000000-0000-0000-0000-000000000099' WHERE id IN (ids[1], ids[7]);
  PERFORM pg_temp.ok('G6 anonymizing the applicant removes the row', NOT EXISTS (SELECT FROM public.corporate_request_details WHERE account_id IN (ids[1], ids[2], ids[7])));
  PERFORM pg_temp.ok('G7 and the decision still holds without it', pg_temp.try_status(carol, ids[2], 'approved') = refused AND pg_temp.try_status(carol, ids[1], 'rejected') = refused
    AND pg_temp.try_status(carol, ids[1], 'suspended') = 'written' AND pg_temp.try_status(carol, ids[7], 'approved') = 'written', pg_temp.try_status(carol, ids[2], 'approved'));
  UPDATE public.corporate_accounts SET status = 'suspended' WHERE id = ids[1];
  PERFORM pg_temp.ok('G7 also for one that is suspended', pg_temp.try_status(carol, ids[1], 'rejected') = refused AND pg_temp.try_status(carol, ids[1], 'approved') = 'written', pg_temp.try_status(carol, ids[1], 'rejected'));
  UPDATE public.corporate_accounts SET status = 'approved' WHERE id = ids[1];
  PERFORM pg_temp.ok('G8 reactivating it does not write a decision of today', NOT EXISTS (SELECT FROM public.corporate_request_details WHERE account_id = ids[1]), pg_temp.mark(ids[1]));
END $new$;

-- The panel decides through one function: the decision and its row in the log, or neither.
DO $decide$
DECLARE
  alice constant uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  carol constant uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  eve   constant uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  op    constant uuid := '00000000-0000-0000-0000-000000000011';
  q uuid[]; r text; who uuid; j uuid;
BEGIN
  WITH n AS (INSERT INTO public.corporate_accounts (name, contact_phone, contact_email, created_by)
             SELECT 'Decidir ' || i, '+535444444' || i, 'decidir' || i || '@example.invalid', alice FROM generate_series(1, 5) i RETURNING id)
  SELECT array_agg(id) INTO q FROM n;
  INSERT INTO public.driver_fleets VALUES (q[3]);

  FOREACH who IN ARRAY ARRAY[alice, op, NULL::uuid] LOOP
    r := pg_temp.decide(who, q[1], 'approved');
    PERFORM pg_temp.ok('T1 only an admin decides', r = 'forbidden' AND pg_temp.st(q[1]) = 'pending', concat(who, ' ', r));
  END LOOP;
  r := concat_ws(' ', pg_temp.decide(carol, q[1], 'suspended'), pg_temp.decide(carol, q[1], NULL), pg_temp.decide(carol, q[1], 'rejected', '  no '),
                 pg_temp.decide(carol, q[1], 'rejected'), pg_temp.decide(carol, gen_random_uuid(), 'approved'));
  PERFORM pg_temp.ok('T2 what it does not take writes nothing', r = 'invalid_decision invalid_decision reason_required reason_required account_not_found'
    AND pg_temp.st(q[1]) = 'pending' AND pg_temp.logged(q[1]) IS NULL, r);

  r := pg_temp.decide(carol, q[1], 'approved');
  PERFORM pg_temp.ok('T3 approved, with its log', r = 'done' AND pg_temp.logged(q[1]) = 'approve_corporate/cccc/pending/approved' AND pg_temp.mark(q[1]) = 'approved/cccc'
    AND (SELECT approved_at = now() AND NOT is_fleet_owner FROM public.corporate_accounts WHERE id = q[1]), concat(r, ' ', pg_temp.logged(q[1])));
  r := pg_temp.decide(carol, q[2], 'rejected', '  Faltan papeles ');
  PERFORM pg_temp.ok('T4 rejected, with its log and its reason', r = 'done' AND pg_temp.logged(q[2]) = 'reject_corporate/cccc/pending/rejected/Faltan papeles'
    AND pg_temp.contact(q[2]) = '[][]' AND (SELECT suspended_reason = 'Faltan papeles' FROM public.corporate_accounts WHERE id = q[2]), concat(r, ' ', pg_temp.logged(q[2])));

  -- The answer was lost and the same person presses again.
  r := concat_ws(' ', pg_temp.decide(carol, q[1], 'approved'), pg_temp.decide(carol, q[2], 'rejected', 'Otro motivo'));
  PERFORM pg_temp.ok('T5 the same decision again is done, and is written once', r = 'done done' AND pg_temp.logged(q[1]) = 'approve_corporate/cccc/pending/approved'
    AND pg_temp.logged(q[2]) = 'reject_corporate/cccc/pending/rejected/Faltan papeles', concat(r, ' ', pg_temp.logged(q[2])));
  r := concat_ws(' ', pg_temp.decide(carol, q[1], 'rejected', 'Motivo'), pg_temp.decide(carol, q[2], 'approved'), pg_temp.decide(eve, q[1], 'approved'), pg_temp.decide(eve, q[2], 'rejected', 'Motivo'));
  PERFORM pg_temp.ok('T6 another decision, or the one of somebody else, is not', r = 'account_changed account_changed account_changed account_changed'
    AND pg_temp.st(q[1]) = 'approved' AND pg_temp.st(q[2]) = 'rejected', r);
  UPDATE public.corporate_accounts SET status = 'suspended' WHERE id = q[1];
  r := pg_temp.decide(carol, q[1], 'approved');
  PERFORM pg_temp.ok('T6 nor does an old tab reactivate a suspended company', r = 'account_changed' AND pg_temp.st(q[1]) = 'suspended', r);

  r := pg_temp.decide(carol, q[3], 'approved');
  PERFORM pg_temp.ok('T7 approving an account with a fleet flags it, as before', r = 'done' AND (SELECT is_fleet_owner FROM public.corporate_accounts WHERE id = q[3]), r);

  -- Without its log there is no decision, and nothing is erased.
  EXECUTE format('ALTER TABLE public.admin_actions ADD CONSTRAINT log_fails CHECK (target_id <> %L)', q[4]);
  r := pg_temp.decide(carol, q[4], 'rejected', 'Motivo');
  PERFORM pg_temp.ok('T8 the decision and its log go together', r = '23514' AND pg_temp.st(q[4]) = 'pending' AND pg_temp.contact(q[4]) = '[+5354444444][decidir4@example.invalid]', concat(r, ' ', pg_temp.st(q[4])));

  -- 00791 kept the form of an applicant who is an admin in suspended_reason.
  UPDATE public.corporate_accounts SET suspended_reason = '{"request": {"comments": "Llámame al 5355"}}' WHERE id = q[5];
  UPDATE public.corporate_accounts SET status = 'approved', approved_at = now() WHERE id = q[5];
  PERFORM pg_temp.ok('T9 the form that 00791 kept in the account goes too', (SELECT suspended_reason IS NULL FROM public.corporate_accounts WHERE id = q[5]));
END $decide$;
