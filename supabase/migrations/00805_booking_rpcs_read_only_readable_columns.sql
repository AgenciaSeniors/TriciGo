-- 00805: The two booking functions hand back only what the rider may read (TG-10).
--
-- THE BUG
-- create_ride_with_delivery (00733) and create_ride_with_stops (00773) run as the rider and read
-- every column of rides twice: the insert returns the whole row, and the row is selected again at
-- the end. TG-10 lets a rider book for someone else (00769). Before that is switched on, the
-- guest's name and phone (rides.passenger_name and rides.passenger_phone) have to stop being
-- readable by authenticated: SELECT on the table is revoked and granted on every other column.
-- From then on both functions fail with "permission denied for table rides", and with them every
-- delivery and every ride with stops, whoever books and whether guest rides are on or off.
--
-- THE FIX
-- The signatures, the validation, the errors, the writes and their order stay as they were:
--   1. The insert into rides returns only the id, which the stops and the package details need.
--   2. The row handed back is read once, after every write, column by column: a column the caller
--      may not read comes back NULL instead of failing the booking. The guest's name and phone
--      always come back NULL, whatever the grants say: get_ride_guest_details and
--      get_ride_contact_info (00769) give each person what they may see.
--   3. When that row cannot be read, the function raises (P0001, DETAIL ride_not_readable) and
--      nothing is created. Until now it answered the row as inserted: without the surcharge of the
--      stops, and as if it had never been dispatched.
--
-- The list of columns comes from pg_attribute on every call. Written by hand, a column added to
-- rides later would come back NULL with no error, and the next column made private would break
-- every booking again. The lines that build it are in both functions on purpose: a shared helper
-- would need EXECUTE for authenticated, because both run as the caller, and PostgREST would offer
-- it to every client as one more RPC.
--
-- SECURITY INVOKER, as before. The inserts run with the caller's RLS policies, column grants and
-- triggers, several of which tell a client write from a server one by current_user (see 00733).
-- It also means that the final read can never return more than the caller may read.
--
-- NOT INCLUDED
-- No column is made private here, and guest rides stay off (rides_guest_booking_rollout and
-- platform_config.guest_rides_enabled, 00769).
--
-- ORDER
--   1. 00733 and 00773 first: this migration stops when one is missing. 00769 is not needed.
--   2. This one can go in at any time, with no app change: with the grants of today the answer is
--      the same row, except for the guest's contact, which createRide already drops.
--   3. The migration that takes the two columns away from authenticated goes after this one, once
--      no supported build reads rides with a wildcard.
--   4. Guest rides are switched on after that.
--
-- Rehearsal: supabase/tests/00805/run.sh

-- Each function exists once, with a body this migration knows: the one of 00733 or 00773 in git,
-- or its own (a second run). chr(13): a body pasted from Windows is the same body.
DO $guard$
DECLARE
  r      record;
  v_n    integer;
  v_body text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('create_ride_with_delivery', 'jsonb,jsonb,jsonb', '00733', 'e9f4e0dc520ac5026c68f30121863ab5', '7ed843f890417066734778d99a8fad52'),
      ('create_ride_with_stops', 'jsonb,jsonb', '00773', '9ae1671aac8e12a959fa201b4603fd43', '6cc9baf87f8256b80aa5b8e2bdccdea3')
    ) AS t(name, args, source, old_md5, new_md5)
  LOOP
    SELECT count(*) INTO v_n FROM pg_catalog.pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.name;
    IF v_n > 1 THEN
      RAISE EXCEPTION '00805: there are % functions named %, expected one', v_n, r.name;
    END IF;

    SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_body FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(format('public.%s(%s)', r.name, r.args));
    IF v_body IS NULL THEN
      RAISE EXCEPTION '00805: %(%) is missing, apply % first', r.name, r.args, r.source;
    END IF;
    IF v_body NOT IN (r.old_md5, r.new_md5) THEN
      RAISE EXCEPTION '00805: %(%) has a body this migration does not know (md5 %). Read it from the database and rebuild this change on it',
        r.name, r.args, v_body;
    END IF;
  END LOOP;
