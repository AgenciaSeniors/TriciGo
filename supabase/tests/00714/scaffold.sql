-- Scaffold for the 00714 rehearsal (supabase/tests/00714/run.sh).
-- Only what notify_offline_drivers_for_searching_rides reads, with prod's live
-- body (md5 dc738b434302e9f010ca8ff28d72b125, read with pg_get_functiondef on
-- 2026-12-04). The helpers it calls are stand-ins: _md_driver_allowed and
-- _dispatch_same_test_world say yes, get_service_role_key returns a test value,
-- and cron_http_post records each call in public.test_http_calls instead of
-- sending it.
-- The tables and the function belong to tricigo_owner, a non-superuser (prod: postgres).

CREATE EXTENSION IF NOT EXISTS postgis;

DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tricigo_owner') THEN CREATE ROLE tricigo_owner NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;
GRANT CREATE, USAGE ON SCHEMA public TO tricigo_owner;

SET ROLE tricigo_owner;

CREATE TABLE public.platform_config (key text PRIMARY KEY, value jsonb);
INSERT INTO public.platform_config (key, value) VALUES
  ('reactivation_push_after_s', '60'), ('reactivation_push_cooldown_s', '1800'), ('reactivation_push_enabled', 'true');

CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY, user_id uuid NOT NULL, status text NOT NULL DEFAULT 'approved',
  is_online boolean NOT NULL DEFAULT false, is_financially_eligible boolean NOT NULL DEFAULT true,
  match_score numeric NOT NULL DEFAULT 50, current_location geography(Point, 4326));
