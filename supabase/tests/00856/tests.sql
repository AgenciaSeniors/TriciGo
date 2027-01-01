-- Checks of 00856. Each case records what does not hold in rehearsal._t_fail; an error inside a case
-- (the column or a function missing before the migration) records the case as failed.
SET client_min_messages = warning;
CREATE FUNCTION pg_temp.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
-- Inside a case that is undone at the end, failures are collected in a variable (it survives the
-- rollback of the block) and recorded by the handler.
CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS text[] LANGUAGE sql AS
$$ SELECT CASE WHEN p_ok IS TRUE THEN '{}'::text[] ELSE ARRAY[p_name || coalesce(': ' || p_detail, '')] END $$;
CREATE FUNCTION pg_temp.record(p text[]) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail (name) SELECT unnest(p) $$;
CREATE FUNCTION pg_temp.as_user(p uuid) RETURNS void LANGUAGE sql AS
$$ SELECT set_config('request.jwt.claim.sub', coalesce(p::text, ''), false) $$;

-- Ids: operator a1, super admin a2; drivers d1 (Ana, moto e1 + auto e4), d2 (Beto, moto e2),
-- d3 (Pepe, the pilot of 00679, works with moto e3 and has e5 too); riders c1 and c2 (a test account).

-- S1. The moto the pilot works with became an approved sport moto, not his other one, and the list is empty.
DO $$ BEGIN
  PERFORM pg_temp.t('S1 pilot moto approved',
    (SELECT sport_status FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e3') = 'approved');
  PERFORM pg_temp.t('S1 pilot list empty', NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots));
  PERFORM pg_temp.t('S1 others not sport',
    (SELECT count(*) FROM public.vehicles WHERE sport_status IS NOT NULL) = 1);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.t('S1', false, SQLERRM); END $$;

-- D1. Dispatch: a sport moto gets Moto Deportiva and regular motos; a regular moto only regular ones.
DO $$ BEGIN
  PERFORM pg_temp.t('D1 sport gets deportiva', public._md_driver_allowed('00000000-0000-0000-0000-0000000000d3', 'moto_deportiva'));
  PERFORM pg_temp.t('D1 sport gets moto', public._md_driver_allowed('00000000-0000-0000-0000-0000000000d3', 'moto_standard'));
  PERFORM pg_temp.t('D1 regular no deportiva', NOT public._md_driver_allowed('00000000-0000-0000-0000-0000000000d2', 'moto_deportiva'));
  PERFORM pg_temp.t('D1 regular gets moto', public._md_driver_allowed('00000000-0000-0000-0000-0000000000d2', 'moto_standard'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.t('D1', false, SQLERRM); END $$;

-- C1. A client asks, never decides; a type change clears the mark; a new plate reviews it again.
DO $$
DECLARE v text; f text[] := '{}';
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
  SET LOCAL ROLE authenticated;
  UPDATE public.vehicles SET sport_status = 'approved' WHERE id = '00000000-0000-0000-0000-0000000000e2';
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e2';
  f := f || pg_temp.chk('C1 client approved -> pending', v = 'pending', v);
  INSERT INTO public.vehicles (id, driver_id, type, make, plate_number, sport_status)
  VALUES ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000d2', 'moto', 'KTM', 'M900', 'approved');
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000f1';
  f := f || pg_temp.chk('C1 client insert -> pending', v = 'pending', v);
  INSERT INTO public.vehicles (id, driver_id, type, make, plate_number, sport_status)
  VALUES ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000d2', 'auto', 'Lada', 'A901', 'pending');
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000f2';
  f := f || pg_temp.chk('C1 auto never sport', v IS NULL, v);
  UPDATE public.vehicles SET type = 'auto' WHERE id = '00000000-0000-0000-0000-0000000000f1';
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000f1';
  f := f || pg_temp.chk('C1 type change clears', v IS NULL, v);
  RESET ROLE;
  -- The pilot asks again: his approval stays; a new plate sends it back to review.
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
  SET LOCAL ROLE authenticated;
  UPDATE public.vehicles SET sport_status = 'pending' WHERE id = '00000000-0000-0000-0000-0000000000e3';
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e3';
  f := f || pg_temp.chk('C1 asking again keeps approved', v = 'approved', v);
  RESET ROLE;
  -- An admin with a session asks like anyone: the decision goes through ops_review_vehicle_sport.
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
  SET LOCAL ROLE authenticated;
  UPDATE public.vehicles SET sport_status = 'approved' WHERE id = '00000000-0000-0000-0000-0000000000e2';
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e2';
  f := f || pg_temp.chk('C1 admin session cannot approve directly', v = 'pending', v);
  RESET ROLE;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
  SET LOCAL ROLE authenticated;
  UPDATE public.vehicles SET model = 'CBR 125' WHERE id = '00000000-0000-0000-0000-0000000000e3';
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e3';
  f := f || pg_temp.chk('C1 new model reviews again', v = 'pending', v);
  RESET ROLE;
  UPDATE public.vehicles SET sport_status = 'approved' WHERE id = '00000000-0000-0000-0000-0000000000e3';
  SET LOCAL ROLE authenticated;
  UPDATE public.vehicles SET plate_number = 'M301' WHERE id = '00000000-0000-0000-0000-0000000000e3';
  SELECT sport_status INTO v FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e3';
  f := f || pg_temp.chk('C1 new plate reviews again', v = 'pending', v);
  RESET ROLE;
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('C1', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- R1. The card hides with no approved sport moto; offline, then available; never busy.
DO $$
DECLARE v jsonb; f text[] := '{}';
BEGIN
  v := public.get_moto_deportiva_status();
  f := f || pg_temp.chk('R1 offline with a sport moto', v->>'status' = 'offline', v::text);
  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now()
   WHERE id = '00000000-0000-0000-0000-0000000000d3';
  INSERT INTO public.rides (service_type, status) VALUES ('moto_deportiva', 'searching');
  v := public.get_moto_deportiva_status();
  f := f || pg_temp.chk('R1 available, not busy', v->>'status' = 'available', v::text);
  f := f || pg_temp.chk('R1 notice on going online',
    EXISTS (SELECT 1 FROM net.http_calls WHERE url = 'moto-deportiva-waitlist'));
  UPDATE public.vehicles SET sport_status = NULL WHERE id = '00000000-0000-0000-0000-0000000000e3';
  v := public.get_moto_deportiva_status();
  f := f || pg_temp.chk('R1 hidden without sport motos', v->>'status' = 'hidden', v::text);
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('R1', false, SQLERRM);
END $$;

-- R2. Test accounts stay apart (00685): a test sport moto online neither shows the card to a real
-- rider nor sends the waitlist notice; a test rider sees it.
DO $$
DECLARE v jsonb; f text[] := '{}';
BEGIN
  UPDATE public.users SET is_test = true WHERE id = '00000000-0000-0000-0000-0000000000b3';
  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now()
   WHERE id = '00000000-0000-0000-0000-0000000000d3';
  f := f || pg_temp.chk('R2 no notice from a test driver',
    NOT EXISTS (SELECT 1 FROM net.http_calls WHERE url = 'moto-deportiva-waitlist'));
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  v := public.get_moto_deportiva_status();
  f := f || pg_temp.chk('R2 real rider: hidden', v->>'status' = 'hidden', v::text);
  UPDATE public.users SET is_test = true WHERE id = '00000000-0000-0000-0000-0000000000c1';
  v := public.get_moto_deportiva_status();
  f := f || pg_temp.chk('R2 test rider: available', v->>'status' = 'available', v::text);
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('R2', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- O1. The operator's decision: queue, card, approve, reject with reason, stale card, permissions.
DO $$
DECLARE v jsonb; tok text; n bigint; f text[] := '{}';
BEGIN
  UPDATE public.vehicles SET sport_status = 'pending' WHERE id = '00000000-0000-0000-0000-0000000000e1';
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
  n := public.ops_vehicles_to_review();
  f := f || pg_temp.chk('O1 queue counts it', n = 1, n::text);
  v := public.ops_vehicles(NULL);
  f := f || pg_temp.chk('O1 queue lists it', jsonb_array_length(v->'vehicles') = 1
                    AND v->'vehicles'->0->>'sport_status' = 'pending', v::text);
  tok := v->'vehicles'->0->>'review_token';
  v := public.ops_review_vehicle_sport('00000000-0000-0000-0000-0000000000e1', 'reject', tok, '');
  f := f || pg_temp.chk('O1 reason required', v->>'error' = 'reason_required', v::text);
  v := public.ops_review_vehicle_sport('00000000-0000-0000-0000-0000000000e1', 'approve', 'stale', NULL);
  f := f || pg_temp.chk('O1 stale card', v->>'error' = 'vehicle_changed', v::text);
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  v := public.ops_review_vehicle_sport('00000000-0000-0000-0000-0000000000e1', 'approve', tok, NULL);
  f := f || pg_temp.chk('O1 rider forbidden', v->>'error' = 'forbidden', v::text);
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
  v := public.ops_review_vehicle_sport('00000000-0000-0000-0000-0000000000e1', 'reject', tok, 'La foto no es de la moto');
  f := f || pg_temp.chk('O1 rejected', v->>'sport_status' = 'rejected', v::text);
  f := f || pg_temp.chk('O1 reason kept', (SELECT sport_review_reason FROM public.vehicle_review_notes
    WHERE vehicle_id = '00000000-0000-0000-0000-0000000000e1') = 'La foto no es de la moto');
  f := f || pg_temp.chk('O1 push with reason', EXISTS (SELECT 1 FROM public.pushes
    WHERE user_id = '00000000-0000-0000-0000-0000000000b1' AND body LIKE '%La foto no es de la moto%'));
  f := f || pg_temp.chk('O1 card shows reason', (public._vehicle_review_card('00000000-0000-0000-0000-0000000000e1')->>'sport_reason') = 'La foto no es de la moto');
  -- Asked again and approved.
  UPDATE public.vehicles SET sport_status = 'pending' WHERE id = '00000000-0000-0000-0000-0000000000e1';
  tok := public._vehicle_review_token('00000000-0000-0000-0000-0000000000e1');
  v := public.ops_review_vehicle_sport('00000000-0000-0000-0000-0000000000e1', 'approve', tok, NULL);
  f := f || pg_temp.chk('O1 approved', v->>'sport_status' = 'approved', v::text);
  f := f || pg_temp.chk('O1 audited', (SELECT count(*) FROM public.admin_actions WHERE action IN ('approve_vehicle_sport', 'reject_vehicle_sport')) = 2);
  f := f || pg_temp.chk('O1 approve push', EXISTS (SELECT 1 FROM public.pushes WHERE title = 'Moto deportiva aprobada'));
  f := f || pg_temp.chk('O1 queue empty', public.ops_vehicles_to_review() = 0);
  v := public.ops_review_vehicle_sport('00000000-0000-0000-0000-0000000000e1', 'approve',
         public._vehicle_review_token('00000000-0000-0000-0000-0000000000e1'), NULL);
  f := f || pg_temp.chk('O1 no second decision', v->>'error' = 'invalid_transition', v::text);
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('O1', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- P1. The rider of a regular moto ride taken by a sport moto is told; the others are not.
DO $$
DECLARE r1 uuid; r2 uuid; r3 uuid; r4 uuid; f text[] := '{}';
BEGIN
  INSERT INTO public.rides (customer_id, service_type) VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_standard') RETURNING id INTO r1;
  INSERT INTO public.rides (customer_id, service_type) VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_standard') RETURNING id INTO r2;
  INSERT INTO public.rides (customer_id, service_type) VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_deportiva') RETURNING id INTO r3;
  INSERT INTO public.rides (customer_id, service_type, ride_mode) VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_standard', 'cargo') RETURNING id INTO r4;
  UPDATE public.vehicles SET accepts_cargo = true, accepted_cargo_categories = ARRAY['documentos'] WHERE id = '00000000-0000-0000-0000-0000000000e3';
  INSERT INTO public.delivery_details (ride_id, package_category) VALUES (r4, 'documentos');
  UPDATE public.rides SET status = 'accepted', driver_id = CASE WHEN id = r2 THEN '00000000-0000-0000-0000-0000000000d2' ELSE '00000000-0000-0000-0000-0000000000d3' END::uuid
   WHERE id IN (r1, r2, r3, r4);
  f := f || pg_temp.chk('P1 sport moto named', (SELECT body->>'body' FROM net.http_calls WHERE body->'data'->>'ride_id' = r1::text)
    = 'Un conductor aceptó tu viaje. Viene en una moto deportiva.');
  f := f || pg_temp.chk('P1 regular moto plain', (SELECT body->>'body' FROM net.http_calls WHERE body->'data'->>'ride_id' = r2::text)
    = 'Un conductor aceptó tu viaje');
  f := f || pg_temp.chk('P1 deportiva ride plain', (SELECT body->>'body' FROM net.http_calls WHERE body->'data'->>'ride_id' = r3::text)
    = 'Un conductor aceptó tu viaje');
  f := f || pg_temp.chk('P1 a delivery is not told of the moto', (SELECT body->>'body' FROM net.http_calls WHERE body->'data'->>'ride_id' = r4::text)
    NOT LIKE '%moto deportiva%');
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('P1', false, SQLERRM);
END $$;

-- P3. What the rider was told stays with the assignment, whatever happens to the mark afterwards.
DO $$
DECLARE r uuid; c uuid; b boolean; v text; f text[] := '{}';
  c_d3 constant uuid := '00000000-0000-0000-0000-0000000000d3'; c_e3 constant uuid := '00000000-0000-0000-0000-0000000000e3';
BEGIN
  INSERT INTO public.rides (customer_id, service_type) VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_standard') RETURNING id INTO r;
  f := f || pg_temp.chk('P3 none while it searches', (SELECT vehicle_is_sport IS NULL FROM public.rides WHERE id = r));
  UPDATE public.rides SET status = 'accepted', driver_id = c_d3 WHERE id = r;
  f := f || pg_temp.chk('P3 written when a sport moto takes it', (SELECT vehicle_is_sport AND vehicle_id = c_e3 FROM public.rides WHERE id = r));
  UPDATE public.vehicles SET sport_status = NULL WHERE id = c_e3;
  f := f || pg_temp.chk('P3 stays when the mark goes away', (SELECT vehicle_is_sport FROM public.rides WHERE id = r));
  UPDATE public.vehicles SET sport_status = 'pending', model = 'Otro' WHERE id = c_e3;
  UPDATE public.rides SET status = 'driver_en_route' WHERE id = r;
  UPDATE public.rides SET driver_id = driver_id, vehicle_id = vehicle_id WHERE id = r;
  f := f || pg_temp.chk('P3 stays with another model, another step and a write that changes nothing', (SELECT vehicle_is_sport FROM public.rides WHERE id = r));
  UPDATE public.rides SET status = 'searching', driver_id = NULL WHERE id = r;
  f := f || pg_temp.chk('P3 none when it searches again', (SELECT vehicle_is_sport IS NULL FROM public.rides WHERE id = r));
  UPDATE public.rides SET status = 'accepted', driver_id = c_d3 WHERE id = r;
  f := f || pg_temp.chk('P3 the same driver without the mark: written again', (SELECT vehicle_is_sport IS FALSE FROM public.rides WHERE id = r));
  UPDATE public.vehicles SET sport_status = 'approved' WHERE id = c_e3;
  f := f || pg_temp.chk('P3 a mark that comes later says nothing of this one', (SELECT vehicle_is_sport IS FALSE FROM public.rides WHERE id = r));
  UPDATE public.rides SET driver_id = '00000000-0000-0000-0000-0000000000d2' WHERE id = r;
  f := f || pg_temp.chk('P3 a regular moto of another driver', (SELECT vehicle_is_sport IS FALSE FROM public.rides WHERE id = r));
  UPDATE public.rides SET driver_id = c_d3 WHERE id = r;
  f := f || pg_temp.chk('P3 and a sport one after it', (SELECT vehicle_is_sport FROM public.rides WHERE id = r));
  -- No client writes it.
  GRANT SELECT, INSERT, UPDATE ON public.rides TO authenticated;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  SET LOCAL ROLE authenticated;
  INSERT INTO public.rides (customer_id, service_type, vehicle_id, vehicle_is_sport)
  VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_standard', c_e3, true) RETURNING id, vehicle_is_sport INTO c, b;
  f := f || pg_temp.chk('P3 a client creates it with none', b IS NULL, b::text);
  BEGIN
    UPDATE public.rides SET vehicle_is_sport = false WHERE id = r;
    f := f || pg_temp.chk('P3 a client cannot change it', false, 'written');
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL;
    f := f || pg_temp.chk('P3 a client cannot change it', v = 'ride_column_via_rpc', v);
  END;
  RESET ROLE;
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('P3', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- P2. A new photo, which the app saves as a document, reviews the mark again and nothing else.
DO $$
DECLARE v text; f text[] := '{}'; e3 constant uuid := '00000000-0000-0000-0000-0000000000e3';
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
  SET LOCAL ROLE authenticated;
  INSERT INTO public.driver_documents (driver_id, vehicle_id, document_type, storage_path)
  VALUES ('00000000-0000-0000-0000-0000000000d3', e3, 'vehicle_registration', 'driver-docs/r.jpg');
  UPDATE public.driver_documents SET is_verified = true WHERE vehicle_id = e3;
  SELECT sport_status INTO v FROM public.vehicles WHERE id = e3;
  f := f || pg_temp.chk('P2 another document or its review changes nothing', v = 'approved', v);
  INSERT INTO public.driver_documents (driver_id, vehicle_id, document_type, storage_path)
  VALUES ('00000000-0000-0000-0000-0000000000d3', e3, 'vehicle_photo', 'driver-docs/new.jpg');
  -- What the app does next: it saves the vehicle with the box still marked and no photo_url.
  UPDATE public.vehicles SET sport_status = 'pending', color = 'Rojo' WHERE id = e3;
  SELECT sport_status || ' ' || review_status INTO v FROM public.vehicles WHERE id = e3;
  f := f || pg_temp.chk('P2 a new photo: the mark in review, the moto approved', v = 'pending approved', v);
  RESET ROLE;
  f := f || pg_temp.chk('P2 no more Moto Deportiva', NOT public._md_driver_allowed('00000000-0000-0000-0000-0000000000d3', 'moto_deportiva'));
  f := f || pg_temp.chk('P2 still a moto', public._md_driver_allowed('00000000-0000-0000-0000-0000000000d3', 'moto_standard'));
  f := f || pg_temp.chk('P2 the flag of the writer is closed', coalesce(current_setting('app.vehicles_internal', true), '') = '');
  UPDATE public.vehicles SET sport_status = 'approved' WHERE id = e3;
  UPDATE public.driver_documents SET storage_path = 'driver-docs/other.jpg' WHERE storage_path = 'driver-docs/new.jpg';
  SELECT sport_status INTO v FROM public.vehicles WHERE id = e3;
  f := f || pg_temp.chk('P2 a document that points to another photo', v = 'pending', v);
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('P2', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- W1. The mark goes away with an offer on the screen: the sport offer is taken back, the moto one stays, and
-- the ride is not given to him by any way (accepting, support and a ride given back write driver_id).
DO $$
DECLARE f text[] := '{}'; how text; v text; v_sport uuid; v_moto uuid;
  d3 constant uuid := '00000000-0000-0000-0000-0000000000d3'; e3 constant uuid := '00000000-0000-0000-0000-0000000000e3';
BEGIN
  FOREACH how IN ARRAY ARRAY['UPDATE public.vehicles SET sport_status = NULL WHERE id = $1', 'UPDATE public.vehicles SET model = ''CBR 125'' WHERE id = $1',
    'INSERT INTO public.driver_documents (driver_id, vehicle_id, document_type, storage_path) SELECT driver_id, id, ''vehicle_photo'', ''n.jpg'' FROM public.vehicles WHERE id = $1'] LOOP
    DELETE FROM public.ride_offers; DELETE FROM public.rides;
    UPDATE public.vehicles SET sport_status = 'approved' WHERE id = e3;
    INSERT INTO public.rides (customer_id, service_type) VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_deportiva') RETURNING id INTO v_sport;
    INSERT INTO public.rides (customer_id, service_type) VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_standard') RETURNING id INTO v_moto;
    INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES (v_sport, d3), (v_moto, d3);
    f := f || pg_temp.chk('W1 both offers land', (SELECT count(*) FROM public.ride_offers WHERE status = 'pending') = 2);
    PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
    SET LOCAL ROLE authenticated;
    EXECUTE how USING e3;
    RESET ROLE;
    PERFORM pg_temp.as_user(NULL);
    SELECT string_agg(r.service_type || ' ' || o.status || CASE WHEN o.withdrawn_at IS NULL THEN '' ELSE ' withdrawn' END, ', ' ORDER BY r.service_type) INTO v
      FROM public.ride_offers o JOIN public.rides r ON r.id = o.ride_id;
    f := f || pg_temp.chk('W1 only the sport offer goes', v = 'moto_deportiva expired withdrawn, moto_standard pending', how || ' -> ' || v);
    BEGIN
      UPDATE public.rides SET driver_id = d3, status = 'accepted' WHERE id = v_sport;
      v := 'taken';
    EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL;
    END;
    f := f || pg_temp.chk('W1 the sport ride is refused', v = 'vehicle_cannot_carry', v);
    f := f || pg_temp.chk('W1 and keeps searching', (SELECT status = 'searching' AND driver_id IS NULL FROM public.rides WHERE id = v_sport));
    UPDATE public.rides SET driver_id = d3, status = 'accepted' WHERE id = v_moto;
    f := f || pg_temp.chk('W1 the moto ride is his', (SELECT status = 'accepted' FROM public.rides WHERE id = v_moto));
    -- An offer that lands later does not stay either.
    UPDATE public.ride_offers SET status = 'pending', expires_at = now() + interval '1 minute' WHERE ride_id = v_sport;
    f := f || pg_temp.chk('W1 a new sport offer is taken back', (SELECT status = 'expired' FROM public.ride_offers WHERE ride_id = v_sport));
  END LOOP;
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('W1', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- N1. The notice: of a real driver, to real accounts, by every way that sends it; a test one never uses the cooldown.
DO $$
DECLARE f text[] := '{}'; v jsonb; tok text; e1 constant uuid := '00000000-0000-0000-0000-0000000000e1';
BEGIN
  UPDATE public.users SET is_test = true WHERE id = '00000000-0000-0000-0000-0000000000b1';
  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = '00000000-0000-0000-0000-0000000000d1';
  UPDATE public.vehicles SET sport_status = 'pending' WHERE id = e1;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
  tok := public._vehicle_review_token(e1);
  v := public.ops_review_vehicle_sport(e1, 'approve', tok, NULL);
  f := f || pg_temp.chk('N1 the test moto is approved', v->>'sport_status' = 'approved', v::text);
  PERFORM public.admin_set_moto_deportiva(false);
  v := public.admin_set_moto_deportiva(true);
  f := f || pg_temp.chk('N1 switched on with a test driver only', (v->>'notified')::int = 0, v::text);
  f := f || pg_temp.chk('N1 a test driver tells nobody', NOT EXISTS (SELECT 1 FROM net.http_calls WHERE url = 'moto-deportiva-waitlist'));
  f := f || pg_temp.chk('N1 and does not use the cooldown', NOT EXISTS (SELECT 1 FROM public.moto_deportiva_notices));
  UPDATE public.users SET is_test = false WHERE id = '00000000-0000-0000-0000-0000000000b1';
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE public.vehicles SET sport_status = 'pending' WHERE id = e1;
  PERFORM set_config('app.vehicles_internal', '', true);
  v := public.ops_review_vehicle_sport(e1, 'approve', public._vehicle_review_token(e1), NULL);
  f := f || pg_temp.chk('N1 a real driver tells the real rider only', (SELECT string_agg(body->>'user_ids', ' ') FROM net.http_calls WHERE url = 'moto-deportiva-waitlist')
    = '["00000000-0000-0000-0000-0000000000c1"]', (SELECT string_agg(body->>'user_ids', ' ') FROM net.http_calls WHERE url = 'moto-deportiva-waitlist'));
  f := f || pg_temp.chk('N1 one notice, for one person', (SELECT array_agg(recipients) = '{1}' FROM public.moto_deportiva_notices));
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('N1', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- N2. A test driver and a real one online at once: the approval of the test moto tells nobody, and a real
-- driver who cannot take a ride (paused, on a break, only deliveries, no balance, low score, with a ride) is not
-- announced either.
DO $$
DECLARE f text[] := '{}'; v jsonb; r record; k int; e1 constant uuid := '00000000-0000-0000-0000-0000000000e1';
        d3 constant uuid := '00000000-0000-0000-0000-0000000000d3'; ride uuid;
BEGIN
  UPDATE public.users SET is_test = true WHERE id = '00000000-0000-0000-0000-0000000000b1';
  UPDATE public.vehicles SET sport_status = 'pending' WHERE id = e1;
  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = '00000000-0000-0000-0000-0000000000d1';
  PERFORM set_config('test.paused', d3::text, true);
  UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = d3;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
  -- Free: only the driver of the approved moto can stop the notice.
  PERFORM set_config('test.paused', '', true);
  v := public.ops_review_vehicle_sport(e1, 'approve', public._vehicle_review_token(e1), NULL);
  f := f || pg_temp.chk('N2 the test moto is approved', v->>'sport_status' = 'approved', v::text);
  SELECT count(*) INTO k FROM public.moto_deportiva_notices;
  f := f || pg_temp.chk('N2 a test approval beside a free real driver tells nobody', k = 0, k::text);
  FOR r IN SELECT * FROM (VALUES ('paused'), ('on a break'), ('only deliveries'), ('without balance'), ('with a low score'), ('with a ride')) AS t(what) LOOP
    PERFORM set_config('test.paused', CASE r.what WHEN 'paused' THEN d3::text ELSE '' END, true);
    UPDATE public.driver_profiles SET is_on_break = r.what = 'on a break', cargo_only = r.what = 'only deliveries',
      is_financially_eligible = r.what <> 'without balance', match_score = CASE r.what WHEN 'with a low score' THEN 10 ELSE 50 END WHERE id = d3;
    IF r.what = 'with a ride' THEN
      INSERT INTO public.rides (customer_id, service_type, status, driver_id, vehicle_id)
      VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_standard', 'in_progress', d3, '00000000-0000-0000-0000-0000000000e3') RETURNING id INTO ride;
    END IF;
    PERFORM public.admin_set_moto_deportiva(false);
    v := public.admin_set_moto_deportiva(true);
    SELECT count(*) INTO k FROM public.moto_deportiva_notices;
    f := f || pg_temp.chk('N2 the only real driver is ' || r.what || ': nobody is told', (v->>'notified')::int = 0 AND k = 0, v::text || ' ' || k);
  END LOOP;
  UPDATE public.rides SET status = 'completed' WHERE id = ride;
  PERFORM public.admin_set_moto_deportiva(false);
  v := public.admin_set_moto_deportiva(true);
  f := f || pg_temp.chk('N2 free again: the real rider is told, once', (v->>'notified')::int = 1
    AND (SELECT array_agg(recipients) = '{1}' FROM public.moto_deportiva_notices), v::text);
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('N2', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- V1. The fare a ride is refused under (the real trigger of 00813): the same as before this migration, so a fare
-- quoted then, or by an app that could not read the offset (the moto's 781 less 200), still goes.
DO $$
DECLARE f text[] := '{}'; v text := ''; fare int; p constant geography := 'SRID=4326;POINT(-82.3666 23.1357)'; d constant geography := 'SRID=4326;POINT(-82.3800 23.1400)';
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  FOREACH fare IN ARRAY ARRAY[568, 569, 581, 780, 781] LOOP
    BEGIN
      INSERT INTO public.rides (customer_id, service_type, estimated_fare_cup, pickup_location, dropoff_location)
      VALUES ('00000000-0000-0000-0000-0000000000c1', 'moto_deportiva', fare, p, d);
      v := v || fare || ' in ';
    EXCEPTION WHEN raise_exception THEN v := v || fare || ' out ';
    END;
  END LOOP;
  f := f || pg_temp.chk('V1 fares', v = '568 out 569 in 581 in 780 in 781 in ', v);
  f := f || pg_temp.chk('V1 a quote takes the minimum of the moto from its band',
    (SELECT bool_and(d2.min_fare_cup = m.min_fare_cup) FROM public.pricing_rules d2 JOIN public.pricing_rules m
      ON m.service_type = 'moto_standard' AND m.time_window_start = d2.time_window_start WHERE d2.service_type = 'moto_deportiva'));
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('V1', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- O2. A mark is approved with a photo, of the card on the screen; without one it can only be rejected. And the panel
-- counts the marks the queue shows.
DO $$
DECLARE f text[] := '{}'; v jsonb; tok text; st text; e1 constant uuid := '00000000-0000-0000-0000-0000000000e1';
BEGIN
  UPDATE public.vehicles SET sport_status = 'pending' WHERE id = e1;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
  tok := public._vehicle_review_token(e1);
  INSERT INTO public.driver_documents (driver_id, vehicle_id, document_type, storage_path)
  VALUES ('00000000-0000-0000-0000-0000000000d1', e1, 'vehicle_photo', 'driver-docs/newer.jpg');
  v := public.ops_review_vehicle_sport(e1, 'approve', tok, NULL);
  f := f || pg_temp.chk('O2 a photo newer than the card', v->>'error' = 'vehicle_changed', v::text);
  DELETE FROM public.driver_documents WHERE vehicle_id = e1 AND document_type = 'vehicle_photo';
  v := public.ops_review_vehicle_sport(e1, 'approve', public._vehicle_review_token(e1), NULL);
  f := f || pg_temp.chk('O2 no photo, no approval', v->>'error' = 'vehicle_photo_missing', v::text);
  FOREACH st IN ARRAY ARRAY['approved', 'suspended', 'under_review', 'rejected'] LOOP
    UPDATE public.driver_profiles SET status = st WHERE id = '00000000-0000-0000-0000-0000000000d1';
    v := public.admin_moto_deportiva_overview();
    f := f || pg_temp.chk('O2 the count is the queue, driver ' || st, (v->>'pending_count')::bigint = public.ops_vehicles_to_review(),
      (v->>'pending_count') || ' and ' || public.ops_vehicles_to_review());
  END LOOP;
  UPDATE public.driver_profiles SET status = 'approved' WHERE id = '00000000-0000-0000-0000-0000000000d1';
  v := public.ops_review_vehicle_sport(e1, 'reject', public._vehicle_review_token(e1), 'Sube una foto de la moto');
  f := f || pg_temp.chk('O2 it can be rejected', v->>'sport_status' = 'rejected', v::text);
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('O2', false, SQLERRM);
END $$;
SELECT pg_temp.as_user(NULL);

-- F1. Price: the moto's rates, the offset at 0; the pilot RPCs answer automatic.
DO $$
DECLARE v jsonb; f text[] := '{}';
BEGIN
  PERFORM pg_temp.t('F1 bands equal', NOT EXISTS (
    SELECT 1 FROM public.pricing_rules d JOIN public.pricing_rules m
      ON m.service_type = 'moto_standard' AND m.time_window_start = d.time_window_start
     WHERE d.service_type = 'moto_deportiva' AND (d.min_fare_usd, d.min_fare_cup) IS DISTINCT FROM (m.min_fare_usd, m.min_fare_cup)));
  -- The rates of the service, but not its minimum: that one is what the server refuses a ride under (V1).
  PERFORM pg_temp.t('F1 service equal but its floor', (SELECT (s.per_km_rate_cup, s.base_fare_cup, s.min_fare_cup) = (403, 0, 569)
    FROM public.service_type_configs s WHERE slug = 'moto_deportiva'));
  PERFORM pg_temp.t('F1 offset 0', (SELECT value FROM public.platform_config WHERE key = 'moto_deportiva_price_offset_cup') = '0'::jsonb);
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
  v := public.admin_add_moto_deportiva_pilot('+5355550101');
  PERFORM pg_temp.t('F1 add pilot automatic', v->>'error' = 'pilots_are_automatic', v::text);
  v := public.admin_moto_deportiva_overview();
  PERFORM pg_temp.t('F1 overview lists sport motos', jsonb_array_length(v->'pilots') = 1
    AND v->'pilots'->0->>'sport_status' = 'approved', v::text);
  PERFORM pg_temp.as_user(NULL);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.t('F1', false, SQLERRM); PERFORM pg_temp.as_user(NULL); END $$;

-- G1. Permissions.
DO $$ BEGIN
  PERFORM pg_temp.t('G1 anon cannot decide', NOT has_function_privilege('anon', 'public.ops_review_vehicle_sport(uuid,text,text,text)', 'EXECUTE'));
  PERFORM pg_temp.t('G1 internal helpers closed', NOT has_function_privilege('authenticated', 'public._moto_deportiva_has_sport_motos()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public._md_driver_allowed(uuid,text)', 'EXECUTE'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.t('G1', false, SQLERRM); END $$;

-- X. Two sessions at once: the driver takes his mark off while he accepts the ride, with the real accept_ride_v2
-- (it takes the ride, the offer and his profile). Whoever has the profile goes first. `held`: saving the vehicle has
-- his profile (the guard of 00745 takes it) and the accept already has the offer, so the change skips it (Codex, B03).
CREATE EXTENSION IF NOT EXISTS dblink;
DO $$
DECLARE
  v_conn text := format('host=127.0.0.1 port=%s dbname=%s user=%s', inet_server_port(), current_database(), session_user);
  v_ride uuid := '00000000-0000-0000-0000-00000000ace1'; v_common uuid := '00000000-0000-0000-0000-00000000ace2';
  v text; v_pid int; v_waits boolean; v_case text; v_offer public.ride_offers; v_offered int;
  c_accept constant text := $q$SELECT coalesce(r->>'error', 'taken') FROM public.accept_ride_v2('00000000-0000-0000-0000-00000000ace1', '00000000-0000-0000-0000-0000000000d3') r$q$;
  c_profile constant text := $q$SELECT 'profile' FROM public.driver_profiles WHERE id = '00000000-0000-0000-0000-0000000000d3' FOR NO KEY UPDATE$q$;
  c_mark constant text := $q$UPDATE public.vehicles SET sport_status = NULL WHERE id = '00000000-0000-0000-0000-0000000000e3' RETURNING 'saved'$q$;
BEGIN
  PERFORM dblink_connect(c, v_conn), dblink_exec(c, 'SET statement_timeout = ''10s''') FROM unnest(ARRAY['one', 'two']) c;
  v_pid := (SELECT r::int FROM dblink('two', 'SELECT pg_backend_pid()::text') t(r text));
  FOREACH v_case IN ARRAY ARRAY['mark', 'held', 'accept'] LOOP
    PERFORM dblink_exec('one', $q$DELETE FROM public.ride_offers; DELETE FROM public.rides; UPDATE public.vehicles SET sport_status = 'approved' WHERE id = '00000000-0000-0000-0000-0000000000e3';
      UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now(), total_rides_offered = 2 WHERE id = '00000000-0000-0000-0000-0000000000d3';
      INSERT INTO public.rides (id, customer_id, service_type) VALUES ('00000000-0000-0000-0000-00000000ace1', '00000000-0000-0000-0000-0000000000c1', 'moto_deportiva'),
        ('00000000-0000-0000-0000-00000000ace2', '00000000-0000-0000-0000-0000000000c1', 'moto_standard');
      INSERT INTO public.ride_offers (ride_id, driver_profile_id) SELECT id, '00000000-0000-0000-0000-0000000000d3' FROM public.rides$q$);
    PERFORM dblink_exec(c, $q$SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b3'$q$) FROM unnest(ARRAY['one', 'two']) c;
    PERFORM dblink_exec('one', 'BEGIN'), dblink_exec('two', 'BEGIN');
    SELECT r INTO v FROM dblink('one', CASE v_case WHEN 'mark' THEN c_mark WHEN 'held' THEN c_profile ELSE c_accept END) t(r text);
    PERFORM dblink_send_query('two', CASE v_case WHEN 'accept' THEN c_mark ELSE c_accept END);
    v_waits := NULL;
    FOR i IN 1..400 LOOP
      IF EXISTS (SELECT 1 FROM pg_locks WHERE pid = v_pid AND NOT granted) THEN v_waits := true; EXIT; END IF;
      IF dblink_is_busy('two') = 0 THEN v_waits := false; EXIT; END IF;
      PERFORM pg_sleep(0.02);
    END LOOP;
    IF v_case = 'held' THEN
      SELECT r INTO v FROM dblink('one', c_mark) t(r text);
      PERFORM pg_temp.t('X held: the vehicle does not wait for the offer', v = 'saved', v);
    END IF;
    PERFORM dblink_exec('one', 'COMMIT');
    v := NULL;
    SELECT r INTO v FROM dblink_get_result('two', false) t(r text);
    v := coalesce(v, dblink_error_message('two'));
    PERFORM * FROM dblink_get_result('two', false) t(r text);
    PERFORM dblink_exec('two', 'COMMIT', false);
    PERFORM dblink_exec(c, 'RESET request.jwt.claim.sub') FROM unnest(ARRAY['one', 'two']) c;
    PERFORM pg_temp.t('X the second waits: ' || v_case, v_waits, v);
    SELECT * INTO v_offer FROM public.ride_offers WHERE ride_id = v_ride;
    SELECT total_rides_offered INTO v_offered FROM public.driver_profiles WHERE id = '00000000-0000-0000-0000-0000000000d3';
    IF v_case = 'accept' THEN
      PERFORM pg_temp.t('X the ride first: it is his, and the mark goes off', v = 'saved' AND v_offer.status = 'accepted'
        AND (SELECT status = 'accepted' FROM public.rides WHERE id = v_ride)
        AND (SELECT sport_status IS NULL FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e3'), v);
    ELSE
      PERFORM pg_temp.t('X ' || v_case || ': refused, and the ride keeps searching', v = 'offer_not_found_or_expired'
        AND (SELECT status = 'searching' AND driver_id IS NULL FROM public.rides WHERE id = v_ride), v);
      PERFORM pg_temp.t('X ' || v_case || ': the sport offer is taken back', v_offer.status = 'expired' AND v_offer.withdrawn_at IS NOT NULL AND v_offered = 1, v_offer::text);
      PERFORM pg_temp.t('X ' || v_case || ': the moto offer stays', (SELECT status = 'pending' AND expires_at > now() FROM public.ride_offers WHERE ride_id = v_common));
      -- When the time it had runs out, whoever closes what is still pending: nothing of the sport one is his to lose.
      PERFORM dblink_exec('one', $q$UPDATE public.ride_offers SET expires_at = now() - interval '1 second' WHERE ride_id = '00000000-0000-0000-0000-00000000ace1' AND status = 'pending';
        UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = '00000000-0000-0000-0000-00000000ace1' AND status = 'pending'$q$);
      PERFORM pg_temp.t('X ' || v_case || ': and is not one he missed', (SELECT not_taken_at IS NULL FROM public.ride_offers WHERE ride_id = v_ride));
    END IF;
  END LOOP;
  PERFORM dblink_disconnect('one'), dblink_disconnect('two');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.t('X', false, SQLERRM); END $$;

-- Y. Two sessions at once: an operator approves the mark while the driver takes a common moto ride, with the real
-- accept_ride_v2. `ride`: the accept already has his profile when the review starts, and then needs the vehicle to
-- exist (the foreign key of 00713). Both end, without a deadlock, and the ride keeps what the moto was when he took it.
DO $$
DECLARE
  v_conn text := format('host=127.0.0.1 port=%s dbname=%s user=%s', inet_server_port(), current_database(), session_user);
  v_case text; v_first text; v_second text; v_pid int; v_waits boolean; v_accept text; v_review text; v_ride public.rides; v text;
  c_accept constant text := $q$SELECT coalesce(r->>'error', 'taken') FROM public.accept_ride_v2('00000000-0000-0000-0000-00000000ace2', '00000000-0000-0000-0000-0000000000d3') r$q$;
  c_profile constant text := $q$SELECT 'profile' FROM public.driver_profiles WHERE id = '00000000-0000-0000-0000-0000000000d3' FOR NO KEY UPDATE$q$;
  c_review constant text := $q$SELECT coalesce(r->>'error', r->>'sport_status') FROM public.ops_review_vehicle_sport('00000000-0000-0000-0000-0000000000e3', 'approve', public._vehicle_review_token('00000000-0000-0000-0000-0000000000e3'), NULL) r$q$;
BEGIN
  PERFORM dblink_connect(c, v_conn), dblink_exec(c, 'SET statement_timeout = ''10s''') FROM unnest(ARRAY['driver', 'operator']) c;
  FOREACH v_case IN ARRAY ARRAY['ride', 'review'] LOOP
    v_first := CASE v_case WHEN 'ride' THEN 'driver' ELSE 'operator' END;
    v_second := CASE v_case WHEN 'ride' THEN 'operator' ELSE 'driver' END;
    PERFORM dblink_exec('driver', $q$DELETE FROM public.ride_offers; DELETE FROM public.rides; DELETE FROM public.admin_actions;
      UPDATE public.vehicles SET sport_status = 'pending' WHERE id = '00000000-0000-0000-0000-0000000000e3';
      UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = '00000000-0000-0000-0000-0000000000d3';
      INSERT INTO public.rides (id, customer_id, service_type) VALUES ('00000000-0000-0000-0000-00000000ace2', '00000000-0000-0000-0000-0000000000c1', 'moto_standard');
      INSERT INTO public.ride_offers (ride_id, driver_profile_id, vehicle_id)
      VALUES ('00000000-0000-0000-0000-00000000ace2', '00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000e3')$q$);
    PERFORM dblink_exec('driver', $q$SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b3'$q$),
            dblink_exec('operator', $q$SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1'$q$);
    PERFORM dblink_exec('driver', 'BEGIN'), dblink_exec('operator', 'BEGIN');
    v_pid := (SELECT r::int FROM dblink(v_second, 'SELECT pg_backend_pid()::text') t(r text));
    SELECT r INTO v FROM dblink(v_first, CASE v_case WHEN 'ride' THEN c_profile ELSE c_review END) t(r text);
    PERFORM dblink_send_query(v_second, CASE v_case WHEN 'ride' THEN c_review ELSE c_accept END);
    v_waits := NULL;
    FOR i IN 1..400 LOOP
      IF EXISTS (SELECT 1 FROM pg_locks WHERE pid = v_pid AND NOT granted) THEN v_waits := true; EXIT; END IF;
      IF dblink_is_busy(v_second) = 0 THEN v_waits := false; EXIT; END IF;
      PERFORM pg_sleep(0.02);
    END LOOP;
    IF v_case = 'ride' THEN
      SELECT r INTO v_accept FROM dblink('driver', c_accept) t(r text);
    ELSE
      v_review := v;
    END IF;
    PERFORM dblink_exec(v_first, 'COMMIT');
    v := NULL;
    SELECT r INTO v FROM dblink_get_result(v_second, false) t(r text);
    v := coalesce(v, dblink_error_message(v_second));
    PERFORM * FROM dblink_get_result(v_second, false) t(r text);
    PERFORM dblink_exec(v_second, 'COMMIT', false);
    IF v_case = 'ride' THEN v_review := v; ELSE v_accept := v; END IF;
    PERFORM dblink_exec(c, 'RESET request.jwt.claim.sub') FROM unnest(ARRAY['driver', 'operator']) c;
    PERFORM pg_temp.t('Y the second waits: ' || v_case, v_waits, v);
    SELECT * INTO v_ride FROM public.rides WHERE id = '00000000-0000-0000-0000-00000000ace2';
    PERFORM pg_temp.t('Y ' || v_case || ' first: the ride is his', v_accept = 'taken' AND v_ride.status = 'accepted'
      AND v_ride.vehicle_id = '00000000-0000-0000-0000-0000000000e3', concat_ws(' ', v_accept, v_ride.status, v_ride.vehicle_id));
    PERFORM pg_temp.t('Y ' || v_case || ' first: the mark is approved, once', v_review = 'approved'
      AND (SELECT sport_status = 'approved' FROM public.vehicles WHERE id = '00000000-0000-0000-0000-0000000000e3')
      AND (SELECT count(*) = 1 FROM public.admin_actions WHERE action = 'approve_vehicle_sport'
             AND target_id = '00000000-0000-0000-0000-0000000000e3' AND admin_id = '00000000-0000-0000-0000-0000000000a1'), v_review);
    PERFORM pg_temp.t('Y ' || v_case || ' first: what the moto was when he took it', v_ride.vehicle_is_sport IS NOT DISTINCT FROM (v_case = 'review'), v_ride.vehicle_is_sport::text);
  END LOOP;
  PERFORM dblink_disconnect('driver'), dblink_disconnect('operator');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.t('Y', false, SQLERRM); END $$;
