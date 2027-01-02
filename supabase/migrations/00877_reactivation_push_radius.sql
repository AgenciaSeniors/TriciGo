-- 00877_reactivation_push_radius.sql
--
-- The reminder "Un pasajero está buscando moto / Conéctate" only wakes drivers who are near (TG-33).
--
-- notify_offline_drivers_for_searching_rides() had no geographic filter: one ride in Havana woke
-- every offline driver of the country with that vehicle. A driver in Santiago never gets the offer
-- (dispatch reaches dispatch_max_radius_m, 50 km), and the reminder still used up his 30 minutes of
-- rest, one of his two a day, and his streak of ignored ones.
--
-- From here a driver gets it only if the SAME searching ride he can take also starts near him:
--   * his last known position is within reactivation_push_radius_km (30) of its pickup;
--   * or he has no known position, and the province of his profile is the pickup's. If either of the
--     two provinces cannot be known, he gets it as before.
-- reactivation_push_radius_km = 0 is no limit, as before. Everything else of the function stays:
-- vehicle, parcel, seats, blocks, test accounts, rest, daily cap and streak. A driver who is left out
-- is not counted in driver_reactivation_pushes, so a ride near him still reaches him.
--
-- What changes in the database: one helper, _province_iso_from_value, the patch of that one function
-- over its live body (production on 2027-01-01, md5 63ae1dd2...), and one row of platform_config.
-- No table changes and no row of a person is touched.
-- Rehearsal: supabase/tests/00877/run.sh (none: RED; with this file: GREEN, applied twice).

