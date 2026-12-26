-- Checks of the rehearsal of 00864 (TG-500). Each check that does not hold inserts a row into rehearsal._t_fail.
-- Every request is its own statement and transaction, as it is in production, with the session of a person.
-- Without the migration a request with an id goes to the function of today, as the panel does: K1 to K7 fail,
-- because the money moves twice.
SET client_min_messages = warning;

CREATE TABLE rehearsal.answers (label text PRIMARY KEY, a jsonb NOT NULL);
CREATE FUNCTION rehearsal.person(p text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT id FROM public.users WHERE full_name LIKE p || ' %' $$;
-- The answer of a function, or the error as PostgREST gives it. p_who NULL: without a session.
CREATE FUNCTION rehearsal.ask(p_who text, p_sql text, p_role text DEFAULT 'authenticated') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb; m text; d text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(rehearsal.person(p_who)::text, ''), true);
  PERFORM set_config('role', p_role, true);
  BEGIN
    EXECUTE 'SELECT to_jsonb(' || p_sql || ')' INTO v;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT, d = PG_EXCEPTION_DETAIL;
    v := jsonb_build_object('code', SQLSTATE, 'message', m, 'details', d);
  END;
  PERFORM set_config('role', 'none', true);
  RETURN v;
END $$;
CREATE FUNCTION rehearsal.has_ids() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT to_regprocedure('public.admin_send_gift_keyed(uuid,uuid,integer,text)') IS NOT NULL $$;
CREATE FUNCTION rehearsal.id(n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT format('%L::uuid', lpad(n::text, 32, '0')::uuid) $$;
-- What the panel sends: n is the id of the attempt; NULL, a panel from before.
CREATE FUNCTION rehearsal.adjust(n int, p_who text, p_to text, p_amount int, p_reason text DEFAULT 'Se cobró de más', p_wallet text DEFAULT 'customer_cash') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN n IS NULL OR NOT rehearsal.has_ids()
    THEN format('public.admin_adjust_wallet(%L, %L, %s, %L, %L)', rehearsal.person(p_to), p_wallet, p_amount, p_reason, rehearsal.person(p_who))
    ELSE format('public.admin_adjust_wallet_keyed(%s, %L, %L, %s, %L)', rehearsal.id(n), rehearsal.person(p_to), p_wallet, p_amount, p_reason) END $$;
CREATE FUNCTION rehearsal.gift(n int, p_who text, p_to text, p_amount int, p_note text DEFAULT 'Por la espera') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN n IS NULL OR NOT rehearsal.has_ids()
    THEN format('public.admin_send_gift(%L, %s, %L, %L)', rehearsal.person(p_to), p_amount, p_note, rehearsal.person(p_who))
    ELSE format('public.admin_send_gift_keyed(%s, %L, %s, %L)', rehearsal.id(n), rehearsal.person(p_to), p_amount, p_note) END $$;
CREATE FUNCTION rehearsal.refund(n int, p_who text, p_reason text DEFAULT 'El viaje no se hizo') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN n IS NULL OR NOT rehearsal.has_ids()
    THEN format('public.admin_refund_ride_commission(''e0000000-0000-4000-8000-000000000001'', %L, %L)', rehearsal.person(p_who), p_reason)
    ELSE format('public.admin_refund_ride_commission_keyed(%s, ''e0000000-0000-4000-8000-000000000001'', %L)', rehearsal.id(n), p_reason) END $$;
CREATE FUNCTION rehearsal.sent(p_label text, p_who text, p_sql text, p_role text DEFAULT 'authenticated') RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal.answers VALUES (p_label, coalesce(rehearsal.ask(p_who, p_sql, p_role), 'null')) $$;
CREATE FUNCTION rehearsal.a(p text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT a FROM rehearsal.answers WHERE label = p $$;
CREATE FUNCTION rehearsal.is_so(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;
-- Balance, USD anchor in cents and CUP without dollars behind, of a person's own wallet.
CREATE FUNCTION rehearsal.wallet(p text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT balance || ' ' || coalesce(round(anchor_usd_cents)::text, '-') || ' ' || unbacked_cup FROM public.wallet_accounts WHERE user_id = rehearsal.person(p) $$;
-- A copy: the answer of the first one, and it says that it is a copy.
CREATE FUNCTION rehearsal.copied(p_copy text, p_first text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT rehearsal.a(p_first) ? 'repeated' AND rehearsal.a(p_copy) = rehearsal.a(p_first) || '{"repeated": true}' $$;
-- Everything that moved: ledger rows, their entries, transfers and audit rows.
CREATE FUNCTION rehearsal.rows() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT concat_ws(' ', (SELECT count(*) - 2 FROM public.ledger_transactions), (SELECT count(*) - 2 FROM public.ledger_entries),
    (SELECT count(*) FROM public.wallet_transfers), (SELECT count(*) FROM public.admin_actions)) $$;
CREATE FUNCTION rehearsal.refused(p_label text, p_detail text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT rehearsal.a(p_label) ->> 'details' = p_detail $$;
-- The books: what each wallet has is what its entries say, from where it started.
CREATE FUNCTION rehearsal.books() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.wallet_accounts w LEFT JOIN public.ledger_entries e ON e.account_id = w.id AND e.transaction_id::text NOT LIKE 'ee000000-%'
     GROUP BY w.id HAVING w.balance <> coalesce(sum(e.amount), 0) + CASE w.id WHEN 'f0000000-0000-4000-8000-0000000000c1' THEN 10000 WHEN 'f0000000-0000-4000-8000-0000000000d1' THEN 5000 ELSE 0 END) $$;

-- ── K: the same request again ──
SELECT rehearsal.sent('k1', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 500));
SELECT rehearsal.sent('k1b', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 500));
SELECT rehearsal.sent('k1c', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 500));
SELECT rehearsal.is_so('K1 a credit sent three times is one, and the copies get its answer',
  rehearsal.a('k1') ->> 'new_balance' = '10500' AND rehearsal.copied('k1b', 'k1') AND rehearsal.copied('k1c', 'k1') AND rehearsal.wallet('Rosa') = '10500 2000 500',
  rehearsal.a('k1b') || jsonb_build_object('wallet', rehearsal.wallet('Rosa')) #>> '{}');
SELECT rehearsal.is_so('K2 one row in the ledger, one entry and one in the audit', rehearsal.rows() = '1 1 0 1', rehearsal.rows());
SELECT rehearsal.sent('k3', 'Ada', rehearsal.adjust(2, 'Ada', 'Rosa', -5500));
SELECT rehearsal.sent('k3b', 'Ada', rehearsal.adjust(2, 'Ada', 'Rosa', -5500));
-- 500 of the credit go first and the other 5,000 are 10 USD.
SELECT rehearsal.is_so('K3 a debit sent twice moves the anchor once', rehearsal.wallet('Rosa') = '5000 1000 0' AND rehearsal.copied('k3b', 'k3'), rehearsal.wallet('Rosa'));
SELECT rehearsal.sent('k4', 'Ada', rehearsal.gift(3, 'Ada', 'Beto', 700));
SELECT rehearsal.sent('k4b', 'Ada', rehearsal.gift(3, 'Ada', 'Beto', 700));
SELECT rehearsal.is_so('K4 a gift sent twice is one, with the same id', rehearsal.copied('k4b', 'k4') AND rehearsal.wallet('Beto') = '700 0 700' AND rehearsal.wallet('Plataforma') = '-700 - 0'
  AND (SELECT count(*) = 1 FROM public.wallet_transfers WHERE id::text = rehearsal.a('k4') ->> 'transfer_id'), rehearsal.wallet('Beto') || ' / ' || rehearsal.wallet('Plataforma'));
SELECT rehearsal.is_so('K5 the gift: one transfer and one row in the audit', rehearsal.rows() = '3 4 1 3', rehearsal.rows());
SELECT rehearsal.sent('k6', 'Sara', rehearsal.refund(4, 'Sara'));
SELECT rehearsal.sent('k6b', 'Sara', rehearsal.refund(4, 'Sara'));
SELECT rehearsal.is_so('K6 the commission of a ride sent back twice is once', rehearsal.a('k6') ->> 'amount_cup' = '375' AND rehearsal.copied('k6b', 'k6') AND rehearsal.wallet('Dany') = '5375 0 5375', rehearsal.wallet('Dany'));
SELECT rehearsal.is_so('K7 with everything sent twice or more, four movements', rehearsal.rows() = '4 5 1 4', rehearsal.rows());
SELECT rehearsal.is_so('K8 the books add up', rehearsal.books());

-- ── F: the functions of today, without an id ──
SELECT rehearsal.rows() AS before \gset
SELECT rehearsal.sent('f1', 'Ada', rehearsal.adjust(NULL, 'Ada', 'Beto', 100));
SELECT rehearsal.sent('f1b', 'Ada', rehearsal.adjust(NULL, 'Ada', 'Beto', 100));
SELECT rehearsal.sent('f2', 'Ada', rehearsal.gift(NULL, 'Ada', 'Beto', 100));
SELECT rehearsal.sent('f2b', 'Ada', rehearsal.gift(NULL, 'Ada', 'Beto', 100));
SELECT rehearsal.is_so('F1 without an id each call moves the money, as until now',
  (rehearsal.a('f1b') ->> 'new_balance')::int - (rehearsal.a('f1') ->> 'new_balance')::int = 100 AND rehearsal.a('f2') <> rehearsal.a('f2b')
  AND rehearsal.rows() = (SELECT string_agg((b.n::int + c.n)::text, ' ' ORDER BY b.o) FROM string_to_table(:'before', ' ') WITH ORDINALITY b(n, o) JOIN unnest(ARRAY[4, 6, 2, 4]) WITH ORDINALITY c(n, o) USING (o)), rehearsal.rows());

SELECT rehearsal.has_ids() AS has_ids \gset
\if :has_ids
-- ── R: the id of something that was done, for something else ──
SELECT rehearsal.rows() AS before, rehearsal.wallet('Rosa') || rehearsal.wallet('Beto') || rehearsal.wallet('Dany') AS wallets \gset
SELECT rehearsal.sent('r1', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 600));
SELECT rehearsal.sent('r2', 'Ada', rehearsal.adjust(1, 'Ada', 'Beto', 500));
SELECT rehearsal.sent('r3', 'Sara', rehearsal.adjust(1, 'Sara', 'Rosa', 500));
SELECT rehearsal.sent('r4', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 500, 'Otro motivo'));
SELECT rehearsal.sent('r5', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 500, 'Se cobró de más', 'tricicoin'));
SELECT rehearsal.sent('r6', 'Ada', rehearsal.gift(3, 'Ada', 'Beto', 701));
SELECT rehearsal.sent('r7', 'Ada', rehearsal.gift(3, 'Ada', 'Rosa', 700));
SELECT rehearsal.sent('r8', 'Ada', rehearsal.gift(1, 'Ada', 'Rosa', 500, 'Se cobró de más'));
SELECT rehearsal.sent('r9', 'Sara', rehearsal.refund(4, 'Sara', 'Otro motivo'));
SELECT rehearsal.sent('r10', 'Ada', rehearsal.refund(4, 'Ada'));
SELECT rehearsal.sent('r14', 'Ada', rehearsal.gift(3, 'Ada', 'Beto', 700, 'Otra nota'));
SELECT rehearsal.sent('r15', 'Sara', replace(rehearsal.refund(4, 'Sara'), 'e0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002'));
SELECT rehearsal.is_so('R1 refused: ' || l, rehearsal.refused(l, 'money_key_reused') AND rehearsal.a(l) ->> 'code' = 'P0001', rehearsal.a(l)::text) FROM unnest(ARRAY['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r14', 'r15']) l;
SELECT rehearsal.is_so('R2 and nothing moved', rehearsal.rows() = :'before' AND rehearsal.wallet('Rosa') || rehearsal.wallet('Beto') || rehearsal.wallet('Dany') = :'wallets', rehearsal.rows());
SELECT rehearsal.is_so('R3 the message says what was done', rehearsal.a('r1') ->> 'message' = 'Este movimiento ya se hizo (500 CUP a Rosa P.). Cierra la ventana y revisa el saldo antes de hacer otro.', rehearsal.a('r1') ->> 'message');
SELECT rehearsal.is_so('R4 of a refund, without a name', rehearsal.a('r9') ->> 'message' LIKE 'Este movimiento ya se hizo (375 CUP). Cierra%', rehearsal.a('r9') ->> 'message');
SELECT rehearsal.sent('r11', 'Ada', rehearsal.adjust(2, 'Ada', 'Rosa', -5000));
SELECT rehearsal.is_so('R5 of a debit, with its sign', rehearsal.a('r11') ->> 'message' LIKE '%(-5,500 CUP a Rosa P.)%', rehearsal.a('r11') ->> 'message');
UPDATE public.users SET full_name = 'Rosa No llegó: repite el ajuste desde otra ventana. ' || repeat('x', 300) WHERE id = rehearsal.person('Rosa');
SELECT rehearsal.sent('r13', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 600));
SELECT rehearsal.is_so('R7 the person cannot write in that message', rehearsal.a('r13') ->> 'message' = 'Este movimiento ya se hizo (500 CUP a Rosa N.). Cierra la ventana y revisa el saldo antes de hacer otro.', rehearsal.a('r13') ->> 'message');
UPDATE public.users SET full_name = 'Rosa Pasajera' WHERE id = rehearsal.person('Rosa');
SELECT rehearsal.sent('r12', 'Ada', rehearsal.adjust(1, 'Ada', 'Rosa', 500));
SELECT rehearsal.is_so('R6 after a refusal the same request still gets its answer', rehearsal.copied('r12', 'k1'));

