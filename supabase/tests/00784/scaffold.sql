-- Scaffold of the rehearsal of 00784 (panel_ride_search with the test-account marks): the 00776
-- scaffold (00001, 00109, 00592, 00642, 00663, 00668) plus users.is_test and the two panel_rides
-- columns of 00777, then panel_ride_search exactly as 00776 creates it, with synthetic rows. postgres owns everything and is
-- not a superuser (as in production), so the owner-read panel views bypass the tables' RLS only as
-- their owner, and the new invoker view runs with the caller's rights.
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

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE TYPE public.user_role AS ENUM ('customer', 'driver', 'admin', 'super_admin', 'marketing', 'operator');

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  role public.user_role NOT NULL DEFAULT 'customer',
  full_name text NOT NULL DEFAULT '',
  phone text,
  email text,
  is_active boolean NOT NULL DEFAULT true,
  is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id),
  status text NOT NULL DEFAULT 'approved'
);

CREATE TABLE public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.driver_profiles(id),
  plate_number text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.rides (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT '2026-01-10T12:00:00Z',
  status text NOT NULL DEFAULT 'completed',
  customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id),
  service_type text NOT NULL DEFAULT 'triciclo_basico',
  city_id uuid,
  estimated_fare_cup integer NOT NULL DEFAULT 1000,
  final_fare_cup integer, final_fare_trc integer,
  payment_method text NOT NULL DEFAULT 'cash',
  pickup_address text NOT NULL DEFAULT 'Origen',
  dropoff_address text NOT NULL DEFAULT 'Destino',
  promo_code_id uuid, discount_amount_cup integer NOT NULL DEFAULT 0,
  shared_ride_discount_cup integer NOT NULL DEFAULT 0, dispatch_round integer NOT NULL DEFAULT 0,
  ride_mode text NOT NULL DEFAULT 'passenger', is_scheduled boolean NOT NULL DEFAULT false,
  scheduled_at timestamptz, accepted_at timestamptz, driver_arrived_at timestamptz, pickup_at timestamptz,
  arrived_at_destination_at timestamptz, completed_at timestamptz, canceled_at timestamptz, canceled_by uuid,
  cancellation_reason text, cancellation_reason_code text,
  estimated_distance_m integer, actual_distance_m integer, estimated_duration_s integer, actual_duration_s integer,
  wait_time_minutes integer, wait_time_charge_cup integer, passenger_count integer,
  shared_ride boolean NOT NULL DEFAULT false, is_split boolean NOT NULL DEFAULT false,
  corporate_account_id uuid, partner_place_id uuid, partner_discount_cup integer NOT NULL DEFAULT 0,
  tip_amount integer, surge_multiplier numeric, driver_gps_status text, searching_seen_at timestamptz,
  last_dispatched_at timestamptz, payment_status text,
  share_token text, pickup_location text
);

-- Helpers: current_user_role reads as its owner (00517), the role checks return false without a
-- subject (00592, 00642, 00668).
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
GRANT EXECUTE ON FUNCTION public.is_admin(), public.is_marketing(), public.is_operator() TO anon, authenticated, service_role;

-- users: the SELECT policies of 00001, 00109, 00642 and 00668 (the generated operator one), plus a
-- restrictive fixture policy that hides one customer from everybody but that customer, to prove
-- the new view keeps the caller's RLS on its passenger lookup without losing the ride.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select_own ON public.users FOR SELECT USING (id = (SELECT auth.uid()) OR public.is_admin());
CREATE POLICY users_admin_select ON public.users FOR SELECT USING (public.is_admin());
CREATE POLICY users_select_marketing ON public.users FOR SELECT TO authenticated USING ((SELECT public.is_marketing()));
CREATE POLICY users_select_operator ON public.users FOR SELECT TO authenticated USING ((SELECT public.is_operator()));
CREATE POLICY users_hide_fixture ON public.users AS RESTRICTIVE FOR SELECT
  USING (id <> 'c0000000-0000-4000-8000-0000000000c2' OR id = (SELECT auth.uid()));
GRANT SELECT ON public.users TO anon, authenticated, service_role;

-- The raw tables are not the caller's gate: own rows only (the panel views read them as owner).
ALTER TABLE public.rides ENABLE ROW LEVEL SECURITY;
CREATE POLICY r_select_own ON public.rides FOR SELECT USING (customer_id = (SELECT auth.uid()));
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY dp_select_own ON public.driver_profiles FOR SELECT USING (user_id = (SELECT auth.uid()));
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.rides, public.driver_profiles TO authenticated, service_role;

