-- Scaffold of the rehearsal of 00880 (rides by province): PostGIS in public, the tables the two panel
-- views and the report read, panel_rides and panel_ride_search exactly as production has them (00777,
-- 00784: the migration checks their md5), the province rule of the campaigns (00798) and the hourly
-- record of who was online (00621). postgres owns everything and is not a superuser, as in production.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE SCHEMA zz AUTHORIZATION postgres;

SET ROLE postgres;
CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress',
                                        'arrived_at_destination', 'completed', 'canceled', 'disputed');

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  role public.user_role NOT NULL DEFAULT 'customer',
  full_name text NOT NULL DEFAULT '',
  phone text,
  is_test boolean NOT NULL DEFAULT false
);
CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE REFERENCES public.users(id),
  province text
);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  status public.ride_status NOT NULL DEFAULT 'searching',
  customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id),
  service_type text NOT NULL DEFAULT 'triciclo_basico',
  city_id uuid, estimated_fare_cup integer, final_fare_cup integer, final_fare_trc integer,
  payment_method text NOT NULL DEFAULT 'cash',
  pickup_address text NOT NULL DEFAULT 'Origen', dropoff_address text NOT NULL DEFAULT 'Destino',
  promo_code_id uuid, discount_amount_cup integer, shared_ride_discount_cup integer, dispatch_round integer,
  ride_mode text NOT NULL DEFAULT 'passenger', is_scheduled boolean, scheduled_at timestamptz, accepted_at timestamptz,
  driver_arrived_at timestamptz, pickup_at timestamptz, arrived_at_destination_at timestamptz,
  completed_at timestamptz, canceled_at timestamptz, canceled_by uuid,
  cancellation_reason text, cancellation_reason_code text,
  estimated_distance_m integer, actual_distance_m integer, estimated_duration_s integer, actual_duration_s integer,
  wait_time_minutes integer, wait_time_charge_cup integer, passenger_count integer, shared_ride boolean,
  is_split boolean, corporate_account_id uuid, partner_place_id uuid, partner_discount_cup integer, tip_amount integer,
  surge_multiplier numeric, driver_gps_status text, searching_seen_at timestamptz, last_dispatched_at timestamptz,
  payment_status text,
  share_token text,
  pickup_location geography(Point, 4326) NOT NULL
);

-- The province polygons: columns, index and row security as in production (00254).
CREATE TABLE public.cuba_admin_areas (
  id bigint PRIMARY KEY, osm_id bigint NOT NULL UNIQUE, admin_level integer NOT NULL, name text NOT NULL,
  name_es text, iso_code text, parent_province_iso text, geom geometry NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_cuba_admin_areas_geom ON public.cuba_admin_areas USING gist (geom);
ALTER TABLE public.cuba_admin_areas ENABLE ROW LEVEL SECURITY;

-- 00621 and 00576.
CREATE TABLE public.driver_online_hourly (
  hour_start timestamptz PRIMARY KEY, driver_ids uuid[] NOT NULL DEFAULT '{}',
  drivers_online integer GENERATED ALWAYS AS (cardinality(driver_ids)) STORED, computed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.driver_online_hourly ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.driver_heartbeat_log (driver_profile_id uuid NOT NULL, beat_at timestamptz NOT NULL, is_online boolean NOT NULL);
ALTER TABLE public.driver_heartbeat_log ENABLE ROW LEVEL SECURITY;

-- The role checks: false without a session (00592, 00642, 00668).
CREATE FUNCTION public.current_user_role() RETURNS public.user_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT role FROM public.users WHERE id = auth.uid() $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE AS
$$ BEGIN IF auth.uid() IS NULL THEN RETURN false; END IF;
   RETURN coalesce(public.current_user_role() IN ('admin', 'super_admin'), false); END $$;
CREATE FUNCTION public.is_marketing() RETURNS boolean LANGUAGE plpgsql STABLE AS
$$ BEGIN IF auth.uid() IS NULL THEN RETURN false; END IF;
   RETURN coalesce(public.current_user_role() = 'marketing', false); END $$;
CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE plpgsql STABLE AS
$$ BEGIN IF auth.uid() IS NULL THEN RETURN false; END IF;
   RETURN coalesce(public.current_user_role() = 'operator', false); END $$;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select ON public.users FOR SELECT
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator()));
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select_own ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()));
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.users, public.rides, public.driver_profiles TO authenticated, service_role;

