-- 00772: include the passenger tip in automatic and requested receipt e-mail data (TG-159).
-- final_fare remains the fare without the tip. The template adds tip_amount to the charged
-- total, matching the passenger PDF, and shows the tip separately. Older templates ignore the
-- new field; the new template treats missing tips as zero, so either deployment order works.
--
-- Patch only the exact live text, guarded by prosrc md5, following 00635/00678. Preserve the
-- signature, SECURITY DEFINER, search_path and ACLs (the manual builder is service_role only).
-- A second run recognizes the patched md5 and does nothing. No DROP and no DELETE.
-- Body md5 before -> after:
-- send_ride_receipt_email(): 41ecd20713dc554384c356291012c478 -> cfdeaa66d9249aa3f899bc51707713c7
-- _ride_receipt_email_data(uuid): e4206e8de702926198bb163ba4879398 -> bb723d09167bf15c7fd89c324d88f1b9
-- Rehearsal: supabase/tests/00772/run.sh (applies this migration twice).

CREATE OR REPLACE FUNCTION pg_temp.m00772_patch(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                               p_old text, p_new text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_md5 text;
  v_def text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00772: % has an unknown body (md5 %)', p_fn, coalesce(v_md5, 'none');
  END IF;
  SELECT pg_get_functiondef(p_fn) INTO v_def;
  IF (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION '00772: % does not have the expected text exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, p_old, p_new);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00772: % came out with md5 %, expected %', p_fn, v_md5, p_new_md5;
  END IF;
END
$function$;

DO $patch$
BEGIN
  PERFORM pg_temp.m00772_patch('public.send_ride_receipt_email()',
    '41ecd20713dc554384c356291012c478', 'cfdeaa66d9249aa3f899bc51707713c7',
    '      ''estimated_fare'',    NEW.estimated_fare_cup',
    '      ''tip_amount'',        COALESCE(NEW.tip_amount, 0),' || chr(10) ||
    '      ''estimated_fare'',    NEW.estimated_fare_cup');
  PERFORM pg_temp.m00772_patch('public._ride_receipt_email_data(uuid)',
    'e4206e8de702926198bb163ba4879398', 'bb723d09167bf15c7fd89c324d88f1b9',
    '    ''estimated_fare'',    r.estimated_fare_cup',
    '    ''tip_amount'',        COALESCE(r.tip_amount, 0),' || chr(10) ||
    '    ''estimated_fare'',    r.estimated_fare_cup');
END
$patch$;

DO $check$
DECLARE
  v_fn regprocedure;
  v_src text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.send_ride_receipt_email()'::regprocedure,
                              'public._ride_receipt_email_data(uuid)'::regprocedure] LOOP
    SELECT prosrc INTO v_src FROM pg_proc WHERE oid = v_fn;
    IF v_src IS NULL OR position('''tip_amount''' IN v_src) = 0 THEN
      RAISE EXCEPTION '00772: % does not contain tip_amount (md5 %)', v_fn, coalesce(md5(v_src), 'none');
    END IF;
  END LOOP;
END
$check$;
