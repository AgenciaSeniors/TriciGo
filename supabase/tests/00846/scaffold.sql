-- Scaffold of the 00846 rehearsal: the one of 00845 with that migration applied, plus the price
-- tables with the columns the quote reads and a weather that reads one value.
-- The rates and bands come from fare-cases.json (run.sh runs psql in this folder). Company A is in the
-- pilot with 2,000 CUP: Ana and Beto are its admins, Cora its employee. B is Dani's and is not in it.
\ir ../00845/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
\ir ../../migrations/00845_business_account_and_staff_credit.sql
CREATE TABLE public.service_type_configs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE, is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL, per_minute_rate_cup integer NOT NULL, min_fare_cup integer NOT NULL);
CREATE TABLE public.pricing_rules (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), derived_from uuid UNIQUE, zone_id uuid, service_type text NOT NULL,
  time_window_start time, time_window_end time, day_of_week integer[], is_active boolean NOT NULL DEFAULT true,
  base_fare_cup integer NOT NULL, per_km_rate_cup integer NOT NULL, per_minute_rate_cup integer NOT NULL, min_fare_cup integer NOT NULL);
CREATE FUNCTION public.get_weather_surge() RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_catalog
AS $$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM platform_config WHERE key = 'weather_surge_multiplier'), 1) $$;
RESET SESSION AUTHORIZATION;

\ir ../00845/cron.sql
\set fixture `cat fare-cases.json`
CREATE TABLE rehearsal_cases AS SELECT * FROM ROWS FROM (jsonb_to_recordset((:'fixture'::jsonb)->'cases')
  AS (name text, service text, at timestamptz, distance_m integer, duration_s integer, surge numeric, fare integer)) WITH ORDINALITY
  AS c(name, service, at, distance_m, duration_s, surge, fare, n);
INSERT INTO public.service_type_configs (slug, is_active, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup)
  SELECT slug, is_active, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup
  FROM jsonb_populate_recordset(NULL::public.service_type_configs, (:'fixture'::jsonb)->'services');
INSERT INTO public.pricing_rules (id, service_type, time_window_start, time_window_end, day_of_week, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup)
  SELECT id, service_type, time_window_start, time_window_end, day_of_week, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup
  FROM jsonb_populate_recordset(NULL::public.pricing_rules, (:'fixture'::jsonb)->'bands');
-- What must never set the price: a band of a zone (00725) and one that is off.
INSERT INTO public.pricing_rules (service_type, zone_id, is_active, day_of_week, time_window_start, time_window_end, base_fare_cup, per_km_rate_cup, per_minute_rate_cup, min_fare_cup) VALUES
  ('moto_standard', gen_random_uuid(), true, '{0,1,2,3,4,5,6}', '00:00', '23:59:59', 1, 1, 1, 77777),
  ('moto_standard', NULL, false, '{0,1,2,3,4,5,6}', '00:00', '23:59:59', 1, 1, 1, 88888);

SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000005', false);
SELECT public.admin_credit_business('aaaaaaaa-0000-4000-8000-00000000000a', 2000, 'Transfer 0001', 'Recibo 17');
SELECT set_config('request.jwt.claim.sub', '', false);
