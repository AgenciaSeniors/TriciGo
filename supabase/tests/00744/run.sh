#!/usr/bin/env bash
# Rehearsal of 00744 (TG-82: the duration of a ride is measured on the server). scaffold.sql builds
# what complete_ride_and_pay reads and writes, with its production body (live-bodies.sql); tests.sql
# completes rides as the driver and records what does not hold in rehearsal._t_fail.
#   supabase/tests/00744/run.sh none                                         -> must FAIL (exit 1)
#   supabase/tests/00744/run.sh supabase/migrations/00744_ride_real_duration.sql -> must PASS, with two
#     negative proofs on fresh databases: N1 an unknown body of complete_ride_and_pay stops the
#     migration; N2 a CRLF copy (pasted from Windows into the SQL Editor) leaves the same bodies.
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

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
if [ "$MIG" != none ]; then
  # Removed on every way out, also when the run is interrupted.
  NEG="${DB}_neg"; TMP="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$TMP"' EXIT
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
    neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  }
  BODIES="SELECT string_agg(md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE proname IN ('complete_ride_and_pay','_ride_real_duration_s')"
  # The rides scaffold.sql leaves as completed before 00744 (h1..h7).
  BEFORE="SELECT string_agg(right(id::text, 1) || '=' || coalesce(actual_duration_s::text, 'null'), ',' ORDER BY id) FROM public.rides WHERE id::text LIKE 'c%'"
  fresh
  neg -c "SET SESSION AUTHORIZATION postgres" \
      -c "CREATE OR REPLACE FUNCTION public.complete_ride_and_pay(p_ride_id uuid, p_driver_id uuid, p_actual_distance_m integer, p_actual_duration_s integer) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'extensions', 'pg_catalog' AS 'SELECT NULL::jsonb'" >/dev/null || { echo "could not change the body ($NEG)"; exit 2; }
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N1 an unknown body of complete_ride_and_pay does not stop the migration', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
  if [ "$(neg -c "$BEFORE")" != "1=1920,2=4677,3=300,4=1920,5=null,6=600,7=900" ]; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N1 a refused migration changed a ride', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
  fresh
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP"
  rc=0; neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 the CRLF copy does not apply', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  rm -f "$TMP"
  got=$(neg -c "$BODIES") && want=$(db -c "$BODIES") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
  if [ "$got" != "$want" ]; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 the CRLF copy leaves other bodies', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
  got=$(neg -c "$BEFORE") && want=$(db -c "$BEFORE") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
  if [ "$got" != "$want" ]; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 the CRLF copy leaves other durations', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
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
