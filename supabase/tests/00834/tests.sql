-- Checks of the rehearsal of 00834. Each one that does not hold is a row of rehearsal._t_fail.
-- Without the migration A1 to A6 and B1 to B3 fail: the stop is saved and the fare stays. The
-- others hold with and without it: they are what must not change.
-- The clients act as themselves (role authenticated, RLS on). The ride goes from El Capitolio to the
-- Hotel Nacional for 2000 CUP; the stop at Cojímar adds more than 4000, the one at Parque Central
-- less than 500.
SET client_min_messages = error;

CREATE FUNCTION rehearsal.chk(p_name text, p_got anyelement, p_want anyelement) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', p_got, p_want) WHERE p_got IS DISTINCT FROM p_want;
$$;

-- A company that pays anything, its wallet with 100000 and the rider as its employee; then a ride
-- under way. The test narrows the company afterwards.
CREATE FUNCTION rehearsal.ride(p_payment text DEFAULT 'corporate') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  DELETE FROM public.delivery_details; DELETE FROM public.rides; DELETE FROM public.corporate_rides;
  DELETE FROM public.corporate_accounts; DELETE FROM public.corporate_employees; DELETE FROM public.wallet_accounts;
  DELETE FROM public.driver_profiles;
  INSERT INTO public.driver_profiles VALUES ('d1000000-0000-4000-8000-0000000000d4', 'd0000000-0000-4000-8000-0000000000d4');
  INSERT INTO public.corporate_accounts (id, status, created_by) VALUES
    ('c0000000-0000-4000-8000-0000000000c0', 'approved', 'b0000000-0000-4000-8000-0000000000b2');
  INSERT INTO public.corporate_employees VALUES ('c0000000-0000-4000-8000-0000000000c0', 'a0000000-0000-4000-8000-0000000000a1');
  INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES ('b0000000-0000-4000-8000-0000000000b2', 'corporate_cash', 100000);
  INSERT INTO public.rides (customer_id, driver_id, status, service_type, payment_method, corporate_account_id,
                            pickup_location, dropoff_location, estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc)
  VALUES ('a0000000-0000-4000-8000-0000000000a1', 'd1000000-0000-4000-8000-0000000000d4', 'in_progress', 'auto_standard', p_payment,
          CASE WHEN p_payment = 'corporate' THEN 'c0000000-0000-4000-8000-0000000000c0'::uuid END,
          'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 5000, 900, 2000, 2000)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Runs a statement as a client; 'saved', or the code, DETAIL and MESSAGE it was refused with.
CREATE FUNCTION rehearsal.as_client(p_user text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text; v_out text := 'saved'; v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user, true), set_config('role', 'authenticated', true);
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN v_out := 'no rows'; END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    v_out := SQLSTATE || '|' || v_detail || '|' || SQLERRM;
  END;
  PERFORM set_config('role', 'none', true), set_config('request.jwt.claim.sub', '', true);
  RETURN v_out;
END $$;
CREATE FUNCTION rehearsal.add_stop(p_ride uuid, p_point text DEFAULT 'POINT(-82.296 23.1597)') RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.as_client('a0000000-0000-4000-8000-0000000000a1', format(
    'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
     SELECT %L, count(*) + 1, %L, ''Parada'' FROM public.ride_waypoints WHERE ride_id = %1$L', p_ride, p_point));
$$;
-- 'stops|fare|fare_trc|contract'
CREATE FUNCTION rehearsal.state(p_ride uuid) RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.ride_waypoints w WHERE w.ride_id = r.id) || '|' || r.estimated_fare_cup || '|' || r.estimated_fare_trc
         || '|' || (SELECT s.total FROM public.ride_pricing_snapshots s WHERE s.ride_id = r.id)
    FROM public.rides r WHERE r.id = p_ride;
$$;
-- What the rider is shown before confirming (estimate_waypoint_surcharge_preview, 00387).
CREATE FUNCTION rehearsal.total_with(p_ride uuid, p_lat float8 DEFAULT 23.1597, p_lng float8 DEFAULT -82.296) RETURNS int LANGUAGE sql AS $$
  SELECT 2000 + surcharge_cup FROM public._waypoint_pricing(p_ride, p_lat, p_lng);
$$;

-- ── A. A stop added during the ride that the company does not pay ──
DO $t$
DECLARE v_ride uuid; v_total int; v_got text;
BEGIN
  v_ride := rehearsal.ride(); v_total := rehearsal.total_with(v_ride);
  PERFORM rehearsal.chk('A0 the stop of these checks costs more than 4000 CUP', v_total > 6000, true);
  UPDATE public.corporate_accounts SET per_ride_cap_trc = 3000;
  PERFORM rehearsal.chk('A1 over the cap per ride: refused, with the total and the cap', rehearsal.add_stop(v_ride), format(
    'P0001|corporate_over_ride_cap|No se puede agregar la parada. Con ella, el viaje cuesta %s CUP y la empresa paga hasta 3000 CUP por viaje.', v_total));
  PERFORM rehearsal.chk('A1 nothing changes', rehearsal.state(v_ride), '0|2000|2000|2000');

  v_ride := rehearsal.ride();
  UPDATE public.corporate_accounts SET monthly_budget_trc = 5000;
  INSERT INTO public.corporate_rides (corporate_account_id, fare_trc) VALUES ('c0000000-0000-4000-8000-0000000000c0', 1000);
  PERFORM rehearsal.chk('A2 over the monthly budget: refused, with what is left', rehearsal.add_stop(v_ride), format(
    'P0001|corporate_over_monthly_budget|No se puede agregar la parada. Con ella, el viaje cuesta %s CUP y al presupuesto mensual de la empresa le quedan 4000 CUP.', v_total));
  PERFORM rehearsal.chk('A2 nothing changes', rehearsal.state(v_ride), '0|2000|2000|2000');

  v_ride := rehearsal.ride();
  UPDATE public.wallet_accounts SET balance = v_total - 1;
  PERFORM rehearsal.chk('A3 1 CUP short of balance: refused', rehearsal.add_stop(v_ride),
    'P0001|corporate_insufficient_balance|No se puede agregar la parada. La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador de la empresa que la recargue.');
  PERFORM rehearsal.chk('A3 nothing changes', rehearsal.state(v_ride), '0|2000|2000|2000');

  v_ride := rehearsal.ride();
  UPDATE public.corporate_employees SET is_active = false;
  PERFORM rehearsal.chk('A4 the rider was removed from the company: refused', rehearsal.add_stop(v_ride),
    'P0001|corporate_not_employee|No se puede agregar la parada. No eres empleado activo de esta empresa.');
  PERFORM rehearsal.chk('A4 nothing changes', rehearsal.state(v_ride), '0|2000|2000|2000');

  v_ride := rehearsal.ride();
  UPDATE public.corporate_accounts SET status = 'suspended';
  v_got := rehearsal.add_stop(v_ride);
  PERFORM rehearsal.chk('A5 the company was suspended: refused', v_got,
    'P0001|corporate_not_approved|No se puede agregar la parada. La cuenta de la empresa no está habilitada para pagar viajes.');

  -- The first stop fits, the second one does not: the first stays, with its surcharge.
  v_ride := rehearsal.ride();
  UPDATE public.corporate_accounts SET per_ride_cap_trc = 3000;
  PERFORM rehearsal.add_stop(v_ride, 'POINT(-82.3577 23.1397)');
  v_got := rehearsal.state(v_ride);
  PERFORM rehearsal.chk('A6 the second stop is refused', split_part(rehearsal.add_stop(v_ride), '|', 2), 'corporate_over_ride_cap');
  PERFORM rehearsal.chk('A6 the first one stays as it was', rehearsal.state(v_ride), v_got);
END
$t$;

-- ── B. A booking whose stop the company does not pay: nothing is created ──
DO $t$
DECLARE
  c_row constant jsonb := '{"customer_id":"a0000000-0000-4000-8000-0000000000a1","service_type":"auto_standard","payment_method":"corporate",
    "corporate_account_id":"c0000000-0000-4000-8000-0000000000c0","pickup_location":"POINT(-82.3599 23.1352)","dropoff_location":"POINT(-82.3964 23.1375)",
    "estimated_distance_m":5000,"estimated_duration_s":900,"estimated_fare_cup":2000,"estimated_fare_trc":2000}';
  c_stops constant text := '[{"sort_order":0,"location":"POINT(-82.3577 23.1397)","address":"Parque Central"},{"sort_order":1,"location":"POINT(-82.296 23.1597)","address":"Cojímar"}]';
  c_rider constant text := 'a0000000-0000-4000-8000-0000000000a1';
BEGIN
  PERFORM rehearsal.ride(); DELETE FROM public.rides;
  UPDATE public.wallet_accounts SET balance = 3000;  -- the ride and its first stop, not the second
  PERFORM rehearsal.chk('B1 create_ride_with_stops: refused', split_part(rehearsal.as_client(c_rider,
    format('SELECT public.create_ride_with_stops(%L, %L)', c_row, c_stops)), '|', 2), 'corporate_insufficient_balance');
  PERFORM rehearsal.chk('B2 and no ride is left', (SELECT count(*)::int FROM public.rides), 0);
  DELETE FROM public.rides;
  PERFORM rehearsal.chk('B3 create_ride_with_delivery: refused by the company, not by the package', split_part(rehearsal.as_client(c_rider,
    format('SELECT public.create_ride_with_delivery(%L, %L, %L)', c_row || '{"ride_mode":"cargo"}', '{"package_description":"Caja"}', c_stops)), '|', 2),
    'corporate_insufficient_balance');

  DELETE FROM public.delivery_details; DELETE FROM public.rides;
  UPDATE public.wallet_accounts SET balance = 100000;
  PERFORM rehearsal.chk('B4 with balance, the booking goes in', rehearsal.as_client(c_rider,
    format('SELECT public.create_ride_with_stops(%L, %L)', c_row, c_stops)), 'saved');
  PERFORM rehearsal.chk('B4 with its two stops charged', (SELECT rehearsal.state(id) FROM public.rides), (SELECT
    format('2|%s|%1$s|%1$s', 2000 + p.surcharge_cup) FROM public.rides r, public._waypoint_pricing(r.id) p));
END
$t$;

-- ── C. What does not change ──
DO $t$
DECLARE v_ride uuid; v_total int; v_got text; v_stop uuid; v_err text;
BEGIN
  v_ride := rehearsal.ride(); v_total := rehearsal.total_with(v_ride);
  UPDATE public.corporate_accounts SET per_ride_cap_trc = v_total, monthly_budget_trc = v_total;
  UPDATE public.wallet_accounts SET balance = v_total;
  PERFORM rehearsal.chk('C1 a stop the company can just pay is saved', rehearsal.add_stop(v_ride), 'saved');
  PERFORM rehearsal.chk('C1 at the total the rider was shown', rehearsal.state(v_ride), format('1|%s|%1$s|%1$s', v_total));

  v_ride := rehearsal.ride('cash');
  PERFORM rehearsal.chk('C2 a ride the company does not pay takes the stop', rehearsal.add_stop(v_ride), 'saved');
  PERFORM rehearsal.chk('C2 charged', rehearsal.state(v_ride), format('1|%s|%1$s|%1$s', v_total));

  -- Any other error of the recalc: the stop is saved and the ride goes on, as before.
  FOREACH v_err IN ARRAY ARRAY['P0001|', 'P0001|fare_above_ceiling', '23514|', '55P03|corporate_like', '40P01|'] LOOP
    v_ride := rehearsal.ride();
    PERFORM set_config('rehearsal.error', v_err, true);
    PERFORM rehearsal.chk('C3 another error does not stop the ride: ' || v_err, rehearsal.add_stop(v_ride), 'saved');
    PERFORM set_config('rehearsal.error', '', true);
    PERFORM rehearsal.chk('C3 the stop is there, the fare as it was: ' || v_err, rehearsal.state(v_ride), '1|2000|2000|2000');
  END LOOP;

  -- The driver marks a stop as reached and left when the company no longer pays the ride.
  v_ride := rehearsal.ride();
  PERFORM rehearsal.add_stop(v_ride);
  v_got := rehearsal.state(v_ride);
  SELECT id INTO v_stop FROM public.ride_waypoints WHERE ride_id = v_ride;
  UPDATE public.corporate_employees SET is_active = false;
  UPDATE public.corporate_accounts SET per_ride_cap_trc = 100, status = 'suspended';
  UPDATE public.wallet_accounts SET balance = 0;
  PERFORM rehearsal.chk('C4 the driver marks the arrival', rehearsal.as_client('d0000000-0000-4000-8000-0000000000d4',
    format('UPDATE public.ride_waypoints SET arrived_at = now() WHERE id = %L', v_stop)), 'saved');
  PERFORM rehearsal.chk('C4 and the departure', rehearsal.as_client('d0000000-0000-4000-8000-0000000000d4',
    format('UPDATE public.ride_waypoints SET departed_at = now() WHERE id = %L', v_stop)), 'saved');
  PERFORM rehearsal.chk('C4 both are saved', (SELECT arrived_at IS NOT NULL AND departed_at IS NOT NULL FROM public.ride_waypoints WHERE id = v_stop), true);
  PERFORM rehearsal.chk('C4 the fare does not move', rehearsal.state(v_ride), v_got);

  -- The rider takes a stop out before the pickup, also when the company no longer pays.
  v_ride := rehearsal.ride();
  UPDATE public.rides SET status = 'accepted' WHERE id = v_ride;
  PERFORM rehearsal.add_stop(v_ride);
  UPDATE public.corporate_employees SET is_active = false;
  PERFORM rehearsal.chk('C5 the rider takes a stop out', rehearsal.as_client('a0000000-0000-4000-8000-0000000000a1',
    format('DELETE FROM public.ride_waypoints WHERE ride_id = %L', v_ride)), 'saved');
  PERFORM rehearsal.chk('C5 it is gone', split_part(rehearsal.state(v_ride), '|', 1), '0');
END
$t$;
