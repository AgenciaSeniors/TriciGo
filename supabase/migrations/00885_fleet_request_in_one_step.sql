-- ============================================================
-- 00885 — a fleet request, and every change of its owner, are saved whole, once and in order (TG-18)
--
-- WHY
--   An app and the web saved a request for a fleet in three calls: the company, the fleet and its drivers.
--   A try that stopped half way, or whose answer was lost, left a part, and the next one had to guess from
--   the rows which part. Three rounds of the cross-review of PR #2229 found a guess that was wrong. The
--   last one: a request counted as sent when its fleet had drivers, so a form left open in another tab
--   wrote over a fleet whose owner had already taken its drivers out. Inviting a rejected driver again had
--   the same shape: a delete and an insert. The fifth round found what was left: a request can also arrive
--   late. An invitation held up on its way was sent again, then corrected, and the first copy arrived last
--   and put the old name and number back. The same could happen to the data of the fleet, to the photo of a
--   licence and to a driver who had been taken out.
--
-- WHAT
--   submit_fleet_request   the company, the fleet and its drivers in one transaction, known by the id of
--                          the request (the receipts of 00793).
--   change_fleet           everything the owner does to a fleet that was already sent: 'details' (its data,
--                          and the name of its company with it), 'invite' a driver or correct an invitation,
--                          'license' (the photo that was uploaded) and 'remove' a driver.
--   driver_fleets.last_change   the version of a fleet: the id of the last change of its owner.
--   leave_fleet            (00676) leaving twice is leaving once. It took the driver out of any other row of
--                          that fleet too, so a late copy could undo a membership approved after it.
--
-- RULES
--   * One id is one request, for ever. What arrived is never written again, whatever its fleet has now:
--     the same request answers 'sent', one with other data 'sent_before' (the owner corrects it in the
--     fleet), and one that is over, because TriciGo rejected the company or it is gone, 'over': the form
--     then asks with a new id. Nothing is written in the three cases.
--   * A person has one fleet at a time, as the screens say: with one that was not rejected, a request with
--     another id (the phone and the browser) also answers 'sent_before'. Their requests go one at a time.
--   * The receipt compares the whole request, drivers included, and keeps only a digest of it.
--   * A change has an id of its own and says on which versions of the fleet it was made. It is written only
--     if the fleet still has one of them, and then its id is the version. So a copy of an old change, which
--     arrives after a newer one, is always on an old version: it writes nothing and answers 'changed', with
--     the version there is. The same change again, with nothing after it, answers that it was done. A version
--     never comes back, so what it was compared with cannot repeat.
--   * What is written without change_fleet moves the version too (two triggers): the installed apps, which
--     write these tables directly, and a correction from the panel. A review does not: the status of a
--     driver has its own rules (00600), and it must not make the owner type again.
--   * The invitation is known by an id the form chooses. Sent again, also with another name or number, it
--     is the same invitation while nobody reviewed it, and it says what the form says now. So a form can
--     always be corrected and sent again, whatever happened to the answer before.
--   * submit_fleet_request is SECURITY DEFINER because no client can touch the receipts. It writes only on
--     the company it has just registered for auth.uid(). change_fleet is SECURITY INVOKER: it does nothing
--     the owner cannot do with the policies of these tables.
--   * The triggers are the ones of any owner: an invitation starts in review (00600), and nobody is told
--     anything until TriciGo approves it (00676).
--
-- The direct writes of the installed apps stay as they are: their policies do not change.
-- A company registered with its fleet gets its row in corporate_request_details (00796), which the three calls
-- of before did not write. 00812 treats it as a fleet all the same: its contact stays.
-- The licence photo goes up afterwards, as before (storage-upload).
-- ORDER: before the site and the apps that call it. Without it they save nothing and say so.
-- LOCKS: the column rewrites driver_fleets (13 rows on 2027-01-02) and the triggers stop writes to it and
--   to fleet_members for an instant. It gives up after 500 ms instead of making the apps wait.
--   Afterwards a direct write of an installed app locks the driver and then the fleet, and change_fleet the
--   fleet and then the driver. Both at once on one driver of one owner can end in 40P01: nothing is half
--   written, and the service asks again.
-- APPLY with LF line ends: the md5 of leave_fleet is checked at the end. change_fleet has a DELETE in its body,
--   so MCP can wait for an approval.
-- IDEMPOTENT: IF NOT EXISTS, CREATE OR REPLACE, REVOKE and GRANT.
-- ROLLBACK: drop the three triggers, the three functions and the column, and put back leave_fleet of 00676.
--   The receipts stay.
-- Rehearsal: supabase/tests/00885/run.sh
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if the migration and an app wait for each other, the
-- migration gives up. Run it again on 55P03.
SET lock_timeout = '500ms';

