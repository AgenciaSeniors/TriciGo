-- What 00798 reads on top of the campaign chain (see run.sh): PostGIS in public as in production, the
-- pickup point of a ride, the province polygons and the columns of promotions a code needs. Then the
-- people of the checks.
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS postgis SCHEMA public;
CREATE SCHEMA zz AUTHORIZATION postgres;
SET ROLE postgres;

ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS pickup_location geography(Point, 4326);
CREATE INDEX IF NOT EXISTS idx_rides_customer_status ON public.rides (customer_id, status, created_at DESC);
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending_verification';

-- Columns, keys and row security as in production (00254).
CREATE TABLE public.cuba_admin_areas (
  id bigint PRIMARY KEY,
  osm_id bigint NOT NULL UNIQUE,
  admin_level integer NOT NULL,
  name text NOT NULL,
  name_es text,
  iso_code text,
  parent_province_iso text,
  geom geometry NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_cuba_admin_areas_geom ON public.cuba_admin_areas USING gist (geom);
ALTER TABLE public.cuba_admin_areas ENABLE ROW LEVEL SECURITY;

-- LIVE policies and trigger of promotions are not needed here: only the owner deletes in the checks,
-- and marketing's guard (00666) is rehearsed in its own folder.
ALTER TABLE public.promotions ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

INSERT INTO public.platform_config (key, value) VALUES ('support_alert_after_s', '60'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
INSERT INTO public.cities (id, name) VALUES ('c1000000-0000-4000-8000-000000000001', 'La Habana');

-- Squares, not Cuba. La Habana (id 2) and Artemisa (id 15) share the line x = -82.5. A municipality
-- (level 6) lies inside La Habana and a province without a code sits in the east.
INSERT INTO public.cuba_admin_areas (id, osm_id, admin_level, name, name_es, iso_code, geom) VALUES
  (1,  101, 6, 'Playa',     'Playa',     NULL,    ST_MakeEnvelope(-82.45, 23.0, -82.40, 23.1, 4326)),
  (2,  102, 4, 'La Habana', 'La Habana', 'CU-03', ST_MakeEnvelope(-82.5, 22.9, -82.1, 23.2, 4326)),
  (15, 115, 4, 'Artemisa',  'Artemisa',  'CU-15', ST_MakeEnvelope(-83.2, 22.5, -82.5, 23.2, 4326)),
  (16, 116, 4, 'Mayabeque', 'Mayabeque', 'CU-16', ST_MakeEnvelope(-82.1, 22.5, -81.6, 23.2, 4326)),
  (4,  104, 4, 'Pinar del Río', 'Pinar del Río', 'CU-01', ST_MakeEnvelope(-84.9, 21.8, -83.2, 22.9, 4326)),
  (30, 130, 4, 'Sin código', 'Sin código', NULL,  ST_MakeEnvelope(-75.0, 20.0, -74.5, 20.5, 4326));

-- One account with its rides, oldest first: 'lng,lat,status,age' for each one.
CREATE FUNCTION zz.person(p_n int, p_name text, p_rides text[] DEFAULT '{}', p_role public.user_role DEFAULT 'customer',
                          p_profile text DEFAULT NULL, p_test boolean DEFAULT false, p_active boolean DEFAULT true,
                          p_city uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid := ('70000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid;
  v_ride text;
  f text[];
BEGIN
  INSERT INTO auth.users (id) VALUES (v_id);
  INSERT INTO public.users (id, full_name, role, is_active, is_test, city_id, created_at, email, email_verified_at)
  VALUES (v_id, p_name, p_role, p_active, p_test, p_city, now() - make_interval(days => 100, mins => p_n),
          lower(p_name) || '@example.test', CASE WHEN p_name = 'HAV' THEN now() END);
  IF p_profile IS NOT NULL THEN
    INSERT INTO public.driver_profiles (user_id, status) VALUES (v_id, p_profile);
  END IF;
  FOREACH v_ride IN ARRAY p_rides LOOP
    f := string_to_array(v_ride, ',');
    INSERT INTO public.rides (customer_id, status, created_at, pickup_location)
    VALUES (v_id, f[3], now() - f[4]::interval, ST_SetSRID(ST_MakePoint(f[1]::float8, f[2]::float8), 4326)::geography);
  END LOOP;
END
$$;
SELECT zz.person(1,  'HAV',  ARRAY['-82.38,23.12,completed,3 days']);
SELECT zz.person(2,  'MOV',  ARRAY['-82.38,23.12,completed,9 days', '-82.8,22.8,canceled,1 day']);
-- The newest request is the first row inserted: the answer cannot depend on the order in the table.
SELECT zz.person(3,  'BACK', ARRAY['-82.38,23.12,searching,1 hour', '-82.8,22.8,completed,40 days']);
SELECT zz.person(4,  'NONE');
SELECT zz.person(5,  'OUT',  ARRAY['-82.38,23.12,completed,9 days', '-46.6,-23.5,canceled,2 days']);
SELECT zz.person(6,  'LINE', ARRAY['-82.5,23.0,completed,2 days']);
SELECT zz.person(7,  'NOCODE', ARRAY['-74.7,20.2,completed,2 days']);
SELECT zz.person(8,  'TOWN', ARRAY['-82.42,23.05,completed,2 days'], p_city => 'c1000000-0000-4000-8000-000000000001');
SELECT zz.person(9,  'EAST', ARRAY['-81.9,22.9,disputed,2 days']);
-- Never in a passenger campaign: a driver applicant, a test account, a blocked one, a driver.
SELECT zz.person(20, 'APPLICANT', ARRAY['-82.38,23.12,completed,3 days'], p_profile => 'under_review');
SELECT zz.person(21, 'TEST',      ARRAY['-82.38,23.12,completed,3 days'], p_test => true);
SELECT zz.person(22, 'BLOCKED',   ARRAY['-82.38,23.12,completed,3 days'], p_active => false);
SELECT zz.person(23, 'DRIVER',    ARRAY['-82.38,23.12,completed,3 days'], 'driver', 'approved');
-- The callers.
SELECT zz.person(31, 'ADMIN', '{}', 'admin');
SELECT zz.person(32, 'MARKETING', '{}', 'marketing');
SELECT zz.person(33, 'OPERATOR', '{}', 'operator');

INSERT INTO public.promotions (id, code) VALUES
  ('91000000-0000-4000-8000-0000000000a1', 'PENDIENTE'), ('91000000-0000-4000-8000-0000000000a2', 'CARRERA'),
  ('91000000-0000-4000-8000-0000000000a3', 'ENVIANDO'),  ('91000000-0000-4000-8000-0000000000a4', 'ENVIADA'),
  ('91000000-0000-4000-8000-0000000000a5', 'SUELTA');
INSERT INTO public.campaigns (id, name, segment_type, segment_city_id, message_title, message_body, promo_code_id, status, scheduled_at) VALUES
  ('99000000-0000-4000-8000-0000000000a1', 'Fin de semana', 'all', NULL, 't', 'b', '91000000-0000-4000-8000-0000000000a1', 'scheduled', now() + interval '1 day'),
  ('99000000-0000-4000-8000-0000000000a3', 'Saliendo', 'all', NULL, 't', 'b', '91000000-0000-4000-8000-0000000000a3', 'sending', now()),
  ('99000000-0000-4000-8000-0000000000a4', 'Vieja', 'all', NULL, 't', 'b', '91000000-0000-4000-8000-0000000000a4', 'sent', now() - interval '1 day'),
  ('99000000-0000-4000-8000-0000000000a5', 'Cancelada', 'all', NULL, 't', 'b', '91000000-0000-4000-8000-0000000000a4', 'cancelled', now()),
  -- Saved with the old segment: it has to keep working.
  ('99000000-0000-4000-8000-0000000000c1', 'Por ciudad', 'by_city', 'c1000000-0000-4000-8000-000000000001', 't', 'b', NULL, 'scheduled', now() + interval '1 day');

-- The names behind some ids, sorted, so a check compares exactly who and not only how many.
CREATE FUNCTION zz.names(p_ids uuid[]) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT COALESCE(string_agg(u.full_name, ',' ORDER BY u.full_name COLLATE "C"), '-')
    FROM public.users u WHERE u.id = ANY (p_ids)
$$;
CREATE FUNCTION zz.id(p_name text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT u.id FROM public.users u WHERE u.full_name = p_name
$$;
GRANT USAGE ON SCHEMA zz TO PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA zz TO PUBLIC;
RESET ROLE;
