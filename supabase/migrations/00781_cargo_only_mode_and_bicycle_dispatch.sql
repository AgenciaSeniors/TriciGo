-- ============================================================
-- 00781 — "Solo mensajería", and bicycles in dispatch (TG-4)
--
-- Plan: docs/superpowers/plans/2026-12-10-delivery-only-bicycle-tg4.md
-- Needs 00780, 00726 (the bodies patched here) and 00721 (the offer shows the weight).
-- ORDER WITH 00739 (TG-90, which needs 00769, the one-slot-per-rider index): both patch
-- admin_offer_ride_to_driver, admin_assign_ride_to_driver and notify_offline_drivers_for_searching_rides.
-- Either may run first: each also knows the body the other leaves, and both orders end on the same
-- bodies (offer bb359cab, assign 71499ed4, notify 4cd079f1), keeping the "-- 00739" and "-- 00781"
-- lines. A change to one of the patches of either updates the expected md5 in both files. Rehearsal of
-- the pair: supabase/tests/00739/composite.sh.
--
-- A driver has three choices: only rides (vehicles.accepts_cargo off, as today), rides and
-- deliveries, or only deliveries (driver_profiles.cargo_only). A bicycle is always the third.
--
-- A. Columns.
-- B. set_my_cargo_only(): the only way a driver changes the mode. LOCK ORDER: offer, then profile,
--    the order of accept_ride_v2 (its offer, then the profile through the acceptance trigger).
--    The passenger offers on the driver's screen are withdrawn: they do not count against his
--    acceptance rate (ride_offers.withdrawn_at).
-- C. Dispatch and support read the mode and write the offer or the ride in separate steps, so the
--    mode is checked again when the offer lands and when a ride gets its driver.
-- D. Bicycle rules on vehicles, and the mode follows the vehicle.
-- E. A bicycle, or a vehicle that was one, is approved only with its own verified photo.
-- F. md5-guarded patches. A later redefinition has to keep the "-- 00781" lines.
-- G. panel_driver_profiles gains cargo_only.
--
-- Rehearsal: supabase/tests/00781/run.sh
-- ============================================================

-- Under deadlock_timeout (1 s): on a lock cycle with the apps this migration is the one undone.
SET lock_timeout = '500ms';

DO $need$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = 'bicicleta_envio') THEN
    RAISE EXCEPTION '00781: apply 00780 first';
  END IF;
  IF to_regprocedure('public._driver_offers_paused(uuid)') IS NULL THEN
    RAISE EXCEPTION '00781: apply 00726 first';
  END IF;
  IF to_regprocedure('public.get_offer_package(uuid)') IS NULL THEN
    RAISE EXCEPTION '00781: apply 00721 first: without it the offer does not show the weight';
  END IF;
END
$need$;

-- ── A. Columns ───────────────────────────────────────────────
-- The order accept_ride_v2 locks them in: ride, offer, profile, then the vehicle.
LOCK TABLE public.rides IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.ride_offers ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz;
ALTER TABLE public.driver_profiles
  ADD COLUMN IF NOT EXISTS cargo_only boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS signup_vehicle_type public.vehicle_type;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS photo_required_since timestamptz;
COMMENT ON COLUMN public.driver_profiles.cargo_only IS
  '00781: "Solo mensajería": no passenger rides. Written by set_my_cargo_only and by the vehicle rules.';
COMMENT ON COLUMN public.driver_profiles.signup_vehicle_type IS
  '00781: the vehicle chosen during sign-up, before the vehicle row exists. Only for the follow-up of incomplete sign-ups.';
COMMENT ON COLUMN public.vehicles.photo_required_since IS
  '00781: the vehicle became, or stopped being, a bicycle: its photo has to be reviewed after this.';
COMMENT ON COLUMN public.ride_offers.withdrawn_at IS
  '00781: taken back because the driver turned on "Solo mensajería". Left out of the acceptance rate.';

-- ── B. The mode ──────────────────────────────────────────────
-- A passenger ride and a driver who only does deliveries; or a bicycle and any ride that is not
-- bicicleta_envio (the legacy mensajeria has no weight check). The driver's vehicle is the one he
-- works with now (vehicles.is_active): with TG-6 he can switch from a moto to a bicycle while a
-- released ride waits for him.
CREATE OR REPLACE FUNCTION public._ride_refused_by_mode(p_ride public.rides, p_driver_id uuid)
 RETURNS boolean LANGUAGE sql STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT (NOT (COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria')
          AND EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = p_driver_id AND dp.cargo_only))
      OR (p_ride.service_type IS DISTINCT FROM 'bicicleta_envio'
          AND EXISTS (SELECT 1 FROM public.vehicles v
                       WHERE v.driver_id = p_driver_id AND v.is_active AND v.type = 'bicicleta'))
