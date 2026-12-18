-- Added to the 00683 rehearsal's scaffold (tables, support functions, stubs) for 00739: what the
-- dispatch and the notices read. Loaded after 00683, 00688 and 00695.
-- PostGIS stand-ins: points are text 'POINT(lng lat)' and every driver is near (ST_DWithin true).
CREATE SCHEMA net AUTHORIZATION postgres;
SET ROLE postgres;

CREATE DOMAIN public.geography AS text;
CREATE DOMAIN public.geometry AS text;
CREATE FUNCTION public.st_x(g public.geometry) RETURNS double precision LANGUAGE sql IMMUTABLE
  AS $f$ SELECT split_part(btrim(g, 'POINT()'), ' ', 1)::double precision $f$;
CREATE FUNCTION public.st_y(g public.geometry) RETURNS double precision LANGUAGE sql IMMUTABLE
  AS $f$ SELECT split_part(btrim(g, 'POINT()'), ' ', 2)::double precision $f$;
CREATE FUNCTION public.st_dwithin(a text, b text, d double precision) RETURNS boolean LANGUAGE sql IMMUTABLE
  AS $f$ SELECT true $f$;

-- Every request, with its label; a raw net.http_post is labelled 'net'.
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
  headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql
  SET search_path = public, pg_catalog
  AS $f$ INSERT INTO public.test_pushes (label, body) VALUES ('net', body) RETURNING id $f$;

