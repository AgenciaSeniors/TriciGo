-- Production's bodies, byte for byte (pg_get_functiondef, 2027-01-01). scaffold.sql checks their md5.

CREATE OR REPLACE FUNCTION public.get_platform_config_numeric(p_key text, p_fallback numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_raw JSONB;
  v_out NUMERIC;
BEGIN
  SELECT value INTO v_raw FROM platform_config WHERE key = p_key;
  IF v_raw IS NULL THEN
    RETURN p_fallback;
  END IF;

  -- `#>> '{}'` unwraps the JSONB scalar safely whether it was written
  -- as a string ('"0.15"') or as a JSON number (0.15). Cast to NUMERIC
  -- after.
  BEGIN
    v_out := (v_raw #>> '{}')::NUMERIC;
  EXCEPTION WHEN OTHERS THEN
    v_out := p_fallback;
  END;

  RETURN COALESCE(v_out, p_fallback);
END;
$function$;

CREATE OR REPLACE FUNCTION public._ride_search_started_at(p_ride rides)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT CASE WHEN NOT COALESCE(p_ride.is_scheduled, false) THEN p_ride.created_at WHEN NOT COALESCE(p_ride.scheduled_notified, false) THEN NULL ELSE COALESCE(p_ride.search_started_at, GREATEST(p_ride.created_at, p_ride.scheduled_at)) END $function$;

CREATE OR REPLACE FUNCTION public._dispatch_same_test_world(p_customer_id uuid, p_driver_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_customer_id), false)
       = COALESCE((SELECT u.is_test FROM public.users u WHERE u.id = p_driver_user_id), false);
$function$;

CREATE OR REPLACE FUNCTION public._md_driver_allowed(p_driver_profile_id uuid, p_service_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_service_type = 'moto_deportiva' THEN
      EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
    -- 00781: a pilot in "Solo mensajería" gets deliveries. Every caller also refuses him passenger rides.
    ELSE NOT EXISTS (SELECT 1 FROM public.moto_deportiva_pilots WHERE driver_profile_id = p_driver_profile_id)
      OR EXISTS (SELECT 1 FROM public.driver_profiles WHERE id = p_driver_profile_id AND cargo_only)
  END
$function$;

CREATE OR REPLACE FUNCTION public._ride_people(p_ride public.rides)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT GREATEST(1, p_ride.passenger_count,
                  CASE WHEN p_ride.shared_ride THEN p_ride.shared_ride_seats_occupied END)
$function$;

CREATE OR REPLACE FUNCTION public._chosen_vehicle_carries(p_ride public.rides, p_driver_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT CASE WHEN COALESCE(p_ride.ride_mode::text, '') = 'cargo' OR p_ride.service_type = 'mensajeria' THEN
      EXISTS (
        SELECT 1 FROM public.vehicles v
         LEFT JOIN public.delivery_details dd ON dd.ride_id = p_ride.id
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.accepts_cargo IS TRUE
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
                OR (v.max_cargo_height_cm IS NOT NULL AND v.max_cargo_height_cm >= dd.package_height_cm)))
    ELSE  -- 00861: seats for everyone. One person fits in any vehicle.
      public._ride_people(p_ride) = 1 OR EXISTS (
        SELECT 1 FROM public.vehicles v
         WHERE v.driver_id = p_driver_id AND v.is_active AND v.capacity >= public._ride_people(p_ride))
    END
$function$;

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
        WHEN r.service_type = 'bicicleta_envio' THEN 'bicicleta'  -- 00781
        WHEN r.service_type = 'mensajeria'   THEN 'mensajeria'
        ELSE 'triciclo'
      END AS label,
      -- 00716 (TG-9): a delivery, by the rule dispatch_ride uses.
      (r.ride_mode = 'cargo' OR r.service_type = 'mensajeria') AS is_cargo
    FROM rides r
    WHERE r.status = 'searching'
      AND public._ride_search_started_at(r) <= now() - make_interval(secs => v_after_s)  -- 00739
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
        OR (v_group.label = 'bicicleta' AND v.type = 'bicicleta')  -- 00781
        OR (v_group.label = 'mensajeria' AND v.accepts_cargo = true AND v.type <> 'bicicleta')  -- 00781
      )
      AND (NOT v_group.is_cargo OR v.accepts_cargo = true)  -- 00716
      AND (v_group.is_cargo OR NOT dp.cargo_only)  -- 00781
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
          AND public._ride_search_started_at(r2) <= now() - make_interval(secs => v_after_s)  -- 00739
          AND (CASE
                 WHEN r2.service_type LIKE 'triciclo%' THEN 'triciclo'
                 WHEN r2.service_type = 'moto_deportiva' THEN 'moto_deportiva'
                 WHEN r2.service_type LIKE 'moto%'     THEN 'moto'
                 WHEN r2.service_type = 'auto_confort' THEN 'confort'
                 WHEN r2.service_type LIKE 'auto%'     THEN 'auto'
                 WHEN r2.service_type = 'bicicleta_envio' THEN 'bicicleta'  -- 00781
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
          AND public._chosen_vehicle_carries(r2, dp.id)  -- 00861: with seats for everyone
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
