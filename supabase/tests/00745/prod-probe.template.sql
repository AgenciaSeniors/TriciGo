-- Rehearsal of 00745 in production, rolled back: Task 8 of
-- docs/superpowers/plans/2026-12-09-multi-vehicle-2-choose-vehicle.md.
--
-- Build it with supabase/tests/00745/make-prod-probe.py (it puts the migration and its md5 in),
-- try it on the scaffold with prod-probe-local.sh, then paste ALL of it into the SQL Editor and
-- Run. It always ends in an error, on purpose: the message starts with "PROBE 00745" and carries
-- the results, and that error rolls everything back (the migration, the test vehicle and its
-- documents, the queued pushes). Nothing stays.
--
-- Run on 2026-12-12 from the SQL Editor, on the migration before ops_vehicles_to_review (md5
-- 6295fc4c...): "PROBE 00745 OK: 0 of 37 checks failed", the migration took 4.6 s inside it, and
-- afterwards prod had the guard of before (e73b942b...) and no review_status column. Run again the
-- same day on the migration with ops_vehicles_to_review (md5 e9f94cc1...): "PROBE 00745 OK: 0 of
-- 38 checks failed", 4.6 s again, and the vehicle queue had 15 vehicles with the probe's own.
-- "PROBE 00745 OK" = every check held. "PROBE 00745 FAILED" = the list says which did not.
-- "PROBE 00745 STOP" = it did not get to the checks (the reason is in the message).
DO $probe$
DECLARE
  c_moto_user constant uuid := '@@MOTO_USER@@';
  c_moto_dp   constant uuid := '@@MOTO_DP@@';
  c_auto_user constant uuid := '@@AUTO_USER@@';
  c_auto_dp   constant uuid := '@@AUTO_DP@@';
  c_md5       constant text := '@@MIG_MD5@@';
  c_lat       constant double precision := 23.1352;   -- El Capitolio
  c_lng       constant double precision := -82.3597;
  v_mig text := $m745$@@MIG@@$m745$;
  v_res jsonb := '{}'::jsonb;
  v text;
  j jsonb;
  b boolean;
  v_admin uuid;
  v_moto_vehicle uuid;
  v_auto_vehicle uuid;
  v_auto_plate text;
  v_auto_type text;
  v_key text;
  v_new uuid;
  v_tok text;
  v_n integer;
  v_m integer;
  v_e jsonb;
  v_after jsonb;
  v_snap1 text;
  v_snap2 text;
  v_t timestamptz;
  v_state text;
  v_msg text;
  v_det text;
  v_gis text;
  v_fbd boolean := to_regprocedure('public.find_best_drivers(double precision,double precision,text,integer,integer,boolean,integer,text,numeric,integer,integer,integer,uuid)') IS NOT NULL;
  v_nfail integer;
  v_ntotal integer;
