-- Tests of 00781. Each failure is a row of rehearsal._t_fail.
SET client_min_messages = warning;
CREATE FUNCTION pg_temp.ok(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail); END IF;
END $$;
-- Runs SQL that returns one value; an error comes back as its DETAIL, or 'SQLSTATE message'.
CREATE FUNCTION pg_temp.try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; d text;
BEGIN
  EXECUTE p_sql INTO v;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL;
  RETURN COALESCE(NULLIF(d, ''), SQLSTATE || ' ' || SQLERRM);
END $$;
CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.q(n int) RETURNS text LANGUAGE sql AS $$ SELECT quote_literal(pg_temp.u(n)) $$;
CREATE FUNCTION pg_temp.login(n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', CASE WHEN n = 0 THEN '' ELSE pg_temp.u(n)::text END, false);
END $$;
CREATE FUNCTION pg_temp.here() RETURNS geography LANGUAGE sql AS $$ SELECT ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography $$;

-- Driver n is the user n, with the profile 100 + n and the vehicle 200 + n. 90 rider, 91 operator.
INSERT INTO public.users (id, full_name, role) SELECT pg_temp.u(n), 'Conductor ' || n, 'driver' FROM generate_series(1, 9) n;
INSERT INTO public.users (id, role) VALUES (pg_temp.u(90), 'customer'), (pg_temp.u(91), 'operator');
INSERT INTO public.driver_profiles (id, user_id, current_location) SELECT pg_temp.u(100 + n), pg_temp.u(n), pg_temp.here() FROM generate_series(1, 9) n;
INSERT INTO public.vehicles (id, driver_id, type, accepts_cargo, max_cargo_weight_kg, accepted_cargo_categories)
SELECT pg_temp.u(200 + n), pg_temp.u(100 + n), t::vehicle_type, c, 30, ARRAY['comida', 'documentos'] FROM (VALUES
  (1, 'moto', true), (2, 'moto', false), (4, 'moto', true), (5, 'triciclo', true), (6, 'moto', true), (7, 'moto', true)) x(n, t, c);
INSERT INTO public.moto_deportiva_pilots VALUES (pg_temp.u(104));

CREATE FUNCTION pg_temp.ride(n int, p_mode text DEFAULT 'passenger', p_type text DEFAULT 'moto_standard') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.rides (id, customer_id, ride_mode, service_type, pickup_location)
  VALUES (pg_temp.u(n), pg_temp.u(90), p_mode, p_type, pg_temp.here()) RETURNING id $$;
CREATE FUNCTION pg_temp.found(p_driver int, p_type text, p_delivery boolean) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.find_best_drivers(23.13, -82.36, p_type, 0, 0, p_delivery) f WHERE f.id = pg_temp.u(100 + p_driver)) $$;
CREATE FUNCTION pg_temp.mode(p_driver int, p_on boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM pg_temp.login(p_driver);
  v := pg_temp.try(format('SELECT public.set_my_cargo_only(%L)', p_on));
  PERFORM pg_temp.login(0);
  RETURN CASE WHEN v LIKE '{%' THEN v::jsonb ELSE jsonb_build_object('raised', v) END;
END $$;

-- ── The mode ──
SELECT pg_temp.ok('M0 a moto with cargo gets rides and deliveries',
  pg_temp.found(1, 'moto_standard', false) AND pg_temp.found(1, 'moto_standard', true));
SELECT pg_temp.ride(301), pg_temp.ride(302, 'cargo'), pg_temp.ride(303);
INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at) VALUES
  (pg_temp.u(301), pg_temp.u(101), now() + interval '1 hour'), (pg_temp.u(302), pg_temp.u(101), now() + interval '1 hour'),
  (pg_temp.u(303), pg_temp.u(101), now() - interval '1 second');
SELECT pg_temp.ok('M1 turning it on answers what it withdrew', r->>'success' = 'true' AND r->>'withdrawn' = '1', r::text) FROM pg_temp.mode(1, true) r;
SELECT pg_temp.ok('M2 the live passenger offer is gone; the delivery and the one past its time stay', s = 'expired,pending,pending', s)
  FROM (SELECT string_agg(status, ',' ORDER BY ride_id::text COLLATE "C") s FROM public.ride_offers WHERE driver_profile_id = pg_temp.u(101)) x;
SELECT pg_temp.ok('M3 the withdrawn offer is not counted', total_rides_offered = 2, total_rides_offered::text)
  FROM public.driver_profiles WHERE id = pg_temp.u(101);
