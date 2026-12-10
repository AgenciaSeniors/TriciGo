-- Checks of 00731 (ride version). Each failed check inserts a row into rehearsal._t_fail.
-- Driver d1 drives ride ...01 (written before the migration); customer c1 asks for it.
SET client_min_messages = warning;

CREATE OR REPLACE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;
GRANT EXECUTE ON FUNCTION rehearsal.fail(text, text) TO PUBLIC;

CREATE OR REPLACE FUNCTION rehearsal.as_user(p_role text, p_uid text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
END $$;

-- V1: the column exists, and a ride written before the migration starts at 0.
DO $t$
DECLARE v bigint;
BEGIN
  SELECT version INTO v FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  IF v IS DISTINCT FROM 0 THEN PERFORM rehearsal.fail('V1 an old ride starts at version 0', v::text); END IF;
EXCEPTION WHEN undefined_column THEN PERFORM rehearsal.fail('V1 rides.version exists', SQLERRM);
END $t$;

-- V2: a customer's insert takes a version from the sequence, without any grant on it, and a
-- version the customer sends is not kept.
DO $t$
DECLARE v bigint;
BEGIN
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000c2');
  INSERT INTO public.rides (id, customer_id, version)
  VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c2', 999999999);
  SELECT version INTO v FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  RESET ROLE;
  IF coalesce(v, 0) <= 0 THEN PERFORM rehearsal.fail('V2 an insert takes a version', coalesce(v::text, 'null')); END IF;
  IF v = 999999999 THEN PERFORM rehearsal.fail('V2 a version sent with an insert is not kept', NULL); END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('V2 an insert by a customer works and takes a version', SQLERRM);
END $t$;

-- V3: every update raises it, also two updates in one transaction (as the ride RPCs and the crons
-- write, under their owner postgres); a version sent that way is overwritten.
DO $t$
DECLARE v0 bigint; v1 bigint; v2 bigint; v3 bigint;
BEGIN
  SELECT version INTO v0 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  SET LOCAL ROLE postgres;
  UPDATE public.rides SET status = 'driver_en_route' WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT version INTO v1 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  UPDATE public.rides SET status = 'arrived_at_pickup' WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT version INTO v2 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  UPDATE public.rides SET version = 999999999 WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT version INTO v3 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  RESET ROLE;
  IF NOT (v1 > v0 AND v2 > v1 AND v3 > v2) THEN
    PERFORM rehearsal.fail('V3 each update raises the version', format('%s %s %s %s', v0, v1, v2, v3));
  END IF;
  IF v3 = 999999999 THEN PERFORM rehearsal.fail('V3 a version sent by the owner is overwritten', NULL); END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('V3 the owner''s updates work and raise the version', SQLERRM);
END $t$;

-- V3b: an app's raw update that sends a version is refused by the 00634 guard, and the row keeps
-- its version.
DO $t$
DECLARE v0 bigint; v1 bigint; v_detail text;
BEGIN
  SELECT version INTO v0 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  BEGIN
    PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000d1');
    UPDATE public.rides SET version = 999999999 WHERE id = '00000000-0000-4000-8000-000000000001';
    RESET ROLE;
    PERFORM rehearsal.fail('V3b an app cannot send a version', 'the update went through');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RESET ROLE;
    IF v_detail IS DISTINCT FROM 'ride_column_via_rpc' THEN
      PERFORM rehearsal.fail('V3b the guard refuses a version sent by an app', coalesce(v_detail, SQLERRM));
    END IF;
  END;
  SELECT version INTO v1 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  IF v1 IS DISTINCT FROM v0 THEN PERFORM rehearsal.fail('V3b the refused update leaves the version', format('%s %s', v0, v1)); END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('V3b an app''s version is refused', SQLERRM);
END $t$;

-- V4: the sequence is global: a later change of another ride has a greater version.
DO $t$
DECLARE va bigint; vb bigint;
BEGIN
  UPDATE public.rides SET touched_by = 'x' WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT version INTO va FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  UPDATE public.rides SET touched_by = 'y' WHERE id = '00000000-0000-4000-8000-000000000002';
  SELECT version INTO vb FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  IF NOT (vb > va) THEN PERFORM rehearsal.fail('V4 versions grow across rides', format('%s %s', va, vb)); END IF;
EXCEPTION WHEN OTHERS THEN PERFORM rehearsal.fail('V4 versions grow across rides', SQLERRM);
END $t$;

-- V5: the version trigger runs after the other BEFORE triggers (they still run).
DO $t$
DECLARE v_by text;
BEGIN
  UPDATE public.rides SET status = 'in_progress' WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT touched_by INTO v_by FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  IF v_by IS DISTINCT FROM 'trg_enforce_ride_transition' THEN
    PERFORM rehearsal.fail('V5 the earlier BEFORE triggers still run, in name order', v_by);
  END IF;
  IF (SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal
      AND (tgtype & 2) <> 0 AND (tgtype & 16) <> 0 ORDER BY tgname COLLATE "C" DESC LIMIT 1) IS DISTINCT FROM 'zz_rides_version' THEN
    PERFORM rehearsal.fail('V5 zz_rides_version is the last BEFORE UPDATE trigger', NULL);
  END IF;
END $t$;

-- V6: the app's own raw write still works: the customer shares the trip link (share_token is one
-- of the client columns of 00634). The guard runs before the version trigger, so it sees no
-- version change; if the version were set first, the guard would refuse this update.
DO $t$
DECLARE v0 bigint; v1 bigint; tok text;
BEGIN
  SELECT version INTO v0 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000c1');
  UPDATE public.rides SET share_token = 'abc123' WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT version, share_token INTO v1, tok FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  RESET ROLE;
  IF tok IS DISTINCT FROM 'abc123' THEN PERFORM rehearsal.fail('V6 the customer''s share_token update is kept', tok); END IF;
  IF NOT (v1 > v0) THEN PERFORM rehearsal.fail('V6 the share_token update raises the version', format('%s %s', v0, v1)); END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('V6 the customer can share the trip link', SQLERRM);
