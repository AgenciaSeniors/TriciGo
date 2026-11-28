-- 00708: the rider raises the fare when nobody took the first round ("Sube tu oferta", TG-34).
-- Design: docs/superpowers/specs/2026-11-28-rider-offer-raise-design.md
--
-- 1. rides.fare_raise_pct, fare_raise_cup, fare_raised_at, always 0/0/NULL on INSERT (only
--    raise_ride_fare writes them); ride_fare_raises (one row per raise).
-- 2. platform_config: fare_raise_enabled (false until the apps are out), fare_raise_after_s,
--    fare_raise_steps_pct, fare_raise_max_pct, fare_raise_min_interval_s.
-- 3. raise_ride_fare(ride, step, expected fare): the rider's RPC. The raise is part of the fare and
--    pays the normal commission; discounts stay computed on the fare before it. It re-offers the ride
--    to every driver who had it (pending, expired or rejected) and to new ones, through dispatch_ride.
-- 4. admin_ride_fare_raises(ride): what support sees on the assist page.
-- 5. Patches from the live bodies, refused on an unknown body and skipped when their marker
--    "-- 00708" is already there:
--    * recalc_ride_estimate_with_waypoints: the raise is added last and never enters
--      pre_waypoints_total, so a stop changed before or after a raise counts it once;
--    * _apply_ride_service_change: a vehicle type change resets the raise (the new type has its
--      own price);
--    * notify_driver_new_offer: a push sent inside a raise is titled "El pasajero subió la oferta";
--    * notify_dispatch_retry: the dispatch round a raise starts sends the rider no "Seguimos
--      buscando" push (the rider just raised).
-- Literals that span lines are built with chr(10), so a CRLF copy of this file patches the same.
SET lock_timeout = '3s';

-- 1. Data ----------------------------------------------------------------------------------------
ALTER TABLE public.rides
  ADD COLUMN IF NOT EXISTS fare_raise_pct smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fare_raise_cup integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fare_raised_at timestamptz;

DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rides_fare_raise_range'
                 AND conrelid = 'public.rides'::regclass) THEN
    ALTER TABLE public.rides ADD CONSTRAINT rides_fare_raise_range
      CHECK (fare_raise_pct BETWEEN 0 AND 100 AND fare_raise_cup >= 0);
  END IF;
END
$chk$;

-- The fare before a raise is estimated_fare_cup - fare_raise_cup, so the raise columns belong to
-- raise_ride_fare: a ride is always created without a raise. Without this a rider could insert a
-- fare_raise_cup and turn a "raise" into a cut below the fare the floor checked.
CREATE OR REPLACE FUNCTION public.tg_rides_fare_raise_insert_reset()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog
AS $fn$
BEGIN
  NEW.fare_raise_pct := 0;
  NEW.fare_raise_cup := 0;
  NEW.fare_raised_at := NULL;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.tg_rides_fare_raise_insert_reset() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER rides_fare_raise_insert_reset BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_fare_raise_insert_reset();

