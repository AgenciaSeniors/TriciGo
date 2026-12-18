-- 00745: a driver keeps up to three vehicles, each reviewed on its own, and chooses the one he works
-- with.
--
-- Deliveries 2 and 3 of docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md; plan
-- docs/superpowers/plans/2026-12-09-multi-vehicle-2-choose-vehicle.md. Needs 00713
-- (rides.vehicle_id, ride_offers.vehicle_id, _vehicle_serves_ride).
--
-- vehicles.is_active keeps its meaning for every reader: the vehicle the driver works with, from now
-- on called his chosen vehicle. Dispatch (find_best_drivers, dispatch_ride, accept_ride_v2,
-- _driver_can_serve_ride, admin_ride_assist_candidates, find_nearby_vehicles,
-- notify_offline_drivers_for_searching_rides) already reads "the active vehicle" and is not touched.
-- What changes is who can make a vehicle active: for an approved or suspended driver it is always
-- one vehicle, approved (a unique index, the guard, and a check after every write of vehicles).
--
-- 1. vehicles: review_status, reviewed_at, removed_at, has_plate, plate_key.
--    driver_documents.vehicle_id. vehicle_review_notes: why a vehicle was rejected, for its driver
--    only (a passenger reads the vehicle row of his rides, 00713, so the note is not on it).
-- 2. Backfill, on the first application only (run again, it would take the vehicles added since for
--    rows of a redone onboarding): the chosen vehicle of every approved or suspended driver is
--    approved; every inactive vehicle was replaced by a redone registration and is removed; motos and triciclos with a filler
--    plate become "Sin chapa" (one admin_actions row each, with the old plate); approved real plates
--    get their plate_key unless another account has the same plate; vehicle documents get the
--    driver's chosen (else newest) vehicle. Then the checks, one chosen vehicle per driver (unique
--    index) and the plate_key index.
-- 3. tg_vehicles_client_guard, rewritten (00650's body, md5 e73b942b...):
--    - every writer: a vehicle never changes account (vehicle_owner_locked); at most 3 vehicles not
--      removed per driver (vehicle_limit), also when an admin undoes a removal;
--    - a driver, before approval: a registration replaces (removes) the one before, as in 00650;
--    - a driver, after approval: a new vehicle waits for its own review, not chosen; changing the
--      type or the plate of a vehicle sends that vehicle (not the profile) back to review, and if it
--      is the chosen one, only offline and without a ride, and it stops being chosen; a rejected
--      vehicle the driver edits goes back to review; a driver never writes the review, the choice
--      (is_active) or the removal;
--    - a filler plate on a moto or a triciclo means "Sin chapa"; an auto or a confort needs a plate.
-- 4. tg_vehicles_plate (every writer): no plate means plate_number = 'Sin chapa'; plate_key stays
--    only on an approved vehicle, not removed, whose real plate did not change.
-- 5. tg_vehicles_after_write: the chosen vehicle of an approved or suspended driver is approved
--    (vehicle_not_approved otherwise, for every writer); a confirmed plate that becomes effective on
--    the chosen vehicle of an online driver obeys the one-account rule (vehicle_in_use_elsewhere,
--    for every writer); a registration before approval takes the
--    vehicle documents the app uploaded before it; a plate that another account has (plate_key)
--    notifies that account (push and inbox, once per plate, registering account and day); an
--    online Moto Deportiva pilot works with a moto (pilot_needs_moto, for every writer).
-- 6. tg_driver_documents_vehicle: the vehicle of a registration, a vehicle photo or an operating
--    license (apps before 00745 do not send it); a new document for a rejected vehicle sends it back
--    to review.
-- 7. driver_profiles_approve_vehicle: approving a driver approves the vehicle he registered with.
-- 8. Going online (patch of tg_driver_profiles_protect_admin_fields, md5 eb950c28...): the chosen
--    vehicle is approved, and a vehicle with a confirmed real plate is online in one account at a
--    time (_vehicle_online_check and _plate_online_elsewhere: an advisory lock per plate,
--    _vehicle_plate_lock, which a confirmation takes too); a Moto Deportiva pilot goes online only
--    with a moto, and becomes a pilot only with a moto chosen or nothing chosen
--    (moto_deportiva_pilots_need_moto). A pilot online with another vehicle refuses the migration.
-- 9. _reclaim_released_ride (patch, md5 638c9028...): a released ride comes back only with a vehicle
--    that serves it.
-- 10. RPCs: set_current_vehicle and remove_my_vehicle (the driver); ops_review_vehicle,
--    ops_vehicles and ops_vehicles_to_review, the number of the queue for the panel's home and bell
--    (admins and operators). A review is bound to the card the reviewer saw
--    (_vehicle_review_token: the whole card of _vehicle_review_card, so nothing it shows is left out).
-- 11. Self-checks.
--
-- Rehearsal: supabase/tests/00745/run.sh, negative.sh, race.sh and reapply.sh.

-- Half of prod's deadlock_timeout (1 s): the app takes these tables in both orders (dispatch reads
-- vehicles and then writes driver_profiles; a driver going online locks his profile and then reads
-- vehicles), so no order avoids every lock cycle. In one, this migration gives up first (55P03) and
-- rolls back whole, instead of the deadlock detector failing a passenger's request. Apply it at a
-- quiet hour and run it again on 55P03 or 40P01 (00668 did the same).
SET lock_timeout = '500ms';

-- driver_profiles before vehicles: a driver going online locks his profile and then reads vehicles,
-- and this lock makes him wait before he reaches vehicles. A vehicle write locks the vehicle and
-- then the profile row (FOR UPDATE), which SHARE ROW EXCLUSIVE lets through.
LOCK TABLE public.driver_profiles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.vehicles IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.driver_documents IN ACCESS EXCLUSIVE MODE;

-- 0. Refuse bodies this migration does not know ---------------------------------------------------
DO $guard$
DECLARE
  v_md5 text;
BEGIN
  IF to_regprocedure('public._vehicle_serves_ride(uuid,uuid,text)') IS NULL
     OR to_regclass('public.ride_offers') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'rides' AND column_name = 'vehicle_id') THEN
    RAISE EXCEPTION '00745: 00713 is not applied';
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc
  WHERE oid = 'public.tg_vehicles_client_guard()'::regprocedure;
  IF v_md5 IS NULL OR v_md5 NOT IN ('e73b942bf8f3cebb15de8cd8d2b46ae2', '8663d6be568d64fd69976c22486ea657') THEN
    RAISE EXCEPTION '00745: tg_vehicles_client_guard has an unknown body (md5 %): not replaced', v_md5;
  END IF;
  -- The backfill (section 3) runs on the first application only: run again, it would take the
  -- vehicles added since for rows of a redone onboarding. The column the migration adds tells the
  -- first time. A setting of this transaction: when it is lost, the backfill does not run and the
  -- self-check (an approved driver on a vehicle that is not approved) stops a first application.
  PERFORM set_config('tricigo.m00745_backfill',
    CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                       AND table_name = 'vehicles' AND column_name = 'review_status')
         THEN 'done' ELSE 'run' END, true);
END
$guard$;