-- 1. The province of a driver's profile, as the ISO code of its polygon -----------------------
-- driver_profiles.province holds the option the app saves (la_habana); cuba_admin_areas, the ISO code
-- (CU-03). The same pairs as packages/utils/src/cuba-geo.ts, and a test compares the two lists.
-- Anything else, and an empty text, is NULL: not known.
CREATE OR REPLACE FUNCTION public._province_iso_from_value(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE p_value
    WHEN 'pinar_del_rio' THEN 'CU-01'
    WHEN 'la_habana' THEN 'CU-03'
    WHEN 'matanzas' THEN 'CU-04'
    WHEN 'villa_clara' THEN 'CU-05'
    WHEN 'cienfuegos' THEN 'CU-06'
    WHEN 'sancti_spiritus' THEN 'CU-07'
    WHEN 'ciego_de_avila' THEN 'CU-08'
    WHEN 'camaguey' THEN 'CU-09'
    WHEN 'las_tunas' THEN 'CU-10'
    WHEN 'holguin' THEN 'CU-11'
    WHEN 'granma' THEN 'CU-12'
    WHEN 'santiago_de_cuba' THEN 'CU-13'
    WHEN 'guantanamo' THEN 'CU-14'
    WHEN 'artemisa' THEN 'CU-15'
    WHEN 'mayabeque' THEN 'CU-16'
    WHEN 'isla_de_la_juventud' THEN 'CU-99'
  END
$function$;
REVOKE ALL ON FUNCTION public._province_iso_from_value(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._province_iso_from_value(text) TO service_role;

-- 2. The radius, in Settings -> Platform config ------------------------------------------------
-- A value saved in the panel stays.
INSERT INTO public.platform_config (key, value) VALUES ('reactivation_push_radius_km', '30'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 3. The patch, over the live body only ----------------------------------------------------------
DO $patch$
DECLARE
  c_fn     constant regprocedure := 'public.notify_offline_drivers_for_searching_rides()'::regprocedure;
  c_before constant text := '63ae1dd2e2d6c203204842c1ea909b47';
  c_after  constant text := '85ecf9662a689073ca020e3530eb9395';
  v_md5    text;
  v_def    text;
  v_old    text[];
  v_new    text[];
  v_times  integer;
BEGIN
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5 FROM pg_proc p WHERE p.oid = c_fn;
  IF v_md5 NOT IN (c_before, c_after) THEN
    RAISE EXCEPTION '00877: notify_offline_drivers_for_searching_rides has an unknown body (md5 %). Start again from the live body.', v_md5;
  END IF;
  -- Without the carriage returns that a copy pasted from Windows brings.
  v_def := replace(pg_get_functiondef(c_fn), chr(13), '');

  IF v_md5 = c_before THEN
    v_old := ARRAY[
$t$  v_today         DATE;  -- 00714
$t$,
$t$  -- One push batch per vehicle-type label so the copy can name the service.
$t$,
$t$    -- outside their reactivation cooldown. No geographic filter — the user's
    -- explicit choice while the whole fleet is in Havana (conscious debt:
    -- add a radius when multi-province supply exists).
$t$,
$t$          AND public._chosen_vehicle_carries(r2, dp.id)  -- 00861: with seats for everyone
$t$];
    v_new := ARRAY[
$t$  v_today         DATE;  -- 00714
  v_radius_m      DOUBLE PRECISION;  -- 00877
  v_pickup_iso    JSONB;             -- 00877
$t$,
$t$  -- 00877 (TG-33): how far from the pickup the reminder goes. 0 = no limit. 2000 km is all of Cuba.
  v_radius_m := LEAST(GREATEST(0, get_platform_config_numeric('reactivation_push_radius_km', 30)), 2000) * 1000;  -- 00877
  -- 00877: the province of each pickup, read once per ride and not once per driver. Only a driver
  -- with no known position needs it.
  IF v_radius_m > 0 THEN
    SELECT jsonb_object_agg(r.id, (
             SELECT a.iso_code FROM cuba_admin_areas a
              WHERE a.admin_level = 4 AND ST_Covers(a.geom, r.pickup_location::geometry)
              ORDER BY a.id LIMIT 1))
      INTO v_pickup_iso
      FROM rides r
     WHERE r.status = 'searching'
       AND public._ride_search_started_at(r) <= now() - make_interval(secs => v_after_s);
  END IF;

  -- One push batch per vehicle-type label so the copy can name the service.
$t$,
$t$    -- outside their reactivation cooldown. 00877: and near the pickup of a ride
    -- of this group that they can take (reactivation_push_radius_km).
$t$,
$t$          AND public._chosen_vehicle_carries(r2, dp.id)  -- 00861: with seats for everyone
          -- 00877 (TG-33): near this same pickup. With no known position, his province has to be the
          -- pickup's; if either one is not known, he gets it as before.
          AND (v_radius_m = 0
               OR ST_DWithin(dp.current_location, r2.pickup_location, v_radius_m)
               OR (dp.current_location IS NULL
                   AND COALESCE(public._province_iso_from_value(dp.province) = v_pickup_iso ->> r2.id::text, true)))  -- 00877
$t$];
    FOR i IN 1 .. array_length(v_old, 1) LOOP
      v_old[i] := replace(v_old[i], chr(13), '');
      v_times := (length(v_def) - length(replace(v_def, v_old[i], ''))) / length(v_old[i]);
      IF v_times <> 1 THEN
        RAISE EXCEPTION '00877: text % is in the live body % times, not once', i, v_times;
      END IF;
      v_def := replace(v_def, v_old[i], replace(v_new[i], chr(13), ''));
    END LOOP;
  END IF;
  EXECUTE v_def;  -- CREATE OR REPLACE: it keeps the owner, the grants, SECURITY DEFINER and search_path

  -- The helper, pasted from Windows too.
  EXECUTE replace(pg_get_functiondef('public._province_iso_from_value(text)'::regprocedure), chr(13), '');
END
$patch$;

-- 4. Checks --------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(e.fn || ' ' || md5(p.prosrc), ', ') INTO v_bad
    FROM (VALUES ('public.notify_offline_drivers_for_searching_rides()', '85ecf9662a689073ca020e3530eb9395'),
                 ('public._province_iso_from_value(text)', '112f6413629279c6d604b4dcda480034')) AS e(fn, want)
    JOIN pg_proc p ON p.oid = to_regprocedure(e.fn)
   WHERE md5(p.prosrc) <> e.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00877: not the body it should leave: %', v_bad;
  END IF;

  SELECT string_agg(p.proname, ', ') INTO v_bad
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN ('notify_offline_drivers_for_searching_rides', '_province_iso_from_value')
     AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00877: a client can execute %', v_bad;
  END IF;

  SELECT string_agg(p.proname, ', ') INTO v_bad
    FROM pg_proc p
   WHERE p.oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure
     AND NOT (p.prosecdef AND p.proconfig = ARRAY['search_path=public, pg_catalog']);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00877: % lost SECURITY DEFINER or its search_path', v_bad;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.platform_config WHERE key = 'reactivation_push_radius_km') THEN
    RAISE EXCEPTION '00877: reactivation_push_radius_km is missing';
  END IF;
END
$check$;
