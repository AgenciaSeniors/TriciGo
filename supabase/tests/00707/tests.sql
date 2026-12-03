-- Checks of the rehearsal of 00707. Each check that does not hold inserts a row into
-- rehearsal._t_fail. Without the migration T1, T2, T3, T5 and T6 fail.
CREATE FUNCTION rehearsal.has_cols() RETURNS boolean LANGUAGE sql AS $$
  SELECT count(*) = 2 FROM information_schema.columns
  WHERE table_schema = 'public' AND column_name = 'vehicle_id' AND table_name IN ('rides', 'ride_offers') $$;
CREATE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;
GRANT EXECUTE ON FUNCTION rehearsal.fail(text, text) TO PUBLIC;

-- T1 the columns, both ON DELETE SET NULL.
DO $t$
BEGIN
  IF NOT rehearsal.has_cols() THEN
    PERFORM rehearsal.fail('T1 rides.vehicle_id and ride_offers.vehicle_id exist');
  ELSIF (SELECT count(*) FROM pg_constraint
         WHERE contype = 'f' AND confrelid = 'public.vehicles'::regclass AND confdeltype = 'n'
           AND conrelid IN ('public.rides'::regclass, 'public.ride_offers'::regclass)) <> 2 THEN
    PERFORM rehearsal.fail('T1b both reference vehicles ON DELETE SET NULL');
  END IF;
END
$t$;

-- T2 the backfill gives each old ride its driver's vehicle for its service.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T2 backfill (no column)'); RETURN; END IF;
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000001';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T2 the old Confort ride gets the Confort', v::text);
  END IF;
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000003';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000002' THEN
    PERFORM rehearsal.fail('T2b the Auto delivery gets the Auto, not the newer Confort', v::text);
  END IF;
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000010';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T2c the old moto ride gets the moto', v::text);
  END IF;
END
$t$;

-- T3 a passenger reads only the vehicles recorded on their own rides. a…04 rode the Auto (d…03)
-- and the moto (d…10) of driver b…01, never his Confort.
DO $t$
DECLARE v_all text; v_one text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
  SELECT string_agg(plate_number, ',' ORDER BY plate_number) INTO v_all FROM public.vehicles;
  IF v_all IS DISTINCT FROM 'A222222,M111111' THEN
    PERFORM rehearsal.fail('T3 a passenger reads only the vehicles of their rides', v_all);
  END IF;
  IF rehearsal.has_cols() THEN
    -- T3b what Task 4 reads: the vehicle by the ride's vehicle_id, right for each ride.
    SELECT v.plate_number INTO v_one FROM public.vehicles v
    WHERE v.id = (SELECT r.vehicle_id FROM public.rides r WHERE r.id = 'd0000000-0000-4000-8000-000000000003');
    IF v_one IS DISTINCT FROM 'A222222' THEN
      PERFORM rehearsal.fail('T3b reading by vehicle_id gives the delivery''s Auto', v_one);
    END IF;
    SELECT v.plate_number INTO v_one FROM public.vehicles v
    WHERE v.id = (SELECT r.vehicle_id FROM public.rides r WHERE r.id = 'd0000000-0000-4000-8000-000000000010');
    IF v_one IS DISTINCT FROM 'M111111' THEN
      PERFORM rehearsal.fail('T3b reading by vehicle_id gives the moto ride''s moto', v_one);
    END IF;
  END IF;
  -- T3c the installed apps' query (driver_id + is_active + limit 1) with two active vehicles of the
  -- same driver that the passenger rode: it returns one of them, maybe not the current ride's.
  -- That is the limit in "Before a driver can have two vehicles"; here it only must never return a
  -- vehicle the passenger did not ride.
  SELECT plate_number INTO v_one FROM public.vehicles
  WHERE driver_id = 'b0000000-0000-4000-8000-000000000001' AND is_active LIMIT 1;
  IF v_one IS NULL OR v_one NOT IN ('A222222', 'M111111') THEN
    PERFORM rehearsal.fail('T3c the installed apps'' query returns a vehicle of the passenger''s rides', v_one);
  END IF;
END
$t$;

-- T3d delivery 1 as it is in prod: one active vehicle per driver. With the moto of b…01 inactive
-- (a vehicle replaced after a past ride), the installed apps' query returns the current Auto.
UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000001';
DO $t$
DECLARE v_one text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
  SELECT plate_number INTO v_one FROM public.vehicles
  WHERE driver_id = 'b0000000-0000-4000-8000-000000000001' AND is_active LIMIT 1;
  IF v_one IS DISTINCT FROM 'A222222' THEN
    PERFORM rehearsal.fail('T3d with one active vehicle the installed apps'' query returns it', v_one);
  END IF;
