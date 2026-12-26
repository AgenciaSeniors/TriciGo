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
  # A gift asks for nothing but its two wallets: another session with the reserve of the exchange rate does not make it wait,
  # and with the night, which has the wallets too, it goes after it. Taking one back does need the reserve, first of all: it waits.
  beside() { # <what the first session does with the reserve locked> <what the second does meanwhile>: who ended first
    PGAPPNAME=with_reserve db -c "BEGIN; SELECT 1 FROM public.wallet_accounts WHERE account_type = 'platform_fx_reserve' FOR UPDATE; $1; SELECT pg_sleep(0.8); INSERT INTO stub.ended (who) VALUES ('first'); COMMIT;" >/dev/null 2>"$TMP/first" & local first=$!
    db -c "DO \$\$ BEGIN FOR i IN 1..400 LOOP
        EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'with_reserve' AND wait_event = 'PgSleep');
        PERFORM pg_sleep(0.02); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "$2" -c "INSERT INTO stub.ended (who) VALUES ('second')" >/dev/null 2>"$TMP/second" & local second=$!
    { wait "$first"; local one=$?; wait "$second"; } && [ "$one" = 0 ] || echo "a session failed: $(cat "$TMP/first" "$TMP/second")"
    value "SELECT string_agg(who, ' ' ORDER BY n) FROM stub.ended"; db -c "TRUNCATE stub.ended" >/dev/null
  }
  db -c "CREATE TABLE stub.ended (n serial, who text)" -c "SELECT stub.rate(1000); SELECT stub.open(w, 'customer_cash'), stub.open(w || ' friend'), stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['W6','W7','W8']) w; SELECT stub.move(w || ' friend', -50100) FROM unnest(ARRAY['W6','W7']) w; SELECT stub.rate(1010); SELECT stub.night(); SELECT stub.rate(1000)" >/dev/null || exit 2
  owes() { value "SELECT balance || ' ' || debt_cup FROM public.wallet_accounts WHERE user_id = stub.id('$1 friend')"; }
  check "W6 a gift while another session has the reserve" "$(beside "SELECT 1" "SELECT stub.gift('W6', 'W6 friend', 50000)") $(owes W6)" "second first -100 100"
  check "W7 and while the night has the wallets" "$(beside "SELECT stub.night()" "SELECT stub.gift('W7', 'W7 friend', 50000)") $(owes W7)" "first second -100 100"
  check "W8 one taken back waits for the reserve" "$(beside "SELECT 1" "SELECT stub.ungift(stub.gift('W8', 'W8 friend', 50000))") $(owes W8) $(value "SELECT stub.balance('W8')")" "first second 0 0 50000"
  db -c "SELECT stub.open(w, 'customer_cash') FROM unnest(ARRAY['W9', 'W9 friend']) w; SELECT stub.recharge('W9', 'W9 r', 50); CREATE TABLE stub.gift_9 AS SELECT stub.gift('W9', 'W9 friend', 30000) AS id" >/dev/null || exit 2
  U="SELECT stub.ungift((SELECT id FROM stub.gift_9))"
  beside "$U" "$U" >"$TMP/w9.txt" 2>&1
  check "W9 two administrators take back the same one: once, and the other is told" "$(value "SELECT stub.balance('W9') || ' ' || stub.balance('W9 friend') || ' ' || (SELECT count(*) FROM public.wallet_transfers WHERE reversal_of = (SELECT id FROM stub.gift_9))") $(grep -c 'Gift already reversed' "$TMP/w9.txt" "$TMP"/*.err 2>/dev/null | head -n 1 | sed 's/.*://')" "50000 0 1 1"
  # The recharge of who sent it is being returned: taking the gift back waits for that and then reads what they owe. The other way round, the refund
  # finds the dollars of the gift there again.
  db -c "SELECT stub.open(w, 'customer_cash'), stub.open(w || ' friend', 'customer_cash'), stub.recharge(w, w || ' r', 50) FROM unnest(ARRAY['W10', 'W11']) w; CREATE TABLE stub.gift_10 AS SELECT w, stub.gift(w, w || ' friend', 30000) AS id FROM unnest(ARRAY['W10', 'W11']) w" >/dev/null || exit 2
  G="(SELECT id FROM stub.gift_10 WHERE w = "; left() { value "SELECT stub.balance('$1') || ' ' || public._recharge_shortfall(stub.id('$1')) || ' ' || stub.balance('$1 friend')"; }
  # The refund has the reserve and has not touched the wallets yet: one that took the wallets first would lock with it.
  S="$(beside "SELECT pg_sleep(0.5); SELECT stub.returned('W10 r')" "SELECT stub.ungift(${G}'W10'))" 2>&1)"
  check "W10 a gift taken back while the recharge that paid it is returned" "$(left W10) $(grep -c 'Una de las dos personas debe dinero' <<<"$S")" "0 30000 30000 1"
  beside "SELECT stub.ungift(${G}'W11'))" "SELECT stub.returned('W11 r')" >/dev/null 2>&1
  check "W11 and the other way round" "$(left W11)" "0 0 0"
  db -c "SELECT stub.rate(1000); SELECT stub.night()" >/dev/null || exit 2
  check "W3 and the night leaves them so" "$(value "SELECT stub.balance('W1') || ' ' || stub.balance('W2')")" "10000 70000"
fi

run_file tests.sql || { echo "FAIL tests.sql raised an error"; exit 1; }
