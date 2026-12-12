-- Checks of the rehearsal of 00745. Each check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration nearly all of them fail.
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

CREATE FUNCTION rehearsal.migrated() RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name = 'review_status') $$;

-- The reviewer's call with the token of the card as it is now (a card loaded just before).
CREATE FUNCTION rehearsal.review(p_uid uuid, p_vehicle uuid, p_decision text, p_reason text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  RETURN rehearsal.call_as(p_uid, format('SELECT public.ops_review_vehicle(%L, %L, %L, %L)',
           p_vehicle, p_decision, public._vehicle_review_token(p_vehicle), p_reason));
END
$$;

-- Ids used below.
-- admin a…01, operator a…02, rider a…03, marketing a…04
-- Daniel moto b…01 (user a…11), Dora triciclo b…02 (a…12), Dario in review b…03 (a…13),
-- Diego auto b…04 (a…14), Delia auto b…05 (a…15), Dino confort b…06 (a…16),
-- Dulce suspended b…07 (a…17), Duarte auto with filler plate b…08 (a…18),
-- Dana pending, no vehicle b…09 (a…19), Doris moto b…10 (a…20), Olga operator-driver b…11 (a…21),
-- Pía, a Moto Deportiva pilot with a Confort, b…12 (a…22).

-- T1 the backfill ------------------------------------------------------------------------------------
DO $t$
DECLARE r record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T1 the vehicles review columns exist'); RETURN; END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000001';
  IF r.review_status <> 'approved' OR r.plate_key IS DISTINCT FROM 'M481516' OR NOT r.is_active THEN
    PERFORM rehearsal.fail('T1a an approved driver''s vehicle is approved with its plate confirmed', row_to_json(r)::text);
  END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000002';
  IF r.removed_at IS NULL OR r.is_active THEN
    PERFORM rehearsal.fail('T1b an inactive vehicle of a redone onboarding is removed', row_to_json(r)::text);
  END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000003';
  IF r.has_plate OR r.plate_number <> 'Sin chapa' OR r.review_status <> 'approved' OR r.plate_key IS NOT NULL THEN
    PERFORM rehearsal.fail('T1c a triciclo with the form example becomes Sin chapa, still approved', row_to_json(r)::text);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_actions WHERE action = 'vehicle_no_plate'
                 AND target_id = 'c0000000-0000-4000-8000-000000000003' AND old_values ->> 'plate_number' = 'X12345') THEN
    PERFORM rehearsal.fail('T1d the old filler plate stays in admin_actions');
  END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000004';
  IF r.has_plate OR r.review_status <> 'pending' THEN
    PERFORM rehearsal.fail('T1e a vehicle in review becomes Sin chapa and stays pending', row_to_json(r)::text);
  END IF;
  IF EXISTS (SELECT 1 FROM public.vehicles WHERE id IN ('c0000000-0000-4000-8000-000000000005',
             'c0000000-0000-4000-8000-000000000006') AND (plate_key IS NOT NULL OR review_status <> 'approved')) THEN
    PERFORM rehearsal.fail('T1f a real plate in two accounts stays unconfirmed in both');
  END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000008';
  IF r.review_status <> 'approved' THEN
    PERFORM rehearsal.fail('T1g a suspended driver''s vehicle is approved', row_to_json(r)::text);
  END IF;
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000009';
  IF NOT r.has_plate OR r.plate_key IS NOT NULL OR r.review_status <> 'approved' THEN
    PERFORM rehearsal.fail('T1h an auto with a filler plate keeps it, without a confirmed plate', row_to_json(r)::text);
  END IF;
  IF (SELECT vehicle_id FROM public.driver_documents WHERE id = 'e0000000-0000-4000-8000-000000000001')
       IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001'
     OR (SELECT vehicle_id FROM public.driver_documents WHERE id = 'e0000000-0000-4000-8000-000000000002') IS NOT NULL
     OR (SELECT vehicle_id FROM public.driver_documents WHERE id = 'e0000000-0000-4000-8000-000000000003')
       IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000004' THEN
    PERFORM rehearsal.fail('T1i vehicle documents get the driver''s vehicle, the others none');
  END IF;
END
$t$;

-- T2 one chosen vehicle per driver, and an approved driver's chosen vehicle is approved -----------
DO $t$
DECLARE v text;
BEGIN
  v := rehearsal.run_as(NULL, $q$INSERT INTO public.vehicles (driver_id, type, plate_number, is_active)
                              VALUES ('b0000000-0000-4000-8000-000000000006', 'confort', 'C444445', true)$q$);
  IF v = 'ok' THEN
    PERFORM rehearsal.fail('T2a a second active vehicle is refused, even without a JWT');
  END IF;
  -- An admin cannot make a vehicle in review the chosen one of an approved driver.
  v := rehearsal.run_as(NULL, $q$
    INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000020', 'b0000000-0000-4000-8000-000000000006', 'auto', 'C444446', false);
    UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000007';
    UPDATE public.vehicles SET is_active = true WHERE id = 'c0000000-0000-4000-8000-000000000020';$q$);
  IF v <> 'vehicle_not_approved' THEN
    PERFORM rehearsal.fail('T2b a vehicle in review cannot become an approved driver''s chosen vehicle', v);
  END IF;
END
$t$;

