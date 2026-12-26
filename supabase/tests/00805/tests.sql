-- Checks of the rehearsal of 00805. A check that does not hold inserts a row into rehearsal._t_fail.
-- Each booking is made with the function as it was (schema before_00805) and with the one in public,
-- in one transaction and undone each time, so the two compare whole: the error, the rows written, what
-- each dispatch saw, and the answer.
SET client_min_messages = warning;

CREATE TYPE rehearsal.booking AS (answer jsonb, written jsonb, error jsonb);

-- run.sh prints how many checks ran: a loop that finds nothing to check must not look like a pass.
CREATE SEQUENCE rehearsal.checks;
CREATE FUNCTION rehearsal.expect(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT nextval('rehearsal.checks');
  INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE;
$$;

-- Bodies as createRide sends them.
CREATE FUNCTION rehearsal.ride(p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"customer_id": "a0000000-0000-4000-8000-0000000000a1", "service_type": "moto_standard", "payment_method": "cash",
           "pickup_location": "POINT(-82.3599 23.1352)", "pickup_address": "Capitolio",
           "dropoff_location": "POINT(-82.3964 23.1375)", "dropoff_address": "Hotel Nacional",
           "estimated_fare_cup": 2000, "estimated_fare_trc": 2000, "ride_mode": "passenger", "rider_preferences": null,
           "pickup_notes": "portón azul", "wallet_ratio": 0.25, "status": "searching"}'::jsonb
         || jsonb_build_object('id', gen_random_uuid()) || p_extra
$$;
CREATE FUNCTION rehearsal.package(p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"package_description": "Sobre", "recipient_name": "Ana", "recipient_phone": "+12025550122",
           "estimated_weight_kg": 1.5, "client_accompanies": false}'::jsonb || p_extra
$$;
CREATE FUNCTION rehearsal.stops(p_n integer, p_last jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('sort_order', n, 'location', format('POINT(-82.37%s 23.136)', n), 'address', 'Parada ' || n)
                   || CASE WHEN n = p_n THEN p_last ELSE '{}' END ORDER BY n)
    FROM generate_series(1, p_n) AS n
$$;

-- What a booking left in the tables. The ids of the children and the delivery code are random.
CREATE FUNCTION rehearsal.written(p_ride uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'ride', (SELECT to_jsonb(r) FROM public.rides r WHERE r.id = p_ride),
    'stops', (SELECT jsonb_agg(to_jsonb(w) - 'id' ORDER BY w.sort_order) FROM public.ride_waypoints w WHERE w.ride_id = p_ride),
    'package', (SELECT to_jsonb(d) - 'id' - 'delivery_otp' FROM public.delivery_details d WHERE d.ride_id = p_ride),
    'dispatch', (SELECT string_agg(format('%s at %s with %s stops', l.outcome, l.fare, l.stops), ', ' ORDER BY l.n)
                   FROM public.dispatch_log l WHERE l.ride_id = p_ride))
$$;

-- One booking as PostgREST makes it: authenticated, under RLS, with the rider's id in the JWT. No
-- package: create_ride_with_stops. An error undoes it, as it undoes the request. p_keep keeps it.
CREATE FUNCTION rehearsal.book(p_schema text, p_rider uuid, p_ride jsonb, p_package jsonb, p_stops jsonb, p_keep boolean DEFAULT false)
RETURNS rehearsal.booking LANGUAGE plpgsql AS $$
DECLARE
  b rehearsal.booking;
  v_state text; v_message text; v_detail text; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_rider::text, ''), true);
  BEGIN
    SET LOCAL ROLE authenticated;
    IF p_package IS NULL THEN
      EXECUTE format('SELECT to_jsonb(f) FROM %I.create_ride_with_stops($1, $2) f', p_schema) INTO b.answer USING p_ride, p_stops;
    ELSE
      EXECUTE format('SELECT to_jsonb(f) FROM %I.create_ride_with_delivery($1, $2, $3) f', p_schema) INTO b.answer USING p_ride, p_package, p_stops;
    END IF;
    RESET ROLE;
    b.written := rehearsal.written((p_ride ->> 'id')::uuid);
    IF NOT p_keep THEN RAISE EXCEPTION USING ERRCODE = 'UNDO0'; END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT,
                            v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
    IF v_state <> 'UNDO0' THEN
      b.error := jsonb_build_object('state', v_state, 'message', v_message, 'detail', nullif(v_detail, ''), 'hint', nullif(v_hint, ''));
    END IF;
  END;
  RETURN b;
END $$;

