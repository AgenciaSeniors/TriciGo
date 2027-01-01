-- ============================================================
-- 00873 (TG-447, slice S13a of TG-5) — a parcel of a business that was picked up and not delivered
--
-- WHY
--   After pickup a shipment of the pilot has two ways out: it is delivered, or somebody cancels it. Canceling pays
--   nobody and leaves the parcel in the vehicle, and with nobody at the door it is the only button that works
--   (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P1-7). The driver's app already knows what to ask for:
--   docs/superpowers/specs/2026-12-25-tg5-undelivered-parcel-contract.md, with Eduardo's answers of 28 December
--   (TG-5, comment 15444).
--
-- WHAT, only for a shipment of the pilot (a ride with a row in business_holds)
--   1. business_parcels: where the parcel is when something went wrong, one row per shipment, and
--      business_parcel_events, what happened and who did it.
--   2. Four functions for the driver (the contract's), and the ones the shop and the panel need: read, quote and
--      authorize the return, write instructions, keep the parcel, take it into custody.
--   3. The return is a second ride with its own price, its own reserve and its own charge. Authorizing it
--      (business_returns) reserves the money; the job run-business-parcels, which has no session, ends the first ride
--      charged in full and puts the second one on the same driver, in one transaction.
--   4. What the business has not paid. business_extras (00849) is what TriciGo put: the waits at the shop, and now the
--      part of a return its balance did not cover. Both share one limit per company, 5,000 CUP, that only a super admin
--      changes. A return that does not fit is not authorized. At the limit no new shipment is booked until the whole
--      debt is paid with pay_business_pending(): a top-up, a part of it or a higher limit does not open it, and nothing
--      charges it by itself. business_order_blocks remembers it, whatever took the business there: a charge, a return
--      that was authorized or a lower limit. The wait for an absent recipient costs nothing.
--   5. After pickup nobody cancels: cancel_ride and admin_cancel_ride say so, and a trigger holds every other door.
--   6. Nobody reads "delivered" about a parcel that was not: the push, the SMS, the receipt and the recipient's link.
--
--   7. The trail of a parcel is kept a year after it ended (prune-business-parcel-events).
--
--   Lock order: the ride, its row of business_parcels, its return, the business's row of the pilot, its accounts by
--   ascending id (00847), its extras and its block. What the business may still owe is read with its available account locked, so two
--   shops of one company, a booking and a payment line up there. The job waits half a second at most, and never for an
--   account.
--
-- The screens of the shop and of the panel are other slices. Nobody is in the pilot: applying this changes nothing for
-- any ride of today. Needs 00844, 00849, 00870 and 00872. Rehearsal: supabase/tests/00873/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

DO $needs$
BEGIN
  IF to_regprocedure('public._business_access(uuid)') IS NULL OR to_regprocedure('public._ride_contact(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION '00873: apply 00872 first';
  END IF;
  IF to_regprocedure('public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz)') IS NULL THEN
    RAISE EXCEPTION '00873: apply 00870 first';
  END IF;
END
$needs$;

-- 1. Where the parcel is. ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_parcels (
  ride_id              uuid PRIMARY KEY REFERENCES public.rides(id),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  state                text NOT NULL CHECK (state IN ('at_door', 'waiting', 'support', 'held',
                                                      'delivered', 'return_authorized', 'returned', 'in_custody')),
  state_since          timestamptz NOT NULL DEFAULT now(),
  at_door_at           timestamptz,
  reported_at          timestamptz,
  reason               text CHECK (reason IN ('nobody_there', 'refused', 'cannot_continue', 'staff')),
  note                 text,
  report_distance_m    integer,
  instructions         text,
  failed_contacts      integer NOT NULL DEFAULT 0
);
COMMENT ON TABLE public.business_parcels IS
  '00873: a shipment of a pilot business that had a problem after pickup. No row: the ride says it all. Written only by the functions of 00873.';
COMMENT ON COLUMN public.business_parcels.report_distance_m IS
  'How far from the destination the driver was when reporting. NULL: the phone did not say.';
COMMENT ON COLUMN public.business_parcels.failed_contacts IS
  'The calls nobody answered. The shop reads it after prune_business_parcel_events() took the calls themselves.';
CREATE INDEX IF NOT EXISTS business_parcels_open_idx ON public.business_parcels (state, reported_at)
  WHERE state IN ('at_door', 'waiting', 'support', 'held');

-- No key to users on actor_id: this trail stays when somebody deletes the account.
CREATE TABLE IF NOT EXISTS public.business_parcel_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id    uuid NOT NULL REFERENCES public.rides(id),
  event      text NOT NULL,
  actor_id   uuid,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.business_parcel_events IS
  '00873: what happened to an undelivered parcel, and who did it. The id of a failed_contact is the one the driver''s app made, so the same call counts once. Kept a year after the parcel ended: prune_business_parcel_events().';
CREATE INDEX IF NOT EXISTS business_parcel_events_ride_idx ON public.business_parcel_events (ride_id, created_at);

CREATE TABLE IF NOT EXISTS public.business_returns (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id              uuid NOT NULL REFERENCES public.rides(id),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  status               text NOT NULL DEFAULT 'authorized' CHECK (status IN ('authorized', 'moved', 'failed')),
  basis                text NOT NULL CHECK (basis IN ('shop', 'shop_told_support', 'no_answer', 'support')),
  reason               text,
  fare_cup             integer NOT NULL CHECK (fare_cup > 0),
  surge_multiplier     numeric NOT NULL,
  covered_cup          integer NOT NULL,
  anchor_usd_cents     numeric NOT NULL CHECK (anchor_usd_cents >= 0),
  unbacked_cup         integer NOT NULL CHECK (unbacked_cup >= 0),
  authorized_by        uuid NOT NULL,
  authorized_at        timestamptz NOT NULL DEFAULT now(),
  return_ride_id       uuid UNIQUE REFERENCES public.rides(id),
  failure              text,
  closed_at            timestamptz,
  CHECK (covered_cup BETWEEN 0 AND fare_cup),
  CHECK ((status = 'moved') = (return_ride_id IS NOT NULL)),
  CHECK ((status = 'authorized') = (closed_at IS NULL))
);
COMMENT ON TABLE public.business_returns IS
  '00873: the yes to bring a parcel back. covered_cup is already in the reserved account; the rest of fare_cup is what the business will owe. Written only by the functions of 00873.';
-- One return per shipment. One that could not be made leaves room for another yes.
CREATE UNIQUE INDEX IF NOT EXISTS business_returns_live_key ON public.business_returns (ride_id) WHERE status <> 'failed';
CREATE INDEX IF NOT EXISTS business_returns_account_idx ON public.business_returns (corporate_account_id) WHERE status = 'authorized';

CREATE TABLE IF NOT EXISTS public.business_pending_payments (
  corporate_account_id  uuid NOT NULL REFERENCES public.corporate_accounts(id),
  request_key           uuid NOT NULL,
  amount_cup            integer NOT NULL CHECK (amount_cup > 0),
  lines                 jsonb NOT NULL,
  ledger_transaction_id uuid NOT NULL UNIQUE REFERENCES public.ledger_transactions(id),
  paid_by               uuid NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (corporate_account_id, request_key)
);
COMMENT ON TABLE public.business_pending_payments IS
  '00873: what a business paid of business_extras, and how much of each one. Written only by pay_business_pending().';

CREATE TABLE IF NOT EXISTS public.business_order_blocks (
  corporate_account_id uuid PRIMARY KEY REFERENCES public.corporate_accounts(id),
  since                timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.business_order_blocks IS
  '00873: a business that reached its limit and has not paid its whole debt since: nobody books for it. Written only by _business_block(), with the available account of the business locked. Apart from business_pilot_accounts because that row is locked before the accounts.';

ALTER TABLE public.business_parcels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_parcel_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_pending_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_order_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_parcels FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.business_parcel_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.business_returns FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.business_pending_payments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.business_order_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_parcels TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_parcel_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_returns TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_pending_payments TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_order_blocks TO service_role;

-- 2. What the business owes, and its limit. ------------------------------------------------------
ALTER TABLE public.business_pilot_accounts ADD COLUMN IF NOT EXISTS pending_limit_cup integer NOT NULL DEFAULT 5000;
ALTER TABLE public.business_extras ADD COLUMN IF NOT EXISTS paid_cup integer NOT NULL DEFAULT 0;
ALTER TABLE public.business_pilot_accounts DROP CONSTRAINT IF EXISTS business_pilot_accounts_pending_limit;
ALTER TABLE public.business_pilot_accounts ADD CONSTRAINT business_pilot_accounts_pending_limit CHECK (pending_limit_cup BETWEEN 0 AND 1000000);
ALTER TABLE public.business_extras DROP CONSTRAINT IF EXISTS business_extras_paid;
ALTER TABLE public.business_extras ADD CONSTRAINT business_extras_paid CHECK (paid_cup BETWEEN 0 AND amount_cup);
COMMENT ON COLUMN public.business_pilot_accounts.pending_limit_cup IS
  '00873: how much the business may have unpaid, waits and returns together. Written only by admin_set_business_pending_limit().';
COMMENT ON TABLE public.business_extras IS
  '00849: what a shipment cost over its reserve: a wait at the shop or, for a return (00873), what the balance did not cover. TriciGo already paid it to the driver. Written by _business_settle() and pay_business_pending().';
-- A return that nothing covers has a reserve of zero: the row is what makes it a shipment of the pilot.
ALTER TABLE public.business_holds
  DROP CONSTRAINT IF EXISTS business_holds_amount_cup_check,
  DROP CONSTRAINT IF EXISTS business_holds_captured;
ALTER TABLE public.business_holds
  ADD CONSTRAINT business_holds_amount_cup_check CHECK (amount_cup >= 0),
  ADD CONSTRAINT business_holds_captured CHECK ((status = 'captured') = (captured_cup IS NOT NULL) AND captured_cup BETWEEN 0 AND amount_cup);

-- owed: unpaid today. committed: what is not charged yet and its reserve does not cover: a return that was authorized, and the
-- wait of a driver at the shop, also the one that is running, up to now. It starts where the charge starts it (00740), and
-- without an arrival, or on its way without a pickup, it is 0 as in the charge. blocked: nobody books, because both together are at the limit or were there and the debt is not paid.
CREATE OR REPLACE FUNCTION public._business_pending(
  p_account_id uuid, OUT owed_cup integer, OUT committed_cup integer, OUT limit_cup integer, OUT blocked boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  SELECT COALESCE(sum(x.amount_cup - x.paid_cup), 0) INTO owed_cup FROM public.business_extras x WHERE x.corporate_account_id = p_account_id;
  SELECT (SELECT COALESCE(sum(GREATEST(COALESCE(r.final_fare_cup, r.estimated_fare_cup + w.charge) - h.amount_cup, 0)), 0)
            FROM public.business_holds h
            JOIN public.rides r ON r.id = h.ride_id
            CROSS JOIN LATERAL public._wait_charge_for(r.service_type, public._ride_wait_starts_at(r),
              CASE WHEN r.status = 'arrived_at_pickup' THEN COALESCE(r.pickup_at, now()) ELSE r.pickup_at END) w
           WHERE h.corporate_account_id = p_account_id AND h.status = 'active'
             -- _business_settle() writes the charge before it closes the reserve: once.
             AND NOT EXISTS (SELECT 1 FROM public.business_extras x WHERE x.ride_id = h.ride_id))
       + (SELECT COALESCE(sum(t.fare_cup - t.covered_cup), 0) FROM public.business_returns t
           WHERE t.corporate_account_id = p_account_id AND t.status = 'authorized') INTO committed_cup;
  limit_cup := COALESCE((SELECT b.pending_limit_cup FROM public.business_pilot_accounts b WHERE b.corporate_account_id = p_account_id), 0);
  blocked := owed_cup + committed_cup >= limit_cup
    OR (owed_cup + committed_cup > 0 AND EXISTS (SELECT 1 FROM public.business_order_blocks k WHERE k.corporate_account_id = p_account_id));
END;
$function$;

-- Remembers that the business reached its limit, and forgets it when nothing is left to pay. Whoever changes what it owes, what
-- it will owe or its limit calls this with its available account locked: after something that adds, and before and after
-- something that takes away, because a wait fills the limit by itself. p_paid: the debt was just paid. Then what is only
-- committed does not keep it closed, unless it reaches the limit alone.
CREATE OR REPLACE FUNCTION public._business_block(p_account_id uuid, p_paid boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_due record;
BEGIN
  SELECT d.owed_cup AS owed, d.owed_cup + d.committed_cup AS total, d.limit_cup AS most INTO v_due FROM public._business_pending(p_account_id) d;
  IF v_due.total = 0 OR (p_paid AND v_due.owed = 0 AND v_due.total < v_due.most) THEN
    DELETE FROM public.business_order_blocks k WHERE k.corporate_account_id = p_account_id;
  ELSIF v_due.total >= v_due.most THEN
    INSERT INTO public.business_order_blocks (corporate_account_id) VALUES (p_account_id) ON CONFLICT (corporate_account_id) DO NOTHING;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_business_extras_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM public._business_block(NEW.corporate_account_id);  -- _business_settle() has the accounts locked
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE TRIGGER business_extras_limit
  AFTER INSERT ON public.business_extras
  FOR EACH ROW EXECUTE FUNCTION public.tg_business_extras_limit();

-- The driver leaves the shop: with the parcel, or because somebody canceled or another driver has to come. What the wait had
-- filled is remembered either way, if the business owes something. Somebody may have the account: then it is remembered without
-- the lock, because a cancellation does not fail for it, and the worst is a row that a payment made meanwhile did not see.
-- zz_: after the reserve went back (00847), and with its rule, only the first lock of a transaction waits.
CREATE OR REPLACE FUNCTION public.tg_rides_business_wait_over()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  v_wallet uuid;
BEGIN
  IF public._business_ride(NEW.id) THEN
    BEGIN
      v_wallet := public._business_wallet(NEW.corporate_account_id, 'corporate_cash');
      IF current_setting('app.business_hold_tried', true) = '1' THEN
        PERFORM 1 FROM public.wallet_accounts w WHERE w.id = v_wallet FOR UPDATE NOWAIT;
      ELSE
        PERFORM 1 FROM public.wallet_accounts w WHERE w.id = v_wallet FOR UPDATE;
      END IF;
      PERFORM public._business_block(NEW.corporate_account_id);
    EXCEPTION WHEN lock_not_available THEN
      PERFORM set_config('app.business_hold_tried', '1', true);
    END;
    IF NEW.status NOT IN ('in_progress', 'arrived_at_destination', 'completed', 'disputed') THEN
      INSERT INTO public.business_order_blocks (corporate_account_id)
      SELECT NEW.corporate_account_id
        FROM public._business_pending(NEW.corporate_account_id) d, public._wait_charge_for(OLD.service_type, public._ride_wait_starts_at(OLD), now()) w
       WHERE d.owed_cup + d.committed_cup > 0 AND d.owed_cup + d.committed_cup + w.charge >= d.limit_cup
      ON CONFLICT (corporate_account_id) DO NOTHING;
    END IF;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  PERFORM public.log_rpc_attempt('business_wait_over', auth.uid(), NEW.id, 'failed', jsonb_build_object('sqlstate', SQLSTATE, 'error', left(SQLERRM, 300)));
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE TRIGGER zz_rides_business_wait_over
  AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (OLD.status = 'arrived_at_pickup' AND NEW.status IS DISTINCT FROM OLD.status AND OLD.corporate_account_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_rides_business_wait_over();

-- 3. What everybody is told. ---------------------------------------------------------------------
-- How a ride of a business ended, when it did not deliver. NULL: nothing special to say.
CREATE OR REPLACE FUNCTION public._business_parcel_news(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN p.state IN ('return_authorized', 'returned') AND t.id IS NULL THEN jsonb_build_object(
      'title', 'Tu envío no se pudo entregar', 'body', 'El conductor lleva el paquete de vuelta al local.')
    WHEN p.state = 'in_custody' THEN jsonb_build_object(
      'title', 'Tu envío no se pudo entregar', 'body', 'TriciGo tiene el paquete. Escríbele a soporte para recuperarlo.')
    WHEN t.id IS NOT NULL THEN jsonb_build_object(
      'title', 'Paquete devuelto', 'body', 'El conductor entregó el paquete en el local.')
  END
  FROM (SELECT p_ride_id AS id) r
  LEFT JOIN public.business_parcels p ON p.ride_id = r.id
  LEFT JOIN public.business_returns t ON t.return_ride_id = r.id;
$function$;

-- The admins of the business, and who answers for the shipment today: who asked for it, or follows it since they left.
CREATE OR REPLACE FUNCTION public._business_parcel_tell_shop(p_ride public.rides, p_title text, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid;
BEGIN
  FOR v_user IN SELECT e.user_id FROM public.corporate_employees e
                 WHERE e.corporate_account_id = p_ride.corporate_account_id AND e.is_active
                   AND (e.role = 'admin' OR e.user_id = public._ride_contact(p_ride.id, p_ride.customer_id))
                 ORDER BY e.user_id LIMIT 20 LOOP
    PERFORM public._support_ride_push('business_parcel', p_ride.id, v_user, p_title, p_body, 'system', '{"event": "business_parcel"}'::jsonb);
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public._business_parcel_tell_team(p_ride_id uuid, p_why text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM public._support_send('support-parcel-alert',
    (SELECT array_agg(u.id) FROM public.users u WHERE u.role IN ('admin', 'super_admin', 'operator') AND u.is_active),
    'Paquete sin entregar · ' || left(COALESCE(NULLIF(btrim(r.dropoff_address), ''), 'sin dirección'), 50),
    p_why || ' · Envío ' || left(r.id::text, 8), 'support_parcel', r.id)
  FROM public.rides r WHERE r.id = p_ride_id;
END;
$function$;

-- 4. The driver. ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._driver_parcel(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'ride_id', r.id,
    'kind', CASE WHEN EXISTS (SELECT 1 FROM public.business_returns t WHERE t.return_ride_id = r.id) THEN 'return' ELSE 'delivery' END,
    'state', CASE WHEN r.status IN ('in_progress', 'arrived_at_destination') THEN COALESCE(p.state, 'on_board') ELSE 'to_pickup' END,
    -- Seconds and not an hour: the clock of many phones in Cuba is wrong.
    'wait_left_s', CASE p.state
      WHEN 'at_door' THEN GREATEST(0, ceil(extract(epoch FROM p.at_door_at + interval '5 minutes' - now())))::integer
      WHEN 'waiting' THEN GREATEST(0, ceil(extract(epoch FROM p.reported_at + interval '30 minutes' - now())))::integer END,
    'failed_contacts', COALESCE(p.failed_contacts, 0),
    'contacts_needed', 2,
    'instructions', p.instructions,
    'driver_share_cup', (SELECT s.total - s.commission_amount FROM public.ride_pricing_snapshots s
                          WHERE s.ride_id = r.id AND s.snapshot_type = 'estimate' LIMIT 1))
  FROM public.rides r
  JOIN public.business_holds h ON h.ride_id = r.id
  LEFT JOIN public.business_parcels p ON p.ride_id = r.id
  WHERE r.id = p_ride_id AND r.status NOT IN ('completed', 'canceled', 'disputed');
$function$;

CREATE OR REPLACE FUNCTION public.get_driver_parcel(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT public._driver_parcel(r.id) FROM public.rides r
  JOIN public.driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = p_ride_id AND dp.user_id = auth.uid();
$function$;

-- The ride, locked, for the driver who has it.
CREATE OR REPLACE FUNCTION public._driver_parcel_ride(p_ride_id uuid)
 RETURNS public.rides
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride public.rides;
BEGIN
  IF EXISTS (SELECT 1 FROM public.rides r JOIN public.driver_profiles dp ON dp.id = r.driver_id JOIN public.business_holds h ON h.ride_id = r.id
              WHERE r.id = p_ride_id AND dp.user_id = auth.uid()) THEN
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
  END IF;
  IF v_ride.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id AND dp.user_id = auth.uid()) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Este envío no es tuyo.', DETAIL = 'parcel_not_yours';
  END IF;
  RETURN v_ride;
END;
$function$;

-- Is the ride still going, without the recipient's code and without a return already authorized?
CREATE OR REPLACE FUNCTION public._business_parcel_open(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT p_ride.status IN ('in_progress', 'arrived_at_destination')
    AND NOT EXISTS (SELECT 1 FROM public.delivery_details d WHERE d.ride_id = p_ride.id AND d.delivery_otp_validated_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.business_returns t WHERE t.ride_id = p_ride.id AND t.status <> 'failed');
$function$;

CREATE OR REPLACE FUNCTION public._parcel_refuse_changed()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Este envío cambió. Míralo otra vez.', DETAIL = 'parcel_changed';
END;
$function$;

-- Metres to the destination, or NULL when only the trail of this driver says so. Refuses anywhere else. The rules of
-- update_ride_status_v2 (00692): 100 m, and the points of this driver since pickup.
CREATE OR REPLACE FUNCTION public._driver_parcel_near(p_ride public.rides, p_lat double precision, p_lng double precision)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_distance double precision := ST_Distance(ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography, p_ride.dropoff_location::geography);
BEGIN
  IF v_distance <= 100 THEN
    RETURN round(v_distance)::integer;
  ELSIF EXISTS (SELECT 1 FROM public.ride_location_events le
                 WHERE le.ride_id = p_ride.id AND le.driver_id = p_ride.driver_id
                   AND le.recorded_at >= COALESCE(p_ride.pickup_at, p_ride.accepted_at, p_ride.created_at)
                   AND ST_Distance(le.location::geography, p_ride.dropoff_location::geography) <= 100) THEN
    RETURN NULL;
  ELSIF v_distance IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No pudimos leer tu GPS. Activa la ubicación e inténtalo de nuevo.', DETAIL = 'parcel_no_position';
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'P0001',
    MESSAGE = format('Estás a %s m del destino. Acércate para avisar.', round(v_distance)), DETAIL = 'parcel_too_far';
END;
$function$;

CREATE OR REPLACE FUNCTION public.driver_start_absence(p_ride_id uuid, p_lat double precision, p_lng double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride     public.rides := public._driver_parcel_ride(p_ride_id);
  v_state    text;
  v_distance integer;
BEGIN
  SELECT p.state INTO v_state FROM public.business_parcels p WHERE p.ride_id = p_ride_id FOR UPDATE;
  IF v_state = 'at_door' THEN
    RETURN public._driver_parcel(p_ride_id);
  ELSIF v_state IS NOT NULL OR NOT public._business_parcel_open(v_ride) THEN
    PERFORM public._parcel_refuse_changed();
  END IF;
  v_distance := public._driver_parcel_near(v_ride, p_lat, p_lng);
  INSERT INTO public.business_parcels (ride_id, corporate_account_id, state, at_door_at)
  VALUES (p_ride_id, v_ride.corporate_account_id, 'at_door', now());
  INSERT INTO public.business_parcel_events (ride_id, event, actor_id, data)
  VALUES (p_ride_id, 'at_door', auth.uid(), jsonb_build_object('distance_m', v_distance));
  RETURN public._driver_parcel(p_ride_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.driver_log_failed_contact(p_ride_id uuid, p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride  public.rides := public._driver_parcel_ride(p_ride_id);
  v_state text;
BEGIN
  SELECT p.state INTO v_state FROM public.business_parcels p WHERE p.ride_id = p_ride_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.business_parcel_events e WHERE e.id = p_attempt_id AND e.ride_id = p_ride_id) THEN
    IF p_attempt_id IS NULL OR v_state IS DISTINCT FROM 'at_door' OR NOT public._business_parcel_open(v_ride) THEN
      PERFORM public._parcel_refuse_changed();
    END IF;
    INSERT INTO public.business_parcel_events (id, ride_id, event, actor_id)
    VALUES (p_attempt_id, p_ride_id, 'failed_contact', auth.uid()) ON CONFLICT (id) DO NOTHING;
    IF FOUND THEN
      UPDATE public.business_parcels SET failed_contacts = failed_contacts + 1 WHERE ride_id = p_ride_id;
    END IF;
  END IF;
  RETURN public._driver_parcel(p_ride_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.driver_report_parcel(
  p_ride_id uuid, p_reason text, p_note text, p_lat double precision, p_lng double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_ride     public.rides := public._driver_parcel_ride(p_ride_id);
  v_parcel   public.business_parcels;
  v_note     text := NULLIF(btrim(p_note), '');
  v_to       text;
  v_distance integer;
  v_why      text;
BEGIN
  SELECT * INTO v_parcel FROM public.business_parcels p WHERE p.ride_id = p_ride_id FOR UPDATE;
  -- A return has nowhere else to go back to: support decides.
  v_to := CASE WHEN p_reason = 'cannot_continue' OR EXISTS (SELECT 1 FROM public.business_returns t WHERE t.return_ride_id = p_ride_id)
               THEN 'support' ELSE 'waiting' END;
  IF v_parcel.reason = p_reason AND v_parcel.state IN (v_to, 'support') THEN
    RETURN public._driver_parcel(p_ride_id);  -- sent again, maybe after the half hour
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('nobody_there', 'refused', 'cannot_continue') OR NOT public._business_parcel_open(v_ride)
     OR (CASE p_reason WHEN 'nobody_there' THEN v_parcel.state IS DISTINCT FROM 'at_door'
                       WHEN 'refused' THEN COALESCE(v_parcel.state, 'at_door') <> 'at_door'
                       ELSE COALESCE(v_parcel.state, 'at_door') NOT IN ('at_door', 'waiting') END) THEN
    PERFORM public._parcel_refuse_changed();
  END IF;
  IF length(v_note) > 500 OR (p_reason = 'cannot_continue' AND COALESCE(length(v_note), 0) < 3) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Cuéntale a soporte qué pasó, en 3 a 500 letras.', DETAIL = 'parcel_note_required';
  END IF;

  v_distance := round(ST_Distance(ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography, v_ride.dropoff_location::geography))::integer;
  IF p_reason = 'refused' THEN
    v_distance := public._driver_parcel_near(v_ride, p_lat, p_lng);
  ELSIF p_reason = 'nobody_there' THEN
    IF v_distance > 100 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = format('Estás a %s m del destino. Acércate para avisar.', v_distance), DETAIL = 'parcel_too_far';
    ELSIF v_parcel.at_door_at > now() - interval '5 minutes' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Espera cinco minutos en la puerta antes de avisar.', DETAIL = 'parcel_wait_not_over';
    ELSIF v_parcel.failed_contacts < 2 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Llama dos veces a quien recibe antes de avisar.', DETAIL = 'parcel_contacts_missing';
    END IF;
  END IF;

  INSERT INTO public.business_parcels (ride_id, corporate_account_id, state, reported_at, reason, note, report_distance_m)
  VALUES (p_ride_id, v_ride.corporate_account_id, v_to, now(), p_reason, v_note, v_distance)
  ON CONFLICT (ride_id) DO UPDATE SET state = EXCLUDED.state, state_since = now(), reported_at = now(),
    reason = EXCLUDED.reason, note = EXCLUDED.note, report_distance_m = EXCLUDED.report_distance_m;
  INSERT INTO public.business_parcel_events (ride_id, event, actor_id, data)
  VALUES (p_ride_id, 'reported', auth.uid(), jsonb_build_object('reason', p_reason, 'note', v_note, 'distance_m', v_distance, 'state', v_to));

  v_why := CASE p_reason WHEN 'nobody_there' THEN 'Nadie recibe el paquete.' WHEN 'refused' THEN 'No quisieron recibir el paquete.'
                         ELSE 'El conductor no puede seguir.' END;
  IF v_to = 'support' THEN
    PERFORM public._business_parcel_tell_team(p_ride_id, v_why);
    PERFORM public._business_parcel_tell_shop(v_ride, 'Tu envío tiene un problema', v_why || ' Soporte lo está viendo.');
  ELSE
    PERFORM public._business_parcel_tell_shop(v_ride, 'Tu envío no se pudo entregar',
      v_why || ' Decide si vuelve al local. Si no respondes en 30 minutos, decide soporte y el negocio paga la vuelta.');
  END IF;
  RETURN public._driver_parcel(p_ride_id);
END;
$function$;

-- 5. The return: its price, and the yes. ----------------------------------------------------------
-- The way back measures what the way out measured, at the rates of now. missing_cup: what the balance has to grow, or the
-- limit, for the return to fit.
CREATE OR REPLACE FUNCTION public._business_return_terms(
  p_ride public.rides, OUT fare_cup integer, OUT surge_multiplier numeric, OUT available_cup integer, OUT covered_cup integer,
  OUT uncovered_cup integer, OUT owed_cup integer, OUT committed_cup integer, OUT limit_cup integer, OUT missing_cup integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  -- The way back is picked up where the parcel was going (_business_return_move): the weather is the one of there.
  SELECT f.fare_cup, f.surge_multiplier INTO fare_cup, surge_multiplier
  FROM public._business_quote_fare(p_ride.service_type, p_ride.estimated_distance_m, p_ride.estimated_duration_s,
                                   ST_Y(p_ride.dropoff_location::geometry), ST_X(p_ride.dropoff_location::geometry)) f;
  IF fare_cup IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo no está disponible para envíos ahora.', DETAIL = 'service_not_available';
  END IF;
  SELECT COALESCE(sum(w.balance), 0) INTO available_cup FROM public.wallet_accounts w
   WHERE w.corporate_account_id = p_ride.corporate_account_id AND w.account_type = 'corporate_cash';
  covered_cup := LEAST(available_cup, fare_cup);
  uncovered_cup := fare_cup - covered_cup;
  SELECT d.owed_cup, d.committed_cup, d.limit_cup INTO owed_cup, committed_cup, limit_cup
  FROM public._business_pending(p_ride.corporate_account_id) d;
  missing_cup := GREATEST(uncovered_cup - GREATEST(limit_cup - owed_cup - committed_cup, 0), 0);
END;
$function$;

-- What the shop and the team read. Who asked for the shipment reads it without money, while they work there.
CREATE OR REPLACE FUNCTION public.get_business_parcel(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride   public.rides;
  v_staff  boolean := public.is_ops_staff();
  v_access text := public._business_access(p_ride_id);  -- admin, staff (who asked for it or follows it now) or NULL
BEGIN
  SELECT r.* INTO v_ride FROM public.rides r JOIN public.business_holds h ON h.ride_id = r.id WHERE r.id = p_ride_id;
  IF v_ride.id IS NULL OR NOT (v_staff OR v_access IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  RETURN (SELECT jsonb_build_object(
      'ride_id', v_ride.id,
      'kind', CASE WHEN back.id IS NULL THEN 'delivery' ELSE 'return' END,
      'outbound_ride_id', back.ride_id,
      'state', CASE WHEN v_ride.status IN ('completed', 'disputed') THEN COALESCE(p.state, CASE WHEN back.id IS NULL THEN 'delivered' ELSE 'returned' END)
                    WHEN v_ride.status = 'canceled' THEN 'canceled'
                    WHEN v_ride.status IN ('in_progress', 'arrived_at_destination') THEN COALESCE(p.state, 'on_board') ELSE 'to_pickup' END,
      'reason', p.reason, 'note', p.note, 'instructions', p.instructions, 'reported_at', p.reported_at, 'state_since', p.state_since,
      'wait_left_s', CASE WHEN p.state = 'waiting'
        THEN GREATEST(0, ceil(extract(epoch FROM p.reported_at + interval '30 minutes' - now())))::integer END,
      'failed_contacts', COALESCE(p.failed_contacts, 0))
    || CASE WHEN t.id IS NULL THEN jsonb_build_object('return', NULL) ELSE jsonb_build_object('return', jsonb_build_object(
      'status', t.status, 'basis', t.basis, 'authorized_at', t.authorized_at, 'ride_id', t.return_ride_id,
      'failure', CASE WHEN v_staff THEN t.failure END,
      'fare_cup', CASE WHEN v_staff OR v_access = 'admin' THEN t.fare_cup END,
      'covered_cup', CASE WHEN v_staff OR v_access = 'admin' THEN t.covered_cup END,
      -- The shop gives it to the driver, while the parcel is on its way. The team reads it with the shipment, as with any delivery.
      'code', CASE WHEN v_access IS NOT NULL AND p.state = 'return_authorized' THEN (SELECT d.delivery_otp FROM public.delivery_details d WHERE d.ride_id = t.return_ride_id) END)) END
    FROM (SELECT 1) one
    LEFT JOIN public.business_parcels p ON p.ride_id = v_ride.id
    LEFT JOIN public.business_returns back ON back.return_ride_id = v_ride.id
    LEFT JOIN LATERAL (SELECT * FROM public.business_returns x WHERE x.ride_id = v_ride.id ORDER BY x.authorized_at DESC, x.id LIMIT 1) t ON true);
END;
$function$;

-- The ones of a list that had a problem, or are a return: a shipment without a row here goes as any other. Who may read each
-- one, and its state, are the ones of get_business_parcel. No money, no notes and no code.
CREATE OR REPLACE FUNCTION public.get_business_parcel_states(p_ride_ids uuid[])
 RETURNS TABLE (ride_id uuid, kind text, state text, outbound_ride_id uuid, return_ride_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF cardinality(p_ride_ids) > 200 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Pide como mucho 200 envíos a la vez.', DETAIL = 'parcel_too_many';
  END IF;
  RETURN QUERY
    SELECT i.id, p.j ->> 'kind', p.j ->> 'state', (p.j ->> 'outbound_ride_id')::uuid, (p.j #>> '{return,ride_id}')::uuid
    FROM (SELECT DISTINCT u.id FROM unnest(p_ride_ids) AS u(id)
          WHERE EXISTS (SELECT 1 FROM public.business_parcels b WHERE b.ride_id = u.id)
             OR EXISTS (SELECT 1 FROM public.business_returns t WHERE t.return_ride_id = u.id)) i
    CROSS JOIN LATERAL (SELECT public.get_business_parcel(i.id) AS j) p
    WHERE p.j IS NOT NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_business_return_quote(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride  public.rides;
  v_terms record;
BEGIN
  SELECT r.* INTO v_ride FROM public.rides r JOIN public.business_holds h ON h.ride_id = r.id WHERE r.id = p_ride_id;
  IF v_ride.id IS NULL OR NOT (public.is_ops_staff() OR public.is_corp_admin(v_ride.corporate_account_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'No puedes ver este envío.', DETAIL = 'parcel_not_allowed';
  END IF;
  SELECT * INTO v_terms FROM public._business_return_terms(v_ride);
  RETURN to_jsonb(v_terms);
END;
$function$;

-- A ride of a business, locked, for somebody of the team who has nothing to do with it.
CREATE OR REPLACE FUNCTION public._parcel_staff_ride(p_ride_id uuid)
 RETURNS public.rides
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_ride public.rides;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Solo el equipo de TriciGo puede hacer esto.', DETAIL = 'parcel_not_allowed';
  END IF;
  SELECT r.* INTO v_ride FROM public.rides r WHERE r.id = p_ride_id AND EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = r.id) FOR UPDATE;
  IF v_ride.id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese envío no es de un negocio.', DETAIL = 'parcel_not_found';
  ELSIF v_uid = v_ride.customer_id OR public.corp_is_creator(v_ride.corporate_account_id)
     OR EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id AND dp.user_id = v_uid)
     OR EXISTS (SELECT 1 FROM public.corporate_employees e WHERE e.corporate_account_id = v_ride.corporate_account_id AND e.user_id = v_uid AND e.is_active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No puedes decidir sobre un envío en el que participas.', DETAIL = 'self_action';
  ELSIF public._assist_claim_or_refuse(p_ride_id) IS NOT NULL THEN  -- 00683: one person of the team per ride
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Otra persona del equipo atiende este envío.', DETAIL = 'ride_owned_by_other';
  END IF;
  PERFORM public._ops_allow(ARRAY[p_ride_id]);
  RETURN v_ride;
END;
$function$;

-- The yes. An admin of the shop, or the team: with the shop's word (p_shop_agreed), or once it is support's turn. The
-- business pays either way. p_expected_fare_cup is the price the person saw.
CREATE OR REPLACE FUNCTION public.authorize_business_return(
  p_ride_id uuid, p_expected_fare_cup integer, p_reason text DEFAULT NULL, p_shop_agreed boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_reason    text := NULLIF(btrim(p_reason), '');
  v_account   uuid;
  v_shop      boolean;
  v_ride      public.rides;
  v_parcel    public.business_parcels;
  v_return    public.business_returns;
  v_basis     text;
  v_terms     record;
  v_available uuid;
  v_reserved  uuid;
  v_wallet    public.wallet_accounts;
  v_rate      numeric;
  v_anchor    numeric := 0;
  v_unbacked  integer := 0;
BEGIN
  SELECT h.corporate_account_id INTO v_account FROM public.business_holds h WHERE h.ride_id = p_ride_id;
  v_shop := public.is_corp_admin(v_account);
  IF v_account IS NULL OR NOT (v_shop OR public.is_ops_staff()) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador del negocio o soporte puede pedir la devolución.', DETAIL = 'parcel_not_allowed';
  END IF;
  IF v_shop THEN
    SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id AND dp.user_id = v_uid) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No puedes pedir una vuelta que vas a cobrar tú.', DETAIL = 'self_action';
    END IF;
  ELSE
    v_ride := public._parcel_staff_ride(p_ride_id);
  END IF;
  SELECT * INTO v_parcel FROM public.business_parcels p WHERE p.ride_id = p_ride_id FOR UPDATE;

  -- Said twice, or by two people: one return.
  SELECT * INTO v_return FROM public.business_returns t WHERE t.ride_id = p_ride_id AND t.status <> 'failed';
  IF FOUND THEN
    RETURN jsonb_build_object('return_id', v_return.id, 'status', v_return.status, 'fare_cup', v_return.fare_cup,
      'covered_cup', v_return.covered_cup, 'return_ride_id', v_return.return_ride_id, 'repeated', true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.business_returns t WHERE t.return_ride_id = p_ride_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este envío ya es una devolución. Soporte decide qué pasa con el paquete.', DETAIL = 'parcel_is_return';
  ELSIF v_parcel.ride_id IS NULL OR v_parcel.state NOT IN ('waiting', 'support', 'held') OR NOT public._business_parcel_open(v_ride) THEN
    PERFORM public._parcel_refuse_changed();
  END IF;

  v_basis := CASE WHEN v_shop THEN 'shop' WHEN p_shop_agreed THEN 'shop_told_support'
                  -- The half hour of the shop counts from the report, whatever somebody of the team did with the parcel since.
                  WHEN v_parcel.reason NOT IN ('nobody_there', 'refused') THEN 'support'
                  WHEN v_parcel.reported_at <= now() - interval '30 minutes' THEN 'no_answer' END;
  IF v_basis IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio todavía está a tiempo de responder. Pídela tú solo si ya te dijo que sí.', DETAIL = 'parcel_shop_has_time';
  ELSIF NOT v_shop AND COALESCE(length(v_reason), 0) < 3 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe por qué vuelve el paquete.', DETAIL = 'reason_required';
  ELSIF length(v_reason) > 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'El motivo es demasiado largo.', DETAIL = 'reason_required';
  END IF;

  BEGIN
    PERFORM 1 FROM public.business_pilot_accounts b WHERE b.corporate_account_id = v_account FOR SHARE;  -- its limit stays still
    v_available := public._business_wallet(v_account, 'corporate_cash');
    v_reserved  := public._business_wallet(v_account, 'business_hold');
    PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_reserved) ORDER BY w.id FOR UPDATE;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Hay otro movimiento de este negocio en curso. Inténtalo de nuevo.', DETAIL = 'business_busy';
  END;

  -- Price, balance and limit, again, with the accounts in hand.
  SELECT * INTO v_terms FROM public._business_return_terms(v_ride);
  IF v_terms.fare_cup IS DISTINCT FROM p_expected_fare_cup THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('El precio de la vuelta cambió: ahora son %s CUP.', to_char(v_terms.fare_cup, 'FM999,999,999')), DETAIL = 'return_price_changed', HINT = v_terms.fare_cup::text;
  ELSIF v_terms.missing_cup > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('Faltan %s CUP para la vuelta. Soporte guarda el paquete hasta que el negocio recargue o se suba su límite.', to_char(v_terms.missing_cup, 'FM999,999,999')),
      DETAIL = 'return_over_limit', HINT = v_terms.missing_cup::text;
  END IF;

  IF v_terms.covered_cup > 0 THEN
    -- The dollars behind these CUP, as _business_hold_open() counts them.
    SELECT * INTO v_wallet FROM public.wallet_accounts w WHERE w.id = v_available;
    v_rate := public.get_current_exchange_rate();
    IF v_rate IS NULL OR v_rate <= 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay una tasa del dólar. Vuelve a intentarlo más tarde.', DETAIL = 'fx_unavailable';
    END IF;
    v_unbacked := LEAST(COALESCE(v_wallet.unbacked_cup, 0), v_terms.covered_cup);
    v_anchor := LEAST(COALESCE(v_wallet.anchor_usd_cents, 0), (v_terms.covered_cup - v_unbacked) / v_rate * 100);
    PERFORM public._business_hold_move('transfer_out', 'business_hold', p_ride_id, 'Reserva de una devolución',
      v_available, v_reserved, v_terms.covered_cup, -v_anchor, -v_unbacked);
  END IF;
  INSERT INTO public.business_returns (ride_id, corporate_account_id, basis, reason, fare_cup, surge_multiplier, covered_cup,
    anchor_usd_cents, unbacked_cup, authorized_by)
  VALUES (p_ride_id, v_account, v_basis, v_reason, v_terms.fare_cup, v_terms.surge_multiplier, v_terms.covered_cup, v_anchor, v_unbacked, v_uid)
  RETURNING * INTO v_return;
  PERFORM public._business_block(v_account);
  INSERT INTO public.business_parcel_events (ride_id, event, actor_id, data)
  VALUES (p_ride_id, 'return_authorized', v_uid, to_jsonb(v_terms) || jsonb_build_object('return_id', v_return.id, 'basis', v_basis, 'reason', v_reason));
  IF NOT v_shop THEN
    INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, old_values, new_values)
    VALUES (v_uid, 'business_return_authorize', 'ride', p_ride_id::text, v_reason, jsonb_build_object('state', v_parcel.state),
            jsonb_build_object('return_id', v_return.id, 'basis', v_basis, 'fare_cup', v_return.fare_cup, 'covered_cup', v_return.covered_cup));
  END IF;
  RETURN jsonb_build_object('return_id', v_return.id, 'status', 'authorized', 'fare_cup', v_return.fare_cup,
    'covered_cup', v_return.covered_cup, 'return_ride_id', NULL, 'repeated', false);
END;
$function$;

-- 6. The job makes the return. ---------------------------------------------------------------------
-- All or nothing, and once: a run that died finds it still authorized, or already moved.
CREATE OR REPLACE FUNCTION public._business_return_move(p_return_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  c_commission CONSTANT numeric := 0.15;  -- the pilot's, as in the booking (00848)
  v_return   public.business_returns;
  v_ride     public.rides;
  v_state    text;
  v_new      uuid := gen_random_uuid();
  v_fare     integer;
  v_discount integer;
  v_company  public.corporate_accounts;
  v_result   text;
BEGIN
  SELECT r.* INTO v_ride FROM public.rides r JOIN public.business_returns t ON t.ride_id = r.id WHERE t.id = p_return_id FOR UPDATE OF r;
  SELECT p.state INTO v_state FROM public.business_parcels p WHERE p.ride_id = v_ride.id FOR UPDATE;
  SELECT * INTO v_return FROM public.business_returns t WHERE t.id = p_return_id FOR UPDATE;
  IF v_return.status IS DISTINCT FROM 'authorized' THEN
    RETURN v_return.return_ride_id;
  ELSIF v_ride.status NOT IN ('in_progress', 'arrived_at_destination') OR v_state IS NULL OR v_state NOT IN ('waiting', 'support', 'held') THEN
    PERFORM public._parcel_refuse_changed();
  END IF;

  -- The way out ends, charged in full, without the recipient's code. Its link closes: its page would say "delivered".
  UPDATE public.business_parcels SET state = 'return_authorized', state_since = now() WHERE ride_id = v_ride.id;
  PERFORM public._business_link_revoke(v_ride.id);
  PERFORM set_config('app.business_parcel_end', v_ride.id::text, true);
  PERFORM set_config('app.business_return_move', v_ride.id::text, true);  -- the driver is not free: no offers
  PERFORM public.complete_ride_and_pay(v_ride.id, v_ride.driver_id, v_ride.estimated_distance_m, v_ride.estimated_duration_s);
  PERFORM set_config('app.business_return_move', '', true);
  PERFORM set_config('app.business_parcel_end', '', true);

  PERFORM set_config('app.business_booking', v_new::text, true);
  INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, service_type, ride_mode, status, driver_id, requester_rides_along,
    pickup_location, pickup_address, pickup_notes, dropoff_location, dropoff_address, dropoff_notes,
    estimated_fare_cup, estimated_fare_trc, estimated_distance_m, estimated_duration_s, surge_multiplier, accepted_at, pickup_at)
  VALUES (v_new, v_ride.customer_id, v_ride.corporate_account_id, 'corporate', v_ride.service_type, 'cargo', 'in_progress', v_ride.driver_id, v_ride.requester_rides_along,
    v_ride.dropoff_location, v_ride.dropoff_address, v_ride.dropoff_notes, v_ride.pickup_location, v_ride.pickup_address, v_ride.pickup_notes,
    v_return.fare_cup, v_return.fare_cup, v_ride.estimated_distance_m, v_ride.estimated_duration_s, v_return.surge_multiplier, now(), now())
  RETURNING estimated_fare_cup, discount_amount_cup INTO v_fare, v_discount;
  -- The vehicle that has the parcel, whatever the driver has chosen since.
  UPDATE public.rides SET vehicle_id = v_ride.vehicle_id WHERE id = v_new AND vehicle_id IS DISTINCT FROM v_ride.vehicle_id;
  UPDATE public.ride_pricing_snapshots s
     SET commission_rate = c_commission, commission_amount = round(v_return.fare_cup * c_commission)::integer,
         corporate_commission_rate = c_commission, default_commission_rate_snapshot = c_commission
   WHERE s.ride_id = v_new AND s.snapshot_type = 'estimate' AND s.total = v_return.fare_cup;
  IF NOT FOUND OR v_fare IS DISTINCT FROM v_return.fare_cup OR v_discount <> 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'The price of the return was not saved.', DETAIL = 'business_price_not_saved';
  END IF;
  -- Its money is in the reserved account since the yes: this row says whose it is.
  INSERT INTO public.business_holds (ride_id, corporate_account_id, amount_cup, anchor_usd_cents, unbacked_cup, followed_by)
  VALUES (v_new, v_ride.corporate_account_id, v_return.covered_cup, v_return.anchor_usd_cents, v_return.unbacked_cup,
          (SELECT h.followed_by FROM public.business_holds h WHERE h.ride_id = v_ride.id));
  PERFORM set_config('app.business_booking', '', true);
  UPDATE public.business_returns SET status = 'moved', return_ride_id = v_new, closed_at = now() WHERE id = p_return_id;

  SELECT * INTO v_company FROM public.corporate_accounts ca WHERE ca.id = v_ride.corporate_account_id;
  INSERT INTO public.delivery_details (ride_id, package_description, recipient_name, recipient_phone, package_category, estimated_weight_kg,
    package_length_cm, package_width_cm, package_height_cm, special_instructions, client_accompanies, pickup_photo_url)
  SELECT v_new, d.package_description,
         COALESCE((SELECT k.name FROM public.business_quotes q JOIN public.business_pickups k ON k.id = q.pickup_id WHERE q.ride_id = v_ride.id LIMIT 1), v_company.name),
         v_company.contact_phone, d.package_category, d.estimated_weight_kg, d.package_length_cm, d.package_width_cm, d.package_height_cm,
         d.special_instructions, false, d.pickup_photo_url
    FROM public.delivery_details d WHERE d.ride_id = v_ride.id;
  INSERT INTO public.business_parcel_events (ride_id, event, data)
  VALUES (v_ride.id, 'return_started', jsonb_build_object('return_id', p_return_id, 'return_ride_id', v_new));

  BEGIN  -- nobody accepts a return, so its code does not go out by itself
    v_result := public._business_recipient_sms(v_new, 'code');
  EXCEPTION WHEN OTHERS THEN
    v_result := 'failed: ' || left(SQLERRM, 200);
  END;
  IF v_result NOT IN ('sent', 'test_sender') THEN
    PERFORM public.log_rpc_attempt('business_recipient_sms', NULL, v_new, 'failed', jsonb_build_object('what', 'return_code', 'error', v_result));
  END IF;
  PERFORM public._support_ride_push('business_parcel', v_new, (SELECT dp.user_id FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id),
    'Lleva el paquete de vuelta', 'Es otro viaje y se te paga aparte. Pide el código y toma la foto al entregarlo en el local.', 'system', '{"event": "business_return"}'::jsonb);
  RETURN v_new;
END;
$function$;

-- It cannot be made: the reserve goes back, once, and support decides again.
CREATE OR REPLACE FUNCTION public._business_return_give_back(p_return_id uuid, p_why text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  v_return    public.business_returns;
  v_available uuid;
  v_reserved  uuid;
BEGIN
  PERFORM 1 FROM public.rides r JOIN public.business_returns t ON t.ride_id = r.id WHERE t.id = p_return_id FOR UPDATE OF r;
  PERFORM 1 FROM public.business_parcels p JOIN public.business_returns t ON t.ride_id = p.ride_id WHERE t.id = p_return_id FOR UPDATE OF p;
  SELECT * INTO v_return FROM public.business_returns t WHERE t.id = p_return_id FOR UPDATE;
  IF v_return.status IS DISTINCT FROM 'authorized' THEN
    RETURN;
  END IF;
  v_available := public._business_wallet(v_return.corporate_account_id, 'corporate_cash');
  v_reserved  := public._business_wallet(v_return.corporate_account_id, 'business_hold');
  PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_reserved) ORDER BY w.id FOR UPDATE NOWAIT;
  PERFORM public._business_block(v_return.corporate_account_id);
  IF v_return.covered_cup > 0 THEN
    PERFORM public._business_hold_move('transfer_in', 'business_hold_release', v_return.ride_id, 'Devolución de una reserva',
      v_available, v_reserved, -v_return.covered_cup, v_return.anchor_usd_cents, v_return.unbacked_cup);
  END IF;
  UPDATE public.business_returns SET status = 'failed', failure = left(p_why, 500), closed_at = now() WHERE id = p_return_id;
  PERFORM public._business_block(v_return.corporate_account_id);  -- with no debt, there is nothing it has to pay to open it
  UPDATE public.business_parcels SET state = 'support', state_since = now() WHERE ride_id = v_return.ride_id AND state IN ('waiting', 'support', 'held');
  INSERT INTO public.business_parcel_events (ride_id, event, data)
  VALUES (v_return.ride_id, 'return_failed', jsonb_build_object('return_id', p_return_id, 'error', left(p_why, 500)));
  PERFORM public._business_parcel_tell_team(v_return.ride_id, 'No se pudo hacer la devolución.');
END;
$function$;

-- Every minute. A run that did something keeps it; one that found work and did none fails, for check_cron_sql_failures (00648).
CREATE OR REPLACE FUNCTION public.run_business_parcels()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '500ms'
AS $function$
DECLARE
  v_ride   uuid;
  v_return record;
  v_done   integer := 0;
  v_errors text[] := '{}';
  v_state  text;
  v_error  text;
BEGIN
  -- The shop did not answer in half an hour.
  FOR v_ride IN SELECT p.ride_id FROM public.business_parcels p
                 WHERE p.state = 'waiting' AND p.reported_at <= now() - interval '30 minutes' ORDER BY p.reported_at, p.ride_id LOOP
    BEGIN
      -- The lock first, and what is true now in another statement. The shop that asks for the return holds this row without
      -- changing it: an UPDATE that waits for it goes on with what it had read, and does not see the return.
      PERFORM 1 FROM public.business_parcels p WHERE p.ride_id = v_ride FOR UPDATE;
      UPDATE public.business_parcels p SET state = 'support', state_since = now()
       WHERE p.ride_id = v_ride AND p.state = 'waiting' AND p.reported_at <= now() - interval '30 minutes'
         AND NOT EXISTS (SELECT 1 FROM public.business_returns t WHERE t.ride_id = p.ride_id AND t.status <> 'failed');
      IF FOUND THEN
        INSERT INTO public.business_parcel_events (ride_id, event) VALUES (v_ride, 'shop_did_not_answer');
        PERFORM public._business_parcel_tell_team(v_ride, 'El negocio no respondió en 30 minutos.');
        v_done := v_done + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || format('wait %s: %s %s', v_ride, SQLSTATE, left(SQLERRM, 200));
    END;
  END LOOP;

  FOR v_return IN SELECT t.id, t.ride_id, t.authorized_at FROM public.business_returns t WHERE t.status = 'authorized' ORDER BY t.authorized_at, t.id LOOP
    BEGIN
      PERFORM public._business_return_move(v_return.id);
      v_done := v_done + 1;
      CONTINUE;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_error = PG_EXCEPTION_DETAIL;
      v_error := concat_ws(' ', v_state, left(SQLERRM, 300), NULLIF(v_error, ''));
    END;
    PERFORM public.log_rpc_attempt('business_return_move', NULL, v_return.ride_id, 'failed', jsonb_build_object('error', v_error));
    -- Somebody has one of the rows: again in a minute, for a quarter of an hour.
    IF v_state IN ('55P03', '40P01', '40001') AND v_return.authorized_at > now() - interval '15 minutes' THEN
      v_errors := v_errors || format('return %s: %s', v_return.id, v_error);
      CONTINUE;
    END IF;
    BEGIN
      PERFORM public._business_return_give_back(v_return.id, v_error);
      v_done := v_done + 1;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || format('give back %s: %s %s', v_return.id, SQLSTATE, left(SQLERRM, 200));
    END;
  END LOOP;

  IF v_done = 0 AND v_errors <> '{}' THEN  -- this undoes the rows of the log, so it says which ones
    RAISE EXCEPTION 'run_business_parcels: nothing could be done: %', array_to_string(v_errors[1:5], '; ');
  END IF;
  RETURN v_done;
END;
$function$;

-- Pure SQL: no cron_http_post for the job itself.
SELECT cron.unschedule('run-business-parcels') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'run-business-parcels');
SELECT cron.schedule('run-business-parcels', '* * * * *', 'SELECT public.run_business_parcels();');

-- The trail of a parcel, a year after it ended. What is left says what was decided and paid: business_parcels (when, why, how far and
-- how many calls), business_returns (who said yes, on what grounds and the price), admin_actions and the ledger. Whole shipments, and
-- none with money unpaid, a charge that was not made or a dispute nobody closed, on the way out or on the way back. The dispute and
-- not the status of the ride: the app writes them one after the other, and the second may not arrive. No handler: check_cron_sql_failures has to see an error.
CREATE OR REPLACE FUNCTION public.prune_business_parcel_events(p_shipments integer DEFAULT 1000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.business_parcel_events e
   WHERE e.ride_id IN (
     SELECT p.ride_id FROM public.business_parcels p
      WHERE p.state IN ('delivered', 'returned', 'in_custody') AND p.state_since < now() - interval '365 days'
        AND EXISTS (SELECT 1 FROM public.business_parcel_events x WHERE x.ride_id = p.ride_id)
        AND NOT EXISTS (
          SELECT 1 FROM (SELECT p.ride_id AS id
                         UNION ALL SELECT t.return_ride_id FROM public.business_returns t WHERE t.ride_id = p.ride_id
                         UNION ALL SELECT t.ride_id FROM public.business_returns t WHERE t.return_ride_id = p.ride_id) leg
           WHERE EXISTS (SELECT 1 FROM public.ride_disputes d WHERE d.ride_id = leg.id AND d.status NOT IN ('resolved_rider', 'resolved_driver', 'closed'))
              OR EXISTS (SELECT 1 FROM public.business_extras x WHERE x.ride_id = leg.id AND x.paid_cup < x.amount_cup)
              OR EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = leg.id AND h.status = 'active'))
      ORDER BY p.state_since, p.ride_id LIMIT p_shipments);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;
SELECT cron.unschedule('prune-business-parcel-events') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-business-parcel-events');
SELECT cron.schedule('prune-business-parcel-events', '41 7 * * *', 'SELECT public.prune_business_parcel_events();');

-- 7. The team. --------------------------------------------------------------------------------------
-- To support, when the driver calls instead of using the app; to held, TriciGo keeps it; or the same state, to write other
-- instructions. Held goes back to support, and the recipient's code works again.
CREATE OR REPLACE FUNCTION public.admin_update_business_parcel(
  p_ride_id uuid, p_expected_state text, p_state text, p_instructions text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ride   public.rides := public._parcel_staff_ride(p_ride_id);
  v_state  text;
  v_tell   text := NULLIF(btrim(p_instructions), '');
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  SELECT p.state INTO v_state FROM public.business_parcels p WHERE p.ride_id = p_ride_id FOR UPDATE;
  v_state := COALESCE(v_state, 'on_board');
  IF v_state IS DISTINCT FROM p_expected_state OR NOT public._business_parcel_open(v_ride)
     OR NOT COALESCE((p_state = 'support' AND v_state IN ('on_board', 'at_door', 'waiting', 'support', 'held'))
                     OR (p_state = 'held' AND v_state IN ('support', 'held')), false) THEN
    PERFORM public._parcel_refuse_changed();
  ELSIF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe el motivo, en 3 a 500 letras.', DETAIL = 'reason_required';
  ELSIF length(v_tell) > 500 OR (v_tell IS NULL AND (p_state = 'held' OR p_state = v_state)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Escribe qué tiene que hacer el conductor, en menos de 500 letras.', DETAIL = 'instructions_required';
  END IF;
  INSERT INTO public.business_parcels (ride_id, corporate_account_id, state, reason, instructions)
  VALUES (p_ride_id, v_ride.corporate_account_id, p_state, 'staff', v_tell)
  ON CONFLICT (ride_id) DO UPDATE SET state = EXCLUDED.state, instructions = EXCLUDED.instructions,
    state_since = CASE WHEN business_parcels.state = EXCLUDED.state THEN business_parcels.state_since ELSE now() END,
    reason = COALESCE(business_parcels.reason, 'staff');
  INSERT INTO public.business_parcel_events (ride_id, event, actor_id, data)
  VALUES (p_ride_id, 'team', auth.uid(), jsonb_build_object('from', v_state, 'to', p_state, 'instructions', v_tell, 'reason', v_reason));
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, old_values, new_values)
  VALUES (auth.uid(), 'business_parcel_update', 'ride', p_ride_id::text, v_reason, jsonb_build_object('state', v_state),
          jsonb_build_object('state', p_state, 'instructions', v_tell));
  PERFORM public._support_ride_push('business_parcel', p_ride_id, (SELECT dp.user_id FROM public.driver_profiles dp WHERE dp.id = v_ride.driver_id),
    'Soporte sobre tu envío', COALESCE(left(v_tell, 150), 'Soporte ya lo está viendo. No dejes el paquete.'), 'system', '{"event": "business_parcel"}'::jsonb);
  RETURN public.get_business_parcel(p_ride_id);
END;
$function$;

-- TriciGo has the parcel in its hands: the ride ends, charged in full, and the driver is free.
CREATE OR REPLACE FUNCTION public.admin_take_business_parcel(p_ride_id uuid, p_expected_state text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_ride   public.rides := public._parcel_staff_ride(p_ride_id);
  v_state  text;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  SELECT p.state INTO v_state FROM public.business_parcels p WHERE p.ride_id = p_ride_id FOR UPDATE;
  IF v_state = 'in_custody' THEN
    RETURN public.get_business_parcel(p_ride_id);
  ELSIF v_state IS NULL OR v_state NOT IN ('support', 'held') OR v_state IS DISTINCT FROM p_expected_state OR NOT public._business_parcel_open(v_ride) THEN
    PERFORM public._parcel_refuse_changed();
  ELSIF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe quién tiene el paquete y dónde, en 3 a 500 letras.', DETAIL = 'reason_required';
  END IF;
  UPDATE public.business_parcels SET state = 'in_custody', state_since = now() WHERE ride_id = p_ride_id;
  INSERT INTO public.business_parcel_events (ride_id, event, actor_id, data)
  VALUES (p_ride_id, 'in_custody', auth.uid(), jsonb_build_object('from', v_state, 'reason', v_reason));
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, old_values, new_values)
  VALUES (auth.uid(), 'business_parcel_custody', 'ride', p_ride_id::text, v_reason, jsonb_build_object('state', v_state), jsonb_build_object('state', 'in_custody'));
  PERFORM public._business_link_revoke(p_ride_id);
  PERFORM set_config('app.business_parcel_end', p_ride_id::text, true);
  PERFORM public.complete_ride_and_pay(p_ride_id, v_ride.driver_id, v_ride.estimated_distance_m, v_ride.estimated_duration_s);
  PERFORM set_config('app.business_parcel_end', '', true);
  RETURN public.get_business_parcel(p_ride_id);
END;
$function$;

-- What is open, for the panel: support's first, then the oldest.
CREATE OR REPLACE FUNCTION public.admin_open_business_parcels()
 RETURNS TABLE(ride_id uuid, corporate_account_id uuid, business_name text, kind text, state text, state_since timestamptz, reported_at timestamptz,
   reason text, note text, report_distance_m integer, instructions text, driver_id uuid, dropoff_address text, return_status text, return_failure text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.is_ops_staff() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Solo el equipo de TriciGo puede ver esto.', DETAIL = 'parcel_not_allowed';
  END IF;
  RETURN QUERY
    SELECT p.ride_id, p.corporate_account_id, ca.name,
           CASE WHEN EXISTS (SELECT 1 FROM public.business_returns b WHERE b.return_ride_id = p.ride_id) THEN 'return' ELSE 'delivery' END,
           p.state, p.state_since, p.reported_at, p.reason, p.note, p.report_distance_m, p.instructions, r.driver_id, r.dropoff_address, t.status, t.failure
    FROM public.business_parcels p
    JOIN public.rides r ON r.id = p.ride_id
    JOIN public.corporate_accounts ca ON ca.id = p.corporate_account_id
    LEFT JOIN LATERAL (SELECT x.status, x.failure FROM public.business_returns x WHERE x.ride_id = p.ride_id ORDER BY x.authorized_at DESC, x.id LIMIT 1) t ON true
    WHERE p.state IN ('at_door', 'waiting', 'support', 'held')
    ORDER BY array_position(ARRAY['support', 'held', 'waiting', 'at_door'], p.state), p.state_since, p.ride_id
    LIMIT 200;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_business_pending_limit(p_account_id uuid, p_limit_cup integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_was    integer;
  v_wallet uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un superadministrador puede cambiar lo que un negocio puede deber.', DETAIL = 'not_super_admin';
  ELSIF p_limit_cup IS NULL OR p_limit_cup NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe un límite en CUP, de 0 a 1,000,000.', DETAIL = 'invalid_amount';
  ELSIF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe el motivo del cambio.', DETAIL = 'reason_required';
  ELSIF public.corp_is_creator(p_account_id) OR EXISTS (SELECT 1 FROM public.corporate_employees e
          WHERE e.corporate_account_id = p_account_id AND e.user_id = v_uid AND e.is_active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No puedes cambiar una empresa a la que perteneces.', DETAIL = 'self_action';
  END IF;
  BEGIN
    -- A return being authorized finishes first, or sees the new limit.
    SELECT b.pending_limit_cup INTO v_was FROM public.business_pilot_accounts b WHERE b.corporate_account_id = p_account_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esta empresa no está en el piloto de negocios.', DETAIL = 'business_not_in_pilot';
    END IF;
    v_wallet := public._business_wallet(p_account_id, 'corporate_cash');
    PERFORM 1 FROM public.wallet_accounts w WHERE w.id = v_wallet FOR UPDATE;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Hay otro movimiento de este negocio en curso. Inténtalo de nuevo.', DETAIL = 'business_busy';
  END;
  IF v_was <> p_limit_cup THEN
    PERFORM public._business_block(p_account_id);  -- what it reached with the old one
    UPDATE public.business_pilot_accounts SET pending_limit_cup = p_limit_cup WHERE corporate_account_id = p_account_id;
    PERFORM public._business_block(p_account_id);
    INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, old_values, new_values)
    VALUES (v_uid, 'business_pending_limit', 'corporate_account', p_account_id::text, v_reason,
            jsonb_build_object('pending_limit_cup', v_was), jsonb_build_object('pending_limit_cup', p_limit_cup));
  END IF;
  RETURN jsonb_build_object('limit_cup', p_limit_cup, 'changed', v_was <> p_limit_cup);
END;
$function$;

-- 8. What is unpaid, and paying it. ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_business_pending(p_account_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_ops_staff() OR public.is_corp_admin(p_account_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador del negocio puede ver sus pagos pendientes.', DETAIL = 'not_corporate_admin';
  END IF;
  RETURN (SELECT jsonb_build_object('owed_cup', d.owed_cup, 'committed_cup', d.committed_cup, 'limit_cup', d.limit_cup,
      'blocked', d.blocked,
      'lines', (SELECT COALESCE(jsonb_agg(jsonb_build_object('ride_id', x.ride_id,
                         'kind', CASE WHEN EXISTS (SELECT 1 FROM public.business_returns t WHERE t.return_ride_id = x.ride_id) THEN 'return' ELSE 'wait' END,
                         'amount_cup', x.amount_cup, 'paid_cup', x.paid_cup, 'created_at', x.created_at) ORDER BY x.created_at, x.ride_id), '[]'::jsonb)
                  FROM public.business_extras x WHERE x.corporate_account_id = p_account_id AND x.paid_cup < x.amount_cup))
    FROM public._business_pending(p_account_id) d);
END;
$function$;

-- From the balance of the business, the oldest first. The same key again answers the first payment.
CREATE OR REPLACE FUNCTION public.pay_business_pending(p_account_id uuid, p_amount_cup integer, p_request_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_available uuid;
  v_revenue   uuid;
  v_balance   integer;
  v_done      public.business_pending_payments;
  v_due       record;
  v_line      record;
  v_rate      numeric;
  v_left      integer := p_amount_cup;
  v_take      integer;
  v_lines     jsonb := '[]'::jsonb;
  v_tx        uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_corp_admin(p_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador del negocio puede pagar lo pendiente.', DETAIL = 'not_corporate_admin';
  ELSIF p_request_key IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Falta la clave del pago.', DETAIL = 'request_key_required';
  ELSIF p_amount_cup IS NULL OR p_amount_cup <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe un monto en CUP mayor que cero.', DETAIL = 'invalid_amount';
  ELSIF NOT EXISTS (SELECT 1 FROM public.business_pilot_accounts b WHERE b.corporate_account_id = p_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esta empresa no está en el piloto de negocios.', DETAIL = 'business_not_in_pilot';
  END IF;

  v_available := public._business_wallet(p_account_id, 'corporate_cash');
  v_revenue   := public.ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_revenue');
  BEGIN
    PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_revenue) ORDER BY w.id FOR UPDATE;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Hay otro movimiento de este negocio en curso. Inténtalo de nuevo.', DETAIL = 'business_busy';
  END;

  SELECT * INTO v_done FROM public.business_pending_payments b WHERE b.corporate_account_id = p_account_id AND b.request_key = p_request_key;
  IF v_done.request_key IS NOT NULL AND v_done.amount_cup <> p_amount_cup THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese pago ya se hizo por otro monto.', DETAIL = 'business_request_changed';
  ELSIF v_done.request_key IS NULL THEN
    PERFORM public._business_block(p_account_id);  -- what it reached, before this takes a part away
    SELECT * INTO v_due FROM public._business_pending(p_account_id);
    SELECT w.balance INTO v_balance FROM public.wallet_accounts w WHERE w.id = v_available;
    v_rate := public.get_current_exchange_rate();
    IF p_amount_cup > v_due.owed_cup THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = format('El negocio debe %s CUP. Revisa el monto.', to_char(v_due.owed_cup, 'FM999,999,999')), DETAIL = 'pending_amount_changed', HINT = v_due.owed_cup::text;
    ELSIF v_balance < p_amount_cup THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'El saldo del negocio no alcanza para ese pago. Recárgalo primero.', DETAIL = 'business_insufficient_funds';
    ELSIF v_rate IS NULL OR v_rate <= 0 THEN  -- the dollars behind it would stay in the account
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay una tasa del dólar. Vuelve a intentarlo más tarde.', DETAIL = 'fx_unavailable';
    END IF;

    FOR v_line IN SELECT x.ride_id, x.amount_cup - x.paid_cup AS due FROM public.business_extras x
                   WHERE x.corporate_account_id = p_account_id AND x.paid_cup < x.amount_cup
                   ORDER BY x.created_at, x.ride_id FOR UPDATE LOOP
      EXIT WHEN v_left = 0;
      v_take := LEAST(v_left, v_line.due);
      UPDATE public.business_extras SET paid_cup = paid_cup + v_take WHERE ride_id = v_line.ride_id;
      v_lines := v_lines || jsonb_build_object('ride_id', v_line.ride_id, 'cup', v_take);
      v_left := v_left - v_take;
    END LOOP;
    PERFORM public._business_block(p_account_id, true);

    -- No author (00847): a person can read the ledger rows they made, and this is the money of the business.
    INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)
    VALUES ('business_pending_payment:' || p_account_id || ':' || p_request_key, 'ride_payment', 'posted', 'business_pending_payment', p_account_id,
            'Pago de lo pendiente de un negocio', jsonb_build_object('lines', v_lines), NULL)
    RETURNING id INTO v_tx;
    WITH moved AS (
      UPDATE public.wallet_accounts w SET balance = w.balance + m.amount, updated_at = now()
      FROM (VALUES (v_available, -p_amount_cup), (v_revenue, p_amount_cup)) m(id, amount)
      WHERE w.id = m.id RETURNING w.id, m.amount, w.balance)
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    SELECT v_tx, moved.id, moved.amount, moved.balance FROM moved;
    INSERT INTO public.business_pending_payments (corporate_account_id, request_key, amount_cup, lines, ledger_transaction_id, paid_by)
    VALUES (p_account_id, p_request_key, p_amount_cup, v_lines, v_tx, auth.uid());
  END IF;
  RETURN public.get_business_pending(p_account_id) || jsonb_build_object('paid_cup', p_amount_cup, 'repeated', v_done.request_key IS NOT NULL);
END;
$function$;

-- 9. The ride. ----------------------------------------------------------------------------------------
-- Every door, the ones of today and the ones to come: with the parcel in the vehicle the ride does not go back or away.
-- Its name sorts after rides_client_write_guard, which has to be the first (00634).
CREATE OR REPLACE FUNCTION public.tg_rides_business_on_board()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public._business_ride(OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El conductor ya tiene el paquete: este envío no se cancela. Hay que entregarlo o devolverlo.', DETAIL = 'parcel_on_board';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE TRIGGER trg_rides_business_on_board
  BEFORE UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (OLD.corporate_account_id IS NOT NULL AND OLD.status IN ('in_progress', 'arrived_at_destination')
                     AND NEW.status NOT IN ('in_progress', 'arrived_at_destination', 'completed', 'disputed'))
  EXECUTE FUNCTION public.tg_rides_business_on_board();

-- Delivered after all, or brought back.
CREATE OR REPLACE FUNCTION public.tg_rides_business_parcel_end()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.business_parcels p
     SET state = CASE WHEN EXISTS (SELECT 1 FROM public.business_returns t WHERE t.return_ride_id = NEW.id) THEN 'returned' ELSE 'delivered' END, state_since = now()
   WHERE p.ride_id = NEW.id AND p.state IN ('at_door', 'waiting', 'support', 'held');
  -- The shipment a return brings back ends as the return does: at the shop, or with TriciGo.
  UPDATE public.business_parcels p
     SET state = COALESCE((SELECT mine.state FROM public.business_parcels mine WHERE mine.ride_id = NEW.id AND mine.state = 'in_custody'), 'returned'), state_since = now()
    FROM public.business_returns t
   WHERE t.return_ride_id = NEW.id AND p.ride_id = t.ride_id AND p.state = 'return_authorized';
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- It was handed over: that stands.
  PERFORM public.log_rpc_attempt('business_parcel_end', auth.uid(), NEW.id, 'failed', jsonb_build_object('sqlstate', SQLSTATE, 'error', left(SQLERRM, 300)));
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE TRIGGER trg_rides_business_parcel_end
  AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.corporate_account_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_rides_business_parcel_end();

-- 10. The live bodies, each changed in one place. Three of them are the ones 00872 leaves, and cancel_ride may
-- have the change of 00868 or not.
DO $patch$
DECLARE
  r       record;
  v_def   text;
  v_md5   text;
  v_which integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.cancel_ride(uuid,text)', ARRAY['8556a6474d9be344070b1ef4df06022d', '6ae1d33742d68692beb1b41468181be6'], ARRAY['8f52a1ae2121a04d458b345a383d7956', 'c41edbc7edc1872e2d2fe3518a2845de'],
     $x$  v_canceled_by := v_caller_uid;
$x$,
     $x$  -- 00873: with the parcel of a business in the vehicle nobody cancels.
  IF v_ride.status IN ('in_progress', 'arrived_at_destination') AND public._business_ride(p_ride_id) THEN
    PERFORM log_rpc_attempt('cancel_ride', v_caller_uid, p_ride_id, 'parcel_on_board', NULL);
    RETURN jsonb_build_object('error', 'parcel_on_board', 'status', v_ride.status);
  END IF;

  v_canceled_by := v_caller_uid;
$x$),
    ('public.admin_cancel_ride(uuid,text)', ARRAY['31ec7299e61d01e3dd9a0923684bcfc1'], ARRAY['74ae1897c32a91e34757caa909db1a5c'],
     $x$  -- 00683: one owner per ride.$x$,
     $x$  -- 00873: with the parcel of a business in the vehicle nobody cancels: it is delivered, brought back or taken into custody.
  IF v_ride.status IN ('in_progress', 'arrived_at_destination') AND public._business_ride(p_ride_id) THEN
    RETURN jsonb_build_object('error', 'parcel_on_board', 'status', v_ride.status);
  END IF;
  -- 00683: one owner per ride.$x$),
    ('public.tg_rides_require_delivery_proof()', ARRAY['fae9a2d6d5279c09776b7f383d3e5520'], ARRAY['b28a899f640b9347972259c5005dc5b8'],
     $x$     AND OLD.status::text IS DISTINCT FROM 'completed' THEN
$x$,
     $x$     -- 00873: a shipment of a business that ends without being delivered. Only its functions set this.
     AND COALESCE(current_setting('app.business_parcel_end', true), '') <> NEW.id::text
     AND OLD.status::text IS DISTINCT FROM 'completed' THEN
$x$),
    ('public.validate_delivery_otp(uuid,text)', ARRAY['f7ff1d74e04c3429c4e40542445a51e4'], ARRAY['653ed8ab0907e8a7681e6657eafafe62'],
     $x$  SELECT allowed INTO v_allowed FROM check_rate_limit($x$,
     $x$  -- 00873: the code of a parcel of a business. Not while TriciGo keeps it, or once its return was authorized: whoever locks
  -- the ride first wins.
  IF public._business_ride(p_ride_id) THEN
    PERFORM 1 FROM rides r WHERE r.id = p_ride_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM rides r WHERE r.id = p_ride_id AND r.status IN ('completed', 'canceled', 'disputed'))
       OR EXISTS (SELECT 1 FROM public.business_parcels p WHERE p.ride_id = p_ride_id AND p.state = 'held')
       OR EXISTS (SELECT 1 FROM public.business_returns t WHERE t.ride_id = p_ride_id AND t.status <> 'failed') THEN
      RETURN jsonb_build_object('success', false, 'error', 'parcel_changed');
    END IF;
  END IF;

  SELECT allowed INTO v_allowed FROM check_rate_limit($x$),
    ('public._business_hold_open(uuid,integer)', ARRAY['08ca7864b383af475a32773c803d9191'], ARRAY['e7ba86e2485bfe959f1357d9c4334e39'],
     $x$  IF v_wallet.balance < p_amount_cup THEN
$x$,
     $x$  -- 00873: what the business has not paid. No figures here either.
  IF EXISTS (SELECT 1 FROM public._business_pending(v_ride.corporate_account_id) d
              WHERE d.blocked OR d.owed_cup + d.committed_cup >= d.limit_cup) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio tiene pagos pendientes con TriciGo. Su administrador tiene que pagarlos para pedir más envíos.', DETAIL = 'business_pending_limit';
  END IF;
  IF v_wallet.balance < p_amount_cup THEN
$x$),
    ('public.admin_set_business_pilot(uuid,boolean,text)', ARRAY['c83ee7127ea97c19c2d23dbacd094cfe'], ARRAY['6ff0013e5197fe3f32c425e44b70e499'],
     $x$  -- A card recharge already open would credit the wallet of the creator.
$x$,
     $x$  -- 00873: nor while it owes: outside the pilot nobody can pay it.
  IF NOT p_enrolled AND EXISTS (SELECT 1 FROM public._business_pending(p_account_id) d WHERE d.owed_cup + d.committed_cup > 0) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio tiene pagos pendientes. Tiene que pagarlos antes de salir del piloto.', DETAIL = 'business_has_pending';
  END IF;
  -- A card recharge already open would credit the wallet of the creator.
$x$),
    ('public.notify_ride_status_change()', ARRAY['934ad92bb7e19e4387441d025ad8dd20'], ARRAY['9a188083e6821a81422415c54a4b5d06'],
     $x$  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
$x$,
     $x$  -- 00873: a parcel of a business that came back, or that TriciGo keeps, was not delivered.
  IF NEW.status = 'completed' AND NEW.corporate_account_id IS NOT NULL THEN
    v_title := COALESCE(public._business_parcel_news(NEW.id) ->> 'title', v_title);
    v_body := COALESCE(public._business_parcel_news(NEW.id) ->> 'body', v_body);
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
$x$),
    ('public.notify_ride_status_sms()', ARRAY['0a88fd2294cb1efe8619d270a91fbd4f'], ARRAY['cdb64c5949724bc3480cd127b620ade1'],
     $x$  SELECT phone, sms_notifications_enabled INTO v_phone, v_sms_enabled FROM users$x$,
     $x$  -- 00873: a parcel of a business that came back, or that TriciGo keeps, was not delivered.
  IF NEW.status = 'completed' AND NEW.corporate_account_id IS NOT NULL THEN
    v_body := COALESCE((SELECT 'TriciGo: ' || (n ->> 'title') || '. ' || (n ->> 'body') FROM public._business_parcel_news(NEW.id) n), v_body);
  END IF;
  SELECT phone, sms_notifications_enabled INTO v_phone, v_sms_enabled FROM users$x$),
    ('public.send_delivery_receipt_email()', ARRAY['16bfdfdb0154b23b2dcff74e3cae7317'], ARRAY['54eeceb5a68f21d80f27d90a091b6cce'],
     $x$  IF v_customer_email IS NULL OR v_customer_email = '' THEN RETURN NEW; END IF;
$x$,
     $x$  IF v_customer_email IS NULL OR v_customer_email = '' THEN RETURN NEW; END IF;
  IF public._business_parcel_news(NEW.id) IS NOT NULL THEN RETURN NEW; END IF;  -- 00873: it was not delivered
$x$),
    ('public.tg_redispatch_searching_on_ride_freed()', ARRAY['97283c1dd46d529810292e0c9ed9de8e'], ARRAY['be68f31d26fb607991f194ead5b3d2e4'],
     $x$  PERFORM dispatch_searching_rides_for_driver(NEW.driver_id);
$x$,
     $x$  -- 00873: the driver goes on with the return of the same parcel, in this transaction.
  IF COALESCE(current_setting('app.business_return_move', true), '') = NEW.id::text THEN
    RETURN NEW;
  END IF;
  PERFORM dispatch_searching_rides_for_driver(NEW.driver_id);
$x$)
  ) AS t(fn, before_md5, after_md5, old_text, new_text)
  LOOP
    IF to_regprocedure(r.fn) IS NULL THEN
      RAISE EXCEPTION '00873: % is missing', r.fn;
    END IF;
    -- Without the carriage returns a copy pasted from Windows brings.
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    v_which := array_position(r.before_md5, v_md5);
    IF v_which IS NOT NULL THEN
      v_def := replace(v_def, replace(r.old_text, chr(13), ''), replace(r.new_text, chr(13), ''));
    ELSE
      v_which := array_position(r.after_md5, v_md5);
      IF v_which IS NULL THEN
        RAISE EXCEPTION '00873: % has an unknown body (md5 %): start from it', r.fn, v_md5;
      END IF;
    END IF;
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 <> r.after_md5[v_which] THEN
      RAISE EXCEPTION '00873: % was not changed as expected (md5 %)', r.fn, v_md5;
    END IF;
  END LOOP;
END
$patch$;

-- Who may call what. ----------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public._business_pending(uuid), public._business_block(uuid, boolean), public.prune_business_parcel_events(integer), public.tg_business_extras_limit(), public._business_parcel_news(uuid),
  public._business_parcel_tell_shop(public.rides, text, text), public._business_parcel_tell_team(uuid, text),
  public._driver_parcel(uuid), public._driver_parcel_ride(uuid), public._business_parcel_open(public.rides),
  public._parcel_refuse_changed(), public._driver_parcel_near(public.rides, double precision, double precision),
  public._business_return_terms(public.rides), public._parcel_staff_ride(uuid), public._business_return_move(uuid),
  public._business_return_give_back(uuid, text), public.run_business_parcels(), public.tg_rides_business_on_board(),
  public.tg_rides_business_parcel_end(), public.tg_rides_business_wait_over()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public._business_pending(uuid), public._business_block(uuid, boolean), public.prune_business_parcel_events(integer), public.tg_business_extras_limit(), public._business_parcel_news(uuid),
  public._business_parcel_tell_shop(public.rides, text, text), public._business_parcel_tell_team(uuid, text),
  public._driver_parcel(uuid), public._driver_parcel_ride(uuid), public._business_parcel_open(public.rides),
  public._parcel_refuse_changed(), public._driver_parcel_near(public.rides, double precision, double precision),
  public._business_return_terms(public.rides), public._parcel_staff_ride(uuid), public._business_return_move(uuid),
  public._business_return_give_back(uuid, text), public.run_business_parcels(), public.tg_rides_business_on_board(),
  public.tg_rides_business_parcel_end(), public.tg_rides_business_wait_over()
  TO service_role;
REVOKE ALL ON FUNCTION
  public.get_driver_parcel(uuid), public.driver_start_absence(uuid, double precision, double precision),
  public.driver_log_failed_contact(uuid, uuid),
  public.driver_report_parcel(uuid, text, text, double precision, double precision), public.get_business_parcel(uuid), public.get_business_parcel_states(uuid[]),
  public.get_business_return_quote(uuid), public.authorize_business_return(uuid, integer, text, boolean),
  public.admin_update_business_parcel(uuid, text, text, text, text), public.admin_take_business_parcel(uuid, text, text),
  public.admin_open_business_parcels(), public.admin_set_business_pending_limit(uuid, integer, text),
  public.get_business_pending(uuid), public.pay_business_pending(uuid, integer, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION
  public.get_driver_parcel(uuid), public.driver_start_absence(uuid, double precision, double precision),
  public.driver_log_failed_contact(uuid, uuid),
  public.driver_report_parcel(uuid, text, text, double precision, double precision), public.get_business_parcel(uuid), public.get_business_parcel_states(uuid[]),
  public.get_business_return_quote(uuid), public.authorize_business_return(uuid, integer, text, boolean),
  public.admin_update_business_parcel(uuid, text, text, text, text), public.admin_take_business_parcel(uuid, text, text),
  public.admin_open_business_parcels(), public.admin_set_business_pending_limit(uuid, integer, text),
  public.get_business_pending(uuid), public.pay_business_pending(uuid, integer, uuid)
  TO authenticated;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn oid;
BEGIN
  FOR v_fn IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND position(chr(13) IN p.prosrc) > 0
    AND p.proname IN (
      'get_driver_parcel', 'driver_start_absence', 'driver_log_failed_contact', 'driver_report_parcel', 'get_business_parcel', 'get_business_parcel_states', 'get_business_return_quote', 'authorize_business_return', 'admin_update_business_parcel', 'admin_take_business_parcel', 'admin_open_business_parcels', 'admin_set_business_pending_limit', 'get_business_pending', 'pay_business_pending', '_business_pending', '_business_block', 'prune_business_parcel_events', 'tg_business_extras_limit', '_business_parcel_news', '_business_parcel_tell_shop', '_business_parcel_tell_team', '_driver_parcel', '_driver_parcel_ride', '_business_parcel_open', '_parcel_refuse_changed', '_driver_parcel_near', '_business_return_terms', '_parcel_staff_ride', '_business_return_move', '_business_return_give_back', 'run_business_parcels', 'tg_rides_business_on_board', 'tg_rides_business_parcel_end', 'tg_rides_business_wait_over')
  LOOP
    EXECUTE replace(pg_get_functiondef(v_fn), chr(13), '');
  END LOOP;
END
$crlf$;

-- Assert the end state. ---------------------------------------------------------------------
DO $check$
DECLARE
  c_app  CONSTANT text[] := ARRAY['get_driver_parcel', 'driver_start_absence', 'driver_log_failed_contact', 'driver_report_parcel', 'get_business_parcel', 'get_business_parcel_states', 'get_business_return_quote', 'authorize_business_return', 'admin_update_business_parcel', 'admin_take_business_parcel', 'admin_open_business_parcels', 'admin_set_business_pending_limit', 'get_business_pending', 'pay_business_pending'];
  c_all  CONSTANT text[] := c_app || ARRAY['_business_pending', '_business_block', 'prune_business_parcel_events', 'tg_business_extras_limit', '_business_parcel_news', '_business_parcel_tell_shop', '_business_parcel_tell_team', '_driver_parcel', '_driver_parcel_ride', '_business_parcel_open', '_parcel_refuse_changed', '_driver_parcel_near', '_business_return_terms', '_parcel_staff_ride', '_business_return_move', '_business_return_give_back', 'run_business_parcels', 'tg_rides_business_on_board', 'tg_rides_business_parcel_end', 'tg_rides_business_wait_over'];
  r record;
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (c_all)) <> cardinality(c_all) THEN
    RAISE EXCEPTION '00873: a function is missing, or exists twice and PostgREST cannot choose';
  END IF;
  FOR r IN
    SELECT p.oid::regprocedure AS fn, p.proname, p.prosecdef, p.proname = ANY (c_app) AS for_app,
           has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (c_all)
  LOOP
    IF r.anon_x OR r.auth_x <> r.for_app OR (NOT r.prosecdef AND r.proname <> '_parcel_refuse_changed') THEN
      RAISE EXCEPTION '00873: wrong permissions on %', r.fn;
    END IF;
  END LOOP;
  FOR r IN
    SELECT c.oid, c.relname, c.relrowsecurity FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname IN ('business_parcels', 'business_parcel_events', 'business_returns', 'business_pending_payments', 'business_order_blocks', 'business_holds', 'business_extras', 'business_pilot_accounts')
  LOOP
    IF NOT r.relrowsecurity OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = r.oid)
       OR has_table_privilege('anon', r.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') OR has_table_privilege('authenticated', r.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
       OR NOT has_table_privilege('service_role', r.oid, 'SELECT') THEN
      RAISE EXCEPTION '00873: % is open to the apps, or closed to the server', r.relname;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = 'public.rides'::regclass AND t.tgenabled = 'O'
        AND t.tgname IN ('trg_rides_business_on_board', 'trg_rides_business_parcel_end', 'zz_rides_business_wait_over')) <> 3
     OR EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.rides'::regclass AND t.tgname = 'rides_client_write_guard'
                  AND t.tgname COLLATE "C" > 'trg_rides_business_on_board') THEN
    RAISE EXCEPTION '00873: the triggers of the ride are missing, off or too early';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.business_extras'::regclass AND t.tgname = 'business_extras_limit' AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION '00873: nothing marks the debt that reaches the limit';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'run-business-parcels' AND active) <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'prune-business-parcel-events' AND active) <> 1 THEN
    RAISE EXCEPTION '00873: a job is missing or scheduled twice';
  END IF;
END
$check$;

RESET lock_timeout;
