-- PostgREST rehearsal of the panel lists (TG-145 C, review reservation R1). Runs after
-- ../scaffold.sql and supabase/migrations/00776_panel_ride_search.sql, on a disposable database.
-- Adds what PostgREST needs (the authenticator role, auth.uid() as Supabase reads it) and the
-- synthetic rows of the plan's cases U2, U3, T1, R1-R4 plus a broad term matching 1,100 people.
-- Synthetic data only. Never run against production or a Supabase project.
SET client_min_messages = warning;

-- PostgREST logs in as authenticator and switches to the JWT's role, as on Supabase.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
    CREATE ROLE authenticator LOGIN NOINHERIT;
  END IF;
END
$roles$;
GRANT anon, authenticated, service_role TO authenticator;
-- Supabase's limits per role (the eight-second count timeout the review asks about).
ALTER ROLE authenticated SET statement_timeout = '8s';
ALTER ROLE anon SET statement_timeout = '3s';

-- auth.uid() as Supabase defines it: the legacy GUC, else the sub of request.jwt.claims, which is
-- what PostgREST 12 sets. The scaffold's version reads only the legacy GUC.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                   (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;

SET ROLE postgres;

-- U2: a second address that is a near miss; a marketing member for the Team tab is a3 (scaffold).
INSERT INTO public.users (id, role, full_name, phone, email) VALUES
  ('b2000000-0000-4000-8000-000000000001', 'customer', 'Casi Igual', '+5356660001', 'n15-qa@example.invalid');

-- U3: placeholder, null, blank and a real phone_ address, distinct names; a nameless account.
INSERT INTO public.users (id, role, full_name, phone, email) VALUES
  ('b3000000-0000-4000-8000-000000000001', 'customer', 'Relleno Uno',  '+5356660011', ' PHONE_55550100@TRICIGO.APP '),
  ('b3000000-0000-4000-8000-000000000002', 'customer', 'Nulo Dos',     '+5356660012', NULL),
  ('b3000000-0000-4000-8000-000000000003', 'customer', 'Blanco Tres',  '+5356660013', ''),
  ('b3000000-0000-4000-8000-000000000004', 'customer', 'Real Cuatro',  '+5356660014', 'phone_test@example.invalid'),
  ('12345678-0000-4000-8000-000000000005', 'customer', '',             NULL,          NULL);

-- T1: one match and one near miss per literal, on the users list (names).
INSERT INTO public.users (id, role, full_name, phone, email) VALUES
  ('b1000000-0000-4000-8000-000000000001', 'customer', 'Pérez, Ana',        '+5356660021', NULL),
  ('b1000000-0000-4000-8000-000000000002', 'customer', 'Pérez Ana',         '+5356660022', NULL),
  ('b1000000-0000-4000-8000-000000000003', 'customer', 'el "Flaco"',        '+5356660023', NULL),
  ('b1000000-0000-4000-8000-000000000004', 'customer', 'el Flaco',          '+5356660024', NULL),
  ('b1000000-0000-4000-8000-000000000005', 'customer', 'A%_,(")',           '+5356660025', NULL),
  ('b1000000-0000-4000-8000-000000000006', 'customer', 'AXY,(")',           '+5356660026', NULL),
  ('b1000000-0000-4000-8000-000000000007', 'customer', 'C:\Uno',            '+5356660027', NULL),
  ('b1000000-0000-4000-8000-000000000008', 'customer', 'C:Uno',             '+5356660028', NULL),
  ('b1000000-0000-4000-8000-000000000009', 'customer', 'Hotel (Nacional)',  '+5356660029', NULL),
  ('b1000000-0000-4000-8000-00000000000a', 'customer', 'Hotel Nacional',    '+5356660030', NULL),
  ('b1000000-0000-4000-8000-00000000000b', 'customer', 'Xa.bX',             '+5356660031', NULL),
  ('b1000000-0000-4000-8000-00000000000c', 'customer', 'XaxbX',             '+5356660032', NULL),
  ('b1000000-0000-4000-8000-00000000000d', 'customer', 'Estrella *',        '+5356660033', NULL),
  ('b1000000-0000-4000-8000-00000000000e', 'customer', 'Estrella',          '+5356660034', NULL);

