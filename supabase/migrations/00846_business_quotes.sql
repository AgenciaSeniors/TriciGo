-- ============================================================
-- 00846 (TG-445, slice S5 of TG-5) — the server sets the price of a pilot shipment
--
-- WHY
--   The apps work out the fare and declare it. The database only has a floor and a ceiling that
--   leaves room for any vehicle and any route, and the weather multiplier in it is also declared:
--   an employee could declare 116,910 CUP for a shipment of 1,250, and the business pays it.
--   (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P1-1.)
--
-- WHAT
--   1. business_quotes: a price the server gave, to one employee, for one route and one vehicle,
--      for ten minutes. Booking (S7) will take the id of a quote and nothing else about money.
--   2. _business_quote_fare(): the fare of a route the way the apps show it: the band of Cuba's
--      clock, the minimum, and the weather. supabase/tests/00846/fare-cases.json has the cases
--      that both have to give (the apps: packages/api, businessQuoteFare.test.ts).
--   3. issue_business_quote(): who may ask, the price, and whether the business has the money: yes
--      or no. (Somebody who asks many times can work the balance out: whether that is fine for an
--      employee is Eduardo's to say.) Only for the Edge Function quote-business-delivery, which
--      knows who is asking and measures the route itself.
--
-- From A to B, for now, as the pilot starts: no stops and nothing for later. The cap per ride and
-- the monthly budget are checked when booking (S7). Nothing consumes a quote yet.
-- Needs 00845 and 00780 (the bicycle's bands: pricing_rules.derived_from) applied.
-- Rehearsal: supabase/tests/00846/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

CREATE TABLE IF NOT EXISTS public.business_quotes (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  requested_by         uuid NOT NULL REFERENCES public.users(id),
  service_type         text NOT NULL,
  pickup_lat           double precision NOT NULL,
  pickup_lng           double precision NOT NULL,
  dropoff_lat          double precision NOT NULL,
  dropoff_lng          double precision NOT NULL,
  distance_m           integer NOT NULL CHECK (distance_m BETWEEN 1 AND 200000),
  duration_s           integer NOT NULL CHECK (duration_s BETWEEN 1 AND 86400),
  route_source         text NOT NULL CHECK (route_source IN ('mapbox', 'osrm', 'estimate')),
  surge_multiplier     numeric NOT NULL CHECK (surge_multiplier BETWEEN 1 AND 3),
  fare_cup             integer NOT NULL CHECK (fare_cup > 0),
  created_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  ride_id              uuid UNIQUE REFERENCES public.rides(id)
);
COMMENT ON TABLE public.business_quotes IS
  '00846: prices the server gave for shipments of a pilot business. ride_id is the shipment booked with it (S7), one at most. Written only by issue_business_quote(). The cron job prune-business-quotes deletes the unused ones a day after they expire.';
CREATE INDEX IF NOT EXISTS business_quotes_unused_idx ON public.business_quotes (expires_at) WHERE ride_id IS NULL;
ALTER TABLE public.business_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_quotes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_quotes TO service_role;

-- The fare of a route. No row when the service is off.
CREATE OR REPLACE FUNCTION public._business_quote_fare(
  p_service_type text, p_distance_m integer, p_duration_s integer, p_at timestamptz DEFAULT now())
 RETURNS TABLE(fare_cup integer, surge_multiplier numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH clock AS (  -- to the minute, as the apps read it
    SELECT date_trunc('minute', p_at AT TIME ZONE public.cuba_tz(p_at)) AS cuba
  ), band AS (
    SELECT pr.base_fare_cup, pr.per_km_rate_cup, pr.per_minute_rate_cup, pr.min_fare_cup
    FROM public.pricing_rules pr, clock c
    WHERE pr.service_type = p_service_type AND pr.is_active AND pr.zone_id IS NULL
      AND (pr.time_window_start IS NULL OR pr.time_window_end IS NULL OR
           CASE WHEN pr.time_window_start <= pr.time_window_end
                THEN c.cuba::time >= pr.time_window_start AND c.cuba::time < pr.time_window_end
                ELSE c.cuba::time >= pr.time_window_start OR c.cuba::time < pr.time_window_end END)
      AND (COALESCE(array_length(pr.day_of_week, 1), 0) = 0 OR EXTRACT(dow FROM c.cuba)::int = ANY (pr.day_of_week))
    ORDER BY (CASE WHEN COALESCE(array_length(pr.day_of_week, 1), 0) > 0 THEN 0 ELSE 2 END)  -- the order of 00780
           + (CASE WHEN pr.time_window_start IS NOT NULL AND pr.time_window_end IS NOT NULL THEN 0 ELSE 1 END),
             COALESCE(pr.derived_from, pr.id)
    LIMIT 1
  ), rates AS (
    SELECT * FROM band
    UNION ALL
    SELECT s.base_fare_cup, s.per_km_rate_cup, s.per_minute_rate_cup, s.min_fare_cup
    FROM public.service_type_configs s WHERE s.slug = p_service_type AND NOT EXISTS (SELECT 1 FROM band)
  ), weather AS (SELECT public.get_weather_surge() AS x)
  SELECT round(GREATEST(round(r.base_fare_cup + p_distance_m / 1000.0 * r.per_km_rate_cup
                              + p_duration_s / 60.0 * r.per_minute_rate_cup), r.min_fare_cup) * w.x)::integer, w.x
  FROM rates r, weather w
  WHERE EXISTS (SELECT 1 FROM public.service_type_configs s WHERE s.slug = p_service_type AND s.is_active);
$function$;

-- May this person ask for shipments of this business? The Edge Function asks before it measures the
-- route, so that nobody else uses our routers.
CREATE OR REPLACE FUNCTION public.business_quote_check(p_user_id uuid, p_account_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_status  text;
  v_allowed text[];
BEGIN
  -- Who does not belong learns nothing about the company.
  SELECT ca.status, ca.allowed_service_types INTO v_status, v_allowed
  FROM public.corporate_accounts ca
  JOIN public.corporate_employees e ON e.corporate_account_id = ca.id AND e.user_id = p_user_id AND e.is_active
  JOIN public.users u ON u.id = e.user_id AND u.is_active
  WHERE ca.id = p_account_id;
  IF v_status IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No perteneces a este negocio.', DETAIL = 'not_business_member';
  END IF;
  IF NOT public._business_pilot_enrolled(p_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este negocio todavía no hace envíos con saldo.', DETAIL = 'business_not_in_pilot';
  END IF;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio no está aprobado para pedir envíos.', DETAIL = 'corporate_not_approved';
  END IF;
  -- The rule of 00722: a shipment is 'mensajeria', and an empty list pays everything.
  IF COALESCE(cardinality(v_allowed), 0) > 0 AND NOT v_allowed && ARRAY['mensajeria', 'triciclo_cargo'] THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio no paga envíos.', DETAIL = 'corporate_service_type_not_allowed';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.issue_business_quote(
  p_user_id uuid, p_account_id uuid, p_service_type text,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision,
  p_distance_m integer, p_duration_s integer, p_route_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_fare    integer;
  v_surge   numeric;
  v_quote   public.business_quotes;
BEGIN
  PERFORM public.business_quote_check(p_user_id, p_account_id);

  -- The vehicles that carry shipments; the bicycle once it is open to everybody (00780).
  IF p_service_type IN ('moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort')
     OR (p_service_type = 'bicicleta_envio' AND EXISTS (SELECT 1 FROM public.platform_config
           WHERE key = 'bicicleta_public' AND lower(btrim(value #>> '{}')) = 'true')) THEN
    SELECT f.fare_cup, f.surge_multiplier INTO v_fare, v_surge
    FROM public._business_quote_fare(p_service_type, p_distance_m, p_duration_s) f;
  END IF;
  IF v_fare IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo no está disponible para envíos. Elige otro.', DETAIL = 'service_not_available';
  END IF;

  INSERT INTO public.business_quotes (corporate_account_id, requested_by, service_type, pickup_lat, pickup_lng,
    dropoff_lat, dropoff_lng, distance_m, duration_s, route_source, surge_multiplier, fare_cup)
  VALUES (p_account_id, p_user_id, p_service_type, p_pickup_lat, p_pickup_lng,
    p_dropoff_lat, p_dropoff_lng, p_distance_m, p_duration_s, p_route_source, v_surge, v_fare)
  RETURNING * INTO v_quote;

  RETURN jsonb_build_object('quote_id', v_quote.id, 'fare_cup', v_quote.fare_cup, 'surge_multiplier', v_quote.surge_multiplier,
    'distance_m', v_quote.distance_m, 'duration_s', v_quote.duration_s, 'expires_at', v_quote.expires_at,
    'enough_funds', EXISTS (SELECT 1 FROM public.wallet_accounts w WHERE w.corporate_account_id = p_account_id
                              AND w.account_type = 'corporate_cash' AND w.balance >= v_quote.fare_cup));
END;
$function$;

-- The two points of a quote nobody used are the address of a person: they do not stay.
SELECT cron.unschedule('prune-business-quotes') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-business-quotes');
SELECT cron.schedule('prune-business-quotes', '41 * * * *',
  $$DELETE FROM public.business_quotes WHERE ride_id IS NULL AND expires_at < now() - interval '1 day'$$);

REVOKE ALL ON FUNCTION public._business_quote_fare(text, integer, integer, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_quote_check(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_quote_check(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.issue_business_quote(uuid, uuid, text, double precision, double precision, double precision, double precision, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._business_quote_fare(text, integer, integer, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.issue_business_quote(uuid, uuid, text, double precision, double precision, double precision, double precision, integer, integer, text) TO service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._business_quote_fare(text,integer,integer,timestamptz)', 'public.business_quote_check(uuid,uuid)',
    'public.issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text)']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- Assert the end state.
DO $check$
DECLARE
  v_role text;
  v_priv text;
  v_fn   regprocedure;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_role, 'public.business_quotes', v_priv) THEN
        RAISE EXCEPTION '00846: % has % on business_quotes', v_role, v_priv;
      END IF;
    END LOOP;
    FOR v_fn IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                  AND p.proname IN ('_business_quote_fare', 'business_quote_check', 'issue_business_quote') LOOP
      IF has_function_privilege(v_role, v_fn, 'EXECUTE') THEN
        RAISE EXCEPTION '00846: % can call %', v_role, v_fn;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_quotes'::regclass) THEN
    RAISE EXCEPTION '00846: business_quotes has no RLS';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'prune-business-quotes' AND active) <> 1 THEN
    RAISE EXCEPTION '00846: the job prune-business-quotes is not scheduled once';
  END IF;
END
$check$;

RESET lock_timeout;
