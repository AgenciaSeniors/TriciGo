-- Checks of the rehearsal of 00782 (bicycles in the multi-vehicle model). Each check that does not
-- hold inserts a row into rehearsal._t_fail. Helpers copied from the 00745 rehearsal.
CREATE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;
GRANT EXECUTE ON FUNCTION rehearsal.fail(text, text) TO PUBLIC;

-- Runs p_sql as the user p_uid (authenticated, with that JWT subject), or as postgres without a JWT
-- when p_uid is NULL (a migration, a cron). Returns 'ok', or the DETAIL of the error (else its
-- message). Everything p_sql did is rolled back when it fails.
CREATE FUNCTION rehearsal.run_as(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_detail text;
  v_msg text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
    IF p_uid IS NULL THEN
      EXECUTE 'SET LOCAL ROLE postgres';
    ELSE
      EXECUTE 'SET LOCAL ROLE authenticated';
    END IF;
    EXECUTE p_sql;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN 'ok';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_msg = MESSAGE_TEXT;
    RETURN coalesce(nullif(v_detail, ''), v_msg);
  END;
END
$$;

-- Same, for a function call that returns jsonb: the result as text, or the error's DETAIL.
CREATE FUNCTION rehearsal.call_as(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_out jsonb;
  v_detail text;
  v_msg text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
    EXECUTE 'SET LOCAL ROLE ' || CASE WHEN p_uid IS NULL THEN 'postgres' ELSE 'authenticated' END;
    EXECUTE p_sql INTO v_out;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN v_out::text;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_msg = MESSAGE_TEXT;
    RETURN coalesce(nullif(v_detail, ''), v_msg);
  END;
END
$$;


-- The reviewer's call with the token of the card as it is now (a card loaded just before).
CREATE FUNCTION rehearsal.review(p_uid uuid, p_vehicle uuid, p_decision text, p_reason text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  RETURN rehearsal.call_as(p_uid, format('SELECT public.ops_review_vehicle(%L, %L, %L, %L)',
           p_vehicle, p_decision, public._vehicle_review_token(p_vehicle), p_reason));
END
$$;


-- Ids: operator a…02; Doris, approved with a moto: b…10 (user a…20); Dulce, suspended: b…07 (a…17).
-- Bruno, a new driver in review with a bicycle: b…30 (user a…30), bicycle c…30, photo e…30.

-- T1 an approved driver adds a bicycle: "Sin chapa", it takes deliveries, it waits for its review --
DO $t$
DECLARE v_res text; r record;
BEGIN
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, has_plate, capacity, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000020', 'b0000000-0000-4000-8000-000000000010', 'bicicleta', '', '', 0,
            'Roja', 'Sin chapa', false, 0, false) $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T1 an approved driver adds a bicycle without a plate', v_res); RETURN; END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000020';
  IF r.has_plate OR r.plate_number <> 'Sin chapa' OR NOT r.accepts_cargo OR r.max_cargo_weight_kg <> 15
     OR r.review_status <> 'pending' OR r.is_active THEN
    PERFORM rehearsal.fail('T1 the bicycle is saved as a pending bicycle without a plate', row_to_json(r)::text);
  END IF;
END
$t$;

-- T2 a bicycle sent with a plate is saved without one --------------------------------------------
DO $t$
DECLARE v_res text; r record;
BEGIN
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    INSERT INTO public.vehicles (id, driver_id, type, color, plate_number, has_plate, capacity, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000021', 'b0000000-0000-4000-8000-000000000010', 'bicicleta',
            'Azul', 'B192837', true, 0, false) $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T2 a bicycle with a plate is taken', v_res); RETURN; END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000021';
  IF r.has_plate OR r.plate_number <> 'Sin chapa' THEN
    PERFORM rehearsal.fail('T2 a bicycle never keeps a plate', row_to_json(r)::text);
  END IF;
  -- A driver keeps three vehicles at most (00745): free the slot for the checks below.
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE public.vehicles SET removed_at = now(), is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000021';
  PERFORM set_config('app.vehicles_internal', '', true);
END
$t$;

-- T3 an auto still needs a plate --------------------------------------------------------------------
DO $t$
DECLARE v_res text;
BEGIN
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, has_plate, capacity, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000022', 'b0000000-0000-4000-8000-000000000010', 'auto', 'Lada', '2107', 1990,
            'Blanco', 'Sin chapa', false, 4, false) $q$);
  IF v_res <> 'vehicle_plate_required' THEN PERFORM rehearsal.fail('T3 an auto without a plate is refused', v_res); END IF;