-- Patches a live body: md5 checked before (old) or already patched (new); the old text must appear
-- exactly once. Literals lose \r, so a CRLF paste patches the same.
CREATE OR REPLACE FUNCTION pg_temp.patch_00745(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                               p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_md5 text;
  v_def text;
  v_old text := replace(p_old, chr(13), '');
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN;
  ELSIF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00745: % has an unknown body (md5 %): not patched', p_fn, v_md5;
  END IF;
  v_def := pg_get_functiondef(p_fn);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION '00745: % does not carry the text to patch exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, v_old, replace(p_new, chr(13), ''));
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00745: % patched to an unexpected body (md5 %)', p_fn, v_md5;
  END IF;
END
$fn$;

-- 1. Columns -----------------------------------------------------------------------------------
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS has_plate boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS plate_key text;
COMMENT ON COLUMN public.vehicles.is_active IS
  '00745: the vehicle the driver works with (his chosen vehicle): at most one per driver, and for an approved or suspended driver always an approved one. Dispatch reads it.';
COMMENT ON COLUMN public.vehicles.review_status IS
  '00745: pending, approved or rejected. Written by the review (ops_review_vehicle, the approval of the driver); a driver''s change of type or plate sets it back to pending.';
COMMENT ON COLUMN public.vehicles.removed_at IS
  '00745: deleted by the driver (remove_my_vehicle) or replaced by a redone registration. The row stays for the rides that used it.';
COMMENT ON COLUMN public.vehicles.has_plate IS
  '00745: false for a moto or triciclo without a plate; plate_number is then ''Sin chapa''.';
COMMENT ON COLUMN public.vehicles.plate_key IS
  '00745: the confirmed real plate (letters and digits, upper case), set only by an approval. A vehicle with a plate_key is online in one account at a time.';

ALTER TABLE public.driver_documents
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL;

-- Why a vehicle was rejected, as the reviewer wrote it for its driver. Not a column of vehicles:
-- v_select (00713) lets a passenger read the vehicle row of any of his rides, and this is free text
-- about the driver's papers. Written only by ops_review_vehicle; who reviewed is in admin_actions.
CREATE TABLE IF NOT EXISTS public.vehicle_review_notes (
  vehicle_id uuid PRIMARY KEY REFERENCES public.vehicles(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  review_reason text NOT NULL,
  reviewed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.vehicle_review_notes IS
  '00745: the reason of a vehicle''s rejection, readable by its driver only. Shown while the vehicle is rejected.';
ALTER TABLE public.vehicle_review_notes ENABLE ROW LEVEL SECURITY;
DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.vehicle_review_notes'::regclass
                 AND polname = 'vehicle_review_notes_own') THEN
    CREATE POLICY vehicle_review_notes_own ON public.vehicle_review_notes FOR SELECT TO authenticated
      USING (driver_id IN (SELECT dp.id FROM public.driver_profiles dp WHERE dp.user_id = (SELECT auth.uid())));
  END IF;
END
$policy$;
REVOKE ALL ON public.vehicle_review_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vehicle_review_notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehicle_review_notes TO service_role;
CREATE INDEX IF NOT EXISTS idx_driver_documents_vehicle_id
  ON public.driver_documents (vehicle_id) WHERE vehicle_id IS NOT NULL;
COMMENT ON COLUMN public.driver_documents.vehicle_id IS
  '00745: the vehicle of a registration, a vehicle photo or an operating license. Filled by tg_driver_documents_vehicle when the app does not send it.';

-- 2. Plates ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._plate_key(p_plate text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  -- 00745: a plate reduced to its letters and digits, upper case; NULL when nothing is left. The
  -- rule of plateKey in @tricigo/utils and of the 00650 guard.
  SELECT nullif(upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g')), '')
$fn$;

CREATE OR REPLACE FUNCTION public._plate_is_placeholder(p_key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  -- 00745: no plate, or one the forms gave as an example (P123456, X12345, P00000...). Anchored, so
  -- a real plate that only contains 12345 is not one. isPlaceholderPlate in @tricigo/utils is the
  -- same rule.
  SELECT p_key IS NULL
      OR p_key ~ '^[A-Z]{0,2}(0+|12345|123456|1234567)$'
      OR p_key ~ '^[A-Z]{0,2}([0-9])\1{4,}$'
      OR p_key IN ('SINCHAPA', 'SINPLACA')
$fn$;
-- Clients run them: the plate trigger is not SECURITY DEFINER and a check constraint calls one.
REVOKE ALL ON FUNCTION public._plate_key(text), public._plate_is_placeholder(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._plate_key(text), public._plate_is_placeholder(text) TO authenticated, service_role;

-- 3. Backfill (the 00650 guard lets a write without a JWT through) ------------------------------
DO $backfill$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(driver_id::text, ', ') INTO v_bad FROM (
    SELECT driver_id FROM public.vehicles WHERE is_active GROUP BY driver_id HAVING count(*) > 1) d;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00745: drivers with more than one active vehicle: %', v_bad;
  END IF;
  IF current_setting('tricigo.m00745_backfill', true) IS DISTINCT FROM 'run' THEN
    RETURN;  -- applied before: every row written since follows the triggers below
  END IF;

  -- The vehicle an approved or suspended driver works with was reviewed with his profile.
  UPDATE public.vehicles v
     SET review_status = 'approved', reviewed_at = coalesce(dp.approved_at, v.created_at)
    FROM public.driver_profiles dp
   WHERE dp.id = v.driver_id AND v.is_active AND dp.status::text IN ('approved', 'suspended')
     AND v.review_status <> 'approved';

  -- Every inactive vehicle was replaced by a redone registration (00650).
  UPDATE public.vehicles SET removed_at = coalesce(updated_at, created_at)
   WHERE NOT is_active AND removed_at IS NULL;

  -- Filler plates on motos and triciclos: "Sin chapa". The old plate stays in admin_actions.
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  SELECT '00000000-0000-0000-0000-000000000001', 'vehicle_no_plate', 'vehicle', v.id::text,
         jsonb_build_object('plate_number', v.plate_number),
         jsonb_build_object('plate_number', 'Sin chapa', 'has_plate', false),
         '00745: the plate was a form example'
    FROM public.vehicles v
   WHERE v.removed_at IS NULL AND v.has_plate AND v.type::text IN ('moto', 'triciclo')
     AND public._plate_is_placeholder(public._plate_key(v.plate_number))
     AND NOT EXISTS (SELECT 1 FROM public.admin_actions a
                     WHERE a.action = 'vehicle_no_plate' AND a.target_id = v.id::text);
  UPDATE public.vehicles v SET has_plate = false, plate_number = 'Sin chapa'
   WHERE v.removed_at IS NULL AND v.has_plate AND v.type::text IN ('moto', 'triciclo')
     AND public._plate_is_placeholder(public._plate_key(v.plate_number));

  -- Confirmed real plates: approved, with a real plate that no other account has.
  UPDATE public.vehicles v SET plate_key = public._plate_key(v.plate_number)
   WHERE v.review_status = 'approved' AND v.has_plate AND v.removed_at IS NULL AND v.plate_key IS NULL
     AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number))
     AND NOT EXISTS (SELECT 1 FROM public.vehicles o
                     WHERE o.driver_id <> v.driver_id AND o.removed_at IS NULL AND o.has_plate
                       AND public._plate_key(o.plate_number) = public._plate_key(v.plate_number));

  -- Vehicle documents: the driver's chosen vehicle, else his newest.
  UPDATE public.driver_documents d
     SET vehicle_id = coalesce(
       (SELECT v.id FROM public.vehicles v WHERE v.driver_id = d.driver_id AND v.is_active),
       (SELECT v.id FROM public.vehicles v WHERE v.driver_id = d.driver_id
         ORDER BY v.created_at DESC, v.id DESC LIMIT 1))
   WHERE d.document_type::text IN ('vehicle_registration', 'vehicle_photo', 'operating_license')
     AND d.vehicle_id IS NULL;
END
$backfill$;

-- 4. Checks and indexes ---------------------------------------------------------------------------
DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_review_status_valid') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_review_status_valid
      CHECK (review_status IN ('pending', 'approved', 'rejected'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_plate_needed') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_plate_needed
      CHECK (has_plate OR (type IN ('moto', 'triciclo') AND plate_number = 'Sin chapa'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_removed_not_chosen') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_removed_not_chosen
      CHECK (removed_at IS NULL OR NOT is_active);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_plate_key_confirmed') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_plate_key_confirmed
      CHECK (plate_key IS NULL OR (review_status = 'approved' AND has_plate AND removed_at IS NULL
                                   AND plate_key = public._plate_key(plate_number)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.driver_documents'::regclass
                 AND conname = 'driver_documents_vehicle_only_vehicle_docs') THEN
    ALTER TABLE public.driver_documents ADD CONSTRAINT driver_documents_vehicle_only_vehicle_docs
      CHECK (vehicle_id IS NULL OR document_type IN ('vehicle_registration', 'vehicle_photo', 'operating_license'));
  END IF;
END
$constraints$;
CREATE UNIQUE INDEX IF NOT EXISTS vehicles_one_chosen_per_driver ON public.vehicles (driver_id) WHERE is_active;
CREATE INDEX IF NOT EXISTS vehicles_plate_key ON public.vehicles (plate_key) WHERE plate_key IS NOT NULL;

-- 5. The vehicle guard ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_vehicles_client_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status text;
  v_count integer;
  v_client boolean;
  v_review boolean;
BEGIN
  -- 00745. A vehicle never changes account, whoever writes: its review, its documents, its note and
  -- its plate's rule belong to the account that registered it. To pass one to another driver, it is
  -- removed here and the other account registers it.
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.driver_id IS DISTINCT FROM OLD.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Un vehículo no se puede pasar a otra cuenta: se elimina de esta y la otra cuenta lo registra.',
      DETAIL = 'vehicle_owner_locked';
  END IF;
  -- The 00745 functions (set_current_vehicle, remove_my_vehicle, ops_review_vehicle, the approval of
  -- a driver, the document trigger) and this function set app.vehicles_internal around exactly the
  -- write they need.
  IF coalesce(current_setting('app.vehicles_internal', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  v_client := auth.uid() IS NOT NULL AND NOT public.is_admin();

  -- A client writes only his own vehicles. Row-level security checks an insert after this trigger,
  -- so without this a passenger could learn another driver's state (suspended, three vehicles) from
  -- the error, and take his profile's lock.
  IF v_client AND NOT EXISTS (SELECT 1 FROM driver_profiles dp
                              WHERE dp.id = NEW.driver_id AND dp.user_id = auth.uid()) THEN
    IF TG_OP = 'UPDATE' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Un vehículo no se puede pasar a otra cuenta.',
        DETAIL = 'vehicle_owner_locked';
    END IF;
    RETURN NEW;  -- v_insert refuses it
  END IF;

  -- Locks the profile: the status read here holds until the end, and a choice or a review of the
  -- same driver waits (00650).
  SELECT dp.status::text INTO v_status FROM driver_profiles dp WHERE dp.id = NEW.driver_id FOR UPDATE;

  IF TG_OP = 'INSERT' THEN
    -- Before approval a registration replaces the one before it (a retried or redone onboarding).
    IF v_client AND NEW.is_active
       AND (v_status IS NULL OR v_status IN ('pending_verification', 'under_review', 'rejected')) THEN
      PERFORM set_config('app.vehicles_internal', '1', true);
      UPDATE vehicles SET is_active = false, removed_at = now()
       WHERE driver_id = NEW.driver_id AND removed_at IS NULL AND id IS DISTINCT FROM NEW.id;
      PERFORM set_config('app.vehicles_internal', '', true);
    END IF;
    SELECT count(*) INTO v_count FROM vehicles
     WHERE driver_id = NEW.driver_id AND removed_at IS NULL AND id IS DISTINCT FROM NEW.id;
    -- A driver's removed_at is reset below: it does not take a vehicle out of the count.
    IF v_count >= 3 AND (v_client OR NEW.removed_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Puedes tener hasta 3 vehículos. Elimina uno para agregar otro.',
        DETAIL = 'vehicle_limit';
    END IF;
  ELSIF NOT v_client AND NEW.removed_at IS NULL AND OLD.removed_at IS NOT NULL THEN
    -- An admin who undoes a removal adds one to that driver's vehicles: the limit holds for it too.
    -- A client cannot (below).
    SELECT count(*) INTO v_count FROM vehicles
     WHERE driver_id = NEW.driver_id AND removed_at IS NULL
       AND id IS DISTINCT FROM NEW.id AND id IS DISTINCT FROM OLD.id;
    IF v_count >= 3 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ese conductor ya tiene 3 vehículos: elimina uno antes.',
        DETAIL = 'vehicle_limit';
    END IF;
  END IF;

  IF NOT v_client THEN
    RETURN NEW;
  END IF;

  -- What only the review, the choice and the removal write.
  IF TG_OP = 'INSERT' THEN
    NEW.review_status := 'pending';
    NEW.reviewed_at := NULL;
    NEW.plate_key := NULL;
    NEW.removed_at := NULL;
  ELSE
    IF OLD.removed_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ese vehículo fue eliminado.',
        DETAIL = 'vehicle_removed';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Elige con qué vehículo trabajas en «Mis vehículos».',
        DETAIL = 'vehicle_active_locked';
    END IF;
    NEW.review_status := OLD.review_status;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.plate_key := OLD.plate_key;
    NEW.removed_at := OLD.removed_at;
  END IF;

  -- An app before 00745 does not send has_plate: a real plate written on a vehicle without one
  -- means it has one now.
  IF TG_OP = 'UPDATE' AND NOT OLD.has_plate AND NOT NEW.has_plate
     AND NEW.plate_number IS DISTINCT FROM OLD.plate_number
     AND NOT public._plate_is_placeholder(public._plate_key(NEW.plate_number)) THEN
    NEW.has_plate := true;
  END IF;

  -- The plate: a filler plate on a moto or a triciclo means it has none; an auto needs a real one.
  IF NEW.has_plate AND public._plate_is_placeholder(public._plate_key(NEW.plate_number))
     AND (TG_OP = 'INSERT' OR NOT OLD.has_plate OR NEW.type IS DISTINCT FROM OLD.type
          OR public._plate_key(NEW.plate_number) IS DISTINCT FROM public._plate_key(OLD.plate_number)) THEN
    IF NEW.type::text IN ('moto', 'triciclo') THEN
      NEW.has_plate := false;
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Escribe la chapa tal como aparece en la circulación del vehículo.',
        DETAIL = 'vehicle_plate_placeholder';
    END IF;
  END IF;
  IF NOT NEW.has_plate AND NEW.type::text NOT IN ('moto', 'triciclo') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Un auto necesita chapa: escríbela tal como aparece en la circulación.',
      DETAIL = 'vehicle_plate_required';
  END IF;

  -- A new type, or a different real plate (adding or removing it included). Without a plate the
  -- text does not count: an app before 00745 cannot leave "Sin chapa" in its form and retypes a
  -- filler, which the plate trigger turns back into "Sin chapa".
  IF TG_OP = 'UPDATE' THEN
    v_review := NEW.type IS DISTINCT FROM OLD.type OR NEW.has_plate IS DISTINCT FROM OLD.has_plate
                OR CASE WHEN NEW.has_plate THEN public._plate_key(NEW.plate_number) END
                   IS DISTINCT FROM CASE WHEN OLD.has_plate THEN public._plate_key(OLD.plate_number) END;
  END IF;

  -- Not approved yet: the vehicle is reviewed with the rest of the profile. A vehicle approved
  -- before (a driver sent back to review by a direct write) whose type or plate changes is reviewed
  -- again: approving the profile approves only the vehicle he works with.
  IF v_status IS NULL OR v_status IN ('pending_verification', 'under_review', 'rejected') THEN
    IF TG_OP = 'UPDATE' AND v_review AND OLD.review_status = 'approved' THEN
      NEW.review_status := 'pending';
      NEW.reviewed_at := NULL;
      NEW.plate_key := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_status <> 'approved' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Tu cuenta está suspendida: para agregar un vehículo, escribe a soporte.',
        DETAIL = 'vehicle_add_while_suspended';
    END IF;
    -- A vehicle added after approval waits for its own review and is not chosen.
    NEW.is_active := false;
    RETURN NEW;
  END IF;

  IF NOT v_review THEN
    -- Make, model, year, color, capacity, photo and cargo save as they are; a rejected vehicle the
    -- driver corrects goes back to review.
    IF OLD.review_status = 'rejected' THEN
      NEW.review_status := 'pending';
      NEW.reviewed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF v_status <> 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Tu cuenta está suspendida: para cambiar el tipo o la chapa del vehículo, escribe a soporte.',
      DETAIL = 'vehicle_change_while_suspended';
  END IF;

  IF OLD.is_active THEN
    IF EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = NEW.driver_id
               AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Termina el viaje en curso antes de cambiar el tipo o la chapa del vehículo.',
        DETAIL = 'vehicle_change_during_ride';
    END IF;
    IF EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.is_online) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Desconéctate antes de cambiar el tipo o la chapa del vehículo con el que trabajas.',
        DETAIL = 'vehicle_change_while_online';
    END IF;
    -- It stops being chosen until a reviewer approves it again; the offers made for it expire.
    NEW.is_active := false;
    UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now())
     WHERE driver_profile_id = NEW.driver_id AND status = 'pending';
  END IF;
  NEW.review_status := 'pending';
  NEW.reviewed_at := NULL;
  NEW.plate_key := NULL;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_vehicles_client_guard() FROM PUBLIC, anon, authenticated;

-- 6. The plate, for every writer --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_vehicles_plate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  -- 00745: the installed apps show plate_number, so a vehicle without a plate says "Sin chapa".
  -- plate_key is the confirmed plate: it stays only on an approved vehicle, not removed, whose real
  -- plate did not change.
  IF NOT NEW.has_plate THEN
    NEW.plate_number := 'Sin chapa';
    NEW.plate_key := NULL;
  ELSIF NEW.review_status IS DISTINCT FROM 'approved' OR NEW.removed_at IS NOT NULL
        OR public._plate_is_placeholder(public._plate_key(NEW.plate_number))
        OR NEW.plate_key IS DISTINCT FROM public._plate_key(NEW.plate_number)
        OR (TG_OP = 'UPDATE' AND (NOT OLD.has_plate
             OR public._plate_key(NEW.plate_number) IS DISTINCT FROM public._plate_key(OLD.plate_number))) THEN
    NEW.plate_key := NULL;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_vehicles_plate() FROM PUBLIC, anon, authenticated;

-- 7. The notice to the other accounts with the same plate -----------------------------------------
CREATE OR REPLACE FUNCTION public._vehicle_plate_notice(p_vehicle_id uuid, p_driver_id uuid, p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_users uuid[];
  v_name text;
  v_service_key text;
BEGIN
  -- 00745: never fails the registration that fired it.
  BEGIN
    SELECT array_agg(DISTINCT dp.user_id) INTO v_users
      FROM vehicles o JOIN driver_profiles dp ON dp.id = o.driver_id
     WHERE o.plate_key = p_key AND o.removed_at IS NULL AND o.driver_id <> p_driver_id;
    IF v_users IS NULL THEN
      RETURN;
    END IF;
    IF NOT (SELECT r.allowed FROM check_rate_limit('vehicle-plate-notice:' || p_key || ':' || p_driver_id::text, 1, 86400) r) THEN
      RETURN;
    END IF;
    SELECT coalesce(_third_party_person_name(u.full_name), 'Otra persona') INTO v_name
      FROM driver_profiles dp JOIN users u ON u.id = dp.user_id WHERE dp.id = p_driver_id;
    v_service_key := get_service_role_key();
    IF v_service_key IS NULL OR v_service_key = '' THEN
      PERFORM log_rpc_attempt('vehicle_plate_notice', auth.uid(), p_vehicle_id, 'push_failed',
        jsonb_build_object('error', 'no service role key'));
      RETURN;
    END IF;
    PERFORM cron_http_post('vehicle-plate-notice',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'Authorization', 'Bearer ' || v_service_key, 'apikey', v_service_key),
      body    := jsonb_build_object(
        'user_ids', to_jsonb(v_users::text[]),
        'title', 'Tu chapa en otra cuenta',
        'body', format('%s registró en TriciGo un vehículo con la chapa %s, la misma de un vehículo de tu cuenta. Si no se lo prestaste, escríbenos a soporte.',
                       coalesce(v_name, 'Otra persona'), p_key),
        'category', 'system',
        'data', jsonb_build_object('type', 'vehicle_plate_notice')));
  EXCEPTION WHEN OTHERS THEN
    PERFORM log_rpc_attempt('vehicle_plate_notice', auth.uid(), p_vehicle_id, 'push_failed',
      jsonb_build_object('error', SQLERRM));
  END;
END
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_plate_notice(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- The one lock of a plate. Who reads or changes what several accounts share of a plate (which one is
-- online with it, what the card of a review says of the others) takes it first.
CREATE OR REPLACE FUNCTION public._vehicle_plate_lock(VARIADIC p_keys text[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_key text;
BEGIN
  -- 00745: until the transaction ends. Several plates in one order, so two writers cannot wait for
  -- each other. Nothing for no plate or a filler: those identify no vehicle.
  FOR v_key IN SELECT DISTINCT k FROM unnest(p_keys) AS k
                WHERE k IS NOT NULL AND NOT public._plate_is_placeholder(k) ORDER BY k LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('vehicle_plate_online:' || v_key, 0));
  END LOOP;
END
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_plate_lock(text[]) FROM PUBLIC, anon, authenticated;

-- One account online per confirmed plate: every write that would put a confirmed plate online
-- (going online, a confirmation or another write on the chosen vehicle of an online driver) asks
-- here first.
CREATE OR REPLACE FUNCTION public._plate_online_elsewhere(p_key text, p_driver_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00745: true when another account is online with a chosen vehicle whose confirmed plate is p_key.
  -- The plate's lock comes first, so two writers that would put the same plate online in two
  -- accounts run one after the other, and the second one reads the first one's commit (a new
  -- snapshot per statement in READ COMMITTED).
  IF p_key IS NULL THEN
    RETURN false;
  END IF;
  PERFORM public._vehicle_plate_lock(p_key);
  RETURN EXISTS (SELECT 1 FROM vehicles o JOIN driver_profiles d ON d.id = o.driver_id
                  WHERE o.plate_key = p_key AND o.is_active AND d.is_online AND o.driver_id <> p_driver_id);
END
$fn$;
REVOKE ALL ON FUNCTION public._plate_online_elsewhere(text, uuid) FROM PUBLIC, anon, authenticated;

-- 8. After a write of vehicles ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_vehicles_after_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_status text;
  v_key text := CASE WHEN NEW.has_plate THEN public._plate_key(NEW.plate_number) END;
  v_old_key text;
BEGIN
  -- 00745. What the review card of another account with this plate shows of this vehicle (its plate,
  -- its review, whether it is confirmed, chosen or removed, and whose it is), written by anyone, takes
  -- the plate's lock: a review of that other vehicle waits for it and finds its card stale, or it
  -- waits for the review. First of all, so every read of other accounts below comes after the lock.
  IF TG_OP = 'UPDATE' THEN
    v_old_key := CASE WHEN OLD.has_plate THEN public._plate_key(OLD.plate_number) END;
  END IF;
  IF TG_OP = 'INSERT' OR v_old_key IS DISTINCT FROM v_key
     OR (OLD.review_status, OLD.plate_key, OLD.is_active, OLD.removed_at, OLD.driver_id)
        IS DISTINCT FROM (NEW.review_status, NEW.plate_key, NEW.is_active, NEW.removed_at, NEW.driver_id) THEN
    PERFORM public._vehicle_plate_lock(v_old_key, v_key);
  END IF;
  SELECT dp.status::text INTO v_status FROM driver_profiles dp WHERE dp.id = NEW.driver_id;

  -- (0) An online Moto Deportiva pilot works with a moto, whoever writes: he gets only Moto
  -- Deportiva offers, which go only to motos (00679), and the service would show him available. The
  -- app cannot change the chosen vehicle online; an admin's write can, whatever it changes (a new
  -- vehicle, another one chosen, a change of type, a vehicle moved into his account), so this looks
  -- at the row as it ends up. The profile of NEW.driver_id is locked already (the vehicle guard locks
  -- it for every writer, and the 00745 functions that write with app.vehicles_internal lock it
  -- themselves), so going online and becoming a pilot run before or after this write, and this reads
  -- what they committed.
  IF NEW.is_active AND NEW.type::text <> 'moto'
     AND EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.is_online)
     AND EXISTS (SELECT 1 FROM moto_deportiva_pilots WHERE driver_profile_id = NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Como piloto de Moto Deportiva solo puedes trabajar con una moto.',
      DETAIL = 'pilot_needs_moto';
  END IF;

  -- (1) The vehicle an approved driver works with is approved, whoever writes. Dispatch
  -- reads "the active vehicle" of approved drivers: this keeps a vehicle in review or rejected out
  -- of it. Not for a suspended driver: one suspended during a 00650 re-review works with a vehicle
  -- in review, and approving him again approves it with him (driver_profiles_approve_vehicle).
  IF NEW.is_active AND NEW.review_status <> 'approved' AND v_status = 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo todavía no está aprobado.',
      DETAIL = 'vehicle_not_approved';
  END IF;

  -- (1b) A confirmed plate on the chosen vehicle of an online driver: no other account may be online
  -- with it, as when going online, whatever the write changed (a confirmation, a vehicle chosen now,
  -- or an admin's write that moves a vehicle into an online driver's account), so this looks at the
  -- row as it ends up. _plate_online_elsewhere takes the plate's lock before it reads.
  IF NEW.plate_key IS NOT NULL AND NEW.is_active
     AND EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.is_online)
     AND public._plate_online_elsewhere(NEW.plate_key, NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo ya está conectado en otra cuenta.',
      DETAIL = 'vehicle_in_use_elsewhere';
  END IF;

  -- (2) A registration before approval takes the vehicle documents the app uploaded before it, or
  -- left on the vehicle it replaced.
  IF TG_OP = 'INSERT' AND NEW.is_active
     AND coalesce(v_status, 'pending_verification') IN ('pending_verification', 'under_review', 'rejected') THEN
    UPDATE driver_documents d SET vehicle_id = NEW.id
     WHERE d.driver_id = NEW.driver_id
       AND d.document_type::text IN ('vehicle_registration', 'vehicle_photo', 'operating_license')
       AND (d.vehicle_id IS NULL OR d.vehicle_id IN (SELECT v.id FROM vehicles v
                                                     WHERE v.driver_id = NEW.driver_id AND v.removed_at IS NOT NULL));
  END IF;

  -- (3) A plate registered by a driver: the other accounts that have it confirmed are told.
  IF v_key IS NOT NULL AND v_old_key IS DISTINCT FROM v_key AND NEW.removed_at IS NULL
     AND NOT public._plate_is_placeholder(v_key) AND auth.uid() IS NOT NULL THEN
    PERFORM public._vehicle_plate_notice(NEW.id, NEW.driver_id, v_key);
  END IF;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_vehicles_after_write() FROM PUBLIC, anon, authenticated;

-- 9. The vehicle of a vehicle document ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_driver_documents_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00745: a registration, a vehicle photo and an operating license belong to a vehicle.
  IF NEW.document_type::text NOT IN ('vehicle_registration', 'vehicle_photo', 'operating_license') THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.vehicle_id IS NULL THEN
    -- Apps before 00745 do not send it: the chosen vehicle, else the newest not removed, else none
    -- yet (the onboarding uploads documents before the vehicle; its registration takes them). Only
    -- for a new document: a vehicle deleted with SQL sets its documents' vehicle_id to NULL (ON
    -- DELETE SET NULL), and they must not move to another vehicle.
    IF TG_OP = 'INSERT' THEN
      SELECT v.id INTO NEW.vehicle_id FROM vehicles v
       WHERE v.driver_id = NEW.driver_id AND v.removed_at IS NULL
       ORDER BY v.is_active DESC, v.created_at DESC, v.id DESC LIMIT 1;
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No se pudo guardar el documento. Vuelve a subirlo desde la app.',
      DETAIL = 'document_vehicle_not_own';
  END IF;
  -- A new document for a rejected vehicle sends it back to review.
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL AND NEW.vehicle_id IS NOT NULL THEN
    PERFORM set_config('app.vehicles_internal', '1', true);
    UPDATE vehicles SET review_status = 'pending', reviewed_at = NULL
     WHERE id = NEW.vehicle_id AND review_status = 'rejected' AND removed_at IS NULL;
    PERFORM set_config('app.vehicles_internal', '', true);
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_driver_documents_vehicle() FROM PUBLIC, anon, authenticated;

-- 10. Approving a driver approves the vehicle he registered with --------------------------------------
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_approve_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_key text;
BEGIN
  -- 00745: the reviewer approved the profile with its vehicle (ops_set_driver_status, auto-admin, an
  -- admin edit). The 00491 gate already required an active vehicle.
  -- The plate's lock first: a registration of the same plate in flight in another account commits
  -- before the check below reads, or it waits for this approval and its notice finds the plate.
  SELECT public._plate_key(v.plate_number) INTO v_key FROM vehicles v
   WHERE v.driver_id = NEW.id AND v.is_active AND v.review_status <> 'approved' AND v.has_plate;
  PERFORM public._vehicle_plate_lock(v_key);
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles v
     SET review_status = 'approved', reviewed_at = now(),
         -- The plate is confirmed only when no other account has it (as the backfill): otherwise the
         -- queue shows it to confirm, with the other accounts, and a reviewer decides.
         plate_key = CASE WHEN v.has_plate AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number))
                               AND NOT EXISTS (SELECT 1 FROM vehicles o
                                               WHERE o.driver_id <> v.driver_id AND o.removed_at IS NULL AND o.has_plate
                                                 AND public._plate_key(o.plate_number) = public._plate_key(v.plate_number))
                          THEN public._plate_key(v.plate_number) END
   WHERE v.driver_id = NEW.id AND v.is_active AND v.review_status <> 'approved';
  PERFORM set_config('app.vehicles_internal', '', true);
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_driver_profiles_approve_vehicle() FROM PUBLIC, anon, authenticated;

-- 11. Going online -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._vehicle_online_check(p_driver_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_vehicle uuid;
  v_review text;
  v_key text;
  v_type text;
BEGIN
  -- 00745: called by tg_driver_profiles_protect_admin_fields when a driver goes online, whoever
  -- writes (admins and the 00540 auto-restore included), with his profile locked by that update. The
  -- 00491 gate above it already refused a driver without a chosen vehicle.
  SELECT v.id, v.review_status, v.plate_key, v.type::text INTO v_vehicle, v_review, v_key, v_type
    FROM vehicles v WHERE v.driver_id = p_driver_id AND v.is_active;
  IF v_vehicle IS NULL THEN
    RETURN;
  END IF;
  IF v_review IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El vehículo con el que trabajas todavía no está aprobado.',
      DETAIL = 'vehicle_not_approved';
  END IF;
  -- A Moto Deportiva pilot goes online only with a moto: with another vehicle nobody could reach him
  -- (00679), while the service would show him available. A pilot can arrive here with another
  -- vehicle chosen from before this migration, or after an admin's write while he was offline.
  IF v_type <> 'moto' AND EXISTS (SELECT 1 FROM moto_deportiva_pilots WHERE driver_profile_id = p_driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Como piloto de Moto Deportiva solo puedes trabajar con una moto: elige una en «Mis vehículos».',
      DETAIL = 'pilot_needs_moto';
  END IF;
  -- One account online per confirmed plate (no plate, or one not confirmed: nothing tells two
  -- registrations apart).
  IF public._plate_online_elsewhere(v_key, p_driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo ya está conectado en otra cuenta. Si es tuyo y no lo prestaste, escríbenos a soporte.',
      DETAIL = 'vehicle_in_use_elsewhere';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_online_check(uuid) FROM PUBLIC, anon, authenticated;

-- A driver becomes a Moto Deportiva pilot with a moto chosen, or with nothing chosen (he cannot go
-- online without one), whoever adds him: admin_add_moto_deportiva_pilot (00679) checks it too, but
-- without a lock.
CREATE OR REPLACE FUNCTION public.tg_moto_deportiva_pilots_need_moto()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00745: his profile first. Choosing a vehicle (set_current_vehicle), going online and every
  -- vehicle write (the vehicle guard) take it too, so they run one after the other and the check
  -- below reads what the other one committed.
  PERFORM 1 FROM driver_profiles WHERE id = NEW.driver_profile_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id = NEW.driver_profile_id
             AND v.is_active AND v.type::text <> 'moto') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese conductor trabaja con un vehículo que no es una moto: un piloto de Moto Deportiva solo trabaja con una moto.',
      DETAIL = 'pilot_needs_moto';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_moto_deportiva_pilots_need_moto() FROM PUBLIC, anon, authenticated;

SELECT pg_temp.patch_00745(
  'public.tg_driver_profiles_protect_admin_fields()'::regprocedure,
  'eb950c28105cc3066e433bebcca03322', '2474931927c9bcea069408d40968e1f2',
$old1$    RAISE EXCEPTION 'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver %)', NEW.id;
  END IF;
$old1$,
$new1$    RAISE EXCEPTION 'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver %)', NEW.id;
  END IF;

  -- 00745: the chosen vehicle is approved, and a vehicle with a confirmed plate is online in one
  -- account at a time. Above every bypass, like the 00491 gates.
  IF NEW.is_online IS DISTINCT FROM OLD.is_online AND NEW.is_online = true THEN
    PERFORM public._vehicle_online_check(NEW.id);
  END IF;
$new1$);

-- 12. A released ride comes back only with a vehicle that serves it -------------------------------
-- Edited on 2026-12-18 (TG-65 on TG-6): 00753 patches this function too, before a different line.
-- On a database that got 00753 first the body is d831dbdf, and the same block gives 046c5e1c, the
-- body 00753 gives after 00745. Production applied this migration before 00753.
SELECT pg_temp.patch_00745(
  'public._reclaim_released_ride(uuid)'::regprocedure,
  CASE WHEN (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._reclaim_released_ride(uuid)'::regprocedure)
            IN ('d831dbdfdd1b190baa9c2fc8a260f963', '046c5e1c2aff7bdded4cf73b244ed575')
       THEN 'd831dbdfdd1b190baa9c2fc8a260f963' ELSE '638c90286e1a40992a3e236014a0bf24' END,
  CASE WHEN (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._reclaim_released_ride(uuid)'::regprocedure)
            IN ('d831dbdfdd1b190baa9c2fc8a260f963', '046c5e1c2aff7bdded4cf73b244ed575')
       THEN '046c5e1c2aff7bdded4cf73b244ed575' ELSE '9d51a1b2e70d44c87c19f21c3c3591c6' END,
$old2$  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
$old2$,
$new2$  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- 00745: only with a vehicle that serves this ride. While it was searching he could choose
  -- another vehicle (offline, no ride in progress).
  IF NOT EXISTS (SELECT 1 FROM public.vehicles v
                 WHERE v.driver_id = p_driver_id AND v.is_active
                   AND public._vehicle_serves_ride(v.id, p_driver_id, v_ride.service_type)) THEN
    RETURN NULL;
  END IF;
$new2$);

-- 13. The driver's RPCs ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_current_vehicle(p_vehicle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_me uuid := auth.uid();
  v_driver uuid;
  v_vehicle vehicles%ROWTYPE;
  v_online boolean;
  v_prev uuid;
  v_expired integer := 0;
BEGIN
  -- 00745: the driver chooses the vehicle he works with: his, approved, not removed; he is offline
  -- and has no ride in progress. His pending offers expire (they were for the other vehicle).
  SELECT v.driver_id INTO v_driver FROM vehicles v
    JOIN driver_profiles dp ON dp.id = v.driver_id
   WHERE v.id = p_vehicle_id AND dp.user_id = v_me;
  IF v_me IS NULL OR v_driver IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No encontramos ese vehículo en tu cuenta.',
      DETAIL = 'vehicle_not_found';
  END IF;
  -- The vehicles of the driver, then his profile: the order of a vehicle write (the guard).
  PERFORM 1 FROM vehicles WHERE driver_id = v_driver ORDER BY id FOR UPDATE;
  SELECT is_online INTO v_online FROM driver_profiles WHERE id = v_driver FOR UPDATE;
  SELECT * INTO v_vehicle FROM vehicles WHERE id = p_vehicle_id;
  IF v_vehicle.removed_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese vehículo fue eliminado.', DETAIL = 'vehicle_removed';
  END IF;
  IF v_vehicle.review_status <> 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese vehículo todavía no está aprobado.',
      DETAIL = 'vehicle_not_approved';
  END IF;
  -- A Moto Deportiva pilot gets only Moto Deportiva offers, and that service goes only to motos
  -- (00679): with another vehicle nobody could reach him, while the card said it was available.
  IF v_vehicle.type::text <> 'moto'
     AND EXISTS (SELECT 1 FROM moto_deportiva_pilots WHERE driver_profile_id = v_driver) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Como piloto de Moto Deportiva solo puedes trabajar con una moto.',
      DETAIL = 'pilot_needs_moto';
  END IF;
  IF v_online THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Desconéctate para cambiar de vehículo.',
      DETAIL = 'driver_online';
  END IF;
  IF EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = v_driver
             AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Termina el viaje en curso para cambiar de vehículo.',
      DETAIL = 'driver_on_ride';
  END IF;
  IF v_vehicle.is_active THEN
    RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'changed', false, 'expired_offers', 0);
  END IF;

  SELECT id INTO v_prev FROM vehicles WHERE driver_id = v_driver AND is_active;
  -- Both plates at once and in order (vehicles_after_write would take them one by one): two accounts
  -- that share both vehicles can swap them at the same instant.
  PERFORM public._vehicle_plate_lock(VARIADIC (
    SELECT array_agg(public._plate_key(v.plate_number)) FROM vehicles v
     WHERE v.driver_id = v_driver AND v.has_plate AND (v.is_active OR v.id = v_vehicle.id)));
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles SET is_active = false WHERE driver_id = v_driver AND is_active;
  UPDATE vehicles SET is_active = true WHERE id = v_vehicle.id;
  PERFORM set_config('app.vehicles_internal', '', true);
  UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now())
   WHERE driver_profile_id = v_driver AND status = 'pending';
  GET DIAGNOSTICS v_expired = ROW_COUNT;
  PERFORM log_rpc_attempt('set_current_vehicle', v_me, v_vehicle.id, 'success',
    jsonb_build_object('driver_profile_id', v_driver, 'previous_vehicle_id', v_prev, 'expired_offers', v_expired));
  RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'changed', true, 'expired_offers', v_expired);
END
$fn$;
REVOKE ALL ON FUNCTION public.set_current_vehicle(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_current_vehicle(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.remove_my_vehicle(p_vehicle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_me uuid := auth.uid();
  v_driver uuid;
  v_vehicle vehicles%ROWTYPE;
  v_online boolean;
  v_expired integer := 0;
BEGIN
  -- 00745: the driver deletes a vehicle. The row stays (rides keep showing it). The chosen one only
  -- offline and without a ride; then nothing is chosen until he picks another.
  SELECT v.driver_id INTO v_driver FROM vehicles v
    JOIN driver_profiles dp ON dp.id = v.driver_id
   WHERE v.id = p_vehicle_id AND dp.user_id = v_me;
  IF v_me IS NULL OR v_driver IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No encontramos ese vehículo en tu cuenta.',
      DETAIL = 'vehicle_not_found';
  END IF;
  PERFORM 1 FROM vehicles WHERE driver_id = v_driver ORDER BY id FOR UPDATE;
  SELECT is_online INTO v_online FROM driver_profiles WHERE id = v_driver FOR UPDATE;
  SELECT * INTO v_vehicle FROM vehicles WHERE id = p_vehicle_id;
  IF v_vehicle.removed_at IS NOT NULL THEN
    RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'removed', false);
  END IF;
  IF v_vehicle.is_active THEN
    IF v_online THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Desconéctate para eliminar el vehículo con el que trabajas.',
        DETAIL = 'driver_online';
    END IF;
    IF EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = v_driver
               AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Termina el viaje en curso para eliminar este vehículo.',
        DETAIL = 'driver_on_ride';
    END IF;
  END IF;
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles SET is_active = false, removed_at = now() WHERE id = v_vehicle.id;
  PERFORM set_config('app.vehicles_internal', '', true);
  IF v_vehicle.is_active THEN
    UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now())
     WHERE driver_profile_id = v_driver AND status = 'pending';
    GET DIAGNOSTICS v_expired = ROW_COUNT;
  END IF;
  PERFORM log_rpc_attempt('remove_my_vehicle', v_me, v_vehicle.id, 'success',
    jsonb_build_object('driver_profile_id', v_driver, 'was_chosen', v_vehicle.is_active, 'expired_offers', v_expired));
  RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'removed', true, 'was_chosen', v_vehicle.is_active);
END
$fn$;
REVOKE ALL ON FUNCTION public.remove_my_vehicle(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_my_vehicle(uuid) TO authenticated, service_role;

-- 14. The review, for admins and operators ------------------------------------------------------------
-- What a reviewer decides on: the vehicle, its driver, its documents, the driver's newest license and
-- the vehicles of other accounts with the same plate. Not who is online: it changes all the time and
-- decides nothing, because a plate online in another account is checked when the decision is taken.
CREATE OR REPLACE FUNCTION public._vehicle_review_card(p_vehicle_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
  -- 00745.
  SELECT jsonb_build_object(
           'id', v.id, 'driver_id', v.driver_id, 'type', v.type, 'make', v.make, 'model', v.model,
           'year', v.year, 'color', v.color, 'plate_number', v.plate_number, 'has_plate', v.has_plate,
           'capacity', v.capacity, 'photo_url', v.photo_url, 'accepts_cargo', v.accepts_cargo,
           'is_active', v.is_active, 'review_status', v.review_status,
           'review_reason', CASE WHEN v.review_status = 'rejected'
                                 THEN (SELECT n.review_reason FROM vehicle_review_notes n WHERE n.vehicle_id = v.id) END,
           'reviewed_at', v.reviewed_at, 'removed_at', v.removed_at, 'created_at', v.created_at,
           'plate_confirmed', v.plate_key IS NOT NULL,
           'plate_to_confirm', v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                               AND v.removed_at IS NULL
                               AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)),
           'driver', jsonb_build_object('id', dp.id, 'user_id', dp.user_id, 'full_name', u.full_name,
                                        'phone', u.phone, 'status', dp.status),
           'documents', coalesce((
             SELECT jsonb_agg(jsonb_build_object('id', d.id, 'document_type', d.document_type,
                                                 'storage_path', d.storage_path, 'mime_type', d.mime_type,
                                                 'uploaded_at', d.uploaded_at, 'is_verified', d.is_verified,
                                                 'rejection_reason', d.rejection_reason)
                              ORDER BY d.uploaded_at DESC, d.id DESC)
               FROM driver_documents d WHERE d.vehicle_id = v.id), '[]'::jsonb),
           'license', (
             SELECT jsonb_build_object('id', d.id, 'storage_path', d.storage_path, 'mime_type', d.mime_type,
                                       'uploaded_at', d.uploaded_at, 'is_verified', d.is_verified)
               FROM driver_documents d
              WHERE d.driver_id = v.driver_id AND d.document_type::text = 'drivers_license'
              ORDER BY d.uploaded_at DESC, d.id DESC LIMIT 1),
           'same_plate', coalesce((
             SELECT jsonb_agg(jsonb_build_object('driver_id', o.driver_id, 'vehicle_id', o.id,
                                                 'full_name', ou.full_name, 'review_status', o.review_status,
                                                 'is_active', o.is_active, 'plate_confirmed', o.plate_key IS NOT NULL)
                              ORDER BY o.created_at, o.id)
               FROM vehicles o
               JOIN driver_profiles od ON od.id = o.driver_id
               JOIN users ou ON ou.id = od.user_id
              WHERE v.has_plate AND o.has_plate AND o.removed_at IS NULL AND o.driver_id <> v.driver_id
                AND public._plate_key(o.plate_number) = public._plate_key(v.plate_number)), '[]'::jsonb))
    FROM vehicles v
    JOIN driver_profiles dp ON dp.id = v.driver_id
    JOIN users u ON u.id = dp.user_id
   WHERE v.id = p_vehicle_id
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_review_card(uuid) FROM PUBLIC, anon, authenticated;

-- The version of a card: all of it, and every column of the vehicle, its documents and the license,
-- shown or not. ops_vehicles hands it out with each card; ops_review_vehicle refuses a decision taken
-- on another version (vehicle_changed). UTC, so the text of the timestamps does not depend on the
-- session.
CREATE OR REPLACE FUNCTION public._vehicle_review_token(p_vehicle_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $fn$
  -- 00745.
  SELECT md5(jsonb_build_object(
           'card', public._vehicle_review_card(v.id),
           'vehicle', to_jsonb(v) - 'updated_at',
           'documents', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id)
                                    FROM driver_documents d WHERE d.vehicle_id = v.id), '[]'::jsonb),
           'license', (SELECT to_jsonb(d) FROM driver_documents d
                        WHERE d.driver_id = v.driver_id AND d.document_type::text = 'drivers_license'
                        ORDER BY d.uploaded_at DESC, d.id DESC LIMIT 1))::text)
    FROM vehicles v WHERE v.id = p_vehicle_id
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_review_token(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ops_review_vehicle(p_vehicle_id uuid, p_decision text,
                                                     p_expected_token text, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_me uuid := auth.uid();
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  v_vehicle vehicles%ROWTYPE;
  v_dp driver_profiles%ROWTYPE;
  v_refusal text;
  v_key text;
  v_choose boolean := false;
  v_confirm boolean;
  v_pilot_needs_moto boolean := false;
  v_label text;
  v_title text;
  v_body text;
BEGIN
  -- 00745: a vehicle added or changed after the driver's approval (pending), or an approved one
  -- whose plate is not confirmed yet (confirm: approve again). Bound to the card the reviewer saw.
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') THEN
    RETURN jsonb_build_object('error', 'invalid_decision');
  END IF;
  IF p_decision = 'reject' AND (v_reason IS NULL OR length(v_reason) < 3) THEN
    RETURN jsonb_build_object('error', 'reason_required');
  END IF;

  -- The vehicle, then the profile: the order of every vehicle write. A document being attached
  -- holds the vehicle (its foreign key) until it commits, so the token below includes it.
  SELECT * INTO v_vehicle FROM vehicles WHERE id = p_vehicle_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'vehicle_not_found');
  END IF;
  SELECT * INTO v_dp FROM driver_profiles WHERE id = v_vehicle.driver_id FOR UPDATE;
  v_refusal := public._ops_target_refusal(v_dp.user_id);
  IF v_refusal IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_refusal);
  END IF;
  -- What the card shows holds still until this decision commits: the vehicle and the profile are
  -- locked above (a new document or license waits on them through its foreign keys); the documents
  -- and licenses here (a verification or a rejection by another reviewer waits); and the plate (what
  -- another account does with a vehicle of the same plate waits, vehicles_after_write). Only the
  -- people's names and phones are not locked: one changed in this instant is a change made after it.
  PERFORM 1 FROM driver_documents d
   WHERE d.vehicle_id = v_vehicle.id
      OR (d.driver_id = v_vehicle.driver_id AND d.document_type::text = 'drivers_license')
     FOR SHARE;
  PERFORM public._vehicle_plate_lock(CASE WHEN v_vehicle.has_plate THEN public._plate_key(v_vehicle.plate_number) END);
  IF public._vehicle_review_token(v_vehicle.id) IS DISTINCT FROM p_expected_token THEN
    RETURN jsonb_build_object('error', 'vehicle_changed', 'review_status', v_vehicle.review_status);
  END IF;
  IF v_dp.status::text NOT IN ('approved', 'suspended') THEN
    -- The vehicle of a driver in review is reviewed with him (ops_set_driver_status).
    RETURN jsonb_build_object('error', 'driver_in_review');
  END IF;
  v_confirm := v_vehicle.review_status = 'approved';
  IF v_vehicle.removed_at IS NOT NULL
     OR NOT (v_vehicle.review_status = 'pending'
             OR (v_confirm AND p_decision = 'approve' AND v_vehicle.has_plate AND v_vehicle.plate_key IS NULL
                 AND NOT public._plate_is_placeholder(public._plate_key(v_vehicle.plate_number)))) THEN
    RETURN jsonb_build_object('error', 'invalid_transition', 'review_status', v_vehicle.review_status);
  END IF;
  -- A vehicle is approved on its photo and its circulación (or what stands for it without a plate),
  -- as a driver is approved on his vehicle (00491).
  IF p_decision = 'approve' AND NOT v_confirm
     AND (SELECT count(DISTINCT d.document_type) FROM driver_documents d
           WHERE d.vehicle_id = v_vehicle.id
             AND d.document_type::text IN ('vehicle_photo', 'vehicle_registration')) < 2 THEN
    RETURN jsonb_build_object('error', 'vehicle_documents_missing');
  END IF;

  IF p_decision = 'approve' THEN
    v_key := CASE WHEN v_vehicle.has_plate AND NOT public._plate_is_placeholder(public._plate_key(v_vehicle.plate_number))
                  THEN public._plate_key(v_vehicle.plate_number) END;
    -- Confirming the plate of a vehicle that is online now: no other account may be online with it
    -- (the going-online rule; vehicles_after_write checks it again for any other writer).
    IF v_key IS NOT NULL AND v_vehicle.is_active AND v_dp.is_online
       AND public._plate_online_elsewhere(v_key, v_dp.id) THEN
      RETURN jsonb_build_object('error', 'plate_in_use_elsewhere');
    END IF;
    -- A driver left without a chosen vehicle (his only one went back to review) works with it again,
    -- unless he is a Moto Deportiva pilot and it is not a moto (set_current_vehicle refuses it too).
    v_pilot_needs_moto := v_vehicle.type::text <> 'moto'
                          AND EXISTS (SELECT 1 FROM moto_deportiva_pilots WHERE driver_profile_id = v_dp.id);
    v_choose := NOT v_confirm AND NOT v_dp.is_online AND NOT v_pilot_needs_moto
                AND NOT EXISTS (SELECT 1 FROM vehicles WHERE driver_id = v_dp.id AND is_active);
  END IF;

  v_label := CASE v_vehicle.type::text WHEN 'moto' THEN 'moto' WHEN 'triciclo' THEN 'triciclo'
                                       WHEN 'confort' THEN 'auto Confort' ELSE 'auto' END;
  PERFORM set_config('app.vehicles_internal', '1', true);
  IF p_decision = 'approve' THEN
    UPDATE vehicles
       SET review_status = 'approved', reviewed_at = now(),
           plate_key = v_key, is_active = (is_active OR v_choose)
     WHERE id = v_vehicle.id;
    v_title := 'Vehículo aprobado';
    v_body := format('Aprobamos tu %s %s.', v_label,
                     CASE WHEN v_vehicle.has_plate THEN v_vehicle.plate_number ELSE 'sin chapa' END)
              || CASE WHEN v_choose THEN ' Ya puedes conectarte con él.'
                      WHEN v_pilot_needs_moto THEN ' Como piloto de Moto Deportiva solo puedes trabajar con una moto.'
                      ELSE ' Para trabajar con él, elígelo en «Mis vehículos» cuando estés desconectado.' END;
  ELSE
    -- Not chosen any more: approving the driver again (a suspended one) must not approve it with him.
    UPDATE vehicles
       SET review_status = 'rejected', reviewed_at = now(), plate_key = NULL,
           is_active = false
     WHERE id = v_vehicle.id;
    INSERT INTO vehicle_review_notes (vehicle_id, driver_id, review_reason, reviewed_by)
    VALUES (v_vehicle.id, v_dp.id, v_reason, v_me)
    ON CONFLICT (vehicle_id) DO UPDATE
      SET driver_id = EXCLUDED.driver_id, review_reason = EXCLUDED.review_reason,
          reviewed_by = EXCLUDED.reviewed_by, created_at = now();
    v_title := 'Vehículo no aprobado';
    v_body := format('No aprobamos tu %s: %s', v_label, v_reason);
  END IF;
  PERFORM set_config('app.vehicles_internal', '', true);

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  VALUES (v_me,
          CASE WHEN p_decision = 'reject' THEN 'reject_vehicle' WHEN v_confirm THEN 'confirm_vehicle_plate' ELSE 'approve_vehicle' END,
          'vehicle', v_vehicle.id::text,
          jsonb_build_object('review_status', v_vehicle.review_status, 'type', v_vehicle.type,
                             'plate_number', v_vehicle.plate_number, 'driver_profile_id', v_dp.id),
          jsonb_build_object('review_status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
                             'chosen', v_choose),
          v_reason);

  IF NOT v_confirm THEN
    PERFORM public._ops_user_push('ops_review_vehicle', v_vehicle.id, v_dp.user_id, v_title, v_body,
      jsonb_build_object('type', 'vehicle_review', 'vehicle_id', v_vehicle.id,
                         'status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END));
  END IF;
  RETURN jsonb_build_object('success', true,
                            'review_status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
                            'chosen', v_choose);
END
$fn$;
REVOKE ALL ON FUNCTION public.ops_review_vehicle(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_review_vehicle(uuid, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ops_vehicles(p_driver_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00745: without a driver, the review queue: vehicles in review, and approved ones whose plate is
  -- not confirmed, of approved or suspended drivers, oldest first. With a driver: all his vehicles,
  -- removed ones included, the chosen one first. Each with its documents and the other accounts
  -- that have the same plate.
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('vehicles', coalesce((
    SELECT jsonb_agg(q.card ORDER BY q.k1, q.k2, q.k3)
      FROM (
        SELECT public._vehicle_review_card(v.id)
               || jsonb_build_object('review_token', public._vehicle_review_token(v.id)) AS card,
               CASE WHEN p_driver_id IS NULL THEN 0 WHEN v.is_active THEN 0 WHEN v.removed_at IS NULL THEN 1 ELSE 2 END AS k1,
               CASE WHEN p_driver_id IS NULL THEN v.created_at END AS k2,
               CASE WHEN p_driver_id IS NOT NULL THEN -extract(epoch FROM v.created_at) END AS k3
          FROM vehicles v
          JOIN driver_profiles dp ON dp.id = v.driver_id
         WHERE (p_driver_id IS NOT NULL AND v.driver_id = p_driver_id)
            OR (p_driver_id IS NULL AND v.removed_at IS NULL AND dp.status::text IN ('approved', 'suspended')
                AND (v.review_status = 'pending'
                     OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                         AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)))))
      ) q), '[]'::jsonb));
END
$fn$;
REVOKE ALL ON FUNCTION public.ops_vehicles(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_vehicles(uuid) TO authenticated, service_role;

-- The number of the queue, for the panel's home and bell (waitingQueues): the same vehicles
-- ops_vehicles lists without a driver. NULL for anyone but admins and operators, so the bell of a
-- marketing account reads "not known" instead of failing.
CREATE OR REPLACE FUNCTION public.ops_vehicles_to_review()
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00745: keep this filter the one of ops_vehicles(NULL); the rehearsal compares them.
  IF NOT public.is_ops_staff() THEN
    RETURN NULL;
  END IF;
  RETURN (SELECT count(*)
            FROM vehicles v
            JOIN driver_profiles dp ON dp.id = v.driver_id
           WHERE v.removed_at IS NULL AND dp.status::text IN ('approved', 'suspended')
             AND (v.review_status = 'pending'
                  OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                      AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)))));
END
$fn$;
REVOKE ALL ON FUNCTION public.ops_vehicles_to_review() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_vehicles_to_review() TO authenticated, service_role;

-- 15. Triggers -------------------------------------------------------------------------------------
-- trg_vehicles_client_guard stays (BEFORE INSERT OR UPDATE); vehicles_plate sorts after it, so the
-- plate sees the guard's "Sin chapa" decision.
CREATE OR REPLACE TRIGGER vehicles_plate
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_plate();
CREATE OR REPLACE TRIGGER vehicles_after_write
  AFTER INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_after_write();
CREATE OR REPLACE TRIGGER driver_documents_vehicle
  BEFORE INSERT OR UPDATE OF vehicle_id, document_type ON public.driver_documents
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_documents_vehicle();
CREATE OR REPLACE TRIGGER driver_profiles_approve_vehicle
  AFTER UPDATE OF status ON public.driver_profiles
  FOR EACH ROW WHEN (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION public.tg_driver_profiles_approve_vehicle();
CREATE OR REPLACE TRIGGER moto_deportiva_pilots_need_moto
  BEFORE INSERT OR UPDATE OF driver_profile_id ON public.moto_deportiva_pilots
  FOR EACH ROW EXECUTE FUNCTION public.tg_moto_deportiva_pilots_need_moto();

-- 16. Pasted from Windows (CRLF), the new bodies would carry \r: recreate them without it.
DO $fix$
DECLARE
  v_fn regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public._plate_key(text)', 'public._plate_is_placeholder(text)', 'public.tg_vehicles_client_guard()',
    'public.tg_vehicles_plate()', 'public._vehicle_plate_notice(uuid,uuid,text)', 'public.tg_vehicles_after_write()',
    'public.tg_driver_documents_vehicle()', 'public.tg_driver_profiles_approve_vehicle()',
    'public._vehicle_online_check(uuid)', 'public.set_current_vehicle(uuid)', 'public.remove_my_vehicle(uuid)',
    'public.ops_review_vehicle(uuid,text,text,text)', 'public.ops_vehicles(uuid)', 'public.ops_vehicles_to_review()',
    'public._plate_online_elsewhere(text,uuid)', 'public._vehicle_plate_lock(text[])',
    'public._vehicle_review_card(uuid)', 'public._vehicle_review_token(uuid)',
    'public.tg_moto_deportiva_pilots_need_moto()'
  ]::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$fix$;

-- 17. Self-checks ------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_bad text;
  v_fn text;
BEGIN
  SELECT string_agg(f.fn || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('public.tg_vehicles_client_guard()', '8663d6be568d64fd69976c22486ea657'),
    ('public.tg_driver_profiles_protect_admin_fields()', '2474931927c9bcea069408d40968e1f2'),
    ('public._reclaim_released_ride(uuid)', '9d51a1b2e70d44c87c19f21c3c3591c6|046c5e1c2aff7bdded4cf73b244ed575')
  ) AS f(fn, want)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(f.fn)
  WHERE NOT coalesce(md5(p.prosrc) = ANY (string_to_array(f.want, '|')), false);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00745: bodies are not the ones of git: %', v_bad;
  END IF;

  -- One chosen vehicle per driver, approved for an approved driver.
  IF EXISTS (SELECT 1 FROM vehicles v JOIN driver_profiles dp ON dp.id = v.driver_id
             WHERE v.is_active AND v.review_status <> 'approved' AND dp.status::text = 'approved') THEN
    RAISE EXCEPTION '00745: an approved driver works with a vehicle that is not approved';
  END IF;
  -- An online Moto Deportiva pilot works with a moto. A pilot online with another vehicle from before
  -- this migration would stay online until he disconnects, and the service would show him available
  -- with nobody able to reach him: somebody decides first (a moto for him, or he stops being a pilot).
  SELECT string_agg(mp.driver_profile_id::text, ', ') INTO v_bad
    FROM moto_deportiva_pilots mp
    JOIN driver_profiles dp ON dp.id = mp.driver_profile_id AND dp.is_online
    JOIN vehicles v ON v.driver_id = dp.id AND v.is_active AND v.type::text <> 'moto';
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00745: Moto Deportiva pilots online with a vehicle that is not a moto: %', v_bad;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = 'public.vehicles'::regclass
                 AND i.indexrelid = 'public.vehicles_one_chosen_per_driver'::regclass AND i.indisunique
                 AND pg_get_expr(i.indpred, i.indrelid) = 'is_active') THEN
    RAISE EXCEPTION '00745: the one-chosen-vehicle index is missing';
  END IF;

  -- The triggers, in an order that matters: the 00650 guard before the plate trigger.
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND tgname IN
       ('trg_vehicles_client_guard', 'vehicles_plate', 'vehicles_after_write', 'driver_documents_vehicle',
        'driver_profiles_approve_vehicle', 'moto_deportiva_pilots_need_moto')) <> 6 THEN
    RAISE EXCEPTION '00745: a trigger is missing or disabled';
  END IF;

  -- No client writes what only the review writes: the guard resets it, and nothing else lets a
  -- client update vehicles (v_update is the only UPDATE policy).
  IF (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.vehicles'::regclass AND polcmd IN ('w', '*')) <> 1 THEN
    RAISE EXCEPTION '00745: vehicles has an UPDATE policy this migration does not know';
  END IF;

  -- Clients cannot run the internals; drivers and staff can run their RPCs.
  FOREACH v_fn IN ARRAY ARRAY['public.tg_vehicles_client_guard()', 'public.tg_vehicles_plate()',
                              'public._vehicle_plate_notice(uuid,uuid,text)', 'public.tg_vehicles_after_write()',
                              'public.tg_driver_documents_vehicle()', 'public.tg_driver_profiles_approve_vehicle()',
                              'public._vehicle_online_check(uuid)', 'public._plate_online_elsewhere(text,uuid)',
                              'public._vehicle_plate_lock(text[])', 'public._vehicle_review_card(uuid)',
                              'public._vehicle_review_token(uuid)', 'public.tg_moto_deportiva_pilots_need_moto()'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00745: clients can execute %', v_fn;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['public.set_current_vehicle(uuid)', 'public.remove_my_vehicle(uuid)',
                              'public.ops_review_vehicle(uuid,text,text,text)', 'public.ops_vehicles(uuid)',
                              'public.ops_vehicles_to_review()',
                              'public._plate_key(text)', 'public._plate_is_placeholder(text)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00745: wrong grants on %', v_fn;
    END IF;
  END LOOP;

  -- The review notes: only their driver reads them, and no client writes them.
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.vehicle_review_notes'::regclass)
     OR has_table_privilege('anon', 'public.vehicle_review_notes', 'SELECT')
     OR has_table_privilege('authenticated', 'public.vehicle_review_notes', 'INSERT')
     OR has_table_privilege('authenticated', 'public.vehicle_review_notes', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.vehicle_review_notes', 'DELETE')
     OR has_table_privilege('authenticated', 'public.vehicle_review_notes', 'TRUNCATE')
     OR (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.vehicle_review_notes'::regclass) <> 1 THEN
    RAISE EXCEPTION '00745: vehicle_review_notes is open to clients';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'vehicles'
             AND column_name IN ('review_reason', 'reviewed_by')) THEN
    RAISE EXCEPTION '00745: vehicles keeps a review note that passengers could read';
  END IF;
END
$check$;

RESET lock_timeout;
NOTIFY pgrst, 'reload schema';
