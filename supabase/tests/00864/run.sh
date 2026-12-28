#!/usr/bin/env bash
# Rehearsal of 00864 (the money of the panel moves once per attempt, TG-500), from supabase/tests/_template, plus races
# between real sessions, negative runs of the migration's own checks and a CRLF copy. No PostGIS needed.
#   supabase/tests/00864/run.sh none -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00864/run.sh supabase/migrations/00864_panel_money_once_per_attempt.sql
#                                    -> migration twice + everything: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
MAIN="rehearsal_$(basename "$DIR")"
DB="$MAIN"
OUT="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$OUT"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement of tests.sql raised an error: a result. Any other failure means the
# rehearsal could not run (supabase/tests/README.md). Never call it inside $( ).
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
fresh() {
  DB="$1"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# In one transaction, as a migration runs, and as postgres: the owner, which is not a superuser.
# As run_tests: 3 is an error the migration raised; any other failure is of the connection or of the machine.
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
quote() { printf "'%s'" "${1//\'/\'\'}"; }
record() { DB="$MAIN" db -c "INSERT INTO rehearsal._t_fail VALUES ($(quote "$1"), $(quote "${2:-}"))" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
one() { local v; v=$(db -c "$1") || return; printf '%s' "${v//$'\r'/}"; }
expect() { [ "$2" = "$3" ] || record "$1" "expected [$3], got [$2]"; }

# ── Races: the same request from two sessions ──
# A writes and keeps its transaction open. B sends the same, and A ends only once Postgres says that A
# is blocking B. A race in which B never had to wait fails (R0), because it proved nothing.
wait_for() { # a query that answers t when it is time; up to 20 s
  local i
  for i in $(seq 1 200); do [ "$(one "$1" 2>/dev/null)" = t ] && return 0; sleep 0.05; done
  return 1
}
race() { # $1 label, $2 how A ends, $3 what A sends, $4 what B sends
  local label="$1" a b who="SELECT set_config('request.jwt.claim.sub', rehearsal.person('Ada')::text, false)"
  PGAPPNAME="race_a_$label" db -c "$who" -c "SET ROLE authenticated" -c "BEGIN" -c "SELECT 'answer ' || ($3)::text" -c "RESET ROLE" -c "SELECT rehearsal.hold('$label')" -c "$2" > "$OUT/$label.a" 2>&1 &
  a=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_a_$label' AND wait_event = 'PgSleep')" \
    || record "R0 $label: the first session got to hold its transaction" "$(head -c 300 "$OUT/$label.a")"
  PGAPPNAME="race_b_$label" db -c "$who" -c "SET ROLE authenticated" -c "SELECT 'answer ' || ($4)::text" > "$OUT/$label.b" 2>&1 &
  b=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity b JOIN pg_stat_activity a ON a.pid = ANY (pg_blocking_pids(b.pid))
                            WHERE b.application_name = 'race_b_$label' AND a.application_name = 'race_a_$label' AND b.wait_event_type = 'Lock')" \
    || record "R0 $label: the second session had to wait for the first" "$(head -c 300 "$OUT/$label.b")"
  db -c "INSERT INTO rehearsal.go VALUES ('$label')" >/dev/null || exit 2
  wait "$a"; wait "$b"
}
copy() { answer "$1" | sed 's/"repeated": true, //'; } # the answer of a copy, without the mark that says so
answer() { tr -d '\r' < "$OUT/$1" | sed -n 's/^answer //p' | tail -1; }
moved() { one "SELECT rehearsal.rows()"; } # ledger rows, entries, transfers, audit rows
beto() { one "SELECT split_part(rehearsal.wallet('Beto'), ' ', 1)::int + ${1:-0}"; }
plus() { one "SELECT string_agg((a::int + b::int)::text, ' ' ORDER BY o) FROM unnest(string_to_array('$1', ' '), string_to_array('$2', ' ')) WITH ORDINALITY t(a, b, o)"; }
sql() { one "SELECT rehearsal.$1"; }
races() {
  local before want
  db -c "CREATE TABLE rehearsal.go (label text PRIMARY KEY);
         CREATE FUNCTION rehearsal.hold(p text) RETURNS void LANGUAGE plpgsql AS \$f\$
         DECLARE v boolean; BEGIN
           FOR i IN 1..600 LOOP
             SELECT EXISTS (SELECT 1 FROM rehearsal.go WHERE label = p) INTO v;
             EXIT WHEN v; PERFORM pg_sleep(0.05);
           END LOOP; END \$f\$;" >/dev/null || exit 2
  before=$(moved); want=$(beto 300)
  race credit COMMIT "$(sql "adjust(21, 'Ada', 'Beto', 300)")" "$(sql "adjust(21, 'Ada', 'Beto', 300)")"
  expect "R1 a credit sent twice at once is one, with the same answer" "$(copy credit.b)|$(grep -c repeated "$OUT/credit.b")|$(beto)|$(moved)" "$(answer credit.a)|1|$want|$(plus "$before" "1 1 0 1")"
  case "$(answer credit.a)" in *transaction_id*) ;; *) record "R1 the first one was done" "$(head -c 300 "$OUT/credit.a")" ;; esac

  before=$(moved); want=$(beto 300)
  race undone ROLLBACK "$(sql "adjust(22, 'Ada', 'Beto', 300)")" "$(sql "adjust(22, 'Ada', 'Beto', 300)")"
  expect "R2 when the first one is undone, the second is done" "$(beto)|$(moved)" "$want|$(plus "$before" "1 1 0 1")"

  before=$(moved); want=$(beto 300)
  race changed COMMIT "$(sql "adjust(23, 'Ada', 'Beto', 300)")" "$(sql "adjust(23, 'Ada', 'Beto', 900)")"
  expect "R3 at once with another amount: refused" "$(beto)|$(moved)|$(grep -c 'money_key_reused\|ya se hizo (300 CUP a Beto P.)' "$OUT/changed.b")" "$want|$(plus "$before" "1 1 0 1")|2"

  before=$(moved); want=$(beto 80)
  race gift COMMIT "$(sql "gift(24, 'Ada', 'Beto', 80)")" "$(sql "gift(24, 'Ada', 'Beto', 80)")"
  expect "R4 a gift sent twice at once is one, with the same id" "$(copy gift.b)|$(answer gift.a | grep -c transfer_id)|$(beto)|$(moved)" "$(answer gift.a)|1|$want|$(plus "$before" "1 2 1 1")"

  before=$(moved)
  race refund COMMIT "$(sql "refund(25, 'Ada')")" "$(sql "refund(25, 'Ada')")"
  expect "R5 a commission sent back twice at once is once" "$(copy refund.b)|$(moved)" "$(answer refund.a)|$(plus "$before" "1 1 0 1")"

  before=$(moved); want=$(beto 600)
  race two COMMIT "$(sql "adjust(26, 'Ada', 'Beto', 300)")" "$(sql "adjust(27, 'Ada', 'Beto', 300)")"
  expect "R6 two attempts at once, each with its id, are two" "$(beto)|$(moved)" "$want|$(plus "$before" "2 2 0 2")"
  expect "R7 the books add up after the races" "$(one "SELECT rehearsal.books()")" t
}

