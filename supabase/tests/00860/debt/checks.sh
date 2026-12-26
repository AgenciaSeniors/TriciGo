# Part of ../run.sh: a wallet that owes money keeps owing it.
fresh
if [ "$MIG" != none ]; then
  # A rider can have one.
  db -c "SELECT stub.open('H3', 'customer_cash'), stub.recharge('H3', 'H3 r', 50); SELECT stub.move('H3', -20000, 'ride_payment'); SELECT stub.returned('H3 r')" >/dev/null || exit 2
  for pass in 1 2; do apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }; done

  # Two sessions over one wallet that owes 50,000. The first one keeps the wallet locked until the second one waits
  # for it, and the second one starts when it is locked, so nothing depends on timing. Prints what is left.
  race() { # <wallet> <first> <second>
    PGAPPNAME=race_first db -c "BEGIN; $2;
      DO \$\$ BEGIN FOR i IN 1..400 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'race_second' AND wait_event_type = 'Lock');
        PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; COMMIT;" >/dev/null 2>"$TMP/first" & local first=$!
    PGAPPNAME=race_second db -c "DO \$\$ BEGIN FOR i IN 1..400 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name = 'race_first' AND l.relation = 'public.wallet_accounts'::regclass AND l.mode = 'RowExclusiveLock');
        PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; $3" >/dev/null 2>"$TMP/second" & local second=$!
    { wait "$first"; local one=$?; wait "$second"; } && [ "$one" = 0 ] || echo "a session failed: $(cat "$TMP/first" "$TMP/second")"
    value "SELECT debt_cup || ' ' || balance || ' ' || round(anchor_usd_cents) FROM public.wallet_accounts WHERE user_id = stub.id('$1')"
  }
  db -c "SELECT stub.open(w), stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['W1', 'W2']) w; SELECT stub.move(w, -50000) FROM unnest(ARRAY['W1', 'W2']) w; SELECT stub.returned('W2 r')" >/dev/null || exit 2
  check "W1 a recharge that waited for a refund pays its debt" "$(race W1 "SELECT stub.returned('W1 r')" "SELECT stub.recharge('W1', 'W1 r2', 60)")" "0 10000 1000"
  # Here only the lock of the function makes the second one wait: without it, the debt would be paid twice.
  check "W2 two recharges at once pay the debt once" "$(race W2 "SELECT stub.recharge('W2', 'W2 r2', 60)" "SELECT stub.recharge('W2', 'W2 r3', 60)")" "0 70000 7000"
  # The refund began before the night, waited for it and wrote after it. The debt is the last word, whatever the times of the
  # transactions say: a recharge that pays it and is returned leaves it as it was.
  db -c "SELECT stub.open('W4'), stub.recharge('W4', 'W4 r', 50); SELECT stub.move('W4', -35000); SELECT stub.rate(1010)" >/dev/null || exit 2
  PGAPPNAME=late_refund db -c "BEGIN; SELECT now(); DO \$\$ BEGIN FOR i IN 1..400 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'the_night' AND wait_event = 'PgSleep');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; SELECT stub.returned('W4 r'); COMMIT;" >/dev/null 2>"$TMP/first" & first=$!
  PGAPPNAME=the_night db -c "DO \$\$ BEGIN FOR i IN 1..400 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'late_refund' AND wait_event = 'PgSleep');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "BEGIN; SELECT stub.night(); DO \$\$ BEGIN FOR i IN 1..400 LOOP
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot();
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'late_refund' AND wait_event_type = 'Lock'); END LOOP; END \$\$; COMMIT;" >/dev/null 2>"$TMP/second" & second=$!
  wait "$first" && wait "$second" || { echo "FAIL W4 a session failed: $(cat "$TMP/first" "$TMP/second")"; FAILED=1; }
  check "W4 a refund that began before the night and ended after it" "$(value "SELECT stub.balance('W4')")" "-35350"
  db -c "SELECT stub.recharge('W4', 'W4 r2', 60); SELECT stub.returned('W4 r2')" >/dev/null || FAILED=1
  check "W5 a recharge that pays that debt, returned: it is owed again" "$(value "SELECT balance || ' ' || debt_cup FROM public.wallet_accounts WHERE user_id = stub.id('W4')")" "-35350 35350"
  # A gift of 50,500 that brings 50,000, to somebody who owes 50,100, while another session has the reserve of the exchange rate.
  # A refund of somebody else has it a moment: the gift tries again. The night waits for the wallet of the gift: it is the one
  # that leaves it right. In both, who owes 100 shows it, and nobody is undone.
  gift_and() { # <wallet> <what the other session does with the reserve locked>
    db -c "SELECT stub.rate(1000), stub.open('$1', 'customer_cash'), stub.open('$1 friend'), stub.recharge('$1', '$1 r', 50); SELECT stub.move('$1 friend', -50100); SELECT stub.rate(1010); SELECT stub.night(); SELECT stub.rate(1000)" >/dev/null || exit 2
    PGAPPNAME=with_reserve db -c "BEGIN; SELECT 1 FROM public.wallet_accounts WHERE account_type = 'platform_fx_reserve' FOR UPDATE; DO \$\$ BEGIN FOR i IN 1..400 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'the_gift' AND wait_event = 'PgSleep' AND query LIKE '%stub.gift%');
        PERFORM pg_sleep(0.01); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; $2; COMMIT;" >/dev/null 2>"$TMP/first" & local first=$!
    PGAPPNAME=the_gift db -c "DO \$\$ BEGIN FOR i IN 1..400 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'with_reserve' AND wait_event = 'PgSleep');
        PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "SELECT stub.gift('$1', '$1 friend', 50500)" >/dev/null 2>"$TMP/second" & local second=$!
    { wait "$first"; local one=$?; wait "$second"; } && [ "$one" = 0 ] || echo "a session failed: $(cat "$TMP/first" "$TMP/second")"
    value "SELECT balance || ' ' || debt_cup FROM public.wallet_accounts WHERE user_id = stub.id('$1 friend')"
  }
  check "W6 a gift while the refund of somebody else has the reserve" "$(gift_and W6 "SELECT pg_sleep(0.1)")" "-100 100"
  check "W7 and while the night has it" "$(gift_and W7 "SELECT stub.night()")" "-100 100"
  db -c "SELECT stub.rate(1000); SELECT stub.night()" >/dev/null || exit 2
  check "W3 and the night leaves them so" "$(value "SELECT stub.balance('W1') || ' ' || stub.balance('W2')")" "10000 70000"
fi

run_file tests.sql || { echo "FAIL tests.sql raised an error"; exit 1; }