ALTER TABLE public.driver_fleets ADD COLUMN IF NOT EXISTS last_change uuid NOT NULL DEFAULT gen_random_uuid();
COMMENT ON COLUMN public.driver_fleets.last_change IS
  '00885: the version of the fleet, its drivers included: the id of the last change of its owner. A change is written only on a version it knows (change_fleet).';

-- What changes a fleet without change_fleet.
CREATE OR REPLACE FUNCTION public.tg_fleet_written()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path = ''
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'driver_fleets' THEN
    NEW.last_change := pg_catalog.gen_random_uuid();
    RETURN NEW;
  END IF;
  UPDATE public.driver_fleets SET last_change = pg_catalog.gen_random_uuid()
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.fleet_id ELSE NEW.fleet_id END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_fleet_written() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_driver_fleets_written
  BEFORE UPDATE ON public.driver_fleets FOR EACH ROW
  WHEN (NEW.last_change = OLD.last_change AND
        (NEW.name, NEW.city, NEW.vehicle_count_estimate, NEW.vehicle_types, NEW.operating_zones, NEW.estimated_rides_per_day_per_vehicle, NEW.operating_hours_start, NEW.operating_hours_end, NEW.notes)
        IS DISTINCT FROM
        (OLD.name, OLD.city, OLD.vehicle_count_estimate, OLD.vehicle_types, OLD.operating_zones, OLD.estimated_rides_per_day_per_vehicle, OLD.operating_hours_start, OLD.operating_hours_end, OLD.notes))
  EXECUTE FUNCTION public.tg_fleet_written();
CREATE OR REPLACE TRIGGER trg_fleet_members_written
  AFTER INSERT OR DELETE ON public.fleet_members FOR EACH ROW
  EXECUTE FUNCTION public.tg_fleet_written();
-- Only what the owner writes: a review, or a driver who signs up, takes no lock on the fleet.
CREATE OR REPLACE TRIGGER trg_fleet_members_rewritten
  AFTER UPDATE ON public.fleet_members FOR EACH ROW
  WHEN ((NEW.driver_name, NEW.driver_phone, NEW.driver_email, NEW.driver_license_number, NEW.driver_id_number, NEW.license_doc_path)
        IS DISTINCT FROM
        (OLD.driver_name, OLD.driver_phone, OLD.driver_email, OLD.driver_license_number, OLD.driver_id_number, OLD.license_doc_path))
  EXECUTE FUNCTION public.tg_fleet_written();

