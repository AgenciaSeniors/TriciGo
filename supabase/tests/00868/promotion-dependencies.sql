-- Real 00658 rollback and 00665/00674 booking-source triggers.
CREATE OR REPLACE FUNCTION public.tg_rides_rollback_promo_on_cancel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_use_existed BOOLEAN := false;
BEGIN
  IF NEW.promo_code_id IS NULL THEN
    RETURN NEW;
  END IF;

  DELETE FROM promotion_uses
  WHERE promotion_id = NEW.promo_code_id
    AND user_id = NEW.customer_id
    AND ride_id = NEW.id
  RETURNING true INTO v_use_existed;

  -- 00658: the phone's claim on this promo goes back too.
  UPDATE public.reward_claims SET released_at = now()
   WHERE claim = 'promo:' || NEW.promo_code_id::text AND ride_id = NEW.id AND released_at IS NULL;

  IF COALESCE(v_use_existed, false) THEN
    UPDATE promotions
    SET current_uses = GREATEST(current_uses - 1, 0)
    WHERE id = NEW.promo_code_id;
  END IF;

  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.tg_rides_signup_promo()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_promo uuid;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Never block the ride: any error here leaves it without the promotion.
  BEGIN
    IF auth.uid() IS NULL
       OR NEW.customer_id IS DISTINCT FROM auth.uid()
       OR NEW.promo_code_id IS NOT NULL
       OR COALESCE(NEW.ride_mode, 'passenger') <> 'passenger'
       OR NEW.corporate_account_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
    v_promo := public._my_signup_promotion_id();
    IF v_promo IS NULL OR public.is_admin() THEN
      RETURN NEW;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '00665 tg_rides_signup_promo: lookup failed for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
    RETURN NEW;
  END;

  -- Every rule (active, dates, first ride, once per phone, uses) belongs to
  -- the validator, which fires next and drops the promotion if one fails.
  NEW.promo_code_id := v_promo;
  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.tg_rides_promo_grant()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_promo uuid;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Never block the ride: any error here leaves it without the coupon.
  BEGIN
    IF auth.uid() IS NULL
       OR NEW.customer_id IS DISTINCT FROM auth.uid()
       OR NEW.promo_code_id IS NOT NULL
       OR COALESCE(NEW.ride_mode, 'passenger') <> 'passenger'
       OR NEW.corporate_account_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
    v_promo := public._my_granted_promotion_id();
    IF v_promo IS NULL OR public.is_admin() THEN
      RETURN NEW;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '00674 tg_rides_promo_grant: lookup failed for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
    RETURN NEW;
  END;

  -- The validator, which fires later, applies every rule as for a typed code.
  NEW.promo_code_id := v_promo;
  RETURN NEW;
END;
$fn$;
