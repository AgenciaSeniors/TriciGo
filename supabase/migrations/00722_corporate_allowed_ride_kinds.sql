-- 00722 (TG-9 point 11): the kinds of ride a company pays, checked on the server.
--
-- corporate_accounts.allowed_service_types lists what a company pays: passenger
-- service slugs ('moto_standard', 'auto_standard'...) and 'mensajeria' for
-- deliveries. Only the apps checked it, comparing the ride's service_type, and a
-- delivery is stored with the slug of the vehicle that carries it: a company
-- that allowed only "Mensajería" refused its own deliveries, and one that
-- allowed "Moto" paid deliveries by moto. The server did not check it at all.
--
-- tg_rides_validate_corporate now refuses a company-paid ride of a kind the
-- company does not pay (DETAIL corporate_service_type_not_allowed, a Spanish
-- MESSAGE the apps show):
--   - a delivery (ride_mode 'cargo', or the legacy 'triciclo_cargo' slug)
--     counts as 'mensajeria', whatever vehicle carries it;
--   - 'triciclo_cargo' in the list counts as 'mensajeria': the policy forms up to
--     1.8.1 offer it, nobody can ask for that service, and a company that ticked
--     only that would have every ride refused;
--   - a passenger ride counts as its service_type;
--   - an empty list pays every kind, as before.
-- Only when the company starts paying the ride (insert, or a change of the
-- company or of the payment method): a fare change does not re-check it, so a
-- ride already under way is never stopped by a list edited afterwards.
-- The apps apply the same rule (corporateAllowsRide, @tricigo/utils).
--
-- Measured in prod on 2026-12-05: the 12 companies have an empty list and no
-- ride was ever paid by a company, so nothing that exists changes. On 2026-12-10
-- the same holds for the 15 there are.
--
-- The patch is applied in place on the live body (md5-guarded); a later
-- redefinition of this function has to keep the "-- 00722" lines.
-- Rehearsal: supabase/tests/00722/run.sh.

SET lock_timeout = '5s';

DO $patch$
DECLARE
  c_live CONSTANT text := '1ce7e55f97ad92e5f6e3416e375e374a';  -- prod on 2026-12-05
  c_new  CONSTANT text := '48e76f032b380bf3fbe8d1814b4adb5c';
  v_md5  text;
  v_def  text;
  v_out  text;
  pair   text[];
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure;

  IF v_md5 = c_new THEN
    RAISE NOTICE '00722: tg_rides_validate_corporate already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef('public.tg_rides_validate_corporate()'::regprocedure);
    v_out := v_def;
    FOREACH pair SLICE 1 IN ARRAY ARRAY[
      [$a$  v_check_money boolean;
$a$, $a$  v_check_money boolean;
  v_allowed text[];  -- 00722
$a$],
      [$b$  SELECT status, created_by, per_ride_cap_trc, monthly_budget_trc
    INTO v_status, v_creator, v_per_ride_cap, v_monthly_budget
$b$, $b$  SELECT status, created_by, per_ride_cap_trc, monthly_budget_trc, allowed_service_types  -- 00722
    INTO v_status, v_creator, v_per_ride_cap, v_monthly_budget, v_allowed
$b$],
      [$c$  v_fare := COALESCE(NULLIF(NEW.estimated_fare_trc, 0), NULLIF(NEW.estimated_fare_cup, 0), 0);
$c$, $c$  -- 00722 (TG-9 point 11): the kinds of ride the company pays. A delivery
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
$c$]
    ] LOOP
      -- A copy pasted from Windows carries CRLF: the live body has none.
      pair[1] := replace(pair[1], chr(13), '');
      pair[2] := replace(pair[2], chr(13), '');
      IF (length(v_out) - length(replace(v_out, pair[1], ''))) / length(pair[1]) <> 1 THEN
        RAISE EXCEPTION '00722: a patched segment is not exactly once in the live body';
      END IF;
      v_out := replace(v_out, pair[1], pair[2]);
    END LOOP;
    EXECUTE v_out;
  ELSE
    RAISE EXCEPTION '00722: tg_rides_validate_corporate has an unknown body (md5 %): re-read it from prod and redo the patch', v_md5;
  END IF;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00722: the patched body has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- Self-check: still SECURITY DEFINER, and the trigger is still there.
DO $check$
BEGIN
  IF (SELECT prosecdef FROM pg_proc
       WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure) IS NOT TRUE THEN
    RAISE EXCEPTION '00722: tg_rides_validate_corporate is no longer SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'trg_rides_validate_corporate'
                    AND tgrelid = 'public.rides'::regclass AND tgenabled <> 'D') THEN
    RAISE EXCEPTION '00722: trg_rides_validate_corporate is missing or disabled';
  END IF;
END
$check$;

RESET lock_timeout;
