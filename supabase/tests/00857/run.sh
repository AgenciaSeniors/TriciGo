#!/usr/bin/env bash
# Rehearsal of 00857 (template: supabase/tests/_template/run.sh), on top of the scaffold and the
# migration of 00792 (anonymize_old_rides and the tables it clears) and the ops functions of 00671 and
# 00673, taken from those migrations. 00857 checks the md5 of the three bodies it patches, which are
# production's of 2026-12-25.
#   supabase/tests/00857/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00857/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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
# One function of a migration, as it is written there.
fn() { awk -v f="CREATE OR REPLACE FUNCTION public.$2(" 'index($0, f) == 1 { on = 1 } on { print } on && /^\$function\$;/ { exit }' "$DIR"/../../migrations/"$1"_*.sql; }
OPS=$(fn 00671 _ops_allow; fn 00671 _ops_acting_on; fn 00673 _ops_notice_push; fn 00673 _ops_is_ride_party; fn 00673 ops_update_dispute)
db -f "$DIR/../00792/scaffold.sql" >/dev/null \
  && db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$(ls "$DIR"/../../migrations/00792_*.sql)" >/dev/null \
  && db -f "$DIR/scaffold.sql" >/dev/null \
  && db -1 -c "SET SESSION AUTHORIZATION postgres" -c "$OPS" >/dev/null || { echo "scaffold failed"; exit 2; }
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

# 4. Two answers at once (a double tap, a retry while the first is on its way): one stays. The second
# session starts when the first one holds the row, and waits for it.
db -c "UPDATE public.ride_disputes SET status = 'open', respondent_message = NULL, respondent_replied_at = NULL WHERE id = rehearsal.d(9)" >/dev/null || exit 2
db -c "SET application_name = 'first'" -c "BEGIN; SELECT rehearsal.answer(9, 'La primera'); SELECT pg_sleep(1); COMMIT" >/dev/null 2>&1 &
n=0
until [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'first' AND wait_event = 'PgSleep'")" = 1 ]; do
  n=$((n + 1)); [ "$n" -lt 100 ] || { echo "the first answer never held the row" >&2; exit 2; }
  sleep 0.05
done
second=$(db -c "SELECT rehearsal.answer(9, 'La segunda')") || { echo "could not send the second answer" >&2; exit 2; }
wait $!
db -c "SELECT rehearsal.expect('4 of two answers at once the first stays', rehearsal.state(9) = 'under_review|La primera|true', rehearsal.state(9) || ' ' || \$s\$$second\$s\$)" >/dev/null || exit 2

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