$function$;

-- Whether the vehicle the driver works with now carries this delivery, checked as find_best_drivers
-- checks an offer (category, weight, size). True for a ride that is not a delivery. The reclaim of a
-- released delivery reads it: while it searched he could choose another vehicle, or narrow the one he
-- has (Codex review of #1551, TG4-B02).
CREATE OR REPLACE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_driver_id uuid)
 RETURNS boolean LANGUAGE sql STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT NOT (COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria')
      OR EXISTS (
        SELECT 1 FROM public.vehicles v
         LEFT JOIN public.delivery_details dd ON dd.ride_id = p_ride.id
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.accepts_cargo IS TRUE
           AND (dd.package_category IS NULL OR (
                 v.accepted_cargo_categories IS NOT NULL
                 AND array_length(v.accepted_cargo_categories, 1) > 0
                 AND dd.package_category = ANY(v.accepted_cargo_categories::text[])))
           AND (dd.estimated_weight_kg IS NULL
                OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= dd.estimated_weight_kg))
           AND (dd.package_length_cm IS NULL
                OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= dd.package_length_cm))
           AND (dd.package_width_cm IS NULL
                OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= dd.package_width_cm))
           AND (dd.package_height_cm IS NULL
                OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm)))
$function$;
REVOKE ALL ON FUNCTION public._chosen_vehicle_carries(public.rides, uuid) FROM PUBLIC, anon, authenticated;

-- SECURITY INVOKER: current_user tells a client's own write from a function's.
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_cargo_only_guard()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.cargo_only := false;
  ELSIF NEW.cargo_only IS DISTINCT FROM OLD.cargo_only THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Cambia «Solo mensajería» desde el inicio de la app.',
      DETAIL = 'cargo_only_via_rpc';
  END IF;
  RETURN NEW;
END
$function$;
CREATE OR REPLACE TRIGGER driver_profiles_cargo_only_guard
  BEFORE INSERT OR UPDATE OF cargo_only ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_profiles_cargo_only_guard();

CREATE OR REPLACE FUNCTION public.set_my_cargo_only(p_on boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
 -- Under deadlock_timeout (1 s): a dispatch that already holds his profile and wants one of his
 -- offers (dispatch_searching_rides_for_driver) makes this attempt give way, not deadlock.
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_vehicle public.vehicles%ROWTYPE;
  v_offers  uuid[];
  v_count   integer := 0;
BEGIN
  SELECT dp.id INTO v_id FROM public.driver_profiles dp WHERE dp.user_id = v_uid;
  IF v_uid IS NULL OR v_id IS NULL OR p_on IS NULL THEN
    RETURN jsonb_build_object('error', 'not_a_driver');
  END IF;

  FOR attempt IN 1..3 LOOP
    BEGIN
      -- 1. The live passenger offers, before the profile.
      SELECT array_agg(x.id) INTO v_offers FROM (
        SELECT o.id FROM public.ride_offers o
          JOIN public.rides r ON r.id = o.ride_id
         WHERE p_on AND o.driver_profile_id = v_id
           AND o.status = 'pending' AND o.expires_at > clock_timestamp()
           AND NOT (COALESCE(r.ride_mode::text, '') = 'cargo' OR r.service_type = 'mensajeria')
         ORDER BY o.id
           FOR UPDATE OF o) x;
      -- 2. The profile, and the vehicle as it is once the profile is ours.
      PERFORM 1 FROM public.driver_profiles WHERE id = v_id FOR NO KEY UPDATE;
      SELECT * INTO v_vehicle FROM public.vehicles v
       WHERE v.driver_id = v_id AND v.is_active ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
      IF p_on AND v_vehicle.accepts_cargo IS NOT TRUE THEN
        RETURN jsonb_build_object('error', 'cargo_only_requires_cargo');
      END IF;
      IF NOT p_on AND v_vehicle.type = 'bicicleta' THEN
        RETURN jsonb_build_object('error', 'bicycle_cargo_only');
      END IF;
      -- 3. An offer that landed between 1 and 2: locking it now would be profile, then offer.
      --    Undo this attempt, which releases its locks, and start again.
      IF p_on AND EXISTS (
        SELECT 1 FROM public.ride_offers o JOIN public.rides r ON r.id = o.ride_id
         WHERE o.driver_profile_id = v_id AND o.status = 'pending' AND o.expires_at > clock_timestamp()
           AND NOT (COALESCE(r.ride_mode::text, '') = 'cargo' OR r.service_type = 'mensajeria')
           AND NOT o.id = ANY (COALESCE(v_offers, '{}'::uuid[]))) THEN
        RAISE EXCEPTION USING ERRCODE = 'TG004', MESSAGE = 'set_my_cargo_only: a new offer landed';
      END IF;
      -- 4. The mode, and the offers back. One already past its time expires as always and counts.
      UPDATE public.driver_profiles SET cargo_only = p_on WHERE id = v_id AND cargo_only IS DISTINCT FROM p_on;
      UPDATE public.ride_offers
         SET status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())
       WHERE id = ANY (v_offers) AND status = 'pending' AND expires_at > clock_timestamp();
      GET DIAGNOSTICS v_count = ROW_COUNT;
      RETURN jsonb_build_object('success', true, 'cargo_only', p_on, 'withdrawn', v_count);
    EXCEPTION WHEN SQLSTATE 'TG004' OR lock_not_available THEN
      -- Undoing the attempt releases its locks; the next one starts again from the offers.
      PERFORM pg_sleep(0.05 * attempt);
    END;
  END LOOP;
  RETURN jsonb_build_object('error', 'busy');
