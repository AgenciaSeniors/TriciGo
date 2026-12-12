-- 00725: zone fare minimums, José Martí airport first (TG-36, part B)
--
-- Approved by the owner 2026-12-05 (TG-36; design and plan in
-- docs/superpowers/plans/2026-12-05-zone-fare-minimums-design.md and
-- docs/superpowers/plans/2026-12-05-zone-fare-minimums.md).
--
-- WHAT
--   A passenger ride in Auto or Confort that enters or leaves José Martí airport
--   costs at least 25 USD (Auto) or 30 USD (Confort): 24,500 and 29,400 CUP at 980
--   CUP per dollar. A ride with both ends inside the zone keeps its normal fare;
--   deliveries, triciclo and moto do not change. Playas del Este is created off and
--   without minimums: turning it on does nothing until a migration adds them.
--   A pricing experiment may raise a zone fare, never take it under the minimum:
--   the apps and support's re-quote stop the quote there (getLocalFareEstimate),
--   and the floor below is the bare minimum, whatever the rider's variant.
--
-- WHY NOT pricing_rules.zone_id
--   The installed apps pick their band with matchPricingRule, which ignores
--   zone_id: a zone row in pricing_rules would be applied citywide. The minimum lives
--   in its own table, read through get_zone_fare_minimums(); this migration also
--   forbids a zone on a pricing rule (the panel's form offered one).
--
-- PIECES
--   1. zones.boundary becomes geography(MultiPolygon): the airport is three
--      circles (Terminal 3 400 m, Terminal 2 150 m, Terminal 1 200 m) so the
--      neighbourhoods around it stay out. No view depends on the column, and
--      get_driver_earnings_by_zone uses ST_Contains on a geometry.
--   2. zone_fare_minimums (USD source of truth, CUP derived by the FX recompute),
--      the two zones, the airport's two rows, platform_config.zone_fare_floor_enforced
--      (false), the snapshot's two new columns, CHECK (pricing_rules.zone_id IS NULL).
--   3. _zone_fare_minimum() (the one rule), _zone_fare_floor_enforced(),
--      get_zone_fare_minimums() (the RPC the apps call; anon and authenticated).
--   4. Two triggers: zones_fare_minimum_guard (a zone with minimums is changed or
--      deleted only by a super admin; others may rename it) and zone_fare_minimums_cup
--      (a minimum takes its CUP when it is added or its dollars change).
--   5. Four live functions rewritten from production's bodies (md5-guarded):
--      tg_rides_validate_estimated_fare  ceiling counts the zone minimum (times the
--                                        surge and an active experiment, no 50 %);
--                                        floor behind the switch (DETAIL zone_fare_minimum)
--      _write_ride_estimate_snapshot     records zone_min_fare / pricing_zone_id
--      _ride_service_change_error        the 5x range counts it; floor behind the switch
--      recompute_cup_from_usd_prices     derives zone_fare_minimums.min_fare_cup
--
-- INSTALLED APPS
--   They keep quoting the old fare until they get the new estimate (OTA to 1.8.1;
--   1.8.0 never does). With the switch off (the default) the server accepts it, so
--   nobody pays more than they saw and nobody is rejected. The switch goes on with
--   the 2.0.0 update.
--
-- A later migration that redefines any of the four functions must keep the lines
-- marked 00725.
--
-- LOCKS: a client's ride insert reads pricing_rules (fare trigger) and then writes
-- ride_pricing_snapshots (estimate snapshot); a ride with no session reads them the
-- other way round. This migration takes both, and zones, in one LOCK at the start,
-- with a lock_timeout under production's deadlock_timeout (1 s): in a lock cycle
-- with a ride, the migration gives up and rolls back, never the ride's snapshot.
-- If it fails with 55P03 or 40P01, run it again.
--
-- IDEMPOTENT: every step checks before it acts; re-running changes nothing.
--
-- ROLLBACK
--   Re-create the four functions from production's bodies (md5 below, kept in
--   supabase/tests/00725/scaffold.sql), then:
--   DROP FUNCTION public.get_zone_fare_minimums(double precision, double precision, double precision, double precision);
--   DROP FUNCTION public._zone_fare_minimum(text, text, geography, geography);
--   DROP FUNCTION public._zone_fare_floor_enforced();
--   DROP TRIGGER zones_fare_minimum_guard ON public.zones;
--   DROP FUNCTION public.tg_zones_fare_minimum_guard();
--   DROP TRIGGER zone_fare_minimums_cup ON public.zone_fare_minimums;
--   DROP FUNCTION public.tg_zone_fare_minimums_cup();
--   ALTER TABLE public.pricing_rules DROP CONSTRAINT pricing_rules_zone_id_unused;
--   ALTER TABLE public.ride_pricing_snapshots DROP COLUMN zone_min_fare, DROP COLUMN pricing_zone_id;
--   DROP TABLE public.zone_fare_minimums;
--   DELETE FROM public.zones WHERE id IN ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725', 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0726');
--   DELETE FROM public.platform_config WHERE key = 'zone_fare_floor_enforced';
--   (zones.boundary can stay a MultiPolygon.)