END $t$;

-- V7: the rider's search heartbeat (touch_searching_ride, SECURITY DEFINER) still works.
DO $t$
DECLARE v0 bigint; v1 bigint; seen timestamptz;
BEGIN
  SELECT version INTO v0 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000c2');
  PERFORM public.touch_searching_ride('00000000-0000-4000-8000-000000000002');
  RESET ROLE;
  SELECT version, searching_seen_at INTO v1, seen FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  IF seen IS NULL THEN PERFORM rehearsal.fail('V7 touch_searching_ride writes the heartbeat', NULL); END IF;
  IF NOT (v1 > v0) THEN PERFORM rehearsal.fail('V7 the heartbeat raises the version', format('%s %s', v0, v1)); END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('V7 touch_searching_ride works for the rider', SQLERRM);
END $t$;

-- V8: the service role (Edge Functions) still writes rides and takes a version.
DO $t$
DECLARE v0 bigint; v1 bigint;
BEGIN
  SELECT version INTO v0 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  SET LOCAL ROLE service_role;
  UPDATE public.rides SET touched_by = 'service' WHERE id = '00000000-0000-4000-8000-000000000002';
  RESET ROLE;
  SELECT version INTO v1 FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  IF NOT (v1 > v0) THEN PERFORM rehearsal.fail('V8 a service role update raises the version', format('%s %s', v0, v1)); END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('V8 the service role can update a ride', SQLERRM);
END $t$;

-- W1: update_ride_status_versioned returns the inner answer plus the version and status after it.
DO $t$
DECLARE r jsonb; v bigint;
BEGIN
  UPDATE public.rides SET status = 'driver_en_route' WHERE id = '00000000-0000-4000-8000-000000000001';
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000d1');
  r := public.update_ride_status_versioned('00000000-0000-4000-8000-000000000001', 'arrived_at_pickup', 23.1, -82.3);
  SELECT version INTO v FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  RESET ROLE;
  IF (r->>'success')::boolean IS NOT TRUE THEN PERFORM rehearsal.fail('W1 the inner answer is kept', r::text); END IF;
  IF (r->>'ride_version')::bigint IS DISTINCT FROM v THEN
    PERFORM rehearsal.fail('W1 ride_version is the version after the step', format('%s vs %s', r->>'ride_version', v));
  END IF;
  IF r->>'ride_status' IS DISTINCT FROM 'arrived_at_pickup' THEN PERFORM rehearsal.fail('W1 ride_status is the status after the step', r::text); END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('W1 update_ride_status_versioned works for the driver', SQLERRM);
END $t$;

-- W2: driver_finish_ride_versioned: the version after both updates of the inner call.
DO $t$
DECLARE r jsonb; v bigint;
BEGIN
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000d1');
  r := public.driver_finish_ride_versioned('00000000-0000-4000-8000-000000000001', 'arrived_at_pickup', false);
  SELECT version INTO v FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000001';
  RESET ROLE;
  IF r->>'status' IS DISTINCT FROM 'completed' OR (r->>'final_fare_cup')::int IS DISTINCT FROM 2600 THEN
    PERFORM rehearsal.fail('W2 the inner answer is kept', r::text);
  END IF;
  IF (r->>'ride_version')::bigint IS DISTINCT FROM v OR r->>'ride_status' IS DISTINCT FROM 'completed' THEN
    PERFORM rehearsal.fail('W2 the version and status after the finish', r::text || ' row ' || v);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('W2 driver_finish_ride_versioned works for the driver', SQLERRM);
END $t$;

