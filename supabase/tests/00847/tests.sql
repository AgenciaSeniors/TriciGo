-- Checks of the 00847 rehearsal (../00845/helper.sql has rehearsal.t()). Company A has 100,000 CUP and 100
-- dollars behind them; rides 1 to 4 are its shipments, 7 is personal, 8 is of a company out of the pilot.
DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; cora text := 'c0000000-0000-4000-8000-000000000003';
  eva  text := 'e0000000-0000-4000-8000-000000000005';
  a text := 'aaaaaaaa-0000-4000-8000-00000000000a'; d text := 'dddddddd-0000-4000-8000-00000000000d';
  r text := '99999999-0000-4000-8000-00000000000';
  s text := ' ;; ';
  open_ text := 'SELECT ''ok'' FROM (SELECT public._business_hold_open(''' || r || '%s'', %s)) x';
  h1    text := format(open_, 1, 3000);
  give  text := 'SELECT public._business_hold_release(''' || r || '%s'')';
  st    text := 'UPDATE public.rides SET status = %2$L WHERE id = ''' || r || '%1$s'' RETURNING status::text';
  x1    text := format(st, 1, 'canceled');
  -- available / dollar cents behind it / reserved
  acc   text := format('SELECT string_agg(w.balance || COALESCE(''/'' || round(w.anchor_usd_cents, 2), ''''), ''/'' ORDER BY w.account_type::text DESC) FROM public.wallet_accounts w WHERE w.corporate_account_id = %L', a);
  rate  text := 'UPDATE public.exchange_rates SET usd_cup_rate = %s RETURNING 1';
  night text := 'WITH y AS (UPDATE public.ledger_transactions SET idempotency_key = idempotency_key || '':'' || id WHERE type = ''fx_revaluation'' RETURNING 1) SELECT count(*) FROM y ;; SELECT public.revalue_anchored_wallets()';
  hold  text := 'SELECT COALESCE((SELECT status FROM public.business_holds WHERE ride_id = ''' || r || '%s''), ''none'')';
  stop_ text := 'SELECT set_config(''rehearsal.ledger_down'', ''1'', true)';
BEGIN
  -- ── The two tables of the specification: 100,000 at 1,000, a shipment of 3,000 ──
  PERFORM rehearsal.t('N1 requested: 97,000 with 97 dollars behind, and 3,000 reserved', NULL, NULL, h1 || s || acc, '97000/9700.00/3000');
  PERFORM rehearsal.t('N2 a night with the same rate gives nothing back', NULL, NULL, h1 || s || night || s || acc, '97000/9700.00/3000');
  PERFORM rehearsal.t('N3 a night at 1,100', NULL, NULL, h1 || s || format(rate, 1100) || s || night || s || acc, '106700/9700.00/3000');
  PERFORM rehearsal.t('N4 canceled after that night', NULL, NULL, h1 || s || format(rate, 1100) || s || night || s || x1 || s || acc, '109700/10000.00/0');
  PERFORM rehearsal.t('N5 and the next one, as if nothing had been requested', NULL, NULL,
    h1 || s || format(rate, 1100) || s || night || s || x1 || s || night || s || acc, '110000/10000.00/0');
  PERFORM rehearsal.t('N6 a night at 900', NULL, NULL, h1 || s || format(rate, 900) || s || night || s || acc, '87300/9700.00/3000');
  PERFORM rehearsal.t('N7 canceled after that night', NULL, NULL, h1 || s || format(rate, 900) || s || night || s || x1 || s || acc, '90300/10000.00/0');
  PERFORM rehearsal.t('N8 and the next one', NULL, NULL,
    h1 || s || format(rate, 900) || s || night || s || x1 || s || night || s || acc, '90000/10000.00/0');
  -- S8 writes the charge. Here the money moves by hand, to see that the reserve covers it at any rate.
  PERFORM rehearsal.t('N9 delivered after a night at 900: 2,550 and 450, and the available money does not move', NULL, NULL,
    h1 || s || format(rate, 900) || s || night || s ||
    'WITH t AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (''test'', ''ride_payment'', ''posted'') RETURNING id),
          w AS (UPDATE public.wallet_accounts SET balance = balance - 3000 WHERE account_type = ''business_hold'' RETURNING id, balance)
     INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) SELECT t.id, w.id, x, w.balance FROM t, w, unnest(ARRAY[-2550, -450]) x RETURNING 1' || s || acc, '87300/9700.00/0');
  PERFORM rehearsal.t('N10 everything reserved with the rate already at 1,100 and canceled after the night: nothing gained', NULL, NULL,
    format(rate, 1100) || s || format(open_, 1, 100000) || s || night || s || x1 || s || night || s || acc, '110000/10000.00/0');
  PERFORM rehearsal.t('N11 CUP without dollars behind go first and come back', NULL, NULL,
    'UPDATE public.wallet_accounts SET unbacked_cup = 1000, balance = balance + 1000 WHERE corporate_account_id = ''' || a || ''' RETURNING 1' || s || h1 || s || x1 || s ||
    'SELECT balance || ''/'' || unbacked_cup || ''/'' || round(anchor_usd_cents, 2) FROM public.wallet_accounts WHERE account_type = ''corporate_cash'' AND corporate_account_id = ''' || a || '''', '101000/1000/10000.00');
  PERFORM rehearsal.t('N12 every movement leaves the ledger at zero', NULL, NULL, h1 || s || x1 || s ||
    'SELECT string_agg(t.reference_type || '':'' || t.type || '':'' || (SELECT sum(e.amount) || ''/'' || count(*) FROM public.ledger_entries e WHERE e.transaction_id = t.id), '' '' ORDER BY t.reference_type COLLATE "C") FROM public.ledger_transactions t WHERE t.reference_type LIKE ''business!_hold%'' ESCAPE ''!''',
    'business_hold:transfer_out:0/2 business_hold_release:transfer_in:0/2');

  PERFORM rehearsal.t('N13 the ledger row has no author, so the requester cannot read the money of the business in it', cora, NULL, h1 || s || x1 || s ||
    'SELECT count(*) || ''/'' || count(created_by) FROM public.ledger_transactions WHERE reference_type LIKE ''business!_hold%'' ESCAPE ''!''', '2/0');
  PERFORM rehearsal.t('N14 the reserve decides if it was given back, not the keys other movements use', NULL, NULL,
    'INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES (''business_hold:' || r || '1'', ''recharge'', ''posted''), (''business_hold_release:' || r || '1'', ''recharge'', ''posted'') RETURNING 1' || s || h1 || s || x1 || s || acc, '100000/10000.00/0');

  -- ── Reserving ──
  PERFORM rehearsal.t('H1 the last peso can be reserved', NULL, NULL, format(open_, 1, 100000) || s || acc, '0/0.00/100000');
  PERFORM rehearsal.t('H2 one more cannot', NULL, NULL, format(open_, 1, 100001), 'P0001:business_insufficient_funds');
  PERFORM rehearsal.t('H3 what is reserved is not available for the next one', NULL, NULL, format(open_, 1, 98000) || s || format(open_, 2, 3000), 'P0001:business_insufficient_funds');
  PERFORM rehearsal.t('H4 one per ride', NULL, NULL, h1 || s || h1, '23505:business_holds_pkey');
  PERFORM rehearsal.t('H5 not without a price', NULL, NULL, format(open_, 1, 0), 'P0001:invalid_amount');
  PERFORM rehearsal.t('H6 not a personal ride', NULL, NULL, format(open_, 7, 3000), 'P0001:not_a_business_ride');
  PERFORM rehearsal.t('H7 not a company out of the pilot', NULL, NULL, format(open_, 8, 100), 'P0001:business_not_in_pilot');
  PERFORM rehearsal.t('H8 not a ride somebody already took', NULL, NULL, format(st, 1, 'accepted') || s || h1, 'P0001:not_a_business_ride');
  PERFORM rehearsal.t('H9 the balance the business sees: available and reserved', ana, NULL, h1 || s || format('SELECT available || ''/'' || held FROM public.get_corporate_balance(%L)', a), '97000/3000');
  PERFORM rehearsal.t('H10 and its movements, with the ride', ana, NULL, h1 || s || x1 || s ||
    format('SELECT string_agg(kind || '':'' || amount_cup || '':'' || right(reference, 1), '' '' ORDER BY kind COLLATE "C") FROM public.get_business_statement(%L) WHERE kind <> ''credit''', a), 'business_hold:-3000:1 business_hold_release:3000:1');
  PERFORM rehearsal.t('H11 with money reserved a business does not leave the pilot', eva, NULL, format(open_, 1, 100000) || s ||
    format('SELECT public.admin_set_business_pilot(%L, false, ''Sale del piloto'')::text', a), 'P0001:business_has_money');

  -- ── Giving it back ──
  PERFORM rehearsal.t('R1 a canceled shipment gives it back once', NULL, NULL, h1 || s || x1 || s || format(give, 1), 'already_released');
  PERFORM rehearsal.t('R2 a live one does not', NULL, NULL, h1 || s || format(give, 1), 'not_canceled');
  PERFORM rehearsal.t('R3 a ride without a reserve has nothing to give', NULL, NULL, format(st, 7, 'canceled') || s || format(give, 7), 'no_hold');
  PERFORM rehearsal.t('R4 canceled with the parcel picked up: the money waits (D4)', NULL, NULL,
    h1 || s || format(st, 1, 'in_progress') || s || x1 || s || acc, '97000/9700.00/3000');
  PERFORM rehearsal.t('R5 and it says why', NULL, NULL, h1 || s || format('UPDATE public.rides SET pickup_at = now() WHERE id = ''%s1'' RETURNING 1', r) || s || x1 || s || format(give, 1), 'picked_up');
  PERFORM rehearsal.t('R6 nor does the job release that one', NULL, NULL, h1 || s || format(st, 1, 'in_progress') || s || x1 || s || 'SELECT public.release_canceled_business_holds()', '0');
  PERFORM rehearsal.t('R7 the driver leaves before pickup and the search starts again: it stays', NULL, NULL,
    h1 || s || format(st, 1, 'accepted') || s || format(st, 1, 'arrived_at_pickup') || s || format(st, 1, 'searching') || s || acc, '97000/9700.00/3000');
  PERFORM rehearsal.t('R8 and if it is canceled then, it comes back', NULL, NULL,
    h1 || s || format(st, 1, 'accepted') || s || format(st, 1, 'searching') || s || x1 || s || acc, '100000/10000.00/0');
  PERFORM rehearsal.t('R9 only its own: the other shipment keeps its reserve', NULL, NULL, h1 || s || format(open_, 2, 5000) || s || x1 || s || acc, '95000/9500.00/5000');
  PERFORM rehearsal.t('R10 a delivered shipment does not give it back', NULL, NULL, h1 || s || format(st, 1, 'completed') || s || format(give, 1), 'not_canceled');

  -- ── A release that fails ──
  PERFORM rehearsal.t('F1 the cancellation stands', NULL, NULL, h1 || s || stop_ || s || x1, 'canceled');
  PERFORM rehearsal.t('F2 the reserve stays whole', NULL, NULL, h1 || s || stop_ || s || x1 || s || acc, '97000/9700.00/3000');
  PERFORM rehearsal.t('F3 and it is written down', cora, NULL, h1 || s || stop_ || s || x1 || s ||
    'SELECT rpc_name || ''/'' || outcome || ''/'' || right(target_id::text, 1) || ''/'' || (metadata->>''error'') FROM public.rpc_attempt_log', 'business_hold_release/failed/1/the ledger is down');
  PERFORM rehearsal.t('F4 the job gives it back later', NULL, NULL,
    h1 || s || stop_ || s || x1 || s || 'SELECT set_config(''rehearsal.ledger_down'', '''', true)' || s || 'SELECT public.release_canceled_business_holds()' || s || acc, '100000/10000.00/0');
  PERFORM rehearsal.t('F5 while it cannot give back any, the job fails', NULL, NULL,
    h1 || s || stop_ || s || x1 || s || 'SELECT public.release_canceled_business_holds()',
    'P0001:release_canceled_business_holds: 1 hold(s) could not be released; last: ride 99999999-0000-4000-8000-000000000001: P0001 the ledger is down');
  PERFORM rehearsal.t('F6 with nothing to do, it does nothing', NULL, NULL, h1 || s || 'SELECT public.release_canceled_business_holds()', '0');
  PERFORM rehearsal.t('F7 the job is scheduled', NULL, NULL, 'SELECT schedule || '' '' || command FROM cron.job', '4-59/5 * * * * SELECT public.release_canceled_business_holds();');

  PERFORM rehearsal.t('F8 the other rides are dispatched before the accounts are locked', NULL, NULL,
    h1 || s || 'UPDATE public.rides SET status = ''accepted'', driver_id = gen_random_uuid() WHERE id = ''' || r || '1'' RETURNING 1' || s || x1 || s ||
    'SELECT hold_status || ''/'' || (SELECT status FROM public.business_holds) FROM public.redispatch_saw', 'active/released');

  -- ── Another company of the same creator, out of the pilot ── Ana has 5,000 in her own wallet.
  PERFORM rehearsal.t('O1 a reserved shipment does not take from it', NULL, NULL,
    format('UPDATE public.corporate_accounts SET created_by = %L WHERE id = %L RETURNING 1', ana, d) || s || h1 || s || format(open_, 2, 3000) || s ||
    format(give, 3) || s || 'DELETE FROM public.rides WHERE id IN (''' || r || '3'', ''' || r || '4'') RETURNING 1' || s ||
    format('INSERT INTO public.rides (customer_id, corporate_account_id, payment_method, estimated_fare_cup, estimated_fare_trc) VALUES (%L, %L, ''corporate'', 4000, 4000) RETURNING ''ok''', ana, d), 'ok');
  PERFORM rehearsal.t('O2 its own rides still count', NULL, NULL,
    format('UPDATE public.corporate_accounts SET created_by = %L WHERE id = %L RETURNING 1', ana, d) || s || h1 || s || format(open_, 2, 3000) || s ||
    'DELETE FROM public.rides WHERE id IN (''' || r || '3'', ''' || r || '4'') RETURNING 1' || s ||
    format('INSERT INTO public.rides (customer_id, corporate_account_id, payment_method, estimated_fare_cup, estimated_fare_trc) VALUES (%L, %L, ''corporate'', 4950, 4950) RETURNING ''ok''', ana, d), 'P0001:corporate_insufficient_balance');

  -- ── The order of the locks ── The nightly job locks one account of a business, so no race here can show a
  -- wrong order. The charge (S8) will lock the driver's too: this is the order it needs.
  PERFORM rehearsal.t('L1 every function here locks the accounts by ascending id', NULL, NULL,
    'SELECT string_agg(proname, '','' ORDER BY proname COLLATE "C") FROM pg_proc WHERE pronamespace = ''public''::regnamespace AND proname LIKE ''%business!_hold%'' ESCAPE ''!'' AND prosrc LIKE ''%WHERE w.id IN (v_available, v_reserved) ORDER BY w.id FOR UPDATE;%''', '_business_hold_open,_business_hold_release');

  -- ── Nobody but the server ──
  PERFORM rehearsal.t('A1 an admin of the business cannot reserve', ana, 'authenticated', h1, '42501:permission denied for function _business_hold_open');
  PERFORM rehearsal.t('A2 nor give back', ana, 'authenticated', format(give, 1), '42501:permission denied for function _business_hold_release');
  PERFORM rehearsal.t('A3 nor run the job', cora, 'authenticated', 'SELECT public.release_canceled_business_holds()', '42501:permission denied for function release_canceled_business_holds');
  PERFORM rehearsal.t('A4 nor read the reserves', ana, 'authenticated', 'SELECT count(*)::text FROM public.business_holds', '42501:permission denied for table business_holds');
  PERFORM rehearsal.t('A5 nor write one', ana, 'authenticated', format('INSERT INTO public.business_holds (ride_id, corporate_account_id, amount_cup, anchor_usd_cents, unbacked_cup) VALUES (''%s1'', %L, 1, 0, 0) RETURNING 1', r, a), '42501:permission denied for table business_holds');
  PERFORM rehearsal.t('A6 the publishable key neither', NULL, 'anon', h1, '42501:permission denied for function _business_hold_open');
  PERFORM rehearsal.t('A7 the server does', NULL, 'service_role', h1, 'ok');
  PERFORM rehearsal.t('A8 and cannot move money between accounts by hand', NULL, 'service_role',
    format('SELECT public._business_hold_move(''transfer_out'', ''x'', ''%s1'', '''', %L, %L, 1, 0, 0)', r, a, a), '42501:permission denied for function _business_hold_move');
  PERFORM rehearsal.t('A9 the requester who cancels gets it back, though they can call none of this', cora, NULL,
    h1 || s || 'SELECT set_config(''role'', ''authenticated'', true)' || s || x1 || s || 'SELECT set_config(''role'', ''none'', true)' || s || acc, '100000/10000.00/0');
END
$tests$;
