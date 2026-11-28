-- What 00707 reads on top of the 00649 scaffold + the real 00649 migration (run.sh applies both
-- first). Columns as in prod (text, boolean); functions copied from prod with pg_get_functiondef
-- on 2026-11-27.
SET ROLE postgres;

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'operator';

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS marketing_opt_in boolean;

ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS ride_mode text DEFAULT 'passenger',
  ADD COLUMN IF NOT EXISTS canceled_at timestamptz,
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS pickup_address text,
  ADD COLUMN IF NOT EXISTS dropoff_address text;

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
CREATE TABLE IF NOT EXISTS auth.identities (
  user_id uuid NOT NULL REFERENCES auth.users(id),
  provider text NOT NULL,
  identity_data jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.platform_config (key text PRIMARY KEY, value jsonb);

-- LIVE (prod md5 58def9245ceb43b710a57ef01c450572, from 00635).
CREATE OR REPLACE FUNCTION public.mailable_user_emails(p_user_ids uuid[])
 RETURNS TABLE(user_id uuid, email text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT u.id, btrim(u.email)
  FROM public.users u
  WHERE u.id = ANY (p_user_ids)
    AND btrim(coalesce(u.email, '')) <> ''
    AND (
      u.email_verified_at IS NOT NULL
      OR EXISTS (
        SELECT 1
        FROM auth.identities i
        WHERE i.user_id = u.id
          AND i.provider IN ('google', 'apple')
          AND lower(i.identity_data->>'email_verified') = 'true'
          AND lower(btrim(i.identity_data->>'email')) = lower(btrim(u.email))
      )
    );
$function$;
REVOKE ALL ON FUNCTION public.mailable_user_emails(uuid[]) FROM PUBLIC, anon, authenticated;

-- LIVE (prod, 2026-11-27).
CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;

  -- `#>> '{}'` unwraps the JSONB scalar safely whether it was written
  -- as a string ('"0.15"') or as a JSON number (0.15). Cast to NUMERIC
  -- after.
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;

  RETURN COALESCE(v_out, p_fallback);
END;
$function$;

-- LIVE (prod md5 000c363a587e56216be9c32362144bf5/1620, from 00674).
CREATE OR REPLACE FUNCTION public._missed_rider_summary(p_user_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(user_id uuid, last_failed_ride_id uuid, last_failed_at timestamp with time zone, last_pickup text, last_dropoff text, failed_requests bigint, eligible boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH cfg AS (
    SELECT make_interval(secs => public.get_platform_config_numeric('support_alert_after_s', 60)::double precision) AS wait
  ), f AS (
    SELECT r.id, r.customer_id, r.canceled_at, r.pickup_address::text AS pickup, r.dropoff_address::text AS dropoff
      FROM public.rides r CROSS JOIN cfg
     WHERE r.status = 'canceled'
       AND r.driver_id IS NULL
       AND COALESCE(r.ride_mode, 'passenger') = 'passenger'
       AND r.canceled_at IS NOT NULL
       AND (p_user_id IS NULL OR r.customer_id = p_user_id)
       AND r.canceled_at - GREATEST(r.created_at, COALESCE(r.scheduled_at, r.created_at)) >= cfg.wait
  ), last AS (
    SELECT DISTINCT ON (f.customer_id) f.customer_id, f.id, f.canceled_at, f.pickup, f.dropoff
      FROM f ORDER BY f.customer_id, f.canceled_at DESC, f.id
  ), cnt AS (
    SELECT f.customer_id, count(*) AS n FROM f GROUP BY f.customer_id
  )
  SELECT l.customer_id, l.id, l.canceled_at, l.pickup, l.dropoff, c.n,
         (u.is_active
          AND NOT COALESCE(u.is_test, false)
          AND u.role::text NOT IN ('admin', 'super_admin', 'marketing', 'operator')
          AND l.customer_id NOT IN ('00000000-0000-0000-0000-000000000001'::uuid,
                                    '00000000-0000-0000-0000-000000000099'::uuid)
          AND NOT EXISTS (SELECT 1 FROM public.rides r2
                           WHERE r2.customer_id = l.customer_id AND r2.status IN ('completed', 'disputed')
                             AND r2.created_at > l.canceled_at))
    FROM last l
    JOIN cnt c ON c.customer_id = l.customer_id
    JOIN public.users u ON u.id = l.customer_id;
$function$;
REVOKE ALL ON FUNCTION public._missed_rider_summary(uuid) FROM PUBLIC, anon, authenticated;

RESET ROLE;