BEGIN
  -- Helpers, temporary: rolled back with the rest.
  EXECUTE $h$
    CREATE TEMP TABLE p745_out (n serial, name text, ok boolean, detail text) ON COMMIT DROP
  $h$;
  EXECUTE $h$
    CREATE FUNCTION pg_temp.p745_ok(p_name text, p_ok boolean, p_detail text DEFAULT NULL)
    RETURNS void LANGUAGE sql AS $f$
      INSERT INTO pg_temp.p745_out (name, ok, detail) VALUES (p_name, coalesce(p_ok, false), p_detail)
    $f$
  $h$;
  -- Runs p_sql as the user p_uid (authenticated, with that JWT subject), or as postgres when p_uid
  -- is NULL. Returns 'ok', or the error's DETAIL (else its message); a failure is rolled back.
  EXECUTE $h$
    CREATE FUNCTION pg_temp.p745_as(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
    DECLARE v_detail text; v_msg text;
    BEGIN
      BEGIN
        IF p_uid IS NOT NULL THEN
          PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
          PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
          EXECUTE 'SET LOCAL ROLE authenticated';
        END IF;
        EXECUTE p_sql;
        IF p_uid IS NOT NULL THEN
          EXECUTE 'RESET ROLE';
          PERFORM set_config('request.jwt.claim.sub', '', true);
          PERFORM set_config('request.jwt.claims', '', true);
        END IF;
        RETURN 'ok';
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_msg = MESSAGE_TEXT;
        RETURN coalesce(nullif(v_detail, ''), v_msg);
      END;
    END $f$
  $h$;
  -- The same for a call that returns jsonb: the result as text, or the error's DETAIL.
  EXECUTE $h$
    CREATE FUNCTION pg_temp.p745_call(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
    DECLARE v_out jsonb; v_detail text; v_msg text;
    BEGIN
      BEGIN
        IF p_uid IS NOT NULL THEN
          PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
          PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
          EXECUTE 'SET LOCAL ROLE authenticated';
        END IF;
        EXECUTE p_sql INTO v_out;
        IF p_uid IS NOT NULL THEN
          EXECUTE 'RESET ROLE';
          PERFORM set_config('request.jwt.claim.sub', '', true);
          PERFORM set_config('request.jwt.claims', '', true);
        END IF;
        RETURN coalesce(v_out::text, 'null');
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_msg = MESSAGE_TEXT;
        RETURN coalesce(nullif(v_detail, ''), v_msg);
      END;
    END $f$
  $h$;
  -- What a second application must not touch: every row and its version (ctid changes on any
  -- UPDATE, even one that writes the same values).
  EXECUTE $h$
    CREATE FUNCTION pg_temp.p745_snap() RETURNS text LANGUAGE plpgsql AS $f$
    BEGIN
      -- plpgsql, not sql: vehicle_review_notes exists only after the migration.
      RETURN md5(coalesce((SELECT string_agg(t.ctid::text || t::text, ',' ORDER BY t.id) FROM public.vehicles t), ''))
          || md5(coalesce((SELECT string_agg(t.ctid::text || t::text, ',' ORDER BY t.id) FROM public.driver_documents t), ''))
          || md5(coalesce((SELECT string_agg(t.ctid::text || t::text, ',' ORDER BY t.id) FROM public.admin_actions t), ''))
          || md5(coalesce((SELECT string_agg(t.ctid::text || t::text, ',' ORDER BY t.vehicle_id) FROM public.vehicle_review_notes t), ''));
    END $f$
  $h$;

  -- 0. Who is who, and the state before ---------------------------------------------------------
  SELECT u.id INTO v_admin FROM public.users u
   WHERE u.role::text IN ('admin', 'super_admin') AND u.is_active
     AND u.id NOT IN (c_moto_user, c_auto_user,
                      '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000099')
   ORDER BY (u.role::text = 'super_admin') DESC, u.id LIMIT 1;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: no active admin to review with';
  END IF;
  PERFORM 1 FROM public.driver_profiles
   WHERE id = c_moto_dp AND user_id = c_moto_user AND status::text = 'approved' AND NOT is_online;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: QA Moto is not an approved driver offline: %',
      (SELECT row_to_json(x)::text FROM (SELECT id, user_id, status, is_online FROM public.driver_profiles WHERE id = c_moto_dp) x);
  END IF;
  PERFORM 1 FROM public.driver_profiles
   WHERE id = c_auto_dp AND user_id = c_auto_user AND status::text = 'approved' AND NOT is_online;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: QA Auto is not an approved driver offline: %',
      (SELECT row_to_json(x)::text FROM (SELECT id, user_id, status, is_online FROM public.driver_profiles WHERE id = c_auto_dp) x);
  END IF;
  IF EXISTS (SELECT 1 FROM public.rides r WHERE r.driver_id IN (c_moto_dp, c_auto_dp)
             AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: a QA driver has a ride in progress';
  END IF;
  SELECT id INTO v_moto_vehicle FROM public.vehicles WHERE driver_id = c_moto_dp AND is_active AND type::text = 'moto';
  IF v_moto_vehicle IS NULL THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: QA Moto has no active moto: %',
      (SELECT json_agg(json_build_object('id', id, 'type', type, 'plate', plate_number, 'active', is_active))::text
         FROM public.vehicles WHERE driver_id = c_moto_dp);
  END IF;
  SELECT id, plate_number, type::text INTO v_auto_vehicle, v_auto_plate, v_auto_type
    FROM public.vehicles WHERE driver_id = c_auto_dp AND is_active AND type::text IN ('auto', 'confort');
  IF v_auto_vehicle IS NULL THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: QA Auto has no active auto: %',
      (SELECT json_agg(json_build_object('id', id, 'type', type, 'plate', plate_number, 'active', is_active))::text
         FROM public.vehicles WHERE driver_id = c_auto_dp);
  END IF;
  SELECT jsonb_build_object(
      'removed', count(*) FILTER (WHERE NOT v.is_active),
      'approved', count(*) FILTER (WHERE v.is_active AND dp.status::text IN ('approved', 'suspended')),
      'sin_chapa', count(*) FILTER (WHERE v.is_active AND v.type::text IN ('moto', 'triciclo')
          AND upper(regexp_replace(v.plate_number, '[^A-Za-z0-9]', '', 'g'))
              ~ '^[A-Z]{0,2}(0+|12345|123456|1234567)$|^[A-Z]{0,2}([0-9])\2{4,}$'),
      'total', count(*))
    INTO v_e FROM public.vehicles v JOIN public.driver_profiles dp ON dp.id = v.driver_id;
  v_res := v_res || jsonb_build_object('admin', v_admin, 'qa_auto_plate', v_auto_plate, 'before', v_e);

  -- 1. Apply the migration ----------------------------------------------------------------------
  v_mig := replace(v_mig, chr(13), '');
  IF md5(v_mig) IS DISTINCT FROM c_md5 THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: the migration text did not arrive whole (md5 %, expected %)', md5(v_mig), c_md5;
  END IF;
  v_t := clock_timestamp();
  BEGIN
    EXECUTE v_mig;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT, v_det = PG_EXCEPTION_DETAIL;
    RAISE EXCEPTION 'PROBE 00745 STOP: the migration failed: % % %', v_state, v_msg, coalesce(v_det, '');
  END;
  v_res := v_res || jsonb_build_object('apply_ms', round(extract(epoch FROM clock_timestamp() - v_t) * 1000));

  -- 2. The backfill, against query (e) -----------------------------------------------------------
  SELECT jsonb_build_object(
      'removed', count(*) FILTER (WHERE removed_at IS NOT NULL),
      'approved', count(*) FILTER (WHERE review_status = 'approved'),
      'sin_chapa', count(*) FILTER (WHERE NOT has_plate),
      'shared_unconfirmed', count(*) FILTER (WHERE review_status = 'approved' AND has_plate AND plate_key IS NULL
          AND removed_at IS NULL AND NOT public._plate_is_placeholder(public._plate_key(plate_number))),
      'confirmed', count(*) FILTER (WHERE plate_key IS NOT NULL))
    INTO v_after FROM public.vehicles;
  v_res := v_res || jsonb_build_object('after', v_after);
  PERFORM pg_temp.p745_ok('B1 the backfill removes the inactive vehicles', v_after->'removed' = v_e->'removed', v_after::text);
  PERFORM pg_temp.p745_ok('B2 the backfill approves the vehicle of every approved or suspended driver', v_after->'approved' = v_e->'approved', v_after::text);
  PERFORM pg_temp.p745_ok('B3 filler plates of motos and triciclos become Sin chapa', v_after->'sin_chapa' = v_e->'sin_chapa', v_after::text);
  SELECT count(*) INTO v_n FROM public.admin_actions WHERE action = 'vehicle_no_plate';
  PERFORM pg_temp.p745_ok('B4 each Sin chapa keeps its old plate in admin_actions', v_n = (v_e->>'sin_chapa')::int, v_n::text);
  SELECT count(*) INTO v_n FROM public.driver_profiles dp
   WHERE dp.status::text IN ('approved', 'suspended')
     AND EXISTS (SELECT 1 FROM public.vehicles v WHERE v.driver_id = dp.id AND v.is_active AND v.review_status <> 'approved');
  PERFORM pg_temp.p745_ok('B5 no approved or suspended driver works with a vehicle that is not approved', v_n = 0, v_n::text);

  -- 3. A second application changes no row ------------------------------------------------------
  v_snap1 := pg_temp.p745_snap();
  BEGIN
    EXECUTE v_mig;
    v_snap2 := pg_temp.p745_snap();
    PERFORM pg_temp.p745_ok('R1 a second application changes no row', v_snap1 = v_snap2);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM pg_temp.p745_ok('R1 a second application changes no row', false, v_state || ' ' || v_msg);
  END;

  -- 4. The QA accounts after the migration ------------------------------------------------------
  v_key := public._plate_key(v_auto_plate);
  PERFORM pg_temp.p745_ok('Q1 QA Auto''s plate is confirmed', (SELECT plate_key = v_key FROM public.vehicles WHERE id = v_auto_vehicle),
    (SELECT row_to_json(x)::text FROM (SELECT plate_number, review_status, plate_key FROM public.vehicles WHERE id = v_auto_vehicle) x));
  PERFORM pg_temp.p745_ok('Q2 QA Moto''s moto is approved and chosen',
    (SELECT review_status = 'approved' AND is_active FROM public.vehicles WHERE id = v_moto_vehicle));
  SELECT count(*) INTO v_n FROM public.vehicles WHERE driver_id = c_moto_dp AND removed_at IS NULL;
  v_res := v_res || jsonb_build_object('qa_moto_vehicles_kept', v_n);

  -- 5. QA Moto adds an auto with QA Auto's plate -------------------------------------------------
  SELECT count(*) INTO v_m FROM public.cron_http_calls WHERE jobname = 'vehicle-plate-notice';
  v := pg_temp.p745_as(c_moto_user, format(
    $q$INSERT INTO public.vehicles (driver_id, type, plate_number, make, model, year, color, capacity)
       VALUES (%L, %L, %L, 'Prueba', 'Ensayo', 2015, 'Blanco', 4)$q$, c_moto_dp, v_auto_type, v_auto_plate));
  SELECT id INTO v_new FROM public.vehicles
   WHERE driver_id = c_moto_dp AND id <> v_moto_vehicle AND removed_at IS NULL AND plate_number = v_auto_plate
   ORDER BY created_at DESC, id DESC LIMIT 1;
  PERFORM pg_temp.p745_ok('S1 the new vehicle is saved, pending and not chosen', v = 'ok' AND v_new IS NOT NULL
      AND (SELECT review_status = 'pending' AND NOT is_active AND plate_key IS NULL FROM public.vehicles WHERE id = v_new),
    v || ' ' || coalesce((SELECT row_to_json(x)::text FROM (SELECT review_status, is_active, plate_key FROM public.vehicles WHERE id = v_new) x), ''));
  IF v_new IS NULL THEN
    RAISE EXCEPTION 'PROBE 00745 STOP: QA Moto could not add the auto: %', v;
  END IF;
  PERFORM pg_temp.p745_ok('S2 QA Moto keeps working with his moto',
    (SELECT id FROM public.vehicles WHERE driver_id = c_moto_dp AND is_active) = v_moto_vehicle);
  SELECT count(*) - v_m INTO v_n FROM public.cron_http_calls WHERE jobname = 'vehicle-plate-notice';
  PERFORM pg_temp.p745_ok('S3 the account that has the plate is told (one push)', v_n = 1, v_n::text);
  IF to_regclass('net.http_request_queue') IS NOT NULL THEN
    EXECUTE $x$SELECT count(*) FROM net.http_request_queue q JOIN public.cron_http_calls c ON c.request_id = q.id
                WHERE c.jobname = 'vehicle-plate-notice' AND convert_from(q.body, 'UTF8') LIKE '%' || $1 || '%'$x$
      INTO v_n USING c_auto_user::text;
    PERFORM pg_temp.p745_ok('S4 the push goes to QA Auto''s user', v_n = 1, v_n::text);
  END IF;

  -- 6. The review: the queue, documents missing, then approved ------------------------------------
  v := pg_temp.p745_call(v_admin, 'SELECT public.ops_vehicles(NULL)');
  j := CASE WHEN left(v, 1) = '{' THEN v::jsonb END;
  SELECT c ->> 'review_token' INTO v_tok FROM jsonb_array_elements(coalesce(j -> 'vehicles', '[]'::jsonb)) c
   WHERE c ->> 'id' = v_new::text;
  PERFORM pg_temp.p745_ok('V1 the review queue lists the new vehicle', v_tok IS NOT NULL, left(v, 200));
  v_n := jsonb_array_length(coalesce(j -> 'vehicles', '[]'::jsonb));
  v := pg_temp.p745_call(v_admin, 'SELECT to_jsonb(public.ops_vehicles_to_review())');
  PERFORM pg_temp.p745_ok('V1b the number of the panel''s home is the length of the queue', v = v_n::text, coalesce(v, 'NULL') || ' vs ' || v_n);
  v_res := v_res || jsonb_build_object('queue_with_the_probe_vehicle', v_n);
  v := pg_temp.p745_call(v_admin, format($q$SELECT public.ops_review_vehicle(%L, 'approve', %L)$q$, v_new, v_tok));
  PERFORM pg_temp.p745_ok('V2 without photo and circulación it is vehicle_documents_missing', v LIKE '%vehicle_documents_missing%', v);
  v := pg_temp.p745_as(c_moto_user, format(
    $q$INSERT INTO public.driver_documents (driver_id, document_type, storage_path, file_name, mime_type, vehicle_id) VALUES
       (%1$L, 'vehicle_photo', 'driver-docs/' || %1$L || '/vehicle_photo/00745-probe-photo.jpg', 'probe-photo.jpg', 'image/jpeg', %2$L),
       (%1$L, 'vehicle_registration', 'driver-docs/' || %1$L || '/vehicle_registration/00745-probe-circ.jpg', 'probe-circ.jpg', 'image/jpeg', %2$L)$q$,
    c_moto_dp, v_new));
  PERFORM pg_temp.p745_ok('V3 QA Moto uploads the photo and the circulación of the auto', v = 'ok', v);
  v := pg_temp.p745_call(v_admin, format($q$SELECT public.ops_review_vehicle(%L, 'approve', %L)$q$, v_new, v_tok));
  PERFORM pg_temp.p745_ok('V4 the token of the card before the documents is vehicle_changed', v LIKE '%vehicle_changed%', v);
  v := pg_temp.p745_call(v_admin, format('SELECT public.ops_vehicles(%L)', c_moto_dp));
  j := CASE WHEN left(v, 1) = '{' THEN v::jsonb END;
  SELECT c ->> 'review_token' INTO v_tok FROM jsonb_array_elements(coalesce(j -> 'vehicles', '[]'::jsonb)) c
   WHERE c ->> 'id' = v_new::text;
  SELECT count(*) INTO v_m FROM public.cron_http_calls;
  v := pg_temp.p745_call(v_admin, format($q$SELECT public.ops_review_vehicle(%L, 'approve', %L)$q$, v_new, v_tok));
  PERFORM pg_temp.p745_ok('V5 the admin approves it: approved, plate confirmed, not chosen',
    v LIKE '%"success": true%' AND (SELECT review_status = 'approved' AND plate_key = v_key AND NOT is_active FROM public.vehicles WHERE id = v_new),
    v || ' ' || coalesce((SELECT row_to_json(x)::text FROM (SELECT review_status, is_active, plate_key FROM public.vehicles WHERE id = v_new) x), ''));
  PERFORM pg_temp.p745_ok('V6 the approval is in admin_actions and a push is queued',
    EXISTS (SELECT 1 FROM public.admin_actions WHERE action = 'approve_vehicle' AND target_id = v_new::text AND admin_id = v_admin)
    AND (SELECT count(*) FROM public.cron_http_calls) > v_m);

  -- 7. QA Moto chooses the auto -------------------------------------------------------------------
  v := pg_temp.p745_call(c_moto_user, format('SELECT public.set_current_vehicle(%L)', v_new));
  PERFORM pg_temp.p745_ok('C1 offline, QA Moto chooses the auto', v LIKE '%"changed": true%'
      AND (SELECT id FROM public.vehicles WHERE driver_id = c_moto_dp AND is_active) = v_new, v);

  -- 8. One account online per confirmed plate ---------------------------------------------------
  v := pg_temp.p745_as(c_auto_user, format('UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = %L', c_auto_dp));
  PERFORM pg_temp.p745_ok('O1 QA Auto goes online with his auto', v = 'ok' AND (SELECT is_online FROM public.driver_profiles WHERE id = c_auto_dp), v);
  v := pg_temp.p745_as(c_moto_user, format('UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = %L', c_moto_dp));
  PERFORM pg_temp.p745_ok('O2 QA Moto with the same confirmed plate is vehicle_in_use_elsewhere',
    v LIKE '%vehicle_in_use_elsewhere%' AND NOT (SELECT is_online FROM public.driver_profiles WHERE id = c_moto_dp), v);
  v := pg_temp.p745_as(c_auto_user, format('UPDATE public.driver_profiles SET is_online = false WHERE id = %L', c_auto_dp));
  PERFORM pg_temp.p745_ok('O3 QA Auto goes offline', v = 'ok', v);
  v := pg_temp.p745_as(c_moto_user, format('UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = %L', c_moto_dp));
  PERFORM pg_temp.p745_ok('O4 then QA Moto goes online with the auto', v = 'ok' AND (SELECT is_online FROM public.driver_profiles WHERE id = c_moto_dp), v);

  -- 9. Dispatch sees the vehicle he chose ---------------------------------------------------------
  IF v_fbd THEN
    SELECT n.nspname INTO v_gis FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.proname = 'st_makepoint' LIMIT 1;
    EXECUTE format('UPDATE public.driver_profiles SET current_location = %I.st_setsrid(%I.st_makepoint(%s, %s), 4326)::%I.geography, last_heartbeat_at = now() WHERE id = %L',
                   v_gis, v_gis, c_lng, c_lat, v_gis, c_moto_dp);
    v_res := v_res || jsonb_build_object('qa_moto_dispatch', (SELECT row_to_json(x) FROM (
      SELECT is_financially_eligible, match_score FROM public.driver_profiles WHERE id = c_moto_dp) x));
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.find_best_drivers($1, $2, ''auto_standard'', 500, 5000) f WHERE f.id = $3)'
      INTO b USING c_lat, c_lng, c_moto_dp;
    PERFORM pg_temp.p745_ok('D1 with the auto chosen, an Auto ride finds QA Moto', b);
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.find_best_drivers($1, $2, ''moto_standard'', 500, 5000) f WHERE f.id = $3)'
      INTO b USING c_lat, c_lng, c_moto_dp;
    PERFORM pg_temp.p745_ok('D2 and a Moto ride does not', NOT b);
  END IF;

  -- 10. A plate confirmed while another account is online with it ---------------------------------
  -- QA Moto online with the auto whose plate is not confirmed yet (as the backfill leaves a plate
  -- two accounts share); QA Auto online too; confirming QA Moto's plate is refused.
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE public.vehicles SET plate_key = NULL WHERE id = v_new;
  PERFORM set_config('app.vehicles_internal', '', true);
  v := pg_temp.p745_as(c_auto_user, format('UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = %L', c_auto_dp));
  PERFORM pg_temp.p745_ok('P1 an unconfirmed plate blocks nobody: QA Auto goes online', v = 'ok' AND (SELECT is_online FROM public.driver_profiles WHERE id = c_auto_dp), v);
  v := pg_temp.p745_call(v_admin, format('SELECT public.ops_vehicles(%L)', c_moto_dp));
  j := CASE WHEN left(v, 1) = '{' THEN v::jsonb END;
  SELECT c ->> 'review_token' INTO v_tok FROM jsonb_array_elements(coalesce(j -> 'vehicles', '[]'::jsonb)) c
   WHERE c ->> 'id' = v_new::text;
  v := pg_temp.p745_call(v_admin, format($q$SELECT public.ops_review_vehicle(%L, 'approve', %L)$q$, v_new, v_tok));
  PERFORM pg_temp.p745_ok('P2 confirming it then is plate_in_use_elsewhere', v LIKE '%plate_in_use_elsewhere%', v);
  v := pg_temp.p745_as(c_auto_user, format('UPDATE public.driver_profiles SET is_online = false WHERE id = %L', c_auto_dp));
  PERFORM pg_temp.p745_ok('P3 QA Auto goes offline', v = 'ok', v);

  -- 11. Back to the moto ------------------------------------------------------------------------
  v := pg_temp.p745_as(c_moto_user, format('UPDATE public.driver_profiles SET is_online = false WHERE id = %L', c_moto_dp));
  PERFORM pg_temp.p745_ok('M1 QA Moto goes offline', v = 'ok', v);
  v := pg_temp.p745_call(c_moto_user, format('SELECT public.set_current_vehicle(%L)', v_moto_vehicle));
  PERFORM pg_temp.p745_ok('M2 QA Moto chooses the moto again', v LIKE '%"changed": true%', v);
  v := pg_temp.p745_as(c_moto_user, format('UPDATE public.driver_profiles SET is_online = true, last_heartbeat_at = now() WHERE id = %L', c_moto_dp));
  PERFORM pg_temp.p745_ok('M3 and goes online with it', v = 'ok' AND (SELECT is_online FROM public.driver_profiles WHERE id = c_moto_dp), v);
  IF v_fbd THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.find_best_drivers($1, $2, ''moto_standard'', 500, 5000) f WHERE f.id = $3)'
      INTO b USING c_lat, c_lng, c_moto_dp;
    PERFORM pg_temp.p745_ok('M4 now a Moto ride finds him (the control of D2)', b);
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.find_best_drivers($1, $2, ''auto_standard'', 500, 5000) f WHERE f.id = $3)'
      INTO b USING c_lat, c_lng, c_moto_dp;
    PERFORM pg_temp.p745_ok('M5 and an Auto ride does not (the control of D1)', NOT b);
  END IF;
  v := pg_temp.p745_as(c_moto_user, format('UPDATE public.driver_profiles SET is_online = false WHERE id = %L', c_moto_dp));
  v := pg_temp.p745_call(c_moto_user, format('SELECT public.remove_my_vehicle(%L)', v_new));
  PERFORM pg_temp.p745_ok('M6 QA Moto deletes the auto', v LIKE '%"removed": true%', v);

  -- 12. Grants as production gives them -----------------------------------------------------------
  PERFORM pg_temp.p745_ok('G1 anon cannot run the five RPCs', NOT (
       has_function_privilege('anon', 'public.set_current_vehicle(uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.remove_my_vehicle(uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.ops_review_vehicle(uuid,text,text,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.ops_vehicles(uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.ops_vehicles_to_review()', 'EXECUTE')));
  PERFORM pg_temp.p745_ok('G2 authenticated can', has_function_privilege('authenticated', 'public.set_current_vehicle(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.remove_my_vehicle(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.ops_review_vehicle(uuid,text,text,text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.ops_vehicles(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.ops_vehicles_to_review()', 'EXECUTE'));
  PERFORM pg_temp.p745_ok('G3 nobody but the server reads or writes the review notes directly', NOT (
       has_table_privilege('anon', 'public.vehicle_review_notes', 'SELECT')
    OR has_table_privilege('anon', 'public.vehicle_review_notes', 'INSERT')
    OR has_table_privilege('authenticated', 'public.vehicle_review_notes', 'INSERT')
    OR has_table_privilege('authenticated', 'public.vehicle_review_notes', 'UPDATE')));

  -- The result, and the rollback ------------------------------------------------------------------
  SELECT count(*) FILTER (WHERE NOT ok), count(*) INTO v_nfail, v_ntotal FROM pg_temp.p745_out;
  v_res := v_res || jsonb_build_object(
    'failed', coalesce((SELECT jsonb_agg(jsonb_build_object('check', name, 'detail', detail) ORDER BY n)
                          FROM pg_temp.p745_out WHERE NOT ok), '[]'::jsonb),
    'passed', (SELECT jsonb_agg(name ORDER BY n) FROM pg_temp.p745_out WHERE ok));
  RAISE EXCEPTION 'PROBE 00745 %: % of % checks failed. Rolled back, nothing stays. %',
    CASE WHEN v_nfail = 0 THEN 'OK' ELSE 'FAILED' END, v_nfail, v_ntotal, v_res::text;
END
$probe$;
