-- ============================================================
-- Migration 00812: a company request loses its contact data when it is approved or rejected (TG-251)
--
-- Why: 00796 keeps what the company wrote in the form (person in charge, sector, comments...) in
--   corporate_request_details, and nothing ever deleted it. Nobody reads it after the decision:
--   get_corporate_request_details only answers for a pending request. Eduardo decided on 2026-12-23
--   that it goes when the request is approved or rejected.
--
-- What, in the same transaction as the decision:
--   - approved: the form data is erased. The phone and the email of corporate_accounts stay: they
--     are the company's contact (invoice, "Mi empresa", the panel).
--   - rejected: the form data, the phone and the email are erased.
--   - What stays is the history: approved or rejected, when and by whom.
--   - A request is decided once, whoever writes: a rejected account stays rejected, and an approved
--     one is only suspended and reactivated, which erases nothing. The panel of before writes the
--     status by id alone, so a tab left open could approve a company that has no contact left, or
--     two people could decide at the same time. The second one is refused with DETAIL
--     corporate_request_decided and a text the old panel can show.
--   - Fleets (driver_fleets or is_fleet_owner) keep their contact, as before.
--   - A rejected company that applies again gets a new account (00793) and stores new data.
--
-- To erase the phone and the email of an approved company too, change ONE line: the constant
-- c_erase_contact_on of _close_corporate_request. The accounts already resolved then need a second
-- pass, and three texts need a word: the invoice, and "Mi empresa" in the app and on the web.
--
-- Accounts already resolved go through the same function below. Production, 2026-12-23: 16
-- accounts, all pending (4 companies, 12 fleets), and 0 rows in corporate_request_details.
--
-- Not reversible: what this erases only exists in the database backups until they expire.
-- Order: apply before merging the panel that reads the resolution. Rehearsal: supabase/tests/00812.
-- ============================================================
SET LOCAL lock_timeout = '2s';

-- get_corporate_request_details is replaced whole. Stop if the live body is neither the one of
-- 00796 (read in production on 2026-12-23) nor this file's own, on a second run.
DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), '')) INTO v_md5 FROM pg_catalog.pg_proc p
   WHERE p.oid = pg_catalog.to_regprocedure('public.get_corporate_request_details(uuid)');
  IF v_md5 IS NULL OR v_md5 NOT IN ('0a65b1e396a93c3b8b65ab12a795efde', 'ef8278cf6e53df8dfd4bfc453205d213') THEN
    RAISE EXCEPTION '00812: unexpected body of get_corporate_request_details (%). Start from the live one.', v_md5;
  END IF;
END
$guard$;

ALTER TABLE public.corporate_request_details
  ADD COLUMN IF NOT EXISTS resolution  text,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  -- No foreign key on purpose: the history outlives the account of whoever decided.
  ADD COLUMN IF NOT EXISTS resolved_by uuid,
  -- The decision erased the phone and the email. A blank contact alone does not say that.
  ADD COLUMN IF NOT EXISTS contact_erased boolean NOT NULL DEFAULT false;

COMMENT ON TABLE public.corporate_request_details IS
  '00796/00812: what a company wrote in its request, only while it is pending. Once resolved, only the decision, its time and its author.';

