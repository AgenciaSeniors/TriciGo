-- Checks of the 00845 rehearsal (helper.sql has rehearsal.t()). Company A is in the pilot: Ana created
-- it, Beto is its second admin, Cora its employee. B is Dani's and is not in it. Eva is a platform
-- admin, Olga an operator. The dollar is at 1,000 CUP.
DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002';
  cora text := 'c0000000-0000-4000-8000-000000000003'; dani text := 'd0000000-0000-4000-8000-000000000004';
  eva  text := 'e0000000-0000-4000-8000-000000000005'; olga text := '20000000-0000-4000-8000-000000000008';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; b text := 'bbbbbbbb-0000-4000-8000-00000000000b';
  d text := 'dddddddd-0000-4000-8000-00000000000d';
  cr  text := 'SELECT (public.admin_credit_business(%L, %L, %L, %L))->>''balance_cup''';
  ok1 text := format(cr, a, 100000, 'Transfer 0001-AB', 'Recibo 17');
  acc text := format('(SELECT w.balance || ''/'' || round(w.anchor_usd_cents, 2) FROM public.wallet_accounts w WHERE w.corporate_account_id = %L AND w.account_type = ''corporate_cash'')', a);
  rate text := 'UPDATE public.exchange_rates SET usd_cup_rate = %s RETURNING 1';
  leave text := format('SELECT public.admin_set_business_pilot(%L, false, ''Sale del piloto'')::text', a);
  enter_ text := format('SELECT public.admin_set_business_pilot(%L, true, ''Entra al piloto'')::text', b);
  del text := 'SELECT public.prepare_account_deletion(%L)::text';
  gone text := '{"settled": {}, "anonymized": {}}';
