-- Checks of the 00708 rehearsal. Each check that does not hold inserts into rehearsal._t_fail.
-- Without the migration the functions are missing and T0 fails, so `run.sh none` fails.
CREATE OR REPLACE FUNCTION rehearsal._t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

DO $t0$
BEGIN
  PERFORM rehearsal._t('T0 raise_ride_fare exists', to_regprocedure('public.raise_ride_fare(uuid,integer,integer)') IS NOT NULL);
  PERFORM rehearsal._t('T0 admin_ride_fare_raises exists', to_regprocedure('public.admin_ride_fare_raises(uuid)') IS NOT NULL);
END $t0$;

-- Fixtures. rider R (cash), rider T (TriciCoin), other user O, drivers D1 D2 D3.
INSERT INTO public.users (id) VALUES
  ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000a3'), ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000d2'), ('00000000-0000-0000-0000-0000000000d3');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('00000000-0000-0000-0000-00000000dd01', '00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-00000000dd02', '00000000-0000-0000-0000-0000000000d2'),
  ('00000000-0000-0000-0000-00000000dd03', '00000000-0000-0000-0000-0000000000d3');

CREATE OR REPLACE FUNCTION rehearsal.new_ride(p_id uuid, p_customer uuid, p_fare int, p_age_s int DEFAULT 120,
  p_method text DEFAULT 'cash') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rides (id, customer_id, created_at, payment_method, estimated_fare_cup, estimated_fare_trc,
                            estimated_distance_m, pickup_address)
  VALUES (p_id, p_customer, now() - make_interval(secs => p_age_s), p_method, p_fare, p_fare, 5000, 'Calle 23');
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, subtotal, total, commission_amount)
  VALUES (p_id, 'estimate', p_fare, p_fare, round(p_fare * 0.15)::int);
$$;

-- Acts as a user for one call (the RPC is SECURITY DEFINER; EXECUTE is checked for authenticated).
CREATE OR REPLACE FUNCTION rehearsal.as_user(p_uid uuid, p_ride uuid, p_step int, p_expected int) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  SET LOCAL ROLE authenticated;
  v := public.raise_ride_fare(p_ride, p_step, p_expected);
  RESET ROLE;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION rehearsal.as_user(uuid, uuid, int, int) TO PUBLIC;

DO $t$
DECLARE
  R  uuid := '00000000-0000-0000-0000-0000000000a1';
  T  uuid := '00000000-0000-0000-0000-0000000000a2';
  O  uuid := '00000000-0000-0000-0000-0000000000a3';
  D1 uuid := '00000000-0000-0000-0000-00000000dd01';
  D2 uuid := '00000000-0000-0000-0000-00000000dd02';
  D3 uuid := '00000000-0000-0000-0000-00000000dd03';
  v  jsonb;
  n  int;
  rr public.rides%ROWTYPE;
