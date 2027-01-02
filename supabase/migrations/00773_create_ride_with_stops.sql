-- 00773: A ride and its stops are created in one transaction (TG-10, cross-review B1).
--
-- THE BUG
-- createRide (packages/api/src/services/ride.service.ts) creates a ride with stops in two
-- requests: INSERT INTO rides, then INSERT INTO ride_waypoints. The ride is created at the
-- quoted fare minus the stops' surcharge, and trg_recalc_fare_on_waypoint_change adds the
-- surcharge back when the stops land (00633). When the answer to the first request is lost (a
-- bad network, the app closed), the second one may never be sent: the ride searches without
-- its stops and at the fare without them (2000 CUP for a 2500 CUP quote with one stop), and the
-- rider's app shows and follows that ride. createRide keeps what it needs to finish the booking
-- in memory only, so a restarted app cannot finish it either (cross-review of PR #1502, B1).
--
-- THE FIX
-- create_ride_with_stops(p_ride, p_waypoints) inserts the ride and its stops in the caller's
-- single transaction (a PostgREST RPC is one transaction). If any insert fails, nothing exists.
-- If the answer is lost after the commit, the ride exists with its stops and its full fare, and
-- the app finds it as it finds any active ride. It is the first half of
-- create_ride_with_delivery (00733), for a ride that is not a delivery: a delivery keeps using
-- 00733, which also writes its package details.
--
-- SECURITY INVOKER on purpose, as 00733: the inserts run as the caller (authenticated) with the
-- same RLS policies, column grants and triggers as the two PostgREST inserts this replaces
-- (r_insert, the fare / promo / corporate / guest / rate-limit / one-active-ride guards on rides,
-- trg_ride_waypoints_client_guard and the fare recalc on ride_waypoints). Several of those
-- triggers tell a client write from a server one by current_user; inside SECURITY DEFINER
-- current_user is the owner, and they would wave anything through.
--
-- The column list of each insert is the set of keys the client sent, each one checked against
-- pg_attribute and quoted with %I; the values go through jsonb_populate_record, as PostgREST
-- does with a JSON body. So through this function a client writes exactly the columns it could
-- write with a plain insert. The ride_id of the stops is always the ride just created.
--
-- Known and unchanged: the ride's own insert dispatches it (on_ride_insert_dispatch), before the
-- stops, so the push of a new offer carries the fare without the stops' surcharge, as it does
-- today. The offer, the ride and its stops become visible together at the commit.
--
-- search_path is public, extensions: what PostgREST gives a request.

CREATE OR REPLACE FUNCTION public.create_ride_with_stops(
  p_ride jsonb,
  p_waypoints jsonb
)
RETURNS public.rides
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $function$
DECLARE
  v_ride    public.rides;
  v_fresh   public.rides;
  v_stop    jsonb;
  v_unknown text;
  v_cols    text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Inicia sesión para pedir un viaje.',
      DETAIL = 'not_authenticated';
  END IF;

  IF jsonb_typeof(p_ride) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Faltan los datos del viaje.',
      DETAIL = 'ride_payload_invalid';
  END IF;

  -- The stops: an array of one or more objects. A ride without stops is a plain insert. Two
  -- steps, so jsonb_array_elements never sees something that is not an array.
  IF jsonb_typeof(p_waypoints) IS DISTINCT FROM 'array' OR jsonb_array_length(p_waypoints) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Faltan los datos de las paradas.',
      DETAIL = 'waypoints_payload_invalid';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_waypoints) AS e
              WHERE jsonb_typeof(e) IS DISTINCT FROM 'object') THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Faltan los datos de las paradas.',
      DETAIL = 'waypoints_payload_invalid';
  END IF;

  -- A delivery goes through create_ride_with_delivery (00733), with its package details:
  -- created here, it would wait forever for details that never come (00512).
  IF p_ride ->> 'ride_mode' = 'cargo' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Un envío se pide con sus datos del paquete.',
      DETAIL = 'cargo_ride_not_allowed';
  END IF;

  -- The ride. Every key has to be a column of rides: PostgREST refuses an unknown one too.
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
    FROM jsonb_object_keys(p_ride) AS k
   WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
                      WHERE a.attrelid = 'public.rides'::regclass
                        AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42703',
      MESSAGE = format('rides has no column %s', v_unknown),
      DETAIL = 'ride_column_unknown';
  END IF;

  SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
    FROM jsonb_object_keys(p_ride) AS k;
  EXECUTE format(
    'INSERT INTO public.rides (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.rides, $1) RETURNING *',
    v_cols)
    INTO v_ride USING p_ride;

  -- The stops, in the order sent. Their own guards (trg_ride_waypoints_client_guard: at most 3,
  -- the rider's ride) and the fare recalc run as for a plain insert, and a refused stop undoes
  -- the whole booking.
  FOR v_stop IN SELECT e FROM jsonb_array_elements(p_waypoints) WITH ORDINALITY AS t(e, n) ORDER BY n LOOP
    v_stop := (v_stop - 'ride_id') || jsonb_build_object('ride_id', v_ride.id);

    SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
      FROM jsonb_object_keys(v_stop) AS k
     WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
                        WHERE a.attrelid = 'public.ride_waypoints'::regclass
                          AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);
    IF v_unknown IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '42703',
        MESSAGE = format('ride_waypoints has no column %s', v_unknown),
        DETAIL = 'waypoint_column_unknown';
    END IF;

    SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
      FROM jsonb_object_keys(v_stop) AS k;
    EXECUTE format(
      'INSERT INTO public.ride_waypoints (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.ride_waypoints, $1)',
      v_cols)
      USING v_stop;
  END LOOP;

  -- Read the ride again: the stops changed its fare.
  SELECT * INTO v_fresh FROM public.rides WHERE id = v_ride.id;
  IF FOUND THEN
    RETURN v_fresh;
  END IF;
  RETURN v_ride;