-- T3 a driver adds vehicles after approval: pending, not chosen, at most 3 --------------------------
DO $t$
DECLARE v text; r record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T3 (no migration)'); RETURN; END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status, plate_key)
    VALUES ('c0000000-0000-4000-8000-000000000101', 'b0000000-0000-4000-8000-000000000001', 'auto', 'K101101',
            true, 'approved', 'K101101')$q$);
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101';
  IF v <> 'ok' OR r.id IS NULL OR r.is_active OR r.review_status <> 'pending' OR r.plate_key IS NOT NULL THEN
    PERFORM rehearsal.fail('T3a a vehicle added after approval is pending and not chosen', v || ' ' || coalesce(row_to_json(r)::text, ''));
  END IF;
  IF (SELECT id FROM public.vehicles WHERE driver_id = 'b0000000-0000-4000-8000-000000000001' AND is_active)
       IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T3b the driver keeps working with his moto');
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    INSERT INTO public.vehicles (id, driver_id, type, plate_number)
    VALUES ('c0000000-0000-4000-8000-000000000102', 'b0000000-0000-4000-8000-000000000001', 'triciclo', 'X12345')$q$);
  IF v <> 'ok' OR (SELECT has_plate FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000102') THEN
    PERFORM rehearsal.fail('T3c a triciclo with an example plate is saved as Sin chapa', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number)
    VALUES ('b0000000-0000-4000-8000-000000000001', 'moto', 'M101103')$q$);
  IF v <> 'vehicle_limit' THEN
    PERFORM rehearsal.fail('T3d a fourth vehicle is refused', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number, is_active)
    VALUES ('b0000000-0000-4000-8000-000000000001', 'moto', 'M101104', false)$q$);
  IF v <> 'vehicle_limit' THEN
    PERFORM rehearsal.fail('T3e the limit holds without a JWT too', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number, removed_at)
    VALUES ('b0000000-0000-4000-8000-000000000001', 'moto', 'M101105', now())$q$);
  IF v <> 'vehicle_limit' THEN
    PERFORM rehearsal.fail('T3i a driver cannot pass the limit by sending removed_at', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000014', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number) VALUES ('b0000000-0000-4000-8000-000000000004', 'auto', 'P123456')$q$);
  IF v <> 'vehicle_plate_placeholder' THEN
    PERFORM rehearsal.fail('T3f an auto with an example plate is refused', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000014', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number, has_plate) VALUES ('b0000000-0000-4000-8000-000000000004', 'auto', 'x', false)$q$);
  IF v <> 'vehicle_plate_required' THEN
    PERFORM rehearsal.fail('T3g an auto without a plate is refused', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000017', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number) VALUES ('b0000000-0000-4000-8000-000000000007', 'moto', 'S171717')$q$);
  IF v <> 'vehicle_add_while_suspended' THEN
    PERFORM rehearsal.fail('T3h a suspended driver cannot add a vehicle', v);
  END IF;
END
$t$;

-- T4 what only the review writes ---------------------------------------------------------------------
DO $t$
DECLARE v text; r record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T4 (no migration)'); RETURN; END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.vehicles SET review_status = 'approved', plate_key = 'K101101', color = 'Verde'
     WHERE id = 'c0000000-0000-4000-8000-000000000101'$q$);
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101';
  IF v <> 'ok' OR r.review_status <> 'pending' OR r.plate_key IS NOT NULL OR r.color <> 'Verde' THEN
    PERFORM rehearsal.fail('T4a a driver cannot approve his vehicle (the rest saves)', v || ' ' || row_to_json(r)::text);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.vehicles SET is_active = true WHERE id = 'c0000000-0000-4000-8000-000000000101'$q$);
  IF v <> 'vehicle_active_locked' THEN
    PERFORM rehearsal.fail('T4b a driver cannot choose a vehicle by writing is_active', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.vehicles SET removed_at = now() WHERE id = 'c0000000-0000-4000-8000-000000000101'$q$);
  IF v <> 'ok' OR (SELECT removed_at FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101') IS NOT NULL THEN
    PERFORM rehearsal.fail('T4c a driver cannot remove a vehicle by writing removed_at', v);
  END IF;
END
$t$;

-- T5 the review: operator, bound to what he saw ---------------------------------------------------
DO $t$
DECLARE v text; v_tok text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T5 (no migration)'); RETURN; END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000101', 'approve');
  IF v NOT LIKE '%forbidden%' THEN
    PERFORM rehearsal.fail('T5a marketing cannot review a vehicle', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', $q$
    SELECT public.ops_review_vehicle('c0000000-0000-4000-8000-000000000101', 'approve', 'not-the-card-token')$q$);
  IF v NOT LIKE '%vehicle_changed%' THEN
    PERFORM rehearsal.fail('T5b a decision taken on another version of the card is refused', v);
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000101', 'reject', 'no');
  IF v NOT LIKE '%reason_required%' THEN
    PERFORM rehearsal.fail('T5c a rejection needs a reason', v);
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000004', 'approve');
  IF v NOT LIKE '%driver_in_review%' THEN
    PERFORM rehearsal.fail('T5d the vehicle of a driver in review is reviewed with him', v);
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000021', 'c0000000-0000-4000-8000-000000000011', 'approve');
  IF v NOT LIKE '%self_action%' THEN
    PERFORM rehearsal.fail('T5e an operator cannot review his own vehicle', v);
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000101', 'approve');
  IF v NOT LIKE '%vehicle_documents_missing%' THEN
    PERFORM rehearsal.fail('T5j a vehicle without its photo and circulación is not approved', v);
  END IF;
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    INSERT INTO public.driver_documents (driver_id, document_type, storage_path, file_name, vehicle_id) VALUES
      ('b0000000-0000-4000-8000-000000000001', 'vehicle_photo',
       'driver-docs/b0000000-0000-4000-8000-000000000001/vehicle_photo/1-auto.jpg', 'auto.jpg', 'c0000000-0000-4000-8000-000000000101'),
      ('b0000000-0000-4000-8000-000000000001', 'vehicle_registration',
       'driver-docs/b0000000-0000-4000-8000-000000000001/vehicle_registration/1-circ.jpg', 'circ.jpg', 'c0000000-0000-4000-8000-000000000101')$q$);
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000101', 'approve');
  IF v NOT LIKE '%"success": true%' OR (SELECT review_status FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101') <> 'approved'
     OR (SELECT plate_key FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101') IS DISTINCT FROM 'K101101'
     OR (SELECT is_active FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101') THEN
    PERFORM rehearsal.fail('T5f the operator approves it: approved, plate confirmed, not chosen (he has one)', v);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_actions WHERE action = 'approve_vehicle'
                 AND target_id = 'c0000000-0000-4000-8000-000000000101' AND admin_id = 'a0000000-0000-4000-8000-000000000002')
     OR NOT EXISTS (SELECT 1 FROM net.sent WHERE url LIKE '%/send-push' AND body ->> 'title' = 'Vehículo aprobado'
                    AND body -> 'user_ids' ->> 0 = 'a0000000-0000-4000-8000-000000000011') THEN
    PERFORM rehearsal.fail('T5g the approval is recorded and the driver is told');
  END IF;
  -- Diego's shared plate: confirm it (an approved vehicle whose plate was not confirmed).
  v := rehearsal.review('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000005', 'approve');
  IF v NOT LIKE '%"success": true%' OR (SELECT plate_key FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000005') IS DISTINCT FROM 'A372819' THEN
    PERFORM rehearsal.fail('T5h an admin confirms a plate', v);
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000005', 'reject', 'Chapa ilegible');
  IF v NOT LIKE '%invalid_transition%' THEN
    PERFORM rehearsal.fail('T5i an approved vehicle cannot be rejected from the queue', v);
  END IF;
  -- The card binds the type and the documents: Doris adds an auto, the reviewer loads its card.
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    INSERT INTO public.vehicles (id, driver_id, type, plate_number)
    VALUES ('c0000000-0000-4000-8000-000000000103', 'b0000000-0000-4000-8000-000000000010', 'auto', 'D303031')$q$);
  v_tok := public._vehicle_review_token('c0000000-0000-4000-8000-000000000103');
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    UPDATE public.vehicles SET type = 'moto' WHERE id = 'c0000000-0000-4000-8000-000000000103'$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', format(
    'SELECT public.ops_review_vehicle(%L, %L, %L)', 'c0000000-0000-4000-8000-000000000103', 'approve', v_tok));
  IF v NOT LIKE '%vehicle_changed%' THEN
    PERFORM rehearsal.fail('T5k a type changed after the card was loaded is not approved', v);
  END IF;
  v_tok := public._vehicle_review_token('c0000000-0000-4000-8000-000000000103');
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    INSERT INTO public.driver_documents (driver_id, document_type, storage_path, file_name, vehicle_id) VALUES
      ('b0000000-0000-4000-8000-000000000010', 'vehicle_photo',
       'driver-docs/b0000000-0000-4000-8000-000000000010/vehicle_photo/2-moto.jpg', 'moto.jpg', 'c0000000-0000-4000-8000-000000000103')$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', format(
    'SELECT public.ops_review_vehicle(%L, %L, %L)', 'c0000000-0000-4000-8000-000000000103', 'approve', v_tok));
  IF v NOT LIKE '%vehicle_changed%' THEN
    PERFORM rehearsal.fail('T5l a document added after the card was loaded is not approved unseen', v);
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000103', 'approve');
  IF v NOT LIKE '%vehicle_documents_missing%' THEN
    PERFORM rehearsal.fail('T5m with the current card the decision goes on (here: the circulación is missing)', v);
  END IF;
  -- Every field of a document the card shows: another reviewer verifies the photo.
  v_tok := public._vehicle_review_token('c0000000-0000-4000-8000-000000000103');
  PERFORM rehearsal.run_as(NULL, $q$
    UPDATE public.driver_documents SET is_verified = true, verified_at = now()
     WHERE vehicle_id = 'c0000000-0000-4000-8000-000000000103' AND document_type = 'vehicle_photo'$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', format(
    'SELECT public.ops_review_vehicle(%L, %L, %L)', 'c0000000-0000-4000-8000-000000000103', 'approve', v_tok));
  IF v NOT LIKE '%vehicle_changed%' THEN
    PERFORM rehearsal.fail('T5n a document verified after the card was loaded makes it stale', v);
  END IF;
  -- The license on file: same row, another file.
  v_tok := public._vehicle_review_token('c0000000-0000-4000-8000-000000000102');
  PERFORM rehearsal.run_as(NULL, $q$
    UPDATE public.driver_documents SET storage_path = 'driver-docs/b0000000-0000-4000-8000-000000000001/drivers_license/2.jpg'
     WHERE id = 'e0000000-0000-4000-8000-000000000004'$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', format(
    'SELECT public.ops_review_vehicle(%L, %L, %L)', 'c0000000-0000-4000-8000-000000000102', 'approve', v_tok));
  IF v NOT LIKE '%vehicle_changed%' THEN
    PERFORM rehearsal.fail('T5o a license changed after the card was loaded makes it stale', v);
  END IF;
  -- The other accounts with the plate: Dora registers Doris's plate.
  v_tok := public._vehicle_review_token('c0000000-0000-4000-8000-000000000103');
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000012', $q$
    INSERT INTO public.vehicles (id, driver_id, type, plate_number)
    VALUES ('c0000000-0000-4000-8000-000000000104', 'b0000000-0000-4000-8000-000000000002', 'moto', 'D-303 031')$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', format(
    'SELECT public.ops_review_vehicle(%L, %L, %L)', 'c0000000-0000-4000-8000-000000000103', 'approve', v_tok));
  IF v NOT LIKE '%vehicle_changed%' THEN
    PERFORM rehearsal.fail('T5p another account registering the plate after the card was loaded makes it stale', v);
  END IF;
