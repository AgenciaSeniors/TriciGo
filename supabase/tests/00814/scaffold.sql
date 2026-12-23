-- Scaffold of 00814: a ride whose service was turned off after the request. What
-- complete_ride_and_pay needs comes from the rehearsal of 00744 and that migration, which leaves the
-- production body. The other four bodies are production's (live-bodies.sql); what they call and 00814
-- does not touch is a stub that always says yes.
\ir ../00744/scaffold.sql
SET ROLE postgres;
\ir ../../migrations/00744_ride_real_duration.sql
RESET ROLE;

CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
SET search_path = public, extensions;
SET ROLE postgres;

CREATE TABLE public.users (id uuid PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
ALTER TABLE public.driver_profiles
  ADD COLUMN status text NOT NULL DEFAULT 'approved',
  ADD COLUMN is_online boolean NOT NULL DEFAULT true,
  ADD COLUMN last_heartbeat_at timestamptz DEFAULT now(),
  ADD COLUMN custom_per_km_rate_cup integer;
ALTER TABLE public.corporate_accounts ADD COLUMN is_fleet_owner boolean NOT NULL DEFAULT false;
ALTER TABLE public.rides
  ADD CONSTRAINT rides_service_type_fkey FOREIGN KEY (service_type) REFERENCES public.service_type_configs(slug),
  ADD COLUMN estimated_fare_trc integer,
  ADD COLUMN fare_raise_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN ride_mode text NOT NULL DEFAULT 'passenger',
  ADD COLUMN is_scheduled boolean NOT NULL DEFAULT false,
  ADD COLUMN scheduled_at timestamptz,
  ADD COLUMN pickup_address text,
  ADD COLUMN pickup_location geography(Point, 4326) DEFAULT ST_SetSRID(ST_MakePoint(-82.3597, 23.1352), 4326)::geography,
  ADD COLUMN dropoff_location geography(Point, 4326) DEFAULT ST_SetSRID(ST_MakePoint(-82.3810, 23.1432), 4326)::geography;
ALTER TABLE public.ride_pricing_snapshots ADD COLUMN pre_waypoints_total integer;
CREATE TABLE public.ride_offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending', expires_at timestamptz NOT NULL DEFAULT now() + interval '1 minute', responded_at timestamptz);
CREATE TABLE public.ride_driver_exclusions (ride_id uuid, driver_profile_id uuid);
CREATE TABLE public.driver_fleets (id uuid PRIMARY KEY, corporate_account_id uuid);
CREATE TABLE public.fleet_members (fleet_id uuid, driver_id uuid, status text);
CREATE TABLE public.ride_service_proposals (ride_id uuid, status text, responded_at timestamptz);
CREATE TABLE public.admin_actions (admin_id uuid, action text, target_type text, target_id text, old_values jsonb, new_values jsonb, reason text);
CREATE TABLE public.attempts (rpc text, outcome text);
CREATE TABLE public.ride_waypoints (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  sort_order integer NOT NULL, location geography(Point, 4326) NOT NULL);

CREATE FUNCTION public.log_rpc_attempt(p_rpc text, p_caller uuid, p_target uuid, p_outcome text, p_meta jsonb) RETURNS void
  LANGUAGE sql AS $$ INSERT INTO public.attempts VALUES (p_rpc, p_outcome) $$;
CREATE FUNCTION public.driver_can_afford_commission(p_id uuid, p_fare integer) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"ok": true}'::jsonb $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() = 'a0000000-0000-4000-8000-000000000009' $$;
CREATE FUNCTION public._ride_search_open(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._ride_support_from(p_ride public.rides) RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT now() $$;
CREATE FUNCTION public._rider_has_other_active_ride(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT p_default $$;
CREATE FUNCTION public._assist_claim_or_refuse(p_id uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._ops_allow(p_ids uuid[]) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public._driver_can_serve_ride(p_id uuid, p_service text, p_cargo boolean) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._ride_refused_by_mode(p_ride public.rides, p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public._users_blocked(p_a uuid, p_b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'America/Havana'::text $$;

\ir live-bodies.sql

-- Production's grants on these (read with the bodies).
REVOKE ALL ON FUNCTION public.accept_ride_v2(uuid, uuid), public.admin_assign_ride_to_driver(uuid, uuid, text),
  public._waypoint_pricing(uuid, double precision, double precision), public.recalc_ride_estimate_with_waypoints(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_ride_v2(uuid, uuid), public.admin_assign_ride_to_driver(uuid, uuid, text) TO authenticated, service_role;
CREATE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;

INSERT INTO public.service_type_configs VALUES ('auto_standard', true, 900, 200, 45, 1450);
INSERT INTO public.users (id) SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid FROM generate_series(1, 9) n;
INSERT INTO public.driver_profiles (id, user_id) VALUES ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');
RESET ROLE;

DO $same$
DECLARE v record;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.accept_ride_v2(uuid,uuid)', 'e40e452424b7a8d8118bda121256c169'),
    ('public.admin_assign_ride_to_driver(uuid,uuid,text)', '71499ed45801a9d1fa7f3140ef9b4691'),
    ('public.complete_ride_and_pay(uuid,uuid,integer,integer)', '3a76958e01d3e525521733bebdd79a2c'),
    ('public._waypoint_pricing(uuid,double precision,double precision)', '4f31a24cb67d82b2e8dd240eb45f5501'),
    ('public.recalc_ride_estimate_with_waypoints(uuid)', '07dc4362dd5d8dff434bd950b9c8e67f'),
    ('public.tg_recalc_fare_on_waypoint_change()', 'dee7178bdff433ee931ba8bcc90b45fb')) AS b(fn, md5)
  LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = v.fn::regprocedure) IS DISTINCT FROM v.md5 THEN
      RAISE EXCEPTION 'scaffold: % is not the production body', v.fn;
    END IF;
  END LOOP;
END
$same$;