END
$function$;
REVOKE ALL ON FUNCTION public.set_my_cargo_only(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_cargo_only(boolean) TO authenticated;

-- ── C. Checked again when it lands ───────────────────────────
-- An offer that goes back to 'pending' is a new one: it counts again.
CREATE OR REPLACE FUNCTION public.tg_ride_offers_clear_withdrawn()
 RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  NEW.withdrawn_at := NULL;
  RETURN NEW;
END
$function$;
CREATE OR REPLACE TRIGGER ride_offers_clear_withdrawn
  BEFORE UPDATE OF status ON public.ride_offers
  FOR EACH ROW WHEN (NEW.status = 'pending' AND OLD.status <> 'pending')
  EXECUTE FUNCTION public.tg_ride_offers_clear_withdrawn();

-- Keeps total_rides_offered in step with withdrawn_at, and takes back a passenger offer that landed
-- while the driver was turning the mode on. It sorts after ride_offers_increment_offered and
-- ride_offers_refresh_acceptance, which have locked the profile by now: it takes no new lock, and it
-- reads the mode that won.
CREATE OR REPLACE FUNCTION public.tg_ride_offers_withdraw_check()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride    public.rides%ROWTYPE;
  v_trusted text;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.withdrawn_at IS NULL) <> (NEW.withdrawn_at IS NULL) THEN
    v_trusted := current_setting('app.trusted_driver_update', true);
    PERFORM set_config('app.trusted_driver_update', '1', true);
    UPDATE public.driver_profiles
       SET total_rides_offered = GREATEST(0, COALESCE(total_rides_offered, 0) + CASE WHEN NEW.withdrawn_at IS NULL THEN 1 ELSE -1 END)
     WHERE id = NEW.driver_profile_id;
    PERFORM set_config('app.trusted_driver_update', COALESCE(v_trusted, ''), true);
  END IF;
  IF NEW.status = 'pending' THEN
    SELECT * INTO v_ride FROM public.rides WHERE id = NEW.ride_id;
    IF public._ride_refused_by_mode(v_ride, NEW.driver_profile_id) THEN
      UPDATE public.ride_offers
         SET status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())
       WHERE id = NEW.id AND status = 'pending';
    END IF;
  END IF;
  RETURN NULL;
END
$function$;
CREATE OR REPLACE TRIGGER ride_offers_withdraw_check
  AFTER INSERT OR UPDATE OF status ON public.ride_offers
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_offers_withdraw_check();