CREATE TABLE public.vehicles (driver_id uuid NOT NULL, is_active boolean NOT NULL DEFAULT true, type text NOT NULL, accepts_cargo boolean NOT NULL DEFAULT false);
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL, status text NOT NULL, service_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), is_scheduled boolean, scheduled_at timestamptz);
CREATE TABLE public.user_blocks (blocker_id uuid, blocked_id uuid);
CREATE TABLE public.driver_reactivation_pushes (
  driver_profile_id uuid PRIMARY KEY, last_pushed_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.driver_reactivation_pushes ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.driver_heartbeat_log (driver_profile_id uuid NOT NULL, beat_at timestamptz NOT NULL, is_online boolean NOT NULL);
CREATE TABLE public.test_http_calls (id bigserial PRIMARY KEY, label text, url text, body jsonb);

CREATE FUNCTION public.get_platform_config_numeric(p_key text, p_default numeric) RETURNS numeric
  LANGUAGE sql STABLE SET search_path = public, pg_catalog
  AS $f$ SELECT COALESCE((SELECT (value #>> '{}')::numeric FROM platform_config WHERE key = p_key), p_default) $f$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'test-service-key'::text $f$;
CREATE FUNCTION public._md_driver_allowed(p_driver uuid, p_label text) RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$;
CREATE FUNCTION public._dispatch_same_test_world(p_a uuid, p_b uuid) RETURNS boolean LANGUAGE sql AS $f$ SELECT true $f$;
CREATE FUNCTION public.cron_http_post(label text, url text, headers jsonb DEFAULT '{}', body jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 30000)
  RETURNS bigint LANGUAGE sql SET search_path = public, pg_catalog
  AS $f$ INSERT INTO test_http_calls (label, url, body) VALUES (label, url, body) RETURNING id $f$;

CREATE FUNCTION public.notify_offline_drivers_for_searching_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fnbody$
DECLARE
  v_enabled      TEXT;
  v_after_s      INT;
  v_cooldown_s   INT;
  v_service_key  TEXT;
  v_headers      JSONB;
  v_group        RECORD;
  v_user_ids     JSONB;
  v_dp_ids       UUID[];
  v_total        INT := 0;
  v_title        TEXT;
  v_body         TEXT;
BEGIN
  -- Kill switch. jsonb value read via #>> '{}' matches both boolean false and
  -- string "false" (platform_config jsonb trap).
  SELECT COALESCE((value #>> '{}'), 'true') INTO v_enabled
  FROM platform_config WHERE key = 'reactivation_push_enabled';
  IF v_enabled IN ('false', 'f') THEN RETURN 0; END IF;

  v_after_s    := GREATEST(0, get_platform_config_numeric('reactivation_push_after_s', 60))::int;
  v_cooldown_s := GREATEST(60, get_platform_config_numeric('reactivation_push_cooldown_s', 1800))::int;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN 0; END IF;
  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  -- One push batch per vehicle-type label so the copy can name the service.
  -- Stamping the cooldown between groups dedupes drivers who match several
  -- searching rides of different types.
  FOR v_group IN
    SELECT
      CASE
        WHEN r.service_type LIKE 'triciclo%' THEN 'triciclo'
        WHEN r.service_type = 'moto_deportiva' THEN 'moto_deportiva'
        WHEN r.service_type LIKE 'moto%'     THEN 'moto'
        WHEN r.service_type = 'auto_confort' THEN 'confort'
        WHEN r.service_type LIKE 'auto%'     THEN 'auto'
        WHEN r.service_type = 'mensajeria'   THEN 'mensajeria'
        ELSE 'triciclo'
      END AS label
    FROM rides r
    WHERE r.status = 'searching'
      AND r.created_at <= now() - make_interval(secs => v_after_s)
      AND NOT (COALESCE(r.is_scheduled, false) AND r.scheduled_at IS NOT NULL AND r.scheduled_at > now())
    GROUP BY 1
  LOOP
    -- Candidates: approved + OFFLINE, financially eligible, active vehicle of
    -- the requested type (auto covers confort; mensajería = any cargo vehicle),
    -- not blocked either way with ANY searching customer of this group, and
    -- outside their reactivation cooldown. No geographic filter — the user's
    -- explicit choice while the whole fleet is in Havana (conscious debt:
    -- add a radius when multi-province supply exists).
    SELECT array_agg(DISTINCT dp.id), jsonb_agg(DISTINCT dp.user_id)
      INTO v_dp_ids, v_user_ids
    FROM driver_profiles dp
    JOIN vehicles v ON v.driver_id = dp.id AND v.is_active = true
    WHERE dp.status = 'approved'
      AND dp.is_online = false
      AND public._md_driver_allowed(dp.id, v_group.label)  -- 00679
      AND dp.is_financially_eligible = true
      AND dp.match_score > 10 AND (dp.current_location IS NULL OR (   ST_Y(dp.current_location::geometry) BETWEEN 19.3 AND 23.7   AND ST_X(dp.current_location::geometry) BETWEEN -85.2 AND -73.8))
      AND (
        (v_group.label = 'triciclo'   AND v.type = 'triciclo')
        OR (v_group.label = 'moto'    AND v.type = 'moto')
        OR (v_group.label = 'auto'    AND v.type IN ('auto', 'confort'))
        OR (v_group.label = 'confort' AND v.type = 'confort')
        OR (v_group.label = 'mensajeria' AND v.accepts_cargo = true)
      )
      AND NOT EXISTS (
        SELECT 1 FROM driver_reactivation_pushes p
        WHERE p.driver_profile_id = dp.id
          AND p.last_pushed_at > now() - make_interval(secs => v_cooldown_s)
      )
      AND EXISTS (
        SELECT 1 FROM rides r2
        WHERE r2.status = 'searching'
          AND r2.created_at <= now() - make_interval(secs => v_after_s)
          AND NOT (COALESCE(r2.is_scheduled, false) AND r2.scheduled_at IS NOT NULL AND r2.scheduled_at > now())
          AND (CASE
                 WHEN r2.service_type LIKE 'triciclo%' THEN 'triciclo'
                 WHEN r2.service_type = 'moto_deportiva' THEN 'moto_deportiva'
                 WHEN r2.service_type LIKE 'moto%'     THEN 'moto'
                 WHEN r2.service_type = 'auto_confort' THEN 'confort'
                 WHEN r2.service_type LIKE 'auto%'     THEN 'auto'
                 WHEN r2.service_type = 'mensajeria'   THEN 'mensajeria'
                 ELSE 'triciclo'
               END) = v_group.label
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks ub
            WHERE (ub.blocker_id = r2.customer_id AND ub.blocked_id = dp.user_id)
               OR (ub.blocker_id = dp.user_id AND ub.blocked_id = r2.customer_id)
          )
          AND public._dispatch_same_test_world(r2.customer_id, dp.user_id)  -- 00685
      );

    IF v_dp_ids IS NULL OR array_length(v_dp_ids, 1) IS NULL THEN
      CONTINUE;
    END IF;

    IF v_group.label = 'mensajeria' THEN
      v_title := '📦 Hay una entrega esperando conductor';
      v_body  := 'Conéctate en TriciGo para tomar la entrega.';
    ELSE
      v_title := '🚕 Un pasajero está buscando ' || v_group.label;
      v_body  := 'Conéctate en TriciGo para tomar el viaje.';
    END IF;

    BEGIN
      PERFORM public.cron_http_post('driver-reactivation-push', 
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := v_headers,
        body    := jsonb_build_object(
          'user_ids', v_user_ids,
          'title',    v_title,
          'body',     v_body,
          'category', 'ride_matching',
          'data', jsonb_build_object('reason', 'driver_reactivation')
        )
      );

      INSERT INTO driver_reactivation_pushes (driver_profile_id, last_pushed_at)
      SELECT unnest(v_dp_ids), now()
      ON CONFLICT (driver_profile_id) DO UPDATE SET last_pushed_at = now();

      v_total := v_total + COALESCE(array_length(v_dp_ids, 1), 0);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[reactivation_push] group % failed: % %', v_group.label, SQLSTATE, SQLERRM;
    END;
  END LOOP;

  RETURN v_total;
END;
$fnbody$;

RESET ROLE;

DO $c$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_offline_drivers_for_searching_rides()'::regprocedure)
     <> 'dc738b434302e9f010ca8ff28d72b125' THEN
    RAISE EXCEPTION 'scaffold: notify_offline_drivers_for_searching_rides is not the live body';
  END IF;
END $c$;