-- LIVE: pg_get_viewdef of production on 2027-01-02, with search_path = pg_catalog.
CREATE VIEW public.panel_rides WITH (security_barrier = true, security_invoker = false) AS
 SELECT id,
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
    payment_status,
    (EXISTS ( SELECT 1
           FROM public.users cu
          WHERE ((cu.id = r.customer_id) AND cu.is_test))) AS customer_is_test,
    (EXISTS ( SELECT 1
           FROM (public.driver_profiles xdp
             JOIN public.users du ON ((du.id = xdp.user_id)))
          WHERE ((xdp.id = r.driver_id) AND du.is_test))) AS driver_is_test
   FROM public.rides r
  WHERE (( SELECT public.is_admin() AS is_admin) OR ( SELECT public.is_marketing() AS is_marketing) OR ( SELECT public.is_operator() AS is_operator));

-- Only what panel_ride_search reads of it.
CREATE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS
SELECT dp.id, dp.user_id, u.full_name, u.phone
  FROM public.driver_profiles dp JOIN public.users u ON u.id = dp.user_id
 WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());

-- As 00784 leaves it.
CREATE VIEW public.panel_ride_search WITH (security_invoker = true, security_barrier = true) AS
SELECT r.id, r.created_at, r.status, r.customer_id, r.driver_id, r.service_type, r.city_id,
       r.estimated_fare_cup, r.final_fare_cup, r.final_fare_trc, r.payment_method,
       r.pickup_address, r.dropoff_address, r.promo_code_id, r.discount_amount_cup,
       r.shared_ride_discount_cup, r.dispatch_round,
       r.ride_mode, r.is_scheduled, r.scheduled_at, r.accepted_at, r.driver_arrived_at, r.pickup_at,
       r.arrived_at_destination_at, r.completed_at, r.canceled_at, r.canceled_by, r.canceled_by_role,
       r.cancellation_reason, r.cancellation_reason_code,
       r.estimated_distance_m, r.actual_distance_m, r.estimated_duration_s, r.actual_duration_s,
       r.wait_time_minutes, r.wait_time_charge_cup, r.passenger_count, r.shared_ride, r.is_split,
       r.corporate_account_id, r.partner_place_id, r.partner_discount_cup, r.tip_amount,
       r.surge_multiplier, r.driver_gps_status, r.searching_seen_at, r.last_dispatched_at,
       r.payment_status,
       c.full_name AS passenger_name, c.phone AS passenger_phone,
       d.full_name AS driver_name, d.phone AS driver_phone,
       r.customer_is_test, r.driver_is_test
FROM public.panel_rides r
LEFT JOIN public.users c ON c.id = r.customer_id
LEFT JOIN public.panel_driver_profiles d ON d.id = r.driver_id
WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());

REVOKE ALL ON public.panel_rides, public.panel_driver_profiles, public.panel_ride_search FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.panel_rides, public.panel_driver_profiles, public.panel_ride_search TO authenticated, service_role;

-- LIVE body of 00798: the province of a person's last pickup. The new column has to agree with it.
CREATE FUNCTION public._last_pickup_provinces(p_user_ids uuid[])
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
REVOKE ALL ON FUNCTION public._last_pickup_provinces(uuid[]) FROM PUBLIC, anon, authenticated, service_role;

-- Squares, not Cuba. La Habana (id 2) and Artemisa (id 15) share the line x = -82.5. A municipality
-- (level 6, lowest id) lies inside La Habana, and a province without a code sits in the east.
INSERT INTO public.cuba_admin_areas (id, osm_id, admin_level, name, name_es, iso_code, geom) VALUES
  (1,  101, 6, 'Playa',     'Playa',     NULL,    ST_MakeEnvelope(-82.45, 23.0, -82.40, 23.1, 4326)),
  (2,  102, 4, 'La Habana', 'La Habana', 'CU-03', ST_MakeEnvelope(-82.5, 22.9, -82.1, 23.2, 4326)),
  (4,  104, 4, 'Matanzas',  'Matanzas',  'CU-04', ST_MakeEnvelope(-81.7, 22.3, -80.6, 23.2, 4326)),
  (15, 115, 4, 'Artemisa',  'Artemisa',  'CU-15', ST_MakeEnvelope(-83.2, 22.5, -82.5, 23.2, 4326)),
  (30, 130, 4, 'Sin código', 'Sin código', NULL,  ST_MakeEnvelope(-75.0, 20.0, -74.5, 20.5, 4326));

