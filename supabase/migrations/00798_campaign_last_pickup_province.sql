-- 00798_campaign_last_pickup_province.sql
--
-- A campaign can reach the passengers of one province, and a code that a campaign is about to send
-- can no longer be deleted (TG-142, decisions D12 and D10, Eduardo, 2026-12-20).
--
-- D12. The segment "Por ciudad" compares users.city_id, which is empty for every account in
-- production (read on 2026-12-23), so it never reached anybody. The province is now the one of the
-- person's last pickup: the pickup point of their newest ride request, in any status. Without a
-- request, or with a pickup outside the 16 provinces, it is 'unknown'. It is stored as the ISO code
-- of cuba_admin_areas, level 4 (CU-03 is La Habana; packages/utils/src/cuba-geo.ts has the pairs).
--   _last_pickup_provinces        the province of each person. Owner only, and it returns the
--                                 province and never the point.
--   _campaign_audience_ids        who a campaign reaches. 'by_province' (passengers only) starts
--                                 from the 'all' passengers of _campaign_segment_user_ids, so it
--                                 keeps its exclusions (00777, 00787: test, blocked and system
--                                 accounts, and anyone with a driver profile). Every other segment
--                                 is that function, which does not change.
--   campaign_recipient_ids        reads campaigns.segment_province too.
--   admin_campaign_audience_count and admin_segment_users
--                                 take p_province, last and with a default: a panel tab opened
--                                 before the deploy keeps working. admin_segment_users also returns
--                                 last_pickup_province. Same roles as before: admin and marketing.
-- 'by_city' stays for the campaigns that were saved with it. The panel stops offering it.
--
-- D10. send-campaign checks the code again right before sending and stops if it no longer applies.
-- One case was out of its reach: deleting the promotion leaves campaigns.promo_code_id in NULL
-- (ON DELETE SET NULL), and a scheduled campaign went out without its code. Deleting a promotion
-- that a scheduled or sending campaign uses is refused, for every role.
--
-- No row changes and no money moves. Rehearsal: supabase/tests/00798/run.sh (none: RED; with this
-- file: GREEN, applied twice).

SET lock_timeout = '5s';

-- 0. Start only from the live bodies ----------------------------------------------------------
DO $guard$
DECLARE
  v_row record;
  v_md5 text;