BEGIN
  IF to_regprocedure('public.raise_ride_fare(uuid,integer,integer)') IS NULL THEN RETURN; END IF;

  -- Permissions.
  PERFORM rehearsal._t('T1 anon cannot execute raise_ride_fare',
    NOT has_function_privilege('anon', 'public.raise_ride_fare(uuid,integer,integer)', 'EXECUTE'));
  PERFORM rehearsal._t('T1 authenticated can execute raise_ride_fare',
    has_function_privilege('authenticated', 'public.raise_ride_fare(uuid,integer,integer)', 'EXECUTE'));
  PERFORM rehearsal._t('T1 ride_fare_raises closed to authenticated',
    NOT has_table_privilege('authenticated', 'public.ride_fare_raises', 'SELECT'));
  PERFORM rehearsal._t('T1 the feature ships off',
    (SELECT value #>> '{}' FROM public.platform_config WHERE key = 'fare_raise_enabled') = 'false');

  -- Disabled.
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000001', R, 2900);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 10, 2900);
  PERFORM rehearsal._t('T2 disabled', v->>'error' = 'disabled', v::text);
  UPDATE public.platform_config SET value = 'true' WHERE key = 'fare_raise_enabled';

  -- Refusals change nothing.
  v := rehearsal.as_user(O, '10000000-0000-0000-0000-000000000001', 10, 2900);
  PERFORM rehearsal._t('T3 another user gets not_found', v->>'error' = 'not_found', v::text);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 15, 2900);
  PERFORM rehearsal._t('T3 invalid_step', v->>'error' = 'invalid_step', v::text);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 10, 2800);
  PERFORM rehearsal._t('T3 fare_changed', v->>'error' = 'fare_changed', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000002', R, 2900, 20);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000002', 10, 2900);
  PERFORM rehearsal._t('T3 too_early before 45 s', v->>'error' = 'too_early', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000003', R, 2900);
  UPDATE public.rides SET corporate_account_id = gen_random_uuid() WHERE id = '10000000-0000-0000-0000-000000000003';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000003', 10, 2900);
  PERFORM rehearsal._t('T3 corporate not_allowed', v->>'error' = 'not_allowed', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000004', R, 2900);
  INSERT INTO public.ride_splits VALUES ('10000000-0000-0000-0000-000000000004');
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000004', 10, 2900);
  PERFORM rehearsal._t('T3 split not_allowed', v->>'error' = 'not_allowed', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000005', R, 2900);
  UPDATE public.rides SET status = 'accepted', driver_id = D1 WHERE id = '10000000-0000-0000-0000-000000000005';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000005', 10, 2900);
  PERFORM rehearsal._t('T3 not_searching', v->>'error' = 'not_searching', v::text);
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000006', T, 2900, 120, 'tricicoin');
  INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES (T, 'customer_cash', 3800);
  v := rehearsal.as_user(T, '10000000-0000-0000-0000-000000000006', 10, 2900);
  PERFORM rehearsal._t('T3 rider_balance_too_low (3190 x 1.2 = 3828 > 3800)', v->>'error' = 'rider_balance_too_low', v::text);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T3 a refusal changes nothing', rr.estimated_fare_cup = 2900 AND rr.fare_raise_pct = 0 AND rr.fare_raise_cup = 0);
  PERFORM rehearsal._t('T3 refusals are logged', (SELECT count(*) FROM stub.rpc_log WHERE rpc = 'raise_ride_fare' AND outcome <> 'raised') >= 8);

  -- A raise: price, snapshot, history, re-offer with the raise title.
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, expires_at) VALUES
    ('10000000-0000-0000-0000-000000000001', D1, 'pending', now() + interval '20 s'),
    ('10000000-0000-0000-0000-000000000001', D2, 'expired', now() - interval '10 s');
  INSERT INTO stub.candidates VALUES
    ('10000000-0000-0000-0000-000000000001', D1), ('10000000-0000-0000-0000-000000000001', D2),
    ('10000000-0000-0000-0000-000000000001', D3);
  DELETE FROM stub.push;
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 10, 2900);
  PERFORM rehearsal._t('T4 raised', v->>'status' = 'raised' AND (v->>'fare_cup')::int = 3190
    AND (v->>'raise_pct')::int = 10 AND (v->>'raise_cup')::int = 290 AND (v->>'offers_notified')::int = 3, v::text);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T4 ride columns', rr.estimated_fare_cup = 3190 AND rr.estimated_fare_trc = 3190
    AND rr.fare_raise_pct = 10 AND rr.fare_raise_cup = 290 AND rr.fare_raised_at IS NOT NULL, row_to_json(rr)::text);
  PERFORM rehearsal._t('T4 snapshot charged at completion', EXISTS (SELECT 1 FROM public.ride_pricing_snapshots
    WHERE ride_id = '10000000-0000-0000-0000-000000000001' AND total = 3190 AND subtotal = 3190 AND commission_amount = 479));
  PERFORM rehearsal._t('T4 discount untouched', rr.discount_amount_cup = 0);
  PERFORM rehearsal._t('T4 history row', EXISTS (SELECT 1 FROM public.ride_fare_raises WHERE ride_id = '10000000-0000-0000-0000-000000000001'
    AND step_pct = 10 AND total_pct = 10 AND fare_before_cup = 2900 AND fare_after_cup = 3190 AND offers_notified = 3));
  PERFORM rehearsal._t('T4 every offer pending again with a fresh expiry',
    (SELECT count(*) FROM public.ride_offers WHERE ride_id = '10000000-0000-0000-0000-000000000001'
       AND status = 'pending' AND expires_at > now() + interval '50 s') = 3);
  SELECT count(*) INTO n FROM stub.push WHERE body->>'title' = 'El pasajero subió la oferta';
  PERFORM rehearsal._t('T4 one push per driver, with the raise title', n = 3, n::text);
  PERFORM rehearsal._t('T4 the flag does not outlive the raise', coalesce(current_setting('app.ride_fare_raise', true), '') = '');
  PERFORM rehearsal._t('T4 the round the raise starts sends the rider no "Buscando conductor"',
    NOT EXISTS (SELECT 1 FROM stub.push WHERE body->>'title' = 'Buscando conductor'),
    (SELECT string_agg(body::text, ' | ') FROM stub.push WHERE body->>'title' = 'Buscando conductor'));

  -- An offer outside a raise keeps its usual title.
  DELETE FROM stub.push;
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  VALUES ('10000000-0000-0000-0000-000000000002', D1, now() + interval '60 s');
  PERFORM rehearsal._t('T5 a normal offer push keeps its title',
    (SELECT body->>'title' FROM stub.push ORDER BY id DESC LIMIT 1) = 'Viaje disponible cerca');

  -- too_soon, then a second raise computed on the base, not compounded.
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 20, 3190);
  PERFORM rehearsal._t('T6 too_soon within 30 s', v->>'error' = 'too_soon', v::text);
  UPDATE public.rides SET fare_raised_at = now() - interval '40 s' WHERE id = '10000000-0000-0000-0000-000000000001';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 20, 3190);
  PERFORM rehearsal._t('T6 second raise: 30 % of 2900 = 870', (v->>'fare_cup')::int = 3770 AND (v->>'raise_pct')::int = 30
    AND (v->>'raise_cup')::int = 870, v::text);
  UPDATE public.rides SET fare_raised_at = now() - interval '40 s' WHERE id = '10000000-0000-0000-0000-000000000001';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000001', 30, 3770);
  PERFORM rehearsal._t('T6 max_reached past 50 %', v->>'error' = 'max_reached', v::text);

  -- A stop after the raise keeps the raise exactly once (no stop before the raise).
  INSERT INTO stub.waypoint_price VALUES ('10000000-0000-0000-0000-000000000001', 6000, 1000, 400);
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000001');
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T7 stop after the raise: 2900 + 400 + 870', rr.estimated_fare_cup = 4170, rr.estimated_fare_cup::text);
  PERFORM rehearsal._t('T7 pre_waypoints_total excludes the raise', (SELECT pre_waypoints_total FROM public.ride_pricing_snapshots
    WHERE ride_id = '10000000-0000-0000-0000-000000000001') = 2900);
  UPDATE stub.waypoint_price SET surcharge_cup = 600 WHERE ride_id = '10000000-0000-0000-0000-000000000001';
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000001');
  PERFORM rehearsal._t('T7 a second stop change still counts the raise once',
    (SELECT estimated_fare_cup FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001') = 4370);

  -- A stop before the raise, then the raise, then another stop change.
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000007', R, 2000);
  INSERT INTO stub.waypoint_price VALUES ('10000000-0000-0000-0000-000000000007', 6000, 1000, 500);
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000007');
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000007', 10, 2500);
  PERFORM rehearsal._t('T8 raise on a ride with a stop: 10 % of 2500', (v->>'fare_cup')::int = 2750, v::text);
  UPDATE stub.waypoint_price SET surcharge_cup = 700 WHERE ride_id = '10000000-0000-0000-0000-000000000007';
  PERFORM public.recalc_ride_estimate_with_waypoints('10000000-0000-0000-0000-000000000007');
  PERFORM rehearsal._t('T8 stop change after: 2000 + 700 + 250',
    (SELECT estimated_fare_cup FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000007') = 2950);

  -- A vehicle type change resets the raise.
  PERFORM public._apply_ride_service_change('10000000-0000-0000-0000-000000000001', 'auto_standard', 5000);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000001';
  PERFORM rehearsal._t('T9 type change resets the raise', rr.fare_raise_pct = 0 AND rr.fare_raise_cup = 0
    AND rr.fare_raised_at IS NULL AND rr.estimated_fare_cup = 5000, row_to_json(rr)::text);

  -- Support's read.
  PERFORM set_config('rehearsal.ops', '1', true);
  v := public.admin_ride_fare_raises('10000000-0000-0000-0000-000000000007');
  PERFORM rehearsal._t('T10 ops staff read the raises', (v->>'fare_raise_pct')::int = 10
    AND jsonb_array_length(v->'raises') = 1, v::text);
  PERFORM set_config('rehearsal.ops', '', true);
  BEGIN
    PERFORM public.admin_ride_fare_raises('10000000-0000-0000-0000-000000000007');
    PERFORM rehearsal._t('T10 others get 42501', false);
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- The admin panel stores text: the steps still work, and garbage refuses every step.
  UPDATE public.platform_config SET value = to_jsonb('10, 20, 30'::text) WHERE key = 'fare_raise_steps_pct';
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000020', R, 2000);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000020', 20, 2000);
  PERFORM rehearsal._t('T11 steps saved as "10, 20, 30"', v->>'status' = 'raised' AND (v->>'fare_cup')::int = 2400, v::text);
  UPDATE public.platform_config SET value = to_jsonb('[10,20,30]'::text) WHERE key = 'fare_raise_steps_pct';
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000021', R, 2000);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000021', 30, 2000);
  PERFORM rehearsal._t('T11 steps saved as "[10,20,30]"', v->>'status' = 'raised' AND (v->>'fare_cup')::int = 2600, v::text);
  UPDATE public.platform_config SET value = to_jsonb('10, veinte'::text) WHERE key = 'fare_raise_steps_pct';
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000022', R, 2000);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000022', 10, 2000);
  PERFORM rehearsal._t('T11 unreadable steps refuse every step', v->>'error' = 'invalid_step', v::text);
  UPDATE public.platform_config SET value = '[10, 20, 30]'::jsonb WHERE key = 'fare_raise_steps_pct';

  -- A ride is created without a raise, whatever the INSERT says (the fare before a raise is
  -- estimated_fare_cup - fare_raise_cup).
  INSERT INTO public.rides (id, customer_id, created_at, payment_method, estimated_fare_cup, estimated_fare_trc,
                            estimated_distance_m, pickup_address, fare_raise_pct, fare_raise_cup, fare_raised_at)
  VALUES ('10000000-0000-0000-0000-000000000030', R, now() - interval '60 s', 'cash', 10000, 10000, 5000, 'Calle 23',
          0, 8500, now() - interval '1 hour');
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, subtotal, total, commission_rate, commission_amount)
  VALUES ('10000000-0000-0000-0000-000000000030', 'estimate', 10000, 10000, 0.10, 1000);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000030';
  PERFORM rehearsal._t('T12 an INSERT cannot carry a raise', rr.fare_raise_pct = 0 AND rr.fare_raise_cup = 0
    AND rr.fare_raised_at IS NULL, row_to_json(rr)::text);
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000030', 10, 10000);
  PERFORM rehearsal._t('T12 a raise on it is base + 10 %', (v->>'fare_cup')::int = 11000, v::text);
  PERFORM rehearsal._t('T12 the snapshot keeps its own commission rate', (SELECT commission_amount FROM public.ride_pricing_snapshots
    WHERE ride_id = '10000000-0000-0000-0000-000000000030' AND snapshot_type = 'estimate') = 1100);

  -- A raise never lowers the fare, even if fare_raise_cup was written by something else.
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000031', R, 10000);
  UPDATE public.rides SET fare_raise_cup = 8500 WHERE id = '10000000-0000-0000-0000-000000000031';
  v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000031', 10, 10000);
  SELECT * INTO rr FROM public.rides WHERE id = '10000000-0000-0000-0000-000000000031';
  PERFORM rehearsal._t('T12 a raise that would lower the fare is refused', v->>'error' = 'not_allowed'
    AND rr.estimated_fare_cup = 10000, v::text);

  -- fare_raise_max_pct above 100: the CHECK caps the column at 100, so the RPC refuses with max_reached.
  UPDATE public.platform_config SET value = '150'::jsonb WHERE key = 'fare_raise_max_pct';
  PERFORM rehearsal.new_ride('10000000-0000-0000-0000-000000000032', R, 2000);
  UPDATE public.rides SET fare_raise_pct = 100, fare_raise_cup = 1000 WHERE id = '10000000-0000-0000-0000-000000000032';
  BEGIN
    v := rehearsal.as_user(R, '10000000-0000-0000-0000-000000000032', 10, 2000);
    PERFORM rehearsal._t('T13 max above 100 refuses with max_reached', v->>'error' = 'max_reached', v::text);
  EXCEPTION WHEN OTHERS THEN
    PERFORM rehearsal._t('T13 max above 100 refuses with max_reached', false, SQLERRM);
  END;
  UPDATE public.platform_config SET value = '50'::jsonb WHERE key = 'fare_raise_max_pct';