-- Accepting, support's assignment and the return of a released ride all set driver_id.
CREATE OR REPLACE FUNCTION public.tg_rides_driver_mode_check()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- Waits for a change of mode in progress; the next statement reads its result.
  PERFORM 1 FROM public.driver_profiles WHERE id = NEW.driver_id FOR NO KEY UPDATE;
  IF public._ride_refused_by_mode(NEW, NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este conductor solo hace envíos y no puede tomar este viaje.',
      DETAIL = 'driver_cargo_only';
  END IF;
  RETURN NEW;
END
$function$;
-- The name sorts after rides_client_write_guard (00634).
CREATE OR REPLACE TRIGGER rides_driver_mode_check
  BEFORE UPDATE OF driver_id ON public.rides
  FOR EACH ROW WHEN (NEW.driver_id IS NOT NULL AND NEW.driver_id IS DISTINCT FROM OLD.driver_id
                     AND NEW.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'))
  EXECUTE FUNCTION public.tg_rides_driver_mode_check();

-- ── D. The vehicle ───────────────────────────────────────────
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
    IF v_becomes THEN
      NEW.accepts_cargo := true;
      NEW.max_cargo_weight_kg := LEAST(COALESCE(NEW.max_cargo_weight_kg, 15), 15);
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
-- After trg_vehicles_client_guard (00650), which has locked the profile for a client's write.
CREATE OR REPLACE TRIGGER trg_vehicles_delivery_rules
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_delivery_rules();

CREATE OR REPLACE FUNCTION public.tg_vehicles_sync_cargo_only()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- Lock first, then write in a new statement: an UPDATE ... WHERE cargo_only alone would miss a
  -- change of mode that commits at the same moment.
  PERFORM 1 FROM public.driver_profiles WHERE id = NEW.driver_id FOR NO KEY UPDATE;
  IF NEW.type = 'bicicleta' THEN
    UPDATE public.driver_profiles SET cargo_only = true WHERE id = NEW.driver_id AND NOT cargo_only;
  ELSIF NEW.accepts_cargo IS NOT TRUE THEN
    UPDATE public.driver_profiles SET cargo_only = false WHERE id = NEW.driver_id AND cargo_only;
  END IF;
  RETURN NULL;
END
$function$;
CREATE OR REPLACE TRIGGER trg_vehicles_sync_cargo_only
  AFTER INSERT OR UPDATE OF type, accepts_cargo, is_active ON public.vehicles
  FOR EACH ROW WHEN (NEW.is_active) EXECUTE FUNCTION public.tg_vehicles_sync_cargo_only();

-- ── E. Approval ──────────────────────────────────────────────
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
   WHERE v.driver_id = NEW.id AND v.is_active ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF v_vehicle.type = 'bicicleta' OR v_vehicle.photo_required_since IS NOT NULL THEN
    SELECT d.is_verified AND (v_vehicle.photo_required_since IS NULL OR d.verified_at > v_vehicle.photo_required_since)
      INTO v_ok
      FROM public.driver_documents d
     WHERE d.driver_id = NEW.id AND d.document_type::text = 'vehicle_photo'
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

REVOKE ALL ON FUNCTION public._ride_refused_by_mode(public.rides, uuid), public.tg_ride_offers_clear_withdrawn(),
  public.tg_driver_profiles_cargo_only_guard(), public.tg_ride_offers_withdraw_check(), public.tg_rides_driver_mode_check(),
  public.tg_vehicles_delivery_rules(), public.tg_vehicles_sync_cargo_only(), public.tg_driver_profiles_vehicle_photo()
  FROM PUBLIC, anon, authenticated;

-- ── F. Patches of live bodies ────────────────────────────────
-- p_pairs: old text, new text, ... Each old text has to be there exactly once. The texts lose any
-- carriage return, so a copy pasted from Windows installs the same body.
CREATE OR REPLACE FUNCTION pg_temp.m00781_patch(p_fn text, p_bases text[], p_news text[], p_pairs text[])
 RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_oid regprocedure := p_fn::regprocedure;
  v_md5 text;
  v_def text;
  v_old text;
  v_k   integer;
BEGIN
  -- p_bases[k] is a known body and p_news[k] what this patch makes of it: more than one when a
  -- migration before this one may or may not have patched the function (00753 on
  -- _reclaim_released_ride).
  SELECT md5(prosrc), pg_get_functiondef(oid) INTO v_md5, v_def FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = ANY (p_news) THEN RETURN; END IF;
  v_k := array_position(p_bases, v_md5);
  IF v_k IS NULL THEN
    RAISE EXCEPTION '00781: % has an unknown body (md5 %): re-read it from production and redo the patch', p_fn, v_md5;
  END IF;
  FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
    v_old := replace(p_pairs[2 * i - 1], chr(13), '');
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00781: % does not have exactly once: %', p_fn, v_old;
    END IF;
    v_def := replace(v_def, v_old, replace(p_pairs[2 * i], chr(13), ''));
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 IS DISTINCT FROM p_news[v_k] THEN
    RAISE EXCEPTION '00781: % patched to md5 %, expected %', p_fn, v_md5, p_news[v_k];
  END IF;
END
$fn$;

SELECT pg_temp.m00781_patch('public.find_best_drivers(double precision,double precision,text,integer,integer,boolean,integer,text,numeric,integer,integer,integer,uuid)', ARRAY['f64ea326afba4021f716970f2b3f92fc'], ARRAY['f4abe7a5cb6db92d05af35ce78b50afb'], ARRAY[
$p$    WHEN p_service_type = 'mensajeria'   THEN NULL
$p$,
$p$    WHEN p_service_type = 'bicicleta_envio' THEN ARRAY['bicicleta'::vehicle_type]  -- 00781
    WHEN p_service_type = 'mensajeria'   THEN NULL
$p$,
$p$      AND (NOT p_is_delivery OR v.accepts_cargo = true)
$p$,
$p$      AND (NOT p_is_delivery OR v.accepts_cargo = true)
      AND (p_is_delivery OR NOT dp.cargo_only)  -- 00781
      AND (v.type <> 'bicicleta' OR p_service_type = 'bicicleta_envio')  -- 00781: 15 kg is checked only there
$p$]);

SELECT pg_temp.m00781_patch('public._vehicle_types_for_service(text)', ARRAY['5299ab645064c495257109e7e53c6e4e'], ARRAY['ad83eb63bb375786412e724ce12dc4a8'], ARRAY[
$p$    WHEN p_service_type = 'mensajeria'   THEN NULL
$p$,
$p$    WHEN p_service_type = 'bicicleta_envio' THEN ARRAY['bicicleta'::public.vehicle_type]  -- 00781
    WHEN p_service_type = 'mensajeria'   THEN NULL
$p$]);

SELECT pg_temp.m00781_patch('public._driver_can_serve_ride(uuid,text,boolean)', ARRAY['770b020e687a712eb87d29237bcf0b4f'], ARRAY['b6d3c997d5c13ed8dc52f8d6976be4fd'], ARRAY[
$p$      AND public._md_driver_allowed(p_driver_id, p_service_type)  -- 00679$p$,
$p$      AND public._md_driver_allowed(p_driver_id, p_service_type)  -- 00679
      AND (p_is_delivery OR NOT EXISTS (
        SELECT 1 FROM public.driver_profiles dp WHERE dp.id = p_driver_id AND dp.cargo_only))  -- 00781
      AND (v.type <> 'bicicleta' OR p_service_type = 'bicicleta_envio')  -- 00781: 15 kg is checked only there$p$]);

SELECT pg_temp.m00781_patch('public.notify_offline_drivers_for_searching_rides()', ARRAY['169dbc8b959c8366565eca55a08ab6fc', 'fdfce805ae305a0e4e545afc3e5ea4a1'], ARRAY['c5af3ecbb9eb15cc1e1eae38ab0d0d03', '4cd079f1748e2e78648c2a8b4a64456b'], ARRAY[
$p$        WHEN r.service_type = 'mensajeria'   THEN 'mensajeria'
$p$,
$p$        WHEN r.service_type = 'bicicleta_envio' THEN 'bicicleta'  -- 00781
        WHEN r.service_type = 'mensajeria'   THEN 'mensajeria'
$p$,
$p$                 WHEN r2.service_type = 'mensajeria'   THEN 'mensajeria'
$p$,
$p$                 WHEN r2.service_type = 'bicicleta_envio' THEN 'bicicleta'  -- 00781
                 WHEN r2.service_type = 'mensajeria'   THEN 'mensajeria'
$p$,
$p$        OR (v_group.label = 'mensajeria' AND v.accepts_cargo = true)
$p$,
$p$        OR (v_group.label = 'bicicleta' AND v.type = 'bicicleta')  -- 00781
        OR (v_group.label = 'mensajeria' AND v.accepts_cargo = true AND v.type <> 'bicicleta')  -- 00781
$p$,
$p$      AND (NOT v_group.is_cargo OR v.accepts_cargo = true)  -- 00716
$p$,
$p$      AND (NOT v_group.is_cargo OR v.accepts_cargo = true)  -- 00716
      AND (v_group.is_cargo OR NOT dp.cargo_only)  -- 00781
$p$]);

-- What the delivery picker counts: the drivers dispatch can pair with the caller (00685: test with
-- test, real with real). A rider with a test account sees the test bicycles, so the bicycle can be
-- tried before it opens to everyone; a real rider sees what he saw before.
SELECT pg_temp.m00781_patch('public.get_cargo_vehicle_caps()', ARRAY['e745bfcc0a1b490f412f4f8c8c3c01b7'], ARRAY['fb24842a0dfdb8df6164fda16f6523a2'], ARRAY[
$p$      AND NOT u.is_test
$p$,
$p$      AND u.is_test = COALESCE((SELECT cu.is_test FROM users cu WHERE cu.id = auth.uid()), false)  -- 00781
$p$]);

SELECT pg_temp.m00781_patch('public._reclaim_released_ride(uuid)', ARRAY['046c5e1c2aff7bdded4cf73b244ed575', '9d51a1b2e70d44c87c19f21c3c3591c6'], ARRAY['5c4bb71b291c097363c24e24442f9e06', 'a261f51992401f258a29d17a69d8b4dc'], ARRAY[
$p$  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
$p$,
$p$  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  -- 00781: he turned on "Solo mensajería" since (a passenger ride keeps searching), or the vehicle
  -- he works with now does not carry this delivery.
  IF public._ride_refused_by_mode(v_ride, p_driver_id)
     OR NOT public._chosen_vehicle_carries(v_ride, p_driver_id) THEN
    RETURN NULL;
  END IF;
$p$]);

-- The push of a new or re-armed offer: ride_offers_withdraw_check (an AFTER trigger whose name sorts
-- first) may have taken the offer back in the same statement; the push reads the offer again and
-- sends nothing for one that is no longer pending.
SELECT pg_temp.m00781_patch('public.notify_driver_new_offer()', ARRAY['bd7465b648e1353d52dfb3fdd86cdd76'], ARRAY['568cb4184bc590ad7be287fcf4372b69'], ARRAY[
$p$  SELECT * INTO v_ride FROM rides WHERE id = NEW.ride_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
$p$,
$p$  SELECT * INTO v_ride FROM rides WHERE id = NEW.ride_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  -- 00781: taken back since it was written ("Solo mensajería"): no push.
  IF EXISTS (SELECT 1 FROM ride_offers o WHERE o.id = NEW.id AND (o.status <> 'pending' OR o.withdrawn_at IS NOT NULL)) THEN
    RETURN NEW;
  END IF;
$p$]);

-- Support's candidate list: with the mensajeria filter it listed bicycles on a passenger ride. 00753 may
-- or may not have patched it first (its own guard aborts after 00745), so both bodies are known.
SELECT pg_temp.m00781_patch('public.admin_ride_assist_candidates(uuid,text)', ARRAY['a858e14c0195e64bceb8c77417c4e472', '354022e10fbd7fe8a3d2417c791e264b'], ARRAY['79940b57d1027195e76096d3ce8530e9', '69bb568907f4d677189358dfb000a92c'], ARRAY[
$p$      AND (NOT v_cargo OR v2.accepts_cargo IS TRUE)
$p$,
$p$      AND (NOT v_cargo OR v2.accepts_cargo IS TRUE)
      -- 00781: a bicycle only on a bicycle delivery, whatever filter support picked.
      AND (v2.type <> 'bicicleta' OR (v_type = 'bicicleta_envio' AND v_ride.ride_mode = 'cargo'))
      -- 00781: and only a vehicle that carries this package (category, weight, size).
      AND public._chosen_vehicle_carries(v_ride, dp.id)
$p$]);

SELECT pg_temp.m00781_patch('public._md_driver_allowed(uuid,text)', ARRAY['f8e411514956d0ccaf0484363a4154f9'], ARRAY['05d838b86f232c27e1009a24400ee503'], ARRAY[
$p$    ELSE NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
$p$,
$p$    -- 00781: a pilot in "Solo mensajería" gets deliveries. Every caller also refuses him passenger rides.
    ELSE NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
      OR EXISTS (SELECT 1 FROM public.driver_profiles WHERE id = p_driver_profile_id AND cargo_only)
$p$]);

SELECT pg_temp.m00781_patch('public._moto_deportiva_raw_status()', ARRAY['25ff0c6437d67c9e1a933859216a229b'], ARRAY['581e11222b5ec618940afe99845abbc8'], ARRAY[
$p$      AND NOT public._driver_offers_paused(dp.id)  -- 00726
$p$,
$p$      AND NOT public._driver_offers_paused(dp.id)  -- 00726
      AND NOT dp.cargo_only  -- 00781
$p$,
$p$    WHERE dp.is_online AND dp.status = 'approved'
$p$,
$p$    WHERE dp.is_online AND dp.status = 'approved' AND NOT dp.cargo_only  -- 00781
$p$]);

SELECT pg_temp.m00781_patch('public.tg_ride_offer_refresh_acceptance()', ARRAY['f9c2c0652ab23eb08f1b2b571a2d8ee6'], ARRAY['8e41f4bab75a8ca29c6a4c9b6b4a96cd'], ARRAY[
$p$  SELECT COUNT(*) INTO v_total
  FROM ride_offers
  WHERE driver_profile_id = NEW.driver_profile_id;
$p$,
$p$  SELECT COUNT(*) INTO v_total
  FROM ride_offers
  WHERE driver_profile_id = NEW.driver_profile_id
    AND withdrawn_at IS NULL;  -- 00781: taken back when he turned on "Solo mensajería"
$p$]);

SELECT pg_temp.m00781_patch('public.admin_offer_ride_to_driver(uuid,uuid)', ARRAY['1ad34cdaf337de25bcaab755cf3b1b7d', '36a04b119c44fcdaffa316d20f90b84a'], ARRAY['849c0a485ed366f16f4462b962e38659', 'bb359cab986b094fbc92888df330af6a'], ARRAY[
$p$    RETURN jsonb_build_object('error', 'wrong_vehicle_type');
$p$,
$p$    -- 00781: say when the reason is "Solo mensajería".
    RETURN jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)
                                            THEN 'driver_cargo_only' ELSE 'wrong_vehicle_type' END);
  END IF;
  -- 00781: the vehicle he works with now carries this package, as dispatch checks an offer.
  IF NOT public._chosen_vehicle_carries(v_ride, v_dp.id) THEN
    RETURN jsonb_build_object('error', 'vehicle_cannot_carry');
$p$,
$p$  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
$p$,
$p$  -- 00781: the driver turned on "Solo mensajería" meanwhile and the offer was taken back.
  IF EXISTS (SELECT 1 FROM public.ride_offers
              WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_profile_id AND withdrawn_at IS NOT NULL) THEN
    RETURN jsonb_build_object('error', 'driver_cargo_only');
  END IF;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
$p$]);

