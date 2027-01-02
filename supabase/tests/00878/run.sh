#!/usr/bin/env bash
# Rehearsal of migration 00878 (the runner of supabase/tests/_template, plus the cases of endpoints.psv,
# which web-push.test.ts reads too, and a race; no PostGIS needed).
#   supabase/tests/00878/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00878/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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
db -c "CREATE TABLE rehearsal.cases (taken text, endpoint text)" >/dev/null \
  && db -c "\\copy rehearsal.cases FROM '$DIR/endpoints.psv' WITH (DELIMITER '|')" >/dev/null || { echo "could not load endpoints.psv"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

# Two people register the same browser at once, in two sessions. The first holds its transaction open until
# it sees the second one waiting (5 s at most); the second starts once the first has the lock. Without the
# lock the second would not see the row of the first, and would be refused as a duplicate.
db -c "INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000e1')" \
   -c "INSERT INTO public.users VALUES ('00000000-0000-0000-0000-0000000000d1', 'Dani'), ('00000000-0000-0000-0000-0000000000e1', 'Eva')" \
   -c "INSERT INTO auth.sessions VALUES ('10000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d1'), ('10000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e1')" \
   >/dev/null || { echo "could not prepare the race" >&2; exit 2; }
db -c "DO \$r\$
  BEGIN
    PERFORM rehearsal.turn_on('d1', 'race');
    PERFORM pg_advisory_xact_lock(879);
    FOR i IN 1..50 LOOP
      PERFORM pg_sleep(0.1), pg_stat_clear_snapshot();
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock');
    END LOOP;
  END \$r\$" >/dev/null &
FIRST=$!
db -c "DO \$r\$
  BEGIN
    FOR i IN 1..50 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 879 AND granted
                           AND database = (SELECT oid FROM pg_database WHERE datname = current_database()));
      PERFORM pg_sleep(0.1);
    END LOOP;
  END \$r\$" \
  -c "CREATE TABLE rehearsal.second AS SELECT rehearsal.turn_on('e1', 'race') AS answer" >/dev/null || { echo "the second session of the race failed" >&2; exit 2; }
wait "$FIRST" || { echo "the first session of the race failed" >&2; exit 2; }
db -c "SELECT rehearsal.chk('R1 two people at once on one browser: nobody is refused', answer = '', answer) FROM rehearsal.second" \
   -c "SELECT rehearsal.chk('R2 and it is of the last one', rehearsal.browsers() LIKE '%Eva:race%' AND rehearsal.browsers() NOT LIKE '%Dani%', rehearsal.browsers())" \
   >/dev/null || { echo "could not read the race" >&2; exit 2; }
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
