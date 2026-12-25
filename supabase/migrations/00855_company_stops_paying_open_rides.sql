-- ============================================================
-- 00855 — when a person leaves a company, or the company is suspended, its open
-- rides without a driver are canceled (TG-492)
--
-- WHY
--   Nothing looked at the rides of an employee who is removed (00675): a ride
--   scheduled for next month kept its money reserved, went out to drivers and
--   was charged to the company. The same when the company was suspended.
--
-- THE RULE (Eduardo, 2026-12-25)
--   - With a driver assigned or under way: the ride goes on and the company pays.
--   - Without a driver (searching or scheduled): it is canceled, which frees the
--     money, and the person is told they can ask for it on their own. It is never
--     turned into a ride the person pays.
--
-- WHAT
--   1. _company_pays_for(company, person): approved company, active employee.
--   2. _cancel_unpaid_company_ride(ride): locks the ride, looks again, and cancels
--      it only if it still has no driver and nobody pays it. No star event, no
--      canceled_by (nobody canceled it), reason company_no_longer_pays.
--   3. The rule runs where the row changes, not in an app: triggers on
--      corporate_employees and corporate_accounts. App 1.8.1 removes a person with
--      a plain UPDATE, and the panel suspends a company with another.
--   4. A ride that loses its driver later: dispatch_ride does not offer it, it cancels
--      it, and accept_ride_v2 does the same with one that was being booked at that same
--      moment. If its driver only lost signal, it waits for them the 15 minutes of
--      00686: they had it when the person was removed, so it is still theirs to finish.
--   5. Two nets: rides_company_still_pays (no driver is given a ride nobody pays,
--      whoever writes it) and cancel_unpaid_company_rides(), every minute.
--   6. corporate_open_rides() and remove_corporate_employee(): who removes somebody
--      sees both numbers first, and the removal is tied to the numbers it showed.
--   7. The push and the SMS say why, and "Sin chofer" and the apology coupon leave
--      these rides out: a driver was never the problem.
--
-- It reads and changes no row when it is applied. Production has no approved
-- company and no company ride yet (2026-12-25).
-- If it fails with 55P03 (a lock), nothing changed: run it again.
-- ============================================================

SET lock_timeout = '500ms';

-- ── 1 and 2. The rule ───────────────────────────────────────

CREATE OR REPLACE FUNCTION public._company_pays_for(p_account_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM corporate_accounts ca
    JOIN corporate_employees ce ON ce.corporate_account_id = ca.id
    WHERE ca.id = p_account_id
      AND ca.status = 'approved'
      AND ce.user_id = p_user_id
      AND ce.is_active
  );
$function$;

-- What the person reads, in the push and in the SMS. The day tells which ride it is.
CREATE OR REPLACE FUNCTION public._company_stopped_paying_text(p_ride public.rides)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT 'Tu empresa ya no paga ' || CASE WHEN p_ride.ride_mode = 'cargo' THEN 'el envío' ELSE 'el viaje' END
    || CASE WHEN p_ride.is_scheduled AND t.at IS NOT NULL
            THEN to_char(t.at, '" del "DD/MM" a las "FMHH12:MI') || CASE WHEN extract(hour FROM t.at) < 12 THEN ' a. m.' ELSE ' p. m.' END
            ELSE '.' END
    || ' Puedes pedirlo de nuevo y pagarlo por tu cuenta.'
  FROM (SELECT p_ride.scheduled_at AT TIME ZONE public.cuba_tz(p_ride.scheduled_at) AS at) AS t;
$function$;