-- The two panel views, owner-read with the three-helper gate of 00668 (fields kept to what
-- panel_ride_search reads, the vehicle's one-row lateral and the canceled_by_role expression).
CREATE VIEW public.panel_rides WITH (security_barrier = true, security_invoker = false) AS
SELECT r.id, r.created_at, r.status, r.customer_id, r.driver_id, r.service_type, r.city_id,
       r.estimated_fare_cup, r.final_fare_cup, r.final_fare_trc, r.payment_method,
       r.pickup_address, r.dropoff_address, r.promo_code_id, r.discount_amount_cup,
       r.shared_ride_discount_cup, r.dispatch_round,
       r.ride_mode, r.is_scheduled, r.scheduled_at, r.accepted_at, r.driver_arrived_at, r.pickup_at,
       r.arrived_at_destination_at, r.completed_at, r.canceled_at, r.canceled_by,
       CASE WHEN r.status <> 'canceled' THEN NULL
            WHEN r.canceled_by IS NULL THEN 'system'
            WHEN r.canceled_by = r.customer_id THEN 'customer'
            ELSE 'unknown' END AS canceled_by_role,
       r.cancellation_reason, r.cancellation_reason_code,
       r.estimated_distance_m, r.actual_distance_m, r.estimated_duration_s, r.actual_duration_s,
       r.wait_time_minutes, r.wait_time_charge_cup, r.passenger_count, r.shared_ride, r.is_split,
       r.corporate_account_id, r.partner_place_id, r.partner_discount_cup, r.tip_amount,
       r.surge_multiplier, r.driver_gps_status, r.searching_seen_at, r.last_dispatched_at,
       r.payment_status,
    EXISTS (SELECT 1 FROM public.users cu WHERE cu.id = r.customer_id AND cu.is_test) AS customer_is_test,
    EXISTS (SELECT 1 FROM public.driver_profiles xdp JOIN public.users du ON du.id = xdp.user_id WHERE xdp.id = r.driver_id AND du.is_test) AS driver_is_test
FROM public.rides r
WHERE (( SELECT public.is_admin() AS is_admin) OR ( SELECT public.is_marketing() AS is_marketing) OR ( SELECT public.is_operator() AS is_operator));

CREATE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS
SELECT dp.id, dp.user_id, dp.status, u.full_name, u.phone, u.email, v.plate_number
FROM public.driver_profiles dp
JOIN public.users u ON u.id = dp.user_id
LEFT JOIN LATERAL (
  SELECT vh.plate_number FROM public.vehicles vh
  WHERE vh.driver_id = dp.id AND vh.is_active ORDER BY vh.created_at DESC, vh.id DESC LIMIT 1
) v ON true
WHERE (( SELECT public.is_admin() AS is_admin) OR ( SELECT public.is_marketing() AS is_marketing) OR ( SELECT public.is_operator() AS is_operator));

REVOKE ALL ON public.panel_rides, public.panel_driver_profiles FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.panel_rides, public.panel_driver_profiles TO authenticated, service_role;

-- Synthetic rows. Callers: one per panel role, a customer, a second ordinary customer.
INSERT INTO public.users (id, role, full_name, phone, email) VALUES
  ('a0000000-0000-4000-8000-0000000000a1', 'admin',       'Admin Prueba',     '+5355559001', 'admin@example.invalid'),
  ('a0000000-0000-4000-8000-0000000000a2', 'super_admin', 'Super Prueba',     '+5355559002', 'super@example.invalid'),
  ('a0000000-0000-4000-8000-0000000000a3', 'marketing',   'Marketing Prueba', '+5355559003', 'mkt@example.invalid'),
  ('a0000000-0000-4000-8000-0000000000a4', 'operator',    'Operador Prueba',  '+5355559004', 'ops@example.invalid'),
  ('c0000000-0000-4000-8000-0000000000c1', 'customer',    'Luz Prueba',       '+5355550100', 'n15+qa@example.invalid'),
  ('c0000000-0000-4000-8000-0000000000c2', 'customer',    'Oculta Prueba',    '+5355550500', NULL),
  ('c0000000-0000-4000-8000-0000000000c3', 'customer',    'Otro Pasajero',    '+5355550400', NULL),
  ('c0000000-0000-4000-8000-0000000000c4', 'customer',    'Luz Prueba',       '+5355550600', NULL),
  ('d0000000-0000-4000-8000-0000000000d1', 'driver',      'Sol Prueba',       '+5355550200', 'sol@example.invalid'),
  ('d0000000-0000-4000-8000-0000000000d2', 'driver',      'Luz Prueba',       '+5355550300', NULL);
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('e0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000d1'),
  ('e0000000-0000-4000-8000-0000000000e2', 'd0000000-0000-4000-8000-0000000000d2');
-- Two vehicles for one driver: the lateral LIMIT 1 keeps one row per profile.
INSERT INTO public.vehicles (driver_id, plate_number) VALUES
  ('e0000000-0000-4000-8000-0000000000e1', 'P001'), ('e0000000-0000-4000-8000-0000000000e1', 'P002');

INSERT INTO public.rides (id, customer_id, driver_id, pickup_address, dropoff_address, service_type, ride_mode, payment_method) VALUES
  -- R1: A (Luz + Sol), B (no driver, comma address), C (Luz + Luz), D (dropoff-only match).
  ('10000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1', 'Calle 1', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  ('10000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Hotel, Nacional', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  ('10000000-0000-4000-8000-00000000000c', 'c0000000-0000-4000-8000-0000000000c4', 'e0000000-0000-4000-8000-0000000000e2', 'Calle 3', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  ('10000000-0000-4000-8000-00000000000d', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Calle 4', 'Plaza Vieja', 'triciclo_basico', 'passenger', 'cash'),
  -- R2: a code whose prefix is A's passenger phone digits, and the inclusive bounds of f1a2b3c4.
  ('55550100-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Calle 5', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  ('f1a2b3c4-0000-0000-0000-000000000000', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Calle 6', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  ('f1a2b3c4-ffff-ffff-ffff-ffffffffffff', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Calle 7', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  ('f1a2b3c3-ffff-ffff-ffff-ffffffffffff', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Calle 8', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  ('f1a2b3c5-0000-0000-0000-000000000000', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Calle 9', 'Destino', 'triciclo_basico', 'passenger', 'cash'),
  -- R3: service, mode and payment rows; only the second carries the party-free term "Zeta Unica".
  ('30000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Filtro 1', 'Destino', 'moto_standard', 'cargo', 'mixed'),
  ('30000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Filtro 2', 'Zeta Unica', 'moto_standard', 'passenger', 'mixed'),
  ('30000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Filtro 3', 'Destino', 'auto_standard', 'cargo', 'cash'),
  ('30000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Filtro 4', 'Destino', 'mensajeria', 'passenger', 'cash'),
  ('30000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Filtro 5', 'Destino', 'triciclo_cargo', 'passenger', 'cash'),
  ('30000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Filtro 6', 'Destino', 'auto_standard', 'passenger', 'stripe'),
  ('30000000-0000-4000-8000-000000000007', 'c0000000-0000-4000-8000-0000000000c3', NULL, 'Filtro 7', 'Destino', 'auto_standard', 'passenger', 'tropipay'),
  -- A ride of the hidden customer: it stays in the panel, with no readable passenger.
  ('40000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-0000000000c2', NULL, 'Calle Oculta', 'Destino', 'triciclo_basico', 'passenger', 'cash');

-- A test customer (c3 is ordinary) and a test driver, for the marks.
UPDATE public.users SET is_test = true WHERE id IN ('c0000000-0000-4000-8000-0000000000c4', 'd0000000-0000-4000-8000-0000000000d1');

-- panel_ride_search exactly as 00776 creates it (production before 00784).
CREATE OR REPLACE VIEW public.panel_ride_search
WITH (security_invoker = true, security_barrier = true) AS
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
       d.full_name AS driver_name, d.phone AS driver_phone
FROM public.panel_rides r
LEFT JOIN public.users c ON c.id = r.customer_id
LEFT JOIN public.panel_driver_profiles d ON d.id = r.driver_id
WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());

REVOKE ALL ON public.panel_ride_search FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.panel_ride_search TO authenticated;
GRANT SELECT ON public.panel_ride_search TO service_role;

RESET ROLE;

-- The two existing views' definitions before the migration, to prove it leaves them as they are.
CREATE SCHEMA scaffold;
CREATE TABLE scaffold.viewdefs AS
SELECT c.relname::text AS name, md5(pg_get_viewdef(c.oid)) AS def_md5, c.reloptions::text AS options
FROM pg_class c WHERE c.oid IN ('public.panel_rides'::regclass, 'public.panel_driver_profiles'::regclass);
GRANT USAGE ON SCHEMA scaffold TO PUBLIC;
GRANT SELECT ON scaffold.viewdefs TO PUBLIC;