BEGIN
  FOR v_row IN
    SELECT * FROM (VALUES
      -- function, bodies accepted (production on 2026-12-23, and this migration's), what replaces it
      ('public._campaign_segment_user_ids(text,text,uuid)', ARRAY['821c7d4b5e460fe11b1f3b81e35789cb'], NULL),
      ('public.campaign_recipient_ids(uuid)', ARRAY['c52ed1a40b565b8a8c7b3fc5f436236f', '5b95a19427b8b8c009ae65147f0e0c80'], NULL),
      ('public.admin_campaign_audience_count(text,text,uuid)', ARRAY['7fe34280b4c9a013136c68cc16f30efe'],
       'public.admin_campaign_audience_count(text,text,uuid,text)'),
      ('public.admin_segment_users(text,uuid,integer,integer)', ARRAY['2e5b64ed976e79ebcfaacadeeb0d30ae'],
       'public.admin_segment_users(text,uuid,integer,integer,text)')
    ) AS t(sig, bodies, replaced_by)
  LOOP
    IF to_regprocedure(v_row.sig) IS NULL THEN
      -- The last two get a longer signature below: applied once, the short one is gone.
      CONTINUE WHEN to_regprocedure(v_row.replaced_by) IS NOT NULL;
      RAISE EXCEPTION '00798: % does not exist', v_row.sig;
    END IF;
    SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_md5
      FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(v_row.sig);
    IF v_md5 <> ALL (v_row.bodies) THEN
      RAISE EXCEPTION '00798: % has an unknown body (md5 %). Start again from the live body.', v_row.sig, v_md5;
    END IF;
  END LOOP;
END
$guard$;

-- 1. campaigns.segment_province ----------------------------------------------------------------
ALTER TABLE public.campaigns ADD COLUMN IF NOT EXISTS segment_province text;
COMMENT ON COLUMN public.campaigns.segment_province IS
  'by_province only (00798): ISO code of the province of the last pickup, or unknown.';

ALTER TABLE public.campaigns DROP CONSTRAINT IF EXISTS campaigns_segment_type_chk;
ALTER TABLE public.campaigns ADD CONSTRAINT campaigns_segment_type_chk CHECK (
  segment_type IN ('all', 'new_users', 'power_users', 'inactive', 'by_city', 'never_rode', 'missed_ride',
                   'lapsed', 'by_province'));

ALTER TABLE public.campaigns DROP CONSTRAINT IF EXISTS campaigns_segment_province_chk;
ALTER TABLE public.campaigns ADD CONSTRAINT campaigns_segment_province_chk CHECK (
  CASE WHEN segment_type = 'by_province' THEN
         audience_role = 'customer' AND segment_province IS NOT NULL
         AND segment_province IN ('CU-01', 'CU-03', 'CU-04', 'CU-05', 'CU-06', 'CU-07', 'CU-08', 'CU-09', 'CU-10',
                                  'CU-11', 'CU-12', 'CU-13', 'CU-14', 'CU-15', 'CU-16', 'CU-99', 'unknown')
       ELSE segment_province IS NULL
  END);

-- 2. The province of the last pickup -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._last_pickup_provinces(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, province text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  -- One row per person. ST_Covers and not ST_Contains: a pickup right on the line between two
  -- provinces belongs to both, and the lowest id wins, so it never reads as unknown.
  SELECT x.id,
         COALESCE((SELECT a.iso_code
                     FROM public.cuba_admin_areas a
                    WHERE a.admin_level = 4
                      AND public.st_covers(a.geom, last_ride.pickup)
                    ORDER BY a.id
                    LIMIT 1), 'unknown')
    FROM (SELECT DISTINCT i.id FROM unnest(p_user_ids) AS i(id)) x
    LEFT JOIN LATERAL (
      SELECT r.pickup_location::public.geometry AS pickup
        FROM public.rides r
       WHERE r.customer_id = x.id
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT 1
    ) last_ride ON true;
$function$;

-- 3. Who a campaign reaches ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._campaign_audience_ids(p_segment text, p_audience text, p_city uuid, p_province text)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ids uuid[];
BEGIN
  IF p_segment IS DISTINCT FROM 'by_province' THEN
    RETURN public._campaign_segment_user_ids(p_segment, p_audience, p_city);
  END IF;
  -- Passengers only: the last pickup of a driver's own ride says nothing about where they work.
  IF p_audience IS DISTINCT FROM 'customer' THEN
    RETURN '{}'::uuid[];
  END IF;
  -- A code that is not a province is a mistake of the caller, not a province with nobody in it.
  IF p_province IS NULL OR NOT (p_province = 'unknown' OR EXISTS (
       SELECT 1 FROM public.cuba_admin_areas a WHERE a.admin_level = 4 AND a.iso_code = p_province)) THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Esa provincia no existe.',
      DETAIL = 'province_unknown';
  END IF;
  v_ids := public._campaign_segment_user_ids('all', 'customer', NULL);
  RETURN COALESCE(
    (SELECT array_agg(p.user_id ORDER BY p.user_id)
       FROM public._last_pickup_provinces(v_ids) p
      WHERE p.province = p_province),
    '{}'::uuid[]);
END;
$function$;

CREATE OR REPLACE FUNCTION public.campaign_recipient_ids(p_campaign_id uuid)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_segment text;
  v_city uuid;
  v_province text;
  v_audience text;
BEGIN
  SELECT segment_type, segment_city_id, segment_province, audience_role
    INTO v_segment, v_city, v_province, v_audience
  FROM public.campaigns WHERE id = p_campaign_id;
  IF NOT FOUND THEN
    RETURN '{}'::uuid[];
  END IF;

  -- 00798: _campaign_audience_ids is shared with the panel's count and the Segments page.
  RETURN public._campaign_audience_ids(v_segment, v_audience, v_city, v_province);
END;
$function$;

-- 4. The panel's count and list. A new argument is a new function, and leaving the old one would make
-- the call ambiguous for PostgREST: drop it and create it again in the same transaction.
DROP FUNCTION IF EXISTS public.admin_campaign_audience_count(text, text, uuid);
CREATE OR REPLACE FUNCTION public.admin_campaign_audience_count(
  p_segment text, p_audience text, p_city_id uuid DEFAULT NULL, p_province text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing()) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Solo un admin o el equipo de marketing puede ver los segmentos.',
      DETAIL = 'segments_forbidden';
  END IF;
  IF p_audience IS NULL OR p_audience NOT IN ('customer', 'driver')
     OR p_segment IS NULL OR p_segment NOT IN ('all', 'new_users', 'power_users', 'inactive', 'by_city',
                                               'never_rode', 'missed_ride', 'lapsed', 'by_province') THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Ese segmento no existe.',
      DETAIL = 'segment_unknown';
  END IF;
  RETURN cardinality(public._campaign_audience_ids(p_segment, p_audience, p_city_id, p_province));
END;
$function$;

DROP FUNCTION IF EXISTS public.admin_segment_users(text, uuid, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_segment_users(
  p_segment text, p_city_id uuid DEFAULT NULL, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0,
  p_province text DEFAULT NULL)
RETURNS TABLE (id uuid, full_name text, phone text, email text, rides_count bigint, last_ride_at timestamptz,
               city_name text, marketing_opt_in boolean, total_count bigint, last_pickup_province text)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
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
                                            'never_rode', 'missed_ride', 'lapsed', 'by_province') THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Ese segmento no existe.',
      DETAIL = 'segment_unknown';
  END IF;

  v_ids := public._campaign_audience_ids(p_segment, 'customer', p_city_id, p_province);

  RETURN QUERY
  WITH st AS (
    SELECT r.customer_id, count(*) AS n, max(r.created_at) AS last_at
      FROM public.rides r
     WHERE r.customer_id = ANY (v_ids)
     GROUP BY r.customer_id
  ), proven AS (
    SELECT m.user_id, m.email FROM public.mailable_user_emails(v_ids) m
  ), pg AS (
    SELECT u.id, u.full_name, u.phone, proven.email, COALESCE(st.n, 0)::bigint AS n, st.last_at,
           c.name AS city, u.marketing_opt_in, count(*) OVER () AS total, u.created_at
      FROM public.users u
      LEFT JOIN st ON st.customer_id = u.id
      LEFT JOIN proven ON proven.user_id = u.id
      LEFT JOIN public.cities c ON c.id = u.city_id
     WHERE u.id = ANY (v_ids)
     ORDER BY u.created_at DESC, u.id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  ), prov AS (
    -- Only for the people of this page.
    SELECT l.user_id, l.province FROM public._last_pickup_provinces(ARRAY(SELECT pg.id FROM pg)) l
  )
  SELECT pg.id, pg.full_name::text, pg.phone::text, pg.email::text, pg.n, pg.last_at, pg.city::text,
         pg.marketing_opt_in, pg.total, prov.province
    FROM pg
    LEFT JOIN prov ON prov.user_id = pg.id
   ORDER BY pg.created_at DESC, pg.id;
END;
$function$;

-- 5. A code that a campaign is about to send -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_promotions_keep_campaign_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_campaign text;
BEGIN
  -- SECURITY DEFINER: the answer cannot depend on which campaigns the caller may read. A campaign
  -- saved at the same moment holds a key share lock on this promotion: the DELETE waits for it and
  -- this query, with its own snapshot, then sees the campaign.
  SELECT c.name INTO v_campaign
    FROM public.campaigns c
   WHERE c.promo_code_id = OLD.id AND c.status IN ('scheduled', 'sending')
   ORDER BY c.scheduled_at, c.id
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = format('La campaña «%s» usa este código y todavía no salió. Cancela la campaña o desactiva el código.',
                       left(v_campaign, 60)),
      DETAIL = 'promotion_in_pending_campaign';
  END IF;
  RETURN OLD;
END;
$function$;

CREATE OR REPLACE TRIGGER promotions_keep_campaign_code
  BEFORE DELETE ON public.promotions
  FOR EACH ROW EXECUTE FUNCTION public.tg_promotions_keep_campaign_code();

-- 6. Privileges ----------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._last_pickup_provinces(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._campaign_audience_ids(text, text, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.tg_promotions_keep_campaign_code() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.campaign_recipient_ids(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_recipient_ids(uuid) TO service_role;
-- The panel's two functions ask for a signed-in admin or marketing account, so only authenticated
-- runs them, as before.
REVOKE ALL ON FUNCTION public.admin_campaign_audience_count(text, text, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_campaign_audience_count(text, text, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_segment_users(text, uuid, integer, integer, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_segment_users(text, uuid, integer, integer, text) TO authenticated;

-- 7. Checks --------------------------------------------------------------------------------------
DO $assert$
DECLARE
  v_row record;
  v_ok boolean;
BEGIN
  FOR v_row IN
    SELECT * FROM (VALUES
      -- function, who may run it among the API roles
      ('public._last_pickup_provinces(uuid[])', ''),
      ('public._campaign_audience_ids(text,text,uuid,text)', ''),
      ('public.tg_promotions_keep_campaign_code()', ''),
      ('public.campaign_recipient_ids(uuid)', 'service_role'),
      ('public.admin_campaign_audience_count(text,text,uuid,text)', 'authenticated'),
      ('public.admin_segment_users(text,uuid,integer,integer,text)', 'authenticated')
    ) AS t(sig, runs)
  LOOP
    SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']
           AND (SELECT COALESCE(string_agg(r.rolname, ',' ORDER BY r.rolname), '')
                  FROM pg_catalog.pg_roles r
                 WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
                   AND has_function_privilege(r.rolname, p.oid, 'EXECUTE')) = v_row.runs
      INTO v_ok
      FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(v_row.sig);
    IF v_ok IS NOT TRUE THEN
      RAISE EXCEPTION '00798: % is missing, is not SECURITY DEFINER with an empty search_path, or the wrong role can run it',
        v_row.sig;
    END IF;
  END LOOP;

  -- Two functions with the same name make PostgREST refuse the call (PGRST203).
  IF (SELECT count(*) FROM pg_catalog.pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace
         AND p.proname IN ('admin_campaign_audience_count', 'admin_segment_users')) <> 2 THEN
    RAISE EXCEPTION '00798: admin_campaign_audience_count or admin_segment_users has more than one version';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
                  WHERE t.tgrelid = 'public.promotions'::regclass AND t.tgname = 'promotions_keep_campaign_code'
                    AND t.tgenabled <> 'D') THEN
    RAISE EXCEPTION '00798: the trigger promotions_keep_campaign_code is missing or off';
  END IF;
END
$assert$;

RESET lock_timeout;
NOTIFY pgrst, 'reload schema';
