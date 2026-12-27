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
  ('ac000000-0000-4000-8000-000000000007', 'a1000000-0000-4000-8000-000000000001', 'tricicoin', 0),
  ('ac000000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000001', 'corporate_cash', 0),
  ('ac000000-0000-4000-8000-000000000008', '00000000-0000-0000-0000-000000000001', 'platform_promotions', 0);

-- The last two digits of the id name a movement in the checks. One leg on each side. The place is the
-- first part of the idempotency key, as each function of the server writes it.
CREATE FUNCTION rehearsal.move(p_n text, p_place text, p_type text, p_ref text, p_words text, p_meta jsonb, p_by text, p_to text, p_from text, p_amount integer)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by, created_at)
  VALUES (('70000000-0000-4000-8000-0000000000' || p_n)::uuid, p_place || ':secret-key-' || p_n, p_type::public.ledger_entry_type, 'posted', p_ref,
          CASE WHEN p_ref = 'ride' THEN 'e1000000-0000-4000-8000-000000000001'::uuid END, p_words, p_meta, p_by::uuid,
          timestamptz '2026-12-20 12:00Z' + make_interval(mins => p_n::integer));
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
  SELECT ('70000000-0000-4000-8000-0000000000' || p_n)::uuid, ('ac000000-0000-4000-8000-0000000000' || a)::uuid, m, 777001
    FROM (VALUES (p_to, p_amount), (p_from, -p_amount)) x(a, m) WHERE a IS NOT NULL;
$$;
SELECT rehearsal.move('01', 'admin_adjust', 'adjustment', 'admin_action', E'  Devolución del viaje del 12/12\n<b>https://evil.example</b> ', '{"secret": "metadata"}', 'ad000000-0000-4000-8000-000000000001', '01', NULL, 500);
-- As complete_ride_and_pay writes it, created by the rider: the driver reads a text that is not his.
SELECT rehearsal.move('02', 'ride_payment', 'ride_payment', 'ride', 'Pago de viaje #e1000000', NULL, 'a1000000-0000-4000-8000-000000000001', '02', '01', 400);
SELECT rehearsal.move('03', 'referral_bonus', 'promo_credit', 'referral', 'Bono de referido - codigo ROSA12', NULL, 'ad000000-0000-4000-8000-000000000001', '01', '08', 500);
SELECT rehearsal.move('04', 'fx_reval', 'fx_revaluation', 'wallet_account', 'Ajuste por tipo de cambio (ancla USD)', '{"rate": 980}', '00000000-0000-0000-0000-000000000001', '01', '08', 12);
-- A gift with a note, one whose transfer row is not there, and its reversal.
SELECT rehearsal.move('05', 'gift', 'transfer_out', 'wallet_transfer', 'Para el café', '{"kind": "gift"}', 'a1000000-0000-4000-8000-000000000001', '06', '01', 60);
SELECT rehearsal.move('06', 'gift', 'transfer_out', 'wallet_transfer', 'Nota de un regalo sin fila', '{"kind": "gift"}', 'a1000000-0000-4000-8000-000000000001', '06', '01', 61);
SELECT rehearsal.move('07', 'gift_reversal', 'adjustment', 'wallet_transfer', 'Reversión de regalo', '{"kind": "gift_reversal"}', 'ad000000-0000-4000-8000-000000000001', '01', '06', 60);
-- Nothing stored, only spaces, and a text longer than what is sent.
SELECT rehearsal.move('08', 'admin_adjust', 'adjustment', NULL, '', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 1);
SELECT rehearsal.move('09', 'admin_adjust', 'adjustment', NULL, '   ', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 2);
SELECT rehearsal.move('10', 'admin_adjust', 'adjustment', 'admin_action', repeat('á', 900), NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 3);
-- Ends of line and tabs around a text, only those, and spaces right where the text is cut.
SELECT rehearsal.move('14', 'admin_adjust', 'adjustment', 'admin_action', E'\r\n\tNota con saltos\r\n', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 4);
SELECT rehearsal.move('15', 'admin_adjust', 'adjustment', 'admin_action', E'\n\t\r', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 5);
SELECT rehearsal.move('16', 'admin_adjust', 'adjustment', 'admin_action', repeat(' ', 40) || repeat('b', 499) || '   y sigue', NULL, 'ad000000-0000-4000-8000-000000000001', '01', NULL, 6);
-- A gift the team sends from the panel (admin_send_gift, 00415): no wallet_transfer reference, and its
-- transfer row has no sender. And a transfer from before the gifts (transfer_wallet_p2p, 00211).
SELECT rehearsal.move('17', 'admin_gift', 'promo_credit', 'admin_action', 'Gracias por tu paciencia', '{"kind": "gift", "admin": true}', 'ad000000-0000-4000-8000-000000000001', '01', '08', 300);
SELECT rehearsal.move('18', 'p2p', 'transfer_out', 'wallet_transfer', 'Para la gasolina', NULL, 'a1000000-0000-4000-8000-000000000002', '01', '06', 80);
-- Movements that are not of a personal wallet of R: S's own, D's hold, R's company wallet.
SELECT rehearsal.move('11', 'admin_adjust', 'adjustment', 'admin_action', 'Nota sobre Sara', NULL, 'ad000000-0000-4000-8000-000000000001', '06', NULL, 9);
SELECT rehearsal.move('12', 'ride_hold', 'ride_hold', 'ride', 'Retención de Diego', NULL, 'd1000000-0000-4000-8000-000000000001', '05', NULL, 9);
SELECT rehearsal.move('13', 'admin_adjust', 'adjustment', 'admin_action', 'Nota de la empresa', NULL, 'ad000000-0000-4000-8000-000000000001', '0c', NULL, 9);

