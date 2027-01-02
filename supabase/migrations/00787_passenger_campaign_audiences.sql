-- 00787_passenger_campaign_audiences.sql
--
-- A passenger campaign never reaches someone who signed up to drive (TG-142, part A).
--
-- _campaign_segment_user_ids (00707, patched by 00777 for test accounts) picks passengers by
-- users.role = 'customer'. Signing up to drive creates a driver_profiles row and leaves the role at
-- 'customer' until an admin approves the profile (00227), and a rejected or suspended profile can
-- keep it too. So every passenger segment (all, new_users, power_users, inactive, by_city,
-- never_rode, missed_ride, lapsed) included driver applicants, and the power_users branch did not
-- even look at the role: a staff account with more than 10 requests was a "passenger".
--
-- Decisions A1 and A2 (Eduardo, 2026-12-18), plan
-- docs/superpowers/plans/2026-12-18-TG-142-passenger-campaign-audiences.md:
--   A1  a passenger is an active account with role 'customer' and NO driver_profiles row, in any
--       status (pending_verification, under_review, approved, rejected, suspended).
--   A2  test accounts stay out (00777 already filters them in every branch; repeated here) and the
--       two reserved system accounts (00674: ...0001 platform, ...0099 deleted-account owner) too.
--   The driver branches do not change: the filter runs only when p_audience = 'customer'.
--
-- How: one in-place patch over the live body (md5 0214761cc6e7b38c8f5bcb66c8ee97e7, the one 00777
-- left, applied in production on 2026-12-18). The segment branches stay byte for byte; the final
-- RETURN is preceded by one filter over the candidate array, before any paging or counting, so the
-- Segments page, its CSV, the campaign confirmation and send-campaign (campaign_recipient_ids) all
-- get the same set. Candidate order is kept (WITH ORDINALITY). No table, column, view, row or grant
-- changes; the helper stays owner-only, and the three wrappers keep their gates (asserted).
--
-- Rehearsal: supabase/tests/00787/run.sh (none: RED; with this file: GREEN).

-- 1. Guard and patch ------------------------------------------------------------------------
DO $patch$
DECLARE
  c_sig constant text := 'public._campaign_segment_user_ids(text,text,uuid)';
  c_old constant text := '0214761cc6e7b38c8f5bcb66c8ee97e7';  -- 00777 body (prod, 2026-12-18)
  c_new constant text := '821c7d4b5e460fe11b1f3b81e35789cb';  -- this migration's body
  c_target constant text := E'  RETURN COALESCE(v_ids, ''{}''::uuid[]);\nEND;';
  c_repl constant text := E'  -- 00787 (TG-142, A1 and A2): a passenger is an active customer account with no driver\n'
    || E'  -- profile in any status, not a test account and not a reserved system account. Filtered\n'
    || E'  -- before any paging or counting; candidate order kept. Driver audiences are unchanged.\n'
    || E'  IF v_audience = ''customer'' THEN\n'
    || E'    SELECT array_agg(c.id ORDER BY c.ord) INTO v_ids\n'
    || E'      FROM unnest(v_ids) WITH ORDINALITY AS c(id, ord)\n'
    || E'      JOIN public.users u ON u.id = c.id\n'
    || E'     WHERE u.role::text = ''customer'' AND u.is_active AND NOT COALESCE(u.is_test, false)\n'
    || E'       AND c.id NOT IN (''00000000-0000-0000-0000-000000000001''::uuid,\n'
    || E'                        ''00000000-0000-0000-0000-000000000099''::uuid)\n'
    || E'       AND NOT EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.user_id = c.id);\n'
    || E'  END IF;\n\n'
    || E'  RETURN COALESCE(v_ids, ''{}''::uuid[]);\nEND;';
  v_oid oid := to_regprocedure(c_sig);
  v_md5 text;
  v_def text;
  v_n int;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00787: % does not exist', c_sig;
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  -- Already this migration's body: re-application changes nothing.
  IF v_md5 = c_new THEN
    RETURN;
  END IF;
  IF v_md5 <> c_old THEN
    RAISE EXCEPTION '00787: % has an unknown body (md5 %); expected the 00777 one (%). Start again from the live body.',
      c_sig, v_md5, c_old;
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  v_n := (length(v_def) - length(replace(v_def, c_target, ''))) / length(c_target);
  IF v_n <> 1 THEN
    RAISE EXCEPTION '00787: % has % occurrences of the final RETURN, expected 1', c_sig, v_n;
  END IF;
  EXECUTE replace(v_def, c_target, c_repl);
END
$patch$;

-- 2. Privileges (unchanged: restated so a fresh database ends the same) --------------------
REVOKE ALL ON FUNCTION public._campaign_segment_user_ids(text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Asserts ---------------------------------------------------------------------------------
DO $assert$
DECLARE
  v_fn constant regprocedure := 'public._campaign_segment_user_ids(text, text, uuid)'::regprocedure;
  v_src text;
  v_ok boolean;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_fn;
  IF md5(v_src) IS DISTINCT FROM '821c7d4b5e460fe11b1f3b81e35789cb' THEN
    RAISE EXCEPTION '00787: _campaign_segment_user_ids ended with md5 %', md5(v_src);
  END IF;
  SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']
         AND pg_get_userbyid(p.proowner) = 'postgres'
         AND pg_get_function_result(p.oid) = 'uuid[]'
    INTO v_ok FROM pg_proc p WHERE p.oid = v_fn;
  IF NOT v_ok THEN
    RAISE EXCEPTION '00787: _campaign_segment_user_ids lost SECURITY DEFINER, STABLE, its empty search_path, its owner or its result type';
  END IF;

  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn, 'EXECUTE')
     OR has_function_privilege('anon', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_segment_counts()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_segment_counts()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_segment_users(text, uuid, integer, integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_segment_users(text, uuid, integer, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_campaign_audience_count(text, text, uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_campaign_audience_count(text, text, uuid)', 'EXECUTE')
  THEN
    RAISE EXCEPTION '00787: campaign segment function privileges are not the expected ones';
  END IF;
END
$assert$;
