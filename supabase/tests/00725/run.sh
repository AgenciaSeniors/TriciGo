#!/usr/bin/env bash
# Rehearsal of migration 00725 (zone fare minimums, TG-36 part B), on the template's contract.
# scaffold.sql holds production's six live functions byte for byte (md5 checked) and the tables they
# read; tests.sql checks the rule, the ceiling, the switchable floor, the snapshot, the service
# change, the recompute, the grants and the geometry. Needs PostGIS. In GREEN mode it also runs
# negative proofs of the migration's guard and assertions, a CRLF copy (with tests.sql run again on
# it) and a re-run with the airport turned off.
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
# Run tests.sql, as the template does, with db or (after the CRLF copy) ndb. psql exits 3 when a
# statement of it raised an error (ON_ERROR_STOP): that is a result, and run_tests returns 3. Any
# other failure (2: the connection was lost; 1: psql could not run the file) means the rehearsal
# could not run, so it stops the script with exit 2 and the message on stderr: exit 1 with a FAIL
# line is what CI takes as the expected RED. Call it directly, never inside $( ), where exit only
# leaves the subshell.
run_tests() {
  local rc=0
  "${1:-db}" -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
# Checks of the second run that cannot go into rehearsal._t_fail of $DB.
extra=""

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
  NDB="${DB}_neg"
  ndb() { "$BIN/psql" "${CONN[@]}" -d "$NDB" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NDB\" WITH (FORCE)" -c "CREATE DATABASE \"$NDB\"" >/dev/null \
      && ndb -f "$DIR/scaffold.sql" >/dev/null
  }
  apply() { ndb -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" 2>&1; }
  record() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', '$2')" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; }
  neg() { # name, sabotage SQL (as postgres), expected error fragment
    fresh || { echo "could not build $NDB"; exit 2; }
    ndb -c "SET ROLE postgres; $2" >/dev/null || { echo "could not sabotage for $1"; exit 2; }
    local out
    if out=$(apply "$MIG"); then record "$1" "the migration applied"
    elif ! grep -q -- "$3" <<< "$out"; then record "$1" "other error"; echo "$out" | grep -m1 ERROR; fi
  }
  GUARD="not the body this migration was written against"
  neg "N1 another fare trigger body aborts" \
    "CREATE OR REPLACE FUNCTION public.tg_rides_validate_estimated_fare() RETURNS trigger LANGUAGE plpgsql AS \$\$BEGIN RETURN NEW; END\$\$" "$GUARD"
  neg "N2 another snapshot body aborts" \
    "CREATE OR REPLACE FUNCTION public._write_ride_estimate_snapshot(p_ride public.rides, p_replace boolean) RETURNS void LANGUAGE plpgsql AS \$\$BEGIN END\$\$" "$GUARD"
  neg "N3 another service-change body aborts" \
    "CREATE OR REPLACE FUNCTION public._ride_service_change_error(p_ride public.rides, p_service_type text, p_fare_cup integer) RETURNS text LANGUAGE plpgsql AS \$\$BEGIN RETURN NULL; END\$\$" "$GUARD"
  neg "N4 another recompute body aborts" \
    "CREATE OR REPLACE FUNCTION public.recompute_cup_from_usd_prices() RETURNS void LANGUAGE plpgsql AS \$\$BEGIN END\$\$" "$GUARD"
  # N5: zones.boundary already a MultiPolygon (a partial earlier run): it applies.
  fresh || { echo "could not build $NDB"; exit 2; }
  ndb -c "ALTER TABLE public.zones ALTER COLUMN boundary TYPE geography(MultiPolygon, 4326) USING ST_Multi(boundary::geometry)::geography" >/dev/null
  apply "$MIG" >/dev/null || record "N5 applies over a MultiPolygon column" "failed"
  # N6: a CRLF copy (pasted from Windows) applies, its own md5 assertions prove the bodies are clean,
  # and tests.sql holds on it (through run_tests: a lost connection is exit 2 there too).
  fresh || { echo "could not build $NDB"; exit 2; }
  ndb -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
          GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null \
    || { echo "could not create rehearsal._t_fail in $NDB"; exit 2; }
  # Removed on every way out, also when the run is interrupted before the rm below.
  crlf="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$crlf"' EXIT; sed 's/$/\r/' "$MIG" > "$crlf"
  applied=0; apply "$crlf" >/dev/null || applied=$?
  [ "$applied" -eq 0 ] || [ "$applied" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $applied)" >&2; exit 2; }
  rm -f "$crlf"
  if [ "$applied" -ne 0 ]; then
    extra+=$'\n'"N6 a CRLF copy applies: failed"
  elif run_tests ndb; then
    got=$(ndb -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") \
      || { echo "could not read rehearsal._t_fail in $NDB"; exit 2; }
    got=${got//$'\r'/}
    [ -z "$got" ] || extra+=$'\n'"N6 a CRLF copy passes the tests: ${got//$'\n'/; }"
  else
    extra+=$'\n'"N6 tests.sql raised an error after a CRLF copy"
  fi
  # N7: re-running over an applied migration with the airport turned off (an admin's toggle) and the
  # switch on still applies, and keeps both choices.
  fresh || { echo "could not build $NDB"; exit 2; }
  apply "$MIG" >/dev/null || record "N7 the migration applies before the re-run" "failed"
  ndb -c "UPDATE public.zones SET is_active = false WHERE id = 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725'; UPDATE public.platform_config SET value = 'true' WHERE key = 'zone_fare_floor_enforced'" >/dev/null
  apply "$MIG" >/dev/null || record "N7 re-run with the airport off applies" "failed"
  [ "$(ndb -c "SELECT (SELECT is_active FROM public.zones WHERE id = 'c3f0a1e2-7d4b-4e8a-9b61-0a1f2e3d0725')::text || (SELECT value::text FROM public.platform_config WHERE key = 'zone_fare_floor_enforced')")" = "falsetrue" ] \
    || record "N7 a re-run keeps the admin's choices" "changed"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NDB\" WITH (FORCE)" >/dev/null 2>&1
fi
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
fails+=$extra
fails=${fails#$'\n'}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