END
$guard$;

CREATE OR REPLACE FUNCTION public.create_ride_with_delivery(
  p_ride jsonb,
  p_delivery jsonb,
  p_waypoints jsonb DEFAULT NULL
)
RETURNS public.rides
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $function$
DECLARE
  v_ride_id  uuid;
  v_fresh    public.rides;
  v_delivery jsonb;
  v_stop     jsonb;
  v_unknown  text;
  v_cols     text;
  v_rows     bigint;
  v_state    text;
  v_message  text;
  v_detail   text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Inicia sesión para pedir un envío.',
      DETAIL = 'not_authenticated';
  END IF;

  IF jsonb_typeof(p_ride) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_delivery) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Faltan los datos del envío.',
      DETAIL = 'delivery_payload_invalid';
  END IF;

  -- The stops: none (NULL or a JSON null), or an array of objects. Two steps, so
  -- jsonb_array_elements never sees something that is not an array.
  IF p_waypoints IS NOT NULL AND jsonb_typeof(p_waypoints) <> 'null' THEN
    IF jsonb_typeof(p_waypoints) <> 'array' THEN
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
  END IF;

  IF p_ride ->> 'ride_mode' IS DISTINCT FROM 'cargo' THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'Esta función solo crea envíos.',
      DETAIL = 'cargo_ride_required';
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

  -- Only the id comes back: returning a column needs SELECT on it.
  SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
    FROM jsonb_object_keys(p_ride) AS k;
  EXECUTE format(
    'INSERT INTO public.rides (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.rides, $1) RETURNING id',
    v_cols)
    INTO v_ride_id USING p_ride;

  -- The stops, in the order sent, before the package details: a stop adds its surcharge to the
  -- fare and the details dispatch the delivery (00733). Their own guards
  -- (trg_ride_waypoints_client_guard: at most 3, the rider's ride) and the fare recalc run as for
  -- a plain insert, and a refused stop undoes the whole booking.
  IF p_waypoints IS NOT NULL AND jsonb_typeof(p_waypoints) = 'array' THEN
    FOR v_stop IN SELECT e FROM jsonb_array_elements(p_waypoints) WITH ORDINALITY AS t(e, n) ORDER BY n LOOP
      v_stop := (v_stop - 'ride_id') || jsonb_build_object('ride_id', v_ride_id);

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
  END IF;

  -- The package details, always for the ride just created.
  v_delivery := (p_delivery - 'ride_id') || jsonb_build_object('ride_id', v_ride_id);

  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
    FROM jsonb_object_keys(v_delivery) AS k
   WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
                      WHERE a.attrelid = 'public.delivery_details'::regclass
                        AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42703',
      MESSAGE = format('delivery_details has no column %s', v_unknown),
      DETAIL = 'delivery_column_unknown';
  END IF;

  SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
    FROM jsonb_object_keys(v_delivery) AS k;

  -- A failure here undoes the ride as well: the error leaves the function, and the caller's
  -- transaction rolls back. A failure of the data is raised again with a sentence for the rider
  -- and the original error in the hint, so the app can tell "the package details" from "the
  -- ride". A failure that says nothing about the data (connection, transaction rollback such as
  -- a deadlock, resources, lock not available, operator intervention) leaves unchanged.
  BEGIN
    EXECUTE format(
      'INSERT INTO public.delivery_details (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.delivery_details, $1)',
      v_cols)
      USING v_delivery;
  EXCEPTION WHEN OTHERS THEN
    IF left(SQLSTATE, 2) IN ('08', '40', '53', '55', '57') THEN
      RAISE;
    END IF;
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE,
                            v_message = MESSAGE_TEXT,
                            v_detail = PG_EXCEPTION_DETAIL;
    RAISE EXCEPTION USING ERRCODE = v_state,
      MESSAGE = 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.',
      DETAIL = 'delivery_details_invalid',
      HINT = left(v_message || coalesce(' (' || nullif(v_detail, '') || ')', ''), 500);
  END;

  -- The row handed back, read once every write is done: the stops changed its fare and the details
  -- dispatched it. One item per live column of rides, in table order, because the row is filled by
  -- position: the column, or a NULL of its type when it is the guest's contact (00769) or the
  -- caller may not read it.
  SELECT string_agg(
           CASE WHEN a.attname IN ('passenger_name', 'passenger_phone')
                     OR NOT has_column_privilege(a.attrelid, a.attnum, 'SELECT')
                THEN 'NULL::' || format_type(a.atttypid, a.atttypmod)
                ELSE quote_ident(a.attname) END,
           ', ' ORDER BY a.attnum) INTO v_cols
    FROM pg_catalog.pg_attribute a
   WHERE a.attrelid = 'public.rides'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  EXECUTE format('SELECT %s FROM public.rides WHERE id = $1', v_cols) INTO v_fresh USING v_ride_id;
  -- EXECUTE does not set FOUND.
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No pudimos crear tu envío. Inténtalo de nuevo y, si vuelve a pasar, escribe a Soporte.',
      DETAIL = 'ride_not_readable';
  END IF;
  RETURN v_fresh;
