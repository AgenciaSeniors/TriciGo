-- Checks of the 00842 rehearsal. rehearsal.t() is in helper.sql, the people in scaffold.sql.
DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002';
  cora text := 'c0000000-0000-4000-8000-000000000003'; dani text := 'd0000000-0000-4000-8000-000000000004';
  eva  text := 'e0000000-0000-4000-8000-000000000005'; fede text := 'f0000000-0000-4000-8000-000000000006';
  gil  text := '10000000-0000-4000-8000-000000000007'; olga text := '20000000-0000-4000-8000-000000000008';
  hugo text := '30000000-0000-4000-8000-000000000009'; irma text := '40000000-0000-4000-8000-000000000010';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  inv    text := 'SELECT public.create_business_invitation(%L, %L, %L)->>''id''';
  yes    text := 'SELECT public.answer_business_invitation(''{id}'', true)->>''status''';
  no     text := 'SELECT public.answer_business_invitation(''{id}'', false)->>''status''';
  revoke text := 'SELECT public.revoke_business_invitation(''{id}'')::text';
  mine   text := 'SELECT COALESCE(string_agg(business_name || ''|'' || invited_by || ''|'' || role, '','' ORDER BY id), ''none'') FROM public.get_my_business_invitations()';
  list   text := 'SELECT COALESCE(string_agg(phone || ''|'' || role || ''|'' || status, '','' ORDER BY phone), ''none'') FROM public.get_business_invitations(''aaaaaaaa-0000-4000-8000-00000000000a'')';
  -- Who somebody is in A: read by the superuser, so the answer is of the table and not of a policy.
  row_of text := 'SELECT COALESCE((SELECT role || ''|'' || is_active FROM public.corporate_employees WHERE corporate_account_id = ''aaaaaaaa-0000-4000-8000-00000000000a'' AND user_id = %L), ''no row'')';
  ride   text := 'INSERT INTO public.rides (customer_id, corporate_account_id, payment_method, ride_mode, estimated_fare_cup, estimated_fare_trc) VALUES (%L, %L, ''corporate'', ''cargo'', 1000, 1000) RETURNING ''ok''';
  -- Deleting an account, as prepare_account_deletion does: what is not the account's alone passes to the
  -- account of the deleted people, which stays an admin of A. Then the account goes.
  unstaff text := 'SU SELECT public.anonymize_user_references(''b0000000-0000-4000-8000-000000000002'')';
  leave  text := 'DELETE FROM public.users WHERE id = ''';
  block  text := 'SU UPDATE public.users SET is_active = false WHERE id = ''b0000000-0000-4000-8000-000000000002''';
  g      text;  -- an open invitation for Gil