CREATE OR REPLACE FUNCTION public.submit_fleet_request(
  p_expected_user_id uuid,
  p_request_id uuid,
  p_company jsonb,
  p_fleet jsonb,
  p_drivers jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_digest  text;
  v_sent    text;
  v_account uuid;
  v_status  text;
  v_fleet   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', DETAIL = 'session_mismatch',
      MESSAGE = 'Tu sesión no está disponible. Cierra la app por completo y vuelve a abrirla.';
  END IF;
  -- Before any lookup: a session that is not the one of the form learns nothing.
  IF p_expected_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', DETAIL = 'corporate_request_session_changed',
      MESSAGE = 'Tu sesión cambió mientras llenabas la solicitud. No enviamos nada.';
  END IF;

  -- The form checks the same. CASE, because jsonb_array_length fails on anything else.
  IF p_request_id IS NULL
     OR pg_catalog.jsonb_typeof(p_company) IS DISTINCT FROM 'object'
     OR pg_catalog.jsonb_typeof(p_fleet) IS DISTINCT FROM 'object'
     OR (CASE WHEN pg_catalog.jsonb_typeof(p_drivers) = 'array'
              THEN pg_catalog.jsonb_array_length(p_drivers) NOT BETWEEN 1 AND 30 ELSE true END)
     OR pg_catalog.length(p_company::text) + pg_catalog.length(p_fleet::text) + pg_catalog.length(p_drivers::text) > 40000
     OR COALESCE(pg_catalog.btrim(p_company ->> 'name'), '') = ''
     OR COALESCE(pg_catalog.btrim(p_company ->> 'contact_phone'), '') = ''
     OR COALESCE(pg_catalog.btrim(p_fleet ->> 'name'), '') = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', DETAIL = 'fleet_request_invalid',
      MESSAGE = 'Revisa los datos de la solicitud y vuelve a enviarla.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_drivers) d
              WHERE COALESCE(pg_catalog.btrim(d ->> 'driver_name'), '') = ''
                 OR COALESCE(pg_catalog.btrim(d ->> 'driver_phone'), '') = '') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', DETAIL = 'fleet_request_invalid',
      MESSAGE = 'Revisa los datos de la solicitud y vuelve a enviarla.';
  END IF;

  v_digest := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('company', p_company, 'fleet', p_fleet, 'drivers', p_drivers)::text, 'UTF8')), 'hex');

  -- Another tab, or the phone, waits here until this one ends, and then reads what it left.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('submit_fleet_request:' || v_uid::text, 0));

  SELECT r.payload_digest, a.id, a.status::text
    INTO v_sent, v_account, v_status
    FROM public.corporate_request_receipts r
    LEFT JOIN public.corporate_accounts a ON a.id = r.account_id AND a.created_by = v_uid
   WHERE r.owner_id = v_uid AND r.request_id = p_request_id;
  IF FOUND AND COALESCE(v_status, 'rejected') = 'rejected' THEN
    RETURN pg_catalog.jsonb_build_object('status', 'over');
  ELSIF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', CASE WHEN v_sent = v_digest THEN 'sent' ELSE 'sent_before' END, 'account_id', v_account);
  END IF;

  SELECT ca.id INTO v_account
    FROM public.corporate_accounts ca
    JOIN public.driver_fleets df ON df.corporate_account_id = ca.id
   WHERE ca.created_by = v_uid AND ca.status::text <> 'rejected'
   ORDER BY ca.created_at DESC, ca.id
   LIMIT 1;
  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object('status', 'sent_before', 'account_id', v_account);
  END IF;

  v_account := (public.submit_corporate_client_request(
    v_uid, p_company ->> 'name', p_company ->> 'contact_phone', p_company ->> 'contact_email', p_company ->> 'tax_id'
  ) ->> 'id')::uuid;

  INSERT INTO public.driver_fleets
    (corporate_account_id, name, city, vehicle_count_estimate, vehicle_types, operating_zones,
     estimated_rides_per_day_per_vehicle, operating_hours_start, operating_hours_end, notes)
  SELECT v_account, f.name, f.city, f.vehicle_count_estimate, COALESCE(f.vehicle_types, '{}'), COALESCE(f.operating_zones, '{}'),
         f.estimated_rides_per_day_per_vehicle, f.operating_hours_start, f.operating_hours_end, f.notes
    FROM pg_catalog.jsonb_populate_record(NULL::public.driver_fleets, p_fleet) f
  RETURNING id INTO v_fleet;

  -- A number written twice is one driver: the first one.
  INSERT INTO public.fleet_members
    (fleet_id, driver_name, driver_phone, driver_email, driver_license_number, driver_id_number, status)
  SELECT v_fleet, d.driver_name, public._normalize_cuban_phone(d.driver_phone), d.driver_email,
         d.driver_license_number, d.driver_id_number, 'pending_review'
    FROM pg_catalog.jsonb_populate_recordset(NULL::public.fleet_members, p_drivers) d
  ON CONFLICT (fleet_id, driver_phone) DO NOTHING;

  INSERT INTO public.corporate_request_receipts (owner_id, request_id, payload_digest, account_id)
  VALUES (v_uid, p_request_id, v_digest, v_account);
  RETURN pg_catalog.jsonb_build_object('status', 'sent', 'account_id', v_account);
END;
$function$;

COMMENT ON FUNCTION public.submit_fleet_request(uuid, uuid, jsonb, jsonb, jsonb) IS
  '00885: registers a company, its fleet and its drivers for auth.uid() in one transaction. One p_request_id is one request: what arrived is never written again. Answers status sent, sent_before or over.';
COMMENT ON TABLE public.corporate_request_receipts IS
  '00793: one row per company request id and owner, a request for a fleet included (00885). Written only by submit_corporate_client_request_keyed and submit_fleet_request. Never expires (TG-273).';