END $t$;

-- Patches are idempotent and carry their marker.
DO $tp$
BEGIN
  IF to_regprocedure('public.raise_ride_fare(uuid,integer,integer)') IS NULL THEN RETURN; END IF;
  PERFORM rehearsal._t('TP recalc patched once', (SELECT (length(prosrc) - length(replace(prosrc, '-- 00708', ''))) / 8 FROM pg_proc
    WHERE oid = 'public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure) = 2);
  PERFORM rehearsal._t('TP notify patched once', (SELECT (length(prosrc) - length(replace(prosrc, '-- 00708', ''))) / 8 FROM pg_proc
    WHERE oid = 'public.notify_driver_new_offer()'::regprocedure) = 1);
  PERFORM rehearsal._t('TP service change patched once', (SELECT (length(prosrc) - length(replace(prosrc, '-- 00708', ''))) / 8 FROM pg_proc
    WHERE oid = 'public._apply_ride_service_change(uuid,text,integer)'::regprocedure) = 1);
  PERFORM rehearsal._t('TP dispatch retry patched once', (SELECT (length(prosrc) - length(replace(prosrc, '-- 00708', ''))) / 8 FROM pg_proc
    WHERE oid = 'public.notify_dispatch_retry()'::regprocedure) = 1);
  PERFORM rehearsal._t('TP no carriage returns in patched bodies', NOT EXISTS (SELECT 1 FROM pg_proc
    WHERE proname IN ('recalc_ride_estimate_with_waypoints', 'notify_driver_new_offer', '_apply_ride_service_change',
                      'notify_dispatch_retry', 'raise_ride_fare', '_fare_raise_error', 'admin_ride_fare_raises',
                      'tg_rides_fare_raise_insert_reset') AND position(chr(13) IN prosrc) > 0));
END $tp$;
