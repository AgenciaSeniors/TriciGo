-- supabase/tests/00692/live-bodies.sql
-- The five functions 00692 patches that the 00659 base does not have, with the
-- bodies prod had before 00692. Rebuilt on 2026-11-22 from the live definitions
-- (pg_get_functiondef) by undoing the 00692 replacements; every md5 below is the
-- one the migration expects before it. update_ride_status_v2 comes from the 00659 chain.
SET ROLE tricigo_owner;

-- live admin_get_ride_track: md5 1dd58e5e47e1be44060de1312a42d04d
CREATE OR REPLACE FUNCTION public.admin_get_ride_track(p_ride_id uuid)
 RETURNS TABLE(latitude double precision, longitude double precision, heading numeric, speed numeric, recorded_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND u.role IN ('admin','super_admin')) THEN
    RAISE EXCEPTION 'forbidden: admin role required';
  END IF;
  RETURN QUERY
  SELECT
    ST_Y(e.location::geometry)::double precision,
    ST_X(e.location::geometry)::double precision,
    e.heading, e.speed, e.recorded_at
  FROM ride_location_events e
  WHERE e.ride_id = p_ride_id
  ORDER BY e.recorded_at ASC
  LIMIT 5000;
END;
$function$;

-- live calculate_ride_distance: md5 02532e947c3b120bb666d52ddaa4400c
CREATE OR REPLACE FUNCTION public.calculate_ride_distance(p_ride_id uuid)
 RETURNS TABLE(distance_m integer, point_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_distance FLOAT := 0;
  v_count INTEGER := 0;
  v_segment FLOAT;
  v_prev GEOGRAPHY;
  v_curr GEOGRAPHY;
  rec RECORD;
  c_max_segment_m CONSTANT FLOAT := 1000.0;
BEGIN
  FOR rec IN
    SELECT location
    FROM ride_location_events
    WHERE ride_id = p_ride_id
      AND location IS NOT NULL
      AND NOT (
        ABS(ST_X(location::geometry)) < 0.001
        AND ABS(ST_Y(location::geometry)) < 0.001
      )
    ORDER BY recorded_at ASC
  LOOP
    v_curr := rec.location;
    v_count := v_count + 1;
    IF v_prev IS NOT NULL THEN
      v_segment := ST_Distance(v_prev, v_curr);
      IF v_segment <= c_max_segment_m THEN
        v_distance := v_distance + v_segment;
      END IF;
    END IF;
    v_prev := v_curr;
  END LOOP;

  RETURN QUERY SELECT v_distance::INTEGER AS distance_m, v_count AS point_count;
END;
$function$;

-- live check_stuck_active_rides: md5 bb84304cf98114f9597c8a68f6f0cee5
CREATE OR REPLACE FUNCTION public.check_stuck_active_rides()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_enabled     text;
  v_win_s       integer;
  v_radius_m    integer;
  v_chat_s      integer;
  v_now         timestamptz := now();
  v_ride        RECORD;
  v_last_loc    geography;
  v_pt_count    integer;
  v_max_dist    numeric;
  v_span_s      numeric;
  v_blocked     boolean;
  v_chat        boolean;
  v_reason      text;
  v_customer    text;
  v_driver_name text;
  v_driver_tel  text;
  v_service_key text;
  v_headers     jsonb;
  v_to_raw      text;
  v_rcpt        text;
  v_subject     text;
  v_html        text;
  v_alerted     integer := 0;
  v_resolved    integer := 0;
  v_sent        integer := 0;
BEGIN
  -- Trampa jsonb (CLAUDE.md): #>> '{}' normaliza boolean true y string "true"
  -- a 'true', así el kill-switch funciona con ambas formas.
  SELECT value #>> '{}' INTO v_enabled FROM platform_config WHERE key = 'stuck_ride_watchdog_enabled';
  IF COALESCE(v_enabled, 'true') = 'false' THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'disabled');
  END IF;

  v_win_s    := COALESCE(get_platform_config_numeric('stuck_ride_stationary_min_s', 300), 300)::int;
  v_radius_m := COALESCE(get_platform_config_numeric('stuck_ride_stationary_radius_m', 60), 60)::int;
  v_chat_s   := COALESCE(get_platform_config_numeric('stuck_ride_chat_window_s', 900), 900)::int;

  -- 1) Resolver en silencio las alertas cuyo viaje ya cerró.
  UPDATE stuck_ride_alerts sa SET resolved_at = v_now
  FROM rides rr
  WHERE rr.id = sa.ride_id
    AND sa.resolved_at IS NULL
    AND rr.status NOT IN ('in_progress', 'arrived_at_destination')
    -- 00555: 00542 alerta sobre arrived_at_pickup, un estado que este
    -- barrido no cubre; sin esto la alerta se retiraba sin avisar.
    AND NOT (sa.reason = 'dead_driver_app' AND rr.status = 'arrived_at_pickup');
  GET DIAGNOSTICS v_resolved = ROW_COUNT;

  -- 2) Barrer los viajes activos aún no alertados.
  FOR v_ride IN
    SELECT rr.id, rr.status, rr.pickup_address, rr.dropoff_address,
           rr.customer_id, rr.driver_id, rr.pickup_at, rr.accepted_at, rr.created_at
    FROM rides rr
    WHERE rr.status IN ('in_progress', 'arrived_at_destination')
      AND NOT EXISTS (SELECT 1 FROM stuck_ride_alerts sa WHERE sa.ride_id = rr.id)
  LOOP
    -- Señal directa: intentos de finalizar bloqueados por distancia (00537).
    SELECT EXISTS (
      SELECT 1 FROM validation_events ve
      WHERE ve.ride_id = v_ride.id
        AND ve.event_type = 'complete_blocked_distance'
        AND ve.created_at >= COALESCE(v_ride.accepted_at, v_ride.created_at)
    ) INTO v_blocked;

    v_reason := NULL;

    IF v_blocked THEN
      v_reason := 'complete_blocked';
      v_max_dist := NULL;
      v_span_s := NULL;
    ELSE
      -- Señal inferida: conductor quieto + chat reciente.
      SELECT le.location::geography INTO v_last_loc
      FROM ride_location_events le
      WHERE le.ride_id = v_ride.id
      ORDER BY le.recorded_at DESC, le.id DESC
      LIMIT 1;

      IF v_last_loc IS NOT NULL THEN
        SELECT count(*),
               max(ST_Distance(le.location::geography, v_last_loc)),
               extract(epoch FROM (max(le.recorded_at) - min(le.recorded_at)))
          INTO v_pt_count, v_max_dist, v_span_s
        FROM ride_location_events le
        WHERE le.ride_id = v_ride.id
          AND le.recorded_at >= v_now - make_interval(secs => v_win_s);

        IF v_pt_count >= 3
           AND v_span_s >= (v_win_s * 0.8)
           AND v_max_dist <= v_radius_m THEN
          SELECT EXISTS (
            SELECT 1 FROM ride_messages rm
            WHERE rm.ride_id = v_ride.id
              AND rm.created_at >= v_now - make_interval(secs => v_chat_s)
          ) INTO v_chat;
          IF v_chat THEN
            v_reason := 'stationary_chat';
          END IF;
        END IF;
      END IF;
    END IF;

    CONTINUE WHEN v_reason IS NULL;

    INSERT INTO stuck_ride_alerts (ride_id, reason, details)
    VALUES (
      v_ride.id,
      v_reason,
      jsonb_build_object(
        'status_at_detection', v_ride.status,
        'stationary_max_dist_m', v_max_dist,
        'stationary_span_s', v_span_s
      )
    )
    ON CONFLICT (ride_id) DO NOTHING;
    v_alerted := v_alerted + 1;

    -- 3) Email (best-effort; la alerta ya quedó persistida).
    BEGIN
      SELECT u.full_name INTO v_customer FROM users u WHERE u.id = v_ride.customer_id;
      SELECT u.full_name, u.phone INTO v_driver_name, v_driver_tel
      FROM driver_profiles dp JOIN users u ON u.id = dp.user_id
      WHERE dp.id = v_ride.driver_id;

      SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'stuck_ride_alert_email';
      IF v_to_raw IS NULL OR position('@' IN v_to_raw) = 0 THEN
        SELECT value #>> '{}' INTO v_to_raw FROM platform_config WHERE key = 'business_notification_email';
      END IF;

      IF v_to_raw IS NOT NULL AND position('@' IN v_to_raw) > 0 THEN
        v_service_key := get_service_role_key();
        v_headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_service_key,
          'apikey', v_service_key);

        v_subject := '[TriciGo] Viaje trabado #' || left(v_ride.id::text, 8)
          || CASE WHEN v_reason = 'complete_blocked'
               THEN ' — conductor bloqueado al finalizar'
               ELSE ' — detenido con chat activo' END;

        v_html := '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
          || '<h2 style="color:#d97706;border-bottom:2px solid #d97706;padding-bottom:8px">Viaje posiblemente trabado</h2>'
          || '<p>'
          || CASE WHEN v_reason = 'complete_blocked'
               THEN 'La app del conductor registró <b>intentos de finalizar bloqueados por distancia al pin</b> (validation_events <code>complete_blocked_distance</code>). Puede ser un pin de destino mal geocodificado — mismo patrón del incidente b428022b.'
               ELSE 'El conductor lleva <b>&ge;' || (v_win_s / 60)::text || ' min detenido</b> con el viaje abierto y hay <b>chat reciente</b> entre las partes. Suele significar que están resolviendo a mano algo que la app no deja hacer.'
             END
          || '</p>'
          || '<table style="width:100%;border-collapse:collapse;margin:16px 0">'
          || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Viaje</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">#' || left(v_ride.id::text, 8) || ' (' || v_ride.status || ')</td></tr>'
          || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Cliente</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(COALESCE(v_customer, '—')) || '</td></tr>'
          || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Conductor</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(COALESCE(v_driver_name, '—')) || ' ' || public._html_escape(v_driver_tel) || '</td></tr>'
          || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Origen</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(COALESCE(v_ride.pickup_address, '—')) || '</td></tr>'
          || '<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>Destino</b></td><td style="padding:6px;border-bottom:1px solid #eee;text-align:right">' || public._html_escape(COALESCE(v_ride.dropoff_address, '—')) || '</td></tr>'
          || '<tr><td style="padding:6px"><b>Detectado (UTC)</b></td><td style="padding:6px;text-align:right">' || v_now::text || '</td></tr>'
          || '</table>'
          || '<p><a href="https://admin.tricigo.com/rides/' || v_ride.id::text || '" '
          || 'style="display:inline-block;background:#d97706;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Ver viaje en el admin</a></p>'
          || '<p style="color:#777;font-size:12px">Watchdog de viajes trabados (00538). Se alerta una sola vez por viaje. No responder.</p>'
          || '</body></html>';

        FOR v_rcpt IN
          SELECT btrim(x) FROM unnest(string_to_array(v_to_raw, ',')) AS t(x)
          WHERE position('@' IN x) > 0
        LOOP
          PERFORM public.cron_http_post('stuck-ride-alert', 
            url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
            headers := v_headers,
            body    := jsonb_build_object(
                         'recipient_email', v_rcpt,
                         'subject', v_subject,
                         -- HTML crudo: legacy path de resolveTemplate() (patrón 00503).
                         'template', v_html,
                         'data', '{}'::jsonb));
          v_sent := v_sent + 1;
        END LOOP;

        UPDATE stuck_ride_alerts SET emailed_at = v_now WHERE ride_id = v_ride.id;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'stuck-ride email failed for ride %: % %', v_ride.id, SQLSTATE, SQLERRM;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true, 'alerted', v_alerted, 'resolved', v_resolved, 'emails_sent', v_sent);

