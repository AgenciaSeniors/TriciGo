-- Live bodies of production, read on 2026-12-10 and copied by script (not typed). scaffold.sql checks
-- the md5 of each one.

CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(
    (SELECT role FROM users WHERE id = auth.uid()),
    'customer'::user_role
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
BEGIN
  -- No JWT subject: anon, service role, cron, triggers without a user. None of
  -- them is an admin, and anon may not even call current_user_role().
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public.current_user_role() IN ('admin', 'super_admin');
END;
$function$;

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

CREATE OR REPLACE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public._reclaim_released_ride(p_driver_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_window  integer;
  v_user    uuid;
  v_status  text;
  v_rel     public.dead_driver_releases%ROWTYPE;
  v_ride    public.rides%ROWTYPE;
BEGIN
  v_window := COALESCE(public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15)::integer;
  IF v_window <= 0 THEN
    RETURN NULL;
  END IF;

  -- A sign of life from the driver himself. A heartbeat an admin sends for him
  -- says nothing about where he is.
  SELECT user_id, status INTO v_user, v_status
  FROM public.driver_profiles WHERE id = p_driver_id;
  IF v_user IS NULL OR auth.uid() IS DISTINCT FROM v_user OR v_status IS DISTINCT FROM 'approved' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_rel
  FROM public.dead_driver_releases d
  WHERE d.driver_profile_id = p_driver_id
    AND d.reclaimed_at IS NULL
    AND d.released_at > now() - make_interval(mins => v_window)
  ORDER BY d.released_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- He took another ride since: that one is his now.
  IF EXISTS (
    SELECT 1 FROM public.rides
    WHERE driver_id = p_driver_id
      AND status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
  ) THEN
    RETURN NULL;
  END IF;

  -- Same lock as accept_ride_v2 and cancel_ride: whoever gets the row first
  -- wins, and the other sees a ride that is no longer searching.
  SELECT * INTO v_ride FROM public.rides WHERE id = v_rel.ride_id FOR UPDATE;
  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- The columns accept_ride_v2 writes, with the values he had when he lost it.
  UPDATE public.rides
  SET status                       = 'accepted',
      driver_id                    = p_driver_id,
      accepted_at                  = COALESCE(v_rel.accepted_at, now()),
      driver_custom_rate_cup       = v_rel.driver_custom_rate_cup,
      proximity_pickup_notified_at = v_rel.proximity_pickup_notified_at
  WHERE id = v_ride.id AND status = 'searching' AND driver_id IS NULL;

  -- The offers sent while it was searching lose, as when a driver accepts.
  UPDATE public.ride_offers
  SET status = 'superseded', responded_at = now()
  WHERE ride_id = v_ride.id AND status = 'pending' AND driver_profile_id <> p_driver_id;

  UPDATE public.dead_driver_releases SET reclaimed_at = now() WHERE ride_id = v_ride.id;

  -- Proof of life. Without it the next pass of the release job (every 5 min)
  -- would see the old heartbeat and take the ride away again.
  UPDATE public.driver_profiles SET last_heartbeat_at = now() WHERE id = p_driver_id;

  PERFORM public.log_rpc_attempt('reclaim_released_ride', auth.uid(), v_ride.id, 'success',
    jsonb_build_object('driver_profile_id', p_driver_id, 'released_at', v_rel.released_at));
  RETURN v_ride.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.driver_heartbeat(p_driver_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_window_min numeric;
  v_enabled    text;
BEGIN
  IF NOT (
    is_admin()
    OR auth.uid() = (SELECT user_id FROM driver_profiles WHERE id = p_driver_id)
  ) THEN
    RAISE EXCEPTION 'Forbidden: cannot refresh another driver''s heartbeat';
  END IF;

  -- (1) El latido, siempre y primero. Es el contrato de esta función.
  UPDATE driver_profiles
  SET last_heartbeat_at = NOW()
  WHERE id = p_driver_id;

  -- 00686: a ride the dead-driver job took from him while he was silent comes
  -- back to him. Own block: a failure there never costs the heartbeat.
  IF EXISTS (SELECT 1 FROM dead_driver_releases d
             WHERE d.driver_profile_id = p_driver_id AND d.reclaimed_at IS NULL
               AND d.released_at > now() - make_interval(mins => GREATEST(0, COALESCE(
                     public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15))::integer)) THEN
    BEGIN
      PERFORM public._reclaim_released_ride(p_driver_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[driver_heartbeat] reclaim failed for %: % %', p_driver_id, SQLSTATE, SQLERRM;
      PERFORM public.log_rpc_attempt('reclaim_released_ride', auth.uid(), NULL, 'reclaim_failed',
        jsonb_build_object('driver_profile_id', p_driver_id, 'sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  -- (2) Restauración, aislada: si algo falla acá, el latido YA quedó escrito.
  BEGIN
    SELECT COALESCE((value #>> '{}'), 'true') INTO v_enabled
    FROM platform_config WHERE key = 'driver_auto_restore_enabled';
    IF v_enabled IN ('false', 'f') THEN
      RETURN;
    END IF;

    v_window_min := COALESCE(get_platform_config_numeric('driver_auto_restore_window_min', 60), 60);

    UPDATE driver_profiles dp
    SET is_online = true
    WHERE dp.id = p_driver_id
      AND dp.is_online = false
      -- Solo lo que apagó el cron; una desconexión manual borró la marca.
      AND dp.auto_offline_at IS NOT NULL
      AND dp.auto_offline_at > now() - make_interval(mins => v_window_min::int)
      -- Precondiciones de tg_driver_profiles_protect_admin_fields: sin esto el
      -- trigger lanzaría excepción y mataría el latido.
      AND dp.status = 'approved'
      AND EXISTS (SELECT 1 FROM vehicles v WHERE v.driver_id = dp.id AND v.is_active = true);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[driver_heartbeat] auto-restore failed for %: % %', p_driver_id, SQLSTATE, SQLERRM;
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_driver_position(p_driver_id uuid, p_latitude double precision, p_longitude double precision, p_heading double precision DEFAULT NULL::double precision, p_speed double precision DEFAULT NULL::double precision, p_ride_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_owner uuid;
  v_loc geography;
BEGIN
  SELECT user_id INTO v_owner FROM driver_profiles WHERE id = p_driver_id;
  IF v_caller IS DISTINCT FROM v_owner AND NOT is_admin() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  v_loc := ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography;

  -- 1) Update driver profile location + heading
  UPDATE driver_profiles
  SET current_location = v_loc,
      current_heading = p_heading
  WHERE id = p_driver_id;

  -- 00686: a ride the dead-driver job took from him while he was silent comes
  -- back to him, before this point is written. Own block: a failure there
  -- never costs the position update.
  IF EXISTS (SELECT 1 FROM dead_driver_releases d
             WHERE d.driver_profile_id = p_driver_id AND d.reclaimed_at IS NULL
               AND d.released_at > now() - make_interval(mins => GREATEST(0, COALESCE(
                     public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15))::integer)) THEN
    BEGIN
      PERFORM public._reclaim_released_ride(p_driver_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[update_driver_position] reclaim failed for %: % %', p_driver_id, SQLSTATE, SQLERRM;
      PERFORM public.log_rpc_attempt('reclaim_released_ride', v_caller, NULL, 'reclaim_failed',
        jsonb_build_object('driver_profile_id', p_driver_id, 'sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END IF;

  -- 2) If active ride, also append to ride_location_events
  IF p_ride_id IS NOT NULL THEN
    INSERT INTO ride_location_events (ride_id, driver_id, location, heading, speed)
    VALUES (p_ride_id, p_driver_id, v_loc, p_heading, p_speed);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_driver_position(p_driver_id uuid)
 RETURNS TABLE(latitude double precision, longitude double precision, heading double precision, speed double precision, recorded_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM rides r
       WHERE r.driver_id = p_driver_id
         AND r.customer_id = auth.uid()
         AND r.status IN ('accepted','driver_en_route','arrived_at_pickup','in_progress')
     )
     AND NOT EXISTS (
       SELECT 1 FROM driver_profiles dp
       WHERE dp.id = p_driver_id AND dp.user_id = auth.uid()
     )
  THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ST_Y(rle.location::geometry)::double precision AS latitude,
    ST_X(rle.location::geometry)::double precision AS longitude,
    COALESCE(rle.heading, 0)::double precision     AS heading,
    COALESCE(rle.speed, 0)::double precision       AS speed,
    rle.recorded_at
  FROM ride_location_events rle
  WHERE rle.driver_id = p_driver_id
    AND rle.recorded_at > now() - interval '60 seconds'
  ORDER BY rle.recorded_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT
      ST_Y(dp.current_location::geometry)::double precision AS latitude,
      ST_X(dp.current_location::geometry)::double precision AS longitude,
      0::double precision AS heading,
      0::double precision AS speed,
      dp.last_heartbeat_at AS recorded_at
    FROM driver_profiles dp
    WHERE dp.id = p_driver_id
      AND dp.current_location IS NOT NULL
    LIMIT 1;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_offline_stale_drivers()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_after_min   INT;
  v_user_ids    JSONB;
  v_count       INT := 0;
  v_enabled     TEXT;
  v_service_key TEXT;
BEGIN
  v_after_min := GREATEST(1, get_platform_config_numeric('driver_offline_after_minutes', 10))::int;

  WITH stale AS (
    UPDATE driver_profiles dp
    SET is_online = false,
        -- 00540: marca para la auto-restauración. Solo la pone el cron.
        auto_offline_at = now()
    WHERE dp.is_online = true
      AND dp.last_heartbeat_at < now() - make_interval(mins => v_after_min)
    RETURNING dp.user_id
  )
  SELECT COALESCE(jsonb_agg(user_id), '[]'::jsonb), COUNT(*)
    INTO v_user_ids, v_count
  FROM stale;

  IF v_count = 0 THEN
    RETURN 0;
  END IF;

  SELECT COALESCE((value #>> '{}'), 'true') INTO v_enabled
  FROM platform_config WHERE key = 'driver_offline_notice_enabled';
  IF v_enabled IN ('false', 'f') THEN
    RETURN v_count;
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN v_count;
  END IF;

  BEGIN
    PERFORM public.cron_http_post('driver-offline-notice',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || v_service_key,
        'apikey',        v_service_key
      ),
      body    := jsonb_build_object(
        'user_ids', v_user_ids,
        'title',    'Quedaste fuera de línea',
        -- 00540: tuteo neutro cubano (el voseo entró por copia; ver PR #919).
        'body',     'Tu app dejó de reportar tu ubicación, así que dejaste de recibir viajes. Abre TriciGo Conductor y vuelve a conectarte.',
        'category', 'system',
        'data', jsonb_build_object('reason', 'stale_heartbeat_auto_offline')
      )
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[auto_offline_stale_drivers] notice failed: % %', SQLSTATE, SQLERRM;
  END;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_location_events_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- The server's clock, whatever the writer sent.
  NEW.received_at := now();
  -- 00698: a ride that ended takes no point the server receives after it ended,
  -- whoever sends it: the former rider and the share link read every point of
  -- the ride. The line is the server's clock; recorded_at is the phone's and
  -- could move it.
  IF EXISTS (
    SELECT 1 FROM public.rides r
    WHERE r.id = NEW.ride_id
      AND r.status IN ('completed', 'canceled', 'disputed')
      AND NEW.received_at > COALESCE(r.completed_at, r.canceled_at)
  ) THEN
    RETURN NULL;
  END IF;
  -- A point belongs to a ride its driver drives. Dropped, not refused: the app
  -- uploads in batches, and one stale point (a ride reassigned while the phone
  -- was offline) must not sink the rest.
  IF NOT EXISTS (
    SELECT 1 FROM public.rides r
    WHERE r.id = NEW.ride_id AND r.driver_id = NEW.driver_id
  ) AND NOT EXISTS (
    -- 00686: the driver the dead-driver job took this ride from, while nobody
    -- has it: his points are the record of the trip, and his trail if he gets
    -- it back. The proximity push only runs for a ride with a driver.
    SELECT 1 FROM public.rides r
    JOIN public.dead_driver_releases d ON d.ride_id = r.id
    WHERE r.id = NEW.ride_id
      AND r.driver_id IS NULL
      AND d.driver_profile_id = NEW.driver_id
      AND d.reclaimed_at IS NULL
      AND d.released_at > now() - make_interval(mins => GREATEST(0,
            COALESCE(public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15))::integer)
  ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c_telemetry CONSTANT text[] :=
    ARRAY['last_heartbeat_at', 'current_location', 'current_heading', 'updated_at'];
BEGIN
  IF TG_TABLE_NAME = 'driver_profiles' AND TG_OP = 'UPDATE' THEN
    IF (to_jsonb(OLD) - c_telemetry) IS NOT DISTINCT FROM (to_jsonb(NEW) - c_telemetry) THEN
      IF NEW.last_heartbeat_at IS DISTINCT FROM OLD.last_heartbeat_at THEN
        INSERT INTO driver_heartbeat_log (driver_profile_id, beat_at, is_online)
        VALUES (NEW.id, NEW.last_heartbeat_at, NEW.is_online);
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO audit_log (table_name, record_id, operation, old_values, new_values, changed_by)
  VALUES (
    TG_TABLE_NAME,
    COALESCE(NEW.id::TEXT, OLD.id::TEXT),
    TG_OP,
    CASE WHEN TG_OP IN ('DELETE', 'UPDATE') THEN to_jsonb(OLD) ELSE NULL END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END,
    auth.uid()
  );
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'record_audit failed for %.%: % %',
    TG_TABLE_NAME, COALESCE(NEW.id::TEXT, OLD.id::TEXT), SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_inactive_stays_offline()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.is_online AND NOT OLD.is_online
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND NOT u.is_active) THEN
    NEW.is_online := false;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_protect_admin_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00491 (approval gate): an active vehicle is REQUIRED before a driver can be
  -- marked 'approved'. Placed ABOVE the is_admin()/service-role bypasses on
  -- purpose — the admin approveDriver UPDATE and the auto-admin EF must both be
  -- gated. Fires only on the transition TO approved (re-saving an already
  -- approved profile is unaffected).
  IF NEW.status::text = 'approved'
     AND COALESCE(OLD.status::text, 'pending_verification') <> 'approved'
     AND NOT EXISTS (
       SELECT 1 FROM vehicles v WHERE v.driver_id = NEW.id AND v.is_active = true
     ) THEN
    RAISE EXCEPTION 'driver_has_no_active_vehicle: cannot approve driver % without a registered active vehicle', NEW.id;
  END IF;

  -- 00491 (online gate): going online also requires an active vehicle. Approval
  -- already requires one, but a vehicle could be deactivated afterwards — this
  -- keeps a vehicle-less driver from ever appearing online (and as a car).
  IF NEW.is_online IS DISTINCT FROM OLD.is_online
     AND NEW.is_online = true
     AND NOT EXISTS (
       SELECT 1 FROM vehicles v WHERE v.driver_id = NEW.id AND v.is_active = true
     ) THEN
    RAISE EXCEPTION 'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver %)', NEW.id;
  END IF;

  -- 00650: a vehicle change by an approved driver sends the profile back to
  -- review. tg_vehicles_client_guard sets this setting to the profile id around
  -- its own UPDATE (status -> under_review, is_online -> false); clients cannot
  -- set app.* settings.
  IF coalesce(current_setting('app.vehicle_rereview', true), '') = NEW.id::text THEN
    RETURN NEW;
  END IF;

  -- 00672: ops staff inside an ops function acting on this profile (ops_set_driver_status).
  IF is_admin() OR public._ops_acting_on(NEW.id) THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.is_online IS DISTINCT FROM OLD.is_online
     AND NEW.is_online = true
     AND COALESCE(OLD.status::text, 'pending_verification') <> 'approved' THEN
    RAISE EXCEPTION 'driver_not_approved_for_online: status=% — cannot go online until approved by admin',
      OLD.status;
  END IF;



  IF current_setting('app.trusted_driver_update', true) = '1' THEN
    NEW.status                  := OLD.status;
    NEW.approved_at             := OLD.approved_at;
    NEW.suspended_at            := OLD.suspended_at;
    NEW.suspended_reason        := OLD.suspended_reason;
    NEW.identity_number         := OLD.identity_number;
    NEW.has_criminal_record     := OLD.has_criminal_record;
    NEW.criminal_record_details := OLD.criminal_record_details;
    NEW.custom_per_km_rate_cup  := OLD.custom_per_km_rate_cup;
    NEW.user_id                 := OLD.user_id;
    NEW.id                      := OLD.id;
    NEW.created_at              := OLD.created_at;
    RETURN NEW;
  END IF;

  -- Owner during onboarding: allow them to fill their identity fields and
  -- submit for review. Only while NOT yet approved. Everything else stays
  -- protected, and once approved identity_number/status fall back to admin-only.
  IF auth.uid() = NEW.user_id
     AND OLD.status::text IN ('pending_verification', 'rejected', 'under_review') THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NOT (OLD.status::text IN ('pending_verification', 'rejected')
                AND NEW.status::text = 'under_review') THEN
      NEW.status := OLD.status;
    END IF;
    -- 00650: a driver approved before (back in review after a vehicle change)
    -- keeps the identity the admin already checked.
    IF OLD.approved_at IS NOT NULL THEN
      NEW.identity_number         := OLD.identity_number;
      NEW.has_criminal_record     := OLD.has_criminal_record;
      NEW.criminal_record_details := OLD.criminal_record_details;
    END IF;
    NEW.is_financially_eligible := OLD.is_financially_eligible;
    NEW.negative_balance_since  := OLD.negative_balance_since;
    NEW.match_score             := OLD.match_score;
    NEW.acceptance_rate         := OLD.acceptance_rate;
    NEW.total_rides             := OLD.total_rides;
    NEW.total_rides_completed   := OLD.total_rides_completed;
    NEW.total_rides_offered     := OLD.total_rides_offered;
    NEW.rating_avg              := OLD.rating_avg;
    NEW.approved_at             := OLD.approved_at;
    NEW.suspended_at            := OLD.suspended_at;
    NEW.suspended_reason        := OLD.suspended_reason;
    NEW.grace_trips_remaining   := OLD.grace_trips_remaining;
    NEW.quota_blocked           := OLD.quota_blocked;
    NEW.custom_per_km_rate_cup  := OLD.custom_per_km_rate_cup;
    NEW.user_id                 := OLD.user_id;
    NEW.id                      := OLD.id;
    NEW.created_at              := OLD.created_at;
    RETURN NEW;
  END IF;

  NEW.status                  := OLD.status;
  NEW.is_financially_eligible := OLD.is_financially_eligible;
  NEW.negative_balance_since  := OLD.negative_balance_since;
  NEW.match_score             := OLD.match_score;
  NEW.acceptance_rate         := OLD.acceptance_rate;
  NEW.total_rides             := OLD.total_rides;
  NEW.total_rides_completed   := OLD.total_rides_completed;
  NEW.total_rides_offered     := OLD.total_rides_offered;
  NEW.rating_avg              := OLD.rating_avg;
  NEW.approved_at             := OLD.approved_at;
  NEW.suspended_at            := OLD.suspended_at;
  NEW.suspended_reason        := OLD.suspended_reason;
  NEW.grace_trips_remaining   := OLD.grace_trips_remaining;
  NEW.quota_blocked           := OLD.quota_blocked;
  NEW.identity_number         := OLD.identity_number;
  NEW.has_criminal_record     := OLD.has_criminal_record;
  NEW.criminal_record_details := OLD.criminal_record_details;
  NEW.user_id                 := OLD.user_id;
  NEW.id                      := OLD.id;
  NEW.created_at              := OLD.created_at;
  NEW.custom_per_km_rate_cup  := OLD.custom_per_km_rate_cup;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_driver_profiles_shift_intent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- auth.uid() presente = lo hizo una persona (el conductor o un admin), no el
  -- cron (service_role, auth.uid() NULL). Su intención manda: se borra la marca.
  IF NEW.is_online IS DISTINCT FROM OLD.is_online AND auth.uid() IS NOT NULL THEN
    NEW.auto_offline_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;
