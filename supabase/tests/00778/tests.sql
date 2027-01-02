-- Checks of the rehearsal of 00778 (TG-122). Each check that does not hold inserts a row into
-- rehearsal._t_fail; run.sh prints them as FAIL lines. Without the migration M0 fails (the
-- functions do not exist) and the rest is skipped.
SET client_min_messages = warning;

-- ── Helpers ──────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION rehearsal.ok(p_name text, p_cond boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail); END IF;
END $$;

-- Run one query as a role with a JWT subject; the rows as a json array, or {error, detail}.
CREATE FUNCTION rehearsal.as_user(p_sub text, p_role text, p_sql text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v jsonb;
  v_detail text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(p_sub, ''), true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(q)), ''[]''::jsonb) FROM (%s) q', p_sql) INTO v;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RETURN jsonb_build_object('error', SQLSTATE, 'detail', v_detail, 'message', SQLERRM);
  END;
  RETURN v;
END $$;
GRANT EXECUTE ON FUNCTION rehearsal.as_user(text, text, text), rehearsal.ok(text, boolean, text) TO PUBLIC;

CREATE FUNCTION rehearsal.mv(p_sub text, p_args text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user(p_sub, 'authenticated', 'SELECT * FROM public.get_my_wallet_movements(' || p_args || ')') $$;
-- The transaction ids of a result, in order.
CREATE FUNCTION rehearsal.ids(p jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(x ->> 'transaction_id', 2), ',' ORDER BY o), '')
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p) = 'array' THEN p ELSE '[]' END) WITH ORDINALITY e(x, o) $$;
CREATE FUNCTION rehearsal.nets(p jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(x ->> 'net_amount', ',' ORDER BY o), '')
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p) = 'array' THEN p ELSE '[]' END) WITH ORDINALITY e(x, o) $$;

-- ── People and wallets ───────────────────────────────────────────────────────────────────────
-- R rider, D driver (also owns a rider wallet), S second rider, U unrelated, N rider with no wallet,
-- staff: admin, operator, marketing, super_admin; the platform account.
INSERT INTO public.users (id, role, full_name) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'customer', 'Rosa Pérez'),
  ('d1000000-0000-4000-8000-000000000001', 'driver', 'Diego Gómez'),
  ('a1000000-0000-4000-8000-000000000002', 'customer', 'Sara León'),
  ('a1000000-0000-4000-8000-000000000003', 'customer', 'Ulises Mora'),
  ('a1000000-0000-4000-8000-000000000004', 'customer', 'Nora Díaz'),
  ('ad000000-0000-4000-8000-000000000001', 'admin', 'Ana Admin'),
  ('ad000000-0000-4000-8000-000000000002', 'operator', 'Omar Operador'),
  ('ad000000-0000-4000-8000-000000000003', 'marketing', 'Marta Marketing'),
  ('ad000000-0000-4000-8000-000000000004', 'super_admin', 'Saúl Super'),
  ('00000000-0000-0000-0000-000000000001', 'customer', 'TriciGo');