-- T1 on the rides list: the same literals in the pickup address, rides of c3 (no driver).
INSERT INTO public.rides (id, customer_id, pickup_address) VALUES
  ('71000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-0000000000c3', 'Pérez, Ana'),
  ('71000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-0000000000c3', 'Pérez Ana'),
  ('71000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-0000000000c3', 'el "Flaco"'),
  ('71000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-0000000000c3', 'el Flaco'),
  ('71000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-0000000000c3', 'A%_,(")'),
  ('71000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-0000000000c3', 'AXY,(")'),
  ('71000000-0000-4000-8000-000000000007', 'c0000000-0000-4000-8000-0000000000c3', 'C:\Uno'),
  ('71000000-0000-4000-8000-000000000008', 'c0000000-0000-4000-8000-0000000000c3', 'C:Uno'),
  ('71000000-0000-4000-8000-000000000009', 'c0000000-0000-4000-8000-0000000000c3', 'Hotel (Nacional)'),
  ('71000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-0000000000c3', 'Xa.bX'),
  ('71000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000c3', 'XaxbX'),
  ('71000000-0000-4000-8000-00000000000c', 'c0000000-0000-4000-8000-0000000000c3', 'Estrella *'),
  ('71000000-0000-4000-8000-00000000000d', 'c0000000-0000-4000-8000-0000000000c3', 'Estrella');
-- ('Hotel, Nacional' of scaffold ride B is the near miss of 'Hotel (Nacional)'.)

-- R4 users: 61 rows with the newest tied created_at; the 21 with the highest ids match "Ronda".
INSERT INTO public.users (id, role, full_name, phone, email, created_at)
SELECT ('b4000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'customer',
       CASE WHEN g >= 40 THEN 'Ronda Usuario ' ELSE 'Lote Usuario ' END || lpad(g::text, 2, '0'),
       '+53570000' || lpad(g::text, 2, '0'), NULL, '2027-01-01T00:00:00Z'
FROM generate_series(0, 60) g;

-- R4 rides: fixture city, completed, Jan 10 2026 in Havana = [05:00 Jan 10, 05:00 Jan 11) UTC.
-- 40 "Lote" rides then 20 "Ronda" rides tied at 15:00Z (ids above the Lote ones), one "Ronda" at
-- exactly 05:00Z (inclusive bound), and two "Ronda" decoys just outside the Havana day.
INSERT INTO public.rides (id, customer_id, status, city_id, created_at, pickup_address, estimated_fare_cup)
SELECT ('74000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'c0000000-0000-4000-8000-0000000000c3',
       'completed', '99999999-0000-4000-8000-000000000001',
       CASE WHEN g = 60 THEN timestamptz '2026-01-10T05:00:00Z' ELSE timestamptz '2026-01-10T15:00:00Z' END,
       CASE WHEN g >= 40 THEN 'Ronda Viaje ' ELSE 'Lote Viaje ' END || lpad(g::text, 2, '0'),
       1000 + (g % 3) * 500
FROM generate_series(0, 60) g;
INSERT INTO public.rides (id, customer_id, status, city_id, created_at, pickup_address) VALUES
  ('74000000-0000-4000-8000-0000000000f1', 'c0000000-0000-4000-8000-0000000000c3', 'completed', '99999999-0000-4000-8000-000000000001', '2026-01-10T04:59:59.999Z', 'Ronda Antes'),
  ('74000000-0000-4000-8000-0000000000f2', 'c0000000-0000-4000-8000-0000000000c3', 'completed', '99999999-0000-4000-8000-000000000001', '2026-01-11T05:00:00Z', 'Ronda Despues'),
  ('74000000-0000-4000-8000-0000000000f3', 'c0000000-0000-4000-8000-0000000000c3', 'canceled',  '99999999-0000-4000-8000-000000000001', '2026-01-10T15:00:00Z', 'Ronda Cancelado');

-- Broad term: 1,100 people named "Masa Persona NNNN", each with one ride (passenger-name match).
INSERT INTO public.users (id, role, full_name, phone, email)
SELECT ('b9000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'customer',
       'Masa Persona ' || lpad(g::text, 4, '0'), '+535800' || lpad(g::text, 4, '0'),
       'masa' || lpad(g::text, 4, '0') || '@example.invalid'
FROM generate_series(1, 1100) g;
INSERT INTO public.rides (id, customer_id, pickup_address, created_at)
SELECT ('79000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
       ('b9000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'Origen', '2025-06-01T12:00:00Z'
FROM generate_series(1, 1100) g;

RESET ROLE;
ANALYZE;
