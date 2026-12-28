#!/usr/bin/env bash
# Rehearsal of 00860: what a returned recharge left unpaid comes out of the next one (recharges/), and a wallet that owes
# keeps owing it (debt/). Contract: supabase/tests/README.md.
#   supabase/tests/00860/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00860/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
# A second argument runs only one part: recharges, debt, or before (what the wallets had when the migration arrives).
# Connection: PGHOST, PGPORT, PGUSER, PGBIN, as in supabase/tests/_template/run.sh.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file> [recharges|debt|before]}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" -f "$PART/helpers.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# The migration with the recharges that somebody looked at in this database (stub.looked) written in its list.
listed() { # <file>
  local rows; rows=$(db -c "SELECT format('      (''%s'', %s, %s),', txn_id, cup, usd_cents) FROM stub.looked") || exit 2
  printf '%s\n' "${rows//$'\r'/}" > "$TMP/rows"
  sed "/^      LEFT JOIN (VALUES\r*$/r $TMP/rows" "$1" > "$TMP/listed.sql"; echo "$TMP/listed.sql"
}
# As postgres, the scaffold's owner, which is not a superuser (as in production).
apply() { local file; file=$(listed "$1") || return 2; db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$file"; }
# A value from the database, without carriage returns. A failed read stops the script.
value() { local out; out=$(db -c "$1") || { echo "could not read: $1" >&2; exit 2; }; printf '%s' "${out//$'\r'/}"; }
check() { [ "$2" = "$3" ] || { echo "FAIL $1: got '$2', want '$3'"; FAILED=1; }; }
# psql exits 3 when a statement raised an error: a result. Anything else (2: the connection was lost) is not, and must
# not pass for a RED.
run_file() {
  local rc=0
  db -f "$PART/$1" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
# A body the migration does not know stops it, and leaves nothing half done.
unknown_body() { # <function>
  fresh
  db -c "DO \$\$ DECLARE v text; BEGIN SELECT pg_get_functiondef(oid) INTO v FROM pg_proc WHERE proname = '$1'; EXECUTE replace(v, 'END', 'END '); END \$\$" >/dev/null || exit 2
  err=$(apply "$MIG" 2>&1) && { echo "FAIL X1 an unknown body of $1 did not stop the migration"; FAILED=1; }
  case "$err" in *"unexpected body of public.$1("*) ;; *) echo "FAIL X1 $1 stopped for another reason: $err"; FAILED=1;; esac
  nothing_behind "X2 $1"
}
# The migration arrives while two calls are being made: both wait for it, with the functions of before in their hands. What each one said is in
# $TMP/caught1 and $TMP/caught2.
arrives_during() { # <call> <call>
  local mig; mig=$(listed "$MIG")
  PGAPPNAME=arrives db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$mig" -c "RESET SESSION AUTHORIZATION" -c "DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'caught' AND wait_event_type = 'Lock') = 2;
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$" >/dev/null 2>"$TMP/arrives" & local arrives=$! pids="" n=0 call
  for call in "$1" "$2"; do
    n=$((n + 1))
    PGAPPNAME=caught db -c "DO \$\$ BEGIN FOR i IN 1..1200 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'arrives' AND wait_event = 'PgSleep');
      PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$" -c "SELECT $call" >/dev/null 2>"$TMP/caught$n" & pids="$pids $!"
  done
  wait "$arrives" || { echo "FAIL the migration that arrives in the middle failed: $(cat "$TMP/arrives")"; FAILED=1; }
  wait $pids
  for n in 1 2; do grep -q began_before_00860 "$TMP/caught$n" || { echo "FAIL $1, $2: call $n ended with the function of before: $(cat "$TMP/caught$n")"; FAILED=1; }; done
}
nothing_behind() {
  check "$1: it left nothing behind" "$(value "SELECT count(*) FROM information_schema.columns WHERE table_name IN ('payment_intents', 'wallet_accounts') AND column_name ~ 'shortfall|recovers|debt_cup' OR table_name = 'gift_debt_payments'")" 0
}

code=0
for part in ${2:-recharges debt before}; do
  ( PART="$DIR/$part"; DB="rehearsal_$(basename "$DIR")_$part"; FAILED=0; CHECKS=checks.sh
    [ "$part" = before ] && { PART="$DIR/debt"; CHECKS=before.sh; }
    . "$PART/$CHECKS"
    # No pipe here: a failed read must stop the script, never look like "no failures".
    fails=$(value "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || exit 2
    if [ -n "$fails" ]; then while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"; FAILED=1; fi
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
    exit "$FAILED" ); rc=$?
  [ "$rc" -le 1 ] || exit "$rc"
  [ "$rc" -eq 0 ] || code=1
done
[ "$code" -eq 0 ] || exit 1
echo "PASS"