SET lock_timeout = '500ms';
LOCK TABLE public.pricing_rules, public.ride_pricing_snapshots, public.zones IN ACCESS EXCLUSIVE MODE;

-- ── Guard: the four functions are production's bodies (or this migration's) ──
DO $guard$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(replace(p.prosrc, chr(13), '')) || '/' || length(replace(p.prosrc, chr(13), '')), 'missing'), ', ')
    INTO v_bad
  FROM (VALUES
    ('tg_rides_validate_estimated_fare', '7640f61352e98a66fb890eb03f1f036c/3283', 'dd6175282efbc6d805c19a77cedba82b/5319'),
    ('_write_ride_estimate_snapshot',    '34756a7ea1e38b482cd1c1e0aa9865a7/4248', '73b01d2c08c3df99ce319a203d380b55/4869'),
    ('_ride_service_change_error',       'f782b9188ac8807f9592be7e5508e09e/3148', 'f0a582bb615ed4c710e4973b7455a419/3825'),
    ('recompute_cup_from_usd_prices',    'efe8f2d7403b9637be4caff2250b841e/1300', '4109692d7eb7f65f82729fdf6f05d571/1466')
  ) AS e(name, old_sig, new_sig)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE coalesce(md5(replace(p.prosrc, chr(13), '')) || '/' || length(replace(p.prosrc, chr(13), '')), '')
        NOT IN (e.old_sig, e.new_sig);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00725: a function is not the body this migration was written against: %', v_bad;
  END IF;
END
$guard$;

-- ── 1. zones.boundary takes several polygons ──
DO $zones_type$
BEGIN
  IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
      WHERE attrelid = 'public.zones'::regclass AND attname = 'boundary') = 'geography(Polygon,4326)' THEN
    ALTER TABLE public.zones ALTER COLUMN boundary TYPE geography(MultiPolygon, 4326)
      USING ST_Multi(boundary::geometry)::geography;
  END IF;
END
$zones_type$;

-- ── 2. The zones (fixed ids: a re-run keeps an admin's on/off toggle) ──
INSERT INTO public.zones (id, name, type, boundary, is_active) VALUES
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725', 'Aeropuerto José Martí', 'operational',
   ST_Multi(ST_Union(ARRAY[
     ST_Buffer(ST_SetSRID(ST_MakePoint(-82.4070, 22.9972), 4326)::geography, 400)::geometry,  -- Terminal 3
     ST_Buffer(ST_SetSRID(ST_MakePoint(-82.3962, 23.0019), 4326)::geography, 150)::geometry,  -- Terminal 2
     ST_Buffer(ST_SetSRID(ST_MakePoint(-82.3928, 22.9962), 4326)::geography, 200)::geometry   -- Terminal 1
   ]))::geography, true),
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0726', 'Playas del Este', 'operational',
   -- The coastal strip north of the Vía Blanca, Bacuranao to the east end of
   -- Guanabo. Off: check the polygon on a map before turning it on.
   ST_Multi(ST_GeomFromText('POLYGON((-82.245 23.165, -82.245 23.192, -82.100 23.180, -82.100 23.158, -82.245 23.165))', 4326))::geography,
   false)
ON CONFLICT (id) DO NOTHING;

-- ── 3. The minimums ──
CREATE TABLE IF NOT EXISTS public.zone_fare_minimums (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id      uuid NOT NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
  service_type text NOT NULL REFERENCES public.service_type_configs(slug),
  min_fare_usd numeric NOT NULL CHECK (min_fare_usd > 0),
  min_fare_cup integer NOT NULL DEFAULT 0 CHECK (min_fare_cup >= 0),
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zone_fare_minimums_zone_service_key UNIQUE (zone_id, service_type)
);
ALTER TABLE public.zone_fare_minimums ENABLE ROW LEVEL SECURITY;

