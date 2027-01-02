-- Checks of 00885. Ana ...01 and Beto ...02 ask for a fleet, Carla ...03 is an admin. The two people of the
-- race (run.sh) are ...04 and ...05.
CREATE FUNCTION rehearsal.ok(p_name text, p_holds boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_holds IS NOT TRUE $$;

-- Runs one query as this person through the API role (nobody: anon). An error is its answer.
CREATE FUNCTION rehearsal.as_user(p_uid uuid, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb; d text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid::text, ''), true);
  PERFORM set_config('role', CASE WHEN p_uid IS NULL THEN 'anon' ELSE 'authenticated' END, true);
  EXECUTE p_sql INTO r;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN r;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL;
  RETURN jsonb_build_object('sqlstate', SQLSTATE, 'detail', d, 'message', SQLERRM);
END $$;

CREATE FUNCTION rehearsal.driver(p_name text, p_phone text, p_more jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS
$$ SELECT jsonb_build_object('driver_name', p_name, 'driver_phone', p_phone) || p_more $$;
CREATE FUNCTION rehearsal.send(p_uid uuid, p_id uuid, p_name text, p_drivers jsonb, p_fleet jsonb DEFAULT '{}', p_expected uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user(p_uid, format('SELECT public.submit_fleet_request(%L, %L, %L, %L, %L)', COALESCE(p_expected, p_uid), p_id,
    jsonb_build_object('name', p_name, 'contact_phone', '+5351234567', 'contact_email', 'flota@example.com', 'tax_id', NULL),
    jsonb_build_object('name', p_name, 'city', 'La Habana', 'vehicle_count_estimate', 12, 'vehicle_types', jsonb_build_array('moto_standard'),
                       'operating_zones', jsonb_build_array('Vedado', 'Miramar'), 'operating_hours_start', '06:00') || p_fleet,
    p_drivers))
$$;
CREATE FUNCTION rehearsal.invite(p_uid uuid, p_fleet uuid, p_member uuid, p_driver jsonb) RETURNS jsonb LANGUAGE sql AS
$$ SELECT rehearsal.as_user(p_uid, format('SELECT public.invite_fleet_driver(%L, %L, %L)', p_fleet, p_member, p_driver)) $$;

-- All a person has: companies, fleets and drivers, in one line.
CREATE FUNCTION rehearsal.has(p_uid uuid) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(format('%s/%s/%s/%s [%s]', ca.name, ca.status, df.name, df.city,
           (SELECT string_agg(fm.driver_name || ' ' || fm.driver_phone || ' ' || fm.status, ', ' ORDER BY fm.driver_phone)
              FROM public.fleet_members fm WHERE fm.fleet_id = df.id)), '; ' ORDER BY ca.created_at, ca.id), 'nothing')
    FROM public.corporate_accounts ca LEFT JOIN public.driver_fleets df ON df.corporate_account_id = ca.id
   WHERE ca.created_by = p_uid
$$;

-- What the server refuses in the middle of a request: a driver with this name.
ALTER TABLE public.fleet_members ADD CONSTRAINT test_refused CHECK (driver_name <> 'Rechazado por la base');

-- ── The bodies it stands on are the ones of production ───────
SELECT rehearsal.ok('S0 ' || f.name || ' is the one of production', (SELECT md5(prosrc) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = f.name) = f.md5,
                    (SELECT md5(prosrc) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = f.name))
  FROM (VALUES ('submit_corporate_client_request', '19ee56e33878da1507a5fbc819f10fc4'), ('_normalize_cuban_phone', '9f5227a3c108fa42f6aacdf01fb0ad86'),
               ('tg_corporate_accounts_protect_insert', '16d3e41267fd99172c562f62e4e968fd'), ('tg_driver_fleets_protect', '8ba548f4638ca9c1f8fcb8899a942890'),
               ('tg_fleet_members_protect', '9604aabd771340db647705c0cba33d58'), ('tg_fleet_members_set_driver_on_approval', 'e04640ae43a47d6de37a2095cce1dbc5')) AS f(name, md5);

-- ── Who can call them ────────────────────────────────────────
DO $t$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['submit_fleet_request(uuid,uuid,jsonb,jsonb,jsonb)', 'invite_fleet_driver(uuid,uuid,jsonb)'] LOOP
    PERFORM rehearsal.ok('P1 ' || v || ' is for signed-in people only',
      to_regprocedure('public.' || v) IS NOT NULL AND has_function_privilege('authenticated', to_regprocedure('public.' || v), 'EXECUTE')
      AND NOT has_function_privilege('anon', to_regprocedure('public.' || v), 'EXECUTE'));
  END LOOP;
END $t$;

-- ── A request ────────────────────────────────────────────────
DO $t$
DECLARE
  ana   constant uuid := 'a8850000-0000-4000-8000-000000000001';
  beto  constant uuid := 'a8850000-0000-4000-8000-000000000002';
  carla constant uuid := 'a8850000-0000-4000-8000-000000000003';
  r1 constant uuid := '11111111-1111-4111-8111-000000000001';
  r2 constant uuid := '11111111-1111-4111-8111-000000000002';
  r3 constant uuid := '11111111-1111-4111-8111-000000000003';
  r4 constant uuid := '11111111-1111-4111-8111-000000000004';
  yoel constant jsonb := rehearsal.driver('Yoel Pérez', '5234 5678');
  a jsonb; b jsonb; v_account uuid; v_fleet uuid; v_id uuid; v_state text; v_bad jsonb;
BEGIN
  -- Two drivers, one of them twice and written in two ways. What the form cannot decide goes along.
  a := rehearsal.send(ana, r1, 'TaxiHabana', jsonb_build_array(
         rehearsal.driver('Yoel Pérez', '5234 5678', jsonb_build_object('status', 'active', 'driver_id', beto, 'driver_license_number', 'L-1')),
         rehearsal.driver('Yoel otra vez', '+5352345678'), rehearsal.driver('Marta Ruiz', '63334444')));
  v_account := (a ->> 'account_id')::uuid;
  PERFORM rehearsal.ok('Q1 a request is saved whole, its drivers in review', a ->> 'status' = 'sent' AND rehearsal.has(ana) =
    'TaxiHabana/pending/TaxiHabana/La Habana [Yoel Pérez +5352345678 pending_review, Marta Ruiz +5363334444 pending_review]', a::text || ' · ' || rehearsal.has(ana));
  SELECT df.id INTO v_fleet FROM public.driver_fleets df WHERE df.corporate_account_id = v_account;
  PERFORM rehearsal.ok('Q2 with every field of the form, and nobody linked', EXISTS (
    SELECT 1 FROM public.driver_fleets df JOIN public.corporate_accounts ca ON ca.id = df.corporate_account_id
     WHERE df.id = v_fleet AND df.vehicle_count_estimate = 12 AND df.vehicle_types = '{moto_standard}' AND df.operating_zones = '{Vedado,Miramar}'
       AND df.operating_hours_start = '06:00' AND df.operating_hours_end IS NULL AND ca.contact_phone = '+5351234567' AND ca.contact_email = 'flota@example.com'
       AND ca.created_by = ana AND NOT ca.is_fleet_owner)
    AND EXISTS (SELECT 1 FROM public.fleet_members WHERE fleet_id = v_fleet AND driver_license_number = 'L-1' AND driver_id IS NULL)
    AND EXISTS (SELECT 1 FROM public.corporate_employees WHERE corporate_account_id = v_account AND user_id = ana AND role = 'admin'));

  -- R1-01 of the cross-review: the owner took every driver out and moved the fleet, and another form was still open.
  DELETE FROM public.fleet_members WHERE fleet_id = v_fleet;
  UPDATE public.driver_fleets SET city = 'Matanzas' WHERE id = v_fleet;
  a := rehearsal.send(ana, r1, 'TaxiHabana', jsonb_build_array(yoel));
  PERFORM rehearsal.ok('Q3 a request that arrived is never written again, also when its fleet has no drivers any more',
    a = jsonb_build_object('status', 'sent_before', 'account_id', v_account) AND rehearsal.has(ana) = 'TaxiHabana/pending/TaxiHabana/Matanzas []', COALESCE(a::text, '-') || ' · ' || rehearsal.has(ana));
  a := rehearsal.send(ana, r1, 'Otro nombre', jsonb_build_array(yoel));
  PERFORM rehearsal.ok('Q4 nor its company', a ->> 'status' = 'sent_before' AND rehearsal.has(ana) = 'TaxiHabana/pending/TaxiHabana/Matanzas []', a::text);

  -- The answer was lost: the same request is the same one.
  a := rehearsal.send(beto, r2, 'Flota Beto', jsonb_build_array(yoel));
  b := rehearsal.send(beto, r2, 'Flota Beto', jsonb_build_array(yoel));
  PERFORM rehearsal.ok('Q5 the same request again is the same company', a ->> 'status' = 'sent' AND a = b
    AND rehearsal.has(beto) = 'Flota Beto/pending/Flota Beto/La Habana [Yoel Pérez +5352345678 pending_review]', COALESCE(a::text, '-') || ' · ' || COALESCE(b::text, '-'));
  -- From the phone, with an id of its own, or with the one of somebody else.
  FOREACH v_id IN ARRAY ARRAY[r4, r2] LOOP
    a := rehearsal.send(ana, v_id, 'Flota Ana 2', jsonb_build_array(yoel));
    PERFORM rehearsal.ok('Q6 who has a fleet does not get another with a second request', a = jsonb_build_object('status', 'sent_before', 'account_id', v_account)
      AND rehearsal.has(ana) = 'TaxiHabana/pending/TaxiHabana/Matanzas []'
      AND NOT EXISTS (SELECT 1 FROM public.corporate_request_receipts WHERE owner_id = ana AND request_id = v_id), a::text);
  END LOOP;

  -- While the company is there it is the same request. Rejected, it is over, and the next id is another one.
  FOREACH v_state IN ARRAY ARRAY['approved', 'suspended'] LOOP
    UPDATE public.corporate_accounts SET status = v_state WHERE created_by = beto;
    PERFORM rehearsal.ok('Q7 one that is ' || v_state || ' is there', rehearsal.send(beto, r2, 'Flota Beto', jsonb_build_array(yoel)) ->> 'status' = 'sent'
      AND rehearsal.send(beto, r4, 'Flota Beto', jsonb_build_array(yoel)) ->> 'status' = 'sent_before');
  END LOOP;
  UPDATE public.corporate_accounts SET status = 'rejected' WHERE created_by = beto;
  a := rehearsal.send(beto, r2, 'Flota Beto', jsonb_build_array(yoel));
  PERFORM rehearsal.ok('Q8 one that was rejected is over', a = '{"status": "over"}', a::text);
  a := rehearsal.send(beto, r4, 'Flota Beto', jsonb_build_array(yoel));
  PERFORM rehearsal.ok('Q8 and another one can be sent', a ->> 'status' = 'sent'
    AND (SELECT count(*) FROM public.corporate_accounts WHERE created_by = beto) = 2, a::text);
  DELETE FROM public.corporate_accounts WHERE created_by = beto;
  a := rehearsal.send(beto, r2, 'Flota Beto', jsonb_build_array(yoel));
  PERFORM rehearsal.ok('Q9 one whose company is gone is over, and registers nothing', a = '{"status": "over"}' AND rehearsal.has(beto) = 'nothing', a::text);

  -- All or nothing, wherever it stops, and then it can be corrected with the same id.
  a := rehearsal.send(beto, r3, 'Flota Beto', jsonb_build_array(yoel), '{"vehicle_count_estimate": "doce"}');
  PERFORM rehearsal.ok('Q10 a fleet that cannot be saved leaves no company', a ->> 'sqlstate' = '22P02' AND rehearsal.has(beto) = 'nothing', a::text);
  a := rehearsal.send(beto, r3, 'Flota Beto', jsonb_build_array(yoel, rehearsal.driver('Rechazado por la base', '53334444')));
  PERFORM rehearsal.ok('Q11 nor does a driver that cannot', a ->> 'sqlstate' = '23514' AND rehearsal.has(beto) = 'nothing'
    AND NOT EXISTS (SELECT 1 FROM public.corporate_request_receipts WHERE owner_id = beto AND request_id = r3), a::text);
  a := rehearsal.send(beto, r3, 'Flota de Beto', jsonb_build_array(rehearsal.driver('Yoel Corregido', '52345679')));
  PERFORM rehearsal.ok('Q12 and the corrected one is the one that is saved', a ->> 'status' = 'sent'
    AND rehearsal.has(beto) = 'Flota de Beto/pending/Flota de Beto/La Habana [Yoel Corregido +5352345679 pending_review]', a::text || ' · ' || rehearsal.has(beto));

  -- Who and what it does not take.
  a := rehearsal.send(carla, r1, 'Flota ajena', jsonb_build_array(yoel), '{}', ana);
  PERFORM rehearsal.ok('Q13 a form of another account sends nothing', a ->> 'sqlstate' = '42501' AND a ->> 'detail' = 'corporate_request_session_changed' AND rehearsal.has(carla) = 'nothing', a::text);
  a := rehearsal.send(NULL, r1, 'Flota ajena', jsonb_build_array(yoel), '{}', ana);
  PERFORM rehearsal.ok('Q14 nor does nobody', a ->> 'sqlstate' = '42501', a::text);
  FOREACH v_bad IN ARRAY ARRAY['[]'::jsonb, '{}'::jsonb, 'null'::jsonb, '[1]'::jsonb, '[{"driver_name": "Yoel"}]'::jsonb, '[{"driver_name": " ", "driver_phone": "52345678"}]'::jsonb,
    (SELECT jsonb_agg(rehearsal.driver('Conductor ' || n, '5' || (1000000 + n))) FROM generate_series(1, 31) n)] LOOP
    a := rehearsal.send(carla, r1, 'Flota Carla', v_bad);
    PERFORM rehearsal.ok('Q15 drivers that are not a list of 1 to 30: ' || left(v_bad::text, 40), a ->> 'sqlstate' = '22023' AND a ->> 'detail' = 'fleet_request_invalid', a::text);
  END LOOP;
  PERFORM rehearsal.ok('Q16 nor one without a name', rehearsal.send(carla, r1, ' ', jsonb_build_array(yoel)) ->> 'detail' = 'fleet_request_invalid');
  PERFORM rehearsal.ok('Q17 and none of them left anything', rehearsal.has(carla) = 'nothing');
END $t$;

-- ── An invitation ────────────────────────────────────────────
DO $t$
DECLARE
  ana   constant uuid := 'a8850000-0000-4000-8000-000000000001';
  beto  constant uuid := 'a8850000-0000-4000-8000-000000000002';
  carla constant uuid := 'a8850000-0000-4000-8000-000000000003';
  m1 constant uuid := '22222222-2222-4222-8222-000000000001';
  m2 constant uuid := '22222222-2222-4222-8222-000000000002';
  m3 constant uuid := '22222222-2222-4222-8222-000000000003';
  v_fleet uuid; v_other uuid; a jsonb;
BEGIN
  SELECT df.id INTO v_fleet FROM public.driver_fleets df JOIN public.corporate_accounts ca ON ca.id = df.corporate_account_id WHERE ca.created_by = ana AND df.city = 'Matanzas';
  SELECT df.id INTO v_other FROM public.driver_fleets df JOIN public.corporate_accounts ca ON ca.id = df.corporate_account_id WHERE ca.created_by = beto;
  -- Without the migration there is no fleet to invite to: the checks below fail by their answer.
  CREATE FUNCTION rehearsal.list(p_fleet uuid) RETURNS text LANGUAGE sql AS $f$
    SELECT COALESCE(string_agg(right(id::text, 1) || ' ' || driver_name || ' ' || driver_phone || ' ' || status, ', ' ORDER BY id), 'nobody') FROM public.fleet_members WHERE fleet_id = p_fleet $f$;

  a := rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Luis Gómez', '5111 2222', jsonb_build_object('status', 'active', 'driver_id', beto, 'fleet_id', v_other, 'license_doc_path', 'x')));
  PERFORM rehearsal.ok('I1 a driver is invited, in review, with the id of the form', a = jsonb_build_object('success', true, 'id', m1)
    AND rehearsal.list(v_fleet) = '1 Luis Gómez +5351112222 pending_review'
    AND EXISTS (SELECT 1 FROM public.fleet_members WHERE id = m1 AND driver_id IS NULL AND license_doc_path IS NULL), COALESCE(a::text, '-') || ' · ' || rehearsal.list(v_fleet));
  a := rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Luis Gómez Díaz', '51112223'));
  PERFORM rehearsal.ok('I2 sent again with another name and number, it is the same invitation, corrected', a ->> 'success' = 'true'
    AND rehearsal.list(v_fleet) = '1 Luis Gómez Díaz +5351112223 pending_review', COALESCE(a::text, '-') || ' · ' || rehearsal.list(v_fleet));
  UPDATE public.fleet_members SET license_doc_path = 'fleet-docs/luis.jpg' WHERE id = m1;
  PERFORM rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Luis Gómez Díaz', '5111 2223', '{"driver_license_number": "L-9"}'));
  PERFORM rehearsal.ok('I2 its licence stays while it is the same person', EXISTS (SELECT 1 FROM public.fleet_members WHERE id = m1 AND license_doc_path = 'fleet-docs/luis.jpg' AND driver_license_number = 'L-9'));
  PERFORM rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Marta Ruiz', '51112223'));
  PERFORM rehearsal.ok('I2 and the licence of one person is never the one of another', EXISTS (SELECT 1 FROM public.fleet_members WHERE id = m1 AND driver_name = 'Marta Ruiz' AND license_doc_path IS NULL));
  PERFORM rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Luis Gómez Díaz', '51112223'));
  a := rehearsal.invite(ana, v_fleet, m2, rehearsal.driver('Otro', '5111 2223'));
  PERFORM rehearsal.ok('I3 a number that has a place is not invited twice', a = '{"error": "exists"}' AND rehearsal.list(v_fleet) = '1 Luis Gómez Díaz +5351112223 pending_review', a::text);
  PERFORM rehearsal.invite(ana, v_fleet, m2, rehearsal.driver('Marta Ruiz', '63334444'));
  a := rehearsal.invite(ana, v_fleet, m2, rehearsal.driver('Marta Ruiz', '51112223'));
  PERFORM rehearsal.ok('I4 nor does a correction take the number of another driver', a = '{"error": "exists"}'
    AND rehearsal.list(v_fleet) = '1 Luis Gómez Díaz +5351112223 pending_review, 2 Marta Ruiz +5363334444 pending_review', a::text);

  -- TriciGo reviewed it between two tries.
  UPDATE public.fleet_members SET status = 'approved' WHERE id = m1;
  PERFORM rehearsal.ok('I5 the same one, already reviewed, arrived', rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Luis Gómez Díaz', '51112223')) ->> 'success' = 'true');
  a := rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Luis', '51112223'));
  PERFORM rehearsal.ok('I6 and a correction of it is not confirmed', a = '{"error": "reviewed"}' AND rehearsal.list(v_fleet) LIKE '1 Luis Gómez Díaz +5351112223 approved%', a::text);

  UPDATE public.fleet_members SET status = 'rejected' WHERE id = m1;
  a := rehearsal.invite(ana, v_fleet, m1, rehearsal.driver('Luis Gómez Díaz', '51112223'));
  PERFORM rehearsal.ok('I6 nor is one that was rejected meanwhile, as it was', a = '{"error": "reviewed"}' AND rehearsal.list(v_fleet) LIKE '1 Luis Gómez Díaz +5351112223 rejected%', a::text);
  UPDATE public.fleet_members SET status = 'approved' WHERE id = m1;

  -- Inviting a rejected driver again is one step. The old form had saved the number as it was typed.
  UPDATE public.fleet_members SET status = 'rejected', rejected_reason = 'La foto no se lee', driver_phone = '63334444', license_doc_path = 'fleet-docs/x' WHERE id = m2;
  a := rehearsal.invite(ana, v_fleet, m3, rehearsal.driver('Rechazado por la base', '63334444'));
  PERFORM rehearsal.ok('I7 when the new invitation cannot be saved, the old one stays', a ->> 'sqlstate' = '23514' AND rehearsal.list(v_fleet) LIKE '%, 2 Marta Ruiz 63334444 rejected', COALESCE(a::text, '-') || ' · ' || rehearsal.list(v_fleet));
  a := rehearsal.invite(ana, v_fleet, m3, rehearsal.driver('Marta Ruiz', '+5363334444'));
  PERFORM rehearsal.ok('I8 and when it can, it takes its place, clean', a ->> 'id' = m3::text AND rehearsal.list(v_fleet) LIKE '%, 3 Marta Ruiz +5363334444 pending_review'
    AND (SELECT count(*) FROM public.fleet_members WHERE fleet_id = v_fleet) = 2
    AND EXISTS (SELECT 1 FROM public.fleet_members WHERE id = m3 AND rejected_reason IS NULL AND license_doc_path IS NULL), COALESCE(a::text, '-') || ' · ' || rehearsal.list(v_fleet));

  -- Who and what it does not take.
  PERFORM rehearsal.ok('I9 nobody invites to the fleet of another person', rehearsal.invite(beto, v_fleet, m2, rehearsal.driver('Intruso', '55556666')) = '{"error": "forbidden"}');
  PERFORM rehearsal.ok('I10 nor an admin from here', rehearsal.invite(carla, v_fleet, m2, rehearsal.driver('Intruso', '55556666')) = '{"error": "forbidden"}');
  PERFORM rehearsal.ok('I11 nor without a session', rehearsal.invite(NULL, v_fleet, m2, rehearsal.driver('Intruso', '55556666')) ->> 'sqlstate' = '42501');
  a := rehearsal.invite(beto, v_other, m1, rehearsal.driver('Intruso', '55556666'));
  PERFORM rehearsal.ok('I12 and the id of an invitation of another fleet changes nothing there', a ->> 'sqlstate' = '23505' AND rehearsal.list(v_fleet) LIKE '1 Luis Gómez Díaz +5351112223 approved%', a::text);
  PERFORM rehearsal.ok('I13 a driver needs a name and a number', rehearsal.invite(ana, v_fleet, m2, '{"driver_name": "Sin número"}') = '{"error": "invalid"}'
    AND rehearsal.invite(ana, v_fleet, m2, '[]') = '{"error": "invalid"}' AND rehearsal.invite(ana, v_fleet, NULL, rehearsal.driver('Sin id', '55556666')) = '{"error": "invalid"}');
  PERFORM rehearsal.ok('I14 and nothing of that was saved', (SELECT count(*) FROM public.fleet_members WHERE fleet_id = v_fleet) = 2);
END $t$;
