-- Scaffold of the rehearsal of migration 00701: get_driver_performance_trend as it was in
-- production on 2026-11-23 (md5 of prosrc 6872c7206b684dddc0d64b2e66f89c40, checked when copied),
-- with its grants, and the columns of rides it reads.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- The function's search_path names it.
CREATE SCHEMA IF NOT EXISTS extensions;

SET ROLE postgres;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.rides (id uuid PRIMARY KEY, driver_id uuid, status public.ride_status NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz, completed_at timestamptz, canceled_at timestamptz);

-- The live definition (pg_get_functiondef), unchanged.
CREATE OR REPLACE FUNCTION public.get_driver_performance_trend(p_driver_id uuid, p_days integer DEFAULT 30)
 RETURNS TABLE(day date, completed_count integer, canceled_count integer, accepted_count integer, avg_response_time_s numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
  WITH day_series AS (
    SELECT generate_series(
      (NOW() - (p_days || ' days')::INTERVAL)::DATE,
      NOW()::DATE,
      INTERVAL '1 day'
    )::DATE AS day
  ),
  ride_rollup AS (
    SELECT
      day,
      SUM(CASE WHEN bucket = 'completed' THEN 1 ELSE 0 END)::INTEGER AS completed_count,
      SUM(CASE WHEN bucket = 'canceled' THEN 1 ELSE 0 END)::INTEGER AS canceled_count,
      SUM(CASE WHEN bucket = 'accepted' THEN 1 ELSE 0 END)::INTEGER AS accepted_count,
      AVG(CASE WHEN bucket = 'accepted' AND response_seconds IS NOT NULL THEN response_seconds END) AS avg_response_time_s
    FROM (
      SELECT
        completed_at::DATE AS day,
        'completed'::TEXT AS bucket,
        NULL::NUMERIC AS response_seconds
      FROM rides
      WHERE driver_id = p_driver_id
        AND status = 'completed'
        AND completed_at IS NOT NULL
        AND completed_at > NOW() - (p_days || ' days')::INTERVAL
      UNION ALL
      SELECT
        COALESCE(canceled_at, updated_at)::DATE AS day,
        'canceled'::TEXT AS bucket,
        NULL::NUMERIC AS response_seconds
      FROM rides
      WHERE driver_id = p_driver_id
        AND status = 'canceled'
        AND COALESCE(canceled_at, updated_at) > NOW() - (p_days || ' days')::INTERVAL
      UNION ALL
      SELECT
        accepted_at::DATE AS day,
        'accepted'::TEXT AS bucket,
        EXTRACT(EPOCH FROM (accepted_at - created_at))::NUMERIC AS response_seconds
      FROM rides
      WHERE driver_id = p_driver_id
        AND accepted_at IS NOT NULL
        AND accepted_at > NOW() - (p_days || ' days')::INTERVAL
    ) sub
    GROUP BY day
  )
  SELECT
    s.day,
    COALESCE(r.completed_count, 0) AS completed_count,
    COALESCE(r.canceled_count, 0) AS canceled_count,
    COALESCE(r.accepted_count, 0) AS accepted_count,
    r.avg_response_time_s
  FROM day_series s
  LEFT JOIN ride_rollup r USING (day)
  ORDER BY s.day ASC;
$function$
;

-- Its grants in production: {PUBLIC, postgres, service_role}.
GRANT EXECUTE ON FUNCTION public.get_driver_performance_trend(uuid, integer) TO service_role;

RESET ROLE;