END
$t$;

-- T23 the token is the version of the whole card: nothing the card shows is left out ----------------
-- Diego (auto c…05) and Delia (auto c…06) share A372819. The card under review is Diego's.
CREATE FUNCTION rehearsal.card(p_vehicle uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT e FROM jsonb_array_elements(rehearsal.call_as('a0000000-0000-4000-8000-000000000001',
    format('SELECT public.ops_vehicles(%L)', (SELECT driver_id FROM public.vehicles WHERE id = p_vehicle)))::jsonb -> 'vehicles') e
   WHERE e ->> 'id' = p_vehicle::text $$;
DO $t$
DECLARE
  c_diego constant uuid := 'c0000000-0000-4000-8000-000000000005';
  v text; v_card jsonb; v_shown boolean; v_step record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T23 (no migration)'); RETURN; END IF;
  -- Each change of another account or of the driver that the card shows makes a decision stale. Every
  -- step runs in its own subtransaction, undone at the end (the failures are recorded outside it).
  FOR v_step IN SELECT * FROM (VALUES
    ('T23a the other account stops working with it',
     $q$UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000006'$q$),
    ('T23b the other account removes it',
     $q$UPDATE public.vehicles SET is_active = false, removed_at = now() WHERE id = 'c0000000-0000-4000-8000-000000000006'$q$),
    ('T23c the other plate gets confirmed',
     $q$UPDATE public.vehicles SET plate_key = CASE WHEN plate_key IS NULL THEN 'A372819' END WHERE id = 'c0000000-0000-4000-8000-000000000006'$q$),
    ('T23d the other account changes its name',
     $q$UPDATE public.users SET full_name = 'Otro Nombre' WHERE id = 'a0000000-0000-4000-8000-000000000015'$q$),
    ('T23e the driver is suspended',
     $q$UPDATE public.driver_profiles SET status = 'suspended' WHERE id = 'b0000000-0000-4000-8000-000000000004'$q$)
  ) AS s(name, change) LOOP
    BEGIN
      UPDATE public.vehicles SET plate_key = NULL WHERE id = c_diego;
      v_card := rehearsal.card(c_diego);
      v := rehearsal.run_as(NULL, v_step.change);
      v_shown := v = 'ok' AND rehearsal.card(c_diego) - 'review_token' <> v_card - 'review_token';
      v := rehearsal.call_as('a0000000-0000-4000-8000-000000000001', format(
        'SELECT public.ops_review_vehicle(%L, %L, %L)', c_diego, 'approve', v_card ->> 'review_token'));
      RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v;
    EXCEPTION WHEN SQLSTATE 'P0099' THEN
      IF NOT v_shown THEN PERFORM rehearsal.fail(v_step.name || ': the card does not show it'); END IF;
      IF SQLERRM NOT LIKE '%vehicle_changed%' THEN PERFORM rehearsal.fail(v_step.name, SQLERRM); END IF;
    END;
  END LOOP;
  -- Who is online is not on the card: connecting does not make a decision stale. (The plate online in
  -- another account is refused when it matters: T7f.)
  BEGIN
    UPDATE public.vehicles SET plate_key = NULL WHERE id = c_diego;
    v_card := rehearsal.card(c_diego);
    v := rehearsal.run_as(NULL, $q$UPDATE public.driver_profiles SET is_online = NOT is_online WHERE id = 'b0000000-0000-4000-8000-000000000005'$q$);
    v := v || ' ' || rehearsal.call_as('a0000000-0000-4000-8000-000000000001', format(
      'SELECT public.ops_review_vehicle(%L, %L, %L)', c_diego, 'approve', v_card ->> 'review_token'));
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v;
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    IF v_card::text LIKE '%is_online%' THEN PERFORM rehearsal.fail('T23f the card says who is online'); END IF;
    IF SQLERRM NOT LIKE 'ok %"success": true%' THEN PERFORM rehearsal.fail('T23g another account connecting does not make the card stale', SQLERRM); END IF;
  END;
END
$t$;

-- T6 choosing the vehicle ---------------------------------------------------------------------------
DO $t$
DECLARE v text; v_ride uuid := 'd0000000-0000-4000-8000-000000000001';
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T6 (no migration)'); RETURN; END IF;
  -- A searching ride with a pending offer for Daniel (moto).
  PERFORM rehearsal.run_as(NULL, $q$
    INSERT INTO public.rides (id, customer_id, service_type, status) VALUES
      ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'moto_standard', 'searching');
    INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES
      ('d0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001');$q$);
  IF (SELECT vehicle_id FROM public.ride_offers WHERE ride_id = v_ride) IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T6a an offer records the chosen vehicle');
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000102')$q$);
  IF v <> 'vehicle_not_approved' THEN
    PERFORM rehearsal.fail('T6b a vehicle in review cannot be chosen', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000014', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000101')$q$);
  IF v <> 'vehicle_not_found' THEN
    PERFORM rehearsal.fail('T6c another driver''s vehicle cannot be chosen', v);
  END IF;
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000001'$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000101')$q$);
  IF v <> 'driver_online' THEN
    PERFORM rehearsal.fail('T6d choosing is refused online', v);
  END IF;
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.driver_profiles SET is_online = false WHERE id = 'b0000000-0000-4000-8000-000000000001'$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000101')$q$);
  IF v NOT LIKE '%"changed": true%' THEN
    PERFORM rehearsal.fail('T6e choosing an approved vehicle offline works', v);
  END IF;
  IF (SELECT id FROM public.vehicles WHERE driver_id = 'b0000000-0000-4000-8000-000000000001' AND is_active)
       IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000101' THEN
    PERFORM rehearsal.fail('T6f the auto is now the chosen vehicle, the moto not');
  END IF;
  IF (SELECT status FROM public.ride_offers WHERE ride_id = v_ride) <> 'expired' THEN
    PERFORM rehearsal.fail('T6g choosing expires the pending offers');
  END IF;
  -- An offer for an auto ride now records the auto.
  PERFORM rehearsal.run_as(NULL, $q$
    INSERT INTO public.rides (id, customer_id, service_type, status) VALUES
      ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003', 'auto_standard', 'searching');
    INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES
      ('d0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001');
    UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000001', status = 'accepted'
     WHERE id = 'd0000000-0000-4000-8000-000000000002';$q$);
  IF (SELECT vehicle_id FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002') IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000101' THEN
    PERFORM rehearsal.fail('T6h the ride accepted after the change records the auto');
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000001')$q$);
  IF v <> 'driver_on_ride' THEN
    PERFORM rehearsal.fail('T6i choosing is refused with a ride in progress', v);
  END IF;
  PERFORM rehearsal.run_as(NULL, $q$UPDATE public.rides SET status = 'completed' WHERE id = 'd0000000-0000-4000-8000-000000000002'$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000001')$q$);
  IF v NOT LIKE '%"changed": true%' THEN
    PERFORM rehearsal.fail('T6j back to the moto once the ride is over', v);
  END IF;
  IF (SELECT vehicle_id FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002') IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000101' THEN
    PERFORM rehearsal.fail('T6k the past ride keeps the auto it used');
  END IF;
END
$t$;

-- T7 going online: an approved chosen vehicle, one account per confirmed plate ---------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T7 (no migration)'); RETURN; END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000014', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000004'$q$);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('T7a Diego goes online with his auto', v); END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000015', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000005'$q$);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('T7b Delia goes online: her plate is not confirmed, nothing blocks her', v); END IF;
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000015', $q$
    UPDATE public.driver_profiles SET is_online = false WHERE id = 'b0000000-0000-4000-8000-000000000005'$q$);
  PERFORM rehearsal.review('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000006', 'approve');
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000015', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000005'$q$);
  IF v <> 'vehicle_in_use_elsewhere' THEN
    PERFORM rehearsal.fail('T7c with both plates confirmed, the second account cannot go online', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000005'$q$);
  IF v <> 'vehicle_in_use_elsewhere' THEN
    PERFORM rehearsal.fail('T7d a system path cannot put her online either', v);
  END IF;
  -- Without a chosen vehicle: the 00491 gate.
  PERFORM rehearsal.call_as('a0000000-0000-4000-8000-000000000020', $q$SELECT public.remove_my_vehicle('c0000000-0000-4000-8000-000000000010')$q$);
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000020', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000010'$q$);
  IF v NOT LIKE 'driver_has_no_active_vehicle_for_online%' THEN
    PERFORM rehearsal.fail('T7e without a chosen vehicle nobody goes online', v);
  END IF;
END
$t$;

-- T7f confirming a plate while both accounts are online ------------------------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T7f (no migration)'); RETURN; END IF;
  -- Diego is online with A372819 confirmed; Delia's same plate is unconfirmed and she is online too.
  PERFORM rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET plate_key = NULL WHERE id = 'c0000000-0000-4000-8000-000000000006';
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000005'$q$);
  IF NOT (SELECT is_online FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000004')
     OR NOT (SELECT is_online FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000005') THEN
    PERFORM rehearsal.fail('T7f setup: both online');
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000006', 'approve');
  IF v NOT LIKE '%plate_in_use_elsewhere%'
     OR (SELECT plate_key FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000006') IS NOT NULL THEN
    PERFORM rehearsal.fail('T7f the plate is not confirmed while another account is online with it', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET plate_key = 'A372819' WHERE id = 'c0000000-0000-4000-8000-000000000006'$q$);
  IF v <> 'vehicle_in_use_elsewhere' THEN
    PERFORM rehearsal.fail('T7g nor by a direct write', v);
  END IF;
  PERFORM rehearsal.run_as(NULL, $q$
    UPDATE public.driver_profiles SET is_online = false WHERE id = 'b0000000-0000-4000-8000-000000000005'$q$);
END
$t$;

-- T8 changing the type or the plate sends that vehicle, not the driver, back to review ------------
DO $t$
DECLARE v text; r record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T8 (no migration)'); RETURN; END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000014', $q$
    UPDATE public.vehicles SET plate_number = 'A333334' WHERE id = 'c0000000-0000-4000-8000-000000000005'$q$);
  IF v <> 'vehicle_change_while_online' THEN
    PERFORM rehearsal.fail('T8a the plate of the chosen vehicle does not change online', v);
  END IF;
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000014', $q$
    UPDATE public.driver_profiles SET is_online = false WHERE id = 'b0000000-0000-4000-8000-000000000004'$q$);
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000014', $q$
    UPDATE public.vehicles SET plate_number = 'A333334' WHERE id = 'c0000000-0000-4000-8000-000000000005'$q$);
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000005';
  IF v <> 'ok' OR r.review_status <> 'pending' OR r.is_active OR r.plate_key IS NOT NULL THEN
    PERFORM rehearsal.fail('T8b offline, it goes back to review and stops being chosen', v || ' ' || row_to_json(r)::text);
  END IF;
  IF (SELECT status::text FROM public.driver_profiles WHERE id = 'b0000000-0000-4000-8000-000000000004') <> 'approved' THEN
    PERFORM rehearsal.fail('T8c the driver stays approved');
  END IF;
  -- Approving it again chooses it (he has no other).
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000005', 'approve');
  IF v NOT LIKE '%"chosen": true%' OR NOT (SELECT is_active FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000005') THEN
    PERFORM rehearsal.fail('T8d approving the only vehicle of a driver chooses it', v);
  END IF;
  -- Dora edits the make of her approved triciclo: no review.
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000012', $q$
    UPDATE public.vehicles SET make = 'Nueva' WHERE id = 'c0000000-0000-4000-8000-000000000003'$q$);
  IF v <> 'ok' OR (SELECT review_status FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000003') <> 'approved' THEN
    PERFORM rehearsal.fail('T8e the make saves without a review', v);
  END IF;
  -- An app before 00745 cannot leave "Sin chapa" in its form: to save a color it retypes the filler.
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000012', $q$
    UPDATE public.vehicles SET plate_number = 'X12345', color = 'azul' WHERE id = 'c0000000-0000-4000-8000-000000000003'$q$);
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000003';
  IF v <> 'ok' OR r.has_plate OR r.plate_number <> 'Sin chapa' OR r.color <> 'azul'
     OR r.review_status <> 'approved' OR NOT r.is_active THEN
    PERFORM rehearsal.fail('T8g a filler retyped on a Sin chapa vehicle saves the color without a review', v || ' ' || row_to_json(r)::text);
  END IF;
  -- An app before 00745 writes the real plate of a Sin chapa triciclo without has_plate.
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000012', $q$
    UPDATE public.vehicles SET plate_number = 'T202020' WHERE id = 'c0000000-0000-4000-8000-000000000003'$q$);
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000003';
  IF v <> 'ok' OR NOT r.has_plate OR r.plate_number <> 'T202020' OR r.review_status <> 'pending' THEN
    PERFORM rehearsal.fail('T8f a real plate on a Sin chapa vehicle from an old app is a plate change', v || ' ' || row_to_json(r)::text);
  END IF;
