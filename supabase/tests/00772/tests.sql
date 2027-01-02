-- Complete rides through the production trigger; pg_net only records the outgoing payload.
INSERT INTO public.users (id, email, full_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'rider@x.test', 'Test Rider');
INSERT INTO public.rides (id, customer_id, status, service_type, payment_method,
                          pickup_address, dropoff_address, final_fare_cup, tip_amount)
VALUES
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   'in_progress', 'moto_standard', 'cash', 'Tip pickup', 'Tip destination', 2400, 100),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
   'in_progress', 'moto_standard', 'cash', 'Null tip pickup', 'Null tip destination', 2400, NULL);
UPDATE public.rides SET status = 'completed', completed_at = '2026-12-12T15:30:00Z';

DO $t$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_queued jsonb;
  v_built jsonb;
  v_tip integer;
BEGIN
  IF (SELECT count(*) FROM net.http_request_queue WHERE body->>'template' = 'ride_receipt') <> 2 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 trigger queues two passenger receipts', NULL);
  END IF;
  FOR v_ride IN SELECT * FROM public.rides LOOP
    SELECT body->'data' INTO v_queued FROM net.http_request_queue
    WHERE body->>'template' = 'ride_receipt'
      AND body->'data'->>'pickup_address' = v_ride.pickup_address;
    v_built := public._ride_receipt_email_data(v_ride.id);
    v_tip := CASE WHEN v_ride.id = 'b0000000-0000-4000-8000-000000000001' THEN 100 ELSE 0 END;
    IF v_queued IS NULL OR NOT v_queued @> jsonb_build_object('tip_amount', v_tip, 'final_fare', 2400) THEN
      INSERT INTO rehearsal._t_fail VALUES ('T2 trigger keeps fare and includes tip ' || v_tip, v_queued::text);
    END IF;
    IF v_built IS NULL OR NOT v_built @> jsonb_build_object('tip_amount', v_tip, 'final_fare', 2400) THEN
      INSERT INTO rehearsal._t_fail VALUES ('T3 manual receipt keeps fare and includes tip ' || v_tip, v_built::text);
    END IF;
    IF v_built IS DISTINCT FROM v_queued THEN
      INSERT INTO rehearsal._t_fail VALUES ('T4 manual and automatic data match for tip ' || v_tip,
        'trigger ' || coalesce(v_queued::text, 'NULL') || ' / manual ' || coalesce(v_built::text, 'NULL'));
    END IF;
  END LOOP;

  -- The exact targeted addition is the only body change, and catalog attributes stay intact.
  IF EXISTS (
    SELECT 1 FROM net.receipt_baseline b JOIN pg_proc p ON p.oid = b.oid
    WHERE p.prosrc IS DISTINCT FROM replace(b.prosrc,
      CASE WHEN p.proname = 'send_ride_receipt_email' THEN
        '      ''estimated_fare'',    NEW.estimated_fare_cup'
      ELSE '    ''estimated_fare'',    r.estimated_fare_cup' END,
      CASE WHEN p.proname = 'send_ride_receipt_email' THEN
        '      ''tip_amount'',        COALESCE(NEW.tip_amount, 0),' || chr(10) ||
        '      ''estimated_fare'',    NEW.estimated_fare_cup'
      ELSE '    ''tip_amount'',        COALESCE(r.tip_amount, 0),' || chr(10) ||
        '    ''estimated_fare'',    r.estimated_fare_cup' END)
      OR (p.proacl, p.prosecdef, p.proconfig, p.provolatile, p.prorettype, p.proargtypes, p.proowner)
         IS DISTINCT FROM
         (b.proacl, b.prosecdef, b.proconfig, b.provolatile, b.prorettype, b.proargtypes, b.proowner)
  ) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T5 only tip data changes, signature, security and grants stay intact', NULL);
  END IF;
END
$t$;
