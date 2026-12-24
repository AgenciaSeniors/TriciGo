-- Checks of the rehearsal of 00841. Every check of 00815 runs first: a ride that is not split keeps
-- its amount, its texts, who gets each push and when. Then the split rides (S): without the
-- migration they say the whole fare and run.sh none fails.
\ir ../00815/tests.sql

-- Completes a ride the rider c1 split, as complete_ride_and_pay does: the ride is marked completed
-- first and each accepted split is charged later in the same transaction. p_accepted and p_unanswered
-- are the shares (%) of the people who accepted and of those who did not answer; p_short is what the
-- first invitee's wallet lacked, which goes to cash and turns the ride mixed (00637).
CREATE FUNCTION pg_temp.complete_split(p_name text, p_fare integer, p_accepted numeric[],
                                       p_unanswered numeric[] DEFAULT '{}', p_short integer DEFAULT 0,
                                       p_driver uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE v_ride uuid := pg_temp.new_ride(p_name, 'arrived_at_destination', 'tricicoin', 'passenger', p_driver);
BEGIN
  UPDATE public.rides SET is_split = true WHERE id = v_ride;
  INSERT INTO public.ride_splits (ride_id, share_pct, accepted_at) SELECT v_ride, unnest(p_accepted), now();
  INSERT INTO public.ride_splits (ride_id, share_pct) SELECT v_ride, unnest(p_unanswered);
  UPDATE public.rides SET status = 'completed', final_fare_cup = p_fare WHERE id = v_ride;
  UPDATE public.ride_splits SET amount_trc = round(p_fare * share_pct / 100), payment_status = 'paid'
  WHERE ride_id = v_ride AND accepted_at IS NOT NULL;
  IF p_short > 0 THEN
    UPDATE public.ride_splits SET amount_trc = amount_trc - p_short
    WHERE id = (SELECT id FROM public.ride_splits WHERE ride_id = v_ride AND payment_status = 'paid' ORDER BY id LIMIT 1);
    UPDATE public.rides SET payment_method = 'mixed' WHERE id = v_ride;
  END IF;
  RETURN v_ride;
END
$f$;

-- 1) The cases, in one transaction. packages/utils/src/__tests__/fareSplit.test.ts has the same
-- fares and shares: the app ("Tu parte") and the push must say the same number.
DO $cases$
DECLARE
  c_driver constant uuid := '00000000-0000-0000-0000-0000000000d1';
  v_ride uuid;
BEGIN
  PERFORM pg_temp.complete_split('S1', 2974, ARRAY[50], p_driver => c_driver);
  PERFORM pg_temp.complete_split('S2', 1000, ARRAY[33.33, 33.33]);
  PERFORM pg_temp.complete_split('S3', 2975, ARRAY[50]);
  PERFORM pg_temp.complete_split('S4', 2974, ARRAY[33.33], ARRAY[33.33]);
  PERFORM pg_temp.complete_split('S5', 2974, '{}', ARRAY[50]);
  PERFORM pg_temp.complete_split('S6', 2974, ARRAY[50], p_short => 1000);
  PERFORM pg_temp.complete_split('S7', 2974, ARRAY[100]);

  -- S8: the ride ended in cash, so nobody but the rider was charged: the accepted split is not paid.
  v_ride := pg_temp.new_ride('S8', 'arrived_at_destination', 'cash');
  UPDATE public.rides SET is_split = true WHERE id = v_ride;
  INSERT INTO public.ride_splits (ride_id, share_pct, accepted_at) VALUES (v_ride, 50, now());
  UPDATE public.rides SET status = 'completed', final_fare_cup = 2974 WHERE id = v_ride;
END
$cases$;

-- S9: only a split ride reads ride_splits. The push goes out in the commit, where statement_timeout
-- does not run: a lock on ride_splits must not hold the commit of every other ride. Without the
-- table the read fails, so the push of a ride that is not split must still go out.
DO $no_table$
BEGIN
  ALTER TABLE public.ride_splits RENAME TO ride_splits_away;
  PERFORM pg_temp.complete('S9', 2974, 'tricicoin');
  SET CONSTRAINTS public.trg_push_ride_completed IMMEDIATE; -- what the commit would do
  ALTER TABLE public.ride_splits_away RENAME TO ride_splits;
END
$no_table$;

-- 2) The checks, after the commit that sent the pushes.
DO $checks$
DECLARE
  c_end constant text := '. ¡Gracias por viajar con TriciGo!';
  v_src text;
BEGIN
  PERFORM pg_temp.expect('S1 half of the fare, and the driver push as always', pg_temp.pushes('S1'),
    'c1: Viaje completado | Pago: 1,487 TriciCoin' || c_end || ' + a1: Viaje completado | Viaje completado. ¡Revisa tus ganancias!');
  PERFORM pg_temp.expect('S2 three people: each part is rounded, the rider pays the rest', pg_temp.pushes('S2'), 'c1: Viaje completado | Pago: 334 TriciCoin' || c_end);
  PERFORM pg_temp.expect('S3 an odd fare: the half goes to the invitee', pg_temp.pushes('S3'), 'c1: Viaje completado | Pago: 1,487 TriciCoin' || c_end);
  PERFORM pg_temp.expect('S4 the part of who did not answer is the rider''s', pg_temp.pushes('S4'), 'c1: Viaje completado | Pago: 1,983 TriciCoin' || c_end);
  PERFORM pg_temp.expect('S5 nobody accepted: the whole fare', pg_temp.pushes('S5'), 'c1: Viaje completado | Pago: 2,974 TriciCoin' || c_end);
  PERFORM pg_temp.expect('S6 the cash an invitee lacked is not the rider''s', pg_temp.pushes('S6'), 'c1: Viaje completado | Pago: 1,487 CUP' || c_end);
  PERFORM pg_temp.expect('S7 the rider pays nothing: no amount', pg_temp.pushes('S7'), 'c1: Viaje completado | Tu viaje ha terminado. ¡Gracias!');
  PERFORM pg_temp.expect('S8 a split nobody was charged for', pg_temp.pushes('S8'), 'c1: Viaje completado | Pago: 2,974 CUP' || c_end);
  PERFORM pg_temp.expect('S9 a ride that is not split does not read ride_splits', pg_temp.pushes('S9'), 'c1: Viaje completado | Pago: 2,974 TriciCoin' || c_end);

  -- S10: the data still carries the fare of the ride, under the name it always had.
  PERFORM pg_temp.expect('S10 the data keeps the fare of the ride',
    (SELECT c.body->'data'->>'final_fare_cup' FROM net._calls c JOIN _case k ON c.body->'data'->>'ride_id' = k.ride::text WHERE k.name = 'S2'), '1000');

  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure;
  PERFORM pg_temp.expect('S11 mark of 00841', (position('-- 00841' IN v_src) > 0)::text, 'true');
END
$checks$;
