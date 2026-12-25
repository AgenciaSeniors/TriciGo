#!/usr/bin/env bash
# Rehearsal of 00850 (template: supabase/tests/_template/run.sh).
#   supabase/tests/00850/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00850/run.sh supabase/migrations/<file>   -> the migration refuses a policy it does not
#     know (N1, N2) or another index with the name of one of its own (N3), then scaffold + migration twice + tests: must PASS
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
  # N1: a policy that is not the one read from production. N2: a policy that is gone.
  # N3: another index with the name of one of the three. The migration must stop
  # with its own message and leave no index and no altered policy.
  untouched="SELECT (SELECT count(*) FROM pg_indexes WHERE indexname LIKE 'idx_%_created_at') || '/' || (SELECT count(*) FROM pg_policies WHERE qual LIKE '%SELECT is_admin()%' OR with_check LIKE '%SELECT is_admin()%')"
  refuses() {
    local out left
    out=$(db -1 -c "SET ROLE postgres" -c "$2" -f "$MIG" 2>&1) && { echo "FAIL $1 the migration ran over it"; exit 1; }
    case "$out" in *"$3"*) ;; *) echo "FAIL $1 stopped for another reason: $out"; exit 1;; esac
    left=$(db -c "$untouched") || { echo "could not read the state after $1" >&2; exit 2; }
    [ "${left//$'\r'/}" = 0/0 ] || { echo "FAIL $1 left something changed: $left"; exit 1; }
  }
  refuses N1 "ALTER POLICY wa_select ON public.wallet_accounts USING (user_id = auth.uid() OR is_admin() OR is_operator())" "policy wa_select on public.wallet_accounts is not the one expected"
  refuses N3 "CREATE INDEX idx_rides_created_at ON public.rides (created_at)" "idx_rides_created_at exists and is another index"
  refuses N2 "DROP POLICY lt_select ON public.ledger_transactions" "policy lt_select on public.ledger_transactions not found"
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
echo "PASS"
