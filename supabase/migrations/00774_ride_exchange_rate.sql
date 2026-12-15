-- TG-167: only the server chooses the optional rate recorded at booking.
-- Invoker rights preserve the insert's RLS and the fresh reader's permissions.
-- The coordinator supplied the invoker grants and 00466 reader contract on 2026-12-14.
CREATE OR REPLACE FUNCTION public.tg_rides_exchange_rate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions, pg_catalog
AS $function$
DECLARE
  v_rate numeric;
BEGIN
  NEW.exchange_rate_usd_cup := NULL;
  -- Only this optional lookup is best effort. Other ride guards still fail normally.
  BEGIN
    v_rate := public.get_fresh_exchange_rate();
    IF v_rate BETWEEN 100 AND 5000 THEN
      NEW.exchange_rate_usd_cup := v_rate;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NEW.exchange_rate_usd_cup := NULL;
  END;
  RETURN NEW;
END;
$function$;

-- Trigger functions are not public RPCs. PostgreSQL checks EXECUTE at trigger creation.
REVOKE ALL ON FUNCTION public.tg_rides_exchange_rate() FROM PUBLIC, anon, authenticated, service_role;

-- PostgreSQL runs BEFORE triggers by name; zz_rides_version must see the final rate.
DROP TRIGGER IF EXISTS rides_exchange_rate ON public.rides;
CREATE TRIGGER rides_exchange_rate
BEFORE INSERT ON public.rides
FOR EACH ROW EXECUTE FUNCTION public.tg_rides_exchange_rate();
