CREATE OR REPLACE FUNCTION public.count_online_drivers(p_within_minutes integer DEFAULT 5)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $$
  SELECT COUNT(*)::integer
  FROM driver_profiles
  WHERE is_online = true
    AND last_heartbeat_at > NOW() - (p_within_minutes::text || ' minutes')::interval;
$$;