END
$t$;

-- T9 rejected, corrected, back to review ----------------------------------------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T9 (no migration)'); RETURN; END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003', 'reject', 'La circulación no se lee');
  IF v NOT LIKE '%"success": true%' OR (SELECT review_status FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000003') <> 'rejected' THEN
    PERFORM rehearsal.fail('T9a a rejection with a reason', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000012', $q$
    INSERT INTO public.driver_documents (driver_id, document_type, storage_path, mime_type, vehicle_id)
    VALUES ('b0000000-0000-4000-8000-000000000002', 'vehicle_registration',
            'driver-docs/b0000000-0000-4000-8000-000000000002/vehicle_registration/2.jpg', 'image/jpeg',
            'c0000000-0000-4000-8000-000000000003')$q$);
  IF v <> 'ok' OR (SELECT review_status FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000003') <> 'pending' THEN
    PERFORM rehearsal.fail('T9b a new document for a rejected vehicle sends it back to review', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000012', $q$
    INSERT INTO public.driver_documents (driver_id, document_type, storage_path, mime_type, vehicle_id)
    VALUES ('b0000000-0000-4000-8000-000000000002', 'vehicle_photo',
            'driver-docs/b0000000-0000-4000-8000-000000000002/vehicle_photo/3.jpg', 'image/jpeg',
            'c0000000-0000-4000-8000-000000000001')$q$);
  IF v <> 'document_vehicle_not_own' THEN
    PERFORM rehearsal.fail('T9c a document cannot point at another driver''s vehicle', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000012', $q$
    INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, mime_type, vehicle_id)
    VALUES ('e0000000-0000-4000-8000-000000000010', 'b0000000-0000-4000-8000-000000000002', 'selfie',
            'driver-docs/b0000000-0000-4000-8000-000000000002/selfie/1.jpg', 'image/jpeg',
            'c0000000-0000-4000-8000-000000000003')$q$);
  IF v <> 'ok' OR (SELECT vehicle_id FROM public.driver_documents WHERE id = 'e0000000-0000-4000-8000-000000000010') IS NOT NULL THEN
    PERFORM rehearsal.fail('T9d a selfie belongs to no vehicle', v);
  END IF;
END
$t$;

-- T10 onboarding: documents first, the vehicle at the end, a redone registration ------------------
DO $t$
DECLARE v text; v_old uuid;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T10 (no migration)'); RETURN; END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000019', $q$
    INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, mime_type)
    VALUES ('e0000000-0000-4000-8000-000000000020', 'b0000000-0000-4000-8000-000000000009', 'vehicle_photo',
            'driver-docs/b0000000-0000-4000-8000-000000000009/vehicle_photo/1.jpg', 'image/jpeg');
    INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000030', 'b0000000-0000-4000-8000-000000000009', 'moto', 'D909090', true);$q$);
  IF v <> 'ok' OR (SELECT vehicle_id FROM public.driver_documents WHERE id = 'e0000000-0000-4000-8000-000000000020')
       IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000030' THEN
    PERFORM rehearsal.fail('T10a the registration takes the documents uploaded before it', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000019', $q$
    INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active)
    VALUES ('c0000000-0000-4000-8000-000000000031', 'b0000000-0000-4000-8000-000000000009', 'triciclo', 'D919191', true)$q$);
  IF v <> 'ok' OR (SELECT removed_at FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000030') IS NULL
     OR NOT (SELECT is_active FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000031')
     OR (SELECT vehicle_id FROM public.driver_documents WHERE id = 'e0000000-0000-4000-8000-000000000020')
       IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000031' THEN
    PERFORM rehearsal.fail('T10b a redone registration replaces the vehicle and takes its documents', v);
  END IF;
  -- The admin approves the driver: his vehicle is approved with him.
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000001', $q$
    UPDATE public.driver_profiles SET status = 'approved', approved_at = now() WHERE id = 'b0000000-0000-4000-8000-000000000009'$q$);
  IF v <> 'ok' OR (SELECT review_status FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000031') <> 'approved'
     OR (SELECT plate_key FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000031') IS DISTINCT FROM 'D919191' THEN
    PERFORM rehearsal.fail('T10c approving a driver approves his vehicle and confirms its plate', v);
  END IF;
END
$t$;

-- T11 deleting a vehicle ---------------------------------------------------------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T11 (no migration)'); RETURN; END IF;
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000001'$q$);
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.remove_my_vehicle('c0000000-0000-4000-8000-000000000001')$q$);
  IF v <> 'driver_online' THEN
    PERFORM rehearsal.fail('T11a the chosen vehicle is not deleted online', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.remove_my_vehicle('c0000000-0000-4000-8000-000000000102')$q$);
  IF v NOT LIKE '%"removed": true%' THEN
    PERFORM rehearsal.fail('T11b another vehicle is deleted online', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.vehicles SET make = 'Otra' WHERE id = 'c0000000-0000-4000-8000-000000000102'$q$);
  IF v <> 'vehicle_removed' THEN
    PERFORM rehearsal.fail('T11c a deleted vehicle cannot be edited', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number) VALUES ('b0000000-0000-4000-8000-000000000001', 'moto', 'M101105')$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T11d a deleted vehicle frees its place in the limit', v);
  END IF;
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000011', $q$
    UPDATE public.driver_profiles SET is_online = false WHERE id = 'b0000000-0000-4000-8000-000000000001'$q$);
END
$t$;

-- T12 a released ride comes back only with a vehicle that serves it --------------------------------
DO $t$
DECLARE v text; v_ride uuid;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T12 (no migration)'); RETURN; END IF;
  PERFORM rehearsal.run_as(NULL, $q$
    INSERT INTO public.rides (id, customer_id, service_type, status) VALUES
      ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', 'moto_standard', 'searching');
    INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id, accepted_at) VALUES
      ('d0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', now() - interval '5 minutes');$q$);
  -- Daniel chooses his auto while the moto ride searches: he does not get it back.
  PERFORM rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000101')$q$);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000011', true);
  v_ride := public._reclaim_released_ride('b0000000-0000-4000-8000-000000000001');
  IF v_ride IS NOT NULL AND rehearsal.migrated() THEN
    PERFORM rehearsal.fail('T12a an auto does not reclaim a moto ride');
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM rehearsal.call_as('a0000000-0000-4000-8000-000000000011', $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000001')$q$);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000011', true);
  v_ride := public._reclaim_released_ride('b0000000-0000-4000-8000-000000000001');
  PERFORM set_config('request.jwt.claim.sub', '', true);
  IF v_ride IS DISTINCT FROM 'd0000000-0000-4000-8000-000000000003'
     OR (SELECT vehicle_id FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000003') IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T12b with the moto chosen again he gets the ride back, with the moto', coalesce(v_ride::text, 'null'));
  END IF;
