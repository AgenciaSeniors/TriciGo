-- 00735_campaign_audience_count.sql
--
-- How many people a campaign reaches, asked before sending it (TG-140).
--
-- The Campaigns page sent without saying to how many. The Segments RPCs (00707) count passengers
-- only, so a driver campaign could not be counted. admin_campaign_audience_count returns the size of
-- the list send-campaign uses (_campaign_segment_user_ids), for both audiences: a number, no people.
-- Admin or marketing, the roles that send campaigns; anyone else gets 42501.
--
-- Until it is applied the panel counts passengers through admin_segment_users and says that it could
-- not count drivers.
--
-- Rehearsal: supabase/tests/00735/run.sh.

CREATE OR REPLACE FUNCTION public.admin_campaign_audience_count(
  p_segment text,
  p_audience text,
  p_city_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing()) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Solo un admin o el equipo de marketing puede ver los segmentos.',
      DETAIL = 'segments_forbidden';
  END IF;
  IF p_audience IS NULL OR p_audience NOT IN ('customer', 'driver')
     OR p_segment IS NULL OR p_segment NOT IN ('all', 'new_users', 'power_users', 'inactive', 'by_city',
                                               'never_rode', 'missed_ride', 'lapsed') THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Ese segmento no existe.',
      DETAIL = 'segment_unknown';
  END IF;
  RETURN cardinality(public._campaign_segment_user_ids(p_segment, p_audience, p_city_id));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_campaign_audience_count(text, text, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_campaign_audience_count(text, text, uuid) TO authenticated;

DO $assert$
DECLARE
  v_fn constant regprocedure := 'public.admin_campaign_audience_count(text, text, uuid)'::regprocedure;
BEGIN
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00735: admin_campaign_audience_count privileges are not the expected ones';
  END IF;
  IF NOT (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = v_fn) THEN
    RAISE EXCEPTION '00735: admin_campaign_audience_count must be SECURITY DEFINER with an empty search_path';
  END IF;
END
$assert$;