SELECT pg_temp.ok('M4 only deliveries now', NOT pg_temp.found(1, 'moto_standard', false) AND pg_temp.found(1, 'moto_standard', true));
UPDATE public.ride_offers SET status = 'accepted' WHERE ride_id = pg_temp.u(302);
SELECT pg_temp.ok('M5 the acceptance rate leaves the withdrawn one out (1 of 2)', acceptance_rate = 50, acceptance_rate::text)
  FROM public.driver_profiles WHERE id = pg_temp.u(101);
SELECT pg_temp.ok('M6 back to both', r->>'success' = 'true', r::text) FROM pg_temp.mode(1, false) r;
SELECT pg_temp.ok('M6b and rides come again', pg_temp.found(1, 'moto_standard', false));
UPDATE public.ride_offers SET status = 'pending', expires_at = now() + interval '1 hour' WHERE ride_id = pg_temp.u(301);
SELECT pg_temp.ok('M7 a withdrawn offer sent again counts again', total_rides_offered = 3
  AND (SELECT to_jsonb(o)->>'withdrawn_at' IS NULL FROM public.ride_offers o WHERE ride_id = pg_temp.u(301)), total_rides_offered::text)
  FROM public.driver_profiles WHERE id = pg_temp.u(101);
SELECT pg_temp.ok('M8 without cargo it refuses', r->>'error' = 'cargo_only_requires_cargo', r::text) FROM pg_temp.mode(2, true) r;
SELECT pg_temp.ok('M9 a rider is not a driver', r->>'error' = 'not_a_driver', r::text) FROM pg_temp.mode(90, true) r;

-- ── Not written directly ──
SELECT pg_temp.login(1);
SET ROLE authenticated;
SELECT pg_temp.ok('W1 his own profile', v = 'cargo_only_via_rpc', v)
  FROM pg_temp.try(format('UPDATE public.driver_profiles SET cargo_only = true WHERE id = %s RETURNING 1', pg_temp.q(101))) v;
SELECT pg_temp.ok('W2 the vehicle chosen at sign-up is his to write', v = 'bicicleta', v)
  FROM pg_temp.try(format('UPDATE public.driver_profiles SET signup_vehicle_type = ''bicicleta'' WHERE id = %s RETURNING signup_vehicle_type', pg_temp.q(101))) v;
RESET ROLE;
SELECT pg_temp.login(0);

-- ── A race that dispatch lost: the offer or the ride lands after the mode is on ──
SELECT pg_temp.mode(1, true);
SELECT pg_temp.ride(310), pg_temp.ride(311, 'cargo');
DELETE FROM public.test_http_calls;
INSERT INTO public.ride_offers (ride_id, driver_profile_id) VALUES (pg_temp.u(310), pg_temp.u(101)), (pg_temp.u(311), pg_temp.u(101));
SELECT pg_temp.ok('L1 the passenger offer is taken back and the delivery lives', s = 'expired,pending', s)
  FROM (SELECT string_agg(status, ',' ORDER BY ride_id::text COLLATE "C") s FROM public.ride_offers WHERE ride_id IN (pg_temp.u(310), pg_temp.u(311))) x;
UPDATE public.ride_offers SET status = 'pending', expires_at = now() + interval '1 hour' WHERE ride_id = pg_temp.u(310) AND status = 'expired';
SELECT pg_temp.ok('L2 re-armed, it is taken back again', status = 'expired', status) FROM public.ride_offers WHERE ride_id = pg_temp.u(310);
SELECT pg_temp.ok('L2b no push for the passenger offer, first or re-armed; one for the delivery', n = 1 AND bad = 0, n || '/' || bad)
  FROM (SELECT count(*) n, count(*) FILTER (WHERE body->'data'->>'ride_id' = pg_temp.u(310)::text) bad
          FROM public.test_http_calls WHERE label = 'net' AND body->>'category' = 'ride_offer') x;
SELECT pg_temp.ok('L3 a passenger ride cannot get him as its driver', v = 'driver_cargo_only', v)
  FROM pg_temp.try(format('UPDATE public.rides SET driver_id = %s, status = ''accepted'' WHERE id = %s RETURNING 1', pg_temp.q(101), pg_temp.q(310))) v;
SELECT pg_temp.ok('L4 a delivery can', v = '1', v)
  FROM pg_temp.try(format('UPDATE public.rides SET driver_id = %s, status = ''accepted'' WHERE id = %s RETURNING 1', pg_temp.q(101), pg_temp.q(311))) v;