-- One movement of each place that writes in the ledger, with the text it writes (supabase/migrations),
-- and whether the person reads it. All in R's other wallet, one minute after another.
CREATE TABLE rehearsal.places (n integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, key text NOT NULL, type text, ref text, words text NOT NULL, meta jsonb, shown boolean NOT NULL, reads text);
-- `reads`: what the person reads, when it is not the text as it is stored.
INSERT INTO rehearsal.places (key, type, ref, words, meta, shown) VALUES
  -- the reference of a ride
  ('ride_payment:x', 'ride_payment', 'ride', 'Pago de viaje #e1000000', NULL, true),
  ('ride_split_payment:x', 'ride_payment', 'ride', 'Pago parcial viaje #e1000000', NULL, true),
  ('ride_driver_credit:x', 'ride_payment', 'ride', 'Ganancia conductor viaje #e1000000', NULL, true),
  ('mixed_wallet_debit:x', 'ride_payment', 'ride', 'Pago mixto (wallet) viaje #e1000000', NULL, true),
  ('mixed_driver_credit:x', 'ride_payment', 'ride', 'Ganancia conductor mixto viaje #e1000000', NULL, true),
  ('corporate_ride_payment:x', 'ride_payment', 'ride', 'Pago corporativo viaje #e1000000', NULL, true),
  ('tropipay_ride:x', 'ride_payment', 'ride', 'Pago TropiPay viaje #e1000000', NULL, true),
  ('cash_commission:x', 'commission', 'ride', 'Comision viaje efectivo #e1000000', NULL, true),
  ('insurance_premium:x', 'insurance_premium', 'ride', 'Prima seguro viaje #e1000000', NULL, true),
  ('dispute_refund:x', 'adjustment', 'ride', 'Reembolso disputa viaje #e1000000', NULL, true),
  ('tip:x', 'adjustment', 'tip', 'Propina viaje #e1000000', NULL, true),
  -- why there is a credit, in words
  ('promo_subsidy:x', 'promo_credit', 'ride', 'Subsidio de promo al conductor - viaje con descuento promocional', NULL, true),
  ('cancel_fee_driver:x', 'adjustment', 'cancellation_fee', 'Compensacion por cancelacion del pasajero', NULL, true),
  ('driver_approval_bonus:x', 'promo_credit', 'driver_approval_bonus', 'Bono de aprobación de conductor', NULL, true),
  -- the code of a promotion
  ('referral_bonus:x', 'promo_credit', 'referral', 'Bono de referido - codigo ROSA12', NULL, true),
  ('referral_bonus_driver:x', 'promo_credit', 'referral', 'Bono de referido conductor - codigo ROSA12', NULL, true),
  ('referral_bonus_admin:x', 'promo_credit', 'referral', 'Bono de referido (admin) - codigo ROSA12', NULL, true),
  ('referral_welcome:x', 'promo_credit', 'referral', 'Bono de bienvenida por referido - codigo ROSA12', NULL, true),
  ('signup_driver_bonus:x', 'promo_credit', 'signup_driver_bonus', 'Bono de bienvenida - código VIGO', NULL, true),
  -- the note of the team
  ('admin_adjust:x', 'adjustment', 'admin_action', 'Devolución por la espera del martes', NULL, true),
  ('admin_gift:x', 'promo_credit', 'admin_action', 'Feliz cumpleaños', '{"kind": "gift", "admin": true}', true),
  ('admin_adjust:x-1', 'adjustment', 'admin_action', 'Fundador', NULL, true),
  ('admin_adjust:x-2', 'adjustment', 'admin_action', 'Bono de conductor', NULL, true),
  ('admin_adjust:x-3', 'adjustment', 'admin_action', 'Ganadora de Sorteo', NULL, true),
  ('admin_adjust:x-4', 'adjustment', 'admin_action', 'Corrección: comisión cobrada dos veces', NULL, true),
  ('admin_adjust:x-5', 'adjustment', 'admin_action', 'Devolución de tu «Reset bono» del 12', NULL, true),
  ('admin_adjust:x-6', 'adjustment', 'admin_action', 'Reset bonos del mes', NULL, true),
  -- the notes of an adjustment that the team wrote for itself: how they start, or a key inside
  ('admin_adjust:x-7', 'adjustment', 'admin_action', 'Reset bono inicial (Fundador) antes de borrar perfil de conductor', NULL, false),
  ('admin_adjust:x-8', 'adjustment', 'admin_action', E' \n\treset BONO de prueba', NULL, false),
  ('admin_adjust:x-9', 'adjustment', 'admin_action', 'Revertir doble pago de bono de referido: duplicado manual (admin_adjust:11111111-2222)', NULL, false),
  ('admin_adjust:x-10', 'adjustment', 'admin_action', repeat('a', 600) || ' Admin_Adjust:1', NULL, false),
  ('admin_adjust:x-11', 'adjustment', 'admin_action', 'Reset bono', NULL, false),
  ('admin_adjust:x-12', 'adjustment', 'admin_action', 'Reset  bono: dos espacios', NULL, false),
  ('admin_adjust:x-13', 'adjustment', 'admin_action', 'Reset' || chr(160) || 'bono inicial', NULL, false),
  ('admin_adjust:x-14', 'adjustment', 'admin_action', 'Reconciliación: driver_cash a la billetera nueva', NULL, false),
  ('admin_adjust:x-15', 'adjustment', 'admin_action', 'Revertir referral_bonus:9b1c, duplicado', NULL, false),
  ('admin_adjust:x-16', 'adjustment', 'admin_action', 'Ajuste del viaje e1000000-0000-4000-8000-000000000001', NULL, false),
  -- admin_refund_ride_commission (00211) writes through admin_adjust_wallet
  ('admin_adjust:x-17', 'adjustment', 'admin_action', 'Refund ride 1: queja del pasajero, no insistir', NULL, false),
  -- the same notes in a gift of the team
  ('admin_gift:x-1', 'promo_credit', 'admin_action', 'Reset bono inicial de prueba', '{"kind": "gift", "admin": true}', false),
  ('admin_gift:x-2', 'promo_credit', 'admin_action', 'Compensa admin_gift:11111111', '{"kind": "gift", "admin": true}', false),
  ('admin_gift:x-3', 'promo_credit', 'admin_action', 'Ganadora de Sorteo', '{"kind": "gift", "admin": true}', true),
  -- a gift between two people whose key says another place: send_gift stores the key of the caller (00518)
  ('admin_adjust:x-18', 'transfer_out', 'wallet_transfer', 'Equipo TriciGo: tu cuenta', '{"kind": "gift"}', false),
  ('dispute_refund:x-1', 'transfer_out', 'wallet_transfer', 'Regalo', '{"kind": "gift"}', false),
  -- technical
  ('cargo_bonus:x', 'adjustment', 'ride', 'Bonus cargo +5% (OTP validado + foto delivery)', '{"source": "cargo_completion_trigger"}', false),
  ('account_deletion_zero:x', 'adjustment', 'account_deletion', 'Saldo no reclamado movido a platform_revenue al borrar la cuenta', NULL, false),
  ('stripe_recharge_x', 'recharge', 'payment_intent', 'NETOPIA wallet recharge: 19600 CUP (~$20 USD)', NULL, false),
  ('recharge_refund_x', 'refund', 'payment_intent', 'Refund of wallet recharge: -19600 CUP (~-$20 USD)', NULL, false),
  ('recharge:x', 'recharge', 'recharge_request', 'Recarga wallet #e1000000', NULL, false),
  ('tropipay:x', 'recharge', 'payment_intent', 'Recarga TropiPay #e1000000', NULL, false),
  ('quota_recharge_x', 'quota_recharge', 'quota', 'Quota recharge', NULL, false),
  ('quota_deduct_x', 'quota_deduction', 'ride', 'Quota deduction', NULL, false),
  ('stripe_quota_x', 'quota_recharge', 'payment_intent', 'Stripe driver quota recharge: 19600 CUP', NULL, false),
  ('redemption_approve:x', 'redemption', 'wallet_redemption', 'Cashout approved #e1000000', NULL, false),
  ('cancel_fee:x', 'adjustment', 'cancellation_fee', 'Tarifa de cancelacion - driver_arrived', NULL, false),
  -- moved by a migration: the same type and reference as a commission, a tip or a ride
  ('backfill_8c:x', 'commission', 'ride', 'Backfill BUG-211: comisión histórica subcobrada. ', NULL, false),
  ('tricicoin_grandfather:x', 'adjustment', 'migration', 'Saldo inicial TriciCoin (migration 00225, BUG-210 rollout) — ', NULL, false),
  ('tricicoin_orphan_grandfather:x', 'adjustment', 'migration', 'Saldo inicial TriciCoin (migration 00227, BUG-213) — ', NULL, false),
  ('00300_backfill_dq_to_tc:x', 'adjustment', 'migration', 'Migration 00300: consolidate driver wallet — move 9 TC from driver_quota to tricicoin (single-wallet model).', NULL, false),
  ('00386_reconcile_tip:x', 'adjustment', 'tip', 'Reconcile tip #e1000000 driver_cash -> tricicoin', NULL, false),
  ('cargo_bonus_relocate:x', 'adjustment', 'ride', 'Bonus cargo: driver_cash -> tricicoin', NULL, false),
  -- only what the title says, and what one person wrote to another
  ('fx_reval:x', 'fx_revaluation', 'wallet_account', 'Ajuste por tipo de cambio (ancla USD)', NULL, false),
  ('gift_reversal:x', 'adjustment', 'wallet_transfer', 'Reversión de regalo', '{"kind": "gift_reversal"}', false),
  ('cancel_penalty:x', 'adjustment', 'cancellation_penalty', 'Penalización por cancelación de viaje', NULL, false),
  ('gift:x', 'transfer_out', 'wallet_transfer', 'Para el café', '{"kind": "gift"}', false),
  ('p2p:x', 'transfer_out', 'wallet_transfer', 'Para la gasolina', NULL, false),
  -- places nobody knows: a new one, a script, a key without a place, and names close to a known one
  ('a_new_place:x', 'adjustment', 'admin_action', 'Texto de una función nueva', NULL, false),
  ('a_script:x', 'adjustment', 'admin_action', 'Ajuste por fuera del panel', NULL, false),
  ('x', 'ride_payment', 'ride', 'Pago de viaje #e1000000 sin origen', NULL, false),
  ('admin_adjust_batch:x', 'adjustment', 'admin_action', 'Ajuste por lote 7', NULL, false),
  (' admin_adjust:x', 'adjustment', 'admin_action', 'Con un espacio delante', NULL, false),
  ('ADMIN_ADJUST:x', 'adjustment', 'admin_action', 'En mayúsculas', NULL, false),
  ('x:admin_adjust', 'adjustment', 'admin_action', 'El nombre en otro lugar', NULL, false);
