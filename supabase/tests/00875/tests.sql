-- Checks of the 00875 rehearsal (../00845/helper.sql has rehearsal.t(), helpers.sql the rest). rehearsal.money() is: the business's
-- CUP / the cents behind them / reserved, the drivers' CUP / cents, TriciGo's commission, and what the business owes.
\ir helpers.sql

DO $tests$
DECLARE
  ana  text := 'a0000000-0000-4000-8000-000000000001'; beto text := 'b0000000-0000-4000-8000-000000000002'; cora text := 'c0000000-0000-4000-8000-000000000003';
  dani text := 'd0000000-0000-4000-8000-000000000004'; eva text := 'e0000000-0000-4000-8000-000000000005'; fede text := 'f0000000-0000-4000-8000-000000000006';
  gil  text := '10000000-0000-4000-8000-000000000007'; olga text := '20000000-0000-4000-8000-000000000008';
  a    text := 'aaaaaaaa-0000-4000-8000-00000000000a';
  s    text := ' ;; ';
  e_   text := 'AS e0000000-0000-4000-8000-000000000005 ;; ';
  done text := 'SELECT rehearsal.done()' || s;
  wait text := 'SELECT rehearsal.done(1, 300)' || s;
  money text := 'SELECT rehearsal.money()';
  pay  text := format('SELECT public.pay_business_pending(%L, %%s, ''66666666-0000-4000-8000-00000000000%%s'') ->> ''owed_cup''', a) || s;
  joins text := format('INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES (%L, %L, ''employee'', %L) RETURNING 1', a, eva, ana) || s;
  leaves text := format('UPDATE public.corporate_employees SET is_active = false WHERE user_id = %L RETURNING 1', cora) || s;
  disputed text := 'SELECT rehearsal.dispute(rehearsal.ride())' || s;
  charge text := 'SELECT concat_ws(''/'', q ->> ''charged_cup'', q ->> ''extra_cup'', q ->> ''extra_paid_cup'', q ->> ''extra_forgiven_cup'', q ->> ''extra_owed_cup'', q ->> ''cost_cup'', jsonb_array_length(q -> ''corrections''), COALESCE(q #>> ''{corrections,0,reason}'', ''-'')) FROM public.get_business_charge(rehearsal.ride()) q';
  claims text := format('SELECT jsonb_array_length(public.get_business_claims(%L))::text', a);
  closed text := format('SELECT d.blocked::text FROM public._business_pending(%L) d', a);
  -- The second shipment is on its way and its driver waited the 20 minutes that are paid, at %s CUP each.
  waits text := 'SELECT rehearsal.on_way(2)' || s || 'UPDATE public.service_type_configs SET per_wait_minute_rate_cup = %s RETURNING 1' || s ||
    'UPDATE public.rides SET driver_arrived_at = pickup_at - interval ''30 minutes'' WHERE id = rehearsal.ride(2) RETURNING 1' || s;
  -- Nobody was there, the shop asked for it back, and it is home. Then a claim of one of the two rides, and a year.
  home  text := 'SELECT rehearsal.on_way()' || s || 'SELECT rehearsal.nobody()' || s || 'AS ' || ana || s || 'SELECT public.authorize_business_return(rehearsal.ride(), 1185)::text' || s ||
    'SELECT rehearsal.run()' || s || 'SELECT rehearsal.deliver(rehearsal.back())' || s || 'AS ' || s;
  claimed text := format('INSERT INTO public.business_claims (id, ride_id, corporate_account_id, kind, description, opened_by, status, answer, closed_at) VALUES (gen_random_uuid(), rehearsal.%%s, %L, ''damaged'', ''Llegó roto a la tienda'', %L, %%s) RETURNING 1', a, ana) || s;
  trail text := 'UPDATE public.business_parcels SET state_since = now() - interval ''366 days'' RETURNING 1' || s || 'SELECT public.prune_business_parcel_events()' || s ||
    'SELECT count(DISTINCT ride_id)::text FROM public.business_parcel_events';
  today text := 'SELECT public._team_digest_totals((now() AT TIME ZONE public.cuba_tz())::date) #>> ''{money,commission}''';