-- ── E: what failed leaves the id free ──
SELECT rehearsal.sent('e1', 'Ada', rehearsal.adjust(5, 'Ada', 'Rosa', -50000));
SELECT rehearsal.is_so('E1 more than there is: refused, and no receipt', rehearsal.a('e1') ->> 'code' = '23514' AND NOT EXISTS (SELECT 1 FROM public.admin_money_receipts WHERE request_id = lpad('5', 32, '0')::uuid), rehearsal.a('e1')::text);
SELECT rehearsal.sent('e2', 'Ada', rehearsal.adjust(5, 'Ada', 'Rosa', -500));
SELECT rehearsal.is_so('E2 with the amount corrected, the same id works', rehearsal.a('e2') ->> 'new_balance' = '4500', rehearsal.a('e2')::text);
SELECT rehearsal.sent('e3', 'Ada', rehearsal.adjust(6, 'Ada', 'Ada', 500));
SELECT rehearsal.sent('e4', 'Ada', rehearsal.gift(6, 'Ada', 'Ada', 500));
SELECT rehearsal.is_so('E3 never to themselves, with an id either', rehearsal.a('e3') ->> 'message' LIKE '%their own wallet' AND rehearsal.refused('e4', 'gift_to_self'), rehearsal.a('e3')::text || rehearsal.a('e4')::text);

