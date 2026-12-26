-- Checks of 00813. A failed check inserts a row into rehearsal._t_fail (run.sh).
-- bank_routes: 48 trips between the two banks of the bay, the road a vehicle takes when it may not
-- use the tunnel (OSRM on OpenStreetMap, 2026-12-23): from, to, metres and seconds.
CREATE TABLE rehearsal.bank_routes (name text, lat1 float8, lng1 float8, lat2 float8, lng2 float8, m int, s int);
INSERT INTO rehearsal.bank_routes VALUES
  ('La Punta > El Morro', 23.14555, -82.35868, 23.15072, -82.35621, 20256, 1577),
  ('El Morro > La Punta', 23.15072, -82.35621, 23.14555, -82.35868, 19808, 1554),
  ('La Punta > La Cabaña', 23.14555, -82.35868, 23.1476, -82.3501, 18370, 1534),
  ('La Cabaña > La Punta', 23.1476, -82.3501, 23.14555, -82.35868, 19870, 1516),
  ('La Punta > Casablanca', 23.14555, -82.35868, 23.14198, -82.34456, 17074, 1392),
  ('Casablanca > La Punta', 23.14198, -82.34456, 23.14555, -82.35868, 17197, 1381),
  ('La Punta > Cristo', 23.14555, -82.35868, 23.14466, -82.34508, 17558, 1455),
  ('Cristo > La Punta', 23.14466, -82.34508, 23.14555, -82.35868, 17731, 1461),
  ('Catedral > El Morro', 23.14118, -82.35193, 23.15072, -82.35621, 20292, 1577),
  ('El Morro > Catedral', 23.15072, -82.35621, 23.14118, -82.35193, 19584, 1549),
  ('Catedral > La Cabaña', 23.14118, -82.35193, 23.1476, -82.3501, 18406, 1533),
  ('La Cabaña > Catedral', 23.1476, -82.3501, 23.14118, -82.35193, 19645, 1511),
  ('Catedral > Casablanca', 23.14118, -82.35193, 23.14198, -82.34456, 17110, 1391),
  ('Casablanca > Catedral', 23.14198, -82.34456, 23.14118, -82.35193, 16972, 1377),
  ('Catedral > Cristo', 23.14118, -82.35193, 23.14466, -82.34508, 17595, 1454),
  ('Cristo > Catedral', 23.14466, -82.34508, 23.14118, -82.35193, 17506, 1456),
  ('Plaza de Armas > El Morro', 23.14013, -82.34945, 23.15072, -82.35621, 19636, 1519),
  ('El Morro > Plaza de Armas', 23.15072, -82.35621, 23.14013, -82.34945, 19455, 1534),
  ('Plaza de Armas > La Cabaña', 23.14013, -82.34945, 23.1476, -82.3501, 17750, 1476),
  ('La Cabaña > Plaza de Armas', 23.1476, -82.3501, 23.14013, -82.34945, 19517, 1496),
  ('Plaza de Armas > Casablanca', 23.14013, -82.34945, 23.14198, -82.34456, 16454, 1334),
  ('Casablanca > Plaza de Armas', 23.14198, -82.34456, 23.14013, -82.34945, 16844, 1362),
  ('Plaza de Armas > Cristo', 23.14013, -82.34945, 23.14466, -82.34508, 16938, 1397),
  ('Cristo > Plaza de Armas', 23.14466, -82.34508, 23.14013, -82.34945, 17378, 1441),
  ('Muelle de Luz > El Morro', 23.13445, -82.3467, 23.15072, -82.35621, 19378, 1500),
  ('El Morro > Muelle de Luz', 23.15072, -82.35621, 23.13445, -82.3467, 18405, 1414),
  ('Muelle de Luz > La Cabaña', 23.13445, -82.3467, 23.1476, -82.3501, 17493, 1457),
  ('La Cabaña > Muelle de Luz', 23.1476, -82.3501, 23.13445, -82.3467, 18467, 1376),
  ('Muelle de Luz > Casablanca', 23.13445, -82.3467, 23.14198, -82.34456, 16197, 1315),
  ('Casablanca > Muelle de Luz', 23.14198, -82.34456, 23.13445, -82.3467, 15794, 1242),
  ('Muelle de Luz > Cristo', 23.13445, -82.3467, 23.14466, -82.34508, 16681, 1378),
  ('Cristo > Muelle de Luz', 23.14466, -82.34508, 23.13445, -82.3467, 16328, 1321),
  ('Parque Central > El Morro', 23.1375, -82.35873, 23.15072, -82.35621, 19412, 1503),
  ('El Morro > Parque Central', 23.15072, -82.35621, 23.1375, -82.35873, 18861, 1465),
  ('Parque Central > La Cabaña', 23.1375, -82.35873, 23.1476, -82.3501, 17527, 1460),
  ('La Cabaña > Parque Central', 23.1476, -82.3501, 23.1375, -82.35873, 18923, 1427),
  ('Parque Central > Casablanca', 23.1375, -82.35873, 23.14198, -82.34456, 16231, 1318),
  ('Casablanca > Parque Central', 23.14198, -82.34456, 23.1375, -82.35873, 16250, 1292),
  ('Parque Central > Cristo', 23.1375, -82.35873, 23.14466, -82.34508, 16715, 1381),
  ('Cristo > Parque Central', 23.14466, -82.34508, 23.1375, -82.35873, 16784, 1372),
  ('Prado y Malecón > El Morro', 23.1464, -82.358, 23.15072, -82.35621, 20809, 1615),
  ('El Morro > Prado y Malecón', 23.15072, -82.35621, 23.1464, -82.358, 19744, 1547),
  ('Prado y Malecón > La Cabaña', 23.1464, -82.358, 23.1476, -82.3501, 18924, 1571),
  ('La Cabaña > Prado y Malecón', 23.1476, -82.3501, 23.1464, -82.358, 19805, 1509),
  ('Prado y Malecón > Casablanca', 23.1464, -82.358, 23.14198, -82.34456, 17628, 1429),
  ('Casablanca > Prado y Malecón', 23.14198, -82.34456, 23.1464, -82.358, 17132, 1375),
  ('Prado y Malecón > Cristo', 23.1464, -82.358, 23.14466, -82.34508, 18112, 1492),
  ('Cristo > Prado y Malecón', 23.14466, -82.34508, 23.1464, -82.358, 17666, 1454);