UPDATE public.rides SET status = 'completed' WHERE driver_id IS NOT NULL;

-- ── Support ──
SELECT pg_temp.ride(320), pg_temp.ride(321, 'cargo'), pg_temp.ride(322), pg_temp.ride(323, 'cargo');
SELECT pg_temp.login(91);
SELECT pg_temp.ok('S1 an offer says why', v LIKE '%"driver_cargo_only"%', v)
  FROM pg_temp.try(format('SELECT public.admin_offer_ride_to_driver(%s, %s)', pg_temp.q(320), pg_temp.q(101))) v;
SELECT pg_temp.ok('S2 an assignment says why', v LIKE '%"driver_cargo_only"%', v)
  FROM pg_temp.try(format('SELECT public.admin_assign_ride_to_driver(%s, %s, ''motivo'')', pg_temp.q(320), pg_temp.q(101))) v;
SELECT pg_temp.ok('S3 a delivery is offered', v LIKE '%"success": true%', v)
  FROM pg_temp.try(format('SELECT public.admin_offer_ride_to_driver(%s, %s)', pg_temp.q(321), pg_temp.q(101))) v;
SELECT pg_temp.ok('S4 and assigned', v LIKE '%"success": true%', v)
  FROM pg_temp.try(format('SELECT public.admin_assign_ride_to_driver(%s, %s, ''motivo'')', pg_temp.q(323), pg_temp.q(101))) v;
SELECT pg_temp.ok('S5 another driver still gets the passenger ride', v LIKE '%"success": true%', v)
  FROM pg_temp.try(format('SELECT public.admin_assign_ride_to_driver(%s, %s, ''motivo'')', pg_temp.q(322), pg_temp.q(106))) v;
SELECT pg_temp.login(0);
UPDATE public.rides SET status = 'completed' WHERE driver_id IS NOT NULL;

-- ── A ride released by silence ──
SELECT pg_temp.ride(330), pg_temp.ride(331, 'cargo');
INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id) VALUES (pg_temp.u(330), pg_temp.u(101));
SELECT pg_temp.login(1);
SELECT pg_temp.ok('R1 the passenger ride is not given back', v IS NULL, v)
  FROM pg_temp.try(format('SELECT public._reclaim_released_ride(%s)', pg_temp.q(101))) v;
SELECT pg_temp.ok('R1b and keeps searching', status = 'searching', status::text) FROM public.rides WHERE id = pg_temp.u(330);
UPDATE public.rides SET status = 'completed' WHERE driver_id IS NOT NULL;
DELETE FROM public.dead_driver_releases;
INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id) VALUES (pg_temp.u(331), pg_temp.u(101));
SELECT pg_temp.ok('R2 the delivery goes back to him', v = pg_temp.u(331)::text, v)
  FROM pg_temp.try(format('SELECT public._reclaim_released_ride(%s)', pg_temp.q(101))) v;
SELECT pg_temp.login(0);
UPDATE public.rides SET status = 'completed' WHERE driver_id IS NOT NULL;

-- ── A Moto Deportiva pilot ──
SELECT pg_temp.ok('P1 a pilot gets no ordinary moto work', NOT pg_temp.found(4, 'moto_standard', true) AND pg_temp.found(4, 'moto_deportiva', false));
SELECT pg_temp.mode(4, true);
SELECT pg_temp.ok('P2 in the mode he gets moto deliveries and no ride', pg_temp.found(4, 'moto_standard', true)
  AND NOT pg_temp.found(4, 'moto_standard', false) AND NOT pg_temp.found(4, 'moto_deportiva', false));
SELECT pg_temp.ok('P3 and Moto Deportiva is offline', v = 'offline', v) FROM public._moto_deportiva_raw_status() v;
SELECT pg_temp.mode(4, false);
SELECT pg_temp.ok('P4 until he leaves it', v = 'available', v) FROM public._moto_deportiva_raw_status() v;

-- ── Bicycles ──
INSERT INTO public.vehicles (id, driver_id, type, max_cargo_weight_kg) VALUES (pg_temp.u(203), pg_temp.u(103), 'bicicleta', 40);
SELECT pg_temp.ok('B1 a new bicycle takes cargo, up to 15 kg', accepts_cargo AND max_cargo_weight_kg = 15, max_cargo_weight_kg::text)
  FROM public.vehicles WHERE id = pg_temp.u(203);