SELECT pg_temp.m00781_patch('public.admin_assign_ride_to_driver(uuid,uuid,text)', ARRAY['f5e0a0a60d22890ed01e7559e8d51da0', 'd4f1fabc8cf76bf1be10009fa509953b'], ARRAY['33fc7f1c5ee2cc4d9962381872afaad2', '71499ed45801a9d1fa7f3140ef9b4691'], ARRAY[
$p$    RETURN jsonb_build_object('error', 'wrong_vehicle_type');
$p$,
$p$    -- 00781: say when the reason is "Solo mensajería".
    RETURN jsonb_build_object('error', CASE WHEN public._ride_refused_by_mode(v_ride, v_dp.id)
                                            THEN 'driver_cargo_only' ELSE 'wrong_vehicle_type' END);
  END IF;
  -- 00781: the vehicle he works with now carries this package, as dispatch checks an offer.
  IF NOT public._chosen_vehicle_carries(v_ride, v_dp.id) THEN
    RETURN jsonb_build_object('error', 'vehicle_cannot_carry');
$p$,
$p$  SELECT * INTO v_dp FROM public.driver_profiles WHERE id = p_driver_profile_id;
$p$,
$p$  -- 00781: his offer before his profile, the order of accept_ride_v2 and set_my_cargo_only.
  PERFORM 1 FROM public.ride_offers
   WHERE ride_id = p_ride_id AND driver_profile_id = p_driver_profile_id FOR UPDATE;
  SELECT * INTO v_dp FROM public.driver_profiles WHERE id = p_driver_profile_id;
$p$]);