END
$t$;

-- T4 the review of a bicycle needs its photo, not a circulación -------------------------------------
DO $t$
DECLARE v_res text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000020') THEN
    PERFORM rehearsal.fail('T4 the review of a bicycle (no bicycle: see T1)'); RETURN;
  END IF;
  v_res := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000020', 'approve');
  IF v_res NOT LIKE '%vehicle_documents_missing%' THEN
    PERFORM rehearsal.fail('T4 a bicycle without its photo is not approved', v_res);
  END IF;
  INSERT INTO public.driver_documents (id, driver_id, vehicle_id, document_type, storage_path, mime_type)
  VALUES ('e0000000-0000-4000-8000-000000000020', 'b0000000-0000-4000-8000-000000000010',
          'c0000000-0000-4000-8000-000000000020', 'vehicle_photo',
          'driver-docs/b0000000-0000-4000-8000-000000000010/vehicle_photo/bici.jpg', 'image/jpeg');
  v_res := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000020', 'approve');
  IF v_res NOT LIKE '%"success": true%' THEN
    PERFORM rehearsal.fail('T4 a bicycle with its photo is approved', v_res);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM net.sent WHERE body->>'body' LIKE 'Aprobamos tu bicicleta sin chapa%') THEN
    PERFORM rehearsal.fail('T4 the notice names the bicycle',
      (SELECT string_agg(body->>'body', ' | ') FROM net.sent));
  END IF;
END
$t$;

-- T5 a moto with only its photo still waits for its circulación ------------------------------------
DO $t$
DECLARE v_res text;
BEGIN
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, has_plate, capacity, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000023', 'b0000000-0000-4000-8000-000000000010', 'moto', 'Suzuki', 'AX', 2010,
            'Negra', 'Sin chapa', false, 1, false) $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T5 a moto without a plate is added', v_res); RETURN; END IF;
  INSERT INTO public.driver_documents (id, driver_id, vehicle_id, document_type, storage_path, mime_type)
  VALUES ('e0000000-0000-4000-8000-000000000023', 'b0000000-0000-4000-8000-000000000010',
          'c0000000-0000-4000-8000-000000000023', 'vehicle_photo',
          'driver-docs/b0000000-0000-4000-8000-000000000010/vehicle_photo/moto.jpg', 'image/jpeg');
  v_res := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000023', 'approve');
  IF v_res NOT LIKE '%vehicle_documents_missing%' THEN
    PERFORM rehearsal.fail('T5 a moto is still approved only with its circulación', v_res);
  END IF;
END
$t$;