END
$t$;

-- T13 a plate another account has: that account is told, once a day ------------------------------
DO $t$
DECLARE v text; v_before integer;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T13 (no migration)'); RETURN; END IF;
  SELECT count(*) INTO v_before FROM net.sent WHERE body ->> 'title' = 'Tu chapa en otra cuenta';
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000016', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number) VALUES ('b0000000-0000-4000-8000-000000000006', 'moto', 'm-481 516')$q$);
  IF v <> 'ok' OR (SELECT count(*) FROM net.sent WHERE body ->> 'title' = 'Tu chapa en otra cuenta'
                     AND body -> 'user_ids' ->> 0 = 'a0000000-0000-4000-8000-000000000011'
                     AND body ->> 'body' LIKE 'Dino C. registró%') <> v_before + 1 THEN
    PERFORM rehearsal.fail('T13a the owner of the confirmed plate is told who registered it', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000016', $q$
    UPDATE public.vehicles SET plate_number = 'M-481516' WHERE driver_id = 'b0000000-0000-4000-8000-000000000006' AND type = 'moto'$q$);
  IF (SELECT count(*) FROM net.sent WHERE body ->> 'title' = 'Tu chapa en otra cuenta') <> v_before + 1 THEN
    PERFORM rehearsal.fail('T13b not twice the same day for the same plate and account', v);
  END IF;
END
$t$;

-- T14 the queue for the panel ---------------------------------------------------------------------
DO $t$
DECLARE v jsonb; v_txt text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T14 (no migration)'); RETURN; END IF;
  v_txt := rehearsal.call_as('a0000000-0000-4000-8000-000000000003', $q$SELECT public.ops_vehicles()$q$);
  IF v_txt NOT LIKE '%forbidden%' THEN
    PERFORM rehearsal.fail('T14a a passenger cannot read the queue', v_txt);
  END IF;
  v_txt := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', $q$SELECT public.ops_vehicles()$q$);
  IF v_txt NOT LIKE '{%' THEN PERFORM rehearsal.fail('T14b the operator reads the queue', v_txt); RETURN; END IF;
  v := v_txt::jsonb;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v -> 'vehicles') e
                 WHERE e ->> 'id' = 'c0000000-0000-4000-8000-000000000003' AND e ->> 'review_status' = 'pending') THEN
    PERFORM rehearsal.fail('T14c the queue lists a vehicle in review');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v -> 'vehicles') e
             WHERE e ->> 'id' = 'c0000000-0000-4000-8000-000000000004') THEN
    PERFORM rehearsal.fail('T14d the vehicle of a driver in review is not in the queue');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v -> 'vehicles') e
                 WHERE e ->> 'driver_id' = 'b0000000-0000-4000-8000-000000000006' AND e ->> 'type' = 'moto'
                   AND jsonb_array_length(e -> 'same_plate') = 1) THEN
    PERFORM rehearsal.fail('T14e the queue shows the other account with the same plate');
  END IF;
  v_txt := rehearsal.call_as('a0000000-0000-4000-8000-000000000001', $q$SELECT public.ops_vehicles('b0000000-0000-4000-8000-000000000001')$q$);
  IF v_txt NOT LIKE '{%' OR (v_txt::jsonb -> 'vehicles' -> 0 ->> 'id') IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T14f a driver''s vehicles, the chosen one first', v_txt);
  END IF;
END
$t$;

-- T15 grants ---------------------------------------------------------------------------------------
DO $t$
DECLARE v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.set_current_vehicle(uuid)', 'public.remove_my_vehicle(uuid)',
                              'public.ops_review_vehicle(uuid,text,text,text)', 'public.ops_vehicles(uuid)',
                              'public.ops_vehicles_to_review()'] LOOP
    IF to_regprocedure(v_fn) IS NULL OR has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      PERFORM rehearsal.fail('T15 anon cannot run ' || v_fn);
    ELSIF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      PERFORM rehearsal.fail('T15 authenticated can run ' || v_fn);
    END IF;
  END LOOP;
END
$t$;

-- T16 a vehicle deleted with SQL leaves its documents without a vehicle --------------------------
DO $t$
DECLARE r record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T16 (no migration)'); RETURN; END IF;
  -- Fede has two vehicles; support deletes the second, whose photo stays (only SQL can delete).
  INSERT INTO public.users (id, role, full_name, phone)
  VALUES ('a0000000-0000-4000-8000-000000000f16', 'customer', 'Fede Prueba', '+5350000116');
  INSERT INTO public.driver_profiles (id, user_id) VALUES
    ('b0000000-0000-4000-8000-000000000f16', 'a0000000-0000-4000-8000-000000000f16');
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active) VALUES
    ('c0000000-0000-4000-8000-000000000f61', 'b0000000-0000-4000-8000-000000000f16', 'moto', 'F161611', true),
    ('c0000000-0000-4000-8000-000000000f62', 'b0000000-0000-4000-8000-000000000f16', 'moto', 'F161622', false);
  INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, vehicle_id)
  VALUES ('e0000000-0000-4000-8000-000000000f16', 'b0000000-0000-4000-8000-000000000f16', 'vehicle_photo',
          'driver-docs/b0000000-0000-4000-8000-000000000f16/vehicle_photo/16.jpg', 'c0000000-0000-4000-8000-000000000f62');
  DELETE FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000f62';
  SELECT * INTO r FROM public.driver_documents WHERE id = 'e0000000-0000-4000-8000-000000000f16';
  IF r.vehicle_id IS NOT NULL THEN
    PERFORM rehearsal.fail('T16 a document of a deleted vehicle does not move to another vehicle', row_to_json(r)::text);
  END IF;
