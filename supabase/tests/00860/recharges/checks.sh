# Part of ../run.sh: a rider and their recharges.
if [ "$MIG" != none ]; then
  for fn in process_recharge_payment process_recharge_refund _alert_recharge_refund_shortfall _wallet_movement_kind _wallet_movement_group; do unknown_body "$fn"; done

  # Credited before the migration, when nothing wrote how many dollars a recharge put in, while the exchange rate changed in
  # another session: the time of each transaction is the one when it began, so it does not say which rate the credit read.
  # Not even with one rate near it: a change can have begun long before. That is decided by hand, for each one: the file
  # stops, and says for which one.
  crossed() { # <who> <rate before> <rate after> <what the credit read> <session that commits first>
    fresh
    db -c "SELECT stub.rate($2), stub.earlier(), stub.wallet('$1', 7000, 7000), stub.recharge('old $1', '$1', 40)" >/dev/null || exit 2
    # The credit begins; the rate begins and ends; the credit reads the new one. Or: the rate begins, the credit begins and
    # ends with the old one, and the rate ends.
    if [ "$5" = rate ]; then
      PGAPPNAME=credit db -c "BEGIN; SELECT now(); DO \$\$ BEGIN FOR i IN 1..1200 LOOP
        EXIT WHEN (SELECT usd_cup_rate FROM public.exchange_rates WHERE is_current) = $3; PERFORM pg_sleep(0.05); END LOOP; END \$\$; SELECT stub.paid('old $1'); COMMIT;" >/dev/null 2>"$TMP/credit" & local credit=$!
      PGAPPNAME=rate db -c "DO \$\$ BEGIN FOR i IN 1..1200 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'credit' AND wait_event = 'PgSleep');
        PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "SELECT public.upsert_exchange_rate('eltoque_api', $3, now())" >/dev/null 2>"$TMP/rate" & local rate=$!
    else
      PGAPPNAME=rate db -c "BEGIN; SELECT public.upsert_exchange_rate('eltoque_api', $3, now()); DO \$\$ BEGIN FOR i IN 1..1200 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM public.payment_intents WHERE status = 'completed'); PERFORM pg_sleep(0.05); END LOOP; END \$\$; COMMIT;" >/dev/null 2>"$TMP/rate" & local rate=$!
      PGAPPNAME=credit db -c "DO \$\$ BEGIN FOR i IN 1..1200 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'rate' AND wait_event = 'PgSleep');
        PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "SELECT stub.paid('old $1')" >/dev/null 2>"$TMP/credit" & local credit=$!
    fi
    wait "$credit" && wait "$rate" || { echo "FAIL H5 a session failed: $(cat "$TMP/credit" "$TMP/rate")"; FAILED=1; }
    [ "$5" = rate ] || db -c "UPDATE public.exchange_rates SET created_at = created_at - interval '64 seconds' WHERE usd_cup_rate = $3" >/dev/null || exit 2  # it was open for more than a minute
    check "H5 $1: what the credit read" "$(value "SELECT round(anchor_usd_cents, 4) = round(40000 / $4.0 * 100, 4) FROM public.wallet_accounts WHERE user_id = stub.id('$1')")" t
    err=$(apply "$MIG" 2>&1) && { echo "FAIL H5 $1: it ran without knowing the rate of a credit"; FAILED=1; }
    case "$err" in *"dollars of the recharge"*) ;; *) echo "FAIL H5 $1 stopped for another reason: $err"; FAILED=1;; esac
    nothing_behind "H5 $1"
    # Not with dollars in its movement either, right or wrong: nobody looked at them.
    for rate in $4 $(($4 * 2 / 3)); do
      db -c "UPDATE public.ledger_transactions SET metadata = metadata || jsonb_build_object('anchor_directives', jsonb_build_array(jsonb_build_object('anchor_usd_cents_delta', 40000 / $rate.0 * 100))) WHERE type = 'recharge'" >/dev/null || exit 2
      err=$(apply "$MIG" 2>&1) && { echo "FAIL H5 $1: it ran with dollars that nobody looked at"; FAILED=1; }
      case "$err" in *"dollars of the recharge"*) ;; *) echo "FAIL H5 $1 at $rate stopped for another reason: $err"; FAILED=1;; esac
    done
    db -c "UPDATE public.ledger_transactions SET metadata = metadata - 'anchor_directives'" -c "INSERT INTO stub.looked SELECT transaction_id, 40000, 40000 / $4.0 * 100 FROM public.payment_intents" >/dev/null || exit 2
    apply "$MIG" >/dev/null || { echo "FAIL H5 $1: in the list, and it still stops"; FAILED=1; }
    db -c "SELECT stub.returned('old $1')" >/dev/null || FAILED=1
    check "H5 $1: in the list, returned untouched: the promotion stays and nothing is owed" "$(value "SELECT balance || ' ' || unbacked_cup || ' ' || round(anchor_usd_cents, 4) || ' ' || public._recharge_shortfall(user_id) FROM public.wallet_accounts WHERE user_id = stub.id('$1')")" "7000 7000 0.0000 0"
  }
  crossed falls 1000 990 1000 credit
  crossed rises 1000 1010 1000 credit
  crossed "late falls" 1000 990 990 rate
  crossed "late rises" 1000 1010 1010 rate
  # Whatever can be returned stops it, also one that is in the list, if what it points to is not its own credit or its movement says anything else.
  stops() { # <name>
    err=$(apply "$MIG" 2>&1) && { echo "FAIL $1: it ran with a recharge it knows nothing about"; FAILED=1; }
    case "$err" in *"dollars of the recharge"*) ;; *) echo "FAIL $1: it did not stop for the recharge: $err"; FAILED=1;; esac
    nothing_behind "$1"
  }
  known="SELECT stub.wallet('odd'), stub.recharge('old odd', 'odd', 40), stub.paid('old odd'), stub.looked_at()"
  for how in "no movement|UPDATE public.payment_intents SET transaction_id = NULL" \
             "a gift|WITH gift AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status) VALUES ('gift:odd', 'transfer_out', 'posted') RETURNING id), looked AS (INSERT INTO stub.looked SELECT id, 40000, 4000 FROM gift) UPDATE public.payment_intents SET transaction_id = (SELECT id FROM gift)" \
             "another recharge|SELECT stub.recharge('odd 2', 'odd', 40), stub.paid('odd 2'); TRUNCATE stub.looked; SELECT stub.looked_at(); UPDATE public.payment_intents SET transaction_id = (SELECT transaction_id FROM public.payment_intents WHERE id = stub.id('old odd'))" \
             "another amount|UPDATE public.payment_intents SET amount_cup = 30000" "another amount, in the list too|UPDATE public.payment_intents SET amount_cup = 30000; UPDATE stub.looked SET cup = 30000" \
             "one TriciCoin more in the list|UPDATE stub.looked SET cup = 40001" "another wallet|UPDATE public.payment_intents SET recharge_type = 'tricicoin'" \
             "another person|SELECT stub.wallet('friend'); UPDATE public.payment_intents SET user_id = stub.id('friend')" "another type|UPDATE public.ledger_transactions SET type = 'quota_recharge' WHERE type = 'recharge'"; do
    fresh; db -c "$known" -c "${how#*|}" >/dev/null || exit 2; stops "H8 ${how%%|*}"
  done
  # And its movement can only say the same dollars.
  for how in "the same|[{\"anchor_usd_cents_delta\": 4000}]" "more|[{\"anchor_usd_cents_delta\": 6000}]" "a little less|[{\"anchor_usd_cents_delta\": 3999.9}]" "less than nothing|[{\"anchor_usd_cents_delta\": -4000}]" \
             "zero|[{\"anchor_usd_cents_delta\": 0}]" "no dollars|[{\"anchor_usd_cents_delta\": null}]" "a word|[{\"anchor_usd_cents_delta\": \"4000\"}]" "a list of a list|[{\"anchor_usd_cents_delta\": [4000]}]" \
             "two|[{\"anchor_usd_cents_delta\": 4000}, {\"anchor_usd_cents_delta\": 4000}]" "two, the first without dollars|[{\"unbacked_cup_delta\": 40000}, {\"anchor_usd_cents_delta\": 6000}]" \
             "the dollars of a wallet|[{\"anchor_usd_cents_delta\": 4000, \"account_id\": \"00000000-0000-0000-0000-000000000001\"}]" "with pesos too|[{\"anchor_usd_cents_delta\": 4000, \"unbacked_cup_delta\": 5}]" \
             "none|[]" "null|null" "not a list|{\"anchor_usd_cents_delta\": 4000}" "not a list, with a 0|{\"0\": {\"anchor_usd_cents_delta\": 4000}}" "not a list, with a 0 and a 2|{\"0\": {\"anchor_usd_cents_delta\": 4000}, \"2\": {\"anchor_usd_cents_delta\": 500}}"; do
    fresh; db -c "$known" -c "UPDATE public.ledger_transactions SET metadata = metadata || '{\"anchor_directives\": ${how#*|}}' WHERE type = 'recharge'" >/dev/null || exit 2
    if [ "${how%%|*}" = "the same" ]; then apply "$MIG" >/dev/null || { echo "FAIL H9 the same dollars stop it"; FAILED=1; }; else stops "H9 ${how%%|*}"; fi
    check "H9 ${how%%|*}: the movement stays as it was" "$(value "SELECT metadata -> 'anchor_directives' = '${how#*|}'::jsonb FROM public.ledger_transactions WHERE type = 'recharge'")" t
  done
  # The migration arrives while a recharge is being paid and another one returned: the notices of the provider come again.
  for rate in 1010 990; do
    fresh; db -c "SELECT stub.wallet('pays'), stub.recharge('mid pays', 'pays', 40), stub.wallet('gets'), stub.recharge('mid gets', 'gets', 40), stub.paid('mid gets'), stub.spend('gets', 10000), stub.looked_at()" -c "SELECT stub.rate($rate)" >/dev/null || exit 2
    arrives_during "stub.paid('mid pays')" "stub.returned('mid gets')"
    db -c "SELECT stub.paid('mid pays')" -c "SELECT stub.returned('mid gets')" >/dev/null || FAILED=1
    db -c "SELECT stub.returned('mid pays')" >/dev/null || FAILED=1
    check "C5 $rate: one paid meanwhile, and returned untouched" "$(value "SELECT stub.balance('pays') || ' ' || public._recharge_shortfall(stub.id('pays'))")" "0 0"
    check "C5 $rate: and one returned meanwhile, with 10 dollars spent" "$(value "SELECT stub.balance('gets') || ' ' || public._recharge_shortfall(stub.id('gets'))")" "0 ${rate}0"
  done
  # The ones of production are in the list, each with its TriciCoin and its dollars.
  for one in "499559fe-ae85-4145-b9dd-ecce31a78bc8', 13900, 2000" "22e5fed4-9ad3-4006-b679-91e4c7f99cc3', 13840, 2000" "9a18e600-b6bc-4506-b2dc-124e75000739', 13700, 2000" \
             "5e8f08b0-1ef5-484e-b244-c58bae7c7b1b', 13600, 2000" "5206b178-7c01-400d-8ff6-1dc80dbc35c9', 64, 10"; do
    grep -qF "('$one)" "$MIG" || { echo "FAIL H6 the file does not have the recharge $one"; FAILED=1; }
  done
