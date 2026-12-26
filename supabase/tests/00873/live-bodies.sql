-- Production bodies on 2026-12-26 (pg_get_functiondef), checked by md5 below. Loaded after scaffold.sql.
SET ROLE postgres;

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

CREATE OR REPLACE FUNCTION public.get_weather_surge()
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_enabled TEXT;
  v_mult NUMERIC;
  v_until TIMESTAMPTZ;
BEGIN
  SELECT (value #>> '{}') INTO v_enabled FROM platform_config WHERE key = 'weather_surge_enabled';
  IF v_enabled IS NOT NULL AND lower(v_enabled) = 'false' THEN
    RETURN 1.0;
  END IF;
  v_mult := get_platform_config_numeric('weather_surge_multiplier', 1.0);
  -- 00775 (TG-168): rain declared by hand in the panel, until the time it was given. The higher
  -- multiplier wins. A value that is not a time counts as off.
  BEGIN
    SELECT (value #>> '{}')::timestamptz INTO v_until FROM platform_config WHERE key = 'weather_manual_surge_until';
  EXCEPTION WHEN OTHERS THEN
    v_until := NULL;
  END;
  IF v_until IS NOT NULL AND v_until > now() THEN
    v_mult := GREATEST(COALESCE(v_mult, 1.0),
                       COALESCE(get_platform_config_numeric('weather_manual_surge_multiplier', 1.7), 1.0));
  END IF;
  RETURN LEAST(GREATEST(COALESCE(v_mult, 1.0), 1.0), 3.0);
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

CREATE OR REPLACE FUNCTION public._ride_search_open(p_ride rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT NOT COALESCE(p_ride.is_scheduled, false) OR COALESCE(p_ride.scheduled_notified, false) $function$;

CREATE OR REPLACE FUNCTION public.tg_rides_client_write_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  -- The only columns the apps write on a ride directly: the share link, chained
  -- rides and the fare split. Everything else belongs to the ride RPCs.
  c_client_columns CONSTANT text[] := ARRAY[
    'share_token', 'share_token_expires_at', 'next_ride_id', 'is_chained',
    'is_split', 'status', 'updated_at'];
BEGIN
  -- Inside a SECURITY DEFINER RPC current_user is the function's owner, and the
  -- service role, cron and SQL sessions are other roles: only a raw PostgREST
  -- write from an app arrives here as anon or authenticated.
  IF current_user NOT IN ('anon', 'authenticated') OR is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'completed' AND NEW.status = 'disputed'
              AND EXISTS (SELECT 1 FROM ride_disputes d
                          WHERE d.ride_id = NEW.id
                            AND d.opened_by = auth.uid()
                            AND d.status IN ('open', 'under_review', 'escalated'))) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'El estado del viaje solo cambia desde la app: aceptar, llegar, iniciar, terminar o cancelar.',
      DETAIL  = 'ride_status_via_rpc';
  END IF;

  IF (to_jsonb(NEW) - c_client_columns) IS DISTINCT FROM (to_jsonb(OLD) - c_client_columns) THEN
    RAISE EXCEPTION USING
      MESSAGE = 'Ese dato del viaje no se puede cambiar desde la app.',
      DETAIL  = 'ride_column_via_rpc';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_ride_update_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_caller_uid uuid;
  v_is_admin   boolean;
  v_is_customer boolean;
  v_is_driver  boolean;
BEGIN
  v_caller_uid := auth.uid();
  IF v_caller_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- 00671: ops staff inside an ops function acting on this ride.
  SELECT is_admin() OR public._ops_acting_on(NEW.id) INTO v_is_admin;
  IF v_is_admin THEN
    RETURN NEW;
  END IF;
  v_is_customer := (OLD.customer_id = v_caller_uid);
  v_is_driver := (OLD.driver_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM driver_profiles WHERE id = OLD.driver_id AND user_id = v_caller_uid
  ));
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'cannot modify customer_id';
  END IF;

  -- 00753: the generic status RPC also consults the FSM. These newly allowed edges
  -- must still be reachable only through the authorized cancellation UPDATE.
  IF OLD.status IN ('accepted','driver_en_route','arrived_at_pickup') AND NEW.status='searching'
     AND NOT (v_is_driver AND NOT v_is_customer AND NEW.driver_id IS NULL
       AND COALESCE(current_setting('app.driver_cancel_redispatch_ride',true),'')=NEW.id::text) THEN
    RAISE EXCEPTION 'driver_redispatch_via_cancel_ride';
  END IF;

  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
    IF OLD.driver_id IS NULL
       AND NEW.driver_id IS NOT NULL
       AND OLD.status = 'searching'
       AND NEW.status = 'accepted' THEN
      NULL;
    ELSIF v_is_driver AND NOT v_is_customer
       AND OLD.status IN ('accepted','driver_en_route','arrived_at_pickup')
       AND NEW.status='searching' AND NEW.driver_id IS NULL
       AND COALESCE(current_setting('app.driver_cancel_redispatch_ride',true),'')=NEW.id::text THEN
      -- 00753: one authorized cancellation UPDATE, not a bypass of estimates or money checks.
      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify driver_id (use accept_ride RPC)';
    END IF;
  END IF;

  IF NEW.final_fare_cup IS DISTINCT FROM OLD.final_fare_cup
     OR NEW.final_fare_trc IS DISTINCT FROM OLD.final_fare_trc THEN
    IF OLD.final_fare_cup IS NULL
       AND NEW.final_fare_cup IS NOT NULL
       AND OLD.status IN ('in_progress','arrived_at_destination')
       AND NEW.status = 'completed' THEN
      NULL;
    ELSE
      RAISE EXCEPTION 'cannot modify final_fare (use complete_ride RPC)';
    END IF;
  END IF;

  IF NEW.payment_method IS DISTINCT FROM OLD.payment_method
     AND NOT (OLD.status = 'completed' AND OLD.payment_method = 'tricicoin'
              AND NEW.payment_method = 'mixed'
              AND COALESCE(current_setting('app.ride_payment_to_mixed', true), '') = '1')
     -- 00694: driver_finish_ride's cash fallback, while the ride is still active.
     AND NOT (OLD.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
              AND OLD.payment_method IN ('tricicoin', 'mixed') AND NEW.payment_method = 'cash'
              AND COALESCE(current_setting('app.ride_payment_to_cash', true), '') = '1') THEN
    RAISE EXCEPTION 'cannot modify payment_method on active ride';
  END IF;
  IF NEW.cancellation_fee_cup IS DISTINCT FROM OLD.cancellation_fee_cup
     OR NEW.cancellation_fee_trc IS DISTINCT FROM OLD.cancellation_fee_trc THEN
    RAISE EXCEPTION 'cannot modify cancellation_fee (use cancel_ride RPC)';
  END IF;
  IF v_is_driver AND NOT v_is_customer THEN
    IF NEW.estimated_fare_cup IS DISTINCT FROM OLD.estimated_fare_cup
       OR NEW.estimated_fare_trc IS DISTINCT FROM OLD.estimated_fare_trc
       OR NEW.estimated_distance_m IS DISTINCT FROM OLD.estimated_distance_m
       OR NEW.estimated_duration_s IS DISTINCT FROM OLD.estimated_duration_s THEN
      RAISE EXCEPTION 'driver cannot modify ride estimates';
    END IF;
    IF NEW.pickup_location::text IS DISTINCT FROM OLD.pickup_location::text
       OR NEW.dropoff_location::text IS DISTINCT FROM OLD.dropoff_location::text
       OR NEW.pickup_address IS DISTINCT FROM OLD.pickup_address
       OR NEW.dropoff_address IS DISTINCT FROM OLD.dropoff_address
       OR NEW.pickup_notes IS DISTINCT FROM OLD.pickup_notes
       OR NEW.dropoff_notes IS DISTINCT FROM OLD.dropoff_notes THEN
      RAISE EXCEPTION 'driver cannot modify pickup/dropoff';
    END IF;
  END IF;
  IF v_is_customer AND NOT v_is_driver THEN
    IF NEW.driver_arrived_at IS DISTINCT FROM OLD.driver_arrived_at
       OR NEW.pickup_at IS DISTINCT FROM OLD.pickup_at
       OR NEW.arrived_at_destination_at IS DISTINCT FROM OLD.arrived_at_destination_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
      RAISE EXCEPTION 'customer cannot modify driver timestamps';
    END IF;
    IF NEW.actual_distance_m IS DISTINCT FROM OLD.actual_distance_m
       OR NEW.actual_duration_s IS DISTINCT FROM OLD.actual_duration_s THEN
      RAISE EXCEPTION 'customer cannot modify actuals';
    END IF;
    -- CLI-001: pricing fields used as source of truth by complete_ride_and_pay
    IF NEW.surge_multiplier IS DISTINCT FROM OLD.surge_multiplier
       OR NEW.driver_custom_rate_cup IS DISTINCT FROM OLD.driver_custom_rate_cup
       OR NEW.wallet_ratio IS DISTINCT FROM OLD.wallet_ratio
       OR NEW.insurance_premium_cup IS DISTINCT FROM OLD.insurance_premium_cup
       OR NEW.wait_time_charge_cup IS DISTINCT FROM OLD.wait_time_charge_cup THEN
      RAISE EXCEPTION 'customer cannot modify pricing fields (surge_multiplier, driver_custom_rate_cup, wallet_ratio, insurance_premium_cup, wait_time_charge_cup)';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_promo_discount()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_promo RECORD;
  v_type TEXT;
  v_correct_discount INTEGER := 0;
  v_slot_claimed BOOLEAN := false;
  v_supplied_discount INTEGER := COALESCE(NEW.discount_amount_cup, 0);
  v_shared_discount INTEGER := 0;
  v_cap INTEGER;
  v_occ INTEGER;
  v_free INTEGER;
  v_pct NUMERIC;
  v_fare_base INTEGER;   -- 00399: immutable fare base for ALL discount math
  -- 00559: partner-place discount
  v_partner_discount INTEGER := 0;
  v_partner_id UUID;
  v_partner_pct NUMERIC;
  v_commission_rate NUMERIC;
  v_corp_rate NUMERIC;
BEGIN
  -- 00631: a promo is claimed once, when the ride is created. A client may
  -- not attach, swap or drop it afterwards: every UPDATE applied the
  -- discount again without claiming a use. Admins and the service role
  -- still can (deleting a promotion sets it to NULL, see 00492 below).
  IF TG_OP = 'UPDATE'
     AND NEW.promo_code_id IS DISTINCT FROM OLD.promo_code_id
     AND auth.uid() IS NOT NULL
     AND NOT is_admin() THEN
    NEW.promo_code_id := OLD.promo_code_id;
  END IF;

  -- 00492: deleting a promotion cascades ON DELETE SET NULL onto
  -- rides.promo_code_id. On an already-finished ride, preserve the historical
  -- discount instead of recomputing it to 0.
  -- 00559: returns BEFORE the partner block on purpose — a finished ride keeps
  -- its historical partner_discount_cup / partner_place_id untouched.
  IF TG_OP = 'UPDATE'
     AND OLD.promo_code_id IS NOT NULL
     AND NEW.promo_code_id IS NULL
     AND NEW.status IN ('completed', 'canceled') THEN
    RETURN NEW;
  END IF;

  v_fare_base := COALESCE(
    (SELECT total FROM ride_pricing_snapshots
       WHERE ride_id = NEW.id AND snapshot_type = 'estimate' LIMIT 1),
    CASE WHEN TG_OP = 'UPDATE' THEN OLD.estimated_fare_cup ELSE NEW.estimated_fare_cup END,
    0
  );

  IF COALESCE(NEW.shared_ride, false) AND NEW.service_type = 'triciclo_basico' THEN
    -- 00861: the seats the discount counts are not the people a triciclo carries.
    v_cap := LEAST(GREATEST(ROUND(get_platform_config_numeric('shared_ride_seats', 4)), 2), 8)::integer;
    v_occ := LEAST(GREATEST(COALESCE(NEW.shared_ride_seats_occupied, 1), 1), v_cap - 1);
    v_free := GREATEST(v_cap - v_occ, 0);
    v_pct := get_platform_config_numeric('shared_ride_discount_per_seat_pct', 7);
    NEW.shared_ride_seats_occupied := v_occ;
    v_shared_discount := LEAST(
      FLOOR(v_fare_base * v_free * v_pct / 100.0)::INTEGER,
      v_fare_base
    );
    NEW.shared_ride_discount_cup := v_shared_discount;
  ELSE
    NEW.shared_ride := false;
    NEW.shared_ride_seats_occupied := NULL;
    NEW.shared_ride_discount_cup := 0;
  END IF;

  -- ── 00559: descuento de lugar aliado ────────────────────────────────
  -- Derivado del destino, jamás de lo que manda el cliente.
  -- El tope en la comisión efectiva NO es cosmético: con tarifa F, comisión c y
  -- descuento d, el neto de la plataforma es F(c−d), que solo es >= 0 mientras
  -- d <= c. Sin este tope, un lugar al 50% haría que la plataforma pusiera
  -- plata propia.
  v_partner_discount := 0;
  NEW.partner_place_id := NULL;

  IF NEW.dropoff_location IS NOT NULL AND v_fare_base > 0 AND COALESCE(NEW.ride_mode, 'passenger') = 'passenger' THEN
    SELECT pp.id, pp.discount_percent
      INTO v_partner_id, v_partner_pct
    FROM public.partner_places pp
    WHERE pp.is_active
      AND (pp.valid_until IS NULL OR pp.valid_until > now())
      AND ST_DWithin(pp.location, NEW.dropoff_location, pp.radius_m)
    ORDER BY ST_Distance(pp.location, NEW.dropoff_location)  -- radios solapados: gana el más cercano
    LIMIT 1;

    IF v_partner_id IS NOT NULL THEN
      v_commission_rate := get_platform_config_numeric('commission_rate', 0.15);
      -- guarda de 00494: una comisión 0/NULL/>=1 es config inválida, no "gratis"
      IF v_commission_rate IS NULL OR v_commission_rate <= 0 OR v_commission_rate >= 1 THEN
        v_commission_rate := 0.15;
      END IF;

      -- En corporativo la plataforma cobra la comisión corporativa, que es
      -- menor: el tope baja solo para que el invariante siga valiendo.
      IF NEW.corporate_account_id IS NOT NULL THEN
        SELECT commission_percent / 100.0 INTO v_corp_rate
        FROM public.corporate_accounts WHERE id = NEW.corporate_account_id;
        IF v_corp_rate IS NOT NULL AND v_corp_rate < v_commission_rate THEN
          v_commission_rate := v_corp_rate;
        END IF;
      END IF;

      v_partner_discount := GREATEST(LEAST(
        ROUND(v_fare_base * v_partner_pct / 100.0)::INTEGER,
        ROUND(v_fare_base * v_commission_rate)::INTEGER
      ), 0);

      IF v_partner_discount > 0 THEN
        NEW.partner_place_id := v_partner_id;
      END IF;
    END IF;
  END IF;

  IF is_super_admin() AND COALESCE(current_setting('app.force_discount_recompute', true), '') <> '1' THEN
    IF v_supplied_discount <> 0 OR NEW.promo_code_id IS NOT NULL THEN
      INSERT INTO admin_promo_audit_log (
        admin_user_id, ride_id, customer_id,
        promo_code_id, discount_amount_cup_supplied,
        estimated_fare_cup, notes
      ) VALUES (
        auth.uid(), NEW.id, NEW.customer_id,
        NEW.promo_code_id, v_supplied_discount,
        NEW.estimated_fare_cup,
        format('TG_OP=%s super_admin bypass', TG_OP)
      );
    END IF;
    -- 00559: el bypass sigue dejando pasar discount_amount_cup sin recomputar
    -- (escape hatch deliberado para soporte), pero la atribución al lugar se
    -- escribe con el valor del servidor, no con el que mandó el cliente.
    NEW.partner_discount_cup := v_partner_discount;
    RETURN NEW;
  END IF;

  IF NEW.promo_code_id IS NULL THEN
    NEW.partner_discount_cup := v_partner_discount;
    NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
    RETURN NEW;
  END IF;

  SELECT * INTO v_promo FROM promotions WHERE id = NEW.promo_code_id;

  IF v_promo IS NULL
     -- 00674: a grant-only promotion counts only for the person it was given to.
     OR (COALESCE(v_promo.grant_only, false) AND NOT EXISTS (
           SELECT 1 FROM public.promotion_grants g
            WHERE g.promotion_id = v_promo.id AND g.user_id = NEW.customer_id))
     OR NOT v_promo.is_active
     OR v_promo.valid_from > NOW()
     OR (v_promo.valid_until IS NOT NULL AND v_promo.valid_until <= NOW())
     -- 00482: first-ride-only promos are invalid once the customer has a completed ride
     OR (COALESCE(v_promo.first_ride_only, false) AND EXISTS (
       SELECT 1 FROM rides r0 WHERE r0.customer_id = NEW.customer_id AND r0.status = 'completed'
     ))
  THEN
    NEW.promo_code_id := NULL;
    NEW.partner_discount_cup := v_partner_discount;
    NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    BEGIN
      -- 00658: each promo once per confirmed phone, not per account. No
      -- confirmed phone, or a phone that already used it (also from an
      -- account deleted since), drops the promo like a second use does.
      IF public._claim_reward(NEW.customer_id, 'promo:' || v_promo.id::text, NEW.id) <> 'claimed' THEN
        RAISE unique_violation;
      END IF;
      INSERT INTO promotion_uses (promotion_id, user_id, ride_id)
      VALUES (v_promo.id, NEW.customer_id, NEW.id);
    EXCEPTION WHEN unique_violation THEN
      NEW.promo_code_id := NULL;
      NEW.partner_discount_cup := v_partner_discount;
      NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
      RETURN NEW;
    END;

    UPDATE promotions
    SET current_uses = current_uses + 1
    WHERE id = v_promo.id
      AND (max_uses IS NULL OR current_uses < max_uses)
    RETURNING true INTO v_slot_claimed;

    IF NOT COALESCE(v_slot_claimed, false) THEN
      UPDATE public.reward_claims SET released_at = now()
       WHERE claim = 'promo:' || v_promo.id::text AND ride_id = NEW.id AND released_at IS NULL;
      DELETE FROM promotion_uses
      WHERE promotion_id = v_promo.id
        AND user_id = NEW.customer_id
        AND ride_id = NEW.id;
      NEW.promo_code_id := NULL;
      NEW.partner_discount_cup := v_partner_discount;
      NEW.discount_amount_cup := LEAST(v_partner_discount + v_shared_discount, v_fare_base);
      RETURN NEW;
    END IF;
  END IF;

  v_type := v_promo.type::TEXT;

  IF v_type IN ('percentage_discount', 'bonus_credit') THEN
    v_correct_discount := LEAST(
      ROUND(v_fare_base * COALESCE(v_promo.discount_percent, 0) / 100.0)::INTEGER,
      v_fare_base
    );
  ELSIF v_type = 'fixed_discount' THEN
    v_correct_discount := LEAST(
      COALESCE(v_promo.discount_fixed_cup, 0),
      v_fare_base
    );
  ELSE
    v_correct_discount := 0;
  END IF;

  -- 00631: a client's UPDATE may lower the promo part of the discount but
  -- never raise it. The promo was priced when the ride was created; a
  -- recompute on a grown base (a far stop's surcharge is in the snapshot
  -- total) applied the percentage to the stops too. A type change from
  -- support (app.force_discount_recompute, 00628), admins and the service
  -- role recompute freely.
  IF TG_OP = 'UPDATE'
     AND auth.uid() IS NOT NULL
     AND NOT is_admin()
     AND COALESCE(current_setting('app.force_discount_recompute', true), '') <> '1' THEN
    v_correct_discount := LEAST(v_correct_discount, GREATEST(
      COALESCE(OLD.discount_amount_cup, 0) - COALESCE(OLD.partner_discount_cup, 0)
        - COALESCE(OLD.shared_ride_discount_cup, 0), 0));
  END IF;

  -- 00559: promo y lugar aliado NO se suman — gana el mayor. El perdedor aporta
  -- 0 para que el subsidio de 00481 no cuente dos veces el mismo descuento.
  IF v_partner_discount > GREATEST(v_correct_discount, 0) THEN
    NEW.partner_discount_cup := v_partner_discount;
    v_correct_discount := 0;
  ELSE
    NEW.partner_discount_cup := 0;
    NEW.partner_place_id := NULL;
  END IF;

  NEW.discount_amount_cup := LEAST(
    GREATEST(v_correct_discount, 0) + NEW.partner_discount_cup + v_shared_discount,
    v_fare_base
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_corporate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status text;
  v_creator uuid;
  v_per_ride_cap integer;
  v_monthly_budget integer;
  v_month_spent integer;
  v_in_flight integer;
  v_fare integer;
  v_wallet_id uuid;
  v_balance integer;
  v_held integer;
  v_check_money boolean;
  v_allowed text[];  -- 00722
BEGIN
  -- 00848: a shipment of the pilot. The booking checked all that follows, against its reserve.
  IF public._business_ride(NEW.id) THEN
    RETURN NEW;
  END IF;
  IF NEW.corporate_account_id IS NULL THEN
    IF NEW.payment_method = 'corporate' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Elige la empresa que paga el viaje.',
        DETAIL = 'corporate_account_required';
    END IF;
    RETURN NEW;
  END IF;

  SELECT status, created_by, per_ride_cap_trc, monthly_budget_trc, allowed_service_types  -- 00722
    INTO v_status, v_creator, v_per_ride_cap, v_monthly_budget, v_allowed
  FROM corporate_accounts WHERE id = NEW.corporate_account_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa que paga el viaje no existe.',
      DETAIL = 'corporate_not_found';
  END IF;
  IF v_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La cuenta de la empresa no está habilitada para pagar viajes.',
      DETAIL = 'corporate_not_approved';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM corporate_employees
    WHERE corporate_account_id = NEW.corporate_account_id
      AND user_id = NEW.customer_id
      AND is_active = true
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No eres empleado activo de esta empresa.',
      DETAIL = 'corporate_not_employee';
  END IF;

  -- 00840 (TG-444): nobody charges or attaches a ride to a business of the deliveries pilot
  -- from outside its own page. Only when the company comes into the ride: one it was already
  -- paying goes on.
  IF (TG_OP = 'INSERT'
      OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
      OR (NEW.payment_method = 'corporate' AND NEW.payment_method IS DISTINCT FROM OLD.payment_method))
     AND public._business_pilot_enrolled(NEW.corporate_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este negocio pide sus envíos desde su propia página de TriciGo, no desde aquí.',
      DETAIL = 'corporate_pilot_only';
  END IF;  -- 00840

  -- 00722 (TG-9 point 11): the kinds of ride the company pays. A delivery
  -- counts as 'mensajeria', whatever vehicle carries it, and so does the old
  -- 'triciclo_cargo' option of the list; a passenger ride, as its service type;
  -- an empty list pays every kind. Only when the company starts paying the
  -- ride, never on a fare change.
  IF COALESCE(cardinality(v_allowed), 0) > 0
     AND NEW.payment_method = 'corporate'
     AND (TG_OP = 'INSERT'
          OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
          OR NEW.payment_method IS DISTINCT FROM OLD.payment_method)
     AND NOT COALESCE(
       CASE WHEN NEW.ride_mode = 'cargo' OR NEW.service_type = 'triciclo_cargo'
            THEN 'mensajeria' = ANY (v_allowed) OR 'triciclo_cargo' = ANY (v_allowed)
            ELSE NEW.service_type = ANY (v_allowed) END,
       false) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = CASE WHEN NEW.ride_mode = 'cargo' OR NEW.service_type = 'triciclo_cargo'
                     THEN 'La empresa no paga envíos.'
                     ELSE 'La empresa no paga viajes en este tipo de vehículo.' END,
      DETAIL = 'corporate_service_type_not_allowed';
  END IF;

  v_fare := COALESCE(NULLIF(NEW.estimated_fare_trc, 0), NULLIF(NEW.estimated_fare_cup, 0), 0);
  IF TG_OP = 'INSERT' AND v_fare <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No se pudo calcular el precio del viaje. Vuelve a intentarlo.',
      DETAIL = 'corporate_fare_required';
  END IF;

  IF COALESCE(v_per_ride_cap, 0) > 0 AND v_fare > v_per_ride_cap THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('El viaje cuesta %s CUP y la empresa paga hasta %s CUP por viaje.', v_fare, v_per_ride_cap),
      DETAIL = 'corporate_over_ride_cap';
  END IF;

  -- Money: only while the company starts paying this ride or its estimate goes
  -- up, and only for a ride in flight.
  v_check_money := NEW.payment_method = 'corporate'
    AND NEW.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                       'in_progress', 'arrived_at_destination')
    AND (TG_OP = 'INSERT'
         OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
         OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
         OR v_fare > COALESCE(NULLIF(OLD.estimated_fare_trc, 0), NULLIF(OLD.estimated_fare_cup, 0), 0));
  IF v_check_money IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  -- Lock the wallet that funds the company (its creator's) before reading what
  -- is already committed against it, so concurrent rides queue here.
  SELECT id, balance, held_balance INTO v_wallet_id, v_balance, v_held
  FROM wallet_accounts
  WHERE user_id = v_creator AND account_type = 'corporate_cash'
  FOR UPDATE;

  IF COALESCE(v_monthly_budget, 0) > 0 THEN
    SELECT COALESCE(SUM(fare_trc), 0) INTO v_month_spent
    FROM corporate_rides
    WHERE corporate_account_id = NEW.corporate_account_id
      AND created_at >= (date_trunc('month', now() AT TIME ZONE public.cuba_tz()) AT TIME ZONE public.cuba_tz());
    SELECT COALESCE(SUM(COALESCE(NULLIF(r.estimated_fare_trc, 0), NULLIF(r.estimated_fare_cup, 0), 0)), 0)
      INTO v_in_flight
    FROM rides r
    WHERE r.corporate_account_id = NEW.corporate_account_id
      AND r.payment_method = 'corporate'
      AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                       'in_progress', 'arrived_at_destination')
      AND r.id <> NEW.id;
    IF v_month_spent + v_in_flight + v_fare > v_monthly_budget THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = format('El viaje cuesta %s CUP y al presupuesto mensual de la empresa le quedan %s CUP.',
                         v_fare, GREATEST(v_monthly_budget - v_month_spent - v_in_flight, 0)),
        DETAIL = 'corporate_over_monthly_budget';
    END IF;
  END IF;

  -- Prepaid: every company of the creator spends from the same wallet.
  SELECT COALESCE(SUM(COALESCE(NULLIF(r.estimated_fare_trc, 0), NULLIF(r.estimated_fare_cup, 0), 0)), 0)
    INTO v_in_flight
  FROM rides r
  JOIN corporate_accounts ca ON ca.id = r.corporate_account_id
  WHERE ca.created_by = v_creator
    AND NOT EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = r.id)  -- 00847
    AND r.payment_method = 'corporate'
    AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                     'in_progress', 'arrived_at_destination')
    AND r.id <> NEW.id;
  IF v_wallet_id IS NULL OR v_fare > v_balance - v_held - v_in_flight THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador de la empresa que la recargue.',
      DETAIL = 'corporate_insufficient_balance';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_validate_insurance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_pct numeric; v_min integer;
