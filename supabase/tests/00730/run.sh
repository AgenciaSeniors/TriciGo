#!/usr/bin/env bash
# Rehearsal of 00730 (TG-37), from supabase/tests/_template. scaffold.sql holds the live objects the
# migration reads or replaces, copied from production; tests.sql holds checks that record what does
# not hold in rehearsal._t_fail, a schema of its own so the table never counts as one of the
# migration's objects in public.
#   supabase/tests/00730/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00730/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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

# 00730 only, after GREEN:
#   N1 the migration refuses a _platform_config_is_telemetry body it does not know;
#   N2 a CRLF copy (pasted from Windows into the SQL Editor) applies and passes its own checks;
#   N3 the migration's own check stops a copy table that has a policy;
#   N4 the migration's own check stops a copy of the table left open to anon and authenticated
#      (a copy of the migration without its REVOKE, with the scaffold's default privileges).
if [ "$MIG" != none ]; then
  NEG="${DB}_neg"
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
    neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  }
  fresh
  neg -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public._platform_config_is_telemetry(p_key text) RETURNS boolean LANGUAGE sql IMMUTABLE AS \$f\$ SELECT false \$f\$" >/dev/null || { echo "could not alter the body ($NEG)"; exit 2; }
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N1 the migration refuses an unknown telemetry body', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
  fresh
  # Removed on every way out, also when the run is interrupted before the rm below.
  COPIES="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }; trap 'rm -rf "$COPIES"' EXIT
  CRLF="$COPIES/crlf.sql"
  sed 's/$/\r/' "$MIG" > "$CRLF"
  rc=0; neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$CRLF" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -ne 0 ]; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 a CRLF copy applies', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
  fresh
  neg -c "SET ROLE postgres; CREATE TABLE public.sms_digits_login_codes (otp_id uuid PRIMARY KEY, phone text NOT NULL, created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, verified_at timestamptz, copied_at timestamptz NOT NULL DEFAULT now()); CREATE POLICY open_read ON public.sms_digits_login_codes FOR SELECT USING (true)" >/dev/null || { echo "could not plant the policy ($NEG)"; exit 2; }
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N3 the migration stops a copy table with a policy', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
  fresh
  NOREVOKE="$COPIES/norevoke.sql"
  grep -v '^REVOKE ALL ON public.sms_digits_login_codes ' "$MIG" > "$NOREVOKE"
  if cmp -s "$MIG" "$NOREVOKE"; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N4 the copy without the REVOKE could not be made', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  elif neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$NOREVOKE" >/dev/null 2>&1; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N4 the migration stops a copy table open to the API roles', NULL)" >/dev/null || { echo "could not record a failure" >&2; exit 2; }
  fi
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
