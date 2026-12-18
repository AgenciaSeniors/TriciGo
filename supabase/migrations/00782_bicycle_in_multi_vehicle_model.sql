-- ============================================================
-- 00782 — Bicycles in the multi-vehicle model (TG-4 on TG-6)
--
-- Needs 00745 (several vehicles per driver, reviewed one by one, "Sin chapa") and 00781 (bicycles in
-- dispatch, vehicles.photo_required_since). 00781 was written before 00745 and assumed a bicycle
-- with an empty plate and a driver who goes back to review when his vehicle changes; 00745 changed
-- both. This migration makes the two agree:
--
-- A. A bicycle never has a plate: it is "Sin chapa" (has_plate = false), as a moto or a triciclo
--    may be. The vehicles_plate_needed check and tg_vehicles_client_guard (md5 8663d6be…) accept it;
--    tg_vehicles_delivery_rules (00781) turns has_plate off for every bicycle, and vehicles_plate
--    (00745, sorted after it) writes "Sin chapa".
-- B. ops_review_vehicle (md5 3a8e4eda…): a bicycle is approved on its photo alone (it has no
--    circulación), and its notice names it a bicycle.
-- C. tg_driver_profiles_vehicle_photo (00781): the photo is the chosen vehicle's own (00745 ties
--    documents to their vehicle), and a vehicle already approved on its own review (ops_review_vehicle)
--    does not ask for it again, so reinstating a suspended driver is not blocked.
--
-- Rehearsal: supabase/tests/00782/run.sh
-- ============================================================

-- Under deadlock_timeout (1 s): on a lock cycle with the apps this migration is the one undone.
SET lock_timeout = '500ms';

DO $need$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name = 'has_plate') THEN
    RAISE EXCEPTION '00782: apply 00745 first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name = 'photo_required_since') THEN
    RAISE EXCEPTION '00782: apply 00781 first';
  END IF;
END
$need$;

-- The order of 00745: a driver going online locks his profile and then reads vehicles.
LOCK TABLE public.driver_profiles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.vehicles IN ACCESS EXCLUSIVE MODE;

-- ── A. No plate on a bicycle ─────────────────────────────────
-- Every row already satisfies the new check (it only adds a case), so it is added validated.
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_plate_needed;
ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_plate_needed
  CHECK (has_plate OR (type IN ('moto', 'triciclo', 'bicicleta') AND plate_number = 'Sin chapa'));

-- p_pairs: old text, new text, ... Each old text has to be there exactly once. The texts lose any
-- carriage return, so a copy pasted from Windows installs the same body.
CREATE OR REPLACE FUNCTION pg_temp.m00782_patch(p_fn text, p_base text, p_new text, p_pairs text[])
 RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_oid regprocedure := p_fn::regprocedure;
  v_md5 text;
  v_def text;
  v_old text;
BEGIN
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO v_md5, v_def FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new THEN RETURN; END IF;
  IF v_md5 IS DISTINCT FROM p_base THEN
    RAISE EXCEPTION '00782: % has an unknown body (md5 %): re-read it from production and redo the patch', p_fn, v_md5;
  END IF;
  FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
    v_old := replace(p_pairs[2 * i - 1], chr(13), '');
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00782: % does not have exactly once: %', p_fn, v_old;
    END IF;
    v_def := replace(v_def, v_old, replace(p_pairs[2 * i], chr(13), ''));
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM p_new THEN
    RAISE EXCEPTION '00782: % patched to md5 %, expected %', p_fn, v_md5, p_new;
  END IF;
END
$fn$;

SELECT pg_temp.m00782_patch('public.tg_vehicles_client_guard()', '8663d6be568d64fd69976c22486ea657', '05bc35ed69424f439431505246c5e00e', ARRAY[
$p$    IF NEW.type::text IN ('moto', 'triciclo') THEN
      NEW.has_plate := false;
$p$,
$p$    IF NEW.type::text IN ('moto', 'triciclo', 'bicicleta') THEN  -- 00782
      NEW.has_plate := false;
$p$,
$p$  IF NOT NEW.has_plate AND NEW.type::text NOT IN ('moto', 'triciclo') THEN
$p$,
$p$  IF NOT NEW.has_plate AND NEW.type::text NOT IN ('moto', 'triciclo', 'bicicleta') THEN  -- 00782
$p$]);

