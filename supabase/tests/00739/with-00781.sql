-- The composite rehearsal of 00739 with 00781 (TG-4): what 00781 reads and patches, added to the
-- 00739 scaffold (00683 tables, 00739 extras, live bodies, after-00753). Loaded by composite.sh, as the
-- superuser, after fresh(); the bodies come from supabase/tests/00781/live-bodies.sql (filtered by
-- composite.sh: the three bodies both migrations patch are already here, from after-00753.sql and
-- live-bodies.sql, with the same production md5).
-- PostGIS stays as the 00739 scaffold has it (text stand-ins): the composite checks the patches and the
-- support paths, not dispatch geometry.
SET client_min_messages = warning;
ALTER TYPE public.vehicle_type ADD VALUE IF NOT EXISTS 'bicicleta';
DO $t$ BEGIN
  IF to_regtype('public.document_type') IS NULL THEN
    CREATE TYPE public.document_type AS ENUM ('national_id', 'drivers_license', 'vehicle_registration', 'selfie',
      'vehicle_photo', 'operating_license');
  END IF;
END $t$;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_sign_in_at timestamptz;

SET ROLE postgres;
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS year integer NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS capacity integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS public.driver_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL, document_type public.document_type NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(), is_verified boolean NOT NULL DEFAULT false, verified_at timestamptz,
  rejection_reason text);
CREATE TABLE IF NOT EXISTS public.driver_outreach_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_profile_id uuid, admin_id uuid, channel text, note text,
  created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.user_devices (user_id uuid);
CREATE TABLE IF NOT EXISTS public.moto_deportiva_pilots (driver_profile_id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.nearby_vehicle_salt (id integer PRIMARY KEY, salt text);
CREATE TABLE IF NOT EXISTS public.cities (id uuid PRIMARY KEY, is_active boolean);
CREATE TABLE IF NOT EXISTS public.dead_driver_releases (
  ride_id uuid PRIMARY KEY, driver_profile_id uuid NOT NULL, released_at timestamptz NOT NULL DEFAULT now(),
  reclaimed_at timestamptz, accepted_at timestamptz, driver_custom_rate_cup integer, proximity_pickup_notified_at timestamptz);
CREATE TABLE IF NOT EXISTS public.test_http_calls (id bigserial PRIMARY KEY, label text, body jsonb);
INSERT INTO public.service_type_configs (slug, name_es, name_en) VALUES
  ('moto_standard', 'Moto', 'Moto'), ('bicicleta_envio', 'Bicicleta', 'Bicycle'), ('mensajeria', 'Mensajería', 'Delivery')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public._driver_offers_paused(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public._moto_deportiva_is_on() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE OR REPLACE FUNCTION public.is_marketing() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
DO $f$ BEGIN
  IF to_regprocedure('public.get_offer_package(uuid)') IS NULL THEN
    EXECUTE 'CREATE FUNCTION public.get_offer_package(p_ride_id uuid) RETURNS TABLE (estimated_weight_kg numeric)
             LANGUAGE sql AS $b$ SELECT NULL::numeric WHERE false $b$';
  END IF;
  IF to_regprocedure('public.is_operator()') IS NULL THEN
    EXECUTE 'CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE sql STABLE AS $b$ SELECT false $b$';
  END IF;
  IF to_regprocedure('public._vehicle_serves_ride(uuid,uuid,text)') IS NULL THEN
    EXECUTE 'CREATE FUNCTION public._vehicle_serves_ride(p_vehicle_id uuid, p_driver_id uuid, p_service_type text)
             RETURNS boolean LANGUAGE sql STABLE AS $b$ SELECT true $b$';
  END IF;
END $f$;

CREATE OR REPLACE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS
SELECT dp.id, dp.user_id, dp.status, u.full_name, v.type AS vehicle_type, v.plate_number, v.make AS vehicle_make,
       v.model AS vehicle_model, v.color AS vehicle_color, v.year AS vehicle_year
FROM public.driver_profiles dp
JOIN public.users u ON u.id = dp.user_id
LEFT JOIN LATERAL (
  SELECT vh.type, vh.plate_number, vh.make, vh.model, vh.color, vh.year FROM public.vehicles vh
  WHERE vh.driver_id = dp.id AND vh.is_active ORDER BY vh.created_at DESC, vh.id DESC LIMIT 1) v ON true
WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());

-- 00781 patches the production find_best_drivers; the 00739 stand-in is put back by composite.sh once
-- both migrations ran (the stand-in returns another table type, so it is dropped here).
DROP FUNCTION public.find_best_drivers(double precision, double precision, text, integer, integer, boolean, integer, text,
  numeric, integer, integer, integer, uuid);
DROP FUNCTION IF EXISTS public._md_driver_allowed(uuid, text);
DROP FUNCTION IF EXISTS public._driver_can_serve_ride(uuid, text, boolean);
RESET ROLE;
