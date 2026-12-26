#!/usr/bin/env bash
# Rehearsal of 00862 (a wallet that owes money keeps owing it). Contract: supabase/tests/README.md.
#   supabase/tests/00862/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00862/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
# Connection: PGHOST, PGPORT, PGUSER, PGBIN, as in supabase/tests/_template/run.sh.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
M860="$DIR/../../migrations/00860_recharge_shortfall_next_recharge.sql"  # goes first: 00862 refuses to run without it
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  [ "${1:-}" = without-00860 ] || apply "$M860" >/dev/null || { echo "00860 does not run"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# As postgres, the scaffold's owner, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
# A value from the database, without carriage returns. A failed read stops the script.
value() { local out; out=$(db -c "$1") || { echo "could not read: $1" >&2; exit 2; }; printf '%s' "${out//$'\r'/}"; }
FAILED=0
check() { [ "$2" = "$3" ] || { echo "FAIL $1: got '$2', want '$3'"; FAILED=1; }; }
# psql exits 3 when a statement raised an error: a result. Anything else means that the rehearsal could not run.
run_file() {
  local rc=0
  db -f "$DIR/$1" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}

if [ "$MIG" != none ]; then
  # A body the migration does not know stops it, and leaves nothing half done.
  for fn in tg_ledger_maintain_usd_anchor revalue_anchored_wallets send_gift admin_reverse_gift process_recharge_payment process_recharge_refund; do
    fresh
    db -c "DO \$\$ DECLARE v text; BEGIN SELECT pg_get_functiondef(oid) INTO v FROM pg_proc WHERE proname = '$fn'; EXECUTE replace(v, 'END', 'END '); END \$\$" >/dev/null || exit 2
    err=$(apply "$MIG" 2>&1) && { echo "FAIL G1 an unknown body of $fn did not stop the migration"; FAILED=1; }
    case "$err" in *"unexpected body of public.$fn("*) ;; *) echo "FAIL G1 $fn stopped for another reason: $err"; FAILED=1;; esac
    check "G2 $fn: it left nothing behind" "$(value "SELECT count(*) FROM information_schema.columns WHERE table_name = 'wallet_accounts' AND column_name = 'debt_cup'")" 0
  done

  fresh without-00860
  err=$(apply "$MIG" 2>&1) && { echo "FAIL G3 it ran without 00860"; FAILED=1; }
  case "$err" in *"00860 goes first"*) ;; *) echo "FAIL G3 stopped for another reason: $err"; FAILED=1;; esac

  # Paid before both migrations at another rate than the one it was asked at, and returned after them. Nothing was
  # spent in the first two; 10,000 in the others.
  db -c "INSERT INTO public.exchange_rates (usd_cup_rate, created_at) VALUES (1000, now() - interval '1 day'), (1010, clock_timestamp())" \
     -c "SELECT stub.open('L1'), stub.open('L2', 'corporate_cash'), stub.open('L3'), stub.open('L4', 'corporate_cash'), stub.rate(1010)" \
     -c "SELECT stub.rate(1010); SELECT stub.recharge(w, w || ' r', 50, 1000) FROM unnest(ARRAY['L1','L2','L3','L4']) w; SELECT stub.move(w, -10000) FROM unnest(ARRAY['L3','L4']) w" >/dev/null || exit 2
  for f in "$M860" "$MIG"; do apply "$f" >/dev/null || { echo "FAIL migration after a recharge of before ($f)"; exit 1; }; done
  L="SELECT string_agg(stub.balance(w) || '', ' ' ORDER BY w) FROM unnest(ARRAY['L1','L2','L3','L4']) w"
  db -c "SELECT stub.rate(1010); SELECT stub.returned(w || ' r') FROM unnest(ARRAY['L1','L2','L3','L4']) w; SELECT stub.night()" >/dev/null || exit 2
  check "L1 a recharge of before, returned after: only what was spent is owed" "$(value "$L")" "0 0 -10000 -10000"

  # A wallet that never owes: the functions of today and the new ones leave the same, to the last decimal.
  CALM="SELECT count(*) || ' ' || md5(string_agg(concat_ws('|', user_id, balance, anchor_usd_cents, unbacked_cup), ';' ORDER BY user_id::text COLLATE \"C\")) FROM public.wallet_accounts"
  fresh; run_file calm.sql || { echo "FAIL calm.sql raised an error before the migration"; exit 1; }
  before=$(value "$CALM") || exit 2
  fresh; apply "$MIG" >/dev/null || { echo "FAIL migration"; exit 1; }
  run_file calm.sql || { echo "FAIL calm.sql raised an error"; exit 1; }
  check "K1 a wallet that never owes is left as today" "$(value "$CALM")" "$before"
  check "K2 and none of them owes" "$(value "SELECT count(*) FROM public.wallet_accounts WHERE debt_cup <> 0 OR balance < 0")" 0
fi

