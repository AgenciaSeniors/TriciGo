-- The functions that the two apps go through in this rehearsal, as their newest migration in git writes them.

-- 00607_insert_guards_disputes_rides_profiles.sql
CREATE OR REPLACE FUNCTION public.tg_ride_disputes_protect_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_customer    uuid;
  v_driver_user uuid;
  v_has_driver  boolean;
  v_est_trc     integer;
  v_final_trc   integer;
BEGIN
  IF auth.uid() IS NULL OR is_admin() THEN
    RETURN NEW;
  END IF;

  SELECT r.customer_id, dp.user_id, r.driver_id IS NOT NULL, r.estimated_fare_trc, r.final_fare_trc
    INTO v_customer, v_driver_user, v_has_driver, v_est_trc, v_final_trc
  FROM rides r
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = NEW.ride_id;

  -- The respondent is the other party of the ride, computed the way
  -- disputeService.createDispute does; never an account the client names.
  IF v_customer = NEW.opened_by THEN
    NEW.respondent_id := v_driver_user;
  ELSIF v_has_driver THEN
    NEW.respondent_id := v_customer;
  ELSE
    NEW.respondent_id := NULL;
  END IF;

  -- The opener supplies ride_id, reason, description and evidence_urls.
  -- Everything else a dispute starts with belongs to the platform.
  NEW.status                   := 'open';
  NEW.priority                 := 'normal';
  NEW.respondent_message       := NULL;
  NEW.respondent_evidence_urls := '{}';
  NEW.respondent_replied_at    := NULL;
  NEW.resolution               := NULL;
  NEW.resolution_notes         := NULL;
  NEW.refund_amount_trc        := NULL;
  NEW.refund_transaction_id    := NULL;
  NEW.assigned_to              := NULL;
  NEW.admin_notes              := NULL;
  NEW.support_ticket_id        := NULL;
  NEW.incident_report_id       := NULL;
  NEW.resolved_at              := NULL;
  NEW.ride_estimated_fare_trc  := v_est_trc;
  NEW.ride_final_fare_trc      := v_final_trc;
  NEW.created_at               := now();
  NEW.updated_at               := NULL;
  NEW.sla_first_response_at    := now() + interval '24 hours';
  NEW.sla_resolution_deadline  := now() + interval '72 hours';
  RETURN NEW;
END;
$function$;

-- 00448_scheduled_ride_active_lock_carveout.sql, with the line of 00769_guest_ride_slots.sql (md5 cf49ca7b…, that file)
CREATE OR REPLACE FUNCTION public.enforce_one_active_ride_per_customer()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status IN (
    'searching','accepted','driver_en_route',
    'arrived_at_pickup','in_progress','arrived_at_destination'
  )
  AND NOT (COALESCE(NEW.is_scheduled, false) AND NOT COALESCE(NEW.scheduled_notified, false)) THEN
    IF EXISTS (
      SELECT 1 FROM public.rides
      WHERE customer_id = NEW.customer_id
        AND requester_rides_along = NEW.requester_rides_along
        AND status IN (
          'searching','accepted','driver_en_route',
          'arrived_at_pickup','in_progress','arrived_at_destination'
        )
        AND NOT (COALESCE(is_scheduled, false) AND NOT COALESCE(scheduled_notified, false))
        AND (TG_OP = 'INSERT' OR id <> NEW.id)
    ) THEN
      RAISE EXCEPTION 'customer_has_active_ride'
        USING ERRCODE = 'P0001',
              HINT = 'Cancel the existing active ride before creating a new one';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- 00655_ride_side_writes_guards.sql
CREATE OR REPLACE FUNCTION public.tg_rides_scheduled_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_count int;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() OR NOT NEW.is_scheduled THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_count FROM public.rides
   WHERE customer_id = NEW.customer_id
     AND status = 'searching'
     AND is_scheduled
     AND NOT COALESCE(scheduled_notified, false);
  IF v_count >= 5 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Puedes tener hasta 5 viajes programados pendientes. Cancela alguno para programar otro.',
      DETAIL = 'scheduled_limit';
  END IF;
  RETURN NEW;
END;
$$;

-- 00591_lock_ungated_money_rpcs_and_wallet_helper.sql
CREATE OR REPLACE FUNCTION public.ensure_wallet_account(
  p_user_id uuid,
  p_type public.wallet_account_type DEFAULT 'customer_cash'::public.wallet_account_type
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id  UUID;
  v_uid UUID;
  v_ctx TEXT;
BEGIN
  -- 00591: a DIRECT call (PostgREST RPC from a signed-in, non-admin user)
  -- may only create the caller's own spendable accounts. Internal callers
  -- (send_gift, complete_ride_and_pay, admin_send_gift, the referral and
  -- corporate triggers, ...) are PL/pgSQL functions, so for them PG_CONTEXT
  -- carries at least one more frame below this one; a direct call has
  -- exactly one frame and therefore no newline. Service-role/cron callers
  -- have auth.uid() IS NULL and admins are exempt.
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    GET DIAGNOSTICS v_ctx = PG_CONTEXT;
    IF position(E'\n' IN v_ctx) = 0 AND NOT is_admin() THEN
      IF p_user_id IS DISTINCT FROM v_uid
         OR p_type NOT IN ('customer_cash', 'tricicoin', 'corporate_cash') THEN
        RAISE EXCEPTION 'forbidden: ensure_wallet_account may only create your own customer_cash, tricicoin or corporate_cash account'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  SELECT id INTO v_id FROM wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
  IF v_id IS NULL THEN
    INSERT INTO wallet_accounts (id, user_id, account_type, balance, held_balance, currency, anchor_usd_cents)
    VALUES (gen_random_uuid(), p_user_id, p_type, 0, 0, 'TRC',
            CASE WHEN p_type IN ('customer_cash', 'corporate_cash', 'tricicoin') THEN 0 ELSE NULL END)
    ON CONFLICT (user_id, account_type) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      SELECT id INTO v_id FROM wallet_accounts WHERE user_id = p_user_id AND account_type = p_type;
    END IF;
  END IF;
  RETURN v_id;
END;
$function$;
