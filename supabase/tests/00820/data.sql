-- People, wallets and movements of the rehearsal of 00820, on the scaffold and the function of 00778,
-- and what each person reads BEFORE the migration (rehearsal.before).
SET client_min_messages = warning;
CREATE SCHEMA rehearsal;
CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
GRANT USAGE ON SCHEMA rehearsal TO PUBLIC;
GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;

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
    RETURN jsonb_build_object('error', SQLSTATE, 'detail', v_detail);
  END;
  RETURN v;
END $$;

-- R rider, D driver, S second rider, admin, platform.
INSERT INTO public.users (id, role, full_name) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'customer', 'Rosa Pérez'),
  ('d1000000-0000-4000-8000-000000000001', 'driver', 'Diego Gómez'),
  ('a1000000-0000-4000-8000-000000000002', 'customer', 'Sara León'),
  ('ad000000-0000-4000-8000-000000000001', 'admin', 'Ana Admin'),
  ('00000000-0000-0000-0000-000000000001', 'customer', 'TriciGo');
INSERT INTO public.wallet_accounts (id, user_id, account_type, balance) VALUES
  ('ac000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'customer_cash', 0),
  ('ac000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', 'tricicoin', 0),
  ('ac000000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000001', 'driver_hold', 0),
  ('ac000000-0000-4000-8000-000000000006', 'a1000000-0000-4000-8000-000000000002', 'customer_cash', 0),
  ('ac000000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000001', 'corporate_cash', 0),
  ('ac000000-0000-4000-8000-000000000008', '00000000-0000-0000-0000-000000000001', 'platform_promotions', 0);

-- The last two digits of the id name a movement in the checks. One leg on each side.
CREATE FUNCTION rehearsal.move(p_n text, p_type text, p_ref text, p_words text, p_meta jsonb, p_by text, p_to text, p_from text, p_amount integer)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by, created_at)
  VALUES (('70000000-0000-4000-8000-0000000000' || p_n)::uuid, 'secret-key:' || p_n, p_type::public.ledger_entry_type, 'posted', p_ref,
          CASE WHEN p_ref = 'ride' THEN 'e1000000-0000-4000-8000-000000000001'::uuid END, p_words, p_meta, p_by::uuid,
          timestamptz '2026-12-20 12:00Z' + make_interval(mins => p_n::integer));
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
  SELECT ('70000000-0000-4000-8000-0000000000' || p_n)::uuid, ('ac000000-0000-4000-8000-0000000000' || a)::uuid, m, 777001
    FROM (VALUES (p_to, p_amount), (p_from, -p_amount)) x(a, m) WHERE a IS NOT NULL;
