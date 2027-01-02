-- 00707_campaign_segments_never_rode_missed_lapsed.sql
--
-- Three passenger segments for campaigns, and the Segments page read from the server.
--
-- Marketing asked (2026-11-27) to message three groups without handing phone lists to the operators:
--   never_rode   people who never asked for a ride (1,836 real passengers that day),
--   missed_ride  the passengers of the /missed-rides list: a request canceled with no driver
--                after waiting support_alert_after_s, and no ride taken after it (85; the list
--                also shows 6 drivers, and a passenger campaign never reaches drivers),
--   lapsed       people who rode at least once (a completed or disputed ride) and asked for
--                nothing in 30 days (8).
-- Campaigns (00649) already send push and e-mail per segment; it lacked these groups. The existing
-- "inactive" segment (1,902) is mostly people who never asked for a ride, so a "come back" message
-- there reaches people who never rode.
--
-- The Segments page built its lists in the browser from users and panel_rides with no paging, so
-- every read stopped at PostgREST's 1000 rows (there are ~1,980 passengers), and its CSV export
-- wrote only the 20 rows on screen. It now reads admin_segment_counts and admin_segment_users,
-- which use the same function as the campaigns: what the page shows is who a passenger campaign of
-- that segment reaches.
--
-- 1. campaigns_segment_type_chk accepts the three new values.
-- 2. _campaign_segment_user_ids(segment, audience, city): the five 00649 branches, copied from the
--    live campaign_recipient_ids, plus the three new ones (passengers only; is_test excluded).
-- 3. campaign_recipient_ids reads the campaign and calls it. Refuses a body it does not know.
-- 4. admin_segment_counts() and admin_segment_users(...): admin or marketing, or 42501. The e-mail
--    a row carries is only a proven one (mailable_user_emails, 00635): the CSV goes to outside
--    mailers, and a mistyped address belongs to a stranger.
-- 5. Carriage returns pasted into a function body (SQL Editor on Windows) are removed.
-- 6. Asserts.
--
-- Rehearsal: supabase/tests/00707/run.sh. Plan: docs/superpowers/plans/2026-11-27-marketing-segments.md.

-- 0. Guard ---------------------------------------------------------------------------------
-- campaign_recipient_ids must still be the 00649 body (md5 0f037a10a8d65df81887bbb123e0a0ab, as in prod on 2026-11-27)
-- or this migration's own. Anything else means someone changed it since: start from that body.
DO $guard$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5
    FROM pg_proc p WHERE p.oid = to_regprocedure('public.campaign_recipient_ids(uuid)');
  IF v_md5 IS NULL OR v_md5 NOT IN ('0f037a10a8d65df81887bbb123e0a0ab', 'c52ed1a40b565b8a8c7b3fc5f436236f') THEN
    RAISE EXCEPTION '00707: public.campaign_recipient_ids(uuid) is not the 00649 body nor the 00707 one (md5 %). Start from the live body.', v_md5;
  END IF;
END
$guard$;

-- 1. CHECK ---------------------------------------------------------------------------------
ALTER TABLE public.campaigns DROP CONSTRAINT IF EXISTS campaigns_segment_type_chk;
ALTER TABLE public.campaigns ADD CONSTRAINT campaigns_segment_type_chk
  CHECK (segment_type IN ('all', 'new_users', 'power_users', 'inactive', 'by_city',
                          'never_rode', 'missed_ride', 'lapsed'));

-- 2. Who is in a segment -------------------------------------------------------------------
-- An array, not a set: PostgREST caps a set at 1000 rows (00649). The first five branches are the
-- 00649 ones, byte for byte (no is_test filter, as before). The three new ones are for passengers
-- only: with the driver audience they reach nobody.
CREATE OR REPLACE FUNCTION public._campaign_segment_user_ids(p_segment text, p_audience text, p_city uuid)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_segment text := p_segment;
  v_city uuid := p_city;
  v_audience text := p_audience;
  v_ids uuid[];
