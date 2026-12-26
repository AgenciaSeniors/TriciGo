-- Two live bodies 00848 leans on, as production has them (pg_get_functiondef of a database where their
-- migrations ran in order; scaffold.sql checks their md5):
--   tg_rides_validate_promo_discount  00559 patched by 00628, 00631, 00658 and 00674   e626d10b…/9939
--   tg_rides_normalize_scheduling     00452 patched by 00655                           334490de…/995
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
    v_cap := COALESCE((SELECT max_passengers FROM service_type_configs WHERE slug = NEW.service_type), 4);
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
$function$

;
CREATE OR REPLACE FUNCTION public.tg_rides_normalize_scheduling()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  NEW.is_scheduled := (NEW.scheduled_at IS NOT NULL AND NEW.scheduled_at > now());
  NEW.scheduled_notified := false;
  -- 00655: 1 TRC = 1 CUP. tg_rides_validate_corporate reads the TRC figure
  -- first, so a client could declare a cheaper one than it is charged.
  NEW.estimated_fare_trc := NEW.estimated_fare_cup;

  IF auth.uid() IS NOT NULL THEN
    NEW.status                    := 'searching';
    NEW.driver_id                 := NULL;
    NEW.final_fare_cup            := NULL;
    NEW.final_fare_trc            := NULL;
    NEW.accepted_at               := NULL;
    NEW.completed_at              := NULL;
    NEW.canceled_at               := NULL;
    NEW.driver_arrived_at         := NULL;
    NEW.pickup_at                 := NULL;
    NEW.arrived_at_destination_at := NULL;
    NEW.actual_distance_m         := NULL;
    NEW.actual_duration_s         := NULL;
    NEW.driver_custom_rate_cup    := NULL;
    NEW.wait_time_charge_cup      := 0;
  END IF;

  RETURN NEW;
END;
$function$
;
