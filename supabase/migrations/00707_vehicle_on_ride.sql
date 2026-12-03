-- 00707: every ride offer and every ride record the vehicle that serves it, and the passenger
-- reads that vehicle.
--
-- Delivery 1 of docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md. Today neither
-- rides nor ride_offers say which vehicle a driver uses: the passenger app, get_shared_ride_by_token
-- and get_public_delivery_by_token show "an active vehicle of the driver" (no order), the admin
-- functions the newest one. Every approved driver had exactly one active vehicle on 2026-11-26, so
-- nothing visible changes. This has to land before a driver can have two.
--
-- 1. rides.vehicle_id and ride_offers.vehicle_id, REFERENCES vehicles ON DELETE SET NULL.
-- 2. _driver_vehicle_for_service(driver, service): the driver's active vehicle for a service, exact
--    type first (the order of _vehicle_types_for_service: an Auto ride prefers the Auto to the
--    Confort), then any other active vehicle, newest first. _vehicle_serves_ride(vehicle, driver,
--    service): the vehicle is an active vehicle of that driver whose type serves the service.
-- 3. Triggers fill the columns. ride_offers: on INSERT and when an offer is re-armed (status back to
--    'pending': dispatch's ON CONFLICT DO UPDATE in 00524, support's re-offer in 00628), keeping
--    its vehicle only while it still serves the ride (active, and a type for the ride's current
--    service: support can change the service before a re-arm). rides: on INSERT and whenever
--    driver_id or vehicle_id is written (accept_ride_v2, support assignment, the 00686 reclaim, the
--    dead-driver release, anonymize_old_rides, admin edits). A new driver gets the vehicle of his
--    offer while it still serves the ride, else the helper: a stale offer never puts a replaced
--    vehicle on the ride. A ride that keeps its driver keeps the vehicle it recorded, active or not
--    (history), and none if that vehicle is deleted. A vehicle that is not the driver's is never
--    kept; a ride without a driver has no vehicle; a ride created with a user's JWT starts without
--    one, whatever the INSERT says.
-- 4. Backfill of the rides with a driver (126 on 2026-11-26) with his current vehicle, which is what
--    the passenger sees today. The block aborts if anything else in rides changed.
-- 5. In-place patches, md5-guarded, of the four functions that read "an active vehicle of the
--    driver": get_shared_ride_by_token, get_public_delivery_by_token, admin_list_deliveries and
--    admin_active_ride_context read the ride's vehicle. A later CREATE OR REPLACE of any of them
--    has to keep reading rides.vehicle_id.
-- 6. v_select: a passenger reads only the vehicles recorded on their own rides (was: every vehicle
--    of every driver they rode with). The installed passenger apps read vehicles by driver_id +
--    is_active + limit 1: the driver's active vehicle, which during a ride is the ride's vehicle
--    (a driver works with one chosen vehicle and cannot change it with a ride in progress).
--
-- Rehearsal: supabase/tests/00707/run.sh and negative.sh.

SET lock_timeout = '5s';

-- vehicles first: step 6 needs it exclusively, and a passenger's read of vehicles locks vehicles and
-- then rides (through v_select). Taking it only at step 6, after rides, deadlocks with that read
-- (reproduced in review); in this order the read waits.
LOCK TABLE public.vehicles IN ACCESS EXCLUSIVE MODE;

-- 1. Columns. rides first, then ride_offers: the order accept_ride_v2 locks them in.
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL;
ALTER TABLE public.ride_offers
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_rides_vehicle_id
  ON public.rides (vehicle_id) WHERE vehicle_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ride_offers_vehicle_id
  ON public.ride_offers (vehicle_id) WHERE vehicle_id IS NOT NULL;
COMMENT ON COLUMN public.rides.vehicle_id IS
  '00707: the vehicle that serves the ride. Written by tg_rides_set_vehicle; clients cannot write it.';
COMMENT ON COLUMN public.ride_offers.vehicle_id IS
  '00707: the vehicle the offer is for. Written by tg_ride_offers_set_vehicle.';