-- W3: complete_ride_and_pay_versioned.
DO $t$
DECLARE r jsonb; v bigint;
BEGIN
  UPDATE public.rides SET status = 'arrived_at_destination', driver_id = '00000000-0000-4000-8000-0000000000d1'
  WHERE id = '00000000-0000-4000-8000-000000000002';
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000d1');
  r := public.complete_ride_and_pay_versioned('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000d1', 2500, 600);
  SELECT version INTO v FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  RESET ROLE;
  IF (r->>'final_fare_cup')::int IS DISTINCT FROM 2600 OR (r->>'ride_version')::bigint IS DISTINCT FROM v
     OR r->>'ride_status' IS DISTINCT FROM 'completed' THEN
    PERFORM rehearsal.fail('W3 complete_ride_and_pay_versioned returns the answer, version and status', r::text || ' row ' || v);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('W3 complete_ride_and_pay_versioned works for the driver', SQLERRM);
END $t$;

-- W4: a ride the caller cannot read: the inner refusal comes back, without its version or status.
DO $t$
DECLARE r jsonb;
BEGIN
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000d9');
  r := public.driver_finish_ride_versioned('00000000-0000-4000-8000-000000000001', 'in_progress', false);
  RESET ROLE;
  IF r->>'status' IS DISTINCT FROM 'refused' THEN PERFORM rehearsal.fail('W4 the inner refusal is kept', r::text); END IF;
  IF r->'ride_version' <> 'null'::jsonb OR r->'ride_status' <> 'null'::jsonb THEN
    PERFORM rehearsal.fail('W4 no version or status of a ride the caller cannot read', r::text);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('W4 a refused call answers', SQLERRM);
END $t$;

-- W5: an inner error is not swallowed.
DO $t$
BEGIN
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000d1');
  PERFORM public.update_ride_status_versioned('00000000-0000-4000-8000-000000000001', 'boom');
  RESET ROLE;
  PERFORM rehearsal.fail('W5 an inner error reaches the caller', 'no error');
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  IF SQLERRM NOT LIKE '%Forbidden%' THEN PERFORM rehearsal.fail('W5 an inner error reaches the caller', SQLERRM); END IF;
END $t$;

-- W6: the version read runs the caller's RLS after the charge. If a policy helper breaks there, the
-- charge stays and the answer comes back without a version.
DO $t$
DECLARE r jsonb; st text;
BEGIN
  UPDATE public.rides SET status = 'arrived_at_destination' WHERE id = '00000000-0000-4000-8000-000000000002';
  EXECUTE $q$CREATE FUNCTION rehearsal.broken_helper() RETURNS boolean LANGUAGE plpgsql AS $h$
             BEGIN RAISE EXCEPTION 'policy helper broke'; END $h$ $q$;
  ALTER POLICY r_select ON public.rides USING (rehearsal.broken_helper());
  PERFORM rehearsal.as_user('authenticated', '00000000-0000-4000-8000-0000000000d1');
  r := public.complete_ride_and_pay_versioned('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000d1', 2500, 600);
  RESET ROLE;
  SELECT status::text INTO st FROM public.rides WHERE id = '00000000-0000-4000-8000-000000000002';
  IF st IS DISTINCT FROM 'completed' THEN PERFORM rehearsal.fail('W6 the charge stays when the version read fails', st); END IF;
  IF (r->>'final_fare_cup')::int IS DISTINCT FROM 2600 OR r->'ride_version' <> 'null'::jsonb THEN
    PERFORM rehearsal.fail('W6 the inner answer comes back without a version', r::text);
  END IF;
  ALTER POLICY r_select ON public.rides USING (customer_id = (SELECT auth.uid()) OR driver_id = (SELECT auth.uid()));
  DROP FUNCTION rehearsal.broken_helper();
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM rehearsal.fail('W6 a broken policy helper does not undo the charge', SQLERRM);
END $t$;

-- P1: permissions.
DO $t$
DECLARE fn text;
BEGIN
  IF to_regclass('public.rides_version_seq') IS NULL THEN
    PERFORM rehearsal.fail('P1 rides_version_seq exists', NULL);
  ELSIF has_sequence_privilege('authenticated', 'public.rides_version_seq', 'USAGE')
     OR has_sequence_privilege('anon', 'public.rides_version_seq', 'USAGE') THEN
    PERFORM rehearsal.fail('P1 clients have no right on rides_version_seq', NULL);
  END IF;
  FOREACH fn IN ARRAY ARRAY[
    'public.update_ride_status_versioned(uuid, text, double precision, double precision, boolean, boolean)',
    'public.driver_finish_ride_versioned(uuid, text, boolean)',
    'public.complete_ride_and_pay_versioned(uuid, uuid, integer, integer)'
  ] LOOP
    IF to_regprocedure(fn) IS NULL THEN
      PERFORM rehearsal.fail('P1 exists: ' || fn, NULL);
    ELSIF has_function_privilege('anon', fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', fn, 'EXECUTE')
       OR NOT has_function_privilege('service_role', fn, 'EXECUTE') THEN
      PERFORM rehearsal.fail('P1 only authenticated and service_role run ' || fn, NULL);
    END IF;
  END LOOP;
END $t$;
