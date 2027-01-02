-- recalc_ride_estimate_with_waypoints: md5 7309e89e31bd6b52549b375e43a6e8df, length 2523 (2026-11-28)
CREATE OR REPLACE FUNCTION public.recalc_ride_estimate_with_waypoints(p_ride_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride                 rides%ROWTYPE;
  v_snap                 ride_pricing_snapshots%ROWTYPE;
  v_path_road_m          int;
  v_extra_road_m         int;
  v_surcharge            int;
  v_base                 int;
  v_new_total            int;
  v_dur_s                int;
  v_commission_rate      numeric;
  v_corp_commission_rate numeric;
  v_commission_amount    int;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF v_ride.status NOT IN (
    'searching','accepted','driver_en_route',
    'arrived_at_pickup','in_progress','arrived_at_destination'
  ) THEN RETURN; END IF;

  SELECT path_road_m, extra_road_m, surcharge_cup
    INTO v_path_road_m, v_extra_road_m, v_surcharge
  FROM public._waypoint_pricing(p_ride_id);

  IF v_path_road_m IS NULL OR v_path_road_m < 100 THEN RETURN; END IF;

  v_dur_s := ROUND((v_path_road_m / 1000.0) / 25.0 * 3600.0)::int;

  SELECT * INTO v_snap FROM ride_pricing_snapshots
   WHERE ride_id = p_ride_id AND snapshot_type = 'estimate' LIMIT 1;

  IF FOUND THEN
    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total);
    v_new_total := v_base + v_surcharge;

    SELECT (value #>> '{}')::NUMERIC INTO v_commission_rate
      FROM platform_config WHERE key = 'commission_rate';
    v_commission_rate := COALESCE(v_commission_rate, 0.15);
    IF v_ride.corporate_account_id IS NOT NULL THEN
      SELECT commission_percent / 100.0 INTO v_corp_commission_rate
        FROM corporate_accounts WHERE id = v_ride.corporate_account_id;
    END IF;
    IF v_corp_commission_rate IS NOT NULL AND v_corp_commission_rate < v_commission_rate THEN
      v_commission_amount := ROUND(v_new_total * v_corp_commission_rate)::int;
    ELSE
      v_commission_amount := ROUND(v_new_total * v_commission_rate)::int;
    END IF;

    UPDATE ride_pricing_snapshots SET
      pre_waypoints_total = COALESCE(pre_waypoints_total, total),
      distance_m          = v_path_road_m,
      duration_s          = v_dur_s,
      subtotal            = v_new_total,
      total               = v_new_total,
      commission_amount   = v_commission_amount
    WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';
  ELSE
    v_base := COALESCE(v_ride.estimated_fare_cup, 0);
    v_new_total := v_base + v_surcharge;
  END IF;

  UPDATE rides SET
    estimated_distance_m = v_path_road_m,
    estimated_duration_s = v_dur_s,
    estimated_fare_cup   = v_new_total,
    estimated_fare_trc   = v_new_total
  WHERE id = p_ride_id;
END;
$function$
;

-- notify_driver_new_offer: md5 6226f91fe0acacd99b298718a3c35937, length 2181 (2026-11-28)
CREATE OR REPLACE FUNCTION public.notify_driver_new_offer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_driver_user_id UUID;
  v_ride           rides%ROWTYPE;
  v_service_key    TEXT;
  v_headers        JSONB;
  v_trip_km        NUMERIC;
  v_pickup_short   TEXT;
  v_title          TEXT;
  v_body           TEXT;
  v_fare_label     TEXT;
BEGIN
  SELECT user_id INTO v_driver_user_id
  FROM driver_profiles
  WHERE id = NEW.driver_profile_id;

  IF v_driver_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = NEW.ride_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- Trip distance (pickup -> dropoff), not driver->pickup. Always
  -- populated for a real ride; never the misleading "0.0 km".
  v_trip_km := ROUND(COALESCE(v_ride.estimated_distance_m, 0)::numeric / 1000.0, 1);

  v_pickup_short := LEFT(COALESCE(v_ride.pickup_address, ''), 50);
  IF LENGTH(COALESCE(v_ride.pickup_address, '')) > 50 THEN
    v_pickup_short := v_pickup_short || '…';
  END IF;

  v_fare_label := COALESCE(v_ride.estimated_fare_cup, 0)::TEXT || ' CUP';

  v_title := 'Viaje disponible cerca';
  v_body  := 'Recogida: ' || v_pickup_short
    || CASE WHEN v_trip_km > 0 THEN ' · Viaje ' || v_trip_km || ' km' ELSE '' END
    || ' · ' || v_fare_label;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := jsonb_build_object(
      'user_id',  v_driver_user_id::text,
      'title',    v_title,
      'body',     v_body,
      'category', 'ride_offer',
      'data', jsonb_build_object(
        'type',       'ride_offer',
        'ride_id',    NEW.ride_id::text,
        'offer_id',   NEW.id::text,
        'expires_at', NEW.expires_at,
        'service_type', v_ride.service_type
      )
    )
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[notify_driver_new_offer] exception for offer %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$
;

-- _apply_ride_service_change: md5 7bbc900894549274d58b0e77b52b83cf, length 3842 (2026-11-28)
CREATE OR REPLACE FUNCTION public._apply_ride_service_change(p_ride_id uuid, p_service_type text, p_fare_cup integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride     public.rides%ROWTYPE;
  v_err      text;
  v_old_fare integer;
  v_cooldown integer;
BEGIN
  SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ride_not_found';
  END IF;
  v_err := public._ride_service_change_error(v_ride, p_service_type, p_fare_cup);
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION '%', v_err;
  END IF;
  v_old_fare := v_ride.estimated_fare_cup;  -- step 1 overwrites v_ride; step 3 compares with it

  -- 1. The estimate row first: complete_ride_and_pay charges its total, and the discount
  --    trigger below reads it as the fare base.
  v_ride.service_type       := p_service_type;
  v_ride.estimated_fare_cup := p_fare_cup;
  v_ride.estimated_fare_trc := p_fare_cup;  -- 1 TRC = 1 CUP: cupToTrc is the identity
  PERFORM public._write_ride_estimate_snapshot(v_ride, true);
  IF NOT EXISTS (
    SELECT 1 FROM public.ride_pricing_snapshots
    WHERE ride_id = p_ride_id AND snapshot_type = 'estimate' AND total = p_fare_cup
  ) THEN
    RAISE EXCEPTION 'snapshot_failed';
  END IF;

  -- 2. The ride. Setting discount_amount_cup fires tg_rides_validate_promo_discount, which
  --    recomputes the promo, partner and shared-ride discounts on the new fare and clears
  --    shared_ride off triciclo; the flag makes it do so for a super_admin too.
  --    tg_rides_validate_insurance recomputes the premium on its own. surge_multiplier stays as
  --    it was: a rider may not change it, and the snapshot only records it.
  PERFORM set_config('app.force_discount_recompute', '1', true);
  UPDATE public.rides
     SET service_type        = p_service_type,
         estimated_fare_cup  = p_fare_cup,
         estimated_fare_trc  = p_fare_cup,
         discount_amount_cup = discount_amount_cup
   WHERE id = p_ride_id;
  PERFORM set_config('app.force_discount_recompute', '', true);

  -- 3. Offers. dispatch_ride re-offers an 'expired' row once its expiry is older than
  --    reoffer_cooldown_s, and never a 'superseded' one (00524), so no offer is superseded here:
  --    * on a fare up or the same fare, the pending or expired offer of a driver whose vehicle can
  --      serve the new type (auto_standard and auto_confort share their drivers) is back-dated
  --      past the cooldown. The dispatch_ride below re-offers it at once, on the same row, with a
  --      fresh TTL and a push (trg_notify_driver_reoffer), if find_best_drivers still returns
  --      that driver (online, free, in range); otherwise a later dispatch can;
  --    * every other pending offer only expires: the driver's card may still show the old type
  --      and price, so it must not be acceptable from it. A driver who cannot serve the new type
  --      stays out (find_best_drivers filters the vehicle type) until the ride comes back to a
  --      type they serve; on a fare down, re-dispatch offers the new fare once the cooldown has
  --      passed.
  --    Rejected and accepted offers stay as they are; a pending proposal is void.
  IF p_fare_cup >= COALESCE(v_old_fare, 0) THEN
    -- Read as dispatch_ride reads it.
    v_cooldown := GREATEST(0, public.get_platform_config_numeric('reoffer_cooldown_s', 120))::int;
    UPDATE public.ride_offers o SET status = 'expired', expires_at = now() - make_interval(secs => v_cooldown + 1)
     WHERE o.ride_id = p_ride_id AND o.status IN ('pending', 'expired')
       AND public._driver_can_serve_ride(o.driver_profile_id, p_service_type, false);
  END IF;
  UPDATE public.ride_offers o SET status = 'expired', expires_at = LEAST(o.expires_at, now())
   WHERE o.ride_id = p_ride_id AND o.status = 'pending';
  UPDATE public.ride_service_proposals SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';
  PERFORM public.dispatch_ride(p_ride_id);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.notify_dispatch_retry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_service_key TEXT;
  v_headers     JSONB;
  v_body        TEXT;
BEGIN
  IF NEW.status <> 'searching' THEN RETURN NEW; END IF;
  IF NEW.dispatch_round IS NULL OR OLD.dispatch_round IS NULL THEN RETURN NEW; END IF;
  IF NEW.dispatch_round <= OLD.dispatch_round THEN RETURN NEW; END IF;
  IF NEW.dispatch_round NOT IN (2, 3) THEN RETURN NEW; END IF;
  IF NEW.customer_id IS NULL THEN RETURN NEW; END IF;

  v_body := CASE NEW.dispatch_round
    WHEN 2 THEN 'Seguimos buscando un conductor cercano. Gracias por tu paciencia.'
    WHEN 3 THEN 'Ampliamos la búsqueda a más conductores. Pronto te confirmamos.'
    ELSE 'Seguimos buscando conductor.'
  END;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
    RETURN NEW;
  END IF;

  v_headers := jsonb_build_object(
    'Content-Type',  'application/json',
    'Authorization', 'Bearer ' || v_service_key,
    'apikey',        v_service_key
  );

  PERFORM net.http_post(
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := v_headers,
    body    := jsonb_build_object(
      'user_id', NEW.customer_id::text,
      'title',   'Buscando conductor',
      'body',    v_body,
      'category', 'ride_matching',
      'data', jsonb_build_object(
        'type',           'ride_matching',
        'ride_id',        NEW.id::text,
        'dispatch_round', NEW.dispatch_round
      )
    )
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$function$;