END
$t$;
UPDATE public.vehicles SET is_active = true WHERE id = 'c0000000-0000-4000-8000-000000000001';

-- T4 a driver still reads all his own vehicles.
DO $t$
DECLARE v_all text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000002', true);
  SELECT string_agg(plate_number, ',' ORDER BY plate_number) INTO v_all FROM public.vehicles;
  IF v_all IS DISTINCT FROM 'A222222,C333333,M111111' THEN
    PERFORM rehearsal.fail('T4 a driver reads his own vehicles', v_all);
  END IF;
END
$t$;

-- T5 / T6 the public links show the ride's vehicle.
DO $t$
DECLARE v text;
BEGIN
  SELECT vehicle_plate INTO v FROM public.get_shared_ride_by_token('tok-old');
  IF v IS DISTINCT FROM 'C333333' THEN
    PERFORM rehearsal.fail('T5 the shared tracking link shows the ride''s vehicle', v);
  END IF;
  SELECT vehicle_plate INTO v FROM public.get_public_delivery_by_token('tok-cargo');
  IF v IS DISTINCT FROM 'A222222' THEN
    PERFORM rehearsal.fail('T6 the delivery link shows the ride''s vehicle', v);
  END IF;
END
$t$;

-- T7 to T13 the triggers, on every path that sets a driver.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T7 triggers (no column)'); RETURN; END IF;

  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001');
  SELECT vehicle_id INTO v FROM public.ride_offers
  WHERE ride_id = 'd0000000-0000-4000-8000-000000000002' AND driver_profile_id = 'b0000000-0000-4000-8000-000000000001';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000002' THEN
    PERFORM rehearsal.fail('T7 an Auto offer is for the Auto, not the newer Confort', v::text);
  END IF;

  -- The offer decides: point it at the Confort, then accept.
  UPDATE public.ride_offers SET vehicle_id = 'c0000000-0000-4000-8000-000000000003'
  WHERE ride_id = 'd0000000-0000-4000-8000-000000000002';
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000001', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T8 accepting takes the vehicle of the driver''s offer', v::text);
  END IF;

  UPDATE public.rides SET vehicle_id = 'c0000000-0000-4000-8000-000000000004'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T9 a vehicle of another driver is replaced', v::text);
  END IF;

  UPDATE public.rides SET driver_id = NULL, status = 'searching'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS NOT NULL THEN
    PERFORM rehearsal.fail('T10 a ride without a driver has no vehicle', v::text);
  END IF;

  -- Support assigns it, with no offer, to a driver whose only vehicle is a triciclo.
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000002', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000002';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000002';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000004' THEN
    PERFORM rehearsal.fail('T11 without an offer, the driver''s vehicle (any type when none matches)', v::text);
  END IF;

  INSERT INTO public.rides (id, customer_id, driver_id, service_type, status)
  VALUES ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
          'b0000000-0000-4000-8000-000000000001', 'auto_confort', 'accepted');
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000004';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000003' THEN
    PERFORM rehearsal.fail('T12 a ride created with a driver gets his vehicle for the service', v::text);
  END IF;

  INSERT INTO public.rides (id, customer_id, driver_id, service_type, status)
  VALUES ('d0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001',
          'b0000000-0000-4000-8000-000000000001', 'moto_standard', 'accepted');
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000005';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T13 a moto ride gets the moto', v::text);
  END IF;
END
$t$;

-- T14 / T15 the admin readers.
DO $t$
DECLARE v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.admin_active_ride_context(uuid)'::regprocedure;
  IF (length(v_src) - length(replace(v_src, 'v.id = v_ride.vehicle_id', ''))) / length('v.id = v_ride.vehicle_id') <> 2
     OR position('v.is_active ORDER BY v.created_at' IN v_src) > 0 THEN
    PERFORM rehearsal.fail('T14 admin_active_ride_context reads the ride''s vehicle');
  END IF;
  SELECT prosrc INTO v_src FROM pg_proc
  WHERE oid = 'public.admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)'::regprocedure;
  IF position('ON v.id = r.vehicle_id' IN v_src) = 0 OR position('v.is_active = TRUE' IN v_src) > 0 THEN
    PERFORM rehearsal.fail('T15 admin_list_deliveries reads the ride''s vehicle');
  END IF;