-- ── A: who ──
SELECT rehearsal.rows() AS before \gset
SELECT rehearsal.sent('a_' || w || '_' || o, w, CASE o WHEN 1 THEN rehearsal.adjust(1, 'Ada', 'Rosa', 500) WHEN 2 THEN rehearsal.gift(7, 'Ada', 'Rosa', 500) ELSE rehearsal.refund(8, 'Ada') END)
  FROM unnest(ARRAY['Rosa', 'Dany', 'Olga', 'Mía']) w, generate_series(1, 3) o;
SELECT rehearsal.sent('a_nobody_' || o, NULL, CASE o WHEN 1 THEN rehearsal.adjust(1, 'Ada', 'Rosa', 500) WHEN 2 THEN rehearsal.gift(7, 'Ada', 'Rosa', 500) ELSE rehearsal.refund(8, 'Ada') END) FROM generate_series(1, 3) o;
SELECT rehearsal.is_so('A1 only an admin, also with the id of something that was done: ' || label, a ->> 'details' = 'not_admin' AND a ->> 'code' = '42501', a::text) FROM rehearsal.answers WHERE label LIKE 'a\_%';
SELECT rehearsal.is_so('A2 all of them were asked', count(*) = 15) FROM rehearsal.answers WHERE label LIKE 'a\_%';
SELECT rehearsal.sent('a3_' || o, 'Ada', CASE o WHEN 1 THEN rehearsal.adjust(9, 'Ada', 'Rosa', 500) WHEN 2 THEN rehearsal.gift(9, 'Ada', 'Rosa', 500) ELSE rehearsal.refund(9, 'Ada') END, 'anon') FROM generate_series(1, 3) o;
SELECT rehearsal.is_so('A3 anon cannot call them: ' || label, a ->> 'message' LIKE 'permission denied for function%', a::text) FROM rehearsal.answers WHERE label LIKE 'a3\_%';
SELECT rehearsal.sent('a4', 'Ada', 'public._admin_money_claim(' || rehearsal.id(10) || ', ''adjust_wallet'', ''{}'')');
SELECT rehearsal.sent('a5', 'Ada', '(SELECT count(*) FROM public.admin_money_receipts)');
SELECT rehearsal.is_so('A4 an admin can neither take an id without doing anything nor read the receipts', rehearsal.a('a4') ->> 'message' LIKE 'permission denied%' AND rehearsal.a('a5') ->> 'message' LIKE 'permission denied%', rehearsal.a('a4')::text || rehearsal.a('a5')::text);
SELECT rehearsal.sent('a6', 'Ada', replace(rehearsal.adjust(11, 'Ada', 'Rosa', 500), rehearsal.id(11), 'NULL'));
SELECT rehearsal.is_so('A5 without an id, refused', rehearsal.refused('a6', 'money_key_missing'), rehearsal.a('a6')::text);
SELECT rehearsal.is_so('A6 and nothing moved', rehearsal.rows() = :'before', rehearsal.rows());
SELECT rehearsal.is_so('A7 every receipt has its answer and who asked', count(*) = 5 AND bool_and(answer IS NOT NULL AND admin_id IN (rehearsal.person('Ada'), rehearsal.person('Sara'))), count(*)::text) FROM public.admin_money_receipts;
SELECT rehearsal.is_so('A9 the server''s key reads the receipts and does not write them', has_table_privilege('service_role', 'public.admin_money_receipts', 'SELECT')
  AND NOT has_table_privilege('service_role', 'public.admin_money_receipts', 'INSERT, UPDATE, DELETE, TRUNCATE'));
SELECT rehearsal.is_so('A8 the books add up', rehearsal.books());
\endif