-- The driver who lost signal and can still get this ride back (_reclaim_released_ride, 00686).
CREATE OR REPLACE FUNCTION public._ride_silent_driver(p_ride_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT d.driver_profile_id
  FROM dead_driver_releases d
  WHERE d.ride_id = p_ride_id
    AND d.reclaimed_at IS NULL
    AND d.released_at > now() - make_interval(mins =>
          COALESCE(public.get_platform_config_numeric('dead_driver_reclaim_window_min', 15), 15)::integer)
    AND NOT EXISTS (SELECT 1 FROM ride_driver_exclusions x
                    WHERE x.ride_id = d.ride_id AND x.driver_profile_id = d.driver_profile_id);
$function$;

CREATE OR REPLACE FUNCTION public._cancel_unpaid_company_ride(p_ride_id uuid, p_cause text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride   rides%ROWTYPE;
  v_actor  uuid := auth.uid();
  v_sub    text := COALESCE(current_setting('request.jwt.claim.sub', true), '');
  v_claims text := COALESCE(current_setting('request.jwt.claims', true), '');
BEGIN
  -- accept_ride_v2 locks this same row: whoever gets it first wins, and the other one
  -- reads the ride as it was left.
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR NO KEY UPDATE;
  IF NOT FOUND
     OR v_ride.status <> 'searching'
     OR v_ride.payment_method <> 'corporate'
     OR public._company_pays_for(v_ride.corporate_account_id, v_ride.customer_id) THEN
    RETURN false;
  END IF;

  -- The system cancels, whoever removed the person: enforce_ride_transition judges a
  -- signed-in caller by their role, and it does not let one with a driver account
  -- cancel a ride that is searching.
  PERFORM set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true);
  UPDATE rides
     SET status = 'canceled',
         canceled_at = now(),
         cancellation_reason = 'company_no_longer_pays'
   WHERE id = p_ride_id;
  PERFORM set_config('request.jwt.claim.sub', v_sub, true), set_config('request.jwt.claims', v_claims, true);

  UPDATE ride_offers SET status = 'superseded', responded_at = now()
   WHERE ride_id = p_ride_id AND status = 'pending';

  PERFORM log_rpc_attempt('company_ride_canceled', v_actor, p_ride_id, p_cause,
    jsonb_build_object('corporate_account_id', v_ride.corporate_account_id));
  RETURN true;
END;
$function$;

-- For whoever is about to offer or give a searching ride to a driver: true if it is a
-- company ride nobody pays any more, and then it must go to no one. It is canceled here,
-- unless the driver who had it can still come back for it.
CREATE OR REPLACE FUNCTION public._refuse_unpaid_company_ride(p_ride public.rides)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF p_ride.payment_method <> 'corporate'
     OR public._company_pays_for(p_ride.corporate_account_id, p_ride.customer_id) THEN
    RETURN false;
  END IF;
  IF public._ride_silent_driver(p_ride.id) IS NULL THEN
    PERFORM public._cancel_unpaid_company_ride(p_ride.id, 'found_unpaid');
  END IF;
  RETURN true;
END;
$function$;

-- All or nothing on purpose: it runs in the transaction that removes the person or
-- suspends the company.
CREATE OR REPLACE FUNCTION public._cancel_unpaid_company_rides(p_account_id uuid, p_user_id uuid, p_cause text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id    uuid;
  v_count integer := 0;
BEGIN
  -- Every ride first, and only then their offers: closing an offer writes its driver's row
  -- (00412), and that driver may be accepting another of these rides.
  PERFORM 1 FROM rides r
   WHERE r.corporate_account_id = p_account_id
     AND (p_user_id IS NULL OR r.customer_id = p_user_id)
     AND r.payment_method = 'corporate'
     AND r.status = 'searching'
   ORDER BY r.id
   FOR NO KEY UPDATE;

  FOR v_id IN
    SELECT r.id
    FROM rides r
    WHERE r.corporate_account_id = p_account_id
      AND (p_user_id IS NULL OR r.customer_id = p_user_id)
      AND r.payment_method = 'corporate'
      AND r.status = 'searching'
    ORDER BY r.id
  LOOP
    IF public._cancel_unpaid_company_ride(v_id, p_cause) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$function$;

-- ── 3. Where the row changes ────────────────────────────────

CREATE OR REPLACE FUNCTION public.tg_corporate_employees_cancel_rides()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- A change that leaves the person in the company (their role) cancels nothing:
  -- _cancel_unpaid_company_ride asks again.
  PERFORM public._cancel_unpaid_company_rides(OLD.corporate_account_id, OLD.user_id, 'employee_removed');
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_corporate_accounts_cancel_rides()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  PERFORM public._cancel_unpaid_company_rides(NEW.id, NULL, 'company_not_approved');
  RETURN NULL;
END;
$function$;

-- ── 5. The nets ─────────────────────────────────────────────

-- dispatch_ride and accept_ride_v2 ask before (section 7). This is for any other writer:
-- support assigning a driver, or a function that does not exist yet.

CREATE OR REPLACE FUNCTION public.tg_rides_company_still_pays()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT public._company_pays_for(NEW.corporate_account_id, NEW.customer_id)
     AND NEW.driver_id IS DISTINCT FROM COALESCE(public._ride_silent_driver(NEW.id), '00000000-0000-0000-0000-000000000000') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa ya no paga este viaje.',
      DETAIL = 'corporate_no_longer_pays';
  END IF;
  RETURN NEW;
END;
$function$;

-- rides first: ending a company ride writes rides and then corporate_accounts.
CREATE OR REPLACE TRIGGER rides_company_still_pays
  BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW
  WHEN (OLD.status = 'searching' AND NEW.payment_method = 'corporate'
        AND NEW.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'))
  EXECUTE FUNCTION public.tg_rides_company_still_pays();

CREATE OR REPLACE TRIGGER trg_corporate_accounts_cancel_rides
  AFTER UPDATE OF status ON public.corporate_accounts
  FOR EACH ROW
  WHEN (OLD.status = 'approved' AND NEW.status IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION public.tg_corporate_accounts_cancel_rides();

CREATE OR REPLACE TRIGGER trg_corporate_employees_cancel_rides
  AFTER UPDATE OR DELETE ON public.corporate_employees
  FOR EACH ROW
  WHEN (OLD.is_active)
  EXECUTE FUNCTION public.tg_corporate_employees_cancel_rides();

CREATE OR REPLACE FUNCTION public.cancel_unpaid_company_rides()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_id     uuid;
  v_count  integer := 0;
  v_failed integer := 0;
  v_error  text;
BEGIN
  FOR v_id IN
    SELECT r.id
    FROM rides r
    WHERE r.payment_method = 'corporate'
      AND r.status = 'searching'
      AND NOT public._company_pays_for(r.corporate_account_id, r.customer_id)
      AND public._ride_silent_driver(r.id) IS NULL
    ORDER BY r.id
    LIMIT 200
  LOOP
    -- One ride that fails does not hold the others.
    BEGIN
      IF public._cancel_unpaid_company_ride(v_id, 'found_unpaid') THEN
        v_count := v_count + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_error := 'ride ' || v_id || ': ' || SQLSTATE || ' ' || SQLERRM;
      PERFORM log_rpc_attempt('company_ride_canceled', NULL, v_id, 'failed',
        jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
    END;
  END LOOP;

  -- None could be canceled: fail the run, so that check_cron_sql_failures reports it.
  IF v_failed > 0 AND v_count = 0 THEN
    RAISE EXCEPTION 'cancel_unpaid_company_rides: none of the % rides could be canceled, last error: %', v_failed, v_error;
  END IF;
  RETURN v_count;
END;
$function$;

SELECT cron.schedule('cancel-unpaid-company-rides', '* * * * *', 'SELECT public.cancel_unpaid_company_rides();');

-- ── 6. What the screens ask ─────────────────────────────────

-- p_user_id NULL: the whole company (the panel, before it suspends one).
CREATE OR REPLACE FUNCTION public.corporate_open_rides(p_account_id uuid, p_user_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT (public.is_admin() OR public.is_corp_admin(p_account_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador de la empresa puede ver sus viajes en curso.',
      DETAIL = 'not_corporate_admin';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'to_cancel', count(*) FILTER (WHERE r.status = 'searching'),
      'to_pay',    count(*) FILTER (WHERE r.status <> 'searching'))
    FROM rides r
    WHERE r.corporate_account_id = p_account_id
      AND (p_user_id IS NULL OR r.customer_id = p_user_id)
      AND r.payment_method = 'corporate'
      AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_corporate_employee(
  p_account_id uuid, p_user_id uuid, p_expected_cancel integer, p_expected_pay integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_open jsonb;
BEGIN
  -- One answer for both: the list the person was looking at is old, or it is not theirs.
  IF NOT (public.is_admin() OR public.is_corp_admin(p_account_id)) THEN
    RETURN jsonb_build_object('error', 'not_removed');
  END IF;
  PERFORM 1 FROM corporate_employees
   WHERE corporate_account_id = p_account_id AND user_id = p_user_id AND is_active
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_removed');
  END IF;

  -- Hold the rides, count them again, and stop if a driver took one (or left one, or
  -- another was asked for) since the question was shown.
  PERFORM 1 FROM rides r
   WHERE r.corporate_account_id = p_account_id AND r.customer_id = p_user_id AND r.payment_method = 'corporate'
     AND r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
   ORDER BY r.id
   FOR NO KEY UPDATE;
  v_open := public.corporate_open_rides(p_account_id, p_user_id);
  IF (v_open ->> 'to_cancel')::integer IS DISTINCT FROM p_expected_cancel
     OR (v_open ->> 'to_pay')::integer IS DISTINCT FROM p_expected_pay THEN
    RETURN v_open || jsonb_build_object('error', 'rides_changed');
  END IF;

  -- The triggers do the rest: 00675 refuses who created the company, and
  -- trg_corporate_employees_cancel_rides cancels the rides without a driver.
  UPDATE corporate_employees SET is_active = false
   WHERE corporate_account_id = p_account_id AND user_id = p_user_id AND is_active;
  RETURN v_open || jsonb_build_object('removed', true);
END;
$function$;

-- ── Permissions ─────────────────────────────────────────────

REVOKE ALL ON FUNCTION
  public._company_pays_for(uuid, uuid),
  public._company_stopped_paying_text(public.rides),
  public._ride_silent_driver(uuid),
  public._refuse_unpaid_company_ride(public.rides),
  public._cancel_unpaid_company_ride(uuid, text),
  public._cancel_unpaid_company_rides(uuid, uuid, text),
  public.cancel_unpaid_company_rides(),
  public.tg_corporate_employees_cancel_rides(),
  public.tg_corporate_accounts_cancel_rides(),
  public.tg_rides_company_still_pays(),
  public.corporate_open_rides(uuid, uuid),
  public.remove_corporate_employee(uuid, uuid, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public._company_pays_for(uuid, uuid),
  public._company_stopped_paying_text(public.rides),
  public._ride_silent_driver(uuid),
  public._refuse_unpaid_company_ride(public.rides),
  public._cancel_unpaid_company_ride(uuid, text),
  public._cancel_unpaid_company_rides(uuid, uuid, text),
  public.cancel_unpaid_company_rides(),
  public.corporate_open_rides(uuid, uuid),
  public.remove_corporate_employee(uuid, uuid, integer, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION
  public.corporate_open_rides(uuid, uuid),
  public.remove_corporate_employee(uuid, uuid, integer, integer)
  TO authenticated;

-- ── 7. Six live bodies, each changed in one place ───────────

DO $patch$
DECLARE
  r     record;
  v_def text;
  v_md5 text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.notify_ride_status_change()',
     '5c674aa03360086d2ed4979e3213aaff', '80550451c12466cc2f26f65c1c4e2280',
     $old$        v_body := 'Tu viaje fue cancelado';
$old$,
     $new$        v_body := 'Tu viaje fue cancelado';
        -- 00855: nobody canceled this one: the company stopped paying (TG-492).
        IF NEW.cancellation_reason = 'company_no_longer_pays' THEN
          v_title := CASE WHEN v_is_delivery THEN 'Envío cancelado' ELSE 'Viaje cancelado' END;
          v_body := public._company_stopped_paying_text(NEW);
        END IF;
$new$),
    ('public._missed_rider_summary(uuid)',
     'bce7b2e283f1ff68f6565d9036aa00c1', 'e15e0274c2419b84c45e2cc68f5a6db9',
     $old$       AND r.driver_id IS NULL
$old$,
     $new$       AND r.driver_id IS NULL
       AND r.cancellation_reason IS DISTINCT FROM 'company_no_longer_pays'  -- 00855: not for lack of a driver
$new$),
    ('public.grant_missed_ride_apologies()',
     '9898fe15d11b1baaff4b7d6387f8c7dd', '2f1219b7eda987c115217bcafedd64fb',
     $old$       AND r.driver_id IS NULL
$old$,
     $new$       AND r.driver_id IS NULL
       AND r.cancellation_reason IS DISTINCT FROM 'company_no_longer_pays'  -- 00855: not for lack of a driver
$new$),
    ('public.notify_ride_status_sms()',
     '50830d9e7aeb8b728922086e28068bda', '07010b71e01ec5e3bef469d1c893f94b',
     $old$ v_event_type := 'canceled_by_driver';
$old$,
     $new$ v_event_type := 'canceled_by_driver';
        -- 00855: nobody canceled this one. Without accents, like the rest of the SMS.
        IF NEW.cancellation_reason = 'company_no_longer_pays' THEN
          v_body := 'TriciGo: ' || translate(public._company_stopped_paying_text(NEW), 'áéíóúñ', 'aeioun');
          v_event_type := 'company_stopped_paying';
        END IF;
$new$),
    ('public.dispatch_ride(uuid, integer)',
     'e8e31b6d01bb285d9409b87ab7605f03', '6295e36fefa021c852f8e7d843406685',
     $old$    RETURN jsonb_build_object('error','ride_not_searching','status',v_ride.status);
  END IF;
$old$,
     $new$    RETURN jsonb_build_object('error','ride_not_searching','status',v_ride.status);
  END IF;
  -- 00855: a ride its company no longer pays is offered to nobody (TG-492).
  IF public._refuse_unpaid_company_ride(v_ride) THEN
    RETURN jsonb_build_object('error','company_no_longer_pays');
  END IF;
$new$),
    ('public.accept_ride_v2(uuid, uuid)',
     'fab412ede27ebb45ffd501b9e23da164', 'e99d4ae15154ade38ec905228cc012f3',
     $old$    RETURN jsonb_build_object('error','ride_already_taken','status',v_ride.status);
  END IF;
$old$,
     $new$    RETURN jsonb_build_object('error','ride_already_taken','status',v_ride.status);
  END IF;
  -- 00855: the company stopped paying it. For every app it is a ride that is gone (TG-492).
  IF public._refuse_unpaid_company_ride(v_ride) THEN
    PERFORM log_rpc_attempt('accept_ride_v2', v_caller_uid, p_ride_id, 'company_no_longer_pays', v_log_meta);
    RETURN jsonb_build_object('error','ride_already_taken','status','canceled');
  END IF;
$new$)
  ) AS t(fn, before_md5, after_md5, old_text, new_text)
  LOOP
    IF to_regprocedure(r.fn) IS NULL THEN
      RAISE EXCEPTION '00855: % is missing', r.fn;
    END IF;
    -- Without the carriage returns a copy pasted from Windows brings.
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 = r.before_md5 THEN
      v_def := replace(v_def, replace(r.old_text, chr(13), ''), replace(r.new_text, chr(13), ''));
    ELSIF v_md5 <> r.after_md5 THEN
      RAISE EXCEPTION '00855: % has an unknown body (md5 %): start from it', r.fn, v_md5;
    END IF;
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 <> r.after_md5 THEN
      RAISE EXCEPTION '00855: % was not changed as expected (md5 %)', r.fn, v_md5;
    END IF;
  END LOOP;

  -- The new functions, pasted from Windows too.
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND position(chr(13) IN p.prosrc) > 0
      AND p.proname IN ('_company_pays_for', '_company_stopped_paying_text', '_ride_silent_driver',
                        '_refuse_unpaid_company_ride', '_cancel_unpaid_company_ride', '_cancel_unpaid_company_rides',
                        'cancel_unpaid_company_rides', 'tg_corporate_employees_cancel_rides',
                        'tg_corporate_accounts_cancel_rides', 'tg_rides_company_still_pays',
                        'corporate_open_rides', 'remove_corporate_employee')
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$patch$;

-- ── Assert the end state ────────────────────────────────────

DO $check$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.rides',               'rides_company_still_pays',             'public.tg_rides_company_still_pays()'),
    ('public.corporate_accounts',  'trg_corporate_accounts_cancel_rides',  'public.tg_corporate_accounts_cancel_rides()'),
    ('public.corporate_employees', 'trg_corporate_employees_cancel_rides', 'public.tg_corporate_employees_cancel_rides()'),
    ('public.rides',               'trg_push_ride_status',                 'public.notify_ride_status_change()'),
    ('public.rides',               'trg_sms_ride_status',                  'public.notify_ride_status_sms()')
  ) AS t(rel, trg, fn)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = r.rel::regclass AND tgname = r.trg
                     AND tgfoid = r.fn::regprocedure AND tgenabled = 'O') THEN
      RAISE EXCEPTION '00855: % is not on %', r.trg, r.rel;
    END IF;
  END LOOP;

  FOR r IN
    SELECT p.oid::regprocedure AS fn, p.prosecdef, p.proname IN ('corporate_open_rides', 'remove_corporate_employee') AS for_apps,
           has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_company_pays_for', '_company_stopped_paying_text', '_ride_silent_driver',
                        '_refuse_unpaid_company_ride', '_cancel_unpaid_company_ride', '_cancel_unpaid_company_rides',
                        'cancel_unpaid_company_rides', 'tg_corporate_employees_cancel_rides',
                        'tg_corporate_accounts_cancel_rides', 'tg_rides_company_still_pays',
                        'corporate_open_rides', 'remove_corporate_employee')
  LOOP
    -- The text runs with the rights of who calls it: it reads nothing.
    IF (NOT r.prosecdef AND r.fn <> 'public._company_stopped_paying_text(public.rides)'::regprocedure) OR r.anon_x OR r.auth_x <> r.for_apps THEN
      RAISE EXCEPTION '00855: wrong permissions on %', r.fn;
    END IF;
  END LOOP;
END
$check$;

RESET lock_timeout;