-- ── B. Reviewing a bicycle ───────────────────────────────────
SELECT pg_temp.m00782_patch('public.ops_review_vehicle(uuid,text,text,text)', '3a8e4edafe53add5ed4846004ce1716b', '37a4e0abd51c71052c9f27d74190c348', ARRAY[
$p$             AND d.document_type::text IN ('vehicle_photo', 'vehicle_registration')) < 2 THEN
$p$,
$p$             AND d.document_type::text IN ('vehicle_photo', 'vehicle_registration')
             -- 00782: a bicycle has no circulación; its photo is enough.
             AND (v_vehicle.type::text <> 'bicicleta' OR d.document_type::text = 'vehicle_photo'))
         -- (No CASE here: inside IF, plpgsql reads the condition up to the first THEN.)
         < 2 - (v_vehicle.type::text = 'bicicleta')::integer THEN
$p$,
$p$  v_label := CASE v_vehicle.type::text WHEN 'moto' THEN 'moto' WHEN 'triciclo' THEN 'triciclo'
$p$,
$p$  v_label := CASE v_vehicle.type::text WHEN 'moto' THEN 'moto' WHEN 'triciclo' THEN 'triciclo'
                                       WHEN 'bicicleta' THEN 'bicicleta'  -- 00782
$p$,
$p$
  IF p_decision = 'approve' THEN
    v_key := $p$,
$p$
  -- 00782: a cyclist was approved without a driver's license. A motor vehicle needs the driver's
  -- newest license verified: the one the card shows (same order), so an older one does not stand in
  -- for a newer one that was rejected or is not reviewed yet.
  IF p_decision = 'approve' AND NOT v_confirm AND v_vehicle.type::text <> 'bicicleta'
     AND NOT COALESCE((SELECT d.is_verified AND d.rejection_reason IS NULL FROM driver_documents d
                        WHERE d.driver_id = v_vehicle.driver_id AND d.document_type::text = 'drivers_license'
                        ORDER BY d.uploaded_at DESC, d.id DESC LIMIT 1), false) THEN
    RETURN jsonb_build_object('error', 'driver_license_missing');
  END IF;

  IF p_decision = 'approve' THEN
    v_key := $p$]);

-- ── A (cont.) and C. 00781's own functions ───────────────────
CREATE OR REPLACE FUNCTION public.tg_vehicles_delivery_rules()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_becomes boolean := NEW.type = 'bicicleta' AND (TG_OP = 'INSERT' OR OLD.type <> 'bicicleta');
BEGIN
  -- The photo has to be reviewed after this date: the one of the previous vehicle does not serve.
  -- Only the server writes it.
  IF TG_OP = 'INSERT' THEN
    -- A first vehicle has no date: sign-up uploads its photo before it saves the vehicle, and the
    -- review comes later. Any vehicle after another gets now(): a photo reviewed before belongs to
    -- an earlier vehicle (one that may itself have been changed to this kind).
    IF EXISTS (SELECT 1 FROM public.vehicles o
                WHERE o.driver_id = NEW.driver_id AND o.id IS DISTINCT FROM NEW.id) THEN
      NEW.photo_required_since := now();
    ELSE
      NEW.photo_required_since := NULL;
    END IF;
  ELSIF (OLD.type = 'bicicleta') <> (NEW.type = 'bicicleta') THEN
    NEW.photo_required_since := now();
  ELSE
    NEW.photo_required_since := OLD.photo_required_since;
  END IF;

  IF NEW.type = 'bicicleta' THEN
    -- 00782: a bicycle never has a plate; vehicles_plate (00745), sorted after this trigger, writes
    -- "Sin chapa".
    NEW.has_plate := false;
    -- 00782: no year and no seats, whatever a client sends (the forms send 0).
    NEW.year := 0;
    NEW.capacity := 0;
    IF v_becomes THEN
      NEW.accepts_cargo := true;
      NEW.max_cargo_weight_kg := LEAST(COALESCE(NEW.max_cargo_weight_kg, 15), 15);
      -- 00782: with no category a bicycle gets no delivery that names one. What a bicycle carries
      -- unless the driver chooses otherwise.
      IF COALESCE(cardinality(NEW.accepted_cargo_categories), 0) = 0 THEN
        NEW.accepted_cargo_categories := '{documentos,comida,paquete_pequeno}';
      END IF;
    ELSIF NEW.accepts_cargo IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'La bicicleta solo hace envíos: no se puede apagar la carga.',
        DETAIL = 'bicycle_cargo_required';
    ELSIF NEW.max_cargo_weight_kg IS NULL THEN
      NEW.max_cargo_weight_kg := 15;
    ELSIF NEW.max_cargo_weight_kg > 15 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Una bicicleta lleva hasta 15 kg.',
        DETAIL = 'bicycle_weight_limit';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
