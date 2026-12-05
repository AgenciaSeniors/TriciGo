-- Checks of the rehearsal of migration 00725 (zone fare minimums, TG-36 part B). Each check runs in
-- its own block; a check that does not hold, or that raises, inserts a row into rehearsal._t_fail.
-- Without the migration every check fails except Z7 and Z15 (rides the migration must not change).
SET client_min_messages = warning;

-- Points (lng, lat). The airport circles: Terminal 3 400 m, Terminal 2 150 m, Terminal 1 200 m.
CREATE FUNCTION rehearsal.pt(p_lng float8, p_lat float8) RETURNS geometry LANGUAGE sql IMMUTABLE AS
$$ SELECT ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326) $$;
CREATE FUNCTION rehearsal.t3() RETURNS geometry LANGUAGE sql IMMUTABLE AS $$ SELECT rehearsal.pt(-82.4070, 22.9972) $$;
CREATE FUNCTION rehearsal.t1() RETURNS geometry LANGUAGE sql IMMUTABLE AS $$ SELECT rehearsal.pt(-82.3928, 22.9962) $$;
CREATE FUNCTION rehearsal.t2() RETURNS geometry LANGUAGE sql IMMUTABLE AS $$ SELECT rehearsal.pt(-82.3962, 23.0019) $$;
-- 500 m north of Terminal 3, outside every circle.
CREATE FUNCTION rehearsal.near_t3() RETURNS geometry LANGUAGE sql IMMUTABLE AS $$ SELECT rehearsal.pt(-82.4070, 23.0017) $$;
CREATE FUNCTION rehearsal.vedado() RETURNS geometry LANGUAGE sql IMMUTABLE AS $$ SELECT rehearsal.pt(-82.3964, 23.1375) $$;
CREATE FUNCTION rehearsal.capitolio() RETURNS geometry LANGUAGE sql IMMUTABLE AS $$ SELECT rehearsal.pt(-82.3599, 23.1352) $$;
GRANT USAGE ON SCHEMA rehearsal TO PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

CREATE TABLE rehearsal.rides_made (tag text PRIMARY KEY, ride_id uuid);
GRANT ALL ON rehearsal.rides_made TO PUBLIC;

