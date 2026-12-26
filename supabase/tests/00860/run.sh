#!/usr/bin/env bash
# Rehearsal of 00860 (what a returned recharge left unpaid comes out of the next one). Contract: supabase/tests/README.md.
#   supabase/tests/00860/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00860/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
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
BODIES="SELECT string_agg(proname || ' ' || md5(prosrc), ', ' ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace"

if [ "$MIG" != none ]; then
  # A body the migration does not know stops it, and leaves nothing half done.
  for fn in process_recharge_payment process_recharge_refund _alert_recharge_refund_shortfall _wallet_movement_kind _wallet_movement_group; do
    fresh
    db -c "DO \$\$ DECLARE v text; BEGIN SELECT pg_get_functiondef(oid) INTO v FROM pg_proc WHERE proname = '$fn'; EXECUTE replace(v, 'END', 'END '); END \$\$" >/dev/null || exit 2
    err=$(apply "$MIG" 2>&1) && { echo "FAIL X1 an unknown body of $fn did not stop the migration"; FAILED=1; }
    case "$err" in *"unexpected body of public.$fn("*) ;; *) echo "FAIL X1 $fn stopped for another reason: $err"; FAILED=1;; esac
    check "X2 $fn: it left nothing behind" "$(value "SELECT count(*) FROM information_schema.columns WHERE table_name = 'payment_intents' AND column_name ~ 'shortfall|recovers'")" 0
  done
fi

