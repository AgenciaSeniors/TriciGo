-- ============================================================
-- 00738: what support's actions leave behind (TG-139)
--
--   cleanup_orphan_searching_rides (patched)  pg_cron, every minute. It canceled a ride support was
--       working on when the rider's app stopped watching the search (the rider left it to write to
--       support on WhatsApp): 00628 kept only a ride whose rider tapped "Pedir ayuda". A ride also
--       stays while its support owner opened it in the last support_help_keepalive_s (30 min), or
--       while an offer support sent is still running. An owner the server picked who never opened
--       the ride does not count: after a minute every waiting ride has one.
--   admin_ride_assist_context (patched)  each offer gains last_sent_at. Sending an offer again
--       re-arms the same ride_offers row, whose offered_at stays at the first time; support's sends
--       are in admin_actions. One that only extended a running offer is not a send.
--   ops_account_history (new)  who blocked, unblocked, suspended, approved or rejected an account,
--       when and why, for the user and driver pages. admin_actions is readable by admins only, and
--       operators take these actions too (00672, 00673): this returns only these rows, of one account.
--
-- The two bodies are replaced only from their known md5. No DROP, DELETE or TRUNCATE.
-- Re-applying the file changes nothing.
-- Rehearsal: supabase/tests/00738/run.sh
-- ============================================================

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.m00738_patch(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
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
    RAISE EXCEPTION '00738: % has an unknown body (md5 %)', p_fn, v_md5;
  END IF;
  SELECT pg_get_functiondef(p_fn) INTO v_def;
  IF (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION '00738: % does not have the text exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, p_old, p_new);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00738: the patched % has md5 %', p_fn, v_md5;
  END IF;
END
$function$;

-- ── A. The search cleanup ───────────────────────────────────
-- support_offer_ttl_s is how long admin_offer_ride_to_driver (00628) gives an offer: a pending offer
-- the dispatch re-armed after support's ran out does not keep the ride.
SELECT pg_temp.m00738_patch('public.cleanup_orphan_searching_rides()', '51caf5f365f46c036046f80992d9f5e9', 'bed6fb24039abad4880f0ca9826caaba',
  E'make_interval(secs => public.get_platform_config_numeric(''support_help_keepalive_s'', 1800)));\n',
  E'make_interval(secs => public.get_platform_config_numeric(''support_help_keepalive_s'', 1800)))\n'
  || E'    -- 00738: nor one its support owner opened, or with an offer of support''s still running.\n'
  || E'    AND NOT EXISTS (\n'
  || E'      SELECT 1 FROM public.ride_assist ra\n'
  || E'      WHERE ra.ride_id = rides.id AND ra.owner_id IS NOT NULL\n'
  || E'        AND ra.owner_opened_at > now() - make_interval(secs => public.get_platform_config_numeric(''support_help_keepalive_s'', 1800)))\n'
  || E'    AND NOT EXISTS (\n'
  || E'      SELECT 1 FROM public.admin_actions a\n'
  || E'      JOIN public.ride_offers o ON o.ride_id = rides.id AND o.driver_profile_id::text = a.new_values ->> ''driver_profile_id''\n'
  || E'      WHERE a.action = ''support_offer_ride'' AND a.target_id = rides.id::text\n'
  || E'        AND a.created_at > now() - make_interval(secs => GREATEST(30, public.get_platform_config_numeric(''support_offer_ttl_s'', 120)))\n'
  || E'        AND o.status = ''pending'' AND o.expires_at > now());\n');

-- ── B. The assist page's offers ─────────────────────────────
SELECT pg_temp.m00738_patch('public.admin_ride_assist_context(uuid)', '59ad143a337182294365ab138a2790d5', '07ab8b825a75a5630efbc453430f72e8',
  E'''offered_at'', o.offered_at, ''expires_at''',
  E'''offered_at'', o.offered_at,\n'
  || E'               -- 00738: the last time support sent it (a resend keeps offered_at).\n'
  || E'               ''last_sent_at'', GREATEST(o.offered_at, (\n'
  || E'                 SELECT max(a.created_at) FROM public.admin_actions a\n'
  || E'                 WHERE a.target_id = v_ride.id::text AND a.action = ''support_offer_ride''\n'
  || E'                   AND a.new_values ->> ''driver_profile_id'' = o.driver_profile_id::text\n'
  || E'                   AND a.new_values ->> ''mode'' IS DISTINCT FROM ''extended'')),\n'
  || E'               ''expires_at''');

-- ── C. The history of an account ────────────────────────────
CREATE INDEX IF NOT EXISTS admin_actions_target_id_created_at_idx
  ON public.admin_actions (target_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.ops_account_history(p_user_id uuid)
 RETURNS TABLE (action text, reason text, created_at timestamptz, actor_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_ops_staff() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT a.action::text, a.reason::text, a.created_at, NULLIF(btrim(u.full_name), '')::text
  FROM public.admin_actions a
  LEFT JOIN public.users u ON u.id = a.admin_id
  WHERE (a.target_id = p_user_id::text AND a.action IN ('block_user', 'unblock_user'))
     OR (a.target_id IN (SELECT dp.id::text FROM public.driver_profiles dp WHERE dp.user_id = p_user_id)
         AND a.action IN ('suspend_driver', 'approve_driver', 'reject_driver', 'auto_approve_driver'))
  ORDER BY a.created_at DESC
  LIMIT 50;
END
$function$;
REVOKE ALL ON FUNCTION public.ops_account_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_account_history(uuid) TO authenticated, service_role;

-- Pasted from Windows, the SQL Editor puts carriage returns inside the new body.
DO $crlf$
DECLARE
  v_def text := pg_get_functiondef('public.ops_account_history(uuid)'::regprocedure);
BEGIN
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

-- ── Checks ──────────────────────────────────────────────────
DO $check$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN
    SELECT p.oid::regprocedure AS fn, p.prosecdef, p.proconfig, position(chr(13) IN p.prosrc) > 0 AS has_cr
    FROM pg_proc p WHERE p.oid IN ('public.cleanup_orphan_searching_rides()'::regprocedure,
      'public.admin_ride_assist_context(uuid)'::regprocedure, 'public.ops_account_history(uuid)'::regprocedure)
  LOOP
    IF NOT v_row.prosecdef OR v_row.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] OR v_row.has_cr THEN
      RAISE EXCEPTION '00738 check: % lost SECURITY DEFINER or its search_path, or has carriage returns', v_row.fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.ops_account_history(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.ops_account_history(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.cleanup_orphan_searching_rides()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.cleanup_orphan_searching_rides()', 'EXECUTE') THEN
    RAISE EXCEPTION '00738 check: wrong grants';
  END IF;
END
$check$;

RESET lock_timeout;