-- What pg_net keeps of each answer, and the rider's inbox.
CREATE TABLE net._http_response (id bigint, status_code integer, content text, timed_out boolean, error_msg text,
  created timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, type text NOT NULL,
  title text NOT NULL, body text NOT NULL, data jsonb, read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE public.rides
  ADD COLUMN fare_raise_cup integer NOT NULL DEFAULT 0, ADD COLUMN fare_raise_pct integer NOT NULL DEFAULT 0,
  ADD COLUMN fare_raised_at timestamptz;
ALTER TABLE public.ride_offers ADD CONSTRAINT ride_offers_ride_id_driver_profile_id_key UNIQUE (ride_id, driver_profile_id);
ALTER TABLE public.delivery_details
  ADD COLUMN package_category text, ADD COLUMN estimated_weight_kg numeric, ADD COLUMN package_length_cm integer,
  ADD COLUMN package_width_cm integer, ADD COLUMN package_height_cm integer;
ALTER TABLE public.vehicles
  ADD COLUMN accepts_cargo boolean NOT NULL DEFAULT false, ADD COLUMN accepted_cargo_categories text[],
  ADD COLUMN max_cargo_weight_kg numeric, ADD COLUMN max_cargo_length_cm integer,
  ADD COLUMN max_cargo_width_cm integer, ADD COLUMN max_cargo_height_cm integer;
CREATE TABLE public.customer_profiles (user_id uuid NOT NULL, rating_avg numeric NOT NULL DEFAULT 5);
CREATE TABLE public.cancellation_fee_configs (service_type text PRIMARY KEY, free_cancel_window_s integer NOT NULL,
  is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.cancellation_rating_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, ride_id uuid,
  rating_value numeric, role_at_event text, reason text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX cancellation_rating_events_user_ride ON public.cancellation_rating_events (user_id, ride_id) WHERE ride_id IS NOT NULL;
CREATE TABLE public.user_blocks (blocker_id uuid NOT NULL, blocked_id uuid NOT NULL);
CREATE TABLE public.driver_reactivation_pushes (driver_profile_id uuid PRIMARY KEY,
  last_pushed_at timestamptz NOT NULL DEFAULT now(), push_day date, pushes_today integer NOT NULL DEFAULT 0,
  ignored_streak integer NOT NULL DEFAULT 0);
CREATE TABLE public.ride_splits (ride_id uuid NOT NULL);
CREATE TABLE public.wallet_accounts (user_id uuid, account_type text, balance integer, held_balance integer);
CREATE TABLE public.missed_ride_auto_apologies (ride_id uuid PRIMARY KEY, user_id uuid, outcome text, grant_id uuid, ticket_id uuid);
CREATE TABLE public.promotion_grants (id uuid, user_id uuid, source text);
CREATE TABLE auth.users (id uuid PRIMARY KEY, phone text, phone_confirmed_at timestamptz);

CREATE FUNCTION public._md_driver_allowed(p_driver uuid, p_label text) RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$;
CREATE FUNCTION public._dispatch_same_test_world(p_a uuid, p_b uuid) RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$;
CREATE FUNCTION public._fare_raise_amount(p_base integer, p_pct integer) RETURNS integer LANGUAGE sql IMMUTABLE
  AS $f$ SELECT ceil(p_base * p_pct / 100.0)::int $f$;
CREATE FUNCTION public.get_driver_user_id(p_id uuid) RETURNS uuid LANGUAGE sql STABLE
  AS $f$ SELECT user_id FROM public.driver_profiles WHERE id = p_id $f$;
CREATE FUNCTION public.cuba_tz(p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $cuba_tz$ SELECT CASE WHEN p_at >= timestamptz '2026-11-01 05:00:00+00' AND p_at < timestamptz '2027-11-07 05:00:00+00' THEN 'America/Santo_Domingo' ELSE 'America/Havana' END $cuba_tz$;

-- Every online driver, and the radius dispatch_ride asked for.
CREATE TABLE public.test_searches (radius_m integer);
CREATE FUNCTION public.find_best_drivers(p_pickup_lat double precision, p_pickup_lng double precision,
  p_service_type text, p_limit integer, p_radius_m integer, p_is_delivery boolean, p_estimated_trip_distance_m integer,
  p_package_category text, p_estimated_weight_kg numeric, p_package_length_cm integer, p_package_width_cm integer,
  p_package_height_cm integer, p_corporate_account_id uuid)
 RETURNS TABLE(id uuid, user_id uuid, distance_m double precision, match_score numeric, rating numeric,
               acceptance_rate numeric, composite double precision)
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $f$
  INSERT INTO public.test_searches VALUES (p_radius_m);
  SELECT dp.id, dp.user_id, 800::double precision, 1.0, 4.8, 0.9, 0.75::double precision
  FROM public.driver_profiles dp WHERE dp.is_online
$f$;

INSERT INTO public.platform_config (key, value) VALUES
  ('dispatch_stage1_seconds', '45'), ('dispatch_stage1_radius_m', '8000'), ('dispatch_max_radius_m', '50000'),
  ('offer_ttl_seconds', '60'), ('support_alert_after_s', '60'), ('fare_raise_enabled', 'true'),
  ('fare_raise_after_s', '45'), ('fare_raise_steps_pct', '[10,20,30]'),
  ('missed_ride_auto_apology_since', '"2026-01-01T00:00:00Z"')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

SELECT cron.schedule('activate-scheduled-rides', '*/5 * * * *', ' SELECT activate_scheduled_rides(); ');

-- The INSERT trigger of rides that matters here, with prod's body (00655) and name.
CREATE FUNCTION public.tg_rides_normalize_scheduling() RETURNS trigger LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  NEW.is_scheduled := (NEW.scheduled_at IS NOT NULL AND NEW.scheduled_at > now());
  NEW.scheduled_notified := false;
  NEW.estimated_fare_trc := NEW.estimated_fare_cup;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rides_normalize_scheduling BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_normalize_scheduling();
-- As prod after 00769: a slot per rider and kind (own ride, ride for a guest).
ALTER TABLE public.rides ADD COLUMN requester_rides_along boolean NOT NULL DEFAULT true;
CREATE UNIQUE INDEX rides_one_active_per_customer_slot ON public.rides (customer_id, requester_rides_along)
  WHERE status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
    AND NOT (COALESCE(is_scheduled, false) AND NOT COALESCE(scheduled_notified, false));
RESET ROLE;
