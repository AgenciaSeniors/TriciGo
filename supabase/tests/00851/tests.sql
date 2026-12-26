-- Checks of the rehearsal of 00851. Each one that does not hold is a row of rehearsal._t_fail.
-- Without the migration A1 to A6 and D1 fail: the stop is gone and its surcharge stays, and the company
-- refuses a fare that does not go up. B, C and D2 hold with and without it: what must not change.
-- The rider acts as themselves (role authenticated, RLS on). The ride goes from El Capitolio to the
-- Hotel Nacional for 2000 CUP; the stop at Cojímar adds more than 4000, the one at Parque Central
-- less than 500.
SET client_min_messages = error;

CREATE FUNCTION rehearsal.chk(p_name text, p_got anyelement, p_want anyelement) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, format('got %s, want %s', p_got, p_want) WHERE p_got IS DISTINCT FROM p_want;
$$;

-- An accepted ride under a company that pays anything, its wallet with 100000 and the rider as its
-- employee. The test narrows the company afterwards. c1 is another company, that also pays anything.
CREATE FUNCTION rehearsal.ride(p_payment text DEFAULT 'corporate') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  DELETE FROM public.rides; DELETE FROM public.corporate_rides; DELETE FROM public.corporate_accounts;
  DELETE FROM public.corporate_employees; DELETE FROM public.wallet_accounts;
  INSERT INTO public.corporate_accounts (id, status, created_by) VALUES
    ('c0000000-0000-4000-8000-0000000000c0', 'approved', 'b0000000-0000-4000-8000-0000000000b2'),
    ('c0000000-0000-4000-8000-0000000000c1', 'approved', 'b0000000-0000-4000-8000-0000000000b2');
  INSERT INTO public.corporate_employees SELECT id, 'a0000000-0000-4000-8000-0000000000a1' FROM public.corporate_accounts;
  INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES ('b0000000-0000-4000-8000-0000000000b2', 'corporate_cash', 100000);
  INSERT INTO public.rides (customer_id, status, service_type, payment_method, corporate_account_id,
                            pickup_location, dropoff_location, estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc)
  VALUES ('a0000000-0000-4000-8000-0000000000a1', 'accepted', 'auto_standard', p_payment::public.payment_method,
          CASE WHEN p_payment = 'corporate' THEN 'c0000000-0000-4000-8000-0000000000c0'::uuid END,
          'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 5000, 900, 2000, 2000)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- What the company does after the ride was booked.
CREATE FUNCTION rehearsal.company(p_change text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  CASE p_change
    WHEN 'removes the rider'  THEN UPDATE public.corporate_employees SET is_active = false;
    WHEN 'is suspended'       THEN UPDATE public.corporate_accounts SET status = 'suspended';
    WHEN 'lowers its cap'     THEN UPDATE public.corporate_accounts SET per_ride_cap_trc = 1000;
    WHEN 'lowers its budget'  THEN UPDATE public.corporate_accounts SET monthly_budget_trc = 1000;
    WHEN 'runs out of money'  THEN UPDATE public.wallet_accounts SET balance = 0;
    WHEN 'pays only motos'    THEN UPDATE public.corporate_accounts SET allowed_service_types = '{moto_standard}';
  END CASE;
END $$;

-- 'saved', 'no rows', or the DETAIL it was refused with.
CREATE FUNCTION rehearsal.try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text; v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN CASE WHEN v_rows = 0 THEN 'no rows' ELSE 'saved' END;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN COALESCE(NULLIF(v_detail, ''), SQLSTATE || ' ' || SQLERRM);
END $$;
CREATE FUNCTION rehearsal.as_rider(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_out text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-0000000000a1', true), set_config('role', 'authenticated', true);
  v_out := rehearsal.try(p_sql);
  PERFORM set_config('role', 'none', true), set_config('request.jwt.claim.sub', '', true);
  RETURN v_out;
END $$;
GRANT EXECUTE ON FUNCTION rehearsal.try(text) TO authenticated;
CREATE FUNCTION rehearsal.add_stop(p_ride uuid, p_address text, p_point text) RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.as_rider(format(
    'INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address)
     SELECT %L, count(*), %L, %L FROM public.ride_waypoints WHERE ride_id = %1$L', p_ride, p_point, p_address));
$$;
CREATE FUNCTION rehearsal.drop_stop(p_ride uuid, p_address text) RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.as_rider(format('DELETE FROM public.ride_waypoints WHERE ride_id = %L AND address = %L', p_ride, p_address));
$$;
-- 'stops|fare|fare_trc|contract'
CREATE FUNCTION rehearsal.state(p_ride uuid) RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM public.ride_waypoints w WHERE w.ride_id = r.id) || '|' || r.estimated_fare_cup || '|' || r.estimated_fare_trc
         || '|' || (SELECT s.total FROM public.ride_pricing_snapshots s WHERE s.ride_id = r.id)
    FROM public.rides r WHERE r.id = p_ride;
$$;

-- ── A. The fare goes down, or stays ──
DO $t$
DECLARE v_ride uuid; v_change text; v_one text;
BEGIN
  FOREACH v_change IN ARRAY ARRAY['removes the rider', 'is suspended', 'lowers its cap', 'lowers its budget', 'runs out of money', 'pays only motos'] LOOP
    v_ride := rehearsal.ride();
    PERFORM rehearsal.chk('A0 the stop goes in', rehearsal.add_stop(v_ride, 'Cojímar', 'POINT(-82.296 23.1597)'), 'saved');
    PERFORM rehearsal.chk('A0 and costs more than 4000 CUP', (SELECT estimated_fare_trc > 6000 FROM public.rides WHERE id = v_ride), true);
    PERFORM rehearsal.company(v_change);
    PERFORM rehearsal.chk('A1 the company ' || v_change || ': the rider takes the stop out', rehearsal.drop_stop(v_ride, 'Cojímar'), 'saved');
    PERFORM rehearsal.chk('A1 the company ' || v_change || ': and its surcharge goes with it', rehearsal.state(v_ride), '0|2000|2000|2000');
  END LOOP;

  -- Two stops: the one that stays keeps its own surcharge, and only that.
  v_ride := rehearsal.ride();
  PERFORM rehearsal.add_stop(v_ride, 'Parque Central', 'POINT(-82.3577 23.1397)');
  v_one := rehearsal.state(v_ride);
  PERFORM rehearsal.add_stop(v_ride, 'Cojímar', 'POINT(-82.296 23.1597)');
  PERFORM rehearsal.company('removes the rider');
  PERFORM rehearsal.company('lowers its cap');
  PERFORM rehearsal.chk('A2 the far stop goes', rehearsal.drop_stop(v_ride, 'Cojímar'), 'saved');
  PERFORM rehearsal.chk('A2 and the fare is the one with the near stop', rehearsal.state(v_ride), v_one);

  v_ride := rehearsal.ride();
  PERFORM rehearsal.company('is suspended');
  PERFORM rehearsal.chk('A3 the same fare again', rehearsal.try(format('UPDATE public.rides SET estimated_fare_trc = 2000 WHERE id = %L', v_ride)), 'saved');
  PERFORM rehearsal.chk('A4 the same company and method, named in the UPDATE', rehearsal.try(format(
    'UPDATE public.rides SET corporate_account_id = corporate_account_id, payment_method = payment_method WHERE id = %L', v_ride)), 'saved');
  PERFORM rehearsal.chk('A5 1 CUP less', rehearsal.try(format('UPDATE public.rides SET estimated_fare_cup = 1999, estimated_fare_trc = 1999 WHERE id = %L', v_ride)), 'saved');
  -- With no TRC figure the fare is the CUP one: 2000 before, 1500 after.
  v_ride := rehearsal.ride();
  UPDATE public.rides SET estimated_fare_trc = 0 WHERE id = v_ride;
  PERFORM rehearsal.company('is suspended');
  PERFORM rehearsal.chk('A6 a TRC figure lower than the CUP one it had', rehearsal.try(format(
    'UPDATE public.rides SET estimated_fare_cup = 1500, estimated_fare_trc = 1500 WHERE id = %L', v_ride)), 'saved');
END
$t$;

-- ── B. The fare goes up: every rule, as before ──
DO $t$
DECLARE v_ride uuid; r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('removes the rider', 'corporate_not_employee'), ('is suspended', 'corporate_not_approved'),
      ('lowers its cap', 'corporate_over_ride_cap'), ('lowers its budget', 'corporate_over_monthly_budget'),
      ('runs out of money', 'corporate_insufficient_balance'), ('pays only motos', 'saved')) v(change, answer)
  LOOP
    v_ride := rehearsal.ride();
    PERFORM rehearsal.company(r.change);
    PERFORM rehearsal.chk('B1 1 CUP more, the company ' || r.change, rehearsal.try(format(
      'UPDATE public.rides SET estimated_fare_cup = 2001, estimated_fare_trc = 2001 WHERE id = %L', v_ride)), r.answer);
  END LOOP;

  -- The CUP figure counts when there is no TRC one, on both sides of the comparison.
  v_ride := rehearsal.ride();
  UPDATE public.rides SET estimated_fare_trc = 0 WHERE id = v_ride;
  PERFORM rehearsal.company('is suspended');
  PERFORM rehearsal.chk('B2 a TRC figure higher than the CUP one it had', rehearsal.try(format(
    'UPDATE public.rides SET estimated_fare_trc = 2001 WHERE id = %L', v_ride)), 'corporate_not_approved');
  PERFORM rehearsal.chk('B2 a CUP figure higher, with no TRC one', rehearsal.try(format(
    'UPDATE public.rides SET estimated_fare_cup = 2001, estimated_fare_trc = 0 WHERE id = %L', v_ride)), 'corporate_not_approved');

  v_ride := rehearsal.ride();
  UPDATE public.corporate_accounts SET per_ride_cap_trc = 2500, monthly_budget_trc = 2500;
  UPDATE public.wallet_accounts SET balance = 2500;
  PERFORM rehearsal.chk('B3 up to what the company can just pay', rehearsal.try(format(
    'UPDATE public.rides SET estimated_fare_cup = 2500, estimated_fare_trc = 2500 WHERE id = %L', v_ride)), 'saved');
  -- After going down, going up again is asked again.
  PERFORM rehearsal.try(format('UPDATE public.rides SET estimated_fare_cup = 100, estimated_fare_trc = 100 WHERE id = %L', v_ride));
  PERFORM rehearsal.company('removes the rider');
  PERFORM rehearsal.chk('B4 down and up again', rehearsal.try(format(
    'UPDATE public.rides SET estimated_fare_cup = 2000, estimated_fare_trc = 2000 WHERE id = %L', v_ride)), 'corporate_not_employee');
END
$t$;

-- ── C. The company comes into a ride: every rule, as before, also with a lower fare ──
DO $t$
DECLARE
  v_ride uuid; r record;
  c_lower constant text := 'estimated_fare_cup = 1500, estimated_fare_trc = 1500';
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('removes the rider', 'corporate_not_employee'), ('is suspended', 'corporate_not_approved'),
      ('lowers its cap', 'corporate_over_ride_cap'), ('lowers its budget', 'corporate_over_monthly_budget'),
      ('runs out of money', 'corporate_insufficient_balance'), ('pays only motos', 'corporate_service_type_not_allowed')) v(change, answer)
  LOOP
    v_ride := rehearsal.ride();
    PERFORM rehearsal.company(r.change);
    PERFORM rehearsal.chk('C1 another company, that ' || r.change, rehearsal.try(format(
      'UPDATE public.rides SET corporate_account_id = ''c0000000-0000-4000-8000-0000000000c1'', %s WHERE id = %L', c_lower, v_ride)), r.answer);

    v_ride := rehearsal.ride('cash');
    PERFORM rehearsal.company(r.change);
    PERFORM rehearsal.chk('C2 from cash to a company that ' || r.change, rehearsal.try(format(
      'UPDATE public.rides SET payment_method = ''corporate'', corporate_account_id = ''c0000000-0000-4000-8000-0000000000c0'', %s WHERE id = %L', c_lower, v_ride)), r.answer);

    -- The company was on the ride, paid in cash: only the method changes.
    v_ride := rehearsal.ride('cash');
    UPDATE public.rides SET corporate_account_id = 'c0000000-0000-4000-8000-0000000000c0' WHERE id = v_ride;
    PERFORM rehearsal.company(r.change);
    PERFORM rehearsal.chk('C3 only the method, to a company that ' || r.change, rehearsal.try(format(
      'UPDATE public.rides SET payment_method = ''corporate'' WHERE id = %L', v_ride)), r.answer);

    PERFORM rehearsal.ride(); DELETE FROM public.rides;
    PERFORM rehearsal.company(r.change);
    PERFORM rehearsal.chk('C4 a new ride, the company ' || r.change, rehearsal.as_rider(
      'INSERT INTO public.rides (customer_id, service_type, payment_method, corporate_account_id, estimated_fare_cup, estimated_fare_trc)
       VALUES (''a0000000-0000-4000-8000-0000000000a1'', ''auto_standard'', ''corporate'', ''c0000000-0000-4000-8000-0000000000c0'', 1500, 1500)'), r.answer);
  END LOOP;

  v_ride := rehearsal.ride();
  PERFORM rehearsal.chk('C5 paid by a company, without the company', rehearsal.try(format(
    'UPDATE public.rides SET corporate_account_id = NULL WHERE id = %L', v_ride)), 'corporate_account_required');
  PERFORM rehearsal.chk('C6 a company that does not exist', rehearsal.try(format(
    'UPDATE public.rides SET corporate_account_id = gen_random_uuid() WHERE id = %L', v_ride)), 'corporate_not_found');
  PERFORM rehearsal.chk('C7 a new ride without a fare', rehearsal.as_rider(
    'INSERT INTO public.rides (customer_id, service_type, payment_method, corporate_account_id)
     VALUES (''a0000000-0000-4000-8000-0000000000a1'', ''auto_standard'', ''corporate'', ''c0000000-0000-4000-8000-0000000000c0'')'), 'corporate_fare_required');
  PERFORM rehearsal.chk('C8 with everything in order, another company', rehearsal.try(format(
    'UPDATE public.rides SET corporate_account_id = ''c0000000-0000-4000-8000-0000000000c1'' WHERE id = %L', v_ride)), 'saved');

  -- 00840 and 00847 patch this body and stop at any other.
  PERFORM rehearsal.chk('C9 the function keeps the body of production',
    (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure), '48e76f032b380bf3fbe8d1814b4adb5c');
END
$t$;

-- ── D. The same stop, taken out and added again: refused whole, or saved with its surcharge ──
-- Never saved with the fare of the ride without it.
DO $t$
DECLARE v_ride uuid; v_before text; r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('removes the rider', 'corporate_not_employee'), ('is suspended', 'corporate_not_approved'),
      ('lowers its cap', 'corporate_over_ride_cap'), ('lowers its budget', 'corporate_over_monthly_budget'),
      ('runs out of money', 'corporate_insufficient_balance'), ('pays only motos', 'saved'), (NULL, 'saved')) v(change, answer)
  LOOP
    v_ride := rehearsal.ride();
    PERFORM rehearsal.add_stop(v_ride, 'Cojímar', 'POINT(-82.296 23.1597)');
    v_before := rehearsal.state(v_ride);
    IF r.change IS NOT NULL THEN PERFORM rehearsal.company(r.change); END IF;
    PERFORM rehearsal.drop_stop(v_ride, 'Cojímar');
    PERFORM rehearsal.chk(format('D2 the company %s: the stop again', coalesce(r.change, 'changes nothing')),
      rehearsal.add_stop(v_ride, 'Cojímar', 'POINT(-82.296 23.1597)'), r.answer);
    PERFORM rehearsal.chk(format('D1 the company %s: the stops and the fare agree', coalesce(r.change, 'changes nothing')),
      rehearsal.state(v_ride), CASE r.answer WHEN 'saved' THEN v_before ELSE '0|2000|2000|2000' END);
  END LOOP;
END
$t$;