END
$t$;

-- T17 a driver sent back to review by a direct write: a vehicle he changes is reviewed again --------
DO $t$
DECLARE v text; r record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T17 (no migration)'); RETURN; END IF;
  -- Gina was approved with her moto and had an approved auto; an admin SQL write put her back in
  -- review (ops_set_driver_status cannot).
  INSERT INTO public.users (id, role, full_name, phone)
  VALUES ('a0000000-0000-4000-8000-000000000f17', 'driver', 'Gina Prueba', '+5350000117');
  INSERT INTO public.driver_profiles (id, user_id, status) VALUES
    ('b0000000-0000-4000-8000-000000000f17', 'a0000000-0000-4000-8000-000000000f17', 'under_review');
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES
    ('c0000000-0000-4000-8000-000000000f71', 'b0000000-0000-4000-8000-000000000f17', 'moto', 'G171711', true, 'approved'),
    ('c0000000-0000-4000-8000-000000000f72', 'b0000000-0000-4000-8000-000000000f17', 'auto', 'G171722', false, 'approved');
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000f17', $q$
    UPDATE public.vehicles SET type = 'confort', plate_number = 'G727274' WHERE id = 'c0000000-0000-4000-8000-000000000f72'$q$);
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000f72';
  IF v <> 'ok' OR r.review_status <> 'pending' OR r.plate_key IS NOT NULL THEN
    PERFORM rehearsal.fail('T17a an approved vehicle changed while the driver is in review goes back to review', v || ' ' || row_to_json(r)::text);
  END IF;
  -- Approving her again approves the vehicle she works with, not the one she changed.
  UPDATE public.driver_profiles SET status = 'approved', approved_at = now() WHERE id = 'b0000000-0000-4000-8000-000000000f17';
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000f17',
         $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000f72')$q$);
  IF v <> 'vehicle_not_approved' THEN
    PERFORM rehearsal.fail('T17b the changed vehicle waits for its own review', v);
  END IF;
END
$t$;

-- T18 a Moto Deportiva pilot works only with a moto ----------------------------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T18 (no migration)'); RETURN; END IF;
  -- Hugo, an approved pilot, with an approved moto he does not work with now, and an auto in review
  -- with its documents. He is offline and has no chosen vehicle.
  INSERT INTO public.users (id, role, full_name, phone)
  VALUES ('a0000000-0000-4000-8000-000000000f18', 'driver', 'Hugo Piloto', '+5350000118');
  INSERT INTO public.driver_profiles (id, user_id, status, approved_at) VALUES
    ('b0000000-0000-4000-8000-000000000f18', 'a0000000-0000-4000-8000-000000000f18', 'approved', now());
  INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('b0000000-0000-4000-8000-000000000f18');
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES
    ('c0000000-0000-4000-8000-000000000f81', 'b0000000-0000-4000-8000-000000000f18', 'moto', 'H181811', false, 'approved'),
    ('c0000000-0000-4000-8000-000000000f82', 'b0000000-0000-4000-8000-000000000f18', 'auto', 'H181822', false, 'pending');
  INSERT INTO public.driver_documents (driver_id, document_type, storage_path, vehicle_id) VALUES
    ('b0000000-0000-4000-8000-000000000f18', 'vehicle_photo',
     'driver-docs/b0000000-0000-4000-8000-000000000f18/vehicle_photo/18.jpg', 'c0000000-0000-4000-8000-000000000f82'),
    ('b0000000-0000-4000-8000-000000000f18', 'vehicle_registration',
     'driver-docs/b0000000-0000-4000-8000-000000000f18/vehicle_registration/18.jpg', 'c0000000-0000-4000-8000-000000000f82');
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000f82', 'approve');
  IF v NOT LIKE '%"chosen": false%' OR (SELECT is_active FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000f82') THEN
    PERFORM rehearsal.fail('T18a approving a pilot''s auto does not choose it', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000f18',
         $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000f82')$q$);
  IF v <> 'pilot_needs_moto' THEN
    PERFORM rehearsal.fail('T18b a pilot cannot choose an auto', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000f18',
         $q$SELECT public.set_current_vehicle('c0000000-0000-4000-8000-000000000f81')$q$);
  IF v NOT LIKE '%"changed": true%' THEN
    PERFORM rehearsal.fail('T18c a pilot chooses his moto', v);
  END IF;
END
$t$;

-- T19 a suspended driver whose chosen vehicle is in review (a 00650 re-review) --------------------
DO $t$
DECLARE v text; r record;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T19 (no migration)'); RETURN; END IF;
  -- Dulce, suspended, works with her triciclo in review: writing it is not refused any more.
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET review_status = 'pending' WHERE id = 'c0000000-0000-4000-8000-000000000008'$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T19a the chosen vehicle of a suspended driver may be in review', v);
  END IF;
  v := rehearsal.review('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000008', 'reject',
                        'La foto no deja ver el vehículo');
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000008';
  IF v NOT LIKE '%"success": true%' OR r.review_status <> 'rejected' OR r.is_active THEN
    PERFORM rehearsal.fail('T19b a rejected vehicle stops being chosen', v || ' ' || row_to_json(r)::text);
  END IF;
END
$t$;

-- T20 the reviewer's note: its driver reads it, a passenger of his rides does not -----------------
DO $t$
DECLARE v text; n integer;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T20 (no migration)'); RETURN; END IF;
  -- T19 rejected Dulce's triciclo with a note.
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000017', $q$
    DO $d$ BEGIN
      IF (SELECT count(*) FROM public.vehicle_review_notes
          WHERE vehicle_id = 'c0000000-0000-4000-8000-000000000008'
            AND review_reason = 'La foto no deja ver el vehículo') <> 1 THEN
        RAISE EXCEPTION 'the driver does not read his note';
      END IF;
    END $d$$q$);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('T20a the driver reads the note of his vehicle', v); END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000003', $q$
    DO $d$ BEGIN
      IF (SELECT count(*) FROM public.vehicle_review_notes) <> 0 THEN
        RAISE EXCEPTION 'a passenger reads a note';
      END IF;
    END $d$$q$);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('T20b a passenger reads no note', v); END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000017', $q$
    INSERT INTO public.vehicle_review_notes (vehicle_id, driver_id, review_reason)
    VALUES ('c0000000-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000007', 'aprobado')$q$);
  IF v = 'ok' THEN PERFORM rehearsal.fail('T20c a driver cannot write a note'); END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002',
         $q$SELECT public.ops_vehicles('b0000000-0000-4000-8000-000000000007')$q$);
  IF v NOT LIKE '%"review_reason": "La foto no deja ver el vehículo"%' THEN
    PERFORM rehearsal.fail('T20d the panel shows the note of a rejected vehicle', v);
  END IF;
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name IN ('review_reason', 'reviewed_by');
  IF n <> 0 THEN PERFORM rehearsal.fail('T20e the vehicle row keeps no review note', n::text); END IF;
END
$t$;

-- T21 a client cannot learn another driver's state from a vehicle insert --------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T21 (no migration)'); RETURN; END IF;
  -- Dulce is suspended: the guard used to answer vehicle_add_while_suspended before RLS refused.
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000003', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number, is_active)
    VALUES ('b0000000-0000-4000-8000-000000000007', 'moto', 'M202024', false)$q$);
  IF v NOT LIKE '%row-level security%' THEN
    PERFORM rehearsal.fail('T21 another driver''s vehicle is refused by RLS, without his state', v);
  END IF;
END
$t$;

-- T22 approving a driver does not confirm a plate another account has ------------------------------
DO $t$
DECLARE r record; v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T22 (no migration)'); RETURN; END IF;
  -- Iris registers a moto with Daniel's plate; a reviewer approves her profile.
  INSERT INTO public.users (id, role, full_name, phone)
  VALUES ('a0000000-0000-4000-8000-000000000f22', 'customer', 'Iris Prueba', '+5350000122');
  INSERT INTO public.driver_profiles (id, user_id) VALUES
    ('b0000000-0000-4000-8000-000000000f22', 'a0000000-0000-4000-8000-000000000f22');
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active)
  VALUES ('c0000000-0000-4000-8000-000000000f22', 'b0000000-0000-4000-8000-000000000f22', 'moto', 'M481516', true);
  UPDATE public.driver_profiles SET status = 'approved', approved_at = now() WHERE id = 'b0000000-0000-4000-8000-000000000f22';
  SELECT * INTO r FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000f22';
  IF r.review_status <> 'approved' OR r.plate_key IS NOT NULL THEN
    PERFORM rehearsal.fail('T22a the approval leaves a repeated plate to confirm', row_to_json(r)::text);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', $q$SELECT public.ops_vehicles()$q$);
  IF v NOT LIKE '{%' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v::jsonb -> 'vehicles') c
                 WHERE c ->> 'id' = 'c0000000-0000-4000-8000-000000000f22' AND (c ->> 'plate_to_confirm')::boolean) THEN
    PERFORM rehearsal.fail('T22b the queue shows it as a plate to confirm');
  END IF;
