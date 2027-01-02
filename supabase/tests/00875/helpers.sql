-- What the checks (tests.sql) and the races (races.sh) of the 00875 rehearsal use, on top of the ones of 00873: a shipment of
-- company A at 1,185 CUP (1,007 for the driver, 178 of commission). With 300 of waiting it is 1,485: 1,262, 223 and 300 pending.
\ir ../00873/helpers.sql
-- Without the migration the checks have to fail, not the helpers.
SET check_function_bodies = off;
CREATE FUNCTION rehearsal.done(n integer DEFAULT 1, p_wait integer DEFAULT 0) RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  PERFORM rehearsal.on_way(n);
  UPDATE public.rides SET wait_time_charge_cup = p_wait WHERE id = rehearsal.ride(n);
  PERFORM rehearsal.deliver(rehearsal.ride(n), n); PERFORM rehearsal.act_as('');
  DELETE FROM public.http_calls;
  RETURN 'delivered'; END $$;
-- A dispute of Cora about her shipment, or about a ride of hers that no business pays.
CREATE FUNCTION rehearsal.dispute(p_ride uuid) RETURNS text LANGUAGE sql AS $$
  INSERT INTO public.ride_disputes (id, ride_id, opened_by, respondent_id, reason, description)
  VALUES ('dddddddd-0000-4000-8000-000000000001', p_ride, 'c0000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000006', 'overcharge', 'Costó de más') RETURNING status $$;
CREATE FUNCTION rehearsal.her_own_ride() RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_ride uuid := '99999999-0000-4000-8000-000000000001';
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.rides (id, customer_id, payment_method, service_type, ride_mode, status, pickup_location, dropoff_location, final_fare_trc, final_fare_cup)
  VALUES (v_ride, 'c0000000-0000-4000-8000-000000000003', 'tricicoin', 'moto_standard', 'passenger', 'completed',
    ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), 2000, 2000);
  SET LOCAL session_replication_role = origin;
  RETURN v_ride; END $$;
CREATE FUNCTION rehearsal.refund(p_amount integer, p_by text DEFAULT 'e0000000-0000-4000-8000-000000000005') RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN public.process_dispute_refund('dddddddd-0000-4000-8000-000000000001', p_by::uuid, p_amount, 'partial_refund', 'Se cobró de más') IS NOT NULL THEN 'refunded' END $$;
-- Forgiven / given back / what it costs now / whether it was the same call again.
CREATE FUNCTION rehearsal.fix(p_amount integer, p_cost integer, k integer DEFAULT 1, n integer DEFAULT 1, p_claim uuid DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('/', q ->> 'forgiven_cup', q ->> 'refunded_cup', q ->> 'cost_cup', q ->> 'repeated')
  FROM public.admin_correct_business_charge(rehearsal.ride(n), p_amount, p_cost, 'El conductor no esperó tanto', ('55555555-0000-4000-8000-0000000000' || lpad(k::text, 2, '0'))::uuid, p_claim) q $$;
CREATE FUNCTION rehearsal.claim(p_kind text DEFAULT 'lost', k integer DEFAULT 1, n integer DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws('/', q ->> 'status', q ->> 'repeated')
  FROM public.open_business_claim(rehearsal.ride(n), p_kind, 'El paquete no aparece por ningún lado', ('cccccccc-0000-4000-8000-00000000000' || k)::uuid) q $$;
CREATE FUNCTION rehearsal.answer(p_from text, p_to text, p_text text DEFAULT 'Lo revisamos con el conductor', k integer DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT public.ops_answer_business_claim(('cccccccc-0000-4000-8000-00000000000' || k)::uuid, p_from, p_to, p_text) ->> 'status' $$;
-- 21 more admins of company A, with ids before the one of everybody else.
CREATE FUNCTION rehearsal.more_admins() RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO public.users (id, role, full_name) SELECT ('01000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'customer', 'Admin ' || i FROM generate_series(1, 21) i;
  INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by)
  SELECT 'aaaaaaaa-0000-4000-8000-00000000000a', ('01000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'admin', 'a0000000-0000-4000-8000-000000000001' FROM generate_series(1, 21) i;
  RETURN 'more'; END $$;
-- Who was told, by the last figure of their id.
CREATE FUNCTION rehearsal.heard(p_title text) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(right(u.id, 1), ',' ORDER BY u.id), 'nobody') FROM public.http_calls c
  CROSS JOIN LATERAL jsonb_array_elements_text(c.body -> 'user_ids') u(id) WHERE c.body ->> 'title' = p_title $$;