CREATE FUNCTION rehearsal.pt(lat float8, lng float8) RETURNS geography LANGUAGE sql IMMUTABLE AS
$$ SELECT ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography $$;
CREATE FUNCTION rehearsal.flag(p_on boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.feature_flags (key, value) VALUES ('vehicle_routes_enabled', p_on)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value $$;
-- A rider asks for a ride: 'ok' or the DETAIL of the refusal. Nothing stays.
CREATE FUNCTION rehearsal.ask(p_service text, p geography, q geography, p_fare numeric, p_mode text DEFAULT 'passenger', p_surge numeric DEFAULT 1)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  BEGIN
    INSERT INTO public.rides (customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup, ride_mode, surge_multiplier)
    VALUES (auth.uid(), p_service, p, q, p_fare::int, p_mode, p_surge);
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'undo';
  EXCEPTION WHEN sqlstate 'P0099' THEN v := 'ok';
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; v := coalesce(nullif(v, ''), SQLERRM);
  END;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $$;
-- The ceiling before 00813, for one service and straight distance.
CREATE FUNCTION rehearsal.old_ceiling(p_service text, p geography, q geography) RETURNS numeric LANGUAGE sql AS $$
  SELECT ceil(GREATEST(max(f), max(b) + max(k) * km + max(m) * km * 6) * 1.5)
  FROM (SELECT base_fare_cup b, per_km_rate_cup k, per_minute_rate_cup m, min_fare_cup f FROM public.service_type_configs WHERE slug = p_service
        UNION ALL SELECT base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup FROM public.pricing_rules WHERE service_type = p_service AND is_active) t,
       (SELECT ST_Distance(p, q) / 1000.0 * 4 + 5 AS km) d GROUP BY km $$;
-- The honest fares: every route, for every restricted service, in every band.
CREATE VIEW rehearsal.honest AS
  SELECT r.name, rehearsal.pt(r.lat1, r.lng1) p, rehearsal.pt(r.lat2, r.lng2) q, r.m, b.service_type, b.time_window_start band,
         GREATEST(round(b.base_fare_cup + b.per_km_rate_cup * r.m / 1000.0 + b.per_minute_rate_cup * r.s / 60.0), b.min_fare_cup) fare
  FROM rehearsal.bank_routes r JOIN public.pricing_rules b ON b.service_type <> 'auto_standard';

DO $t$
DECLARE
  n int; bad text; r record; v text;
  punta geography := rehearsal.pt(23.14555, -82.35868); morro geography := rehearsal.pt(23.15072, -82.35621);
  vedado geography := rehearsal.pt(23.13933, -82.38238);
BEGIN
  -- ── The ceiling ──
  SELECT count(*) FILTER (WHERE rehearsal.ask(service_type, p, q, fare) <> 'ok'), min(name || ' ' || service_type) FILTER (WHERE rehearsal.ask(service_type, p, q, fare) <> 'ok')
    INTO n, bad FROM rehearsal.honest;
  IF n = 0 THEN INSERT INTO rehearsal._t_fail VALUES ('C0 with the switch off the ceiling is the one before', 'every fare passed'); END IF;
  RAISE NOTICE 'refused with the switch off: % of %', n, (SELECT count(*) FROM rehearsal.honest);

  PERFORM rehearsal.flag(true);
  SELECT count(*), min(name || ' ' || service_type || ' ' || band || ' ' || fare) INTO n, bad
    FROM rehearsal.honest WHERE rehearsal.ask(service_type, p, q, fare) <> 'ok';
  IF n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('C1 honest fares between the banks are accepted', n || ' refused, ' || bad); END IF;
  -- Mapbox counts more minutes than OSRM: up to 7 % more on the four trips measured.
  SELECT count(*), min(name || ' ' || service_type || ' ' || band) INTO n, bad
    FROM rehearsal.honest WHERE rehearsal.ask(service_type, p, q, ceil(fare * 1.1 * 1.7), 'cargo', 1.7) <> 'ok';
  IF n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('C2 also as a delivery, 10 % dearer and in the rain', n || ' refused, ' || bad); END IF;
  SELECT count(*), min(name || ' ' || service_type || ' ' || band) INTO n, bad
    FROM rehearsal.honest WHERE band = '00:00' AND rehearsal.ask(service_type, p, q, fare * 2) <> 'fare_above_ceiling';
  IF n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('C3 twice the dearest honest fare is still refused', n || ' accepted, ' || bad); END IF;

  -- Whoever does not go round the bay keeps the ceiling, to the peso.
  FOR r IN SELECT * FROM (VALUES
      ('C4 a car', 'auto_standard', punta, morro), ('C5 comfort', 'auto_confort', morro, punta), ('C6 the old mensajeria', 'mensajeria', punta, morro),
      ('C7 a tricycle on one side', 'triciclo_basico', punta, vedado),
      ('C8 a motorbike on the other side', 'moto_standard', morro, rehearsal.pt(23.14198, -82.34456)),
      ('C9 a tricycle in another province', 'triciclo_basico', rehearsal.pt(20.02, -75.83), rehearsal.pt(20.03, -75.81))) x(name, svc, p, q)
  LOOP
    v := rehearsal.ask(r.svc, r.p, r.q, rehearsal.old_ceiling(r.svc, r.p, r.q)) || ' ' || rehearsal.ask(r.svc, r.p, r.q, rehearsal.old_ceiling(r.svc, r.p, r.q) + 1);
    IF v <> 'ok fare_above_ceiling' THEN INSERT INTO rehearsal._t_fail VALUES (r.name || ' keeps its ceiling', v); END IF;
  END LOOP;
  -- The line goes on out to sea: two points beside it, 200 m apart, are not worth a long trip.
  v := rehearsal.ask('triciclo_basico', rehearsal.pt(23.39, -82.358), rehearsal.pt(23.39, -82.356), 70000);
  IF v <> 'fare_above_ceiling' THEN INSERT INTO rehearsal._t_fail VALUES ('C11 two points at sea do not raise it without end', v); END IF;
  -- Points that are not a trip never break the insert.
  FOREACH v IN ARRAY ARRAY[
      rehearsal.ask('triciclo_basico', rehearsal.pt(23.144, -82.352), rehearsal.pt(23.144, -82.352), 1700),
      rehearsal.ask('triciclo_basico', punta, punta, 1700)] LOOP
    IF v <> 'ok' THEN INSERT INTO rehearsal._t_fail VALUES ('C12 the same point twice, on the line too', v); END IF;
  END LOOP;
  PERFORM rehearsal.flag(false);
  v := rehearsal.ask('moto_standard', punta, morro, rehearsal.old_ceiling('moto_standard', punta, morro) + 1);
  IF v <> 'fare_above_ceiling' THEN INSERT INTO rehearsal._t_fail VALUES ('C10 off again, the ceiling is back', v); END IF;

  -- ── Support changes the vehicle ──
  PERFORM rehearsal.flag(true);
  SELECT string_agg(x.name || ': ' || coalesce(x.got, 'accepted'), '; ') INTO bad FROM (
    SELECT 'a motorbike of the old app, at night to a tricycle' AS name, public._ride_service_change_error(rd, 'triciclo_basico', 21500) AS got, NULL::text AS want
    FROM (SELECT gen_random_uuid(), NULL::uuid, 'moto_standard', 'searching', 'cash', 'passenger', punta, morro, 2444, 1.0, NULL::uuid, false, NULL::timestamptz, 1) t(id, c, s, st, pm, md, p, q, f, su, ca, sch, sa, pc),
         LATERAL (SELECT ROW(t.id, t.c, t.s, t.st, t.pm, t.md, t.p, t.q, t.f, t.su, t.ca, t.sch, t.sa, t.pc)::public.rides AS rd) z
    UNION ALL
    SELECT 'one zero too many', public._ride_service_change_error(rd, 'triciclo_basico', 215000), 'fare_out_of_range'
    FROM (SELECT ROW(gen_random_uuid(), NULL, 'moto_standard', 'searching', 'cash', 'passenger', punta, morro, 2444, 1.0, NULL, false, NULL, 1)::public.rides AS rd) z
    UNION ALL
    SELECT 'to a car, as before', public._ride_service_change_error(rd, 'auto_standard', 5 * 2444 + 1), 'fare_out_of_range'
    FROM (SELECT ROW(gen_random_uuid(), NULL, 'moto_standard', 'searching', 'cash', 'passenger', punta, morro, 2444, 1.0, NULL, false, NULL, 1)::public.rides AS rd) z
  ) x WHERE x.got IS DISTINCT FROM x.want;
  IF bad IS NOT NULL THEN INSERT INTO rehearsal._t_fail VALUES ('S1 support changes the vehicle within a range', bad); END IF;
END
$t$;

-- ── The way round itself, and who may call it ──
DO $t$
DECLARE n int;
BEGIN
  IF to_regprocedure('public._vehicle_bay_detour_km(text, geography, geography)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('D1 the way round exists', NULL);
    RETURN;
  END IF;
  -- In a straight line by the head of the bay: never longer than the road, never under a quarter of it.
  EXECUTE $q$SELECT count(*) FROM rehearsal.honest
    WHERE coalesce(public._vehicle_bay_detour_km(service_type, p, q) * 1000 NOT BETWEEN m / 4.0 AND m, true)$q$ INTO n;
  IF n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('D2 it is under the road and not far under', n::text); END IF;
  IF has_function_privilege('authenticated', 'public._vehicle_bay_detour_km(text, geography, geography)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._vehicle_bay_detour_km(text, geography, geography)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('D3 the clients do not call it', NULL);
  END IF;
END
$t$;

-- ── Who changes a flag ──
TRUNCATE public.admin_actions;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false), set_config('rehearsal.role', 'super_admin', false);
INSERT INTO public.feature_flags (key, value) VALUES ('rehearsal_flag', false);
UPDATE public.feature_flags SET value = true WHERE key = 'rehearsal_flag';
UPDATE public.feature_flags SET description = 'only the text', value = true WHERE key = 'rehearsal_flag';
UPDATE public.feature_flags SET key = 'renamed_flag' WHERE key = 'rehearsal_flag';
-- A rider cannot: 0 rows and no line in the log.
SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false), set_config('rehearsal.role', '', false);
UPDATE public.feature_flags SET value = false WHERE key = 'renamed_flag';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
DELETE FROM public.feature_flags WHERE key = 'renamed_flag';
INSERT INTO rehearsal._t_fail
SELECT 'A1 each change of a flag says who and what', coalesce(got, 'nothing') FROM (
  SELECT string_agg(left(admin_id::text, 1) || ' ' || action || ' ' || target_type || ' ' || target_id || ' '
                    || coalesce(old_values ->> 'key' || '=', '') || coalesce(old_values ->> 'value', '-') || '>' || coalesce(new_values ->> 'value', '-'), ', ' ORDER BY created_at, action DESC) AS got
  FROM public.admin_actions) x
WHERE got IS DISTINCT FROM '1 insert_feature_flag feature_flag rehearsal_flag ->false, 1 update_feature_flag feature_flag rehearsal_flag false>true, 1 update_feature_flag feature_flag renamed_flag rehearsal_flag=true>true, 0 delete_feature_flag feature_flag renamed_flag true>-';