END;
$function$;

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
  v_ride_id uuid;
  v_fresh   public.rides;
  v_stop    jsonb;
  v_unknown text;
  v_cols    text;
  v_rows    bigint;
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

  -- Only the id comes back: returning a column needs SELECT on it.
  SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
    FROM jsonb_object_keys(p_ride) AS k;
  EXECUTE format(
    'INSERT INTO public.rides (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.rides, $1) RETURNING id',
    v_cols)
    INTO v_ride_id USING p_ride;

  -- The stops, in the order sent. Their own guards (trg_ride_waypoints_client_guard: at most 3,
  -- the rider's ride) and the fare recalc run as for a plain insert, and a refused stop undoes
  -- the whole booking.
  FOR v_stop IN SELECT e FROM jsonb_array_elements(p_waypoints) WITH ORDINALITY AS t(e, n) ORDER BY n LOOP
    v_stop := (v_stop - 'ride_id') || jsonb_build_object('ride_id', v_ride_id);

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

  -- The row handed back, read once every write is done: the stops changed its fare. One item per
  -- live column of rides, in table order, because the row is filled by position: the column, or a
  -- NULL of its type when it is the guest's contact (00769) or the caller may not read it.
  SELECT string_agg(
           CASE WHEN a.attname IN ('passenger_name', 'passenger_phone')
                     OR NOT has_column_privilege(a.attrelid, a.attnum, 'SELECT')
                THEN 'NULL::' || format_type(a.atttypid, a.atttypmod)
                ELSE quote_ident(a.attname) END,
           ', ' ORDER BY a.attnum) INTO v_cols
    FROM pg_catalog.pg_attribute a
   WHERE a.attrelid = 'public.rides'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
  EXECUTE format('SELECT %s FROM public.rides WHERE id = $1', v_cols) INTO v_fresh USING v_ride_id;
  -- EXECUTE does not set FOUND.
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No pudimos crear tu viaje. Inténtalo de nuevo y, si vuelve a pasar, escribe a Soporte.',
      DETAIL = 'ride_not_readable';
  END IF;
  RETURN v_fresh;
END;
$function$;

-- Pasted from Windows into the SQL Editor, the bodies above arrive with carriage returns.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.create_ride_with_delivery(jsonb,jsonb,jsonb)',
                              'public.create_ride_with_stops(jsonb,jsonb)']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- Only a rider's session, as before: without a user auth.uid() is NULL and both functions refuse.
REVOKE ALL ON FUNCTION public.create_ride_with_delivery(jsonb, jsonb, jsonb), public.create_ride_with_stops(jsonb, jsonb)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_ride_with_delivery(jsonb, jsonb, jsonb), public.create_ride_with_stops(jsonb, jsonb)
  TO authenticated;

