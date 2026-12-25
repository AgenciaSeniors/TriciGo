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
-- d3 (Pepe, the pilot of 00679, moto e3); rider c1.

-- S1. The pilot's moto became an approved sport moto and the list is empty.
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
DECLARE r1 uuid; r2 uuid; r3 uuid; f text[] := '{}';
BEGIN
  INSERT INTO public.rides (customer_id, service_type, vehicle_id) VALUES
    ('00000000-0000-0000-0000-0000000000c1', 'moto_standard', '00000000-0000-0000-0000-0000000000e3') RETURNING id INTO r1;
  INSERT INTO public.rides (customer_id, service_type, vehicle_id) VALUES
    ('00000000-0000-0000-0000-0000000000c1', 'moto_standard', '00000000-0000-0000-0000-0000000000e2') RETURNING id INTO r2;
  INSERT INTO public.rides (customer_id, service_type, vehicle_id) VALUES
    ('00000000-0000-0000-0000-0000000000c1', 'moto_deportiva', '00000000-0000-0000-0000-0000000000e3') RETURNING id INTO r3;
  UPDATE public.rides SET status = 'accepted' WHERE id IN (r1, r2, r3);
  f := f || pg_temp.chk('P1 sport moto named', (SELECT body->>'body' FROM net.http_calls WHERE body->'data'->>'ride_id' = r1::text)
    = 'Un conductor aceptó tu viaje. Viene en una moto deportiva.');
  f := f || pg_temp.chk('P1 regular moto plain', (SELECT body->>'body' FROM net.http_calls WHERE body->'data'->>'ride_id' = r2::text)
    = 'Un conductor aceptó tu viaje');
  f := f || pg_temp.chk('P1 deportiva ride plain', (SELECT body->>'body' FROM net.http_calls WHERE body->'data'->>'ride_id' = r3::text)
    = 'Un conductor aceptó tu viaje');
  RAISE EXCEPTION 'undo' USING ERRCODE = 'P0099';
EXCEPTION
  WHEN SQLSTATE 'P0099' THEN PERFORM pg_temp.record(f);
  WHEN OTHERS THEN PERFORM pg_temp.t('P1', false, SQLERRM);
END $$;

-- F1. Price: the moto's rates, the offset at 0; the pilot RPCs answer automatic.
DO $$
DECLARE v jsonb; f text[] := '{}';
BEGIN
  PERFORM pg_temp.t('F1 bands equal', NOT EXISTS (
    SELECT 1 FROM public.pricing_rules d JOIN public.pricing_rules m
      ON m.service_type = 'moto_standard' AND m.time_window_start = d.time_window_start
     WHERE d.service_type = 'moto_deportiva' AND (d.min_fare_usd, d.min_fare_cup) IS DISTINCT FROM (m.min_fare_usd, m.min_fare_cup)));
  PERFORM pg_temp.t('F1 service equal', (SELECT min_fare_cup FROM public.service_type_configs WHERE slug = 'moto_deportiva') = 781);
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