BEGIN
  IF v_segment = 'all' THEN
    SELECT array_agg(u.id) INTO v_ids FROM public.users u
    WHERE u.role::text = v_audience AND u.is_active;

  ELSIF v_segment = 'new_users' THEN
    SELECT array_agg(u.id) INTO v_ids FROM public.users u
    WHERE u.role::text = v_audience AND u.is_active AND u.created_at >= now() - interval '7 days';

  ELSIF v_segment = 'power_users' AND v_audience = 'customer' THEN
    SELECT array_agg(x.customer_id) INTO v_ids FROM (
      SELECT r.customer_id FROM public.rides r JOIN public.users u ON u.id = r.customer_id
      WHERE u.is_active GROUP BY r.customer_id HAVING count(*) > 10
    ) x;

  ELSIF v_segment = 'power_users' THEN
    SELECT array_agg(dp.user_id) INTO v_ids FROM public.driver_profiles dp
    JOIN public.users u ON u.id = dp.user_id
    WHERE u.is_active AND COALESCE(dp.total_rides_completed, dp.total_rides, 0) > 10;

  ELSIF v_segment = 'inactive' AND v_audience = 'customer' THEN
    SELECT array_agg(u.id) INTO v_ids FROM public.users u
    WHERE u.role::text = v_audience AND u.is_active
      AND NOT EXISTS (SELECT 1 FROM public.rides r
                      WHERE r.customer_id = u.id AND r.created_at >= now() - interval '30 days');

  ELSIF v_segment = 'inactive' THEN
    SELECT array_agg(u.id) INTO v_ids FROM public.users u
    WHERE u.role::text = v_audience AND u.is_active
      AND NOT EXISTS (SELECT 1 FROM public.rides r
                      JOIN public.driver_profiles dp ON dp.id = r.driver_id
                      WHERE dp.user_id = u.id AND r.created_at >= now() - interval '30 days');

  ELSIF v_segment = 'by_city' AND v_city IS NOT NULL THEN
    SELECT array_agg(u.id) INTO v_ids FROM public.users u
    WHERE u.role::text = v_audience AND u.is_active AND u.city_id = v_city;

  -- 00707: never asked for a ride, in any status.
  ELSIF v_segment = 'never_rode' AND v_audience = 'customer' THEN
    SELECT array_agg(u.id) INTO v_ids FROM public.users u
    WHERE u.role::text = 'customer' AND u.is_active AND NOT COALESCE(u.is_test, false)
      AND NOT EXISTS (SELECT 1 FROM public.rides r WHERE r.customer_id = u.id);

  -- 00707: the /missed-rides list (00674). eligible already drops blocked, test, team and system
  -- accounts and anyone who took a ride after the failed request.
  ELSIF v_segment = 'missed_ride' AND v_audience = 'customer' THEN
    SELECT array_agg(m.user_id) INTO v_ids
      FROM public._missed_rider_summary(NULL) m
      JOIN public.users u ON u.id = m.user_id
     WHERE m.eligible AND u.role::text = 'customer';

  -- 00707: at least one ride taken (completed or disputed, as _missed_rider_summary counts it), and
  -- no ride of any status asked for in 30 days.
  ELSIF v_segment = 'lapsed' AND v_audience = 'customer' THEN
    SELECT array_agg(u.id) INTO v_ids FROM public.users u
    WHERE u.role::text = 'customer' AND u.is_active AND NOT COALESCE(u.is_test, false)
      AND EXISTS (SELECT 1 FROM public.rides r WHERE r.customer_id = u.id AND r.status IN ('completed', 'disputed'))
      AND NOT EXISTS (SELECT 1 FROM public.rides r
                      WHERE r.customer_id = u.id AND r.created_at >= now() - interval '30 days');
  END IF;

  RETURN COALESCE(v_ids, '{}'::uuid[]);