END
$t$;

-- T16 the client write guard is still the first BEFORE UPDATE trigger of rides (00634).
DO $t$
DECLARE v_first text;
BEGIN
  SELECT tgname INTO v_first FROM pg_trigger
  WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal AND (tgtype & 2) = 2 AND (tgtype & 16) = 16
  ORDER BY tgname LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_write_guard' THEN
    PERFORM rehearsal.fail('T16 rides_client_write_guard is the first BEFORE UPDATE trigger', v_first);
  END IF;
END
$t$;

-- T17 clients cannot call the helper or the trigger functions.
DO $t$
DECLARE v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._driver_vehicle_for_service(uuid,text)',
                              'public._vehicle_serves_ride(uuid,uuid,text)',
                              'public.tg_rides_set_vehicle()', 'public.tg_ride_offers_set_vehicle()'] LOOP
    IF to_regprocedure(v_fn) IS NULL THEN
      PERFORM rehearsal.fail('T17 exists: ' || v_fn);
    ELSIF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      PERFORM rehearsal.fail('T17 clients cannot execute ' || v_fn);
    END IF;
  END LOOP;
END
$t$;

-- T18 to T21 a vehicle replaced between an offer and its acceptance (plan review R1/B1). Driver
-- b…03 starts with moto c…05 active and moto c…06 inactive. "Swap" = the active one becomes
-- inactive and the other active, as when a re-registration replaces a vehicle (00650).
CREATE FUNCTION rehearsal.swap_b03() RETURNS void LANGUAGE sql AS $$
  UPDATE public.vehicles SET is_active = NOT is_active
  WHERE driver_id = 'b0000000-0000-4000-8000-000000000003' $$;

-- T18 dispatch re-arms an expired offer with ON CONFLICT DO UPDATE (00524): the offer and the ride
-- take the vehicle active now.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T18 re-armed offers (no column)'); RETURN; END IF;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000003');
  SELECT vehicle_id INTO v FROM public.ride_offers WHERE ride_id = 'd0000000-0000-4000-8000-000000000006';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000005' THEN
    PERFORM rehearsal.fail('T18 the first offer is for the active moto', v::text);
  END IF;
  UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = 'd0000000-0000-4000-8000-000000000006';
  PERFORM rehearsal.swap_b03();
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000003')
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE SET status = 'pending'
  WHERE ride_offers.status = 'expired';
  SELECT vehicle_id INTO v FROM public.ride_offers WHERE ride_id = 'd0000000-0000-4000-8000-000000000006';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000006' THEN
    PERFORM rehearsal.fail('T18b a dispatch re-arm takes the vehicle active now', v::text);
  END IF;
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000003', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000006';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000006';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000006' THEN
    PERFORM rehearsal.fail('T18c accepting the re-armed offer records the vehicle active now', v::text);
  END IF;
END
$t$;

-- T19 support re-arms an offer in two UPDATEs, through 'expired' (00628). Now c…06 is active.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T19 support re-arm (no column)'); RETURN; END IF;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000003');
  UPDATE public.ride_offers SET status = 'superseded' WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  PERFORM rehearsal.swap_b03();
  UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  UPDATE public.ride_offers SET status = 'pending' WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  SELECT vehicle_id INTO v FROM public.ride_offers WHERE ride_id = 'd0000000-0000-4000-8000-000000000007';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000005' THEN
    PERFORM rehearsal.fail('T19 a support re-arm takes the vehicle active now', v::text);
  END IF;
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000003', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000007';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000007';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000005' THEN
    PERFORM rehearsal.fail('T19b accepting it records the vehicle active now', v::text);
  END IF;
END
$t$;

-- T20 an offer made before the migration has no vehicle; accepting it records the driver's.
DO $t$
DECLARE v uuid; v_n integer;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T20 old offer (no column)'); RETURN; END IF;
  SELECT count(*) INTO v_n FROM public.ride_offers
  WHERE ride_id = 'd0000000-0000-4000-8000-000000000008' AND vehicle_id IS NULL;
  IF v_n <> 1 THEN
    PERFORM rehearsal.fail('T20 the offer made before the migration has no vehicle', v_n::text);
  END IF;
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000002', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000008';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000008';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000004' THEN
    PERFORM rehearsal.fail('T20b accepting it records the driver''s vehicle', v::text);
  END IF;
END
$t$;