-- The answer in one line: the fare and the dispatch round, or the error.
CREATE FUNCTION rehearsal.outcome(b rehearsal.booking) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(concat_ws(' ', (b).error ->> 'state', (b).error ->> 'detail') || ': ' || ((b).error ->> 'message'),
                  format('fare %s, round %s', (b).answer ->> 'estimated_fare_cup', (b).answer ->> 'dispatch_round'))
$$;

-- What differs between two objects, NULL when nothing does.
CREATE FUNCTION rehearsal.differ(a jsonb, b jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(format('%s %s, not %s', k, coalesce((a -> k)::text, 'missing'), coalesce((b -> k)::text, 'missing')), '; ' ORDER BY k COLLATE "C")
    FROM (SELECT jsonb_object_keys(coalesce(a, '{}')) UNION SELECT jsonb_object_keys(coalesce(b, '{}'))) AS keys(k)
   WHERE a -> k IS DISTINCT FROM b -> k
$$;

-- The answer against the stored row: the guest's contact and the columns of p_private as null, the rest equal.
CREATE FUNCTION rehearsal.wrong_answer(b rehearsal.booking, VARIADIC p_private text[] DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.differ((b).answer, (b).written -> 'ride' || (SELECT jsonb_object_agg(k, NULL::text)
    FROM unnest(ARRAY['passenger_name', 'passenger_phone'] || p_private) AS k))
$$;

-- authenticated loses the table-wide SELECT and keeps every live column but these.
CREATE FUNCTION rehearsal.make_private(VARIADIC p_columns text[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  REVOKE SELECT ON public.rides FROM authenticated;
  EXECUTE (SELECT format('GRANT SELECT (%s) ON public.rides TO authenticated', string_agg(quote_ident(a.attname), ', '))
             FROM pg_attribute a
            WHERE a.attrelid = 'public.rides'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attname <> ALL (p_columns));
END $$;

-- A failure in the package that says nothing about the package: the function lets it out as it is.
CREATE FUNCTION rehearsal.busy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'busy';
END $$;
CREATE TRIGGER rehearsal_busy BEFORE INSERT ON public.delivery_details
  FOR EACH ROW WHEN (NEW.package_description = 'busy') EXECUTE FUNCTION rehearsal.busy();

CREATE TABLE rehearsal.cases (
  n integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, want text NOT NULL,
  ride jsonb, package jsonb, stops jsonb, rider uuid DEFAULT 'a0000000-0000-4000-8000-0000000000a1', was rehearsal.booking);
INSERT INTO rehearsal.cases (name, want, ride, package, stops)
SELECT v.name, v.want, rehearsal.ride('{"ride_mode": "cargo"}') || v.ride, v.package, v.stops FROM (VALUES
  ('delivery without stops', 'fare 2000, round 1', '{}'::jsonb, rehearsal.package(), NULL::jsonb),
  ('delivery with a JSON null for stops', 'fare 2000, round 1', '{}', rehearsal.package(), 'null'),
  ('delivery with two stops', 'fare 3000, round 1', '{}', rehearsal.package(), rehearsal.stops(2)),
  ('delivery for later: no dispatch yet', 'fare 2000, round 0', '{"is_scheduled": true, "scheduled_at": "2099-01-01T10:00:00Z"}', rehearsal.package(), NULL),
  ('delivery with a fourth stop', 'P0001 waypoint_limit: Un viaje puede tener como máximo 3 paradas.', '{}', rehearsal.package(), rehearsal.stops(4)),
  ('delivery with a bad stop', '22P02: invalid input syntax for type integer: "first"', '{}', rehearsal.package(), rehearsal.stops(2, '{"sort_order": "first"}')),
  ('delivery with a bad package', '22P02 delivery_details_invalid: No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.', '{}', rehearsal.package('{"estimated_weight_kg": "heavy"}'), rehearsal.stops(1)),
  ('delivery with a retryable failure in the package', '40001: busy', '{}', rehearsal.package('{"package_description": "busy"}'), NULL),
  ('delivery in someone else''s name', '42501: new row violates row-level security policy for table "rides"', '{"customer_id": "b0000000-0000-4000-8000-0000000000b2"}', rehearsal.package(), NULL),
  ('delivery that is not cargo', '22023 cargo_ride_required: Esta función solo crea envíos.', '{"ride_mode": "passenger"}', rehearsal.package(), NULL),
  ('delivery whose package is not an object', '22023 delivery_payload_invalid: Faltan los datos del envío.', '{}', '[]', NULL),
  ('delivery whose stops are not a list', '22023 waypoints_payload_invalid: Faltan los datos de las paradas.', '{}', rehearsal.package(), '{}'),
  ('delivery with a stop that is not an object', '22023 waypoints_payload_invalid: Faltan los datos de las paradas.', '{}', rehearsal.package(), '[1]'),
  ('delivery with an unknown ride column', '42703 ride_column_unknown: rides has no column sneaky', '{"sneaky": 1}', rehearsal.package(), NULL),
  ('delivery with an unknown stop column', '42703 waypoint_column_unknown: ride_waypoints has no column sneaky', '{}', rehearsal.package(), rehearsal.stops(1, '{"sneaky": 1}')),
  ('delivery with an unknown package column', '42703 delivery_column_unknown: delivery_details has no column sneaky', '{}', rehearsal.package('{"sneaky": 1}'), NULL)
) AS v(name, want, ride, package, stops);
INSERT INTO rehearsal.cases (name, want, ride, stops)
SELECT v.name, v.want, CASE WHEN jsonb_typeof(v.ride) = 'object' THEN rehearsal.ride(v.ride) ELSE v.ride END, v.stops FROM (VALUES
  ('ride with one stop', 'fare 2500, round 1', '{}'::jsonb, rehearsal.stops(1)),
  ('ride with three stops', 'fare 3500, round 1', '{}', rehearsal.stops(3)),
  ('ride for someone else with a stop', 'fare 2500, round 1', '{"requester_rides_along": false, "passenger_name": "Mara Perez", "passenger_phone": "+12025550121"}', rehearsal.stops(1)),
  ('ride with a fourth stop', 'P0001 waypoint_limit: Un viaje puede tener como máximo 3 paradas.', '{}', rehearsal.stops(4)),
  ('ride with a bad stop', '22P02: invalid input syntax for type integer: "first"', '{}', rehearsal.stops(2, '{"sort_order": "first"}')),
  ('ride in someone else''s name', '42501: new row violates row-level security policy for table "rides"', '{"customer_id": "b0000000-0000-4000-8000-0000000000b2"}', rehearsal.stops(1)),
  ('ride that is cargo', '22023 cargo_ride_not_allowed: Un envío se pide con sus datos del paquete.', '{"ride_mode": "cargo"}', rehearsal.stops(1)),
  ('ride that is not an object', '22023 ride_payload_invalid: Faltan los datos del viaje.', '[]', rehearsal.stops(1)),
  ('ride without stops', '22023 waypoints_payload_invalid: Faltan los datos de las paradas.', '{}', '[]'),
  ('ride with a stop that is not an object', '22023 waypoints_payload_invalid: Faltan los datos de las paradas.', '{}', '[1]'),
  ('ride with an unknown column', '42703 ride_column_unknown: rides has no column sneaky', '{"sneaky": 1}', rehearsal.stops(1)),
  ('ride with an unknown stop column', '42703 waypoint_column_unknown: ride_waypoints has no column sneaky', '{}', rehearsal.stops(1, '{"sneaky": 1}'))
) AS v(name, want, ride, stops);
INSERT INTO rehearsal.cases (name, want, ride, package, stops, rider) VALUES
  ('delivery without a session', '42501 not_authenticated: Inicia sesión para pedir un envío.', rehearsal.ride('{"ride_mode": "cargo"}'), rehearsal.package(), NULL, NULL),
  ('ride without a session', '42501 not_authenticated: Inicia sesión para pedir un viaje.', rehearsal.ride(), NULL, rehearsal.stops(1), NULL);

-- As the release that opens guest rides will do: with the gate of 00769 no guest ride can be stored.
ALTER TABLE public.rides DROP CONSTRAINT rides_guest_booking_rollout;

-- 1. Every case, with the grants of today and with the contact not readable.
DO $cases$
DECLARE
  v_grants text; c record; v_was rehearsal.booking; v_got rehearsal.booking;
BEGIN
  FOREACH v_grants IN ARRAY ARRAY['grants of today', 'contact not readable'] LOOP
    IF v_grants = 'contact not readable' THEN PERFORM rehearsal.make_private('passenger_name', 'passenger_phone'); END IF;
    FOR c IN SELECT * FROM rehearsal.cases ORDER BY n LOOP
      IF v_grants = 'grants of today' THEN
        v_was := rehearsal.book('before_00805', c.rider, c.ride, c.package, c.stops);
        UPDATE rehearsal.cases SET was = v_was WHERE n = c.n;
      ELSE
        v_was := c.was;
      END IF;
      v_got := rehearsal.book('public', c.rider, c.ride, c.package, c.stops);
      PERFORM rehearsal.expect(format('1 %s, %s', c.name, v_grants), w.problem IS NULL, w.problem)
        FROM (SELECT CASE
          WHEN rehearsal.outcome(v_was) <> c.want THEN 'control, the function of before gave ' || rehearsal.outcome(v_was)
          WHEN rehearsal.outcome(v_got) <> c.want THEN rehearsal.outcome(v_got)
          WHEN v_got.error IS DISTINCT FROM v_was.error THEN 'another error than before: ' || rehearsal.differ(v_got.error, v_was.error)
          WHEN v_got.written IS DISTINCT FROM v_was.written THEN 'other rows or dispatch than before: ' || rehearsal.differ(v_got.written, v_was.written)
          WHEN v_got.error IS NULL THEN 'the answer is not the stored ride: ' || rehearsal.wrong_answer(v_got)
        END) AS w(problem);
    END LOOP;
  END LOOP;
END $cases$;

-- 2. Kept this time, and read once the transaction is over: a booking is there once and whole, a refused
--    one left nothing.
DO $keep$ BEGIN PERFORM rehearsal.book('public', rider, ride, package, stops, true) FROM rehearsal.cases ORDER BY n; END $keep$;
SELECT rehearsal.expect('2 what stays in the tables: ' || c.name, l.found = l.wanted, format('%s, not %s', l.found, l.wanted))
  FROM rehearsal.cases c,
       LATERAL (SELECT format('%s ride, %s stops, %s package',
                  (SELECT count(*) FROM public.rides r WHERE r.id = (c.ride ->> 'id')::uuid),
                  (SELECT count(*) FROM public.ride_waypoints w WHERE w.ride_id = (c.ride ->> 'id')::uuid),
                  (SELECT count(*) FROM public.delivery_details d WHERE d.ride_id = (c.ride ->> 'id')::uuid)) AS found,
                CASE WHEN c.want LIKE 'fare%' THEN format('1 ride, %s stops, %s package',
                  CASE WHEN jsonb_typeof(c.stops) = 'array' THEN jsonb_array_length(c.stops) ELSE 0 END, (c.package IS NOT NULL)::int)
                ELSE '0 ride, 0 stops, 0 package' END AS wanted) l;
SELECT rehearsal.expect('2 the guest''s contact is stored',
  EXISTS (SELECT 1 FROM public.rides WHERE passenger_name = 'Mara Perez' AND passenger_phone = '+12025550121' AND NOT requester_rides_along));

-- 3. Columns made private after this migration, one per kind of type, and a column added after it.
DO $later$
DECLARE
  c record; b rehearsal.booking;
  c_private constant text[] := ARRAY['pickup_notes', 'wallet_ratio', 'payment_method', 'dropoff_location', 'scheduled_at'];
BEGIN
  PERFORM rehearsal.make_private(VARIADIC c_private || ARRAY['passenger_name', 'passenger_phone']);
  FOR c IN SELECT * FROM rehearsal.cases WHERE want LIKE 'fare%' ORDER BY n LOOP
    b := rehearsal.book('public', c.rider, c.ride || jsonb_build_object('id', gen_random_uuid()), c.package, c.stops);
    PERFORM rehearsal.expect('3 more private columns: ' || c.name, rehearsal.outcome(b) = c.want AND rehearsal.wrong_answer(b, VARIADIC c_private) IS NULL,
                             coalesce(rehearsal.wrong_answer(b, VARIADIC c_private), rehearsal.outcome(b)));
  END LOOP;

  PERFORM rehearsal.make_private('passenger_name', 'passenger_phone');
  ALTER TABLE public.rides ADD COLUMN added_later text NOT NULL DEFAULT 'kept';
  FOR c IN SELECT * FROM rehearsal.cases WHERE want LIKE 'fare%' ORDER BY n LOOP
    b := rehearsal.book('public', c.rider, c.ride || jsonb_build_object('id', gen_random_uuid()), c.package, c.stops);
    PERFORM rehearsal.expect('3 a new column nobody may read yet: ' || c.name, rehearsal.outcome(b) = c.want AND rehearsal.wrong_answer(b, 'added_later') IS NULL,
                             coalesce(rehearsal.wrong_answer(b, 'added_later'), rehearsal.outcome(b)));
  END LOOP;
  GRANT SELECT (added_later) ON public.rides TO authenticated;
  FOR c IN SELECT * FROM rehearsal.cases WHERE want LIKE 'fare%' ORDER BY n LOOP
    b := rehearsal.book('public', c.rider, c.ride || jsonb_build_object('id', gen_random_uuid()), c.package, c.stops);
    PERFORM rehearsal.expect('3 a new column the rider may read comes back: ' || c.name, b.answer ->> 'added_later' = 'kept' AND rehearsal.wrong_answer(b) IS NULL,
                             coalesce(rehearsal.wrong_answer(b), rehearsal.outcome(b)));
  END LOOP;
END $later$;

-- 4. With the grants of today again. 00769 does not let a delivery carry a contact: without its
--    constraint, the delivery function does not hand one back either.
GRANT SELECT ON public.rides TO authenticated;
ALTER TABLE public.rides DROP CONSTRAINT rides_guest_contact_check;
DO $contact$
DECLARE b rehearsal.booking;
BEGIN
  b := rehearsal.book('public', 'a0000000-0000-4000-8000-0000000000a1', rehearsal.ride(
    '{"ride_mode": "cargo", "requester_rides_along": false, "passenger_name": "Mara Perez", "passenger_phone": "+12025550121"}'), rehearsal.package(), NULL);
  PERFORM rehearsal.expect('4 a delivery with a contact does not hand it back',
    b.written #>> '{ride,passenger_name}' = 'Mara Perez' AND rehearsal.wrong_answer(b) IS NULL, coalesce(rehearsal.wrong_answer(b), rehearsal.outcome(b)));
END $contact$;

-- 5. The ride is out of the rider's sight when it is read back: a policy that stops showing it once its
--    package dispatched it, or once a stop raised its fare. The function of before answers the row as
--    it was inserted. Now there is no answer and nothing written.
DO $unreadable$
DECLARE
  b rehearsal.booking; v_ride jsonb;
BEGIN
  ALTER POLICY r_select ON public.rides USING (customer_id = (SELECT auth.uid()) AND dispatch_round = 0);
  v_ride := rehearsal.ride('{"ride_mode": "cargo"}');
  b := rehearsal.book('public', 'a0000000-0000-4000-8000-0000000000a1', v_ride, rehearsal.package(), NULL, true);
  PERFORM rehearsal.expect('5 a delivery the rider cannot read back is refused',
    rehearsal.outcome(b) = 'P0001 ride_not_readable: No pudimos crear tu envío. Inténtalo de nuevo y, si vuelve a pasar, escribe a Soporte.', rehearsal.outcome(b));
  PERFORM rehearsal.expect('5 a delivery the rider cannot read back leaves nothing',
    rehearsal.written((v_ride ->> 'id')::uuid) = '{"ride": null, "stops": null, "package": null, "dispatch": null}', NULL);

  ALTER POLICY r_select ON public.rides USING (customer_id = (SELECT auth.uid()) AND estimated_fare_cup <= 2000);
  v_ride := rehearsal.ride();
  b := rehearsal.book('public', 'a0000000-0000-4000-8000-0000000000a1', v_ride, NULL, rehearsal.stops(1), true);
  PERFORM rehearsal.expect('5 a ride with stops the rider cannot read back is refused',
    rehearsal.outcome(b) = 'P0001 ride_not_readable: No pudimos crear tu viaje. Inténtalo de nuevo y, si vuelve a pasar, escribe a Soporte.', rehearsal.outcome(b));
  PERFORM rehearsal.expect('5 a ride with stops the rider cannot read back leaves nothing',
    rehearsal.written((v_ride ->> 'id')::uuid) = '{"ride": null, "stops": null, "package": null, "dispatch": null}', NULL);
END $unreadable$;

-- 6. Who may run them, and as whom.
SELECT rehearsal.expect('6 only authenticated may execute ' || f.fn,
         has_function_privilege('authenticated', f.fn, 'EXECUTE') AND NOT has_function_privilege('anon', f.fn, 'EXECUTE')
         AND NOT has_function_privilege('service_role', f.fn, 'EXECUTE')
         AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0), p.proacl::text),
       rehearsal.expect('6 runs as the caller, with the search_path of a request and no CR: ' || f.fn,
         NOT p.prosecdef AND p.proconfig = ARRAY['search_path=public, extensions'] AND position(chr(13) IN p.prosrc) = 0)
  FROM (VALUES ('public.create_ride_with_delivery(jsonb,jsonb,jsonb)'::regprocedure), ('public.create_ride_with_stops(jsonb,jsonb)')) AS f(fn)
  JOIN pg_proc p ON p.oid = f.fn;