SELECT pg_temp.m00781_patch('public.find_nearby_vehicles(double precision,double precision,text,integer,integer)', ARRAY['84b198263456992160212f951b8419d3'], ARRAY['064e79e74d8373ca4c77f08ea3dbd90a'], ARRAY[
$p$      AND (p_vehicle_type IS NULL OR v.type::text = p_vehicle_type)
$p$,
$p$      -- 00781: without a type this is the passenger's map, and a bicycle takes no passengers.
      AND CASE WHEN p_vehicle_type IS NULL THEN v.type::text <> 'bicicleta' ELSE v.type::text = p_vehicle_type END
$p$]);

SELECT pg_temp.m00781_patch('public.admin_incomplete_driver_signups()', ARRAY['8b9c5c6014c48768b51735b199d34d81'], ARRAY['1ca062fe75493f3ce1ea155b6897e6cb'], ARRAY[
$p$    SELECT dp.id, dp.user_id, u.full_name, u.phone, dp.created_at, au.last_sign_in_at
$p$,
$p$    SELECT dp.id, dp.user_id, u.full_name, u.phone, dp.created_at, au.last_sign_in_at,
           dp.signup_vehicle_type  -- 00781
$p$,
$p$      WHERE NOT EXISTS (SELECT 1 FROM latest l WHERE l.driver_id = b.id AND l.doc_type = req.doc_type)),
$p$,
$p$      WHERE NOT EXISTS (SELECT 1 FROM latest l WHERE l.driver_id = b.id AND l.doc_type = req.doc_type)
        -- 00781: a bicycle needs no license and has no registration.
        AND NOT (b.signup_vehicle_type IS NOT DISTINCT FROM 'bicicleta'
                 AND req.doc_type IN ('drivers_license', 'vehicle_registration'))),