-- T6 a new driver with a bicycle is approved only with its own verified photo ------------------------
DO $t$
DECLARE v_res text;
BEGIN
  SET LOCAL ROLE postgres;
  INSERT INTO public.users (id, role, full_name, phone)
  VALUES ('a0000000-0000-4000-8000-000000000030', 'customer', 'Bruno Bici', '+5350000030');
  INSERT INTO public.driver_profiles (id, user_id, status)
  VALUES ('b0000000-0000-4000-8000-000000000030', 'a0000000-0000-4000-8000-000000000030', 'under_review');
  BEGIN
    INSERT INTO public.vehicles (id, driver_id, type, color, plate_number, has_plate, capacity, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000030', 'b0000000-0000-4000-8000-000000000030', 'bicicleta',
            'Verde', 'Sin chapa', false, 0, true);
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM rehearsal.fail('T6 a driver in review registers a bicycle without a plate', SQLERRM);
    RETURN;
  END;
  -- A verified vehicle photo of another vehicle does not count; nor an unverified one of this one.
  INSERT INTO public.driver_documents (id, driver_id, vehicle_id, document_type, storage_path, mime_type, is_verified, verified_at, uploaded_at)
  VALUES ('e0000000-0000-4000-8000-000000000030', 'b0000000-0000-4000-8000-000000000030',
          'c0000000-0000-4000-8000-000000000030', 'vehicle_photo',
          'driver-docs/b0000000-0000-4000-8000-000000000030/vehicle_photo/1.jpg', 'image/jpeg', false, NULL, now() - interval '1 minute');
  RESET ROLE;
  v_res := rehearsal.run_as(NULL, $q$ UPDATE public.driver_profiles SET status = 'approved'
                                      WHERE id = 'b0000000-0000-4000-8000-000000000030' $q$);
  IF v_res <> 'vehicle_photo_not_verified' THEN
    PERFORM rehearsal.fail('T6 a bicycle without a verified photo blocks the approval', v_res);
  END IF;
  UPDATE public.driver_documents SET is_verified = true, verified_at = now()
   WHERE id = 'e0000000-0000-4000-8000-000000000030';
  v_res := rehearsal.run_as(NULL, $q$ UPDATE public.driver_profiles SET status = 'approved'
                                      WHERE id = 'b0000000-0000-4000-8000-000000000030' $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T6 a bicycle with its verified photo is approved', v_res); RETURN; END IF;
  IF (SELECT review_status FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000030') <> 'approved' THEN
    PERFORM rehearsal.fail('T6 the bicycle is approved with its driver');
  END IF;
END
$t$;

-- T7 reinstating a suspended driver does not ask again for the photo of an approved vehicle ---------
DO $t$
DECLARE v_res text;
BEGIN
  -- Dulce's triciclo was approved (00745's backfill); its photo was never verified as a document.
  -- Only the server writes photo_required_since (tg_vehicles_delivery_rules keeps the old value).
  ALTER TABLE public.vehicles DISABLE TRIGGER trg_vehicles_delivery_rules;
  UPDATE public.vehicles SET photo_required_since = now() - interval '1 day'
   WHERE id = 'c0000000-0000-4000-8000-000000000008';
  ALTER TABLE public.vehicles ENABLE TRIGGER trg_vehicles_delivery_rules;
  v_res := rehearsal.run_as(NULL, $q$ UPDATE public.driver_profiles SET status = 'approved'
                                      WHERE id = 'b0000000-0000-4000-8000-000000000007' $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T7 a suspended driver with an approved vehicle is reinstated', v_res); END IF;
END
$t$;

-- T8 the check takes a bicycle, and only "Sin chapa" ------------------------------------------------
DO $t$
DECLARE v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
   WHERE conrelid = 'public.vehicles'::regclass AND conname = 'vehicles_plate_needed';
  IF v_def NOT LIKE '%bicicleta%' OR v_def NOT LIKE '%Sin chapa%' THEN
    PERFORM rehearsal.fail('T8 vehicles_plate_needed takes a bicycle without a plate', v_def);
  END IF;
END
$t$;

-- T9 a cyclist adds a moto: it is not approved without a driver's license --------------------------
DO $t$
DECLARE v_res text;
BEGIN
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000030', $q$
    INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, has_plate, capacity, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000031', 'b0000000-0000-4000-8000-000000000030', 'moto', 'Suzuki', 'AX', 2010,
            'Roja', 'Sin chapa', false, 1, false) $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T9 the cyclist adds a moto', v_res); RETURN; END IF;
  INSERT INTO public.driver_documents (id, driver_id, vehicle_id, document_type, storage_path, mime_type) VALUES
    ('e0000000-0000-4000-8000-000000000031', 'b0000000-0000-4000-8000-000000000030', 'c0000000-0000-4000-8000-000000000031',
     'vehicle_photo', 'driver-docs/b0000000-0000-4000-8000-000000000030/vehicle_photo/moto.jpg', 'image/jpeg'),
    ('e0000000-0000-4000-8000-000000000032', 'b0000000-0000-4000-8000-000000000030', 'c0000000-0000-4000-8000-000000000031',
     'vehicle_registration', 'driver-docs/b0000000-0000-4000-8000-000000000030/vehicle_registration/moto.jpg', 'image/jpeg');
  v_res := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000031', 'approve');
  IF v_res NOT LIKE '%driver_license_missing%' THEN
    PERFORM rehearsal.fail('T9 the moto of a driver without a license is not approved', v_res);
  END IF;
  -- An older verified license does not stand in for the newest, rejected one (Codex, TG4-B03).
  INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, mime_type, is_verified, verified_at, uploaded_at)
  VALUES ('e0000000-0000-4000-8000-000000000034', 'b0000000-0000-4000-8000-000000000030', 'drivers_license',
          'driver-docs/b0000000-0000-4000-8000-000000000030/drivers_license/0.jpg', 'image/jpeg', true, now(), now() - interval '2 days');
  INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, mime_type, rejection_reason, uploaded_at)
  VALUES ('e0000000-0000-4000-8000-000000000035', 'b0000000-0000-4000-8000-000000000030', 'drivers_license',
          'driver-docs/b0000000-0000-4000-8000-000000000030/drivers_license/r.jpg', 'image/jpeg', 'Ilegible', now() - interval '1 day');
  v_res := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000031', 'approve');
  IF v_res NOT LIKE '%driver_license_missing%' THEN
    PERFORM rehearsal.fail('T9 an older license does not stand in for the newest, rejected one', v_res);
  END IF;
  -- A new one, not reviewed yet: still refused.
  INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, mime_type)
  VALUES ('e0000000-0000-4000-8000-000000000033', 'b0000000-0000-4000-8000-000000000030', 'drivers_license',
          'driver-docs/b0000000-0000-4000-8000-000000000030/drivers_license/1.jpg', 'image/jpeg');
  v_res := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000031', 'approve');
  IF v_res NOT LIKE '%driver_license_missing%' THEN
    PERFORM rehearsal.fail('T9 a license not reviewed yet does not do', v_res);
  END IF;
  UPDATE public.driver_documents SET is_verified = true, verified_at = now() WHERE id = 'e0000000-0000-4000-8000-000000000033';
  v_res := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000031', 'approve');
  IF v_res NOT LIKE '%"success": true%' THEN
    PERFORM rehearsal.fail('T9 with his newest license verified it is approved', v_res);
  END IF;
