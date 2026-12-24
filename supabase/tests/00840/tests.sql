-- Checks of the 00840 rehearsal. rehearsal.t() runs one statement as somebody (JWT subject and role),
-- undoes it, and compares its first value, or 'sqlstate:detail' if it failed.
-- People of the 00675 scaffold: Ana created company A and is its admin, Beto is A's second admin,
-- Cora its employee, Fede a former one, Dani owns B, Gil belongs to nobody, Eva is a platform admin,
-- Olga an operator.
CREATE OR REPLACE FUNCTION rehearsal.t(p_name text, p_uid text, p_role text, p_sql text, p_want text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_got text; v_detail text; v_stmt text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid, ''), true);
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    FOREACH v_stmt IN ARRAY string_to_array(p_sql, ' ;; ') LOOP
      IF v_stmt LIKE 'AS %' THEN  -- "AS <uuid>": the rest runs as that person
        PERFORM set_config('request.jwt.claim.sub', substr(v_stmt, 4), true);
      ELSE EXECUTE v_stmt INTO v_got; END IF;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = COALESCE(v_got, '<null>');
  EXCEPTION WHEN SQLSTATE 'P0099' THEN v_got := SQLERRM;
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
      v_got := SQLSTATE || ':' || COALESCE(NULLIF(v_detail, ''), SQLERRM);
  END;
  IF v_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, v_got));
  END IF;
END $f$;
GRANT EXECUTE ON FUNCTION rehearsal.t(text, text, text, text, text) TO PUBLIC;

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002';
  cora text := 'c0000000-0000-4000-8000-000000000003'; dani text := 'd0000000-0000-4000-8000-000000000004';
  eva  text := 'e0000000-0000-4000-8000-000000000005'; fede text := 'f0000000-0000-4000-8000-000000000006';
  gil  text := '10000000-0000-4000-8000-000000000007'; olga text := '20000000-0000-4000-8000-000000000008';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  ride text := 'INSERT INTO public.rides (customer_id, corporate_account_id, payment_method, ride_mode, estimated_fare_cup, estimated_fare_trc) VALUES (%L, %L, %L, %L, 1000, 1000) RETURNING ''ok''';
  add_ text := 'INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES (%L, %L, ''employee'', %L) RETURNING ''ok''';
  sw   text := 'SELECT public.admin_set_business_pilot(%L, %L, %L)::text';
  yes  text := '{"changed": true, "enrolled": true}';
  back text;
