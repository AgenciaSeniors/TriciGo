#!/usr/bin/env bash
# Rehearsal of 00829 (the surcharge of a stop counts the way round the bay, TG-89), on the template's
# contract. Needs PostGIS. With the migration it also proves that its guard stops on another body,
# that it stops when the bay is not drawn like in 00813, and that a copy with CRLF line ends installs
# the same bodies.
#   supabase/tests/<number>/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/<number>/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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
db -c "CREATE TABLE rehearsal.bank_routes (name text, lat1 float8, lng1 float8, lat2 float8, lng2 float8, m int)" >/dev/null \
  && db -c "\\copy rehearsal.bank_routes FROM '$DIR/bank_routes.psv' WITH (DELIMITER '|')" >/dev/null || { echo "could not load bank_routes.psv"; exit 2; }
# Legs from points on the two lines, and 0.000001 degrees beside them, with the side they end on
# (computed with exact fractions). packages/utils/src/__tests__/bayStops.test.ts reads it too.
db -c "CREATE TABLE rehearsal.legs (lat1 float8, lng1 float8, lat2 float8, lng2 float8, cut boolean, shore boolean)" >/dev/null \
  && db -c "\\copy rehearsal.legs FROM '$DIR/legs.psv' WITH (DELIMITER '|')" >/dev/null || { echo "could not load legs.psv"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
if [ "$MIG" != none ]; then
  NDB="${DB}_neg"
  ndb() { "$BIN/psql" "${CONN[@]}" -d "$NDB" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NDB\" WITH (FORCE)" -c "CREATE DATABASE \"$NDB\"" >/dev/null \
      && ndb -f "$DIR/scaffold.sql" >/dev/null || { echo "could not build $NDB"; exit 2; }
  }
  apply() { ndb -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" 2>&1; }
  record() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', '$2')" >/dev/null || { echo "could not record $1"; exit 2; }; }
  stops() { # name, statement, the message it must stop with
    fresh
    ndb -c "SET ROLE postgres; $2" >/dev/null || { echo "could not sabotage: $1"; exit 2; }
    local out
    if out=$(apply "$MIG"); then record "$1" "it applied"
    elif ! grep -q "$3" <<< "$out"; then record "$1" "another error"; fi
  }
  comment() { echo "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('$1'::regprocedure), 'BEGIN' || chr(10), 'BEGIN -- other' || chr(10)); END \$x\$"; }
  stops "N1 another body of the charge stops it" "$(comment 'public._waypoint_pricing(uuid, double precision, double precision)')" "not the body this migration was written against"
  stops "N1 another body of the quote stops it" "$(comment 'public.preview_stops_surcharge(text, double precision, double precision, double precision, double precision, jsonb, numeric)')" "not the body this migration was written against"
  stops "N3 another line of the bay stops it" "CREATE OR REPLACE FUNCTION public._vehicle_bay_detour_km(text, geography, geography) RETURNS numeric LANGUAGE sql AS \$\$ SELECT 1.0 WHERE 'LINESTRING(-82.357 23.4, -82.35 23.1)' <> '' \$\$" "the bay is not the one of 00813"
  fresh
  # Removed on every way out: the checks below can stop the script with exit 2.
  crlf="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$crlf"' EXIT; sed 's/$/\r/' "$MIG" > "$crlf"
  # Its own assertions compare the md5 of every body.
  rc=0; apply "$crlf" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || record "N2 a copy with CRLF applies" "it failed"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NDB\" WITH (FORCE)" >/dev/null 2>&1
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
