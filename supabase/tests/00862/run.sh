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
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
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
  for fn in tg_ledger_maintain_usd_anchor revalue_anchored_wallets; do
    fresh
    db -c "DO \$\$ DECLARE v text; BEGIN SELECT pg_get_functiondef(oid) INTO v FROM pg_proc WHERE proname = '$fn'; EXECUTE replace(v, 'END', 'END '); END \$\$" >/dev/null || exit 2
    err=$(apply "$MIG" 2>&1) && { echo "FAIL G1 an unknown body of $fn did not stop the migration"; FAILED=1; }
    case "$err" in *"unexpected body of public.$fn("*) ;; *) echo "FAIL G1 $fn stopped for another reason: $err"; FAILED=1;; esac
    check "G2 $fn: it left nothing behind" "$(value "SELECT count(*) FROM information_schema.columns WHERE table_name = 'wallet_accounts' AND column_name = 'debt_cup'")" 0
  done

  # A wallet that never owes: the functions of today and the new ones leave the same, to the last decimal.
  CALM="SELECT count(*) || ' ' || md5(string_agg(concat_ws('|', user_id, balance, anchor_usd_cents, unbacked_cup), ';' ORDER BY user_id::text COLLATE \"C\")) FROM public.wallet_accounts"
  fresh; run_file calm.sql || { echo "FAIL calm.sql raised an error before the migration"; exit 1; }
  before=$(value "$CALM") || exit 2
  fresh; apply "$MIG" >/dev/null || { echo "FAIL migration"; exit 1; }
  run_file calm.sql || { echo "FAIL calm.sql raised an error"; exit 1; }
  check "K1 a wallet that never owes is left as today" "$(value "$CALM")" "$before"
  check "K2 and none of them owes" "$(value "SELECT count(*) FROM public.wallet_accounts WHERE debt_cup <> 0 OR balance < 0")" 0
fi

fresh
if [ "$MIG" != none ]; then
  # Below zero already when the migration arrives: it owes what it shows, unless it has dollars left (H4: the dollar
  # rose, and the whole recharge that was returned took more pesos than it had given). The others are not touched.
  db -c "SELECT stub.open('H1'), stub.open('H2', 'corporate_cash'), stub.open('H3', 'customer_cash'), stub.open('H4');
         SELECT stub.recharge('H4', 'H4 r', 50), stub.recharge('H4', 'H4 r2', 2); SELECT stub.rate(1100); SELECT stub.returned('H4 r'); SELECT stub.rate(1000);
         SELECT stub.recharge('H1', 'H1 r', 50), stub.recharge('H2', 'H2 r', 50), stub.recharge('H3', 'H3 r', 50);
         SELECT stub.move('H1', -50000); SELECT stub.move('H1', 5000, 'promo_credit'); SELECT stub.returned('H1 r'); SELECT stub.move('H2', -52000);" >/dev/null || exit 2
  # The second pass runs from a copy with Windows line ends, as the SQL editor gets it from this PC.
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
  for f in "$MIG" "$TMP/crlf.sql"; do apply "$f" >/dev/null || { echo "FAIL migration ($f)"; exit 1; }; done
  check "H1 what each one owes" "$(value "SELECT string_agg(debt_cup || ' ' || balance || ' ' || unbacked_cup || ' ' || round(anchor_usd_cents), ', ' ORDER BY balance) FROM public.wallet_accounts WHERE user_id IN (stub.id('H1'), stub.id('H2'), stub.id('H3'), stub.id('H4'))")" \
    "45000 -45000 0 0, 0 -3000 0 200, 2000 -2000 0 0, 0 50000 0 5000"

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
  db -c "SELECT stub.move('H1', 45000, 'recharge'); SELECT stub.move('H2', 2000, 'recharge')" >/dev/null || exit 2
fi

run_file tests.sql || { echo "FAIL tests.sql raised an error"; exit 1; }
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(value "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || exit 2
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"; FAILED=1; fi
[ "$FAILED" -eq 0 ] || exit 1
echo "PASS"
