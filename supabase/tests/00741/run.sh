#!/usr/bin/env bash
# Rehearsal of 00741 (the server's time for a heartbeat, get_driver_position_v2). Needs PostGIS.
#   supabase/tests/00741/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00741/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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

# After GREEN, each on a fresh database:
#   N1 a CRLF copy (pasted from Windows into the SQL Editor) applies and passes every check above;
#   N2 the migration refuses to run without the trigger that sets received_at (00659);
#   N3 its own check stops a copy without the REVOKE (anon keeps EXECUTE by default privileges);
#   N4 its own check stops a copy whose trigger function is SECURITY DEFINER, which would do nothing.
if [ "$MIG" != none ]; then
  # Removed on every way out: the checks below can stop the script with exit 2.
  MAIN="$DB"; NEG="${DB}_neg"; TMP="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$TMP" "$TMP.err"' EXIT
  note() { DB="$MAIN" db -c "INSERT INTO rehearsal._t_fail VALUES (\$n\$$1\$n\$, NULL)" >/dev/null || { echo "could not write rehearsal._t_fail"; exit 2; }; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
    DB="$NEG"
    db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
    db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
           GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not prepare $NEG"; exit 2; }
  }
  # Applies a copy on $NEG. Only an error the server raised counts as refused (psql exits 3).
  apply() {
    local rc=0
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>"$TMP.err" || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$TMP.err" >&2; echo "could not apply a copy (psql exited $rc)"; exit 2; }
    return "$rc"
  }
  refuses() { # $1 name, $2 file, $3 text of the error
    if apply "$2"; then note "$1"; elif ! grep -q "$3" "$TMP.err"; then note "$1: stopped by another error"; fi
  }

  fresh
  sed 's/$/\r/' "$MIG" > "$TMP"
  grep -qU $'\r' "$TMP" || note 'N1 the CRLF copy could not be made'
  if ! apply "$TMP"; then note 'N1 a CRLF copy applies'
  elif ! run_tests; then note 'N1 tests.sql runs on the CRLF copy'
  else
    n=$(db -c "SELECT count(*) FROM rehearsal._t_fail") || { echo "could not read $NEG"; exit 2; }
    [ "${n//$'\r'/}" = 0 ] || note "N1 the CRLF copy passes every check (${n//$'\r'/} failed)"
  fi

  fresh
  db -c "DROP TRIGGER trg_ride_location_events_guard ON public.ride_location_events" >/dev/null || { echo "could not drop the guard"; exit 2; }
  refuses 'N2 the migration refuses to run without trg_ride_location_events_guard' "$MIG" '00741 needs trg_ride_location_events_guard'

  fresh
  grep -v '^REVOKE ALL ON FUNCTION public.get_driver_position_v2' "$MIG" > "$TMP"
  refuses 'N3 the migration stops a copy that anon can execute' "$TMP" '00741: anon and PUBLIC must not execute'

  fresh
  sed 's/^SECURITY INVOKER$/SECURITY DEFINER/' "$MIG" > "$TMP"
  refuses 'N4 the migration stops a copy whose trigger function is SECURITY DEFINER' "$TMP" 'must be SECURITY INVOKER'

  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
  DB="$MAIN"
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