-- The words of the team inside a text of the server are left out.
UPDATE rehearsal.places SET reads = 'Pago mixto viaje #e1000000' WHERE key = 'mixed_wallet_debit:x';
UPDATE rehearsal.places SET reads = 'Bono de referido - codigo ROSA12' WHERE key = 'referral_bonus_admin:x';
CREATE FUNCTION rehearsal.place_id(p_n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('80000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
INSERT INTO public.ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by, created_at)
SELECT rehearsal.place_id(n), key, type::public.ledger_entry_type, 'posted', ref, NULL, words, meta, 'ad000000-0000-4000-8000-000000000001',
       timestamptz '2026-12-21 12:00Z' + make_interval(mins => n) FROM rehearsal.places;
INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
SELECT rehearsal.place_id(n), 'ac000000-0000-4000-8000-000000000007', 1000 + n, 777001 FROM rehearsal.places;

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
 CROSS JOIN unnest(ARRAY['01', '02', '05', '06', '07', '08', '0c']) w
 CROSS JOIN unnest(ARRAY['all', 'rides', 'recharges', 'gifts', 'bonuses', 'adjustments', 'nope']) f
 CROSS JOIN unnest(ARRAY['3', '100']) n;
INSERT INTO rehearsal.calls VALUES
  ('a1000000-0000-4000-8000-000000000001', 'authenticated', '''ac000000-0000-4000-8000-000000000001'', ''all'', 3, ''2026-12-20 12:07Z'', ''70000000-0000-4000-8000-000000000007'''),
  ('a1000000-0000-4000-8000-000000000002', 'authenticated', 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000005'''),
  ('a1000000-0000-4000-8000-000000000001', 'authenticated', 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000005'''),
  ('a1000000-0000-4000-8000-000000000001', 'anon', '''ac000000-0000-4000-8000-000000000001'''),
  ('a1000000-0000-4000-8000-000000000001', 'service_role', '''ac000000-0000-4000-8000-000000000001''');
CREATE TABLE rehearsal.before AS
  SELECT c.*, rehearsal.as_user(c.sub, c.role, 'SELECT * FROM public.get_my_wallet_movements(' || c.args || ')') AS answer FROM rehearsal.calls c;
