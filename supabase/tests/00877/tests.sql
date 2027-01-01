-- Checks of 00877. What does not hold goes to rehearsal._t_fail.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.eq(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', coalesce(p_got, 'nobody'), coalesce(p_want, 'nobody'))
   WHERE p_got IS DISTINCT FROM p_want $$;

-- The three pickups: Havana, Matanzas (81 km away) and Santiago (760 km), and the sea south of Cuba.
CREATE FUNCTION rehearsal.at(p_place text) RETURNS geography LANGUAGE sql IMMUTABLE AS $$
  SELECT ST_SetSRID(CASE p_place WHEN 'habana' THEN ST_MakePoint(-82.36, 23.13) WHEN 'matanzas' THEN ST_MakePoint(-81.58, 23.04)
    WHEN 'santiago' THEN ST_MakePoint(-75.82, 20.02) WHEN 'sea' THEN ST_MakePoint(-82.36, 21.50) END, 4326)::geography $$;
-- p_km to the south of it.
CREATE FUNCTION rehearsal.away(p_place text, p_km numeric) RETURNS geography LANGUAGE sql STABLE AS $$
  SELECT ST_Project(rehearsal.at(p_place), p_km * 1000, pi())::geography $$;

CREATE FUNCTION rehearsal.driver(p_name text, p_at geography, p_province text DEFAULT NULL, p_type public.vehicle_type DEFAULT 'moto',
  p_cargo boolean DEFAULT false, p_test boolean DEFAULT false, p_seats integer DEFAULT 2, p_kg numeric DEFAULT 100) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_user uuid := gen_random_uuid(); v_dp uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.users VALUES (v_user, p_name, p_test);
  INSERT INTO public.driver_profiles (id, user_id, current_location, province) VALUES (v_dp, v_user, p_at, p_province);
  INSERT INTO public.vehicles (driver_id, type, accepts_cargo, capacity, max_cargo_weight_kg) VALUES (v_dp, p_type, p_cargo, p_seats, p_kg);
  RETURN v_dp;
END $$;

-- A ride somebody has been looking for since five minutes ago. Returns the passenger.
CREATE FUNCTION rehearsal.ride(p_place text, p_service text DEFAULT 'moto_standard', p_mode text DEFAULT 'passenger',
  p_people integer DEFAULT 1, p_test boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_user uuid := gen_random_uuid(); v_ride uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.users VALUES (v_user, 'rider', p_test);
  INSERT INTO public.rides (id, customer_id, service_type, ride_mode, pickup_location, passenger_count, created_at)
  VALUES (v_ride, v_user, p_service, p_mode, rehearsal.at(p_place), p_people, now() - interval '5 minutes');
  IF p_mode = 'cargo' OR p_service = 'mensajeria' THEN
    INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (v_ride, 10);
  END IF;
  RETURN v_user;
END $$;

CREATE FUNCTION rehearsal.radius(p_value jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.platform_config (key, value) VALUES ('reactivation_push_radius_km', p_value)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value $$;

CREATE FUNCTION rehearsal.clean() RETURNS void LANGUAGE sql AS $$
  TRUNCATE public.users, public.driver_profiles, public.vehicles, public.rides, public.delivery_details, public.user_blocks,
    public.driver_reactivation_pushes, public.test_http_calls $$;

-- One run of the reminder: the names of who got it, in order. It also has to return how many they are,
-- and to write down exactly them.
CREATE FUNCTION rehearsal.woken() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_count integer; v_from bigint; v_names text; v_pushed integer; v_bad integer;
BEGIN
  SELECT coalesce(max(id), 0) INTO v_from FROM public.test_http_calls;
  v_count := public.notify_offline_drivers_for_searching_rides();
  SELECT string_agg(u.full_name, ' ' ORDER BY u.full_name COLLATE "C"), count(*) INTO v_names, v_pushed
    FROM public.test_http_calls c CROSS JOIN LATERAL jsonb_array_elements_text(c.body -> 'user_ids') AS x(id)
    JOIN public.users u ON u.id = x.id::uuid WHERE c.id > v_from;
  PERFORM rehearsal.eq('W1 it returns how many it woke', v_count::text, v_pushed::text);
  SELECT count(*) INTO v_bad FROM public.driver_reactivation_pushes p JOIN public.driver_profiles dp ON dp.id = p.driver_profile_id
   WHERE p.last_pushed_at = now() AND NOT EXISTS (SELECT 1 FROM public.test_http_calls c WHERE c.body -> 'user_ids' ? dp.user_id::text);
  PERFORM rehearsal.eq('W2 nobody is counted without a reminder', v_bad::text, '0');
  RETURN v_names;
END $$;

-- Who is there in D1 to D4: by distance, without a position, and with a position that is not in the
-- province of the profile (the position decides).
CREATE FUNCTION rehearsal.cast_of_havana() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM rehearsal.clean();
  PERFORM rehearsal.driver('near05', rehearsal.away('habana', 5), 'la_habana');
  PERFORM rehearsal.driver('near29', rehearsal.away('habana', 29.9), 'la_habana');
  PERFORM rehearsal.driver('out31', rehearsal.away('habana', 30.1), 'la_habana');
  PERFORM rehearsal.driver('matanzas', rehearsal.at('matanzas'), 'matanzas');
  PERFORM rehearsal.driver('santiago', rehearsal.at('santiago'), 'santiago_de_cuba');
  PERFORM rehearsal.driver('moved-away', rehearsal.at('santiago'), 'la_habana');
  PERFORM rehearsal.driver('moved-here', rehearsal.away('habana', 0.2), 'santiago_de_cuba');
  PERFORM rehearsal.driver('none-habana', NULL, 'la_habana');
  PERFORM rehearsal.driver('none-matanzas', NULL, 'matanzas');
  PERFORM rehearsal.driver('none-null', NULL, NULL);
  PERFORM rehearsal.driver('none-empty', NULL, '');
  PERFORM rehearsal.driver('none-typo', NULL, 'Habana');
  PERFORM rehearsal.ride('habana');
END $$;

-- ── By distance, and without a position ─────────────────────
SELECT rehearsal.cast_of_havana();
SELECT rehearsal.eq('D1 one ride in Havana, with the radius as the migration leaves it', rehearsal.woken(),
  'moved-here near05 near29 none-empty none-habana none-null none-typo');
SELECT rehearsal.eq('D2 who was left out has nothing written down', (SELECT string_agg(u.full_name, ' ' ORDER BY u.full_name COLLATE "C")
  FROM public.driver_reactivation_pushes p JOIN public.driver_profiles dp ON dp.id = p.driver_profile_id JOIN public.users u ON u.id = dp.user_id),
  'moved-here near05 near29 none-empty none-habana none-null none-typo');
SELECT rehearsal.eq('D3 the push says what it said', (SELECT (body - 'user_ids')::text || ' ' || label FROM public.test_http_calls),
  jsonb_build_object('title', '🚕 Un pasajero está buscando moto', 'body', 'Conéctate en TriciGo para tomar el viaje.',
    'category', 'ride_matching', 'data', jsonb_build_object('reason', 'driver_reactivation'))::text || ' driver-reactivation-push');
SELECT rehearsal.radius('0');
SELECT rehearsal.eq('D4 with 0, the ones left out get it in the next run', rehearsal.woken(), 'matanzas moved-away none-matanzas out31 santiago');

-- ── What is saved in the panel ──────────────────────────────
DO $$
DECLARE
  everybody constant text := 'matanzas moved-away moved-here near05 near29 none-empty none-habana none-matanzas none-null none-typo out31 santiago';
  thirty    constant text := 'moved-here near05 near29 none-empty none-habana none-null none-typo';
  with_position constant text := 'matanzas moved-away moved-here near05 near29 none-empty none-habana none-null none-typo out31 santiago';
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('R1 0 is no limit, as before', '0'::jsonb, everybody),
    ('R2 0 saved as text', '"0"', everybody),
    ('R3 31 saved as text', '"31"', 'moved-here near05 near29 none-empty none-habana none-null none-typo out31'),
    ('R4 half a kilometre', '"0.5"', 'moved-here none-empty none-habana none-null none-typo'),
    ('R5 what is not a number counts as 30', '"many"', thirty),
    ('R6 an empty text counts as 30', '""', thirty),
    ('R7 a negative number is no limit', '-5', everybody),
    -- Any other number, however big, still asks for the province of who has no position.
    ('R8 a huge number reaches the whole country', '99999999999999', with_position),
    ('R9 NaN does not silence it', '"NaN"', with_position)) AS v(name, value, want)
  LOOP
    PERFORM rehearsal.cast_of_havana();
    PERFORM rehearsal.radius(r.value);
    PERFORM rehearsal.eq(r.name, rehearsal.woken(), r.want);
  END LOOP;
  PERFORM rehearsal.cast_of_havana();
  DELETE FROM public.platform_config WHERE key = 'reactivation_push_radius_km';
  PERFORM rehearsal.eq('R10 without the row, 30', rehearsal.woken(), thirty);
  PERFORM rehearsal.radius('30');
  PERFORM rehearsal.cast_of_havana();
  UPDATE public.platform_config SET value = 'false' WHERE key = 'reactivation_push_enabled';
  PERFORM rehearsal.eq('R11 the switch still turns it off', rehearsal.woken(), NULL);
  UPDATE public.platform_config SET value = 'true' WHERE key = 'reactivation_push_enabled';
END $$;

-- ── Two rides in two provinces ──────────────────────────────
SELECT rehearsal.cast_of_havana();
SELECT rehearsal.ride('santiago');
SELECT rehearsal.driver('none-santiago', NULL, 'santiago_de_cuba');
SELECT rehearsal.eq('P1 each one near a ride of his own', rehearsal.woken(),
  'moved-away moved-here near05 near29 none-empty none-habana none-null none-santiago none-typo santiago');
SELECT rehearsal.eq('P2 in one push', (SELECT count(*)::text FROM public.test_http_calls), '1');

-- It has to be the same ride: near one he cannot take, and able to take one that is far, is nobody.
DO $$
DECLARE v_rider uuid; v_driver uuid;
BEGIN
  PERFORM rehearsal.clean();
  v_driver := rehearsal.driver('blocked', rehearsal.away('habana', 1), 'la_habana');
  v_rider := rehearsal.ride('habana');
  PERFORM rehearsal.ride('santiago');
  INSERT INTO public.user_blocks SELECT v_rider, user_id FROM public.driver_profiles WHERE id = v_driver;
  PERFORM rehearsal.eq('P3 the near passenger blocked him', rehearsal.woken(), NULL);

  PERFORM rehearsal.clean();
  PERFORM rehearsal.driver('two-seats', rehearsal.away('habana', 1), 'la_habana', 'auto', p_seats => 2);
  PERFORM rehearsal.driver('four-seats', rehearsal.away('habana', 1), 'la_habana', 'auto', p_seats => 4);
  PERFORM rehearsal.ride('habana', 'auto_standard', p_people => 4);
  PERFORM rehearsal.ride('santiago', 'auto_standard');
  PERFORM rehearsal.eq('P4 the near ride does not fit in his car', rehearsal.woken(), 'four-seats');
END $$;

-- A pickup outside every province, as in the sea: its province is not known.
SELECT rehearsal.cast_of_havana();
DELETE FROM public.rides;
SELECT rehearsal.ride('sea');
SELECT rehearsal.eq('P5 a pickup in no province wakes who has no position, as before', rehearsal.woken(),
  'none-empty none-habana none-matanzas none-null none-typo');

-- ── Deliveries ──────────────────────────────────────────────
DO $$
BEGIN
  PERFORM rehearsal.clean();
  PERFORM rehearsal.driver('near-cargo', rehearsal.away('habana', 5), 'la_habana', p_cargo => true);
  PERFORM rehearsal.driver('near-light', rehearsal.away('habana', 5), 'la_habana', p_cargo => true, p_kg => 5);
  PERFORM rehearsal.driver('near-no-cargo', rehearsal.away('habana', 5), 'la_habana');
  PERFORM rehearsal.driver('far-cargo', rehearsal.at('santiago'), 'santiago_de_cuba', p_cargo => true);
  PERFORM rehearsal.driver('none-far-cargo', NULL, 'santiago_de_cuba', p_cargo => true);
  PERFORM rehearsal.ride('habana', p_mode => 'cargo');
  PERFORM rehearsal.eq('C1 a delivery by moto', rehearsal.woken(), 'near-cargo');
  PERFORM rehearsal.eq('C2 with its own text', (SELECT body ->> 'title' FROM public.test_http_calls), '📦 Un envío está buscando moto');

  DELETE FROM public.rides; DELETE FROM public.driver_reactivation_pushes; DELETE FROM public.test_http_calls;
  PERFORM rehearsal.ride('santiago', p_mode => 'cargo');
  PERFORM rehearsal.ride('habana');
  PERFORM rehearsal.eq('C3 a delivery in Santiago and a passenger in Havana', rehearsal.woken(),
    'far-cargo near-cargo near-light near-no-cargo none-far-cargo');
  PERFORM rehearsal.eq('C4 each one reads about the ride near him', (SELECT string_agg((body ->> 'title') || ' ' || jsonb_array_length(body -> 'user_ids'), ', ' ORDER BY id)
    FROM public.test_http_calls), '📦 Un envío está buscando moto 2, 🚕 Un pasajero está buscando moto 3');

  DELETE FROM public.rides; DELETE FROM public.driver_reactivation_pushes;
  PERFORM rehearsal.ride('habana', 'mensajeria');
  PERFORM rehearsal.eq('C5 the old mensajeria', rehearsal.woken(), 'near-cargo');
END $$;

-- ── A ride for later ────────────────────────────────────────
SELECT rehearsal.cast_of_havana();
UPDATE public.rides SET is_scheduled = true, scheduled_at = now() + interval '3 hours';
SELECT rehearsal.eq('S1 it still waits for its time', rehearsal.woken(), NULL);
UPDATE public.rides SET scheduled_notified = true, search_started_at = now() - interval '5 minutes', scheduled_at = now() + interval '15 minutes';
SELECT rehearsal.eq('S2 its search is open', rehearsal.woken(), 'moved-here near05 near29 none-empty none-habana none-null none-typo');

-- ── Test accounts ───────────────────────────────────────────
DO $$
BEGIN
  PERFORM rehearsal.clean();
  PERFORM rehearsal.driver('real', rehearsal.away('habana', 1), 'la_habana');
  PERFORM rehearsal.driver('test-near', rehearsal.away('habana', 1), 'la_habana', p_test => true);
  PERFORM rehearsal.driver('test-far', rehearsal.at('santiago'), 'santiago_de_cuba', p_test => true);
  PERFORM rehearsal.ride('habana', p_test => true);
  PERFORM rehearsal.eq('T1 a test ride wakes the near test driver', rehearsal.woken(), 'test-near');
  DELETE FROM public.rides; DELETE FROM public.driver_reactivation_pushes;
  PERFORM rehearsal.ride('habana');
  PERFORM rehearsal.eq('T2 and a real one, the real driver', rehearsal.woken(), 'real');
END $$;

-- ── The daily cap, the rest and the streak of who is left out ─
DO $$
DECLARE
  v_far uuid; v_today date := (now() AT TIME ZONE 'America/Havana')::date;
  row_of constant text := 'SELECT concat_ws('' '', push_day = $2, pushes_today, ignored_streak, last_pushed_at = now()) FROM public.driver_reactivation_pushes WHERE driver_profile_id = $1';
  v_row text;
BEGIN
  PERFORM rehearsal.clean();
  v_far := rehearsal.driver('far', rehearsal.at('santiago'), 'santiago_de_cuba');
  INSERT INTO public.driver_reactivation_pushes VALUES (v_far, now() - interval '2 hours', v_today, 1, 3);
  PERFORM rehearsal.ride('habana');
  PERFORM rehearsal.eq('L1 a ride in Havana is not for him', rehearsal.woken(), NULL);
  EXECUTE row_of INTO v_row USING v_far, v_today;
  PERFORM rehearsal.eq('L2 and it costs him nothing', v_row, 't 1 3 f');
  PERFORM rehearsal.ride('santiago');
  PERFORM rehearsal.eq('L3 so the one near him still reaches him', rehearsal.woken(), 'far');
  EXECUTE row_of INTO v_row USING v_far, v_today;
  PERFORM rehearsal.eq('L4 and that one counts', v_row, 't 2 4 t');
  UPDATE public.driver_reactivation_pushes SET last_pushed_at = now() - interval '2 hours';
  PERFORM rehearsal.eq('L5 two a day, as before', rehearsal.woken(), NULL);
END $$;

-- ── What the migration leaves ───────────────────────────────
SELECT rehearsal.eq('G1 ' || r || ' cannot execute ' || f, coalesce(has_function_privilege(r, to_regprocedure(f), 'EXECUTE')::text, 'missing'), 'false')
  FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['public.notify_offline_drivers_for_searching_rides()', 'public._province_iso_from_value(text)']) f;
SELECT rehearsal.eq('G2 service_role can execute ' || f, coalesce(has_function_privilege('service_role', to_regprocedure(f), 'EXECUTE')::text, 'missing'), 'true')
  FROM unnest(ARRAY['public.notify_offline_drivers_for_searching_rides()', 'public._province_iso_from_value(text)']) f;
SELECT rehearsal.eq('G3 the body it leaves', (SELECT concat_ws(' ', md5(prosrc), prosecdef, proconfig[1], pg_get_userbyid(proowner)) FROM pg_proc
  WHERE proname = 'notify_offline_drivers_for_searching_rides'), '85ecf9662a689073ca020e3530eb9395 t search_path=public, pg_catalog postgres');