END;
$$;
REVOKE ALL ON FUNCTION public._campaign_segment_user_ids(text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Campaign recipients -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.campaign_recipient_ids(p_campaign_id uuid)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_segment text;
  v_city uuid;
  v_audience text;
BEGIN
  SELECT segment_type, segment_city_id, audience_role
    INTO v_segment, v_city, v_audience
  FROM public.campaigns WHERE id = p_campaign_id;
  IF NOT FOUND THEN
    RETURN '{}'::uuid[];
  END IF;

  -- 00707: the segment logic lives in _campaign_segment_user_ids, shared with the Segments page.
  RETURN public._campaign_segment_user_ids(v_segment, v_audience, v_city);
END;
$$;
REVOKE ALL ON FUNCTION public.campaign_recipient_ids(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_recipient_ids(uuid) TO service_role;

-- 4. Segments page -------------------------------------------------------------------------
-- How many passengers each segment reaches (by_city needs a city: admin_segment_users gives it).
CREATE OR REPLACE FUNCTION public.admin_segment_counts()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_out jsonb := '{}'::jsonb;
  v_segment text;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing()) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Solo un admin o el equipo de marketing puede ver los segmentos.',
      DETAIL = 'segments_forbidden';
  END IF;

  FOREACH v_segment IN ARRAY ARRAY['new_users', 'power_users', 'inactive',
                                   'never_rode', 'missed_ride', 'lapsed'] LOOP
    v_out := v_out || jsonb_build_object(
      v_segment, cardinality(public._campaign_segment_user_ids(v_segment, 'customer', NULL)));
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_segment_counts() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_segment_counts() TO authenticated;

-- One page of the passengers of a segment, newest account first, with the segment's total on every
-- row. p_limit is capped at 1000 (PostgREST's cap on a set): the panel pages through for the export.
-- email is the proven address or NULL (mailable_user_emails, the rule every sender follows, 00635).
-- rides_count and last_ride_at count requests of any status, as the page always did.
CREATE OR REPLACE FUNCTION public.admin_segment_users(
  p_segment text,
  p_city_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  full_name text,
  phone text,
  email text,
  rides_count bigint,
  last_ride_at timestamptz,
  city_name text,
  marketing_opt_in boolean,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_ids uuid[];
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing()) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Solo un admin o el equipo de marketing puede ver los segmentos.',
      DETAIL = 'segments_forbidden';
  END IF;
  IF p_segment IS NULL OR p_segment NOT IN ('all', 'new_users', 'power_users', 'inactive', 'by_city',
                                            'never_rode', 'missed_ride', 'lapsed') THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Ese segmento no existe.',
      DETAIL = 'segment_unknown';
  END IF;

  v_ids := public._campaign_segment_user_ids(p_segment, 'customer', p_city_id);

  RETURN QUERY
  WITH st AS (
    SELECT r.customer_id, count(*) AS n, max(r.created_at) AS last_at
      FROM public.rides r
     WHERE r.customer_id = ANY (v_ids)
     GROUP BY r.customer_id
  ), proven AS (
    SELECT m.user_id, m.email FROM public.mailable_user_emails(v_ids) m
  )
  SELECT u.id, u.full_name::text, u.phone::text, proven.email::text,
         COALESCE(st.n, 0)::bigint, st.last_at, c.name::text, u.marketing_opt_in,
         count(*) OVER ()
    FROM public.users u
    LEFT JOIN st ON st.customer_id = u.id
    LEFT JOIN proven ON proven.user_id = u.id
    LEFT JOIN public.cities c ON c.id = u.city_id
   WHERE u.id = ANY (v_ids)
   ORDER BY u.created_at DESC, u.id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000)
  OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_segment_users(text, uuid, integer, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_segment_users(text, uuid, integer, integer) TO authenticated;

-- 5. Carriage returns ----------------------------------------------------------------------
-- Pasted from Windows, every body above would keep a carriage return per line: it still runs, but its md5 is no
-- longer the one the asserts expect. Recreate them from the catalog without it (grants are kept).
DO $crlf$
DECLARE
  v_fn regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public._campaign_segment_user_ids(text, text, uuid)'::regprocedure,
    'public.campaign_recipient_ids(uuid)'::regprocedure,
    'public.admin_segment_counts()'::regprocedure,
    'public.admin_segment_users(text, uuid, integer, integer)'::regprocedure
  ] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- 6. Asserts -------------------------------------------------------------------------------
DO $assert$
DECLARE
  v_def text;
  v_bad text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c
   WHERE c.conrelid = 'public.campaigns'::regclass AND c.conname = 'campaigns_segment_type_chk';
  IF v_def IS NULL OR v_def NOT LIKE '%never_rode%' OR v_def NOT LIKE '%missed_ride%'
     OR v_def NOT LIKE '%lapsed%' OR v_def NOT LIKE '%by_city%' THEN
    RAISE EXCEPTION '00707: campaigns_segment_type_chk is not the 00707 one: %', v_def;
  END IF;

  SELECT string_agg(f || ':' || m, ', ') INTO v_bad FROM (VALUES
      ('public._campaign_segment_user_ids(text, text, uuid)', '40a0f3820dcfe1d42edcf151cdc1bf44'),
      ('public.campaign_recipient_ids(uuid)', 'c52ed1a40b565b8a8c7b3fc5f436236f'),
      ('public.admin_segment_counts()', 'f2b318fa539b40a9b70f6b8f8acfcd70'),
      ('public.admin_segment_users(text, uuid, integer, integer)', '2e5b64ed976e79ebcfaacadeeb0d30ae')
    ) AS e(f, m)
   WHERE (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = to_regprocedure(e.f)) IS DISTINCT FROM e.m;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00707: function bodies are not the 00707 ones: %', v_bad;
  END IF;

  IF has_function_privilege('anon', 'public._campaign_segment_user_ids(text, text, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._campaign_segment_user_ids(text, text, uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public._campaign_segment_user_ids(text, text, uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.campaign_recipient_ids(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_segment_counts()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_segment_counts()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_segment_users(text, uuid, integer, integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_segment_users(text, uuid, integer, integer)', 'EXECUTE')
  THEN
    RAISE EXCEPTION '00707: function privileges are not the expected ones';
  END IF;
END
$assert$;