BEGIN
  IF NEW.insurance_selected IS TRUE THEN
    SELECT premium_pct, min_premium_cup INTO v_pct, v_min
    FROM trip_insurance_configs
    WHERE service_type = NEW.service_type AND is_active = true
      AND EXISTS (SELECT 1 FROM feature_flags f WHERE f.key = 'trip_insurance_enabled' AND f.value IS TRUE)
    LIMIT 1;
    IF v_pct IS NULL THEN
      NEW.insurance_selected    := false;
      NEW.insurance_premium_cup := 0;
    ELSE
      NEW.insurance_premium_cup := GREATEST(COALESCE(v_min, 0), ROUND(COALESCE(NEW.estimated_fare_cup, 0) * v_pct))::integer;
    END IF;
  ELSE
    NEW.insurance_premium_cup := 0;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public._ride_search_started_at(p_ride public.rides)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT CASE WHEN NOT COALESCE(p_ride.is_scheduled, false) THEN p_ride.created_at WHEN NOT COALESCE(p_ride.scheduled_notified, false) THEN NULL ELSE COALESCE(p_ride.search_started_at, GREATEST(p_ride.created_at, p_ride.scheduled_at)) END $fn$;

CREATE OR REPLACE FUNCTION public.notify_scheduled_ride_riders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c_max_attempts CONSTANT smallint := 3;
  v_key     text;
  v_rec     record;
  v_at      timestamp;
  v_hour    text;
  v_title   text;
  v_body    text;
  v_request bigint;
  v_written integer := 0;
  v_sent    integer := 0;
  v_failed  integer := 0;
  v_error   text;
