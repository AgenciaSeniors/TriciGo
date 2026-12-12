-- Checks of 00738. Each failed one leaves a row in rehearsal._t_fail.
CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

INSERT INTO public.users (id, role, full_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'operator', 'Lete'),
  ('a0000000-0000-4000-8000-000000000002', 'admin', 'Ana Admin'),
  ('a0000000-0000-4000-8000-000000000003', 'marketing', 'Marta'),
  ('a0000000-0000-4000-8000-000000000004', 'customer', 'Pasajera'),
  ('a0000000-0000-4000-8000-000000000005', 'driver', 'Chofer'),
  ('a0000000-0000-4000-8000-000000000006', 'driver', 'Otro chofer');
INSERT INTO public.driver_profiles (id, user_id, status) VALUES
  ('d0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000005', 'approved'),
  ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000006', 'approved');

-- ── The search cleanup. Every ride but the last was last watched 11 minutes ago. ──
INSERT INTO public.rides (id, customer_id, service_type, status, pickup_address, dropoff_address, searching_seen_at)
SELECT ('b0000000-0000-4000-8000-00000000000' || n)::uuid, 'a0000000-0000-4000-8000-000000000004', 'triciclo_basico',
       'searching', 'A', 'B', now() - CASE WHEN n = 9 THEN interval '1 minute' ELSE interval '11 minutes' END
FROM generate_series(1, 9) n;
INSERT INTO public.ride_assist (ride_id, owner_id, owner_assigned_at, owner_opened_at, help_requested_at) VALUES
  -- 1: nobody. 2: her owner opened it 9 minutes ago. 3: the server picked an owner who never opened it.
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', now() - interval '10 minutes', now() - interval '9 minutes', NULL),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', now() - interval '10 minutes', NULL, NULL),
  -- 4: opened 31 minutes ago. 5: the same, with an offer of support's running. 6: that offer ran out
  -- and the dispatch re-armed it. 7: the driver rejected it. 8: the rider asked for help (00628).
  ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', now() - interval '40 minutes', now() - interval '31 minutes', NULL),
  ('b0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', now() - interval '40 minutes', now() - interval '31 minutes', NULL),
  ('b0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', now() - interval '40 minutes', now() - interval '31 minutes', NULL),
  ('b0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', now() - interval '40 minutes', now() - interval '31 minutes', NULL),
  ('b0000000-0000-4000-8000-000000000008', NULL, NULL, NULL, now() - interval '9 minutes');
INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, offered_at, expires_at) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000005', 'pending', now() - interval '10 minutes', now() + interval '40 seconds'),
  ('b0000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000005', 'pending', now() - interval '10 minutes', now() + interval '1 minute'),
  ('b0000000-0000-4000-8000-000000000006', 'd0000000-0000-4000-8000-000000000005', 'pending', now() - interval '10 minutes', now() + interval '40 seconds'),
  ('b0000000-0000-4000-8000-000000000007', 'd0000000-0000-4000-8000-000000000005', 'rejected', now() - interval '10 minutes', now() + interval '1 minute');
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values, created_at) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'support_offer_ride', 'ride', 'b0000000-0000-4000-8000-000000000005',
   '{"mode":"rearmed","driver_profile_id":"d0000000-0000-4000-8000-000000000005"}', now() - interval '1 minute'),
  ('a0000000-0000-4000-8000-000000000001', 'support_offer_ride', 'ride', 'b0000000-0000-4000-8000-000000000006',
   '{"mode":"created","driver_profile_id":"d0000000-0000-4000-8000-000000000005"}', now() - interval '5 minutes'),
  ('a0000000-0000-4000-8000-000000000001', 'support_offer_ride', 'ride', 'b0000000-0000-4000-8000-000000000007',
   '{"mode":"rearmed","driver_profile_id":"d0000000-0000-4000-8000-000000000005"}', now() - interval '1 minute');

SELECT public.cleanup_orphan_searching_rides();
SELECT rehearsal.t('C' || right(r.id::text, 1) || ' ' || e.what, r.status::text = e.want, r.status::text)
FROM (VALUES
  (1, 'canceled',  'an abandoned search nobody attends is canceled, a dispatch offer or not'),
  (2, 'searching', 'a ride its support owner opened stays'),
  (3, 'canceled',  'an owner who never opened it does not keep it'),
  (4, 'canceled',  'opened more than 30 minutes ago does not keep it'),
  (5, 'searching', 'a running offer of support keeps it'),
  (6, 'canceled',  'an offer the dispatch re-armed later does not keep it'),
  (7, 'canceled',  'an offer the driver rejected does not keep it'),
  (8, 'searching', 'a ride whose rider asked for help still stays (00628)'),
  (9, 'searching', 'a search the rider watches stays')) AS e(n, want, what)