CREATE TABLE IF NOT EXISTS public.ride_fare_raises (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id         uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  step_pct        smallint NOT NULL,
  total_pct       smallint NOT NULL,
  fare_before_cup integer NOT NULL,
  fare_after_cup  integer NOT NULL,
  offers_notified integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ride_fare_raises_ride_idx ON public.ride_fare_raises (ride_id, created_at DESC);
-- Lock table: read through admin_ride_fare_raises, written by raise_ride_fare.
ALTER TABLE public.ride_fare_raises ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_fare_raises FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ride_fare_raises TO service_role;

-- 2. Config --------------------------------------------------------------------------------------
INSERT INTO public.platform_config (key, value) VALUES
  ('fare_raise_enabled', 'false'::jsonb),
  ('fare_raise_after_s', '45'::jsonb),
  ('fare_raise_steps_pct', '[10, 20, 30]'::jsonb),
  ('fare_raise_max_pct', '50'::jsonb),
  ('fare_raise_min_interval_s', '30'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 3. The rider's RPC -----------------------------------------------------------------------------
-- Same rounding as fareRaiseAmount in @tricigo/utils.
CREATE OR REPLACE FUNCTION public._fare_raise_amount(p_base_cup integer, p_total_pct integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$ SELECT round(GREATEST(p_base_cup, 0)::numeric * GREATEST(p_total_pct, 0) / 100)::integer $$;

-- Why a raise is refused, or NULL. Order matters: the apps show the first code.
CREATE OR REPLACE FUNCTION public._fare_raise_error(p_ride public.rides, p_step_pct integer, p_expected_fare_cup integer)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog
AS $fn$
DECLARE
  v_after_s integer := GREATEST(0, public.get_platform_config_numeric('fare_raise_after_s', 45))::int;
  v_gap_s   integer := GREATEST(0, public.get_platform_config_numeric('fare_raise_min_interval_s', 30))::int;
  -- rides_fare_raise_range caps fare_raise_pct at 100: a larger setting refuses with max_reached.
  v_max_pct integer := LEAST(100, GREATEST(0, public.get_platform_config_numeric('fare_raise_max_pct', 50)))::int;
  v_steps   jsonb;
  v_base    integer;
  v_new     integer;
BEGIN
  IF p_ride.status::text <> 'searching' OR p_ride.driver_id IS NOT NULL THEN
    RETURN 'not_searching';
  END IF;
  -- A prepaid or shared amount cannot change: a company prepays an estimate, and each payer of a
  -- split agreed to a share of a fixed fare. A scheduled ride is not searching for real yet.
  IF p_ride.corporate_account_id IS NOT NULL
     OR p_ride.payment_method::text NOT IN ('cash', 'tricicoin', 'mixed')
     OR EXISTS (SELECT 1 FROM public.ride_splits s WHERE s.ride_id = p_ride.id)
     OR (COALESCE(p_ride.is_scheduled, false) AND p_ride.scheduled_at IS NOT NULL AND p_ride.scheduled_at > now()) THEN
    RETURN 'not_allowed';
  END IF;
  IF now() < GREATEST(p_ride.created_at, COALESCE(p_ride.scheduled_at, p_ride.created_at)) + make_interval(secs => v_after_s) THEN
    RETURN 'too_early';
  END IF;
  IF p_ride.fare_raised_at IS NOT NULL AND now() < p_ride.fare_raised_at + make_interval(secs => v_gap_s) THEN
    RETURN 'too_soon';
  END IF;
  SELECT value INTO v_steps FROM public.platform_config WHERE key = 'fare_raise_steps_pct';
  -- The admin panel can store the list as text ("10, 20, 30" or "[10, 20, 30]"), as it does with
  -- every other key: read that the same as the array (parseFareRaiseSteps in @tricigo/utils).
  IF jsonb_typeof(v_steps) = 'string' THEN
    BEGIN
      v_steps := to_jsonb(string_to_array(translate(v_steps #>> '{}', '[] ', ''), ',')::integer[]);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      v_steps := NULL;
    END;
  END IF;
  IF p_step_pct IS NULL OR jsonb_typeof(v_steps) IS DISTINCT FROM 'array' OR NOT (v_steps @> to_jsonb(p_step_pct)) THEN
    RETURN 'invalid_step';
  END IF;
  IF COALESCE(p_ride.fare_raise_pct, 0) + p_step_pct > v_max_pct THEN
    RETURN 'max_reached';
  END IF;
  IF p_expected_fare_cup IS DISTINCT FROM p_ride.estimated_fare_cup THEN
    RETURN 'fare_changed';
  END IF;
  -- complete_ride_and_pay charges a TriciCoin ride from customer_cash; the rider app books it only
  -- with 1.2 times the fare (the rule of _ride_service_change_error, 00628).
  v_base := COALESCE(p_ride.estimated_fare_cup, 0) - COALESCE(p_ride.fare_raise_cup, 0);
  v_new  := v_base + public._fare_raise_amount(v_base, COALESCE(p_ride.fare_raise_pct, 0) + p_step_pct);
  -- A raise never lowers the fare. The INSERT trigger keeps fare_raise_cup honest; this holds even
  -- if something else writes it.
  IF v_base <= 0 OR v_new <= COALESCE(p_ride.estimated_fare_cup, 0) THEN
    RETURN 'not_allowed';
  END IF;
  IF p_ride.payment_method::text = 'tricicoin' AND NOT EXISTS (
       SELECT 1 FROM public.wallet_accounts w
       WHERE w.user_id = p_ride.customer_id
         AND w.account_type = 'customer_cash'
         AND w.balance - COALESCE(w.held_balance, 0) >= ceil(v_new * 1.2)) THEN
    RETURN 'rider_balance_too_low';
  END IF;
  RETURN NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.raise_ride_fare(p_ride_id uuid, p_step_pct integer, p_expected_fare_cup integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
AS $fn$
DECLARE
  v_uid      uuid := auth.uid();
  v_ride     public.rides%ROWTYPE;
  v_code     text;
  v_base     integer;
  v_pct      integer;
  v_raise    integer;
  v_fare     integer;
  v_rate     numeric;
  v_cooldown integer;
  v_notified integer := 0;
BEGIN
  IF COALESCE((SELECT value #>> '{}' FROM public.platform_config WHERE key = 'fare_raise_enabled'), 'false') <> 'true' THEN
    v_code := 'disabled';
  ELSE
    -- The ride first, as accept_ride_v2 and cancel_ride lock it: a concurrent accept waits, and the
    -- checks below then see the driver.
    SELECT * INTO v_ride FROM public.rides WHERE id = p_ride_id AND customer_id = v_uid FOR UPDATE;
    IF v_uid IS NULL OR NOT FOUND THEN
      v_code := 'not_found';
    ELSE
      v_code := public._fare_raise_error(v_ride, p_step_pct, p_expected_fare_cup);
    END IF;
  END IF;
  IF v_code IS NOT NULL THEN
    PERFORM public.log_rpc_attempt('raise_ride_fare', v_uid, p_ride_id, v_code,
      jsonb_build_object('step_pct', p_step_pct, 'expected_fare_cup', p_expected_fare_cup));
    RETURN jsonb_build_object('error', v_code);
  END IF;

  v_base  := v_ride.estimated_fare_cup - v_ride.fare_raise_cup;
  v_pct   := v_ride.fare_raise_pct + p_step_pct;
  v_raise := public._fare_raise_amount(v_base, v_pct);
  v_fare  := v_base + v_raise;

  -- 1. The estimate snapshot: complete_ride_and_pay charges its total. Updated in place, as
  --    recalc_ride_estimate_with_waypoints does; a rebuild would read today's rates. The commission
  --    shown keeps the snapshot's own rate (complete_ride_and_pay charges from the stored rates).
  SELECT (value #>> '{}')::numeric INTO v_rate FROM public.platform_config WHERE key = 'commission_rate';
  UPDATE public.ride_pricing_snapshots
     SET subtotal = v_fare, total = v_fare,
         commission_amount = ROUND(v_fare * COALESCE(commission_rate, v_rate, 0.15))::int
   WHERE ride_id = p_ride_id AND snapshot_type = 'estimate';

  -- 2. The ride. rides_validate_promo_discount does not fire on these columns, so the discounts
  --    stay as computed on the fare before the raise.
  UPDATE public.rides
     SET estimated_fare_cup = v_fare,
         estimated_fare_trc = v_fare,   -- 1 TRC = 1 CUP
         fare_raise_pct     = v_pct,
         fare_raise_cup     = v_raise,
         fare_raised_at     = now()
   WHERE id = p_ride_id;

  -- 3. Offers. Back-date every offer a driver could still take past reoffer_cooldown_s, so
  --    dispatch_ride re-arms it now on the same row, with a fresh TTL and a push
  --    (trg_notify_driver_reoffer), if find_best_drivers still returns that driver; new drivers get
  --    an INSERT and its push. The flag gives those pushes the raise title. A dispatch error never
  --    undoes the raise: the offers stay expired and retry_dispatch_expired_rides picks the ride up.
  v_cooldown := GREATEST(0, public.get_platform_config_numeric('reoffer_cooldown_s', 120))::int;
  UPDATE public.ride_offers
     SET status = 'expired', expires_at = now() - make_interval(secs => v_cooldown + 1)
   WHERE ride_id = p_ride_id AND status IN ('pending', 'expired', 'rejected');
  PERFORM set_config('app.ride_fare_raise', '1', true);
  BEGIN
    PERFORM public.dispatch_ride(p_ride_id);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.log_rpc_attempt('raise_ride_fare', v_uid, p_ride_id, 'dispatch_failed',
      jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  END;
  PERFORM set_config('app.ride_fare_raise', '', true);
  SELECT count(*)::int INTO v_notified FROM public.ride_offers
   WHERE ride_id = p_ride_id AND status = 'pending' AND expires_at > now();

  INSERT INTO public.ride_fare_raises (ride_id, step_pct, total_pct, fare_before_cup, fare_after_cup, offers_notified)
  VALUES (p_ride_id, p_step_pct, v_pct, v_ride.estimated_fare_cup, v_fare, v_notified);
  PERFORM public.log_rpc_attempt('raise_ride_fare', v_uid, p_ride_id, 'raised',
    jsonb_build_object('step_pct', p_step_pct, 'total_pct', v_pct, 'fare_before_cup', v_ride.estimated_fare_cup,
                       'fare_after_cup', v_fare, 'offers_notified', v_notified));
  RETURN jsonb_build_object('status', 'raised', 'fare_cup', v_fare, 'raise_pct', v_pct,
                            'raise_cup', v_raise, 'offers_notified', v_notified);
END;
$fn$;

REVOKE ALL ON FUNCTION public._fare_raise_amount(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._fare_raise_error(public.rides, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.raise_ride_fare(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raise_ride_fare(uuid, integer, integer) TO authenticated, service_role;

-- 4. Support's read ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_ride_fare_raises(p_ride_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_catalog
AS $fn$
BEGIN
  IF NOT public.is_ops_staff() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'fare_raise_pct', r.fare_raise_pct,
      'fare_raise_cup', r.fare_raise_cup,
      'raises', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'step_pct', f.step_pct, 'total_pct', f.total_pct, 'fare_before_cup', f.fare_before_cup,
                 'fare_after_cup', f.fare_after_cup, 'offers_notified', f.offers_notified,
                 'created_at', f.created_at) ORDER BY f.created_at)
        FROM public.ride_fare_raises f WHERE f.ride_id = r.id), '[]'::jsonb))
    FROM public.rides r WHERE r.id = p_ride_id);
END;
$fn$;
REVOKE ALL ON FUNCTION public.admin_ride_fare_raises(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_ride_fare_raises(uuid) TO authenticated, service_role;

-- 5. Patches -------------------------------------------------------------------------------------
DO $patch$
DECLARE
  nl  constant text := chr(10);
  v_def text;
  v_src text;
  v_old text;
  v_new text;
  -- Replaces p_old by p_new exactly once in v_def, or stops.
BEGIN
  -- 5a. recalc_ride_estimate_with_waypoints
  SELECT prosrc, pg_get_functiondef(oid) INTO v_src, v_def FROM pg_proc
   WHERE oid = 'public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure;
  IF position('-- 00708' IN v_src) = 0 THEN
    IF md5(v_src) <> '7309e89e31bd6b52549b375e43a6e8df' THEN
      RAISE EXCEPTION '00708: recalc_ride_estimate_with_waypoints is not the body this migration was written for (md5 %)', md5(v_src);
    END IF;
    v_old := '    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total);' || nl
          || '    v_new_total := v_base + v_surcharge;';
    v_new := '    -- 00708: the rider''s raise is added last; pre_waypoints_total never holds it.' || nl
          || '    v_base := COALESCE(v_snap.pre_waypoints_total, v_snap.total - COALESCE(v_ride.fare_raise_cup, 0));' || nl
          || '    v_new_total := v_base + v_surcharge + COALESCE(v_ride.fare_raise_cup, 0);';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: recalc base literal not found exactly once';
    END IF;
    v_def := replace(v_def, v_old, v_new);
    v_old := '      pre_waypoints_total = COALESCE(pre_waypoints_total, total),';
    v_new := '      pre_waypoints_total = COALESCE(pre_waypoints_total, total - COALESCE(v_ride.fare_raise_cup, 0)),  -- 00708';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: recalc pre_waypoints_total literal not found exactly once';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;

  -- 5b. _apply_ride_service_change
  SELECT prosrc, pg_get_functiondef(oid) INTO v_src, v_def FROM pg_proc
   WHERE oid = 'public._apply_ride_service_change(uuid,text,integer)'::regprocedure;
  IF position('-- 00708' IN v_src) = 0 THEN
    IF md5(v_src) <> '7bbc900894549274d58b0e77b52b83cf' THEN
      RAISE EXCEPTION '00708: _apply_ride_service_change is not the body this migration was written for (md5 %)', md5(v_src);
    END IF;
    v_old := '         estimated_fare_trc  = p_fare_cup,';
    v_new := '         estimated_fare_trc  = p_fare_cup,' || nl
          || '         fare_raise_pct      = 0,     -- 00708: the new type has its own price' || nl
          || '         fare_raise_cup      = 0,' || nl
          || '         fare_raised_at      = NULL,';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: service change literal not found exactly once';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;

  -- 5c. notify_driver_new_offer
  SELECT prosrc, pg_get_functiondef(oid) INTO v_src, v_def FROM pg_proc
   WHERE oid = 'public.notify_driver_new_offer()'::regprocedure;
  IF position('-- 00708' IN v_src) = 0 THEN
    IF md5(v_src) <> '6226f91fe0acacd99b298718a3c35937' THEN
      RAISE EXCEPTION '00708: notify_driver_new_offer is not the body this migration was written for (md5 %)', md5(v_src);
    END IF;
    v_old := '  v_title := ''Viaje disponible cerca'';';
    v_new := '  v_title := CASE WHEN COALESCE(current_setting(''app.ride_fare_raise'', true), '''') = ''1''' || nl
          || '                  THEN ''El pasajero subió la oferta''  -- 00708: set by raise_ride_fare' || nl
          || '                  ELSE ''Viaje disponible cerca'' END;';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: notify title literal not found exactly once';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;

  -- 5d. notify_dispatch_retry: dispatch_ride bumps dispatch_round, and rounds 2 and 3 push the rider.
  SELECT prosrc, pg_get_functiondef(oid) INTO v_src, v_def FROM pg_proc
   WHERE oid = 'public.notify_dispatch_retry()'::regprocedure;
  IF position('-- 00708' IN v_src) = 0 THEN
    IF md5(v_src) <> '07b7af045a99651b5e426a1f78a1b7f7' THEN
      RAISE EXCEPTION '00708: notify_dispatch_retry is not the body this migration was written for (md5 %)', md5(v_src);
    END IF;
    v_old := '  IF NEW.status <> ''searching'' THEN RETURN NEW; END IF;';
    v_new := v_old || nl
          || '  -- 00708: the round a raise starts; the rider just raised and needs no "Seguimos buscando".' || nl
          || '  IF COALESCE(current_setting(''app.ride_fare_raise'', true), '''') = ''1'' THEN RETURN NEW; END IF;';
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION '00708: dispatch retry literal not found exactly once';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END
$patch$;

-- 6. Line endings --------------------------------------------------------------------------------
-- A copy of this file saved with CRLF (the SQL Editor from Windows) leaves carriage returns inside the bodies of
-- the functions it creates. Recreate those from the catalog without them (CREATE OR REPLACE keeps the
-- grants). The patches above already build their literals with chr(10).
DO $crlf$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('_fare_raise_amount', '_fare_raise_error', 'raise_ride_fare', 'admin_ride_fare_raises',
                        'tg_rides_fare_raise_insert_reset')
      AND position(chr(13) IN p.prosrc) > 0
  LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '');
  END LOOP;
END
$crlf$;

-- 7. Asserts -------------------------------------------------------------------------------------
DO $assert$
BEGIN
  IF has_function_privilege('anon', 'public.raise_ride_fare(uuid,integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_ride_fare_raises(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._fare_raise_error(public.rides,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '00708: a function is executable by a role that must not call it';
  END IF;
  IF has_table_privilege('authenticated', 'public.ride_fare_raises', 'SELECT')
     OR has_table_privilege('anon', 'public.ride_fare_raises', 'SELECT') THEN
    RAISE EXCEPTION '00708: ride_fare_raises is readable by a client';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc
             WHERE oid IN ('public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure,
                           'public._apply_ride_service_change(uuid,text,integer)'::regprocedure,
                           'public.notify_driver_new_offer()'::regprocedure,
                           'public.notify_dispatch_retry()'::regprocedure)
               AND position('-- 00708' IN prosrc) = 0) THEN
    RAISE EXCEPTION '00708: a patch did not land';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'rides_fare_raise_insert_reset'
                 AND tgrelid = 'public.rides'::regclass AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00708: rides_fare_raise_insert_reset is missing or disabled';
  END IF;
END
$assert$;

RESET lock_timeout;
