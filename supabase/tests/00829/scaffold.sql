-- Scaffold of the rehearsal of 00829: production on 2026-12-24 for what prices the stops of a ride.
-- It is the scaffold of 00795 (rides, stops, the estimate snapshot and their live bodies) plus the
-- migrations that came after, applied from their own files, and the switch. The end checks that the
-- two functions 00829 replaces are production's, to the byte.
\ir ../00795/scaffold.sql

-- Production's tariff per km that day (service_type_configs).
TRUNCATE public.service_type_configs;
INSERT INTO public.service_type_configs VALUES ('moto_standard', 403, true), ('moto_deportiva', 403, true), ('triciclo_basico', 501, true),
  ('triciclo_premium', 602, false), ('bicicleta_envio', 322, true), ('auto_standard', 1158, true), ('auto_confort', 1602, true), ('mensajeria', 499, true);
ALTER TABLE public.service_type_configs OWNER TO postgres;
GRANT SELECT ON public.service_type_configs TO anon, authenticated, service_role;

CREATE TABLE public.feature_flags (key text PRIMARY KEY, value boolean NOT NULL DEFAULT false);
ALTER TABLE public.feature_flags OWNER TO postgres;
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
CREATE POLICY ff_select ON public.feature_flags FOR SELECT USING (true);
GRANT SELECT ON public.feature_flags TO anon, authenticated, service_role;

SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00633_preview_stops_surcharge.sql
\ir ../../migrations/00795_stop_trip_length.sql
RESET SESSION AUTHORIZATION;
SET client_min_messages = warning;
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid);
ALTER TABLE public.driver_profiles OWNER TO postgres;
ALTER TABLE public.rides ADD COLUMN customer_id uuid, ADD COLUMN driver_id uuid;
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00387_waypoint_preview_authz_nullsafe.sql
-- Production's copy of that function has no comment inside.
DO $x$ BEGIN
  EXECUTE regexp_replace(pg_get_functiondef('public.estimate_waypoint_surcharge_preview(uuid, double precision, double precision)'::regprocedure),
    E'\n  -- [^\n]*', '', 'g');
END $x$;
-- The line of 00816 in _waypoint_pricing (its other functions are not needed here).
DO $x$ BEGIN
  EXECUTE replace(pg_get_functiondef('public._waypoint_pricing(uuid, double precision, double precision)'::regprocedure),
    '       WHERE slug = v_ride.service_type AND is_active = true LIMIT 1)',
    '       WHERE slug = v_ride.service_type LIMIT 1)  -- 00816: off or not');
END $x$;
-- 00813 has the line of the bay; only its shape is read here.
CREATE FUNCTION public._vehicle_bay_detour_km(text, geography, geography) RETURNS numeric LANGUAGE sql AS $$
  SELECT 1.0 WHERE 'LINESTRING(-82.357 23.4, -82.357 23.15, -82.352 23.144, -82.346 23.139, -82.343 23.133, -82.342 23.124, -82.3425 23.1185)' <> '' $$;
-- Stand-in for tg_rides_create_estimate_snapshot: like it, it names the columns it writes and runs
-- as the owner.
CREATE FUNCTION public.tg_stand_in_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, distance_m, duration_s, subtotal, total)
  VALUES (NEW.id, 'estimate', NEW.estimated_distance_m, NEW.estimated_duration_s, NEW.estimated_fare_cup, NEW.estimated_fare_cup);
  RETURN NULL;
END $$;
RESET SESSION AUTHORIZATION;
CREATE TRIGGER rides_create_estimate_snapshot AFTER INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_stand_in_snapshot();

-- A ride requested before the migration, with a stop across the bay: 1,684 + 1,266 CUP.
INSERT INTO public.rides (id, status, service_type, pickup_location, dropoff_location, estimated_distance_m, estimated_duration_s, estimated_fare_cup)
VALUES ('b0000000-0000-4000-8000-000000000001', 'in_progress', 'triciclo_basico', 'POINT(-82.35193 23.14118)', 'POINT(-82.3549 23.1408)', 400, 80, 1684);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location) VALUES ('b0000000-0000-4000-8000-000000000001', 0, 'POINT(-82.35621 23.15072)');

-- The two functions as they were, to compare with.
CREATE SCHEMA before;
GRANT USAGE ON SCHEMA before TO PUBLIC;
DO $x$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public._waypoint_pricing(uuid, double precision, double precision)',
      'public.preview_stops_surcharge(text, double precision, double precision, double precision, double precision, jsonb, numeric)'] LOOP
    EXECUTE replace(pg_get_functiondef(f::regprocedure), 'FUNCTION public.', 'FUNCTION before.');
  END LOOP;
END $x$;

DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._waypoint_pricing(uuid, double precision, double precision)'::regprocedure) <> 'eea411ce6aeacbdcae95285270166fba'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.estimate_waypoint_surcharge_preview(uuid, double precision, double precision)'::regprocedure) <> '83f331bfe7be4ed20b1ee3a9e22d3b5f'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure) <> '6aeb8724195c124f266c974b3767acf5' THEN
    RAISE EXCEPTION 'scaffold: not the production bodies';
  END IF;
END
$md5$;
