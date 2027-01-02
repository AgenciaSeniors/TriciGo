-- Checks of the rehearsal of 00729 (TG-97). Each check that does not hold inserts a row into
-- rehearsal._t_fail; run.sh prints them as FAIL lines. Without the migration W1-W12 fail (there
-- is no get_my_wallet_transactions) and T1 fails (the canceled series counts every cancellation).
SET client_min_messages = warning;

-- People: Diego (driver), Rosa (rider), Ana (admin), the platform account, Óscar (another driver).
INSERT INTO public.users (id, role) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'driver'),
  ('a0000000-0000-4000-8000-000000000002', 'customer'),
  ('a0000000-0000-4000-8000-000000000003', 'admin'),
  ('00000000-0000-0000-0000-000000000001', 'customer'),
  ('d0000000-0000-4000-8000-000000000005', 'driver');
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('dd000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001'),
  ('dd000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000005');
INSERT INTO public.wallet_accounts (id, user_id, account_type) VALUES
  ('ac000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'tricicoin'),
  ('ac000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'customer_cash'),
  ('ac000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000001', 'platform_promotions'),
  ('ac000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000001', 'platform_fx_reserve'),
  ('ac000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000001', 'customer_cash');

-- Diego's tricicoin wallet, oldest first.
INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id,
                                        description, metadata, created_by, created_at) VALUES
  -- t1: the approval bonus, created by the admin who approved him (00691).
  ('70000000-0000-4000-8000-000000000001', 'driver_approval_bonus:d1', 'promo_credit', 'posted',
   'driver_approval_bonus', 'dd000000-0000-4000-8000-000000000001', 'Bono de aprobación de conductor',
   '{"driver_profile_id": "dd000000-0000-4000-8000-000000000001", "approved_by": "a0000000-0000-4000-8000-000000000003"}',
   'a0000000-0000-4000-8000-000000000003', now() - interval '5 hours'),
  -- t2: a commission he paid, created by him.
  ('70000000-0000-4000-8000-000000000002', 'cash_commission:r1', 'commission', 'posted',
   'ride', '11111111-0000-4000-8000-000000000001', 'Comisión viaje #1111',
   '{"ride_id": "11111111-0000-4000-8000-000000000001"}',
   'd0000000-0000-4000-8000-000000000001', now() - interval '4 hours'),
  -- t3: a gift from Rosa, created by her (send_gift, 00468).
  ('70000000-0000-4000-8000-000000000003', 'gift:g1', 'transfer_in', 'posted',
   'wallet_transfer', '99999999-0000-4000-8000-000000000001', 'Para la gasolina',
   '{"kind": "gift", "anchor_directives": [{"account_id": "ac000000-0000-4000-8000-000000000002", "unbacked_cup_delta": -200}]}',
   'a0000000-0000-4000-8000-000000000002', now() - interval '3 hours'),
  -- t4: an admin adjustment with an internal reason (admin_adjust_wallet, 00468).
  ('70000000-0000-4000-8000-000000000004', 'admin_adjust:x1', 'adjustment', 'posted',
   'admin_action', 'a0000000-0000-4000-8000-000000000003', 'Sospecha de fraude, revisar',
   '{"anchor_directives": [{"account_id": "ac000000-0000-4000-8000-000000000001", "unbacked_cup_delta": 100}]}',
   'a0000000-0000-4000-8000-000000000003', now() - interval '2 hours'),
  -- t5: Rosa's own payment: no entry on Diego's wallet.
  ('70000000-0000-4000-8000-000000000005', 'ride_payment:r9', 'ride_payment', 'posted',
   'ride', '11111111-0000-4000-8000-000000000009', 'Pago viaje #9999', NULL,
   'a0000000-0000-4000-8000-000000000002', now() - interval '90 minutes'),
  -- t6: the daily FX revaluation, created by the platform account.
  ('70000000-0000-4000-8000-000000000006', 'fx:d1:2026-12-06', 'fx_revaluation', 'posted',
   'fx_revaluation', NULL, 'Ajuste por tipo de cambio', '{"rate": 980, "delta_cup": 15}',
   '00000000-0000-0000-0000-000000000001', now() - interval '1 hour'),
  -- t7: a gift from an admin (admin_send_gift, 00415): kind 'gift' but reference_type 'admin_action'.
  ('70000000-0000-4000-8000-000000000007', 'admin_gift:a1', 'promo_credit', 'posted',
   'admin_action', 'a0000000-0000-4000-8000-000000000003', 'Gracias por la queja de ayer',
   '{"kind": "gift", "admin": true}',
   'a0000000-0000-4000-8000-000000000003', now() - interval '30 minutes');
INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) VALUES
  ('70000000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-000000000003', -5000, -5000),
  ('70000000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-000000000001', 5000, 5000),
  ('70000000-0000-4000-8000-000000000002', 'ac000000-0000-4000-8000-000000000001', -390, 4610),
  ('70000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-000000000002', -200, 800),
  ('70000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-000000000001', 200, 4810),
  ('70000000-0000-4000-8000-000000000004', 'ac000000-0000-4000-8000-000000000001', 100, 4910),
  ('70000000-0000-4000-8000-000000000005', 'ac000000-0000-4000-8000-000000000002', -1000, -200),
  ('70000000-0000-4000-8000-000000000006', 'ac000000-0000-4000-8000-000000000004', -15, -15),
  ('70000000-0000-4000-8000-000000000006', 'ac000000-0000-4000-8000-000000000001', 15, 4925),
  ('70000000-0000-4000-8000-000000000007', 'ac000000-0000-4000-8000-000000000003', -50, -5050),
  ('70000000-0000-4000-8000-000000000007', 'ac000000-0000-4000-8000-000000000001', 50, 4975);

