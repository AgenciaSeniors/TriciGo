-- 00856_moto_deportiva_sport_motos.sql
-- Moto Deportiva without a pilot list (decided by Eduardo on 2026-12-25).
-- Plan: docs/superpowers/plans/2026-12-25-moto-deportiva-self-serve.md
--
-- Until now a super admin added each pilot by phone (moto_deportiva_pilots, 00679), a pilot got only
-- Moto Deportiva offers, the app priced it as the moto fare minus 200 CUP and the card showed "busy"
-- while another request searched. From here:
--
-- A. vehicles.sport_status: NULL (not sport), pending, approved, rejected. Only a moto has one. The
--    driver marks his moto (pending); an operator approves or rejects it (ops_review_vehicle_sport),
--    bound to the card he saw. The moto keeps working as a regular moto in every state. Asking again
--    keeps an approved mark; a new make, model or photo, and a vehicle sent back to review (a new type
--    or plate), have the mark reviewed again. The app saves a new photo as a document and not on the
--    vehicle, so driver_documents has a trigger of its own. A mark is approved only with a photo. The
--    reason of a rejection goes in vehicle_review_notes.sport_review_reason.
-- B. Dispatch: Moto Deportiva goes to drivers whose chosen vehicle is an approved sport moto, and a
--    sport moto gets every other moto request too (_md_driver_allowed). The four dispatch bodies that
--    call it (00679) are unchanged. The mark can go away with an offer on the driver's screen, so
--    _chosen_vehicle_carries (00861) asks it too: the offers that no longer fit are taken back, and a
--    ride is not given to a moto that lost its mark (accepting, support's assignment, a ride given
--    back). Same triggers and same locks as the seats and the cargo. An offer that is being accepted at
--    that moment is skipped by those triggers, and stayed on the screen until its time ran out, which
--    counts as one he missed: accept_ride_v2 now takes it back itself, for the seats and the cargo too.
-- C. The card: hidden while no approved sport moto is chosen by an approved driver; no "busy" any more
--    (requestable while one is online, fresh and free); the waitlist notice when a sport moto goes
--    online or is approved while online: of a real driver who can take a ride, to real accounts (00685).
-- D. The review queue and the panel's count include pending sport marks; the card shows the mark.
-- E. The rider is told: the "Conductor asignado" push of a passenger ride taken by a sport moto says so,
--    and so do the ride's screens. rides.vehicle_is_sport is written when the ride gets its vehicle and
--    stays with that assignment: the mark can go away a minute later and the driver is still coming on
--    that moto. A new assignment writes it again, and a ride back to searching has none.
-- F. Price: Moto Deportiva gets exactly the moto's rates (minimum included), from its own rules, editable
--    like any service. The offset that installed apps add to the moto fare goes to 0. The minimum of
--    service_type_configs stays as it was: the server refuses a ride under it
--    (tg_rides_validate_estimated_fare), and a fare quoted before this file, or by an installed app
--    that could not read the offset, is the moto's less 200. A quote takes the minimum of its band.
-- G. Each current pilot's chosen moto becomes an approved sport moto and the pilot list is emptied:
--    nothing reads it any more (the 00745 pilot checks become no-ops). A pilot without a chosen,
--    approved moto stops this file: somebody decides before. The add/remove RPCs answer
--    pilots_are_automatic.
--
-- Order: after 00861, which is already in production (it stops at the _chosen_vehicle_carries of that
-- file). Running 00861 again after this one would take the mark out of vehicles_withdraw_offers.

SET lock_timeout = '500ms';

-- ── 0. The functions replaced whole must be the production bodies of 2026-12-25 (or ours) ─────
DO $guard$
DECLARE r record; v text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public._md_driver_allowed(uuid,text)', '05d838b86f232c27e1009a24400ee503', 'f22d1ceb1fecda5792b7453901a03db6'),
    ('public._moto_deportiva_raw_status()', '581e11222b5ec618940afe99845abbc8', 'b8713a82e056b08fa50708763fbf74c4'),
    ('public.admin_moto_deportiva_overview()', 'd5200bdd8be7175644ac3fe7c1f3fd97', '20d2c999f11722de42b262542c4fc436'),
    ('public.admin_add_moto_deportiva_pilot(text)', '1e49369a4303d6bd9ac9892ebcbf494a', '73e05aa0ba962711853eea00f5e9978b'),
    ('public.admin_remove_moto_deportiva_pilot(uuid)', '9e887ad102b765d31ebdc9a921ed1f89', '282abddb4b126482e28a567aca899406'),
    -- Ours: not there yet, or as this file leaves them.
    ('public.tg_vehicles_sport()', NULL, 'd311acf32da4dc98609642146f6a1984'),
    ('public.tg_driver_documents_sport_photo()', NULL, '1f82ff8beb2426565ec2f88b587bc5c7'),
    ('public.tg_rides_vehicle_is_sport()', NULL, '450f85e6007b30fb2c209a80090a2cc9'),
    ('public._moto_deportiva_has_sport_motos()', NULL, '1b77558cdf1f963d69f5c5d60bdf9c0b'),
    ('public.ops_review_vehicle_sport(uuid,text,text,text)', NULL, 'c83a4ad29735c3146b01e5087da71f2d')
  ) AS t(fn, old_md5, new_md5)
  LOOP
    v := NULL;
    SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = to_regprocedure(r.fn);
    IF v IS DISTINCT FROM r.old_md5 AND v IS DISTINCT FROM r.new_md5 THEN
      RAISE EXCEPTION '00856: % is not the expected body (md5 %): read it again before replacing it', r.fn, coalesce(v, 'missing');
    END IF;
  END LOOP;