JOIN public.rides r ON r.id = ('b0000000-0000-4000-8000-00000000000' || e.n)::uuid;

-- ── The last time support sent an offer ──
INSERT INTO public.ride_offers (ride_id, driver_profile_id, status, offered_at, expires_at) VALUES
  ('b0000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000006', 'expired', now() - interval '8 minutes', now() - interval '7 minutes');
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values, created_at) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'support_offer_ride', 'ride', 'b0000000-0000-4000-8000-000000000005',
   '{"mode":"extended","driver_profile_id":"d0000000-0000-4000-8000-000000000005"}', now() - interval '10 seconds');
CREATE FUNCTION rehearsal.sent(p_driver text) RETURNS interval LANGUAGE sql AS $$
  SELECT now() - (o ->> 'last_sent_at')::timestamptz
  FROM jsonb_array_elements(public.admin_ride_assist_context('b0000000-0000-4000-8000-000000000005') -> 'offers') o
  WHERE o ->> 'driver_profile_id' = p_driver $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

BEGIN;
SET LOCAL request.jwt.claim.sub = 'a0000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT rehearsal.t('S1 a resent offer says when it was sent again, not when it was extended',
  rehearsal.sent('d0000000-0000-4000-8000-000000000005') BETWEEN interval '55 seconds' AND interval '90 seconds',
  rehearsal.sent('d0000000-0000-4000-8000-000000000005')::text);
SELECT rehearsal.t('S2 an offer support never resent keeps its first time',
  rehearsal.sent('d0000000-0000-4000-8000-000000000006') BETWEEN interval '8 minutes' AND interval '9 minutes',
  rehearsal.sent('d0000000-0000-4000-8000-000000000006')::text);
COMMIT;

-- ── The history of an account ──
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, created_at) VALUES
  ('a0000000-0000-4000-8000-000000000002', 'approve_driver', 'driver_profile', 'd0000000-0000-4000-8000-000000000005', NULL, now() - interval '4 days'),
  ('a0000000-0000-4000-8000-000000000001', 'suspend_driver', 'driver_profile', 'd0000000-0000-4000-8000-000000000005', 'Cobró de más', now() - interval '3 days'),
  ('a0000000-0000-4000-8000-000000000002', 'block_user', 'user', 'a0000000-0000-4000-8000-000000000005', 'Amenazas', now() - interval '2 days'),
  ('a0000000-0000-4000-8000-000000000002', 'adjust_wallet', 'user', 'a0000000-0000-4000-8000-000000000005', 'Dinero', now() - interval '1 day'),
  ('a0000000-0000-4000-8000-000000000002', 'block_user', 'user', 'a0000000-0000-4000-8000-000000000006', 'De otra persona', now());

CREATE FUNCTION rehearsal.history(p_sub text, p_role text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_sub, true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE $q$SELECT string_agg(h.action || ':' || coalesce(h.reason, '') || ':' || coalesce(h.actor_name, ''), '|' ORDER BY h.created_at DESC)
               FROM public.ops_account_history('a0000000-0000-4000-8000-000000000005') h$q$ INTO v;
  EXCEPTION WHEN OTHERS THEN v := SQLSTATE;
  END;
  RESET ROLE;
  RETURN v;
END $$;
SELECT rehearsal.t('H1 an operator reads who, why and in what order, and only blocks and driver decisions', v = 
  'block_user:Amenazas:Ana Admin|suspend_driver:Cobró de más:Lete|approve_driver::Ana Admin', v)
FROM rehearsal.history('a0000000-0000-4000-8000-000000000001', 'authenticated') v;
SELECT rehearsal.t('H2 an admin reads the same', v LIKE 'block_user:%approve_driver::Ana Admin', v)
FROM rehearsal.history('a0000000-0000-4000-8000-000000000002', 'authenticated') v;
SELECT rehearsal.t('H3 marketing is refused', v = '42501', v)
FROM rehearsal.history('a0000000-0000-4000-8000-000000000003', 'authenticated') v;
SELECT rehearsal.t('H4 the person is refused their own history', v = '42501', v)
FROM rehearsal.history('a0000000-0000-4000-8000-000000000005', 'authenticated') v;
SELECT rehearsal.t('H5 anon cannot run it, and the function is there', v = '42501' AND to_regprocedure('public.ops_account_history(uuid)') IS NOT NULL, v)
FROM rehearsal.history('', 'anon') v;