-- After trg_vehicles_client_guard, before vehicles_plate (by name).
CREATE OR REPLACE TRIGGER trg_vehicles_delivery_rules
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_delivery_rules();

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_vehicle_photo()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_vehicle public.vehicles%ROWTYPE;
  v_ok      boolean;
BEGIN
  -- tg_vehicles_client_guard locks this profile before it changes the type, so the vehicle read here
  -- is the one being approved.
  SELECT * INTO v_vehicle FROM public.vehicles v
   WHERE v.driver_id = NEW.id AND v.is_active AND v.removed_at IS NULL
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  -- 00782: a vehicle approved on its own review (ops_review_vehicle, 00745) was approved on its photo.
  -- Only the vehicle approved with the driver (driver_profiles_approve_vehicle, AFTER this trigger)
  -- is checked here.
  IF v_vehicle.review_status = 'approved' THEN
    RETURN NEW;
  END IF;
  IF v_vehicle.type = 'bicicleta' OR v_vehicle.photo_required_since IS NOT NULL THEN
    SELECT d.is_verified AND (v_vehicle.photo_required_since IS NULL OR d.verified_at > v_vehicle.photo_required_since)
      INTO v_ok
      FROM public.driver_documents d
     WHERE d.driver_id = NEW.id AND d.document_type::text = 'vehicle_photo'
       AND d.vehicle_id = v_vehicle.id  -- 00782: its own photo (00745 ties documents to their vehicle)
     ORDER BY d.uploaded_at DESC NULLS LAST, d.id DESC LIMIT 1;
    IF v_ok IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Falta verificar la foto del vehículo actual.',
        DETAIL = 'vehicle_photo_not_verified';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE OR REPLACE TRIGGER trg_driver_profiles_vehicle_photo
  BEFORE UPDATE OF status ON public.driver_profiles
  FOR EACH ROW WHEN (NEW.status::text = 'approved' AND OLD.status::text <> 'approved')
  EXECUTE FUNCTION public.tg_driver_profiles_vehicle_photo();

REVOKE ALL ON FUNCTION public.tg_vehicles_delivery_rules(), public.tg_driver_profiles_vehicle_photo()
  FROM PUBLIC, anon, authenticated;

-- ── D. "Solo mensajería" without a cargo vehicle ─────────────
-- trg_vehicles_sync_cargo_only (00781) runs only for the vehicle that is chosen: removing or
-- leaving the chosen bicycle left cargo_only on with no vehicle. Checked at commit, so a swap
-- between two cargo vehicles (set_current_vehicle leaves the old one, then chooses the new one)
-- keeps the mode.
CREATE OR REPLACE FUNCTION public.tg_vehicles_cargo_only_left()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  PERFORM 1 FROM public.driver_profiles WHERE id = OLD.driver_id FOR NO KEY UPDATE;
  UPDATE public.driver_profiles dp SET cargo_only = false
   WHERE dp.id = OLD.driver_id AND dp.cargo_only
     AND NOT EXISTS (SELECT 1 FROM public.vehicles v
                      WHERE v.driver_id = dp.id AND v.is_active AND v.accepts_cargo IS TRUE);
  RETURN NULL;