CREATE OR REPLACE FUNCTION public.change_fleet(
  p_fleet_id uuid,
  p_change uuid,
  p_seen uuid[],
  p_kind text,
  p_member_id uuid,
  p_data jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path = ''
AS $function$
DECLARE
  v_fleet public.driver_fleets;
  v_to    public.driver_fleets;
  v_new   public.fleet_members;
  v_now   public.fleet_members;
BEGIN
  IF p_change IS NULL OR pg_catalog.jsonb_typeof(p_data) IS DISTINCT FROM 'object'
     OR (p_kind IS DISTINCT FROM 'details' AND p_member_id IS NULL) THEN
    RETURN pg_catalog.jsonb_build_object('error', 'invalid');
  END IF;

  -- Only the owner, as the policies say, and not an admin looking at somebody else's fleet. Changes of one
  -- fleet go one after the other.
  SELECT df.* INTO v_fleet
    FROM public.driver_fleets df
    JOIN public.corporate_accounts ca ON ca.id = df.corporate_account_id
   WHERE df.id = p_fleet_id AND ca.created_by = auth.uid()
     FOR NO KEY UPDATE OF df;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('error', 'forbidden');
  END IF;
  -- This same change, whose answer was lost: nothing was written after it.
  IF v_fleet.last_change = p_change THEN
    -- Except an invitation that was refused (below). It is not there, and it is refused again.
    IF p_kind = 'invite' AND NOT EXISTS (
      SELECT 1 FROM public.fleet_members m WHERE m.id = p_member_id AND m.fleet_id = p_fleet_id
         AND public._normalize_cuban_phone(m.driver_phone) = public._normalize_cuban_phone(p_data ->> 'driver_phone')) THEN
      RETURN pg_catalog.jsonb_build_object('error', 'exists');
    END IF;
    RETURN pg_catalog.jsonb_build_object('success', true, 'id', p_member_id);
  END IF;
  -- A change made on what the fleet was before: a copy that arrives late, or a page that is behind.
  IF (v_fleet.last_change = ANY (p_seen)) IS NOT TRUE THEN
    RETURN pg_catalog.jsonb_build_object('error', 'changed', 'last_change', v_fleet.last_change);
  END IF;

  IF p_kind = 'details' THEN
    -- Only the columns below are written, whatever else p_data has. One it does not have stays.
    v_to := pg_catalog.jsonb_populate_record(v_fleet, p_data);
    IF COALESCE(pg_catalog.btrim(v_to.name), '') = '' THEN
      RETURN pg_catalog.jsonb_build_object('error', 'invalid');
    END IF;
    -- The company goes by the name of its fleet.
    IF p_data ? 'name' THEN
      UPDATE public.corporate_accounts ca SET name = v_to.name
       WHERE ca.id = v_fleet.corporate_account_id AND ca.name IS DISTINCT FROM v_to.name;
      IF NOT EXISTS (SELECT 1 FROM public.corporate_accounts ca WHERE ca.id = v_fleet.corporate_account_id AND ca.name = v_to.name) THEN
        RETURN pg_catalog.jsonb_build_object('error', 'forbidden');
      END IF;
    END IF;
    UPDATE public.driver_fleets df
       SET name = v_to.name, city = v_to.city, vehicle_count_estimate = v_to.vehicle_count_estimate,
           vehicle_types = COALESCE(v_to.vehicle_types, '{}'), operating_zones = COALESCE(v_to.operating_zones, '{}'),
           estimated_rides_per_day_per_vehicle = v_to.estimated_rides_per_day_per_vehicle,
           operating_hours_start = v_to.operating_hours_start, operating_hours_end = v_to.operating_hours_end, notes = v_to.notes
     WHERE df.id = p_fleet_id;

  ELSIF p_kind = 'invite' THEN
    IF COALESCE(pg_catalog.btrim(p_data ->> 'driver_name'), '') = '' OR COALESCE(pg_catalog.btrim(p_data ->> 'driver_phone'), '') = '' THEN
      RETURN pg_catalog.jsonb_build_object('error', 'invalid');
    END IF;
    v_new := pg_catalog.jsonb_populate_record(NULL::public.fleet_members, p_data);
    v_new.driver_phone := public._normalize_cuban_phone(v_new.driver_phone);
    -- A review of any of these rows ends before they are read below. The forms of old builds saved the
    -- number as it was typed.
    PERFORM 1 FROM public.fleet_members m
     WHERE m.fleet_id = p_fleet_id
       AND (m.id = p_member_id OR public._normalize_cuban_phone(m.driver_phone) = v_new.driver_phone)
     ORDER BY m.id FOR UPDATE;

    SELECT * INTO v_now FROM public.fleet_members m WHERE m.id = p_member_id AND m.fleet_id = p_fleet_id;
    IF v_now.id IS NOT NULL AND v_now.status <> 'pending_review' THEN
      -- It arrived, and TriciGo already reviewed what it said then. Somebody it turned down was not added.
      IF v_now.status IN ('rejected', 'inactive') OR (v_now.driver_name, public._normalize_cuban_phone(v_now.driver_phone), v_now.driver_email, v_now.driver_license_number, v_now.driver_id_number)
         IS DISTINCT FROM (v_new.driver_name, v_new.driver_phone, v_new.driver_email, v_new.driver_license_number, v_new.driver_id_number) THEN
        RETURN pg_catalog.jsonb_build_object('error', 'reviewed');
      END IF;
      RETURN pg_catalog.jsonb_build_object('success', true, 'id', p_member_id);
    END IF;

    IF EXISTS (SELECT 1 FROM public.fleet_members m
                WHERE m.fleet_id = p_fleet_id AND m.id <> p_member_id AND m.status NOT IN ('rejected', 'inactive')
                  AND public._normalize_cuban_phone(m.driver_phone) = v_new.driver_phone) THEN
      -- It was answered, so it is over: a copy that arrives after TriciGo turned that driver down must not
      -- take their place. The other refusals cannot become possible later.
      UPDATE public.driver_fleets df SET last_change = p_change WHERE df.id = p_fleet_id;
      RETURN pg_catalog.jsonb_build_object('error', 'exists');
    END IF;
    -- What TriciGo reviewed cannot be edited (00600): a new invitation takes its place.
    DELETE FROM public.fleet_members m
     WHERE m.fleet_id = p_fleet_id AND m.id <> p_member_id AND m.status IN ('rejected', 'inactive')
       AND public._normalize_cuban_phone(m.driver_phone) = v_new.driver_phone;

    IF v_now.id IS NOT NULL THEN
      UPDATE public.fleet_members m
         SET driver_name = v_new.driver_name, driver_phone = v_new.driver_phone, driver_email = v_new.driver_email,
             driver_license_number = v_new.driver_license_number, driver_id_number = v_new.driver_id_number,
             -- The photo is of whom it was uploaded for.
             license_doc_path = CASE WHEN m.driver_name = v_new.driver_name
                                      AND public._normalize_cuban_phone(m.driver_phone) = v_new.driver_phone THEN m.license_doc_path END
       WHERE m.id = p_member_id;
    ELSE
      INSERT INTO public.fleet_members
        (id, fleet_id, driver_name, driver_phone, driver_email, driver_license_number, driver_id_number, status)
      VALUES (p_member_id, p_fleet_id, v_new.driver_name, v_new.driver_phone, v_new.driver_email,
              v_new.driver_license_number, v_new.driver_id_number, 'pending_review');
    END IF;

  ELSIF p_kind = 'license' THEN
    IF COALESCE(p_data ->> 'license_doc_path', '') = '' THEN
      RETURN pg_catalog.jsonb_build_object('error', 'invalid');
    END IF;
    UPDATE public.fleet_members m SET license_doc_path = p_data ->> 'license_doc_path'
     WHERE m.id = p_member_id AND m.fleet_id = p_fleet_id AND m.status = 'pending_review';
    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('error', CASE WHEN EXISTS (
        SELECT 1 FROM public.fleet_members m WHERE m.id = p_member_id AND m.fleet_id = p_fleet_id) THEN 'reviewed' ELSE 'gone' END);
    END IF;

  ELSIF p_kind = 'remove' THEN
    DELETE FROM public.fleet_members m WHERE m.id = p_member_id AND m.fleet_id = p_fleet_id;
    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('error', 'gone');
    END IF;

  ELSE
    RETURN pg_catalog.jsonb_build_object('error', 'invalid');
  END IF;

  -- Last, over what the triggers wrote.
  UPDATE public.driver_fleets df SET last_change = p_change WHERE df.id = p_fleet_id;
  RETURN pg_catalog.jsonb_build_object('success', true, 'id', p_member_id);
END;
$function$;

COMMENT ON FUNCTION public.change_fleet(uuid, uuid, uuid[], text, uuid, jsonb) IS
  '00885: a change of the owner of a fleet: details, invite, license or remove. p_change is the id of the change and p_seen the versions (driver_fleets.last_change) it may be written on. Answers success and id, or error: changed (with last_change), exists, reviewed, gone, forbidden, invalid.';

-- The driver's side: the body of 00676 with the block marked 00885.
DO $guard$
DECLARE v_md5 text := (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = 'public.leave_fleet(uuid)'::regprocedure);
BEGIN
  IF v_md5 NOT IN ('8753c20568f64cf919fb5e3286c2c8a1', '4c23e499ef8874a145e5ea32413426b7') THEN
    RAISE EXCEPTION '00885: unexpected body of leave_fleet (%). Start from the live one.', v_md5;
  END IF;
END
$guard$;
CREATE OR REPLACE FUNCTION public.leave_fleet(p_member_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me      uuid := auth.uid();
  v_fleet   uuid;
  v_driver  uuid;
  v_status  text;
  v_trusted text;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT fm.fleet_id, fm.driver_id, fm.status INTO v_fleet, v_driver, v_status
  FROM public.fleet_members fm
  WHERE fm.id = p_member_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  IF v_driver IS DISTINCT FROM v_me THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  -- 00885: already left. Leaving again, or a copy of that request that arrives late, does not take the
  -- driver out of a membership that came after it, and does not say that they left that one either.
  IF v_status = 'inactive' THEN
    RETURN CASE WHEN EXISTS (
      SELECT 1 FROM public.fleet_members fm
      WHERE fm.fleet_id = v_fleet AND fm.driver_id = v_me AND fm.status IN ('active', 'approved', 'pending_signup')
    ) THEN jsonb_build_object('error', 'not_active') ELSE jsonb_build_object('success', true) END;
  END IF;
  IF v_status NOT IN ('active', 'approved', 'pending_signup') THEN
    RETURN jsonb_build_object('error', 'not_active');
  END IF;

  v_trusted := current_setting('app.trusted_fleet_update', true);
  PERFORM set_config('app.trusted_fleet_update', '1', true);
  UPDATE public.fleet_members SET status = 'inactive'
  WHERE fleet_id = v_fleet AND driver_id = v_me AND status IN ('active', 'approved', 'pending_signup');
  PERFORM set_config('app.trusted_fleet_update', COALESCE(v_trusted, ''), true);

  RETURN jsonb_build_object('success', true);
END
$function$;

REVOKE ALL ON FUNCTION public.submit_fleet_request(uuid, uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.change_fleet(uuid, uuid, uuid[], text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_fleet_request(uuid, uuid, jsonb, jsonb, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.change_fleet(uuid, uuid, uuid[], text, uuid, jsonb) TO authenticated, service_role;

DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  IF pg_catalog.to_regprocedure('public.submit_corporate_client_request(uuid,text,text,text,text,time without time zone,time without time zone,jsonb)') IS NULL
     OR pg_catalog.to_regclass('public.corporate_request_receipts') IS NULL
     OR NOT pg_catalog.has_function_privilege('authenticated', 'public._normalize_cuban_phone(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00885: something it stands on is missing (00793, 00796 or _normalize_cuban_phone)';
  END IF;
  FOREACH v_fn IN ARRAY ARRAY['public.submit_fleet_request(uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure,
                              'public.change_fleet(uuid,uuid,uuid[],text,uuid,jsonb)'::regprocedure] LOOP
    IF pg_catalog.has_function_privilege('anon', v_fn, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00885: % must be for signed-in people only', v_fn;
    END IF;
    IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_fn) IS DISTINCT FROM (v_fn::text LIKE '%submit_fleet_request%') THEN
      RAISE EXCEPTION '00885: % has the wrong security', v_fn;
    END IF;
  END LOOP;
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = 'public.leave_fleet(uuid)'::regprocedure) <> '4c23e499ef8874a145e5ea32413426b7'
     OR pg_catalog.has_function_privilege('anon', 'public.leave_fleet(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00885: leave_fleet did not arrive as written';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_trigger t
       WHERE t.tgfoid = 'public.tg_fleet_written()'::regprocedure AND t.tgenabled = 'O') <> 3 THEN
    RAISE EXCEPTION '00885: the version of a fleet does not move with what is written directly';
  END IF;
END
$check$;

RESET lock_timeout;
