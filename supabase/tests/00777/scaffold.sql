-- Scaffold of the rehearsal of 00777 (TG-143): the nine functions and two views 00777 touches,
-- with their live bodies, byte for byte (md5 checked at the end of this file), and the columns
-- they read. The bodies were rebuilt from the earlier rehearsals that copied prod (00668 capture,
-- 00670 and 00737 and 00707 applied to it); each md5 equals the one the plan read from prod.
-- Owned by postgres (not a superuser, as in prod), with Supabase's default privileges on new
-- functions. No PostGIS: none of these objects reads a geography column.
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
CREATE SCHEMA auth AUTHORIZATION postgres;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');

CREATE TABLE public.users (
  id uuid PRIMARY KEY, role public.user_role NOT NULL DEFAULT 'customer', full_name text, phone text, email text,
  is_active boolean NOT NULL DEFAULT true, is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), city_id uuid);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users(id),
  is_online boolean NOT NULL DEFAULT false, total_rides_completed integer DEFAULT 0, total_rides integer DEFAULT 0,
  status public.driver_status NOT NULL, rating_avg numeric DEFAULT 5, acceptance_rate numeric,
  total_rides_offered integer, city_id uuid, zone_id uuid, municipality text, province text,
  created_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz, suspended_at timestamptz,
  suspended_reason text, is_on_break boolean DEFAULT false, auto_accept_enabled boolean DEFAULT false,
  last_heartbeat_at timestamptz, auto_offline_at timestamptz, terms_accepted_at timestamptz);
CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid REFERENCES public.driver_profiles(id),
  type text, plate_number text, make text, model text, color text, year integer,
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
  status public.ride_status NOT NULL, customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id), service_type text NOT NULL DEFAULT 'triciclo_basico',
  city_id uuid, estimated_fare_cup integer, final_fare_cup integer, final_fare_trc integer,
  payment_method text NOT NULL DEFAULT 'cash', pickup_address text, dropoff_address text, promo_code_id uuid,
  discount_amount_cup integer, shared_ride_discount_cup integer, dispatch_round integer, ride_mode text,
  is_scheduled boolean DEFAULT false, scheduled_at timestamptz, accepted_at timestamptz,
  driver_arrived_at timestamptz, pickup_at timestamptz, arrived_at_destination_at timestamptz,
  completed_at timestamptz, canceled_at timestamptz, canceled_by uuid, cancellation_reason text,
  cancellation_reason_code text, estimated_distance_m integer, actual_distance_m integer,
  estimated_duration_s integer, actual_duration_s integer, wait_time_minutes integer,
  wait_time_charge_cup integer, passenger_count integer, shared_ride boolean, is_split boolean,
  corporate_account_id uuid, partner_place_id uuid, partner_discount_cup integer, tip_amount integer,
  surge_multiplier numeric, driver_gps_status text, searching_seen_at timestamptz,
  last_dispatched_at timestamptz, payment_status text);
CREATE INDEX rides_created_at_idx ON public.rides (created_at);
CREATE TABLE public.ride_pricing_snapshots (
  ride_id uuid NOT NULL REFERENCES public.rides(id), snapshot_type text NOT NULL, commission_amount integer NOT NULL);
CREATE TABLE public.incident_reports (status text NOT NULL);
CREATE TABLE public.corporate_accounts (status text NOT NULL);
CREATE TABLE public.support_tickets (status text NOT NULL);
CREATE TABLE public.cuba_pois_submissions (status text NOT NULL);
CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.wallet_accounts (user_id uuid, account_type text, balance bigint);

CREATE FUNCTION public.current_user_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_catalog AS $$ SELECT role::text FROM public.users WHERE id = auth.uid() $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END
$$;
CREATE FUNCTION public.is_marketing() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN public.current_user_role() IN ('marketing');
END
$$;
CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN public.current_user_role() IN ('operator');
END
$$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin', 'operator');
END
$$;

CREATE OR REPLACE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now())
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $cuba_tz$ SELECT CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END $cuba_tz$;