INSERT INTO public.wallet_accounts (id, user_id, account_type, balance, is_active) VALUES
  ('ac000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'customer_cash', 699, true),
  ('ac000000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000001', 'corporate_cash', 751, true),
  ('ac000000-0000-4000-8000-00000000000e', 'a1000000-0000-4000-8000-000000000001', 'driver_quota', 0, false),
  ('ac000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', 'tricicoin', 6025, true),
  ('ac000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000001', 'customer_cash', 200, true),
  ('ac000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000001', 'driver_cash', 300, false),
  ('ac000000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000001', 'driver_hold', 100, true),
  ('ac000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000002', 'customer_cash', 0, true),
  ('ac000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000003', 'customer_cash', -850, true),
  ('ac000000-0000-4000-8000-000000000008', '00000000-0000-0000-0000-000000000001', 'platform_promotions', -5000, true),
  ('ac000000-0000-4000-8000-000000000009', '00000000-0000-0000-0000-000000000001', 'platform_revenue', 300, true),
  ('ac000000-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000001', 'platform_fx_reserve', -100, true);

-- ── Transactions (the last two hex digits of the id name them in the checks) ─────────────────
INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id,
                                        description, metadata, created_by, created_at) VALUES
  -- 12: R's card recharge, created by R.
  ('70000000-0000-4000-8000-000000000012', 'recharge:pi1', 'recharge', 'posted', 'payment_intent',
   'bb000000-0000-4000-8000-000000000001', 'Recarga', NULL, 'a1000000-0000-4000-8000-000000000001', now() - interval '11 hours'),
  -- 14: U gifts D 900 (lands on D's tricicoin).
  ('70000000-0000-4000-8000-000000000014', 'gift:u-d', 'transfer_out', 'posted', 'wallet_transfer', NULL,
   'Gracias', '{"kind": "gift", "anchor_directives": [{"account_id": "ac000000-0000-4000-8000-000000000007"}]}',
   'a1000000-0000-4000-8000-000000000003', now() - interval '12 hours'),
  -- 01: D's approval bonus, created by the admin who approved him.
  ('70000000-0000-4000-8000-000000000001', 'driver_approval_bonus:d1', 'promo_credit', 'posted',
   'driver_approval_bonus', 'dd000000-0000-4000-8000-000000000001', 'Bono de aprobación de conductor',
   '{"approved_by": "ad000000-0000-4000-8000-000000000001"}', 'ad000000-0000-4000-8000-000000000001', now() - interval '10 hours'),
  -- 02: staff adjusts R by -1, single entry, with an internal reason.
  ('70000000-0000-4000-8000-000000000002', 'admin_adjust:r1', 'adjustment', 'posted', 'admin_action',
   'ad000000-0000-4000-8000-000000000001', 'Motivo interno: revisar',
   '{"anchor_directives": [{"account_id": "ac000000-0000-4000-8000-000000000001", "unbacked_cup_delta": -1}]}',
   'ad000000-0000-4000-8000-000000000001', now() - interval '9 hours'),
  -- 03: R gifts S 600; 04: staff reverses it.
  ('70000000-0000-4000-8000-000000000003', 'gift:r-s', 'transfer_out', 'posted', 'wallet_transfer', NULL,
   'Para el café', '{"kind": "gift", "anchor_directives": [{"account_id": "ac000000-0000-4000-8000-000000000006"}]}',
   'a1000000-0000-4000-8000-000000000001', now() - interval '8 hours'),
  ('70000000-0000-4000-8000-000000000004', 'gift_reversal:gt1', 'adjustment', 'posted', 'wallet_transfer',
   'cf000000-0000-4000-8000-000000000001', 'Reversión de regalo',
   '{"kind": "gift_reversal", "reversal_of": "cf000000-0000-4000-8000-000000000001"}',
   'ad000000-0000-4000-8000-000000000001', now() - interval '7 hours'),
  -- 05, 06: FX revaluation of R, +125 then -25, created by the platform.
  ('70000000-0000-4000-8000-000000000005', 'fx:r:1', 'fx_revaluation', 'posted', 'fx_revaluation', NULL,
   'Ajuste por tipo de cambio', '{"rate": 500}', '00000000-0000-0000-0000-000000000001', now() - interval '6 hours'),
  ('70000000-0000-4000-8000-000000000006', 'fx:r:2', 'fx_revaluation', 'posted', 'fx_revaluation', NULL,
   'Ajuste por tipo de cambio', '{"rate": 490}', '00000000-0000-0000-0000-000000000001', now() - interval '5 hours'),
  -- 07: mixed ride 1000 (cash 600, wallet 400): R pays 400 (created by D, who completed it);
  -- 08: the driver's side, +400 and -150 commission on his wallet.
  ('70000000-0000-4000-8000-000000000007', 'ride_payment:ride1', 'ride_payment', 'posted', 'ride',
   'e1000000-0000-4000-8000-000000000001', 'Pago viaje', NULL, 'd1000000-0000-4000-8000-000000000001', now() - interval '4 hours'),
  ('70000000-0000-4000-8000-000000000008', 'ride_payout:ride1', 'ride_payment', 'posted', 'ride',
   'e1000000-0000-4000-8000-000000000001', 'Viaje', NULL, 'd1000000-0000-4000-8000-000000000001', now() - interval '4 hours' + interval '1 second'),
  -- 09: cash commission 150 on D; 10: zero partial payment, +80 and -80; 11: a zero entry on R.
  ('70000000-0000-4000-8000-000000000009', 'cash_commission:ride2', 'commission', 'posted', 'ride',
   'e1000000-0000-4000-8000-000000000002', 'Comisión', NULL, 'd1000000-0000-4000-8000-000000000001', now() - interval '3 hours'),
  ('70000000-0000-4000-8000-000000000010', 'offset:d', 'adjustment', 'posted', NULL, NULL,
   '', NULL, 'd1000000-0000-4000-8000-000000000001', now() - interval '2 hours'),
  ('70000000-0000-4000-8000-000000000011', 'zero:r', 'ride_payment', 'posted', 'ride',
   'e1000000-0000-4000-8000-000000000003', '', NULL, 'a1000000-0000-4000-8000-000000000001', now() - interval '1 hour'),
  -- 13: U's own adjustment. 15: an old plain transfer on D's legacy driver_cash. 16: D's rider recharge.
  -- 17: a hold on D's driver_hold (not a personal wallet).
  ('70000000-0000-4000-8000-000000000013', 'adj:u', 'adjustment', 'posted', 'admin_action', NULL,
   'u', NULL, 'ad000000-0000-4000-8000-000000000001', now() - interval '30 minutes'),
  ('70000000-0000-4000-8000-000000000015', 'old:transfer', 'transfer_in', 'posted', NULL, NULL,
   'old', NULL, 'd1000000-0000-4000-8000-000000000001', now() - interval '20 days'),
  ('70000000-0000-4000-8000-000000000016', 'recharge:d', 'recharge', 'posted', 'payment_intent',
   'bb000000-0000-4000-8000-000000000002', '', NULL, 'd1000000-0000-4000-8000-000000000001', now() - interval '1 day'),
  ('70000000-0000-4000-8000-000000000017', 'hold:d', 'ride_hold', 'posted', 'ride', NULL,
   '', NULL, 'd1000000-0000-4000-8000-000000000001', now() - interval '1 day');

INSERT INTO public.ledger_entries (id, transaction_id, account_id, amount, balance_after) VALUES
  ('e0000000-0000-4000-8000-000000001201', '70000000-0000-4000-8000-000000000012', 'ac000000-0000-4000-8000-000000000001', 1000, 1000),
  ('e0000000-0000-4000-8000-000000001401', '70000000-0000-4000-8000-000000000014', 'ac000000-0000-4000-8000-000000000007', -900, -900),
  ('e0000000-0000-4000-8000-000000001402', '70000000-0000-4000-8000-000000000014', 'ac000000-0000-4000-8000-000000000002', 900, 900),
  ('e0000000-0000-4000-8000-000000000101', '70000000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-000000000008', -5000, -5000),
  ('e0000000-0000-4000-8000-000000000102', '70000000-0000-4000-8000-000000000001', 'ac000000-0000-4000-8000-000000000002', 5000, 5900),
  ('e0000000-0000-4000-8000-000000000201', '70000000-0000-4000-8000-000000000002', 'ac000000-0000-4000-8000-000000000001', -1, 999),
  ('e0000000-0000-4000-8000-000000000301', '70000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-000000000001', -600, 399),
  ('e0000000-0000-4000-8000-000000000302', '70000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-000000000006', 600, 600),
  ('e0000000-0000-4000-8000-000000000401', '70000000-0000-4000-8000-000000000004', 'ac000000-0000-4000-8000-000000000006', -600, 0),
  ('e0000000-0000-4000-8000-000000000402', '70000000-0000-4000-8000-000000000004', 'ac000000-0000-4000-8000-000000000001', 600, 999),
  ('e0000000-0000-4000-8000-000000000501', '70000000-0000-4000-8000-000000000005', 'ac000000-0000-4000-8000-00000000000a', -125, -125),
  ('e0000000-0000-4000-8000-000000000502', '70000000-0000-4000-8000-000000000005', 'ac000000-0000-4000-8000-000000000001', 125, 1124),
  ('e0000000-0000-4000-8000-000000000601', '70000000-0000-4000-8000-000000000006', 'ac000000-0000-4000-8000-00000000000a', 25, -100),
  ('e0000000-0000-4000-8000-000000000602', '70000000-0000-4000-8000-000000000006', 'ac000000-0000-4000-8000-000000000001', -25, 1099),
  ('e0000000-0000-4000-8000-000000000701', '70000000-0000-4000-8000-000000000007', 'ac000000-0000-4000-8000-000000000001', -400, 699),
  ('e0000000-0000-4000-8000-000000000702', '70000000-0000-4000-8000-000000000007', 'ac000000-0000-4000-8000-000000000009', 400, 400),
  ('e0000000-0000-4000-8000-000000000801', '70000000-0000-4000-8000-000000000008', 'ac000000-0000-4000-8000-000000000002', 400, 6300),
  ('e0000000-0000-4000-8000-000000000802', '70000000-0000-4000-8000-000000000008', 'ac000000-0000-4000-8000-000000000002', -150, 6150),
  ('e0000000-0000-4000-8000-000000000803', '70000000-0000-4000-8000-000000000008', 'ac000000-0000-4000-8000-000000000009', -250, 150),
  ('e0000000-0000-4000-8000-000000000901', '70000000-0000-4000-8000-000000000009', 'ac000000-0000-4000-8000-000000000002', -150, 6000),
  ('e0000000-0000-4000-8000-000000000902', '70000000-0000-4000-8000-000000000009', 'ac000000-0000-4000-8000-000000000009', 150, 300),
  ('e0000000-0000-4000-8000-000000001001', '70000000-0000-4000-8000-000000000010', 'ac000000-0000-4000-8000-000000000002', 80, 6080),
  ('e0000000-0000-4000-8000-000000001002', '70000000-0000-4000-8000-000000000010', 'ac000000-0000-4000-8000-000000000002', -80, 6000),
  ('e0000000-0000-4000-8000-000000001101', '70000000-0000-4000-8000-000000000011', 'ac000000-0000-4000-8000-000000000001', 0, 699),
  ('e0000000-0000-4000-8000-000000001301', '70000000-0000-4000-8000-000000000013', 'ac000000-0000-4000-8000-000000000007', 50, -850),
  ('e0000000-0000-4000-8000-000000001501', '70000000-0000-4000-8000-000000000015', 'ac000000-0000-4000-8000-000000000004', 300, 300),
  ('e0000000-0000-4000-8000-000000001601', '70000000-0000-4000-8000-000000000016', 'ac000000-0000-4000-8000-000000000003', 200, 200),
  ('e0000000-0000-4000-8000-000000001701', '70000000-0000-4000-8000-000000000017', 'ac000000-0000-4000-8000-000000000005', 100, 100);

-- 25 small adjustments on D's tricicoin between the gift (12 h ago) and the bonus (10 h ago);
-- the last two share a timestamp (a tie the cursor must not skip or repeat).
INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, created_by, created_at)
SELECT ('72000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'many:' || g, 'adjustment', 'posted',
       'd1000000-0000-4000-8000-000000000001', now() - interval '11 hours' + make_interval(mins => LEAST(g, 24))
  FROM generate_series(1, 25) g;
INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
SELECT ('72000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'ac000000-0000-4000-8000-000000000002', 1, g
  FROM generate_series(1, 25) g;

INSERT INTO public.wallet_transfers (id, from_user_id, to_user_id, amount, note, transaction_id, kind, reversed_at, reversal_of) VALUES
  ('cf000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002',
   600, 'Para el café', '70000000-0000-4000-8000-000000000003', 'gift', now() - interval '7 hours', NULL),
  ('cf000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001',
   600, 'Reversión de regalo', '70000000-0000-4000-8000-000000000004', 'gift_reversal', NULL, 'cf000000-0000-4000-8000-000000000001'),
  ('cf000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000001',
   900, 'Gracias', '70000000-0000-4000-8000-000000000014', 'gift', NULL, NULL);

-- ── M0: the functions exist (without the migration the rest is skipped) ──────────────────────
DO $m0$
BEGIN
  IF to_regprocedure('public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)') IS NULL
     OR to_regprocedure('public.get_my_wallet_history_accounts()') IS NULL
     OR to_regprocedure('public.get_my_month_ride_value()') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('M0 get_my_wallet_movements, get_my_wallet_history_accounts and get_my_month_ride_value exist', NULL);
  END IF;
END
$m0$;

-- The shared kind fixtures (kinds.psv), loaded by run.sh into rehearsal.kinds_raw.
DO $k$
DECLARE
  r record;
  v_kind text;
  v_group text;
  v_n integer := 0;
BEGIN
  IF to_regprocedure('public._wallet_movement_kind(text, text, text)') IS NULL THEN RETURN; END IF;
  FOR r IN SELECT split_part(line, '|', 1) t, nullif(split_part(line, '|', 2), '') ref, nullif(split_part(line, '|', 3), '') mk,
                  split_part(line, '|', 4) kind, nullif(split_part(line, '|', 5), '') grp
             FROM rehearsal.kinds_raw WHERE line <> '' AND line NOT LIKE '#%' LOOP
    v_n := v_n + 1;
    v_kind := public._wallet_movement_kind(r.t, r.ref, r.mk);
    v_group := public._wallet_movement_group(v_kind);
    PERFORM rehearsal.ok(format('K1 %s/%s/%s is %s in %s', r.t, r.ref, r.mk, r.kind, coalesce(r.grp, 'all only')),
      v_kind = r.kind AND v_group IS NOT DISTINCT FROM r.grp, format('got %s / %s', v_kind, v_group));
  END LOOP;
  PERFORM rehearsal.ok('K0 the kind fixtures were read', v_n >= 20, v_n::text);
END
$k$;

DO $m$
DECLARE
  c_r    constant text := 'a1000000-0000-4000-8000-000000000001';
  c_d    constant text := 'd1000000-0000-4000-8000-000000000001';
  c_s    constant text := 'a1000000-0000-4000-8000-000000000002';
  c_u    constant text := 'a1000000-0000-4000-8000-000000000003';
  c_adm  constant text := 'ad000000-0000-4000-8000-000000000001';
  c_op   constant text := 'ad000000-0000-4000-8000-000000000002';
  c_mkt  constant text := 'ad000000-0000-4000-8000-000000000003';
  c_sup  constant text := 'ad000000-0000-4000-8000-000000000004';
  c_wr   constant text := '''ac000000-0000-4000-8000-000000000001''';
  c_wdt  constant text := '''ac000000-0000-4000-8000-000000000002''';
  c_wdc  constant text := '''ac000000-0000-4000-8000-000000000003''';
  c_wold constant text := '''ac000000-0000-4000-8000-000000000004''';
  c_whold constant text := '''ac000000-0000-4000-8000-000000000005''';
  c_ws   constant text := '''ac000000-0000-4000-8000-000000000006''';
  c_wc   constant text := '''ac000000-0000-4000-8000-00000000000c''';
  v      jsonb;
  v2     jsonb;
  r      jsonb;
  v_txt  text;
  v_n    integer;
  v_before_lt integer;
  v_before_sum bigint;
  v_role text;
BEGIN
  IF to_regprocedure('public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)') IS NULL THEN RETURN; END IF;
  SELECT count(*), (SELECT sum(amount) FROM public.ledger_entries) INTO v_before_lt, v_before_sum FROM public.ledger_transactions;

  -- M1: R's whole feed: one signed net per transaction, newest first, zero nets left out.
  v := rehearsal.mv(c_r, c_wr || ', ''all'', 50');
  PERFORM rehearsal.ok('M1 R sees every nonzero movement of her wallet, newest first',
    rehearsal.ids(v) = '07,06,05,04,03,02,12' AND rehearsal.nets(v) = '-400,-25,125,600,-600,-1,1000',
    rehearsal.ids(v) || ' / ' || rehearsal.nets(v) || ' / ' || v::text);

  -- M2: the gifts filter: the gift she sent (with her note, marked reversed) and the reversal.
  v := rehearsal.mv(c_r, c_wr || ', ''gifts'', 50');
  PERFORM rehearsal.ok('M2 R''s gifts: the sent gift and its reversal, labeled apart',
    rehearsal.ids(v) = '04,03' AND v -> 0 ->> 'kind' = 'gift_reversal' AND v -> 1 ->> 'kind' = 'gift'
    AND v -> 1 ->> 'gift_note' = 'Para el café' AND (v -> 1 ->> 'gift_reversed')::boolean
    AND v -> 0 ->> 'gift_note' IS NULL, v::text);

  -- M3: adjustments: FX both ways and the staff adjustment of -1 (never a "refund").
  v := rehearsal.mv(c_r, c_wr || ', ''adjustments'', 50');
  PERFORM rehearsal.ok('M3 R''s adjustments: +125 and -25 FX, -1 adjustment',
    rehearsal.ids(v) = '06,05,02' AND rehearsal.nets(v) = '-25,125,-1'
    AND v -> 2 ->> 'kind' = 'adjustment' AND v -> 0 ->> 'kind' = 'fx', v::text);

  -- M4: rides and recharges; a ride id only for the creator (D created the ride payment), a payment
  -- intent id for her own recharge.
  v := rehearsal.mv(c_r, c_wr || ', ''rides'', 50');
  v2 := rehearsal.mv(c_r, c_wr || ', ''recharges'', 50');
  PERFORM rehearsal.ok('M4 R''s rides (-400, no ride id) and recharges (+1000 with its payment intent)',
    rehearsal.ids(v) = '07' AND v -> 0 ->> 'ride_id' IS NULL AND v -> 0 ->> 'reference_category' = 'ride'
    AND rehearsal.ids(v2) = '12' AND v2 -> 0 ->> 'payment_intent_id' = 'bb000000-0000-4000-8000-000000000001',
    v::text || ' / ' || v2::text);
  v := rehearsal.mv(c_r, c_wr || ', ''bonuses'', 50');
  PERFORM rehearsal.ok('M4b R has no bonuses', v = '[]'::jsonb, v::text);

  -- M5: nothing beyond the contract: exact keys, and no staff, peer or platform identifiers,
  -- internal reasons, metadata, idempotency keys or anchor directives anywhere in the result.
  v := rehearsal.mv(c_r, c_wr || ', ''all'', 50') || rehearsal.mv(c_s, c_ws || ', ''all'', 50')
       || rehearsal.mv(c_d, c_wdt || ', ''all'', 50');
  SELECT string_agg(DISTINCT k, ',' ORDER BY k) INTO v_txt FROM jsonb_array_elements(v) x, jsonb_object_keys(x) k;
  PERFORM rehearsal.ok('M5 a movement has exactly the contract''s fields',
    v_txt = 'account_id,account_type,created_at,gift_note,gift_reversed,has_more,kind,leg_amounts,net_amount,payment_intent_id,reference_category,ride_id,transaction_id,txn_status,txn_type',
    v_txt);
  v_txt := v::text;
  PERFORM rehearsal.ok('M5b no staff, peer or platform ids, reasons, keys or metadata leak',
    position('ad000000' IN v_txt) = 0 AND position(c_u IN v_txt) = 0 AND position(c_s IN v_txt) = 0
    AND position(c_r IN v_txt) = 0 AND position(c_d IN v_txt) = 0
    AND position('ac000000-0000-4000-8000-000000000008' IN v_txt) = 0
    AND position('ac000000-0000-4000-8000-000000000009' IN v_txt) = 0
    AND position('ac000000-0000-4000-8000-00000000000a' IN v_txt) = 0
    AND position('ac000000-0000-4000-8000-000000000007' IN v_txt) = 0
    AND position('Motivo' IN v_txt) = 0 AND position('anchor' IN v_txt) = 0
    AND position('dd000000' IN v_txt) = 0 AND position('cf000000' IN v_txt) = 0
    AND position('gift:' IN v_txt) = 0 AND position('Bono de' IN v_txt) = 0, v_txt);

  -- M6: D's work wallet: bonus +5000, the driver side of the mixed ride +250 (legs 400 and -150),
  -- the cash commission -150, the offsetting +80/-80 left out, the received gift +900.
  v := rehearsal.mv(c_d, c_wdt || ', ''all'', 1000');
  SELECT x INTO r FROM jsonb_array_elements(v) x WHERE x ->> 'transaction_id' = '70000000-0000-4000-8000-000000000008';
  PERFORM rehearsal.ok('M6 D''s ride +250 from +400 and -150, with its ride id',
    r ->> 'net_amount' = '250' AND (SELECT array_agg(a::bigint ORDER BY a::bigint) FROM jsonb_array_elements_text(r -> 'leg_amounts') a) = ARRAY[-150, 400]::bigint[]
    AND r ->> 'ride_id' = 'e1000000-0000-4000-8000-000000000001' AND r ->> 'kind' = 'ride', r::text);
  SELECT x INTO r FROM jsonb_array_elements(v) x WHERE x ->> 'transaction_id' = '70000000-0000-4000-8000-000000000001';
  PERFORM rehearsal.ok('M6b D''s approval bonus +5000 under bonuses, no approver',
    r ->> 'net_amount' = '5000' AND r ->> 'kind' = 'bonus' AND r ->> 'reference_category' = 'driver_approval_bonus', r::text);
  PERFORM rehearsal.ok('M6c D: 29 nonzero movements, the commission -150 and no zero group',
    jsonb_array_length(v) = 29 AND position('70000000-0000-4000-8000-000000000010' IN v::text) = 0
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(v) x WHERE x ->> 'transaction_id' = '70000000-0000-4000-8000-000000000009' AND x ->> 'net_amount' = '-150'),
    jsonb_array_length(v)::text);
  PERFORM rehearsal.ok('M6d the commission shows only under "all"',
    rehearsal.ids(rehearsal.mv(c_d, c_wdt || ', ''rides'', 50')) = '08'
    AND rehearsal.ids(rehearsal.mv(c_d, c_wdt || ', ''bonuses'', 50')) = '01', NULL);

  -- M7: D's rider wallet is separate: only his recharge, never the bonus.
  v := rehearsal.mv(c_d, c_wdc || ', ''all'', 50');
  PERFORM rehearsal.ok('M7 D''s rider wallet shows only its own movement', rehearsal.ids(v) = '16', v::text);
  v := rehearsal.mv(c_d, c_wold || ', ''all'', 50');
  PERFORM rehearsal.ok('M7b D''s legacy driver_cash shows its old transfer as a transfer',
    rehearsal.ids(v) = '15' AND v -> 0 ->> 'kind' = 'transfer' AND v -> 0 ->> 'account_type' = 'driver_cash', v::text);

  -- M8: pages: 20 rows marked has_more; the next page from the 20th row's tuple returns the other
  -- 9 marked as the last; together they are the whole feed, the tie included, nothing repeated.
  v := rehearsal.mv(c_d, c_wdt || ', ''all'', 20');
  r := v -> 19;
  v2 := rehearsal.mv(c_d, c_wdt || format(', ''all'', 20, %L::timestamptz, %L::uuid', r ->> 'created_at', r ->> 'transaction_id'));
  SELECT count(DISTINCT x ->> 'transaction_id') INTO v_n
    FROM jsonb_array_elements(v || v2) x;
  PERFORM rehearsal.ok('M8 a page of 20 says more follow and the next page brings the remaining 9, no gaps or repeats',
    jsonb_array_length(v) = 20 AND jsonb_array_length(v2) = 9 AND v_n = 29
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) x WHERE (x ->> 'has_more')::boolean IS NOT TRUE)
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v2) x WHERE (x ->> 'has_more')::boolean IS NOT FALSE),
    format('%s + %s, %s distinct', jsonb_array_length(v), jsonb_array_length(v2), v_n));

  -- M9: the filter applies before the limit: the gift, older than 20 rows, is the first gift.
  v := rehearsal.mv(c_d, c_wdt || ', ''gifts'', 1');
  PERFORM rehearsal.ok('M9 a gift older than 20 rows comes first in "gifts", with its note',
    rehearsal.ids(v) = '14' AND v -> 0 ->> 'gift_note' = 'Gracias' AND v -> 0 ->> 'net_amount' = '900', v::text);

  -- M10: focus on a received gift: the recipient sees that movement on the wallet it landed on.
  v := rehearsal.mv(c_d, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000003''');
  PERFORM rehearsal.ok('M10 D''s focused gift: +900 on his tricicoin',
    rehearsal.ids(v) = '14' AND v -> 0 ->> 'account_id' = 'ac000000-0000-4000-8000-000000000002'
    AND v -> 0 ->> 'net_amount' = '900', v::text);
  v := rehearsal.mv(c_s, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000001''');
  PERFORM rehearsal.ok('M10b S''s focused gift: +600', rehearsal.ids(v) = '03' AND v -> 0 ->> 'net_amount' = '600', v::text);
  PERFORM rehearsal.ok('M10c the sender, an unrelated person, a reversal id and a guessed id get nothing',
    rehearsal.mv(c_u, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000003''') = '[]'::jsonb
    AND rehearsal.mv(c_r, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000001''') = '[]'::jsonb
    AND rehearsal.mv(c_u, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000001''') = '[]'::jsonb
    AND rehearsal.mv(c_r, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000002''') = '[]'::jsonb
    AND rehearsal.mv(c_adm, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000003''') = '[]'::jsonb
    AND rehearsal.mv(c_d, 'p_gift_transfer_id => gen_random_uuid()') = '[]'::jsonb, NULL);
  v := rehearsal.mv(c_d, c_wdt || ', p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000003''');
  PERFORM rehearsal.ok('M10d focus cannot be combined with a wallet',
    v ->> 'error' = '22023' AND v ->> 'detail' = 'wallet_movements_focus_exclusive', v::text);

  -- M11: refusals, identical for someone else's, a missing and a non-personal wallet, staff included.
  FOR v_txt, r IN SELECT * FROM (VALUES
      ('R reads S''s wallet', jsonb_build_array(c_r, c_ws)),
      ('R reads a missing wallet', jsonb_build_array(c_r, '''ac000000-0000-4000-8000-0000000000ff''')),
      ('R reads her own corporate wallet', jsonb_build_array(c_r, c_wc)),
      ('D reads his driver_hold', jsonb_build_array(c_d, c_whold)),
      ('the admin reads R''s wallet', jsonb_build_array(c_adm, c_wr)),
      ('the super_admin reads R''s wallet', jsonb_build_array(c_sup, c_wr)),
      ('the operator reads R''s wallet', jsonb_build_array(c_op, c_wr)),
      ('marketing reads R''s wallet', jsonb_build_array(c_mkt, c_wr)),
      ('U reads D''s wallet', jsonb_build_array(c_u, c_wdt))) AS t(a, b) LOOP
    v := rehearsal.mv(r ->> 0, (r ->> 1) || ', ''all'', 20');
    PERFORM rehearsal.ok('M11 refused: ' || v_txt,
      v ->> 'error' = '42501' AND v ->> 'detail' = 'wallet_movements_not_owner' AND v ->> 'message' = 'Esa billetera no es tuya.', v::text);
  END LOOP;
  v := rehearsal.mv(NULL, c_wr || ', ''all'', 20');
  PERFORM rehearsal.ok('M11b no subject is refused', v ->> 'error' = '42501' AND v ->> 'detail' = 'wallet_movements_unauthenticated', v::text);
  v := rehearsal.as_user(c_r, 'anon', 'SELECT * FROM public.get_my_wallet_movements(' || c_wr || ')');
  PERFORM rehearsal.ok('M11c anon cannot run it', v ->> 'error' = '42501' AND coalesce(v ->> 'detail', '') = '', v::text);
  v := rehearsal.as_user(c_r, 'service_role', 'SELECT * FROM public.get_my_wallet_movements(' || c_wr || ')');
  PERFORM rehearsal.ok('M11d service_role cannot run it', v ->> 'error' = '42501' AND coalesce(v ->> 'detail', '') = '', v::text);
  v := rehearsal.mv(c_r, c_wr || ', ''refunds'', 20');
  v2 := rehearsal.mv(c_r, c_wr || ', ''all'', 20, now()');
  PERFORM rehearsal.ok('M11e an unknown filter and half a cursor are refused',
    v ->> 'detail' = 'wallet_movements_bad_filter' AND v2 ->> 'detail' = 'wallet_movements_bad_cursor', v::text || v2::text);
  v := rehearsal.as_user(c_r, 'authenticated', 'SELECT public._wallet_movement_kind(''x'', NULL, NULL)');
  PERFORM rehearsal.ok('M11f a client cannot run the helpers', v ->> 'error' = '42501', v::text);

  -- M12: the history accounts: R has her rider wallet only (the empty driver_quota and the
  -- corporate wallet are not listed); D his rider and work wallets and the legacy driver_cash.
  v := rehearsal.as_user(c_r, 'authenticated', 'SELECT * FROM public.get_my_wallet_history_accounts()');
  PERFORM rehearsal.ok('M12 R''s history accounts', v = jsonb_build_array(jsonb_build_object(
    'account_id', 'ac000000-0000-4000-8000-000000000001', 'account_type', 'customer_cash', 'is_active', true,
    'is_historical', false, 'has_history', true)), v::text);
  v := rehearsal.as_user(c_d, 'authenticated', 'SELECT account_type, is_historical, is_active FROM public.get_my_wallet_history_accounts()');
  PERFORM rehearsal.ok('M12b D''s history accounts: rider, work, then the historical driver_cash',
    v = '[{"account_type": "customer_cash", "is_active": true, "is_historical": false},
          {"account_type": "tricicoin", "is_active": true, "is_historical": false},
          {"account_type": "driver_cash", "is_active": false, "is_historical": true}]'::jsonb, v::text);
  v := rehearsal.as_user(NULL, 'authenticated', 'SELECT * FROM public.get_my_wallet_history_accounts()');
  PERFORM rehearsal.ok('M12c no subject is refused', v ->> 'error' = '42501', v::text);

  -- M13: reading changes nothing, and the direct reads stay as they were (lt_select: R sees only
  -- what she created; U sees none of R's entries).
  PERFORM rehearsal.ok('M13 no writes', (SELECT count(*) FROM public.ledger_transactions) = v_before_lt
    AND (SELECT sum(amount) FROM public.ledger_entries) = v_before_sum, NULL);
  v := rehearsal.as_user(c_r, 'authenticated', 'SELECT id FROM public.ledger_transactions');
  v2 := rehearsal.as_user(c_u, 'authenticated', 'SELECT id FROM public.ledger_entries WHERE account_id = ''ac000000-0000-4000-8000-000000000001''');
  PERFORM rehearsal.ok('M13b direct reads are unchanged', jsonb_array_length(v) = 3 AND v2 = '[]'::jsonb, v::text || v2::text);
  PERFORM rehearsal.ok('M13c clients still cannot write the money tables',
    NOT has_table_privilege('authenticated', 'public.wallet_accounts', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.ledger_entries', 'INSERT')
    AND NOT has_table_privilege('anon', 'public.ledger_transactions', 'INSERT'), NULL);
END
$m$;

-- ── The month value ──────────────────────────────────────────────────────────────────────────
DO $mo$
DECLARE
  c_n   constant text := 'a1000000-0000-4000-8000-000000000004';
  c_s   constant text := 'a1000000-0000-4000-8000-000000000002';
  c_u   constant text := 'a1000000-0000-4000-8000-000000000003';
  v_start timestamptz;
  v_next  timestamptz;
  v jsonb;
BEGIN
  IF to_regprocedure('public.get_my_month_ride_value()') IS NULL THEN RETURN; END IF;
  -- The current month's bounds; _cuba_month_bounds itself is checked with literals in $cm$.
  IF to_regprocedure('public._cuba_month_bounds(timestamptz)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('D0 _cuba_month_bounds exists', NULL);
    RETURN;
  END IF;
  SELECT month_start, month_end INTO v_start, v_next FROM public._cuba_month_bounds(now());
  -- N (no wallet): a cash ride at the first instant of the month, and the edges that do not count:
  -- one a second before the month (Cuban midnight), one at the start of next month, a canceled
  -- one, an unfinished one.
  INSERT INTO public.rides (id, customer_id, status, payment_method, final_fare_cup, completed_at) VALUES
    ('e2000000-0000-4000-8000-000000000001', c_n::uuid, 'completed', 'cash', 851, v_start),
    ('e2000000-0000-4000-8000-000000000002', c_n::uuid, 'completed', 'cash', 999, v_start - interval '1 second'),
    ('e2000000-0000-4000-8000-000000000003', c_n::uuid, 'completed', 'cash', 999, v_next),
    ('e2000000-0000-4000-8000-000000000004', c_n::uuid, 'canceled', 'cash', 999, NULL),
    ('e2000000-0000-4000-8000-000000000005', c_n::uuid, 'in_progress', 'cash', NULL, NULL);
  v := rehearsal.as_user(c_n, 'authenticated', 'SELECT ride_count, total_fare_cup, month_start FROM public.get_my_month_ride_value()');
  PERFORM rehearsal.ok('D1 a cash-only rider with no wallet: 1 ride worth 851 CUP',
    v -> 0 ->> 'ride_count' = '1' AND v -> 0 ->> 'total_fare_cup' = '851'
    AND (v -> 0 ->> 'month_start')::timestamptz = v_start, v::text);

  INSERT INTO public.rides (id, customer_id, status, payment_method, final_fare_cup, completed_at) VALUES
    ('e2000000-0000-4000-8000-000000000006', c_n::uuid, 'completed', 'mixed', 1000, v_start + interval '2 hours');
  v := rehearsal.as_user(c_n, 'authenticated', 'SELECT ride_count, total_fare_cup FROM public.get_my_month_ride_value()');
  PERFORM rehearsal.ok('D2 adding the mixed ride: 2 rides, 1851 CUP',
    v = '[{"ride_count": 2, "total_fare_cup": 1851}]'::jsonb, v::text);

  -- S: a completed ride later disputed counts; a ride without a stored fare keeps the count and
  -- drops the amount.
  INSERT INTO public.rides (id, customer_id, status, payment_method, final_fare_cup, completed_at) VALUES
    ('e2000000-0000-4000-8000-000000000007', c_s::uuid, 'disputed', 'tricicoin', 500, v_start + interval '1 hour'),
    ('e2000000-0000-4000-8000-000000000008', c_s::uuid, 'completed', 'corporate', NULL, v_start + interval '3 hours');
  v := rehearsal.as_user(c_s, 'authenticated', 'SELECT ride_count, total_fare_cup FROM public.get_my_month_ride_value()');
  PERFORM rehearsal.ok('D3 a disputed ride counts; a missing fare drops the total',
    v = '[{"ride_count": 2, "total_fare_cup": null}]'::jsonb, v::text);
  v := rehearsal.as_user(c_u, 'authenticated', 'SELECT ride_count, total_fare_cup FROM public.get_my_month_ride_value()');
  PERFORM rehearsal.ok('D4 no rides: 0 and no total', v = '[{"ride_count": 0, "total_fare_cup": null}]'::jsonb, v::text);
  v := rehearsal.as_user(NULL, 'authenticated', 'SELECT * FROM public.get_my_month_ride_value()');
  PERFORM rehearsal.ok('D5 no subject is refused', v ->> 'error' = '42501', v::text);
  v := rehearsal.as_user(c_n, 'anon', 'SELECT * FROM public.get_my_month_ride_value()');
  PERFORM rehearsal.ok('D6 anon cannot run it', v ->> 'error' = '42501', v::text);
END
$mo$;

-- ── Review round 1 (TG-122) ──────────────────────────────────────────────────────────────────

-- B1: the Cuban calendar month, with independent literal bounds (00670: UTC-4 from 2026-11-01
-- 05:00Z to 2027-11-07 05:00Z, tzdata's UTC-5 outside winter of the extension).
DO $cm$
DECLARE
  c_x constant uuid := 'a1000000-0000-4000-8000-000000000005';
  r record;
  v jsonb;
BEGIN
  IF to_regprocedure('public._cuba_month_bounds(timestamptz)') IS NULL
     OR to_regprocedure('public._month_ride_value(uuid, timestamptz)') IS NULL THEN
    INSERT INTO rehearsal._t_fail VALUES ('B1 _cuba_month_bounds and _month_ride_value exist', NULL);
    RETURN;
  END IF;
  FOR r IN SELECT * FROM (VALUES
      ('2026-12-18 12:00+00'::timestamptz, '2026-12-01 04:00+00'::timestamptz, '2027-01-01 04:00+00'::timestamptz),
      ('2026-12-01 04:00+00', '2026-12-01 04:00+00', '2027-01-01 04:00+00'),
      ('2026-12-01 03:59:59+00', '2026-11-01 04:00+00', '2026-12-01 04:00+00'),
      ('2026-11-15 12:00+00', '2026-11-01 04:00+00', '2026-12-01 04:00+00'),
      ('2026-10-10 12:00+00', '2026-10-01 04:00+00', '2026-11-01 04:00+00'),
      ('2026-01-15 12:00+00', '2026-01-01 05:00+00', '2026-02-01 05:00+00'),
      ('2027-01-01 03:59:59+00', '2026-12-01 04:00+00', '2027-01-01 04:00+00'),
      ('2027-03-20 12:00+00', '2027-03-01 04:00+00', '2027-04-01 04:00+00'),
      ('2027-11-20 12:00+00', '2027-11-01 04:00+00', '2027-12-01 05:00+00'),
      ('2027-12-01 04:30+00', '2027-11-01 04:00+00', '2027-12-01 05:00+00')) AS t(at, s, e) LOOP
    PERFORM rehearsal.ok(format('B1 the Cuban month of %s is [%s, %s)', r.at, r.s, r.e),
      (SELECT b.month_start = r.s AND b.month_end = r.e FROM public._cuba_month_bounds(r.at) b),
      (SELECT format('%s .. %s', b.month_start, b.month_end) FROM public._cuba_month_bounds(r.at) b));
  END LOOP;

  -- The reproduction: 851 CUP at 2026-12-01 00:30 Cuban time and 1000 CUP at 2027-01-01 00:30 Cuban
  -- time (tzdata would read them as 30 Nov 23:30 and 31 Dec 23:30); a ride a second before
  -- December 2026 does not count either.
  INSERT INTO public.users (id, role, full_name) VALUES (c_x, 'customer', 'Xenia Ruiz');
  INSERT INTO public.rides (id, customer_id, status, payment_method, final_fare_cup, completed_at) VALUES
    ('e2000000-0000-4000-8000-000000000011', c_x, 'completed', 'cash', 851, '2026-12-01 04:30+00'),
    ('e2000000-0000-4000-8000-000000000012', c_x, 'completed', 'cash', 1000, '2027-01-01 04:30+00'),
    ('e2000000-0000-4000-8000-000000000013', c_x, 'completed', 'cash', 777, '2026-12-01 03:59:59+00');
  SELECT to_jsonb(v0) INTO v FROM public._month_ride_value(c_x, '2026-12-18 12:00+00') v0;
  PERFORM rehearsal.ok('B1 December 2026: one ride worth 851 CUP, starting 2026-12-01 04:00Z',
    v ->> 'ride_count' = '1' AND v ->> 'total_fare_cup' = '851'
    AND (v ->> 'month_start')::timestamptz = '2026-12-01 04:00+00', v::text);
  SELECT to_jsonb(v0) INTO v FROM public._month_ride_value(c_x, '2027-01-15 12:00+00') v0;
  PERFORM rehearsal.ok('B1 January 2027: the 1000 CUP ride only',
    v ->> 'ride_count' = '1' AND v ->> 'total_fare_cup' = '1000', v::text);
  SELECT to_jsonb(v0) INTO v FROM public._month_ride_value(c_x, '2026-11-15 12:00+00') v0;
  PERFORM rehearsal.ok('B1 November 2026: the 777 CUP ride a second before December',
    v ->> 'ride_count' = '1' AND v ->> 'total_fare_cup' = '777', v::text);
  v := rehearsal.as_user(c_x::text, 'authenticated', 'SELECT * FROM public._month_ride_value(auth.uid(), now())');
  PERFORM rehearsal.ok('B1 a client cannot run the month helpers', v ->> 'error' = '42501', v::text);
END
$cm$;

-- B2, R3, R4: a wallet with 1001 movements; a recharge and its refund on the same payment intent;
-- an FX revaluation (reference wallet_account, 00458) and an unknown reference.
DO $rr$
DECLARE
  c_y  constant uuid := 'a1000000-0000-4000-8000-000000000006';
  c_wy constant uuid := 'ac000000-0000-4000-8000-000000000016';
  c_pi constant uuid := 'bb000000-0000-4000-8000-000000000009';
  c_wq constant text := '''ac000000-0000-4000-8000-000000000016''';
  v  jsonb;
  v2 jsonb;
  r  jsonb;
  v_n integer;
BEGIN
  IF to_regprocedure('public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)') IS NULL THEN RETURN; END IF;
  INSERT INTO public.users (id, role, full_name) VALUES (c_y, 'customer', 'Yuri Vega');
  INSERT INTO public.wallet_accounts (id, user_id, account_type, balance) VALUES (c_wy, c_y, 'customer_cash', 0);
  -- 999 adjustments, then a recharge, its refund, an FX revaluation and a transfer with an unknown
  -- reference: 1003 movements, 1000 of them under "adjustments" (the 999 and the FX).
  INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id, created_by, created_at)
  SELECT ('71000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'rr:' || g, 'adjustment', 'posted', 'admin_action',
         NULL, c_y, timestamptz '2026-12-10 12:00+00' + make_interval(secs => g)
    FROM generate_series(1, 999) g;
  INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id, created_by, created_at) VALUES
    ('73000000-0000-4000-8000-000000000001', 'rr:pi', 'recharge', 'posted', 'payment_intent', c_pi, c_y, '2026-12-11 12:00+00'),
    ('73000000-0000-4000-8000-000000000002', 'rr:refund', 'refund', 'posted', 'payment_intent', c_pi, c_y, '2026-12-11 13:00+00'),
    ('73000000-0000-4000-8000-000000000003', 'rr:fx', 'fx_revaluation', 'posted', 'wallet_account', c_wy, c_y, '2026-12-11 14:00+00'),
    ('73000000-0000-4000-8000-000000000004', 'rr:new', 'transfer_in', 'posted', 'something_new', NULL, c_y, '2026-12-11 15:00+00');
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
  SELECT lt.id, c_wy, CASE lt.type WHEN 'refund' THEN -500 ELSE 1 END, 0
    FROM public.ledger_transactions lt WHERE lt.created_by = c_y;

  -- B2: never more than 1000 rows (PostgREST max_rows), and has_more tells a full page from the end.
  v := rehearsal.mv(c_y::text, c_wq || ', ''all'', 1000');
  r := v -> 999;
  v2 := rehearsal.mv(c_y::text, c_wq || format(', ''all'', 1000, %L::timestamptz, %L::uuid', r ->> 'created_at', r ->> 'transaction_id'));
  SELECT count(DISTINCT x ->> 'transaction_id') INTO v_n FROM jsonb_array_elements(v || v2) x;
  PERFORM rehearsal.ok('B2 1003 movements in pages of 1000: 1000 with has_more, then 3 without, each once',
    jsonb_array_length(v) = 1000 AND (v -> 0 ->> 'has_more')::boolean AND jsonb_array_length(v2) = 3
    AND NOT (v2 -> 0 ->> 'has_more')::boolean AND v_n = 1003,
    format('%s + %s, %s distinct', jsonb_array_length(v), jsonb_array_length(v2), v_n));
  v := rehearsal.mv(c_y::text, c_wq || ', ''all'', 5000');
  PERFORM rehearsal.ok('B2 a larger request still returns 1000 rows', jsonb_array_length(v) = 1000, jsonb_array_length(v)::text);
  v := rehearsal.mv(c_y::text, c_wq || ', ''adjustments'', 1000');
  PERFORM rehearsal.ok('B2 exactly 1000 adjustments fit one page with has_more false',
    jsonb_array_length(v) = 1000 AND NOT (v -> 0 ->> 'has_more')::boolean, jsonb_array_length(v)::text);
  v := rehearsal.mv(c_y::text, c_wq || ', ''adjustments'', 999');
  r := v -> 998;
  v2 := rehearsal.mv(c_y::text, c_wq || format(', ''adjustments'', 999, %L::timestamptz, %L::uuid', r ->> 'created_at', r ->> 'transaction_id'));
  PERFORM rehearsal.ok('B2 1000 adjustments in pages of 999: 999 with has_more, then 1 without',
    jsonb_array_length(v) = 999 AND (v -> 0 ->> 'has_more')::boolean
    AND jsonb_array_length(v2) = 1 AND NOT (v2 -> 0 ->> 'has_more')::boolean,
    format('%s + %s', jsonb_array_length(v), jsonb_array_length(v2)));

  -- R3: the recharge carries its payment intent, its refund does not.
  v := rehearsal.mv(c_y::text, c_wq || ', ''all'', 4');
  SELECT x INTO r FROM jsonb_array_elements(v) x WHERE x ->> 'transaction_id' = '73000000-0000-4000-8000-000000000002';
  PERFORM rehearsal.ok('R3 a refund on a payment intent has no payment_intent_id',
    r ->> 'kind' = 'refund' AND r ->> 'payment_intent_id' IS NULL AND r ->> 'reference_category' = 'payment_intent', r::text);
  SELECT x INTO r FROM jsonb_array_elements(v) x WHERE x ->> 'transaction_id' = '73000000-0000-4000-8000-000000000001';
  PERFORM rehearsal.ok('R3 the recharge keeps its payment_intent_id',
    r ->> 'kind' = 'recharge' AND r ->> 'payment_intent_id' = c_pi::text, r::text);
  -- R4: the FX revaluation's category is wallet_account (as the degraded reader gives); unknown is other.
  SELECT x INTO r FROM jsonb_array_elements(v) x WHERE x ->> 'transaction_id' = '73000000-0000-4000-8000-000000000003';
  PERFORM rehearsal.ok('R4 an FX revaluation is fx with category wallet_account',
    r ->> 'kind' = 'fx' AND r ->> 'reference_category' = 'wallet_account', r::text);
  SELECT x INTO r FROM jsonb_array_elements(v) x WHERE x ->> 'transaction_id' = '73000000-0000-4000-8000-000000000004';
  PERFORM rehearsal.ok('R4 an unknown reference is other', r ->> 'reference_category' = 'other', r::text);
END
$rr$;
