-- Scaffold for 00738: the support tables and bodies of the 00683 rehearsal (captured from prod, see
-- its run.sh), then 00683 itself, which leaves admin_ride_assist_context as in prod (59ad143a...).
-- cleanup_orphan_searching_rides is prod's body since 00628 (md5 51caf5f3..., 992 characters).
\set QUIET on
\ir ../00683/scaffold.sql
\ir ../00683/tables.sql
\ir ../00683/live-bodies.sql
RESET ROLE;
SET SESSION AUTHORIZATION postgres;
BEGIN;
\ir ../../migrations/00683_support_ride_owner.sql
COMMIT;

CREATE OR REPLACE FUNCTION public.cleanup_orphan_searching_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_count   INTEGER;
  v_abandon INTEGER;
BEGIN
  SELECT ((value #>> '{}')::INTEGER) INTO v_abandon
  FROM platform_config WHERE key = 'searching_abandon_seconds';
  v_abandon := COALESCE(v_abandon, 180);

  UPDATE rides
  SET status = 'canceled',
      cancellation_reason = 'searching_abandoned',
      canceled_at = now()
  WHERE status = 'searching'
    AND CASE
          WHEN is_scheduled = TRUE AND scheduled_at IS NOT NULL
            THEN scheduled_at     < now() - (v_abandon || ' seconds')::interval
          ELSE     searching_seen_at < now() - (v_abandon || ' seconds')::interval
        END
    -- 00628: a ride whose rider asked for help stays while support works on it.
    AND NOT EXISTS (
      SELECT 1 FROM public.ride_assist ra
      WHERE ra.ride_id = rides.id
        AND ra.help_requested_at > now() - make_interval(secs => public.get_platform_config_numeric('support_help_keepalive_s', 1800)));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$
;
REVOKE ALL ON FUNCTION public.cleanup_orphan_searching_rides() FROM PUBLIC, anon, authenticated;

INSERT INTO public.platform_config (key, value) VALUES ('searching_abandon_seconds', '600')
ON CONFLICT (key) DO NOTHING;

-- admin_actions as in prod: RLS on, read by admins only (00606).
ALTER TABLE public.admin_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY aa_select ON public.admin_actions FOR SELECT USING ((SELECT public.is_admin()));
RESET SESSION AUTHORIZATION;

DO $same$
BEGIN
  IF (SELECT md5(prosrc) || '/' || length(prosrc) FROM pg_proc WHERE oid = 'public.cleanup_orphan_searching_rides()'::regprocedure)
       NOT LIKE '51caf5f3%/992'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.admin_ride_assist_context(uuid)'::regprocedure)
       <> '59ad143a337182294365ab138a2790d5' THEN
    RAISE EXCEPTION 'the scaffold does not have the production bodies';
  END IF;
END
$same$;