BEGIN
  -- ── Before anybody is enrolled, everything works as it did. ──
  PERFORM rehearsal.t('A1 an ordinary company still pays a passenger ride', cora, 'authenticated', format(ride, cora, a, 'corporate', 'passenger'), 'ok');
  PERFORM rehearsal.t('A2 and a delivery', cora, 'authenticated', format(ride, cora, a, 'corporate', 'cargo'), 'ok');
  PERFORM rehearsal.t('A3 its admin still adds a person directly', ana, 'authenticated', format(add_, a, gil, ana), 'ok');
  back := format('UPDATE public.corporate_employees SET is_active = true WHERE corporate_account_id = %L AND user_id = %L RETURNING ''ok''', a, fede);
  PERFORM rehearsal.t('A4 and still brings a former employee back', ana, 'authenticated', back, 'ok');
  PERFORM rehearsal.t('A5 a personal cash ride is nobody else''s business', gil, 'authenticated', format(ride, gil, NULL, 'cash', 'passenger'), 'ok');

  -- ── The switch. ──
  PERFORM rehearsal.t('S1 a platform admin enrolls a company', eva, 'authenticated', format(sw, a, true, 'Piloto de prueba'), yes);
  PERFORM rehearsal.t('S2 the admin of the company cannot', ana, 'authenticated', format(sw, a, true, 'Quiero entrar'), '42501:not_admin');
  PERFORM rehearsal.t('S3 nor an operator', olga, 'authenticated', format(sw, a, true, 'Piloto de prueba'), '42501:not_admin');
  PERFORM rehearsal.t('S4 nor the key of the server without a person', NULL, 'service_role', format(sw, a, true, 'Piloto de prueba'), '42501:not_admin');
  PERFORM rehearsal.t('S5 nor the publishable key', NULL, 'anon', format(sw, a, true, 'Piloto de prueba'), '42501:permission denied for function admin_set_business_pilot');
  PERFORM rehearsal.t('S6 it needs a reason', eva, 'authenticated', format(sw, a, true, '  '), 'P0001:reason_required');
  PERFORM rehearsal.t('S7 and a yes or a no', eva, 'authenticated', format('SELECT public.admin_set_business_pilot(%L, NULL, ''Piloto'')::text', a), 'P0001:enrolled_required');
  PERFORM rehearsal.t('S8 and a company that exists', eva, 'authenticated', format(sw, gen_random_uuid(), true, 'Piloto de prueba'), 'P0001:corporate_not_found');
  UPDATE public.corporate_accounts SET status = 'suspended' WHERE id = b::uuid;
  PERFORM rehearsal.t('S9 that is approved', eva, 'authenticated', format(sw, b, true, 'Piloto de prueba'), 'P0001:corporate_not_approved');
  UPDATE public.corporate_accounts SET status = 'approved' WHERE id = b::uuid;
  UPDATE public.users SET role = 'admin' WHERE id = ana::uuid;
  PERFORM rehearsal.t('S10 a platform admin cannot switch their own company', ana, 'authenticated', format(sw, a, true, 'Piloto de prueba'), 'P0001:self_action');
  UPDATE public.users SET role = 'customer' WHERE id = ana::uuid;
  UPDATE public.users SET role = 'admin' WHERE id = cora::uuid;
  PERFORM rehearsal.t('S11 nor one they work for', cora, 'authenticated', format(sw, a, false, 'Piloto de prueba'), 'P0001:self_action');
  UPDATE public.users SET role = 'customer' WHERE id = cora::uuid;
  PERFORM rehearsal.t('S12 the change is on record, with who and why', eva, NULL,
    format(sw, a, true, 'Piloto de prueba') || ' ;; ' ||
    'SELECT admin_id || ''|'' || reason || ''|'' || (old_values->>''enrolled'') || ''>'' || (new_values->>''enrolled'') FROM public.admin_actions WHERE action = ''business_pilot_switch''',
    eva || '|Piloto de prueba|false>true');
  PERFORM rehearsal.t('S13 saying it twice changes nothing and leaves one record', eva, NULL,
    format(sw, a, true, 'Piloto de prueba') || ' ;; ' || format(sw, a, true, 'Piloto de prueba') || ' ;; ' ||
    'SELECT count(*)::text FROM public.admin_actions WHERE action = ''business_pilot_switch''', '1');
  PERFORM rehearsal.t('S14 no client reads the table', eva, 'authenticated', 'SELECT count(*)::text FROM public.business_pilot_accounts', '42501:permission denied for table business_pilot_accounts');
  PERFORM rehearsal.t('S15 nor writes it', ana, 'authenticated', format('INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled) VALUES (%L, false)', a), '42501:permission denied for table business_pilot_accounts');

  -- ── Company A in the pilot, B outside. One ride A was already paying. ──
  INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, estimated_fare_cup, estimated_fare_trc)
    VALUES ('99999999-0000-4000-8000-000000000001', cora::uuid, a::uuid, 'corporate', 1000, 1000),
           ('99999999-0000-4000-8000-000000000002', cora::uuid, NULL, 'cash', 1000, 1000);
  IF to_regprocedure('public.admin_set_business_pilot(uuid,boolean,text)') IS NOT NULL THEN
    PERFORM set_config('request.jwt.claim.sub', eva, true);
    PERFORM public.admin_set_business_pilot(a::uuid, true, 'Piloto de prueba');
    PERFORM set_config('request.jwt.claim.sub', '', true);
  END IF;

  PERFORM rehearsal.t('R1 an employee cannot charge a passenger ride to the business', cora, 'authenticated', format(ride, cora, a, 'corporate', 'passenger'), 'P0001:corporate_pilot_only');
  PERFORM rehearsal.t('R2 nor a delivery from an old app or /book', cora, 'authenticated', format(ride, cora, a, 'corporate', 'cargo'), 'P0001:corporate_pilot_only');
  PERFORM rehearsal.t('R3 nor its own admin', ana, 'authenticated', format(ride, ana, a, 'corporate', 'cargo'), 'P0001:corporate_pilot_only');
  PERFORM rehearsal.t('R4 nor a cash ride in its name', cora, 'authenticated', format(ride, cora, a, 'cash', 'cargo'), 'P0001:corporate_pilot_only');
  PERFORM rehearsal.t('R5 nor the server by mistake', NULL, 'service_role', format(ride, cora, a, 'corporate', 'cargo'), 'P0001:corporate_pilot_only');
  PERFORM rehearsal.t('R6 nor by moving a personal ride to the business', cora, 'authenticated',
    format('UPDATE public.rides SET corporate_account_id = %L, payment_method = ''corporate'' WHERE id = ''99999999-0000-4000-8000-000000000002'' RETURNING ''ok''', a), 'P0001:corporate_pilot_only');
  PERFORM rehearsal.t('R7 a stranger learns nothing new: the same answer as before for a company that is not theirs', gil, 'authenticated', format(ride, gil, b, 'corporate', 'cargo'), 'P0001:corporate_not_employee');
  PERFORM rehearsal.t('R8 the ride it was already paying goes on: its estimate changes', NULL, NULL,
    'UPDATE public.rides SET estimated_fare_cup = 1200, estimated_fare_trc = 1200 WHERE id = ''99999999-0000-4000-8000-000000000001'' RETURNING ''ok''', 'ok');
  PERFORM rehearsal.t('R9 and it ends', NULL, NULL,
    'UPDATE public.rides SET status = ''completed'' WHERE id = ''99999999-0000-4000-8000-000000000001'' RETURNING ''ok''', 'ok');
  PERFORM rehearsal.t('R10 an employee''s personal ride is untouched', cora, 'authenticated', format(ride, cora, NULL, 'cash', 'passenger'), 'ok');
  PERFORM rehearsal.t('R11 another company is untouched', dani, 'authenticated', format(ride, dani, b, 'corporate', 'passenger'), 'ok');

  PERFORM rehearsal.t('E1 the admin of the business cannot add a person directly', ana, 'authenticated', format(add_, a, gil, ana), 'P0001:corporate_pilot_invitation_required');
  PERFORM rehearsal.t('E2 nor its second admin', beto, 'authenticated', format(add_, a, gil, beto), 'P0001:corporate_pilot_invitation_required');
  PERFORM rehearsal.t('E3 nor a platform admin', eva, 'authenticated', format(add_, a, gil, eva), 'P0001:corporate_pilot_invitation_required');
  PERFORM rehearsal.t('E4 nor as an inactive row to switch on later', ana, 'authenticated',
    format('INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by, is_active) VALUES (%L, %L, ''employee'', %L, false) RETURNING ''ok''', a, gil, ana), 'P0001:corporate_pilot_invitation_required');
  PERFORM rehearsal.t('E5 nor bring a former employee back', ana, 'authenticated', back, 'P0001:corporate_pilot_invitation_required');
  PERFORM rehearsal.t('E6 nor put somebody else on an employee''s row', ana, 'authenticated',
    format('UPDATE public.corporate_employees SET user_id = %L WHERE corporate_account_id = %L AND user_id = %L RETURNING ''ok''', gil, a, cora), 'P0001:corporate_pilot_invitation_required');
  -- Beto created company D, which is not in the pilot: a row of D cannot become one of A.
  INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES ('dddddddd-0000-4000-8000-00000000000d', gil::uuid, 'employee', beto::uuid);
  PERFORM rehearsal.t('E7 nor move an employee of another company of theirs into it', beto, 'authenticated',
    format('UPDATE public.corporate_employees SET corporate_account_id = %L WHERE corporate_account_id = ''dddddddd-0000-4000-8000-00000000000d'' AND user_id = %L RETURNING ''ok''', a, gil), 'P0001:corporate_pilot_invitation_required');
  PERFORM rehearsal.t('E8 removing a person works, at once', ana, 'authenticated',
    format('UPDATE public.corporate_employees SET is_active = false WHERE corporate_account_id = %L AND user_id = %L RETURNING ''ok''', a, cora), 'ok');
  PERFORM rehearsal.t('E9 and changing a role', ana, 'authenticated',
    format('UPDATE public.corporate_employees SET role = ''admin'' WHERE corporate_account_id = %L AND user_id = %L RETURNING ''ok''', a, cora), 'ok');
  PERFORM rehearsal.t('E10 the server can still write a row (account deletion, the invitation to come)', NULL, 'service_role', format(add_, a, gil, ana), 'ok');
  PERFORM rehearsal.t('E11 another company still adds people directly', dani, 'authenticated', format(add_, b, gil, dani), 'ok');

  PERFORM rehearsal.t('P1 an employee can ask whether their business is in the pilot', cora, 'authenticated', format('SELECT public.is_pilot_business(%L)::text', a), 'true');
  PERFORM rehearsal.t('P2 a stranger gets a no', gil, 'authenticated', format('SELECT public.is_pilot_business(%L)::text', a), 'false');
  PERFORM rehearsal.t('P3 a former employee too', fede, 'authenticated', format('SELECT public.is_pilot_business(%L)::text', a), 'false');
  PERFORM rehearsal.t('P4 no client asks the inner function', cora, 'authenticated', format('SELECT public._business_pilot_enrolled(%L)::text', a), '42501:permission denied for function _business_pilot_enrolled');

  PERFORM rehearsal.t('O1 leaving the pilot opens the old ways again', eva, NULL,
    format(sw, a, false, 'Sale del piloto') || ' ;; ' || format(ride, cora, a, 'corporate', 'passenger'), 'ok');
END
$tests$;
