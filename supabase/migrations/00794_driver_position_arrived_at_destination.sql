-- 00794 (TG-356): the rider keeps seeing the driver once the driver marks "arrived at destination".
--
-- get_driver_position (00352) and get_driver_position_v2 (00741) let the rider read the driver's
-- position only while the ride is accepted, driver_en_route, arrived_at_pickup or in_progress. At
-- arrived_at_destination they raised 42501 'forbidden': the rider's map froze and, a minute
-- later, showed "Posición desactualizada" until the ride was paid. Production logs of 18-19/12.
--
-- The only change is 'arrived_at_destination' in the rider's list of statuses. Each function is
-- patched in place from its live body (pg_get_functiondef), so nothing else in it can change, and
-- CREATE OR REPLACE keeps its owner, SECURITY DEFINER, search_path and grants. A completed,
-- canceled or disputed ride, and a rider who is not on the ride, still get 'forbidden'.
-- get_driver_position_v2 may be missing (00741 not applied yet): then it is skipped, and 00741,
-- numbered before this one, creates it first wherever migrations run in order.

DO $patch$
DECLARE
  c_old constant text := $$r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')$$;
  c_new constant text := $$r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination')$$;
  v_fn  text;
  v_oid oid;
  v_src text;
  v_n   int;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.get_driver_position(uuid)', 'public.get_driver_position_v2(uuid)'] LOOP
    v_oid := to_regprocedure(v_fn);
    IF v_oid IS NULL THEN
      RAISE NOTICE '00794: % does not exist, skipped', v_fn;
      CONTINUE;
    END IF;
    v_src := pg_get_functiondef(v_oid);
    IF position(c_new IN v_src) > 0 THEN
      CONTINUE; -- already patched
    END IF;
    v_n := (length(v_src) - length(replace(v_src, c_old, ''))) / length(c_old);
    IF v_n <> 1 THEN
      RAISE EXCEPTION '00794: % has % copies of the status list, expected 1: not the body this migration knows', v_fn, v_n;
    END IF;
    EXECUTE replace(v_src, c_old, c_new);
  END LOOP;
END
$patch$;

-- Check the result, whatever the NOTICEs said.
DO $check$
DECLARE
  v_fn  text;
  v_oid oid;
BEGIN
  IF to_regprocedure('public.get_driver_position(uuid)') IS NULL THEN
    RAISE EXCEPTION '00794: get_driver_position(uuid) is missing';
  END IF;
  FOREACH v_fn IN ARRAY ARRAY['public.get_driver_position(uuid)', 'public.get_driver_position_v2(uuid)'] LOOP
    v_oid := to_regprocedure(v_fn);
    CONTINUE WHEN v_oid IS NULL;
    IF position($$'in_progress','arrived_at_destination')$$ IN (SELECT prosrc FROM pg_proc WHERE oid = v_oid)) = 0 THEN
      RAISE EXCEPTION '00794: % does not allow arrived_at_destination', v_fn;
    END IF;
    IF position('''completed''' IN (SELECT prosrc FROM pg_proc WHERE oid = v_oid)) > 0 THEN
      RAISE EXCEPTION '00794: % must not allow completed rides', v_fn;
    END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
       OR NOT EXISTS (SELECT 1 FROM pg_proc p, unnest(p.proconfig) c WHERE p.oid = v_oid AND c LIKE 'search_path=%') THEN
      RAISE EXCEPTION '00794: % must stay SECURITY DEFINER with its search_path', v_fn;
    END IF;
    IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION '00794: anon must not execute %', v_fn;
    END IF;
    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION '00794: authenticated must execute %', v_fn;
    END IF;
  END LOOP;
END
$check$;
