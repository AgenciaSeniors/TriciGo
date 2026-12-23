-- The bodies 00739 patches, and the ones that reach them, as production has them (md5 read there on
-- 2026-12-10). The support functions come from the 00683 rehearsal; admin_ride_assist_context, at the
-- end, as 00738 leaves it.
SET check_function_bodies = off;

-- dispatch_ride: md5 36b69c9e4c3cb6235d780e41099ea150, length 5837
CREATE OR REPLACE FUNCTION public.dispatch_ride(p_ride_id uuid, p_radius_m integer DEFAULT 5000)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride         rides%ROWTYPE;
  v_pickup_lat   double precision;
  v_pickup_lng   double precision;
  v_is_delivery  boolean;
  v_count        int := 0;
  v_round        int;
  v_offer_ttl_s  int;
  v_rider_rating numeric;
  v_threshold    numeric;
  v_limit        int;
  v_eff_radius   int;
  v_gated        boolean := false;
  v_reoffer_cooldown_s int;
BEGIN
  -- Who may call this is decided by EXECUTE, not here: only the owner and
  -- service_role hold it (00630). Triggers, cron jobs and other SECURITY
  -- DEFINER functions call it as the owner. A current_user test cannot tell
  -- callers apart: inside SECURITY DEFINER it is always the owner.

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','ride_not_found'); END IF;
  IF v_ride.status <> 'searching' THEN
    RETURN jsonb_build_object('error','ride_not_searching','status',v_ride.status);
  END IF;

  v_pickup_lat := ST_Y(v_ride.pickup_location::geometry);
  v_pickup_lng := ST_X(v_ride.pickup_location::geometry);
  v_is_delivery := (v_ride.ride_mode = 'cargo' OR v_ride.service_type = 'mensajeria');

  -- 00512: a cargo ride is INSERTed before its delivery_details row exists, and
  -- this runs inside the ride's own INSERT trigger. Dispatching now would mean
  -- dispatching without the package specs. Defer; trg_dispatch_on_delivery_details
  -- re-dispatches as soon as the specs land.
  IF v_is_delivery AND NOT EXISTS (
    SELECT 1 FROM delivery_details dd WHERE dd.ride_id = p_ride_id
  ) THEN
    RETURN jsonb_build_object('success', true, 'offers_created', 0,
                              'dispatch_round', v_ride.dispatch_round,
                              'deferred', 'awaiting_delivery_details');
  END IF;
  v_round := v_ride.dispatch_round + 1;

  -- 00524: radius and candidate limit come from config, not from the caller.
  -- 0 = unlimited/all (the low-supply default). The p_radius_m parameter is
  -- retained only so existing callers (insert trigger, retry cron, driver-online
  -- dispatcher) keep compiling.
  v_eff_radius := CASE WHEN get_platform_config_numeric('dispatch_stage1_seconds', 45) > 0  AND get_platform_config_numeric('dispatch_stage1_radius_m', 8000) > 0  AND v_ride.created_at > now() - make_interval(secs => get_platform_config_numeric('dispatch_stage1_seconds', 45)) THEN GREATEST(0, get_platform_config_numeric('dispatch_stage1_radius_m', 8000))::int ELSE GREATEST(0, get_platform_config_numeric('dispatch_max_radius_m', 0))::int END;
  v_limit      := GREATEST(0, get_platform_config_numeric('dispatch_offer_limit', 0))::int;
  v_reoffer_cooldown_s := GREATEST(0, get_platform_config_numeric('reoffer_cooldown_s', 120))::int;

  SELECT COALESCE((value)::int, 30) INTO v_offer_ttl_s
  FROM platform_config WHERE key = 'offer_ttl_seconds';
  IF v_offer_ttl_s IS NULL OR v_offer_ttl_s < 5 THEN v_offer_ttl_s := 30; END IF;

  -- Soft low-rating rider gate (first round only)
  v_threshold := get_platform_config_numeric('low_rating_rider_threshold', 3.0);
  IF v_round = 1 AND v_threshold > 0 THEN
    SELECT cp.rating_avg INTO v_rider_rating
      FROM customer_profiles cp WHERE cp.user_id = v_ride.customer_id;
    IF v_rider_rating IS NOT NULL AND v_rider_rating < v_threshold THEN
      v_gated := true;
      v_limit := GREATEST(1, get_platform_config_numeric('low_rating_rider_dispatch_limit', 5)::int);
      v_eff_radius := GREATEST(500, get_platform_config_numeric('low_rating_rider_radius_m', 3000)::int);
    END IF;
  END IF;

  -- 00524: EXPIRED offers past the cooldown re-arm (status back to 'pending',
  -- fresh TTL) so a distracted driver rings again while the ride keeps
  -- searching. Rejected/accepted/superseded offers are never touched.
  -- trg_notify_driver_reoffer (below) re-fires the push for re-arms.
  INSERT INTO ride_offers (ride_id, driver_profile_id, composite_score, distance_m, expires_at)
  SELECT p_ride_id, fbd.id, fbd.composite, fbd.distance_m,
         now() + (v_offer_ttl_s || ' seconds')::interval
  FROM find_best_drivers(
    v_pickup_lat,
    v_pickup_lng,
    v_ride.service_type,
    v_limit,
    v_eff_radius,
    v_is_delivery,
    v_ride.estimated_distance_m,
    (SELECT dd.package_category  FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.estimated_weight_kg FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.package_length_cm FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.package_width_cm  FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    (SELECT dd.package_height_cm FROM delivery_details dd WHERE dd.ride_id = p_ride_id),
    v_ride.corporate_account_id
  ) fbd
  WHERE NOT EXISTS (
    SELECT 1 FROM public.user_blocks ub
    WHERE (ub.blocker_id = v_ride.customer_id AND ub.blocked_id = fbd.user_id)
       OR (ub.blocker_id = fbd.user_id AND ub.blocked_id = v_ride.customer_id)
  )
  -- 00685: a test account's ride goes only to test drivers, a real ride only to real ones.
  AND public._dispatch_same_test_world(v_ride.customer_id, fbd.user_id)
  ON CONFLICT (ride_id, driver_profile_id) DO UPDATE
    SET status          = 'pending',
        expires_at      = EXCLUDED.expires_at,
        composite_score = EXCLUDED.composite_score,
        distance_m      = EXCLUDED.distance_m,
        responded_at    = NULL
    WHERE ride_offers.status = 'expired'
      AND ride_offers.expires_at < now() - make_interval(secs => v_reoffer_cooldown_s);

  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE rides SET dispatch_round = v_round, last_dispatched_at = now() WHERE id = p_ride_id;

  RETURN jsonb_build_object('success', true, 'offers_created', v_count,
                            'dispatch_round', v_round, 'ttl_seconds', v_offer_ttl_s,
                            'low_rating_gated', v_gated);
END;
$function$;
REVOKE ALL ON FUNCTION public.dispatch_ride FROM PUBLIC, anon, authenticated;

-- dispatch_searching_rides_for_driver: md5 5bb66ef3d51603259b1e39b8f830c806, length 615
CREATE OR REPLACE FUNCTION public.dispatch_searching_rides_for_driver(p_driver_profile_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  r     record;
  v_loc geography;
  v_max_radius_m int;
BEGIN
  SELECT current_location INTO v_loc
  FROM driver_profiles
  WHERE id = p_driver_profile_id;

  IF v_loc IS NULL THEN RETURN; END IF;

  -- 00524: same config as dispatch_ride. 0 = no distance cap.
  v_max_radius_m := GREATEST(0, get_platform_config_numeric('dispatch_max_radius_m', 0))::int;

  FOR r IN
    SELECT id FROM rides
    WHERE status = 'searching'
      AND pickup_location IS NOT NULL
      AND (v_max_radius_m <= 0 OR ST_DWithin(pickup_location, v_loc, v_max_radius_m))
  LOOP
    PERFORM dispatch_ride(r.id);
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public.dispatch_searching_rides_for_driver FROM PUBLIC, anon, authenticated;

-- dispatch_searching_rides_near_driver: md5 2b34bc2c1c0b82917ca81dbadaf679eb, length 181
CREATE OR REPLACE FUNCTION public.dispatch_searching_rides_near_driver()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.current_location IS NULL THEN RETURN NEW; END IF;
  PERFORM dispatch_searching_rides_for_driver(NEW.id);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.dispatch_searching_rides_near_driver FROM PUBLIC, anon, authenticated;

-- tg_redispatch_searching_on_ride_freed: md5 97283c1dd46d529810292e0c9ed9de8e, length 129
CREATE OR REPLACE FUNCTION public.tg_redispatch_searching_on_ride_freed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  PERFORM dispatch_searching_rides_for_driver(NEW.driver_id);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_redispatch_searching_on_ride_freed FROM PUBLIC, anon, authenticated;

-- on_ride_insert_dispatch: md5 93a4c0c44b85f4ed41ff6ba9785e9fd4, length 403
CREATE OR REPLACE FUNCTION public.on_ride_insert_dispatch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.status = 'searching'
     AND (NEW.is_scheduled IS NOT TRUE
          OR NEW.scheduled_at IS NULL
          OR NEW.scheduled_at <= now()) THEN
    IF NEW.is_scheduled IS TRUE AND NEW.scheduled_at IS NOT NULL AND NEW.scheduled_at <= now() THEN
      UPDATE rides SET scheduled_notified = true WHERE id = NEW.id;
    END IF;
    PERFORM dispatch_ride(NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.on_ride_insert_dispatch FROM PUBLIC, anon, authenticated;

-- tg_dispatch_on_delivery_details: md5 88a12f75dfa77176dfdadb48376819a3, length 591
CREATE OR REPLACE FUNCTION public.tg_dispatch_on_delivery_details()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status       TEXT;
  v_is_scheduled BOOLEAN;
  v_scheduled_at TIMESTAMPTZ;
BEGIN
  SELECT r.status::text, r.is_scheduled, r.scheduled_at
    INTO v_status, v_is_scheduled, v_scheduled_at
  FROM rides r WHERE r.id = NEW.ride_id;

  IF v_status = 'searching'
     AND (v_is_scheduled IS NOT TRUE
          OR v_scheduled_at IS NULL
          OR v_scheduled_at <= now()) THEN
    PERFORM dispatch_ride(NEW.ride_id);
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[dispatch_on_delivery_details] ride %: % %', NEW.ride_id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_dispatch_on_delivery_details FROM PUBLIC, anon, authenticated;

-- retry_dispatch_expired_rides: md5 1782a21256deceb7288892daae968729, length 1937
CREATE OR REPLACE FUNCTION public.retry_dispatch_expired_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  r record;
  v_processed   int := 0;
  v_failed      int := 0;
  v_last_error  text;
BEGIN
  FOR r IN
    SELECT id, dispatch_round
    FROM rides
    WHERE status = 'searching'
      AND (dispatch_round >= 1 OR ride_mode = 'cargo')
      AND COALESCE(last_dispatched_at, created_at) < now() - interval '30 seconds'
      AND NOT EXISTS (
        SELECT 1 FROM ride_offers o
        WHERE o.ride_id = rides.id
          AND o.status = 'pending'
          AND o.expires_at > now()
      )
  LOOP
    -- 00524: no radius ladder — dispatch_ride resolves radius/limit from
    -- platform_config (default: unlimited / all eligible drivers).
    -- 00647: one ride per subtransaction, so a ride that makes dispatch_ride
    -- fail does not stop the re-dispatch of the others.
    BEGIN
      PERFORM dispatch_ride(r.id);
      v_processed := v_processed + 1;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_last_error := 'ride ' || r.id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[retry_dispatch] not re-dispatched, %', v_last_error;
      PERFORM log_rpc_attempt('retry_dispatch_expired_rides', NULL, r.id, 'dispatch_failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END LOOP;

  -- 00524: nudge the dormant offline network. Own exception guard — a push
  -- problem must never break the dispatch retry loop.
  BEGIN
    PERFORM notify_offline_drivers_for_searching_rides();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[retry_dispatch] reactivation push failed: % %', SQLSTATE, SQLERRM;
  END;

  -- 00647: if no ride could be re-dispatched, fail the run, so that
  -- check_cron_sql_failures reports a broken dispatch_ride.
  IF v_failed > 0 AND v_processed = 0 THEN
    RAISE EXCEPTION 'retry_dispatch_expired_rides: none of the % rides could be re-dispatched, last error: %',
      v_failed, v_last_error;
  END IF;

  RETURN v_processed;
END;
$function$;
REVOKE ALL ON FUNCTION public.retry_dispatch_expired_rides FROM PUBLIC, anon, authenticated;

-- activate_scheduled_rides: md5 4ccac5902f86f94f4b4b4d3d2a7743e1, length 731
CREATE OR REPLACE FUNCTION public.activate_scheduled_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride RECORD;
  v_activated INTEGER := 0;
BEGIN
  FOR v_ride IN
    SELECT r.id
    FROM rides r
    WHERE r.is_scheduled = true
      AND r.scheduled_notified = false
      AND r.status = 'searching'
      AND r.scheduled_at IS NOT NULL
      AND r.scheduled_at <= NOW() + interval '10 minutes'
      AND r.scheduled_at >  NOW() - interval '15 minutes'
  LOOP
    BEGIN
      UPDATE rides SET scheduled_notified = true WHERE id = v_ride.id;
      PERFORM dispatch_ride(v_ride.id);
      v_activated := v_activated + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'activate_scheduled_rides: ride % no activado (%) — queda pending, reintenta', v_ride.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_activated;
END;
$function$;
REVOKE ALL ON FUNCTION public.activate_scheduled_rides FROM PUBLIC, anon, authenticated;

-- notify_offline_drivers_for_searching_rides: md5 169dbc8b959c8366565eca55a08ab6fc, length 9363
CREATE OR REPLACE FUNCTION public.notify_offline_drivers_for_searching_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  v_daily_cap     INT;   -- 00714
  v_ignored_limit INT;   -- 00714
  v_pause_days    INT;   -- 00714
  v_today         DATE;  -- 00714
BEGIN
  -- Kill switch. jsonb value read via #>> '{}' matches both boolean false and
  -- string "false" (platform_config jsonb trap).
  SELECT COALESCE((value #>> '{}'), 'true') INTO v_enabled
  FROM platform_config WHERE key = 'reactivation_push_enabled';
  IF v_enabled IN ('false', 'f') THEN RETURN 0; END IF;

  v_after_s    := GREATEST(0, get_platform_config_numeric('reactivation_push_after_s', 60))::int;
  v_cooldown_s := GREATEST(60, get_platform_config_numeric('reactivation_push_cooldown_s', 1800))::int;
  v_daily_cap     := GREATEST(0, get_platform_config_numeric('reactivation_push_daily_cap', 2))::int;            -- 00714
  v_ignored_limit := GREATEST(0, get_platform_config_numeric('reactivation_push_ignored_limit', 5))::int;        -- 00714
  v_pause_days    := GREATEST(1, get_platform_config_numeric('reactivation_push_ignored_pause_days', 7))::int;  -- 00714
  v_today         := (now() AT TIME ZONE 'America/Havana')::date;                                              -- 00714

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
      END AS label,
      -- 00716 (TG-9): a delivery, by the rule dispatch_ride uses.
      (r.ride_mode = 'cargo' OR r.service_type = 'mensajeria') AS is_cargo
    FROM rides r
    WHERE r.status = 'searching'
      AND r.created_at <= now() - make_interval(secs => v_after_s)
      AND NOT (COALESCE(r.is_scheduled, false) AND r.scheduled_at IS NOT NULL AND r.scheduled_at > now())
    GROUP BY 1, 2
    ORDER BY 2 DESC, 1  -- 00716: delivery groups first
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
      AND (NOT v_group.is_cargo OR v.accepts_cargo = true)  -- 00716
      AND NOT EXISTS (
        SELECT 1 FROM driver_reactivation_pushes p
        WHERE p.driver_profile_id = dp.id
          AND (
            p.last_pushed_at > now() - make_interval(secs => v_cooldown_s)
            -- 00714 (TG-42): at most v_daily_cap reminders per Havana day.
            OR (v_daily_cap > 0 AND p.push_day = v_today AND p.pushes_today >= v_daily_cap)
            -- 00714 (TG-42): v_ignored_limit reminders in a row without coming online
            -- earn a v_pause_days rest; coming online since the last one lifts it.
            -- (Coming online sets the streak back to 0: driver_profiles_reset_reactivation_streak.)
            OR (v_ignored_limit > 0
                AND p.ignored_streak >= v_ignored_limit
                AND p.last_pushed_at > now() - make_interval(days => v_pause_days))
          )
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
          -- 00716 (TG-9): a delivery reminder needs a searching delivery this
          -- vehicle can take, checked the way find_best_drivers checks it (00524),
          -- and a delivery with no delivery_details row is not offered yet (00512).
          AND (r2.ride_mode = 'cargo' OR r2.service_type = 'mensajeria') = v_group.is_cargo
          AND (NOT v_group.is_cargo OR EXISTS (
            SELECT 1 FROM delivery_details dd
            WHERE dd.ride_id = r2.id
              AND (dd.package_category IS NULL OR (
                    v.accepted_cargo_categories IS NOT NULL
                    AND array_length(v.accepted_cargo_categories, 1) > 0
                    AND dd.package_category = ANY(v.accepted_cargo_categories::text[])))
              AND (dd.estimated_weight_kg IS NULL
                   OR (v.max_cargo_weight_kg IS NOT NULL AND v.max_cargo_weight_kg >= dd.estimated_weight_kg))
              AND (dd.package_length_cm IS NULL
                   OR (v.max_cargo_length_cm IS NOT NULL AND v.max_cargo_length_cm >= dd.package_length_cm))
              AND (dd.package_width_cm IS NULL
                   OR (v.max_cargo_width_cm IS NOT NULL AND v.max_cargo_width_cm >= dd.package_width_cm))
              AND (dd.package_height_cm IS NULL
                   OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm))))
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

    IF v_group.is_cargo THEN  -- 00716
      v_title := '📦 Un envío está buscando '
                 || CASE WHEN v_group.label = 'mensajeria' THEN 'conductor' ELSE v_group.label END;
      v_body  := 'Conéctate en TriciGo para tomar el envío.';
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

      -- 00714 (TG-42): count the day's reminders and the ignored streak. Coming
      -- online sets the streak back to 0 (driver_profiles_reset_reactivation_streak).
      INSERT INTO driver_reactivation_pushes AS p
             (driver_profile_id, last_pushed_at, push_day, pushes_today, ignored_streak)
      SELECT unnest(v_dp_ids), now(), v_today, 1, 1
      ON CONFLICT (driver_profile_id) DO UPDATE SET
        last_pushed_at = now(),
        push_day       = v_today,
        pushes_today   = CASE WHEN p.push_day = v_today THEN p.pushes_today + 1 ELSE 1 END,
        ignored_streak = p.ignored_streak + 1;

      v_total := v_total + COALESCE(array_length(v_dp_ids, 1), 0);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[reactivation_push] group % failed: % %', v_group.label, SQLSTATE, SQLERRM;
    END;
  END LOOP;

  RETURN v_total;
END;
$function$;
REVOKE ALL ON FUNCTION public.notify_offline_drivers_for_searching_rides FROM PUBLIC, anon, authenticated;

-- _missed_rider_summary: md5 000c363a587e56216be9c32362144bf5, length 1620
CREATE OR REPLACE FUNCTION public._missed_rider_summary(p_user_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(user_id uuid, last_failed_ride_id uuid, last_failed_at timestamp with time zone, last_pickup text, last_dropoff text, failed_requests bigint, eligible boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH cfg AS (
    SELECT make_interval(secs => public.get_platform_config_numeric('support_alert_after_s', 60)::double precision) AS wait
  ), f AS (
    SELECT r.id, r.customer_id, r.canceled_at, r.pickup_address::text AS pickup, r.dropoff_address::text AS dropoff
      FROM public.rides r CROSS JOIN cfg
     WHERE r.status = 'canceled'
       AND r.driver_id IS NULL
       AND COALESCE(r.ride_mode, 'passenger') = 'passenger'
       AND r.canceled_at IS NOT NULL
       AND (p_user_id IS NULL OR r.customer_id = p_user_id)
       AND r.canceled_at - GREATEST(r.created_at, COALESCE(r.scheduled_at, r.created_at)) >= cfg.wait
  ), last AS (
    SELECT DISTINCT ON (f.customer_id) f.customer_id, f.id, f.canceled_at, f.pickup, f.dropoff
      FROM f ORDER BY f.customer_id, f.canceled_at DESC, f.id
  ), cnt AS (
    SELECT f.customer_id, count(*) AS n FROM f GROUP BY f.customer_id
  )
  SELECT l.customer_id, l.id, l.canceled_at, l.pickup, l.dropoff, c.n,
         (u.is_active
          AND NOT COALESCE(u.is_test, false)
          AND u.role::text NOT IN ('admin', 'super_admin', 'marketing', 'operator')
          AND l.customer_id NOT IN ('00000000-0000-0000-0000-000000000001'::uuid,
                                    '00000000-0000-0000-0000-000000000099'::uuid)
          AND NOT EXISTS (SELECT 1 FROM public.rides r2
                           WHERE r2.customer_id = l.customer_id AND r2.status IN ('completed', 'disputed')
                             AND r2.created_at > l.canceled_at))
    FROM last l
    JOIN cnt c ON c.customer_id = l.customer_id
    JOIN public.users u ON u.id = l.customer_id;
$function$;
REVOKE ALL ON FUNCTION public._missed_rider_summary FROM PUBLIC, anon, authenticated;

-- grant_missed_ride_apologies: md5 3f4714fd9cee90970bddbff000a7ab0f, length 6233
CREATE OR REPLACE FUNCTION public.grant_missed_ride_apologies()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c_platform constant uuid := '00000000-0000-0000-0000-000000000001';
  c_push_url constant text := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push';
  v_enabled text;
  v_since timestamptz;
  v_wait interval;
  v_key text;
  v_ride record;
  v_eligible boolean;
  v_coupon uuid;
  v_discount text;
  v_claim text;
  v_grant_id uuid;
  v_ticket_id uuid;
  v_outcome text;
  v_name text;
  v_done integer := 0;
  v_failed integer := 0;
BEGIN
  -- One run at a time: two overlapping runs would race for the same rides.
  IF NOT pg_try_advisory_xact_lock(hashtext('grant_missed_ride_apologies')) THEN
    RETURN 0;
  END IF;

  SELECT value #>> '{}' INTO v_enabled FROM platform_config WHERE key = 'missed_ride_auto_apology_enabled';
  IF lower(coalesce(v_enabled, 'true')) IN ('false', '0', 'off') THEN
    RETURN 0;
  END IF;
  SELECT (value #>> '{}')::timestamptz INTO v_since FROM platform_config WHERE key = 'missed_ride_auto_apology_since';
  IF v_since IS NULL THEN
    RAISE EXCEPTION 'grant_missed_ride_apologies: platform_config.missed_ride_auto_apology_since is missing'
      USING DETAIL = 'missed_ride_apology_no_since';
  END IF;
  v_wait := make_interval(secs => get_platform_config_numeric('support_alert_after_s', 60)::double precision);

  FOR v_ride IN
    SELECT r.id, r.customer_id
      FROM rides r
     WHERE r.status = 'canceled'
       AND r.driver_id IS NULL
       AND COALESCE(r.ride_mode, 'passenger') = 'passenger'
       AND r.canceled_at > GREATEST(v_since, now() - interval '2 hours')
       AND r.canceled_at - GREATEST(r.created_at, COALESCE(r.scheduled_at, r.created_at)) >= v_wait
       AND NOT EXISTS (SELECT 1 FROM missed_ride_auto_apologies a WHERE a.ride_id = r.id)
     ORDER BY r.canceled_at, r.id
     LIMIT 50
  LOOP
    IF v_key IS NULL THEN
      v_key := get_service_role_key();
      IF coalesce(v_key, '') = '' THEN
        RAISE EXCEPTION 'grant_missed_ride_apologies: no service role key in the vault'
          USING DETAIL = 'missed_ride_apology_no_service_key';
      END IF;
    END IF;

    BEGIN
      v_outcome := NULL; v_grant_id := NULL; v_ticket_id := NULL;

      SELECT s.eligible INTO v_eligible FROM _missed_rider_summary(v_ride.customer_id) s;
      IF NOT coalesce(v_eligible, false) THEN
        v_outcome := 'not_eligible';
      ELSIF NOT EXISTS (SELECT 1 FROM auth.users au
                         WHERE au.id = v_ride.customer_id AND au.phone_confirmed_at IS NOT NULL
                           AND coalesce(au.phone, '') <> '') THEN
        v_outcome := 'no_phone';
      ELSIF EXISTS (SELECT 1 FROM promotion_grants g
                     WHERE g.user_id = v_ride.customer_id AND g.source = 'missed_ride') THEN
        v_outcome := 'already_given';
      ELSE
        v_coupon := _missed_ride_current_coupon();
        v_discount := CASE WHEN v_coupon IS NOT NULL THEN _apology_discount_text(v_coupon) END;
        IF v_discount IS NULL THEN
          v_outcome := 'no_coupon';
        ELSE
          v_claim := _claim_reward(v_ride.customer_id, 'missed_ride_coupon');
          IF v_claim = 'taken' THEN
            -- The phone got the apology coupon before, on this or another account.
            v_outcome := 'already_given';
          ELSIF v_claim IS DISTINCT FROM 'claimed' THEN
            v_outcome := 'no_phone';
          ELSE
            INSERT INTO promotion_grants (promotion_id, user_id, source, granted_by)
            VALUES (v_coupon, v_ride.customer_id, 'missed_ride', c_platform)
            RETURNING id INTO v_grant_id;

            SELECT coalesce(split_part(_third_party_person_name(u.full_name), ' ', 1), '')
              INTO v_name FROM users u WHERE u.id = v_ride.customer_id;

            INSERT INTO support_tickets (user_id, ride_id, category, subject, status, priority)
            VALUES (v_ride.customer_id, v_ride.id, 'ride_issue', 'Disculpa por tu viaje sin chofer',
                    'waiting_user', 'low')
            RETURNING id INTO v_ticket_id;
            INSERT INTO ticket_messages (ticket_id, sender_id, message, is_admin)
            VALUES (v_ticket_id, c_platform,
                    CASE WHEN coalesce(v_name, '') <> '' THEN 'Hola ' || v_name || ', ' ELSE 'Hola, ' END
                    || 'sentimos que no encontraras chofer para tu viaje. Para agradecerte la paciencia, '
                    || 'tu próximo viaje tiene ' || v_discount
                    || ': se aplica solo cuando lo pidas. Si necesitas algo más, respóndenos aquí.',
                    true);

            PERFORM cron_http_post('missed-ride-apology',
              url     := c_push_url,
              headers := jsonb_build_object('Content-Type', 'application/json',
                                            'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
              body    := jsonb_build_object(
                           'user_id', v_ride.customer_id::text,
                           'title', 'Perdón, no encontramos chofer',
                           'body', 'Te regalamos ' || v_discount
                                   || ' en tu próximo viaje. Se aplica solo cuando lo pidas.',
                           'category', 'system',
                           'data', jsonb_build_object('event', 'missed_ride_apology',
                                                      'ticket_id', v_ticket_id::text)));
            v_outcome := 'granted';
          END IF;
        END IF;
      END IF;

      INSERT INTO missed_ride_auto_apologies (ride_id, user_id, outcome, grant_id, ticket_id)
      VALUES (v_ride.id, v_ride.customer_id, v_outcome, v_grant_id, v_ticket_id);
      v_done := v_done + 1;
    EXCEPTION WHEN OTHERS THEN
      -- This ride only: its claim, grant, ticket and push are undone, and the next run retries it.
      v_failed := v_failed + 1;
      PERFORM log_rpc_attempt('grant_missed_ride_apologies', NULL, v_ride.id, 'failed',
                              jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END LOOP;

  IF v_failed > 0 AND v_done = 0 THEN
    RAISE EXCEPTION 'grant_missed_ride_apologies: % ride(s) failed, none processed', v_failed
      USING DETAIL = 'missed_ride_apology_all_failed';
  END IF;
  RETURN v_done;
END;
$function$;
REVOKE ALL ON FUNCTION public.grant_missed_ride_apologies FROM PUBLIC, anon, authenticated;

-- _fare_raise_error: md5 c799c32e30980023c2cf0463d6d04fbf, length 3370
CREATE OR REPLACE FUNCTION public._fare_raise_error(p_ride rides, p_step_pct integer, p_expected_fare_cup integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_after_s integer := GREATEST(0, public.get_platform_config_numeric('fare_raise_after_s', 45))::int;
  v_gap_s   integer := GREATEST(0, public.get_platform_config_numeric('fare_raise_min_interval_s', 30))::int;
  -- rides_fare_raise_range caps fare_raise_pct at 100: a larger setting refuses with max_reached.
  v_max_pct integer := LEAST(100, GREATEST(0, public.get_platform_config_numeric('fare_raise_max_pct', 50)))::int;
  v_steps   jsonb;
  v_base    integer;
  v_new     integer;
BEGIN
  IF p_ride.status::text <> 'searching' OR p_ride.driver_id IS NOT NULL THEN
    RETURN 'not_searching';
  END IF;
  -- A prepaid or shared amount cannot change: a company prepays an estimate, and each payer of a
  -- split agreed to a share of a fixed fare. A scheduled ride is not searching for real yet.
  IF p_ride.corporate_account_id IS NOT NULL
     OR p_ride.payment_method::text NOT IN ('cash', 'tricicoin', 'mixed')
     OR EXISTS (SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride.id)
     OR (COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now()) THEN
    RETURN 'not_allowed';
  END IF;
  IF now() < GREATEST(p_ride.created_at, COALESCE(p_ride.scheduled_at, p_ride.created_at)) + make_interval(secs => v_after_s) THEN
    RETURN 'too_early';
  END IF;
  IF p_ride.fare_raised_at IS NOT NULL AND now() < p_ride.fare_raised_at + make_interval(secs => v_gap_s) THEN
    RETURN 'too_soon';
  END IF;
  SELECT value INTO v_steps FROM public.platform_config WHERE key = 'fare_raise_steps_pct';
  -- The admin panel can store the list as text ("10, 20, 30" or "[10, 20, 30]"), as it does with
  -- every other key: read that the same as the array (parseFareRaiseSteps in @tricigo/utils).
  IF jsonb_typeof(v_steps) = 'string' THEN
    BEGIN
      v_steps := to_jsonb(string_to_array(translate(v_steps #>> '{}', '[] ', ''), ',')::integer[]);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      v_steps := NULL;
    END;
  END IF;
  IF p_step_pct IS NULL OR jsonb_typeof(v_steps) IS DISTINCT FROM 'array' OR NOT (v_steps @> to_jsonb(p_step_pct)) THEN
    RETURN 'invalid_step';
  END IF;
  IF COALESCE(p_ride.fare_raise_pct, 0) + p_step_pct > v_max_pct THEN
    RETURN 'max_reached';
  END IF;
  IF p_expected_fare_cup IS DISTINCT FROM p_ride.estimated_fare_cup THEN
    RETURN 'fare_changed';
  END IF;
  -- complete_ride_and_pay charges a TriciCoin ride from customer_cash; the rider app books it only
  -- with 1.2 times the fare (the rule of _ride_service_change_error, 00628).
  v_base := COALESCE(p_ride.estimated_fare_cup, 0) - COALESCE(p_ride.fare_raise_cup, 0);
  v_new  := v_base + public._fare_raise_amount(v_base, COALESCE(p_ride.fare_raise_pct, 0) + p_step_pct);
  -- A raise never lowers the fare. The INSERT trigger keeps fare_raise_cup honest; this holds even
  -- if something else writes it.
  IF v_base <= 0 OR v_new <= COALESCE(p_ride.estimated_fare_cup, 0) THEN
    RETURN 'not_allowed';
  END IF;
  IF p_ride.payment_method::text = 'tricicoin' AND NOT EXISTS (
       SELECT 1 FROM public.wallet_accounts w
       WHERE w.user_id = p_ride.customer_id
         AND w.account_type = 'customer_cash'
         AND w.balance - COALESCE(w.held_balance, 0) >= ceil(v_new * 1.2)) THEN
    RETURN 'rider_balance_too_low';
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public._fare_raise_error FROM PUBLIC, anon, authenticated;


-- notify_ride_status_change: md5 77b86ba35c66e0b7d75f1dfd7a4d4277, length 5412
CREATE OR REPLACE FUNCTION public.notify_ride_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_recipient_id UUID;
  v_title TEXT;
  v_body TEXT;
  v_payload JSONB;
  v_service_key TEXT;
  v_headers JSONB;
  v_data JSONB;
  v_is_delivery BOOLEAN;
BEGIN
  -- 00694: driver_finish_ride walks the missing steps in one go; only 'completed' is news.
  IF COALESCE(current_setting('app.ride_finish_walk', true), '') = '1' AND NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;
  -- 00699: the "completed" pushes go out when the transaction commits, from the deferred
  -- trigger trg_push_ride_completed (the one that passes an argument), with the ride as it ends
  -- the transaction: complete_ride_and_pay turns a TriciCoin ride the wallet does not cover into
  -- mixed after it completes it (00637), and the push names the payment method.
  IF NEW.status = 'completed' THEN
    IF TG_NARGS = 0 THEN
      RETURN NEW;
    END IF;
    SELECT * INTO NEW FROM public.rides WHERE id = NEW.id;
    IF NOT FOUND OR NEW.status IS DISTINCT FROM 'completed' THEN
      RETURN NEW;
    END IF;
  END IF;
  -- 00702: a delivery (ride_mode = cargo) gets package copy; its sender is usually not in the car (QA R9-05).
  v_is_delivery := COALESCE(NEW.ride_mode, '') = 'cargo';
  v_data := jsonb_build_object(
    'type', 'ride',
    'ride_id', NEW.id::text,
    'status', NEW.status::text
  );

  CASE NEW.status
    WHEN 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor asignado';
      v_body := 'Un conductor aceptó tu viaje';

    WHEN 'driver_en_route' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor en camino';
      v_body := 'Tu conductor va en camino';

    WHEN 'arrived_at_pickup' THEN
      v_recipient_id := NEW.customer_id;
      v_title := 'Conductor llegó';
      v_body := 'Tu conductor está en el punto de recogida';

    WHEN 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete va en camino' ELSE 'Viaje iniciado' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor recogió tu paquete y va al destino' ELSE 'Tu viaje ha comenzado' END;

    WHEN 'arrived_at_destination' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Tu paquete llegó al destino' ELSE 'Llegaste a tu destino' END;
      v_body := CASE WHEN v_is_delivery THEN 'El conductor está entregando tu paquete' ELSE 'Tu conductor ha llegado al punto de destino' END;

    WHEN 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_title := CASE WHEN v_is_delivery THEN 'Paquete entregado' ELSE 'Viaje completado' END;
      IF NEW.final_fare_cup IS NOT NULL AND NEW.final_fare_cup > 0 THEN
        -- 00699: the amount as the "Viaje completado" screen shows it ("2,974 TRC"):
        -- comma thousands, no dollar sign, TRC on a ride paid with TriciCoin.
        v_body := 'Pago: ' || to_char(NEW.final_fare_cup, 'FM999,999,999')
          || CASE WHEN NEW.payment_method = 'tricicoin' THEN ' TRC' ELSE ' CUP' END
          || CASE WHEN v_is_delivery THEN '. ¡Gracias por enviar con TriciGo!' ELSE '. ¡Gracias por viajar con TriciGo!' END;
        v_data := v_data || jsonb_build_object(
          'final_fare_cup', NEW.final_fare_cup,
          'payment_method', COALESCE(NEW.payment_method, 'cash')
        );
      ELSE
        v_body := CASE WHEN v_is_delivery THEN 'Tu paquete fue entregado. ¡Gracias!' ELSE 'Tu viaje ha terminado. ¡Gracias!' END;
      END IF;

    WHEN 'canceled' THEN
      IF NEW.canceled_by = NEW.customer_id THEN
        IF NEW.driver_id IS NOT NULL THEN
          v_recipient_id := get_driver_user_id(NEW.driver_id);
          v_title := 'Viaje cancelado';
          v_body := 'El pasajero canceló el viaje';
        ELSE
          RETURN NEW;
        END IF;
      ELSE
        v_recipient_id := NEW.customer_id;
        v_title := 'Viaje cancelado';
        v_body := 'Tu viaje fue cancelado';
      END IF;

    ELSE
      RETURN NEW;
  END CASE;

  IF v_recipient_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  v_payload := jsonb_build_object(
    'user_id',  v_recipient_id::text,
    'title',    v_title,
    'body',     v_body,
    'category', 'ride',
    'data',     v_data
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := v_payload
  );

  IF NEW.status = 'completed' AND NEW.driver_id IS NOT NULL THEN
    PERFORM net.http_post(
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := v_headers,
      body    := jsonb_build_object(
        'user_id',  get_driver_user_id(NEW.driver_id)::text,
        'title',    'Viaje completado',
        'body',     'Viaje completado. ¡Revisa tus ganancias!',
        'category', 'ride',
        'data', jsonb_build_object(
          'type',    'ride',
          'ride_id', NEW.id::text,
          'status', 'completed'
        )
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_ride_status_change] exception for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.notify_ride_status_change FROM PUBLIC, anon, authenticated;

-- admin_ride_assist_context: what 00738 does to it, md5 07ab8b825a75a5630efbc453430f72e8.
DO $patch$
DECLARE
  v_old text := $o$'offered_at', o.offered_at, 'expires_at'$o$;
  v_new text := $n$'offered_at', o.offered_at,
               -- 00738: the last time support sent it (a resend keeps offered_at).
               'last_sent_at', GREATEST(o.offered_at, (
                 SELECT max(a.created_at) FROM public.admin_actions a
                 WHERE a.target_id = v_ride.id::text AND a.action = 'support_offer_ride'
                   AND a.new_values ->> 'driver_profile_id' = o.driver_profile_id::text
                   AND a.new_values ->> 'mode' IS DISTINCT FROM 'extended')),
               'expires_at'$n$;
BEGIN
  EXECUTE replace(pg_get_functiondef('public.admin_ride_assist_context(uuid)'::regprocedure), v_old, v_new);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.admin_ride_assist_context(uuid)'::regprocedure) <> '07ab8b825a75a5630efbc453430f72e8' THEN
    RAISE EXCEPTION 'admin_ride_assist_context is not the body 00738 leaves';
  END IF;
END
$patch$;

-- md5 a10b32faa70317e5bd2c02dfa9e1da5c, the one in production on 2026-12-10.
CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid      uuid;
  v_ride            rides%ROWTYPE;
  v_is_customer     boolean := false;
  v_is_driver       boolean := false;
  v_canceled_by     uuid;
  v_window_s        integer := 120;
  v_active          boolean := false;
  v_within_grace    boolean := false;
  v_eligible        boolean := false;
  v_count_24h       integer := 0;
  v_rating_value    numeric := NULL;
  v_is_grace        boolean := true;
  v_stars_before    numeric := NULL;
  v_stars_after     numeric := NULL;
BEGIN
  v_caller_uid := auth.uid();
  IF v_caller_uid IS NULL THEN
    PERFORM log_rpc_attempt('cancel_ride', NULL, p_ride_id, 'unauthenticated', NULL);
    RETURN jsonb_build_object('error','unauthenticated');
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_not_found', NULL);
    RETURN jsonb_build_object('error','ride_not_found');
  END IF;

  IF v_ride.status IN ('completed','canceled') THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'ride_already_closed', jsonb_build_object('status', v_ride.status));
    RETURN jsonb_build_object('error','ride_already_closed','status',v_ride.status);
  END IF;

  v_is_customer := (v_ride.customer_id = v_caller_uid);
  IF v_ride.driver_id IS NOT NULL THEN
    v_is_driver := EXISTS (
      SELECT 1 FROM driver_profiles WHERE id = v_ride.driver_id AND user_id = v_caller_uid
    );
  END IF;

  IF NOT v_is_customer AND NOT v_is_driver THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'unauthorized', NULL);
    RETURN jsonb_build_object('error','unauthorized');
  END IF;

  v_canceled_by := v_caller_uid;

  UPDATE rides SET
    status = 'canceled',
    canceled_at = now(),
    canceled_by = v_canceled_by,
    cancellation_reason = COALESCE(p_reason, cancellation_reason), cancellation_reason_code = CASE WHEN p_reason = ANY(ARRAY['changed_plans','driver_delay','wrong_price','other','no_show','passenger_gone','breakdown','safety','emergency']) THEN p_reason ELSE cancellation_reason_code END
  WHERE id = p_ride_id;

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

  SELECT COALESCE(free_cancel_window_s, 120) INTO v_window_s
    FROM cancellation_fee_configs
   WHERE service_type = v_ride.service_type AND is_active = true;
  IF v_window_s IS NULL THEN v_window_s := 120; END IF;

  v_active := v_ride.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress');
  v_within_grace := (v_ride.accepted_at IS NOT NULL
                     AND EXTRACT(EPOCH FROM (now() - v_ride.accepted_at)) <= v_window_s);
  -- A driver cancelling for passenger no-show is NOT penalized.
  v_eligible := v_active AND NOT v_within_grace
                AND NOT (COALESCE(p_reason, '') = ANY(ARRAY['no_show','passenger_no_show','passenger_gone','breakdown','safety','emergency']));

  IF v_is_driver THEN
    SELECT rating_avg INTO v_stars_before FROM driver_profiles WHERE user_id = v_canceled_by;
  ELSE
    SELECT rating_avg INTO v_stars_before FROM customer_profiles WHERE user_id = v_canceled_by;
  END IF;
  v_stars_after := v_stars_before;

  IF v_eligible THEN
    SELECT COUNT(*) INTO v_count_24h
      FROM cancellation_rating_events
     WHERE user_id = v_canceled_by
       AND created_at > now() - INTERVAL '24 hours';

    v_rating_value := CASE
      WHEN v_count_24h = 0 THEN NULL
      WHEN v_count_24h = 1 THEN get_platform_config_numeric('cancel_rating_value_second', 3.0)
      ELSE                        get_platform_config_numeric('cancel_rating_value_third', 2.0)
    END;
    v_is_grace := (v_rating_value IS NULL);

    INSERT INTO cancellation_rating_events (user_id, ride_id, rating_value, role_at_event, reason)
    VALUES (
      v_canceled_by, p_ride_id, v_rating_value,
      CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      COALESCE(p_reason, 'late_cancellation')
    )
    ON CONFLICT (user_id, ride_id) WHERE ride_id IS NOT NULL DO NOTHING;

    PERFORM set_config('app.trusted_cancel_update', '1', true);
    UPDATE users
       SET cancellation_count = COALESCE(cancellation_count, 0) + 1,
           last_cancellation_at = now()
     WHERE id = v_canceled_by;
    PERFORM set_config('app.trusted_cancel_update', 'off', true);

    IF v_is_driver THEN
      SELECT rating_avg INTO v_stars_after FROM driver_profiles WHERE user_id = v_canceled_by;
    ELSE
      SELECT rating_avg INTO v_stars_after FROM customer_profiles WHERE user_id = v_canceled_by;
    END IF;
  ELSE
    v_is_grace := true;
  END IF;

  PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'success',
    jsonb_build_object(
      'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
      'eligible', v_eligible,
      'is_grace', v_is_grace,
      'rating_value', v_rating_value,
      'cancel_count_24h', v_count_24h,
      'stars_before', v_stars_before,
      'stars_after', v_stars_after
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'ride_id', p_ride_id,
    'canceled_by', v_canceled_by,
    'canceled_role', CASE WHEN v_is_customer THEN 'customer' ELSE 'driver' END,
    'fee_cup', 0,
    'fee_trc', 0,
    'fee_reason', CASE WHEN v_eligible AND NOT v_is_grace THEN 'rating_penalty' ELSE 'free_cancel' END,
    'penalty_amount', 0,
    'is_blocked', false,
    'rating_penalized', (v_eligible AND v_rating_value IS NOT NULL),
    'is_grace', v_is_grace,
    'cancel_count_24h', v_count_24h,
    'rating_value', v_rating_value,
    'stars_before', v_stars_before,
    'stars_after', v_stars_after
  );
END;
$function$;