END
$t$;

-- T24 an online Moto Deportiva pilot works with a moto, whoever writes -----------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T24 (no migration)'); RETURN; END IF;
  -- Pía, a pilot from before the migration with a Confort chosen, cannot go online, by herself or by
  -- an admin's write (the 00540 auto-restore writes without a JWT too).
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000022', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000012'$q$);
  IF v <> 'pilot_needs_moto' THEN
    PERFORM rehearsal.fail('T24a a pilot with a Confort chosen cannot go online', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000012'$q$);
  IF v <> 'pilot_needs_moto' THEN
    PERFORM rehearsal.fail('T24b nor can a write without a JWT put her online', v);
  END IF;
  -- Dino, with a Confort chosen, cannot become a pilot, whoever adds him.
  v := rehearsal.run_as(NULL, $q$
    INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('b0000000-0000-4000-8000-000000000006')$q$);
  IF v <> 'pilot_needs_moto' THEN
    PERFORM rehearsal.fail('T24c a driver with a Confort chosen cannot become a pilot', v);
  END IF;

  -- Pablo: approved, works with a moto, and has an approved auto. He becomes a pilot and goes online.
  INSERT INTO public.users (id, role, full_name, phone)
  VALUES ('a0000000-0000-4000-8000-000000000f24', 'driver', 'Pablo Piloto', '+5350000124');
  INSERT INTO public.driver_profiles (id, user_id, status, approved_at) VALUES
    ('b0000000-0000-4000-8000-000000000f24', 'a0000000-0000-4000-8000-000000000f24', 'approved', now());
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES
    ('c0000000-0000-4000-8000-000000000f41', 'b0000000-0000-4000-8000-000000000f24', 'moto', 'K242424', true, 'approved'),
    ('c0000000-0000-4000-8000-000000000f42', 'b0000000-0000-4000-8000-000000000f24', 'auto', 'K242425', false, 'approved');
  v := rehearsal.run_as(NULL, $q$
    INSERT INTO public.moto_deportiva_pilots (driver_profile_id) VALUES ('b0000000-0000-4000-8000-000000000f24')$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T24d a driver with a moto chosen becomes a pilot', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000f24', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000f24'$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T24e a pilot with a moto goes online', v);
  END IF;
  -- Online, a write that leaves another vehicle chosen is refused, whoever writes.
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET type = 'auto' WHERE id = 'c0000000-0000-4000-8000-000000000f41'$q$);
  IF v <> 'pilot_needs_moto' THEN
    PERFORM rehearsal.fail('T24f online, his moto cannot become an auto', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000f41';
    UPDATE public.vehicles SET is_active = true WHERE id = 'c0000000-0000-4000-8000-000000000f42'$q$);
  IF v <> 'pilot_needs_moto' THEN
    PERFORM rehearsal.fail('T24g online, his auto cannot become the chosen vehicle', v);
  END IF;
  IF (SELECT type::text || ':' || is_active FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000f41') <> 'moto:true' THEN
    PERFORM rehearsal.fail('T24f-g he still works with his moto');
  END IF;
  -- Nor can an admin move another account's Confort into his, after taking his moto off: no vehicle
  -- changes account (T25).
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000f41';
    UPDATE public.vehicles SET driver_id = 'b0000000-0000-4000-8000-000000000f24' WHERE id = 'c0000000-0000-4000-8000-000000000007'$q$);
  IF v <> 'vehicle_owner_locked' THEN
    PERFORM rehearsal.fail('T24j online, a Confort moved into his account is refused', v);
  END IF;
  IF (SELECT driver_id FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000007') <> 'b0000000-0000-4000-8000-000000000006' THEN
    PERFORM rehearsal.fail('T24j the Confort stays in its account');
  END IF;
  -- Offline, the same write goes through (he cannot go online with it).
  PERFORM rehearsal.run_as('a0000000-0000-4000-8000-000000000f24', $q$
    UPDATE public.driver_profiles SET is_online = false WHERE id = 'b0000000-0000-4000-8000-000000000f24'$q$);
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET type = 'auto' WHERE id = 'c0000000-0000-4000-8000-000000000f41'$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T24h offline, an admin can change the type of his vehicle', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000f24', $q$
    UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000f24'$q$);
  IF v <> 'pilot_needs_moto' THEN
    PERFORM rehearsal.fail('T24i and then he cannot go online with it', v);
  END IF;
END
$t$;

-- T25 a vehicle never changes account, whoever writes -------------------------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T25 (no migration)'); RETURN; END IF;
  -- Tomás and Ursula have an auto with the same confirmed plate, K252525; Rita works with a moto.
  INSERT INTO public.users (id, role, full_name, phone) VALUES
    ('a0000000-0000-4000-8000-000000000f25', 'driver', 'Tomás Auto', '+5350000125'),
    ('a0000000-0000-4000-8000-000000000f26', 'driver', 'Ursula Auto', '+5350000126'),
    ('a0000000-0000-4000-8000-000000000f27', 'driver', 'Rita Moto', '+5350000127');
  INSERT INTO public.driver_profiles (id, user_id, status, approved_at) VALUES
    ('b0000000-0000-4000-8000-000000000f25', 'a0000000-0000-4000-8000-000000000f25', 'approved', now()),
    ('b0000000-0000-4000-8000-000000000f26', 'a0000000-0000-4000-8000-000000000f26', 'approved', now()),
    ('b0000000-0000-4000-8000-000000000f27', 'a0000000-0000-4000-8000-000000000f27', 'approved', now());
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES
    ('c0000000-0000-4000-8000-000000000f51', 'b0000000-0000-4000-8000-000000000f25', 'auto', 'K252525', true, 'approved'),
    ('c0000000-0000-4000-8000-000000000f52', 'b0000000-0000-4000-8000-000000000f26', 'auto', 'K252525', false, 'rejected'),
    ('c0000000-0000-4000-8000-000000000f53', 'b0000000-0000-4000-8000-000000000f27', 'moto', 'K272727', true, 'approved');
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status, removed_at) VALUES
    ('c0000000-0000-4000-8000-000000000f54', 'b0000000-0000-4000-8000-000000000f26', 'moto', 'K262626', false, 'pending', now());
  UPDATE public.vehicles SET plate_key = 'K252525' WHERE id = 'c0000000-0000-4000-8000-000000000f51';
  INSERT INTO public.vehicle_review_notes (vehicle_id, driver_id, review_reason)
  VALUES ('c0000000-0000-4000-8000-000000000f52', 'b0000000-0000-4000-8000-000000000f26', 'La circulación no se lee');
  -- Tomás and Rita are online. Nobody moves Ursula's auto into Rita's account: an admin, a write
  -- without a JWT, a write inside an internal function, or the driver himself.
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.driver_profiles SET is_online = true
     WHERE id IN ('b0000000-0000-4000-8000-000000000f25', 'b0000000-0000-4000-8000-000000000f27')$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T25 setup: Tomás and Rita online', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000001', $q$
    UPDATE public.vehicles SET driver_id = 'b0000000-0000-4000-8000-000000000f27' WHERE id = 'c0000000-0000-4000-8000-000000000f52'$q$);
  IF v <> 'vehicle_owner_locked' THEN
    PERFORM rehearsal.fail('T25a an admin cannot move a vehicle into another account', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET driver_id = 'b0000000-0000-4000-8000-000000000f27' WHERE id = 'c0000000-0000-4000-8000-000000000f52'$q$);
  IF v <> 'vehicle_owner_locked' THEN
    PERFORM rehearsal.fail('T25b nor a write without a JWT', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    SELECT set_config('app.vehicles_internal', '1', true);
    UPDATE public.vehicles SET driver_id = 'b0000000-0000-4000-8000-000000000f27' WHERE id = 'c0000000-0000-4000-8000-000000000f52'$q$);
  IF v <> 'vehicle_owner_locked' THEN
    PERFORM rehearsal.fail('T25c nor a write inside an internal function', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET driver_id = 'b0000000-0000-4000-8000-000000000f27' WHERE id = 'c0000000-0000-4000-8000-000000000f54'$q$);
  IF v <> 'vehicle_owner_locked' THEN
    PERFORM rehearsal.fail('T25d nor a removed vehicle', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000f26', $q$
    UPDATE public.vehicles SET driver_id = 'b0000000-0000-4000-8000-000000000f27' WHERE id = 'c0000000-0000-4000-8000-000000000f52'$q$);
  IF v <> 'vehicle_owner_locked' THEN
    PERFORM rehearsal.fail('T25e nor the driver himself', v);
  END IF;
  IF (SELECT count(*) FROM public.vehicles
       WHERE id IN ('c0000000-0000-4000-8000-000000000f52', 'c0000000-0000-4000-8000-000000000f54')
         AND driver_id = 'b0000000-0000-4000-8000-000000000f26') <> 2 THEN
    PERFORM rehearsal.fail('T25f Ursula keeps her vehicles');
  END IF;
  -- Her rejection note stays hers: Rita reads nothing of it.
  IF rehearsal.run_as('a0000000-0000-4000-8000-000000000f27', $q$
       DO $x$ BEGIN IF EXISTS (SELECT 1 FROM public.vehicle_review_notes
                               WHERE vehicle_id = 'c0000000-0000-4000-8000-000000000f52') THEN
         RAISE EXCEPTION 'rita reads the note'; END IF; END $x$$q$) <> 'ok' THEN
    PERFORM rehearsal.fail('T25g another account reads nothing of the note');
  END IF;