SELECT pg_temp.ok('B2 and its driver is in the mode', to_jsonb(dp)->>'cargo_only' = 'true') FROM public.driver_profiles dp WHERE id = pg_temp.u(103);
SELECT pg_temp.ok('B3 a bicycle delivery goes to bicycles only', pg_temp.found(3, 'bicicleta_envio', true)
  AND NOT pg_temp.found(1, 'bicicleta_envio', true) AND NOT pg_temp.found(5, 'bicicleta_envio', true));
SELECT pg_temp.ok('B4 a bicycle gets nothing else', NOT pg_temp.found(3, 'moto_standard', true) AND NOT pg_temp.found(3, 'triciclo_basico', false));
SELECT pg_temp.ok('B4b nor the old mensajeria service, whose weight nothing checks', NOT pg_temp.found(3, 'mensajeria', true) AND pg_temp.found(1, 'mensajeria', true));
SELECT pg_temp.ride(324, 'cargo', 'mensajeria'), pg_temp.ride(325, 'cargo', 'bicicleta_envio'), pg_temp.ride(326, 'cargo', 'mensajeria');
INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (pg_temp.u(324), 25), (pg_temp.u(325), 15), (pg_temp.u(326), 25);
SELECT pg_temp.login(91);
SELECT pg_temp.ok('S6 support cannot offer a mensajeria delivery of 25 kg to a bicycle', v NOT LIKE '%"success": true%', v)
  FROM pg_temp.try(format('SELECT public.admin_offer_ride_to_driver(%s, %s)', pg_temp.q(324), pg_temp.q(103))) v;
SELECT pg_temp.ok('S7 nor assign one', v NOT LIKE '%"success": true%', v)
  FROM pg_temp.try(format('SELECT public.admin_assign_ride_to_driver(%s, %s, ''motivo'')', pg_temp.q(326), pg_temp.q(103))) v;
SELECT pg_temp.ok('S8 a bicycle delivery of 15 kg is still offered to it', v LIKE '%"success": true%', v)
  FROM pg_temp.try(format('SELECT public.admin_offer_ride_to_driver(%s, %s)', pg_temp.q(325), pg_temp.q(103))) v;
SELECT pg_temp.login(0);
UPDATE public.rides SET status = 'completed' WHERE id IN (pg_temp.u(324), pg_temp.u(325), pg_temp.u(326));
SELECT pg_temp.ok('B5 it cannot leave the mode', r->>'error' = 'bicycle_cargo_only', r::text) FROM pg_temp.mode(3, false) r;
SELECT pg_temp.ok('B6 nor turn cargo off', v = 'bicycle_cargo_required', v)
  FROM pg_temp.try(format('UPDATE public.vehicles SET accepts_cargo = false WHERE id = %s RETURNING 1', pg_temp.q(203))) v;
SELECT pg_temp.ok('B7 nor carry 15.1 kg', v = 'bicycle_weight_limit', v)
  FROM pg_temp.try(format('UPDATE public.vehicles SET max_cargo_weight_kg = 15.1 WHERE id = %s RETURNING 1', pg_temp.q(203))) v;
SELECT pg_temp.ok('B8 15 kg is fine', v = '1', v)
  FROM pg_temp.try(format('UPDATE public.vehicles SET max_cargo_weight_kg = 15 WHERE id = %s RETURNING 1', pg_temp.q(203))) v;

-- Turning cargo off leaves the mode.
SELECT pg_temp.mode(7, true);
UPDATE public.vehicles SET accepts_cargo = false WHERE id = pg_temp.u(207);
SELECT pg_temp.ok('C1 cargo off takes him out of the mode', to_jsonb(dp)->>'cargo_only' = 'false' AND pg_temp.found(7, 'moto_standard', false))
  FROM public.driver_profiles dp WHERE id = pg_temp.u(107);

-- A released delivery comes back to a driver who now works with his bicycle only if it is a bicycle one.
UPDATE public.rides SET status = 'completed' WHERE status <> 'completed';
SELECT pg_temp.ride(332, 'cargo', 'mensajeria'), pg_temp.ride(333, 'cargo', 'bicicleta_envio');
INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (pg_temp.u(332), 25), (pg_temp.u(333), 5);
DELETE FROM public.dead_driver_releases;
INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id) VALUES (pg_temp.u(332), pg_temp.u(103));
SELECT pg_temp.login(3);
SELECT pg_temp.ok('R3 a mensajeria delivery of 25 kg is not given back to a bicycle', v IS NULL, v)
  FROM pg_temp.try(format('SELECT public._reclaim_released_ride(%s)', pg_temp.q(103))) v;
