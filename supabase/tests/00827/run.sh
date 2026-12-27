#!/usr/bin/env bash
# Rehearsal of migration 00827 (the runner of supabase/tests/_template). It needs PostGIS, and it reuses the
# scaffold and the migration of 00696: together they leave search_pois_smart() as production has it.
#   supabase/tests/00827/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00827/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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
load() {  # the live search and 30 thousand places, in the database $1
  "$BIN/psql" "${CONN[@]}" -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/../00696/scaffold.sql" >/dev/null &&
    "$BIN/psql" "${CONN[@]}" -d "$1" -qAt -v ON_ERROR_STOP=1 -c "SET SESSION AUTHORIZATION postgres" -f "$(echo "$DIR"/../../migrations/00696_*.sql)" >/dev/null &&
    "$BIN/psql" "${CONN[@]}" -d "$1" -qAt -v ON_ERROR_STOP=1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/scaffold.sql" >/dev/null
}
load "$DB" || { echo "scaffold failed"; exit 2; }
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
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi

if [ "$MIG" != none ]; then
  # The two stops of the migration, in a database of their own: an index with that name that is another one,
  # and a table that somebody is writing for longer than it waits. Neither leaves an index behind.
  NEG="${DB}_stops"; LOG=$(mktemp -d) || { echo "could not create the logs"; exit 2; }
  admin() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  trap 'admin -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1; rm -rf "$LOG"' EXIT
  { admin -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null 2>"$LOG/create" && load "$NEG"; } || { cat "$LOG/create"; echo "could not prepare $NEG"; exit 2; }

  neg -c "CREATE INDEX idx_cuba_pois_active_category ON public.cuba_pois (tricigo_category)" || { echo "could not create the other index"; exit 2; }
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>"$LOG/other"; then echo "FAIL N1 accepts another index with its name"; exit 1; fi
  grep -q 'is not the index this migration creates' "$LOG/other" || { cat "$LOG/other"; echo "FAIL N1 stops for another reason"; exit 1; }
  neg -c "DROP INDEX public.idx_cuba_pois_active_category" || { echo "could not drop the other index"; exit 2; }

  "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 -c "BEGIN; UPDATE public.cuba_pois SET pick_count = 1 WHERE id = 1000006; SELECT pg_sleep(30)" >/dev/null 2>&1 &
  WRITER=$!
  for _ in $(seq 50); do
    held=$(neg -c "SELECT count(*) FROM pg_locks WHERE relation = 'public.cuba_pois'::regclass AND mode = 'RowExclusiveLock' AND granted") || { echo "could not read the locks"; exit 2; }
    [ "$held" -gt 0 ] && break; sleep 0.1
  done
  [ "$held" -gt 0 ] || { echo "the writer never took its lock"; exit 2; }
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>"$LOG/busy"; then echo "FAIL N2 did not stop with the table busy"; exit 1; fi
  grep -q 'lock timeout' "$LOG/busy" || { cat "$LOG/busy"; echo "FAIL N2 stops for another reason"; exit 1; }
  left=$(neg -c "SELECT count(*) FROM pg_class WHERE relname = 'idx_cuba_pois_active_category'") || { echo "could not read the indexes"; exit 2; }
  [ "$left" = 0 ] || { echo "FAIL N2 leaves an index behind"; exit 1; }
  neg -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$NEG' AND query LIKE '%pg_sleep(30)%' AND pid <> pg_backend_pid()" >/dev/null
  wait "$WRITER" 2>/dev/null
fi
echo "PASS"