BEGIN
  g := format(inv, a, '5000 0007', 'employee');

  -- ── Who may invite, and what they are told. ──
  PERFORM rehearsal.t('I1 a company admin invites a number', ana, 'authenticated', format('SELECT (public.create_business_invitation(%L, %L, %L) - ''id'' - ''created_at'' - ''expires_at'')::text', a, '5000 0007', 'employee'), '{"role": "employee", "phone": "+5350000007", "status": "pending"}');
  PERFORM rehearsal.t('I1a for seven days', ana, NULL, g || ' ;; SELECT (expires_at - created_at)::text FROM public.business_invitations', '7 days');
  PERFORM rehearsal.t('I2 a number without an account gets the same answer', ana, 'authenticated', format('SELECT (public.create_business_invitation(%L, %L, %L) - ''id'' - ''created_at'' - ''expires_at'')::text', a, '+53 5999 9999', 'employee'), '{"role": "employee", "phone": "+5359999999", "status": "pending"}');
  PERFORM rehearsal.t('I3 and so does one that somebody wrote and nobody confirmed', ana, 'authenticated', format('SELECT (public.create_business_invitation(%L, %L, %L) - ''id'' - ''created_at'' - ''expires_at'')::text', a, '50000009', 'admin'), '{"role": "admin", "phone": "+5350000009", "status": "pending"}');
  PERFORM rehearsal.t('I4 the second admin may too', beto, 'authenticated', format('SELECT (public.create_business_invitation(%L, %L) ->> ''role'')', a, '50000007'), 'employee');
  PERFORM rehearsal.t('I5 an employee may not', cora, 'authenticated', g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I5a nor an admin whose account is blocked', beto, 'authenticated', block || ' ;; ' || g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I6 nor a former one', fede, 'authenticated', g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I7 nor the admin of another company', dani, 'authenticated', g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I8 nor a stranger', gil, 'authenticated', g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I9 nor staff of TriciGo', eva, 'authenticated', g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I10 nor an operator', olga, 'authenticated', g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I11 nor the key of the server without a person', NULL, 'service_role', g, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('I12 nor the publishable key', NULL, 'anon', g, '42501:permission denied for function create_business_invitation');
  PERFORM rehearsal.t('I13 an ordinary company adds people as always', dani, 'authenticated', format(inv, b, '50000007', 'employee'), 'P0001:corporate_not_pilot');
  PERFORM rehearsal.t('I14 a company that is not approved does not', ana, 'authenticated', format('SU UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L', a) || ' ;; ' || g, 'P0001:corporate_not_approved');
  PERFORM rehearsal.t('I15 a landline gets no code', ana, 'authenticated', format(inv, a, '78301234', 'employee'), 'P0001:corporate_invitation_phone');
  PERFORM rehearsal.t('I16 nor half a number', ana, 'authenticated', format(inv, a, '5000', 'employee'), 'P0001:corporate_invitation_phone');
  PERFORM rehearsal.t('I17 a number the account search reads as another one is refused', ana, 'authenticated', format(inv, a, '+50000007', 'employee'), 'P0001:corporate_invitation_phone');
  PERFORM rehearsal.t('I18 nothing is not a number', ana, 'authenticated', format('SELECT public.create_business_invitation(%L, NULL)', a), 'P0001:corporate_invitation_phone');
  PERFORM rehearsal.t('I19 a number of another country', ana, 'authenticated', format('SELECT public.create_business_invitation(%L, %L)->>''phone''', a, '+1 (305) 555-0142'), '+13055550142');
  PERFORM rehearsal.t('I20 another role does not exist', ana, 'authenticated', format(inv, a, '50000007', 'owner'), 'P0001:corporate_invitation_role');
  PERFORM rehearsal.t('I21 who works there is not invited', ana, 'authenticated', format(inv, a, '50000003', 'employee'), 'P0001:corporate_already_member');
  PERFORM rehearsal.t('I22 somebody who wrote the number of an employee does not change that', ana, 'authenticated', 'SU UPDATE public.users SET phone = ''+5350000003'' WHERE full_name = ''Hugo'' ;; ' || format(inv, a, '50000003', 'employee'), 'P0001:corporate_already_member');
  PERFORM rehearsal.t('I23 inviting creates no staff', ana, NULL, g || ' ;; ' || format(row_of, gil), 'no row');

  -- ── Asked twice, and with another role. ──
  PERFORM rehearsal.t('R1 twice is one invitation', ana, NULL, g || ' ;; ' || g || ' ;; SELECT count(*) || ''|'' || (min(id::text) = ''{id}'') FROM public.business_invitations', '1|true');
  PERFORM rehearsal.t('R2 and one push', ana, NULL, g || ' ;; ' || g || ' ;; SELECT count(*)::text FROM public.http_calls', '1');
  PERFORM rehearsal.t('R3 by the other admin too', ana, NULL, g || ' ;; AS ' || beto || ' ;; ' || g || ' ;; SELECT count(*)::text FROM public.business_invitations', '1');
  PERFORM rehearsal.t('R4 with another role it says that there is one', ana, 'authenticated', g || ' ;; ' || format(inv, a, '50000007', 'admin'), 'P0001:corporate_invitation_pending');
  PERFORM rehearsal.t('R5 after one that is over, a new one', ana, NULL, g || ' ;; UPDATE public.business_invitations SET expires_at = now() WHERE id = ''{id}'' RETURNING ''old'' ;; ' || g || ' ;; SELECT string_agg(status, '','' ORDER BY status) FROM public.business_invitations', 'expired,pending');

  -- ── The push. ──
  PERFORM rehearsal.t('P1 who has the number hears of it, with nothing the company typed', ana, NULL, g || ' ;; SELECT label || ''|'' || (body->''user_ids''->>0) || ''|'' || (body->''data''->>''type'') || ''|'' || (body->>''body'') FROM public.http_calls',
    'business-invitation|' || gil || '|business_invitation|Ana P. te invitó a su negocio en TriciGo. Para responder, entra a tricigo.com y abre Perfil, Cuentas corporativas.');
  PERFORM rehearsal.t('P1a and it goes to send-push with the key of the server', ana, NULL, g || ' ;; SELECT url || ''|'' || (headers->>''Authorization'') || ''|'' || (headers->>''apikey'') FROM public.http_calls', 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push|Bearer key|key');
  PERFORM rehearsal.t('P2 a number nobody confirmed reaches nobody', ana, NULL, format(inv, a, '50000009', 'employee') || ' ;; SELECT count(*)::text FROM public.http_calls', '0');
  PERFORM rehearsal.t('P3 a push that fails leaves the invitation and a record', ana, NULL, 'SELECT set_config(''test.no_key'', ''x'', true) ;; ' || g || ' ;; SELECT (SELECT count(*) FROM public.business_invitations) || ''|'' || (SELECT string_agg(rpc || '' '' || outcome, '','') FROM public.rpc_log)', '1|_business_invitation_push push_failed');
  PERFORM rehearsal.t('P4 the admin hears of a yes', ana, NULL, g || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; SELECT (body->''user_ids''->>0) || ''|'' || (body->>''body'') FROM public.http_calls ORDER BY n DESC LIMIT 1', ana || '|Gil ya es parte de tu negocio en TriciGo.');
  PERFORM rehearsal.t('P5 and of a no from their list only', ana, NULL, g || ' ;; AS ' || gil || ' ;; ' || no || ' ;; SELECT count(*)::text FROM public.http_calls', '1');

  -- ── Who sees it. ──
  PERFORM rehearsal.t('M1 who confirmed the number sees it', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; ' || mine, 'Empresa A|Ana P.|employee');
  PERFORM rehearsal.t('M2 nobody else does', ana, 'authenticated', g || ' ;; AS ' || cora || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('M3 not even who wrote that number in their profile', ana, 'authenticated', g || ' ;; SU UPDATE public.users SET phone = ''+5350000007'' WHERE full_name = ''Hugo'' ;; AS ' || hugo || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('M4 nor who has not confirmed theirs', ana, 'authenticated', format(inv, a, '50000009', 'employee') || ' ;; AS ' || hugo || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('M5 until they do', ana, 'authenticated', format(inv, a, '50000009', 'employee') || ' ;; SU UPDATE auth.users SET phone_confirmed_at = now() WHERE phone = ''5350000009'' ;; AS ' || hugo || ' ;; ' || mine, 'Empresa A|Ana P.|employee');
  PERFORM rehearsal.t('M6 a number of another country', ana, 'authenticated', format(inv, a, '+13055550142', 'admin') || ' ;; AS ' || irma || ' ;; ' || mine, 'Empresa A|Ana P.|admin');
  PERFORM rehearsal.t('M7 a blocked account sees nothing', ana, 'authenticated', g || ' ;; SU UPDATE public.users SET is_active = false WHERE full_name = ''Gil'' ;; AS ' || gil || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('M8 the publishable key cannot ask', NULL, 'anon', mine, '42501:permission denied for function get_my_business_invitations');
  PERFORM rehearsal.t('M8a the name of a company cannot carry a message', ana, 'authenticated', g || ' ;; SU UPDATE public.corporate_accounts SET name = repeat(''x'', 5000) ;; AS ' || gil || ' ;; SELECT max(length(business_name))::text FROM public.get_my_business_invitations()', '80');
  PERFORM rehearsal.t('M9 the table is closed', gil, 'authenticated', 'SELECT count(*)::text FROM public.business_invitations', '42501:permission denied for table business_invitations');
  PERFORM rehearsal.t('M10 also to write', ana, 'authenticated', format('INSERT INTO public.business_invitations (corporate_account_id, phone, role, invited_by) VALUES (%L, ''+5350000007'', ''admin'', %L)', a, ana), '42501:permission denied for table business_invitations');
  PERFORM rehearsal.t('M11 a company out of the pilot shows none', ana, 'authenticated', g || ' ;; SU UPDATE public.business_pilot_accounts SET enrolled = false ;; AS ' || gil || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('M12 nor a suspended one', ana, 'authenticated', g || format(' ;; SU UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L', a) || ' ;; AS ' || gil || ' ;; ' || mine, 'none');

  PERFORM rehearsal.t('L1 the list of the company', ana, 'authenticated', g || ' ;; ' || format(inv, a, '50000009', 'admin') || ' ;; ' || list, '+5350000007|employee|pending,+5350000009|admin|pending');
  PERFORM rehearsal.t('L2 its other admin reads it', ana, 'authenticated', g || ' ;; AS ' || beto || ' ;; ' || list, '+5350000007|employee|pending');
  PERFORM rehearsal.t('L3 an employee does not', cora, 'authenticated', list, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('L4 nor another company', dani, 'authenticated', list, 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('L5 an accepted one is staff, not a row here', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; AS ' || ana || ' ;; ' || list, 'none');
  PERFORM rehearsal.t('L6 one turned down says so', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; ' || no || ' ;; AS ' || ana || ' ;; ' || list, '+5350000007|employee|declined');
  PERFORM rehearsal.t('L7 and one that is over', ana, 'authenticated', g || ' ;; SU UPDATE public.business_invitations SET expires_at = now() ;; ' || list, '+5350000007|employee|expired');
  PERFORM rehearsal.t('L8 only the last one of a number', ana, 'authenticated', g || ' ;; SU UPDATE public.business_invitations SET expires_at = now(), created_at = now() - interval ''8 days'' ;; ' || g || ' ;; ' || list, '+5350000007|employee|pending');
  PERFORM rehearsal.t('L9 after two weeks it is not news', ana, 'authenticated', g || ' ;; SU UPDATE public.business_invitations SET expires_at = now(), created_at = now() - interval ''15 days'' ;; ' || list, 'none');

  -- ── Yes and no. ──
  PERFORM rehearsal.t('A1 a yes makes them staff, with the role of the invitation', ana, NULL, format(inv, a, '50000007', 'admin') || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; ' || format(row_of, gil), 'admin|true');
  PERFORM rehearsal.t('A2 and tells which company', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; SELECT public.answer_business_invitation(''{id}'', true)::text', format('{"status": "accepted", "corporate_account_id": "%s"}', a));
  PERFORM rehearsal.t('A3 a no does not', ana, NULL, g || ' ;; AS ' || gil || ' ;; ' || no || ' ;; ' || format(row_of, gil), 'no row');
  PERFORM rehearsal.t('A4 somebody else cannot answer it', ana, 'authenticated', g || ' ;; AS ' || cora || ' ;; ' || yes, 'P0001:corporate_invitation_not_found');
  PERFORM rehearsal.t('A5 nor who wrote the number', ana, 'authenticated', g || ' ;; SU UPDATE public.users SET phone = ''+5350000007'' WHERE full_name = ''Hugo'' ;; AS ' || hugo || ' ;; ' || yes, 'P0001:corporate_invitation_not_found');
  PERFORM rehearsal.t('A6 nor the admin who sent it', ana, 'authenticated', g || ' ;; ' || yes, 'P0001:corporate_invitation_not_found');
  PERFORM rehearsal.t('A7 one that does not exist gets the same answer', gil, 'authenticated', 'SELECT public.answer_business_invitation(gen_random_uuid(), true)', 'P0001:corporate_invitation_not_found');
  PERFORM rehearsal.t('A8 nor without a session', NULL, 'service_role', 'SELECT public.answer_business_invitation(gen_random_uuid(), true)', 'P0001:corporate_invitation_not_found');
  PERFORM rehearsal.t('A9 nor the publishable key', NULL, 'anon', 'SELECT public.answer_business_invitation(gen_random_uuid(), true)', '42501:permission denied for function answer_business_invitation');
  PERFORM rehearsal.t('A10 the number moved to another account: the new one answers', ana, NULL, g || ' ;; UPDATE auth.users SET phone = ''5359990000'' WHERE phone = ''5350000007'' RETURNING ''old'' ;; UPDATE auth.users SET phone = ''5350000007'', phone_confirmed_at = now() WHERE phone = ''5350000009'' RETURNING ''new'' ;; AS ' || gil || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('A11 a yes twice is the same yes', ana, NULL, g || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; ' || yes || ' ;; SELECT count(*)::text FROM public.http_calls', '2');
  PERFORM rehearsal.t('A12 a yes after a no is not', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; ' || no || ' ;; ' || yes, 'P0001:corporate_invitation_answered');
  PERFORM rehearsal.t('A12a nor the yes of who had the number before', ana, NULL, g || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; UPDATE auth.users SET phone = ''5359990000'' WHERE phone = ''5350000007'' RETURNING ''old'' ;; UPDATE auth.users SET phone = ''5350000007'', phone_confirmed_at = now() WHERE phone = ''5350000009'' RETURNING ''new'' ;; AS ' || hugo || ' ;; ' || yes, 'P0001:corporate_invitation_answered');
  PERFORM rehearsal.t('A13 one that is over', ana, 'authenticated', g || ' ;; SU UPDATE public.business_invitations SET expires_at = now() ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_expired');
  PERFORM rehearsal.t('A14 and it left their page', ana, 'authenticated', g || ' ;; SU UPDATE public.business_invitations SET expires_at = now() ;; AS ' || gil || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('A15 one of an admin who no longer is', beto, 'authenticated', g || ' ;; SU UPDATE public.corporate_employees SET is_active = false WHERE corporate_account_id = ''aaaaaaaa-0000-4000-8000-00000000000a'' AND user_id = ''b0000000-0000-4000-8000-000000000002'' ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_expired');
  PERFORM rehearsal.t('A16 also of one who is only an employee now', beto, 'authenticated', g || ' ;; SU UPDATE public.corporate_employees SET role = ''employee'' WHERE corporate_account_id = ''aaaaaaaa-0000-4000-8000-00000000000a'' AND user_id = ''b0000000-0000-4000-8000-000000000002'' ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_expired');
  PERFORM rehearsal.t('A16a or whose account is blocked', beto, 'authenticated', g || ' ;; ' || block || ' ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_expired');
  PERFORM rehearsal.t('A17 a company that left the pilot', ana, 'authenticated', g || ' ;; SU UPDATE public.business_pilot_accounts SET enrolled = false ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_closed');
  PERFORM rehearsal.t('A18 or was suspended', ana, 'authenticated', g || format(' ;; SU UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L', a) || ' ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_closed');
  PERFORM rehearsal.t('A19 a no still counts there', ana, 'authenticated', g || format(' ;; SU UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L', a) || ' ;; AS ' || gil || ' ;; ' || no, 'declined');
  PERFORM rehearsal.t('A20 an answer that says nothing is not a no', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; SELECT public.answer_business_invitation(''{id}'', NULL)', 'P0001:corporate_invitation_answer');
  PERFORM rehearsal.t('A21 a former employee comes back', ana, NULL, format(inv, a, '50000006', 'employee') || ' ;; AS ' || fede || ' ;; ' || yes || ' ;; ' || format(row_of, fede), 'employee|true');
  PERFORM rehearsal.t('A22 to one row', ana, NULL, format(inv, a, '50000006', 'employee') || ' ;; AS ' || fede || ' ;; ' || yes || ' ;; SELECT count(*)::text FROM public.corporate_employees WHERE user_id = ''f0000000-0000-4000-8000-000000000006''', '1');
  PERFORM rehearsal.t('A23 who got in some other way meanwhile keeps their role', ana, NULL, g || format(' ;; INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES (%L, %L, ''admin'', %L) RETURNING ''in''', a, gil, ana) || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; ' || format(row_of, gil), 'admin|true');
  PERFORM rehearsal.t('A24 a yes gives no way to charge the business', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; ' || format(ride, gil, a), 'P0001:corporate_pilot_only');
  PERFORM rehearsal.t('A25 and still nobody is added directly', ana, 'authenticated', format('INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES (%L, %L, ''employee'', %L)', a, gil, ana), 'P0001:corporate_pilot_invitation_required');

  -- ── Taking it back. ──
  PERFORM rehearsal.t('V1 the company takes it back', ana, 'authenticated', g || ' ;; ' || revoke || ' ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_canceled');
  PERFORM rehearsal.t('V2 and it leaves both lists', ana, 'authenticated', g || ' ;; ' || revoke || ' ;; ' || list, 'none');
  PERFORM rehearsal.t('V3 for the person too', ana, 'authenticated', g || ' ;; ' || revoke || ' ;; AS ' || gil || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('V4 the other admin may', ana, 'authenticated', g || ' ;; AS ' || beto || ' ;; ' || revoke, '');
  PERFORM rehearsal.t('V5 an employee may not', ana, 'authenticated', g || ' ;; AS ' || cora || ' ;; ' || revoke, 'P0001:corporate_invitation_not_found');
  PERFORM rehearsal.t('V6 nor another company', ana, 'authenticated', g || ' ;; AS ' || dani || ' ;; ' || revoke, 'P0001:corporate_invitation_not_found');
  PERFORM rehearsal.t('V7 after a yes the person is removed from the staff instead', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; ' || yes || ' ;; AS ' || ana || ' ;; ' || revoke, 'P0001:corporate_invitation_accepted');
  PERFORM rehearsal.t('V8 one turned down can be cleared', ana, 'authenticated', g || ' ;; AS ' || gil || ' ;; ' || no || ' ;; AS ' || ana || ' ;; ' || revoke || ' ;; ' || list, 'none');
  PERFORM rehearsal.t('V9 with another role after that', ana, 'authenticated', g || ' ;; ' || revoke || format(' ;; SELECT public.create_business_invitation(%L, ''50000007'', ''admin'')->>''role''', a), 'admin');

  -- ── Limits. ──
  IF to_regclass('public.business_invitations') IS NOT NULL THEN
    INSERT INTO public.business_invitations (corporate_account_id, phone, role, status, invited_by, created_at)
      SELECT a::uuid, '+5355' || lpad(n::text, 6, '0'), 'employee', 'revoked', ana::uuid, now() - interval '23 hours' FROM generate_series(1, 49) n;
  END IF;
  PERFORM rehearsal.t('X1 the 50th of the day goes out', ana, 'authenticated', g || ' ;; SELECT ''ok''', 'ok');
  PERFORM rehearsal.t('X2 the 51st waits, taken back or not', ana, 'authenticated', g || ' ;; ' || revoke || ' ;; ' || format(inv, a, '50000009', 'employee'), 'P0001:corporate_invitation_day_limit');
  PERFORM rehearsal.t('X3 until those of yesterday are a day old', ana, 'authenticated', 'SU UPDATE public.business_invitations SET created_at = now() - interval ''25 hours'' ;; ' || g || ' ;; ' || format(inv, a, '50000009', 'employee') || ' ;; SELECT ''ok''', 'ok');
  PERFORM rehearsal.t('X4 one more for a number that has one is not counted', ana, 'authenticated', g || ' ;; ' || g || ' ;; SELECT ''ok''', 'ok');
  PERFORM rehearsal.t('X5 three to a number in 30 days', ana, 'authenticated', 'SU UPDATE public.business_invitations SET phone = ''+5350000007'', created_at = now() - interval ''29 days'' WHERE phone IN (''+5355000001'', ''+5355000002'', ''+5355000003'') ;; ' || g, 'P0001:corporate_invitation_phone_limit');
  PERFORM rehearsal.t('X6 and the fourth when they pass', ana, 'authenticated', 'SU UPDATE public.business_invitations SET phone = ''+5350000007'', created_at = now() - interval ''31 days'' WHERE phone IN (''+5355000001'', ''+5355000002'', ''+5355000003'') ;; ' || g || ' ;; SELECT ''ok''', 'ok');

  -- ── What is left behind. ──
  PERFORM rehearsal.t('Z1 while an account is being deleted its invitations are worth nothing', beto, NULL, g || ' ;; ' || unstaff || ' ;; AS ' || gil || ' ;; ' || mine, 'none');
  PERFORM rehearsal.t('Z2 nor to answer', beto, NULL, g || ' ;; ' || unstaff || ' ;; AS ' || gil || ' ;; ' || yes, 'P0001:corporate_invitation_expired');
  PERFORM rehearsal.t('Z3 and they go with it', beto, NULL, g || ' ;; ' || unstaff || ' ;; SU ' || leave || beto || ''' ;; SELECT count(*)::text FROM public.business_invitations WHERE phone = ''+5350000007''', '0');
  PERFORM rehearsal.t('Z4 as the number of somebody who answered and then left', ana, NULL, g || ' ;; AS ' || gil || ' ;; ' || no || format(' ;; SU SELECT public.anonymize_user_references(%L)', gil) || ' ;; SU ' || leave || gil || ''' ;; SELECT count(*)::text FROM public.business_invitations WHERE phone = ''+5350000007''', '0');
  PERFORM rehearsal.t('Z5 the job deletes them after 31 days and no sooner', ana, NULL, 'UPDATE public.business_invitations SET created_at = now() - CASE phone WHEN ''+5355000001'' THEN interval ''32 days'' ELSE interval ''30 days 12 hours'' END RETURNING ''aged'' ;; SU DO $j$ BEGIN EXECUTE (SELECT command FROM cron.job WHERE jobname = ''prune-business-invitations''); END $j$ ;; SELECT count(*)::text FROM public.business_invitations', '48');
END
$tests$;
