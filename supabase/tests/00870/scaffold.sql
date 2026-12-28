-- Reuse TG-90's real snapshot, reprice, waypoint and completion contracts.
\ir ../00868/scaffold.sql
CREATE SCHEMA tg33_fixture AUTHORIZATION postgres;
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00868_scheduled_ride_reprice.sql
ALTER TABLE public.pricing_rules ADD COLUMN IF NOT EXISTS zone_id uuid;  -- as in production: always null (00725)
ALTER TABLE public.platform_config ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
ALTER TABLE public.wallet_accounts ADD COLUMN IF NOT EXISTS corporate_account_id uuid;  -- 00845
ALTER TABLE public.users ADD COLUMN is_test boolean NOT NULL DEFAULT false;
INSERT INTO public.platform_config(key,value) VALUES('weather_manual_surge_until','null'),('weather_manual_surge_multiplier','1.7') ON CONFLICT DO NOTHING;
CREATE TABLE public.business_quotes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),corporate_account_id uuid,requested_by uuid,service_type text,
 pickup_lat double precision,pickup_lng double precision,dropoff_lat double precision,dropoff_lng double precision,
 distance_m integer,duration_s integer,route_source text,surge_multiplier numeric,fare_cup integer,
 created_at timestamptz DEFAULT now(),expires_at timestamptz DEFAULT now()+interval '10 minutes',ride_id uuid
);
-- Membership belongs to the unchanged 00846 boundary; this rehearsal exercises its real price and issuer.
CREATE FUNCTION public.business_quote_check(uuid,uuid) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
SET check_function_bodies=off;
\ir live-bodies.sql
SET check_function_bodies=on;
REVOKE ALL ON FUNCTION public._business_quote_fare(text,integer,integer,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public._business_quote_fare(text,integer,integer,timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text) TO service_role;
\ir legacy-counter.sql
ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_driver ON public.driver_profiles FOR SELECT TO authenticated USING(user_id=auth.uid());
-- What every pickup is served until 00870, Matanzas included: Havana's forecast. Two slots, in case the hour turns.
INSERT INTO public.weather_forecast_slots
 SELECT date_bin(interval '3 hours',now()+interval '10 minutes','2000-01-01'::timestamptz)+n*interval '3 hours',1.7,0.8,'rain','centro','[]',now()
 FROM generate_series(0,1) n;
CREATE TABLE tg33_fixture.unchanged AS SELECT oid::regprocedure::text AS fn,md5(prosrc) AS hash FROM pg_proc
 WHERE oid IN ('public.get_weather_surge()'::regprocedure,'public.count_online_drivers(integer)'::regprocedure,
 'public.complete_ride_and_pay(uuid,uuid,integer,integer)'::regprocedure,'public.tg_rides_validate_estimated_fare()'::regprocedure,
 'public.get_weather_forecast_surge(timestamptz)'::regprocedure);
RESET SESSION AUTHORIZATION;
