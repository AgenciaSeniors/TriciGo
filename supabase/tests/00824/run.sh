#!/usr/bin/env bash
# Rehearsal of migration 00824 (the runner of supabase/tests/_template, plus a race; no PostGIS needed).
#   supabase/tests/00824/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00824/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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

# Two accounts register the same new phone at once, in two sessions. The first holds its transaction open
# until it sees the second one waiting for it (5 s at most: without the migration nobody waits); the
# second starts once the row of the first is written. The phone has to be of the second one only.
db -c "DO \$r\$
  BEGIN
    INSERT INTO public.user_devices (user_id, push_token) VALUES ('00000000-0000-0000-0000-0000000000a1', 'race');
    PERFORM pg_advisory_xact_lock(824);
    FOR i IN 1..50 LOOP
      PERFORM pg_sleep(0.1), pg_stat_clear_snapshot();
      EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock');
    END LOOP;
  END \$r\$" >/dev/null &
FIRST=$!
db -c "DO \$r\$
  BEGIN
    FOR i IN 1..50 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 824 AND granted
                           AND database = (SELECT oid FROM pg_database WHERE datname = current_database()));
      PERFORM pg_sleep(0.1);
    END LOOP;
  END \$r\$" \
  -c "INSERT INTO public.user_devices (user_id, push_token) VALUES ('00000000-0000-0000-0000-0000000000b1', 'race')" >/dev/null || { echo "the second session of the race failed" >&2; exit 2; }
wait "$FIRST" || { echo "the first session of the race failed" >&2; exit 2; }
db -c "SELECT rehearsal.chk('R1 two accounts at once: the phone is of the last one', rehearsal.owners('race') = 'Beto', rehearsal.owners('race'))" >/dev/null || { echo "could not read the race" >&2; exit 2; }

# Somebody else holds the row of the other account for longer than the cleanup waits (send-push deleting
# dead tokens, for example): the phone is registered all the same, and the log says why it was not cleaned.
db -c "INSERT INTO public.user_devices (user_id, push_token) VALUES ('00000000-0000-0000-0000-0000000000a1', 'held')" >/dev/null || { echo "could not prepare the wait" >&2; exit 2; }
db -c "DO \$r\$
  BEGIN
    PERFORM 1 FROM public.user_devices WHERE push_token = 'held' FOR UPDATE;
    PERFORM pg_advisory_xact_lock(825);
    PERFORM pg_sleep(3.5);
  END \$r\$" >/dev/null &
FIRST=$!
db -c "DO \$r\$
  BEGIN
    FOR i IN 1..50 LOOP
      EXIT WHEN EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 825 AND granted
                           AND database = (SELECT oid FROM pg_database WHERE datname = current_database()));
      PERFORM pg_sleep(0.1);
    END LOOP;
  END \$r\$" \
  -c "SET statement_timeout = '3s'" \
  -c "SELECT rehearsal.chk('R2 a cleanup that waits does not cost the registration', rehearsal.register('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b1', 'held') = 'ok')" \
  -c "RESET statement_timeout" \
  -c "SELECT rehearsal.chk('R3 the phone is registered', rehearsal.owners('held') = 'Ana,Beto', rehearsal.owners('held'))" \
  -c "SELECT rehearsal.chk('R4 the log says that it waited', EXISTS (SELECT 1 FROM public.rpc_attempt_log WHERE rpc_name = 'user_devices_one_account' AND metadata->>'sqlstate' = '55P03'))" >/dev/null
rc=$?
# 1 (with -c) or 3: a statement raised an error, which here is the registration that was lost waiting.
if [ "$rc" -eq 1 ] || [ "$rc" -eq 3 ]; then
  db -c "INSERT INTO rehearsal._t_fail VALUES ('R2 a cleanup that waits does not cost the registration', 'it raised an error')" >/dev/null || exit 2
elif [ "$rc" -ne 0 ]; then echo "could not run the wait (psql exited $rc)" >&2; exit 2; fi
wait "$FIRST" || { echo "the session that holds the row failed" >&2; exit 2; }
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