COMMENT ON FUNCTION public.create_ride_with_delivery(jsonb, jsonb, jsonb) IS
  '00733 (TG-117), 00805 (TG-10): creates a delivery (rides row, ride_mode cargo), its stops (ride_waypoints, before the details so the offer carries them and their surcharge) and its delivery_details row in one transaction, as the calling rider (SECURITY INVOKER, a rider session only). Returns the ride as it is after every write, with NULL for the guest''s name and phone and for any column the caller may not read.';
COMMENT ON FUNCTION public.create_ride_with_stops(jsonb, jsonb) IS
  '00773, 00805 (TG-10): creates a ride that is not a delivery (rides row) and its stops (ride_waypoints) in one transaction, as the calling rider (SECURITY INVOKER, a rider session only). Returns the ride as it is after every write, with NULL for the guest''s name and phone and for any column the caller may not read. Deliveries use create_ride_with_delivery (00733).';

-- Checks. A failed one stops the migration.
DO $check$
DECLARE
  r      record;
  v_proc pg_catalog.pg_proc;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('public.create_ride_with_delivery(jsonb,jsonb,jsonb)'::regprocedure, '7ed843f890417066734778d99a8fad52'),
      ('public.create_ride_with_stops(jsonb,jsonb)'::regprocedure, '6cc9baf87f8256b80aa5b8e2bdccdea3')
    ) AS t(fn, new_md5)
  LOOP
    SELECT p.* INTO v_proc FROM pg_catalog.pg_proc p WHERE p.oid = r.fn;

    -- Any wildcard over rides needs SELECT on every column, the guest's contact included.
    IF v_proc.prosrc ~* '(returning|select)[[:space:]]+([a-z_]+[.])?[*]' THEN
      RAISE EXCEPTION '00805: % still reads a whole row', r.fn;
    END IF;
    IF position(chr(13) IN v_proc.prosrc) > 0 THEN
      RAISE EXCEPTION '00805: % was installed with carriage returns', r.fn;
    END IF;
    IF md5(v_proc.prosrc) <> r.new_md5 THEN
      RAISE EXCEPTION '00805: % was installed with another body than the one of this file (md5 %)', r.fn, md5(v_proc.prosrc);
    END IF;
    IF v_proc.prosecdef THEN
      RAISE EXCEPTION '00805: % must be SECURITY INVOKER: the guards on rides and its children tell a client insert by current_user', r.fn;
    END IF;
    IF v_proc.proconfig IS DISTINCT FROM ARRAY['search_path=public, extensions'] THEN
      RAISE EXCEPTION '00805: % must run with the search_path of a request (public, extensions)', r.fn;
    END IF;
    IF NOT has_function_privilege('authenticated', r.fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00805: authenticated has to execute %', r.fn;
    END IF;
    IF has_function_privilege('anon', r.fn, 'EXECUTE') OR has_function_privilege('service_role', r.fn, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM aclexplode(v_proc.proacl) x WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION '00805: anon, service_role and PUBLIC may not execute %', r.fn;
    END IF;
  END LOOP;

  -- What 00733 and 00773 rely on, checked again because a booking made here depends on it.
  FOR r IN SELECT * FROM (VALUES
      ('public.delivery_details'::regclass, 'trg_dispatch_on_delivery_details', 'a delivery would never be offered'),
      ('public.ride_waypoints'::regclass, 'trg_recalc_fare_on_waypoint_change', 'the stops would not reach the fare')
    ) AS t(tbl, trigger_name, consequence)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger g
                    WHERE g.tgrelid = r.tbl AND g.tgname = r.trigger_name
                      AND NOT g.tgisinternal AND g.tgenabled IN ('O', 'A')) THEN
      RAISE EXCEPTION '00805: % is missing or does not fire in a normal session: %', r.trigger_name, r.consequence;
    END IF;
  END LOOP;
END
$check$;

NOTIFY pgrst, 'reload schema';