fresh "$MAIN"
if [ "$MIG" != none ]; then
  # 1st pass in one transaction, 2nd to prove it is idempotent.
  for pass in 1 2; do apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  races
  # A third pass, over a base that already has receipts, keeps them.
  apply "$MIG" >/dev/null || record "M1 applied again, with receipts"
  expect "M2 and the receipts are still there" "$(one "SELECT count(*) FROM public.admin_money_receipts")" 12

  # N: the migration refuses, by itself, what would leave it half done.
  refuses() { # $1 name, $2 text the error has to carry, $3 SQL before (as postgres), $4 sed over a copy of the file
    local err
    fresh "${MAIN}_neg"
    db -c "SET ROLE postgres; $3" >/dev/null || { echo "could not prepare: $1"; exit 2; }
    sed "$4" "$MIG" > "$OUT/copy.sql"
    if [ -n "$4" ] && cmp -s "$OUT/copy.sql" "$MIG"; then record "$1" "the edit changed nothing"
    elif err=$(apply "$OUT/copy.sql" 2>&1); then record "$1" "it was applied"
    else case "$err" in *"$2"*) ;; *) record "$1" "$(printf '%s' "$err" | grep -m1 ERROR)" ;; esac; fi
    DB="$MAIN"
  }
  other() { echo "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('$1'::regprocedure), '$2', '$3'); END \$x\$"; }
  A='public.admin_adjust_wallet(uuid,public.wallet_account_type,integer,text,uuid)' G='public.admin_send_gift(uuid,integer,text,uuid)' C='public.admin_refund_ride_commission(uuid,uuid,text)'
  refuses "N1 refuses another admin_adjust_wallet" "the live $A is not the one" "$(other "$A" 'Amount cannot be zero' 'No amount')" ""
  refuses "N2 refuses another admin_send_gift" "the live $G is not the one" "$(other "$G" 'Gift amount must be positive' 'No amount')" ""
  refuses "N3 refuses another admin_refund_ride_commission" "the live $C is not the one" "$(other "$C" "''tricicoin''" "''driver_cash''")" ""
  refuses "N4 refuses to run without one of them" "$G does not exist" "DROP FUNCTION $G" ""
  refuses "N5 refuses to end with an open helper" "_admin_money_claim(uuid,text,jsonb) has the wrong grants" "" "/^REVOKE ALL ON FUNCTION public._admin_money_claim/d"
  refuses "N6 refuses to end with a function that anon can call" "has the wrong grants" "" "/^REVOKE ALL ON FUNCTION public.admin_send_gift_keyed/d"
  refuses "N7 refuses to end with an open table" "has to stay closed" "" "/^REVOKE ALL ON public.admin_money_receipts/d"
  refuses "N8 refuses to end without RLS" "has to stay closed" "" "/ENABLE ROW LEVEL SECURITY/d"
  refuses "N9 refuses a function that is not SECURITY DEFINER" "is not SECURITY DEFINER" "" "0,/^ SECURITY DEFINER/{/^ SECURITY DEFINER/d}"

  # N10: the body of 00468, with its comments, is the same function.
  fresh "${MAIN}_neg"
  { echo "SET ROLE postgres;"; sed -n '/^CREATE OR REPLACE FUNCTION public.admin_adjust_wallet/,/^\$function\$;/p' "$DIR/../../migrations/00468_anchor_leakage_fixes.sql"; } > "$OUT/00468.sql"
  db -f "$OUT/00468.sql" >/dev/null && apply "$MIG" >/dev/null || record "N10 the admin_adjust_wallet of 00468 is accepted"
  DB="$MAIN"

  # N11: a copy with Windows line endings (pasted into the SQL Editor) passes the same checks.
  fresh "${MAIN}_crlf"
  sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
  if apply "$OUT/crlf.sql" >/dev/null && run_tests; then
    crlf=$(one "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
    [ "$crlf" = 0 ] || record "N11 a CRLF copy passes the same checks" "$crlf"
  else record "N11 a CRLF copy applies and its checks run"; fi
  DB="$MAIN"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"${MAIN}_neg\" WITH (FORCE)" -c "DROP DATABASE IF EXISTS \"${MAIN}_crlf\" WITH (FORCE)" >/dev/null 2>&1
fi

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || nullif(detail, ''), '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$MAIN\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