-- T21 a pending offer whose vehicle was replaced without a re-arm: accepting it does not put the
-- replaced vehicle on the ride. Now c…05 is active.
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T21 stale offer (no column)'); RETURN; END IF;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000003');
  PERFORM rehearsal.swap_b03();
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000003', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000009';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000009';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000006' THEN
    PERFORM rehearsal.fail('T21 a stale offer does not put the replaced vehicle on the ride', v::text);
  END IF;
END
$t$;

-- T22 a ride that keeps its driver keeps the vehicle it recorded, also once that vehicle is no
-- longer active (history): d…10 recorded the moto c…01 of b…01.
UPDATE public.vehicles SET is_active = false WHERE id = 'c0000000-0000-4000-8000-000000000001';
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T22 history (no column)'); RETURN; END IF;
  UPDATE public.rides SET driver_id = driver_id WHERE id = 'd0000000-0000-4000-8000-000000000010';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000010';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T22 rewriting the same driver keeps the recorded vehicle', v::text);
  END IF;
  UPDATE public.rides SET vehicle_id = NULL WHERE id = 'd0000000-0000-4000-8000-000000000010';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000010';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T22b clearing it keeps the recorded vehicle', v::text);
  END IF;
END
$t$;
UPDATE public.vehicles SET is_active = true WHERE id = 'c0000000-0000-4000-8000-000000000001';

-- T23 to T27, from the area reviews of the code.

-- T23 a client cannot write rides.vehicle_id (v_select trusts it): the live 00634 guard refuses it,
-- to another vehicle and to NULL. a…04 on their own delivery d…03.
DO $t$
DECLARE v_val text; v_detail text; v_msg text;
BEGIN
  FOREACH v_val IN ARRAY ARRAY['c0000000-0000-4000-8000-000000000004', NULL] LOOP
    v_detail := NULL;
    BEGIN
      PERFORM set_config('role', 'authenticated', true);
      PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
      UPDATE public.rides SET vehicle_id = v_val::uuid WHERE id = 'd0000000-0000-4000-8000-000000000003';
      v_detail := 'no error';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_msg = MESSAGE_TEXT;
    END;
    PERFORM set_config('role', 'none', true);
    IF v_detail IS DISTINCT FROM 'ride_column_via_rpc' THEN
      PERFORM rehearsal.fail('T23 a client cannot write rides.vehicle_id = ' || coalesce(v_val, 'NULL'),
                             coalesce(v_detail, '') || ' / ' || coalesce(v_msg, ''));
    END IF;
  END LOOP;
END
$t$;

-- T24 a ride created with a user's JWT starts without a vehicle, even naming a driver and a vehicle
-- (in prod rides_normalize_scheduling also clears the driver; the scaffold does not have it, so this
-- proves the trigger on its own), and the passenger cannot read that vehicle. a…04 never rode the
-- triciclo c…04 (a…01 did, in T11).
DO $t$
DECLARE v uuid; v_n integer;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T24 client insert (no column)'); RETURN; END IF;
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000004', true);
  INSERT INTO public.rides (id, customer_id, driver_id, vehicle_id, service_type, status)
  VALUES ('d0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000004',
          'b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000004',
          'triciclo_basico', 'searching');
  SELECT count(*) INTO v_n FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000004';
  PERFORM set_config('role', 'none', true);
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000011';
  IF v IS NOT NULL THEN
    PERFORM rehearsal.fail('T24 a ride created by a client starts without a vehicle', v::text);
  END IF;
  IF v_n <> 0 THEN
    PERFORM rehearsal.fail('T24b the passenger cannot read the vehicle named in the insert', v_n::text);
  END IF;
END
$t$;

