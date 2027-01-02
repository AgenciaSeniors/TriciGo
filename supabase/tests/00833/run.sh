#!/usr/bin/env bash
# Rehearsal of 00833 (TG-482): the suspension for a negative balance in the old wallet is retired.
# After tests.sql, on a second database, what has to stop the migration:
#   N1 a body of the rule nobody reviewed; N2 a function that still calls it; N3 a cron that still runs it,
#   and N5 one without a name.
#   N4: a copy with Windows line ends applies too.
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

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
if [ "$MIG" != none ]; then
  NEG="${DB}_neg"; TMP="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$TMP"' EXIT
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  ko() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', NULL)" >/dev/null || { echo "could not record: $1"; exit 2; }; }
  there() { local n; n=$(neg -c "SELECT count(*) FROM pg_proc WHERE proname = 'check_driver_eligibility'") || return; printf '%s' "${n//$'\r'/}"; }
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
  neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  # Each case breaks one condition in the transaction of the migration, so a refusal undoes both.
  refuses() {
    local rc=0 left
    neg -1 -c "$2" -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >"$TMP" 2>&1 || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
    if [ "$rc" -eq 0 ]; then
      ko "$1 does not stop the migration"
    elif ! grep -q "$3" "$TMP"; then
      ko "$1 stops it for another reason"
    fi
    left=$(there) || { echo "could not read what $1 left" >&2; exit 2; }
    [ "$left" = 1 ] || ko "$1: the rule is gone after a refusal"
  }
  refuses "N1 an unknown body" "DO \$d\$ BEGIN EXECUTE replace(pg_get_functiondef('public.check_driver_eligibility(uuid)'::regprocedure), '-5000', '-9000'); END \$d\$" \
    "has a body nobody reviewed"
  refuses "N2 a function that calls it" "CREATE FUNCTION public.caller() RETURNS boolean LANGUAGE plpgsql AS \$f\$ BEGIN RETURN public.check_driver_eligibility(NULL); END \$f\$" \
    "is still called by"
  refuses "N3 a cron that runs it" "INSERT INTO cron.job (jobname, command) VALUES ('check-eligibility', 'SELECT public.check_driver_eligibility(id) FROM public.driver_profiles')" \
    "is still run by the cron"
  refuses "N5 a cron without a name that runs it" "INSERT INTO cron.job (jobname, command) VALUES (NULL, 'SELECT public.check_driver_eligibility(id) FROM public.driver_profiles')" \
    "is still run by the cron number"
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP"
  rc=0; neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || ko "N4 the CRLF copy does not apply"
  got=$(there) || { echo "could not read what the CRLF copy left" >&2; exit 2; }
  [ "$got" = 0 ] || ko "N4 the CRLF copy leaves the rule"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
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