$p$]);

-- ── G. The panel view ────────────────────────────────────────
-- grants-exempt: public.panel_driver_profiles the view exists and CREATE OR REPLACE keeps its grants
-- cargo_only goes after the LAST column, whatever it is: is_test in production (00777 appended it),
-- vehicle_year without 00777. CREATE OR REPLACE VIEW only accepts new columns at the end (42P16).
-- The marker is the top-level FROM of pg_get_viewdef; a subquery's FROM is indented deeper.
DO $view$
DECLARE
  v_def text := pg_get_viewdef('public.panel_driver_profiles'::regclass);
  c_from CONSTANT text := E'\n   FROM ';
  v_last text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.panel_driver_profiles'::regclass
                   AND attname = 'cargo_only' AND attnum > 0 AND NOT attisdropped) THEN
    IF (length(v_def) - length(replace(v_def, c_from, ''))) / length(c_from) <> 1 THEN
      RAISE EXCEPTION '00781: panel_driver_profiles does not have exactly one top-level FROM';
    END IF;
    EXECUTE 'CREATE OR REPLACE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS '
      || replace(v_def, c_from, ', dp.cargo_only' || c_from);
  END IF;
  SELECT attname INTO v_last FROM pg_attribute
   WHERE attrelid = 'public.panel_driver_profiles'::regclass AND attnum > 0 AND NOT attisdropped
   ORDER BY attnum DESC LIMIT 1;
  IF v_last IS DISTINCT FROM 'cargo_only' THEN
    RAISE EXCEPTION '00781: panel_driver_profiles does not end with cargo_only (last column %)', v_last;
  END IF;
