-- Without 00759, read_as records "missing" and the required behavior fails.
-- With 00759 applied twice by run.sh, the actual authenticated/anon calls must pass.
SET client_min_messages = warning;

INSERT INTO public.users (id, full_name, phone, role) VALUES
 ('a0000000-0000-0000-0000-000000000001', 'Rider Alpha', '+5350000101', 'customer'),
 ('a0000000-0000-0000-0000-000000000002', 'Rider Beta', '+5350000102', 'customer'),
 ('a0000000-0000-0000-0000-000000000003', 'Rider Stranger', '+5350000103', 'customer'),
 ('a0000000-0000-0000-0000-000000000004', 'Rider Unassigned', '+5350000104', 'customer'),
 ('b0000000-0000-0000-0000-000000000001', 'Driver Example Family', '+5350000201', 'driver'),
 ('b0000000-0000-0000-0000-000000000002', 'Other Example Family', '+5350000202', 'driver'),
 ('b0000000-0000-0000-0000-000000000003', 'No Vehicle', '+5350000203', 'driver'),
 ('d0000000-0000-0000-0000-000000000001', 'Admin Example', '+5350000301', 'admin');
INSERT INTO public.driver_profiles (id, user_id, total_rides_completed) VALUES
 ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 120),
 ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 7),
 ('c0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 2);
INSERT INTO public.rides (id, customer_id, driver_id, status, created_at) VALUES
 ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'completed', now() - interval '30 days'),
 ('e0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'accepted', now() - interval '90 days'),
 ('e0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', 'canceled', now() - interval '10 days'),
 ('e0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000004', NULL, 'searching', now());
INSERT INTO public.vehicles (id, driver_id, make, model, color, plate_number, is_active, created_at) VALUES
 ('f0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Old Make', 'Old Model', 'Old Color', 'TEST-OLD', true, '2025-01-01'),
 ('f0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'Current Make', 'Current Model', 'Current Color', 'TEST-PRIVATE', true, '2026-01-01'),
 ('f0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'Inactive Make', 'Inactive Model', 'Inactive Color', 'TEST-INACTIVE', false, '2026-02-01');

CREATE FUNCTION rehearsal.expect(p_name text, p_got jsonb, p_want jsonb) RETURNS void
LANGUAGE sql AS $f$
 INSERT INTO rehearsal._t_fail
 SELECT p_name, 'got ' || coalesce(p_got::text, 'NULL') || ', want ' || p_want::text
 WHERE p_got IS DISTINCT FROM p_want;
$f$;

CREATE FUNCTION rehearsal.read_as(p_sub uuid, p_driver uuid, p_role text DEFAULT 'authenticated')
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v jsonb;
BEGIN
 BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub::text, ''), true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.get_past_driver_profile($1) t'
    INTO v USING p_driver;
  RESET ROLE;
 EXCEPTION
  WHEN undefined_function THEN v := '"missing"';
  WHEN insufficient_privilege THEN v := '"denied"';
 END;
 RETURN v;
END
$f$;

SELECT rehearsal.expect('T1 an old ride reveals exactly the abbreviated name, maintained count and current vehicle',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001'),
 '[{"driver_display_name":"Driver E.","total_rides_completed":120,"vehicle_make":"Current Make","vehicle_model":"Current Model","vehicle_color":"Current Color"}]');
SELECT rehearsal.expect('T2 a stranger gets the empty result',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001'), '[]');
SELECT rehearsal.expect('T3 a nonexistent driver gets the same empty result',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000099'), '[]');
SELECT rehearsal.expect('T4 anon cannot execute even with a spoofed valid sub',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'anon'), '"denied"');
SELECT rehearsal.expect('T5 an authenticated role without a session gets nothing',
 rehearsal.read_as(NULL, 'c0000000-0000-0000-0000-000000000001'), '[]');
SELECT rehearsal.expect('T6 a null driver argument gets nothing',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000001', NULL), '[]');
SELECT rehearsal.expect('T7 the driver has no self bypass',
 rehearsal.read_as('b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001'), '[]');
SELECT rehearsal.expect('T8 an admin has no history bypass',
 rehearsal.read_as('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001'), '[]');
SELECT rehearsal.expect('T9 a ride without a driver grants no access',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001'), '[]');
SELECT rehearsal.expect('T10 a canceled assigned ride opens the same safe read, without a fabricated vehicle',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003'),
 '[{"driver_display_name":"No V.","total_rides_completed":2,"vehicle_make":null,"vehicle_model":null,"vehicle_color":null}]');

-- Every assigned state, independently: this is Beta's only ride with this driver.
DO $states$
DECLARE v_status public.ride_status;
BEGIN
 FOREACH v_status IN ARRAY enum_range(NULL::public.ride_status) LOOP
  UPDATE public.rides SET status = v_status WHERE id = 'e0000000-0000-0000-0000-000000000002';
  PERFORM rehearsal.expect('T11 assigned state ' || v_status::text,
   rehearsal.read_as('a0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002'),
   '[{"driver_display_name":"Other E.","total_rides_completed":7,"vehicle_make":null,"vehicle_model":null,"vehicle_color":null}]');
 END LOOP;
END
$states$;

-- More rides must not duplicate the single driver row.
INSERT INTO public.rides (id, customer_id, driver_id, status, created_at) VALUES
 ('e0000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'disputed', now() - interval '40 days');
SELECT rehearsal.expect('T12 duplicate history still gives one profile',
 to_jsonb(jsonb_array_length(CASE WHEN jsonb_typeof(rehearsal.read_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001')) = 'array'
  THEN rehearsal.read_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001') ELSE '[]' END)), '1');

-- A second active vehicle with the same timestamp has a stable id tie breaker.
INSERT INTO public.vehicles (id, driver_id, make, model, color, plate_number, created_at) VALUES
 ('f0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', 'Tie Make', 'Tie Model', 'Tie Color', 'TEST-TIE', '2026-01-01');
SELECT rehearsal.expect('T13 vehicle tie breaker is stable and no plate value is serialized',
 rehearsal.read_as('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001'),
 '[{"driver_display_name":"Driver E.","total_rides_completed":120,"vehicle_make":"Current Make","vehicle_model":"Current Model","vehicle_color":"Current Color"}]');

DO $metadata$
DECLARE v_oid oid := to_regprocedure('public.get_past_driver_profile(uuid)');
BEGIN
 IF v_oid IS NULL THEN
  INSERT INTO rehearsal._t_fail VALUES ('T14 the new function exists', NULL);
  RETURN;
 END IF;
 IF pg_get_function_result(v_oid) <> 'TABLE(driver_display_name text, total_rides_completed integer, vehicle_make text, vehicle_model text, vehicle_color text)'
    OR pg_get_function_result(v_oid) ~* '(plate|phone|location|document|verified|avatar)' THEN
  INSERT INTO rehearsal._t_fail VALUES ('T14 output columns contain no plate or other private fields', pg_get_function_result(v_oid));
 END IF;
 IF (SELECT prosecdef AND provolatile = 's' AND proconfig @> ARRAY['search_path=public, pg_catalog'] FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM true THEN
  INSERT INTO rehearsal._t_fail VALUES ('T15 STABLE SECURITY DEFINER and exact search_path', NULL);
 END IF;
 IF has_function_privilege('anon', v_oid, 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
  INSERT INTO rehearsal._t_fail VALUES ('T16 PUBLIC and anon denied, authenticated granted', NULL);
 END IF;
END
$metadata$;

-- Keep every aspect of the old reads, including ACLs, intact.
INSERT INTO rehearsal._t_fail
SELECT 'T17 existing read unchanged: ' || b.proname, NULL
FROM baseline.functions b
LEFT JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = b.proname
WHERE p.prosrc IS DISTINCT FROM b.prosrc OR p.proacl::text IS DISTINCT FROM b.proacl
   OR p.proconfig::text IS DISTINCT FROM b.proconfig OR p.prosecdef IS DISTINCT FROM b.prosecdef;

CREATE FUNCTION rehearsal.old_reads_as_rider() RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_count integer; v_result text;
BEGIN
 PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000001', true);
 SET LOCAL ROLE authenticated;
 SELECT count(*) INTO v_count FROM public.get_assigned_driver_info('c0000000-0000-0000-0000-000000000001');
 IF v_count <> 0 THEN INSERT INTO rehearsal._t_fail VALUES ('T18 00180 still refuses an old ride', NULL); END IF;
 SELECT driver_display_name INTO v_result FROM public.get_finished_ride_driver('e0000000-0000-0000-0000-000000000001');
 IF v_result IS DISTINCT FROM 'Driver E.' THEN INSERT INTO rehearsal._t_fail VALUES ('T19 00734 still returns the safe identity', v_result); END IF;
 SELECT count(*) INTO v_count FROM public.vehicles;
 IF v_count <> 0 THEN INSERT INTO rehearsal._t_fail VALUES ('T20 the new read did not open vehicle RLS', NULL); END IF;
 RESET ROLE;
END
$f$;
SELECT rehearsal.old_reads_as_rider();
