-- 00822: a rejected applicant reads why (TG-3, decision of Eduardo of 2026-12-12).
--
-- The panel asks for the reason of every rejection and keeps it in admin_actions. It never reached the
-- driver: send_driver_status_email sent an empty one, and the "Solicitud rechazada" screen of the driver
-- app looks for it in admin_actions, which only admins can read. On 2026-12-24 there were 18 rejected
-- applicants and none of them could see their reason.
--
--   ops_set_driver_status           leaves the reason in app.driver_rejection_reason, for this
--                                   transaction only, around the UPDATE that rejects.
--   send_driver_status_email        puts it in the e-mail. A rejection written any other way has no
--                                   reason, and the e-mail keeps the text it has without one.
--   get_my_driver_rejection_reason  new: the reason of the last rejection of the caller's own
--                                   application, while it is rejected. Nothing about who decided it.
--
-- A client cannot set app.* through PostgREST, and what this one carries is only the text of an e-mail
-- to the applicant.
--
-- The two functions are patched in place, from the live body, and only when it is the one this
-- migration knows (md5). Each line break of a text is chr(10), so a copy of this file with Windows line
-- ends patches the same text. It depends on no other pending migration. Apply it right before the merge:
-- from that moment the reason is e-mailed, and the panel that tells the operator "El conductor lee este
-- motivo" comes with the merge. The reasons already written were read on 2026-12-24: no internal note.
--
-- Rehearsal: supabase/tests/00822/run.sh.

CREATE OR REPLACE FUNCTION pg_temp.replace_once(p_src text, p_old text, p_new text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_count int := (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old);
BEGIN
  IF v_count <> 1 THEN
    RAISE EXCEPTION '00822: expected one % in the body, found %', p_old, v_count;
  END IF;
  RETURN replace(p_src, p_old, p_new);
END
$f$;

DO $mig$
DECLARE
  f     record;
  v_md5 text;
BEGIN
  FOR f IN
    SELECT * FROM (VALUES
      ('ops_set_driver_status', 'public.ops_set_driver_status(uuid,text,text,text)',
       '13154cbfcbcd4e63000d19aec08f07f1', '5bfd70165cdedf740943058f64485751',
       '    UPDATE public.driver_profiles SET status = ''rejected'' WHERE id = v_dp.id;' || chr(10),
       '    -- 00822: the applicant reads the reason. send_driver_status_email takes it from here.' || chr(10) ||
       '    PERFORM set_config(''app.driver_rejection_reason'', v_reason, true);' || chr(10) ||
       '    UPDATE public.driver_profiles SET status = ''rejected'' WHERE id = v_dp.id;' || chr(10) ||
       '    PERFORM set_config(''app.driver_rejection_reason'', '''', true);' || chr(10)),
      ('send_driver_status_email', 'public.send_driver_status_email()',
       'cfd1cc1982fbf255c3d862dfc020e0da', 'cb09d497334fab741f45cae1a3f1bac4',
       '    v_reason := '''';' || chr(10),
       '    -- 00822: set by ops_set_driver_status around its UPDATE; empty for any other rejection.' || chr(10) ||
       '    v_reason := COALESCE(current_setting(''app.driver_rejection_reason'', true), '''');' || chr(10))
    ) AS b(name, sig, old_md5, new_md5, old_text, new_text)
  LOOP
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = f.sig::regprocedure;
    IF v_md5 = f.new_md5 THEN
      CONTINUE;
    END IF;
    IF v_md5 <> f.old_md5 THEN
      RAISE EXCEPTION '00822: % has an unknown body (md5 %)', f.name, v_md5;
    END IF;
    EXECUTE pg_temp.replace_once(pg_get_functiondef(f.sig::regprocedure), f.old_text, f.new_text);
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = f.sig::regprocedure;
    IF v_md5 IS DISTINCT FROM f.new_md5 THEN
      RAISE EXCEPTION '00822: % ended with md5 %, expected %', f.name, v_md5, f.new_md5;
    END IF;
  END LOOP;
END
$mig$;

CREATE OR REPLACE FUNCTION public.get_my_driver_rejection_reason()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT a.reason
    FROM public.driver_profiles dp
    JOIN public.admin_actions a
      ON a.target_id = dp.id::text AND a.target_type = 'driver_profile' AND a.action = 'reject_driver'
   WHERE dp.user_id = auth.uid() AND dp.status = 'rejected'
   ORDER BY a.created_at DESC
   LIMIT 1
$f$;

COMMENT ON FUNCTION public.get_my_driver_rejection_reason() IS
  '00822: why the caller''s own driver application was rejected (the reason of its last reject_driver in admin_actions), while it is rejected. NULL for anyone else. A rejection written outside ops_set_driver_status leaves no reason: this one still gives the previous.';

-- Pasted from Windows, the SQL Editor puts carriage returns inside the new body: write it again without them.
DO $crlf$
DECLARE
  v_def text := pg_get_functiondef('public.get_my_driver_rejection_reason()'::regprocedure);
BEGIN
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

REVOKE ALL ON FUNCTION public.get_my_driver_rejection_reason() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_driver_rejection_reason() TO authenticated, service_role;

-- What the migration promises: only a signed-in person asks, and the two patched functions keep the
-- permissions they had.
DO $check$
BEGIN
  IF has_function_privilege('anon', 'public.get_my_driver_rejection_reason()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_my_driver_rejection_reason()', 'EXECUTE') THEN
    RAISE EXCEPTION '00822: get_my_driver_rejection_reason must be for signed-in people only';
  END IF;
  IF has_function_privilege('authenticated', 'public.send_driver_status_email()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.ops_set_driver_status(uuid,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00822: a patched function is open to a role that could not run it';
  END IF;
END
$check$;