-- A client (authenticated, not an admin unless p_app_role says so) inserts a ride. Returns 'ok' or
-- 'error:<DETAIL or message>'. A successful ride is kept under p_tag.
CREATE FUNCTION rehearsal.client_insert(p_tag text, p_app_role text, p_service text, p_mode text,
                                         p_from geometry, p_to geometry, p_fare int) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_id  uuid;
  v_res text;
  v_det text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000725', true);
  PERFORM set_config('rehearsal.role', coalesce(p_app_role, ''), true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    INSERT INTO public.rides (customer_id, service_type, ride_mode, pickup_location, dropoff_location,
                              estimated_fare_cup, estimated_fare_trc)
    VALUES ('aaaaaaaa-0000-4000-8000-000000000725', p_service, p_mode, p_from::geography, p_to::geography,
            p_fare, p_fare)
    RETURNING id INTO v_id;
    v_res := 'ok';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_det = PG_EXCEPTION_DETAIL;
    v_res := 'error:' || coalesce(nullif(v_det, ''), SQLERRM);
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('rehearsal.role', '', true);
  IF v_id IS NOT NULL AND p_tag IS NOT NULL THEN
    INSERT INTO rehearsal.rides_made VALUES (p_tag, v_id);
  END IF;
  RETURN v_res;
END
$$;

CREATE FUNCTION rehearsal.set_floor(p_on boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.platform_config (key, value) VALUES ('zone_fare_floor_enforced', to_jsonb(p_on::text))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
$$;

CREATE FUNCTION rehearsal.fail(p_name text, p_detail text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail)
$$;

-- Z1: the RPC, as anon, from Terminal 3 to Vedado gives the two airport minimums.
DO $z1$
DECLARE v text;
BEGIN
  PERFORM set_config('role', 'anon', true);
  SELECT string_agg(service_type || '=' || min_fare_cup || '@' || zone_name, ', ' ORDER BY service_type) INTO v
  FROM public.get_zone_fare_minimums(22.9972, -82.4070, 23.1375, -82.3964);
  PERFORM set_config('role', 'none', true);
  IF v IS DISTINCT FROM 'auto_confort=29400@Aeropuerto José Martí, auto_standard=24500@Aeropuerto José Martí' THEN
    PERFORM rehearsal.fail('Z1 RPC as anon, Terminal 3 to Vedado', coalesce(v, 'nothing'));
  END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z1 RPC as anon, Terminal 3 to Vedado', SQLERRM);
END
$z1$;

-- Z2 / Z3: both ends inside the airport, or neither: no minimum.
DO $z2$
DECLARE v_in int; v_out int; v_any int;
BEGIN
  SELECT count(*) INTO v_in FROM public.get_zone_fare_minimums(22.9972, -82.4070, 22.9962, -82.3928);
  SELECT count(*) INTO v_out FROM public.get_zone_fare_minimums(23.1352, -82.3599, 23.1375, -82.3964);
  SELECT count(*) INTO v_any FROM public.get_zone_fare_minimums(23.1375, -82.3964, 22.9962, -82.3928);
  IF v_in <> 0 THEN PERFORM rehearsal.fail('Z2 Terminal 3 to Terminal 1 has no minimum', v_in || ' rows'); END IF;
  IF v_out <> 0 THEN PERFORM rehearsal.fail('Z3 Capitolio to Vedado has no minimum', v_out || ' rows'); END IF;
  IF v_any <> 2 THEN PERFORM rehearsal.fail('Z2 Vedado to Terminal 1 (dropoff inside) has both minimums', v_any || ' rows'); END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z2/Z3 inside-inside and outside-outside', SQLERRM);
END
$z2$;

-- Z4: a delivery never gets the minimum.
DO $z4$
DECLARE v int;
BEGIN
  SELECT count(*) INTO v FROM public._zone_fare_minimum('auto_standard', 'cargo',
    rehearsal.t3()::geography, rehearsal.vedado()::geography);
  IF v <> 0 THEN PERFORM rehearsal.fail('Z4 a delivery has no minimum', v || ' rows'); END IF;
  SELECT count(*) INTO v FROM public._zone_fare_minimum('triciclo_basico', 'passenger',
    rehearsal.t3()::geography, rehearsal.vedado()::geography);
  IF v <> 0 THEN PERFORM rehearsal.fail('Z4 triciclo has no minimum', v || ' rows'); END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z4 delivery and triciclo', SQLERRM);
END
$z4$;

-- Z5: Playas del Este exists, off, without minimums; the airport is on with two.
DO $z5$
DECLARE v_pe_active boolean; v_pe_rows int; v_ap_active boolean; v_ap_rows int;
BEGIN
  SELECT z.is_active, (SELECT count(*) FROM public.zone_fare_minimums m WHERE m.zone_id = z.id)
    INTO v_pe_active, v_pe_rows FROM public.zones z WHERE z.id = 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0726';
  SELECT z.is_active, (SELECT count(*) FROM public.zone_fare_minimums m WHERE m.zone_id = z.id AND m.is_active)
    INTO v_ap_active, v_ap_rows FROM public.zones z WHERE z.id = 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725';
  IF v_pe_active IS DISTINCT FROM false OR v_pe_rows IS DISTINCT FROM 0 THEN
    PERFORM rehearsal.fail('Z5 Playas del Este off and empty', coalesce(v_pe_active::text, 'missing') || '/' || coalesce(v_pe_rows::text, '-'));
  END IF;
  IF v_ap_active IS DISTINCT FROM true OR v_ap_rows IS DISTINCT FROM 2 THEN
    PERFORM rehearsal.fail('Z5 airport on with two minimums', coalesce(v_ap_active::text, 'missing') || '/' || coalesce(v_ap_rows::text, '-'));
  END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z5 the zones', SQLERRM);
END
$z5$;

-- Z6: a client's Auto from Terminal 3 to 500 m away, at the minimum, passes the ceiling (19,980
-- before the migration).
DO $z6$
DECLARE v text;
BEGIN
  v := rehearsal.client_insert('z6', NULL, 'auto_standard', 'passenger', rehearsal.t3(), rehearsal.near_t3(), 24500);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z6 short airport Auto at 24500 passes the ceiling', v); END IF;
  v := rehearsal.client_insert(NULL, NULL, 'auto_confort', 'passenger', rehearsal.near_t3(), rehearsal.t3(), 29400);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z6 short airport Confort at 29400 passes the ceiling', v); END IF;
END
$z6$;

-- Z7: switch off (the default): a client may still declare less than the minimum.
DO $z7$
DECLARE v text;
BEGIN
  v := rehearsal.client_insert('z7', NULL, 'auto_standard', 'passenger', rehearsal.t3(), rehearsal.vedado(), 20000);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z7 switch off accepts 20000', v); END IF;
END
$z7$;

-- Z8: switch on: under the minimum is rejected with zone_fare_minimum; at the minimum passes; an
-- admin is not checked.
DO $z8$
DECLARE v text;
BEGIN
  PERFORM rehearsal.set_floor(true);
  v := rehearsal.client_insert(NULL, NULL, 'auto_standard', 'passenger', rehearsal.t3(), rehearsal.vedado(), 24499);
  IF v <> 'error:zone_fare_minimum' THEN PERFORM rehearsal.fail('Z8 switch on rejects 24499', v); END IF;
  v := rehearsal.client_insert(NULL, NULL, 'auto_standard', 'passenger', rehearsal.vedado(), rehearsal.t3(), 24500);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z8 switch on accepts 24500', v); END IF;
  v := rehearsal.client_insert(NULL, 'admin', 'auto_standard', 'passenger', rehearsal.t3(), rehearsal.vedado(), 20000);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z8 an admin at 20000 passes', v); END IF;
  v := rehearsal.client_insert(NULL, NULL, 'auto_standard', 'cargo', rehearsal.t3(), rehearsal.vedado(), 20000);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z8 a delivery at 20000 passes', v); END IF;
  PERFORM rehearsal.set_floor(false);
END
$z8$;

-- Z9: the snapshot records the zone minimum of the route; a triciclo ride records none.
DO $z9$
DECLARE v_auto jsonb; v_tri jsonb; v text;
BEGIN
  v := rehearsal.client_insert('z9_tri', NULL, 'triciclo_basico', 'passenger', rehearsal.t3(), rehearsal.vedado(), 5000);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z9 triciclo ride inserted', v); END IF;
  SELECT to_jsonb(s) INTO v_auto FROM public.ride_pricing_snapshots s
    JOIN rehearsal.rides_made m ON m.ride_id = s.ride_id WHERE m.tag = 'z7' AND s.snapshot_type = 'estimate';
  SELECT to_jsonb(s) INTO v_tri FROM public.ride_pricing_snapshots s
    JOIN rehearsal.rides_made m ON m.ride_id = s.ride_id WHERE m.tag = 'z9_tri' AND s.snapshot_type = 'estimate';
  IF v_auto IS NULL OR v_auto ->> 'zone_min_fare' IS DISTINCT FROM '24500'
     OR v_auto ->> 'pricing_zone_id' IS DISTINCT FROM 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725'
     OR v_auto ->> 'total' IS DISTINCT FROM '20000' THEN
    PERFORM rehearsal.fail('Z9 Auto snapshot records the airport minimum',
      coalesce(v_auto ->> 'zone_min_fare', 'none') || '/' || coalesce(v_auto ->> 'pricing_zone_id', 'none') || '/' || coalesce(v_auto ->> 'total', 'none'));
  END IF;
  IF v_tri IS NULL OR NOT (v_tri ? 'zone_min_fare') OR v_tri ->> 'zone_min_fare' IS NOT NULL OR v_tri ->> 'pricing_zone_id' IS NOT NULL THEN
    PERFORM rehearsal.fail('Z9 triciclo snapshot has no zone', coalesce(v_tri::text, 'no snapshot'));
  END IF;
END
$z9$;

-- Z10: support's service change from a moto request at the airport (4000) to Auto at 24500 is
-- allowed (fare_out_of_range before); with the switch on, 20000 is fare_below_minimum.
DO $z10$
DECLARE r public.rides; v text;
BEGIN
  INSERT INTO public.rides (customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup, estimated_fare_trc)
  VALUES ('bbbbbbbb-0000-4000-8000-000000000725', 'moto_standard', rehearsal.t3()::geography, rehearsal.vedado()::geography, 4000, 4000)
  RETURNING * INTO r;
  v := public._ride_service_change_error(r, 'auto_standard', 24500);
  IF v IS NOT NULL THEN PERFORM rehearsal.fail('Z10 moto to Auto at the airport minimum', v); END IF;
  v := public._ride_service_change_error(r, 'auto_standard', 20000);
  IF v IS NOT NULL THEN PERFORM rehearsal.fail('Z10 switch off: Auto at 20000 accepted', v); END IF;
  PERFORM rehearsal.set_floor(true);
  v := public._ride_service_change_error(r, 'auto_standard', 20000);
  IF v IS DISTINCT FROM 'fare_below_minimum' THEN PERFORM rehearsal.fail('Z10 switch on: Auto at 20000 is fare_below_minimum', coalesce(v, 'NULL')); END IF;
  PERFORM rehearsal.set_floor(false);
  v := public._ride_service_change_error(r, 'auto_standard', 130000);
  IF v IS DISTINCT FROM 'fare_out_of_range' THEN PERFORM rehearsal.fail('Z10 the range still bites', coalesce(v, 'NULL')); END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z10 service change', SQLERRM);
END
$z10$;

-- Z11: the minimums follow the dollar through the FX recompute.
DO $z11$
DECLARE v text;
BEGIN
  UPDATE public.exchange_rates SET usd_cup_rate = 1000 WHERE is_current;
  PERFORM public.recompute_cup_from_usd_prices();
  SELECT string_agg(service_type || '=' || min_fare_cup, ', ' ORDER BY service_type) INTO v FROM public.zone_fare_minimums;
  UPDATE public.exchange_rates SET usd_cup_rate = 980 WHERE is_current;
  PERFORM public.recompute_cup_from_usd_prices();
  IF v IS DISTINCT FROM 'auto_confort=30000, auto_standard=25000' THEN
    PERFORM rehearsal.fail('Z11 recompute at 1000 CUP per dollar', coalesce(v, 'nothing'));
  END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z11 recompute', SQLERRM);
END
$z11$;

-- Z12: a pricing rule with a zone is rejected (the apps would apply it citywide).
DO $z12$
BEGIN
  BEGIN
    INSERT INTO public.pricing_rules (zone_id, service_type, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup)
    VALUES ('570d9508-f04a-4695-a878-2ecbdd4dfa4b', 'auto_standard', 1, 1, 0, 1);
    PERFORM rehearsal.fail('Z12 a pricing rule with a zone is rejected', 'inserted');
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  DELETE FROM public.pricing_rules WHERE zone_id IS NOT NULL;
END
$z12$;

-- Z13: grants and RLS.
DO $z13$
DECLARE v_err text;
BEGIN
  IF to_regprocedure('public._zone_fare_minimum(text, text, geography, geography)') IS NULL
     OR to_regprocedure('public._zone_fare_floor_enforced()') IS NULL
     OR to_regprocedure('public.get_zone_fare_minimums(double precision, double precision, double precision, double precision)') IS NULL
     OR to_regclass('public.zone_fare_minimums') IS NULL THEN
    PERFORM rehearsal.fail('Z13 the new objects exist', NULL);
    RETURN;
  END IF;
  IF has_function_privilege('anon', 'public._zone_fare_minimum(text, text, geography, geography)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._zone_fare_minimum(text, text, geography, geography)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._zone_fare_floor_enforced()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._zone_fare_floor_enforced()', 'EXECUTE') THEN
    PERFORM rehearsal.fail('Z13 the helpers are not callable by clients', NULL);
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_zone_fare_minimums(double precision, double precision, double precision, double precision)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_zone_fare_minimums(double precision, double precision, double precision, double precision)', 'EXECUTE') THEN
    PERFORM rehearsal.fail('Z13 anon and authenticated can call the RPC', NULL);
  END IF;
  IF has_table_privilege('anon', 'public.zone_fare_minimums', 'SELECT') THEN
    PERFORM rehearsal.fail('Z13 anon cannot read zone_fare_minimums', NULL);
  END IF;
  IF NOT has_table_privilege('service_role', 'public.zone_fare_minimums', 'SELECT,INSERT,UPDATE,DELETE') THEN
    PERFORM rehearsal.fail('Z13 service_role has every grant', NULL);
  END IF;
  -- An authenticated non-super-admin cannot add a minimum; a plain admin can read them.
  PERFORM set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000725', true);
  PERFORM set_config('rehearsal.role', 'admin', true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    INSERT INTO public.zone_fare_minimums (zone_id, service_type, min_fare_usd)
    VALUES ('570d9508-f04a-4695-a878-2ecbdd4dfa4b', 'auto_standard', 1);
    v_err := 'inserted';
  EXCEPTION WHEN insufficient_privilege THEN v_err := NULL;
  END;
  IF (SELECT count(*) FROM public.zone_fare_minimums) <> 2 THEN v_err := coalesce(v_err, 'admin reads ' || (SELECT count(*) FROM public.zone_fare_minimums) || ' rows'); END IF;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('rehearsal.role', '', true);
  IF v_err IS NOT NULL THEN PERFORM rehearsal.fail('Z13 only a super admin writes, an admin reads', v_err); END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z13 grants', SQLERRM);
END
$z13$;

-- Z14: the airport covers the three terminals and leaves out the nearest lodging (Hospedaje MIGABY,
-- next to Terminal 2) and a barbershop 260 m east of Terminal 1; the column takes MultiPolygons.
DO $z14$
DECLARE v_b geography; v_type text;
BEGIN
  SELECT format_type(atttypid, atttypmod) INTO v_type FROM pg_attribute
  WHERE attrelid = 'public.zones'::regclass AND attname = 'boundary';
  IF v_type <> 'geography(MultiPolygon,4326)' THEN PERFORM rehearsal.fail('Z14 zones.boundary is a MultiPolygon', v_type); END IF;
  SELECT boundary INTO v_b FROM public.zones WHERE id = 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725';
  IF v_b IS NULL THEN PERFORM rehearsal.fail('Z14 the airport zone exists', NULL); RETURN; END IF;
  IF NOT (ST_Covers(v_b, rehearsal.t3()::geography) AND ST_Covers(v_b, rehearsal.t2()::geography) AND ST_Covers(v_b, rehearsal.t1()::geography)) THEN
    PERFORM rehearsal.fail('Z14 the airport covers the three terminals', NULL);
  END IF;
  IF ST_Covers(v_b, rehearsal.pt(-82.39467, 23.00330)::geography) OR ST_Covers(v_b, rehearsal.pt(-82.3903, 22.9961)::geography) THEN
    PERFORM rehearsal.fail('Z14 the neighbours stay out', NULL);
  END IF;
  IF (SELECT count(*) FROM public.zones) <> 6
     OR (SELECT round(ST_Area(boundary)) FROM public.zones WHERE name = 'Vedado') IS DISTINCT FROM
        round(ST_Area(ST_GeomFromText('POLYGON((-82.42 23.12,-82.38 23.12,-82.38 23.14,-82.42 23.14,-82.42 23.12))', 4326)::geography)) THEN
    PERFORM rehearsal.fail('Z14 the four old zones survive the type change', NULL);
  END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM rehearsal.fail('Z14 geometry', SQLERRM);
END
$z14$;

-- Z15: an ordinary ride is unchanged: a client's triciclo Capitolio to Vedado at its fare passes and
-- its snapshot has no zone.
DO $z15$
DECLARE v text; v_snap jsonb;
BEGIN
  v := rehearsal.client_insert('z15', NULL, 'triciclo_basico', 'passenger', rehearsal.capitolio(), rehearsal.vedado(), 3000);
  IF v <> 'ok' THEN PERFORM rehearsal.fail('Z15 an ordinary triciclo ride passes', v); RETURN; END IF;
  SELECT to_jsonb(s) INTO v_snap FROM public.ride_pricing_snapshots s JOIN rehearsal.rides_made m ON m.ride_id = s.ride_id WHERE m.tag = 'z15';
  IF v_snap IS NULL OR v_snap ->> 'zone_min_fare' IS NOT NULL OR v_snap ->> 'total' <> '3000' THEN
    PERFORM rehearsal.fail('Z15 its snapshot is the declared fare, no zone', coalesce(v_snap::text, 'no snapshot'));
  END IF;
END
$z15$;