END
$view$;

-- ── Pasted from Windows (CRLF) ───────────────────────────────
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public._ride_refused_by_mode(public.rides,uuid)', 'public._chosen_vehicle_carries(public.rides,uuid)', 'public.set_my_cargo_only(boolean)',
    'public.tg_driver_profiles_cargo_only_guard()', 'public.tg_ride_offers_clear_withdrawn()',
    'public.tg_ride_offers_withdraw_check()', 'public.tg_rides_driver_mode_check()', 'public.tg_vehicles_delivery_rules()',
    'public.tg_vehicles_sync_cargo_only()', 'public.tg_driver_profiles_vehicle_photo()']::regprocedure[]
  LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN EXECUTE replace(v_def, chr(13), ''); END IF;
  END LOOP;
END
$crlf$;

-- ── Checks ───────────────────────────────────────────────────
DO $check$
BEGIN
  IF has_function_privilege('anon', 'public.set_my_cargo_only(boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.set_my_cargo_only(boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION '00781 check: set_my_cargo_only has the wrong permissions';
  END IF;
  IF public._vehicle_types_for_service('bicicleta_envio') IS DISTINCT FROM ARRAY['bicicleta'::public.vehicle_type] THEN
    RAISE EXCEPTION '00781 check: a bicycle delivery does not go to bicycles';
  END IF;
  IF EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.cargo_only AND NOT EXISTS (
               SELECT 1 FROM public.vehicles v WHERE v.driver_id = dp.id AND v.is_active AND v.accepts_cargo)) THEN
    RAISE EXCEPTION '00781 check: a driver is in the mode without a cargo vehicle';
  END IF;
END
$check$;

RESET lock_timeout;