END;
$function$;

-- Only a rider's session: without a user (anon, or the service key alone) auth.uid() is NULL and
-- the function refuses.
REVOKE ALL ON FUNCTION public.create_ride_with_stops(jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_ride_with_stops(jsonb, jsonb) TO authenticated;

COMMENT ON FUNCTION public.create_ride_with_stops(jsonb, jsonb) IS
  '00773 (TG-10): creates a ride that is not a delivery (rides row) and its stops (ride_waypoints) in one transaction, as the calling rider (SECURITY INVOKER, a rider session only). A lost answer can no longer leave a ride searching without its stops and at the fare without their surcharge. Deliveries use create_ride_with_delivery (00733).';

-- Checks. A failed one stops the migration.
DO $check$
DECLARE
  v_fn regprocedure := 'public.create_ride_with_stops(jsonb,jsonb)'::regprocedure;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'create_ride_with_stops') <> 1 THEN
    RAISE EXCEPTION '00773: create_ride_with_stops has to exist once, with (p_ride, p_waypoints)';
  END IF;

  IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_fn) THEN
    RAISE EXCEPTION '00773: create_ride_with_stops must be SECURITY INVOKER: the guards on rides and ride_waypoints tell a client insert by current_user';
  END IF;

  IF (SELECT p.proconfig FROM pg_catalog.pg_proc p WHERE p.oid = v_fn)
     IS DISTINCT FROM ARRAY['search_path=public, extensions'] THEN
    RAISE EXCEPTION '00773: create_ride_with_stops must run with the search_path of a request (public, extensions)';
  END IF;

  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p, LATERAL aclexplode(p.proacl) x
                 WHERE p.oid = v_fn AND x.grantee = 0 AND x.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION '00773: anon, service_role and PUBLIC may not execute create_ride_with_stops';
  END IF;

  IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00773: authenticated has to execute create_ride_with_stops';
  END IF;

  -- The stops add their surcharge through this trigger: the ride is created at the quote minus
  -- that surcharge. Without it, a ride with stops would be charged as if it had none.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.ride_waypoints'::regclass
                    AND t.tgname = 'trg_recalc_fare_on_waypoint_change'
                    AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')) THEN
    RAISE EXCEPTION '00773: trg_recalc_fare_on_waypoint_change is missing or does not fire in a normal session: the stops of a ride would not reach its fare';
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';
