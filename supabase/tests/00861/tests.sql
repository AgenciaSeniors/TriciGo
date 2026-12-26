-- Checks of 00861. What does not hold goes to rehearsal._t_fail.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.eq(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', coalesce(p_got, 'NULL'), coalesce(p_want, 'NULL'))
   WHERE p_got IS DISTINCT FROM p_want $$;

-- A driver whose vehicle has `p_seats`, `p_m` metres from the pickup. The name is the vehicle and its seats.
CREATE FUNCTION rehearsal.driver(p_type public.vehicle_type, p_seats integer, p_m integer, p_online boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_user uuid := gen_random_uuid(); v_dp uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.users (id, full_name) VALUES (v_user, p_type::text || p_seats || CASE WHEN p_online THEN '' ELSE ' off' END);
  INSERT INTO public.driver_profiles (id, user_id, status, is_online, current_location)
  VALUES (v_dp, v_user, 'approved', p_online, ST_SetSRID(ST_MakePoint(-82.38 + p_m / 102000.0, 23.13), 4326)::geography);
  INSERT INTO public.vehicles (driver_id, type, make, model, year, color, plate_number, capacity, accepts_cargo)
  VALUES (v_dp, p_type, 'x', 'x', 2020, 'x', 'x', p_seats, true);
  RETURN v_dp;
END $$;

CREATE FUNCTION rehearsal.ride(p_people integer, p_service text DEFAULT 'triciclo_basico', p_shared integer DEFAULT NULL,
  p_mode text DEFAULT 'passenger', p_fare integer DEFAULT 10000) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.rides (customer_id, service_type, pickup_location, pickup_address, dropoff_location, dropoff_address,
                            passenger_count, shared_ride, shared_ride_seats_occupied, ride_mode, estimated_fare_cup)
  VALUES ('a0000000-0000-4000-8000-000000000002', p_service, ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326)::geography, 'A',
          ST_SetSRID(ST_MakePoint(-82.36, 23.13), 4326)::geography, 'B', p_people, p_shared IS NOT NULL, p_shared, p_mode, p_fare)
  RETURNING id $$;

CREATE FUNCTION rehearsal.offered(p_ride uuid) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(u.full_name, ' ' ORDER BY u.full_name COLLATE "C") FROM public.ride_offers o
   JOIN public.driver_profiles dp ON dp.id = o.driver_profile_id JOIN public.users u ON u.id = dp.user_id
   WHERE o.ride_id = p_ride AND o.status = 'pending' $$;

CREATE FUNCTION rehearsal.dispatched(p_ride uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN PERFORM public.dispatch_ride(p_ride); RETURN rehearsal.offered(p_ride); END $$;

INSERT INTO public.users (id, full_name) VALUES ('a0000000-0000-4000-8000-000000000002', 'rider'),
  ('a0000000-0000-4000-8000-000000000009', 'support');
CREATE TABLE rehearsal.d AS
  SELECT t || s AS name, rehearsal.driver(t::public.vehicle_type, s, m) AS id FROM (VALUES
    ('triciclo', 0, 100), ('triciclo', 2, 200), ('triciclo', 4, 300), ('triciclo', 5, 400), ('triciclo', 6, 500), ('triciclo', 8, 600),
    ('auto', 4, 100), ('auto', 5, 200), ('moto', 1, 100)) v(t, s, m);

-- ── Dispatch ────────────────────────────────────────────────
SELECT rehearsal.eq('D1 six people: only triciclos with six seats', rehearsal.dispatched(rehearsal.ride(6)), 'triciclo6 triciclo8');
SELECT rehearsal.eq('D2 five people', rehearsal.dispatched(rehearsal.ride(5)), 'triciclo5 triciclo6 triciclo8');
SELECT rehearsal.eq('D3 one person: every triciclo, also with no seats written', rehearsal.dispatched(rehearsal.ride(1)),
  'triciclo0 triciclo2 triciclo4 triciclo5 triciclo6 triciclo8');
SELECT rehearsal.eq('D4 an app that only says the seats of a shared ride', rehearsal.dispatched(rehearsal.ride(1, 'triciclo_basico', 3)),
  'triciclo4 triciclo5 triciclo6 triciclo8');
SELECT rehearsal.eq('D5 a car with five seats takes five', rehearsal.dispatched(rehearsal.ride(5, 'auto_standard')), 'auto5');
DO $$
DECLARE v uuid := rehearsal.ride(6, 'triciclo_basico', NULL, 'cargo');
BEGIN
  INSERT INTO public.delivery_details (ride_id) VALUES (v);
  PERFORM rehearsal.eq('D6 a delivery does not count people', rehearsal.dispatched(v), 'triciclo0 triciclo2 triciclo4 triciclo5 triciclo6 triciclo8');
END $$;
-- What a delivery asked before 00861 it still asks: cargo, category and weight, also as `mensajeria`.
DO $$
DECLARE v uuid := rehearsal.ride(6, 'triciclo_basico', NULL, 'cargo'); d uuid; k text;
BEGIN
  INSERT INTO public.delivery_details (ride_id, estimated_weight_kg) VALUES (v, 50);
  FOREACH k IN ARRAY ARRAY['no cargo', 'light', 'fits'] LOOP
    d := rehearsal.driver('triciclo', 1, 700);
    UPDATE public.vehicles SET accepts_cargo = (k <> 'no cargo'), max_cargo_weight_kg = CASE k WHEN 'light' THEN 20 ELSE 100 END WHERE driver_id = d;
    PERFORM rehearsal.eq('D9 a parcel of 50 kg, ' || k, public._chosen_vehicle_carries(r, d)::text, (k = 'fits')::text) FROM public.rides r WHERE r.id = v;
    PERFORM rehearsal.eq('D10 the same as mensajeria, ' || k, public._chosen_vehicle_carries(r, d)::text, (k = 'fits')::text)
       FROM (SELECT (jsonb_populate_record(r, '{"service_type": "mensajeria", "ride_mode": "passenger"}')).* FROM public.rides r WHERE r.id = v) r;
    UPDATE public.driver_profiles SET is_online = false WHERE id = d;
  END LOOP;
END $$;
-- The seats are those of the vehicle the driver works with now, not of another one he has.
DO $$
DECLARE d uuid := rehearsal.driver('triciclo', 4, 50); v uuid := rehearsal.ride(6);
BEGIN
  INSERT INTO public.vehicles (driver_id, type, make, model, year, color, plate_number, capacity, accepts_cargo, is_active)
  VALUES (d, 'triciclo', 'x', 'x', 2020, 'x', 'y', 8, true, false);
  PERFORM rehearsal.eq('D11 a bigger triciclo that is not the chosen one', (SELECT public._chosen_vehicle_carries(r, d)::text FROM public.rides r WHERE r.id = v), 'false');
  UPDATE public.driver_profiles SET is_online = false WHERE id = d;
END $$;
-- A rider with a low rating gets 2 drivers in the first round. The nearest ones are too small.
INSERT INTO public.customer_profiles (user_id, rating_avg) VALUES ('a0000000-0000-4000-8000-000000000002', 2);
SELECT rehearsal.eq('D7 the limit counts only drivers with seats', rehearsal.dispatched(rehearsal.ride(5)), 'triciclo5 triciclo6');
SELECT rehearsal.eq('D8 and it is still a limit', rehearsal.dispatched(rehearsal.ride(1)), 'triciclo0 triciclo2');
DELETE FROM public.customer_profiles;

-- ── "Conéctate" ─────────────────────────────────────────────
DO $$
DECLARE v_small uuid := rehearsal.driver('triciclo', 4, 100, false); v_big uuid := rehearsal.driver('triciclo', 6, 100, false);
BEGIN
  DELETE FROM public.ride_offers; DELETE FROM public.rides;
  PERFORM rehearsal.ride(6);
  UPDATE public.rides SET created_at = now() - interval '5 minutes';
  PERFORM public.notify_offline_drivers_for_searching_rides();
  PERFORM rehearsal.eq('N1 only a driver with seats is asked to connect',
    (SELECT string_agg(CASE driver_profile_id WHEN v_big THEN 'six' WHEN v_small THEN 'four' ELSE 'other' END, ' ') FROM public.driver_reactivation_pushes), 'six');
END $$;

-- ── Support ─────────────────────────────────────────────────
SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000009', false);
DO $$
DECLARE v uuid := rehearsal.ride(6); d4 uuid; d6 uuid; r jsonb; v_ride public.rides%ROWTYPE;
BEGIN
  SELECT id INTO d4 FROM rehearsal.d WHERE name = 'triciclo4'; SELECT id INTO d6 FROM rehearsal.d WHERE name = 'triciclo6';
  PERFORM rehearsal.eq('S1 the list of drivers', (SELECT string_agg(full_name, ' ' ORDER BY full_name COLLATE "C")
    FROM public.admin_ride_assist_candidates(v) WHERE is_online), 'triciclo6 triciclo8');
  PERFORM rehearsal.eq('S2 an offer to a small triciclo', public.admin_offer_ride_to_driver(v, d4)->>'error', 'vehicle_cannot_carry');
  PERFORM rehearsal.eq('S3 an offer to one with seats', public.admin_offer_ride_to_driver(v, d6)->>'success', 'true');
  PERFORM rehearsal.eq('S4 giving it to a small triciclo', public.admin_assign_ride_to_driver(v, d4, 'a reason')->>'error', 'vehicle_cannot_carry');
  PERFORM rehearsal.eq('S5 giving it to one with seats', public.admin_assign_ride_to_driver(v, d6, 'a reason')->>'success', 'true');

  v := rehearsal.ride(4, 'auto_standard');
  SELECT * INTO STRICT v_ride FROM public.rides WHERE id = v;
  v_ride.passenger_count := 6;
  PERFORM rehearsal.eq('S6 six people can move to a triciclo', public._ride_service_change_error(v_ride, 'triciclo_basico', 5000), NULL);
  v_ride.passenger_count := 7;
  PERFORM rehearsal.eq('S7 seven cannot', public._ride_service_change_error(v_ride, 'triciclo_basico', 5000), 'too_many_passengers');
  v := rehearsal.ride(5);
  SELECT * INTO STRICT v_ride FROM public.rides WHERE id = v;
  PERFORM rehearsal.eq('S8 five do not fit in a car', public._ride_service_change_error(v_ride, 'auto_standard', 5000), 'too_many_passengers');
END $$;
DO $$
DECLARE v uuid := rehearsal.ride(5, 'auto_standard');
BEGIN
  PERFORM public._apply_ride_service_change(v, 'triciclo_basico', 5000);
  PERFORM rehearsal.eq('S9 and after the change only triciclos with seats get it', rehearsal.offered(v), 'triciclo5 triciclo8');
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.eq('S9 the change', SQLERRM, 'applied');
END $$;

-- An app that only says the seats of a shared ride: 3 people, also after the vehicle changes.
DO $$
DECLARE v uuid := rehearsal.ride(1, 'triciclo_basico', 3); v_ride public.rides%ROWTYPE; small uuid := rehearsal.driver('auto', 2, 50);
BEGIN
  SELECT * INTO STRICT v_ride FROM public.rides WHERE id = v;
  PERFORM rehearsal.eq('S10 three sharing do not fit in a moto', public._ride_service_change_error(v_ride, 'moto_standard', 5000), 'too_many_passengers');
  PERFORM public._apply_ride_service_change(v, 'auto_standard', 5000);
  PERFORM rehearsal.eq('S11 they are still three in a car', (SELECT concat(shared_ride, ' ', passenger_count) FROM public.rides WHERE id = v), 'f 3');
  PERFORM rehearsal.eq('S12 so a car for two does not get them', rehearsal.offered(v), 'auto4 auto5');
  UPDATE public.driver_profiles SET is_online = false WHERE id = small;
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.eq('S11 the change', SQLERRM, 'applied');
END $$;

-- ── A ride given back to its driver (00686) ─────────────────
DO $$
DECLARE v uuid := rehearsal.ride(6); d8 uuid; v_user uuid;
BEGIN
  SELECT d.id, dp.user_id INTO d8, v_user FROM rehearsal.d JOIN public.driver_profiles dp ON dp.id = d.id WHERE d.name = 'triciclo8';
  INSERT INTO public.dead_driver_releases (ride_id, driver_profile_id) VALUES (v, d8);
  PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
  UPDATE public.vehicles SET capacity = 4 WHERE driver_id = d8;
  PERFORM rehearsal.eq('R1 not to a vehicle that is small now', public._reclaim_released_ride(d8)::text, NULL);
  UPDATE public.vehicles SET capacity = 8 WHERE driver_id = d8;
  UPDATE public.dead_driver_releases SET reclaimed_at = NULL;
  UPDATE public.rides SET status = 'searching', driver_id = NULL WHERE id = v;
  PERFORM rehearsal.eq('R2 to one with seats, yes', public._reclaim_released_ride(d8)::text, v::text);
END $$;

-- ── The driver changes his vehicle with an offer on his screen ─
\ir vehicle-change.sql

-- ── The shared ride's discount stays as it was ──────────────
CREATE TABLE rehearsal.s AS SELECT o, rehearsal.ride(1, 'triciclo_basico', o) AS id FROM generate_series(1, 5) o;
SELECT rehearsal.eq('C1 sharing with ' || o, (SELECT concat(r.shared_ride_discount_cup, ' ', r.shared_ride_seats_occupied) FROM public.rides r WHERE r.id = s.id),
  (ARRAY['2100 1', '1400 2', '700 3', '700 3', '700 3'])[o]) FROM rehearsal.s;
SELECT rehearsal.eq('C2 its own number', (SELECT value::text FROM public.platform_config WHERE key = 'shared_ride_seats'), '4');
SELECT rehearsal.eq('C3 people in a triciclo', (SELECT max_passengers::text FROM public.service_type_configs WHERE slug = 'triciclo_basico'), '6');
SELECT rehearsal.eq('C4 people in a car', (SELECT max_passengers::text FROM public.service_type_configs WHERE slug = 'auto_standard'), '4');
-- The panel saves text; a typo cannot give the ride away.
UPDATE public.platform_config SET value = '"5"' WHERE key = 'shared_ride_seats';
CREATE TABLE rehearsal.s5 AS SELECT rehearsal.ride(1, 'triciclo_basico', 1) AS id;
SELECT rehearsal.eq('C5 a new number, as the panel saves it', (SELECT shared_ride_discount_cup::text FROM public.rides WHERE id = s5.id), '2800') FROM rehearsal.s5;
UPDATE public.platform_config SET value = '400' WHERE key = 'shared_ride_seats';
CREATE TABLE rehearsal.s8 AS SELECT rehearsal.ride(1, 'triciclo_basico', 1) AS id;
SELECT rehearsal.eq('C6 at most eight', (SELECT shared_ride_discount_cup::text FROM public.rides WHERE id = s8.id), '4900') FROM rehearsal.s8;
UPDATE public.platform_config SET value = '1' WHERE key = 'shared_ride_seats';
CREATE TABLE rehearsal.s2 AS SELECT rehearsal.ride(1, 'triciclo_basico', 1) AS id;
SELECT rehearsal.eq('C7 at least two', (SELECT shared_ride_discount_cup::text FROM public.rides WHERE id = s2.id), '700') FROM rehearsal.s2;
UPDATE public.platform_config SET value = '"many"' WHERE key = 'shared_ride_seats';
CREATE TABLE rehearsal.s4 AS SELECT rehearsal.ride(1, 'triciclo_basico', 1) AS id;
SELECT rehearsal.eq('C8 what is not a number counts as four', (SELECT shared_ride_discount_cup::text FROM public.rides WHERE id = s4.id), '2100') FROM rehearsal.s4;
