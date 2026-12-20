#!/usr/bin/env bash
# Rehearsal of 00781 ("Solo mensajería", and bicycles in dispatch). Contract: supabase/tests/README.md.
#   supabase/tests/00781/run.sh none | supabase/migrations/<file>
# Connection: PGHOST, PGPORT, PGUSER, PGBIN, as in supabase/tests/_template/run.sh.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

# psql exits 3 when a statement of tests.sql raised an error: that is a result. Any other failure
# (2: the connection was lost) is not a test result and must not pass for a RED.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1

# Composite case (TG-143 B1): panel_driver_profiles as 00777 left it in production, with is_test as its
# last column. 00781 must append cargo_only after it, keep every column in place, keep the grants.
if [ "$MIG" != none ]; then
  DB2="${DB}_after_00777"
  db2() { "$BIN/psql" "${CONN[@]}" -d "$DB2" -qAt -v ON_ERROR_STOP=1 "$@"; }
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB2\" WITH (FORCE)" -c "CREATE DATABASE \"$DB2\"" >/dev/null || { echo "could not create $DB2"; exit 2; }
  db2 -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($DB2)"; exit 2; }
  db2 -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
          GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail ($DB2)"; exit 2; }
  db2 -f "$DIR/after-00777.sql" >/dev/null || { echo "after-00777.sql failed"; exit 2; }
  for pass in 1 2; do
    if ! err=$(db2 -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1 >/dev/null); then
      echo "$err" | grep -E 'ERROR|DETAIL|CONTEXT' | head -5
      echo "FAIL migration after 00777 (pass $pass)"; exit 1
    fi
  done
  rc=0; db2 -f "$DIR/after-00777-tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run after-00777-tests.sql (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || fails+="${fails:+$'\n'}after-00777-tests.sql raised an error"
  fails2=$(db2 -c "SELECT 'after 00777: ' || name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail ($DB2)"; exit 2; }
  fails2=${fails2//$'\r'/}
  [ -z "$fails2" ] || fails+="${fails:+$'\n'}$fails2"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB2\" WITH (FORCE)" >/dev/null 2>&1
fi

if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