END
$t$;

-- T26 a removal an admin undoes obeys the limit of 3 -------------------------------------------------
DO $t$
DECLARE v text;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T26 (no migration)'); RETURN; END IF;
  -- Vera has 3 vehicles and a removed one.
  INSERT INTO public.users (id, role, full_name, phone) VALUES
    ('a0000000-0000-4000-8000-000000000f28', 'driver', 'Vera Tres', '+5350000128');
  INSERT INTO public.driver_profiles (id, user_id, status, approved_at) VALUES
    ('b0000000-0000-4000-8000-000000000f28', 'a0000000-0000-4000-8000-000000000f28', 'approved', now());
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES
    ('c0000000-0000-4000-8000-000000000fa1', 'b0000000-0000-4000-8000-000000000f28', 'moto', 'M282801', true, 'approved'),
    ('c0000000-0000-4000-8000-000000000fa2', 'b0000000-0000-4000-8000-000000000f28', 'moto', 'M282802', false, 'pending'),
    ('c0000000-0000-4000-8000-000000000fa3', 'b0000000-0000-4000-8000-000000000f28', 'triciclo', 'T282803', false, 'pending');
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status, removed_at) VALUES
    ('c0000000-0000-4000-8000-000000000fa4', 'b0000000-0000-4000-8000-000000000f28', 'moto', 'M282804', false, 'pending', now());
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000001', $q$
    UPDATE public.vehicles SET removed_at = NULL WHERE id = 'c0000000-0000-4000-8000-000000000fa4'$q$);
  IF v <> 'vehicle_limit' THEN
    PERFORM rehearsal.fail('T26a an admin cannot undo a removal past the limit', v);
  END IF;
  v := rehearsal.run_as(NULL, $q$
    UPDATE public.vehicles SET removed_at = NULL WHERE id = 'c0000000-0000-4000-8000-000000000fa4'$q$);
  IF v <> 'vehicle_limit' THEN
    PERFORM rehearsal.fail('T26b nor a write without a JWT', v);
  END IF;
  IF (SELECT count(*) FROM public.vehicles
       WHERE driver_id = 'b0000000-0000-4000-8000-000000000f28' AND removed_at IS NULL) <> 3 THEN
    PERFORM rehearsal.fail('T26c Vera keeps 3 vehicles');
  END IF;
  -- After she removes one, undoing the other removal goes through.
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000f28', $q$
    SELECT public.remove_my_vehicle('c0000000-0000-4000-8000-000000000fa3')$q$);
  IF v NOT LIKE '%"removed": true%' THEN
    PERFORM rehearsal.fail('T26 setup: Vera removes her triciclo', v);
  END IF;
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000001', $q$
    UPDATE public.vehicles SET removed_at = NULL WHERE id = 'c0000000-0000-4000-8000-000000000fa4'$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T26d with 2 vehicles, the removal can be undone', v);
  END IF;
END
$t$;

-- T27 the number of the queue for the panel's home and bell is the length of the queue ----------
DO $t$
DECLARE v text; v_list integer; v_list2 integer; v_count bigint;
BEGIN
  IF NOT rehearsal.migrated() THEN PERFORM rehearsal.fail('T27 (no migration)'); RETURN; END IF;
  -- As the operator, after every case above: the number and the queue agree.
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', $q$SELECT public.ops_vehicles(NULL)$q$);
  v_list := jsonb_array_length(v::jsonb -> 'vehicles');
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', $q$SELECT to_jsonb(public.ops_vehicles_to_review())$q$);
  IF v IS DISTINCT FROM v_list::text OR v_list = 0 THEN
    PERFORM rehearsal.fail('T27a the number is the length of the queue (and the queue is not empty)', coalesce(v, 'NULL') || ' vs ' || v_list);
  END IF;
  -- Gema, approved, sends a new triciclo to review: the queue grows, and the number with it.
  INSERT INTO public.users (id, role, full_name, phone)
  VALUES ('a0000000-0000-4000-8000-000000000f29', 'driver', 'Gema Prueba', '+5350000129');
  INSERT INTO public.driver_profiles (id, user_id) VALUES
    ('b0000000-0000-4000-8000-000000000f29', 'a0000000-0000-4000-8000-000000000f29');
  PERFORM set_config('app.vehicles_internal', '1', true);
  INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active, review_status) VALUES
    ('c0000000-0000-4000-8000-000000000fc1', 'b0000000-0000-4000-8000-000000000f29', 'moto', 'G290291', true, 'approved');
  PERFORM set_config('app.vehicles_internal', '', true);
  UPDATE public.driver_profiles SET status = 'approved', approved_at = now() WHERE id = 'b0000000-0000-4000-8000-000000000f29';
  v := rehearsal.run_as('a0000000-0000-4000-8000-000000000f29', $q$
    INSERT INTO public.vehicles (driver_id, type, plate_number) VALUES
      ('b0000000-0000-4000-8000-000000000f29', 'triciclo', 'G290292')$q$);
  IF v <> 'ok' THEN
    PERFORM rehearsal.fail('T27 setup: Gema adds a triciclo', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', $q$SELECT public.ops_vehicles(NULL)$q$);
  v_list2 := jsonb_array_length(v::jsonb -> 'vehicles');
  IF v_list2 <= v_list THEN
    PERFORM rehearsal.fail('T27 setup: the queue grows', v_list || ' -> ' || v_list2);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000002', $q$SELECT to_jsonb(public.ops_vehicles_to_review())$q$);
  IF v IS DISTINCT FROM v_list2::text THEN
    PERFORM rehearsal.fail('T27b a vehicle sent to review counts at once', coalesce(v, 'NULL') || ' vs ' || v_list2);
  END IF;
  -- Nobody but admins and operators gets a number (marketing's bell reads "not known").
  SELECT public.ops_vehicles_to_review() INTO v_count;  -- as postgres: no JWT, not staff
  IF v_count IS NOT NULL THEN
    PERFORM rehearsal.fail('T27c without a JWT the number is NULL', v_count::text);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000004', $q$SELECT to_jsonb(public.ops_vehicles_to_review())$q$);
  IF v IS NOT NULL THEN
    PERFORM rehearsal.fail('T27d marketing gets NULL', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000003', $q$SELECT to_jsonb(public.ops_vehicles_to_review())$q$);
  IF v IS NOT NULL THEN
    PERFORM rehearsal.fail('T27e a passenger gets NULL', v);
  END IF;
  v := rehearsal.call_as('a0000000-0000-4000-8000-000000000001', $q$SELECT to_jsonb(public.ops_vehicles_to_review())$q$);
  IF v IS DISTINCT FROM v_list2::text THEN
    PERFORM rehearsal.fail('T27f an admin gets the number', coalesce(v, 'NULL'));
  END IF;
END
$t$;
