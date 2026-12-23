-- Checks of the rehearsal of 00794: who may read a driver's position, by the status of the ride.
SET client_min_messages = warning;

-- A driver (e1) with a point, a passenger (c1) whose ride status each case sets, a stranger (c2).
INSERT INTO public.users (id, role) VALUES
  ('00000000-0000-4000-8000-0000000000d1', 'driver'),
  ('00000000-0000-4000-8000-0000000000c1', 'customer'), ('00000000-0000-4000-8000-0000000000c2', 'customer');
INSERT INTO public.driver_profiles (id, user_id, is_online, current_location) VALUES
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000d1', true,
   ST_SetSRID(ST_MakePoint(-82.10, 23.10), 4326)::geography);
INSERT INTO public.rides (id, customer_id, driver_id, status) VALUES
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000e1', 'in_progress');

CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

-- 'ok' when the function answered with one row at the driver's point (-82.10, 23.10),
-- 'no row' when it answered with none, 'wrong point (lat,lng)' when the row is somewhere else,
-- else the SQLSTATE. A refusal and an empty answer both leave the rider's map without the driver.
CREATE FUNCTION rehearsal.ask(p_fn text, p_role text, p_sub text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; v_rows int; v_lat double precision; v_lng double precision;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub, ''), true);
  PERFORM set_config('role', p_role, true);
  BEGIN
    EXECUTE format('SELECT count(*) OVER (), latitude::double precision, longitude::double precision FROM public.%I($1) LIMIT 1', p_fn)
      INTO v_rows, v_lat, v_lng USING '00000000-0000-4000-8000-0000000000e1'::uuid;
    v := CASE
      WHEN v_rows IS NULL THEN 'no row'
      WHEN v_rows <> 1 THEN format('%s rows', v_rows)
      WHEN abs(v_lat - 23.10) < 1e-9 AND abs(v_lng - (-82.10)) < 1e-9 THEN 'ok'
      ELSE format('wrong point (%s,%s)', v_lat, v_lng)
    END;
  EXCEPTION WHEN OTHERS THEN v := SQLSTATE;
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
END $$;

DO $t$
DECLARE c record; f text; v text;
BEGIN
  FOREACH f IN ARRAY ARRAY['get_driver_position', 'get_driver_position_v2'] LOOP
    FOR c IN SELECT * FROM (VALUES
      ('accepted', 'ok'), ('driver_en_route', 'ok'), ('arrived_at_pickup', 'ok'), ('in_progress', 'ok'),
      ('arrived_at_destination', 'ok'),
      ('completed', '42501'), ('canceled', '42501'), ('disputed', '42501'), ('searching', '42501')) AS x(status, want)
    LOOP
      UPDATE public.rides SET status = c.status::public.ride_status WHERE id = '00000000-0000-4000-8000-0000000000f1';
      v := rehearsal.ask(f, 'authenticated', '00000000-0000-4000-8000-0000000000c1');
      PERFORM rehearsal.t(format('S %s: the passenger at %s gets %s', f, c.status, c.want), v = c.want, v);
    END LOOP;

    UPDATE public.rides SET status = 'arrived_at_destination' WHERE id = '00000000-0000-4000-8000-0000000000f1';
    v := rehearsal.ask(f, 'authenticated', '00000000-0000-4000-8000-0000000000c2');
    PERFORM rehearsal.t(format('X %s: a stranger at arrived_at_destination is refused', f), v = '42501', v);
    v := rehearsal.ask(f, 'anon', NULL);
    PERFORM rehearsal.t(format('X %s: anon is refused', f), v <> 'ok', v);
    v := rehearsal.ask(f, 'authenticated', '00000000-0000-4000-8000-0000000000d1');
    PERFORM rehearsal.t(format('X %s: the driver himself still reads it', f), v = 'ok', v);
  END LOOP;

  PERFORM rehearsal.t('G grants unchanged: anon cannot, authenticated can execute both',
    (SELECT bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND p.prosecdef)
       FROM pg_proc p WHERE p.oid IN ('public.get_driver_position(uuid)'::regprocedure, 'public.get_driver_position_v2(uuid)'::regprocedure)));
END
$t$;