END
$function$;
DO $ct$
BEGIN
  -- A constraint trigger cannot be replaced: create it once.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.vehicles'::regclass
                   AND tgname = 'trg_vehicles_cargo_only_left' AND NOT tgisinternal) THEN
    -- No column list: an edit of the chosen vehicle leaves it not chosen through a BEFORE trigger
    -- (00745 sends it back to review), which UPDATE OF would not see (Codex review of #1551).
    CREATE CONSTRAINT TRIGGER trg_vehicles_cargo_only_left
      AFTER UPDATE ON public.vehicles
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (OLD.is_active AND OLD.accepts_cargo IS TRUE AND NOT (NEW.is_active AND NEW.accepts_cargo IS TRUE))
      EXECUTE FUNCTION public.tg_vehicles_cargo_only_left();
  END IF;
END
$ct$;
-- A profile left that way before this migration.
UPDATE public.driver_profiles dp SET cargo_only = false
 WHERE dp.cargo_only
   AND NOT EXISTS (SELECT 1 FROM public.vehicles v
                    WHERE v.driver_id = dp.id AND v.is_active AND v.accepts_cargo IS TRUE);

-- ── E. What the apps ask before they offer the bicycle ───────
-- 00781 alone does not take a bicycle in the multi-vehicle model (its plate rule is here), so the
-- apps ask for this function, not for driver_profiles.cargo_only.
CREATE OR REPLACE FUNCTION public.bicycles_supported()
 RETURNS boolean LANGUAGE sql IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT true $function$;
REVOKE ALL ON FUNCTION public.bicycles_supported() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bicycles_supported() TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.tg_vehicles_cargo_only_left() FROM PUBLIC, anon, authenticated;

-- ── Pasted from Windows (CRLF) ───────────────────────────────
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.tg_vehicles_delivery_rules()', 'public.tg_driver_profiles_vehicle_photo()',
                               'public.tg_vehicles_cargo_only_left()']::regprocedure[]
  LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN EXECUTE replace(v_def, chr(13), ''); END IF;
  END LOOP;
END
$crlf$;

-- ── Checks ───────────────────────────────────────────────────
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                   AND conname = 'vehicles_plate_needed'
                   AND pg_get_constraintdef(oid) LIKE '%bicicleta%') THEN
    RAISE EXCEPTION '00782 check: vehicles_plate_needed does not take a bicycle';
  END IF;
  IF EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.cargo_only
               AND NOT EXISTS (SELECT 1 FROM public.vehicles v
                                WHERE v.driver_id = dp.id AND v.is_active AND v.accepts_cargo IS TRUE)) THEN
    RAISE EXCEPTION '00782 check: a "Solo mensajería" profile has no cargo vehicle';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.vehicles'::regclass
                   AND tgname = 'trg_vehicles_cargo_only_left' AND tgdeferrable AND tginitdeferred) THEN
    RAISE EXCEPTION '00782 check: trg_vehicles_cargo_only_left is missing or not deferred';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vehicles WHERE type = 'bicicleta' AND has_plate) THEN
    RAISE EXCEPTION '00782 check: a bicycle has a plate';
  END IF;
  -- The two triggers keep their order: the guard, then the delivery rules, then the plate text.
  IF NOT ('trg_vehicles_client_guard' < 'trg_vehicles_delivery_rules' COLLATE "C"
          AND 'trg_vehicles_delivery_rules' < 'vehicles_plate' COLLATE "C") THEN
    RAISE EXCEPTION '00782 check: the vehicle triggers fire in another order';
  END IF;
END
$check$;

RESET lock_timeout;
