-- Checks of the 00843 rehearsal. rehearsal.t() is in ../00842/helper.sql, the people in ../00842/scaffold.sql:
-- in pilot company A, Ana (creator) and Beto are admins, Cora and Gil employees, Fede a former one. Dani owns
-- B, an ordinary company where Cora works too. Hugo belongs to nobody, Eva is a platform admin, Olga an operator.
-- The constraint a statement breaks.
CREATE OR REPLACE FUNCTION public.violates(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_name text;
BEGIN
  EXECUTE p_sql; RETURN 'none';
EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS v_name = CONSTRAINT_NAME; RETURN v_name;
END $f$;

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002';
  cora text := 'c0000000-0000-4000-8000-000000000003'; dani text := 'd0000000-0000-4000-8000-000000000004';
  eva  text := 'e0000000-0000-4000-8000-000000000005'; fede text := 'f0000000-0000-4000-8000-000000000006';
  gil  text := '10000000-0000-4000-8000-000000000007'; olga text := '20000000-0000-4000-8000-000000000008';
  hugo text := '30000000-0000-4000-8000-000000000009';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  add_  text := 'INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng, instructions) VALUES (%L, %L, ''Calle 23 #55, Vedado'', 23.14, -82.38, ''Toca el timbre'') RETURNING id::text';
  vedado text; playa text;
  names text := 'SELECT COALESCE(string_agg(name || CASE WHEN is_active THEN '''' ELSE ''(-)'' END, '','' ORDER BY name, is_active DESC), ''none'') FROM public.business_pickups';
  off_  text := 'UPDATE public.business_pickups SET is_active = false WHERE id = ''{id}'' RETURNING ''ok''';
  give  text := 'UPDATE public.corporate_employees SET can_book = true WHERE corporate_account_id = %L AND user_id = %L AND is_active RETURNING ''ok''';
  may   text := 'SELECT COALESCE((SELECT can_book::text FROM public.corporate_employees WHERE corporate_account_id = %L AND user_id = %L), ''no row'')';
  mine  text := 'SELECT COALESCE(string_agg(name || ''|'' || status || ''|'' || role || ''|'' || can_book, '','' ORDER BY name), ''none'') FROM public.get_my_businesses()';
  row_  text := 'SELECT COALESCE(string_agg(name || ''|'' || monthly_budget_trc || ''|'' || current_month_spent, '','' ORDER BY name), ''none'') FROM public.corporate_accounts';
  staff text := 'SELECT count(*)::text FROM public.corporate_employees';
  -- What an installed app and /book ask for: the companies of a person, with the whole row of each.
  old_app text := 'SELECT COALESCE(string_agg(ca.name, '','' ORDER BY ca.name), ''none'') FROM public.corporate_employees e LEFT JOIN public.corporate_accounts ca ON ca.id = e.corporate_account_id WHERE e.user_id = %L AND e.is_active';
  block  text := 'SU UPDATE public.users SET is_active = false WHERE id = ''b0000000-0000-4000-8000-000000000002''';
  enroll_b text := 'SU INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled) VALUES (''bbbbbbbb-0000-4000-8000-00000000000b'', true)';
  v_bad record;
BEGIN
  vedado := format(add_, a, 'Vedado'); playa := format(add_, a, 'Playa');

  -- ── The places: the admin keeps them. ──
  PERFORM rehearsal.t('P1 a company admin adds two', ana, 'authenticated', vedado || ' ;; ' || playa || ' ;; ' || names, 'Playa,Vedado');
  PERFORM rehearsal.t('P2 the second admin too', beto, 'authenticated', vedado || ' ;; ' || names, 'Vedado');
  PERFORM rehearsal.t('P3 without reading back who made it', ana, 'authenticated', vedado || ' ;; SELECT CASE WHEN has_column_privilege(''public.business_pickups'', ''created_by'', ''SELECT'') THEN ''reads it'' ELSE ''ok'' END', 'ok');
  PERFORM rehearsal.t('P3a which nobody reads from outside', cora, 'authenticated', 'SELECT created_by::text FROM public.business_pickups', '42501:permission denied for table business_pickups');
  PERFORM rehearsal.t('P3b and the server has', ana, NULL, vedado || ' ;; SELECT created_by::text FROM public.business_pickups', ana);
  PERFORM rehearsal.t('P4 nobody signs it for somebody else', ana, 'authenticated', format('INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng, created_by) VALUES (%L, ''X'', ''Y'', 23.1, -82.3, %L)', a, beto), '42501:permission denied for table business_pickups');
  PERFORM rehearsal.t('P5 an employee does not', cora, 'authenticated', vedado, '42501:new row violates row-level security policy for table "business_pickups"');
  PERFORM rehearsal.t('P6 nor a former one', fede, 'authenticated', vedado, '42501:new row violates row-level security policy for table "business_pickups"');
  PERFORM rehearsal.t('P7 nor the admin of another company', dani, 'authenticated', vedado, '42501:new row violates row-level security policy for table "business_pickups"');
  PERFORM rehearsal.t('P8 nor staff of TriciGo', eva, 'authenticated', vedado, '42501:new row violates row-level security policy for table "business_pickups"');
  PERFORM rehearsal.t('P9 nor a stranger', hugo, 'authenticated', vedado, '42501:new row violates row-level security policy for table "business_pickups"');
  PERFORM rehearsal.t('P10 nor the publishable key', NULL, 'anon', vedado, '42501:permission denied for table business_pickups');
  PERFORM rehearsal.t('P11 an ordinary company has none, also asked without reading it back', dani, 'authenticated', format('SELECT public.violates(%L)', format('INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng) VALUES (%L, ''Local'', ''Calle 8'', 23.1, -82.3)', b)), '42501:new row violates row-level security policy for table "business_pickups"');
  PERFORM rehearsal.t('P12 the admin changes all of it', ana, 'authenticated', vedado || ' ;; UPDATE public.business_pickups SET name = ''Vedado 2'', address = ''Línea y 8'', lat = 23.15, lng = -82.39, instructions = NULL, is_active = true WHERE id = ''{id}'' RETURNING ''ok'' ;; SELECT name || ''|'' || address || ''|'' || lat || ''|'' || lng || ''|'' || COALESCE(instructions, ''-'') FROM public.business_pickups', 'Vedado 2|Línea y 8|23.15|-82.39|-');
  PERFORM rehearsal.t('P13 but not of which company it is', beto, 'authenticated', vedado || ' ;; UPDATE public.business_pickups SET corporate_account_id = ''dddddddd-0000-4000-8000-00000000000d''', '42501:permission denied for table business_pickups');
  PERFORM rehearsal.t('P14 an employee does not', ana, 'authenticated', vedado || ' ;; AS ' || cora || ' ;; UPDATE public.business_pickups SET name = ''Mía'' RETURNING ''taken'' ;; SELECT ''asked'' ;; ' || names, 'Vedado');
  PERFORM rehearsal.t('P15 nor another company', ana, 'authenticated', vedado || ' ;; AS ' || dani || ' ;; UPDATE public.business_pickups SET name = ''Mía'' RETURNING ''taken'' ;; AS ' || ana || ' ;; ' || names, 'Vedado');
  PERFORM rehearsal.t('P16 out of use it keeps its row', ana, 'authenticated', vedado || ' ;; ' || off_ || ' ;; ' || names, 'Vedado(-)');
  PERFORM rehearsal.t('P17 and nobody deletes it', ana, 'authenticated', vedado || ' ;; DELETE FROM public.business_pickups', '42501:permission denied for table business_pickups');
  PERFORM rehearsal.t('P18 two in use do not share a name', ana, 'authenticated', vedado || ' ;; ' || format(add_, a, 'VEDADO'), '23505:duplicate key value violates unique constraint "business_pickups_name_key"');
  PERFORM rehearsal.t('P18a but two businesses do', ana, 'authenticated', enroll_b || ' ;; ' || vedado || ' ;; AS ' || dani || ' ;; ' || format(add_, b, 'Vedado') || ' ;; ' || names, 'Vedado');
  PERFORM rehearsal.t('P19 one out of use leaves it free', ana, 'authenticated', vedado || ' ;; ' || off_ || ' ;; ' || format(add_, a, 'Vedado') || ' ;; ' || names, 'Vedado,Vedado(-)');
  FOR v_bad IN SELECT * FROM (VALUES
      ('P20 a point outside Cuba is refused', '''Miami'', ''Calle 8'', 25.76, -80.19, NULL', 'business_pickups_lat_check'),
      ('P21 to the side too', '''Local'', ''Calle 8'', 23.1, -86, NULL', 'business_pickups_lng_check'),
      ('P21a below it', '''Local'', ''Calle 8'', 19.2, -82.3, NULL', 'business_pickups_lat_check'),
      ('P21b and past Maisí', '''Local'', ''Calle 8'', 20.2, -73.7, NULL', 'business_pickups_lng_check'),
      ('P21c a tab in the name', 'E''Vedado\t2'', ''Calle 8'', 23.1, -82.3, NULL', 'business_pickups_name_check'),
      ('P21d an address of a new line', '''Local'', E''\n'', 23.1, -82.3, NULL', 'business_pickups_address_check'),
      ('P21e instructions of a space that is not one', '''Local'', ''Calle 8'', 23.1, -82.3, chr(160)', 'business_pickups_instructions_check'),
      ('P21f a name of 61', 'repeat(''a'', 61), ''Calle 8'', 23.1, -82.3, NULL', 'business_pickups_name_check'),
      ('P21g an address of 501', '''Local'', repeat(''a'', 501), 23.1, -82.3, NULL', 'business_pickups_address_check'),
      ('P21h instructions of 201', '''Local'', ''Calle 8'', 23.1, -82.3, repeat(''a'', 201)', 'business_pickups_instructions_check'),
      ('P22 and a point that is not a number', '''Local'', ''Calle 8'', ''NaN'', -82.3, NULL', 'business_pickups_lat_check'),
      ('P23 a name of spaces', '''  '', ''Calle 8'', 23.1, -82.3, NULL', 'business_pickups_name_check'),
      ('P24 no address', '''Local'', '''', 23.1, -82.3, NULL', 'business_pickups_address_check'),
      ('P25 instructions of nothing: NULL says that', '''Local'', ''Calle 8'', 23.1, -82.3, ''''', 'business_pickups_instructions_check')) x(name, vals, want) LOOP
    PERFORM rehearsal.t(v_bad.name, ana, 'authenticated', format('SELECT public.violates(%L)', format('INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng, instructions) VALUES (%L, %s)', a, v_bad.vals)), v_bad.want);
  END LOOP;
  PERFORM rehearsal.t('P26 with 200 there is no room for another', ana, 'authenticated', format('SU INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng, is_active, created_by) SELECT %L, ''L'' || n, ''Calle'', 23.1, -82.3, false, %L FROM generate_series(1, 200) n', a, ana) || ' ;; ' || vedado, 'P0001:corporate_pickup_limit');

  PERFORM rehearsal.t('P27 the 200 of one company are not of another', ana, 'authenticated', enroll_b || format(' ;; SU INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng, is_active, created_by) SELECT %L, ''L'' || n, ''Calle'', 23.1, -82.3, false, %L FROM generate_series(1, 200) n', a, ana) || ' ;; AS ' || dani || ' ;; ' || format(add_, b, 'Vedado') || ' ;; ' || names, 'Vedado');
  PERFORM rehearsal.t('P28 an admin whose account is blocked does not add one', beto, 'authenticated', block || ' ;; ' || vedado, '42501:new row violates row-level security policy for table "business_pickups"');
  PERFORM rehearsal.t('P29 nor change one', ana, 'authenticated', vedado || ' ;; AS ' || beto || ' ;; ' || block || ' ;; UPDATE public.business_pickups SET name = ''Mía'' RETURNING ''taken'' ;; AS ' || ana || ' ;; ' || names, 'Vedado');
  PERFORM rehearsal.t('P30 a place stays when the account that made it is deleted', ana, NULL, vedado || format(' ;; SU SELECT public.anonymize_user_references(%L) ;; SU DELETE FROM public.users WHERE id = %L ;; SELECT name || ''|'' || created_by FROM public.business_pickups', ana, ana), 'Vedado|00000000-0000-0000-0000-000000000099');

  -- ── Who reads them. ──
  PERFORM rehearsal.t('R1 an employee reads the ones in use', ana, 'authenticated', vedado || ' ;; ' || off_ || ' ;; ' || playa || ' ;; AS ' || cora || ' ;; ' || names, 'Playa');
  PERFORM rehearsal.t('R2 a former employee, nothing', ana, 'authenticated', vedado || ' ;; AS ' || fede || ' ;; ' || names, 'none');
  PERFORM rehearsal.t('R3 another company, nothing', ana, 'authenticated', vedado || ' ;; AS ' || dani || ' ;; ' || names, 'none');
  PERFORM rehearsal.t('R4 a stranger, nothing', ana, 'authenticated', vedado || ' ;; AS ' || hugo || ' ;; ' || names, 'none');
  PERFORM rehearsal.t('R5 who was removed a moment ago, nothing', ana, 'authenticated', vedado || format(' ;; UPDATE public.corporate_employees SET is_active = false WHERE user_id = %L RETURNING ''gone'' ;; AS ', gil) || gil || ' ;; ' || names, 'none');
  PERFORM rehearsal.t('R6 a platform admin reads all', ana, 'authenticated', vedado || ' ;; ' || off_ || ' ;; AS ' || eva || ' ;; ' || names, 'Vedado(-)');
  PERFORM rehearsal.t('R7 and an operator, to help', ana, 'authenticated', vedado || ' ;; AS ' || olga || ' ;; ' || names, 'Vedado');
  PERFORM rehearsal.t('R8 out of the pilot, not even its own people', ana, 'authenticated', vedado || ' ;; SU UPDATE public.business_pilot_accounts SET enrolled = false ;; ' || names, 'none');
  PERFORM rehearsal.t('R9 the publishable key cannot ask', NULL, 'anon', names, '42501:permission denied for table business_pickups');

  -- ── The permission to ask for shipments. ──
  PERFORM rehearsal.t('B1 nobody starts with it: not an employee', NULL, NULL, format(may, a, cora), 'false');
  PERFORM rehearsal.t('B2 not who created the company', NULL, NULL, format(may, a, ana), 'false');
  PERFORM rehearsal.t('B3 nor who accepts an invitation', ana, NULL, format('SELECT public.create_business_invitation(%L, ''+13055550142'')->>''id''', a) || ' ;; AS 40000000-0000-4000-8000-000000000010 ;; SELECT public.answer_business_invitation(''{id}'', true)::text ;; ' || format(may, a, '40000000-0000-4000-8000-000000000010'), 'false');
  PERFORM rehearsal.t('B4 an admin gives it', ana, 'authenticated', format(give, a, cora) || ' ;; ' || format(may, a, cora), 'true');
  PERFORM rehearsal.t('B5 to themselves too', ana, 'authenticated', format(give, a, ana), 'ok');
  PERFORM rehearsal.t('B6 an employee does not, to nobody', cora, 'authenticated', format(give, a, cora), '<null>');
  PERFORM rehearsal.t('B7 nor another company', dani, 'authenticated', format(give, a, cora), '<null>');
  PERFORM rehearsal.t('B7a nor an admin whose account is blocked', beto, 'authenticated', block || ' ;; ' || format(give, a, cora), '<null>');
  PERFORM rehearsal.t('B7b nor the staff of TriciGo', eva, 'authenticated', format(give, a, cora), 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('B7c nor who manages an ordinary company, ahead of the pilot', dani, 'authenticated', format(give, b, cora), 'P0001:corporate_not_admin');
  PERFORM rehearsal.t('B7d a blocked admin makes nobody an admin either', beto, 'authenticated', block || format(' ;; UPDATE public.corporate_employees SET role = ''admin'' WHERE corporate_account_id = %L AND user_id = %L RETURNING ''ok''', a, cora), '<null>');
  PERFORM rehearsal.t('B7e nor reads the business', beto, 'authenticated', block || format(' ;; SELECT public.is_corp_admin(%L)::text', a), 'false');
  PERFORM rehearsal.t('B8 nor to a former employee', ana, 'authenticated', 'UPDATE public.corporate_employees SET can_book = true WHERE user_id = ''f0000000-0000-4000-8000-000000000006'' RETURNING can_book::text', 'false');
  PERFORM rehearsal.t('B9 an admin takes it away', ana, 'authenticated', format(give, a, cora) || format(' ;; UPDATE public.corporate_employees SET can_book = false WHERE corporate_account_id = %L AND user_id = %L RETURNING can_book::text', a, cora), 'false');
  PERFORM rehearsal.t('B10 a change of role leaves it', ana, 'authenticated', format(give, a, cora) || format(' ;; UPDATE public.corporate_employees SET role = ''admin'' WHERE corporate_account_id = %L AND user_id = %L RETURNING can_book::text', a, cora), 'true');
  PERFORM rehearsal.t('B11 it goes with the person', ana, 'authenticated', format(give, a, cora) || format(' ;; UPDATE public.corporate_employees SET is_active = false WHERE corporate_account_id = %L AND user_id = %L RETURNING can_book::text', a, cora), 'false');
  PERFORM rehearsal.t('B12 and does not come back with them', ana, NULL, format(give, a, cora) || format(' ;; UPDATE public.corporate_employees SET is_active = false WHERE corporate_account_id = %L AND user_id = %L RETURNING ''gone''', a, cora) || format(' ;; UPDATE public.corporate_employees SET is_active = true, can_book = true WHERE corporate_account_id = %L AND user_id = %L RETURNING can_book::text', a, cora), 'false');
  PERFORM rehearsal.t('B13 nor passes to who takes the row', ana, NULL, format(give, a, cora) || format(' ;; UPDATE public.corporate_employees SET user_id = %L WHERE corporate_account_id = %L AND user_id = %L RETURNING can_book::text', hugo, a, cora), 'false');
  PERFORM rehearsal.t('B13a nor goes with the row to another company', ana, NULL, format(give, a, gil) || format(' ;; UPDATE public.corporate_employees SET corporate_account_id = %L WHERE corporate_account_id = %L AND user_id = %L RETURNING can_book::text', b, a, gil), 'false');
  PERFORM rehearsal.t('B14 nobody comes in with it, by the server or not', ana, NULL, format('INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by, can_book) VALUES (%L, %L, ''employee'', %L, true) RETURNING can_book::text', a, hugo, ana), 'false');
  PERFORM rehearsal.t('B15 it is of one company', ana, NULL, format(give, a, cora) || ' ;; ' || format(may, b, cora), 'false');
  PERFORM rehearsal.t('B16 and with it the old doors stay closed', ana, 'authenticated', format(give, a, cora) || ' ;; AS ' || cora || format(' ;; INSERT INTO public.rides (customer_id, corporate_account_id, payment_method, ride_mode, estimated_fare_cup, estimated_fare_trc) VALUES (%L, %L, ''corporate'', ''cargo'', 1000, 1000)', cora, a), 'P0001:corporate_pilot_only');

  -- ── What an employee reads of the business. ──
  PERFORM rehearsal.t('M1 the employee of a pilot business reads no company row of it, and the whole one of the ordinary company', cora, 'authenticated', row_, 'Empresa B|1500|300');
  PERFORM rehearsal.t('M2 an installed app lists only the ordinary one, and does not break', cora, 'authenticated', format(old_app, cora), 'Empresa B');
  PERFORM rehearsal.t('M3 their admin reads it as always', ana, 'authenticated', row_, 'Empresa A|1500|300');
  PERFORM rehearsal.t('M4 and its staff', ana, 'authenticated', staff, '5');
  PERFORM rehearsal.t('M5 the second admin too', beto, 'authenticated', format(old_app, beto), 'Empresa A,Empresa D');
  PERFORM rehearsal.t('M6 the employee has what they need, without money', cora, 'authenticated', mine, 'Empresa A|approved|employee|false');
  PERFORM rehearsal.t('M7 with the permission when they have it', ana, 'authenticated', format(give, a, cora) || ' ;; AS ' || cora || ' ;; ' || mine, 'Empresa A|approved|employee|true');
  PERFORM rehearsal.t('M8 the admin too', ana, 'authenticated', mine, 'Empresa A|approved|admin|false');
  PERFORM rehearsal.t('M9 a former employee, nothing', fede, 'authenticated', mine, 'none');
  PERFORM rehearsal.t('M10 nor the row of the company', fede, 'authenticated', row_, 'none');
  PERFORM rehearsal.t('M11 who works in ordinary companies, nothing', dani, 'authenticated', mine, 'none');
  PERFORM rehearsal.t('M12 a stranger, nothing', hugo, 'authenticated', mine, 'none');
  PERFORM rehearsal.t('M13 it says when the business is stopped', cora, 'authenticated', format('SU UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L', a) || ' ;; ' || mine, 'Empresa A|suspended|employee|false');
  PERFORM rehearsal.t('M14 the publishable key cannot ask', NULL, 'anon', mine, '42501:permission denied for function get_my_businesses');
  PERFORM rehearsal.t('M15 out of the pilot everything is as before', cora, 'authenticated', 'SU UPDATE public.business_pilot_accounts SET enrolled = false ;; ' || format(old_app, cora), 'Empresa A,Empresa B');
  PERFORM rehearsal.t('M16 an employee does not see who else works there, before or now', cora, 'authenticated', staff, '1');
  PERFORM rehearsal.t('M17 a platform admin reads as always', eva, 'authenticated', row_, 'Empresa A|1500|300,Empresa B|1500|300,Empresa D|1500|300');
  PERFORM rehearsal.t('M18 a removal still works', ana, 'authenticated', format('UPDATE public.corporate_employees SET is_active = false WHERE corporate_account_id = %L AND user_id = %L RETURNING ''ok''', a, cora), 'ok');
END
$tests$;