END
$guard$;

-- ── A. Column, notes, guard trigger ───────────────────────────
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS sport_status text;
COMMENT ON COLUMN public.vehicles.sport_status IS
  '00856: Moto Deportiva mark of a moto. NULL = not sport; pending = the driver asked; approved = gets Moto Deportiva requests (and every moto request); rejected = see vehicle_review_notes.sport_review_reason.';
DO $c$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                  AND conname = 'vehicles_sport_status_valid') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_sport_status_valid CHECK (
      sport_status IS NULL OR (sport_status IN ('pending', 'approved', 'rejected') AND type::text = 'moto'));
  END IF;
END
$c$;

ALTER TABLE public.vehicle_review_notes ADD COLUMN IF NOT EXISTS sport_review_reason text;
ALTER TABLE public.vehicle_review_notes ALTER COLUMN review_reason DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.tg_vehicles_sport()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00856. Runs after trg_vehicles_client_guard (by name), which may send the vehicle back to review.
  IF NEW.type::text <> 'moto' THEN
    NEW.sport_status := NULL;
    RETURN NEW;
  END IF;
  -- The operator's decision (ops_review_vehicle_sport) and the backfill.
  IF coalesce(current_setting('app.vehicles_internal', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  -- Anyone with a session, admins included, only asks or takes the mark off: the decision goes
  -- through ops_review_vehicle_sport, with its audit row and its self-review refusal.
  IF auth.uid() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      NEW.sport_status := CASE WHEN NEW.sport_status IS NOT NULL THEN 'pending' END;
    ELSIF NEW.sport_status IS DISTINCT FROM OLD.sport_status AND NEW.sport_status IS NOT NULL THEN
      -- A client asks (pending) or takes the mark off (NULL), never decides it.
      NEW.sport_status := CASE WHEN OLD.sport_status = 'approved' THEN 'approved' ELSE 'pending' END;
    END IF;
  END IF;
  -- The mark was approved on what the moto looked like: a new make, model or photo is reviewed again.
  IF TG_OP = 'UPDATE' AND auth.uid() IS NOT NULL AND NEW.sport_status = 'approved'
     AND (NEW.make IS DISTINCT FROM OLD.make OR NEW.model IS DISTINCT FROM OLD.model
          OR NEW.photo_url IS DISTINCT FROM OLD.photo_url) THEN
    NEW.sport_status := 'pending';
  END IF;
  -- A vehicle sent back to review is a different moto until reviewed: its mark is reviewed again.
  IF TG_OP = 'UPDATE' AND NEW.sport_status = 'approved'
     AND NEW.review_status = 'pending' AND OLD.review_status IS DISTINCT FROM 'pending' THEN
    NEW.sport_status := 'pending';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.tg_vehicles_sport() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER trg_vehicles_sport
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_sport();

-- The apps save a new photo of the vehicle as a document, not in vehicles.photo_url.
CREATE OR REPLACE FUNCTION public.tg_driver_documents_sport_photo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_internal text := coalesce(current_setting('app.vehicles_internal', true), '');
BEGIN
  -- 00856: the mark was approved on the photo the moto had. With a new one it is reviewed again; the
  -- moto stays approved as a moto.
  IF TG_OP = 'UPDATE' AND (NEW.storage_path, NEW.vehicle_id, NEW.document_type)
     IS NOT DISTINCT FROM (OLD.storage_path, OLD.vehicle_id, OLD.document_type) THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles SET sport_status = 'pending' WHERE id = NEW.vehicle_id AND sport_status = 'approved';
  PERFORM set_config('app.vehicles_internal', v_internal, true);
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION public.tg_driver_documents_sport_photo() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER driver_documents_sport_photo
  AFTER INSERT OR UPDATE ON public.driver_documents
  FOR EACH ROW WHEN (NEW.document_type::text = 'vehicle_photo' AND NEW.vehicle_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_driver_documents_sport_photo();

-- ── B. Dispatch and helpers ────────────────────────────────────
CREATE OR REPLACE FUNCTION public._md_driver_allowed(p_driver_profile_id uuid, p_service_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00856: Moto Deportiva goes to a driver whose chosen vehicle is an approved sport moto. A sport
  -- moto is a moto: every other request is allowed (each caller still checks the vehicle type).
  SELECT CASE
    WHEN p_service_type = 'moto_deportiva' THEN
      EXISTS (SELECT 1 FROM public.vehicles v
               WHERE v.driver_id = p_driver_profile_id AND v.is_active AND v.removed_at IS NULL
                 AND v.type::text = 'moto' AND v.sport_status = 'approved')
    ELSE true
  END
$function$;

CREATE OR REPLACE FUNCTION public._moto_deportiva_has_sport_motos()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00856: at least one approved sport moto chosen by an approved driver of the caller's world (test
  -- accounts and real ones never dispatch to each other, 00685). Without one the card hides.
  SELECT EXISTS (SELECT 1 FROM public.vehicles v
                   JOIN public.driver_profiles dp ON dp.id = v.driver_id
                  WHERE v.is_active AND v.removed_at IS NULL AND v.type::text = 'moto'
                    AND v.sport_status = 'approved' AND v.review_status = 'approved'
                    AND dp.status = 'approved'
                    AND public._dispatch_same_test_world(auth.uid(), dp.user_id))
$function$;
REVOKE ALL ON FUNCTION public._moto_deportiva_has_sport_motos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._moto_deportiva_has_sport_motos() TO service_role;

CREATE OR REPLACE FUNCTION public._moto_deportiva_raw_status()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00856: available while a sport moto is online, fresh and free, like any vehicle. No "busy".
  IF NOT public._moto_deportiva_is_on() THEN
    RETURN 'off';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.driver_profiles dp
    WHERE dp.is_online AND dp.status = 'approved' AND NOT dp.is_on_break
      AND COALESCE(dp.last_heartbeat_at, now()) > now() - interval '3 minutes'
      AND dp.is_financially_eligible AND dp.match_score > 10
      AND NOT public._driver_offers_paused(dp.id)  -- 00726
      AND NOT dp.cargo_only  -- 00781
      AND public._md_driver_allowed(dp.id, 'moto_deportiva')
      AND public._dispatch_same_test_world(auth.uid(), dp.user_id)  -- the caller's world (00685)
      AND NOT EXISTS (SELECT 1 FROM public.rides r WHERE r.driver_id = dp.id
                       AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination'))
  ) THEN
    RETURN 'available';
  END IF;
  RETURN 'offline';
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_moto_deportiva_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT public.is_super_admin() THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  -- 00856: the pilots are the sport motos (approved and pending), not a list.
  RETURN jsonb_build_object(
    'active', public._moto_deportiva_is_on(),
    'visible', public._moto_deportiva_card_visible(),
    'status', public._moto_deportiva_raw_status(),
    'has_sport_motos', public._moto_deportiva_has_sport_motos(),
    'waitlist_count', (SELECT count(*) FROM public.moto_deportiva_waitlist),
    'last_notice_at', (SELECT max(sent_at) FROM public.moto_deportiva_notices),
    -- The ones of the review queue: the mark of a driver in review is decided after him.
    'pending_count', (SELECT count(*) FROM public.vehicles v
                        JOIN public.driver_profiles dp ON dp.id = v.driver_id
                       WHERE v.sport_status = 'pending' AND v.removed_at IS NULL
                         AND v.review_status IN ('pending', 'approved')
                         AND dp.status::text IN ('approved', 'suspended')),
    'pilots', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'driver_profile_id', dp.id, 'full_name', u.full_name,
               'is_online', dp.is_online, 'status', dp.status,
               'vehicle_id', v.id, 'make', v.make, 'model', v.model,
               'plate_number', CASE WHEN v.has_plate THEN v.plate_number END,
               'is_chosen', v.is_active, 'vehicle_review_status', v.review_status,
               'sport_status', v.sport_status)
             ORDER BY (v.sport_status = 'pending') DESC, u.full_name)
        FROM public.vehicles v
        JOIN public.driver_profiles dp ON dp.id = v.driver_id
        JOIN public.users u ON u.id = dp.user_id
       WHERE v.sport_status IN ('approved', 'pending') AND v.removed_at IS NULL), '[]'::jsonb));
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_add_moto_deportiva_pilot(p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00856: a driver marks his moto as sport; it is reviewed with the vehicles.
  RETURN jsonb_build_object('error', 'pilots_are_automatic');
END
$function$;

CREATE OR REPLACE FUNCTION public.admin_remove_moto_deportiva_pilot(p_driver_profile_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00856: reject the moto's sport mark instead (ops_review_vehicle_sport).
  RETURN jsonb_build_object('error', 'pilots_are_automatic');
END
$function$;

-- ── A2. The operator's decision ────────────────────────────────
CREATE OR REPLACE FUNCTION public.ops_review_vehicle_sport(p_vehicle_id uuid, p_decision text,
                                                           p_expected_token text, p_reason text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me uuid := auth.uid();
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  v_vehicle vehicles%ROWTYPE;
  v_dp driver_profiles%ROWTYPE;
  v_refusal text;
  v_name text;
  v_title text;
  v_body text;
BEGIN
  -- 00856: the Moto Deportiva mark of a moto, bound to the card the reviewer saw.
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') THEN
    RETURN jsonb_build_object('error', 'invalid_decision');
  END IF;
  IF p_decision = 'reject' AND (v_reason IS NULL OR length(v_reason) < 3) THEN
    RETURN jsonb_build_object('error', 'reason_required');
  END IF;
  -- The vehicle, then the profile: the order of every vehicle write (ops_review_vehicle). Without the key: a ride
  -- that is being taken holds the profile and then needs the vehicle to exist (rides.vehicle_id, FOR KEY SHARE).
  -- FOR UPDATE refuses that, and the two waited for each other.
  SELECT * INTO v_vehicle FROM vehicles WHERE id = p_vehicle_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'vehicle_not_found');
  END IF;
  SELECT * INTO v_dp FROM driver_profiles WHERE id = v_vehicle.driver_id FOR UPDATE;
  v_refusal := public._ops_target_refusal(v_dp.user_id);
  IF v_refusal IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_refusal);
  END IF;
  IF public._vehicle_review_token(v_vehicle.id) IS DISTINCT FROM p_expected_token THEN
    RETURN jsonb_build_object('error', 'vehicle_changed', 'sport_status', v_vehicle.sport_status);
  END IF;
  IF v_vehicle.removed_at IS NOT NULL OR v_vehicle.sport_status IS DISTINCT FROM 'pending'
     OR v_vehicle.review_status IS DISTINCT FROM 'approved' THEN
    -- A moto still in review is approved first (ops_review_vehicle, or with its driver).
    RETURN jsonb_build_object('error', 'invalid_transition', 'sport_status', v_vehicle.sport_status,
                              'review_status', v_vehicle.review_status);
  END IF;
  -- The document, which is what the reviewer sees: vehicles.photo_url is empty in every vehicle.
  IF p_decision = 'approve' AND NOT EXISTS (SELECT 1 FROM driver_documents d
                      WHERE d.vehicle_id = v_vehicle.id AND d.document_type::text = 'vehicle_photo') THEN
    RETURN jsonb_build_object('error', 'vehicle_photo_missing');
  END IF;

  v_name := trim(concat_ws(' ', v_vehicle.make, v_vehicle.model));
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles SET sport_status = CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END
   WHERE id = v_vehicle.id;
  PERFORM set_config('app.vehicles_internal', '', true);
  IF p_decision = 'reject' THEN
    INSERT INTO vehicle_review_notes (vehicle_id, driver_id, review_reason, sport_review_reason, reviewed_by)
    VALUES (v_vehicle.id, v_dp.id, NULL, v_reason, v_me)
    ON CONFLICT (vehicle_id) DO UPDATE
      SET sport_review_reason = EXCLUDED.sport_review_reason, reviewed_by = EXCLUDED.reviewed_by;
    v_title := 'Moto deportiva no aprobada';
    v_body := format('No aprobamos tu moto %s como deportiva: %s. Sigues recibiendo pedidos de moto.',
                     nullif(v_name, ''), v_reason);
  ELSE
    v_title := 'Moto deportiva aprobada';
    v_body := format('Tu moto %s ya recibe pedidos de Moto Deportiva, además de los de moto.', nullif(v_name, ''));
  END IF;

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  VALUES (v_me, CASE WHEN p_decision = 'approve' THEN 'approve_vehicle_sport' ELSE 'reject_vehicle_sport' END,
          'vehicle', v_vehicle.id::text,
          jsonb_build_object('sport_status', v_vehicle.sport_status, 'driver_profile_id', v_dp.id),
          jsonb_build_object('sport_status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END),
          v_reason);

  PERFORM public._ops_user_push('ops_review_vehicle_sport', v_vehicle.id, v_dp.user_id, v_title, v_body,
    jsonb_build_object('type', 'vehicle_review', 'vehicle_id', v_vehicle.id,
                       'sport_status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END));

  -- Approved while he works with it online: the subscribers hear it now (the cooldown still applies).
  -- Not for a test driver: another one, real, may be online, and this approval says nothing of him.
  IF p_decision = 'approve' AND v_vehicle.is_active AND v_dp.is_online
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = v_dp.user_id AND u.is_test) THEN
    BEGIN
      PERFORM public._moto_deportiva_send_notice('pilot_online');
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_rpc_attempt('moto_deportiva_waitlist_push', v_me, v_dp.id, 'push_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;
  RETURN jsonb_build_object('success', true,
                            'sport_status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END);
END
$function$;
REVOKE ALL ON FUNCTION public.ops_review_vehicle_sport(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_review_vehicle_sport(uuid, text, text, text) TO authenticated, service_role;

-- ── C, D, E. In-place patches of live bodies (md5-guarded, idempotent) ─────

ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS vehicle_is_sport boolean;
COMMENT ON COLUMN public.rides.vehicle_is_sport IS
  '00856: the vehicle was an approved sport moto when this driver got the ride. NULL: no vehicle, or a ride from before 00856.';

CREATE OR REPLACE FUNCTION public.tg_rides_vehicle_is_sport()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  -- 00856: what the rider was told when the driver took the ride stays with that assignment.
  IF TG_OP = 'UPDATE' AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id THEN
    NEW.vehicle_is_sport := OLD.vehicle_is_sport;
    RETURN NEW;
  END IF;
  NEW.vehicle_is_sport := CASE WHEN NEW.vehicle_id IS NOT NULL
    THEN EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.sport_status = 'approved') END;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_rides_vehicle_is_sport() FROM PUBLIC, anon, authenticated;

DO $patch$
DECLARE
  r record;
  v_md5 text;
  v_def text;
  v_src text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.get_moto_deportiva_status()', '637758198156c3968273a11ed25252e0', '8c5c79893632bcb77bfa05f41333fab5',
     $f$  v_status := public._moto_deportiva_raw_status();$f$,
     $r$  -- 00856: no approved sport moto anywhere: nothing to offer, the card hides.
  IF NOT public._moto_deportiva_has_sport_motos() THEN
    RETURN jsonb_build_object('status', 'hidden', 'waiting', v_waiting);
  END IF;
  v_status := public._moto_deportiva_raw_status();$r$, '{}'::text[]),
    ('public.tg_moto_deportiva_pilot_online()', '7202a74f24208a83967e6e5b3abd7be3', 'bc6b784f670dbc6d38859ba1d0b6ab27',
     $f$     OR NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = NEW.id) THEN$f$,
     $r$     OR NOT public._md_driver_allowed(NEW.id, 'moto_deportiva')  -- 00856: a sport moto,
     OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.is_test) THEN  -- of a real driver$r$, '{}'::text[]),
    ('public.admin_set_moto_deportiva(boolean)', '83268b75e4518ed4345a1551babbb8e2', 'd0532acd9ffccb52315e55371bf01dc7',
     $f$    SELECT 1 FROM public.moto_deportiva_pilots mp
    JOIN public.driver_profiles dp ON dp.id = mp.driver_profile_id
    WHERE dp.is_online AND dp.status = 'approved') THEN$f$,
     $r$    SELECT 1 FROM public.driver_profiles dp
    WHERE dp.is_online AND dp.status = 'approved'
      AND public._md_driver_allowed(dp.id, 'moto_deportiva')) THEN  -- 00856: a sport moto$r$, '{}'::text[]),
    ('public._chosen_vehicle_carries(public.rides,uuid)', '3d2a408396d2ee894281a12a009a6464', 'c26f17e090bf4f7255e6a36ea3d734af',
     $f$      public._ride_people(p_ride) = 1 OR EXISTS (
        SELECT 1 FROM public.vehicles v
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.capacity >= public._ride_people(p_ride))
$f$,
     $r$      (public._ride_people(p_ride) = 1 OR EXISTS (
        SELECT 1 FROM public.vehicles v
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.capacity >= public._ride_people(p_ride)))
      -- 00856: Moto Deportiva, only in an approved sport moto. The mark can go away after the offer.
      AND public._md_driver_allowed(p_driver_id, p_ride.service_type::text)
$r$, '{}'::text[]),
    ('public.accept_ride_v2(uuid,uuid)', 'e99d4ae15154ade38ec905228cc012f3', '70a36a7f0b156834a5810d384ec51805',
     $f$  SELECT * INTO v_driver FROM driver_profiles WHERE id = p_driver_id;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_found', v_log_meta);
    RETURN jsonb_build_object('error','driver_not_found');
  END IF;
$f$,
     $r$  -- 00856: with his profile, which a change of his vehicle takes first. That change skips an offer that is
  -- held here (00861): if his vehicle no longer takes the ride, it goes away now, and is not one he missed.
  SELECT * INTO v_driver FROM driver_profiles WHERE id = p_driver_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'driver_not_found', v_log_meta);
    RETURN jsonb_build_object('error','driver_not_found');
  END IF;
  IF NOT public._chosen_vehicle_carries(v_ride, p_driver_id) THEN
    UPDATE ride_offers SET status = 'expired', withdrawn_at = clock_timestamp(), expires_at = LEAST(expires_at, now())
     WHERE id = v_offer.id;
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'vehicle_cannot_carry', v_log_meta);
    RETURN jsonb_build_object('error','offer_not_found_or_expired');
  END IF;