if [ "$MIG" = none ]; then fresh; else
  # A driver or a company that was below zero before this, or had a recharge returned: nothing in the wallet says what of
  # it is a debt, what is only the dollar, and what another recharge already paid. There was none on 2026-12-26. The
  # migration stops, and leaves nothing half done.
  stops() { # <what happened> <movements before the migration>
    # Each movement in its own transaction, as they happen: with -c they would all have the same time.
    fresh; db <<< "SELECT stub.open('H1'), stub.open('H2', 'corporate_cash'); $2" >/dev/null || exit 2
    err=$(apply "$MIG" 2>&1) && { echo "FAIL H0 it ran with $1"; FAILED=1; }
    case "$err" in *"before 00862"*) ;; *) echo "FAIL H0 $1 stopped for another reason: $err"; FAILED=1;; esac
    check "H0 $1: it left nothing behind" "$(value "SELECT count(*) FROM information_schema.columns WHERE table_name = 'wallet_accounts' AND column_name = 'debt_cup'")" 0
  }
  stops "a driver below zero" "SELECT stub.move('H1', -1)"
  stops "a company whose debt a recharge covered" "SELECT stub.move('H2', -50000); SELECT stub.recharge('H2', 'H2 r', 60)"
  stops "a debt that a night forgave" "SELECT stub.move('H1', -50000); SELECT stub.night()"
  # A ride read 1,500, a gift took them, and the ride wrote -1,500 with a balance of 0.
  stale="SELECT stub.move('H1', -1500, 'transfer_out');
    WITH t AS (INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type) VALUES ('stale H1', 'ride_payment', 'posted', 'ride') RETURNING id), w AS (SELECT id FROM public.wallet_accounts WHERE user_id = stub.id('H1'))
      INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after) SELECT t.id, w.id, -1500, 0 FROM t, w;
    UPDATE public.wallet_accounts SET balance = balance - 1500 WHERE user_id = stub.id('H1');"
  stops "a debt that no entry shows" "SELECT stub.move('H1', 1500, 'recharge'); $stale SELECT stub.recharge('H1', 'H1 r', 60)"
  stops "a movement that does not add up, and nobody below zero" "SELECT stub.move('H1', 5000, 'recharge'); $stale"
  stops "a recharge returned untouched" "SELECT stub.recharge('H1', 'H1 r', 50); SELECT stub.returned('H1 r')"
  # The same debt once somebody looked at it: the file says what backs the wallet and what the recharge paid.
  sed "s/c_settled constant uuid\[\] := '{}'/c_settled constant uuid[] := ARRAY[stub.id('H1 wallet')]/; s/^  -- settled: nothing/  UPDATE public.wallet_accounts SET anchor_usd_cents = anchor_usd_cents - 150 WHERE id = stub.id('H1 wallet'); UPDATE public.ledger_transactions SET metadata = metadata || '{\"debt_paid_cup\": 1500}' WHERE id = (SELECT transaction_id FROM public.payment_intents WHERE id = stub.id('H1 r'));/" "$MIG" > "$TMP/settled.sql"
  for rate in 950 1050; do
    fresh; db <<< "SELECT stub.open('H1'); UPDATE public.wallet_accounts SET id = stub.id('H1 wallet') WHERE user_id = stub.id('H1'); SELECT stub.move('H1', 1500, 'recharge'); $stale SELECT stub.recharge('H1', 'H1 r', 60)" >/dev/null || exit 2
    apply "$TMP/settled.sql" >/dev/null || { echo "FAIL H1 the settled wallet still stops it"; FAILED=1; }
    db -c "SELECT stub.night()" >/dev/null; check "H1 settled, and the night leaves it so ($rate)" "$(value "SELECT stub.balance('H1')")" 58500
    db -c "SELECT stub.rate($rate); SELECT stub.returned('H1 r'); SELECT stub.night()" >/dev/null
    check "H1 and the recharge returned at $rate leaves the debt it paid" "$(value "SELECT balance || ' ' || debt_cup FROM public.wallet_accounts WHERE user_id = stub.id('H1')")" "-1500 1500"
  done
  # A rider can have one. The second pass runs from a copy with Windows line ends, as the SQL editor gets it from this PC.
  fresh; db -c "SELECT stub.open('H3', 'customer_cash'), stub.recharge('H3', 'H3 r', 50); SELECT stub.move('H3', -20000, 'ride_payment'); SELECT stub.returned('H3 r')" >/dev/null || exit 2
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
  apply "$MIG" >/dev/null || { echo "FAIL migration"; exit 1; }
  apply "$TMP/crlf.sql" >/dev/null || { echo "FAIL migration (CRLF)"; exit 1; }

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
  value "SELECT stub.night()" >/dev/null
  check "W3 and the night leaves them so" "$(value "SELECT stub.balance('W1') || ' ' || stub.balance('W2')")" "10000 70000"
fi

run_file tests.sql || { echo "FAIL tests.sql raised an error"; exit 1; }
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(value "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || exit 2
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"; FAILED=1; fi
[ "$FAILED" -eq 0 ] || exit 1
echo "PASS"