-- 2. The helper.
CREATE OR REPLACE FUNCTION public._driver_vehicle_for_service(p_driver_id uuid, p_service_type text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00707: the vehicle a driver uses for a service. Exact type first (the order of
  -- _vehicle_types_for_service), then any other active vehicle, newest first, so a ride always
  -- shows the vehicle the driver has. Delivery 2 of the multi-vehicle design replaces "active"
  -- with "in service".
  SELECT v.id
  FROM public.vehicles v
  WHERE v.driver_id = p_driver_id AND v.is_active
  ORDER BY coalesce(array_position(public._vehicle_types_for_service(p_service_type), v.type), 2147483647),
           v.created_at DESC, v.id
  LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION public._driver_vehicle_for_service(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._vehicle_serves_ride(p_vehicle_id uuid, p_driver_id uuid, p_service_type text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  -- 00707: an active vehicle of this driver whose type serves the service
  -- (_vehicle_types_for_service; NULL, as for mensajeria, means any type).
  SELECT EXISTS (
    SELECT 1 FROM public.vehicles v
    WHERE v.id = p_vehicle_id AND v.driver_id = p_driver_id AND v.is_active
      AND (public._vehicle_types_for_service(p_service_type) IS NULL
           OR v.type = ANY (public._vehicle_types_for_service(p_service_type))))
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_serves_ride(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- 3. The triggers.
CREATE OR REPLACE FUNCTION public.tg_ride_offers_set_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_service text;
BEGIN
  -- 00707: an offer records the vehicle it is for, when it is made and again when it is re-armed
  -- (status back to 'pending': dispatch's ON CONFLICT DO UPDATE does not write vehicle_id, and
  -- support re-arms with plain UPDATEs). The vehicle picked first may have been replaced since, or
  -- support may have changed the ride's service, so it stays only while it still serves the ride.
  IF TG_OP = 'UPDATE' AND NOT (NEW.status = 'pending' AND OLD.status IS DISTINCT FROM 'pending') THEN
    RETURN NEW;
  END IF;
  SELECT r.service_type INTO v_service FROM public.rides r WHERE r.id = NEW.ride_id;
  IF NOT public._vehicle_serves_ride(NEW.vehicle_id, NEW.driver_profile_id, v_service) THEN
    NEW.vehicle_id := public._driver_vehicle_for_service(NEW.driver_profile_id, v_service);
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_ride_offers_set_vehicle() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER ride_offers_set_vehicle
  BEFORE INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_set_vehicle();

CREATE OR REPLACE FUNCTION public.tg_rides_set_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_offer_vehicle uuid;
BEGIN
  -- 00707: a ride records the vehicle of its driver. Fires on INSERT and when driver_id or
  -- vehicle_id is written, so accept_ride_v2, support assignments, the 00686 reclaim and the
  -- releases are all covered. Named rides_set_vehicle so it sorts after rides_client_write_guard,
  -- which must stay the first BEFORE UPDATE trigger (00634) and does not let clients write
  -- vehicle_id.
  IF NEW.driver_id IS NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  -- A ride created with a user's JWT (an app, or an RPC on its behalf) starts without a vehicle,
  -- whatever the INSERT says: v_select lets a passenger read the vehicle of their own rides, so
  -- this column must never come from a client. rides_normalize_scheduling also clears driver_id
  -- for those callers; this does not depend on the two triggers' order.
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN
    -- Same driver: this branch never picks a vehicle. What the ride recorded stays, also once
    -- that vehicle is no longer active (history), and none once it is deleted (ON DELETE SET NULL
    -- lands here). A vehicle of this driver written explicitly (the backfill, an admin) is kept.
    -- Picking one here let a passenger's no-op UPDATE (SET vehicle_id = NULL, or
    -- SET driver_id = driver_id, which the 00634 guard lets through because nothing changes)
    -- tie an old ride to a vehicle it never used, whose plate v_select would then show them.
    IF EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id) THEN
      RETURN NEW;
    END IF;
    NEW.vehicle_id := CASE WHEN EXISTS (SELECT 1 FROM public.vehicles v
                                        WHERE v.id = OLD.vehicle_id AND v.driver_id = NEW.driver_id)
                           THEN OLD.vehicle_id END;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' AND public._vehicle_serves_ride(NEW.vehicle_id, NEW.driver_id, NEW.service_type) THEN
    -- A new driver with a vehicle of his that serves the ride, written explicitly (an admin).
    RETURN NEW;
  END IF;
  -- A new driver (or an INSERT without a JWT): the vehicle of his offer while it still serves the
  -- ride, else the helper. A stale offer never puts a replaced vehicle on the ride.
  SELECT o.vehicle_id INTO v_offer_vehicle
  FROM public.ride_offers o
  WHERE o.ride_id = NEW.id AND o.driver_profile_id = NEW.driver_id
    AND public._vehicle_serves_ride(o.vehicle_id, NEW.driver_id, NEW.service_type);
  NEW.vehicle_id := coalesce(v_offer_vehicle,
                             public._driver_vehicle_for_service(NEW.driver_id, NEW.service_type));
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_rides_set_vehicle() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER rides_set_vehicle
  BEFORE INSERT OR UPDATE OF driver_id, vehicle_id ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_set_vehicle();

-- 4. Backfill. It fires the UPDATE triggers of rides; the md5 comparison proves none of them
-- changed anything but vehicle_id.
DO $backfill$
DECLARE
  v_before text;
  v_after text;
BEGIN
  SELECT md5(coalesce(string_agg((to_jsonb(r) - 'vehicle_id' - 'updated_at')::text, '|' ORDER BY r.id), ''))
    INTO v_before FROM public.rides r;
  UPDATE public.rides r
     SET vehicle_id = public._driver_vehicle_for_service(r.driver_id, r.service_type)
   WHERE r.driver_id IS NOT NULL AND r.vehicle_id IS NULL;
  SELECT md5(coalesce(string_agg((to_jsonb(r) - 'vehicle_id' - 'updated_at')::text, '|' ORDER BY r.id), ''))
    INTO v_after FROM public.rides r;
  IF v_before IS DISTINCT FROM v_after THEN
    RAISE EXCEPTION '00707: the backfill changed more than rides.vehicle_id';
  END IF;
END
$backfill$;

-- 5. The readers, patched in place. Each must have the body measured on 2026-11-26; a body that
-- already reads the ride's vehicle is left alone (second run).
DO $patch$
DECLARE
  v_row record;
  v_src text;
BEGIN
  FOR v_row IN
    SELECT * FROM (VALUES
      ('public.get_shared_ride_by_token(text)'::regprocedure, '1d7c2393b23815fdcc7f32060444cde9',
       'ON v.driver_id = r.driver_id AND v.is_active = true', 'ON v.id = r.vehicle_id', 1),
      ('public.get_public_delivery_by_token(text)'::regprocedure, 'fcc1b33723bb0b9bbd2368db29021873',
       'ON v.driver_id = r.driver_id AND v.is_active = TRUE', 'ON v.id = r.vehicle_id', 1),
      ('public.admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)'::regprocedure,
       'c065b9a2ca22fbecf51eec77fb18aa37',
       'ON v.driver_id = r.driver_id AND v.is_active = TRUE', 'ON v.id = r.vehicle_id', 1),
      ('public.admin_active_ride_context(uuid)'::regprocedure, '200497cb339a889966af5794ddda2fad',
       'v.driver_id = dp.id AND v.is_active ORDER BY v.created_at DESC LIMIT 1',
       'v.id = v_ride.vehicle_id', 2)
    ) AS t(fn, old_md5, old_txt, new_txt, n)
  LOOP
    SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_row.fn;
    IF position(v_row.old_txt IN v_src) = 0 AND position(v_row.new_txt IN v_src) > 0 THEN
      CONTINUE;
    END IF;
    IF md5(v_src) <> v_row.old_md5 THEN
      RAISE EXCEPTION '00707: % has an unknown body (md5 %): not patched', v_row.fn, md5(v_src);
    END IF;
    IF (length(v_src) - length(replace(v_src, v_row.old_txt, ''))) / length(v_row.old_txt) <> v_row.n THEN
      RAISE EXCEPTION '00707: % does not contain "%" exactly % time(s)', v_row.fn, v_row.old_txt, v_row.n;
    END IF;
    EXECUTE replace(pg_get_functiondef(v_row.fn), v_row.old_txt, v_row.new_txt);
  END LOOP;
END
$patch$;

-- 6. A passenger reads only the vehicles of their own rides. ALTER, not a new policy: 00644's
-- check rejects any other SELECT policy on vehicles.
ALTER POLICY v_select ON public.vehicles USING (
  (driver_id IN (SELECT driver_profiles.id FROM public.driver_profiles
                 WHERE driver_profiles.user_id = (SELECT auth.uid())))
  OR (id IN (SELECT r.vehicle_id FROM public.rides r
             WHERE r.customer_id = (SELECT auth.uid()) AND r.vehicle_id IS NOT NULL))
  OR (SELECT public.is_admin()));

-- 7. Self-checks.
DO $check$
DECLARE
  v_first text;
  v_missing integer;
  v_qual text;
  v_fn text;
BEGIN
  IF (SELECT count(*) FROM pg_constraint
      WHERE contype = 'f' AND confrelid = 'public.vehicles'::regclass AND confdeltype = 'n'
        AND conrelid IN ('public.rides'::regclass, 'public.ride_offers'::regclass)) <> 2 THEN
    RAISE EXCEPTION '00707: rides.vehicle_id and ride_offers.vehicle_id must reference vehicles ON DELETE SET NULL';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass
                 AND tgname = 'rides_set_vehicle' AND tgenabled = 'O')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.ride_offers'::regclass
                    AND tgname = 'ride_offers_set_vehicle' AND tgenabled = 'O'
                    AND position('BEFORE INSERT OR UPDATE OF status' IN pg_get_triggerdef(oid)) > 0) THEN
    RAISE EXCEPTION '00707: a vehicle trigger is missing, disabled, or does not cover re-armed offers';
  END IF;

  SELECT tgname INTO v_first FROM pg_trigger
  WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal AND (tgtype & 2) = 2 AND (tgtype & 16) = 16
  ORDER BY tgname LIMIT 1;
  IF v_first IS DISTINCT FROM 'rides_client_write_guard' THEN
    RAISE EXCEPTION '00707: the client write guard (00634) is not the first BEFORE UPDATE trigger of rides: %', v_first;
  END IF;

  -- v_select trusts rides.vehicle_id: the client write guard must keep it out of its allow list
  -- and keep comparing the whole row.
  SELECT p.prosrc INTO v_qual FROM pg_proc p
  WHERE p.oid = 'public.tg_rides_client_write_guard()'::regprocedure;
  IF v_qual IS NULL OR position('''vehicle_id''' IN v_qual) > 0
     OR position('to_jsonb(NEW) - c_client_columns' IN v_qual) = 0 THEN
    RAISE EXCEPTION '00707: the client write guard (00634) does not keep clients off rides.vehicle_id';
  END IF;

  SELECT count(*) INTO v_missing FROM public.rides r
  WHERE r.driver_id IS NOT NULL AND r.vehicle_id IS NULL
    AND EXISTS (SELECT 1 FROM public.vehicles v WHERE v.driver_id = r.driver_id AND v.is_active);
  IF v_missing > 0 THEN
    RAISE EXCEPTION '00707: % ride(s) with a driver who has a vehicle have no vehicle_id', v_missing;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_proc p
             WHERE p.oid IN ('public.get_shared_ride_by_token(text)'::regprocedure,
                             'public.get_public_delivery_by_token(text)'::regprocedure,
                             'public.admin_list_deliveries(text,text,text,timestamptz,timestamptz,integer,integer)'::regprocedure,
                             'public.admin_active_ride_context(uuid)'::regprocedure)
               AND (position('v.driver_id = r.driver_id AND v.is_active' IN p.prosrc) > 0
                    OR position('v.driver_id = dp.id AND v.is_active' IN p.prosrc) > 0)) THEN
    RAISE EXCEPTION '00707: a reader still reads "an active vehicle of the driver"';
  END IF;

  SELECT pg_get_expr(polqual, polrelid) INTO v_qual FROM pg_policy
  WHERE polrelid = 'public.vehicles'::regclass AND polname = 'v_select';
  IF v_qual IS NULL OR position('vehicle_id' IN v_qual) = 0 OR position('r.driver_id' IN v_qual) > 0 THEN
    RAISE EXCEPTION '00707: v_select does not limit passengers to the vehicles of their rides: %', v_qual;
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public._driver_vehicle_for_service(uuid,text)',
                              'public._vehicle_serves_ride(uuid,uuid,text)',
                              'public.tg_rides_set_vehicle()', 'public.tg_ride_offers_set_vehicle()'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00707: clients can execute %', v_fn;
    END IF;
  END LOOP;
END
$check$;

NOTIFY pgrst, 'reload schema';