-- T25 support changes the service, then dispatch re-arms the offer: the offer and the ride take a
-- vehicle that serves the new service (b…01 has moto, Auto and Confort active).
DO $t$
DECLARE v uuid;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T25 service change (no column)'); RETURN; END IF;
  INSERT INTO public.rides (id, customer_id, service_type, status)
  VALUES ('d0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000004', 'auto_standard', 'searching');
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000012', 'b0000000-0000-4000-8000-000000000001');
  UPDATE public.ride_offers SET status = 'expired' WHERE ride_id = 'd0000000-0000-4000-8000-000000000012';
  UPDATE public.rides SET service_type = 'moto_standard' WHERE id = 'd0000000-0000-4000-8000-000000000012';
  INSERT INTO public.ride_offers (ride_id, driver_profile_id)
  VALUES ('d0000000-0000-4000-8000-000000000012', 'b0000000-0000-4000-8000-000000000001')
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE SET status = 'pending'
  WHERE ride_offers.status = 'expired';
  SELECT vehicle_id INTO v FROM public.ride_offers WHERE ride_id = 'd0000000-0000-4000-8000-000000000012';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T25 a re-armed offer takes a vehicle for the new service', v::text);
  END IF;
  -- Even if the offer still pointed at the Auto, accepting must not record it on a moto ride.
  UPDATE public.ride_offers SET vehicle_id = 'c0000000-0000-4000-8000-000000000002'
  WHERE ride_id = 'd0000000-0000-4000-8000-000000000012';
  UPDATE public.rides SET driver_id = 'b0000000-0000-4000-8000-000000000001', status = 'accepted'
  WHERE id = 'd0000000-0000-4000-8000-000000000012';
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000012';
  IF v IS DISTINCT FROM 'c0000000-0000-4000-8000-000000000001' THEN
    PERFORM rehearsal.fail('T25b accepting never records a vehicle of another type', v::text);
  END IF;
END
$t$;

-- T26 admin_list_deliveries runs, as an admin, and lists the delivery once with its own vehicle
-- (before 00707 it joined every active vehicle of the driver: three rows for d…03).
DO $t$
DECLARE v_n integer; v_type text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000009', true);
  SELECT count(*), max(vehicle_type) INTO v_n, v_type
  FROM public.admin_list_deliveries() WHERE ride_id = 'd0000000-0000-4000-8000-000000000003';
  IF v_n <> 1 OR v_type IS DISTINCT FROM 'auto' THEN
    PERFORM rehearsal.fail('T26 admin_list_deliveries lists the delivery once with its Auto', v_n || ' ' || coalesce(v_type, 'NULL'));
  END IF;
END
$t$;

-- T27 deleting a vehicle leaves the rides it served without a vehicle, never another one of the
-- driver: the Confort c…03 served d…01 and d…04.
DO $t$
DECLARE v_bad text;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T27 delete (no column)'); RETURN; END IF;
  DELETE FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000003';
  SELECT string_agg(id::text || '=' || coalesce(vehicle_id::text, 'NULL'), ', ') INTO v_bad
  FROM public.rides
  WHERE id IN ('d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000004')
    AND vehicle_id IS NOT NULL;
  IF v_bad IS NOT NULL THEN
    PERFORM rehearsal.fail('T27 a deleted vehicle leaves its rides without a vehicle', v_bad);
  END IF;
END
$t$;

-- T28 (cross-review round 1, B1) a passenger's no-op UPDATE never ties an old ride to a vehicle it
-- did not use. After T27, d…01 (a…01's ride with b…01) has no vehicle: its Confort was deleted. b…01
-- registers a replacement; a…01 sends the two no-ops the 00634 guard lets through.
INSERT INTO public.vehicles (id, driver_id, type, make, model, year, color, plate_number, is_active, created_at)
VALUES ('c0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000001', 'confort',
        'Kia', 'Picanto', 2019, 'Rojo', 'R777777', true, '2026-05-01');
DO $t$
DECLARE v uuid; v_n integer;
BEGIN
  IF NOT rehearsal.has_cols() THEN PERFORM rehearsal.fail('T28 no-op updates (no column)'); RETURN; END IF;
  -- Starts from T27's result; if T27 failed, a NULL update is a real change and the guard refuses it.
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000001';
  IF v IS NOT NULL THEN
    PERFORM rehearsal.fail('T28 precondition: d…01 has no vehicle after T27', v::text);
    RETURN;
  END IF;
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000001', true);
  UPDATE public.rides SET vehicle_id = NULL WHERE id = 'd0000000-0000-4000-8000-000000000001';
  UPDATE public.rides SET driver_id = driver_id WHERE id = 'd0000000-0000-4000-8000-000000000001';
  SELECT count(*) INTO v_n FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000007';
  PERFORM set_config('role', 'none', true);
  SELECT vehicle_id INTO v FROM public.rides WHERE id = 'd0000000-0000-4000-8000-000000000001';
  IF v IS NOT NULL THEN
    PERFORM rehearsal.fail('T28 a no-op update keeps a ride without a vehicle', v::text);
  END IF;
  IF v_n <> 0 THEN
    PERFORM rehearsal.fail('T28b the passenger cannot read the replacement vehicle', v_n::text);
  END IF;
END
$t$;
