#!/usr/bin/env bash
# Rehearsal of 00794 (the rider reads the driver's position at arrived_at_destination). Needs PostGIS.
#   supabase/tests/00794/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00794/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
admin() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement raised an error: a result. Anything else: the rehearsal could not run.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
fresh() { # $1 database
  DB="$1"
  admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($DB)"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not prepare $DB"; exit 2; }
}
apply() { # $1 file; only an error the server raised counts as refused (psql exits 3)
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>"$TMP.err" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$TMP.err" >&2; echo "could not apply $1 (psql exited $rc)"; exit 2; }
  return "$rc"
}
note() { DB="$MAIN" db -c "INSERT INTO rehearsal._t_fail VALUES (\$n\$$1\$n\$, NULL)" >/dev/null || { echo "could not write rehearsal._t_fail"; exit 2; }; }
TMP="$(mktemp)" || { echo "could not create temporary file" >&2; exit 2; }
trap 'rm -f "$TMP" "$TMP.err"' EXIT

fresh "$MAIN"
if [ "$MIG" != none ]; then
  for pass in 1 2; do apply "$MIG" || { cat "$TMP.err"; echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

# After GREEN, each on a fresh database:
#   N1 a CRLF copy (pasted from Windows into the SQL Editor) applies and passes every check;
#   N2 a body it does not know (the status list written another way) stops it;
#   N3 without get_driver_position_v2 (00741 not applied) it patches get_driver_position and skips v2.
if [ "$MIG" != none ]; then
  NEG="${MAIN}_neg"
  fresh "$NEG"
  sed 's/$/\r/' "$MIG" > "$TMP"
  if ! apply "$TMP"; then note 'N1 a CRLF copy applies'
  elif ! run_tests; then note 'N1 tests.sql runs on the CRLF copy'
  else
    n=$(db -c "SELECT count(*) FROM rehearsal._t_fail") || { echo "could not read $NEG"; exit 2; }
    [ "${n//$'\r'/}" = 0 ] || note "N1 the CRLF copy passes every check (${n//$'\r'/} failed)"
  fi

  fresh "$NEG"
  db -c "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_driver_position_v2(uuid)'::regprocedure),
    \$\$'arrived_at_pickup','in_progress'\$\$, \$\$'arrived_at_pickup', 'in_progress'\$\$); END \$x\$;" >/dev/null || { echo "could not alter v2"; exit 2; }
  if apply "$MIG"; then note 'N2 an unknown body stops the migration'
  elif ! grep -q 'not the body this migration knows' "$TMP.err"; then note 'N2 stopped by another error'; fi

  fresh "$NEG"
  db -c "DROP FUNCTION public.get_driver_position_v2(uuid)" >/dev/null || { echo "could not drop v2"; exit 2; }
  if ! apply "$MIG"; then note 'N3 the migration applies without get_driver_position_v2'
  else
    v=$(db -c "SELECT position('arrived_at_destination' IN prosrc) > 0 FROM pg_proc WHERE oid = 'public.get_driver_position(uuid)'::regprocedure") || exit 2
    [ "${v//$'\r'/}" = t ] || note 'N3 get_driver_position is patched without get_driver_position_v2'
  fi
  # N4 a get_driver_position_v2 that answers with no row (the rider would see no driver) fails the
  #    checks: an empty answer is not a read.
  fresh "$NEG"
  if ! apply "$MIG"; then note 'N4 the migration applies before the empty function'
  else
    # Same body, but it returns before the first RETURN QUERY: no row, no error.
    db -c "SET ROLE postgres; DO \$x\$ DECLARE s text := pg_get_functiondef('public.get_driver_position_v2(uuid)'::regprocedure);
      BEGIN EXECUTE regexp_replace(s, 'RETURN QUERY', 'RETURN; RETURN QUERY'); END \$x\$;" >/dev/null || { echo "could not empty v2"; exit 2; }
    db -c "DELETE FROM rehearsal._t_fail" >/dev/null || exit 2
    run_tests || true
    n=$(db -c "SELECT count(*) FROM rehearsal._t_fail WHERE name LIKE '%get_driver_position_v2%gets ok'") || exit 2
    [ "${n//$'\r'/}" -gt 0 ] || note 'N4 a get_driver_position_v2 that answers with no row fails the checks'
  fi
  admin -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
  DB="$MAIN"
fi

fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