fi

fresh
if [ "$MIG" != none ]; then
  # Before the migration: one returned untouched on a day the dollar went up (00639 wrote 400 as missing, and
  # nobody had spent them), and three credited that will be returned after it, two of them at another rate than the
  # one they were asked at (one with a promotion in the balance). An hour passes between them and each change of the rate.
  db -c "SELECT stub.wallet('before'), stub.recharge('old before', 'before', 40), stub.paid('old before'), stub.wallet('late'), stub.recharge('old late', 'late', 40), stub.paid('old late')" \
     -c "SELECT stub.earlier()" -c "SELECT stub.rate(1010)" -c "SELECT stub.returned('old before')" -c "SELECT stub.earlier()" \
     -c "SELECT stub.wallet('late2'), stub.recharge('old late2', 'late2', 40), stub.paid('old late2'), stub.wallet('late3', 7000, 7000), stub.recharge('old late3', 'late3', 40), stub.paid('old late3')" \
     -c "SELECT stub.earlier()" -c "SELECT stub.rate(1000)" -c "SELECT stub.looked_at()" >/dev/null || exit 2
  check "H0 what 00639 wrote" "$(value "SELECT metadata ->> 'refund_shortfall_cup' FROM public.ledger_transactions WHERE reference_id = stub.id('old before') AND type = 'refund'")" 400
  for pass in 1 2; do apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }; done
  check "H1 what 00639 wrote is not turned into a debt" "$(value "SELECT public._recharge_shortfall(stub.id('before'))")" 0
  db -c "SELECT stub.spend('late', 10000), stub.returned('old late')" >/dev/null || exit 2
  check "H2 one credited before the migration and returned after it owes what was spent" "$(value "SELECT stub.balance('late') || ' ' || public._recharge_shortfall(stub.id('late'))")" "0 10000"
  db -c "SELECT stub.rate(1010)" -c "SELECT stub.returned('old late2'), stub.returned('old late3')" -c "SELECT stub.rate(1000)" >/dev/null || exit 2
  check "H3 credited before it at another rate, and returned untouched: nothing is owed" "$(value "SELECT stub.balance('late2') || ' ' || public._recharge_shortfall(stub.id('late2'))")" "0 0"
  check "H4 and the promotion stays whole" "$(value "SELECT balance || ' ' || unbacked_cup || ' ' || public._recharge_shortfall(user_id) FROM public.wallet_accounts WHERE user_id = stub.id('late3')")" "7000 7000 0"
  while IFS='|' read -r type ref meta kind group; do
    case "$type" in ''|'#'*) continue;; esac
    check "K1 $type/$ref" "$(value "SELECT k || '|' || COALESCE(public._wallet_movement_group(k), '') FROM (SELECT public._wallet_movement_kind('$type', NULLIF('$ref', ''), NULLIF('$meta', '')) k) x")" "$kind|$group"
  done < <(tr -d '\r' < "$DIR/kinds.psv")

  # Two recharges of one person are paid at the same moment by two sessions, both told 50,000: the second
  # one waits for the wallet and has to see what the first one covered. Nothing depends on timing.
  db -c "SELECT stub.owes('race', 'old race', 50), stub.recharge('race 1', 'race', 60), stub.recharge('race 2', 'race', 60);
         UPDATE public.payment_intents SET recovers_cup = 50000 WHERE id IN (stub.id('race 1'), stub.id('race 2'))" >/dev/null || exit 2
  PGAPPNAME=race_first db -c "BEGIN; SELECT stub.paid('race 1');
    DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'race_second' AND wait_event_type = 'Lock');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; COMMIT;" >/dev/null 2>"$TMP/first" & first=$!
  PGAPPNAME=race_second db -c "DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name = 'race_first' AND l.relation = 'public.wallet_accounts'::regclass AND l.mode = 'RowExclusiveLock');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; SELECT stub.paid('race 2');" >/dev/null 2>"$TMP/second" & second=$!
  wait "$first" && wait "$second" || { echo "FAIL C1 a session failed: $(cat "$TMP/first" "$TMP/second")"; FAILED=1; }
  check "C1 two recharges paid at once: it is taken once" "$(value "SELECT stub.balance('race') || ' ' || public._recharge_shortfall(stub.id('race')) || ' ' || (SELECT count(*) FROM public.rpc_attempt_log)")" "70000 0 0"
  check "C2 and each movement says the balance it left" "$(value "SELECT string_agg(e.balance_after::text, ' ' ORDER BY e.balance_after) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id
    WHERE t.reference_id IN (stub.id('race 1'), stub.id('race 2'))")" "10000 60000 70000"

  # Somebody else holds what is owed: the payment does not wait for ever, and is credited whole.
  db -c "SELECT stub.owes('held', 'old held', 20), stub.recharge('new held', 'held', 30); UPDATE public.payment_intents SET recovers_cup = 20000 WHERE id = stub.id('new held')" >/dev/null || exit 2
  PGAPPNAME=holder db -c "BEGIN; SELECT 1 FROM public.payment_intents WHERE id = stub.id('old held') FOR UPDATE;
    DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'payer' AND query LIKE '%/* paid */%');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; COMMIT;" >/dev/null 2>"$TMP/holder" & holder=$!
  # The holder lets go when it sees the payer after its payment, waiting for the holder to go: it paid while the row was held.
  PGAPPNAME=payer db -c "DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'holder' AND state = 'active' AND wait_event = 'PgSleep');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "BEGIN" -c "SET LOCAL statement_timeout = '8s'" -c "SELECT stub.paid('new held')" -c "DO \$\$ /* paid */ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'holder' AND state = 'active');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "COMMIT" >/dev/null 2>"$TMP/payer" || { echo "FAIL C3 the payment failed: $(cat "$TMP/payer")"; FAILED=1; }
  wait "$holder" || { echo "FAIL C3 the other session failed: $(cat "$TMP/holder")"; FAILED=1; }
  check "C3 what is owed is locked by another session: credited whole, still owed, and written down" "$(value "SELECT stub.balance('held') || ' ' || public._recharge_shortfall(stub.id('held')) || ' ' || (SELECT string_agg(metadata ->> 'sqlstate', ' ') FROM public.rpc_attempt_log)")" "30000 20000 55P03"

  # A recharge is returned while the night is running: both lock the reserve of the exchange rate before the wallet, so
  # the refund waits for the night and neither is undone.
  db -c "SELECT stub.wallet('dawn'), stub.recharge('one dawn', 'dawn', 40), stub.paid('one dawn'), stub.recharge('two dawn', 'dawn', 40), stub.paid('two dawn')" -c "SELECT stub.rate(1010)" >/dev/null || exit 2
  PGAPPNAME=night db -c "BEGIN; SELECT 1 FROM public.wallet_accounts WHERE account_type = 'platform_fx_reserve' FOR UPDATE;
    DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'refund' AND wait_event_type = 'Lock');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; SELECT public.revalue_anchored_wallets(); COMMIT;" >/dev/null 2>"$TMP/night" & night=$!
  PGAPPNAME=refund db -c "DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'night' AND state = 'active' AND wait_event = 'PgSleep');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "SELECT stub.returned('one dawn')" >/dev/null 2>"$TMP/refund" & refund=$!
  wait "$night" && wait "$refund" || { echo "FAIL C4 a session failed: $(cat "$TMP/night" "$TMP/refund")"; FAILED=1; }
  check "C4 a refund and the night at once" "$(value "SELECT stub.balance('dawn') || ' ' || (SELECT count(*) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id JOIN public.wallet_accounts w ON w.id = e.account_id WHERE t.type = 'fx_revaluation' AND w.user_id = stub.id('dawn'))")" "40400 1"
  db -c "DELETE FROM stub.http_calls; DELETE FROM public.ledger_entries e USING public.ledger_transactions t WHERE t.id = e.transaction_id AND t.type = 'fx_revaluation'; UPDATE public.wallet_accounts SET balance = ROUND(anchor_usd_cents / 100 * 1000)::int + unbacked_cup WHERE account_type = 'customer_cash';
         UPDATE public.wallet_accounts SET balance = 0 WHERE account_type = 'platform_fx_reserve'; UPDATE public.ledger_transactions SET idempotency_key = gen_random_uuid()::text WHERE type = 'fx_revaluation'" -c "SELECT stub.rate(1000)" >/dev/null || exit 2
fi

run_file tests.sql || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  # Once more over the recharges of the tests: nothing changes.
  state="SELECT md5(string_agg(id::text || coalesce(shortfall_cup, 0) || '/' || shortfall_recovered_cup || '/' || coalesce(recovers_cup, -1), ',' ORDER BY id)) FROM public.payment_intents"
  before=$(value "$state") || exit 2
  apply "$MIG" >/dev/null || { echo "FAIL migration (after the tests)"; exit 1; }
  check "I1 applied again it changes nothing" "$(value "$state")" "$before"
fi
