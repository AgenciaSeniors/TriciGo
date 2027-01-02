-- 00731: every change of a ride gets a version, and the driver app's trip actions return it (TG-96).
--
-- The driver app reads the same ride from several places that answer out of order: the step it
-- sent, the read-back after a step with no answer, the 5 s poll, the full sync when the app comes
-- back, the accept and its read-back. Five review rounds of TG-96 found a late answer moving the
-- trip screen back each time a new path was guarded. The app now applies a server snapshot of the
-- ride on screen only when its version is greater than the screen's, and a snapshot of another ride
-- only when it is active for the driver and newer than every active snapshot it applied.
--
-- rides.updated_at cannot be that version: enforce_ride_transition sets it only when the status
-- changes, and to now(), the start of the transaction, so a change that started earlier and
-- committed later carries the older value.
--
-- 1. rides.version: a global sequence, taken by a BEFORE INSERT OR UPDATE trigger on every row
--    written. For one ride the row lock orders the writes, so the value grows in commit order.
--    Two rides compare only through snapshots taken while each was the driver's active ride: he
--    has one at a time, and the next is written only after the previous one left him, so the later
--    ride has the greater version (the round 5 accept read-back case). A ride keeps taking versions
--    after it leaves him (a dispute, the rider's search heartbeat), so its later snapshots say
--    nothing about the order of two rides.
--    The trigger sorts last among the BEFORE triggers of rides (zz_), so the guards before it
--    (rides_client_write_guard first, 00634) never see a changed version, and a client that sends
--    one is still refused there. It is SECURITY DEFINER so a client's insert or update takes the
--    sequence without any grant on it.
-- 2. Three wrappers return what update_ride_status_v2, driver_finish_ride and complete_ride_and_pay
--    return, plus ride_version and ride_status read in the same transaction, in a statement after
--    the inner call so the read sees its update. They are SECURITY
--    INVOKER: the row is read with the caller's RLS, so a wrapper never shows a ride the caller
--    cannot read (an inner refusal returned as jsonb gets null there). Reading the version never
--    undoes the action: if that read fails, the answer goes without a version. The inner bodies are
--    not touched. Until this migration is applied the app gets PGRST202 and calls the inner function;
--    its answer has no version.
--
-- Order: after 00713. Its backfill compares every ride before and after its UPDATE, and with this
-- trigger that UPDATE also moves version, so 00713 would abort.
-- A migration that changes the signature of one of the three inner functions changes its wrapper too.

SET lock_timeout = '5s';

-- 0. What this migration stands on -----------------------------------------------------------------

DO $before$
DECLARE
  v_fn text;
  v_proc regprocedure;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
                 WHERE attrelid = 'public.rides'::regclass AND attname = 'vehicle_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION '00731: apply 00713 first (rides.vehicle_id is missing): its backfill aborts once rides.version exists';
  END IF;
  -- plpgsql resolves the inner call only when it runs: without this check a live signature that
  -- differs would leave the migration applied and every trip step failing with 42883.
  FOREACH v_fn IN ARRAY ARRAY[
    'public.update_ride_status_v2(uuid, text, double precision, double precision, boolean, boolean)',
    'public.driver_finish_ride(uuid, text, boolean)',
    'public.complete_ride_and_pay(uuid, uuid, integer, integer)'
  ] LOOP
    v_proc := to_regprocedure(v_fn);
    IF v_proc IS NULL THEN
      RAISE EXCEPTION '00731: % does not exist', v_fn;
    END IF;
    IF (SELECT p.prorettype FROM pg_proc p WHERE p.oid = v_proc) <> 'jsonb'::regtype THEN
      RAISE EXCEPTION '00731: % does not return jsonb', v_fn;
    END IF;
    IF NOT has_function_privilege('authenticated', v_proc, 'EXECUTE') THEN
      RAISE EXCEPTION '00731: authenticated cannot run %, and the wrapper runs it as the caller', v_fn;
    END IF;
  END LOOP;
END
$before$;

-- 1. The version ---------------------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS public.rides_version_seq AS bigint;
REVOKE ALL ON SEQUENCE public.rides_version_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.rides_version_seq TO service_role;

-- A constant default: no table rewrite. Rows written before this migration stay at 0 until their
-- next change.
ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.rides.version IS
  'Grows on every insert or update of the ride (global sequence rides_version_seq, trigger zz_rides_version). '
  'The driver app applies a snapshot of a ride only when its version is greater than the last one applied (TG-96).';

CREATE OR REPLACE FUNCTION public.tg_rides_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $f$
BEGIN
  NEW.version := nextval('public.rides_version_seq');
  RETURN NEW;
END
$f$;
REVOKE ALL ON FUNCTION public.tg_rides_version() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER zz_rides_version
  BEFORE INSERT OR UPDATE ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_version();

-- 2. The trip actions with the version -----------------------------------------------------------

-- plpgsql, VOLATILE and in a statement of its own after the inner call: a single SQL statement
-- would read the row with the snapshot it started with, before the inner function's update.
CREATE OR REPLACE FUNCTION public._ride_with_version(p_result jsonb, p_ride_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $f$
DECLARE
  v_version bigint;
  v_status text;
BEGIN
  -- The read runs the caller's RLS after the ride was already charged or moved. Whatever fails here
  -- must not undo that: the app then applies the answer without a version.
  BEGIN
    SELECT r.version, r.status::text INTO v_version, v_status FROM public.rides r WHERE r.id = p_ride_id;
  EXCEPTION WHEN OTHERS THEN
    v_version := NULL;
    v_status := NULL;
    RAISE WARNING '_ride_with_version: could not read the ride: % %', SQLSTATE, SQLERRM;
  END;
  RETURN coalesce(p_result, '{}'::jsonb) || jsonb_build_object('ride_version', v_version, 'ride_status', v_status);
END
$f$;
REVOKE ALL ON FUNCTION public._ride_with_version(jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._ride_with_version(jsonb, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_ride_status_versioned(
  p_ride_id uuid,
  p_new_status text,
  p_driver_lat double precision DEFAULT NULL,
  p_driver_lng double precision DEFAULT NULL,
  p_no_gps_mode boolean DEFAULT false,
  p_confirm_far boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $f$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.update_ride_status_v2(p_ride_id, p_new_status, p_driver_lat, p_driver_lng, p_no_gps_mode, p_confirm_far);
  RETURN public._ride_with_version(v_result, p_ride_id);
END
$f$;
REVOKE ALL ON FUNCTION public.update_ride_status_versioned(uuid, text, double precision, double precision, boolean, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_ride_status_versioned(uuid, text, double precision, double precision, boolean, boolean)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.driver_finish_ride_versioned(
  p_ride_id uuid,
  p_expected_status text,
  p_cash_fallback boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $f$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.driver_finish_ride(p_ride_id, p_expected_status, p_cash_fallback);
  RETURN public._ride_with_version(v_result, p_ride_id);
END
$f$;
REVOKE ALL ON FUNCTION public.driver_finish_ride_versioned(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_finish_ride_versioned(uuid, text, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.complete_ride_and_pay_versioned(
  p_ride_id uuid,
  p_driver_id uuid,
  p_actual_distance_m integer,
  p_actual_duration_s integer
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $f$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.complete_ride_and_pay(p_ride_id, p_driver_id, p_actual_distance_m, p_actual_duration_s);
  RETURN public._ride_with_version(v_result, p_ride_id);
END
$f$;
REVOKE ALL ON FUNCTION public.complete_ride_and_pay_versioned(uuid, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_ride_and_pay_versioned(uuid, uuid, integer, integer) TO authenticated, service_role;

-- 3. Checks --------------------------------------------------------------------------------------

DO $check$
DECLARE
  v_last text;
  v_fn text;
BEGIN
  -- The version trigger runs after every other BEFORE row trigger of rides.
  SELECT t.tgname INTO v_last
  FROM pg_trigger t
  WHERE t.tgrelid = 'public.rides'::regclass AND NOT t.tgisinternal
    AND (t.tgtype & 2) <> 0   -- BEFORE
    AND (t.tgtype & 1) <> 0   -- ROW
    AND (t.tgtype & 16) <> 0  -- UPDATE
  ORDER BY t.tgname COLLATE "C" DESC
  LIMIT 1;
  IF v_last IS DISTINCT FROM 'zz_rides_version' THEN
    RAISE EXCEPTION '00731: the last BEFORE UPDATE trigger of rides is %, not zz_rides_version', v_last;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND tgname = 'zz_rides_version' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00731: zz_rides_version is missing or disabled';
  END IF;
  -- No client takes the sequence directly, and anon runs none of the new functions.
  IF has_sequence_privilege('authenticated', 'public.rides_version_seq', 'USAGE')
     OR has_sequence_privilege('anon', 'public.rides_version_seq', 'USAGE') THEN
    RAISE EXCEPTION '00731: clients must not use rides_version_seq';
  END IF;
  FOREACH v_fn IN ARRAY ARRAY[
    'public.update_ride_status_versioned(uuid, text, double precision, double precision, boolean, boolean)',
    'public.driver_finish_ride_versioned(uuid, text, boolean)',
    'public.complete_ride_and_pay_versioned(uuid, uuid, integer, integer)',
    'public._ride_with_version(jsonb, uuid)'
  ] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00731: anon can run %', v_fn;
    END IF;
    IF NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00731: authenticated cannot run %', v_fn;
    END IF;
    IF (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = v_fn::regprocedure) THEN
      RAISE EXCEPTION '00731: % must be SECURITY INVOKER', v_fn;
    END IF;
  END LOOP;
  IF NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'public.tg_rides_version()'::regprocedure) THEN
    RAISE EXCEPTION '00731: tg_rides_version must be SECURITY DEFINER';
  END IF;
END
$check$;

NOTIFY pgrst, 'reload schema';

RESET lock_timeout;
