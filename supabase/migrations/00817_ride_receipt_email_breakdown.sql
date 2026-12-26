-- 00817: the e-mail a rider gets when a ride is completed says why the ride cost that, in the
-- rider's language (TG-36; decided by Eduardo on 2026-12-23).
--
-- Until now send_ride_receipt_email sent the total and always asked for Spanish. The app, the web,
-- the PDF and the "Email receipt" button already explain a price with lines that add up (trip,
-- stops, raise, discounts, company rate, waiting, tip). This passes send-email what those lines
-- are made of, as `data.charge`: the ride's amounts, its pricing snapshots and its stops. send-email
-- turns them into lines with the same code (_shared/ride-receipt-charge.ts), so the sums are not
-- written a second time in SQL. No price, commission or charge changes here.
--
--   * Language: `data.locale` and `locale` are users.preferred_language, Spanish without one. The
--     payload no longer fixes the subject: the template has one for each language.
--   * No breakdown, no invented one: a ride without its 'estimate' snapshot (rides older than
--     00299), or whose breakdown could not be read, goes without `charge` and gets the short e-mail
--     (the charge, the tip and the total). A ride with no final fare was never charged and gets no
--     receipt: before, it said the estimate, or 0.
--   * Read at the commit. complete_ride_and_pay marks the ride completed first and only then turns
--     a TriciCoin ride the wallet does not cover into mixed, and writes how much was wallet and how
--     much cash (00637). An e-mail built at the completion named the wrong payment method. It now
--     goes out from a deferred constraint trigger, trg_send_ride_receipt_at_commit, which passes an
--     argument and reads the ride again, as the push does since 00699. trg_send_ride_receipt stays,
--     has no arguments and sends nothing. A ride that is no longer completed at the commit gets no
--     receipt.
--   * It never holds a charge. statement_timeout does not run during a COMMIT, so a table locked by
--     somebody else would keep the commit, and the wallet rows it has locked, waiting as long as
--     the lock lasts. The function gives up on a lock after 500 ms and the receipt goes short.
--   * Once per ride. Resolving a dispute puts the ride back to completed and sent the receipt again.
--
-- The keys the payload had (base_fare, distance_charge, time_charge...) stay, so the send-email of
-- before still sends the e-mail of before. Deploy send-email first, then apply this.
--
-- The whole body is replaced, from the live one (00134, patched by 00635, 00678 and 00772). A body
-- that is neither that one nor this one stops the migration. A second run changes nothing.
-- send_ride_receipt_email(): cfdeaa66d9249aa3f899bc51707713c7 -> 37421b2d036c0461cae6331834712c5a
--
-- _ride_receipt_email_data (the button's data, 00751) is not touched. No DROP and no DELETE.
-- Rehearsal: supabase/tests/00817/run.sh.

SET LOCAL lock_timeout = '2s';

DO $guard$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = to_regprocedure('public.send_ride_receipt_email()');
  IF v_md5 IS NULL OR v_md5 NOT IN ('cfdeaa66d9249aa3f899bc51707713c7', '37421b2d036c0461cae6331834712c5a') THEN
    RAISE EXCEPTION '00817: send_ride_receipt_email has an unknown body (md5 %)', coalesce(v_md5, 'none');
  END IF;
  -- plpgsql does not look at columns when it creates a function: without these (00386, 00708, 00725)
  -- every receipt would quietly go without its breakdown.
  IF (SELECT count(*) FROM pg_attribute
      WHERE NOT attisdropped
        AND ((attrelid = 'public.ride_pricing_snapshots'::regclass
              AND attname IN ('pre_waypoints_total', 'zone_min_fare', 'pricing_zone_id', 'pricing_rule_id'))
          OR (attrelid = 'public.rides'::regclass AND attname IN ('fare_raise_cup', 'fare_raise_pct')))) <> 6 THEN
    RAISE EXCEPTION '00817: a column of the breakdown is missing (00386, 00708 and 00725 go first)';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.send_ride_receipt_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  v_customer_email TEXT;
  v_locale         TEXT;
  v_driver_name    TEXT;
  v_snapshot       RECORD;
  v_charge         JSONB;
  v_data           JSONB;
  v_payload        JSONB;
  v_service_key    TEXT;
  v_headers        JSONB;
  v_distance_km    NUMERIC;
  v_duration_min   NUMERIC;
BEGIN
  -- 00817: nor when a dispute is resolved: that ride got its receipt when it was charged, and a
  -- second one would say the charge again without the refund.
  IF NEW.status <> 'completed' OR OLD.status IN ('completed', 'disputed') THEN
    RETURN NEW;
  END IF;

  -- 00817: only the deferred trigger, the one that passes an argument, sends. It reads the ride as
  -- the transaction leaves it: complete_ride_and_pay writes the payment after the completion.
  IF TG_NARGS = 0 THEN
    RETURN NEW;
  END IF;
  SELECT * INTO NEW FROM rides WHERE id = NEW.id;
  IF NOT FOUND OR NEW.status IS DISTINCT FROM 'completed' OR NEW.final_fare_cup IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT public._user_mailable_email(NEW.customer_id) INTO v_customer_email;
  IF v_customer_email IS NULL OR v_customer_email = '' THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(btrim(u.preferred_language), ''), 'es') INTO v_locale
  FROM users u WHERE u.id = NEW.customer_id;
  v_locale := COALESCE(v_locale, 'es');

  IF NEW.driver_id IS NOT NULL THEN
    SELECT u.full_name INTO v_driver_name
    FROM driver_profiles dp
    JOIN users u ON u.id = dp.user_id
    WHERE dp.id = NEW.driver_id
    LIMIT 1;
  END IF;

  SELECT base_fare, per_km_rate, per_minute_rate, distance_m, duration_s,
         surge_multiplier, subtotal, total
  INTO v_snapshot
  FROM ride_pricing_snapshots
  WHERE ride_id = NEW.id
    -- 00678: complete_ride_and_pay now writes the final snapshot before this
    -- fires. The receipt keeps the breakdown it always had, which it took
    -- from the snapshots that existed before the final one.
    AND snapshot_type <> 'final'
  ORDER BY created_at DESC
  LIMIT 1;

  v_distance_km  := ROUND(COALESCE(NEW.actual_distance_m, NEW.estimated_distance_m, 0) / 1000.0, 2);
  v_duration_min := ROUND(COALESCE(NEW.actual_duration_s, NEW.estimated_duration_s, 0) / 60.0, 1);

  v_data := jsonb_build_object(
    'locale',            v_locale,
    'completed_at',      NEW.completed_at,
    'created_at',        NEW.created_at,
    'pickup_address',    NEW.pickup_address,
    'dropoff_address',   NEW.dropoff_address,
    'driver_name',       COALESCE(v_driver_name, ''),
    'service_type',      NEW.service_type,
    'payment_method',    NEW.payment_method,
    'distance_km',       v_distance_km,
    'duration_minutes',  v_duration_min,
    'base_fare',         COALESCE(v_snapshot.base_fare, 0),
    'distance_charge',   COALESCE(ROUND(v_snapshot.per_km_rate * v_snapshot.distance_m / 1000.0), 0),
    'time_charge',       COALESCE(ROUND(v_snapshot.per_minute_rate * v_snapshot.duration_s / 60.0), 0),
    'surge_multiplier',  COALESCE(v_snapshot.surge_multiplier, 1),
    'discount_amount',   0,
    'final_fare',        NEW.final_fare_cup,
    'tip_amount',        COALESCE(NEW.tip_amount, 0),
    'estimated_fare',    NEW.estimated_fare_cup
  );

  -- 00817: what the lines of the price are made of. In its own block: if it cannot be read, the
  -- receipt still goes out, without a breakdown and never with one that is missing something.
  BEGIN
    IF EXISTS (SELECT 1 FROM ride_pricing_snapshots WHERE ride_id = NEW.id AND snapshot_type = 'estimate') THEN
      v_charge := jsonb_build_object(
        'ride', jsonb_build_object(
          'created_at',               NEW.created_at,
          'is_scheduled',             NEW.is_scheduled,
          'scheduled_at',             NEW.scheduled_at,
          'estimated_fare_cup',       NEW.estimated_fare_cup,
          'final_fare_cup',           NEW.final_fare_cup,
          'discount_amount_cup',      NEW.discount_amount_cup,
          'shared_ride_discount_cup', NEW.shared_ride_discount_cup,
          'fare_raise_cup',           NEW.fare_raise_cup,
          'fare_raise_pct',           NEW.fare_raise_pct,
          'wait_time_charge_cup',     NEW.wait_time_charge_cup,
          'wait_time_minutes',        NEW.wait_time_minutes,
          'tip_amount',               NEW.tip_amount,
          'surge_multiplier',         NEW.surge_multiplier,
          'payment_method',           NEW.payment_method,
          'wallet_amount_cup',        NEW.wallet_amount_cup,
          'cash_amount_cup',          NEW.cash_amount_cup
        ),
        'snapshots', (
          SELECT jsonb_agg(jsonb_build_object(
            'snapshot_type',                    s.snapshot_type,
            'total',                            s.total,
            'surge_multiplier',                 s.surge_multiplier,
            'pre_waypoints_total',              s.pre_waypoints_total,
            'zone_min_fare',                    s.zone_min_fare,
            'corporate_commission_rate',        s.corporate_commission_rate,
            'default_commission_rate_snapshot', s.default_commission_rate_snapshot,
            'zone', CASE WHEN z.id IS NULL THEN NULL ELSE jsonb_build_object('name', z.name) END,
            'rule', CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object(
              'time_window_start', p.time_window_start, 'time_window_end', p.time_window_end) END
          ) ORDER BY s.created_at, s.id)
          FROM ride_pricing_snapshots s
          LEFT JOIN zones z ON z.id = s.pricing_zone_id
          LEFT JOIN pricing_rules p ON p.id = s.pricing_rule_id
          WHERE s.ride_id = NEW.id
        ),
        'stops', COALESCE((
          SELECT jsonb_agg(w.address ORDER BY w.sort_order) FROM ride_waypoints w WHERE w.ride_id = NEW.id
        ), '[]'::jsonb)
      );
      v_data := v_data || jsonb_build_object('charge', v_charge);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'send_ride_receipt_email: no breakdown for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  END;

  v_payload := jsonb_build_object(
    'template',         'ride_receipt',
    'recipient_email',  v_customer_email,
    'locale',           v_locale,
    'data',             v_data
  );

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
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
    headers := v_headers,
    body    := v_payload
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- This runs at the commit of the charge: a receipt never undoes a ride.
  RAISE WARNING 'send_ride_receipt_email: no receipt for ride %: % %', NEW.id, SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$function$;

