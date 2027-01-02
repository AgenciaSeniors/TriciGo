-- ============================================================
-- 00885 — a fleet request, and the invitation of a driver, are saved whole or not at all (TG-18)
--
-- WHY
--   An app and the web saved a request for a fleet in three calls: the company, the fleet and its drivers.
--   A try that stopped half way, or whose answer was lost, left a part, and the next one had to guess from
--   the rows which part. Three rounds of the cross-review of PR #2229 found a guess that was wrong. The
--   last one: a request counted as sent when its fleet had drivers, so a form left open in another tab
--   wrote over a fleet whose owner had already taken its drivers out. Inviting a rejected driver again had
--   the same shape: a delete and an insert.
--
-- WHAT
--   submit_fleet_request   the company, the fleet and its drivers in one transaction, known by the id of
--                          the request (the receipts of 00793).
--   invite_fleet_driver    a driver for a fleet that was already sent: takes the rejected invitation of
--                          that number out and saves the new one.
--
-- RULES
--   * One id is one request, for ever. What arrived is never written again, whatever its fleet has now:
--     the same request answers 'sent', one with other data 'sent_before' (the owner corrects it in the
--     fleet), and one that is over, because TriciGo rejected the company or it is gone, 'over': the form
--     then asks with a new id. Nothing is written in the three cases.
--   * A person has one fleet at a time, as the screens say: with one that was not rejected, a request with
--     another id (the phone and the browser) also answers 'sent_before'. Their requests go one at a time.
--   * The receipt compares the whole request, drivers included, and keeps only a digest of it.
--   * The invitation is known by an id the form chooses. Sent again, also with another name or number, it
--     is the same invitation while nobody reviewed it, and it says what the form says now. So a form can
--     always be corrected and sent again, whatever happened to the answer before.
--   * submit_fleet_request is SECURITY DEFINER because no client can touch the receipts. It writes only on
--     the company it has just registered for auth.uid(). invite_fleet_driver is SECURITY INVOKER: it does
--     nothing the owner cannot do with the policies of fleet_members.
--   * The triggers are the ones of any owner: an invitation starts in review (00600), and nobody is told
--     anything until TriciGo approves it (00676).
--
-- The direct writes of the installed apps stay as they are: their policies do not change.
-- The licence photo goes up afterwards, as before (storage-upload).
-- ORDER: before the site and the apps that call it. Without it they save nothing and say so.
-- IDEMPOTENT: CREATE OR REPLACE, REVOKE and GRANT. Creates no table and takes no lock on one.
-- ROLLBACK: drop the two functions. The receipts stay.
-- Rehearsal: supabase/tests/00885/run.sh
-- ============================================================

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

CREATE OR REPLACE FUNCTION public.invite_fleet_driver(p_fleet_id uuid, p_member_id uuid, p_driver jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path = ''
AS $function$
DECLARE
  v_new   public.fleet_members;
  v_now   public.fleet_members;
BEGIN
  IF p_member_id IS NULL OR pg_catalog.jsonb_typeof(p_driver) IS DISTINCT FROM 'object'
     OR COALESCE(pg_catalog.btrim(p_driver ->> 'driver_name'), '') = ''
     OR COALESCE(pg_catalog.btrim(p_driver ->> 'driver_phone'), '') = '' THEN
    RETURN pg_catalog.jsonb_build_object('error', 'invalid');
  END IF;
  v_new := pg_catalog.jsonb_populate_record(NULL::public.fleet_members, p_driver);
  v_new.driver_phone := public._normalize_cuban_phone(v_new.driver_phone);

  -- Only the owner, as the policies say, and not an admin looking at somebody else's fleet. Two
  -- invitations for one fleet go one after the other.
  PERFORM 1 FROM public.driver_fleets df
    JOIN public.corporate_accounts ca ON ca.id = df.corporate_account_id
   WHERE df.id = p_fleet_id AND ca.created_by = auth.uid()
     FOR NO KEY UPDATE OF df;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('error', 'forbidden');
  END IF;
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
  RETURN pg_catalog.jsonb_build_object('success', true, 'id', p_member_id);
END;
$function$;

COMMENT ON FUNCTION public.invite_fleet_driver(uuid, uuid, jsonb) IS
  '00885: the owner of a fleet invites a driver, or corrects an invitation nobody reviewed yet. p_member_id is chosen by the form: the same one is the same invitation. Answers success and id, or error: exists, reviewed, forbidden, invalid.';

REVOKE ALL ON FUNCTION public.submit_fleet_request(uuid, uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invite_fleet_driver(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_fleet_request(uuid, uuid, jsonb, jsonb, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.invite_fleet_driver(uuid, uuid, jsonb) TO authenticated, service_role;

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
                              'public.invite_fleet_driver(uuid,uuid,jsonb)'::regprocedure] LOOP
    IF pg_catalog.has_function_privilege('anon', v_fn, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00885: % must be for signed-in people only', v_fn;
    END IF;
    IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = v_fn) IS DISTINCT FROM (v_fn::text LIKE '%submit_fleet_request%') THEN
      RAISE EXCEPTION '00885: % has the wrong security', v_fn;
    END IF;
  END LOOP;
END
$check$;
