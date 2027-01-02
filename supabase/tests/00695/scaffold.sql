-- Scaffold of the rehearsal of migration 00695 (the pickup in the support alert title).
-- Every object belongs to a non-superuser role named postgres, as in prod. The three functions are
-- the live bodies (2026-11-21): _support_alert_text is the 00683 body (md5 9ed7dc5f…), the one the
-- migration's guard expects, with prod's grants (no client may run it).
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
END
$roles$;
GRANT anon, authenticated, service_role, postgres TO CURRENT_USER;
GRANT anon, authenticated, service_role TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT CREATE ON SCHEMA public TO postgres;

SET ROLE postgres;
CREATE TABLE public.service_type_configs (
  slug    text PRIMARY KEY,
  name_es text
);
CREATE TABLE public.rides (
  id              uuid PRIMARY KEY,
  service_type    text NOT NULL,
  ride_mode       text NOT NULL DEFAULT 'passenger',
  pickup_address  text,
  dropoff_address text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  scheduled_at    timestamptz
);

CREATE OR REPLACE FUNCTION public._ride_short_code(p_ride_id uuid)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT upper(left(p_ride_id::text, 8)) $function$;

CREATE OR REPLACE FUNCTION public._ride_type_label(p_service_type text, p_ride_mode text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN p_ride_mode = 'cargo' THEN 'Envío · ' ELSE '' END
      || COALESCE((SELECT NULLIF(btrim(c.name_es), '') FROM public.service_type_configs c
                    WHERE c.slug = p_service_type),
                  NULLIF(btrim(p_service_type), ''),
                  '—')
$function$;

CREATE OR REPLACE FUNCTION public._support_alert_text(p_ride_id uuid, p_kind text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'title', CASE WHEN p_kind = 'help' THEN 'Pasajero pide ayuda · ' ELSE 'Viaje sin conductor · ' END
             || public._ride_type_label(r.service_type, r.ride_mode) || ' · ' || public._ride_short_code(r.id),
    'body', 'Espera ' || GREATEST(0, floor(extract(epoch FROM now() - GREATEST(r.created_at, r.scheduled_at)) / 60))::int
            || ' min · ' || left(COALESCE(r.pickup_address, '—'), 60) || ' → ' || left(COALESCE(r.dropoff_address, '—'), 60))
  FROM public.rides r
  WHERE r.id = p_ride_id;
$function$;
REVOKE ALL ON FUNCTION public._support_alert_text(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._support_alert_text(uuid, text) TO service_role;
RESET ROLE;

-- Rides: a plain one asking for help 3 minutes ago, one with a long pickup, one with blank
-- addresses, and a delivery.
INSERT INTO public.service_type_configs (slug, name_es) VALUES ('moto_standard', 'Moto');
INSERT INTO public.rides (id, service_type, ride_mode, pickup_address, dropoff_address, created_at) VALUES
  ('f1a2b3c4-0000-0000-0000-000000000001', 'moto_standard', 'passenger',
   'Calle 23 e/ L y M, Vedado', 'Hotel Nacional de Cuba', now() - interval '3 minutes'),
  ('f1a2b3c4-0000-0000-0000-000000000002', 'moto_standard', 'passenger',
   'Avenida Salvador Allende entre Calle Infanta y Calle Belascoaín, Centro Habana', 'Hotel Nacional de Cuba', now()),
  ('f1a2b3c4-0000-0000-0000-000000000003', 'moto_standard', 'passenger', '  ', '', now()),
  ('f1a2b3c4-0000-0000-0000-000000000004', 'moto_standard', 'cargo',
   'Calle 23 e/ L y M, Vedado', 'Hotel Nacional de Cuba', now());