END
$t$;

-- T10 a bicycle keeps no year or seats, and starts with the categories it carries -------------------
DO $t$
DECLARE v_res text; v_row record;
BEGIN
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000030', $q$
    INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, has_plate, capacity,
                                 is_active, accepted_cargo_categories)
    VALUES ('c0000000-0000-4000-8000-000000000040', 'b0000000-0000-4000-8000-000000000030', 'bicicleta', '', '', 2020,
            'Azul', 'Sin chapa', false, 4, false, '{}') $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T10 a bicycle is added', v_res); RETURN; END IF;
  SELECT year, capacity, accepted_cargo_categories::text AS cats INTO v_row
    FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000040';
  IF v_row.year <> 0 OR v_row.capacity <> 0 THEN
    PERFORM rehearsal.fail('T10 a bicycle has year and seats 0', v_row.year || ' / ' || v_row.capacity);
  END IF;
  IF v_row.cats NOT LIKE '%paquete_pequeno%' OR v_row.cats NOT LIKE '%documentos%' OR v_row.cats NOT LIKE '%comida%' THEN
    PERFORM rehearsal.fail('T10 a bicycle starts with documents, food and small packages', v_row.cats);
  END IF;
END
$t$;

-- T11 "Solo mensajería" follows the chosen vehicle: kept on a swap to another cargo vehicle,
-- off once no chosen vehicle takes cargo ---------------------------------------------------------
DO $t$
DECLARE v_res text;
BEGIN
  IF NOT (SELECT cargo_only FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000030') THEN
    PERFORM rehearsal.fail('T11 the cyclist works in "Solo mensajería" (see T6)'); RETURN;
  END IF;
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000030', $q$
    UPDATE public.vehicles SET accepts_cargo = true, max_cargo_weight_kg = 20, accepted_cargo_categories = '{documentos}'
     WHERE id = 'c0000000-0000-4000-8000-000000000031' $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T11 the moto takes cargo', v_res); RETURN; END IF;
  v_res := rehearsal.call_as('a0000000-0000-4000-8000-000000000030',
             $q$ SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000031') $q$);
  IF v_res LIKE '%error%' THEN PERFORM rehearsal.fail('T11 he chooses the moto', v_res); RETURN; END IF;
  BEGIN SET CONSTRAINTS public.trg_vehicles_cargo_only_left IMMEDIATE; EXCEPTION WHEN undefined_object THEN NULL; END;
  IF NOT (SELECT cargo_only FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000030') THEN
    PERFORM rehearsal.fail('T11 a swap to another cargo vehicle keeps "Solo mensajería"');
  END IF;
  v_res := rehearsal.call_as('a0000000-0000-4000-8000-000000000030',
             $q$ SELECT public.remove_my_vehicle('c0000000-0000-4000-8000-000000000031') $q$);
  IF v_res LIKE '%error%' THEN PERFORM rehearsal.fail('T11 he removes the moto', v_res); RETURN; END IF;
  BEGIN SET CONSTRAINTS public.trg_vehicles_cargo_only_left IMMEDIATE; EXCEPTION WHEN undefined_object THEN NULL; END;
  IF (SELECT cargo_only FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000030') THEN
    PERFORM rehearsal.fail('T11 removing the chosen vehicle turns "Solo mensajería" off');
  END IF;
  BEGIN SET CONSTRAINTS public.trg_vehicles_cargo_only_left DEFERRED; EXCEPTION WHEN undefined_object THEN NULL; END;
END
$t$;

-- T12 the apps can ask whether bicycles are taken --------------------------------------------------
DO $t$
DECLARE v_res text;
BEGIN
  v_res := rehearsal.call_as('a0000000-0000-4000-8000-000000000030', $q$ SELECT to_jsonb(public.bicycles_supported()) $q$);
  IF v_res <> 'true' THEN PERFORM rehearsal.fail('T12 bicycles_supported() answers true', v_res); END IF;
END
$t$;

-- T13 editing the chosen bicycle into a moto sends it back to review (00745), so it is not chosen any
-- more: "Solo mensajería" goes off at commit, with only the columns the edit screen sends ----------
DO $t$
DECLARE v_res text;
BEGIN
  v_res := rehearsal.call_as('a0000000-0000-4000-8000-000000000030',
             $q$ SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000030') $q$);
  IF v_res LIKE '%error%' THEN PERFORM rehearsal.fail('T13 he chooses his bicycle again', v_res); RETURN; END IF;
  BEGIN SET CONSTRAINTS public.trg_vehicles_cargo_only_left IMMEDIATE; EXCEPTION WHEN undefined_object THEN NULL; END;
  IF NOT (SELECT cargo_only FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000030') THEN
    PERFORM rehearsal.fail('T13 with the bicycle he is in "Solo mensajería"'); RETURN;
  END IF;
  v_res := rehearsal.run_as('a0000000-0000-4000-8000-000000000030', $q$
    UPDATE public.vehicles SET type = 'moto', make = 'Suzuki', model = 'AX', year = 2012, color = 'Gris', capacity = 1
     WHERE id = 'c0000000-0000-4000-8000-000000000030' $q$);
  IF v_res <> 'ok' THEN PERFORM rehearsal.fail('T13 he edits it into a moto', v_res); RETURN; END IF;
  BEGIN SET CONSTRAINTS public.trg_vehicles_cargo_only_left IMMEDIATE; EXCEPTION WHEN undefined_object THEN NULL; END;
  IF (SELECT is_active FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000030') THEN
    PERFORM rehearsal.fail('T13 the edit sends the vehicle back to review (setup)');
  ELSIF (SELECT cargo_only FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000030') THEN
    PERFORM rehearsal.fail('T13 "Solo mensajería" goes off when the edit leaves no chosen vehicle');
  END IF;
  BEGIN SET CONSTRAINTS public.trg_vehicles_cargo_only_left DEFERRED; EXCEPTION WHEN undefined_object THEN NULL; END;
END
$t$;