CREATE OR REPLACE FUNCTION public._close_corporate_request(
  p_account_id uuid, p_resolution text, p_resolved_at timestamptz, p_resolved_by uuid
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  -- 00812: the ONE line to change if an approved company must lose its phone and email too:
  -- ARRAY['rejected', 'approved'].
  c_erase_contact_on CONSTANT text[] := ARRAY['rejected'];
  v_fleet boolean;
  v_erase boolean;
BEGIN
  SELECT a.is_fleet_owner OR EXISTS (SELECT FROM public.driver_fleets f WHERE f.corporate_account_id = a.id)
    INTO STRICT v_fleet
    FROM public.corporate_accounts a WHERE a.id = p_account_id;

  -- Only the company form writes here, so a row is erased whatever the account became.
  IF v_fleet AND NOT EXISTS (SELECT FROM public.corporate_request_details d WHERE d.account_id = p_account_id) THEN
    RETURN;
  END IF;

  v_erase := NOT v_fleet AND p_resolution = ANY (c_erase_contact_on);
  INSERT INTO public.corporate_request_details AS d (account_id, resolution, resolved_at, resolved_by, contact_erased)
  VALUES (p_account_id, p_resolution, p_resolved_at, p_resolved_by, v_erase)
  ON CONFLICT (account_id) DO UPDATE
     SET contact_name = NULL, sector = NULL, employees_count_range = NULL, estimated_rides_per_month = NULL,
         preferred_payment = NULL, requires_invoice = NULL, comments = NULL,
         resolution = EXCLUDED.resolution, resolved_at = EXCLUDED.resolved_at, resolved_by = EXCLUDED.resolved_by,
         contact_erased = EXCLUDED.contact_erased
   WHERE d.resolution IS NULL;
  IF NOT FOUND THEN
    RETURN; -- resolved before: a reactivation is not the decision of the request
  END IF;

  IF v_erase THEN
    -- contact_phone is NOT NULL and the installed apps expect a text.
    UPDATE public.corporate_accounts SET contact_phone = '', contact_email = NULL WHERE id = p_account_id;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public._close_corporate_request(uuid, text, timestamptz, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- AFTER, so it sees the status that was stored: trg_corporate_accounts_protect_admin_fields puts
-- back the one a client is not allowed to write, without an error. Of two decisions at the same time
-- the second waits for the row, and then finds here what the first one left.
CREATE OR REPLACE FUNCTION public.tg_corporate_accounts_close_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_first text;
BEGIN
  SELECT d.resolution INTO v_first FROM public.corporate_request_details d WHERE d.account_id = NEW.id;
  -- Without a private row (a fleet, or the company of a deleted account), the account says it.
  v_first := COALESCE(v_first, CASE
    WHEN OLD.status = 'rejected' THEN 'rejected'
    WHEN OLD.status = 'approved' OR (OLD.status = 'suspended' AND OLD.approved_at IS NOT NULL) THEN 'approved' END);

  IF v_first = 'rejected' OR (v_first = 'approved' AND NEW.status NOT IN ('approved', 'suspended')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'corporate_request_decided',
      MESSAGE = 'Esta solicitud ya se resolvió. Recarga la página para ver la decisión.';
  END IF;

  IF NEW.status IN ('approved', 'rejected') THEN
    PERFORM public._close_corporate_request(NEW.id, NEW.status, pg_catalog.now(), auth.uid());
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_corporate_accounts_close_request() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER corporate_accounts_close_request
AFTER UPDATE ON public.corporate_accounts
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.tg_corporate_accounts_close_request();

-- Pending: the form data, as in 00796, and that deciding erases it (the panel promises nothing
-- without erased_on_decision). Resolved: the decision, never the data.
CREATE OR REPLACE FUNCTION public.get_corporate_request_details(p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Acceso denegado.';
  END IF;
  RETURN (
    SELECT CASE
      WHEN d.resolution IS NOT NULL THEN pg_catalog.jsonb_build_object(
        'resolution', d.resolution, 'resolved_at', d.resolved_at,
        'resolved_by_name', NULLIF(pg_catalog.btrim(u.full_name), ''),
        'contact_erased', d.contact_erased)
      WHEN a.status = 'pending' THEN '{"erased_on_decision": true}'::jsonb
        || CASE WHEN d.account_id IS NULL THEN '{}'::jsonb ELSE pg_catalog.jsonb_build_object(
        'contact_name', d.contact_name, 'sector', d.sector,
        'employees_count_range', d.employees_count_range,
        'estimated_rides_per_month', d.estimated_rides_per_month,
        'preferred_payment', d.preferred_payment, 'requires_invoice', d.requires_invoice,
        'comments', d.comments) END
      END
    FROM public.corporate_accounts a
    LEFT JOIN public.corporate_request_details d ON d.account_id = a.id
    LEFT JOIN public.users u ON u.id = d.resolved_by
    WHERE a.id = p_account_id AND a.is_fleet_owner IS FALSE
      AND NOT EXISTS (SELECT FROM public.driver_fleets f WHERE f.corporate_account_id = a.id)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_corporate_request_details(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_corporate_request_details(uuid) TO authenticated;

-- The accounts resolved before this migration. A suspended one was approved first. The time and the
-- author come from the panel's own log when it has them.
DO $backfill$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT a.id, x.resolution, l.admin_id,
           COALESCE(l.created_at, CASE WHEN x.resolution = 'approved' THEN a.approved_at END, a.updated_at) AS resolved_at
      FROM public.corporate_accounts a
      CROSS JOIN LATERAL (SELECT CASE WHEN a.status = 'suspended' AND a.approved_at IS NOT NULL THEN 'approved'
                                      ELSE a.status END AS resolution) x
      LEFT JOIN LATERAL (
        SELECT aa.admin_id, aa.created_at FROM public.admin_actions aa
         WHERE aa.target_type = 'corporate_account' AND aa.target_id = a.id::text
           AND aa.action = CASE x.resolution WHEN 'approved' THEN 'approve_corporate' ELSE 'reject_corporate' END
         ORDER BY aa.created_at LIMIT 1) l ON true
     WHERE x.resolution IN ('approved', 'rejected')
     ORDER BY a.id
  LOOP
    PERFORM public._close_corporate_request(r.id, r.resolution, r.resolved_at, r.admin_id);
  END LOOP;
END
$backfill$;

-- A resolved row can never hold form data again, whoever writes it.
DO $constraint$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_constraint
                  WHERE conrelid = 'public.corporate_request_details'::regclass
                    AND conname = 'corporate_request_details_resolved_is_empty') THEN
    ALTER TABLE public.corporate_request_details
      ADD CONSTRAINT corporate_request_details_resolved_is_empty CHECK (
        (resolution IS NULL AND resolved_at IS NULL AND resolved_by IS NULL AND NOT contact_erased)
        OR (resolution IS NOT NULL AND resolution IN ('approved', 'rejected') AND resolved_at IS NOT NULL
            AND pg_catalog.num_nonnulls(contact_name, sector, employees_count_range, estimated_rides_per_month,
                                        preferred_payment, requires_invoice, comments) = 0));
  END IF;
END
$constraint$;

DO $check$
DECLARE v_n integer; v_md5 text;
BEGIN
  SELECT pg_catalog.md5(pg_catalog.replace(prosrc, pg_catalog.chr(13), '')) INTO v_md5 FROM pg_catalog.pg_proc
   WHERE oid = 'public.get_corporate_request_details(uuid)'::regprocedure;
  IF v_md5 <> 'ef8278cf6e53df8dfd4bfc453205d213' THEN
    RAISE EXCEPTION '00812: get_corporate_request_details did not arrive as written (%)', v_md5;
  END IF;

  SELECT count(*) INTO v_n FROM public.corporate_accounts a
    LEFT JOIN public.corporate_request_details d ON d.account_id = a.id
   WHERE (a.status IN ('approved', 'rejected') OR (a.status = 'suspended' AND a.approved_at IS NOT NULL))
     AND NOT a.is_fleet_owner
     AND NOT EXISTS (SELECT FROM public.driver_fleets f WHERE f.corporate_account_id = a.id)
     AND d.resolution IS NULL;
  IF v_n <> 0 THEN
    RAISE EXCEPTION '00812: % resolved companies were not closed', v_n;
  END IF;

  IF NOT EXISTS (SELECT FROM pg_catalog.pg_trigger
                  WHERE tgrelid = 'public.corporate_accounts'::regclass
                    AND tgname = 'corporate_accounts_close_request' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00812: the trigger is missing or disabled';
  END IF;

  IF EXISTS (SELECT FROM pg_catalog.unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r(role)
              WHERE pg_catalog.has_function_privilege(r.role, 'public._close_corporate_request(uuid,text,timestamptz,uuid)', 'EXECUTE')
                 OR pg_catalog.has_function_privilege(r.role, 'public.tg_corporate_accounts_close_request()', 'EXECUTE'))
     OR pg_catalog.has_function_privilege('anon', 'public.get_corporate_request_details(uuid)', 'EXECUTE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.corporate_request_details', 'SELECT') THEN
    RAISE EXCEPTION '00812: a client can reach the private request';
  END IF;
END
$check$;