$r$, '{}'::text[]),
    ('public._moto_deportiva_send_notice(text)', '5dc8024a840071e107285829c081ec72', 'a52bffecde7bca2f403f6a433abe69bf',
     $f$  SELECT array_agg(user_id) INTO v_ids FROM public.moto_deportiva_waitlist;
$f$,
     $r$  -- 00856: of a real driver, to real accounts (00685). Here, so that no caller can forget it, and
  -- before the notice that starts the cooldown.
  IF NOT EXISTS (SELECT 1 FROM public.driver_profiles dp JOIN public.users u ON u.id = dp.user_id
                  WHERE dp.is_online AND dp.status = 'approved' AND u.is_test IS NOT TRUE
                    -- As the card says it, but for his last signal: he may be going online right now.
                    AND NOT dp.is_on_break AND NOT dp.cargo_only AND NOT public._driver_offers_paused(dp.id)
                    AND dp.is_financially_eligible AND dp.match_score > 10
                    AND public._md_driver_allowed(dp.id, 'moto_deportiva')
                    AND NOT EXISTS (SELECT 1 FROM public.rides r WHERE r.driver_id = dp.id
                                     AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress','arrived_at_destination'))) THEN
    RETURN 0;
  END IF;
  SELECT array_agg(w.user_id) INTO v_ids FROM public.moto_deportiva_waitlist w
   WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = w.user_id AND u.is_test);
$r$, '{}'::text[]),
    ('public.admin_moto_deportiva_metrics(integer)', '6c8cebff24c33abfabf63dd8b155d0da', '7d35f6b6a9acdc84b006e0d7b0fde99f',
     $f$        JOIN public.moto_deportiva_pilots mp ON mp.driver_profile_id = h.driver_profile_id$f$,
     $r$        JOIN (SELECT DISTINCT driver_id FROM public.vehicles WHERE sport_status = 'approved') sv
          ON sv.driver_id = h.driver_profile_id  -- 00856: drivers with an approved sport moto$r$, '{}'::text[]),
    ('public.ops_vehicles(uuid)', 'e4f50bd99ed2b2994b8ce96756b04576', 'ba4fb4db5065c38386355347eea4ad85',
     $f$                AND (v.review_status = 'pending'
                     OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL$f$,
     $r$                AND (v.review_status = 'pending'
                     OR (v.review_status = 'approved' AND v.sport_status = 'pending')  -- 00856
                     OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL$r$, '{}'::text[]),
    ('public.ops_vehicles_to_review()', '0bba4fa894a79972a2a386ebcffc1d34', 'bc61729eb91f86b0795bd2440af9ff2e',
     $f$             AND (v.review_status = 'pending'
                  OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL$f$,
     $r$             AND (v.review_status = 'pending'
                  OR (v.review_status = 'approved' AND v.sport_status = 'pending')  -- 00856
                  OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL$r$, '{}'::text[]),
    ('public._vehicle_review_card(uuid)', '7a29ca43f088a921cf55d62084df5da2', '31b3e0c360b85f9aa655b84c74e6b5ae',
     $f$           'is_active', v.is_active, 'review_status', v.review_status,$f$,
     $r$           'is_active', v.is_active, 'review_status', v.review_status,
           'sport_status', v.sport_status,  -- 00856
           'sport_reason', CASE WHEN v.sport_status = 'rejected'
                                THEN (SELECT n.sport_review_reason FROM vehicle_review_notes n WHERE n.vehicle_id = v.id) END,$r$, '{}'::text[])
  ) AS t(fn, old_md5, new_md5, find, repl, handled_by_other_row)
  UNION ALL
  -- The same patch over each body this function can have: the one of 00815, and the ones that 00855, 00872 and 00873
  -- (the shipments of a business) leave over it, in that order.
  SELECT 'public.notify_ride_status_change()', b.old_md5, b.new_md5,
     $f$      v_body := 'Un conductor aceptó tu viaje';$f$,
     $r$      v_body := 'Un conductor aceptó tu viaje';
      -- 00856: a sport moto took a regular passenger ride: the rider is told.
      IF NEW.service_type <> 'moto_deportiva' AND NOT COALESCE(v_is_delivery, false) AND NEW.vehicle_is_sport THEN
        v_body := 'Un conductor aceptó tu viaje. Viene en una moto deportiva.';
      END IF;$r$,
     ARRAY['5c674aa03360086d2ed4979e3213aaff', 'bba29993baa739211154805f0ecb5f8c',
      '80550451c12466cc2f26f65c1c4e2280', '826f99877182c295ae5fc494a558e9c4',
      '934ad92bb7e19e4387441d025ad8dd20', 'a8625a6d19f333b981cef45bf432e909',
      '9a188083e6821a81422415c54a4b5d06', '054e75cbab17214a90bde42772719982']
  FROM (VALUES
    ('5c674aa03360086d2ed4979e3213aaff', 'bba29993baa739211154805f0ecb5f8c'),
    ('80550451c12466cc2f26f65c1c4e2280', '826f99877182c295ae5fc494a558e9c4'),
    ('934ad92bb7e19e4387441d025ad8dd20', 'a8625a6d19f333b981cef45bf432e909'),
    ('9a188083e6821a81422415c54a4b5d06', '054e75cbab17214a90bde42772719982')
  ) AS b(old_md5, new_md5)
  LOOP
    -- A copy pasted with CRLF line ends: the texts are compared as LF, like the live bodies.
    r.find := replace(r.find, chr(13), '');
    r.repl := replace(r.repl, chr(13), '');
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 = r.new_md5 OR (v_md5 <> r.old_md5 AND v_md5 = ANY (r.handled_by_other_row)) THEN
      CONTINUE;
    END IF;
    IF v_md5 IS DISTINCT FROM r.old_md5 THEN
      RAISE EXCEPTION '00856: % is not the expected body (md5 %)', r.fn, v_md5;
    END IF;
    v_def := pg_get_functiondef(r.fn::regprocedure);
    SELECT prosrc INTO v_src FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF (length(v_src) - length(replace(v_src, r.find, ''))) / length(r.find) <> 1 THEN
      RAISE EXCEPTION '00856: the patch text of % is not there exactly once', r.fn;
    END IF;
    EXECUTE replace(v_def, r.find, r.repl);
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 IS DISTINCT FROM r.new_md5 THEN
      RAISE EXCEPTION '00856: % patched to an unexpected body (md5 %)', r.fn, v_md5;
    END IF;
  END LOOP;
END
$patch$;

-- After rides_set_vehicle (00713), which gives the ride its vehicle: the triggers of one event run in the
-- order of their names.
CREATE OR REPLACE TRIGGER rides_set_vehicle_is_sport
  BEFORE INSERT OR UPDATE OF driver_id, vehicle_id ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_vehicle_is_sport();

-- The trigger of 00861, with the mark. No other change.
CREATE OR REPLACE TRIGGER vehicles_withdraw_offers
  AFTER UPDATE ON public.vehicles
  FOR EACH ROW WHEN (NEW.is_active AND
    (OLD.is_active, OLD.capacity, OLD.accepts_cargo, OLD.accepted_cargo_categories, OLD.max_cargo_weight_kg,
     OLD.max_cargo_length_cm, OLD.max_cargo_width_cm, OLD.max_cargo_height_cm, OLD.sport_status) IS DISTINCT FROM
    (NEW.is_active, NEW.capacity, NEW.accepts_cargo, NEW.accepted_cargo_categories, NEW.max_cargo_weight_kg,
     NEW.max_cargo_length_cm, NEW.max_cargo_width_cm, NEW.max_cargo_height_cm, NEW.sport_status))
  EXECUTE FUNCTION public.tg_vehicles_withdraw_offers();

-- ── F. Price: the moto's rates, the offset at 0 ────────────────
UPDATE public.pricing_rules d
   SET base_fare_usd = m.base_fare_usd, per_km_rate_usd = m.per_km_rate_usd,
       per_minute_rate_usd = m.per_minute_rate_usd, min_fare_usd = m.min_fare_usd,
       per_wait_minute_rate_usd = m.per_wait_minute_rate_usd,
       base_fare_cup = m.base_fare_cup, per_km_rate_cup = m.per_km_rate_cup,
       per_minute_rate_cup = m.per_minute_rate_cup, min_fare_cup = m.min_fare_cup,
       per_wait_minute_rate_cup = m.per_wait_minute_rate_cup
  FROM public.pricing_rules m
 WHERE d.service_type = 'moto_deportiva' AND m.service_type = 'moto_standard' AND m.is_active
   AND m.time_window_start IS NOT DISTINCT FROM d.time_window_start
   AND m.time_window_end IS NOT DISTINCT FROM d.time_window_end
   AND m.day_of_week IS NOT DISTINCT FROM d.day_of_week
   AND m.zone_id IS NOT DISTINCT FROM d.zone_id
   AND m.city_id IS NOT DISTINCT FROM d.city_id;

-- Without the minimum: it is the floor the server refuses under, not a price (see F above).
UPDATE public.service_type_configs d
   SET base_fare_usd = m.base_fare_usd, per_km_rate_usd = m.per_km_rate_usd,
       per_minute_rate_usd = m.per_minute_rate_usd,
       per_wait_minute_rate_usd = m.per_wait_minute_rate_usd,
       base_fare_cup = m.base_fare_cup, per_km_rate_cup = m.per_km_rate_cup,
       per_minute_rate_cup = m.per_minute_rate_cup,
       per_wait_minute_rate_cup = m.per_wait_minute_rate_cup, free_wait_minutes = m.free_wait_minutes
  FROM public.service_type_configs m
 WHERE d.slug = 'moto_deportiva' AND m.slug = 'moto_standard';

SELECT public.recompute_cup_from_usd_prices();

INSERT INTO public.platform_config (key, value) VALUES ('moto_deportiva_price_offset_cup', '0'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = '0'::jsonb;

-- ── G. The current pilots' motos, then the list is emptied ─────
DO $pilots$
DECLARE v_pilots integer; v_motos integer;
BEGIN
  SELECT count(*) INTO v_pilots FROM public.moto_deportiva_pilots;
  PERFORM set_config('app.vehicles_internal', '1', true);
  -- The moto he works with, and no other: there is one chosen vehicle per driver (00745).
  UPDATE public.vehicles v SET sport_status = 'approved'
   WHERE v.driver_id IN (SELECT mp.driver_profile_id FROM public.moto_deportiva_pilots mp)
     AND v.is_active AND v.removed_at IS NULL AND v.type::text = 'moto' AND v.review_status = 'approved';
  GET DIAGNOSTICS v_motos = ROW_COUNT;
  PERFORM set_config('app.vehicles_internal', '', true);
  IF v_motos <> v_pilots THEN
    RAISE EXCEPTION '00856: % pilots and % chosen approved motos: decide first (a moto for each, or out of the list)', v_pilots, v_motos;
  END IF;
  DELETE FROM public.moto_deportiva_pilots;
END
$pilots$;

-- A copy pasted with CRLF line ends (the SQL Editor on Windows) left \r in the bodies written above.
DO $lf$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p
            WHERE p.oid IN ('public._md_driver_allowed(uuid,text)'::regprocedure,
                            'public._moto_deportiva_has_sport_motos()'::regprocedure,
                            'public._moto_deportiva_raw_status()'::regprocedure,
                            'public.admin_moto_deportiva_overview()'::regprocedure,
                            'public.admin_add_moto_deportiva_pilot(text)'::regprocedure,
                            'public.admin_remove_moto_deportiva_pilot(uuid)'::regprocedure,
                            'public.ops_review_vehicle_sport(uuid,text,text,text)'::regprocedure,
                            'public.tg_vehicles_sport()'::regprocedure,
                            'public.tg_driver_documents_sport_photo()'::regprocedure,
                            'public.tg_rides_vehicle_is_sport()'::regprocedure)
              AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$lf$;

-- ── Checks ─────────────────────────────────────────────────────
DO $check$
DECLARE r record; v text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public._md_driver_allowed(uuid,text)', 'f22d1ceb1fecda5792b7453901a03db6'),
    ('public._moto_deportiva_has_sport_motos()', '1b77558cdf1f963d69f5c5d60bdf9c0b'),
    ('public._moto_deportiva_raw_status()', 'b8713a82e056b08fa50708763fbf74c4'),
    ('public.admin_moto_deportiva_overview()', '20d2c999f11722de42b262542c4fc436'),
    ('public.ops_review_vehicle_sport(uuid,text,text,text)', 'c83a4ad29735c3146b01e5087da71f2d'),
    ('public.tg_vehicles_sport()', 'd311acf32da4dc98609642146f6a1984'),
    ('public.tg_rides_vehicle_is_sport()', '450f85e6007b30fb2c209a80090a2cc9'),
    ('public.tg_driver_documents_sport_photo()', '1f82ff8beb2426565ec2f88b587bc5c7')) AS t(fn, m)
  LOOP
    SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v IS DISTINCT FROM r.m THEN RAISE EXCEPTION '00856: % has md5 %, expected %', r.fn, v, r.m; END IF;
  END LOOP;
  SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure;
  IF v NOT IN ('bba29993baa739211154805f0ecb5f8c', '826f99877182c295ae5fc494a558e9c4',
               'a8625a6d19f333b981cef45bf432e909', '054e75cbab17214a90bde42772719982') THEN
    RAISE EXCEPTION '00856: notify_ride_status_change has md5 %, without the sport notice', v;
  END IF;
  IF EXISTS (SELECT 1 FROM public.moto_deportiva_pilots) THEN
    RAISE EXCEPTION '00856: the pilot list is not empty';
  END IF;
  IF has_function_privilege('anon', 'public.ops_review_vehicle_sport(uuid,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._moto_deportiva_has_sport_motos()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._md_driver_allowed(uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.accept_ride_v2(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00856: a client can execute an internal function';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.accept_ride_v2(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00856: drivers cannot accept a ride';
  END IF;
  -- What takes back an offer, refuses a ride and reviews a new photo: there, on and with the mark.
  SELECT string_agg(e.name, ', ') INTO v
    FROM (VALUES ('public.vehicles', 'vehicles_withdraw_offers', '%sport_status%'), ('public.vehicles', 'trg_vehicles_sport', '%'),
                 ('public.driver_documents', 'driver_documents_sport_photo', '%'),
                 ('public.rides', 'rides_driver_mode_check', '%'), ('public.rides', 'rides_set_vehicle_is_sport', '%'), ('public.ride_offers', 'ride_offers_withdraw_check', '%')) AS e(tab, name, def)
   WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = e.tab::regclass AND t.tgname = e.name AND t.tgenabled = 'O'
                      AND pg_get_triggerdef(t.oid) LIKE e.def);
  IF v IS NOT NULL THEN
    RAISE EXCEPTION '00856: missing, disabled or old trigger: %', v;
  END IF;
  -- The floor of the server never goes over what a band charges.
  IF EXISTS (SELECT 1 FROM public.service_type_configs s JOIN public.pricing_rules d ON d.service_type = s.slug AND d.is_active
              WHERE s.slug = 'moto_deportiva' AND s.min_fare_cup > d.min_fare_cup) THEN
    RAISE EXCEPTION '00856: the floor of Moto Deportiva is over the minimum of a band';
  END IF;
  -- Between the one that gives the ride its vehicle and the one that numbers the row (00731), and never before the client guard (00634).
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.rides'::regclass AND NOT t.tgisinternal
              AND ((t.tgname IN ('rides_client_write_guard', 'rides_set_vehicle') AND t.tgname COLLATE "C" >= 'rides_set_vehicle_is_sport')
                OR (t.tgname = 'zz_rides_version' AND t.tgname COLLATE "C" <= 'rides_set_vehicle_is_sport'))) THEN
    RAISE EXCEPTION '00856: order of the triggers of rides';
  END IF;
  -- trg_vehicles_sport must run after the client guard, which may send the vehicle back to review.
  IF 'trg_vehicles_sport' COLLATE "C" <= 'trg_vehicles_client_guard' COLLATE "C" THEN
    RAISE EXCEPTION '00856: trigger order';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pricing_rules d WHERE d.service_type = 'moto_deportiva' AND d.is_active
              AND NOT EXISTS (SELECT 1 FROM public.pricing_rules m WHERE m.service_type = 'moto_standard' AND m.is_active
                               AND m.time_window_start IS NOT DISTINCT FROM d.time_window_start
                               AND m.time_window_end IS NOT DISTINCT FROM d.time_window_end
                               AND m.day_of_week IS NOT DISTINCT FROM d.day_of_week
                               AND m.min_fare_usd = d.min_fare_usd AND m.per_km_rate_usd = d.per_km_rate_usd)) THEN
    RAISE EXCEPTION '00856: a Moto Deportiva band does not match the moto';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pricing_rules m WHERE m.service_type = 'moto_standard' AND m.is_active
              AND NOT EXISTS (SELECT 1 FROM public.pricing_rules d WHERE d.service_type = 'moto_deportiva' AND d.is_active
                               AND d.time_window_start IS NOT DISTINCT FROM m.time_window_start
                               AND d.time_window_end IS NOT DISTINCT FROM m.time_window_end
                               AND d.day_of_week IS NOT DISTINCT FROM m.day_of_week
                               AND d.min_fare_usd = m.min_fare_usd AND d.per_km_rate_usd = m.per_km_rate_usd)) THEN
    RAISE EXCEPTION '00856: a moto band has no matching Moto Deportiva band';
  END IF;
END
$check$;

RESET lock_timeout;
