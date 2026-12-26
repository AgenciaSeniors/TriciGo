-- Checks of 00816. Each failed one leaves a row in rehearsal._t_fail.
-- "off" is always service_type_configs.is_active = false on moto_standard, turned off the way the panel does.
CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

CREATE FUNCTION rehearsal.service(p_slug text, p_on boolean) RETURNS void
LANGUAGE sql AS $$ UPDATE public.service_type_configs SET is_active = p_on WHERE slug = p_slug $$;

-- Runs one statement that returns jsonb as a signed-in user, through the role the API uses. An error
-- comes back as {err, detail}, with everything the statement wrote undone.
CREATE FUNCTION rehearsal.as_user(p_user text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j jsonb; v_msg text; v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-00000000000' || p_user, true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    EXECUTE p_sql INTO j;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    j := jsonb_build_object('err', v_msg, 'detail', v_detail);
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN j;
END $$;

-- The rider (user 2) requests ride <p_n> through the API: 3 km, 2240 CUP. Returns {"id": …} or {err, detail}.
CREATE FUNCTION rehearsal.request(p_n text, p_service text DEFAULT 'moto_standard', p_fare integer DEFAULT 2240,
                                  p_at timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user('2', format(
    'WITH i AS (INSERT INTO public.rides (id, customer_id, service_type, pickup_location, dropoff_location,
                  estimated_fare_cup, estimated_fare_trc, estimated_distance_m, estimated_duration_s, scheduled_at, is_scheduled)
                VALUES (%L, ''a0000000-0000-4000-8000-000000000002'', %L, ''POINT(-82.3597 23.1352)'', ''POINT(-82.3830 23.1415)'',
                  %s, %s, 3200, 700, %L, %L) RETURNING id)
     SELECT to_jsonb(i) FROM i', 'b0000000-0000-4000-8000-0000000000' || p_n, p_service, p_fare, p_fare, p_at, p_at IS NOT NULL)) $$;

CREATE FUNCTION rehearsal.ride(p_n text) RETURNS public.rides LANGUAGE sql AS $$
  SELECT r FROM public.rides r WHERE id = ('b0000000-0000-4000-8000-0000000000' || p_n)::uuid $$;

CREATE FUNCTION rehearsal.offer(p_n text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  VALUES (('b0000000-0000-4000-8000-0000000000' || p_n)::uuid, 'd0000000-0000-4000-8000-000000000001', now() + interval '1 minute') $$;

-- The driver has picked the rider up: straight to in_progress (the steps in between are not 00816's).
CREATE FUNCTION rehearsal.on_board(p_n text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.rides SET status = 'in_progress', driver_id = 'd0000000-0000-4000-8000-000000000001',
         accepted_at = now() - interval '20 minutes', pickup_at = now() - interval '10 minutes'
  WHERE id = ('b0000000-0000-4000-8000-0000000000' || p_n)::uuid $$;

CREATE FUNCTION rehearsal.accept(p_n text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user('1', format('SELECT public.accept_ride_v2(%L, ''d0000000-0000-4000-8000-000000000001'')',
    'b0000000-0000-4000-8000-0000000000' || p_n)) $$;
CREATE FUNCTION rehearsal.assign(p_n text, p_user text DEFAULT '9') RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user(p_user, format('SELECT public.admin_assign_ride_to_driver(%L, ''d0000000-0000-4000-8000-000000000001'', ''test'')',
    'b0000000-0000-4000-8000-0000000000' || p_n)) $$;
CREATE FUNCTION rehearsal.complete(p_n text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user('1', format('SELECT public.complete_ride_and_pay(%L, ''d0000000-0000-4000-8000-000000000001'', 3200, 600)',
    'b0000000-0000-4000-8000-0000000000' || p_n)) $$;

-- Charged: completed at that fare, with the 15 % commission in the ledger.
CREATE FUNCTION rehearsal.charged(p_n text, p_fare integer) RETURNS boolean LANGUAGE sql AS $$
  SELECT r.status::text = 'completed' AND r.final_fare_cup = p_fare
     AND (SELECT sum(le.amount) FROM public.ledger_entries le JOIN public.ledger_transactions lt ON lt.id = le.transaction_id
          WHERE lt.reference_id = r.id AND le.amount > 0) = round(p_fare * 0.15)
  FROM rehearsal.ride(p_n) r $$;
CREATE FUNCTION rehearsal.state(p_n text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', r.status, r.estimated_fare_cup, 'final', coalesce(r.final_fare_cup::text, 'none')) FROM rehearsal.ride(p_n) r $$;

CREATE TABLE rehearsal.r (k text PRIMARY KEY, j jsonb);

-- ── C. Turned off with the passenger on board, then complete ─
SELECT rehearsal.request('c1'); SELECT rehearsal.on_board('c1');
SELECT rehearsal.service('moto_standard', false);
INSERT INTO rehearsal.r SELECT 'C1', rehearsal.complete('c1');
SELECT rehearsal.t('C1 a ride in progress is charged its fare with the service off', rehearsal.charged('c1', 2240),
                   rehearsal.state('c1') || ' ' || (SELECT j ->> 'err' FROM rehearsal.r WHERE k = 'C1'));
SELECT rehearsal.service('moto_standard', true);

-- Control: with the service on it is charged the same.
SELECT rehearsal.request('c2'); SELECT rehearsal.on_board('c2');
INSERT INTO rehearsal.r SELECT 'C2', rehearsal.complete('c2');
SELECT rehearsal.t('C2 control: the same ride with the service on', rehearsal.charged('c2', 2240), rehearsal.state('c2'));

-- A ride with no estimate snapshot (older than 00299) is priced from the config: the same, on or off.
SELECT rehearsal.request('c3'); SELECT rehearsal.on_board('c3');
SELECT rehearsal.request('c4'); SELECT rehearsal.on_board('c4');
DELETE FROM public.ride_pricing_snapshots WHERE ride_id IN ((rehearsal.ride('c3')).id, (rehearsal.ride('c4')).id);
INSERT INTO rehearsal.r SELECT 'C3', rehearsal.complete('c3');
SELECT rehearsal.service('moto_standard', false);
INSERT INTO rehearsal.r SELECT 'C4', rehearsal.complete('c4');
SELECT rehearsal.t('C4 without a snapshot, off charges what on charges',
                   (rehearsal.ride('c3')).final_fare_cup > 0
                   AND rehearsal.charged('c4', (rehearsal.ride('c3')).final_fare_cup),
                   rehearsal.state('c3') || ' / ' || rehearsal.state('c4'));
-- From the wallet: the rider pays the fare, the driver gets it less the commission.
SELECT rehearsal.service('moto_standard', true);
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES ('a0000000-0000-4000-8000-000000000002', 'customer_cash', 10000);
SELECT rehearsal.request('c6'); SELECT rehearsal.on_board('c6');
UPDATE public.rides SET payment_method = 'tricicoin' WHERE id = (rehearsal.ride('c6')).id;
CREATE TABLE rehearsal.before AS SELECT account_type::text AS k, balance FROM public.wallet_accounts;
SELECT rehearsal.service('moto_standard', false);
INSERT INTO rehearsal.r SELECT 'C6', rehearsal.complete('c6');
SELECT rehearsal.t('C6 a ride paid from the wallet is charged with the service off',
                   (SELECT string_agg(w.account_type || ' ' || (w.balance - b.balance), ', ' ORDER BY b.k COLLATE "C")
                    FROM public.wallet_accounts w JOIN rehearsal.before b ON b.k = w.account_type::text
                    WHERE w.account_type IN ('customer_cash', 'tricicoin')) = 'customer_cash -2240, tricicoin 1904',
                   rehearsal.state('c6') || ' ' || (SELECT j::text FROM rehearsal.r WHERE k = 'C6'));
-- Somebody else still cannot charge it.
SELECT rehearsal.service('moto_standard', true);
SELECT rehearsal.request('c5'); SELECT rehearsal.on_board('c5');
SELECT rehearsal.service('moto_standard', false);
SELECT rehearsal.t('C5 only its driver completes it, off or not',
  rehearsal.as_user('2', 'SELECT public.complete_ride_and_pay(''b0000000-0000-4000-8000-0000000000c5'', ''d0000000-0000-4000-8000-000000000001'', 3200, 600)')
    ->> 'err' LIKE 'Forbidden%', rehearsal.state('c5'));
UPDATE public.rides SET status = 'canceled' WHERE status = 'in_progress';
SELECT rehearsal.service('moto_standard', true);

-- ── A. Turned off while searching, then accept (and charge) ──
SELECT rehearsal.request('a1'); SELECT rehearsal.offer('a1');
SELECT rehearsal.service('moto_standard', false);
INSERT INTO rehearsal.r SELECT 'A1', rehearsal.accept('a1');
SELECT rehearsal.t('A1 a searching ride is accepted with the service off',
                   (SELECT j ->> 'success' FROM rehearsal.r WHERE k = 'A1') = 'true'
                   AND (rehearsal.ride('a1')).status::text = 'accepted', (SELECT j::text FROM rehearsal.r WHERE k = 'A1'));
SELECT rehearsal.on_board('a1');
INSERT INTO rehearsal.r SELECT 'A2', rehearsal.complete('a1');
SELECT rehearsal.t('A2 and charged, still off', rehearsal.charged('a1', 2240), rehearsal.state('a1'));
UPDATE public.rides SET status = 'canceled' WHERE status NOT IN ('completed', 'canceled');
SELECT rehearsal.service('moto_standard', true);

-- The other gates of the acceptance hold with the service off.
SELECT rehearsal.request('a3'); SELECT rehearsal.request('a4'); SELECT rehearsal.offer('a4');
SELECT rehearsal.service('moto_standard', false);
SELECT rehearsal.t('A3 no offer, no ride', rehearsal.accept('a3') ->> 'error' = 'offer_not_found_or_expired');
UPDATE public.wallet_accounts SET balance = 10 WHERE account_type = 'tricicoin';
INSERT INTO rehearsal.r SELECT 'A4', rehearsal.accept('a4');
SELECT rehearsal.t('A4 a driver who cannot pay the commission is told so', (SELECT j ->> 'error' FROM rehearsal.r WHERE k = 'A4') = 'insufficient_balance',
                   (SELECT j::text FROM rehearsal.r WHERE k = 'A4'));
UPDATE public.wallet_accounts SET balance = 100000 WHERE account_type = 'tricicoin';
UPDATE public.rides SET status = 'canceled' WHERE status NOT IN ('completed', 'canceled');
SELECT rehearsal.service('moto_standard', true);

-- ── S. Turned off while searching, then support assigns ─────
SELECT rehearsal.request('51');
SELECT rehearsal.service('moto_standard', false);
SELECT rehearsal.t('S1 only support assigns', rehearsal.assign('51', '2') ->> 'error' = 'forbidden');
INSERT INTO rehearsal.r SELECT 'S2', rehearsal.assign('51');
SELECT rehearsal.t('S2 support assigns a searching ride with the service off',
                   (SELECT j ->> 'success' FROM rehearsal.r WHERE k = 'S2') = 'true'
                   AND (rehearsal.ride('51')).status::text = 'accepted', (SELECT j::text FROM rehearsal.r WHERE k = 'S2'));
UPDATE public.rides SET status = 'canceled' WHERE status NOT IN ('completed', 'canceled');
SELECT rehearsal.service('moto_standard', true);

-- ── W. Stops changed with the service off cost the same ─────
SELECT rehearsal.request('e1'); SELECT rehearsal.request('e2');
INSERT INTO public.ride_waypoints (ride_id, sort_order, location) SELECT (rehearsal.ride(n)).id, 1, 'POINT(-82.4000 23.1300)' FROM unnest(ARRAY['e1','e2']) n;
CREATE TABLE rehearsal.one_stop AS SELECT (rehearsal.ride('e1')).estimated_fare_cup AS fare;
SELECT rehearsal.t('W0 control: a stop adds its detour', (SELECT fare FROM rehearsal.one_stop) > 2240, rehearsal.state('e1'));
INSERT INTO public.ride_waypoints (ride_id, sort_order, location) SELECT (rehearsal.ride('e1')).id, 2, 'POINT(-82.4100 23.1200)';
SELECT rehearsal.service('moto_standard', false);
INSERT INTO public.ride_waypoints (ride_id, sort_order, location) SELECT (rehearsal.ride('e2')).id, 2, 'POINT(-82.4100 23.1200)';
SELECT rehearsal.t('W1 a second stop added with the service off costs what it costs with it on',
                   (rehearsal.ride('e2')).estimated_fare_cup = (rehearsal.ride('e1')).estimated_fare_cup
                   AND (rehearsal.ride('e1')).estimated_fare_cup > (SELECT fare FROM rehearsal.one_stop),
                   rehearsal.state('e1') || ' / ' || rehearsal.state('e2'));
DELETE FROM public.ride_waypoints WHERE ride_id = (rehearsal.ride('e2')).id AND sort_order = 2;
SELECT rehearsal.t('W2 taking it away leaves the price of the first one',
                   (rehearsal.ride('e2')).estimated_fare_cup = (SELECT fare FROM rehearsal.one_stop), rehearsal.state('e2'));
-- The driver only marks the stop agreed before the switch: the same trigger prices the ride again.
UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = (rehearsal.ride('e2')).id;
SELECT rehearsal.t('W4 marking a stop keeps its price',
                   (rehearsal.ride('e2')).estimated_fare_cup = (SELECT fare FROM rehearsal.one_stop), rehearsal.state('e2'));
SELECT rehearsal.on_board('e2');
INSERT INTO rehearsal.r SELECT 'W3', rehearsal.complete('e2');
SELECT rehearsal.t('W3 and the driver charges it', rehearsal.charged('e2', (SELECT fare FROM rehearsal.one_stop)), rehearsal.state('e2'));
UPDATE public.rides SET status = 'canceled' WHERE status NOT IN ('completed', 'canceled');

-- ── N. A new request for a service that is off ──────────────
INSERT INTO rehearsal.r SELECT 'N1', rehearsal.request('f1');
SELECT rehearsal.t('N1 is refused, with a reason the app knows', (SELECT j ->> 'detail' FROM rehearsal.r WHERE k = 'N1') = 'service_type_inactive'
                   AND (SELECT j ->> 'err' FROM rehearsal.r WHERE k = 'N1') = 'Este servicio no está disponible en este momento. Elige otro.',
                   (SELECT j::text FROM rehearsal.r WHERE k = 'N1'));
SELECT rehearsal.t('N1 and leaves nothing', (SELECT count(*) FROM public.rides WHERE id = 'b0000000-0000-4000-8000-0000000000f1') = 0
                   AND (SELECT count(*) FROM public.ride_pricing_snapshots WHERE ride_id = 'b0000000-0000-4000-8000-0000000000f1') = 0);
SELECT rehearsal.t('N2 for later, too', rehearsal.request('f2', 'moto_standard', 2240, now() + interval '2 hours') ->> 'detail' = 'service_type_inactive');
-- With no session: the recurring cron, the service role, SQL.
DO $$
DECLARE v_detail text := 'inserted';
BEGIN
  BEGIN
    INSERT INTO public.rides (id, customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup)
    VALUES ('b0000000-0000-4000-8000-0000000000f3', 'a0000000-0000-4000-8000-000000000002', 'moto_standard',
            'POINT(-82.3597 23.1352)', 'POINT(-82.3830 23.1415)', 2240);
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  END;
  PERFORM rehearsal.t('N3 without a session, too', v_detail = 'service_type_inactive', v_detail);
END $$;
SELECT rehearsal.t('N4 another service is still requested', rehearsal.request('f4', 'auto_standard', 3500) ? 'id');
INSERT INTO rehearsal.r SELECT 'N5', rehearsal.request('f5', 'no_such_service');
SELECT rehearsal.t('N5 a service that does not exist is the foreign key''s, as before',
                   (SELECT j ->> 'err' FROM rehearsal.r WHERE k = 'N5') LIKE '%foreign key%', (SELECT j::text FROM rehearsal.r WHERE k = 'N5'));
SELECT rehearsal.service('moto_deportiva', false);
SELECT rehearsal.t('N6 Moto Deportiva keeps its own answer', rehearsal.request('f6', 'moto_deportiva', 900) ->> 'detail' = 'moto_deportiva_unavailable');
SELECT rehearsal.service('moto_standard', true);
SELECT rehearsal.t('N7 turned on again, it is requested again', rehearsal.request('f7') ? 'id');
SELECT rehearsal.t('N7 with its price contract', (SELECT total FROM public.ride_pricing_snapshots
                   WHERE ride_id = 'b0000000-0000-4000-8000-0000000000f7' AND snapshot_type = 'estimate') = 2240);

-- ── P. Turned off in the middle of the request ──────────────
-- The guard read "on" and the switch commits before the snapshot is written: a trigger that fires last
-- among the BEFORE ones does it here. The ride exists, so it keeps its price contract.
CREATE FUNCTION rehearsal.turn_off() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS
$$ BEGIN PERFORM rehearsal.service('moto_standard', false); RETURN NEW; END $$;
CREATE TRIGGER zzz_turn_off BEFORE INSERT ON public.rides FOR EACH ROW EXECUTE FUNCTION rehearsal.turn_off();
SELECT rehearsal.request('91');
DROP TRIGGER zzz_turn_off ON public.rides;
SELECT rehearsal.t('P1 a ride inserted as the service is turned off keeps its price contract',
                   (SELECT total FROM public.ride_pricing_snapshots
                    WHERE ride_id = 'b0000000-0000-4000-8000-000000000091' AND snapshot_type = 'estimate') = 2240, rehearsal.state('91'));

-- ── T. Support changes the type of a searching ride (unchanged) ──
SELECT rehearsal.t('T1 never to a service that is off',
  public._ride_service_change_error(rehearsal.ride('f4'), 'moto_standard', 2240) = 'service_type_unavailable');
SELECT rehearsal.t('T2 from a service that is off to one that is on',
  public._ride_service_change_error(rehearsal.ride('91'), 'auto_standard', 3500) IS NULL);

-- ── O. The rider taps again after a lost answer, and the service is off by then ──
-- Production's trigger, with its name; only here, because the other cases keep several rides at once.
UPDATE public.rides SET status = 'canceled' WHERE status NOT IN ('completed', 'canceled');
CREATE TRIGGER trg_enforce_one_active_ride_per_customer BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.enforce_one_active_ride_per_customer();
SELECT rehearsal.service('moto_standard', true);
SELECT rehearsal.request('01');
SELECT rehearsal.service('moto_standard', false);
INSERT INTO rehearsal.r SELECT 'O1', rehearsal.request('02');
SELECT rehearsal.t('O1 he is told about the ride he has, not about the service', (SELECT j ->> 'err' FROM rehearsal.r WHERE k = 'O1') = 'customer_has_active_ride',
                   (SELECT j::text FROM rehearsal.r WHERE k = 'O1'));
