-- 00835: the price of a scheduled ride follows the forecast, down by itself and up only with a yes.
--
-- 00834 prices a scheduled ride with the forecast of its hour when it is booked. A forecast changes, and
-- a ride of next week is booked without one. Decided on 2026-12-25: the price can change with it. Design:
-- docs/superpowers/specs/2026-12-24-scheduled-ride-weather-design.md (part B).
--
--   review_scheduled_prices()   job, every 15 minutes. Two looks at each ride that still waits for its
--                               search: a day before and 3 hours before (_scheduled_price_next_look of
--                               00834, which also tells the quote if the price can still move).
--     better forecast           the price goes down at once and the rider is told
--     worse forecast            the price stays and the rider is asked, once per ride. Without an answer,
--                               or with a no, it stays. A ride paid by a company or split with others is
--                               never asked: the amount is not of one person.
--     no forecast, or old       nothing, and it is tried again until 2 hours before
--   answer_scheduled_price_change(change, yes)  the rider's answer, while the search is closed
--   get_my_scheduled_price_changes()            what the app and the web show in the ride
--   admin_scheduled_price_changes(ride)         what support sees
--
-- The price changes only with the weather: the fare without surcharge (and the stops') is what was booked,
-- multiplied again. A better forecast never takes it under the minimum fare, of the vehicle or of the
-- zone, which is what the server demands when booking; so a booking that declared a surcharge it did not have gains nothing.
-- The discounts are worked out again on the new price, with the promotion and the partner place the ride was
-- booked with, also when they are no longer active.
--
-- It is off (scheduled_weather_reprice_enabled) until the apps that show the question are out.
--
-- Patched in place (md5 guard; a later migration keeps their "-- 00835" lines):
--   enforce_ride_update_columns        the rider may not change surge_multiplier; the yes does
--   tg_rides_validate_promo_discount   the promotion and the place above
--   notify_scheduled_ride_riders       no push about the price of a ride that was canceled or has a driver
-- The first two look at app.ride_weather_price, which only _set_ride_weather_price sets, around its writes.
--
-- Needs 00739 (applied in production) and 00834. Rehearsal: supabase/tests/00835/run.sh

SET LOCAL lock_timeout = '5s';

DO $needs$
BEGIN
  IF to_regprocedure('public.get_weather_surge_at(timestamptz)') IS NULL OR to_regprocedure('public._scheduled_price_next_look(timestamptz,timestamptz)') IS NULL OR to_regprocedure('public._ride_search_open(public.rides)') IS NULL
     OR to_regclass('public.scheduled_ride_notices') IS NULL THEN
    RAISE EXCEPTION '00835 needs 00739 (scheduled rides) and 00834 (the weather of their hour)';
  END IF;
END
$needs$;

-- 1. Data. -------------------------------------------------------------------
INSERT INTO public.platform_config (key, value) VALUES ('scheduled_weather_reprice_enabled', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- When the price of a ride was last compared with its forecast.
CREATE TABLE IF NOT EXISTS public.scheduled_price_checks (
  ride_id    uuid PRIMARY KEY REFERENCES public.rides(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS public.scheduled_price_changes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id           uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  status            text NOT NULL CHECK (status IN ('lowered', 'asked', 'accepted', 'declined', 'withdrawn')),
  condition         text,
  multiplier_before numeric NOT NULL,
  multiplier_after  numeric NOT NULL,
  -- What the rider pays, discounts taken off.
  pays_before_cup   integer NOT NULL,
  pays_after_cup    integer NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  answered_at       timestamptz
);
CREATE INDEX IF NOT EXISTS scheduled_price_changes_ride_idx ON public.scheduled_price_changes (ride_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_price_changes_one_question ON public.scheduled_price_changes (ride_id) WHERE status = 'asked';
-- Closed: the functions below read and write them.
ALTER TABLE public.scheduled_price_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_price_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_price_checks, public.scheduled_price_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_price_checks TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scheduled_price_changes TO service_role;

-- The notices go out with those of 00739, retries included.
ALTER TABLE public.scheduled_ride_notices DROP CONSTRAINT IF EXISTS scheduled_ride_notices_kind_check;
ALTER TABLE public.scheduled_ride_notices ADD CONSTRAINT scheduled_ride_notices_kind_check
  CHECK (kind IN ('late', 'canceled', 'price_down', 'price_up'));

-- 2. The rules. --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._scheduled_reprice_on()
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$ SELECT COALESCE((SELECT lower(value #>> '{}') FROM public.platform_config WHERE key = 'scheduled_weather_reprice_enabled'), 'false') = 'true' $function$;

-- Can the price of this ride still change? Not once a driver has it, or may be reading an offer of it
-- (support offers a ride before its search opens).
CREATE OR REPLACE FUNCTION public._scheduled_price_open(p_ride public.rides)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT COALESCE(p_ride.is_scheduled, false) AND p_ride.status = 'searching' AND p_ride.driver_id IS NULL
     AND NOT public._ride_search_open(p_ride) AND COALESCE(p_ride.fare_raise_cup, 0) = 0
     AND NOT EXISTS (SELECT 1 FROM public.ride_offers o WHERE o.ride_id = p_ride.id AND o.status = 'pending' AND o.expires_at > now())
$function$;

-- One person pays it. A dearer price needs the yes of who pays: a company's or a shared one only goes down.
CREATE OR REPLACE FUNCTION public._scheduled_price_one_payer(p_ride public.rides)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p_ride.corporate_account_id IS NULL AND p_ride.payment_method::text IN ('cash', 'tricicoin', 'mixed')
     AND NOT EXISTS (SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride.id)
$function$;

-- What the rider pays for the ride today.
CREATE OR REPLACE FUNCTION public._scheduled_price_pays(p_ride public.rides)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog'
AS $function$ SELECT GREATEST(COALESCE(p_ride.estimated_fare_cup, 0) - COALESCE(p_ride.discount_amount_cup, 0), 0) $function$;

-- 3. The price with another surcharge. ----------------------------------------
-- The caller holds the ride's lock and has checked _scheduled_price_open. Answers what the rider pays then.
CREATE OR REPLACE FUNCTION public._set_ride_weather_price(p_ride_id uuid, p_multiplier numeric)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride   public.rides%ROWTYPE;
  v_snap   public.ride_pricing_snapshots%ROWTYPE;
  v_old    numeric;
  v_booked integer;  -- the fare of the way, without the stops
  v_way    integer;
  v_total  integer;
BEGIN
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id;
  SELECT * INTO v_snap FROM ride_pricing_snapshots WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';
  IF NOT FOUND THEN
    RAISE EXCEPTION '_set_ride_weather_price: ride % has no estimate', p_ride_id;
  END IF;
  v_old    := GREATEST(COALESCE(v_ride.surge_multiplier, 1), 1);
  v_booked := COALESCE(v_snap.pre_waypoints_total, v_snap.total);
  -- The fare without surcharge is a whole number and a surcharge is at least 1, so dividing gives it back.
  v_way    := round(round(v_booked / v_old) * p_multiplier)::integer;
  IF p_multiplier < v_old THEN
    -- The least the server took for this booking: the vehicle's minimum then, or the one of its zone (00725).
    v_way := GREATEST(v_way, LEAST(v_booked, GREATEST(COALESCE(v_snap.zone_min_fare, 0),
               COALESCE(v_snap.min_fare, (SELECT s.min_fare_cup FROM service_type_configs s WHERE s.slug = v_ride.service_type), 0))));
  END IF;
  v_total := v_way + round(round((v_snap.total - v_booked) / v_old) * p_multiplier)::integer;

  PERFORM set_config('app.ride_weather_price', '1', true);
  -- As a vehicle change from support (00628): the discounts are worked out on the new price for anybody.
  PERFORM set_config('app.force_discount_recompute', '1', true);
  -- First the estimate: complete_ride_and_pay charges its total and the discounts are worked out on it.
  UPDATE ride_pricing_snapshots
     SET surge_multiplier = p_multiplier, subtotal = v_total, total = v_total,
         pre_waypoints_total = CASE WHEN pre_waypoints_total IS NOT NULL THEN v_way END,
         commission_amount = round(v_total * commission_rate)::integer
   WHERE id = v_snap.id;
  UPDATE rides
     SET surge_multiplier = p_multiplier, estimated_fare_cup = v_total, estimated_fare_trc = v_total,  -- 1 TRC = 1 CUP
         discount_amount_cup = discount_amount_cup
   WHERE id = p_ride_id
  RETURNING * INTO v_ride;
  PERFORM set_config('app.ride_weather_price', '', true);
  PERFORM set_config('app.force_discount_recompute', '', true);
  RETURN _scheduled_price_pays(v_ride);
END
$function$;

-- What the rider would pay, without changing anything: the change is made and undone, so the discounts are
-- the ones that would be charged.
CREATE OR REPLACE FUNCTION public._ride_weather_price(p_ride_id uuid, p_multiplier numeric)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_pays integer;
BEGIN
  BEGIN
    v_pays := _set_ride_weather_price(p_ride_id, p_multiplier);
    RAISE EXCEPTION USING ERRCODE = 'P0098', MESSAGE = 'undo';
  EXCEPTION WHEN SQLSTATE 'P0098' THEN
    RETURN v_pays;
  END;
END
$function$;

-- 4. The look. ----------------------------------------------------------------
-- The rider's inbox and the push of 00739. A second one of the same kind goes out as a new one.
CREATE OR REPLACE FUNCTION public._scheduled_price_notice(p_ride public.rides, p_kind text, p_before integer, p_after integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_at    timestamp := p_ride.scheduled_at AT TIME ZONE public.cuba_tz(p_ride.scheduled_at);
  v_coin  text := CASE WHEN p_ride.payment_method::text = 'tricicoin' THEN ' TriciCoin' ELSE ' CUP' END;
  v_title text;
  v_body  text;
BEGIN
  -- The date and not "mañana": it stays in the inbox and may be read the next day.
  v_body := 'Tu viaje del ' || (ARRAY['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'])[extract(dow FROM v_at)::integer + 1] || to_char(v_at, ' DD/MM')
            || CASE WHEN extract(hour FROM v_at) IN (1, 13) THEN ' a la ' ELSE ' a las ' END || to_char(v_at, 'FMHH12:MI')
            || CASE WHEN extract(hour FROM v_at) < 12 THEN ' a. m.' ELSE ' p. m.' END;
  IF p_kind = 'price_down' THEN
    v_title := 'Bajó el precio de tu viaje';
    v_body  := v_body || ' ahora cuesta ' || to_char(p_after, 'FM999,999,999') || v_coin || ' porque mejoró el pronóstico del tiempo. Antes costaba '
               || to_char(p_before, 'FM999,999,999') || '.';
  ELSE
    v_title := 'Se espera mal tiempo en tu viaje';
    v_body  := v_body || ' pasaría de ' || to_char(p_before, 'FM999,999,999') || ' a ' || to_char(p_after, 'FM999,999,999') || v_coin
               || '. Dinos en Viajes si lo aceptas; si no respondes, sigue en ' || to_char(p_before, 'FM999,999,999') || '.';
  END IF;
  INSERT INTO scheduled_ride_notices AS n (ride_id, kind, user_id, title, body)
  VALUES (p_ride.id, p_kind, p_ride.customer_id, v_title, v_body)
  ON CONFLICT (ride_id, kind) DO UPDATE
    SET title = EXCLUDED.title, body = EXCLUDED.body, created_at = now(), attempts = 0, request_id = NULL, tried_at = NULL, settled_at = NULL;
  INSERT INTO notifications (user_id, type, title, body, data)
  VALUES (p_ride.customer_id, 'ride', v_title, v_body,
          jsonb_build_object('type', 'ride', 'ride_id', p_ride.id::text, 'event', 'scheduled_' || p_kind));
END
$function$;

-- The question is over, and a push of it that has not gone out yet with it.
CREATE OR REPLACE FUNCTION public._close_scheduled_price_question(p_change_id uuid, p_status text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  UPDATE scheduled_ride_notices n SET settled_at = now()
    FROM scheduled_price_changes c WHERE c.id = p_change_id AND n.ride_id = c.ride_id AND n.kind = 'price_up' AND n.settled_at IS NULL;
  UPDATE scheduled_price_changes SET status = p_status, answered_at = now() WHERE id = p_change_id;
$function$;

-- One ride. Answers what it did.
CREATE OR REPLACE FUNCTION public._review_scheduled_price(p_ride_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ride    public.rides%ROWTYPE;
  v_asked   public.scheduled_price_changes%ROWTYPE;
  v_weather jsonb;
  v_now     numeric;
  v_new     numeric;
  v_pays    integer;
  v_after   integer;
  v_result  text;
BEGIN
  -- The ride first, as accept_ride_v2 and cancel_ride lock it.
  SELECT * INTO v_ride FROM rides WHERE id = p_ride_id FOR UPDATE;
  IF NOT FOUND OR NOT _scheduled_price_open(v_ride) OR v_ride.scheduled_at <= now() + interval '2 hours' THEN
    RETURN 'closed';
  END IF;
  v_weather := get_weather_surge_at(v_ride.scheduled_at);
  IF v_weather ->> 'source' IS DISTINCT FROM 'forecast' THEN
    RETURN 'no_forecast';  -- not marked: the next run tries again
  END IF;
  v_new  := (v_weather ->> 'multiplier')::numeric;
  v_now  := GREATEST(COALESCE(v_ride.surge_multiplier, 1), 1);
  v_pays := _scheduled_price_pays(v_ride);
  SELECT * INTO v_asked FROM scheduled_price_changes WHERE ride_id = p_ride_id AND status = 'asked';

  IF v_new > v_now THEN
    IF NOT _scheduled_price_one_payer(v_ride) THEN
      v_result := 'not_one_payer';
    ELSIF EXISTS (SELECT 1 FROM scheduled_price_changes c WHERE c.ride_id = p_ride_id AND c.status = 'declined') THEN
      v_result := 'declined_before';
    ELSE
      v_after := _ride_weather_price(p_ride_id, v_new);
      IF v_after <= v_pays THEN
        v_result := 'same';
      ELSIF v_asked.multiplier_after = v_new AND v_asked.pays_before_cup = v_pays AND v_asked.pays_after_cup = v_after THEN
        v_result := 'still_asked';
      ELSE
        v_result := 'asked';
      END IF;
    END IF;
  ELSE
    v_result := 'same';
    IF v_new < v_now THEN
      v_after := _ride_weather_price(p_ride_id, v_new);
      IF v_after < v_pays THEN
        PERFORM _set_ride_weather_price(p_ride_id, v_new);
        v_result := 'lowered';
      END IF;
    END IF;
  END IF;

  IF v_result <> 'still_asked' THEN
    PERFORM _close_scheduled_price_question(v_asked.id, 'withdrawn');
  END IF;
  IF v_result IN ('asked', 'lowered') THEN
    INSERT INTO scheduled_price_changes (ride_id, status, condition, multiplier_before, multiplier_after, pays_before_cup, pays_after_cup)
    VALUES (p_ride_id, v_result, v_weather ->> 'condition', v_now, v_new, v_pays, v_after);
    PERFORM _scheduled_price_notice(v_ride, CASE v_result WHEN 'asked' THEN 'price_up' ELSE 'price_down' END, v_pays, v_after);
  END IF;
  INSERT INTO scheduled_price_checks (ride_id, checked_at) VALUES (p_ride_id, now())
  ON CONFLICT (ride_id) DO UPDATE SET checked_at = EXCLUDED.checked_at;
  RETURN v_result;
END
$function$;

CREATE OR REPLACE FUNCTION public.review_scheduled_prices()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET lock_timeout TO '2s'
AS $function$
DECLARE
  v_id     uuid;
  v_result text;
  v_done   integer := 0;
  v_failed integer := 0;
  v_error  text;
  v_detail text;
BEGIN
  IF NOT _scheduled_reprice_on() OR extract(hour FROM now() AT TIME ZONE public.cuba_tz()) NOT BETWEEN 8 AND 21 THEN
    RETURN 0;
  END IF;
  FOR v_id IN
    SELECT r.id FROM rides r LEFT JOIN scheduled_price_checks c ON c.ride_id = r.id
     WHERE r.is_scheduled AND r.status = 'searching' AND NOT COALESCE(r.scheduled_notified, false) AND r.customer_id IS NOT NULL
       AND r.scheduled_at > now() + interval '2 hours' AND r.scheduled_at <= now() + interval '36 hours'
       AND _scheduled_price_next_look(r.scheduled_at, COALESCE(c.checked_at, r.created_at)) <= now()
     ORDER BY r.scheduled_at, r.id LIMIT 200
  LOOP
    -- One ride that fails does not stop the rest.
    BEGIN
      v_result := _review_scheduled_price(v_id);
      v_done := v_done + 1;
      IF v_result IN ('asked', 'lowered') THEN
        PERFORM log_rpc_attempt('review_scheduled_prices', NULL, v_id, v_result, '{}'::jsonb);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
      PERFORM log_rpc_attempt('review_scheduled_prices', NULL, v_id, 'failed',
                              jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM, 'detail', v_detail));
      IF v_detail LIKE 'corporate%' THEN
        -- The company no longer pays for this ride, or allows less per ride than the new price
        -- (tg_rides_validate_corporate): it stays as it was booked.
        INSERT INTO scheduled_price_checks (ride_id, checked_at) VALUES (v_id, now())
        ON CONFLICT (ride_id) DO UPDATE SET checked_at = EXCLUDED.checked_at;
        v_done := v_done + 1;
      ELSE
        v_failed := v_failed + 1;
        v_error := 'ride ' || v_id || ': ' || SQLSTATE || ' ' || SQLERRM;
      END IF;
    END;
  END LOOP;
  -- None worked: the run fails, so check_cron_sql_failures tells.
  IF v_failed > 0 AND v_done = 0 THEN
    RAISE EXCEPTION 'review_scheduled_prices: % failed and none worked, last error: %', v_failed, v_error;
  END IF;
  RETURN v_done;
END
$function$;

-- 5. The answer. ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.answer_scheduled_price_change(p_change_id uuid, p_accept boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_ride   public.rides%ROWTYPE;
  v_change public.scheduled_price_changes%ROWTYPE;
  v_sky    numeric;  -- the surcharge that is expected for that hour; NULL: nobody knows
  v_code   text;
  v_after  integer;
BEGIN
  SELECT r.* INTO v_ride FROM scheduled_price_changes c JOIN rides r ON r.id = c.ride_id
   WHERE c.id = p_change_id AND r.customer_id = v_uid FOR UPDATE OF r;
  IF v_uid IS NULL OR p_accept IS NULL OR NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  SELECT * INTO v_change FROM scheduled_price_changes WHERE id = p_change_id;
  -- The same answer again: the first one arrived and its reply was lost.
  IF v_change.status = (CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END) THEN
    RETURN jsonb_build_object('status', v_change.status, 'pays_cup', _scheduled_price_pays(v_ride));
  END IF;

  IF v_change.status <> 'asked' OR NOT _scheduled_reprice_on() THEN
    v_code := 'question_gone';
  ELSIF NOT _scheduled_price_open(v_ride) THEN
    v_code := 'too_late';
  ELSIF p_accept THEN
    -- Nobody pays for a rain that is no longer expected, nor for others who share the fare since.
    v_sky := (_weather_forecast_at(v_ride.scheduled_at)).multiplier;
    IF v_ride.scheduled_at < now() + interval '2 hours' THEN
      v_sky := GREATEST(v_sky, get_weather_surge());  -- the last two hours are paid with the weather of now
    END IF;
    IF NOT _scheduled_price_one_payer(v_ride) OR v_sky < v_change.multiplier_after
       OR EXISTS (SELECT 1 FROM platform_config c WHERE c.key = 'weather_surge_enabled' AND lower(c.value #>> '{}') = 'false') THEN
      v_code := 'question_gone';
      PERFORM _close_scheduled_price_question(p_change_id, 'withdrawn');
    END IF;
  END IF;
  IF v_code IS NULL AND p_accept THEN
    BEGIN
      v_after := _set_ride_weather_price(v_ride.id, v_change.multiplier_after);
      IF v_after <> v_change.pays_after_cup OR v_change.pays_before_cup <> _scheduled_price_pays(v_ride) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0098', MESSAGE = 'price_changed';  -- a stop added since: not what was read
      END IF;
      -- The rule of the booking (walletCoversFare) and of "Sube tu oferta" (00708).
      IF v_ride.payment_method::text = 'tricicoin' AND NOT EXISTS (
           SELECT 1 FROM wallet_accounts w WHERE w.user_id = v_uid AND w.account_type = 'customer_cash'
              AND w.balance - COALESCE(w.held_balance, 0) >= ceil((SELECT r.estimated_fare_cup FROM rides r WHERE r.id = v_ride.id) * 1.2)) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0098', MESSAGE = 'rider_balance_too_low';
      END IF;
    EXCEPTION WHEN SQLSTATE 'P0098' THEN
      v_code := SQLERRM;
    END;
    IF v_code = 'price_changed' THEN
      -- The question with the amounts of now; the app shows it.
      PERFORM _close_scheduled_price_question(p_change_id, 'withdrawn');
      INSERT INTO scheduled_price_changes (ride_id, status, condition, multiplier_before, multiplier_after, pays_before_cup, pays_after_cup)
      VALUES (v_ride.id, 'asked', v_change.condition, v_change.multiplier_before, v_change.multiplier_after, _scheduled_price_pays(v_ride), v_after);
    END IF;
  END IF;

  IF v_code IS NULL THEN
    v_change.status := CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END;
    PERFORM _close_scheduled_price_question(p_change_id, v_change.status);
  END IF;
  PERFORM log_rpc_attempt('answer_scheduled_price_change', v_uid, v_ride.id, COALESCE(v_code, v_change.status),
                          jsonb_build_object('change_id', p_change_id, 'accept', p_accept));
  IF v_code IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_code);
  END IF;
  RETURN jsonb_build_object('status', v_change.status, 'pays_cup', CASE WHEN p_accept THEN v_change.pays_after_cup ELSE v_change.pays_before_cup END);
END
$function$;

-- 6. What each one reads. --------------------------------------------------------
-- The last change of each ride of the caller that still waits for its search, when it says something.
CREATE OR REPLACE FUNCTION public.get_my_scheduled_price_changes()
RETURNS TABLE (id uuid, ride_id uuid, status text, pays_before_cup integer, pays_after_cup integer, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT c.id, c.ride_id, c.status, c.pays_before_cup, c.pays_after_cup, c.created_at
    FROM rides r
    CROSS JOIN LATERAL (SELECT x.* FROM scheduled_price_changes x WHERE x.ride_id = r.id ORDER BY x.created_at DESC, x.id LIMIT 1) c
   WHERE r.customer_id = auth.uid() AND r.is_scheduled AND r.status = 'searching'
     AND (c.status IN ('lowered', 'accepted') OR (c.status = 'asked' AND _scheduled_reprice_on() AND _scheduled_price_open(r)))
$function$;

CREATE OR REPLACE FUNCTION public.admin_scheduled_price_changes(p_ride_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NOT public.is_ops_staff() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'ride_id' ORDER BY c.created_at) FROM scheduled_price_changes c WHERE c.ride_id = p_ride_id), '[]'::jsonb);
END
$function$;

-- 7. The three patches. ----------------------------------------------------------
DO $patch$
DECLARE
  v_fns  text[] := ARRAY['public.enforce_ride_update_columns()', 'public.tg_rides_validate_promo_discount()', 'public.notify_scheduled_ride_riders()'];
  v_base text[] := ARRAY['4b08ffa8e2df4e03e991cd0f888bb2d6', 'e626d10bcd7dd003d981c59401eedf76', '5bea9cbe662d1c7094ffdd5b3469e364'];
  v_done text[] := ARRAY['c21ab5f29fccfcd0a50db203fc7ebc7b', 'ec42bac6ff5eddac0bf586f2760098e2', '558c7cc76fc2f706ac87bf149a7a1a19'];
  -- What is replaced: the function it is of, the text and the new one.
  v_of   integer[] := ARRAY[1, 2, 2, 2, 2, 3];
  v_olds text[] := ARRAY[
    '    IF NEW.surge_multiplier IS DISTINCT FROM OLD.surge_multiplier' || chr(10),
    '    (SELECT total FROM ride_pricing_snapshots' || chr(10),
    '  SELECT * INTO v_promo FROM promotions WHERE id = NEW.promo_code_id;' || chr(10),
    '    SELECT pp.id, pp.discount_percent' || chr(10),
    '    LIMIT 1;' || chr(10)
      || '' || chr(10)
      || '    IF v_partner_id IS NOT NULL THEN' || chr(10),
    '          OR (n.kind = ''late'' AND NOT EXISTS (SELECT 1 FROM rides r' || chr(10)];
  v_news text[] := ARRAY[
    '    -- 00835: the rider''s yes to the price of the forecast.' || chr(10)
      || '    IF (NEW.surge_multiplier IS DISTINCT FROM OLD.surge_multiplier' || chr(10)
      || '        AND COALESCE(current_setting(''app.ride_weather_price'', true), '''') <> ''1'')' || chr(10),
    '    -- 00835: the discounts are of the way, as when it was booked (00633). The stops have none.' || chr(10)
      || '    (SELECT CASE WHEN COALESCE(current_setting(''app.ride_weather_price'', true), '''') = ''1'' THEN COALESCE(pre_waypoints_total, total) ELSE total END' || chr(10)
      || '       FROM ride_pricing_snapshots' || chr(10),
    '  SELECT * INTO v_promo FROM promotions WHERE id = NEW.promo_code_id;' || chr(10)
      || '  -- 00835: the price of a scheduled ride followed the forecast. Its promotion was claimed when it was' || chr(10)
      || '  -- booked and is not checked again.' || chr(10)
      || '  IF TG_OP = ''UPDATE'' AND v_promo.id IS NOT NULL AND COALESCE(current_setting(''app.ride_weather_price'', true), '''') = ''1'' THEN' || chr(10)
      || '    v_promo.is_active := true;' || chr(10)
      || '    v_promo.valid_from := now();' || chr(10)
      || '    v_promo.valid_until := NULL;' || chr(10)
      || '    v_promo.first_ride_only := false;' || chr(10)
      || '    v_promo.grant_only := false;' || chr(10)
      || '  END IF;' || chr(10),
    '    -- 00835: and it keeps the partner place it was booked with, also when it is no longer active.' || chr(10)
      || '    IF TG_OP = ''UPDATE'' AND COALESCE(current_setting(''app.ride_weather_price'', true), '''') = ''1'' THEN' || chr(10)
      || '      SELECT pp.id, pp.discount_percent INTO v_partner_id, v_partner_pct FROM public.partner_places pp WHERE pp.id = OLD.partner_place_id;' || chr(10)
      || '    END IF;' || chr(10)
      || '    IF v_partner_id IS NULL THEN  -- 00835' || chr(10)
      || '    SELECT pp.id, pp.discount_percent' || chr(10),
    '    LIMIT 1;' || chr(10)
      || '    END IF;  -- 00835' || chr(10)
      || '' || chr(10)
      || '    IF v_partner_id IS NOT NULL THEN' || chr(10),
    '          OR (n.kind IN (''late'', ''price_down'', ''price_up'')  -- 00835: the two of the price' || chr(10)
      || '              AND NOT EXISTS (SELECT 1 FROM rides r' || chr(10)];
  v_md5  text;
  v_def  text;
  i      integer;
  n      integer;
BEGIN
  FOR i IN 1 .. array_length(v_fns, 1) LOOP
    SELECT md5(p.prosrc), pg_get_functiondef(p.oid) INTO v_md5, v_def FROM pg_proc p WHERE p.oid = to_regprocedure(v_fns[i]);
    CONTINUE WHEN v_md5 = v_done[i];
    IF v_md5 IS DISTINCT FROM v_base[i] THEN
      RAISE EXCEPTION '00835: % is not the body this migration was written for (md5 %)', v_fns[i], v_md5;
    END IF;
    FOR n IN 1 .. array_length(v_of, 1) LOOP
      CONTINUE WHEN v_of[n] <> i;
      IF (length(v_def) - length(replace(v_def, v_olds[n], ''))) / length(v_olds[n]) <> 1 THEN
        RAISE EXCEPTION '00835: text % to replace is not exactly once in %', n, v_fns[i];
      END IF;
      v_def := replace(v_def, v_olds[n], v_news[n]);
    END LOOP;
    EXECUTE v_def;
    SELECT md5(p.prosrc) INTO v_md5 FROM pg_proc p WHERE p.oid = to_regprocedure(v_fns[i]);
    IF v_md5 IS DISTINCT FROM v_done[i] THEN
      RAISE EXCEPTION '00835: % was patched to md5 %, expected %', v_fns[i], v_md5, v_done[i];
    END IF;
  END LOOP;
END
$patch$;

-- 8. Who calls what, the job and the checks. ------------------------------------
DO $grants$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['_scheduled_reprice_on()', '_scheduled_price_one_payer(public.rides)', '_close_scheduled_price_question(uuid,text)',
    '_scheduled_price_open(public.rides)', '_scheduled_price_pays(public.rides)', '_set_ride_weather_price(uuid,numeric)', '_ride_weather_price(uuid,numeric)',
    '_scheduled_price_notice(public.rides,text,integer,integer)', '_review_scheduled_price(uuid)', 'review_scheduled_prices()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', v_fn);
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['answer_scheduled_price_change(uuid,boolean)', 'get_my_scheduled_price_changes()', 'admin_scheduled_price_changes(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', v_fn);
  END LOOP;
END
$grants$;

SELECT cron.schedule('review-scheduled-prices', '4,19,34,49 * * * *', 'SELECT public.review_scheduled_prices();');

DO $check$
DECLARE
  v_fn text;
  v_t  text;
BEGIN
  FOR v_fn IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('_scheduled_reprice_on', '_scheduled_price_look_at', '_scheduled_price_next_look', '_scheduled_price_one_payer', '_close_scheduled_price_question', '_scheduled_price_open', '_scheduled_price_pays',
                      '_set_ride_weather_price', '_ride_weather_price', '_scheduled_price_notice', '_review_scheduled_price', 'review_scheduled_prices',
                      'answer_scheduled_price_change', 'get_my_scheduled_price_changes', 'admin_scheduled_price_changes') LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR (has_function_privilege('authenticated', v_fn, 'EXECUTE') AND v_fn !~ '(answer_scheduled_price_change|get_my_scheduled_price_changes|admin_scheduled_price_changes)') THEN
      RAISE EXCEPTION '00835: a client can execute %', v_fn;
    END IF;
  END LOOP;
  FOREACH v_t IN ARRAY ARRAY['public.scheduled_price_checks', 'public.scheduled_price_changes'] LOOP
    IF has_table_privilege('anon', v_t, 'SELECT, INSERT, UPDATE, DELETE') OR has_table_privilege('authenticated', v_t, 'SELECT, INSERT, UPDATE, DELETE')
       OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_t::regclass) THEN
      RAISE EXCEPTION '00835: % has to be closed to clients', v_t;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'review-scheduled-prices') <> 1 THEN
    RAISE EXCEPTION '00835: the job is not there once';
  END IF;
END
$check$;

RESET lock_timeout;
