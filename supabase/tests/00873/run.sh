#!/usr/bin/env bash
# Rehearsal of migration 00873 (the price of a scheduled ride follows the forecast), on the template's
# contract. scaffold.sql has the tables, live-bodies.sql the functions of production that a change of
# price goes through, triggers.sql their triggers; then the real 00872. tests.sql checks prices, questions,
# answers, notices and the job. In GREEN mode it also runs two sessions at once, negative proofs of the
# migration's own assertions and a CRLF copy.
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
WEATHER="$(ls "$DIR"/../../migrations/00872_*.sql)" || { echo "00872 is missing"; exit 2; }
# what every database of this rehearsal starts from; $1 runs psql on it
base() { "$1" -f "$DIR/scaffold.sql" -f "$DIR/live-bodies.sql" -f "$DIR/triggers.sql" >/dev/null && "$1" -1 -c "SET SESSION AUTHORIZATION postgres" -f "$WEATHER" >/dev/null; }
base db || { echo "scaffold failed"; exit 2; }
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

# Two sessions at once: a driver takes the ride while the rider says yes. The answer waits for the ride and
# then sees the driver: no price changes under a driver who has accepted.
if [ "$MIG" != none ]; then
  R="rehearsal.id('race')"
  db -c "SELECT rehearsal.ride('race', 1); SELECT rehearsal.look('race', 1.7);" >/dev/null || { echo "could not seed the race"; exit 2; }
  ( db -c "BEGIN; UPDATE public.rides SET status = 'accepted', driver_id = rehearsal.id('driver') WHERE id = $R; SELECT pg_sleep(2); COMMIT;" >/dev/null ) &
  A_PID=$!
  sleep 0.7
  got=$(db -c "SELECT rehearsal.answer('race', true) || ' ' || rehearsal.state('race')") || { echo "the answer of the race failed"; exit 2; }
  wait "$A_PID" || { echo "the acceptance of the race failed"; exit 2; }
  got=${got//$'\r'/}
  [ "$got" = "too_late 2463 2463 x1 | 2463 369 - | asked 2463>4187" ] || db -c "INSERT INTO rehearsal._t_fail VALUES ('X01 a yes that crosses with an acceptance', '$got')" >/dev/null
fi

# Negative proofs (GREEN only): each sabotage of the scaffold must make the migration abort with
# its own message, so its assertions are known to bite. Plus a CRLF copy that must apply cleanly.
if [ "$MIG" != none ]; then
  NDB="${DB}_neg"
  ndb() { "$BIN/psql" "${CONN[@]}" -d "$NDB" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NDB\" WITH (FORCE)" -c "CREATE DATABASE \"$NDB\"" >/dev/null \
      && base ndb
  }
  neg() { # name, sabotage SQL, expected error fragment
    if ! fresh; then echo "could not build $NDB"; exit 2; fi
    ndb -c "$2" >/dev/null || { echo "could not sabotage for $1"; exit 2; }
    local out
    if out=$(ndb -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1); then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', 'the migration applied')" >/dev/null
    elif ! grep -q -- "$3" <<< "$out"; then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', 'other error')" >/dev/null
      echo "$out" | grep -m1 ERROR
    fi
  }
  neg "N1 without 00872 it is not applied" \
    "DROP FUNCTION public.get_weather_surge_at(timestamptz)" \
    "00873 needs 00739"
  neg "N2 a body it does not know is not patched" \
    "CREATE OR REPLACE FUNCTION public.enforce_ride_update_columns() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'" \
    "enforce_ride_update_columns() is not the body"
  neg "N3 a table left open to clients aborts" \
    "CREATE FUNCTION public.reopen() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN IF to_regclass(''public.scheduled_price_checks'') IS NOT NULL THEN EXECUTE ''GRANT SELECT ON public.scheduled_price_checks TO anon''; END IF; END'; CREATE EVENT TRIGGER reopen ON ddl_command_end WHEN TAG IN ('CREATE FUNCTION') EXECUTE FUNCTION public.reopen()" \
    "scheduled_price_checks has to be closed to clients"
  # CRLF copy (a migration pasted from Windows): the bodies it patches must be the same.
  if fresh; then
    crlf="$(mktemp)"; sed 's/$/\r/' "$MIG" > "$crlf"
    if ! out=$(ndb -1 -c "SET SESSION AUTHORIZATION postgres" -f "$crlf" 2>&1); then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('N4 a CRLF copy applies', NULL)" >/dev/null
      echo "$out" | grep -m1 ERROR
    fi
    rm -f "$crlf"
  else
    echo "could not build $NDB"; exit 2
  fi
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
