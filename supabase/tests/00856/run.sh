#!/usr/bin/env bash
# Rehearsal of 00856 (template: supabase/tests/_template/run.sh), on top of the scaffold and the
# migration of 00732, whose _support_ticket_push it calls.
#   supabase/tests/00856/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00856/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# Run tests.sql. psql exits 3 when a statement of it raised an error (ON_ERROR_STOP): that is a
# result, and run_tests returns 3. Any other failure (2: the connection was lost; 1: psql could not
# run the file) means the rehearsal could not run, so it stops the script with exit 2 and the
# message on stderr: exit 1 with a FAIL line is what CI takes as the expected RED. Call it
# directly, never inside $( ), where exit only leaves the subshell.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
SUPPORT="$DIR/../../migrations/00732_support_ticket_alerts.sql"
db -1 -f "$DIR/../00732/scaffold.sql" -f "$DIR/../00732/live-bodies.sql" >/dev/null \
  && db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$SUPPORT" >/dev/null \
  && db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

# 9. Another session holds what the notices need: the dispute is created all the same, within the 8 s
# the API gives a statement. $1 name, $2 the tables held, $3 the log expected ('-' when it is held too).
held() {
  local n=0
  db -c "SET application_name = 'holder'" -c "BEGIN; LOCK TABLE $2 IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(30)" >/dev/null 2>&1 &
  until [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'holder' AND wait_event = 'PgSleep'")" = 1 ]; do
    n=$((n + 1)); [ "$n" -lt 100 ] || { echo "the other session never took its lock" >&2; exit 2; }
    sleep 0.1
  done
  db -c "SET statement_timeout = '8s'" -c "SELECT rehearsal.open('$1', '2', '2', '3')" >/dev/null || { echo "FAIL 9 $1: the dispute was not created"; exit 1; }
  db -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'holder'" >/dev/null
  wait $!
  db -c "SELECT rehearsal.expect('9 $1', rehearsal.all_labels('$1') = 'created' AND ('$3' = '-' OR '$3' = (SELECT string_agg(metadata ->> 'notice', ',' ORDER BY id)
    FROM public.rpc_attempt_log WHERE outcome = 'alert_failed' AND target_id = (SELECT DISTINCT dispute FROM rehearsal.got WHERE what = '$1'))), rehearsal.all_labels('$1'))" >/dev/null || exit 2
}
if [ "$MIG" != none ]; then
  held 'the limiter is held' public.rate_limits respondent,staff
  held 'the limiter and the log are held' 'public.rate_limits, public.rpc_attempt_log' -
fi

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
