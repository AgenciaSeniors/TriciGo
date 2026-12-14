-- 00733: A delivery and its package details are created in one transaction (TG-117).
--
-- THE BUG
-- createRide (packages/api/src/services/ride.service.ts) created a delivery with two
-- requests: INSERT INTO rides, then INSERT INTO delivery_details. dispatch_ride does not
-- offer a cargo ride until its delivery_details row exists (00512: it returns
-- 'awaiting_delivery_details'), and trg_dispatch_on_delivery_details dispatches it when the
-- row lands. When the answer to the first request is lost (a bad network, the app closed
-- mid-request), the app never sends the second one: the ride stays 'searching' with no offer,
-- the rider's app keeps it alive (touch_searching_ride) and the rider cannot book anything
-- else, because one ride is already active. Measured on 2026-12-08: none of the 18 deliveries
-- so far hit it, with 0.96 to 7.28 s between the two writes.
--
-- THE FIX
-- create_ride_with_delivery(p_ride, p_delivery, p_waypoints) inserts the ride, its stops and
-- its package details in the caller's single transaction (a PostgREST RPC is one transaction).
-- If any insert fails, nothing exists. If the answer is lost after the commit, everything
-- exists and the delivery is dispatched as usual: the ride insert defers (00512), the
-- delivery_details insert dispatches it.
--
-- The stops go in before the package details, as they did when createRide made separate
-- requests: inserting a stop adds its surcharge to the ride and to the estimate snapshot
-- (trg_recalc_fare_on_waypoint_change), and inserting the details dispatches the delivery. In
-- the other order the offer went out with the fare before the surcharge and no stops, and the
-- driver app keeps that copy of an offer it already holds (cross-review TG-117, R1).
--
-- SECURITY INVOKER on purpose. The two inserts run as the caller (authenticated) with the
-- same RLS policies, column grants and triggers as the two PostgREST inserts this replaces:
-- r_insert, the fare / promo / corporate / rate-limit / one-active-ride guards on rides,
-- delivery_details_client_guard and generate_delivery_otp, on_ride_insert_dispatch and
-- trg_dispatch_on_delivery_details. Several of those triggers tell a client write from a
-- server one by current_user (00634, 00655, 00665); inside SECURITY DEFINER current_user is
-- the owner, and they would wave anything through.
--
-- The column list of each insert is the set of keys the client sent, each one checked against
-- pg_attribute and quoted with %I. The values go through jsonb_populate_record, which is how
-- PostgREST turns a JSON body into a row. So through this function a client writes exactly the
-- columns it could write with a plain insert. The ride_id of the stops and of the details is
-- always the ride just created, whatever the client sent.
--
-- search_path is public, extensions: what PostgREST gives a request (supabase/config.toml,
-- extra_search_path), so a trigger that relies on the request's path sees the same one.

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
  v_ride     public.rides;
  v_fresh    public.rides;
  v_delivery jsonb;
  v_stop     jsonb;
  v_unknown  text;
  v_cols     text;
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

  SELECT string_agg(format('%I', k), ', ' ORDER BY k) INTO v_cols
    FROM jsonb_object_keys(p_ride) AS k;
  EXECUTE format(
    'INSERT INTO public.rides (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.rides, $1) RETURNING *',
    v_cols)
    INTO v_ride USING p_ride;

  -- The stops, in the order sent, before the package details (see THE FIX above). Their own
  -- guards (trg_ride_waypoints_client_guard: at most 3, the rider's ride) and the fare recalc
  -- run as for a plain insert, and a refused stop undoes the whole booking.
  IF p_waypoints IS NOT NULL AND jsonb_typeof(p_waypoints) = 'array' THEN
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
  END IF;

  -- The package details, always for the ride just created.
  v_delivery := (p_delivery - 'ride_id') || jsonb_build_object('ride_id', v_ride.id);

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

  -- Read the ride again: the stops changed its fare and the details dispatched it.
  SELECT * INTO v_fresh FROM public.rides WHERE id = v_ride.id;
  IF FOUND THEN
    RETURN v_fresh;
  END IF;
  RETURN v_ride;
END;
$function$;

-- Only a rider's session: without a user (anon, or the service key alone) auth.uid() is NULL and
-- the function refuses. An Edge Function acting for a rider calls it with the rider's token.
REVOKE ALL ON FUNCTION public.create_ride_with_delivery(jsonb, jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_ride_with_delivery(jsonb, jsonb, jsonb) TO authenticated;

COMMENT ON FUNCTION public.create_ride_with_delivery(jsonb, jsonb, jsonb) IS
  '00733 (TG-117): creates a delivery (rides row, ride_mode cargo), its stops (ride_waypoints, before the details so the offer carries them and their surcharge) and its delivery_details row in one transaction, as the calling rider (SECURITY INVOKER, a rider session only). A lost answer can no longer leave a delivery without its details, which dispatch_ride never offers.';

-- Checks. A failed one stops the migration.
DO $check$
DECLARE
  v_fn regprocedure := 'public.create_ride_with_delivery(jsonb,jsonb,jsonb)'::regprocedure;
BEGIN
  -- One function by this name: a second one (an older two-argument version) would make a call
  -- with p_ride and p_delivery ambiguous for PostgREST.
  IF (SELECT count(*) FROM pg_catalog.pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'create_ride_with_delivery') <> 1 THEN
    RAISE EXCEPTION '00733: create_ride_with_delivery has to exist once, with (p_ride, p_delivery, p_waypoints)';
  END IF;

  IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_fn) THEN
    RAISE EXCEPTION '00733: create_ride_with_delivery must be SECURITY INVOKER: the guards on rides and delivery_details tell a client insert by current_user';
  END IF;

  IF (SELECT p.proconfig FROM pg_catalog.pg_proc p WHERE p.oid = v_fn)
     IS DISTINCT FROM ARRAY['search_path=public, extensions'] THEN
    RAISE EXCEPTION '00733: create_ride_with_delivery must run with the search_path of a request (public, extensions)';
  END IF;

  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p, LATERAL aclexplode(p.proacl) x
                 WHERE p.oid = v_fn AND x.grantee = 0 AND x.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION '00733: anon and PUBLIC may not execute create_ride_with_delivery';
  END IF;

  IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00733: authenticated has to execute create_ride_with_delivery';
  END IF;

  -- The function relies on this trigger to dispatch the delivery it creates: the ride's own
  -- insert defers a cargo ride (00512). Without it, every delivery would wait for nothing.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.delivery_details'::regclass
                    AND t.tgname = 'trg_dispatch_on_delivery_details'
                    AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')) THEN
    RAISE EXCEPTION '00733: trg_dispatch_on_delivery_details is missing or does not fire in a normal session: a delivery created here would never be offered';
  END IF;

  -- The stops add their surcharge through this trigger. Without it, a delivery with stops would
  -- be offered and charged at the fare without them.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.ride_waypoints'::regclass
                    AND t.tgname = 'trg_recalc_fare_on_waypoint_change'
                    AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')) THEN
    RAISE EXCEPTION '00733: trg_recalc_fare_on_waypoint_change is missing or does not fire in a normal session: the stops of a delivery would not reach its fare';
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';