-- A constraint trigger cannot be replaced: created only if it is missing, and checked below.
DO $trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_send_ride_receipt_at_commit') THEN
    EXECUTE $sql$
      CREATE CONSTRAINT TRIGGER trg_send_ride_receipt_at_commit
        AFTER UPDATE OF status ON public.rides
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW
        WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.ride_mode = 'passenger')
        EXECUTE FUNCTION public.send_ride_receipt_email('at_commit')
    $sql$;
  END IF;
END
$trigger$;

COMMENT ON FUNCTION public.send_ride_receipt_email() IS
  '00817: the receipt a rider gets when a passenger ride is completed, with what its price is made of '
  '(data.charge) and in users.preferred_language. Sends only from trg_send_ride_receipt_at_commit.';

DO $check$
DECLARE
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.send_ride_receipt_email()'::regprocedure;
  IF v_md5 IS DISTINCT FROM '37421b2d036c0461cae6331834712c5a' THEN
    RAISE EXCEPTION '00817: send_ride_receipt_email ended with md5 %, not the body of this file (carriage returns?)', v_md5;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.send_ride_receipt_email()'::regprocedure
      AND prosecdef AND pg_get_userbyid(proowner) = 'postgres'
      AND 'lock_timeout=500ms' = ANY (proconfig)) THEN
    RAISE EXCEPTION '00817: send_ride_receipt_email lost its owner, SECURITY DEFINER or lock_timeout';
  END IF;
  IF has_function_privilege('anon', 'public.send_ride_receipt_email()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.send_ride_receipt_email()', 'EXECUTE') THEN
    RAISE EXCEPTION '00817: a client can execute send_ride_receipt_email';
  END IF;
  -- Exactly one trigger sends: the deferred one with an argument.
  IF (SELECT count(*) FROM pg_trigger
      WHERE tgfoid = 'public.send_ride_receipt_email()'::regprocedure AND tgnargs > 0) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
       WHERE tgrelid = 'public.rides'::regclass AND tgname = 'trg_send_ride_receipt_at_commit'
         AND tgfoid = 'public.send_ride_receipt_email()'::regprocedure
         AND tgnargs = 1 AND tgconstraint <> 0 AND tgdeferrable AND tginitdeferred AND tgenabled = 'O'
         AND pg_get_triggerdef(oid) LIKE '%AFTER UPDATE OF status ON % DEFERRABLE INITIALLY DEFERRED FOR EACH ROW %'
         AND pg_get_triggerdef(oid) LIKE '%new.status = ''completed''%'
         AND pg_get_triggerdef(oid) LIKE '%old.status IS DISTINCT FROM ''completed''%'
         AND pg_get_triggerdef(oid) LIKE '%new.ride_mode = ''passenger''%') THEN
    RAISE EXCEPTION '00817: trg_send_ride_receipt_at_commit is not the only sender, or not the deferred trigger of this file';
  END IF;
END
$check$;