-- The callers and the drivers. The user of driver N has the same number as the profile.
INSERT INTO public.users (id, role, full_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin', 'ADMIN'), ('a0000000-0000-4000-8000-000000000002', 'super_admin', 'SUPER'),
  ('a0000000-0000-4000-8000-000000000003', 'marketing', 'MARKETING'), ('a0000000-0000-4000-8000-000000000004', 'operator', 'OPERATOR'),
  ('a0000000-0000-4000-8000-000000000005', 'customer', 'CUSTOMER'), ('a0000000-0000-4000-8000-000000000006', 'driver', 'DRIVER');
CREATE FUNCTION zz.d(p_n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('d0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
INSERT INTO public.users (id, role, full_name, is_test)
  SELECT zz.d(100 + n), 'driver', 'D' || n, n = 5 FROM generate_series(1, 9) n;
INSERT INTO public.driver_profiles (id, user_id, province)
  SELECT zz.d(n), zz.d(100 + n), p
    FROM (VALUES (1, 'la_habana'), (2, 'matanzas'), (3, 'matanzas'), (4, NULL), (5, 'matanzas'), (6, 'matanzas'),
                 (7, 'camaguey'), (8, 'holguin'), (9, 'granma')) v(n, p);

-- One customer per ride, named like the ride.
CREATE FUNCTION zz.ride(p_name text, p_lng float8, p_lat float8, p_status text, p_at timestamptz, p_driver int DEFAULT NULL, p_test boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.users (id, full_name, is_test) VALUES (v_id, p_name, p_test);
  INSERT INTO public.rides (customer_id, driver_id, status, created_at, pickup_location, pickup_address)
  VALUES (v_id, CASE WHEN p_driver IS NOT NULL THEN zz.d(p_driver) END, p_status::public.ride_status, p_at,
          ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography, p_name);
END $$;
-- The period of the checks is 2026-12-01 05:00 to 2026-12-31 05:00 UTC (Havana days).
SELECT zz.ride('H1', -82.30, 23.05, 'completed', '2026-12-10 12:00Z', 1);
SELECT zz.ride('H2', -82.42, 23.05, 'canceled',  '2026-12-10 12:00Z');       -- also inside a municipality
SELECT zz.ride('H3', -82.30, 23.05, 'canceled',  '2026-12-11 12:00Z', 1);    -- a driver had it
SELECT zz.ride('H4', -82.30, 23.05, 'searching', '2026-12-30 23:00Z');
SELECT zz.ride('M1', -81.00, 23.00, 'canceled',  '2026-12-12 12:00Z');
SELECT zz.ride('M2', -81.00, 23.00, 'completed', '2026-12-13 12:00Z', 2);
SELECT zz.ride('LINE', -82.50, 23.00, 'canceled', '2026-12-14 12:00Z');      -- the line between two provinces
SELECT zz.ride('SEA',  -79.00, 24.00, 'canceled', '2026-12-15 12:00Z');      -- outside every polygon
SELECT zz.ride('NOCODE', -74.70, 20.20, 'in_progress', '2026-12-15 12:00Z', 2);
SELECT zz.ride('TEST', -81.00, 23.00, 'completed', '2026-12-16 12:00Z', 2, true);
SELECT zz.ride('FIRST', -82.30, 23.05, 'completed', '2026-12-01 05:00Z', 1);
SELECT zz.ride('BEFORE', -81.00, 23.00, 'completed', '2026-12-01 04:59:59.999Z', 2);
SELECT zz.ride('AFTER',  -81.00, 23.00, 'completed', '2026-12-31 05:00Z', 2);

-- Who was online. The hourly job got to 20:00 of the last day; from 21:00 on there is only the log.
INSERT INTO public.driver_online_hourly (hour_start, driver_ids) VALUES
  ('2026-11-15 10:00Z', ARRAY[zz.d(6)]),                              -- D6 only before the period
  ('2026-12-01 05:00Z', ARRAY[zz.d(1)]),
  ('2026-12-10 12:00Z', ARRAY[zz.d(1), zz.d(2), zz.d(4), zz.d(5)]),   -- D4 without a province, D5 a test account
  ('2026-12-10 13:00Z', ARRAY[zz.d(2)]),                              -- D2 twice: counted once
  ('2026-12-30 20:00Z', '{}');
INSERT INTO public.driver_heartbeat_log (driver_profile_id, beat_at, is_online) VALUES
  (zz.d(3), '2026-12-30 21:30Z', true),
  (zz.d(7), '2026-12-30 21:31Z', false),                              -- not online
  (zz.d(8), '2026-12-30 20:30Z', true),                               -- an hour the job already added up
  (zz.d(9), '2026-12-31 05:00Z', true);                               -- after the period

CREATE FUNCTION zz.id(p_name text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS
$$ SELECT u.id FROM public.users u WHERE u.full_name = p_name $$;
-- What the migration must leave as it is.
CREATE TABLE zz.before AS
  SELECT c.relname::text AS name, array_agg(a.attname::text ORDER BY a.attnum) AS cols, c.relacl::text AS acl, c.reloptions::text AS options
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
   WHERE c.oid IN ('public.panel_rides'::regclass, 'public.panel_ride_search'::regclass, 'public.rides'::regclass)
   GROUP BY c.oid, c.relname, c.relacl, c.reloptions;
GRANT USAGE ON SCHEMA zz TO PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA zz TO PUBLIC;
RESET ROLE;