SELECT pg_temp.ok('R3b and keeps searching', status = 'searching', status::text) FROM public.rides WHERE id = pg_temp.u(332);
DELETE FROM public.dead_driver_releases;
INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id) VALUES (pg_temp.u(333), pg_temp.u(103));
SELECT pg_temp.ok('R4 a bicycle delivery is', v = pg_temp.u(333)::text, v)
  FROM pg_temp.try(format('SELECT public._reclaim_released_ride(%s)', pg_temp.q(103))) v;
SELECT pg_temp.login(0);
UPDATE public.rides SET status = 'completed' WHERE status <> 'completed';
DELETE FROM public.dead_driver_releases;

-- The chosen vehicle has to carry the package as dispatch checks it (Codex review of #1551, TG4-B02):
-- a bicycle narrowed to 3 kg of documents gets back 2 kg of documents, not 5 kg, not food.
UPDATE public.vehicles SET max_cargo_weight_kg = 3, accepted_cargo_categories = '{documentos}' WHERE id = pg_temp.u(203);
SELECT pg_temp.ride(336, 'cargo', 'bicicleta_envio'), pg_temp.ride(337, 'cargo', 'bicicleta_envio'), pg_temp.ride(338, 'cargo', 'bicicleta_envio');
INSERT INTO public.delivery_details (ride_id, estimated_weight_kg, package_category) VALUES
  (pg_temp.u(336), 5, 'documentos'), (pg_temp.u(337), 2, 'comida'), (pg_temp.u(338), 2, 'documentos');
CREATE FUNCTION pg_temp.reclaim_one(p_ride int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  DELETE FROM public.dead_driver_releases;
  INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id) VALUES (pg_temp.u(p_ride), pg_temp.u(103));
  PERFORM pg_temp.login(3);
  SELECT x INTO v FROM pg_temp.try(format('SELECT public._reclaim_released_ride(%s)', pg_temp.q(103))) x;
  PERFORM pg_temp.login(0);
  RETURN v;
END $$;
SELECT pg_temp.ok('R5 5 kg is not given back to a bicycle of 3 kg', v IS NULL, v) FROM pg_temp.reclaim_one(336) v;
SELECT pg_temp.ok('R5b food is not given back to a bicycle of documents', v IS NULL, v) FROM pg_temp.reclaim_one(337) v;
SELECT pg_temp.ok('R5c both keep searching', count(*) = 2, count(*)::text)
  FROM public.rides WHERE id IN (pg_temp.u(336), pg_temp.u(337)) AND status = 'searching' AND driver_id IS NULL;
SELECT pg_temp.ok('R5d 2 kg of documents is', v = pg_temp.u(338)::text, v) FROM pg_temp.reclaim_one(338) v;
UPDATE public.rides SET status = 'completed' WHERE status <> 'completed';
DELETE FROM public.dead_driver_releases;
-- Support checks the same fit before offering or assigning (Codex review of #1551, TG4-B09).
SELECT pg_temp.ride(361, 'cargo', 'bicicleta_envio'), pg_temp.ride(362, 'cargo', 'bicicleta_envio'), pg_temp.ride(363, 'cargo', 'bicicleta_envio');
INSERT INTO public.delivery_details (ride_id, estimated_weight_kg, package_category) VALUES
  (pg_temp.u(361), 5, 'documentos'), (pg_temp.u(362), 2, 'comida'), (pg_temp.u(363), 2, 'documentos');
SELECT pg_temp.login(91);
SELECT pg_temp.ok('S9 support cannot offer 5 kg to a bicycle of 3 kg', v LIKE '%"vehicle_cannot_carry"%', v)
  FROM pg_temp.try(format('SELECT public.admin_offer_ride_to_driver(%s, %s)', pg_temp.q(361), pg_temp.q(103))) v;
SELECT pg_temp.ok('S10 nor assign food to a bicycle of documents', v LIKE '%"vehicle_cannot_carry"%', v)
  FROM pg_temp.try(format('SELECT public.admin_assign_ride_to_driver(%s, %s, ''motivo'')', pg_temp.q(362), pg_temp.q(103))) v;
SELECT pg_temp.ok('S11 no offer and no driver came of it', NOT EXISTS (SELECT 1 FROM public.ride_offers WHERE ride_id IN (pg_temp.u(361), pg_temp.u(362)))
  AND NOT EXISTS (SELECT 1 FROM public.rides WHERE id IN (pg_temp.u(361), pg_temp.u(362)) AND driver_id IS NOT NULL));
SELECT pg_temp.ok('S12 the candidate list leaves the bicycle out for 5 kg',
  NOT EXISTS (SELECT 1 FROM public.admin_ride_assist_candidates(pg_temp.u(361), 'bicicleta_envio') c WHERE c.driver_profile_id = pg_temp.u(103)));
SELECT pg_temp.ok('S13 and lists it for 2 kg of documents',
  EXISTS (SELECT 1 FROM public.admin_ride_assist_candidates(pg_temp.u(363), 'bicicleta_envio') c WHERE c.driver_profile_id = pg_temp.u(103)));
SELECT pg_temp.ok('S14 2 kg of documents is offered', v LIKE '%"success": true%', v)
  FROM pg_temp.try(format('SELECT public.admin_offer_ride_to_driver(%s, %s)', pg_temp.q(363), pg_temp.q(103))) v;
SELECT pg_temp.login(0);
UPDATE public.rides SET status = 'completed' WHERE status <> 'completed';
UPDATE public.vehicles SET max_cargo_weight_kg = 15, accepted_cargo_categories = '{documentos,comida,paquete_pequeno}' WHERE id = pg_temp.u(203);

-- Support's candidate list: no bicycle on a passenger ride, whatever the filter; bicycles on a bicycle delivery.
SELECT pg_temp.ride(334), pg_temp.ride(335, 'cargo', 'bicicleta_envio');
CREATE FUNCTION pg_temp.candidate_types(p_ride int, p_filter text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM pg_temp.login(91);
  SELECT string_agg(DISTINCT vehicle_type::text, ',') INTO v FROM public.admin_ride_assist_candidates(pg_temp.u(p_ride), p_filter);
  PERFORM pg_temp.login(0);
  RETURN COALESCE(v, '');
END $$;
SELECT pg_temp.ok('AC1 a passenger ride lists no bicycle, with any filter',
  pg_temp.candidate_types(334, NULL) NOT LIKE '%bicicleta%' AND pg_temp.candidate_types(334, 'mensajeria') NOT LIKE '%bicicleta%'
  AND pg_temp.candidate_types(334, 'bicicleta_envio') NOT LIKE '%bicicleta%',
  pg_temp.candidate_types(334, 'mensajeria'));
SELECT pg_temp.ok('AC2 a bicycle delivery lists the bicycle', pg_temp.candidate_types(335, NULL) LIKE '%bicicleta%', pg_temp.candidate_types(335, NULL));
UPDATE public.rides SET status = 'completed' WHERE status <> 'completed';

-- ── The passenger's map ──
INSERT INTO public.users (id, role) SELECT pg_temp.u(1000 + n), 'driver' FROM generate_series(1, 30) n;
INSERT INTO public.driver_profiles (id, user_id, current_location) SELECT pg_temp.u(2000 + n), pg_temp.u(1000 + n), pg_temp.here() FROM generate_series(1, 30) n;
INSERT INTO public.vehicles (driver_id, type, accepts_cargo) SELECT pg_temp.u(2000 + n), 'bicicleta', true FROM generate_series(1, 30) n;
SELECT pg_temp.login(90);
SELECT pg_temp.ok('N1 thirty bicycles do not fill it', count(*) > 0 AND count(*) FILTER (WHERE vehicle_type = 'bicicleta') = 0, count(*)::text)
  FROM public.find_nearby_vehicles(23.13, -82.36, NULL, 5000, 30);
SELECT pg_temp.ok('N2 asked for, they come', count(*) = 30 AND bool_and(vehicle_type = 'bicicleta'), count(*)::text)
  FROM public.find_nearby_vehicles(23.13, -82.36, 'bicicleta', 5000, 30);
SELECT pg_temp.login(0);

-- ── The reminder to offline drivers ──
CREATE FUNCTION pg_temp.woken() RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.driver_reactivation_pushes;
  DELETE FROM public.test_http_calls;
  PERFORM public.notify_offline_drivers_for_searching_rides();
  RETURN COALESCE((SELECT string_agg(body::text, ' ') FROM public.test_http_calls), '');
END $$;
CREATE FUNCTION pg_temp.has(p_text text, n int) RETURNS boolean LANGUAGE sql AS $$ SELECT position(pg_temp.u(n)::text IN p_text) > 0 $$;
UPDATE public.rides SET status = 'completed';
UPDATE public.driver_profiles SET is_online = false;
SELECT pg_temp.ride(340);
SELECT pg_temp.ok('O1 a passenger ride wakes another moto and not him', pg_temp.has(w, 6) AND NOT pg_temp.has(w, 1), w) FROM pg_temp.woken() w;
UPDATE public.rides SET status = 'completed';
SELECT pg_temp.ride(341, 'cargo', 'bicicleta_envio');
INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (pg_temp.u(341), 5);
SELECT pg_temp.ok('O2 a bicycle delivery wakes bicycles only',
  pg_temp.has(w, 3) AND NOT pg_temp.has(w, 1) AND NOT pg_temp.has(w, 5), left(w, 300)) FROM pg_temp.woken() w;
UPDATE public.rides SET status = 'completed';
SELECT pg_temp.ride(342, 'cargo', 'mensajeria');
INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (pg_temp.u(342), 5);
SELECT pg_temp.ok('O3 a mensajeria delivery does not wake a bicycle', NOT pg_temp.has(w, 3) AND pg_temp.has(w, 1), left(w, 300)) FROM pg_temp.woken() w;

-- ── Approval ──
CREATE FUNCTION pg_temp.approve(n int) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.driver_profiles SET status = 'under_review' WHERE id = pg_temp.u(n);
  RETURN pg_temp.try(format('UPDATE public.driver_profiles SET status = ''approved'' WHERE id = %s RETURNING ''ok''', pg_temp.q(n)));
END $$;
CREATE FUNCTION pg_temp.photo(n int, p_uploaded interval, p_reviewed interval) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.driver_documents (driver_id, document_type, uploaded_at, is_verified, verified_at)
  VALUES (pg_temp.u(n), 'vehicle_photo', now() + p_uploaded, p_reviewed IS NOT NULL, now() + p_reviewed) $$;
SELECT pg_temp.ok('A1 a moto is approved as always', v = 'ok', v) FROM pg_temp.approve(102) v;
SELECT pg_temp.ok('A2 a bicycle without its photo is not', v = 'vehicle_photo_not_verified', v) FROM pg_temp.approve(103) v;
SELECT pg_temp.photo(103, '-1 minute', NULL);
SELECT pg_temp.ok('A3 nor with it pending', v = 'vehicle_photo_not_verified', v) FROM pg_temp.approve(103) v;
UPDATE public.driver_documents SET is_verified = true, verified_at = now() WHERE driver_id = pg_temp.u(103);
SELECT pg_temp.ok('A4 verified, it is', v = 'ok', v) FROM pg_temp.approve(103) v;
-- Driver 6's moto becomes a bicycle. The app uploads the new photo just before it saves the vehicle.
SELECT pg_temp.photo(106, '-30 days', '-29 days');
UPDATE public.vehicles SET type = 'bicicleta' WHERE id = pg_temp.u(206);
SELECT pg_temp.ok('A5 the photo of the old moto does not approve the bicycle', v = 'vehicle_photo_not_verified', v) FROM pg_temp.approve(106) v;
SELECT pg_temp.photo(106, '-10 seconds', NULL);
SELECT pg_temp.ok('A6 nor the new one while nobody reviewed it', v = 'vehicle_photo_not_verified', v) FROM pg_temp.approve(106) v;
UPDATE public.driver_documents SET is_verified = true, verified_at = now() + interval '1 minute' WHERE driver_id = pg_temp.u(106) AND verified_at IS NULL;
SELECT pg_temp.ok('A7 uploaded before the change and reviewed after it, it does', v = 'ok', v) FROM pg_temp.approve(106) v;
SELECT pg_temp.ok('A8 nobody moves the date by hand', v = 'true', v)
  FROM pg_temp.try(format('UPDATE public.vehicles SET photo_required_since = NULL WHERE id = %s RETURNING photo_required_since IS NOT NULL', pg_temp.q(206))) v;

-- Driver 10 signs up with a moto whose photo was reviewed, then saves a bicycle as a new vehicle.
INSERT INTO public.users (id, role) VALUES (pg_temp.u(10), 'driver');
INSERT INTO public.driver_profiles (id, user_id, status) VALUES (pg_temp.u(110), pg_temp.u(10), 'pending_verification');
INSERT INTO public.vehicles (id, driver_id, type, accepts_cargo, created_at) VALUES (pg_temp.u(211), pg_temp.u(110), 'moto', true, now() - interval '10 days');
SELECT pg_temp.photo(110, '-10 days', '-9 days');
UPDATE public.vehicles SET is_active = false WHERE id = pg_temp.u(211);
INSERT INTO public.vehicles (id, driver_id, type) VALUES (pg_temp.u(212), pg_temp.u(110), 'bicicleta');
SELECT pg_temp.ok('A9 a bicycle saved after a moto does not take the moto''s photo', v = 'vehicle_photo_not_verified', v) FROM pg_temp.approve(110) v;
UPDATE public.driver_documents SET verified_at = now() + interval '1 minute' WHERE driver_id = pg_temp.u(110);
SELECT pg_temp.ok('A10 reviewed again after it, it does', v = 'ok', v) FROM pg_temp.approve(110) v;

-- Driver 11: a moto with its photo reviewed, changed to a bicycle, then a second bicycle saved.
INSERT INTO public.users (id, role) VALUES (pg_temp.u(11), 'driver');
INSERT INTO public.driver_profiles (id, user_id, status) VALUES (pg_temp.u(111), pg_temp.u(11), 'pending_verification');
INSERT INTO public.vehicles (id, driver_id, type, accepts_cargo, created_at) VALUES (pg_temp.u(213), pg_temp.u(111), 'moto', true, now() - interval '10 days');
SELECT pg_temp.photo(111, '-10 days', '-9 days');
UPDATE public.vehicles SET type = 'bicicleta' WHERE id = pg_temp.u(213);
UPDATE public.vehicles SET is_active = false WHERE id = pg_temp.u(213);
INSERT INTO public.vehicles (id, driver_id, type) VALUES (pg_temp.u(214), pg_temp.u(111), 'bicicleta');
SELECT pg_temp.ok('A11 a second bicycle does not take the photo of the first vehicle', v = 'vehicle_photo_not_verified', v) FROM pg_temp.approve(111) v;

-- ── What the delivery picker counts ──
-- Driver 12: a test account with an approved bicycle. 92 is a rider with a test account.
INSERT INTO public.users (id, role, is_test) VALUES (pg_temp.u(12), 'driver', true), (pg_temp.u(92), 'customer', true);
INSERT INTO public.driver_profiles (id, user_id, current_location) VALUES (pg_temp.u(112), pg_temp.u(12), pg_temp.here());
INSERT INTO public.vehicles (id, driver_id, type, max_cargo_weight_kg, accepted_cargo_categories)
VALUES (pg_temp.u(215), pg_temp.u(112), 'bicicleta', 15, ARRAY['comida', 'documentos']);
CREATE FUNCTION pg_temp.caps_for(p_user int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM pg_temp.login(p_user);
  SELECT string_agg(vehicle_type || ':' || available_count, ',' ORDER BY vehicle_type) INTO v FROM public.get_cargo_vehicle_caps();
  PERFORM pg_temp.login(0);
  RETURN COALESCE(v, '');
END $$;
SELECT pg_temp.ok('C1 a test rider counts only the test bicycle', v = 'bicicleta:1', v) FROM pg_temp.caps_for(92) v;
SELECT pg_temp.ok('C2 a real rider counts only real drivers', v = (
  SELECT string_agg(t || ':' || n, ',' ORDER BY t) FROM (
    SELECT v.type::text t, count(*) n FROM public.vehicles v JOIN public.driver_profiles dp ON dp.id = v.driver_id JOIN public.users u ON u.id = dp.user_id
     WHERE v.is_active AND v.accepts_cargo AND dp.status = 'approved' AND NOT u.is_test GROUP BY 1) x), v) FROM pg_temp.caps_for(90) v;

-- ── Incomplete sign-ups and the panel ──
UPDATE public.driver_profiles SET status = 'pending_verification' WHERE id IN (pg_temp.u(108), pg_temp.u(109));
SELECT pg_temp.try(format('UPDATE public.driver_profiles SET signup_vehicle_type = ''bicicleta'' WHERE id = %s RETURNING 1', pg_temp.q(108)));
SELECT pg_temp.login(91);
SELECT pg_temp.ok('I1 a cyclist is not asked for a license', missing_docs = ARRAY['national_id', 'selfie', 'vehicle_photo'], missing_docs::text)
  FROM public.admin_incomplete_driver_signups() WHERE driver_profile_id = pg_temp.u(108);
SELECT pg_temp.ok('I2 the others are', cardinality(missing_docs) = 5, missing_docs::text)
  FROM public.admin_incomplete_driver_signups() WHERE driver_profile_id = pg_temp.u(109);
SET ROLE authenticated;
SELECT pg_temp.ok('I3 the panel view says who is in the mode', v = 'true', v)
  FROM pg_temp.try(format('SELECT cargo_only FROM public.panel_driver_profiles WHERE id = %s', pg_temp.q(103))) v;
RESET ROLE;
SELECT pg_temp.login(0);