BEGIN
  -- ── The credit ──
  PERFORM rehearsal.t('C01 a platform admin credits the business', eva, 'authenticated', ok1, '100000');
  PERFORM rehearsal.t('C02 the balance has its dollars behind: 100.00', eva, NULL, ok1 || ' ;; SELECT ' || acc, '100000/10000.00');
  PERFORM rehearsal.t('C03 the wallet of the person who created it is not touched', eva, NULL,
    ok1 || format(' ;; SELECT balance::text FROM public.wallet_accounts WHERE user_id = %L AND account_type = ''corporate_cash''', ana), '5000');
  PERFORM rehearsal.t('C04 an admin of the business cannot credit it', ana, 'authenticated', ok1, '42501:not_admin');
  PERFORM rehearsal.t('C05 nor an operator', olga, 'authenticated', ok1, '42501:not_admin');
  PERFORM rehearsal.t('C06 nor the key of the server without a person', NULL, 'service_role', ok1, '42501:not_admin');
  PERFORM rehearsal.t('C07 nor the publishable key', NULL, 'anon', ok1, '42501:permission denied for function admin_credit_business');
  PERFORM rehearsal.t('C08 zero is refused', eva, 'authenticated', format(cr, a, 0, 'Transfer 0001', 'Recibo 17'), 'P0001:invalid_amount');
  PERFORM rehearsal.t('C09 a negative amount too', eva, 'authenticated', format(cr, a, -100, 'Transfer 0001', 'Recibo 17'), 'P0001:invalid_amount');
  PERFORM rehearsal.t('C10 it needs the reference of the payment', eva, 'authenticated', format(cr, a, 1000, ' -- 1', 'Recibo 17'), 'P0001:payment_reference_required');
  PERFORM rehearsal.t('C11 and the receipt', eva, 'authenticated', format(cr, a, 1000, 'Transfer 0001', '  '), 'P0001:receipt_required');
  PERFORM rehearsal.t('C12 a company outside the pilot is refused', eva, 'authenticated', format(cr, b, 1000, 'Transfer 0001', 'Recibo 17'), 'P0001:business_not_in_pilot');
  PERFORM rehearsal.t('C13 a suspended one too', eva, NULL,
    format('UPDATE public.corporate_accounts SET status = ''suspended'' WHERE id = %L RETURNING 1', a) || ' ;; ' || ok1, 'P0001:corporate_not_approved');
  PERFORM rehearsal.t('C14 a platform admin who works for it cannot', cora, NULL,
    format('UPDATE public.users SET role = ''admin'' WHERE id = %L RETURNING 1', cora) || ' ;; ' || ok1, 'P0001:self_action');
  PERFORM rehearsal.t('C15 nor one who created it', ana, NULL,
    format('UPDATE public.users SET role = ''admin'' WHERE id = %L RETURNING 1', ana) || ' ;; ' || ok1, 'P0001:self_action');
  PERFORM rehearsal.t('C16 the same call again gives the first credit back', eva, 'authenticated',
    ok1 || format(' ;; SELECT r->>''repeated'' || ''/'' || (r->>''balance_cup'') FROM (SELECT public.admin_credit_business(%L, 100000, ''Transfer 0001-AB'', ''Recibo 17'') r) x', a), 'true/100000');
  PERFORM rehearsal.t('C17 also written another way: spaces, dashes and case do not make a new payment', eva, NULL,
    ok1 || ' ;; ' || format(cr, a, 100000, 'transfer0001ab', 'Recibo 17') || ' ;; SELECT count(*) || ''/'' || sum(amount) FROM public.ledger_entries', '1/100000');
  PERFORM rehearsal.t('C18 the same payment with another amount is refused', eva, 'authenticated', ok1 || ' ;; ' || format(cr, a, 200000, 'Transfer 0001-AB', 'Recibo 18'), 'P0001:payment_reference_used');
  PERFORM rehearsal.t('C19 and for another business', eva, NULL,
    format('SELECT public.admin_set_business_pilot(%L, true, ''Otro negocio'')', d) || ' ;; ' || ok1 || ' ;; ' || format(cr, d, 100000, 'Transfer 0001-AB', 'Recibo 17'), 'P0001:payment_reference_used');
  PERFORM rehearsal.t('C20 with an old rate nobody credits', eva, NULL,
    'UPDATE public.exchange_rates SET fetched_at = now() - interval ''25 hours'' RETURNING 1 ;; ' || ok1, 'P0001:fx_unavailable');
  PERFORM rehearsal.t('C26 but a credit already given is answered again', eva, NULL,
    ok1 || ' ;; UPDATE public.exchange_rates SET fetched_at = now() - interval ''25 hours'' RETURNING 1 ;; ' ||
    format('SELECT r->>''repeated'' || ''/'' || (r->>''balance_cup'') || ''/'' || (SELECT count(*) FROM public.ledger_entries) FROM (SELECT public.admin_credit_business(%L, 100000, ''Transfer 0001-AB'', ''Recibo 17'') r) x', a), 'true/100000/1');
  PERFORM rehearsal.t('C21 a zero too many is refused', eva, 'authenticated', format(cr, a, 10000001, 'Transfer 0001', 'Recibo 17'), 'P0001:invalid_amount');
  PERFORM rehearsal.t('C24 and a balance the nightly job could not raise', eva, NULL,
    ok1 || format(' ;; UPDATE public.wallet_accounts SET balance = 999999995 WHERE corporate_account_id = %L RETURNING 1 ;; ', a) || format(cr, a, 10, 'Transfer 0002', 'Recibo 18'), 'P0001:invalid_amount');
  PERFORM rehearsal.t('C25 the payment decides if a credit is new, not the keys other movements use', eva, NULL,
    'INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (''business_credit:TRANSFER0001AB'', ''recharge'', ''posted'') RETURNING 1 ;; ' || ok1, '100000');
  PERFORM rehearsal.t('C22 the record says who, how much, at what rate and with which receipt', eva, NULL,
    ok1 || ' ;; SELECT admin_id || ''|'' || reason || ''|'' || (new_values->>''amount_cup'') || ''|'' || (new_values->>''exchange_rate'') || ''|'' || (new_values->>''payment_reference'') FROM public.admin_actions WHERE action = ''business_credit''',
    eva || '|Recibo 17|100000|1000|Transfer 0001-AB');
  PERFORM rehearsal.t('C23 no client reads the credits', eva, 'authenticated', 'SELECT count(*)::text FROM public.business_credits', '42501:permission denied for table business_credits');

  -- ── It follows the dollar (D2) ──
  PERFORM rehearsal.t('F1 the rate goes to 1,100: that night 100,000 are 110,000', eva, NULL,
    ok1 || ' ;; ' || format(rate, 1100) || ' ;; SELECT public.revalue_anchored_wallets() ;; SELECT ' || acc, '110000/10000.00');
  PERFORM rehearsal.t('F2 the rate goes to 900: 90,000', eva, NULL,
    ok1 || ' ;; ' || format(rate, 900) || ' ;; SELECT public.revalue_anchored_wallets() ;; SELECT ' || acc, '90000/10000.00');

  -- ── Two shops of one person ──
  PERFORM rehearsal.t('W1 each business has its own money, also with the same owner', eva, NULL,
    format('UPDATE public.corporate_accounts SET created_by = %L WHERE id = %L RETURNING 1', ana, d) || ' ;; ' ||
    format('SELECT public.admin_set_business_pilot(%L, true, ''Otro negocio'')', d) || ' ;; ' || ok1 || ' ;; ' || format(cr, d, 7000, 'Transfer 0002', 'Recibo 18') || ' ;; ' ||
    'SELECT string_agg(w.balance::text, ''/'' ORDER BY w.balance) FROM public.wallet_accounts w WHERE w.corporate_account_id IS NOT NULL', '7000/100000');
  PERFORM rehearsal.t('W2 a business never owes, whoever writes it', eva, NULL,
    ok1 || ' ;; UPDATE public.wallet_accounts SET balance = -1 WHERE corporate_account_id IS NOT NULL RETURNING 1',
    '23514:wallet_accounts_business_not_negative');
  PERFORM rehearsal.t('W3 an account belongs to a person or to a business', NULL, NULL,
    format('INSERT INTO public.wallet_accounts (user_id, corporate_account_id, account_type, balance) VALUES (%L, %L, ''corporate_cash'', 0) RETURNING 1', cora, b), '23514:wallet_accounts_business_shape');
  PERFORM rehearsal.t('W4 and a business has no wallet of a passenger', NULL, NULL,
    format('INSERT INTO public.wallet_accounts (corporate_account_id, account_type, balance) VALUES (%L, ''customer_cash'', 0) RETURNING 1', b), '23514:wallet_accounts_business_shape');

  -- ── What each person sees ──
  PERFORM rehearsal.t('B1 its admin sees the balance of the business, not of the person who created it', beto, NULL,
    'AS ' || eva || ' ;; ' || ok1 || ' ;; AS ' || beto || format(' ;; SELECT available || ''/'' || held FROM public.get_corporate_balance(%L)', a), '100000/0');
  PERFORM rehearsal.t('B2 before the first credit it is zero, not the wallet of its creator', ana, 'authenticated', format('SELECT available || ''/'' || held FROM public.get_corporate_balance(%L)', a), '0/0');
  PERFORM rehearsal.t('B3 an employee does not see it', cora, 'authenticated', format('SELECT available::text FROM public.get_corporate_balance(%L)', a), '42501:not_corporate_admin');
  PERFORM rehearsal.t('B10 an operator does (00668)', olga, 'authenticated', format('SELECT available || ''/'' || held FROM public.get_corporate_balance(%L)', a), '0/0');
  PERFORM rehearsal.t('B4 a company outside the pilot reads its wallet as before', dani, 'authenticated', format('SELECT available || ''/'' || held FROM public.get_corporate_balance(%L)', b), '100000/0');
  PERFORM rehearsal.t('B5 its admin sees the movement and its reference', eva, NULL,
    ok1 || ' ;; AS ' || beto || format(' ;; SELECT kind || ''|'' || amount_cup || ''|'' || balance_after || ''|'' || reference FROM public.get_business_statement(%L)', a), 'credit|100000|100000|Transfer 0001-AB');
  PERFORM rehearsal.t('B6 and the ones of the exchange rate', eva, NULL,
    ok1 || ' ;; ' || format(rate, 1100) || ' ;; SELECT public.revalue_anchored_wallets() ;; AS ' || beto ||
    format(' ;; SELECT string_agg(kind || '':'' || amount_cup, '','' ORDER BY kind) FROM public.get_business_statement(%L)', a), 'credit:100000,exchange_rate:10000');
  PERFORM rehearsal.t('B7 an employee does not', cora, 'authenticated', format('SELECT count(*)::text FROM public.get_business_statement(%L)', a), '42501:not_corporate_admin');
  PERFORM rehearsal.t('B8 nor the admin of another company', dani, 'authenticated', format('SELECT count(*)::text FROM public.get_business_statement(%L)', a), '42501:not_corporate_admin');
  PERFORM rehearsal.t('B9 page by page nothing repeats and nothing is missing', eva, NULL,
    ok1 || ' ;; ' || format(cr, a, 5, 'Transfer 0002', 'Recibo 18') || ' ;; ' || format(cr, a, 7, 'Transfer 0003', 'Recibo 19') || ' ;; ' ||
    format('WITH p1 AS (SELECT * FROM public.get_business_statement(%1$L, 2)), l AS (SELECT * FROM p1 ORDER BY created_at, entry_id LIMIT 1),
      p2 AS (SELECT s.* FROM l, public.get_business_statement(%1$L, 2, l.created_at, l.entry_id) s)
      SELECT (SELECT count(*) FROM p1) || ''/'' || (SELECT count(*) FROM p2) || ''/'' || (SELECT count(DISTINCT entry_id) FROM (TABLE p1 UNION ALL TABLE p2) u)', a), '2/1/3');

  -- ── Doors ──
  PERFORM rehearsal.t('D1 a card recharge for the business stops before the provider', NULL, 'service_role',
    format('INSERT INTO public.payment_intents (user_id, amount_cup, corporate_account_id) VALUES (%L, 1000, %L) RETURNING ''ok''', ana, a), 'P0001:corporate_pilot_no_card');
  PERFORM rehearsal.t('D2 another company still recharges by card', NULL, 'service_role',
    format('INSERT INTO public.payment_intents (user_id, amount_cup, corporate_account_id) VALUES (%L, 1000, %L) RETURNING ''ok''', dani, b), 'ok');
  PERFORM rehearsal.t('D3 and a person their own wallet', NULL, 'service_role', format('INSERT INTO public.payment_intents (user_id, amount_cup) VALUES (%L, 1000) RETURNING ''ok''', ana), 'ok');
  PERFORM rehearsal.t('L1 with money the business does not leave the pilot', eva, NULL, ok1 || ' ;; ' || leave, 'P0001:business_has_money');
  PERFORM rehearsal.t('L3 nor with dollars left that tonight are money', eva, NULL,
    ok1 || ' ;; UPDATE public.wallet_accounts SET balance = 0, anchor_usd_cents = 909 WHERE corporate_account_id IS NOT NULL RETURNING 1 ;; ' || leave, 'P0001:business_has_money');
  PERFORM rehearsal.t('L4 with a card recharge in course a company does not enter', eva, NULL,
    format('INSERT INTO public.payment_intents (user_id, amount_cup, corporate_account_id) VALUES (%L, 1000, %L) RETURNING 1', dani, b) || ' ;; ' || enter_, 'P0001:business_payment_pending');
  PERFORM rehearsal.t('L5 with one that ended, or was left, it does', eva, NULL,
    format('INSERT INTO public.payment_intents (user_id, amount_cup, corporate_account_id, status, created_at) VALUES (%1$L, 1000, %2$L, ''completed'', now()), (%1$L, 1000, %2$L, ''created'', now() - interval ''3 hours'') RETURNING 1', dani, b) || ' ;; ' || enter_, '{"changed": true, "enrolled": true}');
  PERFORM rehearsal.t('L2 without money it does', eva, 'authenticated', leave, '{"changed": true, "enrolled": false}');
  PERFORM rehearsal.t('X1 who created it cannot delete their account', NULL, 'service_role', format(del, ana), 'P0001:deletion_business');
  PERFORM rehearsal.t('X2 its second admin can', NULL, 'service_role', format(del, beto), gone);
  PERFORM rehearsal.t('X3 unless they are the only one left', NULL, NULL,
    format('UPDATE public.corporate_accounts SET created_by = %L WHERE id = %L RETURNING 1', eva, a) || ' ;; ' ||
    format('UPDATE public.corporate_employees SET is_active = false WHERE corporate_account_id = %L AND user_id = %L RETURNING 1', a, ana) || ' ;; ' || format(del, beto), 'P0001:deletion_business');
  PERFORM rehearsal.t('X6 the anonymous user, who keeps the row of an admin who left, does not count', NULL, NULL,
    format('UPDATE public.corporate_accounts SET created_by = ''00000000-0000-0000-0000-000000000099'' WHERE id = %L RETURNING 1', a) || ' ;; ' ||
    format('UPDATE public.corporate_employees SET user_id = ''00000000-0000-0000-0000-000000000099'' WHERE corporate_account_id = %L AND user_id = %L RETURNING 1', a, ana) || ' ;; ' || format(del, beto), 'P0001:deletion_business');
  PERFORM rehearsal.t('X4 an employee can', NULL, 'service_role', format(del, cora), gone);
  PERFORM rehearsal.t('X5 and the owner of a company outside the pilot', NULL, 'service_role', format(del, dani), gone);
END
$tests$;