-- 1005 small movements on Diego's other wallet, for the page cap.
INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, created_by, created_at)
SELECT ('72000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'many:' || g, 'adjustment', 'posted',
       'd0000000-0000-4000-8000-000000000001', now() - make_interval(secs => g)
  FROM generate_series(1, 1005) g;
INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
SELECT ('72000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'ac000000-0000-4000-8000-000000000005', 1, g
  FROM generate_series(1, 1005) g;

-- Diego's rides, all two days ago: one completed and six canceled, three of them by him (two exempt).
INSERT INTO public.rides (id, driver_id, customer_id, status, created_at, accepted_at, completed_at, canceled_at, canceled_by,
                          cancellation_reason, cancellation_reason_code)
SELECT v.id::uuid, v.driver::uuid, 'a0000000-0000-4000-8000-000000000002', v.status::public.ride_status,
       now() - interval '2 days' - interval '11 minutes', now() - interval '2 days' - interval '10 minutes',
       v.completed_at, v.canceled_at, v.canceled_by::uuid, v.reason, v.code
FROM (VALUES
  ('11111111-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-000000000001', 'completed',
   now() - interval '2 days', NULL::timestamptz, NULL, NULL, NULL),
  -- canceled by Diego
  ('11111111-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-000000000001', 'canceled',
   NULL, now() - interval '2 days', 'd0000000-0000-4000-8000-000000000001', 'driver_delay', 'driver_delay'),
  -- canceled by the rider
  ('11111111-0000-4000-8000-000000000003', 'dd000000-0000-4000-8000-000000000001', 'canceled',
   NULL, now() - interval '2 days', 'a0000000-0000-4000-8000-000000000002', 'changed_plans', 'changed_plans'),
  -- canceled by an admin
  ('11111111-0000-4000-8000-000000000004', 'dd000000-0000-4000-8000-000000000001', 'canceled',
   NULL, now() - interval '2 days', 'a0000000-0000-4000-8000-000000000003', 'admin', NULL),
  -- canceled by the system
  ('11111111-0000-4000-8000-000000000005', 'dd000000-0000-4000-8000-000000000001', 'canceled',
   NULL, now() - interval '2 days', NULL, NULL, NULL),
  -- canceled by Diego because the rider did not show up (exempt, 00486), and with the old app's text
  ('11111111-0000-4000-8000-000000000007', 'dd000000-0000-4000-8000-000000000001', 'canceled',
   NULL, now() - interval '2 days', 'd0000000-0000-4000-8000-000000000001', 'no_show', 'no_show'),
  ('11111111-0000-4000-8000-000000000008', 'dd000000-0000-4000-8000-000000000001', 'canceled',
   NULL, now() - interval '2 days', 'd0000000-0000-4000-8000-000000000001', 'passenger_no_show', NULL),
  -- Óscar's, canceled by Óscar
  ('11111111-0000-4000-8000-000000000006', 'dd000000-0000-4000-8000-000000000005', 'canceled',
   NULL, now() - interval '2 days', 'd0000000-0000-4000-8000-000000000005', NULL, NULL)
) AS v(id, driver, status, completed_at, canceled_at, canceled_by, reason, code);

-- ── The wallet list, as Diego ──────────────────────────────────────────────────────────────────
DO $w$
DECLARE
  c_diego  constant text := 'd0000000-0000-4000-8000-000000000001';
  c_wallet constant uuid := 'ac000000-0000-4000-8000-000000000001';
  v_exists boolean := to_regprocedure('public.get_my_wallet_transactions(uuid, integer, integer)') IS NOT NULL;
  v_ids    uuid[];
  v_sum    bigint;
  v_rows   jsonb;
  r        jsonb;
  v_n      integer;
  v_state  text;
  v_detail text;
  v_direct integer;
BEGIN
  -- W0: lt_select does not change: a direct read still hides what someone else created.
  PERFORM set_config('request.jwt.claim.sub', c_diego, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_direct FROM public.ledger_transactions lt
   WHERE EXISTS (SELECT 1 FROM public.ledger_entries le WHERE le.transaction_id = lt.id AND le.account_id = c_wallet);
  RESET ROLE;
  IF v_direct IS DISTINCT FROM 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('W0 a direct read of ledger_transactions is unchanged',
      format('Diego reads %s of his wallet''s transactions directly; expected 1 (his own commission)', v_direct));
  END IF;

  IF NOT v_exists THEN
    INSERT INTO rehearsal._t_fail VALUES ('W1 get_my_wallet_transactions exists', NULL);
    RETURN;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', c_diego, true);
  SET LOCAL ROLE authenticated;
  SELECT jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC, t.id DESC) INTO v_rows
    FROM public.get_my_wallet_transactions(c_wallet, 20, 0) t;
  RESET ROLE;

  -- W2: every transaction with an entry on his wallet, newest first, and not Rosa's own payment.
  SELECT array_agg((x ->> 'id')::uuid ORDER BY ord) INTO v_ids
    FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS e(x, ord);
  IF v_ids IS DISTINCT FROM ARRAY['70000000-0000-4000-8000-000000000007',
                                  '70000000-0000-4000-8000-000000000006', '70000000-0000-4000-8000-000000000004',
                                  '70000000-0000-4000-8000-000000000003', '70000000-0000-4000-8000-000000000002',
                                  '70000000-0000-4000-8000-000000000001']::uuid[] THEN
    INSERT INTO rehearsal._t_fail VALUES ('W2 the list has every movement of his wallet, newest first', v_ids::text);
  END IF;

  -- W3: the list adds up to what get_wallet_summary sums (every entry of the wallet): 4975.
  SELECT sum((en ->> 'amount')::bigint) INTO v_sum
    FROM jsonb_array_elements(v_rows) x, jsonb_array_elements(x -> 'ledger_entries') en;
  IF v_sum IS DISTINCT FROM 4975 THEN
    INSERT INTO rehearsal._t_fail VALUES ('W3 the list adds up to the wallet''s entries', format('sum %s; expected 4975', v_sum));
  END IF;

  -- W4: only his own entries, with the fields the lists read: the bonus shows +5000, not the
  -- platform's -5000, and no balance_after (the CSV's Balance column stays blank, as before).
  SELECT x -> 'ledger_entries' INTO r FROM jsonb_array_elements(v_rows) x
   WHERE x ->> 'id' = '70000000-0000-4000-8000-000000000001';
  IF r IS DISTINCT FROM '[{"amount": 5000, "account_id": "ac000000-0000-4000-8000-000000000001"}]'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('W4 only his entries come back', r::text);
  END IF;

  -- W5: the bonus, written by staff: no staff id anywhere, no description, no metadata.
  SELECT x INTO r FROM jsonb_array_elements(v_rows) x WHERE x ->> 'id' = '70000000-0000-4000-8000-000000000001';
  IF r ->> 'description' IS DISTINCT FROM '' OR r -> 'reference_id' IS DISTINCT FROM 'null'::jsonb OR r -> 'created_by' IS DISTINCT FROM 'null'::jsonb
     OR r -> 'idempotency_key' IS DISTINCT FROM 'null'::jsonb OR r -> 'metadata' IS DISTINCT FROM 'null'::jsonb OR r ->> 'type' IS DISTINCT FROM 'promo_credit'
     OR r ->> 'reference_type' IS DISTINCT FROM 'driver_approval_bonus' THEN
    INSERT INTO rehearsal._t_fail VALUES ('W5 the bonus row hides what staff wrote', r::text);
  END IF;

  -- W6: the admin adjustment: the internal reason and the admin's id stay hidden.
  SELECT x INTO r FROM jsonb_array_elements(v_rows) x WHERE x ->> 'id' = '70000000-0000-4000-8000-000000000004';
  IF r ->> 'description' IS DISTINCT FROM '' OR r -> 'reference_id' IS DISTINCT FROM 'null'::jsonb OR r -> 'created_by' IS DISTINCT FROM 'null'::jsonb OR r -> 'metadata' IS DISTINCT FROM 'null'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('W6 the admin reason stays hidden', r::text);
  END IF;

  -- W7: the gift: Rosa's note shows, metadata keeps only the kind (not her wallet).
  SELECT x INTO r FROM jsonb_array_elements(v_rows) x WHERE x ->> 'id' = '70000000-0000-4000-8000-000000000003';
  IF r ->> 'description' IS DISTINCT FROM 'Para la gasolina' OR r -> 'metadata' IS DISTINCT FROM '{"kind": "gift"}'::jsonb
     OR r -> 'reference_id' IS DISTINCT FROM 'null'::jsonb OR r -> 'created_by' IS DISTINCT FROM 'null'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('W7 the gift shows the note and only the kind', r::text);
  END IF;

  -- W8: his own commission comes back whole, as lt_select shows it.
  SELECT x INTO r FROM jsonb_array_elements(v_rows) x WHERE x ->> 'id' = '70000000-0000-4000-8000-000000000002';
  IF r ->> 'description' IS DISTINCT FROM 'Comisión viaje #1111' OR r ->> 'created_by' IS DISTINCT FROM c_diego
     OR r ->> 'reference_id' IS DISTINCT FROM '11111111-0000-4000-8000-000000000001' OR r ->> 'idempotency_key' IS DISTINCT FROM 'cash_commission:r1'
     OR r -> 'metadata' IS DISTINCT FROM '{"ride_id": "11111111-0000-4000-8000-000000000001"}'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('W8 his own row comes back whole', r::text);
  END IF;

  -- W13: an admin gift's note stays hidden (admin_action), kind kept for the label.
  SELECT x INTO r FROM jsonb_array_elements(v_rows) x WHERE x ->> 'id' = '70000000-0000-4000-8000-000000000007';
  IF r ->> 'description' IS DISTINCT FROM '' OR r -> 'metadata' IS DISTINCT FROM '{"kind": "gift"}'::jsonb
     OR r -> 'created_by' IS DISTINCT FROM 'null'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('W13 an admin gift keeps its note hidden', r::text);
  END IF;
  -- W14: a fixed system text someone else wrote (FX) is not passed on either.
  SELECT x INTO r FROM jsonb_array_elements(v_rows) x WHERE x ->> 'id' = '70000000-0000-4000-8000-000000000006';
  IF r ->> 'description' IS DISTINCT FROM '' OR r -> 'metadata' IS DISTINCT FROM 'null'::jsonb THEN
    INSERT INTO rehearsal._t_fail VALUES ('W14 only gift notes come from other people', r::text);
  END IF;

  -- W15: the rule follows the row, not the writer's role today: with Ana out of the team, her
  -- internal reason stays hidden.
  UPDATE public.users SET role = 'customer' WHERE id = 'a0000000-0000-4000-8000-000000000003';
  PERFORM set_config('request.jwt.claim.sub', c_diego, true);
  SET LOCAL ROLE authenticated;
  SELECT to_jsonb(t) INTO r FROM public.get_my_wallet_transactions(c_wallet, 20, 0) t
   WHERE t.id = '70000000-0000-4000-8000-000000000004';
  RESET ROLE;
  UPDATE public.users SET role = 'admin' WHERE id = 'a0000000-0000-4000-8000-000000000003';
  IF r ->> 'description' IS DISTINCT FROM '' THEN
    INSERT INTO rehearsal._t_fail VALUES ('W15 a former admin''s reason stays hidden', r::text);
  END IF;

  -- W9: pages: two at a time, the second page starts where the first ended.
  PERFORM set_config('request.jwt.claim.sub', c_diego, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(t.id ORDER BY t.created_at DESC, t.id DESC) INTO v_ids FROM public.get_my_wallet_transactions(c_wallet, 2, 2) t;
  SELECT count(*) INTO v_n FROM public.get_my_wallet_transactions('ac000000-0000-4000-8000-000000000005', 5000, 0);
  RESET ROLE;
  IF v_ids IS DISTINCT FROM ARRAY['70000000-0000-4000-8000-000000000004', '70000000-0000-4000-8000-000000000003']::uuid[] THEN
    INSERT INTO rehearsal._t_fail VALUES ('W9 the second page of two', v_ids::text);
  END IF;
  -- W10: at most 1000 per call.
  IF v_n IS DISTINCT FROM 1000 THEN
    INSERT INTO rehearsal._t_fail VALUES ('W10 a page is at most 1000 rows', format('%s rows', v_n));
  END IF;

  -- W11: Rosa's wallet is not his.
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', c_diego, true);
    SET LOCAL ROLE authenticated;
    PERFORM * FROM public.get_my_wallet_transactions('ac000000-0000-4000-8000-000000000002', 20, 0);
    RESET ROLE;
    INSERT INTO rehearsal._t_fail VALUES ('W11 another person''s wallet is refused', 'no error');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL;
    RESET ROLE;
    IF v_state IS DISTINCT FROM '42501' OR v_detail IS DISTINCT FROM 'wallet_txns_not_owner' THEN
      INSERT INTO rehearsal._t_fail VALUES ('W11 another person''s wallet is refused', format('%s %s', v_state, v_detail));
    END IF;
  END;

  -- W12: no session, no list; anon cannot run it at all.
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    SET LOCAL ROLE authenticated;
    PERFORM * FROM public.get_my_wallet_transactions(c_wallet, 20, 0);
    RESET ROLE;
    INSERT INTO rehearsal._t_fail VALUES ('W12 without a session it refuses', 'no error');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL;
    RESET ROLE;
    IF v_state IS DISTINCT FROM '42501' OR v_detail IS DISTINCT FROM 'wallet_txns_unauthenticated' THEN
      INSERT INTO rehearsal._t_fail VALUES ('W12 without a session it refuses', format('%s %s', v_state, v_detail));
    END IF;
  END;
  IF has_function_privilege('anon', 'public.get_my_wallet_transactions(uuid, integer, integer)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('W12 anon cannot run it', NULL);
  END IF;
END
$w$;

-- ── The 30-day trend ───────────────────────────────────────────────────────────────────────────
DO $t$
DECLARE
  v_day date := (now() - interval '2 days')::date;
  v_completed integer;
  v_canceled integer;
  v_days integer;
  v_other integer;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000001', true);
  SET LOCAL ROLE authenticated;
  SELECT completed_count, canceled_count INTO v_completed, v_canceled
    FROM public.get_driver_performance_trend('dd000000-0000-4000-8000-000000000001', 30) WHERE day = v_day;
  SELECT count(*) INTO v_days FROM public.get_driver_performance_trend('dd000000-0000-4000-8000-000000000001', 30);
  SELECT canceled_count INTO v_other
    FROM public.get_driver_performance_trend('dd000000-0000-4000-8000-000000000005', 30) WHERE day = v_day;
  RESET ROLE;

  -- T1: of his six canceled trips, only the one he canceled without an exempt reason counts.
  IF v_canceled IS DISTINCT FROM 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T1 the canceled series counts only his own cancellations',
      format('canceled %s; expected 1', v_canceled));
  END IF;
  -- T2: the completed series and the length do not change; Óscar's own cancellation still counts.
  IF v_completed IS DISTINCT FROM 1 OR v_days IS DISTINCT FROM 31 OR v_other IS DISTINCT FROM 1 THEN
    INSERT INTO rehearsal._t_fail VALUES ('T2 the rest of the series is unchanged',
      format('completed %s over %s days, Óscar canceled %s; expected 1, 31, 1', v_completed, v_days, v_other));
  END IF;
  -- T3: the body is the patched one, it stays SECURITY INVOKER, and the grants did not move.
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_driver_performance_trend(uuid, integer)'::regprocedure)
       IS DISTINCT FROM '6f70adac7a7a2f2f2d2def117bef23d3' THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 get_driver_performance_trend has the patched body', NULL);
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_driver_performance_trend(uuid, integer)'::regprocedure) THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 it stays SECURITY INVOKER', NULL);
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_driver_performance_trend(uuid, integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_driver_performance_trend(uuid, integer)', 'EXECUTE') THEN
    INSERT INTO rehearsal._t_fail VALUES ('T3 the grants are unchanged', NULL);
  END IF;
END
$t$;