$$;
SELECT rehearsal.move('01', 'adjustment', 'admin_action', E'  Devolución del viaje del 12/12\n<b>https://evil.example</b> ', '{"secret": "metadata"}', 'ad000000-0000-4000-8000-000000000001', '01', NULL, 500);
-- As complete_ride_and_pay writes it, created by the rider: the driver reads a text that is not his.
SELECT rehearsal.move('02', 'ride_payment', 'ride', 'Pago de viaje #e1000000', NULL, 'a1000000-0000-4000-8000-000000000001', '02', '01', 400);
SELECT rehearsal.move('03', 'promo_credit', 'referral', 'Bono de referido - codigo ROSA12', NULL, 'ad000000-0000-4000-8000-000000000001', '01', '08', 500);
SELECT rehearsal.move('04', 'fx_revaluation', 'wallet_account', 'Ajuste por tipo de cambio (ancla USD)', '{"rate": 980}', '00000000-0000-0000-0000-000000000001', '01', '08', 12);
-- A gift with a note, one whose transfer row is not there, and its reversal.
SELECT rehearsal.move('05', 'transfer_out', 'wallet_transfer', 'Para el café', '{"kind": "gift"}', 'a1000000-0000-4000-8000-000000000001', '06', '01', 60);
SELECT rehearsal.move('06', 'transfer_out', 'wallet_transfer', 'Nota de un regalo sin fila', '{"kind": "gift"}', 'a1000000-0000-4000-8000-000000000001', '06', '01', 61);
SELECT rehearsal.move('07', 'adjustment', 'wallet_transfer', 'Reversión de regalo', '{"kind": "gift_reversal"}', 'ad000000-0000-4000-8000-000000000001', '01', '06', 60);
-- Nothing stored, only spaces, and a text longer than what is sent.
SELECT rehearsal.move('08', 'adjustment', NULL, '', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 1);
SELECT rehearsal.move('09', 'adjustment', NULL, '   ', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 2);
SELECT rehearsal.move('10', 'adjustment', 'admin_action', repeat('á', 900), NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 3);
-- Ends of line and tabs around a text, only those, and spaces right where the text is cut.
SELECT rehearsal.move('14', 'adjustment', 'admin_action', E'\r\n\tNota con saltos\r\n', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 4);
SELECT rehearsal.move('15', 'adjustment', 'admin_action', E'\n\t\r', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 5);
SELECT rehearsal.move('16', 'adjustment', 'admin_action', repeat(' ', 40) || repeat('b', 499) || '   y sigue', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 6);
-- A gift the team sends from the panel (admin_send_gift, 00415): no wallet_transfer reference, and its
-- transfer row has no sender. And a transfer from before the gifts (transfer_wallet_p2p, 00211).
SELECT rehearsal.move('17', 'promo_credit', 'admin_action', 'Gracias por tu paciencia', '{"kind": "gift", "admin": true}', 'ad000000-0000-4000-8000-000000000001', '01', '08', 300);
SELECT rehearsal.move('18', 'transfer_out', 'wallet_transfer', 'Para la gasolina', NULL, 'a1000000-0000-4000-8000-000000000002', '01', '06', 80);
-- Movements that are not of a personal wallet of R: S's own, D's hold, R's company wallet.
SELECT rehearsal.move('11', 'adjustment', 'admin_action', 'Nota sobre Sara', NULL, 'ad000000-0000-4000-8000-000000000001', '06', NULL, 9);
SELECT rehearsal.move('12', 'ride_hold', 'ride', 'Retención de Diego', NULL, 'd1000000-0000-4000-8000-000000000001', '05', NULL, 9);
SELECT rehearsal.move('13', 'adjustment', 'admin_action', 'Nota de la empresa', NULL, 'ad000000-0000-4000-8000-000000000001', '0c', NULL, 9);
INSERT INTO public.wallet_transfers (id, from_user_id, to_user_id, amount, note, transaction_id, kind) VALUES
  ('cf000000-0000-4000-8000-000000000005', 'a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002', 60, 'Para el café',
   '70000000-0000-4000-8000-000000000005', 'gift'),
  ('cf000000-0000-4000-8000-000000000017', NULL, 'a1000000-0000-4000-8000-000000000001', 300, 'Gracias por tu paciencia',
   '70000000-0000-4000-8000-000000000017', 'gift');

-- Every reading that does not depend on the new field: each person, wallet, filter and page.
CREATE TABLE rehearsal.calls (sub text, role text, args text);
INSERT INTO rehearsal.calls
SELECT u, 'authenticated', format('%L::uuid, %L, %s', 'ac000000-0000-4000-8000-0000000000' || w, f, n)
  FROM unnest(ARRAY['a1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002',
                    'ad000000-0000-4000-8000-000000000001', '']) u
 CROSS JOIN unnest(ARRAY['01', '02', '05', '06', '08', '0c']) w
 CROSS JOIN unnest(ARRAY['all', 'rides', 'recharges', 'gifts', 'bonuses', 'adjustments', 'nope']) f
 CROSS JOIN unnest(ARRAY['3', '50']) n;
INSERT INTO rehearsal.calls VALUES
  ('a1000000-0000-4000-8000-000000000001', 'authenticated', '''ac000000-0000-4000-8000-000000000001'', ''all'', 3, ''2026-12-20 12:07Z'', ''70000000-0000-4000-8000-000000000007'''),
  ('a1000000-0000-4000-8000-000000000002', 'authenticated', 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000005'''),
  ('a1000000-0000-4000-8000-000000000001', 'authenticated', 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000005'''),
  ('a1000000-0000-4000-8000-000000000001', 'anon', '''ac000000-0000-4000-8000-000000000001'''),
  ('a1000000-0000-4000-8000-000000000001', 'service_role', '''ac000000-0000-4000-8000-000000000001''');
CREATE TABLE rehearsal.before AS
  SELECT c.*, rehearsal.as_user(c.sub, c.role, 'SELECT * FROM public.get_my_wallet_movements(' || c.args || ')') AS answer FROM rehearsal.calls c;