BEGIN
  -- ── A correction ──
  PERFORM rehearsal.t('C1 200 less: back to the balance of the business', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)', '0/200/985/false');
  PERFORM rehearsal.t('C2 with its dollars, from the commissions, and the driver keeps theirs', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || money, '99015/9901.50/0 1007/100.70 -22');
  PERFORM rehearsal.t('C3 sent twice: one correction', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || 'SELECT rehearsal.fix(200, 1185)' || s ||
    'SELECT rehearsal.fix(200, 1185) || '' '' || rehearsal.money() || '' '' || (SELECT count(*) FROM public.admin_actions WHERE action = ''business_correction'')', '0/200/985/true 99015/9901.50/0 1007/100.70 -22 1');
  PERFORM rehearsal.t('C4 the same key for another amount', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || 'SELECT rehearsal.fix(300, 1185)', 'P0001:business_request_changed');
  PERFORM rehearsal.t('C5 the same key for another shipment', NULL, NULL, done || 'SELECT rehearsal.done(2)' || s || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || 'SELECT rehearsal.fix(200, 1185, 1, 2)', 'P0001:business_request_changed');
  PERFORM rehearsal.t('C6 more than it cost', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(1186, 1185)', 'P0001:correction_over_cost');
  PERFORM rehearsal.t('C7 the screen showed another cost', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || 'SELECT rehearsal.fix(100, 1185, 2)', 'P0001:business_cost_changed');
  PERFORM rehearsal.t('C8 all of it, in two times, and then nothing else', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || 'SELECT rehearsal.fix(985, 985, 2)' || s || 'SELECT rehearsal.fix(1, 0, 3)', 'P0001:correction_over_cost');
  PERFORM rehearsal.t('C9 what is not paid is forgiven first', NULL, NULL, wait || e_ || 'SELECT rehearsal.fix(300, 1485) || '' '' || rehearsal.money()', '300/0/1185/false 98815/9881.50/0 1262/126.20 -77 owes 0');
  PERFORM rehearsal.t('C10 and the rest goes back', NULL, NULL, wait || e_ || 'SELECT rehearsal.fix(400, 1485) || '' '' || rehearsal.money()', '300/100/1085/false 98915/9891.50/0 1262/126.20 -177 owes 0');
  PERFORM rehearsal.t('C11 of a wait it had paid in part', NULL, NULL, wait || 'AS ' || ana || s || format(pay, 100, 1) || e_ || 'SELECT rehearsal.fix(300, 1485) || '' '' || rehearsal.money()', '200/100/1185/false 98815/9881.50/0 1262/126.20 -77 owes 0');
  PERFORM rehearsal.t('C12 the charge stays as it was, and the correction points at it', NULL, NULL, wait || e_ || 'SELECT rehearsal.fix(400, 1485)' || s ||
    'SELECT concat_ws(''/'', h.captured_cup, x.amount_cup, t.idempotency_key = ''corporate_ride_payment:'' || h.ride_id, c.cost_before_cup) FROM public.business_holds h JOIN public.business_extras x USING (ride_id) JOIN public.business_corrections c USING (ride_id) JOIN public.ledger_transactions t ON t.id = c.corrects_transaction_id', '1185/300/t/1485');
  PERFORM rehearsal.t('C13 its entries add up to zero', NULL, NULL, wait || e_ || 'SELECT rehearsal.fix(400, 1485)' || s ||
    'SELECT count(*) || ''/'' || sum(e.amount) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.reference_type = ''business_correction''', '2/0');
  PERFORM rehearsal.t('C14 a shipment on its way', NULL, NULL, 'SELECT rehearsal.on_way()' || s || e_ || 'SELECT rehearsal.fix(200, 1185)', 'P0001:business_not_charged');
  PERFORM rehearsal.t('C15 a ride that no business pays', NULL, NULL, 'SELECT rehearsal.her_own_ride()::text' || s || e_ ||
    'SELECT public.admin_correct_business_charge(''99999999-0000-4000-8000-000000000001'', 1, 1, ''Cualquiera'', gen_random_uuid())::text', 'P0001:business_shipment_not_found');
  PERFORM rehearsal.t('C16 an operator moves no money', NULL, NULL, done || 'AS ' || olga || s || 'SELECT rehearsal.fix(200, 1185)', '42501:not_admin');
  PERFORM rehearsal.t('C17 nor does the business', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.fix(200, 1185)', '42501:not_admin');
  PERFORM rehearsal.t('C18 an admin who works in the business', NULL, NULL, done || joins || e_ || 'SELECT rehearsal.fix(200, 1185)', 'P0001:self_action');
  PERFORM rehearsal.t('C19 without a rate of today', NULL, NULL, done || 'UPDATE public.exchange_rates SET fetched_at = now() - interval ''3 days'' RETURNING 1' || s || e_ || 'SELECT rehearsal.fix(200, 1185)', 'P0001:fx_unavailable');
  PERFORM rehearsal.t('C20 to forgive, no rate is needed', NULL, NULL, wait || 'UPDATE public.exchange_rates SET fetched_at = now() - interval ''3 days'' RETURNING 1' || s || e_ || 'SELECT rehearsal.fix(300, 1485)', '300/0/1185/false');
  PERFORM rehearsal.t('C21 a business that left the pilot', NULL, NULL, done || 'UPDATE public.business_pilot_accounts SET enrolled = false RETURNING 1' || s || e_ || 'SELECT rehearsal.fix(200, 1185)', 'P0001:business_not_in_pilot');
  PERFORM rehearsal.t('C22 without a reason', NULL, NULL, done || e_ || 'SELECT public.admin_correct_business_charge(rehearsal.ride(), 1, 1185, ''  no '', gen_random_uuid())::text', 'P0001:reason_required');
  PERFORM rehearsal.t('C23 zero', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(0, 1185)', 'P0001:invalid_amount');
  PERFORM rehearsal.t('C24 the admins of the business are told, and nobody else', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || 'SELECT rehearsal.heard(''Corregimos el cobro de un envío'')', '1,2');
  PERFORM rehearsal.t('C25 a claim of another shipment', NULL, NULL, done || 'SELECT rehearsal.done(2)' || s || 'AS ' || ana || s || 'SELECT rehearsal.claim(''lost'', 1, 2)' || s || e_ ||
    'SELECT rehearsal.fix(200, 1185, 1, 1, ''cccccccc-0000-4000-8000-000000000001'')', 'P0001:claim_not_found');
  PERFORM rehearsal.t('C26 and one of this', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || e_ ||
    'SELECT rehearsal.fix(200, 1185, 1, 1, ''cccccccc-0000-4000-8000-000000000001'')' || s || 'SELECT (claim_id IS NOT NULL)::text FROM public.business_corrections', 'true');

  -- ── The trail of a parcel, a year later ──
  PERFORM rehearsal.t('T1 it stays while a claim of the way out is open', NULL, NULL, home || format(claimed, 'ride()', '''open'', NULL, NULL') || trail, '1');
  PERFORM rehearsal.t('T2 and while the team looks at one of the way back', NULL, NULL, home || format(claimed, 'back()', '''reviewing'', NULL, NULL') || trail, '1');
  PERFORM rehearsal.t('T3 answered, it goes', NULL, NULL, home || format(claimed, 'ride()', '''resolved'', ''Lo pagamos'', now()') || format(claimed, 'back()', '''rejected'', ''No vino así'', now()') || trail, '0');

  -- ── More than 20 to tell ──
  PERFORM rehearsal.t('H1 the driver cannot deliver: who follows the shipment is told, among 24', NULL, NULL, 'SELECT rehearsal.more_admins()' || s || 'SELECT rehearsal.on_way()' || s || 'SELECT rehearsal.nobody()' || s ||
    format('SELECT count(*) || ''/'' || bool_or(body ->> ''user_id'' = %L) FROM public.http_calls WHERE body #>> ''{data,event}'' = ''business_parcel''', cora), '20/true');
  PERFORM rehearsal.t('H2 the answer of a claim: who wrote it is told', NULL, NULL, 'SELECT rehearsal.more_admins()' || s || done || 'AS ' || cora || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''resolved'')' || s ||
    format('SELECT jsonb_array_length(body -> ''user_ids'') || ''/'' || ((body -> ''user_ids'') ? %L) FROM public.http_calls WHERE body ->> ''title'' = ''Respondimos tu reclamo''', cora), '20/true');

  -- ── The limit ──
  PERFORM rehearsal.t('L1 forgiving what closed the orders does not open them while something is owed', NULL, NULL, 'SELECT rehearsal.owes(4800)' || s || wait || e_ || 'SELECT rehearsal.fix(300, 1485)' || s || 'SELECT rehearsal.book(2)', 'P0001:business_pending_limit');
  PERFORM rehearsal.t('L2 paying the rest does', NULL, NULL, 'SELECT rehearsal.owes(4800)' || s || wait || e_ || 'SELECT rehearsal.fix(300, 1485)' || s || 'AS ' || ana || s || format(pay, 4800, 1) || 'SELECT rehearsal.book(2)', 'searching');
  PERFORM rehearsal.t('L3 and so does forgiving all of it', NULL, NULL, 'SELECT rehearsal.done(1, 5000)' || s || e_ || 'SELECT rehearsal.fix(5000, 6185)' || s || 'SELECT rehearsal.book(2)', 'searching');
  PERFORM rehearsal.t('L4 under the limit nothing is closed', NULL, NULL, 'SELECT rehearsal.owes(1000)' || s || wait || e_ || 'SELECT rehearsal.fix(300, 1485)' || s || 'SELECT rehearsal.book(2)', 'searching');
  PERFORM rehearsal.t('L5 a wait filled the limit by itself: forgiving a part is remembered', NULL, NULL, wait || 'SELECT rehearsal.owes(2800)' || s || format(waits, 100) || e_ || 'SELECT rehearsal.fix(300, 1485)' || s || closed, 'true');
  PERFORM rehearsal.t('L6 all that is owed is forgiven: it opens, with a wait still to be charged', NULL, NULL, format(waits, 15) || 'SELECT rehearsal.done(1, 5000)' || s || closed || s || e_ || 'SELECT rehearsal.fix(5000, 6185)' || s || closed, 'false');

  -- ── A dispute ──
  PERFORM rehearsal.t('D1 the refund goes to the business', NULL, NULL, done || disputed || e_ || 'SELECT rehearsal.refund(1000) || '' '' || rehearsal.money()', 'refunded 99815/9981.50/0 1007/100.70 -822');
  PERFORM rehearsal.t('D2 and not to who asked for the shipment', NULL, NULL, done || disputed || e_ || 'SELECT rehearsal.refund(1000)' || s ||
    format('SELECT COALESCE(sum(balance), 0)::text FROM public.wallet_accounts WHERE user_id = %L', cora), '0');
  PERFORM rehearsal.t('D3 the dispute says which movement it was', NULL, NULL, done || disputed || e_ || 'SELECT rehearsal.refund(1000)' || s ||
    'SELECT concat_ws(''/'', d.status, d.refund_amount_trc, t.reference_type, c.dispute_id = d.id) FROM public.ride_disputes d JOIN public.ledger_transactions t ON t.id = d.refund_transaction_id JOIN public.business_corrections c ON c.ledger_transaction_id = t.id', 'resolved_rider/1000/business_correction/t');
  PERFORM rehearsal.t('D4 a correction and a dispute share what it cost', NULL, NULL, done || disputed || e_ || 'SELECT rehearsal.fix(500, 1185)' || s || 'SELECT rehearsal.refund(1000)', 'P0001:correction_over_cost');
  PERFORM rehearsal.t('D5 what was not paid is forgiven', NULL, NULL, wait || disputed || e_ || 'SELECT rehearsal.refund(300)' || s ||
    'SELECT d.status || '' '' || (d.refund_transaction_id IS NULL) || '' '' || rehearsal.money() FROM public.ride_disputes d', 'resolved_rider true 98815/9881.50/0 1262/126.20 -77 owes 0');
  PERFORM rehearsal.t('D6 through the proposal of an operator', NULL, NULL, done || disputed || format('INSERT INTO public.ride_dispute_escalations (dispute_id, resolution, suggested_trc, reason, escalated_by) VALUES (''dddddddd-0000-4000-8000-000000000001'', ''credit'', 200, ''Esperó menos'', %L) RETURNING 1', olga) || s || e_ ||
    'SELECT public.admin_refund_escalated_dispute((SELECT id FROM public.ride_dispute_escalations), 200) ->> ''success''' || s || money, '99015/9901.50/0 1007/100.70 -22');
  PERFORM rehearsal.t('D7 before it was charged', NULL, NULL, done || 'UPDATE public.business_holds SET status = ''active'', captured_cup = NULL, closed_at = NULL RETURNING 1' || s || disputed || e_ || 'SELECT rehearsal.refund(200)', 'P0001:business_not_charged');
  PERFORM rehearsal.t('D8 an admin who works in the business', NULL, NULL, done || disputed || joins || e_ || 'SELECT rehearsal.refund(200)', 'P0001:self_action');
  PERFORM rehearsal.t('D9 twice', NULL, NULL, done || disputed || e_ || 'SELECT rehearsal.refund(200)' || s || 'SELECT rehearsal.refund(200)', 'P0001:Dispute dddddddd-0000-4000-8000-000000000001 is already resolved (status: resolved_rider)');
  PERFORM rehearsal.t('D10 any other ride pays who rode, as today', NULL, NULL, 'SELECT rehearsal.dispute(rehearsal.her_own_ride())' || s || e_ || 'SELECT rehearsal.refund(700)' || s ||
    format('SELECT concat_ws(''/'', w.balance, (SELECT reference_type FROM public.ledger_transactions WHERE idempotency_key LIKE ''dispute_refund:%%''), (SELECT count(*) FROM public.business_corrections)) FROM public.wallet_accounts w WHERE w.user_id = %L AND w.account_type = ''customer_cash''', cora), '700/ride/0');

  -- ── A claim ──
  PERFORM rehearsal.t('K1 who asked for the shipment', NULL, NULL, 'SELECT rehearsal.on_way()' || s || 'AS ' || cora || s || 'SELECT rehearsal.claim()', 'open/false');
  PERFORM rehearsal.t('K2 an admin who did not', NULL, NULL, done || 'AS ' || beto || s || 'SELECT rehearsal.claim()', 'open/false');
  PERFORM rehearsal.t('K3 another employee', NULL, NULL, done || 'AS ' || gil || s || 'SELECT rehearsal.claim()', 'P0001:business_shipment_not_found');
  PERFORM rehearsal.t('K4 another business', NULL, NULL, done || 'AS ' || dani || s || 'SELECT rehearsal.claim()', 'P0001:business_shipment_not_found');
  PERFORM rehearsal.t('K5 the driver', NULL, NULL, done || 'AS ' || fede || s || 'SELECT rehearsal.claim()', 'P0001:business_shipment_not_found');
  PERFORM rehearsal.t('K6 who asked and left', NULL, NULL, done || leaves || 'AS ' || cora || s || 'SELECT rehearsal.claim()', 'P0001:business_shipment_not_found');
  PERFORM rehearsal.t('K7 an admin, after they left', NULL, NULL, done || leaves || 'AS ' || ana || s || 'SELECT rehearsal.claim()', 'open/false');
  PERFORM rehearsal.t('K8 an employee about what was charged', NULL, NULL, done || 'AS ' || cora || s || 'SELECT rehearsal.claim(''charge'')', 'P0001:not_corporate_admin');
  PERFORM rehearsal.t('K9 before the driver had it', NULL, NULL, 'SELECT rehearsal.book()' || s || 'AS ' || ana || s || 'SELECT rehearsal.claim()', 'P0001:claim_before_pickup');
  PERFORM rehearsal.t('K10 sent twice: one claim, and the team told once', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s ||
    'SELECT rehearsal.claim() || '' '' || (SELECT count(*) FROM public.business_claims) || '' '' || (SELECT count(*) FROM public.http_calls WHERE label = ''business-claim-alert'')', 'open/true 1 1');
  PERFORM rehearsal.t('K11 a second one while nobody answered', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'SELECT rehearsal.claim(''damaged'', 2)', 'P0001:claim_already_open');
  PERFORM rehearsal.t('K12 and after the answer', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''rejected'')' || s || 'AS ' || ana || s || 'SELECT rehearsal.claim(''damaged'', 2)', 'open/false');
  PERFORM rehearsal.t('K13 the same key for another shipment', NULL, NULL, done || 'SELECT rehearsal.done(2)' || s || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'SELECT rehearsal.claim(''lost'', 1, 2)', 'P0001:business_request_changed');
  PERFORM rehearsal.t('K14 a kind that does not exist', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim(''theft'')', 'P0001:claim_kind_invalid');
  PERFORM rehearsal.t('K15 without saying what happened', NULL, NULL, done || 'AS ' || ana || s || 'SELECT public.open_business_claim(rehearsal.ride(), ''lost'', ''  nada  '', gen_random_uuid())::text', 'P0001:claim_description_invalid');
  PERFORM rehearsal.t('K16 the push to the team does not say what the person wrote', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s ||
    'SELECT (body::text LIKE ''%aparece%'') || '' '' || (body ->> ''title'') FROM public.http_calls WHERE label = ''business-claim-alert''', 'false Reclamo de un negocio');
  PERFORM rehearsal.t('K17 no money moves, with the claim or with its answer', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''resolved'')' || s || money, '98815/9881.50/0 1007/100.70 178');
  PERFORM rehearsal.t('K18 the business reads the answer', NULL, NULL, done || 'AS ' || cora || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''reviewing'', NULL)' || s || 'SELECT rehearsal.answer(''reviewing'', ''resolved'')' || s || 'AS ' || cora || s ||
    format('SELECT concat_ws(''/'', q ->> ''status'', q ->> ''answer'', q ->> ''opened_by_name'') FROM jsonb_array_elements(public.get_business_claims(%L)) q', a), 'resolved/Lo revisamos con el conductor/Cora');
  PERFORM rehearsal.t('K19 an answer without words', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''rejected'', ''no'')', 'P0001:claim_answer_required');
  PERFORM rehearsal.t('K20 the panel showed another state', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''reviewing'', ''rejected'')', 'P0001:claim_changed');
  PERFORM rehearsal.t('K21 a closed one is not answered again', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''rejected'')' || s || 'SELECT rehearsal.answer(''rejected'', ''resolved'')', 'P0001:claim_changed');
  PERFORM rehearsal.t('K22 the business does not answer itself', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'SELECT rehearsal.answer(''open'', ''resolved'')', '42501:not_ops_staff');
  PERFORM rehearsal.t('K23 nor somebody of the team who works there', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || joins || e_ || 'SELECT rehearsal.answer(''open'', ''resolved'')', 'P0001:self_action');
  PERFORM rehearsal.t('K24 who hears the answer: the admins and who wrote it', NULL, NULL, done || 'AS ' || cora || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''resolved'')' || s || 'SELECT rehearsal.heard(''Respondimos tu reclamo'')', '1,2,3');
  PERFORM rehearsal.t('K25 and not somebody who left', NULL, NULL, done || 'AS ' || cora || s || 'SELECT rehearsal.claim()' || s || leaves || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''resolved'')' || s || 'SELECT rehearsal.heard(''Respondimos tu reclamo'')', '1,2');
  PERFORM rehearsal.t('K26 an employee does not read the claims about what was charged', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim(''charge'')' || s || 'AS ' || cora || s || claims, '0');
  PERFORM rehearsal.t('K27 an admin does', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim(''charge'')' || s || 'AS ' || beto || s || claims, '1');
  PERFORM rehearsal.t('K28 another employee reads none', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || gil || s || claims, '0');
  PERFORM rehearsal.t('K29 who left reads nothing', NULL, NULL, done || 'AS ' || cora || s || 'SELECT rehearsal.claim()' || s || leaves || 'AS ' || cora || s || claims, 'P0001:not_business_member');
  PERFORM rehearsal.t('K30 the panel has the ones without an answer', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s ||
    'SELECT concat_ws(''/'', jsonb_array_length(q), q #>> ''{0,kind}'', q #>> ''{0,opened_by_name}'') FROM public.ops_business_claims() q', '1/lost/Ana');
  PERFORM rehearsal.t('K31 and of one shipment, all of them', NULL, NULL, done || 'AS ' || ana || s || 'SELECT rehearsal.claim()' || s || 'AS ' || olga || s || 'SELECT rehearsal.answer(''open'', ''resolved'')' || s ||
    'SELECT jsonb_array_length(public.ops_business_claims()) || ''/'' || jsonb_array_length(public.ops_business_claims(rehearsal.ride()))', '0/1');
  PERFORM rehearsal.t('K32 nobody else reads the list of the panel', NULL, NULL, 'AS ' || ana || s || 'SELECT public.ops_business_claims()::text', '42501:not_ops_staff');

  -- ── What everybody reads ──
  PERFORM rehearsal.t('G1 the money of a shipment, for the business: without the reason', NULL, NULL, wait || 'AS ' || ana || s || format(pay, 50, 1) || e_ || 'SELECT rehearsal.fix(100, 1485)' || s || 'AS ' || beto || s || charge, '1185/300/50/100/150/1385/1/-');
  PERFORM rehearsal.t('G2 and the same figures for the team', NULL, NULL, wait || 'AS ' || ana || s || format(pay, 50, 1) || e_ || 'SELECT rehearsal.fix(100, 1485)' || s || 'AS ' || olga || s || charge, '1185/300/50/100/150/1385/1/El conductor no esperó tanto');
  PERFORM rehearsal.t('G3 not for an employee', NULL, NULL, done || 'AS ' || cora || s || charge, 'P0001:business_shipment_not_found');
  PERFORM rehearsal.t('G4 nor another business', NULL, NULL, done || 'AS ' || dani || s || charge, 'P0001:business_shipment_not_found');
  PERFORM rehearsal.t('G5 the statement says what it was and of which shipment', NULL, NULL, done || e_ || 'SELECT rehearsal.fix(200, 1185)' || s || 'AS ' || ana || s ||
    format('SELECT amount_cup || ''/'' || (reference = rehearsal.ride()::text) FROM public.get_business_statement(%L) WHERE kind = ''business_correction''', a), '200/true');

  -- ── What TriciGo earned ──
  PERFORM rehearsal.t('E1 a shipment without a wait counts its commission', NULL, NULL, done || e_ || 'SELECT concat_ws(''/'', earnings_today, earnings_this_week, earnings_this_month) FROM public.get_platform_earnings()', '178/178/178');
  PERFORM rehearsal.t('E2 what the business owes is not earned', NULL, NULL, wait || e_ || 'SELECT concat_ws(''/'', earnings_today, earnings_this_week, earnings_this_month) FROM public.get_platform_earnings()', '-77/-77/-77');
  PERFORM rehearsal.t('E3 until it pays it', NULL, NULL, wait || 'AS ' || ana || s || format(pay, 300, 1) || e_ || 'SELECT earnings_today::text FROM public.get_platform_earnings()', '223');
  PERFORM rehearsal.t('E4 and never, if it was forgiven', NULL, NULL, wait || e_ || 'SELECT rehearsal.fix(300, 1485)' || s || 'SELECT earnings_today::text FROM public.get_platform_earnings()', '-77');
  PERFORM rehearsal.t('E5 the front page of the panel', NULL, NULL, wait || e_ || 'SELECT commission_today || ''/'' || completed_today FROM public.get_admin_dashboard_metrics()', '-77/1');
  PERFORM rehearsal.t('E6 the morning email', NULL, NULL, wait || today, '-77');
  PERFORM rehearsal.t('E7 and with the wait paid', NULL, NULL, wait || 'AS ' || ana || s || format(pay, 300, 1) || 'AS ' || s || today, '223');

  -- ── Who may call what ──
  PERFORM rehearsal.t('A1 the tables are closed to the apps', ana, 'authenticated', 'SELECT count(*)::text FROM public.business_corrections', '42501:permission denied for table business_corrections');
  PERFORM rehearsal.t('A2 and so are the claims', ana, 'authenticated', 'SELECT count(*)::text FROM public.business_claims', '42501:permission denied for table business_claims');
  PERFORM rehearsal.t('A3 nobody corrects through the back door', eva, 'authenticated', 'SELECT (public._business_correct(gen_random_uuid(), 1, 1, ''x'', gen_random_uuid())).ride_id::text', '42501:permission denied for function _business_correct');
  PERFORM rehearsal.t('A4 the functions are open to who signs in', ana, 'authenticated', claims, '0');
  PERFORM rehearsal.t('A5 but not to the public', NULL, 'anon', claims, '42501:permission denied for function get_business_claims');
END
$tests$;