END;
$function$;

-- live compute_ride_trail_distance_m: md5 998812627ebecafc302397e20f0f3d6d
CREATE OR REPLACE FUNCTION public.compute_ride_trail_distance_m(p_ride_id uuid, p_since timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  rec RECORD;
  v_prev geography := NULL;
  v_prev_at timestamptz := NULL;
  v_total numeric := 0;
  v_seg numeric;
  v_dt numeric;
  v_points integer := 0;
  -- 35 m/s (~126 km/h): un segmento que implique más velocidad es un salto
  -- entre streams con relojes distintos (replay offline), no movimiento real.
  v_max_speed numeric := 35;
  -- <3 m entre fixes es jitter de GPS parado; no suma pero ancla el tiempo.
  v_min_step numeric := 3;
BEGIN
  FOR rec IN
    SELECT location::geography AS g, recorded_at
    FROM ride_location_events
    WHERE ride_id = p_ride_id
      AND recorded_at >= p_since
    ORDER BY recorded_at, id
  LOOP
    v_points := v_points + 1;
    IF v_prev IS NULL THEN
      v_prev := rec.g;
      v_prev_at := rec.recorded_at;
      CONTINUE;
    END IF;

    v_seg := ST_Distance(v_prev, rec.g);
    v_dt := GREATEST(EXTRACT(EPOCH FROM (rec.recorded_at - v_prev_at)), 0.001);

    IF v_seg < v_min_step THEN
      -- jitter / duplicado en el mismo punto: avanza el ancla temporal
      v_prev := rec.g;
      v_prev_at := rec.recorded_at;
    ELSIF (v_seg / v_dt) <= v_max_speed THEN
      v_total := v_total + v_seg;
      v_prev := rec.g;
      v_prev_at := rec.recorded_at;
    ELSE
      -- teleport: se descarta el punto y se mantiene el ancla previa,
      -- así el stream intruso completo queda fuera del acumulado.
      NULL;
    END IF;
  END LOOP;

  IF v_points < 2 THEN
    RETURN NULL;
  END IF;
  RETURN ROUND(v_total)::integer;
END;
$function$;

-- live get_shared_trip_state: md5 02cd9bbddd0c4a13477ee015e3a662d0
CREATE OR REPLACE FUNCTION public.get_shared_trip_state(p_token text)
 RETURNS TABLE(status text, accepted_at timestamp with time zone, pickup_at timestamp with time zone, arrived_at_destination_at timestamp with time zone, completed_at timestamp with time zone, canceled_at timestamp with time zone, driver_lat double precision, driver_lng double precision, driver_heading numeric, driver_recorded_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT
    r.status::text,
    r.accepted_at,
    r.pickup_at,
    r.arrived_at_destination_at,
    r.completed_at,
    r.canceled_at,
    ST_Y(le.location::geometry) AS driver_lat,
    ST_X(le.location::geometry) AS driver_lng,
    le.heading                  AS driver_heading,
    le.recorded_at              AS driver_recorded_at
  FROM rides r
  LEFT JOIN LATERAL (
    SELECT location, heading, recorded_at
    FROM ride_location_events
    WHERE ride_id = r.id
    ORDER BY recorded_at DESC
    LIMIT 1
  ) le ON true
  WHERE r.share_token = p_token
    AND (r.share_token_expires_at IS NULL OR r.share_token_expires_at > NOW())
  LIMIT 1;
$function$;
