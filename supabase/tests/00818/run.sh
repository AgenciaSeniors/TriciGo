#!/usr/bin/env bash
# Rehearsal of 00818 (add_tip_once, TG-18), from supabase/tests/_template, plus two races between real
# sessions, negative runs of the migration's own checks and a CRLF copy. No PostGIS needed.
#   supabase/tests/00818/run.sh none                                  -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00818/run.sh supabase/migrations/00818_add_tip_once.sql -> migration twice + everything: must PASS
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
OUT="$(mktemp -d)"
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
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
quote() { printf "'%s'" "${1//\'/\'\'}"; }
record() { DB="$MAIN" db -c "INSERT INTO rehearsal._t_fail VALUES ($(quote "$1"), $(quote "${2:-}"))" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
one() { db -c "$1" | tr -d '\r'; }
expect() { [ "$2" = "$3" ] || record "$1" "expected [$3], got [$2]"; }

# ── Races: two sessions send the same attempt ──
# A tips and keeps its transaction open. B starts, and A ends only once Postgres says that A is
# blocking B. A race in which B never had to wait fails (R0), because it proved nothing.
wait_for() { # a query that answers t when it is time; up to 20 s
  local i
  for i in $(seq 1 400); do [ "$(one "$1" 2>/dev/null)" = t ] && return 0; sleep 0.05; done
  return 1
}
race() { # $1 label, $2 ride, $3 how A ends
  local label="$1" a b tip="SELECT 'answer ' || rehearsal.tip('ana', 'ana', $2, 100, 8)"
  PGAPPNAME="race_a_$label" db -c "BEGIN" -c "$tip" -c "SELECT rehearsal.hold('$label')" -c "$3" > "$OUT/$label.a" 2>&1 &
  a=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'race_a_$label' AND wait_event = 'PgSleep')" \
    || record "R0 $label: the first session got to hold its transaction" "$(head -c 300 "$OUT/$label.a")"
  PGAPPNAME="race_b_$label" db -c "$tip" > "$OUT/$label.b" 2>&1 &
  b=$!
  wait_for "SELECT EXISTS (SELECT 1 FROM pg_stat_activity b JOIN pg_stat_activity a ON a.pid = ANY (pg_blocking_pids(b.pid))
                            WHERE b.application_name = 'race_b_$label' AND a.application_name = 'race_a_$label' AND b.wait_event_type = 'Lock')" \
    || record "R0 $label: the second session had to wait for the first" "$(head -c 300 "$OUT/$label.b")"
  db -c "INSERT INTO rehearsal.go VALUES ('$label')" >/dev/null || exit 2
  wait "$a"; wait "$b"
}
answer() { tr -d '\r' < "$OUT/$1" | sed -n 's/^answer //p' | tail -1; }
races() {
  local before
  db -c "CREATE TABLE rehearsal.go (label text PRIMARY KEY);
         CREATE FUNCTION rehearsal.hold(p text) RETURNS void LANGUAGE plpgsql AS \$f\$
         DECLARE v boolean; BEGIN
           FOR i IN 1..600 LOOP
             SELECT EXISTS (SELECT 1 FROM rehearsal.go WHERE label = p) INTO v;
             EXIT WHEN v; PERFORM pg_sleep(0.05);
           END LOOP; END \$f\$;" >/dev/null || exit 2
  before=$(one "SELECT balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash'")
  race commit 4 COMMIT
  expect "R1 the one that waited answers with the tip of the first" "$(answer commit.b)" "$(answer commit.a)"
  expect "R1 its answer is a tip" "$(answer commit.b | wc -c)" 37
  expect "R1 the wallet is charged once" "$(one "SELECT $before - balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash'")" 100
  race rollback 5 ROLLBACK
  expect "R2 the one that waited charges when the first was undone" "$(one "SELECT count(*) || ' ' || min(id::text) FROM public.tips WHERE ride_id = rehearsal.ride(5)")" "1 $(answer rollback.b)"
  expect "R2 the wallet is charged once" "$(one "SELECT $before - balance FROM public.wallet_accounts WHERE user_id = rehearsal.person('ana') AND account_type = 'customer_cash'")" 200
}

fresh "$MAIN"
if [ "$MIG" != none ]; then
  # 1st pass in one transaction, 2nd to prove it is idempotent.
  for pass in 1 2; do apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  races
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
  refuses "N1 refuses an add_tip that pays another wallet" "is not the one that pays the live driver wallet" \
    "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.add_tip(uuid,uuid,integer)'::regprocedure), '''tricicoin''', '''driver_cash'''); END \$x\$" ""
  refuses "N2 refuses an index of that name that is not unique" "is not the unique index" \
    "ALTER TABLE public.tips ADD COLUMN attempt_id uuid; CREATE INDEX tips_ride_attempt_key ON public.tips (ride_id, attempt_id) WHERE attempt_id IS NOT NULL" ""
  refuses "N3 refuses to end open to a caller without a session" "has the wrong grants" "" "/^REVOKE ALL ON FUNCTION public.add_tip_once/d"
  refuses "N4 refuses to end closed to the apps" "has the wrong grants" "" "/^GRANT EXECUTE ON FUNCTION public.add_tip_once/d"

  # N5: a copy with Windows line endings (pasted into the SQL Editor) passes the same checks.
  fresh "${MAIN}_crlf"
  sed 's/$/\r/' "$MIG" > "$OUT/crlf.sql"
  if apply "$OUT/crlf.sql" >/dev/null && run_tests; then
    crlf=$(one "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail")
    [ "$crlf" = 0 ] || record "N5 a CRLF copy passes the same checks" "$crlf"
  else record "N5 a CRLF copy applies and its checks run"; fi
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