-- Stand-in for the /missed-rides summary (00674): the missed_ride segment only reads user_id and
-- eligible, and 00777 does not change that branch.
CREATE FUNCTION public._missed_rider_summary(p_user uuid)
RETURNS TABLE(user_id uuid, eligible boolean) LANGUAGE sql STABLE AS $$
  SELECT DISTINCT r.customer_id, true FROM public.rides r WHERE r.status = 'canceled' AND r.driver_id IS NULL
$$;

-- ===== Live bodies (pg_get_functiondef) =====
CREATE OR REPLACE FUNCTION public.get_rides_by_day(p_days_back integer DEFAULT 30)
 RETURNS TABLE(day date, total bigint, completed bigint, canceled bigint, revenue numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  RETURN QUERY
  SELECT d.day::DATE,
    COUNT(r.id) AS total,
    COUNT(r.id) FILTER (WHERE r.status = 'completed') AS completed,
    COUNT(r.id) FILTER (WHERE r.status = 'canceled') AS canceled,
    COALESCE(SUM(r.final_fare_cup) FILTER (WHERE r.status = 'completed'), 0)::numeric AS revenue
  FROM generate_series(v_today - (p_days_back - 1), v_today, '1 day'::INTERVAL) AS d(day)
  LEFT JOIN rides r ON (r.created_at AT TIME ZONE public.cuba_tz())::DATE = d.day::DATE
  GROUP BY d.day
  ORDER BY d.day;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_rides_by_service_type(p_days_back integer DEFAULT 30)
 RETURNS TABLE(service_type text, count bigint, revenue numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_window_start timestamptz := (((now() AT TIME ZONE public.cuba_tz())::date - p_days_back)::timestamp AT TIME ZONE public.cuba_tz());
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  RETURN QUERY
  SELECT
    r.service_type::TEXT,
    COUNT(r.id) AS count,
    COALESCE(SUM(r.final_fare_cup), 0)::numeric AS revenue
  FROM rides r
  WHERE r.status = 'completed'
    AND r.completed_at >= v_window_start
  GROUP BY r.service_type
  ORDER BY revenue DESC;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_rides_by_payment_method(p_days_back integer DEFAULT 30)
 RETURNS TABLE(payment_method text, count bigint, revenue numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_window_start timestamptz := (((now() AT TIME ZONE public.cuba_tz())::date - p_days_back)::timestamp AT TIME ZONE public.cuba_tz());
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  RETURN QUERY
  SELECT
    r.payment_method::TEXT,
    COUNT(r.id) AS count,
    COALESCE(SUM(r.final_fare_cup), 0)::numeric AS revenue
  FROM rides r
  WHERE r.status = 'completed'
    AND r.completed_at >= v_window_start
  GROUP BY r.payment_method
  ORDER BY revenue DESC;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_peak_hours(p_days_back integer DEFAULT 30)
 RETURNS TABLE(hour integer, avg_rides numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH hourly AS (
    SELECT EXTRACT(HOUR FROM r.created_at AT TIME ZONE public.cuba_tz())::INT AS hour,
           (r.created_at AT TIME ZONE public.cuba_tz())::DATE AS day,
           COUNT(*) AS rides
    FROM rides r
    WHERE r.created_at >= ((((now() AT TIME ZONE public.cuba_tz())::date - p_days_back)::timestamp) AT TIME ZONE public.cuba_tz())
    GROUP BY 1, 2
  )
  SELECT h.hour, ROUND(AVG(h.rides), 1) AS avg_rides FROM hourly h GROUP BY h.hour ORDER BY h.hour;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_platform_earnings()
 RETURNS TABLE(platform_balance bigint, earnings_today bigint, earnings_this_week bigint, earnings_this_month bigint, commission_rate numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
  v_week_start timestamptz := ((v_today - 7)::timestamp AT TIME ZONE public.cuba_tz());
  v_month_start timestamptz := (date_trunc('month', v_today::timestamp) AT TIME ZONE public.cuba_tz());
BEGIN
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  RETURN QUERY
  SELECT
    COALESCE((
      SELECT wa.balance FROM wallet_accounts wa
      WHERE wa.user_id = '00000000-0000-0000-0000-000000000001'
      AND wa.account_type = 'platform_revenue'
    ), 0)::BIGINT AS platform_balance,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN rides r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_day_start
    ), 0)::BIGINT AS earnings_today,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN rides r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_week_start
    ), 0)::BIGINT AS earnings_this_week,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN rides r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_month_start
    ), 0)::BIGINT AS earnings_this_month,

    COALESCE((
      SELECT (pc.value #>> '{}')::NUMERIC FROM platform_config pc WHERE pc.key = 'commission_rate'
    ), 0.15) AS commission_rate;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
 RETURNS TABLE(active_rides bigint, total_rides_today bigint, online_drivers bigint, total_revenue_today bigint, pending_verifications bigint, open_incidents bigint, searching_rides bigint, completed_today bigint, canceled_today bigint, online_with_signal bigint, commission_today bigint, drivers_to_review bigint, unfinished_signups bigint, pending_businesses bigint, open_tickets bigint, pending_poi_submissions bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
  v_online bigint;
  v_to_review bigint;
  v_unfinished bigint;
  v_commission bigint;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*) FILTER (WHERE dp.is_online AND dp.last_heartbeat_at >= now() - interval '3 minutes'),
         COUNT(*) FILTER (WHERE dp.status = 'under_review'),
         COUNT(*) FILTER (WHERE dp.status = 'pending_verification')
    INTO v_online, v_to_review, v_unfinished
  FROM public.driver_profiles dp;

  IF public.is_admin() THEN
    SELECT COALESCE(SUM(rps.commission_amount), 0)::bigint INTO v_commission
    FROM public.ride_pricing_snapshots rps
    JOIN public.rides r ON r.id = rps.ride_id
    WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_day_start;
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM public.rides r
      WHERE r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                         'in_progress', 'arrived_at_destination')),
    t.requested,
    v_online,
    COALESCE(v_commission, 0),
    v_to_review,
    (SELECT COUNT(*) FROM public.incident_reports i WHERE i.status = 'open'),
    (SELECT COUNT(*) FROM public.rides r WHERE r.status = 'searching'),
    t.completed,
    t.canceled,
    v_online,
    v_commission,
    v_to_review,
    v_unfinished,
    (SELECT COUNT(*) FROM public.corporate_accounts c WHERE c.status = 'pending'),
    (SELECT COUNT(*) FROM public.support_tickets s WHERE s.status = 'open'),
    (SELECT COUNT(*) FROM public.cuba_pois_submissions p WHERE p.status = 'pending')
  FROM (
    SELECT COUNT(*) AS requested,
           COUNT(*) FILTER (WHERE r.status = 'completed') AS completed,
           COUNT(*) FILTER (WHERE r.status = 'canceled') AS canceled
    FROM public.rides r
    WHERE r.created_at >= v_day_start
  ) t;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_top_drivers(p_limit integer DEFAULT 10)
 RETURNS TABLE(driver_id uuid, driver_name text, rides_count bigint, rating numeric, revenue numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT
    dp.id AS driver_id,
    u.full_name AS driver_name,
    COALESCE(COUNT(*) FILTER (WHERE r.status = 'completed'), 0) AS rides_count,
    dp.rating_avg AS rating,
    COALESCE(SUM(r.final_fare_cup) FILTER (WHERE r.status = 'completed'), 0)::numeric AS revenue
  FROM driver_profiles dp
  JOIN users u ON u.id = dp.user_id
  LEFT JOIN rides r ON r.driver_id = dp.id
  WHERE dp.status = 'approved'
  GROUP BY dp.id, u.full_name, dp.rating_avg
  ORDER BY revenue DESC, rides_count DESC
  LIMIT p_limit;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_driver_utilization()
 RETURNS TABLE(online integer, busy integer, idle integer, offline integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    COUNT(*) FILTER (WHERE dp.is_online = true)::INT AS online,
    COUNT(*) FILTER (WHERE dp.is_online = true AND EXISTS(
      SELECT 1 FROM rides r WHERE r.driver_id = dp.id AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')
    ))::INT AS busy,
    COUNT(*) FILTER (WHERE dp.is_online = true AND NOT EXISTS(
      SELECT 1 FROM rides r WHERE r.driver_id = dp.id AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')
    ))::INT AS idle,
    COUNT(*) FILTER (WHERE dp.is_online = false OR dp.is_online IS NULL)::INT AS offline
  FROM driver_profiles dp WHERE dp.status = 'approved';
END;
$function$
;

CREATE OR REPLACE FUNCTION public._campaign_segment_user_ids(p_segment text, p_audience text, p_city uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.admin_segment_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

-- ===== Live views (pg_get_viewdef with search_path = pg_catalog) =====
SET search_path = pg_catalog;
CREATE VIEW public.panel_rides WITH (security_barrier=true, security_invoker=false) AS  SELECT id,
    created_at,
    status,
    customer_id,
    driver_id,
    service_type,
    city_id,
    estimated_fare_cup,
    final_fare_cup,
    final_fare_trc,
    payment_method,
    pickup_address,
    dropoff_address,
    promo_code_id,
    discount_amount_cup,
    shared_ride_discount_cup,
    dispatch_round,
    ride_mode,
    is_scheduled,
    scheduled_at,
    accepted_at,
    driver_arrived_at,
    pickup_at,
    arrived_at_destination_at,
    completed_at,
    canceled_at,
    canceled_by,
        CASE
            WHEN (status <> 'canceled'::public.ride_status) THEN NULL::text
            WHEN (canceled_by IS NULL) THEN 'system'::text
            WHEN (canceled_by = customer_id) THEN 'customer'::text
            WHEN (EXISTS ( SELECT 1
               FROM public.driver_profiles d
              WHERE ((d.id = r.driver_id) AND (d.user_id = r.canceled_by)))) THEN 'driver'::text
            WHEN (EXISTS ( SELECT 1
               FROM public.users u
              WHERE ((u.id = r.canceled_by) AND (u.role = ANY (ARRAY['admin'::public.user_role, 'super_admin'::public.user_role, 'operator'::public.user_role]))))) THEN 'staff'::text
            ELSE 'unknown'::text
        END AS canceled_by_role,
    cancellation_reason,
    cancellation_reason_code,
    estimated_distance_m,
    actual_distance_m,
    estimated_duration_s,
    actual_duration_s,
    wait_time_minutes,
    wait_time_charge_cup,
    passenger_count,
    shared_ride,
    is_split,
    corporate_account_id,
    partner_place_id,
    partner_discount_cup,
    tip_amount,
    surge_multiplier,
    driver_gps_status,
    searching_seen_at,
    last_dispatched_at,
    payment_status
   FROM public.rides r
  WHERE (( SELECT public.is_admin() AS is_admin) OR ( SELECT public.is_marketing() AS is_marketing) OR ( SELECT public.is_operator() AS is_operator));
CREATE VIEW public.panel_driver_profiles WITH (security_barrier=true, security_invoker=false) AS  SELECT dp.id,
    dp.user_id,
    dp.is_online,
    dp.total_rides_completed,
    dp.total_rides,
    dp.status,
    dp.rating_avg,
    dp.acceptance_rate,
    dp.total_rides_offered,
    dp.city_id,
    dp.zone_id,
    dp.municipality,
    dp.province,
    dp.created_at,
    dp.approved_at,
    dp.suspended_at,
    dp.suspended_reason,
    dp.is_on_break,
    dp.auto_accept_enabled,
    dp.last_heartbeat_at,
    dp.auto_offline_at,
    dp.terms_accepted_at,
    u.full_name,
    u.phone,
    u.email,
    v.type AS vehicle_type,
    v.plate_number,
    v.make AS vehicle_make,
    v.model AS vehicle_model,
    v.color AS vehicle_color,
    v.year AS vehicle_year
   FROM ((public.driver_profiles dp
     JOIN public.users u ON ((u.id = dp.user_id)))
     LEFT JOIN LATERAL ( SELECT vh.type,
            vh.plate_number,
            vh.make,
            vh.model,
            vh.color,
            vh.year
           FROM public.vehicles vh
          WHERE ((vh.driver_id = dp.id) AND vh.is_active)
          ORDER BY vh.created_at DESC, vh.id DESC
         LIMIT 1) v ON (true))
  WHERE (( SELECT public.is_admin() AS is_admin) OR ( SELECT public.is_marketing() AS is_marketing) OR ( SELECT public.is_operator() AS is_operator));
RESET search_path;

-- ===== Privileges as in prod =====
REVOKE ALL ON FUNCTION public.get_rides_by_day(integer), public.get_rides_by_service_type(integer),
  public.get_rides_by_payment_method(integer), public.get_peak_hours(integer), public.get_platform_earnings(),
  public.get_admin_dashboard_metrics(), public.get_top_drivers(integer), public.get_driver_utilization()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_rides_by_day(integer), public.get_rides_by_service_type(integer),
  public.get_rides_by_payment_method(integer), public.get_peak_hours(integer), public.get_platform_earnings(),
  public.get_admin_dashboard_metrics(), public.get_top_drivers(integer), public.get_driver_utilization()
  TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._campaign_segment_user_ids(text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_segment_counts() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_segment_counts() TO authenticated;
REVOKE ALL ON public.panel_rides, public.panel_driver_profiles FROM PUBLIC, anon;
GRANT SELECT ON public.panel_rides, public.panel_driver_profiles TO authenticated, service_role;

-- ===== The copies are the live ones =====
DO $md5$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.get_top_drivers(integer)', 'b3b7bfa483c01f678c53b05fb35d2942'),
    ('public.get_rides_by_day(integer)', 'd3797fe1337d92a0d36baed6efc1746f'),
    ('public.get_rides_by_service_type(integer)', '9da58ac98cc6d61f46cb541a24b61bc1'),
    ('public.get_rides_by_payment_method(integer)', 'b193b4680be7c6099f4f7f2a24ee48e5'),
    ('public.get_peak_hours(integer)', '4e78381d356c0814062a0dfa49a3a7ce'),
    ('public.get_driver_utilization()', '1f4c8030ad426c728d47008afe6567fb'),
    ('public.get_platform_earnings()', 'b1acbc03666c0abc6fc106e399bd3a9a'),
    ('public.get_admin_dashboard_metrics()', '69e210b9a8c206a386f46c549897c887'),
    ('public._campaign_segment_user_ids(text,text,uuid)', '40a0f3820dcfe1d42edcf151cdc1bf44')) v(sig, m)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.sig::regprocedure) <> r.m THEN
      RAISE EXCEPTION 'scaffold: % is not the live body', r.sig;
    END IF;
  END LOOP;
  PERFORM set_config('search_path', 'pg_catalog', true);
  IF md5(pg_get_viewdef('public.panel_rides'::regclass)) <> '8c6989cdaa84779f548e7efe0ebe2ce4'
     OR md5(pg_get_viewdef('public.panel_driver_profiles'::regclass)) <> '552b909c14c563224028f51856b8694f' THEN
    RAISE EXCEPTION 'scaffold: the panel views are not the live ones';
  END IF;
END
$md5$;

-- ===== Fixture (plan §Rehearsal) =====
RESET ROLE;
DO $fx$
DECLARE
  v_tz text := public.cuba_tz(now());
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_t timestamptz := ((v_today)::timestamp + interval '10 hours') AT TIME ZONE public.cuba_tz(now());
  v_old timestamptz := ((v_today - 10)::timestamp + interval '10 hours') AT TIME ZONE public.cuba_tz(now());
  i int;
  v_id uuid;
BEGIN
  INSERT INTO public.users (id, role, full_name, is_test, created_at) VALUES
    ('11111111-0000-4000-8000-000000000001', 'customer', 'R1 real', false, now() - interval '60 days'),
    ('11111111-0000-4000-8000-000000000002', 'customer', 'R2 real', false, now() - interval '60 days'),
    ('11111111-0000-4000-8000-000000000003', 'customer', 'T1 test', true,  now() - interval '60 days'),
    ('11111111-0000-4000-8000-000000000004', 'driver',   'RD real', false, now() - interval '60 days'),
    ('11111111-0000-4000-8000-000000000005', 'driver',   'TD test', true,  now() - interval '60 days'),
    ('11111111-0000-4000-8000-000000000006', 'customer', 'T2 test', true,  now()),
    ('11111111-0000-4000-8000-000000000007', 'customer', 'R3 new real', false, now()),
    ('aaaaaaaa-0000-4000-8000-000000000001', 'admin', 'Admin', false, now() - interval '90 days'),
    ('aaaaaaaa-0000-4000-8000-000000000002', 'marketing', 'Marketing', false, now() - interval '90 days'),
    ('aaaaaaaa-0000-4000-8000-000000000003', 'operator', 'Operator', false, now() - interval '90 days');
  INSERT INTO public.driver_profiles (id, user_id, status, is_online, last_heartbeat_at, total_rides_completed) VALUES
    ('22222222-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000004', 'approved', true, now() - interval '1 minute', 12),
    ('22222222-0000-4000-8000-000000000002', '11111111-0000-4000-8000-000000000005', 'approved', true, now() - interval '1 minute', 12);
  INSERT INTO public.wallet_accounts VALUES ('00000000-0000-0000-0000-000000000001', 'platform_revenue', 99999);

  -- today
  INSERT INTO public.rides (id, created_at, completed_at, status, customer_id, driver_id, final_fare_cup) VALUES
    ('33333333-0000-4000-8000-000000000001', v_t, v_t, 'completed', '11111111-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000001', 1000),
    ('33333333-0000-4000-8000-000000000002', v_t, NULL, 'canceled', '11111111-0000-4000-8000-000000000002', '22222222-0000-4000-8000-000000000001', NULL),
    ('33333333-0000-4000-8000-000000000003', v_t, v_t, 'completed', '11111111-0000-4000-8000-000000000003', '22222222-0000-4000-8000-000000000002', 5000),
    ('33333333-0000-4000-8000-000000000004', v_t, NULL, 'searching', '11111111-0000-4000-8000-000000000003', NULL, NULL),
    ('33333333-0000-4000-8000-000000000005', v_t, v_t, 'completed', '11111111-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000002', 2000);
  INSERT INTO public.ride_pricing_snapshots VALUES
    ('33333333-0000-4000-8000-000000000001', 'final', 150),
    ('33333333-0000-4000-8000-000000000003', 'final', 750),
    ('33333333-0000-4000-8000-000000000005', 'final', 300);
  -- ten days ago: 11 for R1 with RD, 11 for T1 with TD
  FOR i IN 1..11 LOOP
    INSERT INTO public.rides (created_at, completed_at, status, customer_id, driver_id, final_fare_cup) VALUES
      (v_old, v_old, 'completed', '11111111-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000001', 100),
      (v_old, v_old, 'completed', '11111111-0000-4000-8000-000000000003', '22222222-0000-4000-8000-000000000002', 100);
  END LOOP;
END
$fx$;

-- What the segments answer with the live body, kept to compare after the migration (A12).
CREATE SCHEMA zz;
CREATE TABLE zz.segments_before AS
SELECT s.seg, a.aud, public._campaign_segment_user_ids(s.seg, a.aud, NULL) AS ids
FROM unnest(ARRAY['all','new_users','power_users','inactive','by_city','never_rode','missed_ride','lapsed']) s(seg)
CROSS JOIN unnest(ARRAY['customer','driver']) a(aud);