BEGIN
  -- 1. The notice, in the rider's inbox.
  FOR v_rec IN
    SELECT r.id, r.customer_id, r.scheduled_at, COALESCE(r.scheduled_notified, false) AS searched, k.kind
      FROM rides r
      CROSS JOIN LATERAL (SELECT CASE WHEN r.status = 'searching' THEN 'late' ELSE 'canceled' END AS kind) k
     WHERE r.is_scheduled
       AND r.driver_id IS NULL
       AND r.customer_id IS NOT NULL
       AND r.scheduled_at <= now()
       AND r.scheduled_at > now() - interval '6 hours'
       -- "Still looking" only after looking for a while: the search may open at the hour itself.
       AND ((r.status = 'searching' AND public._ride_search_started_at(r) <= now() - interval '5 minutes')
            OR (r.status = 'canceled' AND r.cancellation_reason = 'searching_abandoned'
                AND r.canceled_at > now() - interval '1 hour'))
       AND NOT EXISTS (SELECT 1 FROM scheduled_ride_notices n WHERE n.ride_id = r.id AND n.kind = k.kind)
     ORDER BY r.scheduled_at, r.id
     LIMIT 50
  LOOP
    BEGIN
      v_at   := v_rec.scheduled_at AT TIME ZONE public.cuba_tz(v_rec.scheduled_at);
      v_hour := to_char(v_at, 'FMHH12:MI') || CASE WHEN extract(hour FROM v_at) < 12 THEN ' a. m.' ELSE ' p. m.' END;
      IF v_rec.kind = 'late' THEN
        v_title := 'Todavía buscamos conductor';
        v_body  := 'Tu viaje de las ' || v_hour || ' aún no tiene conductor. Seguimos buscando unos minutos más. '
                   || 'Puedes cancelarlo gratis.';
      ELSIF v_rec.searched THEN
        v_title := 'No encontramos conductor';
        v_body  := 'Cancelamos tu viaje de las ' || v_hour || ' porque ningún conductor lo tomó a tiempo. '
                   || 'Puedes pedirlo de nuevo.';
      ELSE
        -- The search never opened: the rider was on another ride the whole time.
        v_title := 'Cancelamos tu viaje programado';
        v_body  := 'A las ' || v_hour || ' tenías otro viaje en curso, así que no buscamos conductor. '
                   || 'Puedes pedirlo de nuevo.';
      END IF;

      INSERT INTO scheduled_ride_notices (ride_id, kind, user_id, title, body)
      VALUES (v_rec.id, v_rec.kind, v_rec.customer_id, v_title, v_body)
      ON CONFLICT DO NOTHING;
      CONTINUE WHEN NOT FOUND;  -- another run wrote it
      INSERT INTO notifications (user_id, type, title, body, data)
      VALUES (v_rec.customer_id, 'ride', v_title, v_body,
              jsonb_build_object('type', 'ride', 'ride_id', v_rec.id::text, 'event', 'scheduled_' || v_rec.kind));
      v_written := v_written + 1;
    EXCEPTION WHEN OTHERS THEN
      -- This ride only: both rows are undone and the next run tries again.
      v_failed := v_failed + 1;
      v_error  := 'ride ' || v_rec.id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[scheduled_notice] not written, %', v_error;
    END;
  END LOOP;

  -- 2. The push. cron_http_post only queues a request, so a notice is settled by what it answered:
  -- a 2xx, unless every phone refused the push; too old or too many tries; or a ride that moved on.
  UPDATE scheduled_ride_notices n SET settled_at = now()
   WHERE n.settled_at IS NULL
     AND (n.created_at < now() - interval '15 minutes'
          OR (n.attempts >= c_max_attempts AND n.tried_at <= now() - interval '1 minute')
          OR EXISTS (SELECT 1 FROM net._http_response h
                      WHERE h.id = n.request_id AND h.status_code BETWEEN 200 AND 299
                        AND COALESCE(h.content, '') !~ '"sent":0,"failed":[1-9]')
          OR (n.kind = 'late' AND NOT EXISTS (SELECT 1 FROM rides r
                                               WHERE r.id = n.ride_id AND r.status = 'searching')));

  FOR v_rec IN
    SELECT n.ride_id, n.kind, n.user_id, n.title, n.body
      FROM scheduled_ride_notices n
     WHERE n.settled_at IS NULL
       AND n.attempts < c_max_attempts
       AND (n.request_id IS NULL
            OR n.tried_at <= now() - interval '1 minute'
            OR EXISTS (SELECT 1 FROM net._http_response h WHERE h.id = n.request_id))
     ORDER BY n.created_at, n.ride_id
     LIMIT 50
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      v_key := COALESCE(v_key, get_service_role_key());
      IF COALESCE(v_key, '') = '' THEN
        RAISE EXCEPTION 'no service role key in the vault';
      END IF;
      v_request := cron_http_post('scheduled-ride-notice',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object(
                     'user_id', v_rec.user_id::text,
                     'title', v_rec.title,
                     'body', v_rec.body,
                     'category', 'ride',
                     'push_only', true,
                     'data', jsonb_build_object('type', 'ride', 'ride_id', v_rec.ride_id::text,
                                                'event', 'scheduled_' || v_rec.kind)));
      UPDATE scheduled_ride_notices SET attempts = attempts + 1, request_id = v_request, tried_at = now()
       WHERE ride_id = v_rec.ride_id AND kind = v_rec.kind;
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_error  := 'ride ' || v_rec.ride_id || ': ' || SQLSTATE || ' ' || SQLERRM;
      RAISE WARNING '[scheduled_notice] push not queued, %', v_error;
    END;
  END LOOP;

  -- Nothing worked: fail the run, so check_cron_sql_failures reports it. Never in a run that wrote a
  -- notice, because failing would undo it; if the push keeps failing, the next run fails.
  IF v_failed > 0 AND v_sent = 0 AND v_written = 0 THEN
    RAISE EXCEPTION 'notify_scheduled_ride_riders: % failed and nothing went out, last error: %', v_failed, v_error;
  END IF;
  RETURN v_sent;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_rides_business_price_fixed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public._business_ride(OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El precio y el vehículo de un envío de un negocio no cambian después de pedirlo. Hay que cancelarlo y pedir otro.',
      DETAIL = 'business_price_fixed';
  END IF;
  RETURN NEW;
END;
$function$;

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('13d2587037eca74854cf2394ba42a90c', 'get_platform_config_numeric'),
    ('f34b488d5a039c39c77c12aaefb212ed', 'get_weather_surge'),
    ('0a902c34a1148dac5686403a7c941bc0', 'log_rpc_attempt'),
    ('45df993e0015ed486664e351c8203626', '_ride_search_open'),
    ('dadf42ea83ba7ee425208128543162b0', 'tg_rides_client_write_guard'),
    ('4b08ffa8e2df4e03e991cd0f888bb2d6', 'enforce_ride_update_columns'),
    ('8c459d806f7778f67a785d77b0e717ac', 'tg_rides_validate_promo_discount'),
    ('2cd1ceecc85c90d8fefa2ec39599e8a0', 'tg_rides_validate_corporate'),
    ('37cce0bf95b284f388d6aef1973f8a4d', 'tg_rides_validate_insurance'),
    ('afa9af5f2eb4355c7a2c6cdd5900072b', '_ride_search_started_at'),
    ('5bea9cbe662d1c7094ffdd5b3469e364', 'notify_scheduled_ride_riders')) v(want, fn) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.fn) IS DISTINCT FROM r.want THEN
      RAISE EXCEPTION '% is not the production body', r.fn;
    END IF;
  END LOOP;
END
$md5$;
RESET ROLE;