fresh
if [ "$MIG" != none ]; then
  # Before the migration: one returned untouched on a day the dollar went up (00639 wrote 400 as missing, and
  # nobody had spent them), and three credited that will be returned after it, two of them at another rate than the
  # one they were asked at (one with a promotion in the balance).
  db -c "SELECT stub.wallet('before'), stub.recharge('old before', 'before', 40), stub.paid('old before'), stub.wallet('late'), stub.recharge('old late', 'late', 40), stub.paid('old late')" \
     -c "INSERT INTO public.exchange_rates (usd_cup_rate, created_at) VALUES (1000, now() - interval '1 day'), (1010, clock_timestamp())" \
     -c "SET app.test_rate = 1010" -c "SELECT stub.returned('old before')" \
     -c "SELECT stub.wallet('late2'), stub.recharge('old late2', 'late2', 40), stub.paid('old late2'), stub.wallet('late3', 7000, 7000), stub.recharge('old late3', 'late3', 40), stub.paid('old late3')" \
     -c "INSERT INTO public.exchange_rates (usd_cup_rate, created_at) VALUES (1000, clock_timestamp())" >/dev/null || exit 2
  check "H0 what 00639 wrote" "$(value "SELECT metadata ->> 'refund_shortfall_cup' FROM public.ledger_transactions WHERE reference_id = stub.id('old before') AND type = 'refund'")" 400
  for pass in 1 2; do apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }; done
  check "H1 what 00639 wrote is not turned into a debt" "$(value "SELECT public._recharge_shortfall(stub.id('before'))")" 0
  db -c "SELECT stub.spend('late', 10000), stub.returned('old late')" >/dev/null || exit 2
  check "H2 one credited before the migration and returned after it owes what was spent" "$(value "SELECT stub.balance('late') || ' ' || public._recharge_shortfall(stub.id('late'))")" "0 10000"
  db -c "SET app.test_rate = 1010" -c "SELECT stub.returned('old late2'), stub.returned('old late3')" >/dev/null || exit 2
  check "H3 credited before it at another rate, and returned untouched: nothing is owed" "$(value "SELECT stub.balance('late2') || ' ' || public._recharge_shortfall(stub.id('late2'))")" "0 0"
  check "H4 and the promotion stays whole" "$(value "SELECT balance || ' ' || unbacked_cup || ' ' || public._recharge_shortfall(user_id) FROM public.wallet_accounts WHERE user_id = stub.id('late3')")" "7000 7000 0"
  want=$(value "$BODIES") || exit 2
  while IFS='|' read -r type ref meta kind group; do
    case "$type" in ''|'#'*) continue;; esac
    check "K1 $type/$ref" "$(value "SELECT k || '|' || COALESCE(public._wallet_movement_group(k), '') FROM (SELECT public._wallet_movement_kind('$type', NULLIF('$ref', ''), NULLIF('$meta', '')) k) x")" "$kind|$group"
  done < <(tr -d '\r' < "$DIR/kinds.psv")

  # Two recharges of one person are paid at the same moment by two sessions, both told 50,000: the second
  # one waits for the wallet and has to see what the first one covered. Nothing depends on timing.
  db -c "SELECT stub.owes('race', 'old race', 50), stub.recharge('race 1', 'race', 60), stub.recharge('race 2', 'race', 60);
         UPDATE public.payment_intents SET recovers_cup = 50000 WHERE id IN (stub.id('race 1'), stub.id('race 2'))" >/dev/null || exit 2
  PGAPPNAME=race_first db -c "BEGIN; SELECT stub.paid('race 1');
    DO \$\$ BEGIN FOR i IN 1..200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'race_second' AND wait_event_type = 'Lock');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; COMMIT;" >/dev/null 2>"$TMP/first" & first=$!
  PGAPPNAME=race_second db -c "DO \$\$ BEGIN FOR i IN 1..200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name = 'race_first' AND l.relation = 'public.wallet_accounts'::regclass AND l.mode = 'RowExclusiveLock');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; SELECT stub.paid('race 2');" >/dev/null 2>"$TMP/second" & second=$!
  wait "$first" && wait "$second" || { echo "FAIL C1 a session failed: $(cat "$TMP/first" "$TMP/second")"; FAILED=1; }
  check "C1 two recharges paid at once: it is taken once" "$(value "SELECT stub.balance('race') || ' ' || public._recharge_shortfall(stub.id('race')) || ' ' || (SELECT count(*) FROM public.rpc_attempt_log)")" "70000 0 0"
  check "C2 and each movement says the balance it left" "$(value "SELECT string_agg(e.balance_after::text, ' ' ORDER BY e.balance_after) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id
    WHERE t.reference_id IN (stub.id('race 1'), stub.id('race 2'))")" "10000 60000 70000"

  # Somebody else holds what is owed: the payment does not wait for ever, and is credited whole.
  db -c "SELECT stub.owes('held', 'old held', 20), stub.recharge('new held', 'held', 30); UPDATE public.payment_intents SET recovers_cup = 20000 WHERE id = stub.id('new held')" >/dev/null || exit 2
  PGAPPNAME=holder db -c "BEGIN; SELECT 1 FROM public.payment_intents WHERE id = stub.id('old held') FOR UPDATE;
    DO \$\$ BEGIN FOR i IN 1..200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'payer' AND state = 'idle in transaction');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; COMMIT;" >/dev/null 2>"$TMP/holder" & holder=$!
  # The payer stays open until the holder is gone: it finished paying while the row was still held.
  PGAPPNAME=payer db -c "DO \$\$ BEGIN FOR i IN 1..200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'holder' AND state = 'active' AND wait_event = 'PgSleep');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "BEGIN" -c "SET LOCAL statement_timeout = '8s'" -c "SELECT stub.paid('new held')" -c "SELECT 1" -c "COMMIT" >/dev/null 2>"$TMP/payer" || { echo "FAIL C3 the payment failed: $(cat "$TMP/payer")"; FAILED=1; }
  wait "$holder" || { echo "FAIL C3 the other session failed: $(cat "$TMP/holder")"; FAILED=1; }
  check "C3 what is owed is locked by another session: credited whole, still owed, and written down" "$(value "SELECT stub.balance('held') || ' ' || public._recharge_shortfall(stub.id('held')) || ' ' || (SELECT string_agg(metadata ->> 'sqlstate', ' ') FROM public.rpc_attempt_log)")" "30000 20000 55P03"

  # A recharge is returned while the night is running: both lock the reserve of the exchange rate before the wallet, so
  # the refund waits for the night and neither is undone.
  db -c "SELECT stub.wallet('dawn'), stub.recharge('one dawn', 'dawn', 40), stub.paid('one dawn'), stub.recharge('two dawn', 'dawn', 40), stub.paid('two dawn')" >/dev/null || exit 2
  PGAPPNAME=night db -c "SET app.test_rate = 1010" -c "BEGIN; SELECT 1 FROM public.wallet_accounts WHERE account_type = 'platform_fx_reserve' FOR UPDATE;
    DO \$\$ BEGIN FOR i IN 1..200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'refund' AND wait_event_type = 'Lock');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; SELECT public.revalue_anchored_wallets(); COMMIT;" >/dev/null 2>"$TMP/night" & night=$!
  PGAPPNAME=refund db -c "SET app.test_rate = 1010" -c "DO \$\$ BEGIN FOR i IN 1..200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'night' AND state = 'active' AND wait_event = 'PgSleep');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$;" -c "SELECT stub.returned('one dawn')" >/dev/null 2>"$TMP/refund" & refund=$!
  wait "$night" && wait "$refund" || { echo "FAIL C4 a session failed: $(cat "$TMP/night" "$TMP/refund")"; FAILED=1; }
  check "C4 a refund and the night at once" "$(value "SELECT stub.balance('dawn') || ' ' || (SELECT count(*) FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id JOIN public.wallet_accounts w ON w.id = e.account_id WHERE t.type = 'fx_revaluation' AND w.user_id = stub.id('dawn'))")" "40400 1"
  db -c "DELETE FROM stub.http_calls; DELETE FROM public.ledger_entries e USING public.ledger_transactions t WHERE t.id = e.transaction_id AND t.type = 'fx_revaluation'; UPDATE public.wallet_accounts SET balance = ROUND(anchor_usd_cents / 100 * 1000)::int + unbacked_cup WHERE account_type = 'customer_cash';
         UPDATE public.wallet_accounts SET balance = 0 WHERE account_type = 'platform_fx_reserve'; UPDATE public.ledger_transactions SET idempotency_key = gen_random_uuid()::text WHERE type = 'fx_revaluation'" >/dev/null || exit 2
fi

# psql exits 3 when a statement of tests.sql raised an error: that is a result. Any other failure
# (2: the connection was lost) is not a test result and must not pass for a RED.
rc=0; db -f "$DIR/tests.sql" >/dev/null || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
[ "$rc" -eq 0 ] || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  # Once more over the recharges of the tests: nothing changes.
  state="SELECT md5(string_agg(id::text || coalesce(shortfall_cup, 0) || '/' || shortfall_recovered_cup || '/' || coalesce(recovers_cup, -1), ',' ORDER BY id)) FROM public.payment_intents"
  before=$(value "$state") || exit 2
  apply "$MIG" >/dev/null || { echo "FAIL migration (after the tests)"; exit 1; }
  check "I1 applied again it changes nothing" "$(value "$state")" "$before"
fi
fails=$(value "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || exit 2

if [ "$MIG" != none ]; then
  # A copy with Windows line ends installs the same bodies.
  fresh; sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
  apply "$TMP/crlf.sql" >/dev/null || { echo "FAIL W1 a CRLF copy does not run"; FAILED=1; }
  check "W2 with the same bodies" "$(value "$BODIES")" "$want"
fi
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"; FAILED=1; fi
[ "$FAILED" = 0 ] || exit 1
echo "PASS"