DO $policies$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'zone_fare_minimums' AND policyname = 'zfm_select_admin') THEN
    CREATE POLICY zfm_select_admin ON public.zone_fare_minimums FOR SELECT TO authenticated
      USING ((SELECT public.is_admin()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'zone_fare_minimums' AND policyname = 'zfm_insert_super_admin') THEN
    CREATE POLICY zfm_insert_super_admin ON public.zone_fare_minimums FOR INSERT TO authenticated
      WITH CHECK ((SELECT public.is_super_admin()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'zone_fare_minimums' AND policyname = 'zfm_update_super_admin') THEN
    CREATE POLICY zfm_update_super_admin ON public.zone_fare_minimums FOR UPDATE TO authenticated
      USING ((SELECT public.is_super_admin())) WITH CHECK ((SELECT public.is_super_admin()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'zone_fare_minimums' AND policyname = 'zfm_delete_super_admin') THEN
    CREATE POLICY zfm_delete_super_admin ON public.zone_fare_minimums FOR DELETE TO authenticated
      USING ((SELECT public.is_super_admin()));
  END IF;
END
$policies$;

REVOKE ALL ON public.zone_fare_minimums FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zone_fare_minimums TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zone_fare_minimums TO service_role;

-- A minimum takes its CUP when it is added or its dollars change.
CREATE OR REPLACE FUNCTION public.tg_zone_fare_minimums_cup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rate numeric;
BEGIN
  -- 00725: a minimum added, or its dollars changed, takes its CUP at once, with
  -- the rate recompute_cup_from_usd_prices() uses.
  SELECT usd_cup_rate INTO v_rate FROM public.exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL OR v_rate <= 0 THEN
    SELECT (value #>> '{}')::numeric INTO v_rate FROM public.platform_config WHERE key = 'exchange_rate_fallback_cup';
  END IF;
  NEW.min_fare_cup := ROUND(NEW.min_fare_usd * COALESCE(v_rate, 520));
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_zone_fare_minimums_cup() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER zone_fare_minimums_cup
  BEFORE INSERT OR UPDATE OF min_fare_usd ON public.zone_fare_minimums
  FOR EACH ROW EXECUTE FUNCTION public.tg_zone_fare_minimums_cup();

-- A zone with minimums is a price: only a super admin changes or deletes it.
CREATE OR REPLACE FUNCTION public.tg_zones_fare_minimum_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00725: a zone with fare minimums is a price, and prices are the super
  -- admin's (00292). Any other client may rename it, nothing else. SECURITY
  -- INVOKER on purpose: current_user tells a client from the service role or a
  -- migration.
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_super_admin() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.zone_fare_minimums m WHERE m.zone_id = OLD.id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Solo un super admin puede cambiar o borrar una zona con tarifa mínima.',
      DETAIL = 'zone_super_admin_only';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR ST_AsBinary(NEW.boundary) IS DISTINCT FROM ST_AsBinary(OLD.boundary) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Solo un super admin puede cambiar o borrar una zona con tarifa mínima.',
      DETAIL = 'zone_super_admin_only';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_zones_fare_minimum_guard() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER zones_fare_minimum_guard
  BEFORE UPDATE OR DELETE ON public.zones
  FOR EACH ROW EXECUTE FUNCTION public.tg_zones_fare_minimum_guard();

INSERT INTO public.zone_fare_minimums (zone_id, service_type, min_fare_usd) VALUES
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725', 'auto_standard', 25),
  ('c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725', 'auto_confort', 30)
ON CONFLICT (zone_id, service_type) DO NOTHING;

INSERT INTO public.platform_config (key, value) VALUES ('zone_fare_floor_enforced', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.ride_pricing_snapshots ADD COLUMN IF NOT EXISTS zone_min_fare integer;
ALTER TABLE public.ride_pricing_snapshots ADD COLUMN IF NOT EXISTS pricing_zone_id uuid
  REFERENCES public.zones(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_ride_pricing_snapshots_pricing_zone_id
  ON public.ride_pricing_snapshots (pricing_zone_id) WHERE pricing_zone_id IS NOT NULL;

-- A pricing rule with a zone would be applied citywide by every app.
DO $zone_check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pricing_rules'::regclass
                 AND conname = 'pricing_rules_zone_id_unused') THEN
    ALTER TABLE public.pricing_rules ADD CONSTRAINT pricing_rules_zone_id_unused CHECK (zone_id IS NULL);
  END IF;
END
$zone_check$;

-- ── 4. The rule, the switch and the RPC ──
CREATE OR REPLACE FUNCTION public._zone_fare_minimum(
  p_service_type text, p_ride_mode text, p_pickup geography, p_dropoff geography)
 RETURNS TABLE(min_fare_cup integer, zone_id uuid, zone_name text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00725: the minimum of an active zone for a passenger ride that enters or
  -- leaves it (exactly one end inside). The highest one if two zones apply.
  SELECT m.min_fare_cup, z.id, z.name
  FROM public.zone_fare_minimums m
  JOIN public.zones z ON z.id = m.zone_id
  WHERE m.service_type = p_service_type
    AND m.is_active
    AND z.is_active
    AND COALESCE(p_ride_mode, 'passenger') = 'passenger'
    AND p_pickup IS NOT NULL
    AND p_dropoff IS NOT NULL
    AND ST_Covers(z.boundary, p_pickup) <> ST_Covers(z.boundary, p_dropoff)
  ORDER BY m.min_fare_cup DESC, z.id
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public._zone_fare_floor_enforced()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00725: the switch of the zone floor. The panel saves platform_config as
  -- text, so both the JSON boolean and the string count.
  SELECT COALESCE(lower((SELECT pc.value #>> '{}' FROM public.platform_config pc
                         WHERE pc.key = 'zone_fare_floor_enforced')) = 'true', false)
$function$;

CREATE OR REPLACE FUNCTION public.get_zone_fare_minimums(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dropoff_lat double precision, p_dropoff_lng double precision)
 RETURNS TABLE(service_type text, min_fare_cup integer, zone_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 00725: for the apps' quote. One row per service with a minimum for this
  -- pickup and dropoff (passenger rides). Prices are public; the
  -- zone_fare_minimums table stays closed to clients.
  SELECT s.service_type, zm.min_fare_cup, zm.zone_name
  FROM (SELECT DISTINCT m.service_type FROM public.zone_fare_minimums m WHERE m.is_active) s
  CROSS JOIN LATERAL public._zone_fare_minimum(
    s.service_type, 'passenger',
    ST_SetSRID(ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::geography,
    ST_SetSRID(ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326)::geography) zm
  ORDER BY s.service_type
$function$;

REVOKE ALL ON FUNCTION public._zone_fare_minimum(text, text, geography, geography) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._zone_fare_minimum(text, text, geography, geography) TO service_role;
REVOKE ALL ON FUNCTION public._zone_fare_floor_enforced() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._zone_fare_floor_enforced() TO service_role;
REVOKE ALL ON FUNCTION public.get_zone_fare_minimums(double precision, double precision, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_zone_fare_minimums(double precision, double precision, double precision, double precision)
  TO anon, authenticated, service_role;

-- ── 5. The four live functions, production's bodies plus the 00725 lines ──
CREATE OR REPLACE FUNCTION public.tg_rides_validate_estimated_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_min integer;
  v_client boolean := auth.uid() IS NOT NULL AND NOT is_admin();
  v_base numeric;
  v_per_km numeric;
  v_per_min numeric;
  v_min_fare numeric;
  v_route_km numeric;
  v_ceiling numeric;
  v_zone_min integer;
  v_zone_mult numeric := 1;
BEGIN
  -- 00631: the only surge left is the weather one, which get_weather_surge()
  -- keeps in [1, 3]. A client may not declare more (the snapshot keeps it and
  -- the waypoint surcharge multiplies by it).
  IF v_client THEN
    NEW.surge_multiplier := LEAST(GREATEST(COALESCE(NEW.surge_multiplier, 1), 1), 3);
  END IF;

  IF NEW.estimated_fare_cup IS NULL OR NEW.estimated_fare_cup <= 0 THEN
    -- 00655: without a price there is no floor, no ceiling and no estimate
    -- snapshot, and complete_ride_and_pay charges the uncapped GPS trail.
    IF v_client THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos calcular el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_required';
    END IF;
    RETURN NEW;
  END IF;

  -- 00725: the zone minimum (the airport): a passenger ride that enters or
  -- leaves an active zone with a minimum for its service. The ceiling always
  -- counts it; the floor only with zone_fare_floor_enforced on, because the
  -- installed apps that predate the zone quote less. A failed lookup never
  -- blocks a ride.
  BEGIN
    SELECT zm.min_fare_cup INTO v_zone_min
    FROM public._zone_fare_minimum(NEW.service_type, NEW.ride_mode,
                                   NEW.pickup_location, NEW.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
    RAISE WARNING 'tg_rides_validate_estimated_fare: zone lookup failed: % %', SQLSTATE, SQLERRM;
  END;

  SELECT min_fare_cup INTO v_min
  FROM service_type_configs
  WHERE slug = NEW.service_type AND is_active = true
  LIMIT 1;

  IF v_min IS NULL THEN
    SELECT MIN(min_fare_cup) INTO v_min
    FROM pricing_rules
    WHERE service_type = NEW.service_type AND is_active = true;
  END IF;

  IF v_min IS NOT NULL AND v_min > 0 AND NEW.estimated_fare_cup < v_min THEN
    RAISE EXCEPTION 'estimated_fare_cup % is below the minimum fare % for service % (server-side fare floor / tamper guard)',
      NEW.estimated_fare_cup, v_min, NEW.service_type;
  END IF;

  IF v_client AND v_zone_min IS NOT NULL AND NEW.estimated_fare_cup < v_zone_min
     AND public._zone_fare_floor_enforced() THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'El precio de este viaje cambió. Vuelve a calcularlo; si sigue igual, actualiza la app.',
      DETAIL = 'zone_fare_minimum',
      HINT = format('estimated_fare_cup %s is below the zone minimum %s for %s',
                    NEW.estimated_fare_cup, v_zone_min, NEW.service_type);
  END IF;

  -- 00631: the ceiling. The snapshot taken after this insert is what
  -- complete_ride_and_pay charges, and a promo above the commission pays the
  -- driver a share of it, so the fare a client declares must be one the
  -- tariff could produce: the most expensive band of the service, a route of
  -- 4 x the straight distance + 5 km driven at 10 km/h (6 min per km), the
  -- surge, and 50 % on top. 00725: and the zone minimum, below.
  IF v_client THEN
    SELECT max(t.base_fare_cup), max(t.per_km_rate_cup), max(t.per_minute_rate_cup), max(t.min_fare_cup)
      INTO v_base, v_per_km, v_per_min, v_min_fare
    FROM (
      SELECT s.base_fare_cup, s.per_km_rate_cup, s.per_minute_rate_cup, s.min_fare_cup
      FROM service_type_configs s WHERE s.slug = NEW.service_type
      UNION ALL
      SELECT p.base_fare_cup, p.per_km_rate_cup, p.per_minute_rate_cup, p.min_fare_cup
      FROM pricing_rules p WHERE p.service_type = NEW.service_type AND p.is_active
    ) t;

    v_route_km := ST_Distance(NEW.pickup_location, NEW.dropoff_location) / 1000.0 * 4 + 5;
    v_ceiling := ceil(
      GREATEST(COALESCE(v_min_fare, 0),
               COALESCE(v_base, 0) + COALESCE(v_per_km, 0) * v_route_km
                 + COALESCE(v_per_min, 0) * v_route_km * 6)
      * NEW.surge_multiplier * 1.5);

    -- 00725: the zone minimum times the surge and the highest active pricing
    -- experiment of the service. No 50 % on top: that margin is for the route,
    -- and the minimum does not depend on it (a promo above the commission pays
    -- the driver a share of whatever fits under the ceiling).
    IF v_zone_min IS NOT NULL THEN
      BEGIN
        SELECT GREATEST(1, COALESCE(max(GREATEST(e.variant_a_multiplier, e.variant_b_multiplier)), 1))
          INTO v_zone_mult
        FROM public.pricing_experiments e
        WHERE e.status = 'active' AND e.service_type = NEW.service_type;
      EXCEPTION WHEN OTHERS THEN
        v_zone_mult := 1.5;
      END;
      v_ceiling := GREATEST(v_ceiling, ceil(v_zone_min * NEW.surge_multiplier * v_zone_mult));
    END IF;

    IF v_ceiling > 0 AND NEW.estimated_fare_cup > v_ceiling THEN
      RAISE EXCEPTION USING
        ERRCODE = 'P0001',
        MESSAGE = 'No pudimos confirmar el precio de este viaje. Vuelve a calcularlo e inténtalo de nuevo.',
        DETAIL = 'fare_above_ceiling',
        HINT = format('estimated_fare_cup %s is above the ceiling %s for %s', NEW.estimated_fare_cup, v_ceiling, NEW.service_type);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public._write_ride_estimate_snapshot(p_ride rides, p_replace boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_svc                  RECORD;
  v_commission_rate      NUMERIC;
  v_corp_commission_rate NUMERIC;
  v_eff_per_km           INTEGER;
  v_commission_amount    INTEGER;
  v_rule_id              uuid;
  v_now_t                time;
  v_now_dow              int;
  v_exists               boolean;
  v_zone_min             integer;
  v_zone_id              uuid;
BEGIN
  IF p_ride.estimated_fare_cup IS NULL OR p_ride.estimated_fare_cup <= 0 THEN
    RETURN;
  END IF;

  v_exists := EXISTS (
    SELECT 1 FROM public.ride_pricing_snapshots
    WHERE ride_id = p_ride.id AND snapshot_type = 'estimate'
  );
  IF v_exists AND NOT p_replace THEN
    RETURN;
  END IF;

  SELECT * INTO v_svc
  FROM public.service_type_configs
  WHERE slug = p_ride.service_type AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  BEGIN
    v_now_t   := (now() AT TIME ZONE public.cuba_tz())::time;
    v_now_dow := EXTRACT(dow FROM now() AT TIME ZONE public.cuba_tz())::int;
    SELECT pr.id INTO v_rule_id
    FROM public.pricing_rules pr
    WHERE pr.service_type = p_ride.service_type
      AND pr.is_active = true
      AND (pr.time_window_start IS NULL OR pr.time_window_end IS NULL OR
           CASE WHEN pr.time_window_start <= pr.time_window_end
                THEN v_now_t >= pr.time_window_start AND v_now_t < pr.time_window_end
                ELSE v_now_t >= pr.time_window_start OR v_now_t < pr.time_window_end END)
      AND (pr.day_of_week IS NULL OR array_length(pr.day_of_week, 1) IS NULL
           OR v_now_dow = ANY(pr.day_of_week))
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_rule_id := NULL;
  END;

  -- 00725: the zone minimum of the route, for reports (the charge is still the
  -- declared fare).
  BEGIN
    SELECT zm.min_fare_cup, zm.zone_id INTO v_zone_min, v_zone_id
    FROM public._zone_fare_minimum(p_ride.service_type, p_ride.ride_mode,
                                   p_ride.pickup_location, p_ride.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
    v_zone_id  := NULL;
  END;

  v_eff_per_km := COALESCE(p_ride.driver_custom_rate_cup, v_svc.per_km_rate_cup);

  SELECT (value #>> '{}')::NUMERIC INTO v_commission_rate
  FROM public.platform_config WHERE key = 'commission_rate';
  -- Guard: 0 / NULL / out-of-range (>=1) is invalid -> fall back to 15%.
  IF v_commission_rate IS NULL OR v_commission_rate <= 0 OR v_commission_rate >= 1 THEN
    v_commission_rate := 0.15;
  END IF;

  IF p_ride.corporate_account_id IS NOT NULL THEN
    SELECT commission_percent / 100.0 INTO v_corp_commission_rate
    FROM public.corporate_accounts WHERE id = p_ride.corporate_account_id;
  END IF;

  IF v_corp_commission_rate IS NOT NULL AND v_corp_commission_rate < v_commission_rate THEN
    v_commission_amount := ROUND(p_ride.estimated_fare_cup * v_corp_commission_rate)::int;
  ELSE
    v_commission_amount := ROUND(p_ride.estimated_fare_cup * v_commission_rate)::int;
  END IF;

  IF v_exists THEN
    UPDATE public.ride_pricing_snapshots SET (
      base_fare, per_km_rate, per_minute_rate,
      distance_m, duration_s, surge_multiplier, subtotal,
      commission_rate, commission_amount, total, pricing_rule_id,
      exchange_rate_usd_cup, total_trc,
      min_fare, corporate_commission_rate, default_commission_rate_snapshot,
      zone_min_fare, pricing_zone_id
    ) = (
      v_svc.base_fare_cup, v_eff_per_km, v_svc.per_minute_rate_cup,
      p_ride.estimated_distance_m, p_ride.estimated_duration_s, p_ride.surge_multiplier,
      p_ride.estimated_fare_cup,
      COALESCE(v_corp_commission_rate, v_commission_rate),
      v_commission_amount,
      p_ride.estimated_fare_cup,
      v_rule_id,
      p_ride.exchange_rate_usd_cup, p_ride.estimated_fare_trc,
      v_svc.min_fare_cup, v_corp_commission_rate, v_commission_rate,
      v_zone_min, v_zone_id
    )
    WHERE ride_id = p_ride.id AND snapshot_type = 'estimate';
  ELSE
    INSERT INTO public.ride_pricing_snapshots (
      ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate,
      distance_m, duration_s, surge_multiplier, subtotal,
      commission_rate, commission_amount, total, pricing_rule_id,
      exchange_rate_usd_cup, total_trc,
      min_fare, corporate_commission_rate, default_commission_rate_snapshot,
      zone_min_fare, pricing_zone_id
    ) VALUES (
      p_ride.id, 'estimate',
      v_svc.base_fare_cup, v_eff_per_km, v_svc.per_minute_rate_cup,
      p_ride.estimated_distance_m, p_ride.estimated_duration_s, p_ride.surge_multiplier,
      p_ride.estimated_fare_cup,
      COALESCE(v_corp_commission_rate, v_commission_rate),
      v_commission_amount,
      p_ride.estimated_fare_cup,
      v_rule_id,
      p_ride.exchange_rate_usd_cup, p_ride.estimated_fare_trc,
      v_svc.min_fare_cup, v_corp_commission_rate, v_commission_rate,
      v_zone_min, v_zone_id
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public._ride_service_change_error(p_ride rides, p_service_type text, p_fare_cup integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_svc public.service_type_configs%ROWTYPE;
  v_zone_min integer;
BEGIN
  IF p_ride.status <> 'searching' THEN
    RETURN 'ride_not_searching';
  END IF;
  -- The change dispatches the ride at once, and a driver who accepts it hours early is
  -- cancelled by stale_pre_pickup (00282). The predicate of on_ride_insert_dispatch.
  IF COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now() THEN
    RETURN 'scheduled_not_due';
  END IF;
  IF COALESCE(p_ride.ride_mode, 'passenger') <> 'passenger' THEN
    RETURN 'cargo_not_supported';
  END IF;
  IF p_ride.corporate_account_id IS NOT NULL THEN
    RETURN 'corporate_not_supported';
  END IF;
  -- A prepaid ride cannot change its amount silently. Mixed can: its wallet part is capped at
  -- the balance when the ride completes.
  IF p_ride.payment_method::text NOT IN ('cash', 'tricicoin', 'mixed') THEN
    RETURN 'payment_method_not_supported';
  END IF;
  -- An accepted invitee would be charged a share of a fare they never saw.
  IF EXISTS (SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride.id) THEN
    RETURN 'split_not_supported';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ride_waypoints w WHERE w.ride_id = p_ride.id) THEN
    RETURN 'waypoints_not_supported';
  END IF;
  IF NULLIF(btrim(COALESCE(p_service_type, '')), '') IS NULL THEN
    RETURN 'invalid_service_type';
  END IF;
  IF p_service_type = p_ride.service_type THEN
    RETURN 'same_service_type';
  END IF;
  -- A passenger ride only goes to a type that carries passengers: max_passengers 0 marks a
  -- cargo type (mensajeria, or triciclo_cargo from 00058 if it is ever activated).
  SELECT * INTO v_svc FROM public.service_type_configs WHERE slug = p_service_type AND is_active;
  IF NOT FOUND OR p_service_type IN ('mensajeria', 'moto_deportiva')  -- 00679: never changed into Moto Deportiva
     OR COALESCE(v_svc.max_passengers, 0) <= 0 THEN
    RETURN 'service_type_unavailable';
  END IF;
  IF COALESCE(p_ride.passenger_count, 1) > v_svc.max_passengers THEN
    RETURN 'too_many_passengers';
  END IF;
  IF p_fare_cup IS NULL OR p_fare_cup < v_svc.min_fare_cup THEN
    RETURN 'fare_below_minimum';
  END IF;
  -- 00725: the zone minimum of the new type (the airport). It always widens the
  -- range below; it is a floor only with zone_fare_floor_enforced on. A failed
  -- lookup means no zone.
  BEGIN
    SELECT zm.min_fare_cup INTO v_zone_min
    FROM public._zone_fare_minimum(p_service_type, p_ride.ride_mode,
                                   p_ride.pickup_location, p_ride.dropoff_location) zm;
  EXCEPTION WHEN OTHERS THEN
    v_zone_min := NULL;
  END;
  IF v_zone_min IS NOT NULL AND p_fare_cup < v_zone_min AND public._zone_fare_floor_enforced() THEN
    RETURN 'fare_below_minimum';
  END IF;
  -- A typo guard: at most five times the larger of the current fare and the new type's minimum
  -- fare. The minimum keeps the bound usable for a ride with a 0 fare and for a much pricier type.
  IF p_fare_cup > 5 * GREATEST(COALESCE(p_ride.estimated_fare_cup, 0), v_svc.min_fare_cup,
                               COALESCE(v_zone_min, 0)) THEN
    RETURN 'fare_out_of_range';
  END IF;
  -- complete_ride_and_pay charges a TriciCoin ride from the rider's customer_cash, uncapped, and
  -- that balance may not go negative: a fare the rider cannot pay would leave the driver unable
  -- to finish the ride. The rider app books it only with 1.2 times the fare.
  IF p_ride.payment_method::text = 'tricicoin' AND NOT EXISTS (
       SELECT 1 FROM public.wallet_accounts w
       WHERE w.user_id = p_ride.customer_id
         AND w.account_type = 'customer_cash'
         AND w.balance - COALESCE(w.held_balance, 0) >= ceil(p_fare_cup * 1.2)) THEN
    RETURN 'rider_balance_too_low';
  END IF;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.recompute_cup_from_usd_prices()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_rate numeric;
BEGIN
  SELECT usd_cup_rate INTO v_rate FROM public.exchange_rates WHERE is_current = true LIMIT 1;
  IF v_rate IS NULL OR v_rate <= 0 THEN
    SELECT (value #>> '{}')::numeric INTO v_rate FROM public.platform_config WHERE key = 'exchange_rate_fallback_cup';
  END IF;
  v_rate := COALESCE(v_rate, 520);

  UPDATE public.service_type_configs SET
    base_fare_cup            = ROUND(base_fare_usd            * v_rate),
    per_km_rate_cup          = ROUND(per_km_rate_usd          * v_rate),
    per_minute_rate_cup      = ROUND(per_minute_rate_usd      * v_rate),
    min_fare_cup             = ROUND(min_fare_usd             * v_rate),
    per_wait_minute_rate_cup = ROUND(per_wait_minute_rate_usd * v_rate),
    updated_at = now()
  WHERE base_fare_usd IS NOT NULL;

  UPDATE public.pricing_rules SET
    base_fare_cup       = ROUND(base_fare_usd       * v_rate),
    per_km_rate_cup     = ROUND(per_km_rate_usd     * v_rate),
    per_minute_rate_cup = ROUND(per_minute_rate_usd * v_rate),
    min_fare_cup        = ROUND(min_fare_usd        * v_rate),
    -- 00502: NULL stays NULL (band has no rate of its own -> vehicle fallback).
    per_wait_minute_rate_cup = ROUND(per_wait_minute_rate_usd * v_rate),
    updated_at = now()
  WHERE base_fare_usd IS NOT NULL;

  -- 00725: the zone minimums follow the dollar too.
  UPDATE public.zone_fare_minimums SET
    min_fare_cup = ROUND(min_fare_usd * v_rate),
    updated_at = now();
END;
$function$;

-- ── 6. Derive the minimums' CUP from the current rate (same path as the FX cron) ──
SELECT public.recompute_cup_from_usd_prices();

-- ── 7. A copy pasted with CRLF leaves \r in the bodies: re-create them without it ──
DO $crlf$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('tg_rides_validate_estimated_fare', '_write_ride_estimate_snapshot',
                        '_ride_service_change_error', 'recompute_cup_from_usd_prices',
                        '_zone_fare_minimum', '_zone_fare_floor_enforced', 'get_zone_fare_minimums',
                        'tg_zones_fare_minimum_guard', 'tg_zone_fare_minimums_cup')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;

-- ── 8. Assertions: abort the whole migration if anything did not land ──
DO $check$
DECLARE
  v_bad  text;
  v_rate numeric;
  v_n    int;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc) || '/' || length(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('tg_rides_validate_estimated_fare', 'dd6175282efbc6d805c19a77cedba82b/5319'),
    ('_write_ride_estimate_snapshot',    '73b01d2c08c3df99ce319a203d380b55/4869'),
    ('_ride_service_change_error',       'f0a582bb615ed4c710e4973b7455a419/3825'),
    ('recompute_cup_from_usd_prices',    '4109692d7eb7f65f82729fdf6f05d571/1466'),
    ('_zone_fare_minimum',               '3f4a1762f7f0dbcccb0f914bbc74ee6e/590'),
    ('_zone_fare_floor_enforced',        'a3f02230034f885ec2fd326084c5f17e/303'),
    ('get_zone_fare_minimums',           '0b6520f29087eec59ac15697ebc4b226/609'),
    ('tg_zones_fare_minimum_guard',      '6a5ad302d949288d725a4c0270995c81/1109'),
    ('tg_zone_fare_minimums_cup',        'a35ea57df0979e649ac43cda315bb2ef/546')
  ) AS e(name, sig)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE coalesce(md5(p.prosrc) || '/' || length(p.prosrc), '') <> e.sig;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00725: unexpected function body: %', v_bad;
  END IF;

  IF has_function_privilege('anon', 'public._zone_fare_minimum(text, text, geography, geography)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._zone_fare_minimum(text, text, geography, geography)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._zone_fare_floor_enforced()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._zone_fare_floor_enforced()', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.get_zone_fare_minimums(double precision, double precision, double precision, double precision)', 'EXECUTE')
     OR has_table_privilege('anon', 'public.zone_fare_minimums', 'SELECT') THEN
    RAISE EXCEPTION '00725: unexpected grants on the new objects';
  END IF;

  IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
      WHERE attrelid = 'public.zones'::regclass AND attname = 'boundary') <> 'geography(MultiPolygon,4326)' THEN
    RAISE EXCEPTION '00725: zones.boundary is not a MultiPolygon';
  END IF;

  SELECT usd_cup_rate INTO v_rate FROM public.exchange_rates WHERE is_current LIMIT 1;
  IF v_rate IS NOT NULL AND v_rate > 0 THEN
    SELECT count(*) INTO v_n FROM public.zone_fare_minimums WHERE min_fare_cup <> round(min_fare_usd * v_rate);
    IF v_n > 0 THEN
      RAISE EXCEPTION '00725: % zone minimum(s) not recomputed', v_n;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pricing_rules'::regclass
                 AND conname = 'pricing_rules_zone_id_unused') THEN
    RAISE EXCEPTION '00725: pricing_rules_zone_id_unused is missing';
  END IF;

  SELECT count(*) INTO v_n FROM pg_trigger
  WHERE NOT tgisinternal AND tgenabled = 'O'
    AND ((tgrelid = 'public.zones'::regclass AND tgname = 'zones_fare_minimum_guard'
          AND tgfoid = 'public.tg_zones_fare_minimum_guard()'::regprocedure)
      OR (tgrelid = 'public.zone_fare_minimums'::regclass AND tgname = 'zone_fare_minimums_cup'
          AND tgfoid = 'public.tg_zone_fare_minimums_cup()'::regprocedure));
  IF v_n <> 2 THEN
    RAISE EXCEPTION '00725: the zone triggers are missing (% of 2)', v_n;
  END IF;

  IF (SELECT confdeltype FROM pg_constraint WHERE conrelid = 'public.zone_fare_minimums'::regclass
      AND contype = 'f' AND confrelid = 'public.zones'::regclass) IS DISTINCT FROM 'r' THEN
    RAISE EXCEPTION '00725: zone_fare_minimums.zone_id must be ON DELETE RESTRICT';
  END IF;

  -- The rule itself, on the seeded airport (while it and its Auto minimum are on):
  -- Terminal 3 to Vedado has the Auto minimum; Terminal 3 to Terminal 1 (both
  -- inside) and a delivery have none.
  IF EXISTS (SELECT 1 FROM public.zones z JOIN public.zone_fare_minimums m ON m.zone_id = z.id
             WHERE z.id = 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725' AND z.is_active
               AND m.service_type = 'auto_standard' AND m.is_active)
     AND ((SELECT count(*) FROM public._zone_fare_minimum('auto_standard', 'passenger',
        ST_SetSRID(ST_MakePoint(-82.4070, 22.9972), 4326)::geography,
        ST_SetSRID(ST_MakePoint(-82.3964, 23.1375), 4326)::geography)) <> 1
     OR (SELECT count(*) FROM public._zone_fare_minimum('auto_standard', 'passenger',
        ST_SetSRID(ST_MakePoint(-82.4070, 22.9972), 4326)::geography,
        ST_SetSRID(ST_MakePoint(-82.3928, 22.9962), 4326)::geography)) <> 0
     OR (SELECT count(*) FROM public._zone_fare_minimum('auto_standard', 'cargo',
        ST_SetSRID(ST_MakePoint(-82.4070, 22.9972), 4326)::geography,
        ST_SetSRID(ST_MakePoint(-82.3964, 23.1375), 4326)::geography)) <> 0) THEN
    RAISE EXCEPTION '00725: _zone_fare_minimum does not follow the rule on the airport';
  END IF;
END
$check$;

RESET lock_timeout;
